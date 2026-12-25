import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LookSync } from '@/components/look-sync'
import { captionStyle } from '@/features/media/detail/player/caption-style'
import { initialLocalPlaybackState } from '@/features/media/detail/player/state'
import type { DesktopUpdate } from '@/lib/desktop'
import { defaultAutoPlayback, useAutoPlayback } from '@/store/auto-playback'
import { useDeviceStore } from '@/store/device-store'
import { useSourceHistory } from '@/store/source-history'
import { createSettingsApp, installDesktop, onPhone, resetSettingsApp } from '@/test/settings-app'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
afterEach(resetSettingsApp)
const toggle = async (name: string) => { await waitFor(() => expect(screen.getByRole('switch', { name })).toBeEnabled()); return screen.getByRole('switch', { name }) }
const choose = async (name: string, value: string) => { await waitFor(() => expect(screen.getByRole('combobox', { name })).toBeEnabled()); fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } }) }
const playback = '/api/profiles/qa-profile/playback-settings', layout = '/api/settings/browse-layout'
const undo = async () => userEvent.click(await screen.findByRole('button', { name: 'Undo' }))

describe('Playback and Fine tuning', () => {
  it('leaves a profile alone until something is chosen, then fills in a preset with Undo', async () => {
    useAutoPlayback.getState().update({ preferredResolution: 1440 })
    const app = createSettingsApp(request)
    await app.open('/settings/playback')
    for (const name of ['Best picture', 'Balanced', 'Small files']) expect(await screen.findByRole('radio', { name })).not.toBeChecked()
    expect(screen.getByText(/Sources stay in your addons’ order.*prefers 1440p/)).toBeInTheDocument()
    expect(app.writes(playback)).toEqual([])
    await userEvent.click(screen.getByRole('radio', { name: 'Best picture' }))
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { preset: 'best', enabled: true } }))
    // 1440p was chosen by hand on this device, so it stays.
    expect(app.api.state.playback).toMatchObject({ 'qa-profile': { preferredResolution: 1440 } })
    expect(screen.getByRole('link', { name: /Fine tuning.*1 changed/ })).toBeInTheDocument()
    await undo()
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Best picture' })).not.toBeChecked())
    // Undone all the way: the profile follows this device again.
    expect(app.api.state.playback).toEqual({})
    expect(useAutoPlayback.getState().settings.enabled).toBe(false)
  })
  it('works for an account that saved a rule without a marker, and Undo removes the preset again', async () => {
    const app = createSettingsApp(request), before = { ...defaultAutoPlayback, maxResolution: 1440, cachedMode: 'only', cachedIndicator: '' }
    const saved = () => (app.api.state.playback as Record<string, object>)['qa-profile']
    app.api.state.playback = { 'qa-profile': before }
    await app.open('/settings/playback')
    expect(saved()).toBe(before)
    await userEvent.click(await screen.findByRole('radio', { name: 'Best picture' }))
    await waitFor(() => expect(saved()).toMatchObject({ preset: 'best', enabled: true, cachedMode: 'only', cachedIndicator: '⚡' }))
    await undo()
    await waitFor(() => expect(saved()).toEqual(before))
    await app.go('/settings/playback/fine-tuning')
    await userEvent.click(await toggle('Pick a source for me'))
    await waitFor(() => expect(saved()).toMatchObject({ enabled: true, cachedIndicator: '⚡' }))
  })
  it('keeps the page when only refreshing it fails', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback')
    await screen.findByRole('radio', { name: 'Balanced' })
    let asked = false
    app.before(call => { if (call.path === playback) { asked = true; throw new Error('offline') } })
    fireEvent.focus(window)
    await waitFor(() => expect(asked).toBe(true))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(screen.getByRole('radio', { name: 'Balanced' })).toBeInTheDocument()
  })
  it('marks changed options, resets one, then all', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback/fine-tuning')
    await choose('Video format', 'HEVC')
    await choose('Highest resolution', '1080')
    expect(screen.getByRole('button', { name: 'Reset 2 changes' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reset Video format' }))
    expect(screen.getByRole('combobox', { name: 'Video format' })).toHaveValue('any')
    await userEvent.click(screen.getByRole('button', { name: 'Reset 1 change' }))
    expect(screen.getByRole('combobox', { name: 'Highest resolution' })).toHaveValue('2160')
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull()
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { codec: 'any', maxResolution: 2160 } }))
  })
  it('works out what starts right away unless a marker is typed in, and can still turn the rule off', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback/fine-tuning')
    await choose('Sources that start right away', 'only')
    const marker = screen.getByRole('textbox', { name: 'How to spot them' })
    expect(marker).toHaveValue(''); expect(marker).toHaveAttribute('placeholder', 'Automatic')
    fireEvent.change(marker, { target: { value: 'INSTANT' } })
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { cachedMode: 'only', cachedIndicator: 'INSTANT' } }))
    // The server and older apps have no word for automatic but the default symbol.
    fireEvent.change(marker, { target: { value: ' ' } })
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { cachedMode: 'only', cachedIndicator: '⚡' } }))
    await userEvent.click(await toggle('Pick a source for me'))
    await choose('Sources that start right away', 'any')
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { cachedMode: 'any', enabled: true } }))
  })
  it('saves timing rules without turning on picking, and any amount through Other', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback/fine-tuning')
    await choose('Start the countdown', '120'); await choose('Counts as finished with', '60')
    await choose('Counts as started after', 'other')
    const amount = screen.getByRole('spinbutton', { name: 'Counts as started after, seconds' })
    fireEvent.change(amount, { target: { value: '301' } })
    expect(amount).toBeInvalid()
    fireEvent.change(amount, { target: { value: '47' } })
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { enabled: false, nextEpisodeLeadSeconds: 120, finishRemainingSeconds: 60, ignoreStartSeconds: 47 } }))
  })
  it('can go back to following this device', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback/fine-tuning')
    await choose('Video format', 'AV1')
    await waitFor(() => expect(app.api.state.playback).toHaveProperty('qa-profile'))
    await userEvent.click(screen.getByRole('button', { name: 'Use this device’s defaults' }))
    await waitFor(() => expect(app.api.state.playback).not.toHaveProperty('qa-profile'))
    expect(screen.getByRole('combobox', { name: 'Video format' })).toHaveValue('any')
  })
  it('carries a change that is still saving to the next page', async () => {
    const app = createSettingsApp(request), hold = Promise.withResolvers<void>()
    app.before(call => call.method === 'PUT' ? hold.promise : undefined)
    await app.open('/settings/playback/fine-tuning')
    await choose('Highest resolution', '720')
    await app.go('/settings/playback')
    expect(await screen.findByRole('link', { name: /Fine tuning.*1 changed/ })).toBeInTheDocument()
    await userEvent.click(await toggle('Switch sources if one fails'))
    hold.resolve()
    await waitFor(() => expect(app.api.state.playback).toMatchObject({ 'qa-profile': { maxResolution: 720, autoRecover: false } }))
  })
  it('offers a retry instead of editing the wrong values when loading fails', async () => {
    const app = createSettingsApp(request)
    app.before(call => { if (call.path === playback) throw new Error('offline') })
    await app.open('/settings/playback')
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your playback settings.')
    expect(screen.queryByRole('radio')).toBeNull()
    app.before(() => {})
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('radio', { name: 'Balanced' })).toBeInTheDocument()
  })
})

