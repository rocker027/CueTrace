import { useState } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionItem, Meeting } from "../../lib/types";
import type { ActionItemsExtractionState } from "../../hooks/useActionItemsExtraction";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));

import * as ipc from "../../lib/ipc";
import { useToastStore } from "../../stores/toastStore";
import { ActionItemsTab } from "./ActionItemsTab";

const items: ActionItem[] = [
  { id: "a1", text: "Email the client", timestamp_ms: 0, completed: false },
  { id: "a2", text: "Book the room", timestamp_ms: 1000, completed: true },
];

const meeting = (action_items: ActionItem[]) =>
  ({
    id: "m1",
    title: "Weekly",
    start_time: new Date(0).toISOString(),
    transcript: [{ id: "t1", text: "hello", speaker: "You", timestamp_ms: 0 }],
    action_items,
    speakers: [],
  }) as unknown as Meeting;

const extraction = (): ActionItemsExtractionState => ({
  isExtracting: false,
  error: null,
  extract: vi.fn(async () => {}),
  cancel: vi.fn(),
});

afterEach(() => {
  cleanup();
  useToastStore.setState({ toasts: [] });
  vi.restoreAllMocks();
});

describe("editing action items", () => {
  it("moves a row with arrows and the menu, skips the boundary and serializes writes", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(ipc, "saveMeetingActionItems").mockResolvedValue(undefined);
    let finish!: () => void;
    save.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const toggle = vi.spyOn(ipc, "updateActionItem").mockResolvedValue(undefined);
    function Checklist() {
      const [current, setCurrent] = useState(items);
      return <ActionItemsTab meeting={meeting(current)} extraction={extraction()} onItemsUpdated={setCurrent} />;
    }
    render(<Checklist />);
    const grip = screen.getByRole("button", { name: /Reorder Email the client/ });
    grip.focus();
    await user.keyboard("{ArrowUp}");
    expect(save).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await user.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(toggle).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][1])).toEqual([items[1], items[0]].map(i => ({ ...i, meeting_id: "m1" })));
    await act(async () => finish());
    expect(screen.getByRole("status")).toHaveTextContent("Email the client moved to position 2 of 2");
    await user.click(grip);
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(JSON.parse(save.mock.calls[1][1])).toEqual(items.map(i => ({ ...i, meeting_id: "m1" })));
  });

  it("keeps a failed edit available without publishing it, then saves once on retry", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(ipc, "saveMeetingActionItems").mockRejectedValueOnce(new Error("disk")).mockResolvedValue(undefined);
    const update = vi.fn();
    render(<ActionItemsTab meeting={meeting(items)} extraction={extraction()} onItemsUpdated={update} />);
    await user.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "Send revised notes{Enter}");
    expect(save).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Send revised notes");
    expect(useToastStore.getState().toasts.map(t => t.type)).toEqual(["error"]);
    await user.click(screen.getByRole("button", { name: "Save edit" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith([{ ...items[0], text: "Send revised notes" }, items[1]]));
    expect(save).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("copying the action list", () => {
  it("waits for the clipboard before reporting success", async () => {
    const user = userEvent.setup();
    let done!: () => void;
    const write = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
    render(<ActionItemsTab meeting={meeting(items)} extraction={extraction()} onItemsUpdated={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledWith(expect.stringContaining("[ ] 1. Email the client\n[x] 2. Book the room"));
    const pending = useToastStore.getState().toasts;
    await act(async () => done());
    expect(pending).toEqual([]);
    expect(useToastStore.getState().toasts.map((toast) => toast.type)).toEqual(["success"]);
  });

  it("reports denied access and leaves all the items available for retry", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<ActionItemsTab meeting={meeting(items)} extraction={extraction()} onItemsUpdated={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(useToastStore.getState().toasts.map((toast) => toast.type)).toEqual(["error"]);
    expect(screen.getByText("Email the client")).toBeVisible();
    expect(screen.getByText("Book the room")).toBeVisible();
  });
});

describe("ActionItemsTab re-extract", () => {
  it("asks in the app's dialog, never the browser's, before replacing items", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm");
    const ex = extraction();
    render(<ActionItemsTab meeting={meeting(items)} extraction={ex} onItemsUpdated={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /Re-extract/i }));

    expect(confirm).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("This will replace 2 existing action items.");
    expect(ex.extract).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(ex.extract).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps the items and does not extract when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    const ex = extraction();
    render(<ActionItemsTab meeting={meeting(items)} extraction={ex} onItemsUpdated={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /Re-extract/i }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(ex.extract).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("Email the client")).toBeInTheDocument();
  });
});
