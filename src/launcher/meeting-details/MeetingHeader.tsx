import { useState, useCallback, useRef, useEffect } from "react";
import { isImeKey } from "../../lib/ime";
import type { Meeting } from "../../lib/types";
import type { MeetingStats } from "../../hooks/useMeetingStats";
import { renameMeeting } from "../../lib/ipc";
import { useMeetingStore } from "../../stores/meetingStore";
import { Popover, Tooltip, TruncatedText, useFocusTrap } from "../../ui";
import { useT, useFormat } from "../../i18n";
import { formatRelativeTime, formatDurationLong } from "../../lib/utils";
import { MeetingActionBar, type MeetingAiActions } from "./MeetingActionBar";
import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  Pencil,
  Check,
  X,
  Clock,
  AlignLeft,
  Zap,
  Mic,
  Volume2,
  Brain,
  Timer,
} from "lucide-react";

interface MeetingHeaderProps {
  meeting: Meeting;
  stats: MeetingStats;
  onBack: () => void;
  onTitleChanged: (title: string) => void;
  /** What the AI menu in the action row runs (and whether it is running). */
  ai?: MeetingAiActions;
}

export function MeetingHeader({
  meeting,
  stats,
  onBack,
  onTitleChanged,
  ai,
}: MeetingHeaderProps) {
  const t = useT("meeting");
  const fmt = useFormat();
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(meeting.title);
  const [isSaving, setIsSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const restoreTitleFocus = useRef(false);
  const saving = useRef(false);
  const [renameFailed, setRenameFailed] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const statsButton = useRef<HTMLButtonElement>(null);
  const statsPanel = useRef<HTMLDivElement>(null);
  useFocusTrap(statsPanel, statsOpen);
  const loadRecentMeetings = useMeetingStore((s) => s.loadRecentMeetings);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else if (!isEditing && restoreTitleFocus.current) {
      restoreTitleFocus.current = false;
      titleRef.current?.focus();
    }
  }, [isEditing]);

  const handleStartEdit = useCallback(() => {
    setEditTitle(meeting.title);
    setRenameFailed(false);
    setIsEditing(true);
  }, [meeting.title]);

  const handleSaveEdit = useCallback(async (restoreFocus: boolean) => {
    if (saving.current) return;
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== meeting.title) {
      saving.current = true;
      setIsSaving(true);
      setRenameFailed(false);
      try {
        await renameMeeting(meeting.id, trimmed);
      } catch {
        setRenameFailed(true);
        if (restoreFocus) inputRef.current?.focus();
        return;
      } finally {
        setIsSaving(false);
        saving.current = false;
      }
      onTitleChanged(trimmed);
      const active = useMeetingStore.getState().activeMeeting;
      if (active?.id === meeting.id) useMeetingStore.getState().setActiveMeeting({ ...active, title: trimmed });
      void loadRecentMeetings();
    }
    restoreTitleFocus.current = restoreFocus;
    setIsEditing(false);
  }, [editTitle, meeting.id, meeting.title, onTitleChanged, loadRecentMeetings]);

  const handleCancelEdit = useCallback(() => {
    if (saving.current) return;
    restoreTitleFocus.current = true;
    setRenameFailed(false);
    setIsEditing(false);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKey(e.nativeEvent)) return;
    if (e.key !== "Escape" && (e.key !== "Enter" || e.target !== inputRef.current)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") handleCancelEdit();
    else void handleSaveEdit(true);
  };

  const durationDisplay = meeting.duration_seconds
    ? formatDurationLong(meeting.duration_seconds * 1000)
    : t("header.inProgress");

  return (
    <div className="meeting-head border-b border-border/20">
      <div className="flex items-center gap-3 px-4 py-2">
        <Tooltip content={t("header.back")}>
          <button type="button" onClick={onBack} aria-label={t("header.back")}
            className="ui-focus shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </Tooltip>
        <div className="min-w-0 flex-1">
          {isEditing ? (
            <div
              className="flex items-center gap-1"
              onKeyDown={handleKeyDown}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) void handleSaveEdit(false);
              }}
            >
              <input ref={inputRef} type="text" value={editTitle} aria-label={t("header.rename")}
                onChange={(e) => { setEditTitle(e.target.value); setRenameFailed(false); }}
                readOnly={isSaving} maxLength={200} aria-invalid={renameFailed || undefined}
                className="ui-focus min-w-0 flex-1 rounded-lg border border-input bg-background px-2 py-1 text-sm font-semibold text-foreground"
              />
              <Tooltip content={t("header.saveTitle")}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void handleSaveEdit(true)}
                  aria-disabled={isSaving} className="ui-focus rounded-md p-1.5 text-success hover:bg-success/10 aria-disabled:opacity-50" aria-label={t("header.saveTitle")}>
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip content={t("header.cancelEditing")}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={handleCancelEdit}
                  aria-disabled={isSaving} className="ui-focus rounded-md p-1.5 text-muted-foreground hover:bg-secondary aria-disabled:opacity-50" aria-label={t("header.cancelEditing")}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          ) : (
            <h2 className="min-w-0">
              <button ref={titleRef} type="button" onClick={handleStartEdit}
                className="ui-focus group flex min-h-6 max-w-full items-center gap-2 rounded text-left"
                aria-label={`${meeting.title} · ${t("header.rename")}`}>
                <TruncatedText text={meeting.title} className="min-w-0 text-[15px] font-semibold leading-5 text-foreground" />
                <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
              </button>
            </h2>
          )}
          {renameFailed && <p className="mt-1 text-xs text-destructive" role="alert">{t("header.renameFailed")}</p>}
          <button
            type="button" ref={statsButton} aria-haspopup="dialog" aria-expanded={statsOpen}
            onClick={() => setStatsOpen(!statsOpen)}
            className="ui-focus -ml-1 flex min-h-6 max-w-full items-center gap-1.5 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:text-primary"
          >
            <span className="sr-only">{t("header.statistics")}</span>
            <TruncatedText
              text={`${formatRelativeTime(meeting.start_time)} · ${durationDisplay} · ${t("header.segments", { count: meeting.transcript.length })}`}
              className="min-w-0"
            />
            <BarChart3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
          <Popover open={statsOpen} onClose={() => setStatsOpen(false)} anchorRef={statsButton} label={t("header.statistics")}>
            <div ref={statsPanel} tabIndex={-1} className="w-80 max-w-full p-3 outline-none">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{t("header.statistics")}</h3>
                <button type="button" className="ui-focus rounded p-1.5 hover:bg-accent" aria-label={t("header.back")} onClick={() => setStatsOpen(false)}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                  <Stat icon={<Clock className="h-3.5 w-3.5" />} label={t("header.stats.duration")} value={stats.durationDisplay} />
                  <Stat icon={<AlignLeft className="h-3.5 w-3.5" />} label={t("header.stats.words")} value={fmt.number(stats.wordCount)} />
                  {stats.wordsPerMinute > 0 && (
                    <Stat icon={<Zap className="h-3.5 w-3.5" />} label={t("header.stats.pace")} value={t("units.perMinute", { value: stats.wordsPerMinute })} />
                  )}
                  {stats.speakerBreakdown.map((s) => {
                    const Icon = s.speaker === "User" || s.speaker === "Interviewer" ? Mic : Volume2;
                    const label = s.speaker === "User" ? t("header.stats.you") : s.speaker === "Them" || s.speaker === "Interviewer" ? t("header.stats.them") : s.speaker;
                    return <Stat key={s.speaker} icon={<Icon className={`h-3.5 w-3.5 ${s.color}`} />} label={label} value={`${s.percentage}%`} />;
                  })}
                  {stats.aiCount > 0 && (
                    <Stat icon={<Brain className="h-3.5 w-3.5" />} label={t("header.stats.ai")} value={String(stats.aiCount)} />
                  )}
                  {stats.avgLatencyMs != null && (
                    <Stat icon={<Timer className="h-3.5 w-3.5" />} label={t("header.stats.latency")} value={t("units.ms", { ms: stats.avgLatencyMs })} />
                  )}
              </div>
            </div>
          </Popover>
        </div>
        <MeetingActionBar meeting={meeting} ai={ai} />
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg bg-secondary/50 px-2.5 py-2">
      <span className="text-muted-foreground">{icon}</span>
      <div className="flex min-w-0 flex-col-reverse gap-0.5 [overflow-wrap:anywhere]">
        <span className="text-sm font-semibold tabular-nums text-foreground">{value}</span>
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}
