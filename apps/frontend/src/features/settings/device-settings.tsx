import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { playbackPreferencesQuery, queryKeys, updatePlaybackPreferences } from '@/api/queries'
import type { PlaybackPreferences } from '@/api/types'
import { toastSaved } from '@/components/ui/toast-context'
import { externalPlayers, validCustomTemplate } from '@/features/media/detail/external-players'
import { useDesktopUpdate } from '@/hooks/use-desktop-update'
import { TYPING_DELAY, useAutosave } from '@/lib/autosave'
import { desktopBridge, type DesktopBridge } from '@/lib/desktop'
import { useDeviceStore } from '@/store/device-store'
import { ActionButton, Choices, PageHeader, Section, SettingRow, Switch, TextControl, ValueSelect } from './controls'

const onMac = () => /Mac/.test(navigator.platform)

export function DeviceSettings() {
  const device = useDeviceStore(), desktop = desktopBridge()
  const here = desktop ? onMac() ? 'this Mac' : 'this computer' : 'this browser'
  const set = <T,>(previous: T, next: T, apply: (value: T) => void) => { if (previous === next) return; apply(next); toastSaved(() => apply(previous)) }
  return <>
    <PageHeader title="App and player" help={`Only changes ${here}.`} />
    <Section id="appearance">
      <Choices label="Appearance" value={device.theme} onChange={theme => set(device.theme, theme, device.setTheme)} className="grid grid-cols-3 gap-3" itemClassName="settings-card font-medium"
        options={([['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([value, label]) => ({ value, label, content: <><span className="h-[92px] grid-cols-2">{[value === 'dark', value !== 'light'].map((dark, index) => <span key={index} className={`grid content-start gap-2 p-3 ${dark ? 'bg-[#0c0e12]' : 'bg-white'}`}><span className={`h-6 rounded-md ${dark ? 'bg-[#292e38]' : 'bg-[#e4e0dd]'}`} /><span className={`h-1.5 w-2/3 rounded-full ${dark ? 'bg-[#292e38]' : 'bg-[#e4e0dd]'}`} /></span>)}</span><span>{label}</span></> }))} />
      {device.tvMode ? <p className="pt-2 text-[13px] text-muted-foreground">TV mode is always dark.</p> : null}
    </Section>
    <Section>
      {device.tvMode ? <p data-setting="play-videos-in" className="settings-row min-h-[66px] py-3 text-muted-foreground">TV mode plays videos inside Wadi. Use your TV or computer to adjust the volume.</p> : <PlayVideosIn />}
      <SettingRow id="ask-profile" help="Every time Wadi opens"><Switch checked={device.askForProfile} onChange={value => set(device.askForProfile, value, device.setAskForProfile)} /></SettingRow>
      {desktop && !device.tvMode ? <StartFullscreen desktop={desktop} /> : null}
      {desktop ? <SettingRow id="conversion" help={`Plays more formats, but works ${onMac() ? 'your Mac' : 'your computer'} harder. Without it, some videos may not play.`}><Switch checked={device.conversionEnabled} onChange={value => set(device.conversionEnabled, value, device.setConversionEnabled)} /></SettingRow> : null}
      <SettingRow id="placeholder-clips" help="Counts a source as failed when it plays a very short notice instead of the video. Turn this off if a real short video won’t play."><Switch checked={device.detectPlaceholderClips} onChange={value => set(device.detectPlaceholderClips, value, device.setDetectPlaceholderClips)} /></SettingRow>
      <SettingRow id="tv-mode" help="Bigger layout for a remote or controller. Arrows move, Enter or A chooses, Escape or B goes back. Experimental."><Switch checked={device.tvMode} onChange={value => set(device.tvMode, value, device.setTvMode)} /></SettingRow>
      {desktop && !device.tvMode ? <Updates desktop={desktop} /> : null}
    </Section>
  </>
}

function PlayVideosIn() {
  const preferences = useQuery(playbackPreferencesQuery)
  if (!preferences.data) return <SettingRow id="play-videos-in" error={preferences.isError ? <>Couldn’t load this. <button type="button" className="underline" onClick={() => void preferences.refetch()}>Try again</button></> : null}><ValueSelect value="" disabled onChange={() => {}} options={[['', preferences.isError ? 'Unavailable' : 'Loading…']]} /></SettingRow>
  return <PlayerChoice saved={preferences.data} />
}
function PlayerChoice({ saved }: { saved: PlaybackPreferences }) {
  const client = useQueryClient()
  const { value, change } = useAutosave('play-videos-in', saved, async next => { const result = await updatePlaybackPreferences(next); client.setQueryData(queryKeys.playbackPreferences, result); return result })
  const preset = value.external_player_preset ?? 'custom'
  const choice = value.stream_action === 'internal' ? 'wadi' : value.stream_action === 'copy' ? 'copy' : preset
  const known = externalPlayers.some(player => player.id === choice) || choice === 'wadi' || choice === 'copy'
  const help = choice === 'wadi' ? undefined : choice === 'copy' ? 'Wadi gives you the link to paste into another app.' : choice === 'm3u' ? 'Downloads a playlist that another player can open. Wadi may not hear how far you watched.' : 'The app must be installed on this device. Wadi may not hear how far you watched.'
  return <>
    <SettingRow id="play-videos-in" help={help}>
      <ValueSelect value={choice} onChange={next => change('player', current => next === 'wadi' ? { ...current, stream_action: 'internal' } : next === 'copy' ? { ...current, stream_action: 'copy' } : {
        // The chosen player and custom link are kept while Wadi or copying is in use.
        ...current, stream_action: 'external', external_player_preset: next, external_player_template: next === 'custom' && !validCustomTemplate(current.external_player_template) ? 'vlc://{url}' : current.external_player_template })}
        options={[['wadi', 'Wadi'], ['copy', 'Copy the link'], ...externalPlayers.map(player => [player.id, player.id === 'm3u' ? 'M3U playlist' : player.id === 'custom' ? 'Custom link' : `${player.label} (${player.platforms})`] as const), ...(known ? [] : [[choice, choice] as const])]} />
    </SettingRow>
    {choice === 'custom' ? <SettingRow id="custom-player" help={<>Put <code>{'{url}'}</code> where the video link goes. It’s kept if you choose another player.</>}>
      <TextControl className="w-64 max-w-full" placeholder="vlc://{url}" value={value.external_player_template} onChange={external_player_template => change('template', current => ({ ...current, external_player_template }), TYPING_DELAY)} problem={text => validCustomTemplate(text) ? null : 'Enter an app link containing {url}.'} />
    </SettingRow> : null}
  </>
}

function StartFullscreen({ desktop }: { desktop: DesktopBridge }) {
  const [value, setValue] = useState<boolean | null>(null), [saving, setSaving] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    let active = true, changed = false
    const unsubscribe = desktop.onStartFullscreenChanged(next => { changed = true; if (active) setValue(next) })
    void desktop.getStartFullscreen().then(next => { if (active && !changed) setValue(next) }).catch(() => { if (active) setError('Couldn’t load this. Open the page again to retry.') })
    return () => { active = false; unsubscribe() }
  }, [desktop])
  const save = async (next: boolean, undo?: () => void) => {
    setSaving(true); setError('')
    try { setValue(await desktop.setStartFullscreen(next)); if (undo) toastSaved(undo) }
    catch { setError('Couldn’t save that. Please try again.') }
    finally { setSaving(false) }
  }
  return <SettingRow id="start-fullscreen" help="From the next time Wadi starts" error={error}><Switch checked={value === true} disabled={value === null || saving} onChange={next => void save(next, () => void save(!next))} /></SettingRow>
}

function Updates({ desktop }: { desktop: DesktopBridge }) {
  const { state, busy, checked, run } = useDesktopUpdate(), [version, setVersion] = useState('')
  useEffect(() => { let active = true; void desktop.appVersion().then(value => { if (active) setVersion(value) }).catch(() => {}); return () => { active = false } }, [desktop])
  const available = state.kind === 'available'
  const action = available ? 'Download' : checked || state.kind === 'error' ? 'Check again' : 'Check for updates'
  return <SettingRow id="updates" label={version ? `Wadi ${version}` : undefined} error={state.kind === 'error' ? state.message : null}
    help={<span role="status">{available ? `Version ${state.version} is out. Install it over your existing app.` : state.kind === 'checking' || busy ? 'Checking…' : checked ? 'Up to date' : 'Wadi also looks by itself every few hours.'}</span>}>
    <ActionButton aria-label={action} disabled={busy || state.kind === 'checking'} onClick={() => void run(available ? 'download' : 'check')}>{action}</ActionButton>
  </SettingRow>
}
