import { describe, expect, it } from "vitest";
import { isDoubleTap } from "./tap";

describe("heatmap double taps", () => {
  const first = { clientX: 15, clientY: 58, timeStamp: 400 };

  it("recognizes a nearby tap even when the stock sheet now covers the canvas", () => {
    const second = { clientX: 18, clientY: 60, timeStamp: 537 };
    expect(isDoubleTap(first, second)).toBe(true);
  });

  it("ignores a first tap, a duplicate event and a stale event", () => {
    expect(isDoubleTap(null, first)).toBe(false);
    expect(isDoubleTap(first, first)).toBe(false);
    expect(isDoubleTap(first, { ...first, timeStamp: 399 })).toBe(false);
  });

  it("keeps later taps and taps on distant sheet controls independent", () => {
    expect(isDoubleTap(first, { ...first, timeStamp: 719 })).toBe(true);
    expect(isDoubleTap(first, { ...first, timeStamp: 720 })).toBe(false);
    expect(isDoubleTap(first, { ...first, clientX: 47, timeStamp: 500 })).toBe(false);
    expect(isDoubleTap(first, { clientX: 39, clientY: 82, timeStamp: 500 })).toBe(false);
  });
});
