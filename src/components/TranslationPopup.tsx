import type { TranslationResult } from "../lib/types";
import { Copy, X } from "lucide-react";
import { Tooltip } from "../ui";
import { copyText } from "../lib/clipboard";
import { useT } from "../i18n";

interface TranslationPopupProps {
  result: TranslationResult;
  onClose: () => void;
}

export function TranslationPopup({ result, onClose }: TranslationPopupProps) {
  const t = useT("app");
  const handleCopy = () => {
    void copyText(result.translated_text);
  };

  return (
    <div className="mt-2 w-72 max-w-full rounded-xl border border-border/30 bg-popover p-3 shadow-2xl">
      <div className="flex items-start justify-between gap-2">
        <div role="status" className="min-w-0 whitespace-pre-wrap break-words text-sm font-medium text-foreground leading-relaxed">
          {result.translated_text}
        </div>
        <Tooltip content={t("common.close")}>
          <button
            onClick={onClose}
            className="ui-focus grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            aria-label={t("common.close")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{result.source_lang.toUpperCase()} &rarr; {result.target_lang.toUpperCase()}</span>
        <span className="text-border">&middot;</span>
        <span>{result.provider}</span>
        <button
          onClick={handleCopy}
          className="ui-focus ml-auto flex min-h-7 items-center gap-1 rounded-md px-1 text-primary hover:bg-accent transition-colors"
        >
          <Copy className="h-3 w-3" />
          {t("common.copy")}
        </button>
      </div>
    </div>
  );
}
