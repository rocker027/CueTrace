import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMeetingStore } from "../stores/meetingStore";
import type { MeetingSummary } from "../lib/types";
import { MeetingList } from "./MeetingList";
import { meeting, mockBackend, seedWorkspaces, ws } from "./testUtils";
import { useWorkspaceMeetings } from "./useWorkspaceMeetings";

const first = ws({ id: "first", name: "First" });
const second = ws({ id: "second", name: "Second" });
const old = meeting({ id: "old", title: "Previous project", workspace_id: first.id });
const current = meeting({ id: "new", title: "New project", workspace_id: second.id });

beforeEach(() => {
  localStorage.clear();
  seedWorkspaces([first, second], first.id);
  useMeetingStore.setState({ recentMeetings: [] });
});
afterEach(cleanup);

it("removes the old workspace immediately, shows a failure without a false empty state, then retries here", async () => {
  let attempts = 0;
  const user = userEvent.setup();
  const backend = mockBackend({
    list_workspace_meetings: async ({ id }: { id: string }) => {
      if (id === first.id) return { meetings: [old], total: 1 };
      if (++attempts === 1) throw new Error("offline");
      return { meetings: [current], total: 1 };
    },
  });
  const props = { query: "", onQueryChange: vi.fn(), onOpenMeeting: vi.fn() };
  const { rerender } = render(<MeetingList workspace={first} {...props} />);
  await screen.findByRole("button", { name: /Previous project/ });
  rerender(<MeetingList workspace={second} {...props} />);
  expect(screen.queryByText("Previous project")).toBeNull();
  expect(screen.getByText("Loading")).toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent("offline");
  expect(screen.queryByText("Previous project")).toBeNull();
  expect(screen.queryByText(/No meetings|Start one|No meeting matches/i)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("button", { name: /New project/ })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(backend.called("list_workspace_meetings").map((call) => call.args.id)).toEqual(["first", "second", "second"]);
});

it("does not display stale rows during typing or when a superseded response arrives last", async () => {
  let release!: (value: { meetings: MeetingSummary[]; total: number }) => void;
  const slow = new Promise<{ meetings: MeetingSummary[]; total: number }>((resolve) => { release = resolve; });
  const backend = mockBackend({
    list_workspace_meetings: ({ query }: { query: string }) =>
      query === "old" ? slow : { meetings: query === "new" ? [current] : [old], total: 1 },
  });
  const { result, rerender } = renderHook((query) => useWorkspaceMeetings("first", query, "here"), { initialProps: "" });
  await waitFor(() => expect(result.current.meetings).toEqual([old]));
  rerender("old");
  expect(result.current.meetings).toHaveLength(0);
  await waitFor(() => expect(backend.called("list_workspace_meetings")).toHaveLength(2));
  rerender("ne");
  rerender(" new ");
  await waitFor(() => expect(result.current.meetings).toEqual([current]));
  await act(async () => { release({ meetings: [old], total: 1 }); await slow; });
  expect(result.current.meetings).toEqual([current]);
  expect(backend.called("list_workspace_meetings").map((call) => call.args.query)).toEqual([null, "old", "new"]);
});

it("keeps the page while loading more, then resets the limit when the workspace changes", async () => {
  const backend = mockBackend({
    list_workspace_meetings: ({ id, limit }: { id: string; limit: number }) =>
      id === first.id ? { meetings: [old, current].slice(0, limit), total: 2 } : { meetings: [], total: 0 },
  });
  const { result, rerender } = renderHook((id) => useWorkspaceMeetings(id, "", "here", 1), { initialProps: first.id });
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  act(() => result.current.loadMore());
  expect(result.current.meetings).toEqual([old]);
  await waitFor(() => expect(result.current.meetings).toHaveLength(2));
  rerender(second.id);
  expect(result.current.meetings).toEqual([]);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(backend.called("list_workspace_meetings").map((call) => call.args.limit)).toEqual([1, 2, 1]);
});
