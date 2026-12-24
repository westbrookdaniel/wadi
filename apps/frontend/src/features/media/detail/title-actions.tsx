import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Eye, List, Plus, Tv } from 'lucide-react'
import type { ComponentProps } from 'react'

import { addListItem, createList, deleteListItem, findWatchState, listItemsQuery, listsQuery, queryKeys, watchDataQuery } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { useDialogManager } from '@/components/dialogs'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { OptionsMenu } from '@/features/settings/options-menu'
import { cn } from '@/lib/utils'

import { useWatchToggle } from './use-watch-toggle'

const look = 'title-action'
/** On or off, and gold while it is on. Not `disabled` while it saves: that would take the focus from it. */
function Toggle({ on, busy, className, onToggle, ...props }: ComponentProps<'button'> & { on: boolean; busy: boolean; onToggle: () => void }) {
  return <button type="button" {...props} className={cn(look, className)} aria-pressed={on} aria-disabled={busy || undefined} onClick={() => { if (!busy) onToggle() }} />
}

/** What can be done with a title besides playing it. */
export function TitleActions({ media, loadDetails = () => Promise.resolve(media), onMakeChannel }: {
  media: MediaPreview
  /** For a title saved before its details are in, so that it is stored with everything the addon says about it. */
  loadDetails?: () => Promise<MediaPreview>
  onMakeChannel?: () => void
}) {
  const client = useQueryClient(), { openDialog } = useDialogManager()
  const lists = useQuery(listsQuery()), all = lists.data ?? []
  const items = useQueries({ queries: all.map(list => listItemsQuery(list.id)) })
  const refresh = (listId: string) => Promise.all([['lists', 'episode-library'], queryKeys.listItems(listId)].map(queryKey => client.invalidateQueries({ queryKey })))
  const change = useMutation({
    mutationFn: async ({ listId, itemId }: { listId: string; itemId?: string }) => itemId ? deleteListItem(listId, itemId) : addListItem(listId, await loadDetails()),
    onSuccess: (_, { listId }) => refresh(listId),
  })
  const start = useMutation({
    mutationFn: async () => {
      const result = await openDialog('watchlistCreate', {})
      if (result.action !== 'confirm') return
      const list = await createList(result.name)
      await client.invalidateQueries({ queryKey: queryKeys.lists })
      await addListItem(list.id, await loadDetails())
      await refresh(list.id)
    },
  })
  const busy = change.isPending || start.isPending, ready = !items.some(result => result.isLoading || result.isError)
  const choices = all.map((list, index) => {
    const itemId = items[index]?.data?.find(item => item.media_type === media.type && item.media_id === media.id)?.id
    // As it will be, while it saves.
    const on = change.isPending && change.variables.listId === list.id ? !change.variables.itemId : Boolean(itemId)
    return { list, on, toggle: () => { if (!busy) change.mutate({ listId: list.id, itemId }) } }
  })
  const mine = choices.find(({ list }) => list.is_default)
  const error = lists.error ?? items.find(result => result.error)?.error ?? change.error ?? start.error
  return (
    <div className="title-actions">
      <Toggle on={Boolean(mine?.on)} busy={busy} disabled={!mine || !ready} onToggle={() => mine?.toggle()}>{mine?.on ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}My list</Toggle>
      {media.type === 'movie' ? <Watched media={media} /> : null}
      <OptionsMenu label={`Options for ${media.name}`} className={cn(look, 'title-action-icon')} align="start" options={[
        ...choices.filter(({ list }) => !list.is_default).map(({ list, on, toggle }) => ({ label: list.name, icon: List, checked: on, disabled: !ready || busy, onSelect: toggle })),
        { label: 'New list', icon: Plus, disabled: busy || !lists.data, onSelect: () => start.mutate() },
        ...onMakeChannel ? [{ label: 'Make a channel like this', icon: Tv, onSelect: onMakeChannel }] : [],
      ]} />
      {error ? <p role="alert">{error instanceof Error ? error.message : 'Could not update your lists. Try again.'}</p> : null}
    </div>
  )
}

function Watched({ media }: { media: MediaPreview }) {
  const data = useQuery(watchDataQuery(media.type, media.id)), toggle = useWatchToggle(media.type, media.id, null)
  const on = toggle.isPending ? toggle.variables : Boolean(findWatchState(data.data, null)?.watched)
  return <>
    <Tooltip>
      <TooltipTrigger asChild><Toggle className="title-action-icon" on={on} busy={toggle.isPending} disabled={!data.data} aria-label="Watched" onToggle={() => toggle.mutate(!on)}><Eye aria-hidden="true" /></Toggle></TooltipTrigger>
      <TooltipContent sideOffset={6}>{on ? 'Mark unwatched' : 'Mark watched'}</TooltipContent>
    </Tooltip>
    {toggle.error ? <p role="alert">{toggle.error.message}</p> : null}
  </>
}

export function WatchDataError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-destructive">
    <p>Could not load your watch history. {error.message}</p>
    <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>
  </div>
}
