"use client";

import { useEffect, useState } from "react";

import { defaultRefreshIntervalSeconds } from "./constants";
import type { QuoteStreamEvent, ShareLogoRaster } from "./types";

// Keep the chosen cadence during active hours. Only a confirmed unchanged
// response at the default interval permits backing off between sessions.
export function nextPollDelay(intervalMs: number, unchanged: boolean, now: number) {
  if (!unchanged || intervalMs !== defaultRefreshIntervalSeconds * 1000) return intervalMs;
  const local = new Date(now + 8 * 3_600_000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const weekday = local.getUTCDay() > 0 && local.getUTCDay() < 6;
  const resume = 13 * 60;
  const morning = 9 * 60 + 15;
  if (weekday && ((minute >= morning && minute < 11 * 60 + 30) || (minute >= resume && minute < 15 * 60 + 30))) {
    return intervalMs;
  }
  const nextSession = minute < morning ? morning : resume;
  if (weekday && minute < nextSession) {
    return Math.min(60_000, (nextSession - minute) * 60_000 - now % 60_000);
  }
  return 60_000;
}

export function usePollWhileVisible(
  task: (signal: AbortSignal) => Promise<boolean>,
  intervalMs: number,
  refreshRequestId: number
) {
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    let timer: number | undefined;

    const run = async () => {
      if (signal.aborted || running || document.hidden) return;
      running = true;
      const started = Date.now();
      let unchanged = false;
      try {
        unchanged = await task(signal);
      } finally {
        running = false;
        if (!signal.aborted && !document.hidden) {
          const wait = nextPollDelay(intervalMs, unchanged, Date.now());
          const elapsed = Date.now() - started;
          timer = window.setTimeout(run, wait === intervalMs ? Math.max(0, wait - elapsed) : wait);
        }
      }
    };

    const onVisibility = () => {
      window.clearTimeout(timer);
      if (!document.hidden) void run();
    };
    void run();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [task, intervalMs, refreshRequestId]);
}

export async function readQuoteStream(
  response: Response,
  onEvent: (event: QuoteStreamEvent) => void
) {
  if (!response.body) {
    throw new Error("Streaming response body is unavailable");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    onEvent(JSON.parse(trimmed) as QuoteStreamEvent);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        consumeLine(line);
      }

      if (done) {
        break;
      }
    }
    consumeLine(buffer);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(query.matches);

    update();

    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }

    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  return isMobile;
}

// 判定设备是否真的支持 hover（鼠标/触控板），而不是只看宽度：
// 平板和触屏笔记本不该被当成桌面端。
//
// 返回三态：null = 还没解析。SSR 与客户端首帧都是 null，保证两边渲染一致；
// 直接用 matchMedia 初始化会触发 hydration mismatch。
export function useHoverCapable() {
  const [hoverCapable, setHoverCapable] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setHoverCapable(false);
      return;
    }

    const query = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setHoverCapable(query.matches);

    update();

    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }

    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  return hoverCapable;
}

export function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }

      reject(new Error("Failed to export canvas"));
    }, "image/png");
  });
}

/**
 * SVG via `new Image().src = "/x.svg"` often fails to paint on canvas in WebKit
 * (`naturalWidth` 0 or empty draw). Fetch + Blob + createImageBitmap / decode() is reliable.
 */
export async function loadShareLogoRaster(): Promise<ShareLogoRaster> {
  const response = await fetch("/logo-share.svg", { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`Logo fetch failed: ${response.status}`);
  }

  const blob = await response.blob();

  if (typeof createImageBitmap !== "undefined") {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { kind: "bitmap", bitmap };
      }
      bitmap.close();
    } catch {
      /* fall through to HTMLImageElement */
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Logo <img> load failed"));
      image.src = objectUrl;
    });
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new Error("Logo has zero dimensions");
    }
    return { kind: "image", image };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function drawShareLogoRaster(
  context: CanvasRenderingContext2D,
  raster: ShareLogoRaster,
  x: number,
  y: number,
  width: number,
  height: number
) {
  if (raster.kind === "bitmap") {
    context.drawImage(raster.bitmap, x, y, width, height);
    raster.bitmap.close();
    return;
  }

  context.drawImage(raster.image, x, y, width, height);
}
