import { Fragment, useRef, useEffect, useLayoutEffect, useMemo, useState, useCallback } from "react";
import { isImeKey } from "../../lib/ime";
import { formatShortcut } from "../../lib/shortcutLabel";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { focusAndMarkRow, focusMovedFrom } from "./momentIndex";
import type { TranscriptSegment, SpeakerIdentity, MeetingBookmark, TranslationResult, TranslationDisplayMode } from "../../lib/types";
import type { TranscriptSearchState } from "../../hooks/useTranscriptSearch";
import { useAudioPlayerStore } from "../../stores/audioPlayerStore";
import { useAudioTranscriptSync } from "../../hooks/useAudioTranscriptSync";
import { transcriptBase, relMs } from "../../lib/time";
import {
  formatTimestamp,
  getSpeakerColor,
} from "../../lib/utils";
import type { MergedSegment } from "../../lib/mergeSegments";
import { FileText, Globe, RefreshCw, Eye, EyeOff } from "lucide-react";
import { Button, Dialog } from "../../ui";
import { TranscriptContextMenu, transcriptMenuPosition, type TranscriptMenuPosition } from "../../overlay/TranscriptContextMenu";
import { addMeetingBookmark, deleteMeetingBookmark, updateMeetingBookmark } from "../../lib/ipc";
import { showToast } from "../../stores/toastStore";
import { useConfigStore } from "../../stores/configStore";
import { timelineEntries } from "./timelineIndex";
import { TranscriptTimeline } from "./TranscriptTimeline";
import { TranscriptRow, type RowEditing } from "./TranscriptRow";
import { remoteKeyOf, remoteSpeakerColor } from "../../lib/speakerLabels";
import { remoteSpeakerDisplayName, speakerDisplayName, speakerSideDisplayLabel } from "../../lib/displayNames";
import i18n, { useT } from "../../i18n";
import { ActionTip } from "./ActionTip";

interface TranscriptViewProps {
  segments: TranscriptSegment[];
  /** `segments` merged by `mergeConsecutiveSegments` (memoized by the caller) */
  mergedSegments: MergedSegment[];
  /** False while the transcript tab is hidden (kept mounted); pauses auto-scroll */
  isVisible?: boolean;
  search: TranscriptSearchState;
  meetingStartTime?: number;
  /** Recording offset in ms — used for audio-transcript sync */
  recordingOffsetMs?: number;
  /** Saved speakers from meeting — used for post-meeting label/color resolution */
  speakers?: SpeakerIdentity[];
  /** Bookmarks for this meeting — read from meeting data */
  bookmarks?: MeetingBookmark[];
  /** Meeting ID for IPC bookmark mutations */
  meetingId?: string;
  /** Callback to update parent state after bookmark mutations */
  onBookmarksChanged?: (bookmarks: MeetingBookmark[]) => void;
  /** Raw segment index to scroll to (from speaker timeline / bookmark navigation) */
  initialScrollToIndex?: number | null;
  /** Called after the initial scroll is handled */
  onScrollHandled?: () => void;
  /** Translations map: segmentId → TranslationResult */
  translations?: Map<string, TranslationResult>;
  /** Set of segment IDs currently being translated */
  translatingSegments?: Set<string>;
  /** Current translation display mode */
  translationDisplayMode?: TranslationDisplayMode;
  /** Current target language from translation settings */
  currentTargetLang?: string;
  /** Whether translations are visible (eye toggle) */
  showTranslations?: boolean;
  /** Callback for on-demand per-segment translation */
  onTranslateSegment?: (segmentId: string, text: string) => void;
  /** Callback for retranslating a mismatched segment */
  onRetranslateSegment?: (segmentId: string, text: string) => void;
  /** Translation toolbar props (merged into bottom bar) */
  showToolbar?: boolean;
  translatedCount?: number;
  totalSegments?: number;
  mismatchedCount?: number;
  onDisplayModeChange?: (mode: TranslationDisplayMode) => void;
  onRetranslateAll?: () => void;
  onToggleTranslationVisibility?: () => void;
  retranslating?: boolean;
  /** Rename a remote speaker (`them:<tag>`); every line with that tag follows. */
  onRenameSpeaker?: (speakerKey: string, name: string) => void;
  /** Saved meetings only: edit, remove and restore lines. */
  editing?: RowEditing;
}

