import { Profiler } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TranscriptView } from "./TranscriptView";
import { mergeConsecutiveSegments } from "../../lib/mergeSegments";
import { useAudioPlayerStore } from "../../stores/audioPlayerStore";
import { useToastStore } from "../../stores/toastStore";
import * as ipc from "../../lib/ipc";
import { mockBackend } from "../../workspace/testUtils";
import { MeetingDetails } from "./MeetingDetailsContainer";
import type { MeetingBookmark, TranscriptSegment } from "../../lib/types";
import type { TranscriptSearchState } from "../../hooks/useTranscriptSearch";

// ---------------------------------------------------------------------------
// Row render spy
//
// A React Profiler reports commits for a whole subtree, not per row. To count
// which rows actually re-rendered, the real memoised TranscriptRow is wrapped:
// the wrapper keeps the original memo comparison and calls the original render
// function, recording the segment id each time a row renders.
// ---------------------------------------------------------------------------

const rowRenderSpy = vi.hoisted(() => vi.fn<(segmentId: string) => void>());

vi.mock("./TranscriptRow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./TranscriptRow")>();
  const { memo } = await import("react");
  type Props = Parameters<typeof actual.TranscriptRow>[0];
  const memoized = actual.TranscriptRow as unknown as {
    type: (props: Props) => React.ReactNode;
    compare: ((a: Props, b: Props) => boolean) | null;
  };
  const Spied = memo((props: Props) => {
    rowRenderSpy(props.segment.id);
    return memoized.type(props);
  }, memoized.compare ?? undefined);
  return { ...actual, TranscriptRow: Spied };
});

// ---------------------------------------------------------------------------
// Layout stubs
//
// jsdom has no layout engine: every clientHeight/offsetHeight is 0, and there
// is no ResizeObserver. @tanstack/react-virtual reads the scroll element's
// viewport from clientWidth/clientHeight and measures rows via offsetHeight
// (no ResizeObserver -> it measures once on mount). We give every element a
// 600 px tall viewport and every transcript row a height of 48 px, so the
// virtualizer computes a real window instead of mounting everything.
// ---------------------------------------------------------------------------

const VIEWPORT_HEIGHT = 600;
const ROW_HEIGHT = 48;

const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => VIEWPORT_HEIGHT,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === "transcript-row" ? ROW_HEIGHT : VIEWPORT_HEIGHT;
    },
  });
  useAudioPlayerStore.setState({ activeSegmentId: null, isPlaying: false });
});

afterEach(() => {
  // clientHeight/clientWidth live on Element.prototype; deleting the shadow restores them.
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  if (originalOffsetHeight) {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffsetHeight);
  }
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SEGMENT_COUNT = 605;
const MEETING_START = 1_700_000_000_000;

// Alternating speakers so no two consecutive segments merge: 605 raw -> 605 merged.
function makeSegments(count: number): TranscriptSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `seg-${i}`,
    text: `Segment number ${i} with some words in it.`,
    speaker: i % 2 === 0 ? "User" : "Them",
    timestamp_ms: MEETING_START + i * 5000,
    is_final: true,
    confidence: 1,
  }));
}

const search: TranscriptSearchState = {
  query: "",
  setQuery: () => {},
  isOpen: false,
  open: () => {},
  close: () => {},
  matches: [],
  currentMatchIndex: 0,
  nextMatch: () => {},
  prevMatch: () => {},
  totalMatches: 0,
};

const segments = makeSegments(SEGMENT_COUNT);
const mergedSegments = mergeConsecutiveSegments(segments);

