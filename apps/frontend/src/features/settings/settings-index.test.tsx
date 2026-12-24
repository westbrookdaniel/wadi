import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { router } from '@/router'
import { autoPlaybackSchema } from '@/store/auto-playback'
import { createSettingsApp, installDesktop, onPhone, resetSettingsApp } from '@/test/settings-app'
import { oldLinks, searchSettings, settingEntries, settings, type SettingId, type SettingsPageId } from './settings-index'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async original => ({ ...await original<typeof import('@/api/client')>(), apiRequest: request }))
afterEach(resetSettingsApp)

const everything = { desktop: true }
const found = (query: string) => searchSettings(query, everything).map(entry => entry.id)

// Things that only appear once something is opened or chosen.
const reveal: Partial<Record<SettingsPageId, () => Promise<void>>> = {
  home: async () => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Options for New episodes' }))
    await user.click(await screen.findByRole('menuitem', { name: 'New episodes options' }))
    await screen.findByRole('dialog')
  },
  account: async () => { await userEvent.click(await screen.findByRole('button', { name: 'Connect' })); await screen.findByRole('dialog') },
  device: async () => { fireEvent.change(await screen.findByRole('combobox', { name: 'Play videos in' }), { target: { value: 'custom' } }); await screen.findByRole('textbox', { name: 'Custom player link' }) },
}
const pages = [...new Set(settingEntries.map(entry => entry.page))]

