import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as ipc from "../../lib/ipc";
import type { Meeting, MeetingBookmark } from "../../lib/types";
import { useToastStore } from "../../stores/toastStore";
import { BookmarksTab } from "./BookmarksTab";

const first = { id: "a", timestamp_ms: 1000, note: "First", created_at: new Date(1000).toISOString() };
const second = { ...first, id: "b", note: "Second", timestamp_ms: 2000 };
const meeting: Meeting = {
  id: "m", title: "Review", start_time: new Date(0).toISOString(), end_time: new Date(5000).toISOString(),
  duration_seconds: 5, transcript: [], ai_interactions: [], summary: null, config_snapshot: null,
};

function List() {
  const [bookmarks, setBookmarks] = useState<MeetingBookmark[]>([first, second]);
  return <BookmarksTab meeting={{ ...meeting, bookmarks }} onBookmarkUpdated={setBookmarks} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useToastStore.setState({ toasts: [] });
});

describe("editing bookmarks", () => {
  it("ignores composition, lets Escape cancel, and returns to the note", async () => {
    const user = userEvent.setup();
    const update = vi.spyOn(ipc, "updateMeetingBookmark").mockResolvedValue(undefined);
    render(<List />);
    await user.click(screen.getByRole("button", { name: "First" }));
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "草稿");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(update).not.toHaveBeenCalled();
    expect(input).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
    expect(update).not.toHaveBeenCalled();
  });

  it("allows retry after failure and commits once even if the input also loses focus", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const update = vi.spyOn(ipc, "updateMeetingBookmark")
      .mockRejectedValueOnce(new Error("not saved"))
      .mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<List />);
    await user.click(screen.getByRole("button", { name: "First" }));
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "Changed{Enter}");
    expect(screen.getByRole("textbox")).toHaveValue("Changed");
    expect(useToastStore.getState().toasts.map(t => t.type)).toEqual(["error"]);
    await user.keyboard("{Enter}{Enter}");
    await user.tab();
    expect(update).toHaveBeenCalledTimes(2);
    const next = document.activeElement;
    await act(async () => finish());
    expect(screen.getByRole("button", { name: "Changed" })).toBeVisible();
    expect(document.activeElement).toBe(next);
  });

  it("does not undo a deletion when another note finishes saving late", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    vi.spyOn(ipc, "updateMeetingBookmark").mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    vi.spyOn(ipc, "deleteMeetingBookmark").mockResolvedValue(undefined);
    render(<List />);
    await user.click(screen.getByRole("button", { name: "First" }));
    await user.type(screen.getByRole("textbox"), " note", { initialSelectionStart: 5, initialSelectionEnd: 5 });
    await user.click(screen.getByRole("button", { name: "Delete bookmark" }));
    expect(screen.queryByText("Second")).toBeNull();
    await act(async () => finish());
    expect(screen.getByText("First note")).toBeVisible();
    expect(screen.queryByText("Second")).toBeNull();
  });
});

it("orders bookmarks by the elapsed times shown on their buttons", () => {
  const start = Date.parse("2026-12-01T12:00:00Z");
  const bookmarks = [
    { ...second, timestamp_ms: 3500 },
    { ...first, timestamp_ms: start + 1500 },
  ];
  const { container } = render(<BookmarksTab meeting={{ ...meeting, start_time: new Date(start).toISOString(), bookmarks }}
    onBookmarkUpdated={() => {}} />);
  expect([...container.querySelectorAll("[data-bookmark]")].map(el => el.getAttribute("data-bookmark"))).toEqual(["a", "b"]);
});
