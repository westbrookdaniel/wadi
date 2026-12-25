import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { mediaGrid, stateBlock } from "@/lib/styles";
import { MediaRow } from "./media-row";

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div className={stateBlock} role="status">
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={stateBlock}>
      <strong>{title}</strong>
      {body ? <p>{body}</p> : null}
      {action}
    </div>
  );
}

/** With a `title`, for one part of a page: it names what is missing and leaves the rest alone. */
export function ErrorState({ title, error, onRetry }: { title?: string; error?: unknown; onRetry?: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title ?? "Unable to continue"}</AlertTitle>
      {title ? null : <AlertDescription>
        {error instanceof Error ? error.message : "Something went wrong"}
      </AlertDescription>}
      {onRetry ? <Button variant="secondary" size="sm" className="mt-3 w-fit" onClick={onRetry}>Try again</Button> : null}
    </Alert>
  );
}

export function PosterSkeletonRow({ count = 8 }: { count?: number }) {
  return (
    <MediaRow>
      {Array.from({ length: count }).map((_, index) => (
        <PosterSkeleton key={index} />
      ))}
    </MediaRow>
  );
}

/** Matches a MediaCard, so titles arrive without moving the page. */
export function PosterSkeleton({ nameOnly = false }: { nameOnly?: boolean }) {
  return (
    <div className="grid gap-2.5 max-[800px]:gap-1.5"><Skeleton className="aspect-[2/3] rounded-lg" /><div><Skeleton className="h-[23px] w-3/4 rounded-md max-[800px]:h-[18px]" />{nameOnly ? null : <Skeleton className="mt-1 h-5 w-1/2 rounded-md max-[800px]:h-[15px]" />}</div></div>
  );
}

export function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading home page" className="grid gap-6">
      <div className="home-top"><Skeleton className="min-h-[420px] max-[600px]:min-h-[400px] rounded-[14px]" /><Skeleton className="min-h-[420px] rounded-[14px] max-[1000px]:hidden" /></div>
      <div className="grid gap-6"><Skeleton className="h-12 w-36" /><PosterSkeletonRow /></div>
    </div>
  );
}

export function PosterSkeletonGrid({ label, count = 18 }: { label: string; count?: number }) {
  return (
    <div className={mediaGrid} role="status" aria-label={label}>
      {Array.from({ length: count }).map((_, index) => <PosterSkeleton key={index} />)}
    </div>
  );
}
