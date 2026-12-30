// Keep the pinned editor intact. Patch its entry points before Vite discovers
// dynamic imports and workers, including imports in conditionally mounted panels.
const unavailable = "() => { throw new Error('This tool requires a model outside the editor.') }"
const modelWorker = [
  [/^import .*Worker from '.*\?worker'$/m],
  [/return new \w+Worker\(\)/, "throw new Error('This tool requires a model outside the editor.')"],
]
const videoWorker = [
  [/createWorker: \(\) =>[\s\S]*?(?=setupWorker:)/, `createWorker: ${unavailable},\n    `],
]

const edits = {
  'app/route-error.tsx': [
    [/^import { FreeCutLogo } .*$/m],
    [/<FreeCutLogo .*?\/>/, '<strong>OpenHiggsfield</strong>'],
  ],
  'features/editor/components/toolbar.tsx': [
    [/^import { (DiscordIcon|DISCORD_INVITE_URL|WhatsNewDialog|hasUnseenChangelog|LocalInferenceStatusPill|ProjectDebugPanel|useDebugStore) } .*$/gm],
    [/^  const \[(showWhatsNewDialog|hasUnseenWhatsNew),.*$/gm],
    [/useEffect\(\(\) => {\s+setHasUnseenWhatsNew\(hasUnseenChangelog\(\)\)\s+}, \[\]\)/],
    [/const openWhatsNew = [\s\S]*?(?=const handleBackClick)/],
    [/<LocalInferenceStatusPill \/>/],
    [/<WhatsNewDialog .*?\/>/],
    // Keep settings, shortcuts, language, project navigation, save and export.
    [/{import\.meta\.env\.DEV &&[\s\S]*?{hasUnseenWhatsNew &&[\s\S]*?<\/Button>/],
    [/function DebugPopover\([\s\S]*$/],
  ],
  'features/editor/components/editor.tsx': [
    [/^import { useTtsGenerateDialogStore } .*$/m],
    [/^  (importFillerRemovalDialog|useFillerRemovalDialogStore),$/gm],
    [/^const Lazy(TtsGenerate|FillerRemoval)Dialog = lazy\([\s\S]*?^\)$/gm],
    [/^  const (ttsGenerateDialogOpen|fillerRemovalOpen) = .*$/gm],
    [/{(ttsGenerateDialogOpen|fillerRemovalOpen) && \([\s\S]*?\n      \)}/g],
    [/\.freecut\.zip/g, '.studio.zip'],
  ],
  'features/editor/deps/timeline-ui-contract.ts': [
    [/^export const importFillerRemovalDialog = .*$/m],
  ],
  'features/editor/components/media-sidebar.tsx': [
    [/^import { (importTranscriptEditorPanel|LottieBrowserPanel) } .*$/gm],
    [/const LazyAiPanel =[\s\S]*?^\)$/m],
    [/const \[aiTabActivated,[\s\S]*?}, \[activeTab\]\)/],
    [/^    { id: '(lottie|transcript|ai)' .*$/gm],
    [/{\/\* Lottie Browser Tab \*\/}[\s\S]*?(?=\n          <\/>\n        <\/div>\n        {\/\* Resize Handle)/],
  ],
  'config/editor-workspaces.ts': [
    // Restore older layouts to a visible tab.
    [/^  (\| )?'(lottie|transcript|ai)',?$/gm],
  ],
  'features/editor/components/settings-dialog.tsx': [
    [/^  { id: 'ai', .*$/m],
    [/{activeSection === 'ai' && [\s\S]*?(?={activeSection === 'timeline')/],
  ],
  'features/editor/hooks/use-editor-hotkeys.ts': [
    [/^import { useSceneBrowserStore } .*$/m],
    [/\/\/ Open Scene Browser:[\s\S]*?(?=\/\/ Workspace switching:)/],
  ],
  'config/hotkeys.ts': [[/^  OPEN_SCENE_BROWSER: .*$/gm]],
  'features/settings/components/hotkey-editor-sections.ts': [
    [/{\s+labelKey: "projects.settings.hotkeys.items.openSceneBrowser",[\s\S]*?},/],
  ],
  'features/settings/components/hotkey-editor.tsx': [['freecut-hotkeys-', 'studio-hotkeys-']],
  'features/project-bundle/types/bundle.ts': [[/\.freecut\.zip/g, '.studio.zip']],
  'features/project-bundle/services/json-export-service.ts': [['.freecut.json', '.studio.json']],
  'features/project-bundle/services/json-import-service.ts': [['.json,.freecut.json', '.json']],

  // File imports, linked files, local animations, proxy generation and
  // extraction of embedded subtitles still use the original media library.
  'features/media-library/components/media-library.tsx': [
    [/^import { importSceneBrowserPanel, useSceneBrowserStore } .*$/m],
    [/const LazySceneBrowserPanel =[\s\S]*?^\)$/m],
    [/const \[showImportUrlDialog,[\s\S]*?(?=\/\/ Store selectors)/],
    [/^  const importMediaFromUrl = .*$/m],
    [/const sceneBrowserOpen =[\s\S]*?(?=const mediaItemSize)/, 'const sceneBrowserOpen = false\n  '],
    [/const handleImportUrl =[\s\S]*?(?=const handleImportHandles)/],
    [/<HeaderActionTooltip label={t\('media.library.importMediaFromUrl'\)}>[\s\S]*?<\/HeaderActionTooltip>/],
    [/<Dialog\s+open={showImportUrlDialog}[\s\S]*?<\/Dialog>/],
    [/{sceneBrowserOpen && <div[\s\S]*?^          <\/div>$/m],
    [/{sceneBrowserOpen && \(\s+<Suspense[\s\S]*?<\/Suspense>\s+\)}/],
  ],
  'features/media-library/stores/media-import-actions.ts': [
    [/importMediaFromUrl: async [\s\S]*?(?=importHandles: async)/],
  ],
  'features/media-library/services/media-library-service.ts': [
    [/function parseMediaImportUrl\([\s\S]*?^}$/m],
    [/private async fetchMediaFromUrl\([\s\S]*?^  }$/m],
    [/async importMediaFromUrl\([\s\S]*?async importLottieFromUrl\([\s\S]*?^  }$/m],
  ],
  // Project files can contain source strings too. Media that reaches a
  // library's own URL loader must already be local, including inside workers.
  'infrastructure/browser/mediabunny-input-source.ts': [
    ['return new mb.UrlSource(src)', `
  if (!/^(blob|data):/.test(src)) throw new Error('Import the original media file from this device.')
  return new mb.UrlSource(src)`],
  ],
  'infrastructure/lottie/lottie-frame-provider.ts': [
    ['    ensureLottieWasm()', `
    if (config.src && !/^(blob|data):/.test(config.src)) {
      throw new Error('Import the animation file from this device.')
    }
    ensureLottieWasm()`],
  ],
  'features/media-library/components/media-card.tsx': [
    [/if \(showInterpolationGroup\)[\s\S]*?(?=if \(showEmbeddedSubtitleGroup\))/],
    [/if \(showAiGroup\)[\s\S]*?^  }$/m],
  ],
  'features/timeline/components/timeline-item/build-context-menu-props.ts': [
    [/^      (onGenerateAudioFromText|onRemoveFillers|onOpenCaptionDialog): .*$/gm],
  ],
  'features/timeline/deps/analysis.ts': [['return SCENE_VERIFICATION_MODEL_OPTIONS', 'return []']],
  'features/timeline/components/silence-removal-dialog.tsx': [
    [/<div className="grid grid-cols-2 gap-1 rounded-md bg-muted\/40 p-1">[\s\S]*?speechMode[\s\S]*?<\/div>/],
  ],
  'features/timeline/utils/silence-removal-preview.ts': [
    ['...settings,\n    paddingStartMs:', "...settings,\n    mode: 'signal',\n    paddingStartMs:"],
  ],

  // These services share stores with local editing features. Cut the worker
  // imports at the factories so saved projects cannot trigger a download.
  'features/media-library/services/upscale-service.ts': videoWorker,
  'features/media-library/services/frame-interpolation-service.ts': videoWorker,
  'infrastructure/upscale/index.ts': [[/^export { Anime4kUpscaler } .*$/m]],
  'infrastructure/interpolation/index.ts': [[/^export { clampRenderSize, RifeInterpolator } .*$/m]],
  'infrastructure/analysis/create-gemma-worker.ts': modelWorker,
  'infrastructure/analysis/create-lfm-worker.ts': modelWorker,
  'infrastructure/analysis/embeddings/create-clip-worker.ts': modelWorker,
  'infrastructure/analysis/embeddings/create-embeddings-worker.ts': modelWorker,
  'features/media-library/transcription/lib/transcription-worker-pool.ts': [
    [/const workerFactories:[\s\S]*?^}$/m, `const workerFactories = { whisper: ${unavailable}, parakeet: ${unavailable} }`],
  ],

  // Use the iframe's bundled faces and common system fonts. Preserve native
  // FontFaceSet loading so canvas measurements wait for the same fonts as preview.
  'shared/typography/font-catalog.ts': [
    [/export const DEFAULT_TEXT_FONT_FAMILY[\s\S]*$/, `
export const DEFAULT_TEXT_FONT_FAMILY = 'Inter Variable'
export const FONT_CATALOG = [
  'Inter Variable', 'Space Grotesk Variable', 'Arial', 'Georgia', 'Times New Roman', 'Courier New',
].map(family => ({ family, value: family, label: family.replace(/ Variable$/, ''), weights: [400, 700] }))
`],
  ],
  'shared/typography/font-loader.ts': [
    [/function buildGoogleFontsUrl\([\s\S]*?^}$/m],
    [/\/\/ Check if link already exists[\s\S]*?(?=\/\/ Wait for font to be ready)/],
  ],
  // Export workers have no access to the iframe's CSS fonts. Use the editor's
  // existing main-thread path for text, captions and nested compositions.
  'runtime/renderer/render-pipeline.ts': [
    ['const result = await renderInWorker(', `
    if (exportMode === 'video' && typeof document !== 'undefined' &&
        composition.tracks?.some(track => track.items?.some(item =>
          ['text', 'subtitle', 'composition'].includes(item.type) || item.transcriptCaptions?.enabled))) {
      await Promise.all(['Inter Variable', 'Space Grotesk Variable'].map(
        family => document.fonts.load('16px "' + family + '"')
      ))
      signal.throwIfAborted()
      const result = await renderOnMainThread(exportMode, clientSettings, composition, signal, onProgress)
      return { result, renderPath: 'main-thread' }
    }
    const result = await renderInWorker(`],
  ],
}

export default function offline() {
  return {
    name: 'studio-offline-editor',
    enforce: 'pre',
    // The dev dependency scanner can see imports before Vite runs transform.
    config: () => ({ optimizeDeps: { exclude: ['@huggingface/transformers', 'kokoro-js'] } }),
    transform(source, id) {
      const file = id.split('/vendor/freecut/src/')[1]?.split('?')[0]
      if (!file) return
      let code = source.replace(/\r\n/g, '\n')
      for (const [pattern, replacement = ''] of edits[file] ?? []) {
        const next = code.replace(pattern, replacement)
        if (next === code) this.error(`Offline editor patch no longer matches ${file}: ${pattern}`)
        code = next
      }
      if (file.startsWith('i18n/locales/') || file.endsWith('README.template.md') ||
          file.endsWith('use-caption-dialog-state.ts')) {
        code = code.replace(/(?<![.\w])freecut/gi, 'OpenHiggsfield')
      }
      if (file.endsWith('.ts')) {
        code = code.replace(/'Inter( Tight)?'|'Roboto'|'Manrope'/g, "'Inter Variable'")
          .replace(/'Space Grotesk'|'Anton'|'Bebas Neue'|'Orbitron'/g, "'Space Grotesk Variable'")
          .replace(/'Playfair Display'|'Roboto Slab'/g, "'Georgia'")
        // Workers don't inherit the iframe's document policy. Keep the guard
        // local to the vendored calls so the host studio can use its providers.
        if (code.includes('await fetch(')) {
          code = code.replaceAll('await fetch(', 'await fetchLocalMedia(') + `
function fetchLocalMedia(input, options) {
  return globalThis.fetch(input, { ...options, mode: 'same-origin', redirect: 'error' })
}
`
        }
      }
      if (/\.tsx?$/.test(file) && /['"`]https?:\/\/(?!www\.w3\.org\/)|['"](@huggingface\/transformers|kokoro-js|onnxruntime-web)['"]/.test(code)) {
        this.error(`Unexpected external dependency in offline editor: ${file}`)
      }
      if (code !== source) return { code, map: null }
    },
  }
}
