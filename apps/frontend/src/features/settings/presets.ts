import { defaultAutoPlayback, type AutoPlaybackSettings } from '@/store/auto-playback'

export type PresetId = NonNullable<AutoPlaybackSettings['preset']>
type Key = keyof AutoPlaybackSettings

/** Exactly these options belong to the Picture choice; everything else is left alone by it. */
export const presetKeys = ['enabled', 'preferredResolution', 'maxResolution', 'maxSizeGB', 'qualityWeight', 'sizeWeight'] as const satisfies Key[]
export const presets: Record<PresetId, { label: string; values: Pick<AutoPlaybackSettings, typeof presetKeys[number]> }> = {
  best: { label: 'Best picture', values: { enabled: true, preferredResolution: 2160, maxResolution: 2160, maxSizeGB: 0, qualityWeight: 90, sizeWeight: 10 } },
  // Today's numbers for new profiles, with picking turned on.
  balanced: { label: 'Balanced', values: { enabled: true, preferredResolution: 1080, maxResolution: 2160, maxSizeGB: 0, qualityWeight: 70, sizeWeight: 30 } },
  small: { label: 'Small files', values: { enabled: true, preferredResolution: 720, maxResolution: 1080, maxSizeGB: 10, qualityWeight: 30, sizeWeight: 90 } },
}
export const presetIds: PresetId[] = ['best', 'balanced', 'small']

/** Options on Fine tuning that count as "changed". The rest are ordinary choices on the Playback page. */
export const fineKeys = [
  ...presetKeys, 'codec', 'allowHdr', 'preferredAddon', 'cachedIndicator', 'excludeCam', 'allowUnknown', 'excludedWords',
  'recoveryAttempts', 'startupTimeoutSeconds', 'preferCompatible', 'learnSourceReliability',
  'prefetchNext', 'preferBingeGroup', 'nextEpisodeLeadSeconds', 'askStillWatching', 'ignoreStartSeconds', 'finishRemainingSeconds',
] as const satisfies Key[]
export type FineKey = typeof fineKeys[number]

/** The chosen preset, or the one these values happen to equal. Never guesses a near match. */
export function currentPreset(settings: AutoPlaybackSettings): PresetId | null {
  return settings.preset ?? presetIds.find(id => presetKeys.every(key => settings[key] === presets[id].values[key])) ?? null
}
export function startingValues(settings: AutoPlaybackSettings): AutoPlaybackSettings {
  const preset = currentPreset(settings)
  return { ...defaultAutoPlayback, ...(preset ? presets[preset].values : {}) }
}
export function changedKeys(settings: AutoPlaybackSettings): FineKey[] {
  const start = startingValues(settings)
  return fineKeys.filter(key => settings[key] !== start[key])
}
/** Fills in the preset's values, except those changed by hand, which stay until they are reset. */
export function choosePreset(settings: AutoPlaybackSettings, preset: PresetId): AutoPlaybackSettings {
  const changed = new Set<Key>(changedKeys(settings))
  const values = Object.fromEntries(presetKeys.filter(key => !changed.has(key)).map(key => [key, presets[preset].values[key]]))
  return { ...settings, ...values, preset }
}
export function resetKeys(settings: AutoPlaybackSettings, keys: readonly FineKey[]): AutoPlaybackSettings {
  const start = startingValues(settings)
  // Pin the starting point, or resetting could make the values match a different one.
  return { ...settings, preset: currentPreset(settings), ...Object.fromEntries(keys.map(key => [key, start[key]])) }
}

export function pictureLabel(settings: AutoPlaybackSettings) {
  const preset = currentPreset(settings)
  return preset ? presets[preset].label : settings.enabled ? 'Custom' : 'Not chosen'
}
export const resolutionLabel = (value: number) => value === 2160 ? '4K' : `${value}p`

/** One or two sentences that are true for whatever the values really are. */
export function pictureSummary(settings: AutoPlaybackSettings) {
  const { qualityWeight, sizeWeight, maxResolution, maxSizeGB } = settings
  const preferred = resolutionLabel(Math.min(settings.preferredResolution, maxResolution))
  const wish = sizeWeight > qualityWeight ? `prefers small files${qualityWeight ? ` around ${preferred}` : ''}`
    : qualityWeight ? `prefers ${preferred}` : 'has no preference for resolution or size'
  const limits = [
    ...(settings.preferredResolution < maxResolution || sizeWeight >= qualityWeight ? [resolutionLabel(maxResolution)] : []),
    ...(maxSizeGB ? [`${maxSizeGB} GB`] : []),
  ]
  const rule = `${wish}${limits.length ? `, up to ${limits.join(' and ')}` : ''}.`
  const unlabelled = settings.allowUnknown && (maxResolution < 2160 || maxSizeGB) ? ' Sources that don’t list those details can still be used.' : ''
  return settings.enabled ? rule[0].toUpperCase() + rule.slice(1) + unlabelled
    : `Sources stay in your addons’ order. When Wadi has to choose one itself, it ${rule}${unlabelled}`
}
