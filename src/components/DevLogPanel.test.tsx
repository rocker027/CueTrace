import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevLogFullPage } from "./DevLogPanel";
import { useDevLogStore } from "../stores/devLogStore";

afterEach(() => {
  cleanup();
  useDevLogStore.getState().clear();
  vi.restoreAllMocks();
});

describe("the diagnostic log", () => {
  it("does not format the other 499 timestamps again when a live status changes", () => {
    const when = new Date(2026, 0, 2, 12, 30);
    let reads = 0;
    const entries = Array.from({ length: 500 }, (_, id) => ({
      id, level: "info", source: "audio", message: "status " + id,
      replaceKey: id === 499 ? "level" : undefined,
      get timestamp() { reads++; return when; },
    }));
    useDevLogStore.setState({ entries });
    render(<DevLogFullPage />);
    expect(screen.getByText("status 499")).toBeVisible();
    reads = 0;
    act(() => useDevLogStore.getState().addEntry("info", "audio", "updated", "level"));
    expect(screen.getByText("updated")).toBeVisible();
    expect(reads).toBeLessThanOrEqual(2);
  });

  it("identifies the filter, copies only visible rows and reports errors even in the detached window", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    render(<DevLogFullPage />);
    const copy = screen.getByRole("button", { name: "Copy all" });
    expect(copy).toBeDisabled();
    act(() => {
      useDevLogStore.getState().addEntry("info", "audio", "Microphone updated");
      useDevLogStore.getState().addEntry("info", "stt", "Speech ready");
    });
    const audio = screen.getByRole("button", { name: /audio/i });
    await user.click(audio);
    expect(audio).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /all/i, pressed: false })).toHaveTextContent(/all/i);
    await user.click(copy);
    expect(write).toHaveBeenCalledWith(expect.stringContaining("Microphone updated"));
    expect(write.mock.calls[0][0]).not.toContain("Speech ready");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not copy");
    await user.click(copy);
    expect(await screen.findByRole("status")).toHaveTextContent("Copied");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(copy).toBeDisabled();
    expect(screen.queryByText("Copied")).toBeNull();
  });
});
