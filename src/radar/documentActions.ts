// The meeting's documents: picked by the user, read by the backend, held in memory
// for this meeting only (never indexed or saved).

import i18n from "i18next";
import { radarReadDocuments } from "../lib/ipc";
import { backendMessageOf } from "../lib/backendMessage";
import { useRadarStore, type RadarDocError } from "../stores/radarStore";
import { buildDocument, type RadarDocument } from "./documents";

/** Same as the backend's limit for one meeting. */
export const MAX_RADAR_DOCUMENTS = 20;
export const RADAR_FILE_TYPES = ["md", "markdown", "txt"];
export const TOO_MANY = "radar.tooManyDocuments";

/** Asks the user for Markdown or text files. Null when they chose none or the picker failed (said in the panel). */
export async function pickDocumentPaths(): Promise<string[] | null> {
  let picked: string | string[] | null;
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    picked = await open({
      multiple: true,
      directory: false,
      title: i18n.t("overlay:radar.docs.pickTitle"),
      filters: [{ name: i18n.t("overlay:radar.docs.fileKind"), extensions: RADAR_FILE_TYPES }],
    });
  } catch (err) {
    useRadarStore.getState().setDocuments(useRadarStore.getState().documents, [{ path: "", error: errorCode(err) }]);
    return null;
  }
  if (!picked) return null;
  const paths = Array.isArray(picked) ? picked : [picked];
  return paths.length ? paths : null;
}

/** `documents` with `fresh` in place of the ones read from the same file. */
export function mergeDocuments(documents: readonly RadarDocument[], fresh: readonly RadarDocument[]): RadarDocument[] {
  const byPath = new Map(documents.map((d) => [d.path, d]));
  for (const d of fresh) byPath.set(d.path, d);
  return [...byPath.values()];
}

function errorCode(err: unknown): string {
  return backendMessageOf(err)?.code || (err instanceof Error ? err.message : String(err));
}

/** Reads `paths` and adds them; a file read before is replaced by what it says now. */
export async function addDocuments(paths: readonly string[]): Promise<void> {
  const known = new Set(useRadarStore.getState().documents.map((d) => d.path));
  const total = new Set([...known, ...paths]).size;
  if (total > MAX_RADAR_DOCUMENTS) {
    useRadarStore.getState().setDocuments(useRadarStore.getState().documents, [{ path: "", error: TOO_MANY }]);
    return;
  }
  let read;
  try {
    read = await radarReadDocuments([...paths]);
  } catch (err) {
    useRadarStore.getState().setDocuments(useRadarStore.getState().documents, [{ path: "", error: errorCode(err) }]);
    return;
  }
  const fresh: RadarDocument[] = [];
  const errors: RadarDocError[] = [];
  for (const file of read) {
    if (file.text !== null && !file.error) fresh.push(buildDocument(file.path, file.text));
    else errors.push({ path: file.path, error: file.error ?? "radar.unreadable" });
  }
  // Read against the list as it is now: another add may have finished meanwhile. A file that
  // can no longer be read leaves, so no answer quotes what it used to say.
  const failed = new Set(errors.map((e) => e.path));
  const kept = useRadarStore.getState().documents.filter((d) => !failed.has(d.path));
  useRadarStore.getState().setDocuments(mergeDocuments(kept, fresh), errors);
}

/** Reads every document again, so an answer cites what the files say now. */
export async function rereadDocuments(): Promise<void> {
  const paths = useRadarStore.getState().documents.map((d) => d.path);
  if (paths.length) await addDocuments(paths);
}

export function removeDocument(id: string): void {
  const { documents, docErrors } = useRadarStore.getState();
  useRadarStore.getState().setDocuments(documents.filter((d) => d.id !== id), docErrors);
}
