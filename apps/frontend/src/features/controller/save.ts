import { currentClient } from '@/api/query-scope'
import { addListItem, deleteListItem, listItemsQuery, listsQuery, metaQuery, queryKeys } from '@/api/queries'
import type { MediaPreview } from '@/api/types'
import { toast } from '@/components/ui/toast-context'
import { mediaPreviewFromMeta } from '@/features/catalog/media-preview'
import { useAppStore } from '@/store/app-store'
import type { Button } from './buttons'

let busy = false, asked: object | undefined

/** Puts a title on the viewer's own list or takes it off, as "My list" does on its page. Nothing until it is known which of the two that is. */
export function saveButton(media: MediaPreview): Button | undefined {
  const client = currentClient()
  if (!client) return
  const list = client.getQueryData(listsQuery().queryKey)?.find(item => item.is_default)
  const items = list && client.getQueryData(listItemsQuery(list.id).queryKey)
  if (!list || !items) {
    if (asked !== client) { asked = client; void client.fetchQuery(listsQuery()).then(lists => client.fetchQuery(listItemsQuery(lists.find(item => item.is_default)?.id ?? null))).catch(() => { asked = undefined }) }
    return
  }
  const item = items.find(entry => entry.media_type === media.type && entry.media_id === media.id)
  const profile = useAppStore.getState().activeProfileId
  const change = async (add: boolean, id?: string) => {
    if (busy || useAppStore.getState().activeProfileId !== profile) return
    busy = true
    try {
      let added: string | undefined
      if (add) {
        // Saved with everything the addon says about it.
        const full = await client.fetchQuery(metaQuery(media.type, media.id)).then(data => mediaPreviewFromMeta({ media_type: media.type, media_id: media.id } as Parameters<typeof mediaPreviewFromMeta>[0], data), () => null)
        added = (await addListItem(list.id, { ...media, ...full, id: media.id, type: media.type })).id
      } else if (id) await deleteListItem(list.id, id)
      await Promise.all([['lists', 'episode-library'], queryKeys.listItems(list.id)].map(queryKey => client.invalidateQueries({ queryKey })))
      return { added }
    } catch { toast({ title: `Could not update ${list.name}. Try again.`, tone: 'error' }) } finally { busy = false }
  }
  return {
    label: item ? 'Remove' : 'Save',
    run: () => void change(!item, item?.id).then(done => { if (done) toast({ title: `${item ? 'Removed from' : 'Saved to'} ${list.name}`, action: { label: 'Undo', onClick: () => void change(Boolean(item), done.added) } }) }),
  }
}
