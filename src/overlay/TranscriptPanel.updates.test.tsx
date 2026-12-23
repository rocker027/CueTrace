import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioLevelEvent, Meeting, TranscriptSegment, TranslationResult } from "../lib/types";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useTranslationStore } from "../stores/translationStore";
import { useConfigStore } from "../stores/configStore";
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
});
