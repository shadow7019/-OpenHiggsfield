#!/usr/bin/env node
/**
 * Builds a self-contained, installable OpenHiggsfield package directly from the repository.
 *
 * Output:
 *   dist/OpenHiggsfield/                              Staged runnable package directory
 *   dist/OpenHiggsfield-<version>-self-contained.zip  Distributable archive
 *   dist/SHA256SUMS.txt                               SHA-256 checksum manifest
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const DIST_DIR = join(ROOT, 'dist');
const STAGE_DIR = join(DIST_DIR, 'OpenHiggsfield');
const ARCHIVE_NAME = `OpenHiggsfield-${pkg.version}-self-contained.zip`;
const ARCHIVE_PATH = join(DIST_DIR, ARCHIVE_NAME);
const CHECKSUM_PATH = join(DIST_DIR, 'SHA256SUMS.txt');

const REQUIRED_LICENSES = [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'licenses/Fuobe-MIT.txt',
  'runtime/LICENSE-colab.txt',
  'runtime/NOTICE-colab.txt',
];

const ROOT_FILES = [
  'bootstrap.mjs',
  'package.json',
  '.env.example',
  '.gitignore',
  'Start OpenHiggsfield.cmd',
  'Start OpenHiggsfield.sh',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
];

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function verifyLicenses() {
  console.log('[1/5] Checking license and notice files...');
  const missing = REQUIRED_LICENSES.filter((rel) => !existsSync(join(ROOT, rel)));
  if (missing.length > 0) {
    fail(`Missing required license/notice file(s): ${missing.join(', ')}`);
  }
  const licenseText = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
  if (!licenseText.includes('Apache License')) {
    fail('LICENSE file does not contain expected Apache License 2.0 header.');
  }
  console.log(`  OK: All ${REQUIRED_LICENSES.length} license/notice files verified (Apache-2.0)`);
}

function ensureBuilt() {
  console.log('[2/5] Ensuring dependencies and web studio build are ready...');
  const res = spawnSync(process.execPath, [join(ROOT, 'bootstrap.mjs'), '--setup-only'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    fail('Bootstrap setup failed; cannot build package.');
  }
  const builtIndex = join(ROOT, 'browser-studio', 'apps', 'web', 'dist', 'index.html');
  const siteIndex = join(ROOT, 'site', 'index.html');
  if (!existsSync(builtIndex) && !existsSync(siteIndex)) {
    fail('Missing built web studio output (browser-studio/apps/web/dist/index.html or site/index.html).');
  }
}

function stagePackage() {
  console.log('[3/5] Staging self-contained package...');
  rmSync(STAGE_DIR, { recursive: true, force: true });
  mkdirSync(STAGE_DIR, { recursive: true });

  for (const rel of ROOT_FILES) {
    const src = join(ROOT, rel);
    if (!existsSync(src)) fail(`Missing required root file: ${rel}`);
    cpSync(src, join(STAGE_DIR, rel));
  }

  cpSync(join(ROOT, 'licenses'), join(STAGE_DIR, 'licenses'), { recursive: true });

  const webSrc = existsSync(join(ROOT, 'site', 'index.html'))
    ? join(ROOT, 'site')
    : join(ROOT, 'browser-studio', 'apps', 'web', 'dist');
  cpSync(webSrc, join(STAGE_DIR, 'site'), { recursive: true });

  cpSync(join(ROOT, 'runtime'), join(STAGE_DIR, 'runtime'), {
    recursive: true,
    filter: (src) => {
      const normalized = src.replace(/\\/g, '/');
      if (/\/\.env(\.|$)/.test(normalized)) return false;
      if (/\/\.local(\/|$)/.test(normalized)) return false;
      if (/\/tests(\/|$)/.test(normalized)) return false;
      if (/\/portable\.py$/.test(normalized)) return false;
      return true;
    },
  });

  if (existsSync(join(STAGE_DIR, '.env'))) {
    rmSync(join(STAGE_DIR, '.env'), { force: true });
  }
  if (!existsSync(join(STAGE_DIR, 'site', 'index.html'))) {
    fail('Staged package is missing site/index.html.');
  }
  if (!existsSync(join(STAGE_DIR, 'runtime', 'node_modules', 'sirv', 'package.json'))) {
    fail('Staged package is missing runtime/node_modules.');
  }
  console.log(`  OK: Staged at ${STAGE_DIR}`);
}

function createArchive() {
  console.log(`[4/5] Creating archive ${ARCHIVE_NAME}...`);
  rmSync(ARCHIVE_PATH, { force: true });

  let res;
  if (process.platform === 'win32') {
    res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${STAGE_DIR.replace(/'/g, "''")}' -DestinationPath '${ARCHIVE_PATH.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`,
      ],
      { stdio: 'inherit' },
    );
  } else {
    res = spawnSync('zip', ['-r', '-q', ARCHIVE_PATH, 'OpenHiggsfield'], {
      cwd: DIST_DIR,
      stdio: 'inherit',
    });
  }
  if (res.status !== 0 || !existsSync(ARCHIVE_PATH)) {
    fail('Archive creation failed.');
  }
  console.log(`  OK: Created ${ARCHIVE_PATH}`);
}

function writeChecksum() {
  console.log('[5/5] Writing SHA-256 checksum...');
  const data = readFileSync(ARCHIVE_PATH);
  const digest = createHash('sha256').update(data).digest('hex');
  writeFileSync(CHECKSUM_PATH, `${digest}  ${ARCHIVE_NAME}\n`, 'utf8');
  const sizeMB = (data.length / (1024 * 1024)).toFixed(2);
  console.log(`  OK: ${digest}  ${ARCHIVE_NAME} (${sizeMB} MiB)`);
}

function main() {
  console.log(`OpenHiggsfield Packager v${pkg.version}\n`);
  mkdirSync(DIST_DIR, { recursive: true });
  verifyLicenses();
  ensureBuilt();
  stagePackage();
  createArchive();
  writeChecksum();
  console.log('\nPackaging complete.');
}

main();
