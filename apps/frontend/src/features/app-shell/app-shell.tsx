import { TvShell } from '@/components/tv/tv-shell'
import { useDeviceStore } from '@/store/device-store'
import { ReleaseProvider } from '../catalog/release-provider'
import { WebFullscreen } from '@/components/web-fullscreen'
import { DesktopDownload } from '@/components/desktop-download'
import { Suspense, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";

import { LoadingState } from "@/components/status";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { appBackground, appNavigation, appNavigationItem, appNavigationList, appPage, pagePadding, settingsPadding } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { useDynamicBackdropColor } from "@/hooks/use-dynamic-backdrop-color";
import { useAppStore } from "@/store/app-store";

import { navItems, type NavPath } from "./nav-items";
import { ProfileMenu } from "../settings/profile-menu";

export function AppShell({
  activePath,
  children,
  hideNavigation = false,
  className,
  label,
  onNavigate,
}: {
  activePath: string;
  children: ReactNode;
  hideNavigation?: boolean;
  className?: string;
  label: string;
  onNavigate: (path: NavPath) => void;
}) {
  const tvMode = useDeviceStore(state => state.tvMode);
  const location = useLocation();
  const backdrop = useDynamicBackdropColor(location.pathname);
  const activeProfileId = useAppStore((state) => state.activeProfileId);
  // The settings pages share one frame, so moving between them keeps it in place.
  const inSettings = location.pathname.startsWith("/settings");

  if (tvMode) return <TvShell activePath={activePath} pageKey={String(activeProfileId) + ':' + location.pathname + (hideNavigation ? ':player' : '')} label={label} hideNavigation={hideNavigation} onNavigate={onNavigate}>
    <ReleaseProvider key={activeProfileId} enabled={['/home', '/discover', '/watchlists', '/search'].includes(location.pathname)}><Suspense fallback={<p data-tv-loading role="status">Loading…</p>}>{children}</Suspense></ReleaseProvider>
  </TvShell>

  return (
    <div
      className={cn(
        "min-h-svh text-foreground",
        backdrop.isMediaDrivenPage ? "media-driven-backdrop" : appBackground,
        backdrop.hasMediaAccent && "has-media-accent",
      )}
      style={backdrop.style}
    >
      {hideNavigation ? null : (
        <aside
          className={appNavigation}
          aria-label="Primary navigation"
        >
          <nav className={appNavigationList}>
            {navItems.map(({ path, label: itemLabel, icon: Icon }) => {
              const isActive = activePath === path;
              if (path === "/settings") return <ProfileMenu key={path} active={isActive} />;

              return (
                <Tooltip key={path}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      type="button"
                      className={cn(
                        appNavigationItem,
                        isActive &&
                          "scale-[1.06] bg-muted text-foreground [&_svg]:scale-[1.12] [&_svg]:stroke-[2.35]",
                      )}
                      aria-label={itemLabel}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => onNavigate(path)}
                      title={itemLabel}
                    >
                      <Icon aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-[800px]:hidden">
                    {itemLabel}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </nav>
          <WebFullscreen /><DesktopDownload sidebar />
        </aside>
      )}

      <main
        className={cn(
          appPage,
          inSettings ? settingsPadding : pagePadding,
          hideNavigation &&
            "p-0 max-[800px]:p-0 ml-0 mb-0 min-h-svh max-[800px]:mb-0",
          className,
        )}
        aria-label={label}
      >
        <div key={inSettings ? "/settings" : location.pathname} className={hideNavigation ? undefined : "route-arrival"}><ReleaseProvider key={activeProfileId} enabled={['/home', '/discover', '/watchlists', '/search'].includes(location.pathname)}><Suspense fallback={<LoadingState />}>{children}</Suspense></ReleaseProvider></div>
      </main>
    </div>
  );
}
