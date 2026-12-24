import { describe, expect, it } from 'vitest'
import type { AddonManifest } from '@/api/types'
import { planRestore, type RestorePart } from './send-restore'
import { readWadiExport, type Unit, type WadiExport } from './wadi-export'

const at = (day: number) => `2025-01-${String(day).padStart(2, '0')}T10:00:00.000Z`
const person = (id: string, name: string, day = 1) => ({ id, user_id: 'old-user', name, avatar_key: 'avatar-2', theme_color: null, created_at: at(day) })
const addon = (id: string, value = {}) => ({ id, source_url: `https://${id}.example.test/KEY/manifest.json`, manifest_json: JSON.stringify({ id, name: `Addon ${id}` }), config_json: null, sort_order: 0, installed_at: at(1), ...value })
const list = (id: string, profile: string, name = 'Saved') => ({ id, user_id: 'old-user', profile_id: profile, name, description: null, created_at: at(1), updated_at: at(2) })
const item = (list: string, profile: string, id: string, value = {}) => ({ id: `row-${id}`, list_id: list, profile_id: profile, media_type: 'movie', media_id: id, video_id: null, title: `Film ${id}`, poster: null, release_info: null, meta_json: '{}', created_at: at(1), ...value })
const state = (profile: string, id: string, value = {}) => ({ id: `state-${id}`, profile_id: profile, media_type: 'movie', media_id: id, video_id: null, watched: 1, position_seconds: 0, duration_seconds: 60, created_at: at(1), updated_at: at(2), dismissed_at: null, ...value })
const channel = (id: string, profile: string, value = {}) => ({ id, profile_id: profile, kind: 'own', ready_key: null, number: 3, name: `Channel ${id}`, colour: 'teal', config_json: '{"sources":[]}', ...value })
const account = { version: 1, exported_at: at(9), account: { id: 'old-user', email: 'maya@example.test', introdb_enabled: true }, profiles: [person('p2', 'Theo', 2), person('p1', 'Maya')],
  addons: [addon('two', { sort_order: 1, config_json: '{"region":"north"}' }), addon('one')], lists: [list('l1', 'p1'), list('l2', 'p2')], list_items: [item('l2', 'p2', 'tt2'), item('l1', 'p1', 'tt1')],
  watch_states: [state('p1', 'tt1'), state('p1', 'tt3', { watched: 0 }), state('p2', 'tt2', { watched: 0, position_seconds: 30, dismissed_at: at(3) })], channels: [channel('c1', 'p1'), channel('c0', 'p1', { kind: 'ready' })], user_settings: [{ profile_id: 'p1', playback_prefs_json: '{"stream_action":"copy"}', skip_segments_enabled: null }] }
const raw = (file: unknown, installed: { source_url: string; manifest: AddonManifest }[] = []) => readWadiExport(typeof file === 'string' ? file : JSON.stringify(file), installed)
const read = (change = {}, installed?: Parameters<typeof raw>[1]) => raw({ ...account, ...change }, installed) as WadiExport
const sent = (units: Unit[]) => units.map(unit => [unit.to, unit.profile, unit.value.id])

