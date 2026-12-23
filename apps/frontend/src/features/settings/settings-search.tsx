import { useId } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { desktopBridge } from '@/lib/desktop'
import { useDeviceStore } from '@/store/device-store'
import { pageTitles, searchSettings, type SettingId, type SettingsPageId } from './settings-index'

/** `settingVisit` makes choosing the same result twice count as a new visit. */
const linkTo = (page: SettingsPageId, id: SettingId) => ({ to: `/settings/${page}` as const, hash: id, state: { settingVisit: Date.now() } })

export function SettingsSearch({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const navigate = useNavigate(), tvMode = useDeviceStore(state => state.tvMode), listId = useId()
  const results = searchSettings(query, { desktop: Boolean(desktopBridge()), tvMode })
  const searching = Boolean(query.trim())
  return <div role="search">
    <form className="relative" onSubmit={event => { event.preventDefault(); const first = results[0]; if (first) { onQuery(''); void navigate(linkTo(first.page, first.id)) } }}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-[17px] -translate-y-1/2 text-muted-foreground" />
      <Input type="search" aria-label="Search settings" placeholder="Search settings" autoComplete="off" aria-controls={searching ? listId : undefined} value={query} onChange={event => onQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); onQuery('') } }}
        className="h-10.5 rounded-xl border-transparent bg-muted pl-10 max-[800px]:h-[46px] md:text-[15px]" />
    </form>
    <p role="status" className="sr-only">{searching ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : ''}</p>
    {searching ? <ul id={listId} aria-label="Search results" className="m-0 mt-3 grid list-none gap-0.5 p-0">
      {results.map(result => <li key={result.id}><Link {...linkTo(result.page, result.id)} onClick={() => onQuery('')} className="block rounded-xl px-3 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"><span className="block font-medium [overflow-wrap:anywhere]">{result.label}</span><span className="block text-[13px] text-muted-foreground">{pageTitles[result.page]}</span></Link></li>)}
      {results.length ? null : <li className="px-3 py-2 text-muted-foreground [overflow-wrap:anywhere]">Nothing found for “{query.trim()}”.</li>}
    </ul> : null}
  </div>
}