describe('Skip intros', () => {
  it('saves for this profile and puts the switch back when that fails', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/playback')
    const skip = await toggle('Skip intros and recaps')
    expect(skip).toBeChecked()
    await userEvent.click(skip)
    await waitFor(() => expect(app.api.state.skip).toEqual({ 'qa-profile': false }))
    app.before(call => { if (call.method === 'PUT') throw new Error('offline') })
    await userEvent.click(skip)
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that')
    expect(skip).not.toBeChecked()
  })
  it('cannot be changed while its value is unknown', async () => {
    const app = createSettingsApp(request)
    app.before(call => { if (call.path === '/api/settings/introdb') throw new Error('offline') })
    await app.open('/settings/playback')
    expect(await screen.findByText(/Couldn’t load this/, undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Skip intros and recaps' })).toBeDisabled()
  })
})

describe('Appearance', () => {
  const noSystemTheme = () => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  it('offers eight themes and puts the chosen one on the page at once, with Undo', async () => {
    noSystemTheme(); render(<LookSync />)
    await createSettingsApp(request).open('/settings/appearance')
    const themes = await screen.findByRole('radiogroup', { name: 'Theme' })
    expect(within(themes).getAllByRole('radio').map(option => option.textContent)).toEqual(['Match system', 'Light', 'Dark', 'Black', 'Dusk', 'Oasis', 'Midnight', 'Sand'])
    expect(within(themes).getByRole('radio', { name: 'Match system' })).toBeChecked()
    await userEvent.click(within(themes).getByRole('radio', { name: 'Dusk' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dusk')
    expect(document.documentElement).toHaveClass('dark')
    expect(JSON.parse(localStorage.getItem('wadi.device')!).state.theme).toBe('dusk')
    await undo()
    expect(useDeviceStore.getState().theme).toBe('system')
  })
  it('changes the size on letting go of the slider, not while it is held', async () => {
    await createSettingsApp(request).open('/settings/appearance')
    const slider = await screen.findByRole('slider', { name: 'Size' })
    expect(slider).toHaveAttribute('aria-valuetext', '100%')
    fireEvent.input(slider, { target: { value: '4' } })
    expect(slider).toHaveAttribute('aria-valuetext', '125%')
    expect(useDeviceStore.getState().size).toBe(100)
    fireEvent(slider, new Event('change', { bubbles: true }))
    expect(useDeviceStore.getState().size).toBe(125)
    await undo()
    expect(slider).toHaveAttribute('aria-valuetext', '100%')
  })
  it('offers a phone only the sizes that suit it', async () => {
    vi.stubGlobal('screen', { width: 390, height: 844 })
    act(() => useDeviceStore.setState({ size: 150 }))
    await createSettingsApp(request).open('/settings/appearance')
    const slider = await screen.findByRole('slider', { name: 'Size' })
    expect(slider).toHaveAttribute('max', '2'); expect(slider).toHaveAttribute('aria-valuetext', '125%')
  })
  it('leaves out the size where only one fits', async () => {
    vi.stubGlobal('screen', { width: 320, height: 568 })
    await createSettingsApp(request).open('/settings/appearance')
    expect(await screen.findByRole('radiogroup', { name: 'Hide spoilers' })).toBeInTheDocument()
    expect(screen.queryByRole('slider')).toBeNull()
  })
  it('saves what to hide of episodes', async () => {
    await createSettingsApp(request).open('/settings/appearance')
    const choices = await screen.findByRole('radiogroup', { name: 'Hide spoilers' })
    expect(within(choices).getByRole('radio', { name: 'Off' })).toBeChecked()
    await userEvent.click(within(choices).getByRole('radio', { name: 'Pictures and titles' }))
    expect(useDeviceStore.getState().spoilers).toBe('titles')
  })
  it('is where the old address of the theme leads', async () => {
    await createSettingsApp(request).open('/settings/device#appearance')
    expect(screen.getByRole('heading', { level: 1, name: 'Appearance' })).toBeInTheDocument()
  })
  it('gives the desktop window the size and the colour, and takes steps from its View menu', async () => {
    const setLook = vi.fn(async () => {}); let step: (by: -1 | 0 | 1) => void = () => {}
    installDesktop({ setLook, onSizeStep: callback => { step = callback; return () => {} } })
    act(() => useDeviceStore.setState({ theme: 'oasis', size: 125 }))
    noSystemTheme(); render(<LookSync />)
    expect(setLook).toHaveBeenCalledWith({ background: '#0a1716' }); expect(setLook).toHaveBeenCalledWith({ size: 125 })
    expect(document.documentElement.style.zoom).toBe('')
    act(() => { step(1); step(1) }); expect(useDeviceStore.getState().size).toBe(150)
    act(() => step(0)); expect(useDeviceStore.getState().size).toBe(100)
    act(() => step(-1)); expect(setLook).toHaveBeenLastCalledWith({ size: 90 })
  })
})
describe('App and player', () => {
  it('can stop skipping short provider notices', async () => {
    await createSettingsApp(request).open('/settings/device')
    await userEvent.click(await toggle('Skip provider notices'))
    expect(useDeviceStore.getState().detectPlaceholderClips).toBe(false)
    await undo(); expect(useDeviceStore.getState().detectPlaceholderClips).toBe(true)
  })
})

describe('Home', () => {
  it('saves rows, their order, and films or series', async () => {
    const app = createSettingsApp(request), home = () => app.api.state.layouts as Record<string, { hero?: object; pages: { home: { order: string[]; hidden: string[]; catalogModes?: Record<string, string> } }; newEpisodes?: object }>
    await app.open('/settings/home')
    await userEvent.click(await toggle('Show Continue Watching'))
    await waitFor(() => expect(home()['qa-profile'].pages.home.hidden).toEqual(['continue_watching']))
    await userEvent.click(screen.getByRole('button', { name: 'Options for Popular' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Series' }))
    await waitFor(() => expect(Object.values(home()['qa-profile'].pages.home.catalogModes ?? {})).toEqual(['series']))
    const rows = () => within(screen.getByRole('list', { name: 'Home rows' })).getAllByRole('switch').map(item => item.getAttribute('aria-label'))
    const before = rows()
    await userEvent.click(screen.getByRole('button', { name: 'Options for Popular' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }))
    await waitFor(() => expect(rows()).not.toEqual(before))
    expect(rows()[0]).toBe('Show Continue Watching')
    await undo()
    await waitFor(() => expect(rows()).toEqual(before))
    await userEvent.click(screen.getByRole('button', { name: 'Reset Home' }))
    await waitFor(() => expect(home()['qa-profile'].pages.home.hidden).toEqual([]))
    expect(app.writes(layout).every(call => call.profileId === 'qa-profile')).toBe(true)
  })
  it('has a page for the top of Home, and one switch each for Search and channels', async () => {
    const app = createSettingsApp(request), saved = () => (app.api.state.layouts as Record<string, object>)['qa-profile']
    await app.open('/settings/home')
    await userEvent.click(await toggle('Suggestions in Search')); await userEvent.click(await toggle('Made for you channels'))
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { search: false, channels: false } }))
    await undo()
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { search: false, channels: true } }))
    await userEvent.click(screen.getByRole('link', { name: /^Top of Home.*Made for you/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Top of Home' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Back to Home' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
  })
  describe('Top of Home', () => {
    type Hero = { hidden: boolean; source: string; rotate: boolean; keepRows?: boolean; sources: { key: string; on: boolean }[] }
    const start = async (hero?: object) => {
      const app = createSettingsApp(request)
      if (hero) app.api.state.layouts = { 'qa-profile': { hero, pages: { home: { order: [], hidden: [] } } } }
      await app.open('/settings/home/top'); await screen.findByRole('list', { name: 'Top of Home' })
      return { app, hero: () => (app.api.state.layouts as Record<string, { hero: Hero }>)['qa-profile']?.hero }
    }
    const names = () => within(screen.getByRole('list', { name: 'Top of Home' })).getAllByRole('listitem').map(row => row.textContent)
    const preview = () => screen.findByRole('region', { name: 'Preview' })
    const popular = 'catalog:film-shelf:movie:popular'

    it('adds a catalog and a list, mixes them into the preview, and removes one again', async () => {
      const { hero } = await start()
      expect(names()).toEqual(['Made for you'])
      expect(await within(await preview()).findByText('Because you finished Salt Road')).toBeInTheDocument()
      const add = async (name: RegExp) => { await userEvent.click(screen.getByRole('button', { name: 'Add' })); await userEvent.click(await screen.findByRole('menuitemcheckbox', { name })) }
      await add(/^Popular/); await add(/^Friday films/)
      await waitFor(() => expect(hero()).toEqual({ hidden: false, source: 'auto', rotate: true, sources: [{ key: 'auto', on: true }, { key: popular, on: true }, { key: 'watchlist:list-friday', on: true }] }))
      expect(names()).toEqual(['Made for you', 'PopularFilm Shelf', 'Friday filmsWatchlist'])
      expect(await within(await preview()).findByText('6 titles')).toBeInTheDocument()
      // A preview only: nothing in it can be pressed.
      expect(within(await preview()).queryByRole('button')).toBeNull()
      await add(/^Popular/)
      await waitFor(() => expect(hero().sources.map(source => source.key)).toEqual(['auto', 'watchlist:list-friday']))
    })
    it('names the source above its title, and shows no banner once everything is off', async () => {
      const { hero } = await start({ hidden: false, source: popular, rotate: false })
      expect(names()).toEqual(['PopularFilm Shelf', 'Made for you'])
      expect(await within(await preview()).findByText('Popular')).toBeInTheDocument()
      expect(await toggle('Show Made for you')).not.toBeChecked()
      expect(await toggle('Change every 8 seconds')).not.toBeChecked()
      await userEvent.click(await toggle('Also keep these as rows'))
      await waitFor(() => expect(hero()).toMatchObject({ keepRows: false, source: popular }))
      await userEvent.click(await toggle('Show Popular'))
      await waitFor(() => expect(hero()).toMatchObject({ hidden: true, source: popular, rotate: false, keepRows: false }))
      expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull()
      for (const name of ['Also keep these as rows', 'Change every 8 seconds']) expect(screen.getByRole('switch', { name })).toBeDisabled()
    })
    it('lets what is gone be removed', async () => {
      const { hero } = await start({ hidden: false, source: 'catalog:gone:movie:x', rotate: true })
      expect(names()[0]).toBe('No longer available')
      await userEvent.click(screen.getByRole('button', { name: 'Remove No longer available' }))
      await waitFor(() => expect(hero()).toMatchObject({ hidden: true, sources: [{ key: 'auto', on: false }] }))
    })
  })
  it('turns Search and channels back on with Undo and with Reset', async () => {
    const app = createSettingsApp(request), saved = () => (app.api.state.layouts as Record<string, object>)['qa-profile']
    await app.open('/settings/home')
    await userEvent.click(await toggle('Made for you channels'))
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { channels: false } }))
    await undo()
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { search: true, channels: true } }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Made for you channels' })).toBeChecked())
    await userEvent.click(await toggle('Suggestions in Search'))
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { search: false } }))
    await userEvent.click(screen.getByRole('button', { name: 'Reset Home' }))
    await waitFor(() => expect(saved()).toMatchObject({ madeForYou: { search: true, channels: true } }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Suggestions in Search' })).toBeChecked())
  })
  it('picks up a change made in another window before saving its own', async () => {
    const app = createSettingsApp(request), layouts = () => app.api.state.layouts as Record<string, { madeForYou?: object }>
    await app.open('/settings/home')
    await userEvent.click(await toggle('Suggestions in Search'))
    await screen.findByRole('button', { name: 'Undo' })
    layouts()['qa-profile'] = { ...layouts()['qa-profile'], madeForYou: { search: false, channels: false } }
    fireEvent.focus(window)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Made for you channels' })).not.toBeChecked())
    // Undo would put the other window's change back too.
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    await userEvent.click(await toggle('Show Continue Watching'))
    await waitFor(() => expect(layouts()['qa-profile']).toMatchObject({ madeForYou: { search: false, channels: false }, pages: { home: { hidden: ['continue_watching'] } } }))
  })
  it('turns new episodes off with the row that once showed them, and keeps their options', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/home#release-days')
    await choose('Count releases from', '30'); await choose('Follow shows from', 'list-friday')
    await userEvent.click(await toggle('Include specials'))
    await waitFor(() => expect(app.api.state.layouts).toMatchObject({ 'qa-profile': { newEpisodes: { days: 30, listId: 'list-friday', includeSpecials: true } } }))
    await userEvent.click(await toggle('Show new episodes'))
    await waitFor(() => expect(app.api.state.layouts).toMatchObject({ 'qa-profile': { pages: { home: { hidden: ['new_episodes'] } } } }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^New episodes/ })).toBeNull())
    // The +1 badges still follow the rest of these.
    expect(screen.getByRole('switch', { name: 'Include specials' })).toBeEnabled()
    await userEvent.click(await toggle('Show +1 badges on shows'))
    for (const name of ['Follow shows from', 'Count releases from']) expect(screen.getByRole('combobox', { name })).toBeDisabled()
  })
})

