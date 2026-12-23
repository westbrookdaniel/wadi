export const appBackground = "bg-background text-foreground";

export const authBackground = "bg-background text-foreground";

export const pageStack = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8";

export const contentSection = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5";

export const sectionHeading =
  "flex min-w-0 items-center justify-between gap-3 [&>div]:min-w-0 [&_h2]:break-words";

export const sectionAction =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-normal text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

export const pageHeader =
  "flex min-h-[72px] items-end justify-between gap-[18px] max-[800px]:flex-col max-[800px]:items-stretch";

export const compactHeader = "min-h-11 [&_h1]:text-[clamp(1.8rem,4vw,3.4rem)]";

export const mutedText = "text-muted-foreground";

export const dangerText = "text-destructive";

export const mediaGrid =
  "media-grid grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3.5 max-[800px]:grid-cols-[repeat(auto-fill,minmax(96px,1fr))] max-[800px]:gap-x-2 max-[800px]:gap-y-4";

export const stateBlock =
  "grid min-w-0 w-full px-4 [overflow-wrap:anywhere] [&_strong]:max-w-full min-h-[min(420px,58svh)] content-center justify-items-center gap-2 text-center text-muted-foreground [&_p]:m-0 [&_p]:max-w-[440px] [&_strong]:text-[clamp(1.35rem,3vw,2.2rem)] [&_strong]:font-bold [&_strong]:tracking-normal [&_strong]:text-foreground";

export const pagePadding =
  "px-[clamp(18px,4vw,56px)] py-[clamp(28px,4vw,56px)] max-[800px]:p-[22px]";

export const bottomPagePadding =
  "pb-[clamp(18px,4vw,56px)] max-[800px]:pb-[22px]";

// The app frame, shared with the static shell that is on screen before the scripts run.
export const appNavigation =
  "app-navigation fixed inset-y-0 left-0 z-20 grid w-[104px] place-items-center border-r border-sidebar-border bg-sidebar/58 shadow-[16px_0_42px_hsl(0_0%_0%/14%)] backdrop-blur-xl max-[800px]:inset-x-0 max-[800px]:top-auto max-[800px]:bottom-0 max-[800px]:h-[72px] max-[800px]:w-auto max-[800px]:border-t max-[800px]:border-r-0 max-[800px]:shadow-[0_-16px_42px_hsl(0_0%_0%/18%)]";

export const appNavigationList = "grid gap-3 max-[800px]:flex max-[800px]:gap-1.5";

export const appNavigationItem =
  "size-13 rounded-full text-muted-foreground transition-[color,background-color,transform] duration-200 ease-out hover:bg-muted hover:text-foreground max-[800px]:size-12 [&_svg]:size-6 [&_svg]:transition-[transform,stroke-width] [&_svg]:duration-200 [&_svg]:ease-out";

// Settings fill the page and set their own widths.
export const settingsPadding = "px-7 py-9 max-[800px]:p-[22px]";

export const appPage =
  "app-page ml-[104px] min-h-svh max-[800px]:ml-0 max-[800px]:mb-[72px] max-[800px]:min-h-[calc(100svh-72px)]";