describe('a Wadi download', () => {
  it('is read one profile after the other, the oldest first', () => {
    const file = read()
    expect(file.profiles.map(profile => profile.name)).toEqual(['Maya', 'Theo'])
    expect(sent(file.lists)).toEqual([['lists', 'p1', 'l1'], ['lists', 'p2', 'l2'], ['items', 'p1', 'tt1'], ['items', 'p2', 'tt2']])
    expect(sent(file.history)).toEqual([['history', 'p1', 'tt1'], ['history', 'p1', 'tt3'], ['history', 'p2', 'tt2']])
    // A cleared place counts against an older one, and is nothing to show.
    expect(file.history.map(unit => Boolean(unit.quiet))).toEqual([false, true, false])
    expect(file.history[2].value).toEqual({ type: 'movie', id: 'tt2', video: null, watched: false, position: 30, duration: 60, created: at(1), at: at(2), dismissed: at(3) })
    expect(sent(file.channels)).toEqual([['channels', 'p1', 'c1']])
    expect(file.addons).toMatchObject([{ id: 'one', name: 'Addon one' }, { id: 'two', config: { region: 'north' } }])
    expect(JSON.stringify(file)).not.toMatch(/maya@|old-user/)
  })

  it('says so when it is something else, or newer', () => {
    for (const file of ['', '<html>', '[]', '7', 'null', '{}', { version: 1 }, { version: '1', profiles: [] }, { profiles: [] }]) expect(raw(file), JSON.stringify(file)).toBeNull()
    expect(raw({ version: 2, profiles: [] })).toBe('newer')
  })

  it('can be from before channels and the rest, or have more than is known here', () => {
    const old = { version: 1, profiles: account.profiles, addons: [], lists: account.lists }
    expect(raw({ ...old, bell: [{ id: 'x' }], invites: 5 })).toMatchObject({ addons: [], history: [], channels: [], settings: [], lists: [{ to: 'lists' }, { to: 'lists' }] })
    // Whether to skip was a choice of the whole account.
    expect(read({ account: { introdb_enabled: false } }).settings.map(unit => [unit.profile, unit.value.skip])).toEqual([['p1', false], ['p2', false]])
    expect(read().settings.map(unit => [unit.profile, unit.value.skip])).toEqual([['p1', null]])
  })

  it('takes where a channel had got to along', () => {
    expect(read({ channel_places: [{ channel_id: 'c1', aired: { main: { x: 'y' } } }, null, 7] }).channels[0].value.aired).toEqual({ main: { x: 'y' } })
  })

  it('takes along what was cleared from New episodes, and when that was last opened', () => {
    const cleared = (video: unknown, profile = 'p1') => ({ profile_id: profile, media_id: 'tt1', video_id: video, cleared_at: at(3) })
    const file = read({ watch_states: [], cleared_episodes: [cleared('tt1:1:1'), cleared('x', 'gone'), cleared(null), cleared('tt1:1:2', 'p2')], new_episodes_opened: [{ profile_id: 'p2', opened_at: '2999-01-01T00:00:00.000Z' }, { profile_id: 'p1', opened_at: 'soon' }] })
    expect(file.history).toEqual([
      { to: 'cleared', profile: 'p1', quiet: true, value: { show: 'tt1', video: 'tt1:1:1', at: at(3) } }, { to: 'cleared', profile: 'p2', quiet: true, value: { show: 'tt1', video: 'tt1:1:2', at: at(3) } },
      { to: 'opened', profile: 'p2', quiet: true, value: { at: at(9) } },
    ])
  })

  it('has nothing from after it was made, so a wrong date cannot win again and again', () => {
    const file = read({ watch_states: [state('p1', 'tt1', { updated_at: '2999-01-01T00:00:00.000Z', dismissed_at: '2999-01-01T00:00:00.000Z' })] })
    expect(file.history[0].value).toMatchObject({ at: at(9), dismissed: at(9) })
  })

  it('leaves out pictures no request could hold', () => {
    const huge = `data:image/png;base64,${'A'.repeat(1_200_000)}`
    const file = read({ profiles: [{ ...person('p1', 'Maya'), avatar_key: huge, theme_color: huge }], list_items: [item('l1', 'p1', 'tt1', { poster: huge }), item('l1', 'p1', 'tt2', { poster: 'https://art.example.test/2.jpg' })] })
    expect(file.lists.filter(unit => unit.to === 'items').map(unit => unit.value.poster)).toEqual([null, 'https://art.example.test/2.jpg'])
    expect(JSON.stringify(file).length).toBeLessThan(10_000)
  })

  it('leaves out what does not fit together', () => {
    const file = read({ profiles: [...account.profiles, { id: 'p3', name: '  ' }, null, { id: { a: 1 }, name: 'x' }],
      lists: [list('l1', 'p1'), list('l9', 'gone'), list('l8', '__proto__'), { ...list('l7', 'p1'), created_at: 'soon' }], list_items: [item('l1', 'p2', 'tt5'), item('nowhere', 'p1', 'tt6'), item('l1', 'p1', 'x'.repeat(513)), item('l1', 'p1', 'tt7', { title: '\u0000' })],
      watch_states: [state('p1', 'tt1', { position_seconds: 1e300, duration_seconds: -5, updated_at: '9999-01-01' }), state('p1', 'tt2', { updated_at: 5 }), state('gone', 'tt3'), 'x'],
      channels: [channel('c1', 'p1', { config_json: '{' }), channel('c2', 'p1', { config_json: JSON.stringify({ sources: 'x'.repeat(300_000) }) })],
      addons: [addon('one', { source_url: 'http://192.168.1.4/manifest.json' }), addon('two', { source_url: 'javascript:alert(1)' }), addon('three'), addon('three')] })
    expect(file.profiles).toHaveLength(2)
    expect(sent(file.lists)).toEqual([['lists', 'p1', 'l1']])
    expect(file.history.map(unit => [unit.value.id, unit.value.position, unit.value.duration])).toEqual([['tt1', 1_000_000, null]])
    expect(String(file.history[0].value.at) <= new Date().toISOString()).toBe(true)
    expect(file.channels).toEqual([]); expect(file.addons.map(row => row.id)).toEqual(['three'])
  })
})

describe('what is sent', () => {
  const plan = (file: WadiExport, here: Record<string, string>, ...off: RestorePart[]) => planRestore(file, here, part => !off.includes(part)).plan
  it('goes only to profiles that are here when none are made', () => {
    const some = plan(read(), { p2: 'theirs' }, 'profiles')
    expect(some.profiles).toEqual([]); expect(sent(some.lists)).toEqual([['lists', 'p2', 'l2'], ['items', 'p2', 'tt2']]); expect(some.channels).toEqual([]); expect(some.settings).toEqual([])
    expect(plan(read(), { p2: 'theirs' }).profiles.map(unit => Boolean(unit.quiet))).toEqual([false, true])
  })
  it('still finds the lists that channels and Home show when no lists are restored', () => {
    const both = plan(read(), {}, 'lists')
    expect(both.lists).toEqual([]); expect(both.channels.map(unit => [unit.to, Boolean(unit.quiet)])).toEqual([['lists', true], ['lists', true], ['channels', false]]); expect(both.settings.map(unit => unit.to)).toEqual(['settings'])
    expect(plan(read(), {}, 'lists', 'channels').settings.map(unit => unit.to)).toEqual(['lists', 'lists', 'settings'])
  })
  it('leaves out addons that are here', () => {
    expect(plan(read({}, [{ source_url: 'https://one.example.test/KEY/manifest.json', manifest: {} }]), {}).addons.map(row => row.id)).toEqual(['two'])
  })
})
