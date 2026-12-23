import { useState, useRef, useEffect, useCallback } from "react";
import { isImeKey } from "../../lib/ime";
import type { Meeting, MeetingBookmark } from "../../lib/types";
import type { BookmarkSuggestionsState } from "../../hooks/useBookmarkSuggestions";
import { updateMeetingBookmark, deleteMeetingBookmark } from "../../lib/ipc";
import { showToast } from "../../stores/toastStore";
import { useAudioPlayerStore } from "../../stores/audioPlayerStore";
import { Bookmark, Trash2, Pencil, Sparkles, Check, X, Loader2 } from "lucide-react";
import { formatTimestamp, formatRelativeTime } from "../../lib/utils";
import { relMs, transcriptBase } from "../../lib/time";
import i18n, { useT } from "../../i18n";
import { Tooltip } from "../../ui";
import { KeyActionTip } from "../KeyActionTip";

export type UpdateBookmarks = (apply: (current: MeetingBookmark[]) => MeetingBookmark[]) => void;

interface BookmarksTabProps {
  meeting: Meeting;
  onBookmarkUpdated: UpdateBookmarks;
  onNavigateToBookmark?: (bookmark: MeetingBookmark) => void;
  suggestions?: BookmarkSuggestionsState;
}

export function BookmarksTab({ meeting, onBookmarkUpdated, onNavigateToBookmark, suggestions }: BookmarksTabProps) {
  const t = useT("meeting");
  const bookmarks = meeting.bookmarks ?? [];
  const meetingStartMs = transcriptBase(meeting.transcript, Date.parse(meeting.start_time)) ?? 0;
  const hasSuggestions = suggestions && suggestions.suggestions.length > 0;
  const canSuggest = suggestions && !suggestions.isSuggesting && !suggestions.isAccepting && meeting.transcript.length > 0;

  if (bookmarks.length === 0 && !hasSuggestions) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground/50">
        <Bookmark className="mb-3 h-6 w-6" />
        <p className="text-xs font-medium">{t("bookmarks.none")}</p>
        <p className="mt-1 text-[11px] text-muted-foreground/40">
          {t("bookmarks.noneHint")}
        </p>
        {suggestions && (
          <Tooltip content={<KeyActionTip name={t("bookmarks.suggestAll")} effect={t("help.bookmarkSuggest")} />}>
            <button
              type="button"
              onClick={() => (suggestions.isSuggesting ? suggestions.cancel() : void suggestions.suggest())}
              disabled={!canSuggest && !suggestions.isSuggesting}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 hover:border-primary/50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {suggestions.isSuggesting ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t("bookmarks.analyzing")}
                </>
              ) : (
                <>
                  <Sparkles className="h-3 w-3" />
                  {t("bookmarks.suggestAll")}
                </>
              )}
            </button>
          </Tooltip>
        )}
        {suggestions?.error && (
          suggestions.error.startsWith("info:") ? (
            <p className="mt-3 max-w-[260px] text-center text-[11px] leading-relaxed text-muted-foreground/50">
              {suggestions.error.slice(5)}
            </p>
          ) : (
            <p className="mt-2 text-[11px] text-red-400">{suggestions.error}</p>
          )
        )}
      </div>
    );
  }

  const sorted = [...bookmarks].sort((a, b) =>
    relMs(a.timestamp_ms, meetingStartMs) - relMs(b.timestamp_ms, meetingStartMs)
  );

  return (
    <div className="p-3">
      {/* Top bar with count + suggest button */}
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-xs font-semibold text-muted-foreground">
          {t("bookmarks.count", { count: bookmarks.length })}
        </span>
        {suggestions && (
          <Tooltip content={<KeyActionTip name={t("bookmarks.suggestAll")} effect={t("help.bookmarkSuggest")} />}>
            <button
              type="button"
              onClick={() => (suggestions.isSuggesting ? suggestions.cancel() : void suggestions.suggest())}
              disabled={!canSuggest && !suggestions.isSuggesting}
              className="ui-focus inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {suggestions.isSuggesting ? (
                <>
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  {t("bookmarks.analyzing")}
                </>
              ) : (
                <>
                  <Sparkles className="h-2.5 w-2.5" />
                  {t("bookmarks.suggest")}
                </>
              )}
            </button>
          </Tooltip>
        )}
      </div>

      {suggestions?.error && (
        suggestions.error.startsWith("info:") ? (
          <p className="mb-2 px-1 text-[11px] leading-relaxed text-muted-foreground/50">
            {suggestions.error.slice(5)}
          </p>
        ) : (
          <p className="mb-2 px-1 text-[11px] text-red-400">{suggestions.error}</p>
        )
      )}

      {/* AI Suggestions section */}
      {hasSuggestions && (
        <SuggestionsSection
          suggestions={suggestions}
          meetingStartMs={meetingStartMs}
        />
      )}

      {/* Existing bookmarks */}
      <div className="space-y-1">
        {sorted.map((bookmark) => {
          const relativeMs = relMs(bookmark.timestamp_ms, meetingStartMs);
          return (
            <BookmarkRow
              key={bookmark.id}
              bookmark={bookmark}
              relativeMs={relativeMs}
              onBookmarkUpdated={onBookmarkUpdated}
              onNavigateToBookmark={onNavigateToBookmark}
            />
          );
        })}
      </div>
    </div>
  );
}

