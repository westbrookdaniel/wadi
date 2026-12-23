import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { pagePadding } from "@/lib/styles";
import { cn } from "@/lib/utils";

export function DetailShellSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div className="grid gap-7" data-tv-loading aria-label="Loading media details" role="status">
      <div className="grid grid-cols-[minmax(0,1fr)_clamp(320px,30vw,460px)] items-stretch gap-0 max-[800px]:grid-cols-1">
        <div className={cn("relative isolate flex min-h-svh min-w-0 flex-col gap-8 overflow-hidden max-[800px]:min-h-[65svh]", pagePadding)}>
          <div>
            <Button
              size="icon-lg"
              variant="ghost"
              type="button"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          </div>

          <section className="mt-auto grid grid-cols-[minmax(90px,160px)_minmax(0,1fr)] items-end gap-6 max-[1100px]:grid-cols-1">
            <Skeleton className="aspect-[2/3] w-full rounded-lg shadow-[0_28px_80px_hsl(0_0%_0%/28%)] max-[1100px]:w-[140px] max-[800px]:hidden" />
            <div className="grid gap-[18px]">
              <Skeleton className="h-[clamp(2rem,3.25vw,3.1rem)] w-[min(420px,100%)] rounded-lg" />
              <Skeleton className="h-4 w-[min(260px,70%)] rounded-full" />
              <div className="grid max-w-[680px] gap-2.5">
                <Skeleton className="h-4 w-full rounded-full" />
                <Skeleton className="h-4 w-[92%] rounded-full" />
                <Skeleton className="h-4 w-[64%] rounded-full" />
              </div>
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-32 rounded-lg" />
              </div>
            </div>
          </section>
        </div>

        <aside
          className="flex h-svh min-w-0 flex-col gap-4 overflow-hidden border-l border-border bg-card/30 p-6 max-[800px]:h-auto max-[800px]:min-h-[60svh] max-[800px]:border-l-0 max-[800px]:border-t"
          aria-label="Loading detail sidebar"
        >
          <Skeleton className="h-5 w-24 rounded-full" />
          <StreamListSkeleton />
        </aside>
      </div>
    </div>
  );
}

export function StreamListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
      role="status"
      data-tv-loading aria-label="Loading streams"
    >
      <Skeleton className="h-10 w-full shrink-0 rounded-lg" />
      <Skeleton className="h-4 w-40 shrink-0 rounded-full" />
      <div className="grid gap-2 pr-1">
      {Array.from({ length: count }).map((_, index) => (
        <div className="grid h-[92px] content-center gap-2.5 rounded-lg border border-border bg-card/70 p-2.5" key={index}>
          <Skeleton className="h-4 w-[62%] rounded-full" />
          <Skeleton className="h-4 w-full rounded-full" />
          <Skeleton className="h-3 w-[46%] rounded-full" />
        </div>
      ))}
      </div>
    </div>
  )
}
