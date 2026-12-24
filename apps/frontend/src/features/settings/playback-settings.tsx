import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { introDbPreferencesQuery, updateIntroDbPreferences } from '@/api/introdb'
import { AUTOMATIC_MARKER, isAutomatic } from '@/features/media/detail/starts-right-away'
import { useAutosave } from '@/lib/autosave'
import { useAppStore } from '@/store/app-store'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { LinkRow, LoadError, PageHeader, Section, Segmented, SettingRow, SettingsLoading, Switch, ValueSelect } from './controls'
import { changedKeys, choosePreset, currentPreset, pictureSummary, presetIds, presets } from './presets'
import { seconds, usePlaybackForm } from './use-playback-form'

const languages = [['any', 'Any'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['ja', 'Japanese'], ['hi', 'Hindi'], ['it', 'Italian']] as const

/** Holds the page back until the saved values are known, so a change can never be built on the wrong ones. */
export function PlaybackReady({ header, children }: { header: ReactNode; children: ReactNode }) {
  const { ready, profileError, retryProfile } = usePlaybackDefaults()
  if (profileError) return <>{header}<LoadError onRetry={() => void retryProfile()}>Couldn’t load your playback settings.</LoadError></>
  return ready ? children : <>{header}<SettingsLoading rows={8} /></>
}

export function PlaybackSettings() {
  const header = <PageHeader title="Playback" />
  return <PlaybackReady header={header}>{header}<PlaybackForm /></PlaybackReady>
}

function PlaybackForm() {
  const { settings, update } = usePlaybackForm()
  const changed = changedKeys(settings).length, preset = currentPreset(settings)
  const nextValue = settings.autoplayNext ? String(settings.countdownSeconds) : 'off'
  const own = isAutomatic(settings.cachedIndicator) ? null : settings.cachedIndicator
  const language = languages.find(([value]) => value === settings.language)?.[1] ?? settings.language
  return <>
    <Section id="picture" title="Picture" className="mb-0 border-b border-border pb-4">
      <div className="pt-2"><Segmented label="Picture" value={preset} options={presetIds.map(id => ({ value: id, label: presets[id].label }))} onChange={id => update('picture', current => choosePreset(current, id))} /></div>
      <p className="pt-2 text-sm text-muted-foreground" aria-live="polite">{preset ? null : settings.enabled ? <strong className="font-medium text-foreground">Custom. </strong> : null}{pictureSummary(settings)}</p>
    </Section>
    <Section>
      <SettingRow id="audio-language" help={settings.language === 'any' ? 'English subtitles turn on when the audio isn’t English.' : `Prefers sources that list ${language}, and plays it when a file has several. English subtitles still turn on when the audio isn’t English.`}>
        <ValueSelect value={settings.language} onChange={value => update('language', { language: value })} options={languages.some(([value]) => value === settings.language) ? languages : [...languages, [settings.language, settings.language]]} />
      </SettingRow>
      <SettingRow id="start-right-away" help={own ? settings.cachedMode === 'only' ? `Wadi only picks sources marked ${own}` : settings.cachedMode === 'prefer' ? `Off, but sources marked ${own} are picked first` : `Only picks ones your addons mark ${own}`
        : settings.cachedMode === 'prefer' ? 'Off, but the ones that do are picked first' : 'Skips ones that have to download first. When an addon never says, its sources still count.'}>
        <Switch checked={settings.cachedMode === 'only'} onChange={only => update('cached', current => ({ ...current, cachedMode: only ? 'only' : 'any', cachedIndicator: isAutomatic(current.cachedIndicator) ? AUTOMATIC_MARKER : current.cachedIndicator }))} />
      </SettingRow>
      <SettingRow id="switch-sources" help="Keeps your place and tries the next best match"><Switch checked={settings.autoRecover} onChange={autoRecover => update('recover', { autoRecover })} /></SettingRow>
      <SettingRow id="next-episode" help={`${settings.preferBingeGroup ? 'Stays on the same release when it can. ' : ''}Only when videos play in Wadi.`}>
        <ValueSelect value={nextValue} onChange={value => update('next', value === 'off' ? { autoplayNext: false } : { autoplayNext: true, countdownSeconds: Number(value) })}
          options={[['off', 'Off'], ...[...new Set([3, 5, 10, 15, 20, 30, settings.countdownSeconds])].sort((a, b) => a - b).map(value => [String(value), `After ${seconds(value)}`] as const)]} />
      </SettingRow>
      <SkipSegments />
      <LinkRow id="fine-tuning" to="/settings/playback/fine-tuning" help="Every option, if you want it" value={changed ? `${changed} changed` : undefined} />
    </Section>
  </>
}

function SkipSegments() {
  const revision = useAppStore(state => state.authRevision)
  const preferences = useQuery(introDbPreferencesQuery(revision))
  const help = <>Shows a button when an intro, recap or outro is found in Wadi’s player. From <a className="underline underline-offset-4" href="https://introdb.app" target="_blank" rel="noreferrer">IntroDB</a>.</>
  if (!preferences.data) return <SettingRow id="skip-segments" help={help} error={preferences.isError ? <>Couldn’t load this. <button type="button" className="underline" onClick={() => void preferences.refetch()}>Try again</button></> : null}><Switch checked={false} disabled onChange={() => {}} /></SettingRow>
  return <SettingRow id="skip-segments" help={help}><SkipSwitch saved={preferences.data.enabled} /></SettingRow>
}
function SkipSwitch({ saved }: { saved: boolean }) {
  const client = useQueryClient(), revision = useAppStore(state => state.authRevision), profileId = useAppStore(state => state.activeProfileId)
  const { queryKey } = introDbPreferencesQuery(revision)
  const { value, change } = useAutosave(JSON.stringify(queryKey), saved, async enabled => {
    await client.cancelQueries({ queryKey })
    const result = await updateIntroDbPreferences(enabled, profileId)
    await client.cancelQueries({ queryKey })
    client.setQueryData(queryKey, result)
    // Drop buttons that were already found or are still being looked up.
    if (!result.enabled) { void client.cancelQueries({ queryKey: ['skip-segments', revision] }); client.removeQueries({ queryKey: ['skip-segments', revision] }) }
    return result.enabled
  })
  return <Switch checked={value} onChange={enabled => change('skip', () => enabled)} />
}
