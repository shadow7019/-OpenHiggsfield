import { zImage } from './workflows/z-image.mjs';
import { installPack } from './pack-install.mjs';
import { download } from './adapters/huggingface.mjs';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat, link, rm, open, readFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
export { hardware } from './adapters/hardware.mjs';

export const catalog = [
  {
    id: 'sdxl', name: 'sd_xl_base_1.0.safetensors', repo: 'stabilityai/stable-diffusion-xl-base-1.0',
    revision: '462165984030d82259a11f4367a4eed129e94a7b',
    size: 6938078334, sha: '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b',
    license: 'CreativeML Open RAIL++-M', minVRAM: 8, minUnified: 24, pixels: 1024
  },
  {
    id: 'sd15', name: 'v1-5-pruned-emaonly.safetensors', repo: 'stable-diffusion-v1-5/stable-diffusion-v1-5',
    revision: '451f4fe16113bff5a5d2269ed5ad43b0592e9a14',
    size: 4265146304, sha: '6ce0161689b3853acaa03779ec93eafe75a02f4ced659bee03f50797806fa2fa',
    license: 'CreativeML Open RAIL-M', minVRAM: 4, minUnified: 16, pixels: 512
  },
  zImage
];

export async function checkpointDir(env = process.env) {
  if (env.COMFYUI_DIR) {
    const path = join(env.COMFYUI_DIR, 'models', 'checkpoints');
    return (await stat(path).then(s => s.isDirectory(), () => false)) ? path : null;
  }
  const homes = [
    join(homedir(), 'ComfyUI'), join(homedir(), 'Documents', 'ComfyUI'), join(process.cwd(), 'ComfyUI'),
    fileURLToPath(new URL('./.local/ComfyUI', import.meta.url))
  ];
  const configRoot =
    process.platform === 'win32'
      ? env.APPDATA
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : env.XDG_CONFIG_HOME || join(homedir(), '.config');
  if (configRoot) {
    try {
      const config = JSON.parse(await readFile(join(configRoot, 'ComfyUI', 'config.json'), 'utf8'));
      if (typeof config.basePath === 'string' && isAbsolute(config.basePath)) homes.unshift(config.basePath);
    } catch {
      /* ComfyUI Desktop config may not exist on manual installs. */
    }
  }
  for (const home of homes) {
    const path = join(home, 'models', 'checkpoints');
    if (await stat(path).then(s => s.isDirectory(), () => false)) return path;
  }
  return null;
}

// The old ranking is available only after a manual, restricted-model choice.
export function recommendManual(hw, models, choice) {
  const { unified, memoryGB, vramGB, diskGB } = hw;
  const fits = catalog.filter(m => !m.files && (!choice || m.id === choice)).filter(m => unified ? memoryGB >= m.minUnified : vramGB >= m.minVRAM && memoryGB >= 8);
  const ready = fits.find(m => models.includes(m.name));
  const candidate = ready || fits.find(m => diskGB === null || diskGB >= Math.ceil(m.size / 1e9) + 1);
  if (!candidate) return { recommendation: null, reason: fits.length
    ? 'Insufficient free space for a compatible download plus 1 GB of headroom.'
    : 'No automatic fit. Start GPU-enabled ComfyUI, choose your own checkpoint or use a provider.' };
  const { id, name, size, license, repo } = candidate;
  const device = unified ? memoryGB + ' GB unified memory' : vramGB + ' GB VRAM';
  return {
    recommendation: { id, name, gb: Math.ceil(size / 1e8) / 10, license, url: 'https://huggingface.co/' + repo, installed: !!ready },
    reason: (ready ? 'Already available. ' : '') + device + ' · try ' + candidate.pixels + 'px, batch 1.' +
      (diskGB === null && !ready ? ' Set COMFYUI_DIR to your ComfyUI folder and restart the runner to install.' : '')
  };
}

export function recommend(hw, models) {
  const installed=models.includes(zImage.name);
  const fits=hw.unified ? hw.memoryGB>=zImage.minUnified : hw.memoryGB>=zImage.minRAM && hw.vramGB>=zImage.minVRAM;
  const room=installed || hw.diskGB===null || hw.diskGB>=Math.ceil(zImage.size/1e9)+1;
  const manualOptions=catalog.filter(m=>!m.files).map(m=>recommendManual(hw,models,m.id).recommendation).filter(Boolean);
  const recommendation=fits && room ? {
    id:zImage.id, name:zImage.name, installed, license:zImage.license,
    url:'https://huggingface.co/'+zImage.repo, gb:Math.ceil(zImage.size/1e8)/10
  } : null;
  const reason=!fits ? 'This computer may need more memory. Try a browser tool or choose a model.' :
    !room ? 'Free at least 14 GB, then check again.' :
    installed ? 'Ready on this computer.' :
    hw.diskGB===null ? 'Open ComfyUI Desktop and restart the app to find your models.' :
    'Fits this computer. You can download it once and use it across the studios.';
  return {recommendation,manualOptions,reason};
}

export function installationChoice(result, input) {
  if(input.id===zImage.id) {
    return result.comfy && result.recommendation?.id===zImage.id && !result.recommendation.installed ? zImage : null;
  }
  if(input.acceptLicense!==true) return null;
  const selected=input.manual===true ? result.manualOptions.find(m=>m.id===input.id) :
    recommendManual(result,result.models).recommendation;
  return selected?.id===input.id && !selected.installed ? catalog.find(m=>m.id===input.id) : null;
}

export { download };

// Publish only verified files. A hard link fails safely if another install won the race.
export async function install(model, directory, report, source = download) {
  if(model.files) return installPack(model,directory,report,source);
  const destination = join(directory, model.name);
  const partial = join(directory, '.' + randomUUID() + '.part');
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    if (await stat(destination).then(() => true, () => false)) throw Error('File already exists. Check your ComfyUI folder and refresh ComfyUI.');
    const stream = await source(model);
    const file = await open(partial, "wx", 0o600);
    await pipeline(stream, async function* (chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (bytes > model.size) throw Error('Download larger than expected.');
        hash.update(chunk);
        report(Math.min(99, Math.floor(bytes * 100 / model.size)));
        yield chunk;
      }
    }, file.createWriteStream());
    if (bytes !== model.size || hash.digest('hex') !== model.sha) throw Error('Download failed size or SHA-256 verification.');
    await link(partial, destination);
    report(100);
  } finally { await rm(partial, { force: true }); }
}
