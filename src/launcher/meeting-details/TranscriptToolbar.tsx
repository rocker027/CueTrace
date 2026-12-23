import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { isImeKey } from "../../lib/ime";
import type { TranscriptSearchState } from "../../hooks/useTranscriptSearch";
import { useT } from "../../i18n";
import { ReadingSettings } from "../../overlay/ReadingSettings";
import { ActionTip } from "./ActionTip";

interface Props {
  search: TranscriptSearchState;
  searchInputRef: RefObject<HTMLInputElement>;
  editBar: ReactNode;
}

export function TranscriptToolbar({ search, searchInputRef, editBar }: Props) {
  const t = useT("meetingTranscript");
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-0.5 pt-2">
      <div className="flex min-h-8 min-w-0 flex-[1_1_13rem] items-center gap-2 rounded-lg border border-input bg-muted/20 px-2.5 py-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
        <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
        <input
          ref={searchInputRef}
          type="text"
          role="searchbox"
          value={search.query}
          onChange={(e) => search.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (isImeKey(e.nativeEvent)) return;
            if (e.key === "Escape" && search.query) {
              e.preventDefault();
              e.stopPropagation();
              search.close();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (e.shiftKey) search.prevMatch();
              else search.nextMatch();
            }
          }}
          placeholder={t("view.searchPlaceholder")}
          maxLength={200}
          aria-label={t("view.searchLabel")}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
        />
        {search.query && search.totalMatches > 0 && (
          <span role="status" className="shrink-0 text-xs tabular-nums font-medium text-muted-foreground">
            {t("view.matchPosition", { current: search.currentMatchIndex + 1, total: search.totalMatches })}
          </span>
        )}
        {search.query && search.totalMatches === 0 && (
          <span role="status" className="shrink-0 text-xs text-muted-foreground">{t("view.noMatches")}</span>
        )}
        {search.query && (
          <div className="flex items-center gap-0.5 border-l border-border/20 pl-2">
            <ActionTip name={t("view.previousMatch")} shortcut="Shift+Enter" effect={t("help.previousMatch")}>
              <button
                onClick={search.prevMatch}
                disabled={search.totalMatches === 0}
                aria-label={t("view.previousMatch")}
                className="ui-focus grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-25 cursor-pointer"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </ActionTip>
            <ActionTip name={t("view.nextMatch")} shortcut="Enter" effect={t("help.nextMatch")}>
              <button
                onClick={search.nextMatch}
                disabled={search.totalMatches === 0}
                aria-label={t("view.nextMatch")}
                className="ui-focus grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-25 cursor-pointer"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </ActionTip>
            <ActionTip name={t("view.clearSearch")} effect={t("help.clearSearch")}>
              <button
                onClick={() => { search.close(); searchInputRef.current?.focus(); }}
                aria-label={t("view.clearSearch")}
                className="ui-focus grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </ActionTip>
          </div>
        )}
      </div>

      {editBar}
      <ReadingSettings panel="transcript" />
    </div>
  );
}
