import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { afterEach, beforeEach, vi } from "vitest";

import { useAppStore } from "@/store/app-store";

import type { MediaPreview } from "@/api/types";

import {
  defaultSeason,
  episodeLabel,
  parseSeasonValue,
  seasonLabel,
  seasonValue,
  uniqueSeasons,
} from "./episode-labels";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SeriesDetailPage } from "./series-detail";

const apiRequestMock = vi.fn();

vi.mock("@/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));

function createMedia(): MediaPreview {
  return {
    id: "series-1",
    type: "series",
    name: "Series One",
    raw: {
      videos: [
        {
          id: "s1e1",
          title: "Pilot",
          season: 1,
          episode: 1,
          released: "2024-01-01",
        },
        {
          id: "s2e1",
          title: "Premiere",
          season: 2,
          episode: 1,
          released: "2025-01-01",
        },
      ],
    },
  };
}

function renderSeriesDetailPage({
  preferredVideoId,
  preferredSeason,
  onSelectionChange,
}: {
  preferredVideoId?: string | null;
  preferredSeason?: string;
  onSelectionChange?: (selection: {
    season: number | null;
    episodeId: string | null;
  }) => void;
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  const media = createMedia();
  return render(
    <QueryClientProvider client={queryClient}>
      <SeriesDetailPage
        media={media}
        preferredVideoId={preferredVideoId}
        preferredSeason={preferredSeason}
        onSelectionChange={onSelectionChange}
        onBack={() => {}}
        onPlay={() => {}}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  apiRequestMock.mockReset();
  localStorage.clear();
});

describe("series season helpers", () => {
  it("sorts season 0 to the end after numbered seasons", () => {
    const seasons = uniqueSeasons([
      { id: "a", title: "A", season: 2, episode: 1 },
      { id: "b", title: "B", season: 0, episode: 1 },
      { id: "c", title: "C", season: 1, episode: 1 },
    ]);

    expect(seasons).toEqual([1, 2, 0]);
    expect(seasons.map((season) => seasonLabel(season))).toEqual([
      "Season 1",
      "Season 2",
      "Special",
    ]);
  });

  it("maps season 0 to Special label", () => {
    expect(seasonLabel(0)).toBe("Special");
  });

  it("maps Special season selector value back to season 0", () => {
    expect(seasonValue(0)).toBe("special");
    expect(parseSeasonValue("special")).toBe(0);
  });

  it("defaults to season 1 before Special", () => {
    const seasons = uniqueSeasons([
      { id: "a", title: "A", season: 0, episode: 1 },
      { id: "b", title: "B", season: 1, episode: 1 },
      { id: "c", title: "C", season: 2, episode: 1 },
    ]);
    expect(defaultSeason(seasons)).toBe(1);
  });

  it("falls back to Special when no regular seasons exist", () => {
    expect(defaultSeason([0, null])).toBe(0);
  });

  it("omits S0 in episode label for special episodes", () => {
    expect(episodeLabel({ season: 0, episode: 1, released: "2024-01-01" })).toBe(
      "E1 • 2024-01-01",
    );
    expect(episodeLabel({ season: 2, episode: 1, released: "2024-01-01" })).toBe(
      "S2 • E1 • 2024-01-01",
    );
  });
});

describe("SeriesDetailPage", () => {
  it("shows a readable release date below the episode title", async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path.startsWith("/api/streams/")) {
        return Promise.resolve({ responses: [] });
      }
      if (path.startsWith("/api/watch-data/")) {
        return Promise.resolve({
          media_type: "series",
          media_id: "series-1",
          items: [],
        });
      }
      if (path === "/api/addons") {
        return Promise.resolve({ items: [] });
      }
      return Promise.resolve({});
    });

    renderSeriesDetailPage();

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalled();
    });

    expect(screen.getByText("Pilot")).toBeInTheDocument();
    expect(screen.getByText("Jan 1, 2024")).toHaveAttribute("datetime", "2024-01-01");
    expect(
      screen.queryByText("S1 • E1 • 2024-01-01"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("E1 • 2024-01-01")).not.toBeInTheDocument();
  });

  it("emits URL selection payload when season and episode change", async () => {
    const onSelectionChange = vi.fn();
    apiRequestMock.mockImplementation((path: string) => {
      if (path.startsWith("/api/watch-data/")) {
        return Promise.resolve({
          media_type: "series",
          media_id: "series-1",
          items: [],
        });
      }
      if (path.startsWith("/api/streams/")) {
        return Promise.resolve({ responses: [] });
      }
      return Promise.resolve({ items: [] });
    });

    renderSeriesDetailPage({ onSelectionChange });

    await userEvent.click(screen.getByRole("combobox", { name: "Season" }));
    await userEvent.click(await screen.findByText("Season 2"));
    expect(onSelectionChange).toHaveBeenCalledWith({
      season: 2,
      episodeId: null,
    });

    await userEvent.click(screen.getByText("Premiere"));
    expect(onSelectionChange).toHaveBeenCalledWith({
      season: 2,
      episodeId: "s2e1",
    });

    await userEvent.click(within(screen.getByLabelText('Available sources')).getByRole('button', { name: 'Back' }));
    expect(onSelectionChange).toHaveBeenCalledWith({
      season: 2,
      episodeId: null,
    });
  });
});

