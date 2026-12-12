import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { applyQuoteView, type SettledView } from "@/components/heatmap/quote-view";
import {
  heatmapPeriodKeys, marketKeys, type HeatmapPeriodKey, type MarketKey, type ProgressiveQuoteEvent,
} from "./heatmap-model";
import { decodeHeatmapSeed } from "./heatmap-seed";
import { createStockDirectory } from "./stock-directory";

vi.mock("@/lib/data/market-heatmap-fallback.json", () => ({
  default: {
    updatedAt: "2026-12-07T07:00:00.000Z",
    stocks: [
      "600001.SH", "600002.SH", "688001.SH", "600004.SH", "600005.SH",
      "000001.SZ", "300001.SZ", "301661.SZ", "302132.SZ", "920001.BJ", "601299.SH",
    ].map((code, i) => ({
      code, name: "股票" + i, exchange: code.slice(-2), boardName: i % 2 ? "甲" : "乙",
      price: 12 + i, changePct: i / 5, floatMarketCap: i * 1e8, totalMarketCap: 2e9,
    })),
  },
}));
vi.mock("@/lib/data/market-heatmap-subboards.json", () => ({
  default: { subboards: { "600001.SH": { sectorName: "行业", subBoardName: "子行业" } } },
}));
vi.mock("@/lib/data/stock-listing-status.json", () => ({
  default: { stocks: [{ code: "601299.SH", delistedOn: "2015-05-20" }] },
}));

type Feed = {
  omit?: string;
  correction?: number;
  failOnce?: boolean;
  indexMode?: "partial" | "a50Missing";
  fallbackStocks?: boolean;
  missingSummary?: boolean;
  delaySummary?: Promise<void>;
  delayIndexes?: Promise<void>;
};

