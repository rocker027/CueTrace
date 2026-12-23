// The bar that appears at the bottom of the transcript while lines are picked:
// the count, the actions that take the lines as their subject, an Ask box for a
// question about them, and Clear. The same actions as the assistant's buttons,
// with the same names and keys.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Check, HelpCircle, Radar, Send, X } from "lucide-react";
import { Tooltip } from "../ui/Tooltip";
import { TruncatedText } from "../ui/TruncatedText";
import { useT } from "../i18n";
import { actionDisplayName } from "../lib/actionNames";
import { ActionTip } from "./ActionTip";
import { MODE_ICONS } from "./ModeButtons";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { useStreamStore } from "../stores/streamStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useAutoAnswerRunning } from "../lib/autoAnswer";
import { modeHotkey } from "../lib/hotkeys";
import { askAboutSelection, selectedLinesLabel, SELECTION_MODES } from "../lib/transcriptSelection";
import type { IntelligenceMode } from "../lib/types";
import { lookUpSelection, radarEngine } from "../radar/runtime";

/** An action button of the bar: the look of the assistant's mode buttons. */
const ACTION_BASE =
  "ui-focus ui-focus-inset flex min-h-7 min-w-7 items-center justify-center gap-1 rounded-lg px-2 py-1 text-meta font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40";
const ACTION = `${ACTION_BASE} text-muted-foreground hover:bg-accent/50 hover:text-foreground`;
const ACTION_ON = `${ACTION_BASE} bg-info/10 text-info`;

type SelectionProps = { count: number; onClear?: (keyboard: boolean) => void };
const EMPTY_DRAFT = { text: "", open: false, focus: true };

// Sending unmounts the controls. Keep only the local draft owner alive, so a refusal
// can restore the question without leaving hotkeys or stream listeners subscribed.
export const SelectionBar = memo(function SelectionBar(props: SelectionProps) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  useLayoutEffect(() => {
    if (!props.count) setDraft(EMPTY_DRAFT);
  }, [props.count]);
  if (!props.count) return null;
  return <SelectionControls {...props} draft={draft} setDraft={setDraft} />;
});

