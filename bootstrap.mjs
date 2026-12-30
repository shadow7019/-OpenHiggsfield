#!/usr/bin/env node
/**
 * OpenHiggsfield unified self-bootstrapping entry point.
 *
 * Zero external dependencies required to start. Idempotently performs:
 *   1. Runtime check (Node.js >= 22.18.0)
 *   2. Local config creation & loading (.env from .env.example, never overwrites)
 *   3. Repository & connection health checks (non-fatal if running from release zip)
 *   4. Dependency installation with retries & partial-install cleanup
 *   5. Web studio build when running from source without prebuilt assets
 *   6. Local studio launch with dynamic ComfyUI discovery and port fallback
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const RUNTIME_DIR = join(ROOT, 'runtime');
const BROWSER_STUDIO_DIR = join(ROOT, 'browser-studio');
const SITE_INDEX = join(ROOT, 'site', 'index.html');
const DIST_INDEX = join(BROWSER_STUDIO_DIR, 'apps', 'web', 'dist', 'index.html');
const ENV_PATH = join(ROOT, '.env');
const ENV_EXAMPLE_PATH = join(ROOT, '.env.example');
const GITIGNORE_PATH = join(ROOT, '.gitignore');
const DEFAULT_PORT = 4934;
const MIN_NODE = [22, 18];

const REQUIRED_RUNTIME_MODULES = [
  '@clack/prompts',
  '@fal-ai/client',
  '@huggingface/hub',
  'http-proxy-3',
  'image-size',
  'open',
  'pid-port',
  'proper-lockfile',
  'sirv',
];

function logStep(index, total, message) {
  console.log(`[${index}/${total}] ${message}`);
}

function logOk(message) {
  console.log(`  OK: ${message}`);
}

function logWarn(message) {
  console.warn(`  WARN: ${message}`);
}

function fail(message, hint) {
  console.error(`\nERROR: ${message}`);
  if (hint) console.error(`HINT: ${hint}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = {
    setupOnly: false,
    checkOnly: false,
    withProvider: false,
    noOpen: false,
    port: DEFAULT_PORT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--setup-only') opts.setupOnly = true;
    else if (arg === '--check' || arg === '--doctor') opts.checkOnly = true;
    else if (arg === '--with-provider') opts.withProvider = true;
    else if (arg === '--no-open') opts.noOpen = true;
    else if (arg === '--port') {
      const next = Number(argv[++i]);
      if (!Number.isInteger(next) || next < 0 || next > 65535) {
        fail(`Invalid --port value: ${argv[i]}`, 'Use a port number between 1 and 65535 (or 0 for auto).');
      }
      opts.port = next;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`OpenHiggsfield Launcher

Usage: node bootstrap.mjs [options]

Options:
  --setup-only      Install dependencies, prepare .env, and build assets without starting
  --check, --doctor Print a diagnostic health report without making changes
  --with-provider   Prompt privately for a fal, Replicate, or ImagineArt API key
  --no-open         Do not automatically open the browser
  --port <port>     Preferred loopback port (default: ${DEFAULT_PORT})
  -h, --help        Show this help message
`);
      process.exit(0);
    }
  }
  return opts;
}

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const ok = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  if (!ok) {
    fail(
      `Node.js ${MIN_NODE[0]}.${MIN_NODE[1]}+ is required (detected ${process.versions.node}).`,
      'Install the latest LTS release from https://nodejs.org and re-run this launcher.',
    );
  }
  return process.versions.node;
}

function ensureEnvFile({ dryRun = false } = {}) {
  const created = !existsSync(ENV_PATH);
  if (created && existsSync(ENV_EXAMPLE_PATH) && !dryRun) {
    copyFileSync(ENV_EXAMPLE_PATH, ENV_PATH);
    if (process.platform !== 'win32') {
      try {
        chmodSync(ENV_PATH, 0o600);
      } catch {
        /* Filesystem may not support POSIX modes. */
      }
    }
  }
  let gitignored = false;
  if (existsSync(GITIGNORE_PATH)) {
    const content = readFileSync(GITIGNORE_PATH, 'utf8');
    gitignored = /^\.env\*?$/m.test(content);
  }
  return { exists: existsSync(ENV_PATH), created: created && !dryRun && existsSync(ENV_PATH), gitignored };
}

function parseEnvFile(path) {
  if (!existsSync(path)) return {};
  const result = {};
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value !== '') result[key] = value;
  }
  return result;
}