function mockFeed(feed: Feed = {}) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    if (url.includes("qt.gtimg.cn")) {
      const symbols = url.split("=")[1].split(",");
      const indexes = symbols.includes("sh000001");
      if (feed.fallbackStocks && !indexes) symbols.splice(8);
      if (feed.failOnce && !indexes) {
        feed.failOnce = false;
        throw new TypeError("connection reset");
      }
      // Extra rows from the provider must not bypass the index/stock checks.
      if (!indexes) symbols.push("sh000001", "sh601299");
      return new Response(symbols.filter((symbol) => symbol !== feed.omit).map((symbol, i) => {
        const fields = Array(73).fill("");
        Object.assign(fields, {
          1: symbol, 3: 20 + i, 4: 19, 30: "20261208102816", 32: indexes ? 42 : i - 5,
          57: symbol === "sh600001" ? feed.correction ?? 10 : 10, 62: 4, 63: 2, 70: 3, 72: 500_000,
        });
        return 'v_' + symbol + '="' + fields.join("~") + '";';
      }).join("\n"));
    }
    if (feed.fallbackStocks && url.includes("/clist/")) {
      // Omit a suspended stock, change one name, add an IPO, and include
      // both a delisted code and an index row from a noisy provider.
      const symbols = ["600001", "600002", "688001", "600004", "600005", "000001", "300001", "301661", "302132"];
      const diff = [...symbols, "603999", "601299", "000001"].map((f12, i) => ({
        f12, f13: i < 5 || i >= 9 ? 1 : 0, f2: i + 8, f3: 3, f21: 1e9, f6: 300,
        f14: i === 0 ? "更名股" : i === 9 ? "新上市" : "股票" + i,
      }));
      return Response.json({ data: { diff, total: diff.length } });
    }
    if (url.includes("/ulist.np/")) {
      await feed.delayIndexes;
      const ids = new URL(url).searchParams.get("secids")!.split(",");
      const diff = ids.filter((id) => {
        if (feed.indexMode === "partial") return id === "2.930050";
        if (feed.indexMode === "a50Missing" && ids.length > 1) return id !== "2.930050";
        return true;
      }).map((id) => {
        const [f13, f12] = id.split(".");
        return { f13, f12, f14: id, f2: 3000, f3: 8, f109: 9, f110: 10, f25: 11 };
      });
      return Response.json({ data: { diff } });
    }
    if (url.includes("up_down_distribution")) {
      await feed.delaySummary;
      if (feed.missingSummary) return Response.json({ data: {} });
      return Response.json({ data: { last_update_time: "2026-12-08 10:28:16", up: 7, flat: 2, down: 1 } });
    }
    if (url.includes("turnover_minute")) {
      return Response.json({ data: { charts: { header: [
        { key: "turnover", val: 555 }, { key: "turnover_pre", val: 444 }, { key: "turnover_change", val: 111 },
      ] } } });
    }
    return Response.json({ data: { diff: [] } });
  });
  return requests;
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T10:28:16+08:00"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function readView({
  market = "all", period = "day", base = null, since = base?.version, codes, oldSeed = false,
}: {
  market?: MarketKey; period?: HeatmapPeriodKey; base?: SettledView | null;
  since?: string; codes?: string[]; oldSeed?: boolean;
} = {}) {
  const { streamQuoteData, getHeatmapSeed } = await import("./market-heatmap");
  const seed = getHeatmapSeed();
  const events: ProgressiveQuoteEvent[] = [];
  await streamQuoteData({
    market, period, codes, view: { seed: oldSeed ? "old" : seed.version, since },
    emit: (event) => events.push(JSON.parse(JSON.stringify(event))),
  });
  const received = Object.assign({}, ...events.filter((e) => e.type === "quotes").map((e) => e.quotes));
  const complete = events.find((e) => e.type === "complete")!;
  const summaryEvent = events.find((e) => e.type === "summary");
  const summary = summaryEvent?.summary;
  const markets = events.find((e) => e.type === "overview")?.markets;
  const directory = new Map((oldSeed ? [] : decodeHeatmapSeed(seed.data).stocks).map((s) => [s.code, s]));
  const result = applyQuoteView(complete, received, base, directory, market, period);
  return { received, complete, summary, summaryEvent, markets, result, directory };
}

it("压缩名册还原全部首屏节点，保留检索顺序、估算权重、行业和退市过滤", async () => {
  const api = await import("./market-heatmap");
  const { tree, stocks } = decodeHeatmapSeed(api.getHeatmapSeed().data);
  expect(tree).toEqual(api.getBundledSnapshotTreemap());
  const directory = createStockDirectory(stocks, (stock) => stock);
  expect(directory.searchStocks("股票")).toEqual(api.searchStocks("股票"));
  expect(directory.resolveStocksByCodes(["SH600001", "600001.SH", "601299", "301661"]).map((s) => s.code))
    .toEqual(["600001.SH", "301661.SZ"]);
});

it.each(heatmapPeriodKeys)("%s 的九个市场和自选股与完整树图、指数及统计口径一致", async (period) => {
  const requests = mockFeed();
  const api = await import("./market-heatmap");
  for (const market of marketKeys) {
    const { result, summary, markets } = await readView({ market, period });
    const expected = await api.getTreemapData(market, period);
    expect(result.treemapData.nodes).toEqual(expected.nodes);
    expect({ ...summary ?? result.treemapData.summary, indexChangePct: markets!.find((m) => m.market === market)?.changePct })
      .toEqual(expected.summary);
    expect(markets).toEqual((await api.getOverviewData(period)).markets);
  }
  const codes = ["301661.SZ", "sh600001", "601299", "301661"];
  const watch = await readView({ codes, period });
  expect(watch.result.treemapData).toEqual(await api.getTreemapDataByCodes(codes, period));
  expect(requests.filter((url) => url.includes("ulist.np"))).toHaveLength(1);
  expect(requests.some((url) => url.includes("clist"))).toBe(false);
});

