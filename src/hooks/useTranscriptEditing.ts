import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isImeKey } from "../lib/ime";
import type { MergedSegment } from "../lib/mergeSegments";
import type { RowEditing } from "../launcher/meeting-details/TranscriptRow";
import { getTranscriptEditStatus, reindexMeetingTranscript, restoreTranscriptEdits, setTranscriptLineEdits } from "../lib/ipc";
import type { TranscriptEditStatus, TranscriptLineEdit, TranscriptSegment } from "../lib/types";
import { enqueueTranscriptWrite, pendingTranscriptWrite } from "../lib/transcriptWrites";
import { showToast } from "../stores/toastStore";
import i18n from "../i18n";

/** Search and the AI read the transcript again this long after the last edit. */
export const REINDEX_AFTER_MS = 2500;

/** What changes on one saved line. `null` puts the original back. */
export interface LineChange {
  segment_id: string;
  edit: TranscriptLineEdit | null;
}

/** The edit a saved line has now (null: none). */
export function editOf(seg: TranscriptSegment): TranscriptLineEdit | null {
  if (seg.edited_text == null && !seg.hidden && seg.edited_speaker == null) return null;
  return { edited_text: seg.edited_text ?? null, hidden: !!seg.hidden, edited_speaker: seg.edited_speaker ?? null };
}

/** The lines with `changes` applied (what the screen shows before the file has answered). */
export function applyChanges(transcript: TranscriptSegment[], changes: LineChange[]): TranscriptSegment[] {
  const byId = new Map(changes.map((c) => [c.segment_id, c.edit]));
  return transcript.map((seg) => {
    if (!byId.has(seg.id)) return seg;
    const edit = byId.get(seg.id) ?? null;
    return { ...seg, edited_text: edit?.edited_text ?? null, hidden: !!edit?.hidden, edited_speaker: edit?.edited_speaker ?? null, edited_at: edit ? new Date().toISOString() : null };
  });
}

/** How many lines are edited and how many are removed, as the screen has them. */
export function countEdits(transcript: readonly TranscriptSegment[]): { edited: number; removed: number } {
  let edited = 0;
  let removed = 0;
  for (const seg of transcript) {
    if (!seg.is_final) continue;
    if (seg.hidden) removed++;
    else if (seg.edited_text != null || seg.edited_speaker != null) edited++;
  }
  return { edited, removed };
}

/** The changes that make a row read as `text` (the whole row becomes the first line; the others are emptied). */
export function changesForText(row: MergedSegment, transcript: readonly TranscriptSegment[], text: string): LineChange[] {
  const byId = new Map(transcript.map((s) => [s.id, s]));
  return row.originalIds.map((id, i) => {
    const own = byId.get(id);
    return { segment_id: id, edit: { edited_text: i === 0 ? text : "", hidden: false, edited_speaker: own?.edited_speaker ?? null } };
  });
}

interface Options {
  meetingId: string;
  transcript: TranscriptSegment[];
  setTranscript: (update: (lines: TranscriptSegment[]) => TranscriptSegment[]) => void;
  /** Saved meetings only: false while the meeting is live or in a demo. */
  enabled: boolean;
  /** The transcript tab is showing (Ctrl+Z only works there). */
  active: boolean;
  /** A newly activated transcript invalidates the old Undo stack even if its status cannot be read. */
  versionRevision?: number;
}

export interface TranscriptEditing {
  /** What the rows get; undefined when the meeting cannot be edited. */
  rowEditing: RowEditing | undefined;
  showOriginal: boolean;
  setShowOriginal: (show: boolean) => void;
  status: TranscriptEditStatus | null;
  counts: { edited: number; removed: number };
  saving: boolean;
  canUndo: boolean;
  undo: () => void;
  /** Puts every original line back (the window asks first). */
  restoreAll: () => Promise<void>;
  /** Looks at the saved state again (after a version was switched, or the summary was written). */
  refreshStatus: () => void;
}

