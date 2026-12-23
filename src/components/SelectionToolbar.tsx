import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslationStore } from "../stores/translationStore";
import { translateText } from "../lib/ipc";
import type { TranslationResult } from "../lib/types";
import { Languages, Copy } from "lucide-react";
import { TranslationPopup } from "./TranslationPopup";
import { ConfirmDialog, Tooltip } from "../ui";
import { useT } from "../i18n";
import { useConfigStore } from "../stores/configStore";
import { placeBox, useMeasured, type Anchor } from "../ui/portal";
import { copyText } from "../lib/clipboard";
import { showToast } from "../stores/toastStore";
import { translationSend } from "../lib/privateSend";

/** Text inside a meeting kept out of AI carries this mark (see the meeting page), so a selection can tell. */
const PRIVATE_MARK = "[data-ai-private]";

export function SelectionToolbar() {
  const t = useT("app");
  const enabled = useTranslationStore((s) => s.selectionToolbarEnabled);
  const targetLang = useTranslationStore((s) => s.targetLang);
  const sourceLang = useTranslationStore((s) => s.sourceLang);
  const provider = useTranslationStore((s) => s.provider);
  const llmProvider = useConfigStore((s) => s.llmProvider);

  const [selectedText, setSelectedText] = useState("");
  const [position, setPosition] = useState<Anchor | null>(null);
  const [translationResult, setTranslationResult] = useState<TranslationResult | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const { setEl, size } = useMeasured(translationResult, toolbarRef);
  const generation = useRef(0);
  const selectedRange = useRef<Range | null>(null);
  // The selection is from a meeting kept out of AI: a translation that leaves this PC asks first.
  const [fromPrivate, setFromPrivate] = useState(false);
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false);
  askingRef.current = asking;

  const dismiss = useCallback(() => {
    generation.current++;
    selectedRange.current = null;
    setPosition(null);
    setSelectedText("");
    setTranslationResult(null);
    setIsTranslating(false);
    setAsking(false);
  }, []);

  const handleMouseUp = useCallback((event: MouseEvent) => {
    if (!enabled || askingRef.current || toolbarRef.current?.contains(event.target as Node)) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim();
    if (!text || text.length < 2 || !sel?.rangeCount) {
      // Don't dismiss immediately — let click-outside handle it
      return;
    }
    const range = sel.getRangeAt(0);
    selectedRange.current = range.cloneRange();
    generation.current++;
    setIsTranslating(false);
    setSelectedText(text);
    const node = range.commonAncestorContainer;
    const host = node instanceof Element ? node : node.parentElement;
    setFromPrivate(!!host?.closest(PRIVATE_MARK));
    setPosition(range.getBoundingClientRect());
    setTranslationResult(null);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      dismiss();
      return;
    }
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      generation.current++;
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [enabled, dismiss, handleMouseUp]);

  useEffect(() => {
    if (!position) return;
    const outside = (e: Event) => {
      if (askingRef.current || (e.target instanceof Node && toolbarRef.current?.contains(e.target))) return;
      dismiss();
    };
    const resize = () => {
      const range = selectedRange.current;
      if (range && !range.collapsed) setPosition(range.getBoundingClientRect());
      else if (!askingRef.current) dismiss();
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || askingRef.current || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("scroll", outside, true);
    document.addEventListener("keydown", handleEscape, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("scroll", outside, true);
      document.removeEventListener("keydown", handleEscape, true);
      window.removeEventListener("resize", resize);
    };
  }, [dismiss, position]);

  const send = translationSend(provider, llmProvider);
  const handleTranslate = async () => {
    if (!selectedText || isTranslating) return;
    const current = generation.current;
    const lang = targetLang || "en";
    setIsTranslating(true);
    try {
      const result = await translateText(
        selectedText,
        lang,
        sourceLang === "auto" ? undefined : sourceLang
      );
      if (current === generation.current) setTranslationResult(result);
    } catch {
      if (current === generation.current) showToast(t("common:genericError"), "error");
    } finally {
      if (current === generation.current) setIsTranslating(false);
    }
  };

  const handleCopy = async () => {
    const current = generation.current;
    if (await copyText(selectedText) && current === generation.current) dismiss();
  };

  const translateClicked = () => {
    if (fromPrivate && send) setAsking(true);
    else void handleTranslate();
  };

  if (!position || !enabled) return null;
  const { top, left, maxHeight, maxWidth } = placeBox(position, size, { align: "center", prefer: "above" });

  return (
    <div
      ref={setEl}
      className="fixed z-[9999] w-max"
      style={{ top, left, maxHeight, maxWidth, overflowY: size.height > maxHeight ? "auto" : undefined }}
    >
      {/* Mini toolbar */}
      <div className="flex gap-0.5 rounded-lg border border-border/40 bg-popover p-1 shadow-xl">
        <Tooltip content={t("selectionToolbar.translateHelp")}>
          <button
            onClick={translateClicked}
            disabled={isTranslating}
            aria-busy={isTranslating}
            aria-label={t("selectionToolbar.translate")}
            className="ui-focus flex min-h-7 min-w-7 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 transition-colors disabled:opacity-50"
          >
            <Languages className="h-3 w-3" />
            {isTranslating ? "..." : t("selectionToolbar.translate")}
          </button>
        </Tooltip>
        <Tooltip content={t("selectionToolbar.copy")}>
          <button
            onClick={handleCopy}
            className="ui-focus flex min-h-7 min-w-7 items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent transition-colors"
            aria-label={t("selectionToolbar.copy")}
          >
            <Copy className="h-3 w-3" />
          </button>
        </Tooltip>
      </div>

      <ConfirmDialog
        open={asking}
        title={t("meeting:container.privateAsk.translate.title")}
        body={t("meeting:container.privateAsk.translate.body", { service: send?.service ?? "" })}
        confirmLabel={t("meeting:container.privateAsk.translate.confirm")}
        cancelLabel={t("meeting:container.privateAsk.cancel")}
        onConfirm={() => {
          setAsking(false);
          void handleTranslate();
        }}
        onCancel={() => setAsking(false)}
      />

      {/* Translation popup */}
      {translationResult && (
        <TranslationPopup
          result={translationResult}
          onClose={() => setTranslationResult(null)}
        />
      )}
    </div>
  );
}
