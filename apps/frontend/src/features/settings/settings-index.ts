import type { Theme } from '@/lib/look'

/** Every setting, where it lives, and the other names people may look for. The rows take their labels from here. */

export type SettingsPageId = 'home' | 'home/top' | 'playback' | 'playback/fine-tuning' | 'subtitles' | 'subtitles/exact' | 'addons' | 'account' | 'appearance' | 'device'
type Entry = { page: SettingsPageId; label: string; words: string; /** Shown inside this other setting. */ within?: string; desktop?: true }

export const pageTitles: Record<SettingsPageId, string> = {
  home: 'Home', 'home/top': 'Top of Home', playback: 'Playback', 'playback/fine-tuning': 'Fine tuning', subtitles: 'Subtitles', 'subtitles/exact': 'Exact values',
  addons: 'Addons', account: 'Account', appearance: 'Appearance', device: 'App and player',
}

/** In the order they are offered. Every colour is in index.css. */
export const themeNames: Record<Theme, string> = { system: 'Match system', light: 'Light', dark: 'Dark', black: 'Black', dusk: 'Dusk', oasis: 'Oasis', midnight: 'Midnight', sand: 'Sand' }

export const settings = {
  'top-of-home': { page: 'home', label: 'Top of Home', words: 'for you picks made for you hero content show hide featured banner first available catalog spotlight' },
  'top-sources': { page: 'home/top', label: 'What’s at the top', words: 'for you picks made for you hero featured banner spotlight sources catalogs watchlists lists add order' },
  'keep-rows': { page: 'home/top', label: 'Also keep these as rows', words: 'hero banner spotlight catalogs watchlists hide twice' },
  'rotate-top': { page: 'home/top', label: 'Change every 8 seconds', words: 'rotate suggestions rotation hero carousel banner spotlight change what’s shown' },
  'search-suggestions': { page: 'home', label: 'Suggestions in Search', words: 'made for you picks recommendations suggested' },
  'ready-channels': { page: 'home', label: 'Made for you channels', words: 'ready-made tv guide automatic' },
  'home-rows': { page: 'home', label: 'Rows', words: 'layout reorder order drag hide show continue watching catalogs watchlists lists sections' },
  'row-types': { page: 'home', label: 'Films or series in a row', words: 'combined movies tv shows mode content both', within: 'home-rows' },
  'new-episodes': { page: 'home', label: 'Show new episodes', words: 'bell notifications alerts release calendar upcoming schedule row' },
  'follow-shows': { page: 'home', label: 'Follow shows from', words: 'new episodes list watchlist releases' },
  'release-days': { page: 'home', label: 'Count releases from', words: 'new episodes days week month' },
  'release-badges': { page: 'home', label: 'Show +1 badges on shows', words: 'new episodes +x badge count cards' },
  'release-specials': { page: 'home', label: 'Include specials', words: 'new episodes season 0' },
  'reset-home': { page: 'home', label: 'Reset Home', words: 'defaults layout restore' },

  picture: { page: 'playback', label: 'Picture', words: 'quality preset best balanced small files 4k resolution auto-pick autopick stream playback defaults' },
  'audio-language': { page: 'playback', label: 'Audio language', words: 'preferred language dub english spanish french german japanese hindi italian' },
  'start-right-away': { page: 'playback', label: 'Only use sources that start right away', words: 'cached only streams instant debrid' },
  'switch-sources': { page: 'playback', label: 'Switch sources if one fails', words: 'automatically try another source recovery retry reliability' },
  'next-episode': { page: 'playback', label: 'Play the next episode', words: 'autoplay auto play binge countdown' },
  'skip-segments': { page: 'playback', label: 'Skip intros and recaps', words: 'skip segments buttons outro credits introdb' },
  'fine-tuning': { page: 'playback', label: 'Fine tuning', words: 'advanced every option playback defaults' },

  'pick-for-me': { page: 'playback/fine-tuning', label: 'Pick a source for me', words: 'recommend a stream auto-pick autopick auto select enabled' },
  'preferred-resolution': { page: 'playback/fine-tuning', label: 'Preferred resolution', words: 'quality 480p 720p 1080p 1440p 4k 2160p' },
  'highest-resolution': { page: 'playback/fine-tuning', label: 'Highest resolution', words: 'maximum max quality 480p 720p 1080p 1440p 4k 2160p' },
  'resolution-weight': { page: 'playback/fine-tuning', label: 'How much resolution matters', words: 'resolution preference strength quality weight' },
  'size-weight': { page: 'playback/fine-tuning', label: 'How much small files matter', words: 'prefer smaller files size weight' },
  'largest-file': { page: 'playback/fine-tuning', label: 'Largest file', words: 'maximum max file size gb limit' },
  'video-format': { page: 'playback/fine-tuning', label: 'Video format', words: 'preferred codec h.264 h264 avc hevc h265 av1' },
  hdr: { page: 'playback/fine-tuning', label: 'HDR and Dolby Vision', words: 'allow hdr10 dv' },
  'preferred-addon': { page: 'playback/fine-tuning', label: 'Preferred addon', words: 'preferred provider plugin' },
  'cached-mode': { page: 'playback/fine-tuning', label: 'Sources that start right away', words: 'cached streams prefer cached only debrid instant' },
  'cached-indicator': { page: 'playback/fine-tuning', label: 'How to spot them', words: 'cached indicator symbol emoji marker ⚡ start right away automatic' },
  'skip-cam': { page: 'playback/fine-tuning', label: 'Skip camera recordings', words: 'avoid cam telesync ts' },
  'missing-details': { page: 'playback/fine-tuning', label: 'Allow sources with missing details', words: 'unknown resolution size hdr' },
  'words-to-avoid': { page: 'playback/fine-tuning', label: 'Words to avoid', words: 'exclude words filter block dubbed sample' },
  'retry-limit': { page: 'playback/fine-tuning', label: 'Other sources to try', words: 'automatic retry limit recovery attempts alternate' },
  'startup-wait': { page: 'playback/fine-tuning', label: 'Wait before switching', words: 'startup wait limit timeout seconds' },
  'browser-formats': { page: 'playback/fine-tuning', label: 'Prefer formats browsers can play', words: 'browser-friendly video h.264 compatible web' },
  'remember-worked': { page: 'playback/fine-tuning', label: 'Remember what worked', words: 'learn from successful playback learning reliability history' },
  'forget-worked': { page: 'playback/fine-tuning', label: 'Forget what worked', words: 'clear playback learning history' },
  'find-early': { page: 'playback/fine-tuning', label: 'Find sources early', words: 'prepare the next episode prefetch preload' },
  'same-release': { page: 'playback/fine-tuning', label: 'Stay on the same release', words: 'keep the same release family binge group season' },
  countdown: { page: 'playback/fine-tuning', label: 'Countdown', words: 'next episode autoplay seconds' },
  'countdown-start': { page: 'playback/fine-tuning', label: 'Start the countdown', words: 'before the end lead next episode credits' },
  'still-watching': { page: 'playback/fine-tuning', label: 'Ask if you’re still watching', words: 'are you there idle asleep sleep unattended pause stop next episode channels hours' },
  'started-after': { page: 'playback/fine-tuning', label: 'Counts as started after', words: 'watch progress ignore start continue watching' },
  'finished-with': { page: 'playback/fine-tuning', label: 'Counts as finished with', words: 'watch progress watched remaining credits' },
  'device-defaults': { page: 'playback/fine-tuning', label: 'Use this device’s defaults', words: 'use device defaults profile sync reset' },

  'subtitle-size': { page: 'subtitles', label: 'Size', words: 'subtitle captions font small medium large huge text' },
  'subtitle-style': { page: 'subtitles', label: 'Style', words: 'subtitle captions outline shadow box border background' },
  'subtitle-colour': { page: 'subtitles', label: 'Colour', words: 'subtitle captions text color white yellow blue green' },
  'exact-values': { page: 'subtitles', label: 'Exact values', words: 'subtitle defaults captions advanced custom' },
  'subtitle-scale': { page: 'subtitles/exact', label: 'Font scale', words: 'subtitle captions size' },
  'subtitle-font': { page: 'subtitles/exact', label: 'Font', words: 'subtitle captions sans serif monospace system typeface' },
  'subtitle-text-colour': { page: 'subtitles/exact', label: 'Text colour', words: 'subtitle captions color hex' },
  'subtitle-border': { page: 'subtitles/exact', label: 'Border style', words: 'subtitle captions outline shadow' },
  'subtitle-outline-weight': { page: 'subtitles/exact', label: 'Outline weight', words: 'subtitle captions width thickness border px' },
  'subtitle-outline-colour': { page: 'subtitles/exact', label: 'Outline colour', words: 'subtitle captions border color hex' },
  'subtitle-background-colour': { page: 'subtitles/exact', label: 'Background colour', words: 'subtitle captions box color hex' },
  'subtitle-background-opacity': { page: 'subtitles/exact', label: 'Background opacity', words: 'subtitle captions box transparency' },

  'add-addon': { page: 'addons', label: 'Add an addon', words: 'plugin plugins install manifest url link preview stremio' },
  'import-addons': { page: 'addons', label: 'Import from Stremio or Wadi', words: 'plugins bring over move switch transfer migrate backup restore library watchlist watched history continue watching export file json' },
  'installed-addons': { page: 'addons', label: 'Your addons', words: 'plugins installed reorder order drag' },
  'addon-options': { page: 'addons', label: 'Set up, copy or remove an addon', words: 'plugins configure config delete uninstall share link update version', within: 'installed-addons' },
  'addon-problems': { page: 'addons', label: 'Addons that didn’t answer', words: 'plugins failed error broken try again retry', within: 'installed-addons' },
  'search-addons': { page: 'addons', label: 'Search your addons', words: 'plugins find installed', within: 'installed-addons' },

  email: { page: 'account', label: 'Email', words: 'address account details' },
  password: { page: 'account', label: 'Password', words: 'change security login' },
  profiles: { page: 'account', label: 'Profiles', words: 'add edit delete rename avatar picture colour image who is watching' },
  'connected-apps': { page: 'account', label: 'Connected apps', words: 'api keys integrations revoke connections remove access' },
  'mcp-url': { page: 'account', label: 'MCP server URL', words: 'connect app claude integration' },
  'rest-url': { page: 'account', label: 'REST API URL', words: 'connect api documentation docs examples integration' },
  'api-key': { page: 'account', label: 'Create an API key', words: 'connect token automation write access expiry integration' },
  'download-data': { page: 'account', label: 'Download your data', words: 'export user data backup json' },
  'restore-data': { page: 'account', label: 'Restore from Wadi', words: 'your data download backup import upload put back move json', within: 'download-data' },
  'sign-out': { page: 'account', label: 'Sign out', words: 'logout log out leave' },
  'delete-account': { page: 'account', label: 'Delete account', words: 'remove close erase' },
  legal: { page: 'account', label: 'Terms, Privacy and Source code', words: 'legal policy terms of service github' },

  appearance: { page: 'appearance', label: 'Theme', words: 'appearance look colours colors dark light system mode match black oled dusk oasis midnight sand' },
  size: { page: 'appearance', label: 'Size', words: 'zoom scale interface ui text font larger smaller bigger percent' },
  spoilers: { page: 'appearance', label: 'Hide spoilers', words: 'blur episode pictures thumbnails titles descriptions unwatched' },

  'play-videos-in': { page: 'device', label: 'Play videos in', words: 'external player default stream action open copy stream link vlc mpv iina mx player infuse outplayer m3u playlist' },
  'custom-player': { page: 'device', label: 'Custom player link', words: 'custom player url template external', within: 'play-videos-in' },
  'ask-profile': { page: 'device', label: 'Ask who’s watching', words: 'profile when wadi opens start launch' },
  'placeholder-clips': { page: 'device', label: 'Skip provider notices', words: 'detect provider placeholder clips short video error message' },
  'start-fullscreen': { page: 'device', label: 'Start in full screen', words: 'always fullscreen launch', desktop: true },
  conversion: { page: 'device', label: 'Convert unsupported video', words: 'audio and video conversion transcode ffmpeg', desktop: true },
  updates: { page: 'device', label: 'Wadi version', words: 'check for updates app update', desktop: true },
} as const satisfies Record<string, Entry>

