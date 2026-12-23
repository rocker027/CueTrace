import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RagSearchResult } from "../lib/types";

const ipc = vi.hoisted(() => ({ testRagSearch: vi.fn(), testRagAnswer: vi.fn() }));
const events = vi.hoisted(() => ({
  onStreamStart: vi.fn(), onStreamToken: vi.fn(), onStreamEnd: vi.fn(), onStreamError: vi.fn(),
}));
vi.mock("../lib/ipc", async (orig) => ({ ...(await orig<typeof import("../lib/ipc")>()), ...ipc }));
vi.mock("../lib/events", async (orig) => ({ ...(await orig<typeof import("../lib/events")>()), ...events }));

import { useConfigStore } from "../stores/configStore";
import { useRagStore } from "../stores/ragStore";
import { TestSearchDialog } from "./TestSearchDialog";

const chunk: RagSearchResult = {
  chunk_id: "pricing", chunk_index: 1, score: 0.888, normalized_score: 0.95, source_file: "price.md",
  source_type: "file", text: "Paragraph one\nParagraph two\nParagraph three\nLast line",
};

const off = vi.fn();
const input = () => screen.getByRole("textbox");
const open = (onClose = vi.fn()) => render(<TestSearchDialog isOpen onClose={onClose} />);
function ask() {
  fireEvent.change(input(), { target: { value: "  Price?  " } });
  fireEvent.keyDown(input(), { key: "Enter" });
}

beforeEach(() => {
  vi.resetAllMocks();
  ipc.testRagSearch.mockResolvedValue([chunk]);
  for (const listener of Object.values(events)) listener.mockResolvedValue(off);
});
afterEach(() => {
  cleanup();
  useRagStore.getState().resetTestSearch();
  vi.restoreAllMocks();
});

