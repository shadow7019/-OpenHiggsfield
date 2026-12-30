import { modules } from './modules.mjs';
import { authenticatedApi, getComfyOrigin, readImage } from './transport.mjs';
export { graph } from './adapters/comfyui.mjs';

// The runner owns credential selection and the allowed API origin for each key.
const hosted = {
  fal: { key: 'FAL_KEY', origin: 'https://fal.run', scheme: 'Key' },
  replicate: { key: 'REPLICATE_API_TOKEN', origin: 'https://api.replicate.com', scheme: 'Bearer' },
  imagineart: { key: 'IMAGINEART_API_KEY', origin: 'https://api.imagine.art', scheme: 'Bearer' }
};
export const keys = Object.freeze(Object.fromEntries(Object.entries(hosted).map(([id, value]) => [id, value.key])));

export function createProviders(selected, env = process.env) {
  async function generate(input, pause = 1500) {
    const { provider, prompt } = input;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000) throw Error('Enter a prompt of 1–2000 characters.');
    if (provider === 'comfyui') return readImage(await selected.comfyui.generate(input, pause), getComfyOrigin(env));
    if (typeof provider !== 'string' || !Object.hasOwn(hosted, provider) || !env[keys[provider]]) throw Error('Provider key is missing.');
    if (input.image || input.mask !== undefined) throw Error('Reference images require ComfyUI.');
    const { origin, scheme, key } = hosted[provider];
    const api = authenticatedApi(origin, scheme + ' ' + env[key]);
    return readImage(await selected[provider].generate(prompt, api, pause));
  }
  return {
    generate,
    inventory: () => selected.comfyui.inventory(),
    configured: () => Object.keys(hosted).filter(id => env[keys[id]])
  };
}

export const { generate, inventory } = createProviders(modules);
