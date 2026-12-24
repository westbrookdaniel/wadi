import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useDeviceStore } from '@/store/device-store'
import { NewEpisodesSection } from './new-episodes'
import { defaultReleasePreferences, ReleaseContext } from './release-feed'

afterEach(() => { cleanup(); useDeviceStore.setState({ spoilers: 'off' }) })
type Value = React.ContextType<typeof ReleaseContext>
const release = (id: string, releaseState: string) => ({ show: { media_id: 'show', title: 'Synthetic show', poster: null }, episode: { id, title: id, season: 1, episode: 1, released: '2026-01-01T00:00:00Z', releaseState, watched: false } }) as unknown as Value['releases'][number]
const show = (value: Partial<Value>) => render(<ReleaseContext value={{ releases: [], counts: {}, preferences: defaultReleasePreferences, waiting: false, incomplete: false, ...value }}><NewEpisodesSection onOpenMedia={() => {}} /></ReleaseContext>)

it('takes no room when there is nothing to show', () => {
  expect(show({}).container).toBeEmptyDOMElement()
})
it('holds its place while shows are still answering', () => {
  show({ waiting: true })
  expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6)
})
it('follows the Settings choice for upcoming episodes, with no toggle on Home', () => {
  const releases = [release('Released', 'released'), release('Later', 'upcoming')]
  const view = show({ releases })
  expect(screen.getAllByRole('button')).toHaveLength(2)
  expect(screen.getByText(/Upcoming/)).toBeInTheDocument()
  view.unmount()
  show({ releases, preferences: { ...defaultReleasePreferences, showCalendar: false } })
  expect(screen.getAllByRole('button')).toHaveLength(1)
  expect(screen.queryByText(/Upcoming/)).not.toBeInTheDocument()
})
it("shows the show's poster when an episode has no picture, or one that does not load", () => {
  const missing = release('Missing', 'released'), broken = release('Broken', 'released')
  missing.show.poster = '/missing-poster.jpg'; broken.show.poster = '/broken-poster.jpg'; broken.episode.thumbnail = '/broken-still.jpg'
  show({ releases: [missing, broken] })
  const pictures = () => [...document.querySelectorAll('img')].map(image => image.getAttribute('src'))
  expect(pictures()).toEqual(['/broken-still.jpg', '/missing-poster.jpg'])
  fireEvent.error(document.querySelector('img')!)
  expect(pictures()).toEqual(['/broken-poster.jpg', '/missing-poster.jpg'])
})
it('hides what an episode is called and looks like when spoilers are hidden', () => {
  useDeviceStore.setState({ spoilers: 'titles' })
  const secret = release('Secret', 'released'); secret.episode.thumbnail = '/still.jpg'
  show({ releases: [secret] })
  expect(document.querySelector('[data-spoiler]')).not.toBeNull()
  expect(screen.getByRole('button')).toHaveTextContent('E1')
  expect(document.body.innerHTML.replace('/still.jpg', '')).not.toContain('Secret')
})
