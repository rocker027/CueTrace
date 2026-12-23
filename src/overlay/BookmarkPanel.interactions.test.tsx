import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jumpToTranscript, REVEAL_PANEL_EVENT } from "../live-notes/jump";
import type { Meeting, MeetingBookmark, TranscriptSegment } from "../lib/types";
import { useBookmarkStore } from "../stores/bookmarkStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useToastStore } from "../stores/toastStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { BookmarkPanel } from "./BookmarkPanel";
import { TranscriptPanel } from "./TranscriptPanel";

vi.mock("./NoTranscriptBanner", () => ({ NoTranscriptBanner: () => null }));
vi.mock("./SpeakerNamingBanner", () => ({ SpeakerNamingBanner: () => null }));
vi.mock("../hooks/useAudioLevel", () => ({ useAudioLevel: () => ({ micLevel: 0, systemLevel: 0 }) }));

const START = 1_700_000_000_000;
const line = (id: string, time: number): TranscriptSegment => ({
  id, timestamp_ms: START + time, text: id, speaker: "Them", speaker_id: "them", is_final: true, confidence: 1,
});
const early: MeetingBookmark = { id: "first", timestamp_ms: START + 1000, segment_id: "two", created_at: "", note: "Original" };
const key: MeetingBookmark = { id: "key", timestamp_ms: 12_000, created_at: "" };
const scroll = vi.fn();
const reveal = vi.fn();
const row = (text: string) => screen.getByText(text).closest("[data-segment-id]") as HTMLElement;
const tick = () => act(() => { vi.advanceTimersByTime(40); });
const scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
  window.addEventListener(REVEAL_PANEL_EVENT, reveal);
  useMeetingStore.setState({ meetingStartTime: START, isRecording: false, activeMeeting: { id: "one" } as Meeting });
  useTranscriptStore.setState({
    autoScroll: true, selectedSegmentIds: [], searchQuery: "",
    segments: [line("one", 0), line("two", 1000), line("three", 11000), line("four", 20000)],
  });
  useBookmarkStore.setState({ bookmarks: [key, early] });
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  cleanup();
  window.removeEventListener(REVEAL_PANEL_EVENT, reveal);
  if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("live bookmarks and notes", () => {
  it("orders mixed clocks by elapsed time and jumps from a hotkey bookmark with no segment id", () => {
    render(<><BookmarkPanel /><TranscriptPanel /></>);
    const jumps = screen.getAllByRole("button", { name: /Jump to line/ });
    expect(jumps.map((el) => el.textContent)).toEqual(["00:01", "00:12"]);
    expect(jumps[1]).toHaveAccessibleName(/00:12/);
    fireEvent.click(jumps[1]);
    tick();
    expect(reveal.mock.calls[0][0].detail.panel).toBe("transcript");
    expect(scroll.mock.contexts).toEqual([row("three")]);
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
    expect(useTranscriptStore.getState().autoScroll).toBe(false);
  });

  it("finds the second sentence in a merged row, preserves the pick and renews a repeated flash", () => {
    render(<><BookmarkPanel /><TranscriptPanel /></>);
    const merged = row("one two");
    fireEvent.click(within(merged).getByRole("checkbox"));
    fireEvent.click(screen.getByText("00:01"));
    tick();
    expect(scroll.mock.contexts).toEqual([merged]);
    expect(merged).toHaveClass("transcript-line-flash");
    act(() => { vi.advanceTimersByTime(700); });
    act(() => { jumpToTranscript(1000); });
    tick();
    act(() => { vi.advanceTimersByTime(650); });
    expect(merged).toHaveClass("transcript-line-flash");
    act(() => { vi.advanceTimersByTime(700); });
    expect(merged).not.toHaveClass("transcript-line-flash");
    expect(merged).toHaveClass("ring-1", "ring-primary/40");
    expect(within(merged).getByRole("checkbox")).toBeChecked();
    expect(useTranscriptStore.getState().selectedSegmentIds).toEqual(["one", "two"]);
  });

  it("shows a bookmark on a merged sentence and removes only that bookmark", () => {
    render(<TranscriptPanel />);
    const merged = row("one two");
    expect(within(merged).getByText("Original")).toBeVisible();
    fireEvent.click(within(merged).getByRole("button", { name: /Remove bookmark/ }));
    expect(useBookmarkStore.getState().bookmarks).toEqual([key]);
    expect(within(merged).queryByText("Original")).toBeNull();
  });

  it("only follows the latest request when the panel opens, including a draft without a pick control", () => {
    useTranscriptStore.setState((s) => ({ segments: [...s.segments, { ...line("draft", 25000), is_final: false }] }));
    jumpToTranscript(11000);
    jumpToTranscript(26000);
    render(<TranscriptPanel />);
    tick();
    expect(scroll.mock.contexts).toEqual([row("draft")]);
    expect(within(row("draft")).queryByRole("checkbox")).toBeNull();
  });

  it("preserves a matching filter and only clears one hiding the requested line", () => {
    useTranscriptStore.setState({ searchQuery: "three" });
    render(<><BookmarkPanel /><TranscriptPanel /></>);
    fireEvent.click(screen.getByText("00:12"));
    tick();
    expect(useTranscriptStore.getState().searchQuery).toBe("three");
    fireEvent.click(screen.getByText("00:01"));
    tick();
    expect(useTranscriptStore.getState().searchQuery).toBe("");
    expect(scroll.mock.contexts[scroll.mock.contexts.length - 1]).toBe(row("one two"));
  });

  it("does not follow a stale id to a different line or a different meeting", () => {
    useBookmarkStore.setState({ bookmarks: [{ ...early, segment_id: 'missing"]' }] });
    render(<><BookmarkPanel /><TranscriptPanel /></>);
    fireEvent.click(screen.getByText("00:01"));
    tick();
    expect(scroll).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts[0]?.message).toMatch(/not on screen/);
    expect(useTranscriptStore.getState().autoScroll).toBe(true);
    act(() => { jumpToTranscript(11000); });
    act(() => useMeetingStore.setState({ activeMeeting: { id: "new" } as Meeting }));
    tick();
    expect(scroll).not.toHaveBeenCalled();
  });

  it("keeps an unfinished bookmark note through boundary Enter and Escape", () => {
    render(<BookmarkPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Original/ }));
    const input = screen.getByRole("textbox", { name: /00:01/ });
    fireEvent.change(input, { target: { value: "決ㄧ" } });
    for (const key of ["Enter", "Escape"]) {
      expect(fireEvent.keyDown(input, { key, keyCode: 229 })).toBe(true);
      expect(input).toHaveValue("決ㄧ");
      expect(input).toHaveFocus();
    }
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByRole("button", { name: /Original/ })).toHaveFocus();
  });

  it("discards Escape edits, respects composition and restores focus only for a keyboard finish", () => {
    render(<BookmarkPanel />);
    const note = () => screen.getByRole("button", { name: /Original/ });
    fireEvent.click(note());
    const input = screen.getByRole("textbox", { name: /00:01/ });
    fireEvent.change(input, { target: { value: "unsaved" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(note()).toHaveFocus();
    fireEvent.click(note());
    const reopened = screen.getByRole("textbox");
    expect(reopened).toHaveValue("Original");
    fireEvent.change(reopened, { target: { value: "Saved" } });
    fireEvent.keyDown(reopened, { key: "Enter" });
    expect(screen.getByRole("button", { name: /Saved/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: /Add note/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "On blur" } });
    const remove = screen.getByRole("button", { name: /Remove bookmark.*00:12/ });
    act(() => remove.focus());
    expect(remove).toHaveFocus();
    expect(screen.getByRole("button", { name: /On blur/ })).toBeVisible();
    fireEvent.click(remove);
    expect(screen.getByRole("button", { name: /Saved/ })).toHaveFocus();
  });
});
