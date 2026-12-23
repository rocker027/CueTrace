// Sub-PRD 4 / Task 13: Individual transcript line component
// Displays timestamp, speaker label, and text for a single transcript segment.
// Speaker color is dynamic via speakerStore; confidence underline when enabled.
// SP2 Task 7: Hover bookmark icon, right-click context menu, bookmarked line indicator.

import { isImeKey } from "../lib/ime";
import { Tooltip } from "../ui/Tooltip";
import { TruncatedText } from "../ui/TruncatedText";
import { useT } from "../i18n";
import { ActionTip } from "./ActionTip";
import { readableOn, readingTextColor, useIsLight } from "../lib/themeText";
import { useState, useRef } from "react";
import { Bookmark as BookmarkIcon, Check, UserCheck, X } from "lucide-react";
import type { TranscriptSegment } from "../lib/types";
import { bubbleIds, type PickKind } from "../lib/transcriptSelection";
import { useMeetingStore } from "../stores/meetingStore";
import { useSpeakerStore } from "../stores/speakerStore";
import { useConfigStore } from "../stores/configStore";
import { useBookmarkStore } from "../stores/bookmarkStore";
import { useTranslationStore } from "../stores/translationStore";
import { TranscriptContextMenu, transcriptMenuPosition, type TranscriptMenuPosition } from "./TranscriptContextMenu";
import { showBookmarkToast } from "./BookmarkToast";
import { remoteKeyOf, remoteSpeakerColor, defaultRemoteSpeakerName } from "../lib/speakerLabels";
import { speakerDisplayName } from "../lib/displayNames";
import { meetingBase, relMs } from "../lib/time";

interface TranscriptLineProps {
  segment: TranscriptSegment;
  /** Optional search query to highlight matches */
  searchQuery?: string;
  /** Present on a line you can pick (a final one): its select circle and the gestures. */
  selection?: LineSelection;
}

export interface LineSelection {
  selected: boolean;
  /** Something is picked: every select circle shows, so more lines can be added. */
  active: boolean;
  /** The select circle, Ctrl/Cmd-click or Shift-click. */
  onPick: (kind: PickKind) => void;
  /** Double-click: ask about this line alone. */
  onQuickAsk: () => void;
}

/** What a click on these controls is for, not for picking the line. */
const OWN_CONTROLS = "button, input, a, [contenteditable], [data-no-transcript-select]";

function pickKind(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): PickKind {
  if (!e.shiftKey) return "toggle";
  return e.ctrlKey || e.metaKey ? "add-range" : "range";
}

/**
 * Renders a single transcript segment with:
 * - Formatted timestamp (MM:SS)
 * - Speaker label with dynamic color from speakerStore
 * - Text content (italic/lighter for interim, normal for final)
 * - Confidence underline when confidenceHighlightEnabled and below threshold
 * - Hover state showing full timestamp with milliseconds
 */
