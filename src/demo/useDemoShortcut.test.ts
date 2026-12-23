import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDemoStore } from "./demoStore";
import { useDemoShortcut } from "./useDemoShortcut";

const exit = vi.hoisted(() => vi.fn());
vi.mock("./demoEngine", () => ({ exitDemo: exit }));

afterEach(() => {
  cleanup();
  exit.mockClear();
  useDemoStore.setState(useDemoStore.getInitialState(), true);
});

function toggle(init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, shiftKey: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("demo shortcut", () => {
  it("opens and closes the picker once per press and leaves composition alone", () => {
    renderHook(useDemoShortcut);
    expect(toggle({ isComposing: true })).toBe(false);
    expect(toggle()).toBe(true);
    expect(toggle({ repeat: true })).toBe(false);
    expect(useDemoStore.getState().pickerOpen).toBe(true);
    expect(toggle()).toBe(true);
    expect(useDemoStore.getState().pickerOpen).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it("exits the current demo only", async () => {
    renderHook(useDemoShortcut);
    useDemoStore.getState().activate("example", "play");
    expect(toggle()).toBe(true);
    await waitFor(() => expect(exit).toHaveBeenCalledOnce());
    exit.mockClear();
    await act(async () => {
      toggle();
      useDemoStore.getState().deactivate();
      useDemoStore.getState().activate("new", "play");
      await vi.dynamicImportSettled();
    });
    expect(exit).not.toHaveBeenCalled();
  });
});
