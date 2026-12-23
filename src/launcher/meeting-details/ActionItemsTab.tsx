import { useState, useCallback, useRef, useEffect } from "react";
import { isImeKey } from "../../lib/ime";
import type { Meeting, ActionItem } from "../../lib/types";
import type { ActionItemsExtractionState } from "../../hooks/useActionItemsExtraction";
import { updateActionItem, deleteActionItem, saveMeetingActionItems } from "../../lib/ipc";
import { useStreamStore } from "../../stores/streamStore";
import { useConfigStore } from "../../stores/configStore";
import { copyText } from "../../lib/clipboard";
import { showToast } from "../../stores/toastStore";
import { useAudioPlayerStore } from "../../stores/audioPlayerStore";
import { formatTimestamp } from "../../lib/utils";
import { speakerDisplayName } from "../../lib/displayNames";
import { relMs } from "../../lib/time";
import { isCliAgent } from "../../lib/cliAgents";
import i18n, { useT } from "../../i18n";
import { ConfirmDialog, Menu, Tooltip } from "../../ui";
import {
  CheckSquare,
  Square,
  Sparkles,
  Loader2,
  X,
  RefreshCw,
  GripVertical,
  Pencil,
  Trash2,
  Check,
  Copy,
} from "lucide-react";

interface ActionItemsTabProps {
  meeting: Meeting;
  extraction: ActionItemsExtractionState;
  onItemsUpdated: (items: ActionItem[]) => void;
  savingElsewhere?: boolean;
  onSavingChange?: (saving: boolean) => void;
  replaceRequested?: boolean;
  onReplaceClose?: () => void;
}

