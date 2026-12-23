import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioLevelEvent, Meeting, TranscriptSegment, TranslationResult } from "../lib/types";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useTranslationStore } from "../stores/translationStore";
import { useConfigStore } from "../stores/configStore";
import indexCss from "../index.css?raw";
import { TranscriptPanel, TranscriptTabMeters } from "./TranscriptPanel";

const events = vi.hoisted(() => ({
  handlers: new Set<(level: AudioLevelEvent) => void>(),
  commits: [] as string[],
}));

vi.mock("../lib/events", async (original) => ({
  ...(await original<typeof import("../lib/events")>()),
  onAudioLevel: async (handler: (level: AudioLevelEvent) => void) => {
    events.handlers.add(handler);
    return () => events.handlers.delete(handler);
  },
}));
vi.mock("./TranscriptLine", async (original) => {
  const { Profiler } = await import("react");
  const { TranscriptLine } = await original<typeof import("./TranscriptLine")>();
  return {
    TranscriptLine: (props: React.ComponentProps<typeof TranscriptLine>) => (
      <Profiler id={props.segment.id} onRender={(id) => events.commits.push(id)}>
        <TranscriptLine {...props} />
      </Profiler>
    ),
  };
});
vi.mock("./ThemSourceNotice", () => ({ ThemSourceNotice: () => null }));
vi.mock("./NoTranscriptBanner", () => ({ NoTranscriptBanner: () => null }));
vi.mock("./SpeakerNamingBanner", () => ({ SpeakerNamingBanner: () => null }));

const line = (id: string, timestamp_ms: number): TranscriptSegment => ({
  id, timestamp_ms, text: "Line " + id, speaker: "Them", is_final: true, confidence: 1,
});

function emitLevel() {
  act(() => events.handlers.forEach((send) => send({ source: "Mic", level: 0.5, peak: 0.65 })));
}

beforeEach(() => {
  useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting, audioMode: "online", isRecording: true });
  useTranscriptStore.setState({ segments: [line("a", 0), line("b", 8000)], autoScroll: false, searchQuery: "", selectedSegmentIds: [] });
  useConfigStore.setState({ mutedYou: false, mutedThem: false });
  useTranslationStore.setState({ translations: new Map(), translating: new Set(), displayMode: "inline" });
});

afterEach(async () => {
  cleanup();
  await Promise.resolve();
  events.handlers.clear();
});

function watchResizes() {
  const watched = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private notify: () => void) {}
    observe(el: Element) { watched.set(el, this.notify); }
    disconnect() { watched.forEach((fn, el) => { if (fn === this.notify) watched.delete(el); }); }
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  return watched;
}

