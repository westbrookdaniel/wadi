import { useEffect, type ComponentType } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/api/queries'
import { AccountSettings } from './account-settings'
import { AddonSettings } from './addon-settings'
import { AppearanceSettings } from './appearance-settings'
import { DeviceSettings } from './device-settings'
import { FineTuning } from './fine-tuning'
import { HomeSettings } from './home-settings'
import { PlaybackSettings } from './playback-settings'
import type { SettingsPageId } from './settings-index'
import { SettingsIndex, SettingsLayout } from './settings-layout'
import { TopOfHomeSettings } from './top-of-home-settings'
import { SubtitleExactValues, SubtitleSettings } from './subtitle-settings'

const pages: Record<SettingsPageId, ComponentType> = {
  home: HomeSettings, 'home/top': TopOfHomeSettings, playback: PlaybackSettings, 'playback/fine-tuning': FineTuning, subtitles: SubtitleSettings, 'subtitles/exact': SubtitleExactValues,
  addons: AddonSettings, account: AccountSettings, appearance: AppearanceSettings, device: DeviceSettings,
}

/** Every settings page, in one file that loads after Home. `page` is what follows /settings/ in the address. */
export function SettingsArea({ page }: { page: string }) {
  const client = useQueryClient()
  // Each of these is saved whole, so start from what another window or device may have saved meanwhile.
  useEffect(() => {
    const refresh = () => { for (const queryKey of [queryKeys.browseLayout, ['profile-playback-defaults'], ['subtitle-style'], ['introdb-preferences'], queryKeys.addons]) void client.invalidateQueries({ queryKey }) }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [client])
  const Page = page in pages ? pages[page as SettingsPageId] : SettingsIndex
  return <SettingsLayout><Page /></SettingsLayout>
}
