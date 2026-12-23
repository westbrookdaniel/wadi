import { useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Captions, ChevronRight, House, Monitor, Puzzle, SlidersHorizontal, User, type LucideIcon } from 'lucide-react'
import { addonsQuery, browseLayoutQuery, catalogsQuery, listsQuery, profilesQuery, subtitleStyleQuery } from '@/api/queries'
import { useIsPhone } from '@/hooks/use-media-query'
import { useAppStore } from '@/store/app-store'
import { useDeviceStore } from '@/store/device-store'
import { usePlaybackDefaults } from '@/store/use-playback-defaults'
import { ProfileAvatar } from '../app-shell/profile-avatar'
import { buildBrowseRowCandidates } from '../catalog/browse-layout'
import { PageHeader } from './controls'
import { pictureLabel } from './presets'
import { fromHash, pageTitles } from './settings-index'
import { SettingsSearch } from './settings-search'
import { SettingsTargetContext } from './settings-target'
import { sizeLabel } from './subtitle-styles'

type TopPage = 'home' | 'playback' | 'subtitles' | 'addons' | 'account' | 'device'
const icons: Record<TopPage, LucideIcon> = { home: House, playback: SlidersHorizontal, subtitles: Captions, addons: Puzzle, account: User, device: Monitor }
const groups: { title: string | null; pages: TopPage[] }[] = [{ title: null, pages: ['home', 'playback', 'subtitles'] }, { title: 'Whole account', pages: ['addons', 'account'] }, { title: 'This device', pages: ['device'] }]

function useProfileHeading() {
  const profiles = useQuery(profilesQuery()), activeProfileId = useAppStore(state => state.activeProfileId)
  const profile = profiles.data?.find(item => item.id === activeProfileId)
  return profile ? <><ProfileAvatar name={profile.name} avatarKey={profile.avatar_key} themeColor={profile.theme_color} className="size-[22px] shrink-0 border-0 text-[10px] shadow-none max-[800px]:size-6" /><span className="truncate" title={profile.name}>{profile.name}</span></> : 'This profile'
}

export function SettingsLayout({ children }: { children: ReactNode }) {
  const { pathname, hash, state } = useLocation()
  const tvMode = useDeviceStore(value => value.tvMode), phone = useIsPhone() && !tvMode
  const id = fromHash(hash)?.id
  const visit = `${state.settingVisit ?? state.__TSR_key ?? ''}:${pathname}:${hash}`
  const target = useMemo(() => id ? { id, visit } : null, [id, visit])
  return <SettingsTargetContext.Provider value={target}>
    <div className="settings grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-12 min-[801px]:grid-cols-[13.25rem_minmax(0,1fr)]">
      {phone ? null : <SettingsNav pathname={pathname} />}
      <div data-tv-entry="" className="settings-page min-w-0">{children}</div>
    </div>
  </SettingsTargetContext.Provider>
}

function SettingsNav({ pathname }: { pathname: string }) {
  const [query, setQuery] = useState(''), profile = useProfileHeading()
  return <div data-tv-region="settings-nav" className="self-start min-[801px]:sticky min-[801px]:top-8 min-[801px]:max-h-[calc(100svh-4rem)] min-[801px]:overflow-y-auto min-[801px]:p-1 min-[801px]:-m-1">
    <SettingsSearch query={query} onQuery={setQuery} />
    {query.trim() ? null : <nav aria-label="Settings pages" className="mt-4">{groups.map(group => <div key={group.title} className="mb-6">
      <p className="flex h-10 min-w-0 items-center gap-2.5 px-3 text-sm font-semibold">{group.title ?? profile}</p>
      {group.pages.map(page => { const Icon = icons[page], current = pathname.startsWith(`/settings/${page}`); return <Link key={page} to={`/settings/${page}`} aria-current={current ? 'page' : undefined} className="flex h-10.5 items-center gap-3 rounded-xl px-3.5 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current]:bg-muted aria-[current]:text-foreground"><Icon className="size-4.5 shrink-0" aria-hidden="true" /><span className="truncate">{pageTitles[page]}</span></Link> })}
    </div>)}</nav>}
  </div>
}

/** On phones a list of pages. Everywhere else the list is already on screen. */
export function SettingsIndex() {
  const tvMode = useDeviceStore(state => state.tvMode), phone = useIsPhone() && !tvMode
  return phone ? <PageList /> : <Navigate to="/settings/home" replace />
}

function PageList() {
  const [query, setQuery] = useState(''), profile = useProfileHeading(), values = usePageValues()
  return <>
    <PageHeader title="Settings" back={null} />
    <SettingsSearch query={query} onQuery={setQuery} />
    {query.trim() ? null : <nav aria-label="Settings pages" className="mt-5">{groups.map(group => <div key={group.title} className="mb-5">
      <p className="flex h-9 min-w-0 items-center gap-2.5 text-sm font-semibold">{group.title ?? profile}</p>
      {group.pages.map(page => { const Icon = icons[page]; return <Link key={page} to={`/settings/${page}`} className="settings-row min-h-[58px] flex-nowrap! gap-x-4! text-base font-medium active:bg-muted focus-visible:outline-2 focus-visible:outline-ring"><Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="shrink-0">{pageTitles[page]}</span><span className="min-w-0 flex-1 truncate text-right text-[15px] font-normal text-muted-foreground">{values[page]}</span><ChevronRight className="size-4 shrink-0" aria-hidden="true" /></Link> })}
    </div>)}</nav>}
  </>
}

/** Nothing is shown until it is known. */
function usePageValues(): Partial<Record<TopPage, string>> {
  const profileId = useAppStore(state => state.activeProfileId)
  const layout = useQuery(browseLayoutQuery()).data, catalogs = useQuery(catalogsQuery()).data, lists = useQuery(listsQuery()).data
  const playback = usePlaybackDefaults(), subtitles = useQuery(subtitleStyleQuery(profileId)).data
  const addons = useQuery(addonsQuery()).data, profiles = useQuery(profilesQuery()).data
  const source = layout?.hero?.source ?? 'auto'
  return {
    home: layout ? layout.hero?.hidden ? 'Nothing on top' : source === 'auto' ? 'For you' : source === 'first' ? 'First catalog' : catalogs && lists ? buildBrowseRowCandidates(catalogs, lists).find(row => row.key === source)?.title : undefined : undefined,
    playback: playback.ready && !playback.profileError ? pictureLabel(playback.settings) : undefined,
    subtitles: subtitles ? sizeLabel(subtitles.style ?? subtitles.device) : undefined,
    addons: addons ? String(addons.length) : undefined,
    account: profiles ? `${profiles.length} ${profiles.length === 1 ? 'profile' : 'profiles'}` : undefined,
  }
}