describe("navigation along the saved transcript", () => {
  it("clicks without a prior hover, maps merged ids, and moves across individual timestamps", () => {
    const list = makeSegments(4);
    list[1] = { ...list[1], speaker: "User", timestamp_ms: MEETING_START + 1500 };
    const rows = mergeConsecutiveSegments(list);
    expect(rows).toHaveLength(3);
    render(<TranscriptView segments={list} mergedSegments={rows} search={search} meetingStartTime={MEETING_START} />);
    const timeline = screen.getByRole("slider", { name: /Transcript timeline/ });
    vi.spyOn(timeline, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 150, 24));
    fireEvent.click(timeline, { clientX: 25 });
    expect(timeline).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getAllByTestId("transcript-row")[0]).toHaveAttribute("data-selected", "true");
    fireEvent.keyDown(timeline, { key: "ArrowRight" });
    expect(screen.getAllByTestId("transcript-row")[1]).toHaveAttribute("data-selected", "true");
    expect(timeline.getAttribute("aria-valuetext")).toContain("0:10");
    fireEvent.keyDown(timeline, { key: "End" });
    expect(timeline).toHaveAttribute("aria-valuenow", "3");
    expect(screen.getAllByTestId("transcript-row")[2]).toHaveAttribute("data-selected", "true");
    fireEvent.keyDown(timeline, { key: "Home" });
    expect(timeline).toHaveAttribute("aria-valuenow", "0");
  });

  it("does not reveal hidden or replaced words in the timeline preview", () => {
    const list = makeSegments(3);
    list[0].hidden = true;
    list[1].edited_text = "Corrected phrase";
    render(<TranscriptView segments={list} mergedSegments={mergeConsecutiveSegments(list)} search={search} />);
    const timeline = screen.getByRole("slider");
    vi.spyOn(timeline, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 24));
    fireEvent.mouseMove(timeline, { clientX: 0 });
    expect(screen.getByRole("tooltip")).not.toHaveTextContent(list[0].text);
    fireEvent.mouseMove(timeline, { clientX: 100 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Corrected phrase");
    expect(screen.getByRole("tooltip")).not.toHaveTextContent(list[1].text);
  });
});

describe("the transcript context menu", () => {
  function openRowMenu() {
    const list = makeSegments(1);
    const changed = vi.fn();
    let current: MeetingBookmark[] = [{ id: "mark", segment_id: list[0].id, timestamp_ms: 0, created_at: "2020-01-01T00:00:00Z", note: "Initial" }];
    render(<TranscriptView
      segments={list}
      mergedSegments={mergeConsecutiveSegments(list)}
      search={search}
      meetingId="sample"
      bookmarks={current}
      onBookmarksChanged={(apply) => {
        current = apply(current);
        changed(current);
      }}
    />);
    const row = screen.getByTestId("transcript-row");
    fireEvent.contextMenu(row, { clientX: 10, clientY: 100 });
    return { row, changed };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    useToastStore.setState({ toasts: [] });
  });

  it("offers all three actions to the keyboard and returns to the row on dismissal", async () => {
    const user = userEvent.setup();
    const { row } = openRowMenu();
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Remove Bookmark", "Add Note", "Copy Text"]);
    expect(items[0]).toHaveFocus();
    await user.keyboard("{End}");
    expect(items[2]).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(row).toHaveFocus();
  });

  it("reports a clipboard error instead of claiming success", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    openRowMenu();
    await user.keyboard("{End}{Enter}");
    expect(write).toHaveBeenCalledWith("Segment number 0 with some words in it.");
    await waitFor(() => expect(useToastStore.getState().toasts.map((toast) => toast.type)).toEqual(["error"]));
  });

  it("keeps a note when saving fails, skips composing shortcuts, and saves it on retry", async () => {
    const user = userEvent.setup();
    const update = vi.spyOn(ipc, "updateMeetingBookmark").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const { row, changed } = openRowMenu();
    await user.keyboard("{ArrowDown}{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Bookmark Note" });
    const field = within(dialog).getByRole("textbox", { name: "Bookmark Note" });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "Draft");
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, isComposing: true });
    expect(update).not.toHaveBeenCalled();
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Failed to save note"));
    expect(field).toHaveValue("Draft");
    expect(changed).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith("mark", "Draft");
    expect(changed).toHaveBeenCalledWith([expect.objectContaining({ id: "mark", note: "Draft" })]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row).toHaveFocus();
  });
});