describe('Subtitles', () => {
  it('starts from this device’s style, saves to the profile and previews what the player shows', async () => {
    const app = createSettingsApp(request)
    localStorage.setItem('wadi.device.player.v1', JSON.stringify({ ...app.api.state.playerDefaults, subtitle_size: 0.9, subtitle_font_family: 'serif', playback_speed: 1.5 }))
    await app.open('/settings/subtitles')
    expect(await screen.findByRole('radio', { name: 'Small' })).toBeChecked()
    expect(app.api.state.styles).toEqual({})
    await userEvent.click(screen.getByRole('radio', { name: 'Yellow' }))
    await waitFor(() => expect(app.api.state.styles).toMatchObject({ 'qa-profile': { subtitle_size: 0.9, subtitle_font_family: 'serif', subtitle_text_color: '#f5dc6e' } }))
    await app.go('/settings/subtitles/exact')
    fireEvent.change(await screen.findByRole('slider', { name: 'Outline weight' }), { target: { value: '3' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Outline colour' }), { target: { value: '#ff0000' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Background colour' }), { target: { value: 'nonsense' } })
    const expected = captionStyle({ ...initialLocalPlaybackState, subtitleSize: 0.9, subtitleOutlineWidth: 3, subtitleOutlineColor: '#ff0000', subtitleFontFamily: 'serif' })
    const preview = screen.getByRole('img', { name: 'Subtitle preview' }).querySelector('p')!
    expect(preview.style.textShadow).toBe(Object.assign(document.createElement('p').style, { textShadow: expected.textShadow }).textShadow); expect(preview.style.textShadow).not.toBe('')
    await waitFor(() => expect(app.api.state.styles).toMatchObject({ 'qa-profile': { subtitle_outline_width: 3, subtitle_outline_color: '#ff0000', subtitle_background_color: '#000000' } }))
    expect(JSON.parse(localStorage.getItem('wadi.device.player.v1')!)).toMatchObject({ playback_speed: 1.5 })
  })
  it('can take the outline away', async () => {
    await createSettingsApp(request).open('/settings/subtitles/exact')
    fireEvent.change(await screen.findByRole('combobox', { name: 'Border style' }), { target: { value: 'shadow' } })
    const preview = () => screen.getByLabelText('Subtitle preview').querySelector('p')!.style.textShadow
    await waitFor(() => expect(preview()).toContain('px'))
    fireEvent.change(screen.getByRole('slider', { name: 'Outline weight' }), { target: { value: '0' } })
    expect(preview()).toBe('none')
  })
})

describe('Addons', () => {
  it('shows what a link is before adding it', async () => {
    const app = createSettingsApp(request, 'empty')
    await app.open('/settings/addons')
    expect(await screen.findByText('No addons yet')).toBeInTheDocument()
    const link = screen.getByRole('textbox', { name: 'Addon link' })
    await userEvent.type(link, 'nonsense{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the full link')
    await userEvent.clear(link); await userEvent.type(link, 'https://new.example.test/manifest.json{Enter}')
    const preview = await screen.findByRole('group', { name: 'Addon to add' })
    expect(preview).toHaveTextContent('Sample Newcomer'); expect(preview).toHaveTextContent('Version 1.2.0'); expect(preview).toHaveTextContent('movie, series'); expect(preview).toHaveTextContent('https://new.example.test/manifest.json')
    expect(app.api.state.addons).toHaveLength(0)
    await userEvent.click(within(preview).getByRole('button', { name: 'Add addon' }))
    expect(await screen.findByRole('list', { name: 'Your addons' })).toHaveTextContent('Sample Newcomer')
  })
  it('sets up, copies, reorders and removes with confirmation', async () => {
    const user = userEvent.setup()
    const app = createSettingsApp(request)
    await app.open('/settings/addons')
    const option = async (addon: string, name: string) => { await user.click(await screen.findByRole('button', { name: `Options for ${addon}` })); await user.click(await screen.findByRole('menuitem', { name })) }
    await option('Sample Streams', 'Set up')
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), 'north')
    // Escape asks about what was typed.
    await user.keyboard('{Escape}'); await user.click(await screen.findByRole('button', { name: 'Keep editing' }))
    expect(within(dialog).getByRole('textbox')).toHaveValue('north')
    // It comes back with what was typed when saving failed.
    app.before(call => { if (call.path.endsWith('/configure')) throw new Error('Offline') })
    await user.click(within(dialog).getByRole('button', { name: /Save/ }))
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    app.before(() => {})
    const again = await screen.findByRole('dialog'); expect(within(again).getByRole('textbox')).toHaveValue('north')
    await user.click(within(again).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(app.api.state.addons.find(addon => addon.id === 'sample-streams')).toMatchObject({ config: { region: 'north' } }))
    // Nothing was typed this time.
    await option('Sample Streams', 'Set up'); await screen.findByRole('dialog'); await user.keyboard('{Escape}'); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await option('Film Shelf', 'Copy link')
    expect(await navigator.clipboard.readText()).toBe('https://film-shelf.example.test/manifest.json')
    await option('Film Shelf', 'Move down')
    await waitFor(() => expect(app.api.state.addons.map(addon => addon.id)).toEqual(['sample-streams', 'film-shelf', 'caption-box']))
    await option('Film Shelf', 'Remove')
    expect(app.api.state.addons).toHaveLength(3)
    app.before(call => { if (call.method === 'DELETE') throw new Error('Could not remove it') })
    await user.click(await screen.findByRole('button', { name: 'Remove addon' }))
    expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toHaveTextContent('Could not remove it')
    app.before(() => {})
    await user.click(screen.getByRole('button', { name: 'Remove addon' }))
    await waitFor(() => expect(screen.queryByText('Film Shelf')).toBeNull())
  })
  it('says which addon did not answer and clears it when it does', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/addons')
    expect(await screen.findByText('Didn’t answer last time')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try Caption Box again' }))
    await waitFor(() => expect(screen.queryByText('Didn’t answer last time')).toBeNull())
    expect(app.writes('/api/addons/caption-box/check')).toHaveLength(1)
  })
  it('searches a long list', async () => {
    await createSettingsApp(request, 'crowded').open('/settings/addons')
    expect(await screen.findByText('Gave an error last time')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Options for Sample addon 3' })); await userEvent.click(await screen.findByRole('menuitem', { name: 'Details' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(/returned HTTP 503/)
    await userEvent.keyboard('{Escape}')
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search your addons' }), 'collection 7')
    expect(within(screen.getByRole('list', { name: 'Your addons' })).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Reorder Sample addon 7' })).toBeDisabled()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search your addons' }), 'zz')
    expect(screen.getByText(/No addons match/)).toBeInTheDocument()
  })
})

