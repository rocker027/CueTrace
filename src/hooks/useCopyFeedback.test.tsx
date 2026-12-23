import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCopyFeedback } from "./useCopyFeedback";

const write = vi.hoisted(() => vi.fn());
vi.mock("../lib/clipboard", () => ({ writeClipboard: write }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("copy feedback", () => {
  it("ignores a late success after a newer failure and never labels a different note as copied", async () => {
    let finish!: (copied: boolean) => void;
    const wait = () => new Promise<boolean>((resolve) => { finish = resolve; });
    write.mockImplementationOnce(wait).mockResolvedValueOnce(false).mockImplementationOnce(wait);
    const view = renderHook((scope: string) => useCopyFeedback(scope), { initialProps: "note1" });
    act(() => { void view.result.current.copy("first", "a"); });
    await act(async () => view.result.current.copy("second", "b"));
    expect(view.result.current.failed).toBe(true);
    await act(async () => finish(true));
    expect(view.result.current.failed).toBe(true);
    expect(view.result.current.copiedId).toBeNull();
    act(() => { void view.result.current.copy("third", "c"); });
    view.rerender("note2");
    await act(async () => finish(true));
    expect(view.result.current.failed).toBe(false);
    expect(view.result.current.copiedId).toBeNull();
  });

  it("restarts feedback on the next success and cleans up when unmounted", async () => {
    vi.useFakeTimers();
    write.mockResolvedValue(true);
    const view = renderHook(() => useCopyFeedback("results"));
    await act(async () => view.result.current.copy("first", "a"));
    act(() => vi.advanceTimersByTime(1000));
    await act(async () => view.result.current.copy("second", "b"));
    act(() => vi.advanceTimersByTime(1100));
    expect(view.result.current.copiedId).toBe("b");
    act(() => vi.advanceTimersByTime(1000));
    expect(view.result.current.copiedId).toBeNull();
    await act(async () => view.result.current.copy("third", "c"));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
