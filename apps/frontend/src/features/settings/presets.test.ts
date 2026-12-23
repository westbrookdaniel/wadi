import { describe, expect, it } from 'vitest'
import { autoPlaybackSchema, defaultAutoPlayback, type AutoPlaybackSettings } from '@/store/auto-playback'
import { changedKeys, choosePreset, currentPreset, pictureLabel, pictureSummary, presetIds, presetKeys, presets, resetKeys } from './presets'

const make = (patch: Partial<AutoPlaybackSettings> = {}) => ({ ...defaultAutoPlayback, ...patch })

describe('presets', () => {
  it('fills in only its own values', () => {
    const before = make({ language: 'ja', codec: 'AV1', autoplayNext: true, cachedMode: 'only', cachedIndicator: '+' })
    for (const id of presetIds) {
      const after = choosePreset(before, id)
      expect(after).toEqual({ ...before, ...presets[id].values, preset: id })
      expect(autoPlaybackSchema.parse(after)).toEqual(after)
    }
    expect(Object.keys(presets.best.values).sort()).toEqual([...presetKeys].sort())
  })
  it('has distinct presets, so matching values never fit two', () => {
    for (const id of presetIds) expect(currentPreset(make(presets[id].values))).toBe(id)
  })
  it('keeps hand-made changes when switching, until they are reset', () => {
    const tuned = { ...choosePreset(make(), 'best'), maxSizeGB: 40, codec: 'HEVC' as const }
    expect(changedKeys(tuned)).toEqual(['maxSizeGB', 'codec'])
    const small = choosePreset(tuned, 'small')
    expect(small).toMatchObject({ preferredResolution: 720, maxResolution: 1080, maxSizeGB: 40, codec: 'HEVC', preset: 'small' })
    expect(changedKeys(small)).toEqual(['maxSizeGB', 'codec'])
    expect(resetKeys(small, ['maxSizeGB'])).toMatchObject({ maxSizeGB: 10, codec: 'HEVC' })
    expect(changedKeys(resetKeys(small, changedKeys(small)))).toEqual([])
  })
  it('stays on the chosen preset when a change happens to match another one', () => {
    const settings = make({ ...presets.best.values, preset: 'best', ...presets.small.values })
    expect(currentPreset(settings)).toBe('best')
    expect(currentPreset(resetKeys(settings, changedKeys(settings)))).toBe('best')
  })
  it('does not count everyday choices as fine tuning', () => {
    expect(changedKeys(make({ language: 'fr', autoplayNext: true, autoRecover: false, cachedMode: 'only', countdownSeconds: 30, skipSelection: true }))).toEqual([])
  })
})

describe('people who upgrade', () => {
  it('keeps every saved value and never applies a preset by itself', () => {
    const old = { enabled: true, preferredResolution: 1440, maxResolution: 2160, qualityWeight: 55, sizeWeight: 20, cachedMode: 'prefer', autoplayNext: true }
    const settings = autoPlaybackSchema.parse(old)
    expect(settings).toMatchObject({ ...old, preset: null })
    expect(currentPreset(settings)).toBeNull()
    expect(pictureLabel(settings)).toBe('Custom')
    expect(changedKeys(settings)).toEqual(['enabled', 'preferredResolution', 'qualityWeight', 'sizeWeight'])
  })
  it('calls the untouched defaults what they are: nothing is picked automatically', () => {
    expect(defaultAutoPlayback).toMatchObject({ enabled: false, autoplayNext: false, cachedMode: 'any', preset: null })
    expect(pictureLabel(defaultAutoPlayback)).toBe('Not chosen')
    expect(changedKeys(defaultAutoPlayback)).toEqual([])
    expect(pictureSummary(defaultAutoPlayback)).toMatch(/^Sources stay in your addons’ order\./)
  })
  it('recognises values that already equal a preset', () => {
    expect(pictureLabel(make({ enabled: true }))).toBe('Balanced')
  })
})

it.each([
  [{ ...presets.best.values }, 'Prefers 4K.'],
  [{ ...presets.balanced.values }, 'Prefers 1080p, up to 4K.'],
  [{ ...presets.small.values }, 'Prefers small files around 720p, up to 1080p and 10 GB. Sources that don’t list those details can still be used.'],
  [{ ...presets.small.values, allowUnknown: false }, 'Prefers small files around 720p, up to 1080p and 10 GB.'],
  [{ ...presets.best.values, maxResolution: 1080, allowUnknown: false }, 'Prefers 1080p.'],
  [{ enabled: true, qualityWeight: 0, sizeWeight: 0 }, 'Has no preference for resolution or size, up to 4K.'],
])('describes %j truthfully', (patch, sentence) => { expect(pictureSummary(make(patch))).toBe(sentence) })
