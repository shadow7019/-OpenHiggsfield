import { maskedGraph, selection } from '../workflows/masked-edit.mjs';
import { composeZImage, zImage, zImageAvailable } from '../workflows/z-image.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { randomInt, randomUUID } from 'node:crypto';
import { json, request, getComfyOrigin } from '../transport.mjs';

export async function inventory() {
  const base = getComfyOrigin();
  try {
    const [stats, info] = await Promise.all(['/system_stats','/object_info/CheckpointLoaderSimple'].map(path => request(base + path, {}, 3500)));
    const choices = info.CheckpointLoaderSimple.input.required.ckpt_name;
    const names = Array.isArray(choices[0]) ? choices[0] : choices[1].options;
    const models=names.filter(n=>/\.safetensors$/i.test(n));
    const complete=await zImageAvailable(name=>request(base+'/object_info/'+name,{},3500)).catch(()=>false);
    if(complete) models.unshift(zImage.name);
    return {comfy:true, devices:stats.devices,models};
  } catch { return { comfy: false, models: [] }; }
}

export function graph(input, uploaded, region) {
  return maskedGraph(imageGraph(input, uploaded), region);
}

function imageGraph({ model, prompt, width, height, seed, strength, quality }, uploaded) {
  if(model===zImage.name) return composeZImage({prompt,width,height,seed,strength,quality},uploaded);
  const node = (class_type, inputs) => ({ class_type, inputs });
  const max = model === 'v1-5-pruned-emaonly.safetensors' ? 512 : 1024;
  const edge = v => Math.max(256, Math.min(1536, Number(v) || max));
  const scale = Math.min(1, max / Math.max(edge(width), edge(height)));
  const fit = v => Math.max(256, Math.round(edge(v) * scale / 8) * 8);
  const dims = { width: fit(width), height: fit(height) };
  return {
    1: node('CheckpointLoaderSimple', { ckpt_name: model }),
    2: node('CLIPTextEncode', { clip: ['1',1], text: prompt }),
    3: node('CLIPTextEncode', { clip: ['1',1], text: '' }),
    ...(uploaded ? {
      8: node('LoadImage', { image: uploaded }),
      9: node('ImageScale', { image: ['8',0], upscale_method: 'lanczos', crop: 'center', ...dims }),
      4: node('VAEEncode', { pixels: ['9',0], vae: ['1',2] })
    } : { 4: node('EmptyLatentImage', { ...dims, batch_size: 1 }) }),
    5: node('KSampler', {
      model: ['1',0], positive: ['2',0], negative: ['3',0], latent_image: ['4',0],
      seed: Number.isSafeInteger(seed) && seed >= 0 ? seed : randomInt(2 ** 31),
      steps: 22, cfg: 7, sampler_name: 'euler', scheduler: 'normal',
      denoise: uploaded ? Math.min(1, Math.max(0.01, Number.isFinite(strength) ? strength : 0.65)) : 1
    }),
    6: node('VAEDecode', { samples: ['5',0], vae: ['1',2] }),
    7: node('SaveImage', { images: ['6',0], filename_prefix: 'Studio' })
  };
}

async function generate(input, pause) {
  const base = getComfyOrigin();
  const mask = selection(input);
  let uploaded, region;
  if (input.image) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(input.image);
    if (!match) throw Error('Invalid reference image.');
    const body = new FormData();
    body.append('image', new Blob([Buffer.from(match[2], 'base64')], { type: match[1] }), randomUUID() + '.' + match[1].split('/')[1]);
    uploaded = (await request(base + '/upload/image', { method: 'POST', body })).name;
    if (!uploaded) throw Error('ComfyUI did not accept the reference.');
  }
  if (mask) {
    const body = new FormData();
    body.append('image', new Blob([mask], {type: 'image/png'}), randomUUID() + '.png');
    region = (await request(base + '/upload/image', { method: 'POST', body })).name;
    if (!region) throw Error('The selection could not be loaded. Choose it again.');
  }
  const prompt=graph(input,uploaded,region);
  const save=Object.keys(prompt).find(id=>prompt[id].class_type==='SaveImage');
  const { prompt_id } = await request(base + '/prompt', json({ prompt }));
  if (!prompt_id) throw Error('ComfyUI rejected this checkpoint or graph.');
  for (let i = 0; i < 600; i++) {
    await wait(pause);
    const entry = (await request(base + '/history/' + encodeURIComponent(prompt_id)))[prompt_id];
    if (!entry) continue;
    if (entry.status?.status_str === 'error') throw Error('The picture could not finish. Close other GPU apps, then try a smaller size.');
    const file = entry.outputs?.[save]?.images?.[0];
    if (file) return base + '/view?' + new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: 'output' });
  }
  throw Error('ComfyUI timed out. Check its queue before retrying.');
}

export default {
  id: 'comfyui', contract: 'local-image/1', version: '1.0.0',
  inventory, generate
};