describe('the search index', () => {
  it.each(pages)('lists every control on the %s page', async page => {
    installDesktop()
    const app = createSettingsApp(request, page === 'addons' ? 'crowded' : 'settings')
    await app.open(`/settings/${page}`)
    const content = () => document.querySelector<HTMLElement>('.settings-page')!
    await waitFor(() => { expect(content().querySelector('[aria-label="Loading settings"]')).toBeNull(); expect(content().querySelector('[data-setting]')).not.toBeNull() })
    const collect = () => {
      const roots = [content(), ...document.querySelectorAll('[role="dialog"]')]
      for (const root of roots) for (const control of root.querySelectorAll<HTMLElement>('input, select, textarea, button, a[href]')) {
        if (control.closest('header, [data-slot="dialog-close"]') || control.matches('[data-slot="dialog-close"]')) continue
        expect(control.closest('[data-setting]'), `${control.getAttribute('aria-label') ?? control.textContent} is not in the search index`).not.toBeNull()
      }
      return roots.flatMap(root => [...root.querySelectorAll<HTMLElement>('[data-setting]')].map(element => element.dataset.setting as SettingId))
    }
    const seen = new Set(collect())
    await reveal[page]?.()
    for (const id of collect()) seen.add(id)
    expect([...seen].sort()).toEqual(settingEntries.filter(entry => entry.page === page).map(entry => entry.id).sort())
  })

  it('covers every playback option that is saved', () => {
    const controls: Record<keyof typeof autoPlaybackSchema.shape, SettingId | null> = {
      enabled: 'pick-for-me', preferredResolution: 'preferred-resolution', maxResolution: 'highest-resolution', qualityWeight: 'resolution-weight', sizeWeight: 'size-weight', maxSizeGB: 'largest-file',
      codec: 'video-format', allowHdr: 'hdr', preferredAddon: 'preferred-addon', cachedMode: 'cached-mode', cachedIndicator: 'cached-indicator', excludeCam: 'skip-cam', allowUnknown: 'missing-details', excludedWords: 'words-to-avoid',
      autoRecover: 'switch-sources', recoveryAttempts: 'retry-limit', startupTimeoutSeconds: 'startup-wait', preferCompatible: 'browser-formats', learnSourceReliability: 'remember-worked', prefetchNext: 'find-early', preferBingeGroup: 'same-release',
      autoplayNext: 'next-episode', countdownSeconds: 'countdown', nextEpisodeLeadSeconds: 'countdown-start', askStillWatching: 'still-watching', ignoreStartSeconds: 'started-after', finishRemainingSeconds: 'finished-with', language: 'audio-language', preset: 'picture',
      // Already had no control and no effect; kept so saved settings stay valid.
      skipSelection: null,
    }
    for (const key of Object.keys(autoPlaybackSchema.shape)) expect(controls, key).toHaveProperty(key)
    for (const id of Object.values(controls)) if (id) expect(settings).toHaveProperty(id)
  })

  it('finds settings by their old names', () => {
    const old: [string, SettingId][] = [
      ['plugins', 'installed-addons'], ['codec', 'video-format'], ['cached', 'cached-indicator'], ['cached streams', 'cached-mode'], ['hero content', 'top-of-home'], ['skip segments', 'skip-segments'], ['auto-pick', 'pick-for-me'],
      ['recommend a stream', 'pick-for-me'], ['preferred provider', 'preferred-addon'], ['retry limit', 'retry-limit'], ['startup wait limit', 'startup-wait'], ['prefer smaller files', 'size-weight'], ['external player', 'play-videos-in'],
      ['copy stream link', 'play-videos-in'], ['custom player url template', 'custom-player'], ['outline width', 'subtitle-outline-weight'], ['font scale', 'subtitle-scale'], ['subtitle defaults', 'exact-values'], ['api keys', 'connected-apps'],
      ['revoke', 'connected-apps'], ['export', 'download-data'], ['theme', 'appearance'], ['dark mode', 'appearance'], ['oled', 'appearance'], ['zoom', 'size'], ['scale', 'size'], ['spoilers', 'spoilers'], ['blur', 'spoilers'], ['conversion', 'conversion'], ['fullscreen', 'start-fullscreen'], ['logout', 'sign-out'], ['release calendar', 'release-calendar'],
      ['use device defaults', 'device-defaults'], ['who’s watching', 'ask-profile'], ["who's watching", 'ask-profile'], ['manifest', 'add-addon'], ['import', 'import-addons'], ['stremio', 'import-addons'], ['move', 'import-addons'], ['switch', 'import-addons'], ['backup', 'import-addons'], ['restore', 'restore-data'], ['upload', 'restore-data'],
      ['show hero', 'top-of-home'], ['first available catalog', 'top-of-home'], ['for you', 'top-of-home'], ['suggestions in search', 'search-suggestions'], ['ready-made channels', 'ready-channels'], ['detect provider placeholder clips', 'placeholder-clips'],
    ]
    for (const [query, id] of old) expect(found(query), query).toContain(id)
    expect(searchSettings('fullscreen')).toEqual([])
    for (const query of ['television', 'gamepad']) expect(searchSettings(query, everything), query).toEqual([])
    expect(searchSettings('   ', everything)).toEqual([])
  })

  it('opens the page and focuses the control, even inside a dialog', async () => {
    const app = createSettingsApp(request)
    await app.open('/settings/account')
    const search = screen.getByRole('searchbox', { name: 'Search settings' })
    await userEvent.type(search, 'codec{Enter}')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Video format' })).toHaveFocus())
    expect(router.state.location.pathname).toBe('/settings/playback/fine-tuning')
    expect(search).toHaveValue('')
    await userEvent.type(search, 'specials')
    await userEvent.click(within(screen.getByRole('list', { name: 'Search results' })).getByRole('link', { name: /Include specials/ }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Include specials' })).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Choosing it again opens it again.
    await userEvent.type(search, 'specials{Enter}')
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Include specials' })).toHaveFocus())
  })

  it('says when nothing matches and clears with Escape', async () => {
    await createSettingsApp(request).open('/settings/home')
    const search = screen.getByRole('searchbox', { name: 'Search settings' })
    await userEvent.type(search, 'zebra')
    expect(screen.getByText('Nothing found for “zebra”.')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(search).toHaveValue('')
    expect(screen.getByRole('navigation', { name: 'Settings pages' })).toBeInTheDocument()
  })
})

describe('old links', () => {
  it.each([
    ['/settings', '/settings/home', ''], ['/settings/plugins', '/settings/addons', ''], ['/settings/account', '/settings/account', ''], ['/settings/account/add-addon', '/settings/addons', 'add-addon'],
    ...Object.entries(oldLinks).map(([hash, link]) => [`/settings#${hash}`, `/settings/${link.page}`, link.id ?? '']),
  ])('%s goes to %s', async (from, pathname, hash) => {
    await createSettingsApp(request).open(from)
    await waitFor(() => expect(router.state.location).toMatchObject({ pathname, hash }))
  })
  it('shows the list of pages on a phone, but still follows links into a page', async () => {
    onPhone()
    const app = createSettingsApp(request)
    await app.open('/settings')
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    expect(await screen.findByRole('link', { name: /Playback.*Not chosen/ })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Subtitles.*Medium/ })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Account.*3 profiles/ })).toBeInTheDocument()
    await app.go('/settings#auto-pick')
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/playback'))
    act(() => screen.getByRole('link', { name: 'Back to Settings' }).click())
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'))
  })
  it('opens the page itself for a link to a setting that was removed', async () => {
    await createSettingsApp(request).open('/settings/device#tv-mode')
    expect(screen.getByRole('heading', { level: 1, name: 'App and player' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings/device')
  })
})
