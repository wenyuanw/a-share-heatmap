import {
  groupStockNodes,
  type HeatmapStructure,
  type HeatmapStockNode,
  type MarketKey,
  type HeatmapPeriodKey,
  type ProgressiveQuoteEvent,
  type TreemapResponse,
} from "@/lib/heatmap-model";
import type { QuoteMap } from "./types";

export type SettledView = {
  version: string;
  structure: HeatmapStructure;
  treemapData: TreemapResponse;
  settledQuotes: QuoteMap;
};

export function applyQuoteView(
  event: Extract<ProgressiveQuoteEvent, { type: "complete" }>,
  received: QuoteMap,
  base: SettledView | null,
  seed: ReadonlyMap<string, HeatmapStockNode>,
  market: MarketKey,
  period: HeatmapPeriodKey
): SettledView {
  const { view, loadedCount, totalCount, updatedAt, source } = event;
  if (!view || (view.baseVersion && view.baseVersion !== base?.version)) {
    throw new Error("Quote base unavailable");
  }
  if (view.version === base?.version) return base;
  const structure = view.structure === null && view.baseVersion ? base?.structure : view.structure;
  if (!structure) throw new Error("Quote directory unavailable");
  // A missing update to an existing code would still pass the final size check.
  if (view.baseVersion && Object.keys(received).length !== view.changedCount) {
    throw new Error("Quote delta incomplete");
  }

  const quotes = view.baseVersion && base ? { ...base.settledQuotes, ...received } : received;
  for (const code of view.removed ?? []) delete quotes[code];
  if (Object.keys(quotes).length !== loadedCount) throw new Error("Quote stream incomplete");

  const { codes, overrides } = structure;
  const exceptions = new Map(overrides.map((stock) => [stock.code, stock]));
  const stocks: HeatmapStockNode[] = [];
  for (const code of codes ?? seed.keys()) {
    const exception = exceptions.get(code);
    const stock = exception ?? seed.get(code);
    const quote = quotes[code];
    if (!stock || (!quote && !exception)) throw new Error("Missing stock " + code);
    stocks.push(quote ? { ...stock, ...quote } : stock);
  }
  if (stocks.length !== totalCount) throw new Error("Quote directory incomplete");
  const nodes = groupStockNodes(stocks);
  return {
    version: view.version,
    structure,
    settledQuotes: quotes,
    treemapData: {
      market, period, nodes, updatedAt, stockCount: stocks.length, boardCount: nodes.length,
      summary: view.summary, source,
    },
  };
}