// Virtualized list tuning. Rows are measured once mounted; the estimate only
// sizes rows that have not been rendered yet (a one-line row is ~44 px).
const ESTIMATED_ROW_HEIGHT = 48;
const LIST_PADDING_Y = 8; // matches the former `py-2` wrapper
const OVERSCAN_ROWS = 8;
const MANUAL_SCROLL_COOLDOWN_MS = 5000;

export function TranscriptView({ segments, mergedSegments, isVisible = true, search, meetingStartTime, recordingOffsetMs = 0, speakers, bookmarks, meetingId, onBookmarksChanged, initialScrollToIndex, onScrollHandled, translations, translatingSegments, translationDisplayMode, currentTargetLang, showTranslations = true, onTranslateSegment, onRetranslateSegment, showToolbar, translatedCount = 0, totalSegments = 0, mismatchedCount = 0, onDisplayModeChange, onRetranslateAll, onToggleTranslationVisibility, retranslating, onRenameSpeaker, editing }: TranscriptViewProps) {
  const t = useT("meetingTranscript");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<(TranscriptMenuPosition & { segmentId: string }) | null>(null);
  const [noteEdit, setNoteEdit] = useState<{ bookmarkId: string; note: string; status?: "saving" | "failed" } | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  // Typeset settings — shared with meeting overlay
  const transcriptFontSize = useConfigStore((s) => s.transcriptFontSize);
  const transcriptTextColor = useConfigStore((s) => s.transcriptTextColor);
  const translationFontSize = useConfigStore((s) => s.translationFontSize);
  const translationTextColor = useConfigStore((s) => s.translationTextColor);

  // Raw segment id → merged index (every original id of a merged row maps to it)
  const mergedIndexById = useMemo(() => {
    const map = new Map<string, number>();
    mergedSegments.forEach((seg, i) => {
      for (const id of seg.originalIds) map.set(id, i);
    });
    return map;
  }, [mergedSegments]);

  // Keep a focused editor alive across virtual window changes. Removing a
  // textarea from the DOM can discard the draft without firing blur.
  const [editorId, setEditorId] = useState<string | null>(null);
  const editorIndex = editorId == null ? undefined : mergedIndexById.get(editorId);
  const rangeExtractor = useCallback((range: Range) => {
    const rows = defaultRangeExtractor(range);
    if (editorIndex !== undefined) {
      if (editorIndex < rows[0]) rows.unshift(editorIndex);
      else if (editorIndex > rows[rows.length - 1]) rows.push(editorIndex);
    }
    return rows;
  }, [editorIndex]);

  // ── Virtualized rows ──
  const getItemKey = useCallback((i: number) => mergedSegments[i]?.id || i, [mergedSegments]);
  const virtualizer = useVirtualizer({
    count: mergedSegments.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    getItemKey,
    rangeExtractor,
    // A wrapped line can grow after reaching the end of the estimated list.
    anchorTo: "end",
    overscan: OVERSCAN_ROWS,
    paddingStart: LIST_PADDING_Y,
    paddingEnd: LIST_PADDING_Y,
  });

  // A focused row can disappear entirely when its new text is short enough
  // to join the preceding line. Return focus to the surviving row only if
  // the browser lost it, never over the user's next destination.
  const removedFocus = useRef<string | null>(null);
  const rememberRemovedFocus = useCallback((id: string) => { removedFocus.current = id; }, []);
  useLayoutEffect(() => {
    const id = removedFocus.current;
    removedFocus.current = null;
    if (!id || !isVisible || document.activeElement !== document.body) return;
    const index = mergedIndexById.get(id);
    if (index !== undefined) {
      scrollRef.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"] [data-line-primary]`)?.focus();
    }
  });

  // A key can close an offscreen editor before the browser has focused its
  // next control. Keep the row for that handoff, including the blur that saves.
  const releaseFrame = useRef<number | null>(null);
  useLayoutEffect(() => () => {
    if (releaseFrame.current != null) cancelAnimationFrame(releaseFrame.current);
  }, []);
  const trackEditorFocus = (target: HTMLElement | null) => {
    if (releaseFrame.current != null) {
      cancelAnimationFrame(releaseFrame.current);
      releaseFrame.current = null;
    }
    const rowId = target?.closest<HTMLElement>("[data-segment-id]")?.dataset.segmentId;
    if (target?.matches("input,textarea")) {
      setEditorId(rowId ?? null);
      return;
    }
    if (editorId == null) return;
    const range = virtualizer.range;
    if (editorIndex === undefined || !range || (editorIndex >= range.startIndex && editorIndex <= range.endIndex)) {
      setEditorId(null);
      return;
    }
    if (rowId && mergedIndexById.get(rowId) === editorIndex) virtualizer.scrollToIndex(editorIndex, { align: "center", behavior: "auto" });
    releaseFrame.current = requestAnimationFrame(() => {
      releaseFrame.current = null;
      setEditorId(null);
    });
  };

  // Every "scroll to segment" goes through here: rows outside the window are
  // not mounted, so there is no element to scrollIntoView.
  const scrollToMergedIndex = useCallback((index: number) => {
    if (index < 0 || index >= virtualizer.options.count) return;
    // A long smooth scroll traverses rows with unknown heights. Jump straight
    // to the window instead and let the virtualizer refine its measurements.
    const range = virtualizer.range;
    const nearby = range && index >= range.startIndex - 1 && index <= range.endIndex + 1;
    const animate = nearby && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    virtualizer.scrollToIndex(index, { align: "center", behavior: animate ? "smooth" : "auto" });
  }, [virtualizer]);

  // The view stays mounted while its tab is hidden, and browsers may reset
  // scrollTop on `display: none` without a scroll event. Remember the position
  // while visible and restore it when shown, so the virtualizer stays in sync.
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const lastScrollTopRef = useRef(0);
  const handleScroll = useCallback(() => {
    if (isVisibleRef.current && scrollRef.current) {
      lastScrollTopRef.current = scrollRef.current.scrollTop;
    }
  }, []);
  useLayoutEffect(() => {
    if (!isVisible) return;
    const el = scrollRef.current;
    if (el && el.scrollTop !== lastScrollTopRef.current) {
      el.scrollTop = lastScrollTopRef.current;
    }
  }, [isVisible]);

  const timeBase = useMemo(() => transcriptBase(segments, meetingStartTime), [meetingStartTime, segments]);
  const toElapsed = (ms: number) => relMs(ms, timeBase);
  const entries = useMemo(() => timelineEntries(segments, timeBase), [segments, timeBase]);

  // Follow playback only when the reader isn't searching, editing or navigating.
  const resumeFollowingAt = useRef(0);
  const pauseFollowing = useCallback(() => {
    resumeFollowingAt.current = performance.now() + MANUAL_SCROLL_COOLDOWN_MS;
  }, []);
  const activeSegmentId = useAudioTranscriptSync(entries, recordingOffsetMs, (id) => {
    if (!isVisible || editorId || search.query.trim() || contextMenu || noteEdit) return;
    if (performance.now() < resumeFollowingAt.current) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && scrollRef.current?.contains(selection.anchorNode)) return;
    const idx = mergedIndexById.get(id);
    if (idx !== undefined) scrollToMergedIndex(idx);
  });

  // Build bookmark lookup by segment_id
  const bookmarkBySegment = useMemo(() => {
    const map = new Map<string, MeetingBookmark>();
    if (bookmarks) {
      for (const b of bookmarks) {
        if (b.segment_id) map.set(b.segment_id, b);
      }
    }
    return map;
  }, [bookmarks]);

  // Build speaker lookup from saved speakers for label/color resolution
  const speakerMap = useMemo(() => {
    if (!speakers || speakers.length === 0) return null;
    const map = new Map<string, SpeakerIdentity>();
    for (const s of speakers) map.set(s.id, s);
    return map;
  }, [speakers]);

  const selectedIndex = selectedId == null ? undefined : mergedIndexById.get(selectedId);

  // A tagged line from the other side of an online call goes by its person
  // (named via the `them:<tag>` speaker, else "Speaker N").
  const resolveSpeakerLabel = (seg: TranscriptSegment): string => {
    const remoteKey = remoteKeyOf(seg);
    if (remoteKey && seg.speaker_tag) {
      const named = speakerMap?.get(remoteKey);
      return named ? speakerDisplayName(named.display_name, t, named.id) : remoteSpeakerDisplayName(seg.speaker_tag, t);
    }
    if (speakerMap && seg.speaker_id) {
      const s = speakerMap.get(seg.speaker_id);
      if (s) return speakerDisplayName(s.display_name, t, s.id);
    }
    return speakerSideDisplayLabel(seg.speaker, t);
  };

  const resolveSpeakerColorClass = (seg: TranscriptSegment): string => {
    if (remoteKeyOf(seg)) return ""; // per-person inline color
    if (speakerMap && seg.speaker_id) {
      const s = speakerMap.get(seg.speaker_id);
      if (s?.color) return ""; // use inline style instead
    }
    return getSpeakerColor(seg.speaker);
  };

  const resolveSpeakerColorHex = (seg: TranscriptSegment): string | undefined => {
    const remoteKey = remoteKeyOf(seg);
    if (remoteKey && seg.speaker_tag) {
      return speakerMap?.get(remoteKey)?.color ?? remoteSpeakerColor(seg.speaker_tag);
    }
    if (speakerMap && seg.speaker_id) {
      const s = speakerMap.get(seg.speaker_id);
      if (s?.color) return s.color;
    }
    return undefined;
  };

  // The parent clears its request immediately upon acknowledgement. Keep the
  // focus attempt separate so it can wait for the target window to mount.
  const [jump, setJump] = useState<{ index: number; id: string } | null>(null);
  useEffect(() => {
    if (!isVisible || initialScrollToIndex == null) return;
    const targetId = segments[initialScrollToIndex]?.id;
    const index = mergedIndexById.get(targetId);
    const origin = document.activeElement;
    // Let a newly visible tab commit without spending a frame on the old position.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (index !== undefined && !focusMovedFrom(origin)) {
        pauseFollowing();
        scrollToMergedIndex(index);
        setSelectedId(targetId);
        setJump({ index, id: mergedSegments[index].id });
      }
      onScrollHandled?.();
    });
    return () => { cancelled = true; };
  }, [initialScrollToIndex, isVisible, segments, mergedIndexById, mergedSegments, scrollToMergedIndex, onScrollHandled, pauseFollowing]);

  const jumpVisible = jump && isVisible && mergedSegments[jump.index]?.id === jump.id;
  useLayoutEffect(() => {
    if (!jump) return;
    if (!jumpVisible || !scrollRef.current) {
      setJump(null);
      return;
    }
    return focusAndMarkRow(scrollRef.current, jump.index);
  }, [jump, jumpVisible]);

  // Search: scroll to match (remap raw index → merged index)
  const activeMatch = search.matches[search.currentMatchIndex];
  useEffect(() => {
    if (isVisible && activeMatch) scrollToMergedIndex(activeMatch.segmentIndex);
  }, [activeMatch, isVisible, scrollToMergedIndex]);

  const activeMergedIndex = activeSegmentId !== null
    ? mergedIndexById.get(activeSegmentId) ?? -1
    : -1;

  const segmentMatches = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const m of search.matches) {
      const mergedIdx = m.segmentIndex;
      if (!map.has(mergedIdx)) map.set(mergedIdx, []);
      map.get(mergedIdx)!.push(m.startOffset);
    }
    return map;
  }, [search.matches]);

  // Bookmark handlers (IPC-based for past meetings)
  const handleToggleBookmark = useCallback(async (seg: TranscriptSegment) => {
    if (!meetingId || !onBookmarksChanged) return;
    const existing = seg.id ? bookmarkBySegment.get(seg.id) : undefined;
    if (existing) {
      try {
        await deleteMeetingBookmark(existing.id);
        onBookmarksChanged((bookmarks ?? []).filter(b => b.id !== existing.id));
      } catch (err) {
        console.error("[TranscriptView] Delete bookmark failed:", err);
        showToast(i18n.t("meetingTranscript:view.toast.removeBookmarkFailed"), "error");
      }
    } else {
      const newBookmark: MeetingBookmark = {
        id: crypto.randomUUID(),
        timestamp_ms: seg.timestamp_ms,
        segment_id: seg.id,
        created_at: new Date().toISOString(),
      };
      try {
        await addMeetingBookmark(JSON.stringify({ ...newBookmark, meeting_id: meetingId }));
        onBookmarksChanged([...(bookmarks ?? []), newBookmark]);
      } catch (err) {
        console.error("[TranscriptView] Add bookmark failed:", err);
        showToast(i18n.t("meetingTranscript:view.toast.addBookmarkFailed"), "error");
      }
    }
  }, [meetingId, bookmarks, bookmarkBySegment, onBookmarksChanged]);

  const handleAddNote = useCallback(async (seg: TranscriptSegment) => {
    if (!meetingId || !onBookmarksChanged) return;
    let bm = seg.id ? bookmarkBySegment.get(seg.id) : undefined;
    if (!bm) {
      bm = {
        id: crypto.randomUUID(),
        timestamp_ms: seg.timestamp_ms,
        segment_id: seg.id,
        created_at: new Date().toISOString(),
      };
      try {
        await addMeetingBookmark(JSON.stringify({ ...bm, meeting_id: meetingId }));
        onBookmarksChanged([...(bookmarks ?? []), bm]);
      } catch (err) {
        console.error("[TranscriptView] Add bookmark for note failed:", err);
        showToast(i18n.t("meetingTranscript:view.toast.createBookmarkFailed"), "error");
        return;
      }
    }
    setNoteEdit({ bookmarkId: bm.id, note: bm.note ?? "" });
  }, [meetingId, bookmarks, bookmarkBySegment, onBookmarksChanged]);

  const handleSaveNote = useCallback(async () => {
    if (!noteEdit || noteEdit.status === "saving" || !onBookmarksChanged) return;
    setNoteEdit({ ...noteEdit, status: "saving" });
    const trimmedNote = noteEdit.note.trim() || undefined;
    try {
      await updateMeetingBookmark(noteEdit.bookmarkId, trimmedNote ?? null);
      onBookmarksChanged(
        (bookmarks ?? []).map(b => b.id === noteEdit.bookmarkId ? { ...b, note: trimmedNote } : b)
      );
      setNoteEdit(null);
    } catch {
      setNoteEdit({ ...noteEdit, status: "failed" });
    }
  }, [noteEdit, bookmarks, onBookmarksChanged]);

  const handleContextMenu = useCallback((e: React.MouseEvent, index: number) => {
    const point = transcriptMenuPosition(e);
    const segmentId = mergedSegments[index]?.id;
    if (point && segmentId) setContextMenu({ ...point, segmentId });
  }, [mergedSegments]);
  const menuRow = contextMenu && mergedSegments[mergedIndexById.get(contextMenu.segmentId) ?? -1];

  const handleTimelineJump = useCallback((id: string) => {
    const index = mergedIndexById.get(id);
    if (index === undefined) return;
    pauseFollowing();
    setSelectedId(id);
    scrollToMergedIndex(index);
  }, [mergedIndexById, scrollToMergedIndex, pauseFollowing]);

  // Stable row callbacks: they read the latest values from a ref, so memoised
  // rows are not re-rendered when bookmarks or segments change elsewhere.
  const latestRef = useRef({ mergedSegments, mergedIndexById, handleToggleBookmark });
  latestRef.current = { mergedSegments, mergedIndexById, handleToggleBookmark };

  const handleRowSeek = useCallback((id: string) => {
    const { mergedSegments: merged, mergedIndexById: indexById } = latestRef.current;
    const index = indexById.get(id);
    if (index === undefined) return;
    setSelectedId((prev) => prev != null && indexById.get(prev) === index ? null : id);
    // Click-to-seek: only seeks when audio is already playing
    const { isPlaying, seekToTimestamp } = useAudioPlayerStore.getState();
    if (isPlaying) seekToTimestamp(merged[index].timestamp_ms);
  }, []);

  const handleRowToggleBookmark = useCallback((id: string) => {
    const { mergedSegments: merged, mergedIndexById: indexById, handleToggleBookmark: toggle } = latestRef.current;
    const index = indexById.get(id);
    if (index !== undefined) toggle(merged[index]);
  }, []);

  if (segments.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col text-muted-foreground">
        <div className="flex flex-1 flex-col items-center justify-center">
          <FileText className="mb-3 h-8 w-8" />
          <p className="text-sm font-medium">{t("view.empty")}</p>
        </div>
      </div>
    );
  }

  const translationsEnabled = showTranslations && !!translations;
  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div className="relative flex flex-1 min-h-0 flex-col">
      <TranscriptTimeline
        entries={entries}
        selectedId={selectedId}
        onJump={handleTimelineJump}
        showOriginal={!!editing?.showOriginal}
      />

      {/* Transcript rows (virtualized: only the visible window is mounted) */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheelCapture={pauseFollowing}
        onTouchMoveCapture={pauseFollowing}
        onKeyDownCapture={(e) => {
          if (!isImeKey(e.nativeEvent) && ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key)) pauseFollowing();
        }}
        onFocusCapture={e => trackEditorFocus(e.target)}
        onBlur={e => {
          if (e.target.matches("input,textarea")) trackEditorFocus(null);
        }}
        className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-border/20"
      >
        <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
          <div
            className="absolute inset-x-4 top-0"
            style={{ transform: `translateY(${virtualItems[0]?.start ?? 0}px)` }}
          >
            {virtualItems.map((item, position) => {
              const previous = virtualItems[position - 1];
              const i = item.index;
              const segment = mergedSegments[i];
              const segBookmark = bookmarkBySegment.get(segment.id);
              const matchOffsets = segmentMatches.get(i);
              return (
                <Fragment key={editorId != null && i === editorIndex ? editorId : item.key}>
                  {previous && previous.index + 1 < i && (
                    <div aria-hidden="true" style={{ height: item.start - previous.end }} />
                  )}
                  <TranscriptRow
                    segment={segment}
                    index={i}
                    measureRef={virtualizer.measureElement}
                    onFocusedRowRemoved={rememberRemovedFocus}
                    isActive={i === activeMergedIndex}
                    isSelected={i === selectedIndex}
                    isBookmarked={!!segBookmark}
                    bookmarkNote={segBookmark?.note}
                    translation={translationsEnabled ? translations.get(segment.id) : undefined}
                    isTranslating={translationsEnabled && !!translatingSegments?.has(segment.id)}
                    translationDisplayMode={translationDisplayMode}
                    currentTargetLang={currentTargetLang}
                    matchOffsets={matchOffsets}
                    searchQuery={matchOffsets ? search.query : ""}
                    isSearchMatch={i === activeMatch?.segmentIndex}
                    activeMatchOffset={i === activeMatch?.segmentIndex ? activeMatch.startOffset : undefined}
                    timestampLabel={formatTimestamp(toElapsed(segment.timestamp_ms))}
                    speakerLabel={resolveSpeakerLabel(segment)}
                    speakerColorClass={resolveSpeakerColorClass(segment)}
                    speakerColorHex={resolveSpeakerColorHex(segment)}
                    renameKey={onRenameSpeaker ? remoteKeyOf(segment) ?? undefined : undefined}
                    onRenameSpeaker={onRenameSpeaker}
                    transcriptFontSize={transcriptFontSize}
                    transcriptTextColor={transcriptTextColor}
                    translationFontSize={translationFontSize}
                    translationTextColor={translationTextColor}
                    canBookmark={!!meetingId}
                    onSeek={handleRowSeek}
                    onToggleBookmark={handleRowToggleBookmark}
                    onContextMenu={meetingId ? handleContextMenu : undefined}
                    onTranslate={translationsEnabled ? onTranslateSegment : undefined}
                    onRetranslate={translationsEnabled ? onRetranslateSegment : undefined}
                    editing={editing}
                  />
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right-click context menu for bookmarks */}
      {contextMenu && menuRow && (
        <TranscriptContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          returnTo={contextMenu.returnTo}
          isBookmarked={bookmarkBySegment.has(menuRow.id)}
          onBookmark={() => handleToggleBookmark(menuRow)}
          onAddNote={() => handleAddNote(menuRow)}
          text={editing?.showOriginal ? menuRow.originalText : menuRow.text}
          copiedMessage={t("view.toast.copied")}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Translation controls are only needed when the meeting supports translation. */}
      {showToolbar && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/30 px-4 py-1 text-xs">
          {/* Coverage badge */}
          <div className="flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5">
            <Globe className="h-3 w-3 text-primary/60" />
            <span className="font-semibold tabular-nums text-primary/70">{translatedCount}/{totalSegments}</span>
            <div className="h-[3px] w-8 rounded-full bg-primary/15 overflow-hidden">
              <div
                className="h-full rounded-full bg-primary/70 origin-left transition-transform duration-300"
                style={{ transform: `scaleX(${totalSegments > 0 ? Math.min(1, translatedCount / totalSegments) : 0})` }}
              />
            </div>
          </div>

          <div className="h-4 w-px bg-border/10" />

          {/* Inline / Hover toggle */}
          {onDisplayModeChange && (
            <div className="flex rounded-md border border-border/30 overflow-hidden">
              <button
                aria-pressed={translationDisplayMode === "inline"}
                onClick={() => onDisplayModeChange("inline")}
                className={`min-h-6 px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                  translationDisplayMode === "inline"
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-secondary/30"
                }`}
              >{t("view.inline")}</button>
              <button
                aria-pressed={translationDisplayMode === "hover"}
                onClick={() => onDisplayModeChange("hover")}
                className={`min-h-6 px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                  translationDisplayMode === "hover"
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-secondary/30"
                }`}
              >{t("view.hover")}</button>
            </div>
          )}

          {/* Retranslate mismatched */}
          {mismatchedCount > 0 && onRetranslateAll && (
            <ActionTip name={t("view.retranslateMismatched")} effect={t("help.retranslateAll")}>
              <button
                onClick={onRetranslateAll}
                disabled={retranslating}
                aria-label={t("view.retranslateMismatchedLabel", { count: mismatchedCount })}
                className="flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold bg-amber-500/[0.08] border border-amber-500/20 text-amber-400 hover:bg-amber-500/15 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${retranslating ? "animate-spin" : ""}`} />
                {mismatchedCount}
              </button>
            </ActionTip>
          )}

          {/* Visibility toggle */}
          {onToggleTranslationVisibility && (
            <ActionTip
              name={showTranslations ? t("view.hideTranslations") : t("view.showTranslations")}
              effect={t("help.toggleTranslations")}
            >
              <button
                onClick={onToggleTranslationVisibility}
                className="ui-focus grid h-6 w-6 place-items-center rounded-md text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                aria-label={showTranslations ? t("view.hideTranslations") : t("view.showTranslations")}
              >
                {showTranslations ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
            </ActionTip>
          )}
        </div>
      )}

      {noteEdit && (
        <Dialog
          open
          size="sm"
          title={t("view.noteTitle")}
          initialFocusRef={noteInputRef}
          dismissible={noteEdit.status !== "saving"}
          onClose={() => setNoteEdit(null)}
          footer={
            <>
              <Button variant="ghost" disabled={noteEdit.status === "saving"} onClick={() => setNoteEdit(null)}>
                {t("view.noteCancel")}
              </Button>
              <Button variant="primary" disabled={noteEdit.status === "saving"} onClick={handleSaveNote}>
                {t("view.noteSave")}
              </Button>
            </>
          }
        >
          <textarea
            ref={noteInputRef}
            aria-label={t("view.noteTitle")}
            aria-invalid={noteEdit.status === "failed" || undefined}
            readOnly={noteEdit.status === "saving"}
            value={noteEdit.note}
            onChange={(e) => setNoteEdit({ ...noteEdit, note: e.target.value, status: undefined })}
            onKeyDown={(e) => {
              if (isImeKey(e.nativeEvent)) {
                e.stopPropagation();
                return;
              }
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleSaveNote();
              }
            }}
            placeholder={t("view.notePlaceholder")}
            rows={4}
            className="ui-focus w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
          />
          {noteEdit.status === "failed" && <p role="alert" className="mt-1 text-xs text-destructive">{t("view.toast.saveNoteFailed")}</p>}
          <p className="mt-1 text-xs text-muted-foreground">{t("view.noteSaveHint", { shortcut: formatShortcut("CmdOrCtrl+Enter") })}</p>
        </Dialog>
      )}
    </div>
  );
}