describe('Account', () => {
  it('changes the password and says what happens to other devices and apps', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/account')
    const fill = async (current: string, next: string) => { for (const [name, value] of [['Current password', current], ['New password', next]]) fireEvent.change(await screen.findByLabelText(name), { target: { value } }); await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change password' })) }
    await userEvent.click(await screen.findByRole('button', { name: 'Change password' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('API keys and connected apps will lose access')
    // In the order password managers expect, with the account they belong to.
    const form = document.querySelector<HTMLFormElement>('form#change-password')!
    expect([...form.querySelectorAll('input')].map(input => [input.name, input.autocomplete])).toEqual([['username', 'username'], ['current-password', 'current-password'], ['new-password', 'new-password']])
    expect(new FormData(form).get('username')).toBe('qa@example.invalid'); expect(form.method).toBe('post'); expect(screen.getByLabelText('Current password')).toHaveFocus()
    await fill('wrong-password', 'new-password')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Current password is incorrect.'))
    await fill('old-password', 'new-password')
    expect(await screen.findByText(/Your other devices are signed out/)).toBeInTheDocument()
    expect(app.writes('/api/account/password')).toHaveLength(2)
  })
  it('edits, adds and deletes profiles', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ash' }))
    const name = screen.getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(name).toHaveFocus(); expect(screen.getByRole('alert')).toHaveTextContent('Enter a profile name.')
    await userEvent.type(name, 'Ashley'); expect(screen.getByRole('tab', { name: 'Colours' })).toHaveAttribute('aria-selected', 'true'); await userEvent.click(screen.getByRole('radio', { name: 'Sage' })); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ashley' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete profile' }))
    expect(app.api.state.profiles).toHaveLength(3)
    await userEvent.click(screen.getByRole('button', { name: 'Delete profile' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Ashley' })).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Add profile' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Guest'); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: 'Edit Guest' })).toBeInTheDocument()
  })
  it('starts a new profile with a picture nobody has, and moves through the pictures by row with the arrow keys', async () => {
    const app = createSettingsApp(request)
    app.api.state.profiles[1].avatar_key = 'avatar-fennec'; app.api.state.profiles[2].avatar_key = 'avatar-hoopoe'
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Add profile' }))
    const pictures = within(screen.getByRole('radiogroup', { name: 'Picture' })).getAllByRole('radio')
    expect(pictures).toHaveLength(24); expect(pictures[1]).toBeChecked()
    // jsdom has no layout: six to a row.
    pictures.forEach((picture, index) => Object.defineProperty(picture, 'offsetTop', { value: Math.floor(index / 6) * 100 }))
    act(() => pictures[1].focus())
    for (const [key, index] of [['ArrowDown', 7], ['ArrowRight', 8], ['ArrowUp', 2], ['ArrowUp', 19], ['ArrowDown', 2], ['ArrowLeft', 1], ['ArrowUp', 18], ['ArrowRight', 19]] as const) {
      await userEvent.keyboard(`{${key}}`)
      expect(pictures[index]).toBeChecked(); expect(pictures[index]).toHaveFocus()
    }
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Guest{Enter}')
    await waitFor(() => expect(app.writes('/api/profiles')).toMatchObject([{ body: { name: 'Guest', avatar_key: 'avatar-mummy' } }]))
  })
  it('moves through every colour with up and down when the last row is short', async () => {
    const app = createSettingsApp(request)
    app.api.state.profiles[1].avatar_key = 'avatar-1'
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ash' }))
    const colours = within(screen.getByRole('radiogroup', { name: 'Colour' })).getAllByRole('radio')
    // Four to a row on a phone, so two in the second.
    colours.forEach((colour, index) => Object.defineProperty(colour, 'offsetTop', { value: Math.floor(index / 4) * 100 }))
    act(() => colours[0].focus())
    const visit = async (key: string) => { const seen = []; for (let press = 0; press < 6; press++) { await userEvent.keyboard(`{${key}}`); seen.push(colours.indexOf(document.activeElement as HTMLElement)) } return seen }
    expect(await visit('ArrowDown')).toEqual([4, 1, 5, 2, 3, 0]); expect(await visit('ArrowUp')).toEqual([3, 2, 5, 1, 4, 0])
  })
  it('shows a typed link once it is whole, and asks no other site for a picture on the way', async () => {
    const app = createSettingsApp(request), asked: string[] = []
    app.api.state.profiles[1].avatar_key = 'avatar-owl'
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ash' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Your own' }))
    const seen = new MutationObserver(() => document.querySelectorAll<HTMLImageElement>('[role=dialog] img').forEach(({ src }) => { if (src.includes('invalid') || src.startsWith('https://e')) asked.push(src) }))
    seen.observe(document.body, { subtree: true, childList: true, attributes: true })
    await userEvent.type(screen.getByRole('textbox', { name: 'Image link' }), 'https://example.invalid/me.png')
    await waitFor(() => expect(asked).toContain('https://example.invalid/me.png'))
    seen.disconnect(); expect(new Set(asked).size).toBe(1)
    await userEvent.click(screen.getByRole('tab', { name: 'Pictures' })); await userEvent.click(screen.getByRole('radio', { name: 'Sleepy crescent moon' }))
    expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute('src', '/avatars/moon.webp')
  })
  it('opens on a linked image, asks for a real link, and goes back to a picture when it is emptied', async () => {
    const app = createSettingsApp(request), url = 'https://example.invalid/me.png'
    app.api.state.profiles[1].avatar_key = url
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ash' }))
    const own = screen.getByRole('tab', { name: 'Your own' }), link = screen.getByRole('textbox', { name: 'Image link' })
    expect(own).toHaveAttribute('aria-selected', 'true'); expect(link).toHaveValue(url)
    await userEvent.clear(link); await userEvent.type(link, 'photo'); await userEvent.click(screen.getByRole('tab', { name: 'Pictures' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a link'); expect(own).toHaveAttribute('aria-selected', 'true'); expect(link).toHaveFocus()
    await userEvent.clear(link); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(app.api.state.profiles[1].avatar_key).toBe('avatar-fennec'))
  })
  it('keeps a picture this version does not know when only the name changes', async () => {
    const app = createSettingsApp(request)
    app.api.state.profiles[1].avatar_key = 'avatar-zebra'
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Ash' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'ley'); await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(app.api.state.profiles[1]).toMatchObject({ name: 'Ashley', avatar_key: 'avatar-zebra' }))
  })
  it('will not delete the only profile, or add a sixth', async () => {
    const one = createSettingsApp(request, 'empty')
    await one.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Robin' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete profile' })).toBeNull()
    resetSettingsApp()
    await createSettingsApp(request, 'crowded').open('/settings/account')
    expect(await screen.findByText(/That’s the limit of 5 profiles/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add profile' })).toBeNull()
  })
  it('deletes the account only with its email and password', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete account' }))
    const confirm = screen.getByRole('button', { name: 'Delete account permanently' })
    expect(confirm).toBeDisabled()
    expect(screen.getByLabelText('Enter qa@example.invalid to confirm')).toHaveAttribute('autocomplete', 'off'); expect(screen.getByLabelText('Enter qa@example.invalid to confirm')).toHaveAttribute('data-1p-ignore')
    await userEvent.type(screen.getByLabelText('Enter qa@example.invalid to confirm'), 'qa@example.invalid'); await userEvent.type(screen.getByLabelText('Current password'), 'secret')
    await userEvent.click(confirm)
    await waitFor(() => expect(app.writes('/api/account')).toMatchObject([{ method: 'DELETE', body: { email: 'qa@example.invalid', password: 'secret' } }]))
  })
})

