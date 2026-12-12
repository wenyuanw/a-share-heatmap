import { NextRequest } from "next/server";
import { ndjsonResponse } from "@/lib/ndjson-response";

import {
  isHeatmapPeriodKey,
  isMarketKey,
  parseStockCodeList,
  streamQuoteData,
  type ProgressiveQuoteEvent,
} from "@/lib/market-heatmap";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const marketParam = request.nextUrl.searchParams.get("market") ?? "all";
  const periodParam = request.nextUrl.searchParams.get("period") ?? "day";
  const codes = parseStockCodeList(request.nextUrl.searchParams.get("codes"));

  if (codes.length === 0 && !isMarketKey(marketParam)) {
    return Response.json(
      { success: false, message: `Invalid market: ${marketParam}` },
      { status: 400 }
    );
  }

  if (!isHeatmapPeriodKey(periodParam)) {
    return Response.json(
      { success: false, message: `Invalid period: ${periodParam}` },
      { status: 400 }
    );
  }

  const params = request.nextUrl.searchParams;
  const since = params.get("since");
  const view = params.get("view") === "1" ? {
    seed: params.get("seed"),
    since: since && /^[\w-]{43}$/.test(since) ? since : undefined,
  } : undefined;

  return ndjsonResponse<ProgressiveQuoteEvent>(request, (emit, signal) => streamQuoteData({
    market: isMarketKey(marketParam) ? marketParam : "all",
    period: periodParam,
    codes: codes.length > 0 ? codes : undefined,
    signal,
    emit,
    view,
  }));
}
