import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCopyFeedback } from "../hooks/useCopyFeedback";
import { useDevLogStore, type DevLogEntry } from "../stores/devLogStore";
import { Copy, ExternalLink, Trash2, X } from "lucide-react";
import i18n, { useFormat, useT } from "../i18n";
import { Tooltip } from "../ui";

// For the detached window, we import Tauri's WebviewWindow API
async function openDetachedDevLog() {
  try {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    // Check if window already exists
    const existing = await WebviewWindow.getByLabel("devlog");
    if (existing) {
      await existing.setFocus();
      return;
    }
    // Create a new window pointing to the same app with ?view=devlog
    const devUrl = `${window.location.origin}${window.location.pathname}?view=devlog`;
    new WebviewWindow("devlog", {
      url: devUrl,
      title: i18n.t("app:devLog.windowTitle"),
      width: 700,
      height: 450,
      resizable: true,
      decorations: true,
      alwaysOnTop: false,
      center: true,
    });
  } catch (e) {
    console.error("[DevLog] Failed to open detached window:", e);
  }
}

/**
 * The Dev Log filling its parent (a panel of the meeting window's dock). The dock
 * decides when it is shown and owns Escape and sizing.
 */
export function DevLogEmbedded({ onClose }: { onClose?: () => void }) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <DevLogContent
        onClose={onClose}
        escapeCloses={false}
        onDetach={() => {
          openDetachedDevLog();
          onClose?.();
        }}
      />
    </div>
  );
}

/** Inline DevLog panel (embedded in OverlayView). */
export function DevLogPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const t = useT("app");
  const [height, setHeight] = useState(180);
  const isDragging = useRef(false);
  const startY = useRef(0);
  const startH = useRef(0);

  // Mouse drag resize
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    isDragging.current = true;
    startY.current = e.clientY;
    startH.current = height;
    e.preventDefault();
  }, [height]);

  useEffect(() => {
    if (!open) return;
    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      // Dragging UP increases height (startY - currentY)
      const delta = startY.current - e.clientY;
      setHeight(Math.max(80, Math.min(500, startH.current + delta)));
    };
    const onMouseUp = () => { isDragging.current = false; };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="shrink-0 flex flex-col border-t border-border/30 bg-card/90" style={{ height }}>
      {/* Resize handle at top */}
      <div
        onMouseDown={onMouseDown}
        className="h-1.5 shrink-0 cursor-ns-resize hover:bg-primary/20 transition-colors flex items-center justify-center"
        role="separator"
        aria-label={t("devLog.resize")}
      >
        <div className="h-0.5 w-8 rounded-full bg-border/30" />
      </div>
      <DevLogContent
        onClose={onClose}
        onDetach={() => {
          openDetachedDevLog();
          onClose();
        }}
      />
    </div>
  );
}

/** Full-page DevLog for the detached window. */
export function DevLogFullPage() {
  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground">
      <DevLogContent />
    </div>
  );
}

const FILTER_CATEGORIES = ["all", "speaker", "stt", "audio", "config", "rag"] as const;
type FilterCategory = (typeof FILTER_CATEGORIES)[number];

