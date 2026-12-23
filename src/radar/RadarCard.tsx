// One radar card: its row in the list and, when picked, its details with the
// short answer, why it is what it is, and the paragraphs it rests on.

import { useState } from "react";
import {
  AlertTriangle, CheckCircle2, Clock, CornerUpLeft, Hourglass, Loader2, RefreshCw, Search, SearchX, Split, X,
  type LucideIcon,
} from "lucide-react";
import { Button, StatusPill, Tooltip, TruncatedText, type Tone } from "../ui";
import { ActionTip } from "../overlay/ActionTip";
import { useT } from "../i18n";
import { REVEAL_PANEL_EVENT } from "../live-notes/jump";
import { revealSelection } from "../lib/transcriptSelection";
import { meetingBase, relMs } from "../lib/time";
import { formatDuration } from "../lib/utils";
import { useMeetingStore } from "../stores/meetingStore";
import type { RadarCard as Card, RadarCardState } from "../stores/radarStore";
import type { RadarEvidence, RadarNote, RadarResult } from "./answer";
import { radarEngine } from "./runtime";

const LOOK: Record<RadarCardState, { tone: Tone; icon: LucideIcon; pulse?: boolean }> = {
  candidate: { tone: "primary", icon: Search },
  queued: { tone: "muted", icon: Hourglass },
  checking: { tone: "info", icon: Loader2, pulse: true },
  answerable: { tone: "success", icon: CheckCircle2 },
  needs_confirmation: { tone: "warning", icon: AlertTriangle },
  conflict: { tone: "warning", icon: Split },
  not_found: { tone: "muted", icon: SearchX },
  timeout: { tone: "muted", icon: Clock },
};

/** Version hashes are long; seven characters tell them apart on screen. */
const SHORT_VERSION = 7;

/** The part of a translate function used here. */
type Translate = (key: string, options: Record<string, unknown>) => string;

export function noteText(t: Translate, note: RadarNote): string {
  return t(`radar.notes.${note.code}`, { ...note });
}

function useSaidAt(card: Card): string {
  const startedAt = useMeetingStore((s) => s.meetingStartTime);
  return formatDuration(relMs(card.saidAtMs, meetingBase(startedAt, [card.saidAtMs])));
}

export function StatePill({ state }: { state: RadarCardState }) {
  const t = useT("overlay");
  const look = LOOK[state];
  return <StatusPill tone={look.tone} icon={look.icon} pulse={look.pulse} label={t(`radar.state.${state}`)} help={t(`radar.stateHelp.${state}`)} />;
}

