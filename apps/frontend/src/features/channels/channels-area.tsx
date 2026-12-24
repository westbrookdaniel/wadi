import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'

import { playbackPreferencesQuery } from '@/api/queries'

import { ChannelEditor } from './editor'
import { GuidePage } from './guide'
import { askFor } from './opened-channel'
import type { OpenMedia } from './channels'
import { WatchPage } from './watch'

/** Everything under /channels. Loaded on its own, so other pages carry none of it. */
export function ChannelsArea({ path, channel, start, slots, onOpenMedia }: { path: string; channel?: string; start?: boolean; slots?: boolean; onOpenMedia: OpenMedia }) {
  const navigate = useNavigate()
  // Where channels play. Known by the time one is chosen.
  useQuery(playbackPreferencesQuery)
  const guide = () => void navigate({ to: '/channels' })
  const go = (to: string, search: { channel?: string; start?: true; slots?: true } = {}, replace = false) => void navigate({ to: '/channels/$', params: { _splat: to }, search, replace })
  const [view, id] = path.split('/')
  if (view === 'watch' && channel) return <WatchPage id={channel} startOver={Boolean(start)} onTuned={next => go('watch', { channel: next }, true)} onBack={guide} onOpenMedia={onOpenMedia} onHome={() => void navigate({ to: '/home', replace: true })} />
  if (view === 'new' || view === 'edit' && id) return <ChannelEditor key={path} id={id} slots={Boolean(slots)} onView={open => go(path, open ? { slots: true } : {})} onDone={guide} />
  return <GuidePage onWatch={(next, startOver) => { askFor(next); go('watch', { channel: next, start: startOver || undefined }) }} onEdit={next => go(next ? `edit/${next}` : 'new')} onOpenMedia={onOpenMedia} />
}
