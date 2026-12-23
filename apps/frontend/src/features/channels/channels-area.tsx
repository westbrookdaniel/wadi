import { useNavigate } from '@tanstack/react-router'

import type { MediaPreview } from '@/api/types'
import { EmptyState } from '@/components/status'
import { Button } from '@/components/ui/button'
import { useDeviceStore } from '@/store/device-store'

import { ChannelEditor } from './editor'
import { GuidePage } from './guide'
import { WatchPage } from './watch'

/** Everything under /channels. Loaded on its own, so other pages carry none of it. */
export function ChannelsArea({ path, channel, start, slots, onOpenMedia }: { path: string; channel?: string; start?: boolean; slots?: boolean; onOpenMedia: (media: MediaPreview) => void }) {
  const navigate = useNavigate()
  const tvMode = useDeviceStore(state => state.tvMode)
  const guide = () => void navigate({ to: '/channels' })
  const go = (to: string, search: { channel?: string; start?: true; slots?: true } = {}, replace = false) => void navigate({ to: '/channels/$', params: { _splat: to }, search, replace })
  if (tvMode) return <EmptyState title="Channels are not in TV mode yet" body="Exit TV mode to open the guide." action={<Button data-tv-default onClick={() => void navigate({ to: '/home' })}>Go to Home</Button>} />
  const [view, id] = path.split('/')
  if (view === 'watch' && channel) return <WatchPage id={channel} startOver={Boolean(start)} onTuned={next => go('watch', { channel: next }, true)} onBack={guide} />
  if (view === 'new' || view === 'edit' && id) return <ChannelEditor key={path} id={id} slots={Boolean(slots)} onView={open => go(path, open ? { slots: true } : {})} onDone={guide} />
  return <GuidePage onWatch={(next, startOver) => go('watch', { channel: next, start: startOver || undefined })} onEdit={next => go(next ? `edit/${next}` : 'new')} onOpenMedia={onOpenMedia} />
}
