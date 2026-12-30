// The npm release appends its own AudioWorklet to the embedded WASM factory.
// Expose the same factory to FreeCut's queued preview and its offline renderer.
const adapter = '../../../../patches/timing-adapter'

export default function timing() {
  return {
    name: 'studio-editor-audio-timing',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['signalsmith-stretch'] } }),
    transform(source, id) {
      // Vite serves a URL wrapper for ?worker&url. Patch only the worklet itself.
      if (/[?&](?:worker|sharedworker|url|raw)\b/.test(id)) return
      source = source.replace(/\r\n/g, '\n')
      const path = id.split('?')[0]
      if (path.endsWith('/signalsmith-stretch/SignalsmithStretch.mjs')) {
        const start = source.indexOf('var SignalsmithStretch =')
        const end = source.indexOf("if (typeof exports === 'object'")
        if (start < 0 || end <= start) this.error('Check the Signalsmith Stretch 1.3.2 WASM entry point')
        return source.slice(start, end) + '\nexport default SignalsmithStretch'
      }
      if (!path.includes('/vendor/freecut/src/runtime/')) return
      const patch = (pattern, replacement) => {
        const next = source.replace(pattern, replacement)
        if (next === source) this.error(`FreeCut audio patch no longer matches ${path}: ${pattern}`)
        source = next
      }
      if (path.endsWith('/worklets/soundtouch-preview-processor.worklet.ts')) {
        patch(/^import .*time-stretch'$/m, `import { PreviewFilter } from '${adapter}'`)
        patch(/private readonly processor = [\s\S]*?(?=private scratch = )/,
          'private readonly filter = new PreviewFilter(this.source, sampleRate)\n  ')
        patch(/this\.processor\.(tempo|pitch)/g, 'this.filter.$1')
        patch(/\s+this\.processor\.rate = 1/, '')
      } else if (path.endsWith('/components/soundtouch-worklet-audio.tsx')) {
        patch('node.connect(graph.sourceInputNode)', `
          node.onprocessorerror = () => {
            if (cancelled) return
            teardownNode()
            setFallbackRequested(true)
          }
          node.connect(graph.sourceInputNode)`)
      } else if (path.endsWith('/renderer/audio/dsp.ts')) {
        patch('sampleRate: number,\n): Promise<Float32Array[]>', 'sampleRate: number,\n  signal?: AbortSignal,\n): Promise<Float32Array[]>')
        patch(/  try {\s+const timeStretch = await import\([\s\S]*?(?=^})/m, `  try {
    const { renderAudio } = await import('${adapter}')
    return await renderAudio(channels, sampleRate, speed, getAudioPitchRatioFromSemitones(pitchShiftSemitones), signal)
  } catch (cause) {
    signal?.throwIfAborted()
    const error = new Error('Could not apply audio speed or pitch. Reload the editor and retry the export.', { cause })
    error.name = 'AudioTimingError'
    throw error
  }
`)
      } else if (path.endsWith('/renderer/audio/pipeline.ts')) {
        patch(/(await applySpeedAndPitch\([\s\S]*?decoded\.sampleRate,)/, '$1\n          signal,')
        // The default decode recovery skips an entire clip, losing its sound.
        patch('} catch (error) {\n      log.error', `} catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Error && error.name === 'AudioTimingError') throw error
      log.error`)
      } else return
      return { code: source, map: null }
    },
  }
}
