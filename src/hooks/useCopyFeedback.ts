import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../stores/toastStore";
import { writeClipboard } from "../lib/clipboard";

/** A short-lived result next to the button. A previous write cannot mark a new row or view as copied. */
export function useCopyFeedback(scope: unknown, failureMessage?: string) {
  const [result, setResult] = useState<{ id: string; copied: boolean } | null>(null);
  const revision = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const cancel = useCallback(() => {
    revision.current++;
    clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    setResult(null);
    return cancel;
  }, [scope, cancel]);

  const copy = useCallback(async (text: string, id = "copy") => {
    cancel();
    setResult(null);
    const current = revision.current;
    const copied = await writeClipboard(text);
    if (revision.current !== current) return;
    if (!copied && failureMessage) showToast(failureMessage, "error");
    setResult({ id, copied });
    timer.current = setTimeout(() => setResult(null), copied ? 1800 : 5500);
  }, [cancel, failureMessage]);

  return { copy, copiedId: result?.copied ? result.id : null, failed: result?.copied === false };
}
