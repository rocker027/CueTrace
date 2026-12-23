import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";

const ipc = vi.hoisted(() => ({
  getTranscriptEditStatus: vi.fn(),
  reindexMeetingTranscript: vi.fn(),
  restoreTranscriptEdits: vi.fn(),
  setTranscriptLineEdits: vi.fn(),
}));
vi.mock("../lib/ipc", () => ipc);
vi.mock("../stores/toastStore", () => ({ showToast: vi.fn() }));

import { REINDEX_AFTER_MS, applyChanges, changesForText, countEdits, useTranscriptEditing } from "./useTranscriptEditing";
import { mergeConsecutiveSegments, type MergedSegment } from "../lib/mergeSegments";
import { showToast } from "../stores/toastStore";
import type { TranscriptEditStatus, TranscriptSegment } from "../lib/types";

const seg = (id: string, text: string, ts: number, extra: Partial<TranscriptSegment> = {}): TranscriptSegment => ({
  id,
  text,
  speaker: "Them",
  speaker_id: "them",
  timestamp_ms: ts,
  is_final: true,
  confidence: 1,
  ...extra,
});

const status = (over: Partial<TranscriptEditStatus> = {}): TranscriptEditStatus => ({ active_version_id: "v1", edited_count: 0, hidden_count: 0, changed_at: null, summary_at: null, summary_stale: false, ...over });

function setup(initial: TranscriptSegment[], enabled = true) {
  return renderHook(() => {
    const [transcript, setTranscript] = useState(initial);
    const editing = useTranscriptEditing({ meetingId: "m1", transcript, setTranscript, enabled, active: true });
    const rows = mergeConsecutiveSegments(transcript);
    return { transcript, editing, rows };
  });
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  ipc.getTranscriptEditStatus.mockResolvedValue(status());
  ipc.setTranscriptLineEdits.mockImplementation(async () => status({ edited_count: 1, summary_stale: true }));
  ipc.reindexMeetingTranscript.mockResolvedValue(undefined);
  ipc.restoreTranscriptEdits.mockResolvedValue(status());
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const LINES = [seg("a", "teh plan", 0), seg("b", "is set", 10_000), seg("c", "see you", 20_000)];
const rowOf = (rows: MergedSegment[], id: string) => rows.find((r) => r.originalIds.includes(id))!;

describe("editing a saved transcript", () => {
  it("shows an edit at once and saves it beside the original, which is never touched", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "the plan"));
    expect(result.current.transcript[0]).toMatchObject({ text: "teh plan", edited_text: "the plan" });
    await flush();
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledWith("m1", [{ segment_id: "a", edit: { edited_text: "the plan", hidden: false, edited_speaker: null } }]);
    expect(result.current.rows[0].text).toBe("the plan");
    expect(result.current.rows[0].originalText).toBe("teh plan");
    expect(result.current.editing.counts).toEqual({ edited: 1, removed: 0 });
    expect(result.current.editing.status?.summary_stale).toBe(true);
  });

  it("takes the change back and says so when it cannot be saved", async () => {
    ipc.setTranscriptLineEdits.mockRejectedValueOnce(new Error("disk full"));
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "the plan"));
    await flush();
    expect(result.current.transcript[0].edited_text ?? null).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("Couldn't save"), "error");
    expect(result.current.editing.canUndo).toBe(false);
  });

  it("does nothing when the text did not change, and puts the original back when it is typed again", async () => {
    const { result } = setup([seg("a", "teh plan", 0, { edited_text: "the plan" })]);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "the plan"));
    await flush();
    expect(ipc.setTranscriptLineEdits).not.toHaveBeenCalled();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "teh plan"));
    await flush();
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledWith("m1", [{ segment_id: "a", edit: null }]);
    expect(result.current.transcript[0].edited_text ?? null).toBeNull();
  });

  it("writes a row made of several lines into the first and empties the others", () => {
    const rows = mergeConsecutiveSegments([seg("a", "so", 0), seg("b", "we ship", 1_000)]);
    expect(changesForText(rows[0], [seg("a", "so", 0), seg("b", "we ship", 1_000)], "so we ship Friday")).toEqual([
      { segment_id: "a", edit: { edited_text: "so we ship Friday", hidden: false, edited_speaker: null } },
      { segment_id: "b", edit: { edited_text: "", hidden: false, edited_speaker: null } },
    ]);
  });

  it("a line saved empty is a line taken out", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "b"), "   "));
    await flush();
    expect(result.current.transcript[1].hidden).toBe(true);
    expect(rowOf(result.current.rows, "b").removed).toBe(true);
  });
});

