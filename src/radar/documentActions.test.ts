import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../lib/ipc", () => ({ radarReadDocuments: files.read }));

import type { RadarDocumentText } from "../lib/types";
import { DEFAULT_RADAR_SETTINGS, useRadarStore } from "../stores/radarStore";
import { MAX_RADAR_DOCUMENTS, TOO_MANY, addDocuments, removeDocument, rereadDocuments } from "./documentActions";
import { REPORT_A, REPORT_B } from "./fixtures";

const ok = (path: string, text: string): RadarDocumentText => ({ path, name: path.split("/").pop()!, text, error: null });
const bad = (path: string, error: string): RadarDocumentText => ({ path, name: path.split("/").pop()!, text: null, error });
const docs = () => useRadarStore.getState().documents;
const errors = () => useRadarStore.getState().docErrors;

beforeEach(() => {
  files.read.mockReset();
  useRadarStore.setState({ cards: [], selectedId: null, unread: [], documents: [], docErrors: [], settings: DEFAULT_RADAR_SETTINGS });
});

describe("meeting documents", () => {
  it("adds what can be read and says which files could not be", async () => {
    files.read.mockResolvedValue([ok("/m/a.md", REPORT_A), bad("/m/b.pdf", "radar.notText")]);
    await addDocuments(["/m/a.md", "/m/b.pdf"]);
    expect(docs().map((d) => d.path)).toEqual(["/m/a.md"]);
    expect(errors()).toEqual([{ path: "/m/b.pdf", error: "radar.notText" }]);
  });

  it("replaces a file read again with what it says now (new version)", async () => {
    files.read.mockResolvedValueOnce([ok("/m/a.md", REPORT_A)]);
    await addDocuments(["/m/a.md"]);
    const before = docs()[0].version;
    files.read.mockResolvedValueOnce([ok("/m/a.md", REPORT_B)]);
    await rereadDocuments();
    expect(docs()).toHaveLength(1);
    expect(docs()[0].version).not.toBe(before);
    expect(files.read).toHaveBeenLastCalledWith(["/m/a.md"]);
  });

  it("drops a file that can no longer be read, so nothing quotes its old text", async () => {
    files.read.mockResolvedValueOnce([ok("/m/a.md", REPORT_A), ok("/m/b.md", REPORT_B)]);
    await addDocuments(["/m/a.md", "/m/b.md"]);
    files.read.mockResolvedValueOnce([bad("/m/a.md", "radar.unreadable"), ok("/m/b.md", REPORT_B)]);
    await rereadDocuments();
    expect(docs().map((d) => d.path)).toEqual(["/m/b.md"]);
    expect(errors()).toEqual([{ path: "/m/a.md", error: "radar.unreadable" }]);
  });

  it("refuses more than the limit before reading anything", async () => {
    const paths = Array.from({ length: MAX_RADAR_DOCUMENTS + 1 }, (_, i) => `/m/${i}.md`);
    await addDocuments(paths);
    expect(files.read).not.toHaveBeenCalled();
    expect(errors()).toEqual([{ path: "", error: TOO_MANY }]);
  });

  it("shows the backend's refusal and keeps the documents it had", async () => {
    files.read.mockResolvedValueOnce([ok("/m/a.md", REPORT_A)]);
    await addDocuments(["/m/a.md"]);
    files.read.mockRejectedValueOnce({ code: "radar.tooManyDocuments", params: { max: 20 }, message: "too many" });
    await addDocuments(["/m/b.md"]);
    expect(docs()).toHaveLength(1);
    expect(errors()).toEqual([{ path: "", error: "radar.tooManyDocuments" }]);
  });

  it("removes one document and keeps the rest", async () => {
    files.read.mockResolvedValueOnce([ok("/m/a.md", REPORT_A), ok("/m/b.md", REPORT_B)]);
    await addDocuments(["/m/a.md", "/m/b.md"]);
    removeDocument(docs()[0].id);
    expect(docs().map((d) => d.path)).toEqual(["/m/b.md"]);
  });
});
