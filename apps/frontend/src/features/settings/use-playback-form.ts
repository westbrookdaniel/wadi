import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { AUTOMATIC_MARKER, isAutomatic } from '@/features/media/detail/starts-right-away'
import { useAutosave } from '@/lib/autosave'
import type { AutoPlaybackSettings } from '@/store/auto-playback'

/** Render only once the defaults are ready. The value is null while the profile still follows this device. */
export function usePlaybackForm() {
  const { deviceSettings, saved, save, key, profileId } = usePlaybackDefaults()
  const { value, change } = useAutosave<AutoPlaybackSettings | null>(key, saved, save)
  const settings = value ?? deviceSettings
  const update = (control: string, next: Partial<AutoPlaybackSettings> | ((current: AutoPlaybackSettings) => AutoPlaybackSettings), delay?: number) =>
    change(control, current => {
      const result = typeof next === 'function' ? next(current ?? deviceSettings) : { ...(current ?? deviceSettings), ...next }
      // Earlier versions could store a rule without its marker while picking was off. The server refuses that once it is on.
      return result.enabled && result.cachedMode !== 'any' && isAutomatic(result.cachedIndicator) ? { ...result, cachedIndicator: AUTOMATIC_MARKER } : result
    }, delay)
  return { settings, update, profileId, followsDevice: Boolean(profileId) && value === null, followDevice: () => change('device', () => null) }
}
export const seconds = (value: number) => value >= 60 && value % 60 === 0 ? `${value / 60} minute${value === 60 ? '' : 's'}` : `${value} seconds`