describe('Leaving and learning', () => {
  it('downloads the account’s data, says it is private, and reports a failure', async () => {
    const app = createSettingsApp(request), create = vi.fn<(data: Blob) => string>(() => 'blob:synthetic'), clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => {} }))
    let tries = 0
    app.before(call => { if (call.path === '/api/account/export' && !tries++) throw new Error('offline') })
    // An answer that stops half way is no JSON, and comes as the text it is.
    const handle = app.api.handle
    app.api.handle = call => call.path === '/api/account/export' && tries === 2 ? { status: 200, body: '{"version":1,"profiles":[{"id":' } : handle(call)
    await app.open('/settings/account')
    for (const wanted of [1, 2]) {
      await userEvent.click(await screen.findByRole('button', { name: 'Download your data' }))
      await waitFor(() => expect(tries).toBe(wanted))
      expect(await screen.findByText('Couldn’t prepare your data. Please try again.')).toBeInTheDocument()
      expect(clicked).not.toHaveBeenCalled()
    }
    await userEvent.click(screen.getByRole('button', { name: 'Download your data' }))
    expect(await screen.findByText(/it includes addon links, which can hold private keys/)).toBeInTheDocument()
    expect(create.mock.calls[0][0].type).toBe('application/json')
    expect(clicked).toHaveBeenCalledOnce(); clicked.mockRestore()
  })

  it('opens the legal pages and source, outside the app on the desktop', async () => {
    const openPage = vi.fn(async () => {}), openExternal = vi.fn(async () => {})
    await createSettingsApp(request).open('/settings/account')
    const link = async (name: string) => screen.findByRole('link', { name })
    expect(await link('Terms')).toHaveAttribute('href', '/terms'); expect(await link('Privacy')).toHaveAttribute('href', '/privacy')
    installDesktop({ openPage, openExternal })
    await userEvent.click(await link('Terms')); await userEvent.click(await link('Privacy')); await userEvent.click(await link('Source code'))
    expect(openPage.mock.calls).toEqual([['/terms'], ['/privacy']])
    expect(openExternal).toHaveBeenCalledWith('https://github.com/westbrookdaniel/wadi')
  })

  it('forgets what worked for this profile only', async () => {
    const stream = { url: 'https://media.example.invalid/film.mp4', name: '1080p' } as never
    act(() => { for (const profile of ['qa-profile', 'qa-second']) useSourceHistory.getState().record(profile, stream, true) })
    expect(Object.keys(useSourceHistory.getState().reliability)).toHaveLength(2)
    await createSettingsApp(request).open('/settings/playback/fine-tuning')
    await userEvent.click(await screen.findByRole('button', { name: 'Forget what worked' }))
    expect(await screen.findByText('Cleared')).toBeInTheDocument()
    const left = Object.keys(useSourceHistory.getState().reliability)
    expect(left).toHaveLength(1); expect(left[0]).toContain('qa-second')
  })
})

