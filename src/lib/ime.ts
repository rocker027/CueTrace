/**
 * The first or last IME key can arrive outside the composition events.
 * Leave candidate selection to the input method, including that boundary.
 */
export function isImeKey(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229;
}
