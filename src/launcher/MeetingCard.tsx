import { memo, useState, useCallback, useRef, useEffect } from "react";
import { isImeKey } from "../lib/ime";
import type { MeetingSummary, WorkspaceSummary } from "../lib/types";
import { formatRelativeTime, formatDurationLong, cn } from "../lib/utils";
import { formatMeetingWhen } from "../workspace/meetingGroups";
import { scenarioDisplayName, useScenarioStore } from "../stores/scenarioStore";
import { MoveMeetingMenu } from "../workspace/MoveMeetingMenu";
import { workspaceDisplayName } from "../lib/displayNames";
import { VoiceprintMark } from "../voiceprint";
import { Trash2, Pencil, Check, X, Star, Pin, Clock, Timer, Users, FileText, Lock, Radio, MapPin, ExternalLink, Sparkles, BookmarkPlus, UserCheck, Settings } from "lucide-react";
import { keepTooltip } from "../lib/retentionConfig";
import { Tooltip, openContextMenu, pointOf, editableOf, type MenuItemSpec } from "../ui";
import { StatusPill as Pill, type Tone } from "../ui/StatusPill";
import { useT } from "../i18n";
import { KeyActionTip } from "./KeyActionTip";
import { TruncatedText } from "../ui/TruncatedText";
import { useMemoryStore } from "../memory/memoryStore";
import { isUnfiledHome } from "../workspace/unfiled";
import { useConfigStore } from "../stores/configStore";
import { speakerMemoryWanted } from "../lib/speakers";
import { openPeopleSettings } from "../settings/peopleSettings";

interface MeetingCardProps {
  meeting: MeetingSummary;
  onSelect: (meetingId: string) => void;
  onDelete: (meetingId: string) => void;
  onRename: (meetingId: string, newTitle: string) => void | Promise<void>;
  isFavorite?: boolean;
  onToggleFavorite?: (meetingId: string) => void;
  /** True only for the singleton active meeting, not stale meetings missing duration */
  isLive?: boolean;
  /** Search everywhere: show which workspace the meeting is filed in. */
  workspace?: Pick<WorkspaceSummary, "id" | "name" | "color">;
  /** Offer "Move to workspace" (needs the workspaces list; off in tests that render one card alone). */
  canMove?: boolean;
  /** The meeting open in the pane beside the list. */
  selected?: boolean;
  /** Keep this meeting out of AI, or allow it again. Without it the menu has no such item. */
  onSetPrivate?: (meetingId: string, value: boolean) => void | Promise<void>;
  /** Write the summary of a meeting that has none. Without it the menu has no such item. */
  onSummarize?: (meetingId: string) => void | Promise<void>;
  /** Ask for memory suggestions from a past meeting. Without it the menu has no such item. The list asks first when the meeting is kept out of AI. */
  onSuggestMemory?: (meeting: MeetingSummary) => void | Promise<void>;
  /** Match the voices of a past meeting with the people you named. Without it the menu has no such item. */
  onRecognizePeople?: (meetingId: string) => void | Promise<void>;
}

/** The left edge of a row, in the colour of what the meeting has: quiet at rest, stronger on hover. */
const ACCENTS: Record<Tone, string> = {
  primary: "before:bg-primary/50 hover:before:bg-primary",
  success: "before:bg-success hover:before:bg-success",
  warning: "before:bg-warning/50 hover:before:bg-warning",
  info: "before:bg-info/50 hover:before:bg-info",
  muted: "before:bg-border hover:before:bg-muted-foreground/60",
};

const iconAction =
  "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60";

/**
 * One meeting in the rail: a title and a quiet line of facts. Rename, move and
 * delete appear on hover and on focus. The live meeting says so and returns to it.
 */
