import { NewEpisodesBell } from '../catalog/new-episodes-bell'
import type { OpenMedia } from '../catalog/new-episodes'
import { ReleaseProvider } from '../catalog/release-provider'
import { WebFullscreen } from '@/components/web-fullscreen'
import { DesktopDownload } from '@/components/desktop-download'
import { Suspense, type ReactNode } from "react";
import { CatchBoundary, useLocation } from "@tanstack/react-router";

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
import { useIsPhone } from "@/hooks/use-media-query";

import { CrashedPage } from "./crashed-page";
import { navItems, PHONE_MIDDLE, phoneNavItems, type NavPath } from "./nav-items";
import { Shortcuts } from "./shortcuts";
import { ProfileMenu } from "../settings/profile-menu";

export function AppShell({
  activePath,
  children,
  hideNavigation = false,
  className,
  label,
  onNavigate,
  onOpenMedia,
}: {
  activePath: string;
  children: ReactNode;
  hideNavigation?: boolean;
  className?: string;
  label: string;
  onNavigate: (path: NavPath) => void;
  onOpenMedia: OpenMedia;
}) {
  const location = useLocation();
  const phone = useIsPhone();
  const backdrop = useDynamicBackdropColor(location.pathname);
  // The settings pages share one frame, so moving between them keeps it in place.
  const inSettings = location.pathname.startsWith("/settings");

  const link = ({ path, label: itemLabel, icon: Icon }: (typeof navItems)[number]) => {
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
  };

  return (
    <ReleaseProvider browsing={['/home', '/discover', '/watchlists', '/search'].includes(location.pathname)} navigation={!hideNavigation}><div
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
          {phone ? null : <NewEpisodesBell onOpenMedia={onOpenMedia} />}
          <nav className={appNavigationList}>
            {phone ? <>
              {phoneNavItems.slice(0, PHONE_MIDDLE).map(link)}
              <Shortcuts key={location.pathname} activePath={activePath} onNavigate={onNavigate} onOpenMedia={onOpenMedia} />
              {phoneNavItems.slice(PHONE_MIDDLE).map(link)}
            </> : navItems.map(link)}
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
        <div key={inSettings ? "/settings" : location.pathname} className={hideNavigation ? undefined : "route-arrival"}><CatchBoundary getResetKey={() => location.href} errorComponent={CrashedPage}><Suspense fallback={<LoadingState />}>{children}</Suspense></CatchBoundary></div>
      </main>
    </div></ReleaseProvider>
  );
}