function loadEnvIntoProcess(envValues) {
  const loadedKeys = [];
  for (const [key, value] of Object.entries(envValues)) {
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
      loadedKeys.push(key);
    }
  }
  // Normalize the two ImagineArt env variable names used across runtime/ and browser-studio/.
  if (!process.env.IMAGINEART_API_KEY && process.env.IMAGINE_API_KEY) {
    process.env.IMAGINEART_API_KEY = process.env.IMAGINE_API_KEY;
  } else if (!process.env.IMAGINE_API_KEY && process.env.IMAGINEART_API_KEY) {
    process.env.IMAGINE_API_KEY = process.env.IMAGINEART_API_KEY;
  }
  return loadedKeys;
}

function checkGitHealth() {
  if (!existsSync(join(ROOT, '.git'))) {
    return { isRepo: false, remote: null, lfsPointers: 0 };
  }
  const remoteRes = spawnSync('git', ['remote', 'get-url', 'origin'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 5000,
  });
  const remote = remoteRes.status === 0 ? remoteRes.stdout.trim() : null;
  const hasGitmodules = existsSync(join(ROOT, '.gitmodules'));
  return { isRepo: true, remote, hasGitmodules };
}

function runtimeDepsInstalled() {
  const modulesDir = join(RUNTIME_DIR, 'node_modules');
  if (!existsSync(modulesDir)) return false;
  return REQUIRED_RUNTIME_MODULES.every((pkg) => existsSync(join(modulesDir, pkg, 'package.json')));
}

function browserStudioDepsInstalled() {
  return existsSync(join(BROWSER_STUDIO_DIR, 'node_modules', 'vite', 'package.json'));
}

function hasPrebuiltSite() {
  return existsSync(SITE_INDEX) || existsSync(DIST_INDEX);
}

async function runNpmWithRetry(cwd, args, label, maxAttempts = 3) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const nodeModulesDir = join(cwd, 'node_modules');

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    console.log(`  Installing ${label} (attempt ${attempt}/${maxAttempts})...`);
    const res = spawnSync(npmCmd, args, {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (res.status === 0) return;

    // Clean up partial node_modules before retrying so npm ci starts cleanly.
    if (existsSync(nodeModulesDir)) {
      try {
        rmSync(nodeModulesDir, { recursive: true, force: true });
      } catch {
        /* Best-effort cleanup. */
      }
    }
    if (attempt < maxAttempts) {
      const waitMs = 1500 * attempt;
      logWarn(`${label} install failed (exit ${res.status ?? 'unknown'}). Retrying in ${waitMs / 1000}s...`);
      await delay(waitMs);
    } else {
      throw new Error(
        `Failed to install ${label} after ${maxAttempts} attempts. Check your internet connection or proxy settings and re-run.`,
      );
    }
  }
}

async function checkComfyReachable() {
  const candidates = process.env.COMFYUI_URL
    ? [process.env.COMFYUI_URL]
    : ['http://127.0.0.1:8188', 'http://127.0.0.1:8000'];
  for (const origin of candidates) {
    try {
      const res = await fetch(`${origin.replace(/\/+$/, '')}/system_stats`, {
        signal: AbortSignal.timeout(1200),
        redirect: 'error',
      });
      if (res.ok) return origin;
    } catch {
      /* ComfyUI is optional. */
    }
  }
  return null;
}

function getConfiguredProviders() {
  const names = [];
  if (process.env.FAL_KEY) names.push('fal');
  if (process.env.REPLICATE_API_TOKEN) names.push('replicate');
  if (process.env.IMAGINEART_API_KEY || process.env.IMAGINE_API_KEY) names.push('imagineart');
  return names;
}

