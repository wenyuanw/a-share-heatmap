import { Duplex } from "node:stream";
import { constants, createGzip } from "node:zlib";

function acceptsGzip(header: string | null) {
  let wildcard = false;
  for (const entry of header?.toLowerCase().split(",") ?? []) {
    const [coding, quality] = entry.trim().split(/\s*;\s*/);
    const enabled = quality === undefined || Number(quality.replace(/^q\s*=\s*/, "")) > 0;
    if (coding === "gzip") return enabled;
    if (coding === "*") wildcard = enabled;
  }
  return wildcard;
}

export function ndjsonResponse<T>(
  request: Request,
  write: (send: (event: T) => void, signal: AbortSignal) => Promise<void>
) {
  const encoder = new TextEncoder();
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal]);
  const stream = new ReadableStream<Uint8Array>({
    start(output) {
      const send = (value: unknown) => {
        if (!signal.aborted) output.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
      };
      void write(send, signal)
        .catch((error: unknown) => {
          send({ type: "error", message: error instanceof Error ? error.message : "Failed to stream quote data" });
        })
        .finally(() => {
          if (!controller.signal.aborted) output.close();
        });
    },
    cancel() {
      controller.abort();
    },
  });
  const headers = new Headers({
    "Cache-Control": "no-store, no-transform",
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  });
  if (!acceptsGzip(request.headers.get("accept-encoding"))) return new Response(stream, { headers });

  // Flush each line, including the initial progress event, before the next
  // batch arrives. Whole-response compression would defeat progressive paint.
  const gzip = createGzip({ level: 6, flush: constants.Z_SYNC_FLUSH });
  headers.set("Content-Encoding", "gzip");
  return new Response(stream.pipeThrough(Duplex.toWeb(gzip) as ReadableWritablePair<Uint8Array, Uint8Array>), { headers });
}
