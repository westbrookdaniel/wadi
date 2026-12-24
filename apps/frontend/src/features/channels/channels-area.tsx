import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'

import { playbackPreferencesQuery } from '@/api/queries'

import { ChannelEditor, type EditorView, type Like } from './editor'
import { GuidePage } from './guide'
import { askFor } from './opened-channel'
import { leave } from '@/lib/back'
import type { OpenMedia } from './channels'
import { WatchPage } from './watch'

/** Everything under /channels. Loaded on its own, so other pages carry none of it. */
export function ChannelsArea({ path, channel, start, slots, add, like, onOpenMedia }: EditorView & { path: string; channel?: string; start?: boolean; like?: Like; onOpenMedia: OpenMedia }) {
  const navigate = useNavigate(), router = useRouter()
  // Where channels play. Known by the time one is chosen.
  useQuery(playbackPreferencesQuery)
  const guide = () => leave(router, '/channels')
  const at = (to: string, search: { channel?: string; start?: true; slots?: true; add?: EditorView['add'] } = {}) => ({ to: '/channels/$', params: { _splat: to }, search } as const)
  const go = (to: string, search?: Parameters<typeof at>[1], replace = false) => void navigate({ ...at(to, search), replace })
  const show = (next: EditorView, replace?: boolean) => {
    const search = { ...next.slots && { slots: true as const }, ...next.add && { add: next.add } }
    if (add && !next.add || slots && !next.slots) leave(router, router.buildLocation(at(path, search)).href)
    else go(path, search, replace)
  }
  const [view, id] = path.split('/')
  if (view === 'watch' && channel) return <WatchPage id={channel} startOver={Boolean(start)} onTuned={next => go('watch', { channel: next }, true)} onBack={guide} onOpenMedia={onOpenMedia} onHome={() => leave(router, '/home')} />
  if (view === 'new' || view === 'edit' && id) return <ChannelEditor key={path} id={id} slots={slots} add={add} like={like} onView={show} onDone={guide} />
  return <GuidePage onWatch={(next, startOver) => { askFor(next); go('watch', { channel: next, start: startOver || undefined }) }} onEdit={next => go(next ? `edit/${next}` : 'new')} onOpenMedia={onOpenMedia} />
}