export type SettingId = keyof typeof settings
export const settingEntries = Object.entries(settings).map(([id, entry]) => ({ id: id as SettingId, ...(entry as Entry) }))

/** Sections of the old one-page settings, and other links that may still be bookmarked. */
export const oldLinks: Record<string, { page: SettingsPageId; id?: SettingId }> = {
  profiles: { page: 'account', id: 'profiles' }, home: { page: 'home' }, playback: { page: 'device' },
  'skip-segments': { page: 'playback', id: 'skip-segments' }, 'auto-pick': { page: 'playback' }, plugins: { page: 'addons' },
  account: { page: 'account' }, experimental: { page: 'device' }, 'tv-mode': { page: 'device' }, 'api-keys': { page: 'account', id: 'connected-apps' },
  'release-calendar': { page: 'home', id: 'new-episodes' },
}

/** Where a link to the old settings page, or to one setting, leads now. */
export function fromHash(hash: string) {
  if (Object.hasOwn(oldLinks, hash)) return oldLinks[hash]
  return Object.hasOwn(settings, hash) ? { page: settings[hash as SettingId].page, id: hash as SettingId } : null
}

export function searchSettings(query: string, { desktop = false } = {}) {
  const plain = (text: string) => text.toLowerCase().replaceAll('’', '\'')
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return settingEntries.filter(entry => desktop || !entry.desktop).flatMap(entry => {
    const label = plain(entry.label), page = plain(pageTitles[entry.page]), all = `${label} ${page} ${entry.words}`
    if (!words.every(word => all.includes(word))) return []
    const phrase = words.join(' ')
    return [{ entry, score: label.startsWith(phrase) ? 0 : words.every(word => label.includes(word)) ? 1 : entry.words.includes(phrase) ? 2 : 3 }]
  }).sort((a, b) => a.score - b.score).map(result => result.entry)
}