describe('App and player', () => {
  it('keeps desktop-only settings off the web', async () => {
    await createSettingsApp(request).open('/settings/device')
    expect(await toggle('Skip provider notices')).toBeInTheDocument()
    expect(screen.getByText('Only changes this browser.')).toBeInTheDocument()
    for (const name of ['Start in full screen', 'Convert unsupported video']) expect(screen.queryByRole('switch', { name })).toBeNull()
    expect(screen.queryByText(/Wadi version|Check for updates/)).toBeNull()
  })
  it('remembers the chosen player while videos open in Wadi', async () => {
    const saved = () => JSON.parse(localStorage.getItem('wadi.device.playback.v1') ?? '{}')
    await createSettingsApp(request).open('/settings/device')
    await choose('Play videos in', 'custom')
    const template = await screen.findByRole('textbox', { name: 'Custom player link' })
    fireEvent.change(template, { target: { value: 'no-placeholder' } })
    expect(template).toBeInvalid()
    fireEvent.change(template, { target: { value: 'player://open?u={url}' } })
    await waitFor(() => expect(saved()).toMatchObject({ stream_action: 'external', external_player_preset: 'custom', external_player_template: 'player://open?u={url}' }))
    await choose('Play videos in', 'copy')
    await waitFor(() => expect(saved()).toMatchObject({ stream_action: 'copy', external_player_preset: 'custom', external_player_template: 'player://open?u={url}' }))
    await choose('Play videos in', 'wadi')
    await waitFor(() => expect(saved()).toMatchObject({ stream_action: 'internal', external_player_template: 'player://open?u={url}' }))
  })
  it('saves device switches at once, with Undo', async () => {
    await createSettingsApp(request).open('/settings/device')
    await userEvent.click(await toggle('Ask who’s watching'))
    expect(useDeviceStore.getState().askForProfile).toBe(true)
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
    expect(useDeviceStore.getState().askForProfile).toBe(false)
  })
  it('loads, saves and keeps the full screen preference across visits', async () => {
    let saved = true
    const unsubscribe = vi.fn(), set = vi.fn(async (value: boolean) => { saved = value; return value })
    installDesktop({ getStartFullscreen: async () => saved, setStartFullscreen: set, onStartFullscreenChanged: () => unsubscribe })
    const app = createSettingsApp(request)
    await app.open('/settings/device')
    const full = await toggle('Start in full screen')
    await waitFor(() => expect(full).toBeChecked())
    await userEvent.click(full)
    await waitFor(() => expect(full).not.toBeChecked())
    expect(set).toHaveBeenCalledWith(false)
    await app.go('/settings/home'); expect(unsubscribe).toHaveBeenCalled(); await app.go('/settings/device')
    const again = await toggle('Start in full screen')
    await waitFor(() => expect(again).toBeEnabled())
    expect(again).not.toBeChecked()
  })
  it('follows the desktop menu and allows a retry after a failed save', async () => {
    let notify: (value: boolean) => void = () => {}
    const set = vi.fn(async (value: boolean) => value).mockRejectedValueOnce(new Error('Disk full'))
    installDesktop({ setStartFullscreen: set, onStartFullscreenChanged: callback => { notify = callback; return () => {} } })
    await createSettingsApp(request).open('/settings/device')
    const full = await toggle('Start in full screen')
    await waitFor(() => expect(full).toBeEnabled())
    await userEvent.click(full)
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that')
    expect(full).not.toBeChecked()
    await userEvent.click(full)
    await waitFor(() => expect(full).toBeChecked())
    act(() => notify(false))
    expect(full).not.toBeChecked()
  })
  it('says it is up to date only after checking', async () => {
    let send: (state: DesktopUpdate) => void = () => {}
    const download = vi.fn(async () => {}), restart = vi.fn(async () => {})
    installDesktop({ onUpdate: callback => { send = callback; return () => {} }, checkUpdates: async () => { send({ kind: 'checking' }); send({ kind: 'idle', current: true }); return { kind: 'idle', current: true } }, downloadUpdate: download, restartToUpdate: restart })
    await createSettingsApp(request).open('/settings/device')
    expect(await screen.findByText('Wadi 0.1.4')).toBeInTheDocument()
    expect(screen.queryByText('Up to date')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Check for updates/ }))
    expect(await screen.findByText('Up to date')).toBeInTheDocument()
    act(() => send({ kind: 'downloading', version: '0.2.0', percent: 40 }))
    expect(screen.getByRole('progressbar', { name: 'Downloading update' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.queryByRole('button', { name: /update/i })).toBeNull()
    act(() => send({ kind: 'ready', version: '0.2.0' }))
    expect(screen.getByText('Version 0.2.0')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    expect(restart).toHaveBeenCalledOnce()
    act(() => send({ kind: 'available', version: '0.2.0' }))
    await userEvent.click(screen.getByRole('button', { name: 'Download update' }))
    expect(download).toHaveBeenCalledOnce()
  })
})

it('uses sheets instead of menus on a phone', async () => {
  onPhone()
  await createSettingsApp(request).open('/settings/home')
  await userEvent.click(await screen.findByRole('button', { name: 'Options for Popular' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Options for Popular' })).getByRole('button', { name: 'Films' }))
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Show Popular' }).closest('li')).toHaveTextContent('Films from Film Shelf'))
})
