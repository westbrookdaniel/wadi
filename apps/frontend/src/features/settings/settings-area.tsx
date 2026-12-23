import type { ComponentType } from 'react'
import { AccountSettings } from './account-settings'
import { AddonSettings } from './addon-settings'
import { DeviceSettings } from './device-settings'
import { FineTuning } from './fine-tuning'
import { HomeSettings } from './home-settings'
import { PlaybackSettings } from './playback-settings'
import type { SettingsPageId } from './settings-index'
import { SettingsIndex, SettingsLayout } from './settings-layout'
import { SubtitleExactValues, SubtitleSettings } from './subtitle-settings'

const pages: Record<SettingsPageId, ComponentType> = {
  home: HomeSettings, playback: PlaybackSettings, 'playback/fine-tuning': FineTuning, subtitles: SubtitleSettings, 'subtitles/exact': SubtitleExactValues,
  addons: AddonSettings, account: AccountSettings, device: DeviceSettings,
}

/** Every settings page, in one file that loads after Home. `page` is what follows /settings/ in the address. */
export function SettingsArea({ page }: { page: string }) {
  const Page = page in pages ? pages[page as SettingsPageId] : SettingsIndex
  return <SettingsLayout><Page /></SettingsLayout>
}
