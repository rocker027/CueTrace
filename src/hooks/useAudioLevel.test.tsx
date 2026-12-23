import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioLevelEvent } from "../lib/types";
import { onAudioLevel } from "../lib/events";
import { useAudioActivity, useAudioLevel } from "./useAudioLevel";

vi.mock("../lib/events", () => ({ onAudioLevel: vi.fn() }));
const listen = vi.mocked(onAudioLevel);

afterEach(() => {
  cleanup();
  listen.mockReset();
});

function send(source: AudioLevelEvent["source"], level: number, peak = level, index = 0) {
  act(() => listen.mock.calls[index][0]({ source, level, peak }));
}

describe("audio levels", () => {
  it("smooths each input independently, lets peaks decay, and ignores the reference channel", async () => {
    const stop = vi.fn();
    listen.mockResolvedValue(stop);
    const { result, unmount } = renderHook(useAudioLevel);
    await act(async () => {});
    const silent = result.current;
    send("SystemReference", 1);
    expect(result.current).toBe(silent);
    send("Mic", 1, 0.95);
    send("Room", 0.6, 0.8);
    send("System", 0.3, 0.7);
    send("Mic", 0.1, 0.4);
    expect(result.current.micLevel).toBeCloseTo(0.24);
    expect(result.current.micPeak).toBeCloseTo(0.95 * 0.95);
    expect(result.current.systemLevel).toBeCloseTo(0.09);
    expect(result.current.systemPeak).toBe(0.7);
    expect(result.current.roomLevel).toBeCloseTo(0.18);
    expect(result.current.roomPeak).toBe(0.8);
    send("Mic", 1);
    expect(result.current.micPeak).toBe(1);
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("does not subscribe while disabled, clears stale activity and restarts at silence", async () => {
    const stop = vi.fn();
    listen.mockResolvedValue(stop);
    const { result, rerender } = renderHook((active) => useAudioActivity(active), { initialProps: false });
    const silence = { micActive: false, systemActive: false, roomActive: false };
    expect(listen).not.toHaveBeenCalled();
    expect(result.current).toEqual(silence);
    rerender(true);
    await act(async () => {});
    send("Room", 1);
    send("System", 0.5);
    send("SystemReference", 1);
    expect(result.current).toEqual({ ...silence, roomActive: true, systemActive: true });
    rerender(false);
    expect(stop).toHaveBeenCalledOnce();
    send("Mic", 1);
    expect(result.current).toEqual(silence);
    rerender(true);
    send("Room", 0, 0, 1);
    expect(result.current).toEqual(silence);
    send("Mic", 0.07, 1, 1);
    expect(result.current.micActive).toBe(true);
    send("Mic", 0, 0, 1);
    expect(result.current.micActive).toBe(false);
  });

  it("does not rerender a status subscriber for a steady signal or steady silence", () => {
    listen.mockResolvedValue(vi.fn());
    const draw = vi.fn();
    renderHook(() => { draw(); return useAudioActivity(true); });
    for (let i = 0; i < 20; i++) send("System", 0);
    expect(draw).toHaveBeenCalledOnce();
    send("Mic", 1);
    draw.mockClear();
    for (let i = 0; i < 40; i++) send("Mic", i % 2 ? 0.8 : 0.7);
    expect(draw).not.toHaveBeenCalled();
  });

  it("releases a late event registration without touching its replacement", async () => {
    let resolve!: (stop: () => void) => void;
    const late = vi.fn();
    const current = vi.fn();
    listen.mockReturnValueOnce(new Promise((ready) => { resolve = ready; })).mockResolvedValue(current);
    const { result, rerender, unmount } = renderHook((active) => useAudioActivity(active), { initialProps: true });
    rerender(false);
    rerender(true);
    send("Mic", 1, 1, 0);
    expect(result.current.micActive).toBe(false);
    send("Room", 1, 1, 1);
    await act(async () => resolve(late));
    expect(late).toHaveBeenCalledOnce();
    expect(current).not.toHaveBeenCalled();
    expect(result.current.roomActive).toBe(true);
    unmount();
    expect(current).toHaveBeenCalledOnce();
  });
});
