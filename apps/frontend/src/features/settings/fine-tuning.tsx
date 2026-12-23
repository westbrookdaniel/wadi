import { useQuery } from '@tanstack/react-query'
import { addonsQuery } from '@/api/queries'
import { toast } from '@/components/ui/toast-context'
import { TYPING_DELAY } from '@/lib/autosave'
import { useSourceHistory } from '@/store/source-history'
import type { AutoPlaybackSettings } from '@/store/auto-playback'
import { ActionButton, AmountSelect, PageHeader, Section, SettingRow, Slider, Switch, TextControl, ValueSelect } from './controls'
import { PlaybackReady } from './playback-settings'
import { changedKeys, currentPreset, presets, resetKeys, resolutionLabel, type FineKey } from './presets'
import type { SettingId } from './settings-index'
import { isBlank, seconds, usePlaybackForm } from './use-playback-form'

const back = { to: '/settings/playback', label: 'Playback' } as const
export function FineTuning() {
  return <PlaybackReady header={<PageHeader title="Fine tuning" back={back} />}><FineTuningForm /></PlaybackReady>
}

function FineTuningForm() {
  const { settings, update, profileId, followsDevice, followDevice } = usePlaybackForm()
  const addons = useQuery(addonsQuery()), clearHistory = useSourceHistory(state => state.clear)
  const changed = changedKeys(settings), preset = currentPreset(settings)
  const set = <K extends keyof AutoPlaybackSettings>(key: K, delay?: number) => (value: AutoPlaybackSettings[K], later = delay) => update(key, current => ({ ...current, [key]: value }), later)
  const row = (id: SettingId, key: FineKey) => ({ id, dense: true, changed: changed.includes(key), onReset: () => update(`reset:${key}`, current => resetKeys(current, [key])) })
  const toggle = (id: SettingId, key: 'enabled' | 'allowHdr' | 'excludeCam' | 'allowUnknown' | 'preferCompatible' | 'learnSourceReliability' | 'prefetchNext' | 'preferBingeGroup' | 'askStillWatching', help?: string) =>
    <SettingRow {...row(id, key)} help={help}><Switch checked={settings[key]} onChange={set(key)} /></SettingRow>
  const resolutions = (key: 'preferredResolution' | 'maxResolution') => <ValueSelect value={String(settings[key])} onChange={value => set(key)(Number(value))}
    options={[...new Set([480, 720, 1080, 1440, 2160, settings[key]])].sort((a, b) => a - b).map(value => [String(value), resolutionLabel(value)])} />
  const known = addons.data?.some(addon => addon.id === settings.preferredAddon)
  const percent = (value: number) => `${value}%`

  return <>
    <PageHeader title="Fine tuning" back={back}
      help={`${preset ? `Starts from ${presets[preset].label}.` : settings.enabled ? 'A custom mix.' : 'No Picture choice yet, so this starts from Wadi’s defaults.'} Anything you change here stays changed.`}
      action={changed.length ? <ActionButton onClick={() => update('reset', current => resetKeys(current, changedKeys(current)))}>Reset {changed.length} change{changed.length === 1 ? '' : 's'}</ActionButton> : null} />

    <Section title="Choosing a source">
      {toggle('pick-for-me', 'enabled', 'Waits for your addons, then puts the best match first')}
      <SettingRow {...row('preferred-resolution', 'preferredResolution')}>{resolutions('preferredResolution')}</SettingRow>
      <SettingRow {...row('highest-resolution', 'maxResolution')}>{resolutions('maxResolution')}</SettingRow>
      <SettingRow {...row('resolution-weight', 'qualityWeight')}><Slider value={settings.qualityWeight} format={percent} onChange={set('qualityWeight', TYPING_DELAY)} /></SettingRow>
      <SettingRow {...row('size-weight', 'sizeWeight')}><Slider value={settings.sizeWeight} format={percent} onChange={set('sizeWeight', TYPING_DELAY)} /></SettingRow>
      <SettingRow {...row('largest-file', 'maxSizeGB')}><AmountSelect value={settings.maxSizeGB} onChange={set('maxSizeGB')} common={[0, 5, 10, 15, 20, 30, 40, 60, 80, 100]} min={0} max={100} unit="GB" format={value => value ? `${value} GB` : 'No limit'} /></SettingRow>
      <SettingRow {...row('video-format', 'codec')}><ValueSelect value={settings.codec} onChange={value => { if (value === 'any' || value === 'H.264' || value === 'HEVC' || value === 'AV1') set('codec')(value) }} options={[['any', 'Any'], ['H.264', 'H.264'], ['HEVC', 'HEVC'], ['AV1', 'AV1']]} /></SettingRow>
      {toggle('hdr', 'allowHdr')}
      <SettingRow {...row('preferred-addon', 'preferredAddon')}><ValueSelect value={settings.preferredAddon} onChange={set('preferredAddon')} options={[['', 'None'], ...(addons.data ?? []).map(addon => [addon.id, addon.manifest.name ?? addon.source_url] as const), ...(settings.preferredAddon && !known ? [[settings.preferredAddon, addons.data ? 'A removed addon' : 'Loading…'] as const] : [])]} /></SettingRow>
      <SettingRow id="cached-mode" dense><ValueSelect value={settings.cachedMode} onChange={value => { if (value === 'any' || value === 'prefer' || value === 'only') update('cached', current => ({ ...current, cachedMode: value, cachedIndicator: isBlank(current.cachedIndicator) ? '⚡' : current.cachedIndicator })) }} options={[['any', 'No preference'], ['prefer', 'Pick these first'], ['only', 'Only these']]} /></SettingRow>
      <SettingRow {...row('cached-indicator', 'cachedIndicator')} help="The symbol or text your addon puts in a source’s name or description">
        <TextControl className="w-28 text-right" maxLength={80} placeholder="⚡ or [cached]" value={settings.cachedIndicator} onChange={value => set('cachedIndicator', TYPING_DELAY)(value)} problem={text => settings.cachedMode !== 'any' && isBlank(text) ? 'Enter a symbol, or choose No preference above.' : null} />
      </SettingRow>
      {toggle('skip-cam', 'excludeCam')}
      {toggle('missing-details', 'allowUnknown', 'When resolution, size or HDR isn’t listed')}
      <SettingRow {...row('words-to-avoid', 'excludedWords')} help="Separate with commas. Labels are hints, so some can slip through.">
        <TextControl className="w-52 max-w-full" maxLength={500} placeholder="sample, dubbed" value={settings.excludedWords} onChange={value => set('excludedWords', TYPING_DELAY)(value)} />
      </SettingRow>
    </Section>

    <Section title="When a source fails">
      <SettingRow {...row('retry-limit', 'recoveryAttempts')} help="Each one is tried once"><ValueSelect value={String(settings.recoveryAttempts)} onChange={value => set('recoveryAttempts')(Number(value))} options={[1, 2, 3, 4, 5].map(value => [String(value), String(value)])} /></SettingRow>
      <SettingRow {...row('startup-wait', 'startupTimeoutSeconds')}><AmountSelect value={settings.startupTimeoutSeconds} onChange={set('startupTimeoutSeconds')} common={[10, 15, 20, 30, 45, 60, 90, 120]} min={10} max={120} unit="seconds" format={seconds} /></SettingRow>
      {toggle('browser-formats', 'preferCompatible', 'Favours H.264 on the web. It can’t promise a source will play.')}
      {toggle('remember-worked', 'learnSourceReliability', 'Kept on this device for 7 days, without any links')}
      <SettingRow id="forget-worked" dense><ActionButton onClick={() => { clearHistory(profileId); toast({ title: 'Cleared' }) }}>Clear</ActionButton></SettingRow>
    </Section>

    <Section title="Next episode">
      {toggle('find-early', 'prefetchNext', 'Looks near the end. No video is downloaded.')}
      {toggle('same-release', 'preferBingeGroup', 'Keeps sound and subtitles in step, when your addon says which belong together')}
      <SettingRow id="countdown" dense help={settings.autoplayNext ? undefined : 'Used when Play the next episode is on'}><AmountSelect value={settings.countdownSeconds} onChange={set('countdownSeconds')} common={[3, 5, 10, 15, 20, 30]} min={3} max={30} unit="seconds" format={seconds} /></SettingRow>
      <SettingRow {...row('countdown-start', 'nextEpisodeLeadSeconds')} help="Never before halfway"><AmountSelect value={settings.nextEpisodeLeadSeconds} onChange={set('nextEpisodeLeadSeconds')} common={[0, 15, 30, 60, 90, 120, 180, 300, 600]} min={0} max={600} unit="seconds" format={value => value ? `${seconds(value)} before the end` : 'At the end'} /></SettingRow>
      {toggle('still-watching', 'askStillWatching', 'After 3 hours with nothing pressed, before the next episode or channel programme')}
    </Section>

    <Section title="Watch progress">
      <SettingRow {...row('started-after', 'ignoreStartSeconds')} help="Shorter starts stay out of Continue Watching"><AmountSelect value={settings.ignoreStartSeconds} onChange={set('ignoreStartSeconds')} common={[0, 15, 30, 60, 120, 300]} min={0} max={300} unit="seconds" format={value => value ? seconds(value) : 'Right away'} /></SettingRow>
      <SettingRow {...row('finished-with', 'finishRemainingSeconds')} help="Then it’s marked watched. Short titles need at least half."><AmountSelect value={settings.finishRemainingSeconds} onChange={set('finishRemainingSeconds')} common={[0, 30, 60, 120, 180, 300, 600]} min={0} max={600} unit="seconds" format={value => value ? `${seconds(value)} left` : 'Nothing left'} /></SettingRow>
    </Section>

    {profileId ? <Section>
      <SettingRow id="device-defaults" help={followsDevice ? 'This profile hasn’t saved its own playback settings, so it follows this device.' : 'Removes this profile’s playback settings everywhere and follows each device instead'}><ActionButton disabled={followsDevice} onClick={followDevice}>{followsDevice ? 'In use' : 'Use'}</ActionButton></SettingRow>
    </Section> : null}
  </>
}
