import { expect, it } from "vitest";
import { nextPollDelay } from "./stream";

it.each([
  ["2026-12-08T09:14:58", 2_000],
  ["2026-12-08T09:15:00", 8_000],
  ["2026-12-08T11:29:59", 8_000],
  ["2026-12-08T11:30:00", 60_000],
  ["2026-12-08T12:59:56", 4_000],
  ["2026-12-08T13:00:00", 8_000],
  ["2026-12-08T15:29:59", 8_000],
  ["2026-12-08T15:30:00", 60_000],
  ["2026-12-12T10:00:00", 60_000],
])("上海时间 %s 默认间隔仅在休市且数据未变时放慢", (date, delay) => {
  const now = Date.parse(date + "+08:00");
  expect(nextPollDelay(8_000, true, now)).toBe(delay);
  expect(nextPollDelay(8_000, false, now)).toBe(8_000);
  expect(nextPollDelay(3_000, true, now)).toBe(3_000);
  expect(nextPollDelay(600_000, true, now)).toBe(600_000);
});
