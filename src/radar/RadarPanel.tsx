// The Q&A radar panel of the meeting window: setup on top, the questions heard,
// and the one the user is reading. A new card never takes the place of that one.

import { useState } from "react";
import { useRovingRows } from "../workspace/roving";
import { useT } from "../i18n";
import { useRadarStore } from "../stores/radarStore";
import { RadarCardDetail, RadarCardRow } from "./RadarCard";
import { RadarSetup } from "./RadarSetup";

function CardList() {
  const t = useT("overlay");
  const [list, setList] = useState<HTMLUListElement | null>(null);
  useRovingRows(list);
  const cards = useRadarStore((s) => s.cards);
  const selectedId = useRadarStore((s) => s.selectedId);
  const unread = useRadarStore((s) => s.unread);
  const select = useRadarStore((s) => s.select);
  const unreadIds = new Set(unread);
  return (
    <ul ref={setList} aria-label={t("radar.list")} className="flex max-h-[38%] shrink-0 flex-col gap-0.5 overflow-y-auto p-0.5">
      {cards.map((card) => (
        <RadarCardRow
          key={card.id}
          card={card}
          selected={card.id === selectedId}
          unread={unreadIds.has(card.id)}
          onSelect={() => select(card.id)}
        />
      ))}
    </ul>
  );
}

export function RadarPanel() {
  const t = useT("overlay");
  const hasCards = useRadarStore((s) => s.cards.length > 0);
  const selected = useRadarStore((s) => s.cards.find((c) => c.id === s.selectedId) ?? null);
  const noDocuments = useRadarStore((s) => s.documents.length === 0);
  const empty = noDocuments ? "radar.empty.noDocuments" : "radar.empty.noCards";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5 text-xs [overflow-wrap:anywhere]">
      <RadarSetup hasCards={hasCards} />
      {hasCards ? (
        <div className="flex min-h-48 flex-1 flex-col gap-2">
          <CardList />
          {selected ? <RadarCardDetail key={selected.id} card={selected} /> : <p className="text-muted-foreground">{t("radar.pickOne")}</p>}
        </div>
      ) : (
        <p className="text-muted-foreground/70">{t(empty)}</p>
      )}
    </div>
  );
}
