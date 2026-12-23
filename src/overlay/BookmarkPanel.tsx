import { isImeKey } from "../lib/ime";
import { useBookmarkStore } from "../stores/bookmarkStore";
import { useMeetingStore } from "../stores/meetingStore";
import { formatDurationLong } from "../lib/utils";
import { Bookmark, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { jumpToSegment, jumpToTranscript } from "../live-notes/jump";
import type { MeetingBookmark } from "../lib/types";
import { useT } from "../i18n";
import { meetingBase, relMs } from "../lib/time";
import { Tooltip } from "../ui";
import { TruncatedText } from "../ui/TruncatedText";

export function BookmarkPanel() {
  const t = useT("overlay");
  const bookmarks = useBookmarkStore((s) => s.bookmarks);
  const removeBookmark = useBookmarkStore((s) => s.removeBookmark);
  const updateBookmarkNote = useBookmarkStore((s) => s.updateBookmarkNote);
  const meetingStartTime = useMeetingStore((s) => s.meetingStartTime);
  const base = meetingBase(meetingStartTime, bookmarks.map((b) => b.timestamp_ms));
  const sorted = bookmarks
    .map((bookmark) => ({ bookmark, elapsedMs: relMs(bookmark.timestamp_ms, base) }))
    .sort((a, b) => a.elapsedMs - b.elapsedMs);

  return (
    <div tabIndex={-1} role="region" aria-label={t("panels.bookmarks")} className="ui-focus max-h-40 overflow-y-auto px-2 py-1.5">
      {sorted.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">{t("bookmarkPanel.empty")}</p>
      ) : (
        <>
          <div className="mb-1 flex items-center gap-1.5 px-1">
            <Bookmark className="h-3 w-3 text-primary/60" />
            <span className="ui-meta text-muted-foreground">
              {t("bookmarkPanel.saved", { count: sorted.length })}
            </span>
          </div>
          <div className="space-y-0.5">
            {sorted.map(({ bookmark: b, elapsedMs }) => (
              <BookmarkRow
                key={b.id}
                bookmark={b}
                elapsedMs={elapsedMs}
                onUpdateNote={(note) => updateBookmarkNote(b.id, note)}
                onRemove={() => removeBookmark(b.id)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function BookmarkRow({
  bookmark,
  elapsedMs,
  onUpdateNote,
  onRemove,
}: {
  bookmark: MeetingBookmark;
  elapsedMs: number;
  onUpdateNote: (note: string) => void;
  onRemove: () => void;
}) {
  const t = useT("overlay");
  const [editNote, setEditNote] = useState(bookmark.note ?? "");
  const [editing, setEditing] = useState(false);

  const time = formatDurationLong(elapsedMs);
  const noteButton = useRef<HTMLElement>(null);
  const returnToNote = useRef(false);
  const editLabel = bookmark.note ? t("pointsPanel.editNote") : t("bookmarkPanel.addNote");
  useLayoutEffect(() => {
    if (!editing && returnToNote.current) {
      returnToNote.current = false;
      noteButton.current?.focus();
    }
  }, [editing]);

  const finishEditing = (save: boolean, keyboard: boolean) => {
    returnToNote.current = keyboard;
    if (save && editNote !== (bookmark.note ?? "")) onUpdateNote(editNote);
    setEditing(false);
  };

  return (
    <div data-bookmark={bookmark.id} className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-secondary/20">
      <Tooltip content={t("bookmarkPanel.jumpToLine")}>
        <button
          type="button"
          onClick={() => bookmark.segment_id ? jumpToSegment(bookmark.segment_id) : jumpToTranscript(elapsedMs)}
          className="ui-focus min-h-7 shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 hover:bg-primary/20 transition-colors cursor-pointer"
          aria-label={`${t("bookmarkPanel.jumpToLine")} · ${time}`}
        >
          <span className="tabular-nums text-[11px] font-semibold text-primary">{time}</span>
        </button>
      </Tooltip>
      <div className="flex-1 min-w-0">
        {editing ? (
          <input
            autoFocus
            value={editNote}
            aria-label={`${editLabel} · ${time}`}
            onChange={(e) => setEditNote(e.target.value)}
            onBlur={() => finishEditing(true, false)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.stopPropagation();
              if (isImeKey(e.nativeEvent)) return;
              e.preventDefault();
              finishEditing(e.key === "Enter", true);
            }}
            maxLength={500}
            placeholder={t("bookmarkPanel.addNote")}
            className="ui-focus w-full min-h-7 rounded-md bg-secondary/20 px-1 text-xs text-foreground placeholder:text-muted-foreground"
          />
        ) : (
          <TruncatedText
            as="button"
            type="button"
            data-note=""
            innerRef={noteButton}
            text={bookmark.note || editLabel}
            tip={editLabel}
            aria-label={[bookmark.note, editLabel, time].filter(Boolean).join(" · ")}
            className={`ui-focus block min-h-7 w-full rounded-md px-1 text-left text-xs hover:bg-secondary/30 cursor-pointer ${bookmark.note ? "text-foreground" : "italic text-muted-foreground"}`}
            onClick={() => {
              setEditNote(bookmark.note ?? "");
              setEditing(true);
            }}
          />
        )}
      </div>
      <Tooltip content={t("bookmarkPanel.remove")}>
        <button
          type="button"
          onClick={(e) => {
            const button = e.currentTarget;
            if (document.activeElement === button) {
              const row = button.closest("[data-bookmark]");
              const next = row?.nextElementSibling ?? row?.previousElementSibling;
              (next?.querySelector<HTMLElement>("[data-note]") ?? button.closest<HTMLElement>('[role="region"]'))?.focus();
            }
            onRemove();
          }}
          className="ui-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
          aria-label={`${t("bookmarkPanel.remove")} · ${time}`}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}
