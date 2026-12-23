// Sub-PRD 4: Rolling live transcript with auto-scroll and search
// Displays transcript segments with auto-scroll behavior and search/filter.

import { memo, useLayoutEffect, useEffect, useRef, useCallback, useMemo } from "react";
import { isImeKey } from "../lib/ime";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useMeetingStore } from "../stores/meetingStore";
import { TranscriptMeters } from "./TranscriptMeters";
import { TranscriptLine } from "./TranscriptLine";
import { TopicSectionDivider } from "./TopicSectionDivider";
import { withChapters } from "./chapterDividers";
import { useTopicSectionStore } from "../stores/topicSectionStore";
import { SpeakerNamingBanner } from "./SpeakerNamingBanner";
import { NoTranscriptBanner } from "./NoTranscriptBanner";
import { ThemSourceNotice } from "./ThemSourceNotice";
import { SelectionBar } from "./SelectionBar";
import {
  announceRefused, askAboutSelection, bubbleIds, isPickable, pickBubble,
  type PickKind,
} from "../lib/transcriptSelection";
import { Mic, Search, X } from "lucide-react";
import { ReadingSettings } from "./ReadingSettings";
import type { TopicSection, TranscriptSegment } from "../lib/types";
import { useT } from "../i18n";
import { Tooltip } from "../ui";
import { transcriptRows, type TranscriptRows } from "./transcriptRows";

export { TranscriptTabMeters } from "./TranscriptMeters";

type SelectLine = (target: TranscriptSegment, kind: PickKind | "ask") => void;

const LiveLine = memo(function LiveLine({ segment, query, selected, active, onSelect }: {
  segment: TranscriptSegment;
  query: string;
  selected: boolean;
  active: boolean;
  onSelect: SelectLine;
}) {
  return <TranscriptLine
    segment={segment}
    searchQuery={query}
    selection={isPickable(segment) ? {
      selected,
      active,
      onPick: (kind) => onSelect(segment, kind),
      onQuickAsk: () => onSelect(segment, "ask"),
    } : undefined}
  />;
});

// While the speaker is still talking, the whole confirmed portion can stay mounted as-is.
const LiveRows = memo(function LiveRows({ segments, query, selectedSet, onSelect, chapters, meetingStart }: {
  segments: TranscriptSegment[];
  query: string;
  selectedSet: Set<string>;
  onSelect: SelectLine;
  chapters: TopicSection[];
  meetingStart?: string;
}) {
  return withChapters(segments, query ? [] : chapters, meetingStart ? new Date(meetingStart).getTime() : null).map((item) =>
    item.kind === "chapter" ? (
      <TopicSectionDivider key={`chapter-${item.section.id}`} section={item.section} />
    ) : (
      <LiveLine
        key={item.segment.id}
        segment={item.segment}
        query={query}
        selected={selectedSet.size > 0 && bubbleIds(item.segment).every((id) => selectedSet.has(id))}
        active={selectedSet.size > 0}
        onSelect={onSelect}
      />
    ),
  );
});

