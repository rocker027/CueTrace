import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAudioDevices } from "../../lib/ipc";
import { WelcomeStep } from "./WelcomeStep";

vi.mock("../../lib/ipc", () => ({ listAudioDevices: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(listAudioDevices).mockResolvedValue({ inputs: [], outputs: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("welcome checks", () => {
  it("starts both local checks together, reports partial results, and completes without animation timers", async () => {
    let finish!: (response: Response) => void;
    const studio = new Promise<Response>((resolve) => { finish = resolve; });
    const fetch = vi.fn(async (url: string) => url.includes("1234")
      ? studio
      : Response.json({ models: [{ name: "llama" }] }));
    vi.stubGlobal("fetch", fetch);
    const done = vi.fn();
    render(<StrictMode><WelcomeStep onDetectionComplete={done} /></StrictMode>);
    await act(async () => {});
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(["http://localhost:11434/api/tags", "http://localhost:1234/v1/models"].sort());
    expect(listAudioDevices).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Running with 1 model")).toBeVisible();
    expect(done).not.toHaveBeenCalled();
    await act(async () => finish(Response.json({ data: [{ id: "local" }, { id: "another" }] })));
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({
      audioDevices: { inputs: [], outputs: [] },
      ollamaRunning: true, ollamaModels: ["llama"],
      lmStudioRunning: true, lmStudioModels: ["local", "another"],
    });
  });

  it("bounds stalled checks and preserves completed results even if a device never responds", async () => {
    vi.mocked(listAudioDevices).mockReturnValue(new Promise(() => {}));
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", (url: string, { signal }: RequestInit) => {
      if (url.includes("1234")) return Promise.resolve(Response.json({ data: [] }));
      signals.push(signal!);
      return new Promise(() => {});
    });
    const done = vi.fn();
    render(<WelcomeStep onDetectionComplete={done} />);
    await act(async () => vi.advanceTimersByTimeAsync(3001));
    expect(done).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ audioDevices: null, ollamaRunning: false, lmStudioRunning: true }));
    expect(signals[0].aborted).toBe(true);
  });

  it("aborts pending requests on close and ignores late completions", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", (_url: string, { signal }: RequestInit) => {
      signals.push(signal!);
      return new Promise(() => {});
    });
    const done = vi.fn();
    const { unmount } = render(<WelcomeStep onDetectionComplete={done} />);
    await act(async () => {});
    unmount();
    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(done).not.toHaveBeenCalled();
  });
});
