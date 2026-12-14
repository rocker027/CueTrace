// The meeting's documents: picked by the user, read by the backend, held in memory
// for this meeting only (never indexed or saved).

import { radarPickDocuments } from "../lib/ipc";
import { backendMessageOf } from "../lib/backendMessage";
import { useMeetingStore } from "../stores/meetingStore";
import { useRadarStore, type RadarDocError } from "../stores/radarStore";
import { buildDocument, type RadarDocument } from "./documents";

/** Same as the backend's limit for one meeting. */
export const MAX_RADAR_DOCUMENTS = 20;
export const TOO_MANY = "radar.tooManyDocuments";

/** `documents` with `fresh` in place of the ones read from the same file. */
export function mergeDocuments(documents: readonly RadarDocument[], fresh: readonly RadarDocument[]): RadarDocument[] {
  const byPath = new Map(documents.map((d) => [d.path, d]));
  for (const d of fresh) byPath.set(d.path, d);
  return [...byPath.values()];
}

function errorCode(err: unknown): string {
  return backendMessageOf(err)?.code || (err instanceof Error ? err.message : String(err));
}

/** Add or refresh material from a new native picker selection. */
export async function pickDocuments(): Promise<void> {
  const meeting = useMeetingStore.getState().activeMeeting?.id;
  let read;
  try {
    read = await radarPickDocuments();
  } catch (err) {
    if (meeting !== useMeetingStore.getState().activeMeeting?.id) return;
    useRadarStore.getState().setDocuments(useRadarStore.getState().documents, [{ path: "", error: errorCode(err) }]);
    return;
  }
  if (read.length === 0 || meeting !== useMeetingStore.getState().activeMeeting?.id) return;
  const store = useRadarStore.getState();
  const paths = new Set([...store.documents.map((doc) => doc.path), ...read.map((file) => file.path)]);
  if (paths.size > MAX_RADAR_DOCUMENTS) {
    store.setDocuments(store.documents, [{ path: "", error: TOO_MANY }]);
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
  const kept = store.documents.filter((d) => !failed.has(d.path));
  store.setDocuments(mergeDocuments(kept, fresh), errors);
}

export function removeDocument(id: string): void {
  const { documents, docErrors } = useRadarStore.getState();
  useRadarStore.getState().setDocuments(documents.filter((d) => d.id !== id), docErrors);
}
