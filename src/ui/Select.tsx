import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { isImeKey } from "../lib/ime";
import { cn } from "../lib/utils";
import { useT } from "../i18n";
import { Portal, anchorOf, placeBox, useDismiss, useMeasured, type Anchor } from "./portal";
import { TruncatedText } from "./TruncatedText";

export interface SelectOption {
  value: string;
  label: string;
  /** A second, quieter line. */
  description?: string;
  /** Additional localized terms for filtering, when the short label is not enough. */
  searchText?: string;
  disabled?: boolean;
  /** A small picture before the label (an app's icon). Decorative: the label names the option. */
  icon?: ReactNode;
}

export interface SelectProps {
  value: string | null;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Accessible name. */
  label: string;
  placeholder?: string;
  placeholderIcon?: ReactNode;
  /** Show a filter box in the list. */
  filterable?: boolean;
  disabled?: boolean;
  className?: string;
  /** Shown when the filter matches nothing. */
  emptyText?: string;
  /** Id of a note that describes the control (for example why a choice is limited). */
  describedBy?: string;
}

/**
 * Our select: never the native one (its popup can escape hide-from-screen-share).
 * Trigger is a combobox; the list is a listbox with aria-activedescendant, so
 * focus stays on one element (the filter box, or the list itself).
 */
export function Select({
  value,
  onChange,
  options,
  label,
  placeholder,
  placeholderIcon,
  filterable = false,
  disabled,
  className,
  emptyText,
  describedBy,
}: SelectProps) {
  const t = useT("app");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setActive] = useState(0);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const focusRef = useRef<HTMLElement | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const uid = useId();
  const listId = `${uid}-list`;
  const { setEl, size } = useMeasured<HTMLDivElement>(open ? query : null, boxRef);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const direct = options.filter((o) => o.label.toLowerCase().includes(q));
    const related = options.filter((o) => o.searchText?.toLowerCase().includes(q) && !o.label.toLowerCase().includes(q));
    return direct.concat(related);
  }, [options, query]);

  const selected = options.find((o) => o.value === value) ?? null;
  const active = shown[cursor] && !shown[cursor].disabled ? cursor : shown.findIndex((o) => !o.disabled);

  const close = useCallback((restore: boolean) => {
    setOpen(false);
    setQuery("");
    if (restore) triggerRef.current?.focus();
  }, []);

  const openList = () => {
    if (disabled) return;
    if (triggerRef.current) setAnchor(anchorOf(triggerRef.current));
    const at = options.findIndex((o) => o.value === value && !o.disabled);
    setActive(at);
    setOpen(true);
  };

  useDismiss(open, [boxRef, triggerRef], () => close(false));

  useEffect(() => {
    if (open) focusRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${uid}-o${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, uid, query]);

  const step = (delta: number) => {
    if (active < 0) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + delta + shown.length) % shown.length;
      if (!shown[i].disabled) break;
    }
    setActive(i);
  };

  const choose = (i: number) => {
    const o = shown[i];
    if (!o || o.disabled) return;
    onChange(o.value);
    close(true);
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if (isImeKey(e.nativeEvent)) return;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        step(1);
        return;
      case "ArrowUp":
        e.preventDefault();
        step(-1);
        return;
      case "Home":
        if (filterable) return;
        e.preventDefault();
        setActive(shown.findIndex((o) => !o.disabled));
        return;
      case "End":
        if (filterable) return;
        e.preventDefault();
        for (let i = shown.length - 1; i >= 0; i--) {
          if (!shown[i].disabled) {
            setActive(i);
            break;
          }
        }
        return;
      case "Enter":
        e.preventDefault();
        choose(active);
        return;
      case " ":
        if (filterable) return;
        e.preventDefault();
        choose(active);
        return;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      case "Tab":
        close(!e.defaultPrevented);
        return;
    }
    if (!filterable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const t = typed.current;
      t.text = now - t.at > 600 ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
      t.at = now;
      const hit = shown.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(t.text));
      if (hit >= 0) setActive(hit);
    }
  };

  const pos = anchor ? placeBox(anchor, size, { align: "start" }) : { left: 0, top: 0 };
  const optionId = (i: number) => `${uid}-o${i}`;
  const activeId = active >= 0 ? optionId(active) : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openList();
          }
        }}
        className={cn(
          "ui-body inline-flex h-8 min-w-[9rem] items-center justify-between gap-2 rounded-lg ui-field px-2.5 text-left outline-none ui-focus disabled:opacity-50",
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected ? selected.icon : placeholderIcon}
          <TruncatedText text={selected?.label ?? placeholder ?? t("select.choose")} className={cn("", !selected &&"text-muted-foreground")} />
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <Portal>
          <div
            ref={setEl}
            style={{ position: "fixed", left: pos.left, top: pos.top, zIndex: 60, minWidth: anchor?.width, ...("maxHeight" in pos ? { maxHeight: pos.maxHeight, maxWidth: `min(22rem, ${pos.maxWidth}px)` } : {}) }}
            className="ui-pop-in flex w-max max-w-[22rem] flex-col overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-[0_12px_32px_-12px_rgba(0,0,0,0.55)]"
          >
            {filterable && (
              <input
                ref={(el) => {
                  focusRef.current = el;
                }}
                role="searchbox"
                aria-label={t("select.filterLabel", { label })}
                aria-controls={listId}
                aria-activedescendant={activeId}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(-1);
                }}
                onKeyDown={onKey}
                placeholder={t("select.filter")}
                className="ui-body mb-1 h-8 w-full shrink-0 rounded-lg border border-border bg-transparent px-2.5 outline-none ui-focus placeholder:text-muted-foreground"
              />
            )}
            {shown.length === 0 && <div role="status" className="ui-meta px-2.5 py-2 text-muted-foreground">{emptyText ?? t("select.nothingMatches")}</div>}
            <div
              ref={(el) => {
                if (!filterable) focusRef.current = el;
              }}
              id={listId}
              role="listbox"
              aria-label={label}
              tabIndex={filterable ? -1 : 0}
              aria-activedescendant={filterable ? undefined : activeId}
              onKeyDown={filterable ? undefined : onKey}
              className="min-h-0 max-h-64 overflow-y-auto outline-none ui-focus"
            >
              {shown.map((o, i) => (
                <div
                  key={o.value}
                  id={optionId(i)}
                  role="option"
                  aria-selected={o.value === value}
                  aria-disabled={o.disabled || undefined}
                  onMouseMove={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  className={cn(
                    "ui-body flex cursor-default select-none items-start gap-2 rounded-lg px-2.5 py-1.5",
                    i === active && "bg-accent",
                    o.disabled && "opacity-45",
                  )}
                >
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                    {o.value === value && <Check className="h-3.5 w-3.5" aria-hidden />}
                  </span>
                  {o.icon && <span className="mt-0.5 flex shrink-0 items-center">{o.icon}</span>}
                  <span className="min-w-0 flex-1">
                    <TruncatedText text={o.label} className="block" />
                    {o.description && <span className="ui-meta block text-muted-foreground">{o.description}</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}

/** A Select with the filter box on. */
export function Combobox(props: Omit<SelectProps, "filterable">) {
  return <Select {...props} filterable />;
}