export function TranscriptPanel({ onOpenDevLog, short = false }: { onOpenDevLog?: () => void; short?: boolean } = {}) {
  const t = useT("overlay");
  const segments = useTranscriptStore((s) => s.segments);
  const searchQuery = useTranscriptStore((s) => s.searchQuery);
  const query = searchQuery.trim().toLowerCase();
  const autoScroll = useTranscriptStore((s) => s.autoScroll);
  const setSearchQuery = useTranscriptStore((s) => s.setSearchQuery);
  const setAutoScroll = useTranscriptStore((s) => s.setAutoScroll);
  const selectedIds = useTranscriptStore((s) => s.selectedSegmentIds);
  const setSelectedIds = useTranscriptStore((s) => s.setSelectedSegmentIds);
  const clearSelection = useTranscriptStore((s) => s.clearSelection);
  const meetingId = useMeetingStore((s) => s.activeMeeting?.id);
  const meetingStart = useMeetingStore((s) => s.activeMeeting?.start_time);
  const chapters = useTopicSectionStore((s) => s.sections);
  const anchorId = useRef<string | null>(null);

  // A new meeting starts with nothing picked; so does a transcript that is no longer shown.
  useEffect(() => {
    clearSelection();
    anchorId.current = null;
  }, [meetingId, clearSelection]);
  useEffect(() => clearSelection, [clearSelection]);

  useEffect(() => {
    if (selectedIds.length === 0) anchorId.current = null;
  }, [selectedIds]);
  const isRecording = useMeetingStore((s) => s.isRecording);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollAnimRef = useRef<number>(0);
  const isAnimatingRef = useRef(false);

  // Momentum-based smooth scroll — exponential deceleration for a buttery feel
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    cancelAnimationFrame(scrollAnimRef.current);

    const target = el.scrollHeight - el.clientHeight;
    const start = el.scrollTop;
    const distance = target - start;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      el.scrollTop = target;
      isAnimatingRef.current = false;
      return;
    }
    if (Math.abs(distance) < 2) {
      isAnimatingRef.current = false;
      return;
    }

    isAnimatingRef.current = true;
    const duration = Math.min(400, Math.max(150, Math.abs(distance) * 0.8));
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // Exponential ease-out: fast start, gentle deceleration
      const eased = 1 - Math.pow(1 - progress, 3);
      el.scrollTop = start + distance * eased;
      if (progress < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      } else {
        isAnimatingRef.current = false;
      }
    };
    scrollAnimRef.current = requestAnimationFrame(step);
  }, []);

  // Cancel scroll animation on unmount
  useEffect(() => {
    return () => {
      cancelAnimationFrame(scrollAnimRef.current);
      isAnimatingRef.current = false;
    };
  }, []);

  // Auto-scroll to bottom when new segments arrive (if autoScroll is on)
  useEffect(() => {
    if (query || !autoScroll) {
      cancelAnimationFrame(scrollAnimRef.current);
      isAnimatingRef.current = false;
    } else if (segments.length > 0) {
      scrollToBottom();
    }
  }, [segments, autoScroll, scrollToBottom, query]);

  useLayoutEffect(() => {
    if (query && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [query]);

  // Cancel programmatic animation when user manually scrolls (wheel/touch)
  const cancelScrollAnimation = useCallback(() => {
    if (isAnimatingRef.current) {
      cancelAnimationFrame(scrollAnimRef.current);
      isAnimatingRef.current = false;
    }
  }, []);

  // Detect manual scroll: if user scrolls up, pause auto-scroll.
  // If they scroll back to the bottom, resume it.
  // Ignores scroll events during programmatic animation to prevent false triggers.
  const handleScroll = useCallback(() => {
    if (isAnimatingRef.current || query || selectedIds.length) return;
    const el = scrollRef.current;
    if (!el) return;

    const isAtBottom =
      Math.abs(el.scrollHeight - el.scrollTop - el.clientHeight) < 30;

    if (isAtBottom && !autoScroll) {
      setAutoScroll(true);
    } else if (!isAtBottom && autoScroll) {
      setAutoScroll(false);
    }
  }, [autoScroll, setAutoScroll, query, selectedIds]);

  // Merge consecutive same-speaker finals (never across the edge of the picked lines),
  // keep interims separate at the end
  const previous = useRef<TranscriptRows>();
  const rows = useMemo(() => transcriptRows(segments, selectedIds, previous.current), [segments, selectedIds]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = useMemo(() => selectedSet.size === 0 ? 0 :
    rows.confirmed.filter((row) => bubbleIds(row).some((id) => selectedSet.has(id))).length, [rows.confirmed, selectedSet]);
  const splitDrafts = !query && chapters.length === 0;
  const filteredSegments = useMemo(() => query
    ? rows.all.filter((s) => s.text.toLowerCase().includes(query))
    : rows.all, [query, rows.all]);
  const visible = useRef(filteredSegments);
  useLayoutEffect(() => {
    previous.current = rows;
    visible.current = filteredSegments;
  }, [rows, filteredSegments]);

  const onSelect = useCallback<SelectLine>((target, kind) => {
    const current = useTranscriptStore.getState();
    const ask = kind === "ask";
    const picked = pickBubble({
      segments: current.segments, bubbles: visible.current, target, selected: ask ? [] : current.selectedSegmentIds,
      anchor: ask ? null : anchorId.current, kind: ask ? "toggle" : kind,
    });
    if (picked.refused) {
      announceRefused(picked.refused);
      return;
    }
    if (!ask) anchorId.current = picked.anchor;
    setSelectedIds(picked.ids);
    if (ask) askAboutSelection("Assist");
    else if (picked.ids.length > 0) setAutoScroll(false);
  }, [setSelectedIds, setAutoScroll]);

  const clearSearch = () => {
    setSearchQuery("");
    searchRef.current?.focus();
  };

  // Empty state
  if (segments.length === 0) {
    return (
      <div className="flex flex-1 min-h-0 flex-col">
        <ThemSourceNotice />
        <NoTranscriptBanner onOpenDevLog={onOpenDevLog} />
        <div className="flex flex-1 flex-col items-center justify-center gap-2">
          {isRecording ? (
            <>
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-primary opacity-40" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                </span>
                <span className="text-xs font-medium text-primary">{t("transcriptPanel.capturing")}</span>
              </div>
              <p className={short ? "hidden" : "text-meta text-muted-foreground"}>{t("transcriptPanel.capturingHint")}</p>
            </>
          ) : (
            <>
              <Mic className="h-5 w-5 text-muted-foreground/30" />
              <p className="text-xs text-muted-foreground/50">{t("transcriptPanel.empty")}</p>
            </>
          )}
        </div>
        {isRecording && !short && <TranscriptMeters />}
        <SpeakerNamingBanner />
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <ThemSourceNotice />
      <NoTranscriptBanner onOpenDevLog={onOpenDevLog} />
      {/* Search bar (shown when there's a search query or toggled) */}
      <div className={`mx-1 mb-1 mt-1 flex shrink-0 items-center gap-1 ${short && !searchQuery ? "hidden" : ""}`}>
        <div className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-input bg-muted/20 pl-2 pr-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          <input
            ref={searchRef}
            type="text"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !searchQuery || isImeKey(event.nativeEvent)) return;
              event.preventDefault();
              event.stopPropagation();
              clearSearch();
            }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("transcriptPanel.searchPlaceholder")}
            aria-label={t("transcriptPanel.search")}
            maxLength={200}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground/90 placeholder:text-muted-foreground outline-none"
          />
          {searchQuery && (
            <>
              <span role="status" className="shrink-0 text-meta tabular-nums text-muted-foreground">
                {t("transcriptPanel.matches", { count: query ? filteredSegments.length : 0 })}
              </span>
              <Tooltip content={t("transcriptPanel.clearSearch")}>
                <button
                  onClick={clearSearch}
                  className="ui-focus grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted-foreground/60 hover:text-foreground/70 hover:bg-accent/50"
                  aria-label={t("transcriptPanel.clearSearch")}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Tooltip>
            </>
          )}
        </div>
        {!short && !searchQuery && <ReadingSettings panel="transcript" />}
      </div>

      {/* Transcript lines — relative+absolute breaks out of flex min-height */}
      <div className="relative flex-1 min-h-0">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={cancelScrollAnimation}
        onTouchMove={cancelScrollAnimation}
        data-scroll-container
        className={`live-transcript absolute inset-0 overflow-y-auto overflow-x-hidden px-1 pt-1 ${selectedIds.length > 0 ? "pb-20" : "pb-8"}`}
      >
        {query && filteredSegments.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
            <p>{t("app:select.nothingMatches")}</p>
            <button type="button" onClick={clearSearch} className="ui-focus min-h-7 rounded-md px-2 font-medium text-primary hover:bg-primary/10">
              {t("transcriptPanel.clearSearch")}
            </button>
          </div>
        )}
        <LiveRows
          segments={splitDrafts ? rows.confirmed : filteredSegments}
          query={query}
          selectedSet={selectedSet}
          onSelect={onSelect}
          chapters={chapters}
          meetingStart={meetingStart}
        />
        {splitDrafts && rows.drafts.map((segment) => (
          <LiveLine key={segment.id} segment={segment} query="" selected={false} active={false} onSelect={onSelect} />
        ))}
      </div>
      {selectedIds.length > 0 && <SelectionBar count={selectedCount} />}
      </div>

      {/* Live audio activity indicators — mode-aware */}
      {isRecording && !short && <TranscriptMeters />}

      {/* Speaker naming prompt (in-person mode diarization) */}
      <SpeakerNamingBanner />

      {/* Auto-scroll paused indicator */}
      {!autoScroll && !query && segments.length > 0 && (
        <button
          onClick={() => {
            setAutoScroll(true);
            scrollToBottom();
          }}
          className="mx-auto mb-1.5 rounded-full bg-primary/10 px-4 py-1 text-meta font-medium text-primary shadow-sm transition-colors hover:bg-primary/20 fade-in-up"
        >
          {t("transcriptPanel.scrollLatest")}
        </button>
      )}
    </div>
  );
}