it("指数缺项用腾讯补齐沪市，不覆盖原有中证 A50，也不混入个股池", async () => {
  mockFeed({ indexMode: "partial" });
  const { markets, result } = await readView();
  expect(markets?.find((m) => m.market === "sse")?.changePct).toBe(42);
  expect(markets?.find((m) => m.market === "zza50")?.changePct).toBe(8);
  expect(result.treemapData.stockCount).toBe(10);
  expect(result.settledQuotes["000001.SH"]).toBeUndefined();
  expect(result.settledQuotes["601299.SH"]).toBeUndefined();
});

it("单独缺少 A50 时只补请求 2.930050，并保留多周期涨跌", async () => {
  const requests = mockFeed({ indexMode: "a50Missing" });
  const { markets } = await readView({ period: "year" });
  const retry = requests.filter((url) => url.includes("ulist.np"))[1];
  expect(new URL(retry).searchParams.get("secids")).toBe("2.930050");
  expect(markets?.find((m) => m.market === "zza50")?.changePct).toBe(11);
});

it("指数和统计不阻塞主图，完成事件之后两者可独立更新", async () => {
  let releaseSummary!: () => void;
  let releaseIndexes!: () => void;
  mockFeed({
    delaySummary: new Promise((resolve) => { releaseSummary = resolve; }),
    delayIndexes: new Promise((resolve) => { releaseIndexes = resolve; }),
  });
  const { streamQuoteData, getHeatmapSeed } = await import("./market-heatmap");
  const events: string[] = [];
  const task = streamQuoteData({
    market: "all", period: "day", view: { seed: getHeatmapSeed().version },
    emit: (event) => {
      events.push(event.type);
      if (event.type === "complete") releaseSummary();
      if (event.type === "summary") releaseIndexes();
    },
  });
  await task;
  expect(events).toEqual(["start", "quotes", "complete", "summary", "overview"]);
});

it("未变时复用对象，同时间更正成交额仅传一只，缺报撤回旧值并保留停牌股", async () => {
  const feed: Feed = { failOnce: true };
  const requests = mockFeed(feed);
  const first = await readView();
  expect(requests.filter((url) => url.includes("gtimg"))).toHaveLength(2);
  expect(first.complete.view?.structure).toEqual({ overrides: [] });
  const same = await readView({ base: first.result });
  expect(same.received).toEqual({});
  expect(same.result).toBe(first.result);
  expect(same.complete.view?.structure).toBeUndefined();

  feed.correction = 99;
  vi.setSystemTime(Date.now() + 9_000);
  const next = await readView({ base: same.result });
  expect(next.complete.view?.structure).toBeNull();
  expect(next.result.structure).toBe(first.result.structure);
  expect(next.complete.updatedAt).toBe(first.complete.updatedAt);
  expect(Object.keys(next.received)).toEqual(["600001.SH"]);
  expect(next.result.settledQuotes["600001.SH"].turnoverAmount).toBe(990_000);
  expect(first.result.settledQuotes["600001.SH"].turnoverAmount).toBe(100_000);
  expect(() => applyQuoteView(next.complete, {}, null, next.directory, "all", "day")).toThrow(/base/);
  expect(() => applyQuoteView(next.complete, {}, first.result, next.directory, "all", "day")).toThrow(/delta incomplete/);

  feed.omit = "sh600001";
  vi.setSystemTime(Date.now() + 9_000);
  const suspended = await readView({ base: next.result });
  expect(suspended.complete.view?.removed).toEqual(["600001.SH"]);
  expect(suspended.result.settledQuotes["600001.SH"]).toBeUndefined();
  expect(suspended.result.treemapData.nodes).toEqual((await (await import("./market-heatmap")).getTreemapData("all")).nodes);
});

