import { desktopBridge } from '@/lib/desktop'
import { create } from 'zustand'

const TOKEN_KEY = 'wadi.auth.token'
const PROFILE_KEY = 'wadi.auth.profile_id'
export const LAST_VISIT_KEY = 'wadi.last-visit'

type AppStore = {
  authRevision: number
  token: string | null
  activeProfileId: string | null
  selectedListId: string | null
  /** Typed on one of the sign-in pages. Only in memory, until someone is signed in. */
  signInEmail: string
  setSignInEmail: (email: string) => void
  setToken: (token: string | null) => void
  setActiveProfileId: (profileId: string | null) => void
  setSelectedListId: (listId: string | null) => void
}

function readStored(key: string) {
  try { return window.localStorage.getItem(key) } catch { return null }
}
function persist(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch { /* Keep the current session usable when storage is blocked. */ }
}

export const storedToken = () => readStored(TOKEN_KEY)

export const useAppStore = create<AppStore>((set, get) => ({
  authRevision: 0,
  token: desktopBridge() ? null : readStored(TOKEN_KEY),
  activeProfileId: readStored(PROFILE_KEY),
  selectedListId: null,
  signInEmail: '',
  setSignInEmail: (signInEmail) => set({ signInEmail }),
  setToken: (token) => {
    const stored = storedToken()
    // What another tab has stored since it signed in is not this one's to remove.
    if (token || !stored || stored === get().token) {
      persist(TOKEN_KEY, desktopBridge() ? null : token)
      // The desktop app sets its token on every start, so there only signing out ends the last visit.
      if (!token || !desktopBridge()) persist(LAST_VISIT_KEY, null)
      if (!token) persist(PROFILE_KEY, null)
    }
    if (!token) {
      try { window.sessionStorage.removeItem("wadi.profile.selected_token") } catch { /* Storage may be blocked. */ }
    }
    set({ ...(token ? { token, signInEmail: '' } : { token: null, activeProfileId: null, selectedListId: null }), authRevision: get().authRevision + 1 })
  },
  setActiveProfileId: (activeProfileId) => {
    persist(PROFILE_KEY, activeProfileId)
    set({ activeProfileId })
  },
  setSelectedListId: (selectedListId) => set({ selectedListId }),
}))

/**
 * Ends the session the server no longer accepts. When another tab has signed in since, this one goes on with that session.
 * Without a session there is nothing to end, and a new scope would empty the form a wrong password was typed in.
 */
export function clearStoredToken() {
  const { token, authRevision, setToken } = useAppStore.getState(), stored = storedToken()
  if (!token) return
  if (stored && stored !== token) useAppStore.setState({ token: stored, activeProfileId: readStored(PROFILE_KEY), selectedListId: null, authRevision: authRevision + 1 })
  else setToken(null)
}
