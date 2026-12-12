"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { progressiveQuoteCommitIntervalMs } from "@/components/heatmap/constants";
import { applyQuoteView, type SettledView } from "@/components/heatmap/quote-view";
import { readQuoteStream, usePollWhileVisible } from "@/components/heatmap/stream";
import { createEmptyWatchlistTreemap } from "@/components/heatmap/treemap";
import type { MarketSummary, QuoteLoadProgress, QuoteMap } from "@/components/heatmap/types";
import {
  periodDataUnavailableCode,
  watchlistUniverseKey,
  type HeatmapPeriodKey,
  type HeatmapStockNode,
  type HeatmapUniverse,
  type MarketDataSource,
  type MarketKey,
  type MarketOverviewItem,
  type MarketOverviewResponse,
  type TreemapResponse,
} from "@/lib/heatmap-model";

type HeatmapViewData = {
  version: string | undefined;
  structure: SettledView["structure"] | undefined;
  treemapData: TreemapResponse | null;
  quotes: QuoteMap;
  settledQuotes: QuoteMap;
  quoteLoadProgress: QuoteLoadProgress | null;
  dataSource: MarketDataSource | null;
  updatedAt: string;
  loading: boolean;
  summaryStatus: "pending" | "ready" | "fromStocks";
  error: string | null;
};

const emptyViewData: HeatmapViewData = {
  version: undefined, structure: undefined,
  treemapData: null, quotes: {}, settledQuotes: {}, quoteLoadProgress: null,
  dataSource: null, updatedAt: "", loading: true, summaryStatus: "ready", error: null,
};

// All market/period combinations plus a few recent watchlist revisions.
const maxCachedViews = 48;

type Options = {
  enabled: boolean;
  market: HeatmapUniverse;
  period: HeatmapPeriodKey;
  watchlistCodes: string[];
  seedStocks: HeatmapStockNode[];
  seedVersion: string;
  refreshIntervalSeconds: number;
  refreshRequestId: number;
  errorMessage: string;
};

type Summaries = Partial<Record<MarketKey, MarketSummary>>;

function mark(name: string) {
  performance.clearMarks(name);
  performance.mark(name);
}

// A stalled connection would otherwise hold every future poll. Give each
// request the route's time budget, independently of the user refresh interval.
function requestSignal(parent: AbortSignal) {
  return typeof AbortSignal.any === "function"
    ? AbortSignal.any([parent, AbortSignal.timeout(60_000)])
    : parent;
}

