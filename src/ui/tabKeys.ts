import type { FocusEvent, KeyboardEvent } from "react";
import { isImeKey } from "../lib/ime";

function tabsOf(list: HTMLElement) {
  return Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'))
    .filter((tab) => tab.closest('[role="tablist"]') === list && tab.getAttribute("aria-disabled") !== "true");
}

/** Arrow keys stay in the strip. A slow page (settings) waits for Enter or Space to load. */
export function tabKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isImeKey(event.nativeEvent)) return;
  const list = event.currentTarget;
  const vertical = list.getAttribute("aria-orientation") === "vertical";
  const forward = vertical ? "ArrowDown" : "ArrowRight";
  const back = vertical ? "ArrowUp" : "ArrowLeft";
  if (![forward, back, "Home", "End"].includes(event.key)) return;
  const tabs = tabsOf(list);
  const index = tabs.findIndex((tab) => tab === event.target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = event.key === "Home" ? 0
    : event.key === "End" ? tabs.length - 1
    : (index + (event.key === forward ? 1 : -1) + tabs.length) % tabs.length;
  const target = tabs[next];
  if (list.dataset.activation === "manual") {
    for (const tab of tabs) tab.tabIndex = tab === target ? 0 : -1;
  } else if (target.getAttribute("aria-selected") !== "true") {
    target.click();
  }
  target.focus();
}

/** Leaving a manual list without activating a page returns the tab stop to its current page. */
export function resetTabStop(event: FocusEvent<HTMLElement>) {
  const list = event.currentTarget;
  const next = list.contains(event.relatedTarget) ? event.relatedTarget : list.querySelector('[aria-selected="true"]');
  for (const tab of tabsOf(list)) tab.tabIndex = tab === next ? 0 : -1;
}
