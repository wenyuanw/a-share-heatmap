import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { readQuoteStream } from "@/components/heatmap/stream";
import { ndjsonResponse } from "./ndjson-response";

function request(encoding: string) {
  return new Request("https://example.test/stream", { headers: { "Accept-Encoding": encoding } });
}

it.each(["identity", "br", "gzip;q=0, *;q=1", "br, GZip; q=0.0"])("禁用 gzip 时逐行返回原文 (%s)", async (encoding) => {
  const response = ndjsonResponse(request(encoding), async (send) => {
    send({ type: "start", totalCount: 5 });
    throw new Error("上游暂不可用");
  });
  expect(response.headers.get("Content-Encoding")).toBeNull();
  expect(response.headers.get("Vary")).toContain("Accept-Encoding");
  const lines: unknown[] = [];
  await readQuoteStream(response, (e) => lines.push(e));
  expect(lines).toEqual([{ type: "start", totalCount: 5 }, { type: "error", message: "上游暂不可用" }]);
});

it("首行 gzip 在第二批数据可用前就能解码，末行和中文不丢失", async () => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const response = ndjsonResponse(request("br, gzip;q=0.8"), async (send) => {
    send({ type: "start", totalCount: 2 });
    await waiting;
    send({ type: "complete", message: "行情" });
  });
  expect(response.headers.get("Content-Encoding")).toBe("gzip");
  const reader = response.body!.pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  expect(decoder.decode(first.value)).toBe('{"type":"start","totalCount":2}\n');
  release();
  let rest = "";
  while (true) {
    const { value, done } = await reader.read();
    rest += decoder.decode(value, { stream: !done });
    if (done) break;
  }
  expect(rest).toBe('{"type":"complete","message":"行情"}\n');
});

it("客户端断开后不再接收新批次", async () => {
  const abort = new AbortController();
  const req = new Request(request("gzip"), { signal: abort.signal });
  const response = ndjsonResponse(req, async (send, signal) => {
    send({ type: "start" });
    abort.abort();
    expect(signal.aborted).toBe(true);
    send({ type: "complete" });
  });
  expect(gunzipSync(await response.arrayBuffer()).toString()).toBe('{"type":"start"}\n');
});

it("读取器识别跨分块中文、空行和未带换行符的结尾", async () => {
  const bytes = new TextEncoder().encode('\n{"type":"error","message":"行情"}\n\n{"type":"start","totalCount":7}');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const events: unknown[] = [];
  await readQuoteStream(new Response(stream), (event) => events.push(event));
  expect(events).toEqual([{ type: "error", message: "行情" }, { type: "start", totalCount: 7 }]);
});
