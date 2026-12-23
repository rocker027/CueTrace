import { useState, useRef, useEffect } from "react";
import { isImeKey } from "../lib/ime";
import { readableOn, readingTextColor, useIsLight } from "../lib/themeText";
import { Popover, Tooltip, useFocusTrap } from "../ui";
import { ChevronDown, Check } from "lucide-react";
import { useT } from "../i18n";

const PALETTE = [
  { name: "White", value: "#e4e4e7" },
  { name: "Warm", value: "#d6d3d1" },
  { name: "Snow", value: "#f8fafc" },
  { name: "Cyan", value: "#67e8f9" },
  { name: "Sky", value: "#7dd3fc" },
  { name: "Amber", value: "#fbbf24" },
  { name: "Orange", value: "#fb923c" },
  { name: "Emerald", value: "#6ee7b7" },
  { name: "Lime", value: "#a3e635" },
  { name: "Rose", value: "#fda4af" },
  { name: "Pink", value: "#f9a8d4" },
  { name: "Lavender", value: "#c4b5fd" },
  { name: "Indigo", value: "#a5b4fc" },
  { name: "Peach", value: "#fdba74" },
  { name: "Teal", value: "#5eead4" },
];

interface ColorPickerButtonProps {
  value: string;
  onChange: (color: string) => void;
  label?: string;
}

export function ColorSwatch({ value }: { value: string }) {
  const isLight = useIsLight();
  const shown = readingTextColor(value) === value ? readableOn(value, isLight ? "light" : "dark", 3) : readingTextColor(value);
  return <span className="h-4 w-4 rounded border border-input" style={{ backgroundColor: shown }} />;
}

export function ColorOptions({ value, onChange, onPick }: ColorPickerButtonProps & { onPick?: () => void }) {
  const t = useT("app");
  const [hex, setHex] = useState(value.slice(1));
  useEffect(() => setHex(value.slice(1)), [value]);
  return (
    <div className="mx-auto w-fit space-y-2">
      <div className="grid grid-cols-5 gap-2">
        {PALETTE.map((color) => {
          const selected = value.toLowerCase() === color.value;
          const name = t(`colorPicker.colors.${color.name}`);
          return (
            <Tooltip key={color.value} content={name}>
              <button
                type="button"
                onClick={() => { onChange(color.value); onPick?.(); }}
                className="ui-focus grid h-7 w-7 place-items-center rounded-md border border-black/20 transition-colors hover:border-foreground"
                style={{ backgroundColor: color.value }}
                aria-label={name}
                aria-pressed={selected}
              >
                {selected && <Check className="h-4 w-4 rounded-full bg-foreground p-0.5 text-background" strokeWidth={2.5} aria-hidden="true" />}
              </button>
            </Tooltip>
          );
        })}
      </div>
      <label className="flex items-center gap-2 border-t border-border/50 pt-2 text-xs text-muted-foreground">
        <ColorSwatch value={value} />
        <span aria-hidden="true">#</span>
        <input
          type="text"
          value={hex}
          aria-label={t("colorPicker.custom")}
          onChange={(e) => {
            const draft = e.target.value.replace(/^#/, "");
            if (!/^[0-9a-fA-F]{0,6}$/.test(draft)) return;
            setHex(draft);
            if (draft.length === 6) onChange(`#${draft}`);
          }}
          onBlur={() => setHex(value.slice(1))}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || isImeKey(e.nativeEvent)) return;
            e.preventDefault();
            if (hex.length === 6) onPick?.();
          }}
          className="ui-focus h-7 w-28 rounded-md border border-input bg-background px-2 font-mono text-foreground"
          maxLength={7}
          spellCheck={false}
          placeholder={t("colorPicker.custom")}
        />
      </label>
    </div>
  );
}

export function ColorPickerButton({ value, onChange, label }: ColorPickerButtonProps) {
  const t = useT("app");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const name = label || t("colorPicker.pick");
  useFocusTrap(body, open);
  return (
    <>
      <Tooltip content={name} disabled={open}>
        <button
          ref={button}
          type="button"
          onClick={() => setOpen(!open)}
          className="ui-focus flex h-7 items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent"
          aria-label={name}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <ColorSwatch value={value} />
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        </button>
      </Tooltip>
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={button} align="center" prefer="above" label={name}>
        <div ref={body} className="p-3" onKeyDown={(e) => e.stopPropagation()}>
          <ColorOptions value={value} onChange={onChange} onPick={() => setOpen(false)} />
        </div>
      </Popover>
    </>
  );
}
