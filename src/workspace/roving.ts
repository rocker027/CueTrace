import { useEffect } from "react";
import { isImeKey } from "../lib/ime";

/** Marks one row of a list that is a single tab stop (the rail's workspaces, the meetings, the Library). */
export const ROW = "[data-rove-row]";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[role="button"],[role="switch"],[tabindex]';

function visible(el: HTMLElement): boolean {
  return !el.matches(':disabled,input[type="hidden"]') && !el.closest('[hidden],[inert],[aria-hidden="true"]');
}

function controls(row: HTMLElement) {
  const children = Array.from(row.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible);
  const primary = row.matches('[role="button"],button,a[href],[data-rove-self]') ? row : children[0];
  const inner = children.filter((el) => el !== primary && (primary === row || !primary.contains(el)));
  return { row, primary, inner };
}

/** The control a row is reached by: the row itself when it is one, else its first control. */
export function primaryOf(row: HTMLElement): HTMLElement | null {
  return controls(row).primary ?? null;
}

/** The row's other controls (star, rename, menu, switch): reached with Right and Left, never by Tab. */
export function innerOf(row: HTMLElement): HTMLElement[] {
  return controls(row).inner;
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.matches("input,textarea,select") || el.isContentEditable);

/**
 * One tab stop for a whole list. Tab lands on the active row; Up, Down, Home and End move between rows; Right
 * and Left (or the Menu key, or Shift+F10, unless the row has a context menu) go into the row's own actions and back; Escape returns to the row.
 * Every control keeps its name and its mouse behaviour: only the tab order and the arrow keys change.
 */
export function useRovingRows(root: HTMLElement | null): void {
  useEffect(() => {
    if (!root) return;
    let active = 0;
    let list: ReturnType<typeof controls>[] = [];
    let positions = new Map<HTMLElement, number>();

    const rowOf = (el: Element | null) => el?.closest<HTMLElement>(ROW) ?? null;

    // Rescan on structural changes. Moving one step only touches the old and new stops.
    const sync = () => {
      const previous = list[active];
      list = Array.from(root.querySelectorAll<HTMLElement>(ROW)).filter(visible).map(controls).filter((item) => item.primary);
      positions = new Map(list.map(({ row }, i) => [row, i]));
      const focused = rowOf(document.activeElement);
      active = (focused && positions.get(focused)) ?? (previous && positions.get(previous.row)) ?? Math.max(0, Math.min(active, list.length - 1));
      if (previous && previous.primary !== list[active]?.primary && root.contains(previous.primary)) previous.primary.tabIndex = -1;
      list.forEach(({ primary, inner }, i) => {
        const tabIndex = i === active ? 0 : -1;
        if (primary.tabIndex !== tabIndex) primary.tabIndex = tabIndex;
        for (const el of inner) if (el.tabIndex !== -1) el.tabIndex = -1;
      });
    };

    const activate = (to: number) => {
      if (to === active || !list[to]) return;
      list[active].primary.tabIndex = -1;
      active = to;
      list[active].primary.tabIndex = 0;
    };

    const onFocusIn = (e: FocusEvent) => {
      const row = rowOf(e.target as Element);
      if (!row) return;
      const i = positions.get(row);
      if (i !== undefined) activate(i);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeKey(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (!root.contains(target) || isTyping(target)) return;
      const row = rowOf(target);
      if (!row) return;
      const at = positions.get(row);
      if (at === undefined) return;
      const { primary, inner } = list[at];
      const onPrimary = target === primary;
      const innerAt = inner.indexOf(target);
      // A row with a context menu of its own (a meeting) keeps the Menu key and Shift+F10 for that menu.
      const own = row.hasAttribute("data-context-menu");
      const into = e.key === "ArrowRight" || (!own && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)));

      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        const to = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
        activate(Math.max(0, Math.min(to, list.length - 1)));
        list[active].primary.focus();
      } else if (into && inner.length > 0 && (onPrimary || innerAt >= 0)) {
        e.preventDefault();
        const next = onPrimary ? inner[0] : inner[Math.min(innerAt + 1, inner.length - 1)];
        next.focus();
      } else if (e.key === "ArrowLeft" && innerAt >= 0) {
        e.preventDefault();
        (innerAt === 0 ? primary : inner[innerAt - 1])?.focus();
      } else if (e.key === "Escape" && innerAt >= 0) {
        e.preventDefault();
        e.stopPropagation();
        primary?.focus();
      }
    };

    sync();
    // Rows come and go (a search, a delete, a new meeting): keep exactly one stop.
    const mo = new MutationObserver((records) => {
      if (records.some((record) => record.type === "attributes" ||
        [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE))) sync();
    });
    mo.observe(root, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["disabled", "hidden", "aria-hidden", "inert", "data-rove-row", "data-rove-self", "href"],
    });
    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("keydown", onKeyDown);
    return () => {
      mo.disconnect();
      root.removeEventListener("focusin", onFocusIn);
      root.removeEventListener("keydown", onKeyDown);
    };
  }, [root]);
}