export function RadarCardRow({ card, selected, unread, onSelect }: { card: Card; selected: boolean; unread: boolean; onSelect: () => void }) {
  const t = useT("overlay");
  const saidAt = useSaidAt(card);
  return (
    <li>
      <button
        type="button"
        data-rove-row=""
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={`ui-focus flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5 text-left transition-colors ${selected ? "bg-primary/10 text-foreground" : "hover:bg-accent/50"}`}
      >
        <span className="flex min-w-0 flex-[1_1_10rem] items-center gap-1.5">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${unread ? "bg-primary" : "bg-transparent"}`} aria-hidden="true" />
          <TruncatedText text={card.question} className={`min-w-0 text-foreground ${unread || selected ? "font-medium" : ""}`} />
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pl-3">
          <span className="ui-meta tabular-nums text-muted-foreground">{saidAt}</span>
          <StatePill state={card.state} />
        </span>
        {unread && <span className="sr-only">{t("radar.unread")}</span>}
      </button>
    </li>
  );
}

function goToLine(segmentId: string): void {
  window.dispatchEvent(new CustomEvent(REVEAL_PANEL_EVENT, { detail: { panel: "transcript" } }));
  // The transcript may have just been shown: look for the line on the next frame.
  requestAnimationFrame(() => {
    revealSelection([segmentId]);
  });
}

function EvidenceItem({ item, n }: { item: RadarEvidence; n: number }) {
  const t = useT("overlay");
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border border-border/30 px-2 py-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-col gap-0.5 text-left ui-focus"
      >
        <span className="ui-meta flex w-full min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground">
          <span className="font-semibold text-foreground/80">{t("radar.sourceN", { n })}</span>
          <TruncatedText text={item.heading ? `${item.docName} › ${item.heading}` : item.docName} className="min-w-0" />
          <span className="tabular-nums">{t("radar.version", { version: item.docVersion.slice(0, SHORT_VERSION) })}</span>
          {item.cited && <span className="text-success">{t("radar.cited")}</span>}
        </span>
        {open ? (
          <span className="whitespace-pre-wrap text-foreground/85">{item.text}</span>
        ) : (
          <TruncatedText text={item.text} lines={3} className="max-w-full text-foreground/85" />
        )}
      </button>
      {item.otherVersions.length > 0 && (
        <p className="ui-meta mt-0.5 text-warning">{t("radar.otherVersions", { versions: item.otherVersions.join(", ") })}</p>
      )}
    </li>
  );
}

function Pending({ card }: { card: Card }) {
  const t = useT("overlay");
  return <p className="text-muted-foreground/80">{t(`radar.pending.${card.state === "candidate" && card.route === "hint" ? "hint" : card.state}`)}</p>;
}

function Actions({ card }: { card: Card }) {
  const t = useT("overlay");
  const engine = radarEngine();
  const fresh = card.state === "candidate";
  const act = (name: "goToLine" | "lookUp" | "again" | "skip", icon: LucideIcon, onClick: () => void, disabled = false) => {
    const Icon = icon;
    return (
      <Tooltip content={<ActionTip name={t(`radar.actions.${name}`)} help={t(`radar.actions.${name}Help`)} />}>
        <Button size="sm" variant={name === "lookUp" ? "primary" : "quiet"} onClick={onClick} disabled={disabled}>
          <Icon className="h-3 w-3" aria-hidden="true" />
          {t(`radar.actions.${name}`)}
        </Button>
      </Tooltip>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {card.segmentId && act("goToLine", CornerUpLeft, () => goToLine(card.segmentId!))}
      {fresh
        ? act("lookUp", Search, () => engine?.requery(card.id), !engine)
        : act("again", RefreshCw, () => engine?.requery(card.id), !engine)}
      {act("skip", X, () => engine?.dismiss(card.id), !engine)}
    </div>
  );
}

/** A finished lookup: the short answer, why it is what it is, and the paragraphs behind it. */
function Outcome({ outcome }: { outcome: RadarResult }) {
  const t = useT("overlay");
  return (
    <>
      <p className="whitespace-pre-line text-[13px] leading-relaxed text-foreground" aria-live="polite">{outcome.answer ?? t("radar.noAnswer")}</p>
      <p className="ui-meta text-muted-foreground">{t(`radar.source.${outcome.source}`)}</p>
      {outcome.notes.length > 0 && (
        <ul className="ui-meta list-disc space-y-0.5 pl-4 text-muted-foreground/80">
          {outcome.notes.map((note, i) => <li key={i}>{noteText(t, note)}</li>)}
        </ul>
      )}
      {outcome.evidence.length > 0 && (
        <ol aria-label={t("radar.evidence")} className="flex flex-col gap-1">
          {outcome.evidence.map((item, i) => <EvidenceItem key={item.paragraphId} item={item} n={i + 1} />)}
        </ol>
      )}
    </>
  );
}

export function RadarCardDetail({ card }: { card: Card }) {
  const t = useT("overlay");
  const saidAt = useSaidAt(card);
  const meta = [
    card.addressee ? t("radar.askedOf", { name: card.addressee }) : t(card.route === "manual" ? "radar.lookedUpByYou" : "radar.noName"),
    t("radar.saidAt", { time: saidAt }),
    card.elapsedMs !== null ? t("radar.elapsed", { seconds: (card.elapsedMs / 1000).toFixed(1) }) : null,
  ].filter(Boolean);
  return (
    <section aria-label={t("radar.detailAria")} tabIndex={0} className="ui-focus flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto rounded-lg border border-border/30 p-2">
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <p className="min-w-0 flex-[1_1_11rem] text-[13px] font-medium leading-snug text-foreground">{card.question}</p>
        <StatePill state={card.state} />
      </div>
      <p className="ui-meta text-muted-foreground">{meta.join(" · ")}</p>
      {card.result ? <Outcome outcome={card.result} /> : <Pending card={card} />}
      <Actions card={card} />
    </section>
  );
}
