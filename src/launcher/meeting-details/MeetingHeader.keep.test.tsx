import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setMeetingKeep = vi.hoisted(() => vi.fn());
vi.mock("../../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/ipc")>()),
  setMeetingKeep,
  renameMeeting: vi.fn(),
}));
vi.mock("../../workspace/MoveMeetingMenu", () => ({ MoveMeetingMenu: () => null }));
vi.mock("../../memory/SuggestFromMeeting", () => ({
  useSuggestFromMeeting: () => ({
    suggest: { id: "suggest-memory", label: "Suggest memory", onSelect: () => {} },
    model: { id: "memory-model", label: "Memory model…", onSelect: () => {} },
    running: false,
    dialogs: null,
  }),
}));

import { MeetingHeader } from "./MeetingHeader";
import { renameMeeting } from "../../lib/ipc";
import { useToastStore } from "../../stores/toastStore";
import { keepTooltip } from "../../lib/retentionConfig";
import type { Meeting } from "../../lib/types";
import type { MeetingStats } from "../../hooks/useMeetingStats";

const meeting = {
  id: "m1",
  title: "Standup",
  start_time: "2026-11-30T14:05:00Z",
  end_time: "2026-11-30T14:35:00Z",
  duration_seconds: 1800,
  transcript: [],
  ai_interactions: [],
  summary: null,
  config_snapshot: null,
} as unknown as Meeting;

const stats = { durationDisplay: "30m", wordCount: 0, wordsPerMinute: 0, speakerBreakdown: [] } as unknown as MeetingStats;

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  setMeetingKeep.mockReset();
});
afterEach(cleanup);

describe("meeting title and details", () => {
  it("opens statistics on demand, then restores focus without starting a rename", async () => {
    const user = userEvent.setup();
    render(<MeetingHeader meeting={meeting} stats={stats} onBack={() => {}} onTitleChanged={() => {}} />);
    const info = screen.getByRole("button", { name: /Meeting statistics/ });
    await user.click(info);
    expect(screen.getByRole("dialog", { name: "Meeting statistics" })).toHaveTextContent("30m");
    await user.keyboard("{Escape}");
    expect(info).toHaveFocus();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("never saves on an IME confirmation or when Cancel takes focus from the title", async () => {
    const user = userEvent.setup();
    vi.mocked(renameMeeting).mockClear();
    const changed = vi.fn();
    render(<MeetingHeader meeting={meeting} stats={stats} onBack={() => {}} onTitleChanged={changed} />);
    const title = () => screen.getByRole("button", { name: /Standup.*Rename/ });
    title().focus();
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Rename meeting" });
    await user.type(field, " second draft");
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(field).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel editing" }));
    expect(title()).toHaveFocus();
    expect(renameMeeting).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("keeps the draft and explains a failed save", async () => {
    const user = userEvent.setup();
    vi.mocked(renameMeeting).mockRejectedValueOnce(new Error("busy"));
    const changed = vi.fn();
    render(<MeetingHeader meeting={meeting} stats={stats} onBack={() => {}} onTitleChanged={changed} />);
    await user.click(screen.getByRole("button", { name: /Standup.*Rename/ }));
    const field = screen.getByRole("textbox");
    await user.clear(field);
    await user.type(field, "Draft{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/rename/i);
    expect(screen.getByRole("textbox")).toHaveValue("Draft");
    expect(changed).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the Keep pin", () => {
  it("says what it does in the app's tooltip, reachable by keyboard, not a native title", async () => {
    render(<MeetingHeader meeting={meeting} stats={stats} onBack={() => {}} onTitleChanged={() => {}} />);
    const keep = screen.getByRole("button", { name: "Keep" });
    expect(keep).not.toHaveAttribute("title");
    for (let i = 0; i < 12 && document.activeElement !== keep; i++) await userEvent.tab();
    expect(keep).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(keepTooltip());
    expect(keepTooltip()).toBe("Never removed by automatic cleanup");
  });

  it("goes back and says so when saving the choice fails", async () => {
    setMeetingKeep.mockRejectedValue(new Error("db locked"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<MeetingHeader meeting={meeting} stats={stats} onBack={() => {}} onTitleChanged={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(useToastStore.getState().toasts[0].message).toBe("Couldn't keep this meeting. Try again.");
    expect(screen.getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "false");
  });
});
