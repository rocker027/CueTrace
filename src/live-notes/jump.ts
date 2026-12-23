// "Jump to that moment": scroll the live transcript to the line spoken at a note's time.
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { TranscriptSegment } from "../lib/types";
import { linesOnScreen, revealSelection } from "../lib/transcriptSelection";
import { showToast } from "../stores/toastStore";
import i18n from "../i18n";
import { meetingBase, relMs } from "../lib/time";

/** Asks the meeting window to show a panel (the dock listens when it supports this). */
export const REVEAL_PANEL_EVENT = "nexq:reveal-panel";

/** The line spoken at or just before `ms` (meeting time), else the first one after it. */
export function segmentAt(segments: TranscriptSegment[], ms: number, startedAt: number | null): TranscriptSegment | null {
  let before: TranscriptSegment | null = null;
  let after: TranscriptSegment | null = null;
  let latest = -Infinity;
  let earliest = Infinity;
  const base = meetingBase(startedAt, segments.map((s) => s.timestamp_ms));
  for (const s of segments) {
    const at = relMs(s.timestamp_ms, base);
    if (at <= ms && at >= latest) {
      before = s;
      latest = at;
    } else if (at > ms && at < earliest) {
      after = s;
      earliest = at;
    }
  }
  return before ?? after;
}

let lastJump = 0;

/** A bookmark anchored to a sentence must follow that id, even in a merged row. */
export function jumpToSegment(id: string | null | undefined): boolean {
  const jump = ++lastJump;
  const meetingId = useMeetingStore.getState().activeMeeting?.id;
  const transcript = useTranscriptStore.getState();
  if (!id || !transcript.segments.some((s) => s.id === id)) {
    showToast(i18n.t("app:selection.notOnScreen"), "info");
    return false;
  }
  // Stop a queued scroll to the end before the dock opens. Keep a useful filter.
  if (transcript.autoScroll) transcript.setAutoScroll(false);
  if (transcript.searchQuery.trim() && !linesOnScreen([id]).length) transcript.setSearchQuery("");
  window.dispatchEvent(new CustomEvent(REVEAL_PANEL_EVENT, { detail: { panel: "transcript" } }));
  requestAnimationFrame(() => {
    if (jump !== lastJump || useMeetingStore.getState().activeMeeting?.id !== meetingId) return;
    revealSelection([id]);
  });
  return true;
}

export function jumpToTranscript(ms: number): boolean {
  const seg = segmentAt(useTranscriptStore.getState().segments, ms, useMeetingStore.getState().meetingStartTime);
  return jumpToSegment(seg?.id);
}
