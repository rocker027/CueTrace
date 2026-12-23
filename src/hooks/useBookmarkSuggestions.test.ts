import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as events from "../lib/events";
import * as ipc from "../lib/ipc";
import type { Meeting, StreamEndEvent, StreamTokenEvent } from "../lib/types";
import { useBookmarkSuggestions } from "./useBookmarkSuggestions";
import { useToastStore } from "../stores/toastStore";

const meeting: Meeting = {
  id: "sample", title: "Sample", start_time: new Date(0).toISOString(), end_time: new Date(3000).toISOString(),
  duration_seconds: 3, transcript: [], ai_interactions: [], summary: null, config_snapshot: null,
};

async function ready() {
  let token!: (event: StreamTokenEvent) => void;
  let end!: (event: StreamEndEvent) => void;
  vi.spyOn(events, "onStreamToken").mockImplementation(async fn => { token = fn; return () => {}; });
  vi.spyOn(events, "onStreamEnd").mockImplementation(async fn => { end = fn; return () => {}; });
  vi.spyOn(events, "onStreamError").mockResolvedValue(() => {});
  const generate = vi.spyOn(ipc, "generateAssist").mockImplementation(async (_mode, _question, options) => {
    const request_id = options!.requestId!;
    token({ token: JSON.stringify([{ note: "First", timestamp_ms: 1000 }, { note: "Second", timestamp_ms: 2000 }]), request_id });
    end({ request_id, total_tokens: 2, latency_ms: 1, cancelled: false });
  });
  const added = vi.fn();
  const { result, rerender } = renderHook((data: Meeting) => useBookmarkSuggestions(data, added), { initialProps: meeting });
  await act(() => result.current.suggest());
  expect(result.current.suggestions.map(s => s.note)).toEqual(["First", "Second"]);
  return { result, rerender, generate, added };
}

afterEach(() => {
  vi.restoreAllMocks();
  useToastStore.setState({ toasts: [] });
});

describe("saving suggested bookmarks", () => {
  it("keeps only the failed suggestions, reports the error and retries without another model call", async () => {
    const { result, generate, added } = await ready();
    const save = vi.spyOn(ipc, "addMeetingBookmark").mockImplementation(async raw => {
      if (JSON.parse(raw).note === "First") throw new Error("offline");
    });
    await act(async () => { await result.current.acceptAll(); });
    expect(added.mock.calls.map(([mark]) => mark.note)).toEqual(["Second"]);
    expect(result.current.suggestions.map(s => s.note)).toEqual(["First"]);
    expect(useToastStore.getState().toasts.map(t => t.type)).toEqual(["error"]);
    save.mockResolvedValue(undefined);
    await act(async () => { await result.current.acceptAll(); });
    expect(result.current.suggestions).toEqual([]);
    expect(save).toHaveBeenCalledTimes(3);
    expect(added.mock.calls.map(([mark]) => mark.note)).toEqual(["Second", "First"]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate, drop or dismiss another suggestion while the write is pending", async () => {
    const { result, added } = await ready();
    let finish!: () => void;
    const save = vi.spyOn(ipc, "addMeetingBookmark").mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    act(() => {
      void result.current.acceptSuggestion(0);
      void result.current.acceptAll();
      result.current.dismissSuggestion(0);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.suggestions).toHaveLength(2);
    await act(async () => finish());
    expect(added).toHaveBeenCalledTimes(1);
    expect(result.current.suggestions.map(s => s.note)).toEqual(["Second"]);
  });

  it("does not publish an old meeting's delayed completion or send its remaining rows", async () => {
    const { result, rerender, added } = await ready();
    let finish!: () => void;
    const save = vi.spyOn(ipc, "addMeetingBookmark").mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    act(() => { void result.current.acceptAll(); });
    rerender({ ...meeting, id: "another" });
    await act(async () => finish());
    expect(added).not.toHaveBeenCalled();
    expect(result.current.suggestions).toHaveLength(0);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
