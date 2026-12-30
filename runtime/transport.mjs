import { setTimeout as wait } from 'node:timers/promises';

export function getComfyOrigin(env = process.env) {
  const comfy = new URL(env.COMFYUI_URL || 'http://127.0.0.1:8188');
  if (!['localhost','127.0.0.1','[::1]'].includes(comfy.hostname) || comfy.protocol !== 'http:') throw Error('COMFYUI_URL must be a local HTTP address.');
  return comfy.origin;
}
export const comfyOrigin = getComfyOrigin();

export const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export async function request(url, options = {}, ms = 30000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(ms), redirect: 'error' });
  if (!res.ok) throw Error(new URL(url).hostname + ' returned HTTP ' + res.status);
  return res.json();
}

export async function readImage(url, localOrigin) {
  const u = new URL(url);
  if (localOrigin && u.origin !== localOrigin) throw Error('Unrecognized local output host.');
  if (!localOrigin && (u.protocol !== 'https:' || !/(^|\.)(fal\.media|replicate\.delivery|imagine\.art|imagineart\.ai)$/.test(u.hostname))) throw Error('Unrecognized provider output host.');
  const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  const mime = r.headers.get('content-type')?.split(';')[0];
  if (!r.ok || !/^image\/(png|jpeg|webp)$/.test(mime)) throw Error('Expected a PNG, JPEG or WebP result.');
  const chunks = [];
  let size = 0;
  for await (const c of r.body) {
    size += c.length;
    if (size > 32 * 1024 * 1024) throw Error('Result exceeds 32 MiB.');
    chunks.push(c);
  }
  return 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64');
}

export function authenticatedApi(origin, authorization) {
  return (path, body) => {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw Error('Unrecognized provider API host.');
    const opts = body ? json(body) : {};
    return request(url.href, { ...opts, headers: { ...opts.headers, Authorization: authorization } }, 120000);
  };
}

export async function poll(provider, id, pause, status) {
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) throw Error('Unknown job ID. Check provider history.');
  for (let i = 0; i < 180; i++) {
    await wait(pause);
    const job = await status(id);
    if (['failed', 'canceled', 'cancelled'].includes(job.status)) throw Error(provider + ' job ' + id + ' did not complete.');
    if (['succeeded', 'completed'].includes(job.status)) return job;
  }
  throw Error('Check provider history for ' + id + ' before retrying.');
}