describe("bookmarks shared by the transcript and the bookmarks tab", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([false, true])("shows and acts on the same bookmark within a merged row (first also marked: %s)", async (first) => {
    const list = makeSegments(3);
    list[1] = { ...list[1], speaker: "User", timestamp_ms: MEETING_START + 1500 };
    const rows = mergeConsecutiveSegments(list);
    expect(rows[0].originalIds).toEqual(["seg-0", "seg-1"]);
    const bookmarks = [list[2], list[1], ...(first ? [list[0]] : [])].map(seg => ({
      id: "mark-" + seg.id, segment_id: seg.id, note: "Note " + seg.id,
      timestamp_ms: seg.timestamp_ms, created_at: new Date(seg.timestamp_ms).toISOString(),
    }));
    const del = vi.spyOn(ipc, "deleteMeetingBookmark").mockResolvedValue(undefined);
    const add = vi.spyOn(ipc, "addMeetingBookmark").mockResolvedValue(undefined);
    const changed = vi.fn();
    render(<TranscriptView segments={list} mergedSegments={rows} search={search} meetingId="ref"
      bookmarks={bookmarks} onBookmarksChanged={update => changed(update(bookmarks))} />);
    const target = first ? "seg-0" : "seg-1";
    const row = screen.getAllByTestId("transcript-row")[0];
    expect(within(row).getByText("Note " + target)).toBeVisible();
    fireEvent.contextMenu(row, { clientX: 10, clientY: 100 });
    expect(screen.getByRole("menuitem", { name: "Remove Bookmark" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(row).getByRole("button", { name: "Remove bookmark" }));
    expect(del).toHaveBeenCalledExactlyOnceWith("mark-" + target);
    expect(add).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledExactlyOnceWith(bookmarks.filter(b => b.segment_id !== target));
  });

  it.each([
    ["remove B", 1, true, ["Revised"]],
    ["remove B", 1, false, ["Revised"]],
    ["add C", 2, true, ["Revised", "Second", "No note. Click to add"]],
    ["add C", 2, false, ["Revised", "Second", "No note. Click to add"]],
    ["remove A", 0, false, ["Second"]],
  ] as const)("combines a note edit and %s (line %i, edit finishes first: %s)", async (_, line, first, expected) => {
    const user = userEvent.setup();
    const list = makeSegments(3);
    const marks = list.slice(0, 2).map((seg, i) => ({
      id: "mark" + i, segment_id: seg.id, note: i === 0 ? "Original" : "Second",
      timestamp_ms: seg.timestamp_ms, created_at: new Date(seg.timestamp_ms).toISOString(),
    }));
    mockBackend({
      get_meeting: JSON.stringify({
        id: "sample", title: "Sample", start_time: new Date(MEETING_START).toISOString(),
        end_time: new Date(MEETING_START + 60000).toISOString(), duration_seconds: 60,
        transcript: list, bookmarks: marks, ai_interactions: [], summary: null, config_snapshot: null,
      }),
      get_recording_info: null, get_transcript_edit_status: null, list_meeting_chat: [],
    });
    let edited!: () => void;
    let toggled!: () => void;
    const edit = vi.spyOn(ipc, "updateMeetingBookmark")
      .mockImplementation(() => new Promise<void>(resolve => { edited = resolve; }));
    const toggle = vi.spyOn(ipc, line === 2 ? "addMeetingBookmark" : "deleteMeetingBookmark")
      .mockImplementation(() => new Promise<void>(resolve => { toggled = resolve; }));
    render(<MeetingDetails meetingId="sample" onBack={() => {}} />);
    await user.click(await screen.findByRole("tab", { name: /^Bookmarks/ }));
    await user.click(screen.getByRole("button", { name: "Original" }));
    const input = screen.getByRole("textbox", { name: "Edit note" });
    await user.clear(input);
    await user.type(input, "Revised{Enter}");
    expect(edit).toHaveBeenCalledWith("mark0", "Revised");
    await user.click(screen.getByRole("tab", { name: /^Transcript/ }));
    const row = screen.getAllByTestId("transcript-row")[line];
    const action = within(row).getByRole("button", { name: line === 2 ? "Bookmark this line" : "Remove bookmark" });
    await user.click(action);
    if (line === 2) await user.click(action);
    expect(toggle).toHaveBeenCalledTimes(1);
    await act(async () => (first ? edited : toggled)());
    await act(async () => (first ? toggled : edited)());
    await user.click(screen.getByRole("tab", { name: /^Bookmarks/ }));
    const panel = screen.getByRole("tabpanel");
    expect(Array.from(panel.querySelectorAll("[data-note]"), el => el.textContent)).toEqual(expected);
  });
});

function renderTranscript(onRender: React.ProfilerOnRenderCallback = () => {}) {
  return render(
    <Profiler id="transcript" onRender={onRender}>
      <div style={{ height: VIEWPORT_HEIGHT }}>
        <TranscriptView
          segments={segments}
          mergedSegments={mergedSegments}
          search={search}
          meetingStartTime={MEETING_START}
        />
      </div>
    </Profiler>
  );
}

describe("TranscriptView virtualization", () => {
  it("mounts only a window of rows for a 605-segment transcript", () => {
    expect(mergedSegments).toHaveLength(SEGMENT_COUNT);
    renderTranscript();
    const rows = screen.getAllByTestId("transcript-row");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(60);
  });

  it("re-renders only the two affected rows when the active segment changes", () => {
    const onRender = vi.fn();
    renderTranscript(onRender);

    act(() => useAudioPlayerStore.setState({ activeSegmentId: "seg-2" }));

    onRender.mockClear();
    rowRenderSpy.mockClear();

    act(() => useAudioPlayerStore.setState({ activeSegmentId: "seg-5" }));

    // The change committed...
    expect(onRender).toHaveBeenCalled();
    // ...but only the previously active and newly active rows rendered.
    const rendered = rowRenderSpy.mock.calls.map(([id]) => id).sort();
    expect(rendered).toEqual(["seg-2", "seg-5"]);
    expect(screen.getAllByTestId("transcript-row").find((r) => r.dataset.active === "true")?.dataset.segmentId).toBe("seg-5");
  });
});

describe("TranscriptView remote speakers", () => {
  it("labels tagged lines by person, renamed or Speaker N", () => {
    const tagged: TranscriptSegment[] = [
      { id: "t1", text: "We ship Friday", speaker: "Them", speaker_id: "them", speaker_tag: "S1", timestamp_ms: MEETING_START, is_final: true, confidence: 1 },
      { id: "t2", text: "Not sure", speaker: "Them", speaker_id: "them", speaker_tag: "S2", timestamp_ms: MEETING_START + 10_000, is_final: true, confidence: 1 },
      { id: "t3", text: "Plain", speaker: "Them", speaker_id: "them", timestamp_ms: MEETING_START + 20_000, is_final: true, confidence: 1 },
    ];
    const onRenameSpeaker = vi.fn();
    render(
      <div style={{ height: VIEWPORT_HEIGHT }}>
        <TranscriptView
          segments={tagged}
          mergedSegments={mergeConsecutiveSegments(tagged)}
          search={search}
          meetingStartTime={MEETING_START}
          speakers={[
            { id: "them:S1", display_name: "Erin", source: "remote_tag", stats: { segment_count: 0, word_count: 0, talk_time_ms: 0, last_spoke_ms: 0 } },
          ]}
          onRenameSpeaker={onRenameSpeaker}
        />
      </div>
    );
    expect(screen.getByRole("button", { name: "Erin" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Speaker 2" })).toBeTruthy();
    expect(screen.getByText("Them")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Them" })).toBeNull();
  });
});

describe("TranscriptView elapsed times", () => {
  const seg = (id: string, ts: number, speaker: "User" | "Them"): TranscriptSegment => ({
    id, text: `line ${id}`, speaker, speaker_id: speaker === "User" ? "you" : "them", timestamp_ms: ts, is_final: true, confidence: 1,
  });
  const renderAt = (stamps: number[], start: number | undefined) => {
    const list = stamps.map((t, i) => seg(`e${i}`, t, i % 2 ? "Them" : "User"));
    const view = render(
      <div style={{ height: VIEWPORT_HEIGHT }}>
        <TranscriptView segments={list} mergedSegments={mergeConsecutiveSegments(list)} search={search} meetingStartTime={start} />
      </div>
    );
    return view.container.textContent ?? "";
  };

  it("shows 0:00, 0:05, 0:12 for relative stamps with an epoch start (whisper-1)", () => {
    const text = renderAt([0, 5000, 12000], MEETING_START);
    expect(text).toContain("0:05");
    expect(text).toContain("0:12");
    expect(text).toContain("0:00");
  });

  it("shows the same times for epoch stamps", () => {
    const text = renderAt([MEETING_START, MEETING_START + 5000, MEETING_START + 12000], MEETING_START);
    expect(text).toContain("0:05");
    expect(text).toContain("0:12");
  });

  it("scrubber end label is the elapsed time, not 0:00, for relative stamps", () => {
    const text = renderAt([0, 5000, 72000], MEETING_START);
    expect(text).toContain("1:12");
  });

  it("falls back to the first stamp when the meeting has no start", () => {
    const text = renderAt([MEETING_START, MEETING_START + 5000], undefined);
    expect(text).toContain("0:05");
  });
});

describe("saved transcript interaction during playback", () => {
  const props = { segments, mergedSegments, search, meetingStartTime: MEETING_START };
  const editing = { showOriginal: false, onSave: vi.fn(), onHide: vi.fn(), onRestore: vi.fn() };

  it("keeps only the active draft mounted outside the visible window", () => {
    const { container } = render(<TranscriptView {...props} editing={editing} />);
    const list = container.querySelector(".overflow-y-auto")!;
    const row = screen.getAllByTestId("transcript-row")[3];
    fireEvent.click(within(row).getByRole("button", { name: "Edit this line" }));
    const draft = screen.getByRole("textbox");
    fireEvent.change(draft, { target: { value: "still composing" } });
    fireEvent.scroll(list, { target: { scrollTop: 15000 } });
    const mounted = screen.getAllByTestId("transcript-row");
    expect(mounted.length).toBeLessThan(60);
    expect(Number(mounted[mounted.length - 1].dataset.index)).toBeGreaterThan(200);
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("still composing");
    expect(editing.onSave).not.toHaveBeenCalled();
    fireEvent.scroll(list, { target: { scrollTop: 0 } });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(editing.onSave).toHaveBeenCalledExactlyOnceWith(mergedSegments[3], "still composing");
    fireEvent.scroll(list, { target: { scrollTop: 15000 } });
    expect(row).not.toBeInTheDocument();
  });

  it("follows the last elapsed start, accounting for late arrivals, ties and the recording offset", () => {
    const list = makeSegments(5);
    [0, 4, 2, 2, 5].forEach((second, i) => {
      list[i].timestamp_ms = (i % 2 ? 0 : MEETING_START) + 7000 + second * 1000;
    });
    const { rerender } = render(<TranscriptView {...props} segments={list}
      mergedSegments={mergeConsecutiveSegments(list)} recordingOffsetMs={5000} />);
    for (const [ms, id] of [[0, null], [2000, "seg-0"], [4000, "seg-3"], [6000, "seg-1"], [8000, "seg-4"]] as const) {
      act(() => useAudioPlayerStore.setState({ isPlaying: true, currentTimeMs: ms }));
      expect(useAudioPlayerStore.getState().activeSegmentId).toBe(id);
    }
    rerender(<TranscriptView {...props} segments={[]} mergedSegments={[]} />);
    expect(useAudioPlayerStore.getState().activeSegmentId).toBeNull();
  });

  it("lets a pending jump finish after the parent consumes it and keeps removed text private", async () => {
    const list = makeSegments(10);
    list[3].hidden = true;
    const base = { ...props, segments: list, mergedSegments: mergeConsecutiveSegments(list), editing };
    const done = vi.fn();
    const { rerender } = render(<TranscriptView {...base} initialScrollToIndex={3} onScrollHandled={done} />);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    rerender(<TranscriptView {...base} initialScrollToIndex={null} onScrollHandled={done} />);
    const row = screen.getByTestId("transcript-row-removed");
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveClass("ring-2");
    expect(row).not.toHaveTextContent(list[3].text);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("navigation intent", () => {
  it("does not take focus from a new search started while a jump is queued", async () => {
    const done = vi.fn();
    render(<><input aria-label="New search" /><TranscriptView segments={segments} mergedSegments={mergedSegments}
      search={search} initialScrollToIndex={4} onScrollHandled={done} /></>);
    const field = screen.getByLabelText("New search");
    act(() => field.focus());
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(field).toHaveFocus();
  });

  it.each([
    ["explicit id ahead of a duplicate time", "seg-3", MEETING_START + 5000, "seg-3"],
    ["relative time between two utterances", undefined, 11000, "seg-2"],
    ["missing anchor with a relative timestamp", "old", 10000, "seg-2"],
  ] as const)("opens a bookmark by %s", async (_, segment_id, timestamp_ms, target) => {
    const user = userEvent.setup();
    const list = makeSegments(5);
    list[3].timestamp_ms = list[1].timestamp_ms;
    mockBackend({
      get_meeting: JSON.stringify({
        id: "ref", title: "Ref", start_time: new Date(MEETING_START).toISOString(),
        end_time: new Date(MEETING_START + 60000).toISOString(), duration_seconds: 60,
        transcript: list, ai_interactions: [], summary: null, config_snapshot: null,
        bookmarks: [{ id: "mark", segment_id, timestamp_ms, created_at: new Date(MEETING_START).toISOString() }],
      }),
      get_recording_info: null, get_transcript_edit_status: null, list_meeting_chat: [],
    });
    const { container } = render(<MeetingDetails meetingId="ref" onBack={() => {}} />);
    await user.click(await screen.findByRole("tab", { name: /^Bookmarks/ }));
    const chip = container.querySelector<HTMLElement>('[data-bookmark="mark"]')!;
    await user.click(within(chip).getByRole("button", { name: /^0:/ }));
    await waitFor(() => expect(container.querySelector(`[data-segment-id="${target}"]`)).toHaveFocus());
  });
});

it("saves a draft on Tab even after scrolling beyond the row's virtual window", async () => {
  const user = userEvent.setup();
  const editing = { showOriginal: false, onSave: vi.fn(), onHide: vi.fn(), onRestore: vi.fn() };
  const { container } = render(<TranscriptView segments={segments} mergedSegments={mergedSegments}
    search={search} editing={editing} meetingId="sample" />);
  const row = screen.getAllByTestId("transcript-row")[3];
  await user.click(within(row).getByRole("button", { name: "Edit this line" }));
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: "uncommitted text" } });
  fireEvent.scroll(container.querySelector(".overflow-y-auto")!, { target: { scrollTop: 17000 } });
  expect(box).toHaveFocus();
  await user.tab();
  expect(editing.onSave).toHaveBeenCalledExactlyOnceWith(mergedSegments[3], "uncommitted text");
});

describe("editing while neighbouring lines merge or split", () => {
  function scene(options: { firstHidden?: boolean; secondHidden?: boolean; long?: boolean }) {
    const [a, b] = makeSegments(2);
    a.text = "a".repeat(210);
    a.hidden = options.firstHidden;
    b.speaker = a.speaker;
    b.timestamp_ms = a.timestamp_ms + 500;
    b.text = "b".repeat(options.long ? 120 : 20);
    b.hidden = options.secondHidden;
    const segments = [a, b];
    return { segments, mergedSegments: mergeConsecutiveSegments(segments), search };
  }

  it.each(["Enter", "Restore", "blur"])("returns to the merged row after %s without taking focus from another field", async how => {
    const user = userEvent.setup();
    const actions = { showOriginal: false, onSave: vi.fn(), onRestore: vi.fn(), onHide: vi.fn() };
    const before = scene(how === "Restore" ? { secondHidden: true } : { long: true });
    const after = scene({});
    const tree = (props: typeof before) => <><TranscriptView {...props} editing={actions} /><input aria-label="New search" /></>;
    const { rerender } = render(tree(before));
    actions.onSave.mockImplementation(() => rerender(tree(after)));
    actions.onRestore.mockImplementation(() => rerender(tree(after)));
    const other = screen.getByRole("textbox", { name: "New search" });
    if (how === "Restore") {
      const restore = screen.getByRole("button", { name: /Restore this line/ });
      act(() => restore.focus());
      await user.keyboard("{Enter}");
      expect(actions.onRestore).toHaveBeenCalledExactlyOnceWith(before.mergedSegments[1]);
    } else {
      await user.click(screen.getAllByRole("button", { name: "Edit this line" })[1]);
      const field = screen.getByRole("textbox", { name: "Edit this line" });
      fireEvent.change(field, { target: { value: "short" } });
      if (how === "blur") act(() => other.focus());
      else await user.keyboard("{Enter}");
      expect(actions.onSave).toHaveBeenCalledExactlyOnceWith(before.mergedSegments[1], "short");
    }
    expect(screen.getAllByTestId("transcript-row")).toHaveLength(1);
    expect(how === "blur" ? other : screen.getByRole("button", { name: "Edit this line" })).toHaveFocus();
  });

  it.each([true, false])("keeps the original edit targets and typed draft across a rollback (split: %s)", async split => {
    const user = userEvent.setup();
    const actions = { showOriginal: false, onSave: vi.fn(), onRestore: vi.fn(), onHide: vi.fn() };
    const before = scene({ firstHidden: !split });
    const after = scene({ firstHidden: split });
    const { rerender } = render(<TranscriptView {...before} editing={actions} />);
    const original = before.mergedSegments[split ? 0 : 1];
    await user.click(screen.getByRole("button", { name: "Edit this line" }));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "draft for my selection" } });
    rerender(<TranscriptView {...after} editing={actions} />);
    expect(field).toHaveFocus();
    expect(field).toHaveValue("draft for my selection");
    expect(actions.onSave).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(actions.onSave).toHaveBeenCalledExactlyOnceWith(original, "draft for my selection");
    expect(screen.getByRole("button", { name: split ? /Restore this line/ : "Edit this line" })).toHaveFocus();
  });
});

it("reopens a saved meeting after queued edits through the actual IPC wrappers", async () => {
  const list = makeSegments(4);
  const finish: Array<() => void> = [];
  const status = { active_version_id: "v1", edited_count: 1, hidden_count: 0, summary_stale: true };
  const backend = mockBackend({
    get_meeting: () => JSON.stringify({
      id: "reopen", title: "Reopen", start_time: new Date(MEETING_START).toISOString(),
      end_time: new Date(MEETING_START + 60000).toISOString(), duration_seconds: 60,
      transcript: list, ai_interactions: [], summary: null, config_snapshot: null,
    }),
    get_recording_info: null, get_transcript_edit_status: status, list_meeting_chat: [],
    set_transcript_line_edits: ({ edits }: { edits: { edit: { edited_text: string } }[] }) =>
      new Promise(resolve => {
        finish.push(() => {
          list[1].edited_text = edits[0].edit.edited_text;
          resolve(status);
        });
      }),
  });
  const view = () => <MeetingDetails meetingId="reopen" onBack={() => {}} />;
  const first = render(view());
  const row = (await screen.findAllByTestId("transcript-row"))[1];
  for (const value of ["First correction", "Final wording"]) {
    fireEvent.click(within(row).getByRole("button", { name: "Edit this line" }));
    const field = within(row).getByRole("textbox");
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(row).toHaveTextContent(value);
  }
  expect(finish).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Undo/ })).toBeDisabled();
  first.unmount();
  render(view());
  expect(backend.called("get_meeting")).toHaveLength(1);
  await act(async () => { finish[0](); });
  expect(finish).toHaveLength(2);
  expect(backend.called("get_meeting")).toHaveLength(1);
  await act(async () => { finish[1](); });
  expect((await screen.findAllByTestId("transcript-row"))[1]).toHaveTextContent("Final wording");
  expect(backend.called("get_meeting")).toHaveLength(2);
  expect(backend.called("set_transcript_line_edits").map(call => call.args)).toEqual(
    ["First correction", "Final wording"].map(edited_text => ({
      meetingId: "reopen",
      edits: [{ segment_id: "seg-1", edit: { edited_text, hidden: false, edited_speaker: null } }],
    })),
  );
  expect(backend.called("reindex_meeting_transcript").map(call => call.args)).toEqual([{ meetingId: "reopen" }]);
});
