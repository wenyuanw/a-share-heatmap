import { groupStockNodes, type ExchangeCode, type HeatmapStockNode, type TreemapResponse } from "./heatmap-model";

// Keep the three source files and the feed adapters on the server. Preserve the
// original stock order so equal weights and exact search ties stay stable.
type SeedRow = [code: string, name: string, group: number, price: number, value: number, turnover: number, estimated?: 1];
type SeedPayload = {
  updatedAt: string;
  groups: [string, string][];
  rows: SeedRow[];
};

export function encodeHeatmapSeed(stocks: HeatmapStockNode[], updatedAt: string) {
  const groups: SeedPayload["groups"] = [];
  const indexes = new Map<string, number>();
  const rows = stocks.map((stock): SeedRow => {
    const key = JSON.stringify([stock.boardName, stock.subBoardName]);
    let index = indexes.get(key);
    if (index === undefined) {
      index = groups.length;
      groups.push([stock.boardName, stock.subBoardName]);
      indexes.set(key, index);
    }
    const row: SeedRow = [stock.code, stock.name, index, stock.price, stock.value, stock.turnoverAmount];
    if (stock.valueSource === "estimate") row.push(1);
    return row;
  });
  return JSON.stringify({ updatedAt, groups, rows });
}

export function decodeHeatmapSeed(data: string) {
  const { updatedAt, groups, rows } = JSON.parse(data) as SeedPayload;
  let turnoverAmount = 0;
  const stocks = rows.map(([code, name, group, price, value, amount, estimated]): HeatmapStockNode => {
    turnoverAmount += amount;
    const [boardName, subBoardName] = groups[group];
    return {
      code, name, boardName, subBoardName, price, value,
      exchange: code.slice(-2) as ExchangeCode,
      valueSource: estimated ? "estimate" : "snapshot",
      changePct: 0,
      turnoverAmount: amount,
    };
  });
  const nodes = groupStockNodes(stocks);
  const tree: TreemapResponse = {
    market: "all", period: "day", updatedAt, nodes, source: "fallback",
    stockCount: stocks.length, boardCount: nodes.length,
    summary: {
      advanceCount: 0, flatCount: stocks.length, declineCount: 0,
      turnoverAmount, turnoverPreviousAmount: 0, turnoverDelta: 0, indexChangePct: 0,
    },
  };
  return { tree, stocks };
}