describe("testing a knowledge base", () => {
  it("focuses the named dialog, ignores IME confirmation and key repeats, and returns focus on close", async () => {
    const close = vi.fn();
    const page = render(<button>Try</button>);
    const opener = screen.getByText("Try");
    opener.focus();
    const dialog = open(close);
    expect(screen.getByRole("dialog", { name: "Test Knowledge Base" })).toBeVisible();
    expect(input()).toHaveFocus();
    expect(input()).toHaveAccessibleName("Ask a question about your documents…");
    fireEvent.change(input(), { target: { value: "輸入" } });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(input(), { key: "Enter", repeat: true });
    fireEvent.keyDown(input(), { key: "Escape", isComposing: true });
    expect(ipc.testRagSearch).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    dialog.unmount();
    expect(opener).toHaveFocus();
    page.unmount();
  });

  it("runs a pending search once and does not start an answer after the dialog closes", async () => {
    let finish!: (rows: RagSearchResult[]) => void;
    ipc.testRagSearch.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const dialog = open();
    ask();
    fireEvent.keyDown(input(), { key: "Enter" });
    const calls = ipc.testRagSearch.mock.calls.length;
    dialog.unmount();
    await act(async () => finish([chunk]));
    expect(ipc.testRagAnswer).not.toHaveBeenCalled();
    expect(calls).toBe(1);
  });

  it.each(["missing", "failed"])("skips generation after a %s search result", async (outcome) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    if (outcome === "missing") ipc.testRagSearch.mockResolvedValue([]);
    else ipc.testRagSearch.mockRejectedValue(new Error("Search unavailable"));
    open();
    await act(async () => ask());
    expect(ipc.testRagAnswer).not.toHaveBeenCalled();
    expect(events.onStreamStart).not.toHaveBeenCalled();
    expect(screen.getByText(outcome === "missing" ? "No results found" : "Search unavailable")).toBeVisible();
    if (outcome === "failed") expect(error).toHaveBeenCalled();
  });

  it("waits for listeners, ignores other requests and shows a fast complete answer with the current model", async () => {
    const previous = useConfigStore.getState().llmModel;
    let subscribe!: () => void;
    events.onStreamToken.mockImplementation(() => new Promise((resolve) => { subscribe = () => resolve(off); }));
    ipc.testRagAnswer.mockImplementation(async (_q, _provider, _model, id) => {
      const emit = events.onStreamToken.mock.calls[0][0];
      emit({ request_id: "not-this-request", token: "foreign" });
      emit({ request_id: id, token: "Complete answer" });
      events.onStreamEnd.mock.calls[0][0]({ request_id: id, latency_ms: 12, total_tokens: 5 });
    });
    open();
    try {
      act(() => useConfigStore.setState({ llmModel: "current-model" }));
      await act(async () => ask());
      expect(events.onStreamToken).toHaveBeenCalledOnce();
      expect(ipc.testRagAnswer).not.toHaveBeenCalled();
      await act(async () => subscribe());
      expect(ipc.testRagAnswer).toHaveBeenCalledWith("Price?", expect.any(String), "current-model", expect.any(String));
      expect(screen.getByText("Complete answer")).toBeVisible();
      expect(screen.queryByText(/foreign/)).toBeNull();
      expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
      expect(off).toHaveBeenCalledTimes(4);
    } finally {
      act(() => useConfigStore.setState({ llmModel: previous }));
    }
  });

  it("unsubscribes even if a listener finishes registering after close", async () => {
    let subscribe!: () => void;
    events.onStreamStart.mockImplementation(() => new Promise((resolve) => { subscribe = () => resolve(off); }));
    const dialog = open();
    await act(async () => ask());
    dialog.unmount();
    await act(async () => subscribe());
    expect(off).toHaveBeenCalledTimes(4);
    expect(ipc.testRagAnswer).not.toHaveBeenCalled();
  });

  it("releases successful listeners on a failed registration and lets the user retry", async () => {
    events.onStreamEnd.mockRejectedValueOnce(new Error("Could not listen"));
    open();
    await act(async () => ask());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not listen");
    expect(ipc.testRagAnswer).not.toHaveBeenCalled();
    expect(off).toHaveBeenCalledTimes(3);
    await act(async () => ask());
    expect(ipc.testRagAnswer).toHaveBeenCalledOnce();
    const id = ipc.testRagAnswer.mock.calls[0][3];
    act(() => events.onStreamError.mock.calls[1][0]({ request_id: id, message: "Unavailable" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Unavailable");
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
    expect(off).toHaveBeenCalledTimes(7);
  });

  it.each(["", "Partial answer"])("warns about a missing terminal event, keeps %j and ignores late tokens", async (part) => {
    vi.useFakeTimers();
    try {
      open();
      await act(async () => ask());
      const id = ipc.testRagAnswer.mock.calls[0][3];
      if (part) act(() => events.onStreamToken.mock.calls[0][0]({ request_id: id, token: part }));
      act(() => vi.advanceTimersByTime(1200));
      expect(screen.getByRole("alert")).toHaveTextContent("The answer may be incomplete. Try asking again.");
      if (part) expect(screen.getByText(part)).toBeVisible();
      expect(off).toHaveBeenCalledTimes(4);
      expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
      act(() => events.onStreamToken.mock.calls[0][0]({ request_id: id, token: "Unexpected late token" }));
      expect(screen.queryByText("Unexpected late token")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not show an incomplete warning after a normal end or after closing mid-answer", async () => {
    vi.useFakeTimers();
    try {
      const dialog = open();
      await act(async () => ask());
      const id = ipc.testRagAnswer.mock.calls[0][3];
      act(() => {
        events.onStreamToken.mock.calls[0][0]({ request_id: id, token: "Finished" });
        events.onStreamEnd.mock.calls[0][0]({ request_id: id, latency_ms: 10, total_tokens: 9 });
        vi.advanceTimersByTime(1200);
      });
      expect(screen.getByText("Finished")).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => ask());
      const previous = ipc.testRagAnswer.mock.calls[1][3];
      dialog.rerender(<TestSearchDialog isOpen={false} onClose={vi.fn()} />);
      dialog.rerender(<TestSearchDialog isOpen onClose={vi.fn()} />);
      act(() => {
        events.onStreamToken.mock.calls[1][0]({ request_id: previous, token: "Delayed" });
        vi.advanceTimersByTime(1200);
      });
      expect(screen.queryByText("Delayed")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(off).toHaveBeenCalledTimes(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores an earlier search after closing and reopening the view", async () => {
    let finish!: (rows: RagSearchResult[]) => void;
    ipc.testRagSearch.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const dialog = open();
    ask();
    dialog.unmount();
    open();
    await act(async () => ask());
    await act(async () => finish([{ ...chunk, source_file: "old.md" }]));
    expect(screen.queryByText("old.md")).toBeNull();
    expect(screen.getByText("price.md")).toBeVisible();
    expect(ipc.testRagAnswer).toHaveBeenCalledOnce();
  });

  it("expands all lines by keyboard and copies the original text without toggling expansion", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    open();
    await act(async () => ask());
    const toggle = screen.getByRole("button", { name: /price.md/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const paragraph = screen.getByText(/Last line/);
    expect(paragraph.textContent).toBe(chunk.text);
    expect(paragraph.className).not.toMatch(/clamp|truncate/);
    const copy = screen.getByRole("button", { name: "Copy chunk" });
    await user.click(copy);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not copy");
    await user.click(copy);
    await waitFor(() => expect(write).toHaveBeenNthCalledWith(2, chunk.text));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
