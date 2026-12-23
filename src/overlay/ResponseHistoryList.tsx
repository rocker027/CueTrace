import { useEffect, useRef } from "react";
import { Pin, X } from "lucide-react";
import type { AIResponse } from "../lib/types";
import { pastActionName } from "../lib/actionNames";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { formatAnswerTime, formatDuration, previewLine } from "./responseFormat";
import { useT } from "../i18n";
import { Tooltip, useFocusTrap } from "../ui";
import { TruncatedText } from "../ui/TruncatedText";

/**
 * Every answer of the meeting, newest first, in the history popover. Arrow keys move between answers, Enter opens one, Escape closes.
 */
export function ResponseHistoryList({
  responses,
  pinnedIds,
  selectedId,
  meetingStart,
  onSelect,
  onClose,
}: {
  responses: AIResponse[];
  pinnedIds: Set<string>;
  selectedId: string | null;
  meetingStart: number | null;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT("overlay");
  const actions = useAIActionsStore((s) => s.configs.actions);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const root = useRef<HTMLDivElement>(null);
  const initial = useRef<HTMLButtonElement | null>(null);
  const start = Math.max(0, responses.findIndex((r) => r.id === selectedId));
  useFocusTrap(root, true, initial);

  // Focus the answer on screen (or the newest) when the list opens.
  useEffect(() => {
    initial.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) return;
    const idx = itemRefs.current.findIndex((el) => el === document.activeElement);
    const move = (to: number) => {
      e.preventDefault();
      const target = itemRefs.current[(to + responses.length) % responses.length];
      if (!target) return;
      for (const button of itemRefs.current) {
        if (button) button.tabIndex = button === target ? 0 : -1;
      }
      target.focus();
    };
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        onClose();
        break;
      case "ArrowDown":
        move(idx + 1);
        break;
      case "ArrowUp":
        move(idx - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(responses.length - 1);
        break;
    }
  };

  return (
    <div
      ref={root}
      className="px-2 pb-2"
      onKeyDown={onKeyDown}
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border/40 bg-popover px-1 py-1.5">
        <span className="text-xs font-semibold text-foreground">
          {t("responseHistory.title", { count: responses.length })}
        </span>
        <Tooltip content={t("responseHistory.close")}>
          <button
            type="button"
            onClick={onClose}
            className="ui-focus rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label={t("responseHistory.close")}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      <ul className="space-y-0.5 p-0.5">
        {responses.map((r, idx) => {
          const selected = r.id === selectedId;
          const timing = r.total_ms || r.latency_ms;
          return (
            <li key={r.id}>
              <button
                ref={(el) => {
                  itemRefs.current[idx] = el;
                  if (idx === start) initial.current = el;
                }}
                type="button"
                tabIndex={idx === start ? 0 : -1}
                onClick={() => onSelect(r.id)}
                aria-current={selected ? "true" : undefined}
                className={`ui-focus w-full scroll-mt-12 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 ${
                  selected ? "bg-primary/10" : "hover:bg-accent/40"
                }`}
              >
                <span className="flex items-center gap-2">
                  <TruncatedText
                    text={pastActionName(actions, r.mode, t)}
                    className={`min-w-0 text-xs font-semibold ${selected ? "text-primary" : "text-foreground/80"}`}
                  />
                  {pinnedIds.has(r.id) && <Pin className="h-2.5 w-2.5 text-warning/70" aria-label={t("responseHistory.pinned")} />}
                  <span className="ml-auto shrink-0 font-mono text-meta tabular-nums text-muted-foreground">
                    {formatAnswerTime(r.timestamp, meetingStart)}
                    {timing ? ` · ${formatDuration(timing)}` : ""}
                  </span>
                </span>
                <TruncatedText text={previewLine(r.content)} className="mt-0.5 block max-w-full text-xs text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
