import { emit } from "@tauri-apps/api/event";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({ load: async () => ({ get: async () => undefined, set: async () => {} }) }));
vi.mock("./TranscriptView", () => ({
  TranscriptView: (p: { editing?: unknown }) => <div data-testid="tv" data-editable={String(!!p.editing)} />,
}));
const summary = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("../../hooks/useSummaryGeneration", () => ({
  useSummaryGeneration: () => ({ isGenerating: false, generate: summary.generate, error: null, streamedText: "" }),
}));

import { MeetingDetails } from "./MeetingDetailsContainer";
import { useMeetingStore } from "../../stores/meetingStore";
import { mockBackend } from "../../workspace/testUtils";
import type { JobView, RetranscribeInfo, TranscriptEditStatus, TranscriptVersion } from "../../lib/types";

const START = Date.parse("2026-11-10T10:00:00Z");
const meeting = (summaryText: string | null) =>
  JSON.stringify({
    id: "m1",
    title: "Security review",
    start_time: new Date(START).toISOString(),
    end_time: new Date(START + 60_000).toISOString(),
    duration_seconds: 60,
    transcript: [{ id: "s0", text: "teh plan", speaker: "Them", timestamp_ms: START + 1_000, is_final: true, confidence: 1 }],
    ai_interactions: [],
    summary: summaryText,
    config_snapshot: null,
  });

const status = (over: Partial<TranscriptEditStatus> = {}): TranscriptEditStatus => ({ active_version_id: "live", edited_count: 1, hidden_count: 0, changed_at: "2026-11-10T12:00:00Z", summary_at: "2026-11-10T11:00:00Z", summary_stale: true, ...over });

const version = (id: string, active: boolean): TranscriptVersion => ({
  id,
  meeting_id: "m1",
  label: id === "live" ? "Live" : "Transcribed again",
  source: id === "live" ? "live" : "retranscribe",
  provider: null,
  model: null,
  language: null,
  created_at: "2026-11-10T11:00:00Z",
  status: "ready",
  is_active: active,
  line_count: 1,
  word_count: 2,
  edited_count: 0,
});

beforeEach(() => {
  useMeetingStore.setState({ selectedMeetingId: null, selectedMeetingMoment: null, recentMeetings: [], activeMeeting: null });
  summary.generate.mockClear();
});
afterEach(() => cleanup());

