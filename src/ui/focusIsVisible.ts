/** On webviews without :focus-visible, keep keyboard controls usable. */
export function focusIsVisible(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}
