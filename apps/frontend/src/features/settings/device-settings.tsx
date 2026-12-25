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
import { changeWithUndo } from './change-with-undo'
import { ActionButton, PageHeader, Section, SettingRow, Switch, TextControl, ValueSelect } from './controls'

const onMac = () => /Mac/.test(navigator.platform)

export function DeviceSettings() {
  const device = useDeviceStore(), desktop = desktopBridge()
  const here = desktop ? onMac() ? 'this Mac' : 'this computer' : 'this browser'
  return <>
    <PageHeader title="App and player" help={`Only changes ${here}.`} />
    <Section>
      <PlayVideosIn />
      <SettingRow id="ask-profile" help="Every time Wadi opens"><Switch checked={device.askForProfile} onChange={value => changeWithUndo(device.askForProfile, value, device.setAskForProfile)} /></SettingRow>
      {desktop ? <StartFullscreen desktop={desktop} /> : null}
      {desktop ? <SettingRow id="conversion" help={`Plays more formats, but works ${onMac() ? 'your Mac' : 'your computer'} harder. Without it, some videos may not play.`}><Switch checked={device.conversionEnabled} onChange={value => changeWithUndo(device.conversionEnabled, value, device.setConversionEnabled)} /></SettingRow> : null}
      <SettingRow id="placeholder-clips" help="Counts a source as failed when it plays a very short notice instead of the video. Turn this off if a real short video won’t play."><Switch checked={device.detectPlaceholderClips} onChange={value => changeWithUndo(device.detectPlaceholderClips, value, device.setDetectPlaceholderClips)} /></SettingRow>
      {desktop ? <Updates desktop={desktop} /> : null}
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
  const { state, busy, offer, check } = useDesktopUpdate(), [version, setVersion] = useState('')
  useEffect(() => { let active = true; void desktop.appVersion().then(value => { if (active) setVersion(value) }).catch(() => {}); return () => { active = false } }, [desktop])
  const downloading = state.kind === 'downloading'
  const text = offer ? `Version ${offer.version}` : state.kind === 'checking' ? 'Checking…' : state.kind === 'idle' && state.current ? 'Up to date' : null
  return <SettingRow id="updates" label={version ? `Wadi ${version}` : undefined} error={state.kind === 'error' ? state.message : null}
    // One status that stays, because a screen reader says nothing about a new one.
    help={<><span role="status">{text}</span>{downloading ? <div role="progressbar" aria-label="Downloading update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent} className="mt-2.5 h-1 max-w-60 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${state.percent}%` }} /></div> : null}</>}>
    {downloading ? null : <ActionButton aria-label={offer?.label ?? 'Check for updates'} disabled={busy || state.kind === 'checking'} onClick={offer?.accept ?? check}>{offer?.label ?? 'Check for updates'}</ActionButton>}
  </SettingRow>
}
