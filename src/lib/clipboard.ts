import i18n from "../i18n";
import { showToast } from "../stores/toastStore";

/** A denied or missing clipboard is a failed write, even in a WebView without the API. */
export async function writeClipboard(text: string, fallback?: () => boolean): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      return fallback?.() === true;
    } catch {
      return false;
    }
  }
}

/** Pass null for controls that already give feedback when the write succeeds. */
export async function copyText(
  text: string,
  done: string | null = i18n.t("common:clipboard.copied"),
  fallback?: () => boolean,
): Promise<boolean> {
  const copied = await writeClipboard(text, fallback);
  if (!copied) showToast(i18n.t("common:clipboard.failed"), "error");
  else if (done) showToast(done, "success");
  return copied;
}
