import { gzipSync } from "node:zlib";

import { getHeatmapSeed } from "@/lib/market-heatmap";

export const dynamicParams = false;

export function generateStaticParams() {
  return [{ version: getHeatmapSeed().version + ".json.gz" }];
}

export async function GET(_request: Request, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  const seed = getHeatmapSeed();
  if (version !== seed.version + ".json.gz") return new Response(null, { status: 404 });

  // Generated once per build. Fetch decodes the gzip representation natively.
  return new Response(new Uint8Array(gzipSync(seed.data, { level: 9 })), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "Cache-Control": "public, max-age=31536000, immutable, no-transform",
    },
  });
}