/**
 * Editing the saved transcript of a meeting without losing the original. Each change is shown at once and
 * saved beside the original line; if saving fails it is taken back. The last changes can be undone
 * (Ctrl+Z); search and the AI read the transcript again once the user has stopped editing.
 */
export function useTranscriptEditing({ meetingId, transcript, setTranscript, enabled, active, versionRevision }: Options): TranscriptEditing {
  const [original, setShowOriginal] = useState(false);
  const [status, setStatus] = useState<TranscriptEditStatus | null>(null);
  const [undoDepth, setUndoDepth] = useState(0);
  const [saving, setSaving] = useState(false);
  const counts = useMemo(() => countEdits(transcript), [transcript]);
  const showOriginal = original && counts.edited + counts.removed > 0;
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;

  // A closed editor can still finish writes for its own meeting. It must not
  // publish their history, status or rollbacks into a different editor.
  const session = useMemo(() => ({
    open: false,
    request: 0,
    version: undefined as string | null | undefined,
    history: [] as LineChange[][],
    saved: new Map<string, TranscriptLineEdit | null>(),
    latest: new Map<string, LineChange>(),
    dirty: false,
    timer: undefined as number | undefined,
  }), [meetingId, enabled, versionRevision]);

  const flushReindex = useCallback(() => {
    window.clearTimeout(session.timer);
    if (!session.dirty || session.latest.size) return;
    session.dirty = false;
    reindexMeetingTranscript(meetingId).catch((err) => console.warn("[transcript] could not refresh search for the edits:", err));
  }, [meetingId, session]);

  const acceptStatus = useCallback((next: TranscriptEditStatus) => {
    if (session.version !== undefined && session.version !== next.active_version_id) {
      session.history.length = 0;
      setUndoDepth(0);
      setShowOriginal(false);
    }
    session.version = next.active_version_id;
    setStatus(next);
  }, [session]);

  const refreshStatus = useCallback(async () => {
    if (!enabled) return;
    const request = ++session.request;
    const current = () => session.open && request === session.request;
    const pending = pendingTranscriptWrite(meetingId);
    if (pending) await pending;
    if (!current()) return;
    try {
      const next = await getTranscriptEditStatus(meetingId);
      if (current()) acceptStatus(next);
    } catch {
      if (current()) setStatus(null);
    }
  }, [enabled, session, meetingId, acceptStatus]);

  useLayoutEffect(() => {
    session.open = true;
    setSaving(false);
    setUndoDepth(0);
    setShowOriginal(false);
    setStatus(null);
    void refreshStatus();
    return () => {
      session.open = false;
      flushReindex();
    };
  }, [session, refreshStatus, flushReindex]);

  useEffect(() => {
    if (!saving && !showOriginal) setShowOriginal(false);
  }, [showOriginal, saving]);

  const apply = useCallback(
    async (changes: LineChange[], kind: "edit" | "undo" | "restore") => {
      if (!changes.length || !enabled || !session.open) return;
      if (kind !== "edit" && session.latest.size) return;
      // Remember the confirmed value only once per outstanding line. A newer
      // keystroke is displayed immediately even if an earlier save is slow.
      const pending = new Set(changes.map(c => c.segment_id));
      for (const line of transcriptRef.current) {
        if (pending.has(line.id) && !session.saved.has(line.id)) session.saved.set(line.id, editOf(line));
      }
      for (const change of changes) session.latest.set(change.segment_id, change);
      setSaving(true);
      setTranscript((lines) => applyChanges(lines, changes));

      await enqueueTranscriptWrite(meetingId, async () => {
        // Build Undo from confirmed values when this operation actually starts.
        const before = changes.map(({ segment_id }) => ({ segment_id, edit: session.saved.get(segment_id) ?? null }));
        try {
          const next = kind === "restore"
            ? await restoreTranscriptEdits(meetingId)
            : await setTranscriptLineEdits(meetingId, changes);
          for (const change of changes) session.saved.set(change.segment_id, change.edit);
          session.dirty = kind !== "restore"; // Restore already refreshes the index.
          if (session.open) {
            session.request++;
            acceptStatus(next);
            if (kind === "edit") session.history.push(before);
            if (kind === "undo") session.history.pop();
            if (kind === "restore") {
              session.history.length = 0;
              setShowOriginal(false);
            }
            setUndoDepth(session.history.length);
          }
        } catch (err) {
          const restore = kind === "restore";
          console.error(restore ? "[transcript] restore all failed:" : "[transcript] edit failed:", err);
          const rollback = before.filter((item, i) => session.latest.get(item.segment_id) === changes[i]);
          if (session.open && rollback.length) setTranscript(lines => applyChanges(lines, rollback));
          showToast(i18n.t(restore ? "app:transcriptEdit.restoreFailed" : "app:transcriptEdit.saveFailed"), "error");
        } finally {
          for (const change of changes) {
            if (session.latest.get(change.segment_id) === change) {
              session.latest.delete(change.segment_id);
              session.saved.delete(change.segment_id);
            }
          }
          if (!session.latest.size) {
            if (session.open) setSaving(false);
            window.clearTimeout(session.timer);
            if (!session.open) flushReindex();
            else if (session.dirty) session.timer = window.setTimeout(flushReindex, REINDEX_AFTER_MS);
          }
        }
      });
    },
    [session, enabled, meetingId, setTranscript, acceptStatus, flushReindex],
  );

  const onSave = useCallback(
    (row: MergedSegment, text: string) => {
      const next = text.trim();
      if (next === row.text.trim()) return;
      if (next === "") {
        // A line with nothing in it is a line taken out.
        void apply(row.originalIds.map((id) => ({ segment_id: id, edit: { edited_text: null, hidden: true, edited_speaker: transcriptRef.current.find((s) => s.id === id)?.edited_speaker ?? null } })), "edit");
        return;
      }
      if (next === row.originalText.trim()) {
        void apply(row.originalIds.map((id) => ({ segment_id: id, edit: null })), "edit");
        return;
      }
      void apply(changesForText(row, transcriptRef.current, next), "edit");
    },
    [apply],
  );

  const onHide = useCallback(
    (row: MergedSegment) => {
      void apply(
        row.originalIds.map((id) => {
          const own = transcriptRef.current.find((s) => s.id === id);
          return { segment_id: id, edit: { edited_text: own?.edited_text ?? null, hidden: true, edited_speaker: own?.edited_speaker ?? null } };
        }),
        "edit",
      );
    },
    [apply],
  );

  const onRestore = useCallback(
    (row: MergedSegment) => {
      void apply(row.originalIds.map((id) => ({ segment_id: id, edit: null })), "edit");
    },
    [apply],
  );

  const undo = useCallback(() => {
    const last = session.history[session.history.length - 1];
    if (last) void apply(last, "undo");
  }, [apply, session]);

  const restoreAll = useCallback(async () => {
    const all = transcriptRef.current
      .filter((line) => editOf(line) !== null)
      .map((line) => ({ segment_id: line.id, edit: null }));
    await apply(all, "restore");
  }, [apply]);

  // Ctrl+Z (Cmd+Z) undoes the last change while the transcript is showing and nothing is being typed.
  useEffect(() => {
    if (!enabled || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isImeKey(e)) return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (session.latest.size || session.history.length === 0) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, active, undo, session]);

  const rowEditing = useMemo<RowEditing | undefined>(() => (enabled ? { showOriginal, onSave, onHide, onRestore } : undefined), [enabled, showOriginal, onSave, onHide, onRestore]);
  return { rowEditing, showOriginal, setShowOriginal, status, counts, saving, canUndo: !saving && undoDepth > 0, undo, restoreAll, refreshStatus };
}
