import { afterEach, describe, expect, it, vi } from "vitest";
import { trackStartupAssets } from "./startupRetry";

function failedLink(path: string, rel = "modulepreload", as = "script") {
  const link = document.createElement("link");
  link.rel = rel;
  link.as = as;
  link.href = path;
  document.head.append(link);
  link.dispatchEvent(new Event("error"));
  link.remove();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("startup retry", () => {
  it("refreshes the failed local scripts once on request, before reloading the page", async () => {
    const bytes = vi.fn().mockResolvedValue(new ArrayBuffer(0));
    const fetch = vi.fn().mockResolvedValue({ arrayBuffer: bytes });
    vi.stubGlobal("fetch", fetch);
    const startup = trackStartupAssets();
    failedLink("/assets/app-deps-Q1w.js");
    failedLink("/assets/app-deps-Q1w.js");
    failedLink("/assets/shell~main-core_3.js", "preload");
    startup.stop();
    failedLink("/assets/unrelated.js");
    expect(fetch).not.toHaveBeenCalled();
    await startup.refresh();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      new URL("/assets/app-deps-Q1w.js", location.href).href,
      new URL("/assets/shell~main-core_3.js", location.href).href,
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ cache: "reload", redirect: "error" });
    }
    expect(bytes).toHaveBeenCalledTimes(2);
  });

  it("ignores other origins, non-script resources and paths outside the built assets", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const startup = trackStartupAssets();
    failedLink("https://other.invalid/assets/main.js");
    failedLink("/assets/app.js?q=x");
    failedLink("/assets/main.js#retry");
    failedLink("/assets/fonts/file.js");
    failedLink("/assets/../main.js");
    failedLink("/assets/app.js", "stylesheet");
    failedLink("/assets/thumbnail.js", "preload", "image");
    failedLink("/assets/doc.txt");
    failedLink("/assets/clip.mp4");
    failedLink("/settings/api.js");
    startup.stop();
    await startup.refresh();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still lets the user reload after a failed request or an unresponsive source", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError("not available"))
      .mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      }));
    vi.stubGlobal("fetch", fetch);
    const startup = trackStartupAssets();
    failedLink("/assets/app.js");
    failedLink("/assets/chunk.js");
    startup.stop();
    const ready = startup.refresh();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(ready).resolves.toBeUndefined();
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