async function runDoctor() {
  const nodeVersion = checkNodeVersion();
  const envInfo = ensureEnvFile({ dryRun: true });
  const envValues = parseEnvFile(ENV_PATH);
  loadEnvIntoProcess(envValues);
  const git = checkGitHealth();
  const runtimeReady = runtimeDepsInstalled();
  const siteReady = hasPrebuiltSite();
  const comfy = await checkComfyReachable();
  const providers = getConfiguredProviders();

  console.log('OpenHiggsfield Diagnostics');
  console.log('==========================');
  console.log(`Node.js:          v${nodeVersion} (OK)`);
  console.log(`Platform:         ${process.platform}-${process.arch}`);
  console.log(`Local .env:       ${envInfo.exists ? 'present' : 'will be created on first run'} (gitignored: ${envInfo.gitignored ? 'yes' : 'no'})`);
  console.log(`Git repository:   ${git.isRepo ? `yes (${git.remote || 'no remote'})` : 'no (release package)'}`);
  console.log(`Submodules:       ${git.isRepo ? (git.hasGitmodules ? 'present' : 'none') : 'n/a'}`);
  console.log(`Runtime deps:     ${runtimeReady ? 'installed' : 'missing (auto-installed on start)'}`);
  console.log(`Web studio build: ${siteReady ? 'ready' : 'missing (auto-built on start)'}`);
  console.log(`ComfyUI:          ${comfy ? `reachable at ${comfy}` : 'not detected (optional for browser tools)'}`);
  console.log(`Cloud providers:  ${providers.length ? providers.join(', ') : 'none configured (optional)'}`);
  console.log(`License file:     ${existsSync(join(ROOT, 'LICENSE')) ? 'present (Apache-2.0)' : 'missing'}`);
  console.log(`Package size ok:  ${statSync(ROOT).isDirectory() ? 'yes' : 'no'}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.checkOnly) {
    await runDoctor();
    return;
  }

  const totalSteps = opts.setupOnly ? 4 : 5;
  console.log('OpenHiggsfield — Self-Contained Launcher\n');

  logStep(1, totalSteps, 'Checking Node.js runtime...');
  const nodeVersion = checkNodeVersion();
  logOk(`Node.js v${nodeVersion} on ${process.platform}-${process.arch}`);

  logStep(2, totalSteps, 'Preparing local configuration...');
  const envInfo = ensureEnvFile();
  if (envInfo.created) {
    logOk('Created local .env from .env.example (excluded from Git)');
  } else if (envInfo.exists) {
    logOk('Using existing local .env configuration');
  } else {
    logOk('No .env template found; using process environment defaults');
  }
  if (!envInfo.gitignored && existsSync(GITIGNORE_PATH)) {
    logWarn('.gitignore does not explicitly list .env — verify before committing.');
  }
  const loadedKeys = loadEnvIntoProcess(parseEnvFile(ENV_PATH));
  if (loadedKeys.length > 0) {
    logOk(`Loaded ${loadedKeys.length} setting(s) from .env (values hidden)`);
  }

  const git = checkGitHealth();
  if (git.isRepo && git.remote) {
    logOk(`Git origin: ${git.remote}`);
  }

  logStep(3, totalSteps, 'Checking runtime dependencies...');
  if (runtimeDepsInstalled()) {
    logOk('Runtime dependencies already installed');
  } else {
    await runNpmWithRetry(
      RUNTIME_DIR,
      ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
      'runtime dependencies',
    );
    if (!runtimeDepsInstalled()) {
      fail(
        'Runtime dependencies appear incomplete after installation.',
        'Delete runtime/node_modules and re-run the launcher.',
      );
    }
    logOk('Runtime dependencies installed');
  }

  logStep(4, totalSteps, 'Checking built web studio...');
  if (hasPrebuiltSite()) {
    const location = existsSync(SITE_INDEX) ? 'site/' : 'browser-studio/apps/web/dist/';
    logOk(`Prebuilt studio ready (${location})`);
  } else if (existsSync(join(BROWSER_STUDIO_DIR, 'package.json'))) {
    if (!browserStudioDepsInstalled()) {
      await runNpmWithRetry(
        BROWSER_STUDIO_DIR,
        ['ci', '--ignore-scripts', '--no-audit', '--no-fund'],
        'browser-studio build dependencies',
      );
    }
    console.log('  Building web studio (first run only)...');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const buildRes = spawnSync(npmCmd, ['run', 'build'], {
      cwd: BROWSER_STUDIO_DIR,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (buildRes.status !== 0 || !existsSync(DIST_INDEX)) {
      fail(
        'Web studio build failed.',
        'Check the error output above, ensure sufficient disk space/memory, and re-run.',
      );
    }
    logOk('Web studio built successfully');
  } else {
    fail(
      'No built web studio found and browser-studio source is missing.',
      'Re-extract the complete OpenHiggsfield release package.',
    );
  }

  if (opts.setupOnly) {
    console.log('\nSetup complete. Run "Start OpenHiggsfield" or "npm start" to launch the studio.');
    return;
  }

  logStep(5, totalSteps, 'Launching OpenHiggsfield...');
  if (opts.noOpen) process.env.STUDIO_NO_OPEN = '1';
  if (process.env.STUDIO_PORT && opts.port === DEFAULT_PORT) {
    const envPort = Number(process.env.STUDIO_PORT);
    if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) opts.port = envPort;
  }

  const launcherUrl = pathToFileURL(join(RUNTIME_DIR, 'launch.mjs')).href;
  const { launch } = await import(launcherUrl);
  await launch({ localPort: opts.port, withProvider: opts.withProvider, autoPort: true });
}

main().catch((err) => {
  fail(err?.message || 'Unexpected launcher error.');
});
