import { useEffect, useMemo, useRef } from "react";
import { useAudioPlayerStore } from "@/stores/audioPlayerStore";
import { findActiveSegmentIndex } from "@/lib/activeSegment";

/** Play along the same ordered, elapsed-time axis as the transcript timeline.
 * Reading the clock through subscribe avoids re-rendering the list on every tick. */
export function useAudioTranscriptSync(
  entries: readonly { time: number; segment: { id: string } }[],
  recordingOffsetMs: number,
  scrollToSegment: (segmentId: string) => void,
): string | null {
  const isPlaying = useAudioPlayerStore((s) => s.isPlaying);
  const activeSegmentId = useAudioPlayerStore((s) => s.activeSegmentId);
  const startsMs = useMemo(() => entries.map(entry => entry.time), [entries]);
  const scrollToSegmentRef = useRef(scrollToSegment);
  scrollToSegmentRef.current = scrollToSegment;

  // Leave the last highlight in place when paused.
  useEffect(() => {
    if (!isPlaying) return;

    const update = () => {
      const { currentTimeMs, activeSegmentId: current, setActiveSegmentId } =
        useAudioPlayerStore.getState();
      const idx = findActiveSegmentIndex(startsMs, currentTimeMs + recordingOffsetMs);
      const id = idx >= 0 ? entries[idx].segment.id : null;
      if (id !== current) setActiveSegmentId(id);
    };

    update();
    return useAudioPlayerStore.subscribe((state, previous) => {
      if (state.isPlaying && state.currentTimeMs !== previous.currentTimeMs) update();
    });
  }, [isPlaying, entries, startsMs, recordingOffsetMs]);

  useEffect(() => {
    if (!isPlaying || !activeSegmentId) return;
    // A resume or a new recording can replace a stale highlight in the effect above.
    if (activeSegmentId === useAudioPlayerStore.getState().activeSegmentId) {
      scrollToSegmentRef.current(activeSegmentId);
    }
  }, [activeSegmentId, isPlaying]);

  return activeSegmentId;
}
