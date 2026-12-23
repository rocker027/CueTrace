import { readingTextColor } from "../lib/themeText";
import { memo, useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, useId } from "react";
import { showToast } from "../stores/toastStore";
import { useStreamStore } from "../stores/streamStore";
import { useMeetingStore } from "../stores/meetingStore";
import {
  Sparkles,
  ArrowDown,
  Pin,
  PinOff,
  Copy,
  Check,
  Globe,
  History,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { noRemoteImages } from "../lib/answerMarkdown";
import { pastActionName } from "../lib/actionNames";
import { useAIActionsStore } from "../stores/aiActionsStore";
import type { AIResponse, StreamSource } from "../lib/types";
import { useConfigStore } from "../stores/configStore";
import { ReadingSettings } from "./ReadingSettings";
import { ResponseProgress } from "./ResponseProgress";
import { ResponseHistoryList } from "./ResponseHistoryList";
import { formatDuration } from "./responseFormat";
import { SourceChips } from "../sources/SourceChips";
import { CHIP_BASE, CHIP_OFF } from "./chipStyles";
import { Tooltip } from "../ui/Tooltip";
import { Popover } from "../ui/Popover";
import { tabKeys } from "../ui/tabKeys";
import { Trans } from "react-i18next";
import { useT } from "../i18n";
import { revealSelection, selectedLinesLabel } from "../lib/transcriptSelection";
import { SourceActivityLines, SourceNotices } from "../sources/SourceActivityLines";
import { TruncatedText } from "../ui/TruncatedText";

/** "current", "resp-<id>" (a history answer) or "pinned-<id>". */
type TabId = "current" | `resp-${string}` | `pinned-${string}`;

/** Answers shown as tabs next to "Current"; the rest are in History. */
const PREVIOUS_TABS = 4;

// Sub-PRD 6: Streaming markdown, response history tabs, pin/copy
export function AIResponsePanel({ short = false }: { short?: boolean } = {}) {
  const t = useT("overlay");
  const panelId = useId();
  const actions = useAIActionsStore((s) => s.configs.actions);
  const isStreaming = useStreamStore((s) => s.isStreaming);
  const phase = useStreamStore((s) => s.phase);
  // Only the visible streaming body needs the incremental text.
  const currentContent = useStreamStore((s) => s.phase === "idle" && !s.isStreaming ? s.currentContent : "");
  const currentMode = useStreamStore((s) => s.currentMode);
  const currentId = useStreamStore((s) => s.currentId);
  const error = useStreamStore((s) => s.error);
  const currentSources = useStreamStore((s) => s.currentSources);
  const currentActivity = useStreamStore((s) => s.currentActivity);
  const currentNotices = useStreamStore((s) => s.currentNotices);
  const responseHistory = useStreamStore((s) => s.responseHistory);
  const pinnedResponses = useStreamStore((s) => s.pinnedResponses);
  const pinResponse = useStreamStore((s) => s.pinResponse);
  const unpinResponse = useStreamStore((s) => s.unpinResponse);
  const meetingStart = useMeetingStore((s) => s.meetingStartTime);

  const assistKey = useConfigStore((s) => s.hotkeys.mode_assist);
  const aiResponseFontSize = useConfigStore((s) => s.aiResponseFontSize ?? 12);
  const aiResponseTextColor = useConfigStore((s) => s.aiResponseTextColor ?? "#d4d4d8");
  const aiResponseLineHeight = useConfigStore((s) => s.aiResponseLineHeight ?? 1.6);
  const aiResponseHPad = useConfigStore((s) => s.aiResponseHPad ?? 0);
  const aiResponseAlign = useConfigStore((s) => s.aiResponseAlign ?? "left");
  const proseStyle = {
    fontSize: `${aiResponseFontSize}px`,
    color: readingTextColor(aiResponseTextColor),
    lineHeight: aiResponseLineHeight,
    paddingLeft: `${aiResponseHPad}px`,
    paddingRight: `${aiResponseHPad}px`,
    textAlign: aiResponseAlign as React.CSSProperties["textAlign"],
  };

  const [activeTab, setActiveTab] = useState<TabId>("current");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const historyButtonRef = useRef<HTMLButtonElement>(null);

  // A request in flight: clicked (sending) or streaming.
  const inFlight = isStreaming || phase !== "idle";

  const [paused, setPaused] = useState(false);
  const follow = useRef(true);
  const scrollToEnd = useCallback(() => {
    const el = scrollRef.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, []);

  const trackReading = () => {
    const el = scrollRef.current;
    if (!el || activeTab !== "current" || !inFlight) return;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    if (nearEnd === follow.current) return;
    follow.current = nearEnd;
    setPaused(!nearEnd);
  };

  // Start each request on Current. Switching to a previous answer while it
  // streams gives that answer its own reading position until the reader leaves.
  useLayoutEffect(() => {
    if (inFlight) {
      setActiveTab("current");
      setHistoryOpen(false);
      follow.current = true;
      setPaused(false);
      scrollToEnd();
    }
  }, [inFlight, scrollToEnd]);

  useLayoutEffect(() => {
    follow.current = true;
    setPaused(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [activeTab]);

  useLayoutEffect(() => {
    if (activeTab === "current" && inFlight) scrollToEnd();
  }, [activeTab, inFlight, currentActivity, currentNotices, scrollToEnd]);

  const copyTimer = useRef<number | undefined>(undefined);
  const chat = useT("chat");
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const handleCopy = useCallback(
    async (content: string, id: string) => {
      try {
        await navigator.clipboard.writeText(content);
        window.clearTimeout(copyTimer.current);
        setCopiedId(id);
        copyTimer.current = window.setTimeout(() => setCopiedId(null), 2000);
      } catch {
        showToast(chat("answer.copyFailed"), "error");
      }
    },
    [chat]
  );

  const pinnedIds = useMemo(() => new Set(pinnedResponses.map((r) => r.id)), [pinnedResponses]);

  const handlePin = useCallback(
    (id: string) => {
      if (pinnedIds.has(id)) {
        unpinResponse(id);
      } else {
        pinResponse(id);
      }
    },
    [pinnedIds, pinResponse, unpinResponse]
  );

  // Tabs: Current, the previous answers (never the current one again), pinned.
  const previousResponses = useMemo(
    () => responseHistory.filter((r) => r.id !== currentId).slice(0, PREVIOUS_TABS),
    [responseHistory, currentId]
  );
  const currentResponse = currentId ? responseHistory.find((r) => r.id === currentId) ?? null : null;
  const hasTabs = previousResponses.length > 0 || pinnedResponses.length > 0;

  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    historyButtonRef.current?.focus();
  }, []);

  // The answer a history / pinned tab shows (by id, so new answers never shift it)
  let displayResponse: AIResponse | null = null;
  if (activeTab !== "current") {
    const id = activeTab.replace(/^(resp|pinned)-/, "");
    displayResponse =
      responseHistory.find((r) => r.id === id) ?? pinnedResponses.find((r) => r.id === id) ?? null;
  }
  useLayoutEffect(() => {
    if (activeTab === "current") return;
    if (!displayResponse) setActiveTab("current");
    else if (activeTab.startsWith("pinned-") && !pinnedIds.has(displayResponse.id)) {
      setActiveTab(displayResponse.id === currentId ? "current" : `resp-${displayResponse.id}`);
    }
  }, [activeTab, displayResponse, currentId, pinnedIds]);
  const displayContent = displayResponse?.content || null;
  const selectedId = activeTab === "current" ? currentId : displayResponse?.id ?? null;
  // An answer opened from History that has no tab of its own.
  const openedFromHistory =
    activeTab.startsWith("resp-") && !previousResponses.some((r) => `resp-${r.id}` === activeTab);

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* Tabs row */}
      {hasTabs && (
        <div className={`flex shrink-0 items-center gap-1.5 ${short ? "mb-1" : "mb-2 pb-1.5"}`}>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto" role="tablist" onKeyDown={tabKeys} aria-label={t("aiResponse.tabsLabel")}>
            <TabButton
              panelId={panelId}
              fallback={openedFromHistory}
              label={t("aiResponse.current")}
              active={activeTab === "current"}
              onClick={() => setActiveTab("current")}
            />
            {previousResponses.map((resp) => (
              <TabButton
                panelId={panelId}
                key={`resp-${resp.id}`}
                label={pastActionName(actions, resp.mode, t)}
                active={activeTab === `resp-${resp.id}`}
                onClick={() => setActiveTab(`resp-${resp.id}`)}
                secondary
              />
            ))}
            {pinnedResponses.map((resp) => (
              <TabButton
                panelId={panelId}
                key={`pinned-${resp.id}`}
                label={pastActionName(actions, resp.mode, t)}
                active={activeTab === `pinned-${resp.id}`}
                onClick={() => setActiveTab(`pinned-${resp.id}`)}
                pinned
              />
            ))}
          </div>
          {responseHistory.length > 0 && (
            <button
              ref={historyButtonRef}
              type="button"
              onClick={() => (historyOpen ? closeHistory() : setHistoryOpen(true))}
              aria-expanded={historyOpen}
              aria-haspopup="dialog"
              aria-label={t("aiResponse.historyLabel", { count: responseHistory.length })}
              className={`ui-focus flex min-h-6 shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium transition-colors duration-150 ${
                historyOpen || openedFromHistory
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground/60 hover:bg-muted/30 hover:text-muted-foreground"
              }`}
            >
              <History className="h-2.5 w-2.5" aria-hidden="true" />
              {!short && t("aiResponse.history")} <span className="tabular-nums">{responseHistory.length}</span>
            </button>
          )}
          {short && <ReadingSettings panel="assistant" compact />}
        </div>
      )}

      {/* Content area */}
      <div className="relative flex-1 min-h-0">
      <Popover
        open={historyOpen && hasTabs}
        onClose={closeHistory}
        anchorRef={historyButtonRef}
        label={t("responseHistory.label")}
        align="end"
        className="w-[22rem]"
      >
        <ResponseHistoryList
          responses={responseHistory}
          pinnedIds={pinnedIds}
          selectedId={selectedId}
          meetingStart={meetingStart}
          onSelect={(id) => {
            setActiveTab(id === currentId ? "current" : `resp-${id}`);
            closeHistory();
          }}
          onClose={closeHistory}
        />
      </Popover>
      <div ref={scrollRef} onScroll={trackReading} className="ui-focus absolute inset-0 overflow-y-auto [overflow-wrap:anywhere]" role="tabpanel" id={panelId} tabIndex={0} aria-label={t("aiResponse.contentLabel")}>
        {activeTab === "current" && error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{error}</p>
        )}
        {/* Request in flight: progress, then the words as they arrive */}
        {activeTab === "current" && inFlight && (
          <div className="space-y-2.5" aria-atomic="false">
            <ResponseProgress />
            <SourceActivityLines lines={currentActivity.map((a) => a.label)} />
            <SourceNotices notices={currentNotices} />
            <StreamingMarkdown style={proseStyle} onContent={scrollToEnd} />
          </div>
        )}

        {/* Finished current content (not streaming) */}
        {activeTab === "current" && !inFlight && !error && currentContent && (
          <div className="space-y-2.5">
            {currentMode && (
              <AnswerHeader
                response={currentResponse}
                mode={currentMode}
                copied={copiedId === "current"}
                pinned={currentResponse ? pinnedIds.has(currentResponse.id) : false}
                onCopy={() => handleCopy(currentContent, "current")}
                onPin={currentResponse ? () => handlePin(currentResponse.id) : undefined}
              />
            )}
            <SourceNotices notices={currentResponse?.source_notices ?? []} />
            <div className="prose prose-sm prose-invert max-w-none leading-relaxed" style={proseStyle}>
              <AnswerMarkdown text={currentContent} />
            </div>
            <SourcesList sources={currentSources} />
            <SourceChips chips={currentResponse?.source_chips ?? []} />
          </div>
        )}

        {/* History / pinned tab content */}
        {activeTab !== "current" && displayContent && displayResponse && (
          <div className="space-y-2.5">
            <AnswerHeader
              response={displayResponse}
              mode={displayResponse.mode}
              copied={copiedId === displayResponse.id}
              pinned={pinnedIds.has(displayResponse.id)}
              onCopy={() => handleCopy(displayContent, displayResponse!.id)}
              onPin={() => handlePin(displayResponse!.id)}
            />
            <SourceNotices notices={displayResponse.source_notices ?? []} />
            <div className="prose prose-sm prose-invert max-w-none leading-relaxed" style={proseStyle}>
              <AnswerMarkdown text={displayContent} />
            </div>
            <SourcesList sources={displayResponse.sources} />
            <SourceChips chips={displayResponse.source_chips ?? []} />
          </div>
        )}

        {/* Empty state */}
        {activeTab === "current" && !inFlight && !error && !currentContent && (
          <div className="flex h-full flex-col items-center justify-center gap-2">
            <Sparkles className="h-5 w-5 text-primary/30" />
            {assistKey && (
            <p className="text-xs text-muted-foreground/50">
              <Trans
                i18nKey="aiResponse.emptyHint"
                ns="overlay"
                values={{ key: assistKey }}
                components={{ k: <kbd className="mx-0.5 rounded border border-border/30 bg-secondary/30 px-1.5 py-0.5 font-mono text-meta text-foreground/70" /> }}
              />
            </p>
            )}
          </div>
        )}
      </div>
      {paused && inFlight && activeTab === "current" && (
        <button
          type="button"
          onClick={() => {
            follow.current = true;
            setPaused(false);
            scrollRef.current?.focus({ preventScroll: true });
            scrollToEnd();
          }}
          className="ui-focus absolute bottom-2 right-3 flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-popover px-3 text-xs font-medium text-foreground shadow-md hover:bg-accent"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          {t("transcriptPanel.scrollLatest")}
        </button>
      )}
      </div>

      {!short && (
        <div className="flex shrink-0 justify-end border-t border-border/30 pt-1">
          <ReadingSettings panel="assistant" />
        </div>
      )}
    </div>
  );
}

