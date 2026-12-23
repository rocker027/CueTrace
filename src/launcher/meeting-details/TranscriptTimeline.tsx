import { memo, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { isImeKey } from "../../lib/ime";
import { useT } from "../../i18n";
import { speakerSideDisplayLabel } from "../../lib/displayNames";
import { effectiveText } from "../../lib/transcriptText";
import type { TranscriptSegment } from "../../lib/types";
import { formatTimestamp } from "../../lib/utils";
import { TooltipBubble, type Anchor } from "../../ui";
import { nearestEntry, timelineEntries, type TimelineEntry } from "./timelineIndex";

const COLORS: Record<string, string> = {
  User: "hsl(var(--info))",
  Interviewer: "hsl(var(--primary))",
  Them: "hsl(var(--success))",
  Unknown: "hsl(var(--muted-foreground))",
};

// One background for the whole track, including short turns in long meetings.
function speakerTrack(entries: TimelineEntry[]) {
  if (entries.length < 2) return;
  const first = entries[0].time;
  const duration = entries[entries.length - 1].time - first;
  if (duration <= 0) return;
  const stops: string[] = [];
  let start = 0;
  let speaker = entries[0].segment.speaker;
  for (let i = 1; i < entries.length; i++) {
    const next = entries[i];
    if (next.segment.speaker === speaker && i !== entries.length - 1) continue;
    const end = ((next.time - first) / duration) * 100;
    if (end > start) {
      const color = COLORS[speaker] ?? COLORS.Unknown;
      stops.push(`${color} ${start.toFixed(4)}%, ${color} ${end.toFixed(4)}%`);
    }
    start = end;
    speaker = next.segment.speaker;
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

interface Props {
  segments: TranscriptSegment[];
  base: number | null;
  selectedId: string | null;
  onJump: (id: string) => void;
  showOriginal: boolean;
}

export const TranscriptTimeline = memo(function TranscriptTimeline({ segments, base, selectedId, onJump, showOriginal }: Props) {
  const t = useT("meetingTranscript");
  const entries = useMemo(() => timelineEntries(segments, base), [segments, base]);
  const track = useMemo(() => speakerTrack(entries), [entries]);
  const byId = useMemo(() => new Map(entries.map(({ segment }, index) => [segment.id, index])), [entries]);
  const [hover, setHover] = useState<{ x: number; anchor: Anchor; entry: TimelineEntry } | null>(null);
  if (!track) return null;

  const first = entries[0].time;
  const last = entries[entries.length - 1].time;
  const duration = last - first;
  const selected = selectedId == null ? undefined : byId.get(selectedId);
  const current = selected ?? 0;
  const point = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const x = Math.max(0, Math.min(box.width, event.clientX - box.left));
    const at = box.left + x;
    const anchor = { left: at, right: at, width: 0, top: box.top, bottom: box.bottom, height: box.height };
    return { x, anchor, entry: entries[nearestEntry(entries, first + (x / box.width) * duration)] };
  };

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isImeKey(e.nativeEvent) || e.metaKey || e.ctrlKey || e.altKey) return;
    const max = entries.length - 1;
    const step: Record<string, number> = {
      ArrowRight: current + 1, ArrowUp: current + 1, ArrowLeft: current - 1, ArrowDown: current - 1,
      Home: 0, End: max, PageUp: current + 10, PageDown: current - 10,
    };
    if (e.key === "Escape") setHover(null);
    if (!Object.prototype.hasOwnProperty.call(step, e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    setHover(null);
    onJump(entries[Math.max(0, Math.min(step[e.key], max))].segment.id);
  };

  const durationSec = Math.floor(duration / 1000);
  const durationLabel = durationSec >= 3600
    ? t("view.durationHoursMinutes", { hours: Math.floor(durationSec / 3600), minutes: Math.floor((durationSec % 3600) / 60) })
    : t("view.durationMinutesSeconds", { minutes: Math.floor(durationSec / 60), seconds: durationSec % 60 });
  const preview = hover ? entries[byId.get(hover.entry.segment.id) ?? -1]?.segment : undefined;
  const snippet = !preview ? "" : showOriginal ? preview.text : preview.hidden ? "" : effectiveText(preview);
  const active = entries[current];

  return (
    <div className="mx-4 flex shrink-0 items-center gap-2 text-xs font-medium tabular-nums text-muted-foreground">
      {hover && preview && (
        <TooltipBubble anchor={hover.anchor}>
          <div className="flex items-center gap-2">
            <span className="font-semibold tabular-nums text-foreground">{formatTimestamp(hover.entry.time)}</span>
            <span>{speakerSideDisplayLabel(preview.speaker, t)}</span>
          </div>
          {snippet && <p className="mt-0.5 break-words">{snippet.length > 80 ? snippet.slice(0, 80) + "…" : snippet}</p>}
        </TooltipBubble>
      )}
      <span>{formatTimestamp(first)}</span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${t("view.timeline")} · ${durationLabel}`}
        aria-valuemin={0}
        aria-valuemax={entries.length - 1}
        aria-valuenow={current}
        aria-valuetext={`${formatTimestamp(active.time)} · ${speakerSideDisplayLabel(active.segment.speaker, t)}`}
        className="ui-focus relative flex h-6 min-w-0 flex-1 cursor-pointer items-center rounded-md"
        onMouseMove={(e) => setHover(point(e) ?? null)}
        onMouseLeave={() => setHover(null)}
        onKeyDown={move}
        onClick={(e) => {
          const hit = point(e);
          if (hit) onJump(hit.entry.segment.id);
        }}
      >
        <div className="h-2 w-full rounded-full opacity-70" style={{ background: track }} />
        {selected !== undefined && (
          <span className="absolute h-3.5 w-1 -translate-x-1/2 rounded bg-foreground ring-1 ring-background"
            style={{ left: `${((active.time - first) / duration) * 100}%` }} />
        )}
        {hover && <span className="pointer-events-none absolute h-4 w-px bg-foreground/60" style={{ left: hover.x }} />}
      </div>
      <span>{formatTimestamp(last)}</span>
    </div>
  );
});
