import { describe, expect, it } from "vitest";

import { boardHeaderColorFromTheme, getBuiltinHeatTheme } from "@/lib/heatmap-themes";

import { clearTextWidthCache, fitTextToWidth } from "./canvas-text";

function createMockContext(charWidth = 10) {
  return {
    font: "600 12px sans-serif",
    measureText(text: string) {
      return { width: text.length * charWidth };
    },
  } as unknown as CanvasRenderingContext2D;
}

function parseRgbSum(css: string) {
  const match = css.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!match) {
    throw new Error(`Unexpected rgb color: ${css}`);
  }
  return Number(match[1]) + Number(match[2]) + Number(match[3]);
}

describe("fitTextToWidth", () => {
  it("默认保留可容纳的最长前缀", () => {
    clearTextWidthCache();
    const context = createMockContext(10);
    expect(fitTextToWidth(context, "贵州茅台", 40)).toBe("贵州茅台");
    expect(fitTextToWidth(context, "贵州茅台", 25)).toBe("贵州");
    expect(fitTextToWidth(context, "贵州茅台", 12)).toBe("贵");
  });

  it("minChars 为 2 时阻止多字股名截断为单字残片", () => {
    clearTextWidthCache();
    const context = createMockContext(10);
    expect(fitTextToWidth(context, "北方华创", 15, 2)).toBe("");
    expect(fitTextToWidth(context, "北方华创", 20, 2)).toBe("北方");
    expect(fitTextToWidth(context, "北方华创", 35, 2)).toBe("北方华");
    expect(fitTextToWidth(context, "A", 12, 2)).toBe("A");
  });
});

describe("boardHeaderColorFromTheme", () => {
  it("一级板块头在同色系内比二级板块头略深以区分层级", () => {
    const classic = getBuiltinHeatTheme("classic")!;
    for (const mode of ["dark", "light"] as const) {
      for (const changePct of [3.5, -3.5, 0]) {
        const primary = boardHeaderColorFromTheme(classic, changePct, true, mode, "primary");
        const sub = boardHeaderColorFromTheme(classic, changePct, true, mode, "sub");
        expect(parseRgbSum(primary)).toBeLessThan(parseRgbSum(sub));
      }
    }
  });
});
