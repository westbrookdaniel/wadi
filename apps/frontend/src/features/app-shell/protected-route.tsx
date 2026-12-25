import { rememberedProfile, rememberProfile } from './remembered-profile';
import { useDeviceStore } from '@/store/device-store';
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import type { User } from "@/api/types";
import {
  meQuery,
  profilesQuery,
  queryKeys,
  selectProfile,
} from "@/api/queries";
import { LoadingState } from "@/components/status";
import { appBackground } from "@/lib/styles";
import { hasUnsaved } from "@/lib/unsaved";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/app-store";
import { ProfileAvatar } from "./profile-avatar";

const CHOSEN_KEY = "wadi.profile.selected_token";
let chosenInMemory: string | null = null;
const chosenToken = () => {
  try { return window.sessionStorage.getItem(CHOSEN_KEY) } catch { return chosenInMemory }
};
const rememberChoice = (token: string) => {
  chosenInMemory = token;
  try { window.sessionStorage.setItem(CHOSEN_KEY, token) } catch { /* Kept for this page only. */ }
};

/** Goes once for each place, not on every render as <Navigate> does: going renders this again. Another move may still overtake it. */
function ToLogin() {
  const location = useLocation(), navigate = useNavigate();
  useLayoutEffect(() => { if (location.pathname !== "/login") void navigate({ to: "/login", replace: true }) }, [location, navigate]);
  return null;
}

/**
 * Opens the app as soon as the profile is known and confirms the session behind it.
 * Every library request carries its profile, and the server checks that the session owns it,
 * so the pages do not need to wait for the account, the profile list or a profile switch.
 */
export function ProtectedRoute({
  children,
}: {
  children: (user: User | undefined) => ReactNode;
}) {
  const askForProfile = useDeviceStore(state => state.askForProfile);
  const token = useAppStore((state) => state.token);
  const activeProfileId = useAppStore((state) => state.activeProfileId);
  const setActiveProfileId = useAppStore((state) => state.setActiveProfileId);
  const setSelectedListId = useAppStore((state) => state.setSelectedListId);
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState(chosenToken);
  const me = useQuery(meQuery(Boolean(token)));
  const profiles = useQuery({ ...profilesQuery(), enabled: Boolean(token) });
  // The session's own profile is only a default for clients that do not name one.
  const { mutate: moveSession, isIdle: sessionNotMoved } = useMutation({
    mutationFn: selectProfile,
    onSuccess: ({ active_profile_id }) => queryClient.setQueryData<User>(queryKeys.me, user => user && { ...user, active_profile_id }),
  });

  const list = profiles.data;
  const exists = (id: string | null) => Boolean(id && list?.some(profile => profile.id === id));
  const mustChoose = askForProfile && chosen !== token && list?.length !== 1;
  const remembered = me.data ? rememberedProfile(me.data.id) : null;
  const profileId = list?.length === 1 ? list[0]?.id ?? null
    : mustChoose ? null
    // The stored profile is used before the list arrives, and dropped if the list no longer has it.
    : activeProfileId && (!list || exists(activeProfileId)) ? activeProfileId
    : exists(remembered) ? remembered : null;

  const user = me.data;
  useEffect(() => {
    if (!profileId || !user) return;
    if (activeProfileId !== profileId) { setSelectedListId(null); setActiveProfileId(profileId); return; }
    if (!list) return;
    rememberProfile(user.id, profileId);
    if (user.active_profile_id !== profileId && sessionNotMoved) moveSession(profileId);
  }, [profileId, activeProfileId, user, list, sessionNotMoved, moveSession, setActiveProfileId, setSelectedListId]);

  const choose = (id: string) => {
    if (token) { rememberChoice(token); setChosen(token) }
    if (user) rememberProfile(user.id, id);
    setSelectedListId(null);
    setActiveProfileId(id);
  };

  if (!token) {
    return <ToLogin />;
  }

  // A known profile is enough to stay open: a failed account request alone must not close a page or a film,
  // and nothing that failed may close one with unsaved work.
  if (profileId && profileId === activeProfileId && (list || !profiles.isError || hasUnsaved())) return children(user);

  if (me.isError && !user) {
    return <main className="grid min-h-screen place-content-center gap-4 p-8"><p>Could not reach your account. Check your connection and try again.</p><button className="underline" onClick={() => { void me.refetch(); void profiles.refetch() }}>Retry</button></main>;
  }

  if (profiles.isError && !list) {
    return <main className="grid min-h-screen place-content-center gap-4 p-8"><p>Could not load profiles.</p><button className="underline" onClick={() => void profiles.refetch()}>Retry</button></main>;
  }

  if (!list || !user || profileId) {
    return (
      <main className={cn("grid min-h-svh content-center justify-items-center px-6", appBackground)}>
        <LoadingState label="Opening your library" />
      </main>
    );
  }

  return (
    <main
      className={cn(
        "grid min-h-svh content-center justify-items-center gap-6 px-6 py-[clamp(36px,8vw,96px)]",
        appBackground,
      )}
    >
      <section className="grid w-[min(760px,100%)] gap-6">
          <h1 className=" text-center m-0 text-[clamp(1.5rem,3vw,2.1rem)] font-[560]">
            Who&apos;s watching?
          </h1>
        <div className="flex flex-wrap justify-center items-center gap-8">
          {list.map((profile) => (
            <button
              key={profile.id}
              type="button"
              className="grid justify-items-center gap-3 p-3 group"
              onClick={() => choose(profile.id)}
            >
              <ProfileAvatar
                name={profile.name}
                avatarKey={profile.avatar_key}
                themeColor={profile.theme_color}
                className="size-16 text-xl transition ring-0 group-hover:ring-4 ring-muted-foreground/40"
              />
              <span className="text-sm font-medium">{profile.name}</span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
