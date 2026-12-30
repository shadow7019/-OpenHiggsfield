// Leave the renderer and storage source updateable. These are the host's
// lifecycle hooks and codec selection, including for FreeCut's render workers.
const EXPORT_COMPAT = '../../../../../../apps/web/src/features/editor/export-compat.ts'

function replaceStrict(plugin, file, source, pattern, replacement) {
  const next = source.replace(pattern, replacement)
  if (next === source) plugin.error(`Studio editing-room patch no longer matches ${file}: ${pattern}`)
  return next
}

export default function studio() {
  return {
    name: 'studio-editing-room',
    enforce: 'pre',
    transform(source, id) {
      if (!id.includes('/vendor/freecut/src/')) return
      source = source.replace(/\r\n/g, '\n')
      const path = id.split('?')[0]
      if (path.endsWith('/index.css')) {
        return source.replace("@import 'tailwindcss';", "@import 'tailwindcss' source('./');")
      }
      if (path.endsWith('/audio-encoder-support.ts')) {
        return source.replace(/let aacRegistrationPromise[\s\S]*?export async function ensureAudioEncoderSupport/, 'export async function ensureAudioEncoderSupport')
          .replace(/if \(codec !== 'aac'\)[\s\S]*?return await canEncodeAudio\(codec, config\)/, 'return false')
      }
      if (path.endsWith('/ac3-decoder.ts')) {
        return source.replace(/export async function ensureAc3DecoderRegistered[\s\S]*$/, `
          export async function ensureAc3DecoderRegistered() {
            throw new Error('This browser cannot decode Dolby audio. Import a copy with AAC or PCM sound.')
          }`)
      }
      if (path.endsWith('/canvas-render-orchestrator.ts')) {
        return source.replace(/async function registerMp3EncoderIfNeeded[\s\S]*?async function assertAudioOnlyEncoderSupported/, 'async function assertAudioOnlyEncoderSupported')
          .replace('await registerMp3EncoderIfNeeded(settings.container)', '')
      }
      if (path.endsWith('/client-renderer.ts')) {
        let code = source
        code = replaceStrict(
          this,
          'runtime/renderer/client-renderer.ts',
          code,
          `  if (container === 'mp4' || container === 'mov') {\n    if (codec === 'avc') return \`video/\${container}; codecs="avc1.42E01E"\`\n    if (codec === 'hevc') return \`video/\${container}; codecs="hvc1.1.6.L93.B0"\`\n    return \`video/\${container}\`\n  }`,
          `  if (container === 'mp4' || container === 'mov') {\n    const mimeBase = container === 'mov' ? 'video/quicktime' : 'video/mp4'\n    if (codec === 'avc') return \`\${mimeBase}; codecs="avc1.42E01E"\`\n    if (codec === 'hevc') return \`\${mimeBase}; codecs="hvc1.1.6.L93.B0"\`\n    return mimeBase\n  }`,
        )
        return code
      }
      if (path.endsWith('/export-preflight.ts')) {
        let code = source
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          "import type { SmartCopyAssessment } from './smart-copy'",
          `import type { SmartCopyAssessment } from './smart-copy'\nimport { canContainerPassthroughAudio, type ExportAudioCodec, type ExportVideoContainer } from '${EXPORT_COMPAT}'`,
        )
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          '  audioEncoderSupported?: boolean\n',
          '  audioEncoderSupported?: boolean\n  supportedAudioCodecs?: ExportAudioCodec[]\n  hasAudibleAudio?: boolean\n  passthroughAudioCodec?: string | null\n',
        )
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          `async function assessVideoAudioCodec(\n  clientSettings: ClientExportSettings,\n  tracks: TimelineTrack[],\n  audioEncoderSupported?: boolean,\n): Promise<ExportPreflightCheck | null> {\n  if (clientSettings.mode !== 'video' || !hasAudibleItem(tracks)) return null\n\n  const audioCodec = getDefaultAudioCodec(clientSettings.container)\n  const isSupported =\n    audioEncoderSupported ??\n    (await ensureAudioEncoderSupport(audioCodec, {\n      bitrate: clientSettings.audioBitrate ?? 192_000,\n      numberOfChannels: 2,\n      sampleRate: 48_000,\n    }))`,
          `async function assessVideoAudioCodec(\n  clientSettings: ClientExportSettings,\n  tracks: TimelineTrack[],\n  audioEncoderSupported?: boolean,\n  supportedAudioCodecs?: ExportAudioCodec[],\n  hasAudibleAudio?: boolean,\n  passthroughAudioCodec?: string | null,\n): Promise<ExportPreflightCheck | null> {\n  if (clientSettings.mode !== 'video' || !(hasAudibleAudio ?? hasAudibleItem(tracks))) return null\n\n  const audioCodec = getDefaultAudioCodec(clientSettings.container)\n  const passthroughReady = canContainerPassthroughAudio(\n    clientSettings.container as ExportVideoContainer,\n    passthroughAudioCodec,\n  )\n  const isSupported =\n    passthroughReady ||\n    (audioEncoderSupported ??\n      (supportedAudioCodecs !== undefined\n        ? supportedAudioCodecs.includes(audioCodec)\n        : await ensureAudioEncoderSupport(audioCodec, {\n            bitrate: clientSettings.audioBitrate ?? 192_000,\n            numberOfChannels: 2,\n            sampleRate: 48_000,\n          })))`,
        )
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          `  audioEncoderSupported,\n  brokenMediaIds = [],`,
          `  audioEncoderSupported,\n  supportedAudioCodecs,\n  hasAudibleAudio,\n  passthroughAudioCodec,\n  brokenMediaIds = [],`,
        )
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          `  const smartCopyActive = settings.smartCopy !== false && smartCopyAssessment?.eligible === true`,
          `  const smartCopyActive = settings.mode === 'video' && settings.smartCopy !== false && smartCopyAssessment?.eligible === true`,
        )
        code = replaceStrict(
          this,
          'features/export/utils/export-preflight.ts',
          code,
          `  appendFormatReadinessCheck(\n    checks,\n    { ...resolved, clientSettings: resolved.clientSettings },\n    smartCopyActive,\n  )\n\n  if (!smartCopyActive) {\n    const audioCodecCheck = await assessVideoAudioCodec(\n      resolved.clientSettings,\n      tracks,\n      audioEncoderSupported,\n    )\n    if (audioCodecCheck) checks.push(audioCodecCheck)\n  }`,
          `  if (!smartCopyActive && resolved.clientSettings.mode === 'audio') {\n    const audioCodec = resolved.clientSettings.audioCodec ?? getDefaultAudioCodec(resolved.clientSettings.container)\n    const audioSupported =\n      audioCodec === 'pcm-s16'\n        ? true\n        : (audioEncoderSupported ??\n            (supportedAudioCodecs !== undefined\n              ? supportedAudioCodecs.includes(audioCodec)\n              : await ensureAudioEncoderSupport(audioCodec, {\n                  bitrate: resolved.clientSettings.audioBitrate ?? 192_000,\n                  numberOfChannels: 2,\n                  sampleRate: 48_000,\n                })))\n    if (!audioSupported) {\n      checks.push({\n        id: 'audio-codec-unavailable',\n        severity: 'error',\n        titleKey: 'export.preflight.checks.audio-codec-unavailable.title',\n        detailKey: 'export.preflight.checks.audio-codec-unavailable.detail',\n        detailParams: {\n          codec: audioCodec.toUpperCase(),\n          container: resolved.clientSettings.container.toUpperCase(),\n        },\n        fixKey: 'export.preflight.checks.audio-only-codec-unavailable.fix',\n        fixParams: {\n          defaultValue: 'Choose WAV (lossless) instead, or use a browser with AAC encoding.',\n        },\n      })\n    } else {\n      appendFormatReadinessCheck(\n        checks,\n        { ...resolved, clientSettings: resolved.clientSettings },\n        smartCopyActive,\n      )\n    }\n  } else {\n    appendFormatReadinessCheck(\n      checks,\n      { ...resolved, clientSettings: resolved.clientSettings },\n      smartCopyActive,\n    )\n  }\n\n  if (!smartCopyActive) {\n    const audioCodecCheck = await assessVideoAudioCodec(\n      resolved.clientSettings,\n      tracks,\n      audioEncoderSupported,\n      supportedAudioCodecs,\n      hasAudibleAudio,\n      passthroughAudioCodec,\n    )\n    if (audioCodecCheck) checks.push(audioCodecCheck)\n  }`,
        )
        return code
      }
      if (path.endsWith('/export-dialog.tsx')) {
        let code = source.replaceAll("'mp3'", "'wav'")
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          "import { useBrokenMediaIds, useMediaMetadataById } from '../deps/media-library'",
          `import { getMediaFileById, useBrokenMediaIds, useMediaMetadataById } from '../deps/media-library'\nimport { useCompositionsStore } from '@/features/export/deps/timeline-compositions'\nimport { convertTimelineToComposition } from '../utils/timeline-to-composition'\nimport { ensureAudioEncoderSupport } from '@/shared/media/audio-encoder-support'\nimport {\n  analyzeExportAudio,\n  confirmAudioPassthroughCodec,\n  findCompatibleActivePresetId,\n  probeSupportedAudioCodecs,\n  resolveAudioContainerFallback,\n  resolveExportAudioBitrate,\n  resolveExportPresetTarget,\n  resolveVideoContainerOptionsWithAudio,\n  shouldDisableExportActions,\n  type ExportAudioCodec,\n} from '${EXPORT_COMPAT}'`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const smartCopyWillRun = settings.smartCopy !== false && smartCopyAssessment.eligible`,
          `  const smartCopyWillRun = exportMode === 'video' && settings.smartCopy !== false && smartCopyAssessment.eligible`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const preflightComposition = useMemo<CompositionInputProps>(\n    () => ({\n      fps,\n      durationInFrames: exportRange.duration,\n      width: projectWidth,\n      height: projectHeight,\n      tracks,\n      transitions,\n      keyframes,\n    }),\n    [exportRange.duration, fps, keyframes, projectHeight, projectWidth, tracks, transitions],\n  )`,
          `  const effectiveInPoint = renderWholeProject || !hasInOutPoints ? null : inPoint\n  const effectiveOutPoint = renderWholeProject || !hasInOutPoints ? null : outPoint\n\n  const preflightComposition = useMemo<CompositionInputProps>(() => {\n    const built = convertTimelineToComposition(\n      tracks,\n      items,\n      transitions,\n      fps,\n      projectWidth,\n      projectHeight,\n      effectiveInPoint,\n      effectiveOutPoint,\n      keyframes,\n      exportable.backgroundColor,\n      exportable.busAudioEq,\n      exportable.masterBusDb,\n    )\n    return { ...built, durationInFrames: exportRange.duration }\n  }, [\n    effectiveInPoint,\n    effectiveOutPoint,\n    exportRange.duration,\n    exportable.backgroundColor,\n    exportable.busAudioEq,\n    exportable.masterBusDb,\n    fps,\n    items,\n    keyframes,\n    projectHeight,\n    projectWidth,\n    tracks,\n    transitions,\n  ])\n\n  const exportAudioAnalysis = useMemo(\n    () =>\n      analyzeExportAudio(preflightComposition, {\n        getComposition: (id) => useCompositionsStore.getState().getComposition(id),\n        brokenMediaIds,\n      }),\n    [brokenMediaIds, open, preflightComposition],\n  )`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  // Which preset (if any) the current settings exactly match. null = "Custom".\n  const activePresetId = useMemo(\n    () => findActivePresetId(videoContainer, settings, projectWidth, projectHeight),\n    [videoContainer, settings, projectWidth, projectHeight],\n  )\n\n  const applyPreset = (preset: ExportPreset) => {\n    setVideoContainer(preset.container)\n    setSettings((prev) => ({\n      ...prev,\n      codec: preset.codec,\n      quality: preset.quality,\n      rateControl: 'auto',\n      videoBitrate: undefined,\n      smartCopy: true,\n      resolution: scaledResolution(projectWidth, projectHeight, preset.scale),\n    }))\n  }`,
          '  void findActivePresetId',
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const [supportedVideoCodecs, setSupportedVideoCodecs] = useState<ClientCodec[] | null>(null)\n  const [isCheckingVideoSupport, setIsCheckingVideoSupport] = useState(false)\n  const [videoSupportError, setVideoSupportError] = useState<string | null>(null)`,
          `  const [supportedVideoCodecs, setSupportedVideoCodecs] = useState<ClientCodec[] | null>(null)\n  const [isCheckingVideoSupport, setIsCheckingVideoSupport] = useState(false)\n  const [videoSupportError, setVideoSupportError] = useState<string | null>(null)\n  const [supportedAudioCodecs, setSupportedAudioCodecs] = useState<ExportAudioCodec[] | null>(null)\n  const [isCheckingAudioSupport, setIsCheckingAudioSupport] = useState(false)\n  const [confirmedPassthrough, setConfirmedPassthrough] = useState<{\n    key: string | null\n    codec: string | null\n  }>({ key: null, codec: null })`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const videoContainerOptions = useMemo(\n    () => getVideoContainerOptions(supportedVideoCodecs, t),\n    [supportedVideoCodecs, t],\n  )\n\n  const codecOptions = useMemo(\n    () => getVideoCodecOptions(supportedVideoCodecs, videoContainer),\n    [supportedVideoCodecs, videoContainer],\n  )\n\n  const hasCapabilityData = supportedVideoCodecs !== null && !videoSupportError\n  const hasSupportedVideoPath = videoContainerOptions.some((option) => option.supported)\n  useEffect(() => {\n    if (exportMode !== 'video' || !hasCapabilityData) return\n\n    const nextContainer = resolveSupportedContainer(videoContainerOptions, videoContainer)\n    if (nextContainer === null) return\n\n    setVideoContainer(nextContainer)\n  }, [exportMode, hasCapabilityData, videoContainer, videoContainerOptions])`,
          `  const resolvedAudioBitrate = resolveExportAudioBitrate(\n    exportMode,\n    settings.quality,\n    previewClientSettings.audioBitrate,\n  )\n\n  useEffect(() => {\n    if (!open || view !== 'settings') return\n\n    let cancelled = false\n    setIsCheckingAudioSupport(true)\n    setSupportedAudioCodecs(null)\n\n    void probeSupportedAudioCodecs(ensureAudioEncoderSupport, resolvedAudioBitrate)\n      .then((codecs) => {\n        if (!cancelled) setSupportedAudioCodecs(codecs)\n      })\n      .catch(() => {\n        if (!cancelled) setSupportedAudioCodecs(['pcm-s16'])\n      })\n      .finally(() => {\n        if (!cancelled) setIsCheckingAudioSupport(false)\n      })\n\n    return () => {\n      cancelled = true\n    }\n  }, [exportMode, open, resolvedAudioBitrate, view])\n\n  const passthroughCandidate = exportMode === 'video' && !smartCopyWillRun ? exportAudioAnalysis.passthroughCandidate : null\n  const passthroughKey = passthroughCandidate\n    ? \`\${passthroughCandidate.itemId}:\${passthroughCandidate.mediaId ?? ''}:\${passthroughCandidate.src ?? ''}\`\n    : null\n\n  useEffect(() => {\n    if (!open || view !== 'settings' || !passthroughCandidate || !passthroughKey) {\n      setConfirmedPassthrough({ key: null, codec: null })\n      return\n    }\n\n    let cancelled = false\n    void confirmAudioPassthroughCodec(passthroughCandidate, async (candidate) => {\n      const blob = candidate.mediaId ? await getMediaFileById(candidate.mediaId) : null\n      const mediabunny = await import('mediabunny')\n      const source = blob\n        ? new mediabunny.BlobSource(blob)\n        : candidate.src && /^(blob|data):/.test(candidate.src)\n          ? new mediabunny.UrlSource(candidate.src)\n          : null\n      if (!source) return null\n      const input = new mediabunny.Input({ formats: mediabunny.ALL_FORMATS, source })\n      try {\n        const track = await input.getPrimaryAudioTrack()\n        if (!track) return null\n        const codec = await track.getCodec()\n        const firstTimestamp = await track.getFirstTimestamp()\n        return { codec, firstTimestamp }\n      } finally {\n        input.dispose()\n      }\n    }).then((codec) => {\n      if (!cancelled) setConfirmedPassthrough({ key: passthroughKey, codec })\n    })\n\n    return () => {\n      cancelled = true\n    }\n  }, [open, passthroughCandidate, passthroughKey, view])\n\n  const isPassthroughProbePending =\n    passthroughKey !== null && confirmedPassthrough.key !== passthroughKey\n  const confirmedPassthroughAudioCodec =\n    passthroughKey !== null && confirmedPassthrough.key === passthroughKey\n      ? confirmedPassthrough.codec\n      : null\n\n  const needsMuxedAudio = exportAudioAnalysis.hasAudibleAudio && !smartCopyWillRun\n  const videoContainerOptions = useMemo(\n    () =>\n      resolveVideoContainerOptionsWithAudio(\n        getVideoContainerOptions(supportedVideoCodecs, t),\n        supportedAudioCodecs,\n        needsMuxedAudio,\n        confirmedPassthroughAudioCodec,\n      ),\n    [\n      confirmedPassthroughAudioCodec,\n      needsMuxedAudio,\n      supportedAudioCodecs,\n      supportedVideoCodecs,\n      t,\n    ],\n  )\n\n  const codecOptions = useMemo(\n    () => getVideoCodecOptions(supportedVideoCodecs, videoContainer),\n    [supportedVideoCodecs, videoContainer],\n  )\n\n  const activePresetId = useMemo(\n    () =>\n      findCompatibleActivePresetId(\n        EXPORT_PRESETS,\n        videoContainer,\n        settings,\n        projectWidth,\n        projectHeight,\n        videoContainerOptions,\n        supportedVideoCodecs,\n      ),\n    [\n      projectHeight,\n      projectWidth,\n      settings,\n      supportedVideoCodecs,\n      videoContainer,\n      videoContainerOptions,\n    ],\n  )\n\n  const applyPreset = (preset: ExportPreset) => {\n    const target = resolveExportPresetTarget(preset, videoContainerOptions, supportedVideoCodecs)\n    setVideoContainer(target.container)\n    setSettings((prev) => ({\n      ...prev,\n      codec: target.codec,\n      quality: preset.quality,\n      rateControl: 'auto',\n      videoBitrate: undefined,\n      smartCopy: true,\n      resolution: scaledResolution(projectWidth, projectHeight, preset.scale),\n    }))\n  }\n\n  const hasCapabilityData =\n    supportedVideoCodecs !== null &&\n    (!needsMuxedAudio || (supportedAudioCodecs !== null && !isPassthroughProbePending)) &&\n    !videoSupportError\n  const hasSupportedVideoPath = videoContainerOptions.some((option) => option.supported)\n\n  const pendingContainerFallback =\n    exportMode === 'video' && hasCapabilityData && !smartCopyWillRun\n      ? resolveSupportedContainer(videoContainerOptions, videoContainer)\n      : null\n  useEffect(() => {\n    if (pendingContainerFallback === null) return\n\n    setVideoContainer(pendingContainerFallback)\n  }, [pendingContainerFallback])\n\n  const pendingAudioFallback =\n    exportMode === 'audio' && supportedAudioCodecs !== null\n      ? resolveAudioContainerFallback(audioContainer, supportedAudioCodecs)\n      : null\n  useEffect(() => {\n    if (pendingAudioFallback === null) return\n    setAudioContainer(pendingAudioFallback)\n  }, [pendingAudioFallback])`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const fallbackCodec = smartCopyWillRun ? null : resolveFallbackCodec(codecOptions, settings.codec)`,
          `  const fallbackCodec =\n    smartCopyWillRun || pendingContainerFallback !== null\n      ? null\n      : resolveFallbackCodec(codecOptions, settings.codec)\n\n  const isVideoProbePending =\n    exportMode === 'video' &&\n    !smartCopyWillRun &&\n    (isCheckingVideoSupport || (supportedVideoCodecs === null && !videoSupportError))\n  const isAudioProbePending =\n    isPassthroughProbePending ||\n    ((exportMode === 'audio' || needsMuxedAudio) &&\n      (isCheckingAudioSupport || supportedAudioCodecs === null))\n  const isFallbackPending =\n    pendingContainerFallback !== null || fallbackCodec !== null || pendingAudioFallback !== null`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `    if (exportMode === 'video' && supportedVideoCodecs === null && !videoSupportError) {\n      setPreflight(null)\n      return\n    }`,
          `    if (isVideoProbePending || isAudioProbePending || isFallbackPending) {\n      setPreflight(null)\n      return\n    }`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `    void assessExportPreflight({\n      settings: settingsForPreflight,\n      fps,\n      composition: preflightComposition,\n      durationFrames: exportRange.duration,\n      supportedVideoCodecs: supportedVideoCodecs ?? [],\n      brokenMediaIds,\n      smartCopyAssessment,\n    }).then((result) => {`,
          `    void assessExportPreflight({\n      settings: settingsForPreflight,\n      fps,\n      composition: preflightComposition,\n      durationFrames: exportRange.duration,\n      supportedVideoCodecs: supportedVideoCodecs ?? [],\n      supportedAudioCodecs: supportedAudioCodecs ?? undefined,\n      hasAudibleAudio: exportAudioAnalysis.hasAudibleAudio,\n      passthroughAudioCodec: confirmedPassthroughAudioCodec,\n      brokenMediaIds,\n      smartCopyAssessment: exportMode === 'video' ? smartCopyAssessment : undefined,\n    }).then((result) => {`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `    supportedVideoCodecs,\n    videoContainer,\n    videoSupportError,\n    view,\n  ])`,
          `    confirmedPassthroughAudioCodec,\n    exportAudioAnalysis.hasAudibleAudio,\n    isAudioProbePending,\n    isFallbackPending,\n    isVideoProbePending,\n    supportedAudioCodecs,\n    supportedVideoCodecs,\n    videoContainer,\n    videoSupportError,\n    view,\n  ])`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `  const exportActionsDisabled = areExportActionsDisabled({\n    exportMode,\n    smartCopyWillRun,\n    hasSupportedVideoPath,\n    isCheckingVideoSupport,\n    preflightBlocksExport,\n  })`,
          `  void areExportActionsDisabled\n  const exportActionsDisabled = shouldDisableExportActions({\n    exportMode,\n    smartCopyWillRun,\n    hasSupportedVideoPath,\n    isVideoProbePending,\n    isAudioProbePending,\n    isFallbackPending,\n    isPreflightPending: preflight === null,\n    preflightBlocksExport,\n  })`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-dialog.tsx',
          code,
          `            audio={{\n              settings,\n              setSettings,\n              container: audioContainer,\n              setContainer: setAudioContainer,\n            }}`,
          `            audio={{\n              settings,\n              setSettings,\n              container: audioContainer,\n              setContainer: setAudioContainer,\n              supportedAudioCodecs,\n            }}`,
        )
        return code
      }
      if (path.endsWith('/export-audio-settings.tsx')) {
        let code = source.replace(/^.*value: 'mp3'.*$/m, '')
        code = replaceStrict(
          this,
          'features/export/components/export-audio-settings.tsx',
          code,
          "import type { ClientAudioContainer } from '../deps/renderer'",
          `import type { ClientAudioContainer } from '../deps/renderer'\nimport { isAudioContainerSupported, type ExportAudioCodec } from '${EXPORT_COMPAT}'`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-audio-settings.tsx',
          code,
          `  container: ClientAudioContainer\n  setContainer: Dispatch<SetStateAction<ClientAudioContainer>>\n}`,
          `  container: ClientAudioContainer\n  setContainer: Dispatch<SetStateAction<ClientAudioContainer>>\n  supportedAudioCodecs?: ExportAudioCodec[] | null\n}`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-audio-settings.tsx',
          code,
          `  container,\n  setContainer,\n}: ExportAudioSettingsProps)`,
          `  container,\n  setContainer,\n  supportedAudioCodecs = null,\n}: ExportAudioSettingsProps)`,
        )
        code = replaceStrict(
          this,
          'features/export/components/export-audio-settings.tsx',
          code,
          `<SelectItem key={option.value} value={option.value}>`,
          `<SelectItem key={option.value} value={option.value} disabled={!isAudioContainerSupported(option.value as ClientAudioContainer, supportedAudioCodecs)}>`,
        )
        return code
      }
      if (path.endsWith('/media-library-service.ts')) {
        return source.replace('private async importMediaFileToOpfs(', 'async importMediaFileToOpfs(')
      }
      if (path.endsWith('/features/editor/components/editor.tsx')) {
        return source.replace('await loadTimeline(projectId, { allowProjectUpgrade: migration.requiresUpgrade })',
          `$&
           if (!cancelled) window.dispatchEvent(new Event('room:loaded'))`)
          .replace("logger.error('Failed to load timeline:', error)", "window.dispatchEvent(new CustomEvent('room:failed', { detail: error }))")
      }
      if (path.endsWith('/timeline-persistence.ts')) {
        return source.replace('event.success({ updatedAt, thumbnailId })',
          "window.dispatchEvent(new Event('room:saved')); $&")
      }
      if (path.endsWith('/use-client-render.ts')) {
        return source.replace('setResult(finalResult)', "$&; window.dispatchEvent(new CustomEvent('room:rendered', { detail: finalResult.blob }))")
      }
      if (path.endsWith('/use-render-queue-runner.ts')) {
        return source.replace(/const saved = await saveExportFile\(job.projectId, job.fileName, ([\w.]+)\)/g,
          "$&; window.dispatchEvent(new CustomEvent('room:rendered', { detail: $1 }))")
      }
    },
  }
}
