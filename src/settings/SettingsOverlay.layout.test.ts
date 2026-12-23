import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import settings from "../i18n/locales/en/settings.json";
import { TOOLTIP_DELAY_MS, TOOLTIP_GRACE_MS } from "../ui/Tooltip";
import { SettingsOverlay } from "./SettingsOverlay";
import source from "./SettingsOverlay.tsx?raw";

vi.mock("./MeetingAudioSettings", () => ({ MeetingAudioSettings: () => null }));

// jsdom has no layout. Exercise the actual tabs and hover targets, then check the modal's size rules.
describe("SettingsOverlay layout", () => {
  it("keeps every nav label on one line and cut with an ellipsis, with the full text in its hover tip", () => {
    const ids = Object.keys(settings.nav.tabs) as (keyof typeof settings.nav.tabs)[];
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    vi.useFakeTimers();
    try {
      render(createElement(SettingsOverlay));
      const tabs = screen.getAllByRole("tab");
      expect(ids).toHaveLength(18);
      expect(tabs).toHaveLength(ids.length);
      for (const id of ids) {
        const name = settings.nav.tabs[id];
        const intro = settings.nav.intros[id];
        expect(name.trim()).not.toBe("");
        expect(intro.trim()).not.toBe("");
        const tab = screen.getByRole("tab", { name });
        const label = within(tab).getByText(name);
        expect(label).toBeVisible();
        expect(label).toHaveClass("min-w-0", "truncate");
        for (const target of [tab, label]) {
          fireEvent.mouseOver(target);
          act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 1));
          const tip = screen.getByRole("tooltip");
          expect(within(tip).getByText(name)).toBeVisible();
          expect(tip).toHaveTextContent(intro);
          expect(tab).toHaveAttribute("aria-describedby", tip.id);
          fireEvent.mouseOut(target);
          act(() => vi.advanceTimersByTime(TOOLTIP_GRACE_MS + 1));
          expect(screen.queryByRole("tooltip")).toBeNull();
        }
      }
    } finally {
      cleanup();
      vi.useRealTimers();
      width.mockRestore();
    }
  });

  it("keeps the modal's tab row from being squashed and the modal inside a narrow window", () => {
    expect(source).toContain("max-w-[calc(100%-1rem)]");
    expect(source).toContain("max-h-[min(520px,calc(100%-1rem))]");
    expect(source).toContain('<div className="flex shrink-0 border-b border-border/30 px-2 overflow-x-auto" role="tablist"');
  });
});