// ---------------------------------------------------------------------------
// Individual action item row with inline edit, drag handle, delete
// ---------------------------------------------------------------------------
export function ActionItemRow({
  item,
  assignee,
  meetingStartMs,
  onToggle,
  onEdit,
  onDelete,
  onDragStart,
  onDragEnd,
  isDragTarget,
  busy = false,
  onMove,
  canMoveUp,
  canMoveDown,
}: {
  item: ActionItem;
  assignee?: { display_name: string; color?: string };
  meetingStartMs: number;
  onToggle: (id: string, completed: boolean) => void;
  onEdit: (id: string, text: string) => void | Promise<boolean>;
  busy?: boolean;
  onMove?: (id: string, direction: -1 | 1) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onDelete: (id: string) => void;
  onDragStart: (e: React.DragEvent, id: string) => void;
  onDragEnd: () => void;
  isDragTarget: boolean;
}) {
  const t = useT("meeting");
  const isPlaying = useAudioPlayerStore((s) => s.isPlaying);
  const seekToTimestamp = useAudioPlayerStore((s) => s.seekToTimestamp);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(item.text);
  const inputRef = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnToEdit = useRef(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (returnToEdit.current) {
      returnToEdit.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const closeEditor = () => {
    returnToEdit.current = !!editor.current?.contains(document.activeElement);
    setEditing(false);
  };

  const handleSave = async () => {
    if (submitting.current || busy) return;
    const trimmed = editText.trim();
    if (!trimmed || trimmed === item.text) {
      closeEditor();
      return;
    }
    submitting.current = true;
    try {
      if (await onEdit(item.id, trimmed) !== false) closeEditor();
    } finally {
      submitting.current = false;
    }
  };

  const relativeMs = relMs(item.timestamp_ms, meetingStartMs);
  const hasTimestamp = relativeMs > 0;
  const hasAssignee = !!assignee;
  const showMeta = hasTimestamp || hasAssignee;

  return (
    <div
      data-item-id={item.id}
      draggable={!editing && !busy && !!onMove}
      onDragStart={(e) => onDragStart(e, item.id)}
      onDragEnd={onDragEnd}
      className={`group flex items-start gap-1.5 rounded-xl px-2 py-2.5 transition-colors hover:bg-secondary/20 ${isDragTarget ? "border-t-2 border-primary/40" : "border-t-2 border-transparent"}`}
    >
      {onMove && (
        <Menu
          label={t("talkingPoints:list.reorderName")}
          items={[
            { id: "up", label: t("talkingPoints:list.moveUp"), disabled: !canMoveUp || busy, onSelect: () => onMove(item.id, -1) },
            { id: "down", label: t("talkingPoints:list.moveDown"), disabled: !canMoveDown || busy, onSelect: () => onMove(item.id, 1) },
          ]}
          renderTrigger={(props) => (
            <button
              {...props}
              type="button"
              aria-label={t("talkingPoints:list.reorder", { title: item.text })}
              aria-keyshortcuts="ArrowUp ArrowDown"
              aria-disabled={busy || editing}
              className="ui-focus inline-flex h-7 w-6 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-secondary active:cursor-grabbing"
              onClick={() => { if (!busy && !editing) props.onClick(); }}
              onKeyDown={(e) => {
                if (isImeKey(e.nativeEvent) || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                e.stopPropagation();
                if (!busy && !editing) onMove(item.id, e.key === "ArrowUp" ? -1 : 1);
              }}
            >
              <GripVertical className="h-4 w-4" />
            </button>
          )}
        />
      )}

      {/* Checkbox */}
      <button
        onClick={() => !busy && onToggle(item.id, !item.completed)}
        aria-disabled={busy}
        aria-pressed={item.completed}
        className="ui-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-primary transition-colors cursor-pointer"
        aria-label={item.completed ? t("actions.markIncomplete") : t("actions.markComplete")}
      >
        {item.completed ? (
          <CheckSquare className="h-4 w-4 text-success" />
        ) : (
          <Square className="h-4 w-4" />
        )}
      </button>

      {/* Content */}
      <div className="min-w-0 flex-1">
        {editing ? (
          <div
            ref={editor}
            className="flex items-center gap-1.5"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) void handleSave();
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.stopPropagation();
              if (isImeKey(e.nativeEvent)) return;
              if (e.key === "Enter" && e.target !== inputRef.current) return;
              e.preventDefault();
              if (submitting.current || busy) return;
              if (e.key === "Enter") void handleSave();
              else closeEditor();
            }}
          >
            <input
              ref={inputRef}
              type="text"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              aria-label={t("actions.edit")}
              readOnly={busy}
              className="min-w-0 flex-1 rounded-md border border-border/30 bg-background px-2 py-1 text-sm text-foreground outline-none focus:border-ring focus:ring-1 focus:ring-primary/20"
            />
            <button
              aria-disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleSave}
              aria-label={t("actions.saveEdit")}
              className="ui-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-success hover:bg-success/10 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              onMouseDown={(e) => e.preventDefault()}
              aria-disabled={busy}
              onClick={() => { if (!submitting.current && !busy) closeEditor(); }}
              aria-label={t("actions.cancelEdit")}
              className="ui-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <Tooltip content={t("actions.doubleClickEdit")}>
            <p
              onDoubleClick={() => { if (!busy) { setEditText(item.text); setEditing(true); } }}
              className={`text-sm leading-relaxed [overflow-wrap:anywhere] text-foreground/80 cursor-default ${
                item.completed ? "line-through text-muted-foreground/50" : ""
              }`}
            >
              {item.text}
            </p>
          </Tooltip>
        )}
        {showMeta && !editing && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground/40">
            {hasTimestamp && (
              <Tooltip content={t("actions.seek")} disabled={!isPlaying}>
                <button
                  type="button"
                  onClick={() => { if (isPlaying) seekToTimestamp(item.timestamp_ms); }}
                  disabled={!isPlaying}
                  className={`ui-focus min-h-6 min-w-6 tabular-nums transition-colors ${isPlaying ? "cursor-pointer hover:text-primary" : "cursor-default"}`}
                >
                  {formatTimestamp(relativeMs)}
                </button>
              </Tooltip>
            )}
            {hasTimestamp && hasAssignee && <span>&middot;</span>}
            {hasAssignee && (
              <span className="flex min-w-0 items-center gap-1 [overflow-wrap:anywhere] font-medium text-muted-foreground">
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: assignee.color ?? "#6b7280" }}
                />
                {assignee.display_name}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Keep actions visible while the keyboard is in this row. */}
      {!editing && (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
          <Tooltip content={t("actions.edit")}>
            <button
              ref={editButton}
              aria-disabled={busy}
              onClick={() => { if (!busy) { setEditText(item.text); setEditing(true); } }}
              className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground/60 hover:bg-secondary/30 transition-colors cursor-pointer"
              aria-label={t("actions.edit")}
            >
              <Pencil className="h-3 w-3" />
            </button>
          </Tooltip>
          <Tooltip content={t("actions.delete")}>
            <button
              aria-disabled={busy}
              onClick={() => !busy && onDelete(item.id)}
              className="ui-focus inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
              aria-label={t("actions.delete")}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main tab
// ---------------------------------------------------------------------------
export function ActionItemsTab({
  meeting,
  extraction,
  onItemsUpdated,
  savingElsewhere = false,
  onSavingChange,
  replaceRequested = false,
  onReplaceClose,
}: ActionItemsTabProps) {
  const t = useT("meeting");
  const items = meeting.action_items ?? [];
  const meetingStartMs = new Date(meeting.start_time).getTime();
  const isOtherStreaming = useStreamStore((s) => s.isStreaming);
  const llmModel = useConfigStore((s) => s.llmModel);
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const dragItemId = useRef<string | null>(null);
  const dragOverIdRef = useRef<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const hasTranscript = meeting.transcript.length > 0;
  // A CLI agent picks its own model, so an empty slot (Codex before its catalog is read) is fine.
  const hasLlm = !!llmModel || isCliAgent(llmProvider);
  const completedCount = items.filter((i) => i.completed).length;

  // Editing or moving an item writes the entire list. Keep it stable until the write settles.
  const [writing, setWriting] = useState(false);
  const pending = useRef(false);
  const busy = writing || savingElsewhere;
  const [moveNotice, setMoveNotice] = useState("");

  const save = useCallback(async (
    next: ActionItem[],
    commit: () => Promise<void>,
    failure: string,
  ) => {
    if (busy || pending.current) return false;
    pending.current = true;
    setWriting(true);
    onSavingChange?.(true);
    try {
      await commit();
      onItemsUpdated(next);
      return true;
    } catch {
      showToast(failure, "error");
      return false;
    } finally {
      pending.current = false;
      setWriting(false);
      onSavingChange?.(false);
    }
  }, [busy, onItemsUpdated, onSavingChange]);

  const replaceItems = useCallback((next: ActionItem[], failure: string) =>
    save(next, () => saveMeetingActionItems(
      meeting.id, JSON.stringify(next.map((item) => ({ ...item, meeting_id: meeting.id }))),
    ), failure), [meeting.id, save]);

  const handleToggle = (id: string, completed: boolean) =>
    save(items.map((item) => item.id === id ? { ...item, completed } : item),
      () => updateActionItem(id, completed), t("actions.saveFailed"));

  const handleEdit = (id: string, text: string) =>
    replaceItems(items.map((item) => item.id === id ? { ...item, text } : item), t("actions.saveFailed"));

  const handleDelete = (id: string) =>
    save(items.filter((item) => item.id !== id), () => deleteActionItem(id), t("actions.deleteFailed"));

  const move = useCallback(async (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    if (await replaceItems(next, t("actions.reorderFailed"))) {
      setMoveNotice(t("talkingPoints:list.movedTo", { title: moved.text, position: to + 1, total: items.length }));
    }
  }, [items, replaceItems, t]);

  const handleMove = (id: string, direction: -1 | 1) => {
    const from = items.findIndex(item => item.id === id);
    void move(from, from + direction);
  };

  // Drag & drop reorder — container-level handlers for reliability
  const findItemId = (el: HTMLElement | null): string | null => {
    while (el) {
      if (el.dataset?.itemId) return el.dataset.itemId;
      el = el.parentElement;
    }
    return null;
  };

  const handleDragStart = useCallback((e: React.DragEvent, id: string) => {
    dragItemId.current = id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
  }, []);

  const handleContainerDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const targetId = findItemId(e.target as HTMLElement);
    if (targetId && dragItemId.current && dragItemId.current !== targetId) {
      dragOverIdRef.current = targetId;
      setDragOverId(targetId);
    }
  }, []);

  const handleContainerDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      const fromId = dragItemId.current;
      const toId = dragOverIdRef.current;
      dragItemId.current = null;
      dragOverIdRef.current = null;
      setDragOverId(null);
      if (!fromId || !toId || fromId === toId) return;

      const fromIdx = items.findIndex((a) => a.id === fromId);
      const toIdx = items.findIndex((a) => a.id === toId);
      if (fromIdx === -1 || toIdx === -1) return;

      await move(fromIdx, toIdx);
    },
    [items, move]
  );

  const handleDragEnd = useCallback(() => {
    dragItemId.current = null;
    dragOverIdRef.current = null;
    setDragOverId(null);
  }, []);

  // Export as text
  const handleExport = useCallback(() => {
    const lines = items.map(
      (item, i) => `${item.completed ? "[x]" : "[ ]"} ${i + 1}. ${item.text}`
    );
    const text = `${i18n.t("meeting:actions.exportHeading", { title: meeting.title })}\n\n${lines.join("\n")}`;
    void copyText(text, i18n.t("meeting:actions.copiedToast"));
  }, [items, meeting.title]);

  // Re-extract
  const handleReextract = useCallback(() => {
    // Replacing existing items is asked in the app's own dialog, not the browser's.
    if (items.length > 0) {
      setConfirmReplace(true);
      return;
    }
    extraction.extract();
  }, [items.length, extraction]);

  const closeReplacement = () => {
    setConfirmReplace(false);
    onReplaceClose?.();
  };

  // ---- Extracting ---- //
  if (extraction.isExtracting) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <div className="rounded-xl border border-primary/20 bg-card/30 px-8 py-6 text-center">
          <Loader2 className="mx-auto mb-3 h-6 w-6 animate-spin text-primary" />
          <p className="mb-1 text-sm font-medium text-foreground/70">{t("actions.analyzing")}</p>
          <p className="mb-4 text-[11px] text-muted-foreground/40">{t("actions.extractingHint")}</p>
          <button onClick={extraction.cancel} className="flex items-center gap-1.5 mx-auto rounded-lg px-3 py-1.5 text-xs text-muted-foreground/50 hover:bg-secondary hover:text-foreground transition-colors cursor-pointer">
            <X className="h-3.5 w-3.5" />
            {t("actions.cancel")}
          </button>
        </div>
      </div>
    );
  }

  // ---- Error ---- //
  if (extraction.error && items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16">
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
          {extraction.error}
        </div>
        <button onClick={() => extraction.extract()} className="rounded-xl bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 cursor-pointer">
          {t("actions.tryAgain")}
        </button>
      </div>
    );
  }

  // ---- Has items ---- //
  if (items.length > 0) {
    return (
      <div className="p-3" aria-busy={busy}>
        <span role="status" className="sr-only">{moveNotice}</span>
        {extraction.error && <p role="alert" className="mb-2 text-xs text-destructive">{extraction.error}</p>}
        {/* Header bar */}
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold text-muted-foreground">
            {t("actions.completed", { done: completedCount, total: items.length })}
          </span>
          <div className="flex items-center gap-1">
            <Tooltip content={t("actions.copyTip")}>
              <button
                onClick={handleExport}
                className="ui-focus flex min-h-7 items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
              >
                <Copy className="h-3 w-3" />
                {t("actions.copy")}
              </button>
            </Tooltip>
            <Tooltip content={t("actions.reextractTip")}>
              <span className="inline-flex">
                <button
                  onClick={handleReextract}
                  disabled={busy || isOtherStreaming || extraction.isExtracting}
                  className="ui-focus flex min-h-7 items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors disabled:opacity-30 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  {t("actions.reextract")}
                </button>
              </span>
            </Tooltip>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mb-3 px-1">
          <div className="h-1 w-full overflow-hidden rounded-full bg-secondary/40">
            <div
              className="h-full rounded-full bg-success transition-all duration-300"
              style={{ width: `${Math.round((completedCount / items.length) * 100)}%` }}
            />
          </div>
        </div>

        {/* Checklist — container handles dragOver/drop for reliable reorder */}
        <div
          className="space-y-0.5"
          onDragOver={handleContainerDragOver}
          onDrop={handleContainerDrop}
        >
          {items.map((item, index) => {
            const speaker = meeting.speakers?.find((s) => s.id === item.assignee_speaker_id);
            return (
              <ActionItemRow
                key={item.id}
                item={item}
                assignee={speaker ? { display_name: speakerDisplayName(speaker.display_name, t, speaker.id), color: speaker.color } : undefined}
                meetingStartMs={meetingStartMs}
                busy={busy}
                onMove={items.length > 1 ? handleMove : undefined}
                canMoveUp={index > 0}
                canMoveDown={index < items.length - 1}
                onToggle={handleToggle}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                isDragTarget={dragOverId === item.id}
              />
            );
          })}
        </div>
        <ConfirmDialog
          open={confirmReplace || replaceRequested}
          title={t("actions.replaceTitle")}
          body={t("actions.confirmReplace", { count: items.length })}
          confirmLabel={t("actions.replaceConfirm")}
          cancelLabel={t("actions.cancel")}
          tone="danger"
          onConfirm={() => {
            closeReplacement();
            if (!busy) void extraction.extract();
          }}
          onCancel={closeReplacement}
        />
      </div>
    );
  }

  // ---- Empty state ---- //
  return (
    <div className="flex flex-col items-center justify-center py-16">
      <Sparkles className="mb-4 h-8 w-8 text-primary/20" />
      <p className="mb-1 text-sm font-semibold text-muted-foreground/50">{t("actions.emptyTitle")}</p>
      <p className="mb-5 max-w-xs text-center text-xs text-muted-foreground/40">
        {t("actions.emptyBody")}
      </p>
      <Tooltip
        content={
          !hasTranscript
            ? t("actions.extractTip.noTranscript")
            : !hasLlm
              ? t("actions.extractTip.configureLlm")
              : isOtherStreaming
                ? t("actions.extractTip.waitForAi")
                : t("actions.extractTip.ready")
        }
      >
        <span className="inline-flex">
          <button
            onClick={() => extraction.extract()}
            disabled={!hasTranscript || !hasLlm || isOtherStreaming}
            className="flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/10 transition-all duration-200 hover:shadow-lg hover:shadow-primary/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            {t("actions.emptyTitle")}
          </button>
        </span>
      </Tooltip>
    </div>
  );
}