it('remembers a season when returning to the show and respects a URL override', async () => {
  apiRequestMock.mockResolvedValue({ items: [], responses: [] })
  const user = userEvent.setup()
  const first = renderSeriesDetailPage()
  await user.click(screen.getByRole('combobox', { name: 'Season' }))
  await user.click(screen.getByRole('option', { name: 'Season 2' }))
  expect(screen.getByText('Premiere')).toBeInTheDocument()
  first.unmount()
  const second = renderSeriesDetailPage()
  expect(screen.getByRole('combobox', { name: 'Season' })).toHaveTextContent('Season 2')
  second.unmount()
  renderSeriesDetailPage({ preferredSeason: '1' })
  expect(screen.getByRole('combobox', { name: 'Season' })).toHaveTextContent('Season 1')
})
it('keeps the linked provider ID selected after duplicate episodes merge', async () => {
  const { useAppStore } = await import('@/store/app-store')
  useAppStore.getState().setActiveProfileId('alias-profile')
  apiRequestMock.mockImplementation((path: string) => {
    if (path === '/api/episodes/series/series-1') return Promise.resolve({
      media_type: 'series', media_id: 'series-1', stale: false, sources: [],
      items: [{ id: 'provider-a:2:1', videoIds: ['provider-a:2:1', 'provider-b:2:1'], addonIds: ['a', 'b'], title: 'Merged premiere', season: 2, episode: 1, releasePrecision: 'unknown', releaseState: 'unknown', releaseConflicting: false, watched: false, position_seconds: 0 }],
    })
    if (path === '/api/addons') return Promise.resolve({ items: [{ id: 'b', manifest: { name: 'Provider B', resources: ['stream'], types: ['series'] } }] })
    if (path.startsWith('/api/streams/')) return Promise.resolve({ responses: [] })
    if (path.startsWith('/api/watch-data/')) return Promise.resolve({ media_type: 'series', media_id: 'series-1', items: [] })
    return Promise.resolve({ items: [] })
  })
  const page = renderSeriesDetailPage({ preferredVideoId: 'provider-b:2:1' })
  try {
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith('/api/streams/series/provider-b%3A2%3A1?addon_id=b', expect.objectContaining({ signal: expect.any(AbortSignal) })))
    expect(within(screen.getByLabelText('Available sources')).getByRole('button', { name: 'Back' })).toBeInTheDocument()
    expect(screen.getByText('Merged premiere')).toBeInTheDocument()
  } finally { page.unmount(); useAppStore.getState().setActiveProfileId(null) }
})

describe("SeriesDetailPage opened from a card", () => {
  it("says it is loading, not that there are no episodes, until the metadata arrives", async () => {
    apiRequestMock.mockImplementation((path: string) => path.startsWith("/api/episodes/") ? Promise.resolve({ media_type: "series", media_id: "series-1", stale: true, items: [], sources: [] }) : new Promise(() => {}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = (media: MediaPreview, detailsLoading: boolean) => <QueryClientProvider client={client}><TooltipProvider><SeriesDetailPage media={media} detailsLoading={detailsLoading} onBack={() => {}} onPlay={() => {}} /></TooltipProvider></QueryClientProvider>;
    const view = render(page({ id: "series-1", type: "series", name: "Series One", raw: {} }, true));
    expect(screen.getByRole("heading", { name: "Series One" })).toBeInTheDocument();
    expect(await screen.findByRole("status", { name: "Loading episodes" })).toBeInTheDocument();
    expect(screen.queryByText(/No episodes|No description available/)).not.toBeInTheDocument();
    view.rerender(page(createMedia(), false));
    expect(await screen.findByText("Pilot")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading episodes" })).not.toBeInTheDocument();
  });
});

describe("episodes without a result", () => {
  beforeEach(() => useAppStore.setState({ activeProfileId: "profile" }));
  afterEach(() => useAppStore.setState({ activeProfileId: null }));
  const renderSeries = () => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SeriesDetailPage media={{ ...createMedia(), raw: {} }} onBack={() => {}} onPlay={() => {}} />
    </QueryClientProvider>,
  );

  it("shows a placeholder, not an empty message, while loading", () => {
    apiRequestMock.mockImplementation(() => new Promise(() => {}));
    renderSeries();
    expect(screen.getByRole("status", { name: "Loading episodes" })).toBeInTheDocument();
    expect(screen.queryByText(/No episodes/)).not.toBeInTheDocument();
  });

  it("explains a failure and retries", async () => {
    apiRequestMock.mockRejectedValue(new Error("Offline"));
    renderSeries();
    expect(await screen.findByText("Could not load episodes. Offline")).toBeInTheDocument();
    apiRequestMock.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(apiRequestMock).toHaveBeenCalled();
  });
});
