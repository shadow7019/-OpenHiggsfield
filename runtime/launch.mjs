import { desktopService } from './desktop.mjs'
import { open as openFile } from 'node:fs/promises'
import { constants as flags } from 'node:fs'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFile, stat } from 'node:fs/promises'
import { once } from 'node:events'
import { readlink } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { portToPid } from 'pid-port'
import open from 'open'
import sirv from 'sirv'
import { createProxyServer } from 'http-proxy-3'

const studio = 'OpenHiggsfield'
const port = 4934
const file = (name) => fileURLToPath(new URL(name, import.meta.url))
const host = '127.0.0.1'

// For a manually launched copy of ComfyUI, check only the active listener's
// working directory. Do not accept arbitrary download paths in HTTP responses.
async function manualDirectory(origin) {
  if (!['linux', 'darwin'].includes(process.platform)) return
  try {
    const pid = await portToPid(Number(new URL(origin).port))
    if (!Number.isSafeInteger(pid) || pid <= 0) return
    const cwd =
      process.platform === 'linux'
        ? await readlink('/proc/' + pid + '/cwd')
        : (
            await promisify(execFile)('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
              timeout: 2500,
            })
          ).stdout
            .split('\n')
            .find((line) => line.startsWith('n/'))
            ?.slice(1)
    if (!cwd || !isAbsolute(cwd)) return
    const root = await stat(cwd)
    if (
      root.uid !== process.getuid() ||
      !(await stat(join(cwd, 'main.py'))).isFile() ||
      !(await stat(join(cwd, 'comfy'))).isDirectory()
    )
      return
    const checkpoints = await stat(join(cwd, 'models', 'checkpoints'))
    if (checkpoints.isDirectory() && checkpoints.uid === process.getuid()) return cwd
  } catch {
    /* Fall back to known folders on systems without process access. */
  }
}

async function discover(preferred) {
  const env = process.env
  if (!env.COMFYUI_DIR) {
    const folder =
      process.platform === 'win32'
        ? env.APPDATA
        : process.platform === 'darwin'
          ? join(homedir(), 'Library', 'Application Support')
          : env.XDG_CONFIG_HOME || join(homedir(), '.config')
    if (folder) {
      try {
        const config = JSON.parse(await readFile(join(folder, 'ComfyUI', 'config.json'), 'utf8'))
        if (
          typeof config.basePath === 'string' &&
          isAbsolute(config.basePath) &&
          (await stat(join(config.basePath, 'models', 'checkpoints'))).isDirectory()
        ) {
          env.COMFYUI_DIR = config.basePath
        }
      } catch {
        /* A manual install may have no Desktop configuration. */
      }
    }
  }
  if (!env.COMFYUI_URL) {
    const origins = ['http://127.0.0.1:8188', 'http://127.0.0.1:8000']
    const available = await Promise.all(
      origins.map(async (origin) => {
        try {
          const res = await fetch(origin + '/system_stats', {
            signal: AbortSignal.timeout(1800),
            redirect: 'error',
          })
          return res.ok && Array.isArray((await res.json()).devices)
        } catch {
          return false
        }
      }),
    )
    env.COMFYUI_URL = origins[available.indexOf(true)] || preferred || origins[0]
    if (!env.COMFYUI_DIR && available.includes(true)) {
      const local = await manualDirectory(env.COMFYUI_URL)
      if (local) env.COMFYUI_DIR = local
    }
  }
}