export const MeetingCard = memo(function MeetingCard({
  meeting,
  onSelect,
  onDelete,
  onRename,
  isFavorite = false,
  onToggleFavorite,
  isLive = false,
  workspace,
  canMove = false,
  selected = false,
  onSetPrivate,
  onSummarize,
  onSuggestMemory,
  onRecognizePeople,
}: MeetingCardProps) {
  const t = useT("launcher");
  // one memory suggestion runs at a time in a workspace
  const recognizeOn = useConfigStore((s) => speakerMemoryWanted(s.speakers));
  const memoryBusy = useMemoryStore((s) => s.suggest[meeting.workspace_id ?? "general"]?.status === "running");
  const scenario = useScenarioStore((s) =>
    meeting.ai_scenario ? scenarioDisplayName(meeting.ai_scenario, s.customScenarios) : null
  );
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(meeting.title);
  const [isSaving, setIsSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const saveBtnRef = useRef<HTMLButtonElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  // True only while an edit can still be committed. Cancel and commit both clear it,
  // so a late blur (focusout on unmount, Tab to a button) can never save a cancelled edit.
  const editSessionRef = useRef(false);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      const input = inputRef.current;
      input.focus();
      // select() leaves the caret at the end and scrolls long titles to their tail
      input.setSelectionRange(0, input.value.length);
      input.scrollLeft = 0;
    } else if (showDeleteConfirm) {
      keepRef.current?.focus();
    } else if (restoreFocus.current) {
      if (document.activeElement === document.body) openRef.current?.focus();
      restoreFocus.current = false;
    }
  }, [isEditing, showDeleteConfirm]);

  const handleStartEdit = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setEditTitle(meeting.title);
      editSessionRef.current = true;
      setIsEditing(true);
    },
    [meeting.title]
  );

  const handleSaveEdit = useCallback(async () => {
    if (!editSessionRef.current || isSaving) return;
    editSessionRef.current = false;
    restoreFocus.current = true;
    setIsSaving(true);
    try {
      const trimmed = editTitle.trim();
      if (trimmed && trimmed !== meeting.title) {
        await onRename(meeting.id, trimmed);
      }
    } finally {
      setIsSaving(false);
      setIsEditing(false);
    }
  }, [editTitle, meeting.id, meeting.title, onRename, isSaving]);

  const handleCancelEdit = useCallback(() => {
    editSessionRef.current = false;
    restoreFocus.current = true;
    setEditTitle(meeting.title);
    setIsEditing(false);
  }, [meeting.title]);

  const handleEditKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (isImeKey(e.nativeEvent) || (e.key !== "Enter" && e.key !== "Escape")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Enter") handleSaveEdit();
      else if (e.key === "Escape") handleCancelEdit();
    },
    [handleSaveEdit, handleCancelEdit]
  );

  const handleConfirmDelete = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onDelete(meeting.id);
      setShowDeleteConfirm(false);
    },
    [meeting.id, onDelete]
  );

  const durationDisplay = meeting.duration_seconds
    ? formatDurationLong(meeting.duration_seconds * 1000)
    : isLive
      ? t("card.inProgress")
      : null;
  const defaultScenario = !meeting.ai_scenario || meeting.ai_scenario === "team_meeting";

  const isPrivate = !!meeting.ai_private;
  const inPerson = meeting.audio_mode === "in_person";
  const people = meeting.speaker_count ?? 0;
  const when = formatMeetingWhen(meeting.start_time);
  const scenarioLabel = !defaultScenario ? scenario : null;

  // Which status the row's left edge shows: the most telling one.
  const tone: Tone = isLive ? "success" : isPrivate ? "warning" : meeting.has_summary ? "primary" : "muted";

  const statusWords = [
    isLive ? t("card.live") : null,
    meeting.has_summary ? t("card.summary") : null,
    inPerson ? t("card.inPerson") : null,
    isPrivate ? t("card.private") : null,
  ].filter((f): f is string => !!f);

  const handleStartEditFromMenu = () => {
    setEditTitle(meeting.title);
    editSessionRef.current = true;
    setIsEditing(true);
  };

  const openMenu = (e: React.MouseEvent) => {
    // A field inside the row (the rename box) has the text menu.
    if (editableOf(e.target)) return;
    e.preventDefault();
    // Two groups, so a long menu reads at a glance: what the meeting is, and what the AI does with it.
    const aiItems: MenuItemSpec[] = [
      // A meeting kept out of AI is summarized from its own Summary tab, which asks first.
      ...(onSummarize && !meeting.has_summary && !isLive && !isPrivate && (meeting.segment_count ?? 0) > 0
        ? [
            {
              id: "summarize",
              label: t("card.summarize"),
              help: t("card.help.summarize"),
              icon: Sparkles,
              tone: "ai",
              onSelect: () => void onSummarize(meeting.id),
            } satisfies MenuItemSpec,
          ]
        : []),
      // A meeting kept out of AI is offered too: the list asks first, naming the AI that would read it.
      ...(onSuggestMemory
        ? [
            (() => {
              const why = isLive
                ? "card.help.suggestMemoryLive"
                : isUnfiledHome(meeting.workspace_id)
                  ? "card.help.suggestMemoryUnfiled"
                  : (meeting.segment_count ?? 0) === 0
                    ? "card.help.suggestMemoryNoTranscript"
                    : memoryBusy
                      ? "card.help.suggestMemoryBusy"
                      : null;
              return {
                id: "suggest-memory",
                label: t("card.suggestMemory"),
                help: t(why ?? "card.help.suggestMemory"),
                icon: BookmarkPlus,
                tone: "ai",
                disabled: why !== null,
                onSelect: () => void onSuggestMemory(meeting),
              } satisfies MenuItemSpec;
            })(),
          ]
        : []),
      // The voices stay on this PC, so a meeting kept out of AI is offered too. Off: the item says why, and the next one opens the setting.
      ...(onRecognizePeople
        ? [
            {
              id: "recognize-people",
              label: t("card.recognizePeople"),
              help: t(!recognizeOn ? "card.help.recognizePeopleOff" : isLive ? "card.help.recognizePeopleLive" : "card.help.recognizePeople"),
              icon: UserCheck,
              tone: "ai",
              disabled: !recognizeOn || isLive,
              onSelect: () => void onRecognizePeople(meeting.id),
            } satisfies MenuItemSpec,
            ...(!recognizeOn
              ? [
                  {
                    id: "recognize-people-settings",
                    label: t("card.openSettings"),
                    help: t("card.help.openSettings"),
                    icon: Settings,
                    onSelect: () => openPeopleSettings(),
                  } satisfies MenuItemSpec,
                ]
              : []),
          ]
        : []),
    ];
    const items: MenuItemSpec[] = [
      { id: "open", label: t("card.open"), help: t("card.help.open"), icon: ExternalLink, section: t("card.sections.meeting"), onSelect: () => onSelect(meeting.id) },
      { id: "rename", label: t("card.rename"), help: t("card.help.rename"), icon: Pencil, onSelect: handleStartEditFromMenu },
      {
        id: "favorite",
        label: isFavorite ? t("card.removeFavorite") : t("card.addFavorite"),
        help: isFavorite ? t("card.help.removeFavorite") : t("card.help.addFavorite"),
        icon: Star,
        disabled: !onToggleFavorite,
        onSelect: () => onToggleFavorite?.(meeting.id),
      },
      ...(onSetPrivate
        ? [
            {
              id: "private",
              label: isPrivate ? t("card.allowAi") : t("card.keepOutOfAi"),
              // a meeting is kept out of AI after it ends
              disabled: isLive && !isPrivate,
              help: isLive && !isPrivate ? t("card.help.keepOutOfAiLive") : isPrivate ? t("card.help.allowAi") : t("card.help.keepOutOfAi"),
              icon: Lock,
              onSelect: () => void onSetPrivate(meeting.id, !isPrivate),
            } satisfies MenuItemSpec,
          ]
        : []),
      ...aiItems.map((it, i) => (i === 0 ? { ...it, section: t("card.sections.ai") } : it)),
      { id: "delete", label: t("card.deleteMeeting"), help: t("help.delete"), icon: Trash2, danger: true, separatorBefore: true, onSelect: () => setShowDeleteConfirm(true) },
    ];
    openContextMenu({
      ...pointOf(e),
      label: t("card.menuLabel", { title: meeting.title }),
      items,
      returnTo: openRef.current ?? e.currentTarget as HTMLElement,
    });
  };

  return (
    <div
      onClick={(e) => {
        if (isEditing || showDeleteConfirm || (e.target as Element).closest("button, input, a, [role=button]")) return;
        onSelect(meeting.id);
      }}
      onKeyDownCapture={(e) => {
        if (!showDeleteConfirm || e.key !== "Escape" || isImeKey(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        restoreFocus.current = true;
        setShowDeleteConfirm(false);
      }}
      onContextMenu={openMenu}
      data-rove-row={isEditing ? undefined : ""}
      data-context-menu
      className={cn(
        "group relative scroll-mt-7 rounded-lg py-2 pl-3.5 pr-2 transition-colors focus-within:bg-accent/60",
        !isEditing && !showDeleteConfirm && "cursor-pointer",
        "before:absolute before:bottom-2 before:left-1 before:top-2 before:w-[3px] before:rounded-full before:transition-colors before:content-['']",
        ACCENTS[tone],
        selected ? "bg-accent" : "hover:bg-accent/60",
        isLive && !selected && "bg-success/10 hover:bg-success/15",
      )}
    >
      {isEditing ? (
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <input
            ref={inputRef}
            type="text"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={handleEditKeyDown}
            onBlur={(e) => {
              // Tabbing onto the save/cancel buttons: let the button decide.
              const next = e.relatedTarget;
              if (next && (next === saveBtnRef.current || next === cancelBtnRef.current)) return;
              handleSaveEdit();
            }}
            disabled={isSaving}
            maxLength={200}
            aria-label={t("card.titleField")}
            className="ui-body min-w-0 flex-1 rounded-md border border-ring bg-background px-2 py-1 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          {/* onMouseDown preventDefault keeps focus in the input so the blur-save never races these buttons */}
          <Tooltip content={t("card.saveTitle")}>
            <button
              ref={saveBtnRef}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                handleSaveEdit();
              }}
              disabled={isSaving}
              className={cn(iconAction, "text-success hover:text-success")}
              aria-label={t("card.saveTitle")}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={t("card.cancelRename")}>
            <button
              ref={cancelBtnRef}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                handleCancelEdit();
              }}
              className={iconAction}
              aria-label={t("card.cancelRename")}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      ) : (
        <h4 className={cn(
          !showDeleteConfirm && (canMove ? "group-hover:pr-28 group-focus-within:pr-28" : "group-hover:pr-20 group-focus-within:pr-20"),
          isFavorite && "pr-6",
        )}>
          <TruncatedText
            as="button"
            type="button"
            innerRef={openRef}
            text={meeting.title}
            aria-current={selected ? "true" : undefined}
            aria-label={t("card.label", { title: meeting.title, when: formatRelativeTime(meeting.start_time) }) +
              (statusWords.length > 0 ? `. ${statusWords.join(", ")}` : "")}
            onClick={() => onSelect(meeting.id)}
            className="ui-body ui-focus block min-h-6 w-full rounded text-left font-medium text-foreground"
          />
        </h4>
      )}

      <p className="ui-meta mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground">
        {when && (
          <Tooltip content={t("card.help.when")}>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              {when}
            </span>
          </Tooltip>
        )}
        {durationDisplay && !isLive && (
          <Tooltip content={t("card.help.duration")}>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Timer className="h-3 w-3 shrink-0" aria-hidden="true" />
              {durationDisplay}
            </span>
          </Tooltip>
        )}
        {people > 1 && (
          <Tooltip content={t("card.help.people", { count: people })}>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
              {people}
            </span>
          </Tooltip>
        )}
        {meeting.keep_forever && (
          <Tooltip content={keepTooltip()}>
            <span
              className="inline-flex items-center rounded-sm text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              role="img"
              tabIndex={0}
              aria-label={t("card.kept", { text: keepTooltip() })}
            >
              <Pin className="h-3 w-3" fill="currentColor" aria-hidden="true" />
            </span>
          </Tooltip>
        )}
        {scenarioLabel && <TruncatedText text={scenarioLabel} className="min-w-0 max-w-[9rem]" />}
      </p>
      {(isLive || meeting.has_summary || inPerson || isPrivate) && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1">
          {isLive && <Pill tone="success" icon={Radio} label={t("card.live")} help={t("card.help.live")} pulse />}
          {meeting.has_summary && <Pill tone="primary" icon={FileText} label={t("card.summary")} help={t("card.help.summary")} />}
          {inPerson && <Pill tone="info" icon={MapPin} label={t("card.inPerson")} help={t("card.help.inPerson")} />}
          {isPrivate && <Pill tone="warning" icon={Lock} label={t("card.private")} help={t("card.help.private")} />}
        </p>
      )}
      {workspace && (
        <p className="ui-meta mt-0.5 flex items-center gap-1.5 text-muted-foreground">
          <VoiceprintMark id={workspace.id} hue={workspace.color} size={11} />
          <TruncatedText text={workspaceDisplayName(workspace, t)} />
        </p>
      )}

      {!isEditing && (
        <div className={cn("flex items-center gap-0.5 rounded-md", showDeleteConfirm ? "mt-1.5" : "absolute right-1 top-2")}>
          {showDeleteConfirm ? (
            <div className="flex w-full items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5">
              <span className="ui-meta min-w-0 flex-1 text-destructive">{t("card.deleteQuestion")}</span>
              <Tooltip content={t("card.confirmDelete")}>
                <button onClick={handleConfirmDelete} className={cn(iconAction, "text-destructive hover:text-destructive")} aria-label={t("card.confirmDelete")}>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip content={t("card.cancelDelete")}>
                <button
                  ref={keepRef}
                  onClick={(e) => {
                    e.stopPropagation();
                    restoreFocus.current = true;
                    setShowDeleteConfirm(false);
                  }}
                  className={iconAction}
                  aria-label={t("card.cancelDelete")}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          ) : (
            <>
              <span className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <Tooltip content={t("card.rename")}>
                  <button onClick={handleStartEdit} className={iconAction} aria-label={t("card.rename")}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
                {canMove && <MoveMeetingMenu meetingId={meeting.id} currentWorkspaceId={meeting.workspace_id} />}
                <Tooltip content={<KeyActionTip name={t("card.deleteMeeting")} effect={t("help.delete")} />}>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowDeleteConfirm(true);
                    }}
                    className={cn(iconAction, "hover:bg-destructive/10 hover:text-destructive")}
                    aria-label={t("card.deleteMeeting")}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </span>
              <Tooltip content={isFavorite ? t("card.removeFavorite") : t("card.addFavorite")}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite?.(meeting.id);
                  }}
                  className={cn(iconAction, isFavorite ? "text-warning hover:text-warning" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100")}
                  aria-label={isFavorite ? t("card.removeFavorite") : t("card.addFavorite")}
                  aria-pressed={isFavorite}
                >
                  <Star className="h-3.5 w-3.5" fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </Tooltip>
            </>
          )}
        </div>
      )}
    </div>
  );
});
