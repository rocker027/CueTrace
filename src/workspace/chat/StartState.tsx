import { useEffect, useMemo, useState } from "react";
import { ArrowUpLeft } from "lucide-react";
import { listMemory, listWorkspaceMeetings } from "../../lib/ipc";
import type { MeetingSummary, MemoryItem, WorkspaceSummary } from "../../lib/types";
import { VoiceprintMark } from "../../voiceprint";
import { useMeetingStore } from "../../stores/meetingStore";
import i18n, { useLanguage, useT } from "../../i18n";
import { workspaceDisplayName } from "../../lib/displayNames";
import { TruncatedText } from "../../ui/TruncatedText";
import { COLUMN } from "./column";

function clip(s: string, n = 48) {
  if (s.length <= n) return s;
  const points = Array.from(s);
  return points.length > n ? `${points.slice(0, n - 1).join("").trimEnd()}…` : s;
}

/** Up to three questions made from what is really in the workspace; none when it is empty. */
export function buildExamples(
  meetingsIn: MeetingSummary[] | null | undefined,
  memoryIn: MemoryItem[] | null | undefined,
  privacy: Record<string, boolean> = {},
  language = i18n.language,
): string[] {
  const t = i18n.getFixedT(language, "chat");
  const meetings = Array.isArray(meetingsIn) ? meetingsIn : [];
  const memory = Array.isArray(memoryIn) ? memoryIn : [];
  const hidden = new Set(meetings.filter((m) => m && (privacy[m.id] ?? m.ai_private)).map((m) => m.id));
  const saved = memory.filter((m) => m && m.status === "saved" && typeof m.title === "string" && m.title.trim()
    && (!m.source_meeting || !(privacy[m.source_meeting] ?? hidden.has(m.source_meeting))));
  const people = saved.filter((m) => m.kind === "person");
  const open = saved.filter((m) => m.kind === "open_item");
  const titled = meetings.slice(0, 6).filter((m) => m && !hidden.has(m.id) && typeof m.title === "string" && m.title.trim() && m.segment_count > 0);
  const out: string[] = [];
  const add = (q: string | undefined) => q && !out.includes(q) && out.length < 3 && out.push(q);
  if (titled[0]) add(t("start.decided", { title: clip(titled[0].title.trim()) }));
  if (people[0]) add(t("start.promised", { name: clip(people[0].title.trim(), 32) }));
  if (open[0]) add(t("start.stillOpen", { title: clip(open[0].title.trim(), 40) }));
  if (titled[1]) add(t("start.summarize", { title: clip(titled[1].title.trim()) }));
  if (people[1]) add(t("start.lastAsked", { name: clip(people[1].title.trim(), 32) }));
  if (titled[2]) add(t("start.cameUp", { title: clip(titled[2].title.trim()) }));
  return out;
}

/** Always settles: a failed or odd answer from the backend just means no examples. */
async function safe<T>(job: () => Promise<T>): Promise<T | null> {
  try {
    return await job();
  } catch {
    return null;
  }
}

/** Keep source data, not translated prompts. Changing language or privacy needs no IPC. */
export function useExamples(workspaceId: string, enabled: boolean, page?: MeetingSummary[]): string[] {
  const language = useLanguage();
  const privacy = useMeetingStore((s) => s.aiPrivateNow);
  const [data, setData] = useState<{ id: string; meetings?: MeetingSummary[]; memory: MemoryItem[] | null } | null>(null);
  const needPage = page === undefined;
  useEffect(() => {
    if (!enabled) {
      setData(null);
      return;
    }
    let alive = true;
    void Promise.all([
      needPage ? safe(() => listWorkspaceMeetings(workspaceId, null, 6, 0)) : null,
      safe(() => listMemory(workspaceId)),
    ]).then(([result, memory]) => {
      if (alive) setData({ id: workspaceId, meetings: result?.meetings, memory });
    });
    return () => { alive = false; };
  }, [workspaceId, enabled, needPage]);

  return useMemo(() => {
    if (!enabled) return [];
    const current = data?.id === workspaceId ? data : null;
    return buildExamples(page ?? current?.meetings, current?.memory, privacy, language);
  }, [enabled, workspaceId, data, page, privacy, language]);
}

/** The empty chat: the workspace's name and voiceprint, quietly. The composer below is the focus. */
export function StartHeading({ workspace, short }: { workspace: WorkspaceSummary | null; short: boolean }) {
  const t = useT("chat");
  return (
    <div className={`${COLUMN} flex min-w-0 items-center gap-2.5 ${short ? "pb-1" : "pb-3"}`}>
      {workspace && <VoiceprintMark id={workspace.id} hue={workspace.color} size={short ? 18 : 24} />}
      <TruncatedText
        as="h2"
        text={workspace ? workspaceDisplayName(workspace, t) : t("start.workspaceFallback")}
        className={`min-w-0 font-semibold tracking-tight text-foreground ${short ? "text-base" : "text-xl"}`}
      />
    </div>
  );
}

export function ExampleQuestions({ questions, onPick }: { questions: string[]; onPick: (q: string) => void }) {
  const t = useT("chat");
  if (questions.length === 0) return null;
  return (
    <div className={`${COLUMN} pt-2`}>
      <p className="pb-1.5 text-xs font-medium text-muted-foreground">{t("start.tryAsking")}</p>
      <ul className="space-y-0.5">
        {questions.map((q) => (
          <li key={q}>
            <button
              type="button"
              onClick={() => onPick(q)}
              className="ui-body ui-focus group flex min-h-9 w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left text-foreground/90 transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent"
            >
              <ArrowUpLeft className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary group-focus-visible:text-primary" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{q}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