// Exact local assets only. A worker verifies pinned SHA-256 bytes before
// creating its ONNX session. Never mount the entire ComfyUI models folder.
const localAssets = new Map([
  ['u2net/u2netp.onnx', ['u2net/u2netp.onnx', 4574861]],
  ['smollm2/config.json', ['smollm2/config.json', 846]],
  ['smollm2/generation_config.json', ['smollm2/generation_config.json', 132]],
  ['smollm2/onnx/model_quantized.onnx', ['smollm2/onnx/model_quantized.onnx', 364564671]],
  ['smollm2/tokenizer.json', ['smollm2/tokenizer.json', 2104556]],
  ['smollm2/tokenizer_config.json', ['smollm2/tokenizer_config.json', 3764]],
  ['kokoro/cmudict.dict', ['kokoro/cmudict.dict', 3618488]],
  ['kokoro/voices/af_heart.bin', ['kokoro/af_heart.bin', 522240]],
  ['kokoro/voices/af_bella.bin', ['kokoro/af_bella.bin', 522240]],
  ['kokoro/voices/am_adam.bin', ['kokoro/am_adam.bin', 522240]],
  ['kokoro/voices/am_michael.bin', ['kokoro/am_michael.bin', 522240]],
  ['kokoro/onnx/model_quantized.onnx', ['kokoro/model_quantized.onnx', 92361116]],
  ['kokoro/onnx/model_q8f16.onnx', ['kokoro/model_q8f16.onnx', 86033585]],
  ['mini-pixel-art/model.onnx', ['mini-pixel-art/model.onnx', 35359894]],
  ['mini-pixel-art/palette.bin', ['mini-pixel-art/palette.bin', 12291]],
  ['mini-pixel-art/vocab.json', ['mini-pixel-art/vocab.json', 192974]],
])
async function serveAsset(path, home, method, res) {
  const entry = localAssets.get(path.slice('/__models/'.length))
  if (!home || !entry) return res.writeHead(404).end()
  const [name, size] = entry
  let file
  try {
    file = await openFile(join(home, name), flags.O_RDONLY | (flags.O_NOFOLLOW || 0))
    const info = await file.stat()
    if (!info.isFile() || info.size !== size) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': info.size })
    if (method === 'HEAD') return res.end()
    const stream = file.createReadStream()
    file = undefined // The stream owns the descriptor, including on early disconnect.
    res.once('close', () => stream.destroy())
    stream.on('error', () => res.destroy()).pipe(res)
  } catch {
    if (res.headersSent) res.destroy()
    else res.writeHead(404).end()
  } finally {
    if (file) await file.close().catch(() => {})
  }
}

// Keep the studio's private session out of public builds, URLs, logs and saved settings.
export function serve({ directory, html, token, origin, comfyOrigin, modelDirectory }) {
  const assets = sirv(directory, { etag: true, maxAge: 0 })
  const page = html.replace(/<head>/i, '<head><script src="/.studio.js"></script>')
  const proxy = createProxyServer({
    target: comfyOrigin,
    changeOrigin: true,
    followRedirects: false,
    proxyTimeout: 120000,
  })
  proxy.on('proxyRes', (upstream) => {
    for (const key of Object.keys(upstream.headers)) {
      if (/^(access-control-|set-cookie|location|refresh|content-security-policy)/i.test(key))
        delete upstream.headers[key]
    }
    upstream.headers['content-security-policy'] = "default-src 'none'; sandbox"
    upstream.headers['cache-control'] = 'no-store'
  })
  proxy.on('error', (_err, _req, res) => {
    if (res.headersSent) return res.destroy()
    res
      .writeHead(502, { 'content-type': 'application/json' })
      .end(JSON.stringify({ error: 'Open ComfyUI, then try again.' }))
  })
  return createServer((req, res) => {
    const local = host + ':' + req.socket.localPort
    const base = 'http://' + local
    const headers = req.headers
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const deny = () => res.writeHead(403).end('Open the studio on this computer.')
    if (headers.host !== local || (headers.origin && headers.origin !== base) || !/^\/(?!\/)/.test(req.url))
      return deny()
    const path = req.url.split('?')[0]
    const same = headers['sec-fetch-site'] === 'same-origin'
    if (path.startsWith('/__models/')) {
      if (!same || !['GET', 'HEAD'].includes(req.method)) return deny()
      return void serveAsset(path, modelDirectory, req.method, res)
    }
    if (path === '/.studio.js') {
      if (!same || req.method !== 'GET' || headers['sec-fetch-dest'] !== 'script') return deny()
      const config = { token, origin, comfy: base + '/__comfy' }
      return res
        .writeHead(200, { 'Content-Type': 'text/javascript' })
        .end('window.__OPEN_STUDIO__=Object.freeze(' + JSON.stringify(config) + ');')
    }
    if (path.startsWith('/__comfy/')) {
      if (!same || (headers['x-open-studio'] !== '1' && headers.authorization !== 'Bearer ' + token))
        return deny()
      const route = path.slice('/__comfy'.length)
      const allowed =
        req.method === 'GET'
          ? /^\/(system_stats|object_info\/[\w.:-]+|history\/[\w-]+|view)$/
          : req.method === 'POST'
            ? /^\/(prompt|upload\/image)$/
            : null
      if (!allowed?.test(route)) return deny()
      for (const key of [
        'origin',
        'referer',
        'authorization',
        'cookie',
        'x-open-studio',
        'proxy-authorization',
      ])
        delete headers[key]
      req.url = req.url.slice('/__comfy'.length)
      return proxy.web(req, res)
    }
    if (!['GET', 'HEAD'].includes(req.method)) return deny()
    if (path === '/' || path === '/index.html')
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
    assets(req, res)
  })
}

