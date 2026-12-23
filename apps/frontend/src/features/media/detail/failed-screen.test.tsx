import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopBridge } from '@/lib/desktop'
import { FailedScreen } from './failed-screen'

vi.mock('@/api/client', () => ({ ApiError: Error, apiRequest: async () => ({ items: [{ id: 'a', manifest: { name: 'Aurora' } }] }) }))
afterEach(() => { delete window.wadiDesktop })
const stream = (title: string, url = 'https://example.test/secret-token') => ({ addon_id: 'a', title, url })
function show(props: Partial<Parameters<typeof FailedScreen>[0]> = {}) {
  const actions = { onRetry: vi.fn(), onSelect: vi.fn(), onAllSources: vi.fn(), onBack: vi.fn() }
  const view = render(<QueryClientProvider client={new QueryClient()}><FailedScreen media={{ id: 'film', type: 'movie', name: 'Film', raw: {} }} stopped={null} loadingSources={false} untried={[]}
    tried={[{ stream: stream('2160p DV'), reason: 'The provider took too long to respond (8 seconds).' }]}
    external={{ stream: stream('2160p DV'), preferences: { stream_action: 'internal', external_player_preset: 'vlc', external_player_template: '' } }} {...actions} {...props} /></QueryClientProvider>)
  return { ...actions, ...view }
}

it('lists what was tried, why it failed and what is left', () => {
  const untried = stream('1080p WEB-DL x265 English 5.1 2.6 GB')
  const { onSelect, onRetry, onAllSources, container } = show({ untried: [untried], tried: [
    { stream: stream('2160p DV'), reason: 'The provider took too long to respond (8 seconds).' },
    { stream: stream('1080p WEB-DL'), reason: 'GET https://example.test/secret-token failed: something odd' },
  ] })
  expect(screen.getByRole('heading', { name: 'None of these would start' })).toBeInTheDocument()
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([expect.stringContaining('4K Dolby VisionNo response after 8 seconds'), expect.stringContaining("1080p WEB-DLCouldn't play this video")])
  expect(container.textContent).not.toContain('secret')
  fireEvent.click(screen.getByRole('button', { name: /^1080p WEB-DL HEVC.*2\.6 GB/ }))
  expect(onSelect).toHaveBeenCalledWith(untried)
  fireEvent.click(screen.getByRole('button', { name: 'Try these again' }))
  fireEvent.click(screen.getByRole('button', { name: 'All sources' }))
  expect(onRetry).toHaveBeenCalledOnce()
  expect(onAllSources).toHaveBeenCalledOnce()
})

it.each([
  ['The provider replaced the video while it was playing.', 'Changed the video partway through'],
  ['This video could not be read or converted.', "Couldn't be read or converted"],
  ['This video could not be decoded on this computer.', "This device can't play its format"],
])('says what "%s" means', (reason, words) => {
  show({ tried: [{ stream: stream('2160p'), reason }] })
  expect(screen.getByRole('listitem')).toHaveTextContent(words)
})

it('says so when the external player does not open, without its link', async () => {
  window.wadiDesktop = { openExternal: async (url: string) => { throw new Error(`Failed to open ${url}`) } } as unknown as DesktopBridge
  const { container } = show()
  fireEvent.click(screen.getByRole('button', { name: 'Open in VLC' }))
  await waitFor(() => expect(screen.getByText(/Check that it is installed/)).toBeInTheDocument())
  expect(container.textContent).not.toContain('secret')
})

it.each([['This computer is offline.', "You're offline"], ['This computer has run out of disk space for playback.', 'This computer is out of space'], ['Local media service disconnected', "Wadi's video player stopped"]])('does not blame the source for "%s"', (reason, title) => {
  show({ tried: [{ stream: stream('2160p'), reason }] })
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
  expect(screen.queryByRole('list')).toBeNull()
  expect(screen.queryByRole('button', { name: 'All sources' })).toBeNull()
})

it('offers conversion where turning it on would help', () => {
  const onEnableConversion = vi.fn()
  show({ onEnableConversion, tried: [{ stream: stream('2160p'), reason: 'This stream needs audio or video conversion. Enable conversion in device settings or choose another stream.' }] })
  fireEvent.click(screen.getByRole('button', { name: 'Turn on conversion' }))
  expect(onEnableConversion).toHaveBeenCalledOnce()
})

it('says where playback stopped, and leaves other apps out on a TV', () => {
  show({ stopped: 'Playback stopped at 42:10', external: null })
  expect(screen.getByRole('heading', { name: 'Playback stopped at 42:10' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Open in/ })).toBeNull()
})

it('tells sources apart that otherwise read the same', () => {
  show({ untried: [stream('Film.2024.1080p.WEB-DL.x264-OAK'), stream('Film.2024.1080p.WEB-DL.x264-FERN')] })
  expect(screen.getByText('OAK')).toBeInTheDocument()
  expect(screen.getByText('FERN')).toBeInTheDocument()
})
