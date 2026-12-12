"use client";

import { useEffect, useState } from "react";
import { preload } from "react-dom";

import { decodeHeatmapSeed } from "@/lib/heatmap-seed";

export function useHeatmapSeed(version: string) {
  const url = "/api/heatmap/seed/" + version + ".json.gz";
  preload(url, { as: "fetch", crossOrigin: "anonymous", fetchPriority: "high" });
  const [seed, setSeed] = useState<{
    version: string;
    data: ReturnType<typeof decodeHeatmapSeed> | null;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 3_000);
    void fetch(url, { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Seed unavailable");
        return decodeHeatmapSeed(await response.text());
      })
      .then((data) => { if (active) setSeed({ version, data }); })
      .catch(() => {
        // An old tab may refer to a seed no longer on the server. Request a
        // self-contained live view instead of relying on mismatched metadata.
        if (active) setSeed({ version, data: null });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, version]);
  return seed?.version === version ? seed.data : undefined;
}