it("过期、跨市场和未知版本回退全量，旧页面没有匹配名册也可重建", async () => {
  mockFeed();
  const initial = await readView();
  const wrong = await readView({ since: initial.result.version, market: "cyb" });
  expect(wrong.complete.view?.baseVersion).toBeUndefined();
  expect(Object.keys(wrong.received)).toHaveLength(3);
  const unknown = await readView({ since: "x".repeat(43), oldSeed: true });
  expect(unknown.result.treemapData).toEqual(initial.result.treemapData);
  expect(() => applyQuoteView(initial.complete, {}, null, initial.directory, "all", "day")).toThrow(/incomplete/);
  vi.setSystemTime(Date.now() + 121_000);
  mockFeed({ correction: 123 });
  const expired = await readView({ base: initial.result });
  expect(expired.complete.view?.baseVersion).toBeUndefined();
  expect(Object.keys(expired.received)).toHaveLength(10);
});

it("切换来源后更正首批数据，保留停牌股并同步新股、更名和退市过滤", async () => {
  const feed: Feed = { fallbackStocks: true };
  mockFeed(feed);
  const api = await import("./market-heatmap");
  const first = await readView();
  const expected = await api.getTreemapData("all");
  expect(first.result.treemapData.nodes).toEqual(expected.nodes);
  expect(first.complete).toMatchObject({ totalCount: 11, loadedCount: 10 });
  expect(first.complete.view?.structure?.overrides.map((stock) => stock.name))
    .toEqual(["更名股", "股票9", "新上市"]);
  expect(first.result.settledQuotes["600001.SH"].price).toBe(8);
  expect(first.result.settledQuotes["601299.SH"]).toBeUndefined();
  expect(first.result.settledQuotes["000001.SH"]).toBeUndefined();
  expect(first.result.settledQuotes["603999.SH"].price).toBe(17);

  vi.setSystemTime(Date.now() + 9_000);
  feed.fallbackStocks = false;
  const next = await readView({ base: first.result });
  expect(next.complete.view?.removed).toEqual(["603999.SH"]);
  expect(next.result.treemapData.nodes).toEqual((await api.getTreemapData("all")).nodes);
  expect(next.result.settledQuotes["920001.BJ"]).toBeDefined();
});

it("统计源不完整时明确标记个股汇总，下一轮报价未变也能恢复权威统计", async () => {
  const feed: Feed = { missingSummary: true };
  mockFeed(feed);
  const first = await readView();
  expect(first.summaryEvent?.fromStocks).toBe(true);
  expect(first.summary).toEqual(first.result.treemapData.summary);
  expect(first.summary?.flatCount).toBeLessThan(first.complete.totalCount);
  vi.setSystemTime(Date.now() + 9_000);
  feed.missingSummary = false;
  const second = await readView({ base: first.result });
  expect(second.result).toBe(first.result);
  expect(second.summaryEvent?.fromStocks).toBe(false);
  expect(second.summary).toMatchObject({ advanceCount: 7, flatCount: 2, declineCount: 1, turnoverAmount: 555 });
});

it("旧名册也只接收变化的个股，一旦缺报就补发停牌节点", async () => {
  const feed: Feed = {};
  mockFeed(feed);
  const api = await import("./market-heatmap");
  const opts = { oldSeed: true, market: "sse" as const };
  const first = await readView(opts);
  expect(first.result.structure.overrides).toHaveLength(5);
  vi.setSystemTime(Date.now() + 9_000);
  feed.correction = 23;
  const next = await readView({ ...opts, base: first.result });
  expect(next.complete.view).toMatchObject({ changedCount: 1, structure: null });
  expect(next.result.treemapData.nodes).toEqual((await api.getTreemapData("sse")).nodes);
  vi.setSystemTime(Date.now() + 9_000);
  feed.omit = "sh600001";
  const missing = await readView({ ...opts, base: next.result });
  expect(missing.complete.view?.structure?.overrides).toHaveLength(5);
  expect(missing.result.treemapData.nodes).toEqual((await api.getTreemapData("sse")).nodes);
});
