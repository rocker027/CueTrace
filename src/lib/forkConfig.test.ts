import { describe, expect, it } from "vitest";
import tauriConf from "../../src-tauri/tauri.conf.json";
import { AUTOMATIC_UPDATE_CHECKS } from "../hooks/useUpdater";

// CueTrace is a fork of NexQ: it must never pull NexQ's releases over itself
// or share NexQ's data folder.
describe("fork configuration", () => {
  it("runs under its own identifier", () => {
    expect(tauriConf.identifier).toBe("com.cuetrace.app");
  });

  it("has no updater endpoint and never checks on its own", () => {
    expect(tauriConf.plugins.updater.endpoints).toEqual([]);
    expect(AUTOMATIC_UPDATE_CHECKS).toBe(false);
  });
});
