import {
  Compass,
  Home,
  Plus,
  Search,
  Tv,
  User,
} from 'lucide-react'

export const navItems = [
  { path: '/home', label: 'Home', icon: Home },
  { path: '/search', label: 'Search', icon: Search },
  { path: '/watchlists', label: 'Watchlists', icon: Plus },
  { path: '/discover', label: 'Discover', icon: Compass },
  { path: '/channels', label: 'Channels', icon: Tv },
  { path: '/settings', label: 'Settings', icon: User },
] as const

export type NavPath = (typeof navItems)[number]['path']

/** On a phone these are behind the button in the middle of the bar, to its left and right. */
export const shortcutPaths: readonly NavPath[] = ['/channels', '/discover']
/** What stays in the bar, on each side of that button. */
export const phoneNavItems = navItems.filter(item => !shortcutPaths.includes(item.path))
export const PHONE_MIDDLE = 2