export async function launch({ localPort = port, withProvider = false, autoPort = false } = {}) {
  const { providerStart, sessionEnvironment } = await import('./provider-prompt.mjs')
  const choice = withProvider ? await providerStart() : undefined
  if (withProvider && !choice) return
  process.umask(0o077)
  const directory = (await stat(file('../site')).catch(() => null))?.isDirectory()
    ? file('../site')
    : file('../browser-studio/apps/web/dist')
  const html = await readFile(join(directory, 'index.html'), 'utf8').catch(() => {
    throw Error('Build the web app first or download the complete studio ZIP.')
  })
  const desktop = await desktopService({ hasManual: !!process.env.COMFYUI_DIR })
  await discover(desktop.preferred)
  const { checkpointDir } = await import('./models.mjs')
  const checkpoints = await checkpointDir()
  const { runner } = await import('./server.mjs')
  const { getComfyOrigin } = await import('./transport.mjs')
  const comfyOrigin = getComfyOrigin()
  const token = randomBytes(32).toString('base64url')
  const { keys } = await import('./providers.mjs')
  const baseEnv = { ...process.env }
  if (!baseEnv.IMAGINEART_API_KEY && baseEnv.IMAGINE_API_KEY) {
    baseEnv.IMAGINEART_API_KEY = baseEnv.IMAGINE_API_KEY
  }
  const env = sessionEnvironment(baseEnv, choice, keys)
  const api = runner(token, { desktop, env, preferredProvider: choice?.provider })
  api.listen(0, host)
  await once(api, 'listening')
  try {
    const ui = serve({
      directory,
      html,
      token,
      origin: 'http://' + host + ':' + api.address().port,
      comfyOrigin,
      modelDirectory: checkpoints && join(checkpoints, '..'),
    })
    try {
      ui.listen(localPort, host)
      await once(ui, 'listening')
    } catch (error) {
      if (autoPort && error?.code === 'EADDRINUSE' && localPort !== 0) {
        console.warn(`Port ${localPort} is already in use; selecting an available local port...`)
        ui.listen(0, host)
        await once(ui, 'listening')
      } else {
        throw error
      }
    }
    const url = 'http://' + host + ':' + ui.address().port + '/'
    desktop.origin = () => new URL(url).origin
    console.log(
      studio +
        ' is ready. Open ' +
        url +
        '\nKeep this window open while using the studio. Press Ctrl+C to quit.',
    )
    if (!process.env.STUDIO_NO_OPEN)
      open(url).catch(() => console.warn('Open the link above in your browser.'))
    function stop() {
      for (const server of [ui, api]) {
        server.close()
        server.closeAllConnections()
      }
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    return { url, stop }
  } catch (error) {
    api.close()
    throw error
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  launch({ withProvider: process.argv[2] === '--with-provider' }).catch((err) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? studio + ' may already be running. Close the previous window before restarting.'
        : err.message,
    )
    process.exitCode = 1
  })
}