describe("recording updates", () => {
  it("a meter tick changes its reading without committing any transcript row", () => {
    render(<TranscriptPanel />);
    events.commits.length = 0;
    emitLevel();
    expect(screen.getAllByRole("meter").map((el) => el.getAttribute("aria-valuenow"))).toEqual(["38", "0"]);
    expect(events.commits).toEqual([]);
  });

  it("shows the same level in the short layout, without a second hidden listener", () => {
    render(<><TranscriptTabMeters /><TranscriptPanel short /></>);
    emitLevel();
    expect(events.handlers.size).toBe(1);
    expect(screen.getAllByRole("meter").map((el) => el.getAttribute("aria-valuenow"))).toEqual(["38", "0"]);
    act(() => useConfigStore.setState({ mutedYou: true }));
    expect(screen.getAllByRole("meter")[0]).toHaveAttribute("aria-valuenow", "0");
  });

  it("uses one room meter before the first line and releases late listeners on unmount", async () => {
    useTranscriptStore.setState({ segments: [] });
    useMeetingStore.setState({ audioMode: "in_person" });
    const view = render(<TranscriptPanel />);
    emitLevel();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "38");
    view.unmount();
    await act(async () => {});
    expect(events.handlers.size).toBe(0);
  });

  it("leaves confirmed rows untouched while a draft grows, and updates edits in place", () => {
    render(<TranscriptPanel />);
    events.commits.length = 0;
    const draft = { ...line("c", 13000), is_final: false };
    act(() => useTranscriptStore.getState().updateInterimSegment(draft));
    expect(screen.getByText("Line c")).toBeVisible();
    expect(new Set(events.commits)).toEqual(new Set(["c"]));
    events.commits.length = 0;
    act(() => useTranscriptStore.getState().updateInterimSegment({ ...draft, text: "New words" }));
    expect(screen.getByText("New words")).toBeVisible();
    expect(new Set(events.commits)).toEqual(new Set(["c"]));
    act(() => useTranscriptStore.getState().updateInterimSegment({ ...line("b", 8000), text: "Corrected" }));
    expect(screen.getByText("Corrected")).toBeVisible();
    expect(screen.queryByText("Line b")).toBeNull();
  });

  it("lets the IME dismiss candidates without clearing the live search", () => {
    render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    input.focus();
    fireEvent.change(input, { target: { value: "講ㄓ" } });
    expect(fireEvent.keyDown(input, { key: "Escape", keyCode: 229 })).toBe(true);
    expect(input).toHaveValue("講ㄓ");
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("does not change follow mode while searching and returns focus after Escape", () => {
    const view = render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "  LINE B " } });
    expect(view.container.querySelectorAll("[data-segment-id]")).toHaveLength(1);
    fireEvent.scroll(view.container.querySelector("[data-scroll-container]")!);
    expect(useTranscriptStore.getState().autoScroll).toBe(false);
    fireEvent.change(input, { target: { value: "no match" } });
    expect(view.container.querySelectorAll("[data-segment-id]")).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(input).toHaveValue("no match");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    expect(view.container.querySelectorAll("[data-segment-id]")).toHaveLength(2);
  });

  it("only commits the corrected row, even when the provider amends an earlier final", () => {
    render(<TranscriptPanel />);
    const last = screen.getByText("Line b").closest("[data-segment-id]");
    for (const [id, time] of [["a", 0], ["b", 8000]] as const) {
      events.commits.length = 0;
      act(() => useTranscriptStore.getState().updateInterimSegment({ ...line(id, time), text: "Changed " + id }));
      expect(screen.getByText("Changed " + id)).toBeVisible();
      expect(events.commits).toEqual([id]);
    }
    expect(screen.getByText("Changed b").closest("[data-segment-id]")).toBe(last);
  });

  it("highlights literal matches at the original offsets after a dotted I or an emoji", () => {
    const text = "İstanbul 🧭 [Q]+ and [q]+.";
    useTranscriptStore.setState({ segments: [{ ...line("a", 0), text }, line("b", 8000)] });
    const { container } = render(<TranscriptPanel />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  [q]+ " } });
    expect(Array.from(container.querySelectorAll("mark"), (m) => m.textContent)).toEqual(["[Q]+", "[q]+"]);
    expect(container.querySelector("[data-segment-id] .live-line-body")?.textContent).toBe(text);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("immediately removes filtered controls from accessibility queries and restores them on clear", () => {
    const { container } = render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    const [a, b] = container.querySelectorAll(".live-line");
    fireEvent.change(input, { target: { value: "Line b" } });
    expect(a).toHaveAttribute("aria-hidden", "true");
    expect(b).not.toHaveAttribute("aria-hidden");
    fireEvent.change(input, { target: { value: "No match" } });
    expect(b).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(a).not.toHaveAttribute("aria-hidden");
    expect(b).not.toHaveAttribute("aria-hidden");
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  });

  it("keeps filtered lines out of layout and jump targets, even after a correction", () => {
    const style = document.createElement("style");
    style.textContent = indexCss;
    document.head.append(style);
    try {
      const { container } = render(<TranscriptPanel />);
      const [first, second] = container.querySelectorAll<HTMLElement>(".live-line");
      const input = screen.getByRole("textbox");
      fireEvent.change(input, { target: { value: "Line b" } });
      expect(first).not.toBeVisible();
      expect(first).not.toHaveAttribute("data-segment-id");
      expect(first).not.toHaveAttribute("data-segment-ids");
      expect(second).toBeVisible();
      act(() => useTranscriptStore.getState().updateInterimSegment({ ...line("b", 8000), text: "Corrected" }));
      expect(second).not.toBeVisible();
      expect(container.querySelector("[data-segment-id], [data-segment-ids]")).toBeNull();
      fireEvent.keyDown(input, { key: "Escape" });
      expect(first).toBeVisible();
      expect(second).toBeVisible();
      expect(second).toHaveAttribute("data-segment-id", "b");
      expect(second).toHaveTextContent("Corrected");
    } finally {
      style.remove();
    }
  });

  it("returns to the paused reading position and reuses controls after a search", () => {
    const { container } = render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    const box = container.querySelector<HTMLElement>("[data-scroll-container]")!;
    const [first] = screen.getAllByRole("checkbox");
    box.scrollTop = 412;
    fireEvent.scroll(box);
    fireEvent.change(input, { target: { value: "Line b" } });
    expect(box.scrollTop).toBe(0);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    act(() => useTranscriptStore.getState().appendSegment(line("c", 20000)));
    fireEvent.keyDown(input, { key: "Escape" });
    expect(box.scrollTop).toBe(412);
    expect(screen.getAllByRole("checkbox")[0]).toBe(first);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(input).toHaveFocus();
  });

  it("keeps hidden rows out of range selection, including new and corrected lines", () => {
    const view = render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Hit" } });
    act(() => {
      const transcript = useTranscriptStore.getState();
      transcript.updateInterimSegment({ ...line("a", 0), text: "First hit" });
      transcript.appendSegment({ ...line("c", 16000), text: "Next hit" });
    });
    const [first, last] = screen.getAllByRole("checkbox");
    fireEvent.click(first);
    fireEvent.click(last, { shiftKey: true });
    expect(useTranscriptStore.getState().selectedSegmentIds).toEqual(["a", "c"]);
    expect(view.container.querySelectorAll("[data-segment-ids]")).toHaveLength(2);
  });

  it("keeps focus and only commits the row being checked or unchecked", () => {
    render(<TranscriptPanel />);
    const [first, second] = screen.getAllByRole("checkbox");
    first.focus();
    for (const checked of [true, false]) {
      events.commits.length = 0;
      fireEvent.click(first);
      expect(first).toHaveFocus();
      expect(first).toHaveAttribute("aria-checked", String(checked));
      expect(second).toHaveAttribute("aria-checked", "false");
      expect(events.commits).toEqual(["a"]);
    }
  });

  it("a translation commits only its own row", () => {
    render(<TranscriptPanel />);
    events.commits.length = 0;
    act(() => useTranslationStore.getState().addTranslation({ segment_id: "b", translated_text: "你好" } as TranslationResult));
    expect(screen.getByText("你好")).toBeVisible();
    expect(events.commits).toEqual(["b"]);
  });

  it.each(["checkbox", "bookmark"] as const)("keeps keyboard focus in view across a queued resize (%s)", (kind) => {
    const watched = watchResizes();
    try {
      useTranscriptStore.setState({ autoScroll: true });
      const view = render(<TranscriptPanel />);
      const scroller = view.container.querySelector<HTMLElement>("[data-scroll-container]")!;
      let viewport = 360;
      Object.defineProperties(scroller, {
        scrollHeight: { value: 1200 },
        clientHeight: { get: () => viewport },
      });
      const resize = watched.get(scroller)!;
      act(resize);
      expect(scroller.scrollTop).toBe(840);
      const first = kind === "checkbox" ? screen.getAllByRole("checkbox")[0]
        : screen.getAllByRole("button", { name: /^Bookmark this line/ })[0];
      viewport = 260;
      // Moving to a line above the viewport scrolls it into view before the resize callback.
      scroller.scrollTop = 0;
      act(() => first.focus());
      fireEvent.scroll(scroller);
      act(resize);
      expect(first).toHaveFocus();
      expect(scroller.scrollTop).toBe(0);
      expect(useTranscriptStore.getState().autoScroll).toBe(false);
      act(() => useTranscriptStore.getState().appendSegment(line("c", 16000)));
      expect(scroller.scrollTop).toBe(0);
      fireEvent.click(screen.getByRole("button", { name: "Scroll to latest" }));
      expect(scroller.scrollTop).toBe(940);
      expect(useTranscriptStore.getState().autoScroll).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps following when the pointer focuses a bookmark", () => {
    useTranscriptStore.setState({ autoScroll: true });
    render(<TranscriptPanel />);
    const button = screen.getAllByRole("button", { name: /^Bookmark this line/ })[0];
    const matches = button.matches.bind(button);
    vi.spyOn(button, "matches").mockImplementation((selector) => selector !== ":focus-visible" && matches(selector));
    act(() => button.focus());
    expect(button).toHaveFocus();
    expect(useTranscriptStore.getState().autoScroll).toBe(true);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("protects keyboard reading when the focus selector is unsupported", () => {
    useTranscriptStore.setState({ autoScroll: true });
    render(<TranscriptPanel />);
    const button = screen.getAllByRole("button", { name: /^Bookmark this line/ })[0];
    const matches = button.matches.bind(button);
    vi.spyOn(button, "matches").mockImplementation((selector) => {
      if (selector === ":focus-visible") throw new DOMException("Unsupported selector", "SyntaxError");
      return matches(selector);
    });
    act(() => button.focus());
    expect(button).toHaveFocus();
    expect(useTranscriptStore.getState().autoScroll).toBe(false);
    expect(screen.getByRole("tooltip")).toBeVisible();
  });

  it("keeps one wheel listener per scroller across pauses and searches, releasing it on removal", () => {
    useTranscriptStore.setState({ autoScroll: true });
    const view = render(<TranscriptPanel />);
    const scroller = () => view.container.querySelector<HTMLElement>("[data-scroll-container]")!;
    const el = scroller();
    const add = vi.spyOn(el, "addEventListener");
    const remove = vi.spyOn(el, "removeEventListener");
    const up = { deltaY: -120, cancelable: true };
    const position = (node: HTMLElement) => {
      Object.defineProperties(node, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
      node.scrollTop = 600;
    };
    position(el);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(useTranscriptStore.getState().autoScroll).toBe(false);
    expect(fireEvent.wheel(el, up)).toBe(true);
    expect(el.scrollTop).toBe(600);
    act(() => useTranscriptStore.setState({ selectedSegmentIds: [], autoScroll: true, searchQuery: "Line" }));
    el.scrollTop = 200;
    expect(fireEvent.wheel(el, up)).toBe(true);
    expect(el.scrollTop).toBe(200);
    act(() => useTranscriptStore.getState().setSearchQuery(""));
    expect(scroller()).toBe(el);
    expect(el.scrollTop).toBe(600);
    expect(add.mock.calls.filter(([name]) => name === "wheel")).toHaveLength(0);
    expect(remove.mock.calls.filter(([name]) => name === "wheel")).toHaveLength(0);

    act(() => useTranscriptStore.setState({ segments: [] }));
    expect(remove.mock.calls.filter(([name]) => name === "wheel")).toHaveLength(1);
    expect(fireEvent.wheel(el, up)).toBe(true);
    act(() => useTranscriptStore.setState({ segments: [line("c", 10000)] }));
    const next = scroller();
    expect(next).not.toBe(el);
    position(next);
    expect(fireEvent.wheel(next, up)).toBe(false);
    expect(next.scrollTop).toBe(480);
    act(() => useTranscriptStore.getState().setAutoScroll(true));
    view.unmount();
    expect(fireEvent.wheel(next, up)).toBe(true);
    expect(useTranscriptStore.getState().autoScroll).toBe(true);
  });

  it("hands the second upward step back to the browser even before React commits the pause", () => {
    useTranscriptStore.setState({ autoScroll: true });
    const { container } = render(<TranscriptPanel />);
    const el = container.querySelector<HTMLElement>("[data-scroll-container]")!;
    Object.defineProperties(el, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
    el.scrollTop = 600;
    const wheel = () => el.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, cancelable: true }));
    act(() => {
      expect(wheel()).toBe(false);
      expect(wheel()).toBe(true);
    });
    expect(el.scrollTop).toBe(480);
    expect(useTranscriptStore.getState().autoScroll).toBe(false);
  });

  it("releases the blocking wheel listener while reading or searching in Chromium and resumes it once", () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 Chrome/149.0 Safari/537.36 Edg/149.0");
    try {
      const { container, unmount } = render(<TranscriptPanel />);
      const el = container.querySelector<HTMLElement>("[data-scroll-container]")!;
      Object.defineProperties(el, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
      const add = vi.spyOn(el, "addEventListener");
      const remove = vi.spyOn(el, "removeEventListener");
      const up = { deltaY: -120, cancelable: true };
      el.scrollTop = 600;
      expect(fireEvent.wheel(el, up)).toBe(true);
      act(() => useTranscriptStore.getState().setAutoScroll(true));
      expect(fireEvent.wheel(el, up)).toBe(false);
      expect(el.scrollTop).toBe(480);
      expect(remove.mock.calls.filter(([name]) => name === "wheel")).toHaveLength(1);
      expect(fireEvent.wheel(el, up)).toBe(true);
      act(() => useTranscriptStore.getState().setAutoScroll(true));
      act(() => useTranscriptStore.getState().setSearchQuery("Line"));
      expect(remove.mock.calls.filter(([name]) => name === "wheel")).toHaveLength(2);
      el.scrollTop = 200;
      expect(fireEvent.wheel(el, up)).toBe(true);
      act(() => useTranscriptStore.getState().setSearchQuery(""));
      const listeners = add.mock.calls.filter(([name]) => name === "wheel");
      expect(listeners).toHaveLength(3);
      unmount();
      expect(remove.mock.calls.filter(([name]) => name === "wheel").map(([, fn]) => fn))
        .toEqual(listeners.map(([, fn]) => fn));
    } finally {
      ua.mockRestore();
    }
  });

  it("keeps an upward wheel step even if a follow update was queued in the same frame", () => {
    const watched = watchResizes();
    try {
      useTranscriptStore.setState({ autoScroll: true });
      const view = render(<TranscriptPanel />);
      const el = view.container.querySelector<HTMLElement>("[data-scroll-container]")!;
      let height = 900;
      Object.defineProperties(el, {
        scrollHeight: { get: () => height },
        clientHeight: { value: 300 },
      });
      const resize = watched.get(el)!;
      act(resize);
      expect(el.scrollTop).toBe(600);
      const up = { deltaY: -120, cancelable: true };
      for (const native of [{ ctrlKey: true }, { shiftKey: true }, { deltaMode: 1 }, { deltaX: 200 }, { cancelable: false }]) {
        expect(fireEvent.wheel(el, { ...up, ...native })).toBe(true);
        expect(el.scrollTop).toBe(600);
      }
      height += 60;
      expect(fireEvent.wheel(el, up)).toBe(false);
      act(resize);
      expect(useTranscriptStore.getState().autoScroll).toBe(false);
      expect(el.scrollTop).toBe(480);
      expect(fireEvent.wheel(el, up)).toBe(true); // The browser owns the rest of the gesture.
      expect(el.scrollTop).toBe(480);
      el.scrollTop = 660;
      fireEvent.scroll(el);
      expect(useTranscriptStore.getState().autoScroll).toBe(true);
      expect(fireEvent.wheel(el, { ...up, deltaY: 120 })).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("follows a late translation and a resized panel, but stays put while reading older lines", () => {
    const watched = watchResizes();
    try {
      useTranscriptStore.setState({ autoScroll: true });
      const view = render(<TranscriptPanel />);
      const scroller = view.container.querySelector<HTMLElement>("[data-scroll-container]")!;
      let height = 1000;
      let viewport = 300;
      Object.defineProperties(scroller, {
        scrollHeight: { get: () => height },
        clientHeight: { get: () => viewport },
      });
      const resize = watched.get(scroller);
      const content = [...watched.keys()].find((el) => el !== scroller && el.contains(screen.getByText("Line b")));
      expect(resize).toBeDefined();
      expect(content).toBeDefined();
      act(() => resize!());
      expect(scroller.scrollTop).toBe(700);
      act(() => useTranslationStore.getState().addTranslation({ segment_id: "b", translated_text: "晚到的翻譯" } as TranslationResult));
      height += 80;
      act(() => watched.get(content!)!());
      expect(scroller.scrollTop).toBe(780);
      viewport = 210;
      // A resize may arrive between the last scroll write and its scroll event.
      fireEvent.scroll(scroller);
      expect(useTranscriptStore.getState().autoScroll).toBe(true);
      act(() => resize!());
      expect(scroller.scrollTop).toBe(870);
      // The browser clamped scrollTop when the lines rewrapped. Another line arrived
      // before either resize notification and before the queued scroll event.
      scroller.scrollTop = 510;
      height = 785;
      fireEvent.scroll(scroller);
      expect(useTranscriptStore.getState().autoScroll).toBe(true);
      act(() => resize!());
      expect(scroller.scrollTop).toBe(575);
      height = 1080;
      act(() => resize!());
      scroller.scrollTop = 220;
      fireEvent.scroll(scroller);
      expect(useTranscriptStore.getState().autoScroll).toBe(false);
      expect(watched.has(scroller)).toBe(false);
      height += 100;
      act(() => resize!()); // A delayed observer notification after pause is harmless.
      expect(scroller.scrollTop).toBe(220);
      fireEvent.click(screen.getByRole("button", { name: "Scroll to latest" }));
      expect(scroller.scrollTop).toBe(970);
      expect(watched.has(scroller)).toBe(true);
      view.unmount();
      expect(watched.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("restores readable text immediately on clearing a search and flashing a citation", () => {
  const style = document.createElement("style");
  style.textContent = indexCss;
  document.head.append(style);
  try {
    const { container } = render(<TranscriptPanel />);
    const input = screen.getByRole("textbox");
    const first = container.querySelector<HTMLElement>('[data-segment-id="a"]')!;
    const bookmark = screen.getAllByRole("button", { name: /Bookmark this line/ })[0];
    fireEvent.change(input, { target: { value: "Line b" } });
    expect(first).not.toBeVisible();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(first).toBeVisible();
    expect(getComputedStyle(first).animation).not.toContain("ui-fade-in");
    first.classList.add("transcript-line-flash");
    expect(getComputedStyle(first).animation).not.toContain("ui-fade-in");
    expect(getComputedStyle(first).animation).toContain("transcript-line-flash");
    expect(screen.getAllByRole("button", { name: /Bookmark this line/ })[0]).toBe(bookmark);
  } finally {
    style.remove();
  }
});