describe("hiding and restoring lines", () => {
  it("collapses a hidden line, and Restore on that line brings it back", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(rowOf(result.current.rows, "b")));
    await flush();
    expect(ipc.setTranscriptLineEdits).toHaveBeenLastCalledWith("m1", [{ segment_id: "b", edit: { edited_text: null, hidden: true, edited_speaker: null } }]);
    expect(rowOf(result.current.rows, "b").removed).toBe(true);
    expect(result.current.editing.counts).toEqual({ edited: 0, removed: 1 });

    act(() => result.current.editing.rowEditing!.onRestore(rowOf(result.current.rows, "b")));
    await flush();
    expect(ipc.setTranscriptLineEdits).toHaveBeenLastCalledWith("m1", [{ segment_id: "b", edit: null }]);
    expect(rowOf(result.current.rows, "b").removed).toBe(false);
    expect(result.current.editing.counts).toEqual({ edited: 0, removed: 0 });
  });

  it("restore all puts every original back and forgets the undo history", async () => {
    const { result } = setup([seg("a", "teh plan", 0, { edited_text: "the plan" }), seg("b", "is set", 10_000, { hidden: true }), seg("c", "see you", 20_000)]);
    await flush();
    await act(async () => {
      await result.current.editing.restoreAll();
    });
    expect(ipc.restoreTranscriptEdits).toHaveBeenCalledWith("m1");
    expect(result.current.transcript.map((s) => [s.edited_text ?? null, !!s.hidden])).toEqual([[null, false], [null, false], [null, false]]);
    expect(result.current.editing.canUndo).toBe(false);
  });
});

describe("undo", () => {
  it("Undo takes back the last edit, then the one before it", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "the plan"));
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(rowOf(result.current.rows, "c")));
    await flush();
    expect(result.current.editing.canUndo).toBe(true);

    act(() => result.current.editing.undo());
    await flush();
    expect(result.current.transcript[2].hidden).toBe(false);
    expect(result.current.transcript[0].edited_text).toBe("the plan");
    act(() => result.current.editing.undo());
    await flush();
    expect(result.current.transcript[0].edited_text ?? null).toBeNull();
    expect(result.current.editing.canUndo).toBe(false);
    // the undo itself is saved the same way
    expect(ipc.setTranscriptLineEdits).toHaveBeenLastCalledWith("m1", [{ segment_id: "a", edit: null }]);
  });

  it("Ctrl+Z undoes outside a text box, and leaves the keys of a text box to the box", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(rowOf(result.current.rows, "b")));
    await flush();
    const box = document.createElement("textarea");
    document.body.appendChild(box);
    act(() => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    await flush();
    expect(result.current.transcript[1].hidden).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    await flush();
    expect(result.current.transcript[1].hidden).toBe(false);
    box.remove();
  });

  it("does nothing on Ctrl+Z when there is nothing to undo", async () => {
    const { result } = setup(LINES);
    await flush();
    const event = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(ipc.setTranscriptLineEdits).not.toHaveBeenCalled();
    expect(result.current.editing.canUndo).toBe(false);
  });
});

describe("search and the AI read the transcript again once the user stops", () => {
  it("asks once, a little after the last edit, not after each one", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onSave(rowOf(result.current.rows, "a"), "the plan"));
    await flush();
    act(() => vi.advanceTimersByTime(REINDEX_AFTER_MS - 500));
    act(() => result.current.editing.rowEditing!.onHide(rowOf(result.current.rows, "c")));
    await flush();
    act(() => vi.advanceTimersByTime(REINDEX_AFTER_MS - 500));
    expect(ipc.reindexMeetingTranscript).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(600));
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledTimes(1);
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledWith("m1");
  });

  it("asks at once when the meeting is closed with an edit still waiting", async () => {
    const { result, unmount } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(rowOf(result.current.rows, "c")));
    await flush();
    expect(ipc.reindexMeetingTranscript).not.toHaveBeenCalled();
    unmount();
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledWith("m1");
  });
});

