import { afterEach, expect, it, vi } from "vitest";
import type { ProgressiveQuoteEvent, TreemapResponse } from "./market-heatmap";

vi.mock("@/lib/data/market-heatmap-fallback.json", () => ({
  default: {
    updatedAt: "2026-12-08T02:00:00Z",
    stocks: ["300001.SZ", "301661.SZ", "302132.SZ", "309799.SZ", "309800.SZ", "000001.SZ", "600001.SH"].map((code) => ({
      code, name: code, exchange: code.slice(-2), boardName: "测试行业",
      price: 440, changePct: 0, floatMarketCap: code === "600001.SH" ? 0 : 4_023_112_500, totalMarketCap: 24_200_000_000,
    })),
  },
}));
vi.mock("@/lib/data/market-heatmap-subboards.json", () => ({ default: { subboards: {} } }));
vi.mock("@/lib/data/stock-listing-status.json", () => ({ default: { stocks: [] } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function tencentResponse(url: string, fieldsByIndex: Record<number, string | number>) {
  const lines = url.split("=")[1].split(",").map((symbol) => {
    const fields = Array(73).fill("");
    Object.assign(fields, { 1: symbol, 4: 97.53, 30: "20261208102816", 57: 100, 62: 0, 63: 0, 70: 0 }, fieldsByIndex);
    return `v_${symbol}="${fields.join("~")}";`;
  });
  return new Response(lines.join("\n"));
}

function mockTencent(price: number, shares: string, capYi: string, time = "20261208102816") {
  vi.stubGlobal("fetch", async (url: string) => url.startsWith("https://qt.gtimg.cn/q=")
    ? tencentResponse(url, { 3: price, 30: time, 44: capYi, 72: shares })
    : Response.json({ data: { total: 0, diff: [] } }));
}

const children = (tree: TreemapResponse) => tree.nodes.flatMap((board) => board.children);

it("创业板快照与实时股票池都包含 300、301、302，排除主板和创业板存托凭证", async () => {
  vi.resetModules();
  mockTencent(478.50, "9141014", "43.74");
  const { getTreemapData } = await import("./market-heatmap");
  const expected = ["300001.SZ", "301661.SZ", "302132.SZ", "309799.SZ"];
  for (const source of ["fallback", "direct"]) {
    const tree = await getTreemapData("cyb");
    expect(tree.source).toBe(source);
    expect(children(tree).map((stock) => stock.code).sort()).toEqual(expected);
  }
  const all = children(await getTreemapData("all")).map((stock) => stock.code);
  expect(all).toEqual(expect.arrayContaining(expected));
  const main = children(await getTreemapData("main")).map((stock) => stock.code).sort();
  expect(main).toEqual(["000001.SZ", "600001.SH"]);
});

it("同一只新股的两次报价分别更新节点、板块和流式行情的权重", async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  const { getTreemapDataByCodes, streamQuoteData } = await import("./market-heatmap");
  const code = "301661.SZ";
  const ticks = [
    { time: "10:28:16", price: 478.50, change: 390.62, capYi: "43.74", value: 4_373_975_199 },
    { time: "11:14:46", price: 477.11, change: 389.19, capYi: "43.61", value: 4_361_269_189.54 },
  ];
  for (const { time, price, change, capYi, value } of ticks) {
    vi.setSystemTime(new Date(`2026-12-08T${time}+08:00`));
    mockTencent(price, "9141014", capYi, "20261208" + time.replaceAll(":", ""));
    const events: ProgressiveQuoteEvent[] = [];
    await streamQuoteData({ market: "cyb", codes: [code], period: "day", emit: (event) => events.push(event) });
    const tick = { price, value, valueSource: "quote", turnoverAmount: 1_000_000 };
    expect(events.find((event) => event.type === "quotes")?.quotes[code]).toMatchObject(tick);
    const tree = await getTreemapDataByCodes([code]);
    expect(tree.source).toBe("direct");
    expect(tree.nodes[0].value).toBe(value);
    expect(children(tree)[0]).toMatchObject({ code, ...tick });
    expect(children(tree)[0].changePct).toBeCloseTo(change, 2);
  }
});

it.each([
  { shares: "-", capYi: "43.74", value: 4_374_000_000, valueSource: "quote" },
  { shares: "9141014", capYi: "-", value: 4_373_975_199, valueSource: "quote" },
  { shares: "0", capYi: "-", value: 4_023_112_500, valueSource: "snapshot" },
])("腾讯流通股数为 $shares 时使用 $valueSource 权重", async ({ shares, capYi, value, valueSource }) => {
  vi.resetModules();
  mockTencent(478.50, shares, capYi);
  const { getTreemapDataByCodes } = await import("./market-heatmap");
  const tree = await getTreemapDataByCodes(["301661.SZ"]);
  expect(children(tree)[0]).toMatchObject({ price: 478.50, value, valueSource });
});

it.each([
  { f21: 4_361_269_189.54, value: 4_361_269_189.54, valueSource: "quote" },
  { f21: "-", value: 4_023_112_500, valueSource: "snapshot" },
])("合并东方财富报价时保留该报价的权重来源 $valueSource，流式终值与树图一致", async ({ f21, value, valueSource }) => {
  vi.resetModules();
  const code = "301661.SZ";
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("gtimg.cn")) return tencentResponse(url, { 3: 478.50, 70: "", 72: 9141014 });
    if (url.includes("eastmoney.com")) {
      return Response.json({ data: { total: 1, diff: [
        { f12: "301661", f13: 0, f14: code, f2: 477.11, f3: 389.19, f21 },
      ] } });
    }
    return new Response("");
  });
  const { streamQuoteData, getTreemapDataByCodes, getQuoteData } = await import("./market-heatmap");
  const events: ProgressiveQuoteEvent[] = [];
  await streamQuoteData({ market: "cyb", codes: [code], period: "day", emit: (event) => events.push(event) });
  const batches = events.filter((event) => event.type === "quotes");
  expect(batches[0].quotes[code].price).toBe(478.50);
  const expected = { price: 477.11, value, valueSource };
  expect(batches.at(-1)?.quotes[code]).toMatchObject(expected);
  expect(events.at(-1)).toMatchObject({ type: "complete", loadedCount: 1 });
  expect(children(await getTreemapDataByCodes([code]))[0]).toMatchObject(expected);
  expect((await getQuoteData("cyb")).quotes[code]).toMatchObject(expected);
});

it("缺少流通市值时将总市值兜底标为估算", async () => {
  vi.resetModules();
  mockTencent(478.50, "-", "-");
  const { getQuoteDataByCodes } = await import("./market-heatmap");
  expect((await getQuoteDataByCodes(["600001.SH"])).quotes["600001.SH"]).toMatchObject({
    value: 24_200_000_000, valueSource: "estimate",
  });
});