// -- AI Suggestions section ---------------------------------------------------

function SuggestionsSection({
  suggestions,
  meetingStartMs,
}: {
  suggestions: BookmarkSuggestionsState;
  meetingStartMs: number;
}) {
  const t = useT("meeting");
  return (
    <div aria-busy={suggestions.isAccepting} className="mb-3 rounded-xl border border-dashed border-primary/25 bg-primary/[0.03] p-2.5">
      {/* Header */}
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-primary/60" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-primary/60">
            {t("bookmarks.aiSuggestions")}
          </span>
          <span className="rounded-full bg-primary/10 px-1.5 py-px text-[9px] font-bold text-primary/70">
            {suggestions.suggestions.length}
          </span>
        </div>
        <button
          type="button"
          disabled={suggestions.isAccepting || suggestions.isSuggesting}
          onClick={suggestions.acceptAll}
          className="ui-focus inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-success transition-colors hover:bg-success/10 cursor-pointer"
        >
          {suggestions.isAccepting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          {t("bookmarks.acceptAll")}
        </button>
      </div>

      {/* Suggestion rows */}
      <div className="space-y-1">
        {suggestions.suggestions.map((suggestion, index) => {
          const relativeMs = relMs(suggestion.timestamp_ms, meetingStartMs);
          return (
            <div
              key={`suggestion-${index}`}
              className="group flex items-start gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-primary/5"
            >
              {/* Timestamp chip */}
              <span className="mt-0.5 shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5">
                <span className="tabular-nums text-[10px] font-semibold text-primary">
                  {formatTimestamp(relativeMs)}
                </span>
              </span>

              {/* Note text */}
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-xs leading-relaxed text-foreground/70">
                {suggestion.note}
              </span>

              {/* Accept / Dismiss buttons */}
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                <Tooltip content={<KeyActionTip name={t("bookmarks.accept")} effect={t("help.bookmarkAccept")} />}>
                  <button
                    type="button"
                    disabled={suggestions.isAccepting || suggestions.isSuggesting}
                    onClick={() => suggestions.acceptSuggestion(index)}
                    className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-success/60 hover:text-success hover:bg-success/10 transition-colors cursor-pointer"
                    aria-label={t("bookmarks.accept")}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </Tooltip>
                <Tooltip content={<KeyActionTip name={t("bookmarks.dismiss")} effect={t("help.bookmarkDismiss")} />}>
                  <button
                    type="button"
                    disabled={suggestions.isAccepting}
                    onClick={() => suggestions.dismissSuggestion(index)}
                    className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/40 hover:text-foreground/60 hover:bg-secondary/30 transition-colors cursor-pointer"
                    aria-label={t("bookmarks.dismiss")}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Tooltip>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// -- Individual bookmark row with inline editing ------------------------------

interface BookmarkRowProps {
  bookmark: MeetingBookmark;
  relativeMs: number;
  onBookmarkUpdated: UpdateBookmarks;
  onNavigateToBookmark?: (bookmark: MeetingBookmark) => void;
}

function BookmarkRow({
  bookmark,
  relativeMs,
  onBookmarkUpdated,
  onNavigateToBookmark,
}: BookmarkRowProps) {
  const t = useT("meeting");
  const isPlaying = useAudioPlayerStore((s) => s.isPlaying);
  const seekToTimestamp = useAudioPlayerStore((s) => s.seekToTimestamp);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(bookmark.note ?? "");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const noteButton = useRef<HTMLButtonElement>(null);
  const returnToNote = useRef(false);
  const writing = useRef(false);

  // Focus input when entering edit mode
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (returnToNote.current) {
      returnToNote.current = false;
      noteButton.current?.focus();
    }
  }, [editing]);

  const startEditing = useCallback(() => {
    setEditValue(bookmark.note ?? "");
    setEditing(true);
  }, [bookmark.note]);

  const finishEditing = useCallback(() => {
    returnToNote.current = document.activeElement === inputRef.current;
    setEditing(false);
  }, []);

  const cancelEditing = useCallback(() => {
    finishEditing();
    setEditValue(bookmark.note ?? "");
  }, [bookmark.note, finishEditing]);

  const saveNote = useCallback(async () => {
    if (writing.current) return;
    const trimmed = editValue.trim();
    const newNote = trimmed || null;

    // No change — just close
    if (newNote === (bookmark.note ?? null)) {
      finishEditing();
      return;
    }

    writing.current = true;
    setSaving(true);
    try {
      await updateMeetingBookmark(bookmark.id, newNote);
      onBookmarkUpdated((current) => current.map((b) =>
        b.id === bookmark.id ? { ...b, note: newNote ?? undefined } : b,
      ));
      finishEditing();
    } catch (err) {
      console.error("[BookmarksTab] Failed to update bookmark:", err);
      showToast(i18n.t("meeting:bookmarks.updateFailed"), "error");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, [editValue, bookmark.id, bookmark.note, onBookmarkUpdated, finishEditing]);

  const handleDelete = useCallback(async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (writing.current) return;
    const button = event.currentTarget;
    writing.current = true;
    setSaving(true);
    try {
      await deleteMeetingBookmark(bookmark.id);
      if (document.activeElement === button) {
        const row = button.closest("[data-bookmark]");
        const next = row?.nextElementSibling ?? row?.previousElementSibling;
        (next?.querySelector<HTMLElement>("[data-note]") ?? button.closest<HTMLElement>('[role="tabpanel"]'))?.focus();
      }
      onBookmarkUpdated((current) => current.filter((b) => b.id !== bookmark.id));
    } catch (err) {
      console.error("[BookmarksTab] Failed to delete bookmark:", err);
      showToast(i18n.t("meeting:bookmarks.deleteFailed"), "error");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, [bookmark.id, onBookmarkUpdated]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.stopPropagation();
      if (isImeKey(e.nativeEvent) || writing.current) return;
      if (e.key === "Enter") {
        e.preventDefault();
        saveNote();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelEditing();
      }
    },
    [saveNote, cancelEditing],
  );

  return (
    <div data-bookmark={bookmark.id} aria-busy={saving} className="group flex items-start gap-2.5 rounded-xl px-3 py-2.5 hover:bg-secondary/20 transition-colors">
      {/* Timestamp chip — clickable */}
      <Tooltip content={t("bookmarks.goTo")}>
        <button
          type="button"
          onClick={() => {
            onNavigateToBookmark?.(bookmark);
            if (isPlaying) seekToTimestamp(bookmark.timestamp_ms);
          }}
          className="ui-focus mt-0.5 min-h-7 shrink-0 rounded-md bg-primary/10 px-2 py-0.5 transition-colors hover:bg-primary/20 cursor-pointer"
        >
          <span className="tabular-nums text-[10px] font-semibold text-primary">
            {formatTimestamp(relativeMs)}
          </span>
        </button>
      </Tooltip>

      {/* Content — inline editable note */}
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            ref={inputRef}
            type="text"
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={saveNote}
            onKeyDown={handleKeyDown}
            readOnly={saving}
            aria-label={t("bookmarks.editNote")}
            className="w-full rounded-md border border-border/50 bg-background/50 px-2 py-1 text-xs leading-relaxed text-foreground/80 outline-none focus:border-ring focus:ring-1 focus:ring-primary/20 disabled:opacity-50"
            placeholder={t("bookmarks.notePlaceholder")}
          />
        ) : (
          <Tooltip content={t("bookmarks.clickToEdit")}>
            <button
              type="button"
              ref={noteButton}
              data-note=""
              disabled={saving}
              onClick={startEditing}
              className="ui-focus min-h-7 w-full text-left [overflow-wrap:anywhere] cursor-pointer rounded-md px-1 py-0.5 -mx-1 transition-colors hover:bg-secondary/30"
            >
              {bookmark.note ? (
                <span className="text-xs leading-relaxed text-foreground/80">{bookmark.note}</span>
              ) : (
                <span className="text-xs italic text-muted-foreground/40">{t("bookmarks.noNote")}</span>
              )}
            </button>
          </Tooltip>
        )}
        <p className="mt-0.5 text-[10px] text-muted-foreground/35">
          {formatRelativeTime(bookmark.created_at)}
        </p>
      </div>

      {/* Actions stay visible while the keyboard is in the row. */}
      {!editing && (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
          <Tooltip content={t("bookmarks.editNote")}>
            <button
              type="button"
              disabled={saving}
              onClick={startEditing}
              className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/40 hover:text-foreground/60 hover:bg-secondary/30 transition-colors cursor-pointer"
              aria-label={t("bookmarks.editNote")}
            >
              <Pencil className="h-3 w-3" />
            </button>
          </Tooltip>
          <Tooltip content={<KeyActionTip name={t("bookmarks.delete")} effect={t("help.bookmarkDelete")} />}>
            <button
              type="button"
              aria-disabled={saving}
              onClick={handleDelete}
              className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/40 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
              aria-label={t("bookmarks.delete")}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
