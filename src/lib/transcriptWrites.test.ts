import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeeting } from "./ipc";
import type { Meeting } from "./types";
import { enqueueTranscriptWrite, pendingTranscriptWrite, readMeetingAfterEdits } from "./transcriptWrites";

vi.mock("./ipc", () => ({ getMeeting: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const snapshot = (title: string) => ({ id: "m", title }) as Meeting;

beforeEach(() => {
  vi.mocked(getMeeting).mockReset().mockResolvedValue(snapshot("saved"));
});

describe("meeting reads and pending transcript edits", () => {
  it("reads after all writes on reopen, including a save submitted while waiting", async () => {
    const first = deferred<void>(), second = deferred<void>();
    const started = vi.fn(() => second.promise);
    const a = enqueueTranscriptWrite("m", () => first.promise);
    const reopened = readMeetingAfterEdits("m");
    const b = enqueueTranscriptWrite("m", started);
    expect(started).not.toHaveBeenCalled();
    first.resolve();
    await a;
    await Promise.resolve();
    expect(started).toHaveBeenCalledTimes(1);
    expect(getMeeting).not.toHaveBeenCalled();
    second.resolve();
    await b;
    expect(await reopened).toEqual(snapshot("saved"));
    expect(getMeeting).toHaveBeenCalledExactlyOnceWith("m");
    expect(pendingTranscriptWrite("m")).toBeUndefined();
  });

  it("retries a stale read even if the intervening write has already finished", async () => {
    const old = deferred<Meeting>();
    vi.mocked(getMeeting).mockReturnValueOnce(old.promise);
    const refreshing = readMeetingAfterEdits("m");
    await enqueueTranscriptWrite("m", async () => {});
    old.resolve(snapshot("outdated"));
    expect(await refreshing).toEqual(snapshot("saved"));
    expect(getMeeting).toHaveBeenCalledTimes(2);
  });

  it("isolates other meetings while one write is blocked", async () => {
    const hold = deferred<void>();
    const write = enqueueTranscriptWrite("m", () => hold.promise);
    const other = vi.fn(async () => {});
    await enqueueTranscriptWrite("different", other);
    await readMeetingAfterEdits("different");
    expect(other).toHaveBeenCalledTimes(1);
    expect(getMeeting).toHaveBeenCalledExactlyOnceWith("different");
    expect(pendingTranscriptWrite("m")).toBeDefined();
    hold.resolve();
    await write;
    expect(pendingTranscriptWrite("m")).toBeUndefined();
  });

  it("reports a rejected operation without breaking the following write or read", async () => {
    const failed = enqueueTranscriptWrite("m", async () => { throw new Error("failed"); });
    const retry = vi.fn(async () => {});
    const saved = enqueueTranscriptWrite("m", retry);
    const reading = readMeetingAfterEdits("m");
    await expect(failed).rejects.toThrow("failed");
    await saved;
    expect(retry).toHaveBeenCalledTimes(1);
    expect(await reading).toEqual(snapshot("saved"));
    expect(pendingTranscriptWrite("m")).toBeUndefined();
  });

  it("also releases the slot when a write throws before returning a promise", async () => {
    const failed = enqueueTranscriptWrite("m", () => { throw new Error("offline"); });
    await expect(failed).rejects.toThrow("offline");
    expect(pendingTranscriptWrite("m")).toBeUndefined();
    expect(await readMeetingAfterEdits("m")).toEqual(snapshot("saved"));
  });

  it("allows a later read to recover after an error", async () => {
    vi.mocked(getMeeting).mockRejectedValueOnce(new Error("unavailable"));
    await expect(readMeetingAfterEdits("m")).rejects.toThrow("unavailable");
    expect(await readMeetingAfterEdits("m")).toEqual(snapshot("saved"));
    expect(getMeeting).toHaveBeenCalledTimes(2);
  });
});
