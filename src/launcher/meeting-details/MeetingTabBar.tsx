import { useEffect, useRef } from "react";
import type { Meeting } from "../../lib/types";
import { FileText, NotebookText, Sparkles, MessageSquare, MessageCircleQuestion, Users, ListTodo, Bookmark } from "lucide-react";
import { tabKeys } from "../../ui/tabKeys";
import { useT } from "../../i18n";

export type MeetingTab = "transcript" | "summary" | "notes" | "ask" | "ai" | "speakers" | "actions" | "bookmarks";

interface MeetingTabBarProps {
  panelId?: string;
  activeTab: MeetingTab;
  setActiveTab: (tab: MeetingTab, focusAskInput?: boolean) => void;
  meeting: Meeting;
  /** Show the "Ask" tab (finished meetings only). */
  showAsk?: boolean;
  /** AI Log entries: AI interactions plus answered Ask questions. */
  aiLogCount?: number;
}

export function MeetingTabBar({ panelId, activeTab, setActiveTab, meeting, showAsk, aiLogCount }: MeetingTabBarProps) {
  const t = useT("meeting");
  const actionCount = meeting.action_items?.length ?? 0;
  const bookmarkCount = meeting.bookmarks?.length ?? 0;
  // Named remote speaker tags are labels for "Them" lines, not tab entries.
  const speakerCount = meeting.speakers?.filter((s) => s.source !== "remote_tag").length ?? 0;

  const strip = useRef<HTMLDivElement | null>(null);
  // The chosen tab is always in view, however narrow the window.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [activeTab]);

  return (
    <div className="relative flex items-center border-b border-border/30 px-2 py-1 min-[760px]:px-3" role="tablist" onKeyDown={tabKeys} aria-label={t("tabs.sections")}>
      <div ref={strip} className="flex min-w-0 items-center gap-0 min-[760px]:gap-0.5 overflow-x-auto whitespace-nowrap [scrollbar-width:thin]">
        <TabButton
          panelId={panelId}
          active={activeTab === "transcript"}
          onClick={() => setActiveTab("transcript")}
          icon={<FileText className="h-3.5 w-3.5" />}
          label={t("tabs.transcript")}
          count={meeting.transcript.length}
        />
        <TabButton
          panelId={panelId}
          active={activeTab === "summary"}
          onClick={() => setActiveTab("summary")}
          icon={<Sparkles className="h-3.5 w-3.5" />}
          label={t("tabs.summary")}
          indicator={!!meeting.summary}
        />
        <TabButton
          panelId={panelId}
          active={activeTab === "notes"}
          onClick={() => setActiveTab("notes")}
          icon={<NotebookText className="h-3.5 w-3.5" />}
          label={t("tabs.notes")}
        />
        {showAsk && (
          <TabButton
            panelId={panelId}
            active={activeTab === "ask"}
            onClick={(event) => setActiveTab("ask", event.detail > 0)}
            icon={<MessageCircleQuestion className="h-3.5 w-3.5" />}
            label={t("tabs.ask")}
          />
        )}
        <TabButton
          panelId={panelId}
          active={activeTab === "ai"}
          onClick={() => setActiveTab("ai")}
          icon={<MessageSquare className="h-3.5 w-3.5" />}
          label={t("tabs.aiLog")}
          count={aiLogCount ?? meeting.ai_interactions.length}
        />
        <TabButton
          panelId={panelId}
          active={activeTab === "speakers"}
          onClick={() => setActiveTab("speakers")}
          icon={<Users className="h-3.5 w-3.5" />}
          label={t("tabs.speakers")}
          count={speakerCount > 0 ? speakerCount : undefined}
        />
        <TabButton
          panelId={panelId}
          active={activeTab === "actions"}
          onClick={() => setActiveTab("actions")}
          icon={<ListTodo className="h-3.5 w-3.5" />}
          label={t("tabs.actions")}
          count={actionCount > 0 ? actionCount : undefined}
        />
        <TabButton
          panelId={panelId}
          active={activeTab === "bookmarks"}
          onClick={() => setActiveTab("bookmarks")}
          icon={<Bookmark className="h-3.5 w-3.5" />}
          label={t("tabs.bookmarks")}
          count={bookmarkCount > 0 ? bookmarkCount : undefined}
        />
      </div>
    </div>
  );
}

function TabButton({
  panelId,
  active,
  onClick,
  icon,
  label,
  count,
  indicator,
}: {
  panelId?: string;
  active: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  icon: React.ReactNode;
  label: string;
  count?: number;
  indicator?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      role="tab"
      tabIndex={active ? 0 : -1}
      id={active && panelId ? `${panelId}-tab` : undefined}
      aria-controls={panelId}
      aria-selected={active}
      className={`ui-focus ui-focus-inset relative flex min-h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-1 py-1 min-[760px]:px-1.5 min-[960px]:gap-1.5 min-[960px]:px-2.5 text-xs font-medium transition-colors duration-150 ${
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-secondary/40 hover:text-foreground"
      }`}
    >
      {/* Active indicator bar */}
      <span className={`absolute bottom-0 left-2 right-2 h-0.5 rounded-full transition-all duration-200 ${
        active ? "bg-primary scale-x-100" : "bg-transparent scale-x-0"
      }`} />
      <span className="hidden min-[960px]:inline-flex" aria-hidden="true">{icon}</span>
      {label}
      {count !== undefined && count > 0 && (
        <span className={`rounded-md px-1 py-0.5 text-xs tabular-nums font-semibold ${
          active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        }`}>
          {count}
        </span>
      )}
      {indicator && (
        <span className="h-2 w-2 rounded-full bg-success" />
      )}
    </button>
  );
}
