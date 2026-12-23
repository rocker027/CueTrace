import { memo, useRef, useState } from "react";
import { Minus, Plus, Type } from "lucide-react";
import { ColorOptions, ColorSwatch } from "../components/ColorPickerButton";
import { useT } from "../i18n";
import { useConfigStore } from "../stores/configStore";
import { Popover, Tooltip, useFocusTrap } from "../ui";

interface ScaleProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  less: string;
  more: string;
  onChange: (value: number) => void;
  color?: { value: string; label: string; onChange: (color: string) => void };
}

function Scale({ label, value, min, max, step = 1, less, more, onChange, color }: ScaleProps) {
  const [expanded, setExpanded] = useState(false);
  const button = "ui-focus grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-accent disabled:opacity-35";
  const change = (offset: number) => onChange(Math.max(min, Math.min(max, Number((value + offset).toFixed(1)))));
  return (
    <div role="group" aria-label={label}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 text-xs font-medium text-foreground">{label}</span>
        <Tooltip content={less}>
          <button type="button" className={button} aria-label={less} disabled={value <= min} onClick={() => change(-step)}>
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </Tooltip>
        <output className="w-7 text-center text-xs tabular-nums">{step < 1 ? value.toFixed(1) : value}</output>
        <Tooltip content={more}>
          <button type="button" className={button} aria-label={more} disabled={value >= max} onClick={() => change(step)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </Tooltip>
        {color && (
          <Tooltip content={color.label}>
            <button type="button" aria-label={color.label} aria-expanded={expanded} className={button} onClick={() => setExpanded(!expanded)}>
              <ColorSwatch value={color.value} />
            </button>
          </Tooltip>
        )}
      </div>
      {expanded && color && <div className="mt-2 rounded-lg bg-muted/40 p-3"><ColorOptions {...color} /></div>}
    </div>
  );
}

function TranscriptOptions() {
  const t = useT("overlay");
  const size = useConfigStore((s) => s.transcriptFontSize ?? 13);
  const translationSize = useConfigStore((s) => s.translationFontSize ?? 12);
  const setSize = useConfigStore((s) => s.setTranscriptFontSize);
  const setTranslationSize = useConfigStore((s) => s.setTranslationFontSize);
  const text = useConfigStore((s) => s.transcriptTextColor ?? "#e4e4e7");
  const translation = useConfigStore((s) => s.translationTextColor ?? "#fbbf24");
  const setText = useConfigStore((s) => s.setTranscriptTextColor);
  const setTranslation = useConfigStore((s) => s.setTranslationTextColor);
  return <>
    <Scale
      label={t("transcriptPanel.text")} min={10} max={20} value={size} onChange={setSize}
      less={t("transcriptPanel.smallerText")} more={t("transcriptPanel.largerText")}
      color={{ value: text, label: t("transcriptPanel.textColor"), onChange: setText }}
    />
    <Scale
      label={t("transcriptPanel.translation")} min={9} max={18} value={translationSize} onChange={setTranslationSize}
      less={t("transcriptPanel.smallerTranslation")} more={t("transcriptPanel.largerTranslation")}
      color={{ value: translation, label: t("transcriptPanel.translationColor"), onChange: setTranslation }}
    />
  </>;
}

const ALIGN_KEYS = {
  left: { name: "aiResponse.typeset.alignLeft", short: "aiResponse.typeset.alignLeftShort" },
  center: { name: "aiResponse.typeset.alignCenter", short: "aiResponse.typeset.alignCenterShort" },
  right: { name: "aiResponse.typeset.alignRight", short: "aiResponse.typeset.alignRightShort" },
} as const;

function AnswerOptions() {
  const t = useT("overlay");
  const size = useConfigStore((s) => s.aiResponseFontSize ?? 12);
  const text = useConfigStore((s) => s.aiResponseTextColor ?? "#d4d4d8");
  const height = useConfigStore((s) => s.aiResponseLineHeight ?? 1.6);
  const padding = useConfigStore((s) => s.aiResponseHPad ?? 0);
  const align = useConfigStore((s) => s.aiResponseAlign ?? "left");
  const setSize = useConfigStore((s) => s.setAiResponseFontSize);
  const setText = useConfigStore((s) => s.setAiResponseTextColor);
  const setHeight = useConfigStore((s) => s.setAiResponseLineHeight);
  const setPadding = useConfigStore((s) => s.setAiResponseHPad);
  const setAlign = useConfigStore((s) => s.setAiResponseAlign);
  return <>
    <Scale
      label={t("aiResponse.typeset.title")} min={8} max={32} value={size} onChange={setSize}
      less={t("aiResponse.typeset.smaller")} more={t("aiResponse.typeset.larger")}
      color={{ value: text, label: t("aiResponse.typeset.color"), onChange: setText }}
    />
    <Scale
      label={t("aiResponse.typeset.lineHeightShort")} min={1} max={3} step={0.1} value={height} onChange={setHeight}
      less={t("aiResponse.typeset.lineHeightLess")} more={t("aiResponse.typeset.lineHeightMore")}
    />
    <Scale
      label={t("aiResponse.typeset.margin")} min={0} max={80} step={4} value={padding} onChange={setPadding}
      less={t("aiResponse.typeset.marginLess")} more={t("aiResponse.typeset.marginMore")}
    />
    <div className="flex gap-1 rounded-lg bg-muted/40 p-1">
      {(["left", "center", "right"] as const).map((side) => (
        <Tooltip key={side} content={t(ALIGN_KEYS[side].name)}>
          <button
            type="button"
            onClick={() => setAlign(side)}
            className="ui-focus min-h-7 min-w-0 flex-1 rounded-md px-1 text-xs font-medium text-muted-foreground hover:bg-accent aria-pressed:bg-primary/15 aria-pressed:text-primary"
            aria-label={t(ALIGN_KEYS[side].name)}
            aria-pressed={align === side}
          >
            {t(ALIGN_KEYS[side].short)}
          </button>
        </Tooltip>
      ))}
    </div>
  </>;
}

export const ReadingSettings = memo(function ReadingSettings({ panel, compact = false }: { panel: "transcript" | "assistant"; compact?: boolean }) {
  const t = useT("overlay");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const transcript = panel === "transcript";
  const label = t("pointsPanel.readingSettings");
  const name = `${t(`panels.${panel}`)} · ${label}`;
  useFocusTrap(content, open);

  return (
    <>
      <Tooltip content={name} disabled={open}>
        <button
          ref={button}
          type="button"
          onClick={() => setOpen(!open)}
          aria-label={name}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="ui-focus inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-primary/10 aria-expanded:text-primary"
        >
          <Type className="h-3.5 w-3.5" aria-hidden="true" />
          {!transcript && !compact && label}
        </button>
      </Tooltip>
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={button} label={name} align="end" prefer={transcript ? "below" : "above"}>
        <div ref={content} className="w-64 max-w-full space-y-2 p-3" onKeyDown={(e) => e.stopPropagation()}>
          <div className="border-b border-border/50 pb-2 text-xs font-semibold">{name}</div>
          {transcript ? <TranscriptOptions /> : <AnswerOptions />}
        </div>
      </Popover>
    </>
  );
});