function SelectionControls({ count, onClear, draft, setDraft }: SelectionProps & {
  draft: typeof EMPTY_DRAFT;
  setDraft: Dispatch<SetStateAction<typeof EMPTY_DRAFT>>;
}) {
  const t = useT("overlay");
  const actions = useAIActionsStore((s) => s.configs.actions);
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const streaming = useStreamStore((s) => s.isStreaming || s.phase === "sending");
  const autoRunning = useAutoAnswerRunning();
  // An automatic answer gives way to what you ask for; an answer you asked for does not.
  const locked = streaming && !autoRunning;
  const { open: askOpen, text: typed } = draft;
  const toggle = useCallback(() => {
    setDraft((current) => ({ ...current, open: !current.open, focus: true }));
  }, [setDraft]);
  const askButton = useRef<HTMLButtonElement>(null);

  // The Ask key (Settings > Hotkeys) opens this box while lines are picked.
  useEffect(() => {
    window.addEventListener("nexq:toggle-ask-input", toggle);
    return () => window.removeEventListener("nexq:toggle-ask-input", toggle);
  }, [toggle]);

  const modes = useMemo(
    () =>
      SELECTION_MODES.flatMap((mode) => {
        const cfg = actions[mode];
        if (!cfg || !cfg.visible) return [];
        return [{ mode, label: actionDisplayName(cfg, t), key: modeHotkey(mode as IntelligenceMode, hotkeys), Icon: MODE_ICONS[mode] }];
      }),
    [actions, hotkeys, t],
  );

  const clear = onClear ?? useTranscriptStore.getState().clearSelection;

  const send = () => {
    if (locked || !typed.trim()) return;
    askAboutSelection("AskQuestion", {
      typed,
      onFailed: () => setDraft({ text: typed, open: true, focus: document.activeElement === document.body }),
    });
  };

  const askCfg = actions.AskQuestion;
  const askVisible = !askCfg || askCfg.visible;
  const askName = askCfg ? actionDisplayName(askCfg, t) : t("selectionBar.askName");
  const askKey = modeHotkey("AskQuestion", hotkeys);

  return (
    <div className="selection-dock pointer-events-none absolute inset-x-1 bottom-2 z-10 flex justify-center">
      {/* One polite announcement per change of the count, for screen readers */}
      <span className="sr-only" role="status">{selectedLinesLabel(count)}</span>
      <div
        role="group"
        aria-label={t("selectionBar.group")}
        className="selection-bar-enter pointer-events-auto flex max-w-full flex-col gap-1 rounded-xl border border-border/60 bg-popover/95 p-1 shadow-lg backdrop-blur-md"
        // Keys typed or pressed here are not meeting shortcuts. Escape closes the Ask box first, then clears.
        onKeyDown={(e) => {
          if (e.key !== "Escape") {
            if (askOpen) e.stopPropagation();
            return;
          }
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (askOpen) {
            toggle();
            askButton.current?.focus();
          } else clear(true);
        }}
      >
        {askOpen && !locked && (
          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-info/20 bg-info/5 px-1.5 py-0.5 focus-within:border-ring">
            <input
              type="text"
              value={typed}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={t("selectionBar.placeholder")}
              aria-label={t("selectionBar.inputLabel")}
              maxLength={2000}
              autoFocus={draft.focus}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground/90 outline-none placeholder:text-muted-foreground/50"
            />
            <Tooltip content={<ActionTip name={t("selectionBar.send")} shortcut="Enter" help={t("selectionBar.help.send")} />}>
              <button
                type="button"
                onClick={send}
                disabled={!typed.trim()}
                aria-label={t("selectionBar.send")}
                className="ui-focus grid h-6 w-6 shrink-0 place-items-center rounded-md text-info transition-colors hover:bg-info/10 hover:text-info disabled:cursor-not-allowed disabled:opacity-30"
              >
                <Send className="h-3 w-3" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        )}
        <div className="selection-actions flex flex-wrap items-center justify-center gap-0.5">
          <span className="selection-count shrink-0 px-2 text-meta font-semibold tabular-nums text-foreground" aria-hidden="true">
            <span>{t("selectionBar.selected", { count })}</span>
            <span className="hidden items-center gap-1"><Check className="h-3 w-3" />{count}</span>
          </span>
          {modes.map(({ mode, label, key, Icon }) => {
            const name = key ? `${label} (${key})` : label;
            return (
              <Tooltip key={mode} content={<ActionTip name={label} shortcut={key} help={t("selectionBar.help.mode", { label })} />}>
                <button
                  type="button"
                  onClick={() => askAboutSelection(mode)}
                  disabled={locked}
                  aria-label={t("selectionBar.modeAria", { name })}
                  className={ACTION}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  <TruncatedText bare text={label} className="min-w-0 max-w-40" />
                </button>
              </Tooltip>
            );
          })}
          {askVisible && (
            <Tooltip content={<ActionTip name={askName} shortcut={askKey} help={t("selectionBar.help.ask")} />}>
              <button
                type="button"
                ref={askButton}
                onClick={toggle}
                disabled={locked}
                aria-pressed={askOpen}
                aria-label={t("selectionBar.askAria", { name: askName })}
                className={askOpen ? ACTION_ON : ACTION}
              >
                <HelpCircle className="h-3 w-3" aria-hidden="true" />
                <TruncatedText bare text={askName} className="min-w-0 max-w-40" />
              </button>
            </Tooltip>
          )}
          {/* The radar has its own lookups: an answer being written does not hold it up. */}
          {radarEngine() && (
            <Tooltip content={<ActionTip name={t("selectionBar.lookUp")} help={t("selectionBar.help.lookUp")} />}>
              <button type="button" onClick={() => lookUpSelection()} aria-label={t("selectionBar.lookUpAria")} className={ACTION}>
                <Radar className="h-3 w-3" aria-hidden="true" />
                <TruncatedText bare text={t("selectionBar.lookUp")} className="min-w-0 max-w-40" />
              </button>
            </Tooltip>
          )}
          <Tooltip content={<ActionTip name={t("selectionBar.clear")} shortcut="Esc" help={t("selectionBar.help.clear")} />}>
            <button type="button" onClick={(event) => clear(event.detail === 0)} aria-label={t("selectionBar.clear")} className={`${ACTION} selection-clear shrink-0 px-1.5`}>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
