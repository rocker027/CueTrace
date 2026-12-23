import { useState, useCallback, useEffect, useLayoutEffect, useRef, useId, useMemo } from "react";
import { isImeKey } from "../lib/ime";
import { useMeetingStore } from "../stores/meetingStore";
import { useConfigStore } from "../stores/configStore";
import { GeneralSettings } from "./GeneralSettings";
import { AboutSettings } from "./AboutSettings";
import { LLMSettings } from "./LLMSettings";
import { STTSettings } from "./STTSettings";
import { HotkeySettings } from "./HotkeySettings";
import { MeetingAudioSettings } from "./MeetingAudioSettings";
import { ScenarioSettings } from "./ScenarioSettings";
import { NoisePresetSettings } from "./NoisePresetSettings";
import { ConfidenceSettings } from "./ConfidenceSettings";
import {
  X,
  Brain,
  Mic,
  Keyboard,
  SlidersHorizontal,
  Info,
  Headphones,
  Wand2,
  ArrowLeft,
  Database,
  Theater,
  Volume2,
  BarChart2,
  Globe,
  SpellCheck,
  CalendarDays,
  Users,
} from "lucide-react";
import { ContextStrategySettings } from "./ContextStrategySettings";
import { AIActionsSettings } from "./AIActionsSettings";
import { TranslationSettings } from "./TranslationSettings";
import { Sparkles, BookOpen, NotebookText, Plug } from "lucide-react";
import { LiveNotesSettings } from "./LiveNotesSettings";
import { PersonalSourcesEditor } from "../sources/PersonalSourcesEditor";
import { VocabularySettings } from "./VocabularySettings";
import { OtherAppsSettings } from "./OtherAppsSettings";
import { CalendarSettings } from "./CalendarSettings";
import { SpeakersPeopleSettings } from "./SpeakersPeopleSettings";
import { useT } from "../i18n";
import { Tooltip, useFocusTrap } from "../ui";
import { resetTabStop, tabKeys } from "../ui/tabKeys";
import { SettingsFinder } from "./SettingsFinder";
import { onOpenSettingsTab } from "./settingsNav";
import { PEOPLE_SETTINGS_FALLBACK_TAB, PEOPLE_SETTINGS_TAB } from "./peopleSettings";
import { TruncatedText } from "../ui/TruncatedText";
import { cn } from "../lib/utils";

type SettingsTab = "meeting_audio" | "vocabulary" | "calendar" | "speakers" | "llm" | "stt" | "translation" | "ai_actions" | "context_strategy" | "scenarios" | "noise_presets" | "confidence" | "personal_sources" | "live_notes" | "other_apps" | "hotkeys" | "general" | "about";

// ── Tab groups for sidebar (contextually organized, importance-ordered) ──
interface TabItem {
  id: SettingsTab;
  icon: React.ReactNode;
}

interface TabGroup {
  id: "meeting" | "providers" | "intelligence" | "system";
  items: TabItem[];
}

const TAB_GROUPS: TabGroup[] = [
  {
    id: "meeting",
    items: [
      { id: "meeting_audio", icon: <Headphones className="h-4 w-4" /> },
      { id: "vocabulary", icon: <SpellCheck className="h-4 w-4" /> },
      { id: "calendar", icon: <CalendarDays className="h-4 w-4" /> },
      { id: "speakers", icon: <Users className="h-4 w-4" /> },
    ],
  },
  {
    id: "providers",
    items: [
      { id: "llm", icon: <Brain className="h-4 w-4" /> },
      { id: "stt", icon: <Mic className="h-4 w-4" /> },
      { id: "translation", icon: <Globe className="h-4 w-4" /> },
    ],
  },
  {
    id: "intelligence",
    items: [
      { id: "ai_actions", icon: <Sparkles className="h-4 w-4" /> },
      { id: "context_strategy", icon: <Database className="h-4 w-4" /> },
      { id: "personal_sources", icon: <BookOpen className="h-4 w-4" /> },
      { id: "live_notes", icon: <NotebookText className="h-4 w-4" /> },
      { id: "other_apps", icon: <Plug className="h-4 w-4" /> },
      { id: "scenarios", icon: <Theater className="h-4 w-4" /> },
      { id: "noise_presets", icon: <Volume2 className="h-4 w-4" /> },
      { id: "confidence", icon: <BarChart2 className="h-4 w-4" /> },
    ],
  },
  {
    id: "system",
    items: [
      { id: "hotkeys", icon: <Keyboard className="h-4 w-4" /> },
      { id: "general", icon: <SlidersHorizontal className="h-4 w-4" /> },
      { id: "about", icon: <Info className="h-4 w-4" /> },
    ],
  },
];

