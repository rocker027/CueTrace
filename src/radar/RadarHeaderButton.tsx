// The meeting header's radar button: opens or closes the panel and counts the
// cards not read yet. It never opens the panel by itself.

import { Radar } from "lucide-react";
import { Tooltip } from "../ui";
import { ActionTip } from "../overlay/ActionTip";
import { useT } from "../i18n";
import { useRadarStore } from "../stores/radarStore";

export function useRadarUnread(): number {
  return useRadarStore((s) => s.unread.length);
}

export function RadarHeaderButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT("overlay");
  const unread = useRadarUnread();
  const label = unread > 0 ? t("header.radarUnread", { count: unread }) : t("header.radar");
  return (
    <Tooltip content={<ActionTip name={label} help={t("header.help.radar")} />}>
      <button
        type="button"
        onClick={onToggle}
        className={`relative rounded-lg p-2 transition-all duration-150 cursor-pointer ui-focus ${
          open ? "bg-primary/10 text-primary" : "text-muted-foreground/60 hover:bg-accent/60 hover:text-foreground"
        }`}
        aria-label={label}
        aria-pressed={open}
        data-header-btn="radar"
      >
        <Radar className="h-3.5 w-3.5" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 min-w-[0.9rem] rounded-full bg-primary px-0.5 text-center text-[9px] font-semibold leading-[0.9rem] text-primary-foreground" aria-hidden="true">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
    </Tooltip>
  );
}