export function TranscriptLine({ segment, searchQuery, selection }: TranscriptLineProps) {
  const t = useT("overlay");
  const ids = bubbleIds(segment);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const restoreNameFocus = useRef(false);
  const meetingStartTime = useMeetingStore((s) => s.meetingStartTime);
  const confidenceThreshold = useConfigStore((s) => s.confidenceThreshold);
  const confidenceHighlightEnabled = useConfigStore((s) => s.confidenceHighlightEnabled);
  const transcriptFontSize = useConfigStore((s) => s.transcriptFontSize ?? 13);
  const translationFontSize = useConfigStore((s) => s.translationFontSize ?? 12);
  const transcriptTextColor = useConfigStore((s) => s.transcriptTextColor ?? "#e4e4e7");
  const translationTextColor = useConfigStore((s) => s.translationTextColor ?? "#fbbf24");

  // Translation store subscriptions
  const translation = useTranslationStore((s) => s.translations.get(segment.id));
  const isTranslating = useTranslationStore((s) => s.translating.has(segment.id));
  const displayMode = useTranslationStore((s) => s.displayMode);

  // SP2 Task 7: Bookmark state + context menu position
  const [contextMenu, setContextMenu] = useState<TranscriptMenuPosition | null>(null);
  const bookmark = useBookmarkStore((s) => s.getBookmarkForSegment(segment.id));
  const isBookmarked = !!bookmark;
  const toggleBookmark = useBookmarkStore((s) => s.toggleBookmark);

  // Resolve speaker ID — prefer explicit speaker_id, fall back to speaker field
  const baseSpeakerId = segment.speaker_id ?? (segment.speaker === "User" ? "you" : "them");
  const isPending = baseSpeakerId === "__pending";
  // A tagged line from the other side of an online call shows its person
  // ("Speaker 2", or the name given), not the shared "Them".
  const remoteKey = remoteKeyOf({ ...segment, speaker_id: baseSpeakerId });
  const speakerId = remoteKey ?? baseSpeakerId;

  // Reactive: select the actual speaker object — triggers re-render on rename/merge
  const speaker = useSpeakerStore((s) => isPending ? undefined : s.speakers[speakerId]);
  const renameSpeaker = useSpeakerStore((s) => s.renameSpeaker);
  const confirmSuggestion = useSpeakerStore((s) => s.confirmSuggestion);
  const rejectSuggestion = useSpeakerStore((s) => s.rejectSuggestion);
  const ensureRemoteSpeaker = useSpeakerStore((s) => s.ensureRemoteSpeaker);
  const isLight = useIsLight();

  // Speaker memory: a speaker it matched shows the person's name (marked as a match), a fair match shows "John?".
  const suggestion = isPending ? undefined : speaker?.live_suggestion;
  const matched = isPending ? undefined : speaker?.live_match;
  const suggestionName = suggestion ? (suggestion.is_self ? t("audio:party.you") : suggestion.name) : "";
  const speakerLabel = isPending
    ? "..."
    : suggestion
      ? t("liveNames.maybe", { name: suggestionName })
      : speakerDisplayName(
          speaker?.display_name ?? (remoteKey && segment.speaker_tag ? defaultRemoteSpeakerName(segment.speaker_tag) : speakerId),
          t,
          speakerId,
          matched?.is_self,
        );
  const speakerHex = isPending
    ? "#6b7280"
    : suggestion
      ? suggestion.color
      : (speaker?.color ?? (remoteKey && segment.speaker_tag ? remoteSpeakerColor(segment.speaker_tag) : "#6b7280"));

  // The two default speaker colours have theme-aware text tokens, so the
  // transparency backing accounts for them; custom colours are adjusted instead.
  const tagColor = speakerHex.toLowerCase() === "#22c55e" ? "hsl(var(--success-text))"
    : speakerHex.toLowerCase() === "#f97316" ? "hsl(var(--speaker-interviewer-text))"
    : readableOn(speakerHex, isLight ? "light" : "dark");

  // Elapsed time since the meeting start; the segment stamp is epoch or already relative, depending on the provider.
  const elapsedMs = relMs(segment.timestamp_ms, meetingBase(meetingStartTime, [segment.timestamp_ms]));

  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const millis = elapsedMs % 1000;

  const shortTimestamp = hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
  const fullTimestamp = `${shortTimestamp}.${String(millis).padStart(3, "0")}`;
  const bookmarkTime = `${hours > 0 ? `${hours}:` : ""}${minutes}:${String(seconds).padStart(2, "0")}`;

  // Inline rename: don't allow for pending or fixed speakers (you, them, room)
  const canRename = !isPending && speakerId !== "you" && speakerId !== "them" && speakerId !== "room";

  const startEditing = () => {
    if (!canRename) return;
    // The box starts with the name, not with the question mark of "John?".
    setEditName(suggestion ? speakerDisplayName(speaker?.display_name ?? speakerId, t, speakerId) : speakerLabel);
    setIsEditing(true);
  };

  const commitRename = () => {
    const trimmed = editName.trim();
    if (trimmed && trimmed !== speakerLabel) {
      if (remoteKey && segment.speaker_tag) ensureRemoteSpeaker(segment.speaker_tag);
      renameSpeaker(speakerId, trimmed);
    }
    setIsEditing(false);
  };

  const cancelRename = () => {
    setIsEditing(false);
  };

  // SP2 Task 7: Bookmark handlers
  const handleToggleBookmark = () => {
    const result = toggleBookmark(segment.id, segment.timestamp_ms);
    if (result) {
      showBookmarkToast(result.id, elapsedMs);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    const position = transcriptMenuPosition(e);
    if (position) setContextMenu(position);
  };

  const handleAddNote = () => {
    let bm = bookmark;
    if (!bm) {
      bm = useBookmarkStore.getState().addBookmark(segment.timestamp_ms, undefined, segment.id);
    }
    showBookmarkToast(bm.id, elapsedMs);
  };

  // Confidence underline: low confidence text gets a dotted underline + reduced opacity
  const isLowConfidence =
    segment.is_final &&
    confidenceHighlightEnabled &&
    segment.confidence > 0 &&
    segment.confidence < confidenceThreshold;

  // Words still being recognized at the end of a final line (interim),
  // shown dimmed after its final text.
  const pendingTail =
    segment.pending_text && segment.pending_text.startsWith(segment.text)
      ? segment.pending_text.slice(segment.text.length)
      : null;

  // Highlight search matches in text
  const renderText = () => {
    const text = segment.text;

    if (!searchQuery || searchQuery.trim().length === 0) {
      return <span>{text}</span>;
    }

    const query = searchQuery.trim().toLowerCase();
    const lowerText = text.toLowerCase();
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let matchIndex = lowerText.indexOf(query, lastIndex);

    while (matchIndex !== -1) {
      // Text before match
      if (matchIndex > lastIndex) {
        parts.push(
          <span key={`t-${lastIndex}`}>{text.slice(lastIndex, matchIndex)}</span>
        );
      }
      // Highlighted match
      parts.push(
        <span
          key={`m-${matchIndex}`}
          className="rounded-sm bg-highlight/30 px-0.5 text-highlight"
        >
          {text.slice(matchIndex, matchIndex + query.length)}
        </span>
      );
      lastIndex = matchIndex + query.length;
      matchIndex = lowerText.indexOf(query, lastIndex);
    }

    // Remaining text after last match
    if (lastIndex < text.length) {
      parts.push(<span key={`t-${lastIndex}`}>{text.slice(lastIndex)}</span>);
    }

    return <>{parts}</>;
  };

  const hasHoverTranslation = displayMode === "hover" && !!translation;
  const detail = (
    <>
      {hasHoverTranslation && <>
        <p className="leading-relaxed" style={{ fontSize: `${translationFontSize + 1}px`, color: readableOn(translationTextColor, isLight ? "light" : "dark", 5.4) }}>
          {translation.translated_text}
        </p>
        <p className="mt-1 text-meta text-muted-foreground">
          {translation.source_lang.toUpperCase()} → {translation.target_lang.toUpperCase()} · {translation.provider}
        </p>
      </>}
      {isLowConfidence && <p>{t("transcriptLine.confidence", { percent: Math.round(segment.confidence * 100) })}</p>}
    </>
  );

  return (
    <div
      tabIndex={-1}
      data-segment-id={segment.id}
      data-segment-ids={selection ? ids.join(" ") : undefined}
      data-selected={selection ? selection.selected : undefined}
      // A plain click and a plain drag are left to the text (select, copy). Ctrl/Cmd or
      // Shift pick the line, so the browser must not also extend a text range.
      onMouseDown={selection ? (e) => {
        if (e.button !== 0 || !(e.shiftKey || e.ctrlKey || e.metaKey)) return;
        if ((e.target as Element).closest(OWN_CONTROLS)) return;
        e.preventDefault();
      } : undefined}
      onClick={selection ? (e) => {
        if (!(e.shiftKey || e.ctrlKey || e.metaKey)) return;
        if ((e.target as Element).closest(OWN_CONTROLS)) return;
        selection.onPick(pickKind(e));
      } : undefined}
      onDoubleClick={selection ? (e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) return;
        if ((e.target as Element).closest(OWN_CONTROLS)) return;
        // The double-click's own word highlight is not wanted next to the answer.
        window.getSelection()?.removeAllRanges();
        selection.onQuickAsk();
      } : undefined}
      className={`group live-line relative flex items-start gap-2.5 rounded-lg ${selection ? "pl-6" : "pl-2"} pr-6 py-1.5 transition-colors duration-100 border-l-[3px] transcript-line-enter ${selection?.selected ? "bg-primary/10 ring-1 ring-inset ring-primary/40" : "hover:bg-accent/25"}`}
      style={{ borderLeftColor: isBookmarked ? 'hsl(var(--primary))' : isPending ? "transparent" : `${speakerHex}66` }}
      onContextMenu={handleContextMenu}
    >
      {selection && (
        // The select circle: shown on hover or focus, and on every line once something is picked.
        // A mouse press does not take focus, so the Assist key keeps working after a click.
        <button
          type="button"
          role="checkbox"
          aria-checked={selection.selected}
          aria-label={t("transcriptLine.selectLine", { speaker: speakerLabel, time: shortTimestamp })}
          data-no-transcript-select
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => selection.onPick(pickKind(e))}
          className="ui-focus ui-focus-sm live-line-pick absolute inset-y-0 left-0 z-[1] flex w-6 cursor-pointer items-start justify-center rounded-l-lg pt-[10px]"
        >
          <span
            aria-hidden="true"
            className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ring-1 ring-inset transition-[opacity,background-color] duration-100 ${
              selection.selected
                ? "bg-primary text-primary-foreground ring-primary opacity-100"
                : `bg-background/60 ring-muted-foreground/60 group-hover:opacity-100 group-focus-within:opacity-100 ${selection.active ? "opacity-70" : "opacity-0"}`
            }`}
          >
            {selection.selected && <Check className="h-2.5 w-2.5" strokeWidth={3.5} />}
          </span>
        </button>
      )}

      <div className="live-line-meta flex min-w-0 max-w-[46%] shrink-0 items-center gap-2">
        {/* Timestamp */}
        <Tooltip content={fullTimestamp}>
          <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground font-medium tracking-tight">
            {shortTimestamp}
          </span>
        </Tooltip>

        {/* Speaker label — click to rename */}
        {isEditing ? (
          <input
            autoFocus
            aria-label={t("transcriptLine.clickToRename")}
            onFocus={(e) => e.currentTarget.select()}
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (isImeKey(e.nativeEvent) || (e.key !== "Enter" && e.key !== "Escape")) return;
              e.preventDefault();
              e.stopPropagation();
              restoreNameFocus.current = true;
              if (e.key === "Enter") commitRename();
              else cancelRename();
            }}
            maxLength={40}
            className="ui-focus h-6 min-w-0 w-28 rounded bg-background border border-ring px-1 text-xs font-semibold"
            style={{ color: tagColor }}
          />
        ) : (
          <TruncatedText
            as={canRename ? "button" : "span"}
            type={canRename ? "button" : undefined}
            innerRef={(el) => {
              if (!el || !restoreNameFocus.current) return;
              restoreNameFocus.current = false;
              el.focus({ preventScroll: true });
            }}
            text={speakerLabel}
            tip={canRename ? t("transcriptLine.clickToRename") : undefined}
            className={`min-w-0 text-xs font-semibold tracking-tight ${canRename ? "ui-focus min-h-6 min-w-6 cursor-pointer rounded text-left hover:underline" : ""} ${isPending ? "animate-pulse" : ""}`}
            style={{ color: tagColor }}
            onClick={canRename ? startEditing : undefined}
            data-no-transcript-select
            aria-label={canRename ? `${speakerLabel} · ${t("transcriptLine.clickToRename")}` : undefined}
          />
        )}

        {/* A name that came from a voice CueTrace remembers */}
        {matched && !isEditing && (
          <Tooltip content={t("liveNames.recognized")}>
            <span className="shrink-0 text-muted-foreground" data-testid="live-recognized">
              <UserCheck className="h-3 w-3" aria-label={t("liveNames.recognized")} />
            </span>
          </Tooltip>
        )}

        {/* "John?": one click to say yes or no (shown on hover; the card at the bottom always offers it) */}
        {suggestion && !isEditing && (
          <span className="inline-flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity" data-testid="live-suggestion" data-no-transcript-select>
            <Tooltip content={t("liveNames.yes", { name: suggestionName })}>
              <button
                type="button"
                onClick={() => confirmSuggestion(speakerId)}
                className="ui-focus grid h-6 w-6 place-items-center rounded text-success hover:bg-success/10 cursor-pointer"
                aria-label={t("liveNames.yes", { name: suggestionName })}
              >
                <Check className="h-3 w-3" />
              </button>
            </Tooltip>
            <Tooltip content={t("liveNames.no", { name: suggestionName })}>
              <button
                type="button"
                onClick={() => rejectSuggestion(speakerId)}
                className="ui-focus grid h-6 w-6 place-items-center rounded text-muted-foreground hover:bg-secondary cursor-pointer"
                aria-label={t("liveNames.no", { name: suggestionName })}
              >
                <X className="h-3 w-3" />
              </button>
            </Tooltip>
          </span>
        )}

      </div>

      {/* Text content + translation + bookmark note */}
      <div className="live-line-body flex-1 min-w-0 relative [overflow-wrap:anywhere]">
        <Tooltip content={detail} disabled={!isLowConfidence && !hasHoverTranslation}>
        <span
          tabIndex={hasHoverTranslation || isLowConfidence ? 0 : undefined}
          className={`ui-focus leading-[1.6] ${
            segment.is_final
              ? "text-foreground"
              : "text-muted-foreground italic"
          } ${
            isLowConfidence
              ? "border-b border-dotted border-muted-foreground"
              : ""
          }`}
          style={{ fontSize: `${transcriptFontSize}px`, color: segment.is_final ? readingTextColor(transcriptTextColor) : undefined }}
        >
          {renderText()}
          {pendingTail && (
            <span className="italic text-muted-foreground">
              {pendingTail}
            </span>
          )}
        </span>
        </Tooltip>

        {/* Inline translation — visible below the original text */}
        {displayMode === "inline" && (isTranslating || translation) && (
          <div className="mt-1 leading-[1.5]" style={{ fontSize: `${translationFontSize}px`, color: readableOn(translationTextColor, isLight ? "light" : "dark", 5.4) }}>
            {isTranslating ? (
              <span className="text-muted-foreground">{t("transcriptLine.translating")}</span>
            ) : translation ? (
              translation.translated_text
            ) : null}
          </div>
        )}

        {/* Bookmark note — quote-style, sized proportional to transcript text */}
        {isBookmarked && bookmark?.note && (
          <div
            className="mt-1.5 flex items-start gap-2 rounded-md border-l-2 border-primary/30 bg-primary/5 px-2.5 py-1.5"
          >
            <p
              className="leading-[1.5] text-primary/70 italic"
              style={{ fontSize: `${Math.max(11, transcriptFontSize - 2)}px` }}
            >
              {bookmark.note}
            </p>
          </div>
        )}
      </div>

      {/* Hover bookmark icon */}
      <div className="absolute right-1 top-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
        <Tooltip
          content={
            <ActionTip
              name={isBookmarked ? t("transcriptLine.removeBookmarkLine", { speaker: speakerLabel, time: bookmarkTime }) : t("transcriptLine.bookmarkLine", { speaker: speakerLabel, time: bookmarkTime })}
              help={isBookmarked ? t("transcriptLine.help.removeBookmark") : t("transcriptLine.help.bookmark")}
            />
          }
        >
          <button
            onClick={handleToggleBookmark}
            className="-m-1 rounded p-1.5 hover:bg-accent/50 transition-colors ui-focus"
            aria-label={isBookmarked ? t("transcriptLine.removeBookmarkLine", { speaker: speakerLabel, time: bookmarkTime }) : t("transcriptLine.bookmarkLine", { speaker: speakerLabel, time: bookmarkTime })}
          >
            <BookmarkIcon className={`h-3 w-3 ${isBookmarked ? "fill-primary text-primary" : "text-muted-foreground/40"}`} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>

      {contextMenu && (
        <TranscriptContextMenu
          {...contextMenu}
          isBookmarked={isBookmarked}
          onBookmark={handleToggleBookmark}
          onAddNote={handleAddNote}
          text={segment.text}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
