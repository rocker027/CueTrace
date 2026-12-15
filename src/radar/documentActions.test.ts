import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ pick: vi.fn() }));
vi.mock("../lib/ipc", () => ({ radarPickDocuments: files.pick }));

import type { RadarDocumentText } from "../lib/types";
import { DEFAULT_RADAR_SETTINGS, useRadarStore } from "../stores/radarStore";
import { MAX_RADAR_DOCUMENTS, TOO_MANY, pickDocuments, removeDocument } from "./documentActions";
import { REPORT_A, REPORT_B } from "./fixtures";

const ok = (path: string, text: string): RadarDocumentText => ({ path, name: path.split("/").pop()!, text, error: null });
const bad = (path: string, error: string): RadarDocumentText => ({ path, name: path.split("/").pop()!, text: null, error });
const docs = () => useRadarStore.getState().documents;
const errors = () => useRadarStore.getState().docErrors;

beforeEach(() => {
  files.pick.mockReset();
  useRadarStore.setState({ cards: [], selectedId: null, unread: [], documents: [], docErrors: [], settings: DEFAULT_RADAR_SETTINGS });
});

describe("meeting documents", () => {
  it("adds what can be read and says which files could not be", async () => {
    files.pick.mockResolvedValue([ok("/m/a.md", REPORT_A), bad("/m/b.pdf", "radar.notText")]);
    await pickDocuments();
    expect(docs().map((d) => d.path)).toEqual(["/m/a.md"]);
    expect(errors()).toEqual([{ path: "/m/b.pdf", error: "radar.notText" }]);
  });

  it("replaces a file read again with what it says now (new version)", async () => {
    files.pick.mockResolvedValueOnce([ok("/m/a.md", REPORT_A)]);
    await pickDocuments();
    const before = docs()[0].version;
    files.pick.mockResolvedValueOnce([ok("/m/a.md", REPORT_B)]);
    await pickDocuments();
    expect(docs()).toHaveLength(1);
    expect(docs()[0].version).not.toBe(before);
    expect(files.pick).toHaveBeenLastCalledWith();
  });

  it("drops a file that can no longer be read, so nothing quotes its old text", async () => {
    files.pick.mockResolvedValueOnce([ok("/m/a.md", REPORT_A), ok("/m/b.md", REPORT_B)]);
    await pickDocuments();
    files.pick.mockResolvedValueOnce([bad("/m/a.md", "radar.unreadable"), ok("/m/b.md", REPORT_B)]);
    await pickDocuments();
    expect(docs().map((d) => d.path)).toEqual(["/m/b.md"]);
    expect(errors()).toEqual([{ path: "/m/a.md", error: "radar.unreadable" }]);
  });

  it("does not add a selection that exceeds the per-meeting limit", async () => {
    files.pick.mockResolvedValueOnce(Array.from({ length: MAX_RADAR_DOCUMENTS }, (_, i) => ok(`/m/${i}.md`, REPORT_A)));
    await pickDocuments();
    files.pick.mockResolvedValueOnce([ok("/m/overflow.md", REPORT_A)]);
    await pickDocuments();
    expect(docs()).toHaveLength(MAX_RADAR_DOCUMENTS);
    expect(errors()).toEqual([{ path: "", error: TOO_MANY }]);
  });

  it("shows the backend's refusal and keeps the documents it had", async () => {
    files.pick.mockResolvedValueOnce([ok("/m/a.md", REPORT_A)]);
    await pickDocuments();
    files.pick.mockRejectedValueOnce({ code: "radar.tooManyDocuments", params: { max: 20 }, message: "too many" });
    await pickDocuments();
    expect(docs()).toHaveLength(1);
    expect(errors()).toEqual([{ path: "", error: "radar.tooManyDocuments" }]);
  });

  it("removes one document and keeps the rest", async () => {
    files.pick.mockResolvedValueOnce([ok("/m/a.md", REPORT_A), ok("/m/b.md", REPORT_B)]);
    await pickDocuments();
    removeDocument(docs()[0].id);
    expect(docs().map((d) => d.path)).toEqual(["/m/b.md"]);
  });
});