/** Shared content used by both inline panel and detached window. */
function DevLogContent({
  onClose,
  onDetach,
  escapeCloses = true,
}: {
  onClose?: () => void;
  onDetach?: () => void;
  escapeCloses?: boolean;
} = {}) {
  const t = useT("app");
  const format = useFormat();
  const entries = useDevLogStore((s) => s.entries);
  const clear = useDevLogStore((s) => s.clear);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const [filterCategory, setFilterCategory] = useState<FilterCategory>("all");

  const filteredEntries = useMemo(() => filterCategory === "all"
    ? entries
    : entries.filter((e) => e.source === filterCategory), [entries, filterCategory]);
  const { copy, copiedId, failed } = useCopyFeedback(entries.length ? filterCategory : null);

  // Auto-scroll when new entries arrive
  useEffect(() => {
    if (autoScrollRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredEntries]);

  const handleScroll = useCallback(() => {
    if (!scrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
    autoScrollRef.current = scrollHeight - scrollTop - clientHeight < 40;
  }, []);

  // Escape to close (inline only)
  useEffect(() => {
    if (!onClose || !escapeCloses) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, escapeCloses]);

  const handleCopyAll = useCallback(() => {
    const text = filteredEntries
      .map(
        (e) =>
          `[${e.timestamp.toLocaleTimeString()}] [${e.level.toUpperCase()}] [${e.source}] ${e.message}`
      )
      .join("\n");
    void copy(text);
  }, [copy, filteredEntries]);

  return (
    <>
      {/* Header */}
      <div className="flex max-h-[50%] shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 overflow-y-auto border-b border-border/30 px-2 py-1.5">
        <span className="text-meta font-semibold uppercase tracking-wider text-muted-foreground">
          {t("devLog.title")}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {/* Category filter buttons */}
          {FILTER_CATEGORIES.map((cat) => (
            <button
              key={cat}
              aria-pressed={filterCategory === cat}
              onClick={() => setFilterCategory(cat)}
              className={`ui-focus min-h-6 rounded px-1.5 py-0.5 text-meta font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                filterCategory === cat
                  ? "bg-accent text-foreground ring-1 ring-inset ring-primary/50"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {cat === "all" ? t("devLog.filterAll") : cat}
            </button>
          ))}
          <span className="text-meta tabular-nums text-muted-foreground">
            {filteredEntries.length}/{entries.length}
          </span>
          <Tooltip content={t("devLog.copyAll")}>
            <button
              onClick={handleCopyAll}
              disabled={!filteredEntries.length}
              className="ui-focus grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
              aria-label={t("devLog.copyAll")}
            >
              <Copy className="h-3 w-3" />
            </button>
          </Tooltip>
          <Tooltip content={t("devLog.clear")}>
            <button
              onClick={clear}
              disabled={!entries.length}
              className="ui-focus grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
              aria-label={t("devLog.clear")}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </Tooltip>
          {onDetach && (
            <Tooltip content={t("devLog.openSeparate")}>
              <button
                onClick={onDetach}
                className="ui-focus grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                aria-label={t("devLog.openSeparate")}
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            </Tooltip>
          )}
          {onClose && (
            <Tooltip content={escapeCloses ? t("devLog.closeEsc") : t("devLog.closeLabel")}>
              <button
                onClick={onClose}
                className="ui-focus grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                aria-label={escapeCloses ? t("devLog.closeEsc") : t("devLog.closeLabel")}
              >
                <X className="h-3 w-3" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {(copiedId || failed) && (
        <div role={failed ? "alert" : "status"} className="px-3 py-1 text-xs text-foreground">
          {t(failed ? "common:clipboard.failed" : "common:clipboard.copied")}
        </div>
      )}

      {/* Log entries */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        tabIndex={0}
        role="region"
        aria-label={t("devLog.title")}
        className="ui-focus min-h-0 flex-1 overflow-y-auto p-1.5 font-mono text-meta leading-relaxed"
      >
        {filteredEntries.length === 0 ? (
          <div className="flex h-full min-h-[60px] items-center justify-center text-muted-foreground">
            {entries.length === 0 ? t("devLog.waiting") : t("devLog.noEntries", { category: filterCategory })}
          </div>
        ) : (
          filteredEntries.map((entry) => (
            <LogRow key={entry.id} entry={entry} format={format} />
          ))
        )}
      </div>
    </>
  );
}

const LogRow = memo(function LogRow({ entry, format }: { entry: DevLogEntry; format: ReturnType<typeof useFormat> }) {
  return (
    <div className="flex flex-wrap gap-x-1.5 rounded px-1 py-0.5 hover:bg-accent/20">
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {format.date(entry.timestamp, { hour: "numeric", minute: "2-digit", second: "2-digit" })}
      </span>
      <span
        className={`shrink-0 font-semibold uppercase ${
          entry.level === "error"
            ? "text-destructive"
            : entry.level === "warn"
              ? "text-warning"
              : "text-info"
        }`}
      >
        {entry.level}
      </span>
      <span className="max-w-full break-all text-muted-foreground">
        [{entry.source}]
      </span>
      <span className="min-w-0 flex-[1_1_9rem] whitespace-pre-wrap break-words text-foreground">
        {entry.message}
      </span>
    </div>
  );
});
