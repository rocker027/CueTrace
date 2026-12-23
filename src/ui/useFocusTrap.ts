import { useEffect, type RefObject } from "react";
import { isImeKey } from "../lib/ime";

const FOCUSABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex],[contenteditable="true"]';
const traps: HTMLElement[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => (el.tabIndex >= 0 || (el.isContentEditable && !el.hasAttribute("tabindex"))) &&
      !el.matches(":disabled") && !el.closest('[hidden],[inert],[aria-hidden="true"],[data-visible="false"]') &&
      el.checkVisibility?.({ visibilityProperty: true }) !== false,
  );
}

/**
 * While `active`: focus moves into `ref` (to `initial` when given, else the
 * first control, else the box itself), Tab and Shift+Tab stay inside, and on
 * close focus returns to what had it before.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  initial?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!active) return;
    const box = ref.current;
    if (!box) return;
    traps.push(box);
    const previous = document.activeElement as HTMLElement | null;
    const first = initial?.current ?? focusables(box)[0] ?? box;
    first.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented || traps[traps.length - 1] !== box || isImeKey(e)) return;
      const items = focusables(box);
      if (items.length === 0) {
        e.preventDefault();
        box.focus();
        return;
      }
      const head = items[0];
      const tail = items[items.length - 1];
      const current = document.activeElement;
      // A select can put its list in a portal. Tab must resume beside its trigger.
      if (current && !box.contains(current)) {
        const list = current.getAttribute("aria-controls") || current.id;
        const trigger = list && items.find((item) => item.getAttribute("aria-controls") === list);
        if (trigger) {
          e.preventDefault();
          const next = items.indexOf(trigger) + (e.shiftKey ? -1 : 1);
          items[(next + items.length) % items.length].focus();
          return;
        }
      }
      if (e.shiftKey && (current === head || current === box || !box.contains(current))) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && (current === tail || !box.contains(current))) {
        e.preventDefault();
        head.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const top = traps[traps.length - 1] === box;
      traps.splice(traps.lastIndexOf(box), 1);
      if (top && previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