/**
 * Tabs that are one stack of independent cards. On a wide window (the content box 72rem or more) their
 * cards flow into two columns (index.css, .settings-flow) instead of one narrow column with empty sides.
 * The other tabs lay themselves out (grids, two-pane pages).
 */
const FLOW_TABS: ReadonlySet<SettingsTab> = new Set<SettingsTab>(["general", "about"]);

/** How long a row reached from a link stays lit (the animation in index.css lasts a little less). */
const ANCHOR_FLASH_MS = 1800;

// Flat list for modal tabs (same order)
const ALL_TABS: TabItem[] = TAB_GROUPS.flatMap((g) => g.items);

/** The tab to show for a requested id: itself when it exists, the page the People settings used to be on while
 *  that page does not exist yet, else nothing (an unknown tab is ignored, never shown blank). */
function tabOrFallback(requested: string | null): SettingsTab | null {
  if (!requested) return null;
  if (ALL_TABS.some((i) => i.id === requested)) return requested as SettingsTab;
  return requested === PEOPLE_SETTINGS_TAB ? (PEOPLE_SETTINGS_FALLBACK_TAB as SettingsTab) : null;
}

interface SettingsOverlayProps {
  isModal?: boolean;
}

export function SettingsOverlay({ isModal = false }: SettingsOverlayProps) {
  const t = useT("settings");
  // The finder, sidebar, modal and heading share one translated navigation model.
  const { groups, tabs } = useMemo(() => {
    const groups = TAB_GROUPS.map((group) => {
      const label = t(`nav.groups.${group.id}`);
      const items = group.items.map(({ id, icon }) => {
        const description = t(`nav.intros.${id}`);
        return { id, value: id, icon, label: t(`nav.tabs.${id}`), description, searchText: `${label} ${description}` };
      });
      return { id: group.id, label, items };
    });
    return { groups, tabs: groups.flatMap((group) => group.items) };
  }, [t]);
  const setSettingsOpen = useMeetingStore((s) => s.setSettingsOpen);
  const setCurrentView = useMeetingStore((s) => s.setCurrentView);
  const previousView = useMeetingStore((s) => s.previousView);
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => tabOrFallback(useMeetingStore.getState().settingsTab) ?? "meeting_audio");
  // The requested tab applies to this opening only.
  useEffect(() => {
    useMeetingStore.setState({ settingsTab: null });
  }, []);
  // The box that scrolls (the content area, or the panel in the small layout). It starts at the top on every tab.
  const scrollRef = useRef<HTMLElement | null>(null);
  // A link can name a card on the tab it opens: it is scrolled into view once the tab is drawn.
  const [anchorRequest, setAnchorRequest] = useState<{ id: string; n: number } | null>(null);
  // A page can ask for another tab ("Edit vocabulary" on the Deepgram card).
  useEffect(
    () =>
      onOpenSettingsTab((tab, anchorId) => {
        const shown = tabOrFallback(tab);
        if (!shown) return;
        setActiveTab(shown);
        setAnchorRequest((prev) => (anchorId ? { id: anchorId, n: (prev?.n ?? 0) + 1 } : null));
      }),
    [],
  );
  // Each tab keeps its own place: the scroll box is the same element for all of them, so without this a
  // short tab opens scrolled to where the long one before it was. Then a named card is brought into view.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    box.scrollTop = 0;
    if (!anchorRequest) return;
    const target = box.querySelector<HTMLElement>(`[id="${anchorRequest.id}"]`);
    if (!target) return;
    // A row that asks for it (data-flash-on-anchor, the Hotkeys rows) is centred and lit for a moment, so
    // the eye finds it among its neighbours; a card is only brought into view.
    const flash = target.hasAttribute("data-flash-on-anchor");
    target.scrollIntoView?.({ block: flash ? "center" : "nearest" });
    if (!flash) return;
    target.classList.remove("ui-anchor-flash");
    void target.offsetWidth; // restart the animation when the same row is asked for twice
    target.classList.add("ui-anchor-flash");
    const timer = window.setTimeout(() => target.classList.remove("ui-anchor-flash"), ANCHOR_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [activeTab, anchorRequest]);
  const panelId = useId();
  const modalRef = useRef<HTMLDivElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  useFocusTrap(modalRef, isModal, selectedTab);

  // A linked page can be outside the visible part of a long sidebar or the horizontal strip.
  useLayoutEffect(() => {
    const tab = selectedTab.current;
    const strip = tab?.closest<HTMLElement>('[role="tablist"]');
    if (!tab || !strip) return;
    if (strip.scrollHeight > strip.clientHeight || strip.scrollWidth > strip.clientWidth) {
      tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [activeTab, isModal]);

  function selectTab(id: SettingsTab) {
    setAnchorRequest(null);
    setActiveTab(id);
  }

  const finder = (
    <SettingsFinder
      options={tabs}
      onSelect={(id) => {
        const page = tabOrFallback(id);
        if (!page) return;
        selectTab(page);
        requestAnimationFrame(() => selectedTab.current?.focus());
      }}
    />
  );
  const backdropRef = useRef<HTMLDivElement>(null);

  const handleCloseModal = useCallback(() => setSettingsOpen(false), [setSettingsOpen]);

  // Navigate back to the view settings was opened from
  const handleBack = useCallback(() => {
    setCurrentView(previousView || "launcher");
  }, [setCurrentView, previousView]);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !isImeKey(e)) {
        if (isModal) {
          handleCloseModal();
        } else {
          handleBack();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isModal, handleCloseModal, handleBack]);

  // Close on click outside (modal only)
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (isModal && e.target === backdropRef.current) {
        handleCloseModal();
      }
    },
    [isModal, handleCloseModal]
  );

  const renderTabContent = () => {
    switch (activeTab) {
      case "meeting_audio":
        return <MeetingAudioSettings showIntro={isModal} />;
      case "vocabulary":
        return <VocabularySettings />;
      case "calendar":
        return <CalendarSettings />;
      case "speakers":
        return <SpeakersPeopleSettings />;
      case "llm":
        return <LLMSettings />;
      case "ai_actions":
        return <AIActionsSettings />;
      case "context_strategy":
        return <ContextStrategySettings />;
      case "personal_sources":
        return <PersonalSourcesEditor variant="full" />;
      case "live_notes":
        return <LiveNotesSettings />;
      case "other_apps":
        return <OtherAppsSettings />;
      case "scenarios":
        return <ScenarioSettings />;
      case "noise_presets":
        return <NoisePresetSettings />;
      case "confidence":
        return <ConfidenceSettings />;
      case "stt":
        return <STTSettings />;
      case "translation":
        return <TranslationSettings />;
      case "hotkeys":
        return <HotkeySettings />;
      case "general":
        return <GeneralSettings />;
      case "about":
        return <AboutSettings />;
    }
  };

  const handleRunWizard = useCallback(() => {
    if (isModal) {
      handleCloseModal();
      useConfigStore.getState().setFirstRunCompleted(false);
    } else {
      useConfigStore.getState().setFirstRunCompleted(false);
      setCurrentView("wizard");
    }
  }, [isModal, handleCloseModal, setCurrentView]);

  const { label: currentTabLabel, description: currentTabIntro } = tabs.find((tab) => tab.id === activeTab)!;


  // ─── Modal mode: render as overlay dialog ───
  if (isModal) {
    return (
      <div
        ref={backdropRef}
        onClick={handleBackdropClick}
        className="ui-fade-in fixed inset-0 z-50 flex items-center justify-center bg-background/70"
      >
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("nav.title")}
          className="ui-pop-in w-[640px] max-w-[calc(100%-1rem)] max-h-[min(520px,calc(100%-1rem))] flex flex-col rounded-xl border border-border/40 bg-card shadow-2xl shadow-black/20"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/30 px-4 py-2.5">
            <h2 className="text-base font-semibold text-foreground">{t("nav.title")}</h2>
            {finder}
            <div className="flex items-center gap-1">
              <Tooltip content={t("nav.wizardHelp")}>
                <button
                  onClick={handleRunWizard}
                  className="ui-focus rounded-lg p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label={t("nav.wizardAria")}
                >
                  <Wand2 className="h-4 w-4" />
                </button>
              </Tooltip>
              <Tooltip content={t("nav.closeHelp")}>
                <button
                  onClick={handleCloseModal}
                  className="ui-focus rounded-lg p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label={t("nav.closeAria")}
                >
                  <X className="h-4 w-4" />
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Tab Navigation (horizontal, uses flat list) */}
          <div className="flex shrink-0 border-b border-border/30 px-2 overflow-x-auto" role="tablist" data-activation="manual" onKeyDown={tabKeys} onBlur={resetTabStop} aria-label={t("nav.navLabel")}>
            {tabs.map((tab) => (
              <Tooltip key={tab.id} showOnFocus={activeTab !== tab.id} content={<><strong className="block">{tab.label}</strong>{tab.description}</>}>
                <button
                  role="tab"
                  ref={activeTab === tab.id ? selectedTab : undefined}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  aria-controls={panelId}
                  id={`${panelId}-${tab.id}`}
                  aria-selected={activeTab === tab.id}
                  onClick={() => selectTab(tab.id)}
                  className={`ui-focus relative flex items-center gap-1.5 px-3 py-2.5 text-sm whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    activeTab === tab.id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {/* Animated active underline */}
                  <div className={`absolute bottom-0 left-1 right-1 h-[2px] rounded-full bg-primary transition-all duration-200 ${
                    activeTab === tab.id ? "opacity-100 scale-x-100" : "opacity-0 scale-x-0"
                  }`} />
                  {tab.icon}
                  {tab.label}
                </button>
              </Tooltip>
            ))}
          </div>

          {/* Tab Content */}
          <div ref={scrollRef as React.RefObject<HTMLDivElement>} className="ui-focus min-h-0 flex-1 overflow-y-auto p-4" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${activeTab}`} tabIndex={0}>
            <div key={activeTab} className="settings-content-enter">{renderTabContent()}</div>
          </div>
        </div>
      </div>
    );
  }

  // ─── Full-page mode: sidebar + content ───
  return (
    <div className="flex h-full w-full bg-background">
      {/* Sidebar */}
      <aside className="flex w-[clamp(12rem,25vw,16rem)] shrink-0 flex-col border-r border-border/30 bg-card/50">
        {/* Back Button */}
        <div className="flex shrink-0 flex-col items-stretch gap-1.5 border-b border-border/30 px-3 py-2.5">
          <Tooltip content={t("nav.backHelp")}>
            <button
              onClick={handleBack}
              className="ui-focus flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              aria-label={t("nav.backAria")}
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{t("nav.back")}</span>
            </button>
          </Tooltip>
          {finder}
        </div>

        {/* Grouped Navigation */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2 pb-1" role="tablist" aria-orientation="vertical" data-activation="manual" onKeyDown={tabKeys} onBlur={resetTabStop} aria-label={t("nav.navLabel")}>
          {groups.map((group, gi) => (
            <div key={group.id} className={gi > 0 ? "mt-3" : ""}>
              {/* Group label */}
              <div className="mb-1 px-3 flex items-center gap-2">
                <TruncatedText text={group.label} className="min-w-0 text-meta font-semibold uppercase tracking-wider text-muted-foreground/70" />
                <div className="flex-1 h-px bg-primary/10" />
              </div>

              {/* Group items */}
              <div className="space-y-0.5">
                {group.items.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <Tooltip key={tab.id} showOnFocus={!isActive} content={<><strong className="block">{tab.label}</strong>{tab.description}</>}>
                    <button
                      role="tab"
                      ref={activeTab === tab.id ? selectedTab : undefined}
                      tabIndex={activeTab === tab.id ? 0 : -1}
                      aria-controls={panelId}
                      id={`${panelId}-${tab.id}`}
                      aria-selected={isActive}
                      onClick={() => selectTab(tab.id)}
                      className={`ui-focus group relative flex w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150 cursor-pointer ${
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                    >
                      {/* Active indicator bar — CSS transition instead of mount/unmount */}
                      <div className={`absolute left-0 top-1/2 -translate-y-1/2 rounded-r-full bg-primary transition-all duration-200 ease-out ${
                        isActive ? "h-5 w-[3px] opacity-100" : "h-0 w-[3px] opacity-0"
                      }`} />
                      <span className={`shrink-0 transition-colors duration-150 ${
                        isActive ? "text-primary" : "text-muted-foreground/70 group-hover:text-foreground/70"
                      }`}>
                        {tab.icon}
                      </span>
                      <TruncatedText bare text={tab.label} className="min-w-0" />
                    </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom: Wizard re-run */}
        <div className="border-t border-border/20 px-3 py-3">
          <Tooltip content={t("nav.wizardHelp")}>
            <button
              onClick={handleRunWizard}
              className="ui-focus flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground cursor-pointer"
              aria-label={t("nav.wizardAria")}
            >
              <Wand2 className="h-4 w-4 shrink-0" />
              <span className="min-w-0 text-left leading-snug">{t("nav.wizard")}</span>
            </button>
          </Tooltip>
        </div>
      </aside>

      {/* Content Area */}
      <main ref={scrollRef as React.RefObject<HTMLElement>} className="ui-focus min-w-0 flex-1 overflow-y-auto" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${activeTab}`} tabIndex={0}>
        {/* The content grows with the window (to 88rem) and its side padding with it; the pages measure
            this box, not the window (container "settings"), so a page can use a second column when it is wide. */}
        <div className="settings-cq mx-auto w-full max-w-[88rem] px-[clamp(1rem,2.5vw,3rem)] py-5">
          {/* Section Heading */}
          <div className="mb-5">
            <h1 className="text-xl font-semibold text-foreground">{currentTabLabel}</h1>
            <p className="ui-body mt-1 max-w-[70ch] text-muted-foreground">{currentTabIntro}</p>
            <div className="mt-2.5 flex items-center gap-2">
              <div className="h-[2px] w-8 rounded-full bg-primary/70" />
              <div className="h-px flex-1 bg-border/20" />
            </div>
          </div>

          {/* Tab Content — animate on tab switch */}
          <div key={activeTab} className={cn("settings-content-enter", FLOW_TABS.has(activeTab) && "settings-flow")}>{renderTabContent()}</div>
        </div>
      </main>
    </div>
  );
}
