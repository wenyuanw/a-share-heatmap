export const marketKeys = ["all", "sse", "szse", "hs300", "zza50", "zza500", "main", "cyb", "kcb"] as const;

export type MarketKey = (typeof marketKeys)[number];

export const watchlistUniverseKey = "watchlist" as const;

export type HeatmapUniverse = MarketKey | typeof watchlistUniverseKey;

export const watchlistMaxCount = 80;

export const metricKeys = ["1", "2", "3", "4", "5", "6"] as const;

export type MetricKey = (typeof metricKeys)[number];

export const heatmapPeriodKeys = ["day", "week", "month", "year"] as const;

export type HeatmapPeriodKey = (typeof heatmapPeriodKeys)[number];

export type MarketDataSource = "direct" | "fallback" | "stale";
export const periodDataUnavailableCode = "PERIOD_DATA_UNAVAILABLE";

export class PeriodDataUnavailableError extends Error {
  constructor() {
    super(periodDataUnavailableCode);
  }
}

export type ExchangeCode = "SH" | "SZ" | "BJ";

export type StockWeight = {
  value: number;
  valueSource: "quote" | "snapshot" | "estimate";
};

export type HeatmapStockNode = StockWeight & {
  code: string;
  name: string;
  boardName: string;
  subBoardName: string;
  exchange: ExchangeCode;
  price: number;
  changePct: number | null;
  turnoverAmount: number;
};

export type HeatmapBoardNode = {
  code: string;
  name: string;
  value: number;
  stockCount: number;
  children: HeatmapStockNode[];
};

export type TreemapResponse = {
  market: MarketKey;
  period: HeatmapPeriodKey;
  updatedAt: string;
  stockCount: number;
  boardCount: number;
  summary: {
    advanceCount: number;
    flatCount: number;
    declineCount: number;
    turnoverAmount: number;
    turnoverPreviousAmount: number;
    turnoverDelta: number;
    indexChangePct?: number | null;
  };
  nodes: HeatmapBoardNode[];
  source: MarketDataSource;
};

export type QuoteValue = Partial<StockWeight> & {
  price: number;
  changePct: number;
  turnoverAmount: number;
};

export type QuotesResponse = {
  market: MarketKey;
  metric?: MetricKey;
  period: HeatmapPeriodKey;
  updatedAt: string;
  quotes: Record<string, QuoteValue>;
  source: MarketDataSource;
};

// Only clients requesting an integrated view receive these fields. A missing
// baseVersion always means replacement, even if the client sent a version.
export type HeatmapStructure = {
  // The bundled stock order is implicit for the full, unchanged directory.
  codes?: string[];
  overrides: HeatmapStockNode[];
};

export type QuoteView = {
  version: string;
  baseVersion?: string;
  changedCount?: number;
  // null reuses the ordered directory of a validated delta base. An unchanged
  // view omits the field altogether.
  structure?: HeatmapStructure | null;
  removed?: string[];
  summary: TreemapResponse["summary"];
};

export type ProgressiveQuoteEvent =
  | {
      type: "start";
      totalCount: number;
    }
  | {
      type: "quotes";
      quotes: Record<string, QuoteValue>;
      loadedCount: number;
      totalCount: number;
      updatedAt: string;
    }
  | {
      type: "complete";
      loadedCount: number;
      totalCount: number;
      updatedAt: string;
      source: MarketDataSource;
      view?: QuoteView;
    }
  | { type: "summary"; version: string; summary: TreemapResponse["summary"]; fromStocks?: boolean }
  | { type: "overview"; version: string; markets: MarketOverviewItem[] };

export type MarketOverviewItem = {
  market: MarketKey;
  changePct: number;
  stockCount: number;
  updatedAt: string;
};

export type MarketOverviewResponse = {
  period: HeatmapPeriodKey;
  updatedAt: string;
  markets: MarketOverviewItem[];
  source: MarketDataSource;
};

export function periodFromMetricKey(metric: MetricKey): HeatmapPeriodKey {
  if (metric === "3") {
    return "week";
  }

  if (metric === "4") {
    return "month";
  }

  if (metric === "5" || metric === "6") {
    return "year";
  }

  return "day";
}

export function isMarketKey(value: string): value is MarketKey {
  return marketKeys.includes(value as MarketKey);
}

export function isHeatmapUniverse(value: string): value is HeatmapUniverse {
  return value === watchlistUniverseKey || isMarketKey(value);
}

export function isMetricKey(value: string): value is MetricKey {
  return metricKeys.includes(value as MetricKey);
}

export function isHeatmapPeriodKey(value: string): value is HeatmapPeriodKey {
  return heatmapPeriodKeys.includes(value as HeatmapPeriodKey);
}

function toBoardCode(name: string) {
  return name
    .split("")
    .reduce((hash, ch) => ((hash * 33 + ch.charCodeAt(0)) >>> 0), 5381)
    .toString(16)
    .padStart(8, "0");
}

export function groupStockNodes(stocks: HeatmapStockNode[]): HeatmapBoardNode[] {
  const boardMap = new Map<string, HeatmapStockNode[]>();
  for (const stock of stocks) {
    const current = boardMap.get(stock.boardName) ?? [];
    current.push(stock);
    boardMap.set(stock.boardName, current);
  }

  return Array.from(boardMap.entries())
    .map(([name, children]) => {
      children.sort((left, right) => right.value - left.value);
      const total = children.reduce((sum, stock) => sum + stock.value, 0);

      return {
        code: toBoardCode(name),
        name,
        value: total,
        stockCount: children.length,
        children,
      };
    })
    .sort((left, right) => right.value - left.value);
}