const AnswerMarkdown = memo(function AnswerMarkdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={noRemoteImages}>{text}</ReactMarkdown>;
});

// The first words and completed answer render immediately. During a burst,
// parse at most one additional Markdown document per 50 ms. The store still
// receives every token, and a hidden or unmounted preview owns no timer.
function StreamingMarkdown({ style, onContent }: { style: React.CSSProperties; onContent: () => void }) {
  const [text, setText] = useState(() => useStreamStore.getState().currentContent);
  useLayoutEffect(() => {
    let timer: number | undefined;
    const publish = () => {
      timer = undefined;
      setText(useStreamStore.getState().currentContent);
    };
    const stop = useStreamStore.subscribe((next, prev) => {
      if (next.currentContent === prev.currentContent) return;
      if (!prev.currentContent || !next.currentContent || next.streamRequestId !== prev.streamRequestId) {
        window.clearTimeout(timer);
        publish();
      } else if (timer === undefined) {
        timer = window.setTimeout(publish, 50);
      }
    });
    publish();
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);
  useLayoutEffect(onContent, [text, onContent]);

  if (!text) return null;
  return (
    <div className="prose prose-sm prose-invert max-w-none leading-relaxed" style={style}>
      <AnswerMarkdown text={text} />
      <span className="ml-0.5 inline-block h-3 w-0.5 animate-pulse bg-primary/60" />
    </div>
  );
}

// --- Sub-components ---

function SourcesList({ sources }: { sources?: StreamSource[] }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border/10 pt-2">
      <Globe className="h-3 w-3 shrink-0 text-muted-foreground/40" aria-hidden="true" />
      {sources.map((source, idx) => (
        <TruncatedText
          as="a"
          key={`${source.url}-${idx}`}
          text={source.title}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={source.url}
          className="max-w-[14rem] rounded-full bg-accent/30 px-2 py-0.5 text-meta text-muted-foreground/70 hover:bg-accent/50 hover:text-foreground/80 transition-colors"
        />
      ))}
    </div>
  );
}