describe("a saved meeting whose transcript was edited", () => {
  it("shows the stale-summary banner only when there is a summary older than the last edit", async () => {
    mockBackend({ get_meeting: meeting("Old summary"), get_recording_info: null, get_transcript_edit_status: status(), list_transcript_versions: [version("live", true)] });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    expect(await screen.findByText("Transcript edited since this summary")).toBeTruthy();
    expect(screen.getByTestId("tv")).toHaveAttribute("data-editable", "true");
  });

  it("shows no banner when the summary is current, or when there is no summary to be stale", async () => {
    mockBackend({ get_meeting: meeting("Old summary"), get_recording_info: null, get_transcript_edit_status: status({ summary_stale: false }), list_transcript_versions: [] });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByTestId("tv");
    await waitFor(() => expect(screen.queryByTestId("stale-summary-banner")).toBeNull());
    cleanup();
    mockBackend({ get_meeting: meeting(null), get_recording_info: null, get_transcript_edit_status: status(), list_transcript_versions: [] });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByTestId("tv");
    expect(screen.queryByTestId("stale-summary-banner")).toBeNull();
  });

  it("never writes the summary again by itself; Regenerate opens the Summary tab and does it", async () => {
    mockBackend({ get_meeting: meeting("Old summary"), get_recording_info: null, get_transcript_edit_status: status(), list_transcript_versions: [] });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByText("Transcript edited since this summary");
    expect(summary.generate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(summary.generate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tab", { name: /Summary/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("switching the transcript", () => {
  it("reads the meeting again and offers to regenerate the summary, which is written only on a yes", async () => {
    const backend = mockBackend({
      get_meeting: meeting("Old summary"),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("again", false), version("live", true)],
      set_active_transcript_version: [version("again", true), version("live", false)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Versions/ }));
    const panel = await screen.findByRole("dialog", { name: "Transcript versions" });
    await userEvent.click(within(panel).getByRole("button", { name: "Use this transcript" }));
    await waitFor(() => expect(backend.called("set_active_transcript_version")).toHaveLength(1));
    expect(backend.called("set_active_transcript_version")[0].args).toMatchObject({ meetingId: "m1", versionId: "again" });

    const ask = await screen.findByRole("alertdialog", { name: "Regenerate the summary?" });
    expect(ask.textContent).toContain("Transcribed again");
    expect(summary.generate).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole("button", { name: "Not now" }));
    expect(summary.generate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("regenerates when the user says yes", async () => {
    mockBackend({
      get_meeting: meeting("Old summary"),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("again", false), version("live", true)],
      set_active_transcript_version: [version("again", true), version("live", false)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Versions/ }));
    const panel = await screen.findByRole("dialog", { name: "Transcript versions" });
    await userEvent.click(within(panel).getByRole("button", { name: "Use this transcript" }));
    const ask = await screen.findByRole("alertdialog", { name: "Regenerate the summary?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Regenerate summary" }));
    expect(summary.generate).toHaveBeenCalledTimes(1);
  });

  it("does not offer a summary to a meeting that has none", async () => {
    mockBackend({
      get_meeting: meeting(null),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("again", false), version("live", true)],
      set_active_transcript_version: [version("again", true), version("live", false)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Versions/ }));
    const panel = await screen.findByRole("dialog", { name: "Transcript versions" });
    await userEvent.click(within(panel).getByRole("button", { name: "Use this transcript" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Transcript versions" })).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("switching an edited transcript", () => {
  async function start(delay: "switch" | "read" | "error" | "reject") {
    const removed: string[] = [];
    let active = "live";
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const versions = () => [version("again", active === "again"), version("live", active === "live")];
    const editStatus = () => status({ active_version_id: active });
    let fail = delay === "error";
    const backend = mockBackend({
      get_meeting: async () => {
        if (active === "again") {
          if (delay === "read") await pending;
          if (fail) {
            fail = false;
            throw new Error("read denied");
          }
        }
        const data = JSON.parse(meeting(null));
        data.transcript[0].edited_text = active + " correction";
        return JSON.stringify(data);
      },
      get_transcript_edit_status: editStatus,
      get_recording_info: null,
      list_transcript_versions: versions,
      set_active_transcript_version: async () => {
        if (delay === "reject") throw new Error("version unavailable");
        active = "again";
        if (delay === "switch") await pending;
        return versions();
      },
      restore_transcript_edits: () => {
        removed.push(active);
        return editStatus();
      },
    });
    const first = render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Versions/ }));
    const panel = await screen.findByRole("dialog", { name: "Transcript versions" });
    await userEvent.click(within(panel).getByRole("button", { name: "Use this transcript" }));
    expect(backend.called("set_active_transcript_version")).toHaveLength(1);
    return { first, backend, removed, finish, panel };
  }

  it.each(["switch", "read"] as const)("cannot restore the new transcript from the old view during %s", async delay => {
    const { panel, finish, backend, removed } = await start(delay);
    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    const restore = screen.queryByRole<HTMLButtonElement>("button", { name: "Restore all edits" });
    if (restore && !restore.disabled) {
      await userEvent.click(restore);
      await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restore all edits" }));
    }
    await userEvent.keyboard("{Control>}z{/Control}");
    const editable = screen.queryByTestId("tv")?.dataset.editable === "true";
    await act(async () => { finish(); });
    expect(removed).toEqual([]);
    expect(editable).toBe(false);
    expect(screen.getByRole("button", { name: /Versions/ })).toHaveFocus();
    expect(backend.called("set_transcript_line_edits")).toHaveLength(0);
    expect(await screen.findByTestId("tv")).toHaveAttribute("data-editable", "true");
    expect(screen.getByRole("button", { name: /Versions/ })).toHaveTextContent("Transcribed again");
  });

  it("waits for an outstanding switch on reopen before reading the transcript and versions", async () => {
    const { first, backend, finish } = await start("switch");
    first.unmount();
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    const reads = backend.called("get_meeting").length;
    const lists = backend.called("list_transcript_versions").length;
    await act(async () => { finish(); });
    expect(reads).toBe(1);
    expect(lists).toBe(1);
    expect(backend.called("get_meeting")).toHaveLength(2);
    expect(await screen.findByRole("button", { name: /Versions/ })).toHaveTextContent("Transcribed again");
  });

  it("does not expose the old edits when the new transcript cannot be read", async () => {
    const { removed } = await start("error");
    expect(screen.queryByRole("button", { name: "Restore all edits" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Try again" })).toHaveFocus();
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("tv")).toHaveAttribute("data-editable", "true");
    expect(screen.getByRole("button", { name: /Versions/ })).toHaveTextContent("Transcribed again");
    expect(removed).toEqual([]);
  });

  it("respects a move to another tab while a delayed switch finishes", async () => {
    const { panel, finish } = await start("read");
    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    const tab = screen.getByRole("tab", { name: /^Summary/ });
    await userEvent.click(tab);
    await act(async () => { finish(); });
    expect(tab).toHaveFocus();
    expect(tab).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the current version usable if the switch itself is rejected", async () => {
    const { panel, removed } = await start("reject");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    expect(screen.getByTestId("tv")).toHaveAttribute("data-editable", "true");
    expect(screen.getByRole("button", { name: /Versions/ })).toHaveTextContent("Live");
    expect(screen.getByRole("button", { name: /Versions/ })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Restore all edits" })).toBeEnabled();
    expect(removed).toEqual([]);
  });
});

describe("Transcribe again after its job ends", () => {
  const job = (status: JobView["status"]): JobView => ({
    id: "j1",
    kind: "retranscribe",
    meeting_id: "m1",
    status,
    progress: 0,
    provider: "deepgram",
    error: status === "failed" ? "It did not work." : null,
    created_at: "2026-11-10T11:00:00Z",
    updated_at: "2026-11-10T11:00:00Z",
    phase: null,
    waiting: null,
    title: "Security review",
    local: false,
    workspace_id: null,
  });
  const FREE: RetranscribeInfo = { available: true, reason: null, layout: "split", running_job: null };
  const BUSY: RetranscribeInfo = { available: false, reason: "The last try failed. Retry or remove it first.", layout: "split", running_job: "j1" };

  it.each(["cancelled", "failed"] as const)("is read again on a %s job, so the button comes back without reopening the meeting", async (ended) => {
    let info = BUSY;
    const backend = mockBackend({
      get_meeting: meeting(null),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("live", true)],
      get_retranscribe_info: () => info,
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Versions/ }));
    const panel = await screen.findByRole("dialog", { name: "Transcript versions" });
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Transcribe again" })).toBeDisabled());
    expect(within(panel).getByTestId("retranscribe-reason").textContent).toContain("Retry or remove");
    const before = backend.called("get_retranscribe_info").length;
    info = FREE;
    await emit("job_progress", job(ended));
    await waitFor(() => expect(backend.called("get_retranscribe_info").length).toBeGreaterThan(before));
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Transcribe again" })).toBeEnabled());
  });
});

describe("the versions changed behind the screen (speakers merged by a review, or another window)", () => {
  it("reads the versions again for this meeting only", async () => {
    const backend = mockBackend({
      get_meeting: meeting(null),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("live", true)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByTestId("tv");
    await waitFor(() => expect(backend.called("list_transcript_versions").length).toBeGreaterThan(0));
    const lists = backend.called("list_transcript_versions").length;
    await emit("transcript_versions_changed", { meeting_id: "other" });
    await emit("transcript_versions_changed", { meeting_id: "m1" });
    await waitFor(() => expect(backend.called("list_transcript_versions").length).toBe(lists + 1));
  });
});

describe("Find speakers finished", () => {
  const found = (over: Record<string, unknown> = {}) => ({ meeting_id: "m1", title: "Security review", kind: "new_version", speakers: 2, lines: 4, version_id: "found", active: true, ...over });

  it("reads the meeting and the versions again on the Transcript tab, where the person is likely to be", async () => {
    const backend = mockBackend({
      get_meeting: meeting(null),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("live", true)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByTestId("tv");
    await waitFor(() => expect(backend.called("list_transcript_versions").length).toBeGreaterThan(0));
    const meetings = backend.called("get_meeting").length;
    const lists = backend.called("list_transcript_versions").length;
    await emit("speakers_found", found());
    await waitFor(() => expect(backend.called("get_meeting").length).toBeGreaterThan(meetings));
    expect(backend.called("list_transcript_versions").length).toBeGreaterThan(lists);
  });

  it("only refreshes the versions when the new transcript is not the one in use, and ignores another meeting", async () => {
    const backend = mockBackend({
      get_meeting: meeting(null),
      get_recording_info: null,
      get_transcript_edit_status: status({ summary_stale: false, edited_count: 0 }),
      list_transcript_versions: [version("live", true)],
    });
    render(<MeetingDetails meetingId="m1" onBack={() => {}} />);
    await screen.findByTestId("tv");
    await waitFor(() => expect(backend.called("list_transcript_versions").length).toBeGreaterThan(0));
    const meetings = backend.called("get_meeting").length;
    const lists = backend.called("list_transcript_versions").length;
    await emit("speakers_found", found({ meeting_id: "other" }));
    await emit("speakers_found", found({ active: false }));
    await waitFor(() => expect(backend.called("list_transcript_versions").length).toBe(lists + 1));
    expect(backend.called("get_meeting").length).toBe(meetings);
  });
});