describe("where editing is not offered", () => {
  it("a live or demo meeting has no editing and does not ask the file about edits", async () => {
    const { result } = setup(LINES, false);
    await flush();
    expect(result.current.editing.rowEditing).toBeUndefined();
    expect(ipc.getTranscriptEditStatus).not.toHaveBeenCalled();
  });
});

describe("the helpers", () => {
  it("count edited and removed lines among the final ones only", () => {
    expect(countEdits([seg("a", "x", 0, { edited_text: "y" }), seg("b", "x", 1, { hidden: true }), seg("c", "x", 2, { is_final: false, edited_text: "z" }), seg("d", "x", 3)])).toEqual({ edited: 1, removed: 1 });
  });

  it("apply a change to the lines it names and no others", () => {
    const next = applyChanges(LINES, [{ segment_id: "b", edit: { edited_text: "now", hidden: false, edited_speaker: null } }]);
    expect(next[1].edited_text).toBe("now");
    expect(next[0]).toBe(LINES[0]);
  });
});

function holdResponse() {
  let resolve!: (s: TranscriptEditStatus) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<TranscriptEditStatus>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return {
    promise,
    answer: async (success: boolean, next = status()) => {
      await act(async () => {
        if (success) resolve(next);
        else reject(new Error("storage unavailable"));
      });
    },
  };
}

describe("overlapping transcript edits", () => {
  it.each([
    [true, true, "Second", "First"],
    [true, false, "First", "teh plan"],
    [false, true, "Second", "teh plan"],
    [false, false, "teh plan", null],
  ] as const)("keeps the last successful edit and undo target (first %s, second %s)", async (a, b, text, undoTo) => {
    const first = holdResponse(), second = holdResponse();
    ipc.setTranscriptLineEdits.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = setup(LINES);
    await flush();
    const save = (value: string) => act(() => result.current.editing.rowEditing!.onSave(result.current.rows[0], value));
    save("First");
    save("Second");
    expect(result.current.rows[0].text).toBe("Second");
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledTimes(1);
    await first.answer(a);
    expect(result.current.rows[0].text).toBe("Second");
    expect(result.current.editing.canUndo).toBe(false);
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledTimes(2);
    await second.answer(b);
    expect(result.current.rows[0].text).toBe(text);
    expect(result.current.editing.canUndo).toBe(undoTo !== null);
    expect(showToast).toHaveBeenCalledTimes(Number(!a) + Number(!b));
    if (undoTo) {
      act(() => result.current.editing.undo());
      await flush();
      expect(result.current.rows[0].text).toBe(undoTo);
    }
  });

  it("leaves a failed undo available to retry", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[0]));
    await flush();
    ipc.setTranscriptLineEdits.mockRejectedValueOnce(new Error("storage unavailable"));
    act(() => result.current.editing.undo());
    await flush();
    expect(result.current.rows[0].removed).toBe(true);
    expect(result.current.editing.canUndo).toBe(true);
    act(() => result.current.editing.undo());
    await flush();
    expect(result.current.rows[0].removed).toBe(false);
    expect(result.current.editing.canUndo).toBe(false);
  });

  it("does not replace a successful write's status with a stale initial read", async () => {
    const query = holdResponse();
    ipc.getTranscriptEditStatus.mockReturnValueOnce(query.promise);
    const { result } = setup(LINES);
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[0]));
    await flush();
    expect(result.current.editing.status?.summary_stale).toBe(true);
    await query.answer(true, status({ summary_stale: false }));
    expect(result.current.editing.status?.summary_stale).toBe(true);
  });

  it.each([false, true])("rebases a later edit when Restore all finishes (success %s)", async (ok) => {
    const restore = holdResponse();
    ipc.restoreTranscriptEdits.mockReturnValueOnce(restore.promise);
    const { result } = setup([{ ...LINES[0], edited_text: "Changed" }, ...LINES.slice(1)]);
    await flush();
    act(() => { void result.current.editing.restoreAll(); });
    act(() => result.current.editing.rowEditing!.onSave(result.current.rows[1], "Another line"));
    expect(result.current.rows[1].text).toBe("Another line");
    expect(ipc.setTranscriptLineEdits).not.toHaveBeenCalled();
    await restore.answer(ok);
    expect(result.current.rows[0].text).toBe(ok ? "teh plan" : "Changed");
    expect(result.current.rows[1].text).toBe("Another line");
    act(() => result.current.editing.undo());
    await flush();
    expect(result.current.rows[1].text).toBe(LINES[1].text);
  });

  it("leaves original view when there is no longer a switch to exit it", async () => {
    const { result } = setup([{ ...LINES[0], edited_text: "Changed" }]);
    await flush();
    act(() => result.current.editing.setShowOriginal(true));
    expect(result.current.editing.rowEditing?.showOriginal).toBe(true);
    await act(() => result.current.editing.restoreAll());
    expect(result.current.editing.rowEditing?.showOriginal).toBe(false);
    expect(result.current.editing.counts.edited).toBe(0);
  });
});

