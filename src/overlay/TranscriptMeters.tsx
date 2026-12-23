import { Mic, MicOff, Radio, Volume2, VolumeX } from "lucide-react";
import { useAudioLevel } from "../hooks/useAudioLevel";
import { useT } from "../i18n";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { Tooltip } from "../ui";
import { cn } from "../lib/utils";

function meterPercent(level: number) {
  if (!(level > 0.02)) return 0;
  return Math.round(Math.log1p(Math.min(1, level) * 10) / Math.log1p(10) * 100);
}

function useParties() {
  const t = useT("overlay");
  const inPerson = useMeetingStore((s) => s.audioMode === "in_person");
  const { micLevel, systemLevel, roomLevel } = useAudioLevel();
  const mutedYou = useConfigStore((s) => s.mutedYou);
  const mutedThem = useConfigStore((s) => s.mutedThem);
  const toggleMuteYou = useConfigStore((s) => s.toggleMuteYou);
  const toggleMuteThem = useConfigStore((s) => s.toggleMuteThem);

  if (inPerson) {
    const level = Math.max(micLevel, systemLevel, roomLevel ?? 0);
    return [{ id: "room", label: t("audio:party.room"), level, muted: mutedThem, toggle: toggleMuteThem, icon: Radio, off: MicOff, color: "bg-purple-500" }];
  }
  return [
    { id: "you", label: t("audio:party.you"), level: micLevel, muted: mutedYou, toggle: toggleMuteYou, icon: Mic, off: MicOff, color: "bg-speaker-user" },
    { id: "them", label: t("audio:party.them"), level: systemLevel, muted: mutedThem, toggle: toggleMuteThem, icon: Volume2, off: VolumeX, color: "bg-speaker-interviewer" },
  ];
}

type Party = ReturnType<typeof useParties>[number];

function PartyMeter({ party, compact }: { party: Party; compact: boolean }) {
  const t = useT("overlay");
  const { label, muted, toggle } = party;
  const percent = muted ? 0 : meterPercent(party.level);
  const muteName = muted ? t("statusBar.unmute", { who: label }) : t("statusBar.mute", { who: label });
  const Icon = muted ? party.off : party.icon;

  return (
    <div className={cn("flex min-w-0 items-center", compact ? "flex-1 gap-1" : "gap-2 rounded-lg bg-muted/25 px-2 py-0.5")}>
      <Tooltip content={muteName}>
        <button
          type="button"
          onClick={toggle}
          aria-pressed={muted}
          aria-label={muteName}
          className={cn("ui-focus flex min-h-6 min-w-6 shrink-0 items-center justify-center gap-1 rounded px-1 text-meta font-medium transition-colors hover:bg-accent", muted ? "text-destructive" : "text-foreground")}
        >
          <Icon className={cn("h-3.5 w-3.5", compact && !muted && "nq-level-icon")} aria-hidden="true" />
          {compact ? <span className={muted ? "hidden" : "nq-level-label"}>{label}</span> : label}
        </button>
      </Tooltip>
      <div
        className={cn("flex-1 overflow-hidden rounded-full bg-muted-foreground/20", compact ? "h-1.5 min-w-3" : "h-2 min-w-6")}
        role="meter"
        aria-label={t("transcriptPanel.level", { who: label })}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className={cn("audio-bar-spring h-full rounded-full", party.color)} style={{ transform: `scaleX(${percent / 100})` }} />
      </div>
      {!compact && (
        <span className={cn("min-w-9 shrink-0 text-right text-meta font-medium tabular-nums", muted ? "text-destructive" : "text-muted-foreground")}>
          {muted ? t("transcriptPanel.muted") : `${percent}%`}
        </span>
      )}
    </div>
  );
}

export function TranscriptMeters({ compact = false }: { compact?: boolean }) {
  const t = useT("overlay");
  const parties = useParties();
  return (
    <div
      className={compact ? "flex w-full items-center gap-1 px-1" : "mx-1 mb-1.5 grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-1.5"}
      role={compact ? "group" : undefined}
      aria-label={compact ? t("transcriptPanel.levels") : undefined}
    >
      {parties.map((party) => <PartyMeter key={party.id} party={party} compact={compact} />)}
    </div>
  );
}

export function TranscriptTabMeters() {
  const isRecording = useMeetingStore((s) => s.isRecording);
  return isRecording ? <TranscriptMeters compact /> : null;
}