/** Mode badge, scope and timing ("1.2 s · first words 0.6 s"), with copy / pin. */
function AnswerHeader({
  response,
  mode,
  copied,
  pinned,
  onCopy,
  onPin,
}: {
  response: AIResponse | null;
  mode: AIResponse["mode"];
  copied: boolean;
  pinned: boolean;
  onCopy: () => void;
  onPin?: () => void;
}) {
  const t = useT("overlay");
  const actions = useAIActionsStore((s) => s.configs.actions);
  const total = response ? response.total_ms || response.latency_ms : null;
  const timing = [
    total ? formatDuration(total) : null,
    response?.first_token_ms != null ? t("aiResponse.firstWords", { time: formatDuration(response.first_token_ms) }) : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-meta font-medium text-primary/80">
          {pastActionName(actions, mode, t)}
        </span>
        {response?.about && (
          // What the answer was about: the lines picked in the transcript. Press to see them again.
          <Tooltip content={t("aiResponse.showLines")}>
            <button
              type="button"
              onClick={() => revealSelection(response.about!.segmentIds)}
              className={`${CHIP_BASE} ${CHIP_OFF} shrink-0`}
            >
              {t("aiResponse.about", { lines: selectedLinesLabel(response.about.count) })}
            </button>
          </Tooltip>
        )}
        {(timing || response?.scope_label) && (
          <TruncatedText text={[response?.scope_label, timing].filter(Boolean).join(" · ")} className="min-w-0 text-meta tabular-nums text-muted-foreground/45" />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <ActionButton
          icon={copied ? Check : Copy}
          label={t("aiResponse.copy")}
          onClick={onCopy}
          active={copied}
        />
        {onPin && (
          <ActionButton
            icon={pinned ? PinOff : Pin}
            label={pinned ? t("aiResponse.unpin") : t("aiResponse.pin")}
            onClick={onPin}
          />
        )}
      </div>
    </div>
  );
}

function TabButton({
  panelId,
  fallback,
  label,
  active,
  onClick,
  secondary,
  pinned,
}: {
  panelId: string;
  fallback?: boolean;
  label: string;
  active: boolean;
  onClick: () => void;
  secondary?: boolean;
  pinned?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      type="button"
      role="tab"
      aria-controls={panelId}
      tabIndex={active || fallback ? 0 : -1}
      aria-selected={active}
      className={`ui-focus min-h-6 shrink-0 rounded-full px-2.5 py-0.5 text-meta font-medium transition-colors duration-150 ${
        active
          ? "bg-primary/20 text-primary"
          : secondary
            ? "text-muted-foreground/70 hover:bg-muted/30 hover:text-muted-foreground"
            : pinned
              ? "text-warning/70 hover:bg-warning/10 hover:text-warning"
              : "text-muted-foreground/70 hover:bg-muted/30 hover:text-muted-foreground"
      }`}
    >
      {pinned && <Pin className="mr-0.5 inline-block h-2.5 w-2.5" aria-hidden="true" />}
      {label}
    </button>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  active,
}: {
  icon: typeof Copy;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <button
        onClick={onClick}
        className={`rounded-lg p-1.5 transition-colors duration-150 ${
          active
            ? "text-success"
            : "text-muted-foreground/60 hover:text-muted-foreground hover:bg-accent"
        }`}
        aria-label={label}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
