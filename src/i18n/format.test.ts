import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDate, formatDateTime, formatDuration, formatList, formatNumber, formatRelative, formatTime } from "./format";

afterEach(() => vi.restoreAllMocks());

describe("formatting a batch of rows", () => {
  it("shares formatters for matching options without keeping the default time zone across tasks", async () => {
    const dates = vi.spyOn(Intl, "DateTimeFormat");
    const numbers = vi.spyOn(Intl, "NumberFormat");
    const relatives = vi.spyOn(Intl, "RelativeTimeFormat");
    const lists = vi.spyOn(Intl, "ListFormat");
    for (let i = 0; i < 120; i++) {
      formatDate(i, { hour: "numeric", minute: "2-digit" }, "en");
      formatTime(i, "en");
      formatDateTime(i, "en");
      formatRelative(i, 0, "en");
      formatDuration(3670 + i, "en");
      formatList(["one", "two"], "conjunction", "en");
      formatNumber(i, { minimumFractionDigits: 2 }, "en");
    }
    expect(dates).toHaveBeenCalledTimes(3);
    expect(numbers).toHaveBeenCalledTimes(3);
    expect(relatives).toHaveBeenCalledTimes(1);
    expect(lists).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    formatTime(0, "en");
    expect(dates).toHaveBeenCalledTimes(4);
  });

  it("keeps languages, time zones and even options changed in place distinct", () => {
    const instant = new Date("2026-04-15T03:14:59.000Z");
    const options: Intl.DateTimeFormatOptions = { timeZone: "UTC", hour: "2-digit", minute: "2-digit" };
    for (const lang of ["en", "de", "es", "fr", "pt-BR", "ja", "ru", "zh-CN", "zh-TW"]) {
      for (const zone of ["UTC", "Asia/Taipei", "America/New_York"]) {
        options.timeZone = zone;
        expect(formatDate(instant, options, lang)).toBe(new Intl.DateTimeFormat(lang, options).format(instant));
      }
      const digits = { minimumFractionDigits: 2 };
      expect(formatNumber(1345, digits, lang)).toBe(new Intl.NumberFormat(lang, digits).format(1345));
      digits.minimumFractionDigits = 0;
      expect(formatNumber(1345, digits, lang)).toBe(new Intl.NumberFormat(lang, digits).format(1345));
    }
  });
});