describe("transcript edit lifetime", () => {
  it("does not let Undo or Restore all overtake an outstanding save", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[0]));
    await flush();
    const later = holdResponse();
    ipc.setTranscriptLineEdits.mockReturnValueOnce(later.promise);
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[1]));
    const whileSaving = result.current.editing.canUndo;
    act(() => result.current.editing.undo());
    act(() => { void result.current.editing.restoreAll(); });
    await later.answer(true);
    expect(whileSaving).toBe(false);
    expect(ipc.restoreTranscriptEdits).not.toHaveBeenCalled();
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledTimes(2);
    expect(result.current.editing.canUndo).toBe(true);
    expect(result.current.editing.counts.removed).toBe(2);
  });

  it("refreshes the original meeting exactly once if writes finish after leaving it", async () => {
    const later = holdResponse();
    ipc.setTranscriptLineEdits.mockReturnValueOnce(later.promise);
    const { result, unmount } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[0]));
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[1]));
    unmount();
    await later.answer(true);
    expect(ipc.setTranscriptLineEdits).toHaveBeenCalledTimes(2);
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledExactlyOnceWith("m1");
    act(() => vi.advanceTimersByTime(REINDEX_AFTER_MS * 2));
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledTimes(1);
  });

  it("separates history, status and indexing across meeting changes", async () => {
    const later = holdResponse();
    ipc.setTranscriptLineEdits.mockReturnValueOnce(later.promise);
    const setTranscript = vi.fn();
    const { result, rerender } = renderHook(({ id }) =>
      useTranscriptEditing({ meetingId: id, transcript: LINES, enabled: true, active: true, setTranscript }),
      { initialProps: { id: "m1" } });
    await flush();
    act(() => result.current.rowEditing!.onHide(mergeConsecutiveSegments(LINES)[0]));
    rerender({ id: "m2" });
    await flush();
    await later.answer(true, status({ hidden_count: 1 }));
    expect(result.current.status?.hidden_count).toBe(0);
    expect(result.current.canUndo).toBe(false);
    act(() => vi.advanceTimersByTime(REINDEX_AFTER_MS * 2));
    expect(ipc.reindexMeetingTranscript).toHaveBeenCalledExactlyOnceWith("m1");
  });

  it("clears the prior version's undo targets when refreshing after a switch", async () => {
    const { result } = setup(LINES);
    await flush();
    act(() => result.current.editing.rowEditing!.onHide(result.current.rows[0]));
    await flush();
    expect(result.current.editing.canUndo).toBe(true);
    ipc.getTranscriptEditStatus.mockResolvedValueOnce(status({ active_version_id: "v2" }));
    await act(async () => { await result.current.editing.refreshStatus(); });
    expect(result.current.editing.canUndo).toBe(false);
  });
});
