import { memo, useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRagStore } from "../stores/ragStore";
import { useConfigStore } from "../stores/configStore";
import type { RagSearchResult } from "../lib/types";
import { testRagAnswer } from "../lib/ipc";
import { onStreamStart, onStreamToken, onStreamEnd, onStreamError } from "../lib/events";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { Tooltip, useFocusTrap } from "../ui";
import { useCopyFeedback } from "../hooks/useCopyFeedback";
import { formatNumber, useT } from "../i18n";
import {
  X,
  Search,
  Loader2,
  FlaskConical,
  Clock,
  Hash,
  FileText,
  BarChart3,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Bot,
  MessageSquare,
  Zap,
  AlertCircle,
} from "lucide-react";
import { TruncatedText } from "../ui/TruncatedText";

interface TestRun {
  unlisten: UnlistenFn[];
  fallback?: number;
}

interface TestSearchDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Keys of the quick questions in the catalog (`context.test.templates.<key>.label` and `.query`). */
const QUERY_TEMPLATES = ["background", "experience", "skills", "strengths", "summary"] as const;

export function TestSearchDialog({ isOpen, onClose }: TestSearchDialogProps) {
  const t = useT("context");
  const testSearchResults = useRagStore((s) => s.testSearchResults);
  const isSearching = useRagStore((s) => s.isSearching);
  const searchLatencyMs = useRagStore((s) => s.searchLatencyMs);
  const testSearch = useRagStore((s) => s.testSearch);
  const resetTestSearch = useRagStore((s) => s.resetTestSearch);
  const ragConfig = useRagStore((s) => s.ragConfig);
  const indexStatus = useRagStore((s) => s.indexStatus);
  const error = useRagStore((s) => s.error);
  const llmModel = useConfigStore((s) => s.llmModel);
  const llmProvider = useConfigStore((s) => s.llmProvider);

  const [query, setQuery] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const { copy, copiedId, failed } = useCopyFeedback(isOpen ? testSearchResults : null);

  // AI response state
  const [aiResponse, setAiResponse] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState("");
  const [aiProvider, setAiProvider] = useState("");
  const [aiLatencyMs, setAiLatencyMs] = useState<number | null>(null);
  const [aiTotalTokens, setAiTotalTokens] = useState<number | null>(null);
  // Search, listener registration and the answer all belong to the same open dialog.
  const active = useRef<TestRun | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useFocusTrap(backdropRef, isOpen, inputRef);

  const release = useCallback(() => {
    const run = active.current;
    if (!run) return;
    active.current = null;
    window.clearTimeout(run.fallback);
    for (const off of run.unlisten) off();
  }, []);

  const resetAnswer = useCallback(() => {
    setAiResponse("");
    setAiError(null);
    setAiLatencyMs(null);
    setAiTotalTokens(null);
    setAiModel("");
    setAiProvider("");
    setIsGenerating(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    resetTestSearch();
    setHasSearched(false);
    resetAnswer();
    return release;
  }, [isOpen, resetTestSearch, resetAnswer, release]);

  const close = () => {
    release();
    onClose();
  };

  const isBusy = isSearching || isGenerating;
  const handleFullTest = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || isBusy || active.current) return;
    const run: TestRun = { unlisten: [] };
    active.current = run;
    inputRef.current?.focus({ preventScroll: true });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    resetAnswer();
    setHasSearched(true);
    const finish = () => {
      if (active.current !== run) return;
      release();
      setIsGenerating(false);
    };
    try {
      await testSearch(trimmed);
      if (active.current !== run) return;
      const state = useRagStore.getState();
      if (state.error || !state.testSearchResults.length) return finish();

      setIsGenerating(true);
      const id = crypto.randomUUID();
      const ours = (requestId: string | null) => active.current === run && requestId === id;
      const listen = async (pending: Promise<UnlistenFn>) => {
        const off = await pending;
        if (active.current === run) run.unlisten.push(off);
        else off();
      };
      // A local model may answer before the registration promises resolve.
      await Promise.all([
        listen(onStreamStart((event) => {
          if (!ours(event.request_id)) return;
          setAiModel(event.model);
          setAiProvider(event.provider);
        })),
        listen(onStreamToken((event) => {
          if (ours(event.request_id)) setAiResponse((prev) => prev + event.token);
        })),
        listen(onStreamEnd((event) => {
          if (!ours(event.request_id)) return;
          setAiLatencyMs(event.latency_ms);
          setAiTotalTokens(event.total_tokens);
          finish();
        })),
        listen(onStreamError((event) => {
          if (!ours(event.request_id)) return;
          setAiError(event.message);
          finish();
        })),
      ]);
      if (active.current !== run) return;
      await testRagAnswer(trimmed, llmProvider, llmModel, id);
      // Rust awaits the whole stream. Allow a queued end event through, but don't stay busy
      // indefinitely if the window missed the terminal event.
      if (active.current === run) {
        run.fallback = window.setTimeout(() => {
          if (active.current !== run) return;
          setAiError(t("context.test.incomplete"));
          finish();
        }, 1000);
      }
    } catch (e) {
      if (active.current !== run) return;
      setAiError(e instanceof Error ? e.message : String(e));
      finish();
    }
  };

  if (!isOpen) return null;

  const suggestions = (
    <>
      {/* Config summary bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/20 bg-accent/10 px-4 py-2 text-meta text-muted-foreground">
        <Tooltip content={t("context.test.searchModel")}>
          <span className="flex items-center gap-1">
            <Sparkles className="h-3 w-3" />
            {ragConfig?.embedding_model ?? "nomic-embed-text"}
          </span>
        </Tooltip>
        <span className="flex items-center gap-1">
          <Hash className="h-3 w-3" />
          {t("context.test.topK", { count: ragConfig?.top_k ?? 5 })}
        </span>
        <span className="flex items-center gap-1">
          <BarChart3 className="h-3 w-3" />
          {ragConfig?.search_mode ?? "hybrid"}
        </span>
        <Tooltip content={t("context.test.llmModel")}>
          <span className="flex items-center gap-1">
            <Bot className="h-3 w-3" />
            {llmModel || t("context.test.noModel")}
          </span>
        </Tooltip>
        <span className="ml-auto flex items-center gap-1">
          <FileText className="h-3 w-3" />
          {t("context.chunks", { count: indexStatus?.total_chunks ?? 0 })}
        </span>
      </div>

      {/* Quick templates */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/20 px-4 py-2.5">
        <span className="text-meta font-medium text-muted-foreground mr-1">{t("context.test.try")}</span>
        {QUERY_TEMPLATES.map((tpl) => (
          <button
            key={tpl}
            onClick={() => {
              const question = t(`context.test.templates.${tpl}.query`);
              setQuery(question);
              void handleFullTest(question);
            }}
            disabled={isBusy}
            className="ui-focus min-h-7 rounded-full border border-border/30 bg-background px-2.5 py-1 text-meta font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            {t(`context.test.templates.${tpl}.label`)}
          </button>
        ))}
      </div>
    </>
  );

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("context.test.title")}
      onClick={(e) => { if (e.target === backdropRef.current) close(); }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/70"
    >
      <div className="flex h-[min(42rem,92vh)] w-[min(44rem,96vw)] min-w-0 flex-col overflow-hidden rounded-2xl border border-border/50 bg-card shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/30 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <FlaskConical className="h-4 w-4 text-primary" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">{t("context.test.title")}</h2>
              <p className="text-meta text-muted-foreground">
                {t("context.test.subtitle")}
              </p>
            </div>
          </div>
          <Tooltip content={t("context.test.close")}>
            <button
              onClick={close}
              aria-label={t("context.test.close")}
              className="ui-focus shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </Tooltip>
        </div>

        {/* Search input */}
        <div className="flex shrink-0 items-center gap-2 border-b border-border/20 px-4 py-3">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("context.test.placeholder")}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
              e.preventDefault();
              void handleFullTest(query);
            }}
            placeholder={t("context.test.placeholder")}
            className="min-w-0 flex-1 rounded-lg border border-border/50 bg-background px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
          />
          <Tooltip content={t("context.test.help.ask")}>
            <button
              onClick={() => void handleFullTest(query)}
              disabled={isBusy || !query.trim()}
              aria-busy={isBusy}
              className="ui-focus inline-flex max-w-[48%] items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              {isSearching ? t("context.test.searching") : isGenerating ? t("context.test.generating") : t("context.test.ask")}
            </button>
          </Tooltip>
        </div>

        {/* Results */}
        {failed && <div role="alert" className="px-4 py-2 text-xs text-foreground">{t("common:clipboard.failed")}</div>}
        {copiedId && <div role="status" className="sr-only">{t("common:clipboard.copied")}</div>}
        {/* Reserve the scrollbar before the first results arrive. WebKit can otherwise
            lay out the results at the old width and add a horizontal scrollbar. */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-scroll [overflow-wrap:anywhere]">
          {!hasSearched && suggestions}

          {/* Error state */}
          {(error || aiError) && hasSearched && !isBusy && (
            <div role="alert" className="mx-4 mt-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
              <div className="flex items-center gap-2 mb-1">
                <AlertCircle className="h-3.5 w-3.5 text-foreground" />
                <p className="text-xs font-medium text-foreground">{t("context.test.errorTitle")}</p>
              </div>
              <p className="text-xs text-foreground">{aiError || error}</p>
            </div>
          )}

          {/* Empty state — not yet searched */}
          {testSearchResults.length === 0 && !isBusy && !hasSearched && !error && !aiError && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <MessageSquare className="h-8 w-8 text-muted-foreground mb-3" />
              <p className="text-xs text-muted-foreground">
                {t("context.test.emptyHint")}
              </p>
            </div>
          )}

          {/* Loading — searching */}
          {isSearching && (
            <div className="flex items-center justify-center gap-2 py-8">
              <Loader2 className="h-4 w-4 animate-spin text-primary/60" />
              <span className="text-xs text-muted-foreground">{t("context.test.searchingKnowledgeBase")}</span>
            </div>
          )}

          {/* AI Response */}
          {(aiResponse || isGenerating) && !isSearching && (
            <div className="mx-4 mt-4">
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold text-foreground">{t("context.test.aiAnswer")}</span>
                    {isGenerating && (
                      <Loader2 className="h-3 w-3 animate-spin text-primary/60" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted-foreground">
                    {aiModel && (
                      <span className="flex items-center gap-1">
                        <Bot className="h-3 w-3" />
                        {aiProvider}/{aiModel}
                      </span>
                    )}
                    {aiLatencyMs != null && (
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {t("context.units.ms", { value: aiLatencyMs })}
                      </span>
                    )}
                    {aiTotalTokens != null && (
                      <span>{t("context.tokens", { count: aiTotalTokens })}</span>
                    )}
                    {aiResponse && (
                      <Tooltip content={t("context.test.copyResponse")}>
                        <button
                          onClick={() => void copy(aiResponse, "ai-response")}
                          aria-label={t("context.test.copyResponse")}
                          className="ui-focus grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {copiedId === "ai-response" ? (
                            <Check className="h-3 w-3 text-success" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
                <p aria-live="polite" aria-busy={isGenerating} className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {aiResponse || t("context.test.thinking")}
                  {isGenerating && <span className="animate-pulse">|</span>}
                </p>
              </div>
            </div>
          )}

          {/* No results found after search */}
          {testSearchResults.length === 0 && !isBusy && hasSearched && !error && !aiError && !aiResponse && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Search className="h-8 w-8 text-muted-foreground mb-3" />
              <p className="text-xs font-medium text-muted-foreground mb-1">
                {t("context.test.noResults")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("context.test.noResultsHint")}
              </p>
            </div>
          )}

          {testSearchResults.length > 0 && !isSearching && (
            <SearchMatches results={testSearchResults} latency={searchLatencyMs} mode={ragConfig?.search_mode ?? "hybrid"} copy={copy} copiedId={copiedId} />
          )}
          {hasSearched && suggestions}
        </div>
      </div>
    </div>
  );
}

// The matching documents and their token estimates don't change while the answer streams.
const SearchMatches = memo(function SearchMatches({ results, latency, mode, copy, copiedId }: {
  results: RagSearchResult[];
  latency: number | null;
  mode: string;
  copy: (text: string, id: string) => void;
  copiedId: string | null;
}) {
  const t = useT("context");
  const [expandedChunk, setExpandedChunk] = useState<string | null>(null);
  const estimates = useMemo(() => results.map((result) => Math.ceil(result.text.split(/\s+/).length * 1.3)), [results]);
  const totalResultTokens = estimates.reduce((sum, n) => sum + n, 0);

  return (
    <div className="space-y-3 px-4 py-4">
      {/* Stats bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-accent/20 px-3 py-2 text-meta text-muted-foreground">
        <span className="flex items-center gap-1 font-medium text-foreground">
          <Search className="h-3 w-3" />
          {t("context.test.retrieved", { count: results.length })}
        </span>
        {latency != null && (
          <span className="flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {t("context.units.ms", { value: latency })}
          </span>
        )}
        <span>{t("context.test.approxTokensTotal", { count: Math.round(totalResultTokens) })}</span>
        <span className="ml-auto">
          {mode}
        </span>
      </div>

      {/* Chunk cards */}
      {results.map((result, idx) => {
        const isExpanded = expandedChunk === result.chunk_id;
        const estimatedTokens = estimates[idx];

        return (
          <div
            key={result.chunk_id}
            className="rounded-xl border border-border/40 bg-secondary/20 transition-colors hover:bg-secondary/30"
          >
            <div className="flex items-center gap-1 px-2 py-1">
              <button
                type="button"
                className="ui-focus flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 text-left"
                aria-expanded={isExpanded}
                onClick={() => setExpandedChunk(isExpanded ? null : result.chunk_id)}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                  {idx + 1}
                </span>
                <TruncatedText text={result.source_file} className="flex-[1_1_9rem] text-xs font-medium text-foreground" />
                <span className="text-meta text-muted-foreground">
                  {t("context.test.chunkNumber", { index: result.chunk_index })}
                </span>
                <span className="text-meta text-muted-foreground">
                  {t("context.test.chunkTokens", { count: estimatedTokens })}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-meta font-medium ${
                  result.score >= 0.7
                    ? "bg-emerald-500/10 text-foreground"
                    : result.score >= 0.4
                      ? "bg-amber-500/10 text-foreground"
                      : "bg-red-500/10 text-foreground"
                }`}>
                  {formatNumber(result.score, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}
                </span>
                {isExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                )}
              </button>
              <Tooltip content={t("context.test.copyChunk")}>
                <button
                  onClick={() => void copy(result.text, result.chunk_id)}
                  aria-label={t("context.test.copyChunk")}
                  className="ui-focus grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {copiedId === result.chunk_id ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </Tooltip>
            </div>

            <div className="border-t border-border/20 px-4 py-3">
              {isExpanded ? (
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">{result.text}</p>
              ) : (
                <TruncatedText as="p" text={result.text} lines={3} className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground" />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
});