export function useHeatmapViewData({
  enabled, market, period, watchlistCodes, seedStocks, seedVersion,
  refreshIntervalSeconds, refreshRequestId, errorMessage,
}: Options) {
  const codes = market === watchlistUniverseKey ? watchlistCodes.join(",") : "";
  const key = [market, period, codes, seedVersion].join(":");
  const seed = useMemo(() => new Map(seedStocks.map((stock) => [stock.code, stock])), [seedStocks]);
  const [views, setViews] = useState(() => new Map<string, HeatmapViewData>());
  // Streaming callbacks can run several times before React commits a render.
  // Each patch is scoped to its original query and applied to the last patch.
  const latest = useRef(views);
  const [overview, setOverview] = useState<{ period: HeatmapPeriodKey; markets: Summaries } | null>(null);
  const lastOverview = useRef("");
  const current = views.get(key) ?? emptyViewData;

  const poll = useCallback(async (signal: AbortSignal) => {
    if (!enabled) return false;
    const read = () => latest.current.get(key) ?? emptyViewData;
    const update = (patch: Partial<HeatmapViewData>) => {
      if (signal.aborted) return;
      const next = new Map(latest.current);
      const data = { ...read(), ...patch };
      next.delete(key);
      next.set(key, data);
      if (next.size > maxCachedViews) next.delete(next.keys().next().value!);
      latest.current = next;
      setViews(next);
    };
    const publishMarkets = (items: MarketOverviewItem[]) => {
      if (signal.aborted) return false;
      const signature = JSON.stringify([period, items]);
      if (signature === lastOverview.current) return true;
      lastOverview.current = signature;
      const markets: Summaries = {};
      for (const { market, ...summary } of items) markets[market] = summary;
      setOverview({ period, markets });
      return false;
    };
    const loadOverview = async () => {
      const response = await fetch("/api/heatmap/overview?period=" + period, { signal: requestSignal(signal) });
      if (!response.ok) return false;
      const data = await response.json() as MarketOverviewResponse;
      return data.source !== "fallback" && publishMarkets(data.markets);
    };

    const previous = read();
    if (market === watchlistUniverseKey && !codes) {
      if (!previous.treemapData) {
        update({ ...emptyViewData, treemapData: createEmptyWatchlistTreemap(period), loading: false });
      }
      return loadOverview().catch(() => false);
    }

    const base: SettledView | null = previous.version && previous.structure && previous.treemapData ? {
      version: previous.version, structure: previous.structure,
      treemapData: previous.treemapData, settledQuotes: previous.settledQuotes,
    } : null;
    const params = new URLSearchParams({ period });
    if (codes) params.set("codes", codes);
    else params.set("market", market);
    const query = new URLSearchParams(params);
    query.set("view", "1");
    query.set("seed", seedVersion);
    if (base) {
      query.set("since", base.version);
      if (previous.error) update({ error: null });
    } else {
      update({
        loading: !previous.treemapData, error: null, quotes: previous.settledQuotes,
        quoteLoadProgress: { active: true, loadedCount: 0, totalCount: 0 },
      });
    }

    const received: QuoteMap = {};
    let completed = false;
    let unchanged = false;
    let timer: number | undefined;
    let frame: number | undefined;
    let lastPaint = 0;
    let progress: QuoteLoadProgress | null = null;
    let batchTime = "";
    const cancelPaint = () => {
      window.clearTimeout(timer);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
    signal.addEventListener("abort", cancelPaint, { once: true });
    const paintBatch = () => {
      frame = undefined;
      if (completed || signal.aborted) return;
      lastPaint = performance.now();
      update({
        quotes: { ...previous.settledQuotes, ...received }, quoteLoadProgress: progress,
        updatedAt: batchTime, dataSource: previous.dataSource === "direct" ? "direct" : "stale",
      });
    };
    const queuePaint = () => {
      timer = undefined;
      frame = window.requestAnimationFrame(paintBatch);
    };

    try {
      const response = await fetch("/api/heatmap/quotes/stream?" + query, {
        signal: requestSignal(signal), cache: "no-store",
      });
      if (!response.ok) throw new Error(errorMessage);
      await readQuoteStream(response, (event) => {
        if (signal.aborted) return;
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "start") {
          if (!base) update({ quoteLoadProgress: { active: true, loadedCount: 0, totalCount: event.totalCount } });
          return;
        }
        if (event.type === "quotes") {
          Object.assign(received, event.quotes);
          if (base) return; // Apply deltas atomically, never on a partial response.
          progress = { active: true, loadedCount: event.loadedCount, totalCount: event.totalCount };
          batchTime = event.updatedAt || batchTime;
          if (timer === undefined && frame === undefined) {
            const delay = lastPaint + progressiveQuoteCommitIntervalMs - performance.now();
            if (lastPaint && delay > 0) timer = window.setTimeout(queuePaint, delay);
            else queuePaint();
          }
          return;
        }
        if (event.type === "complete") {
          cancelPaint();
          const result = applyQuoteView(event, received, base, seed, market === watchlistUniverseKey ? "all" : market, period);
          completed = true;
          unchanged = result === base;
          const patch = {
            loading: false, error: null, dataSource: event.source, updatedAt: event.updatedAt,
            quoteLoadProgress: null,
          };
          if (!unchanged) {
            update({ ...result, ...patch, quotes: result.settledQuotes, summaryStatus: market === "all" ? "pending" : "ready" });
          } else if (previous.error || previous.updatedAt !== event.updatedAt || previous.dataSource !== event.source) {
            update(patch);
          }
          mark("heatmap:quotes-complete");
          return;
        }

        const data = read();
        if (!completed || data.version !== event.version || !data.treemapData) return;
        const tree = data.treemapData;
        if (event.type === "summary") {
          const summary = { ...event.summary, indexChangePct: tree.summary.indexChangePct };
          const summaryStatus = event.fromStocks ? "fromStocks" : "ready";
          if (data.summaryStatus !== summaryStatus || JSON.stringify(tree.summary) !== JSON.stringify(summary)) {
            unchanged = false;
            update({ treemapData: { ...tree, summary }, summaryStatus });
          }
          mark("heatmap:summary-ready");
        } else {
          if (!publishMarkets(event.markets)) unchanged = false;
          const change = event.markets.find((item) => item.market === market)?.changePct;
          if (change !== undefined && change !== tree.summary.indexChangePct) {
            update({ treemapData: { ...tree, summary: { ...tree.summary, indexChangePct: change } } });
          }
        }
      });
      if (!completed) throw new Error(errorMessage);
      return unchanged;
    } catch (error) {
      if (signal.aborted || completed) return false;
      cancelPaint();
      if (error instanceof Error && error.message === periodDataUnavailableCode) {
        update({ loading: false, quoteLoadProgress: null, quotes: previous.settledQuotes, error: periodDataUnavailableCode });
        return false;
      }
      // The public JSON endpoints also work with an older server or a proxy
      // that cuts a stream short. Never commit a partially received delta.
      const fallbackOverview = loadOverview().catch(() => {});
      try {
        const response = await fetch("/api/heatmap/treemap?" + params, {
          signal: requestSignal(signal), cache: "no-store",
        });
        if (!response.ok) throw new Error(response.status === 503 ? periodDataUnavailableCode : errorMessage);
        const tree = await response.json() as TreemapResponse;
        if (tree.source === "fallback" && previous.treemapData && previous.treemapData.source !== "fallback") {
          update({ ...previous, loading: false, quoteLoadProgress: null, error: errorMessage });
        } else {
          update({
            ...emptyViewData, treemapData: tree, loading: false, dataSource: tree.source, updatedAt: tree.updatedAt,
          });
        }
      } catch (fallbackError) {
        update({
          ...previous, loading: false, quoteLoadProgress: null, quotes: previous.settledQuotes,
          error: fallbackError instanceof Error && fallbackError.message === periodDataUnavailableCode
            ? periodDataUnavailableCode : errorMessage,
        });
      }
      await fallbackOverview;
      return false;
    } finally {
      cancelPaint();
      signal.removeEventListener("abort", cancelPaint);
      if (completed && read().summaryStatus === "pending") update({ summaryStatus: "fromStocks" });
    }
  }, [enabled, codes, errorMessage, key, market, period, seed, seedVersion]);

  usePollWhileVisible(poll, refreshIntervalSeconds * 1000, refreshRequestId);
  return {
    ...current,
    loading: current.loading && !current.treemapData,
    marketSummaries: overview?.period === period ? overview.markets : {},
  };
}
