// The radar's setup at the top of its panel: this meeting's documents, and the
// names that decide which questions are the user's.

import { useEffect, useId, useState } from "react";
import { ChevronDown, ChevronRight, FilePlus, X } from "lucide-react";
import { Button, Switch, Tooltip, TruncatedText } from "../ui";
import { ActionTip } from "../overlay/ActionTip";
import { useT } from "../i18n";
import { useRadarStore } from "../stores/radarStore";
import { MAX_RADAR_DOCUMENTS, pickDocuments, removeDocument } from "./documentActions";
import { fileName } from "./documents";
import { parseNames, saveRadarSettings } from "./runtime";

function useBusy(): [boolean, (job: () => Promise<unknown>) => void] {
  const [busy, setBusy] = useState(false);
  const run = (job: () => Promise<unknown>) => {
    setBusy(true);
    job()
      .catch((err) => console.warn("[radar] documents:", err))
      .finally(() => setBusy(false));
  };
  return [busy, run];
}

function DocumentChips() {
  const t = useT("overlay");
  const documents = useRadarStore((s) => s.documents);
  if (documents.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t("radar.docs.listAria")}>
      {documents.map((d) => (
        <li key={d.id} className="ui-meta flex min-w-0 max-w-full items-center gap-1 rounded-md bg-accent/40 py-0.5 pl-2 pr-0.5">
          <TruncatedText text={d.name} className="min-w-0 max-w-[14rem]" />
          <Tooltip content={<ActionTip name={t("radar.docs.remove", { name: d.name })} help={t("radar.docs.removeHelp")} />}>
            <button
              type="button"
              onClick={() => removeDocument(d.id)}
              aria-label={t("radar.docs.remove", { name: d.name })}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground ui-focus"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

function DocumentErrors() {
  const t = useT("overlay");
  const errors = useRadarStore((s) => s.docErrors);
  const reason = (code: string) => t(code, { ns: "backend", max: MAX_RADAR_DOCUMENTS, defaultValue: code });
  return (
    <>
      {errors.map((e, i) => (
        <p key={i} role="alert" className="ui-meta text-warning">
          {e.path ? t("radar.docs.failed", { name: fileName(e.path), error: reason(e.error) }) : reason(e.error)}
        </p>
      ))}
    </>
  );
}

function Documents() {
  const t = useT("overlay");
  const count = useRadarStore((s) => s.documents.length);
  const [busy, run] = useBusy();
  const add = () => run(pickDocuments);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <span className="ui-meta font-semibold text-muted-foreground">{t("radar.docs.count", { count })}</span>
        <Tooltip content={<ActionTip name={t("radar.docs.add")} help={t("radar.docs.addHelp", { max: MAX_RADAR_DOCUMENTS })} />}>
          <Button size="sm" onClick={add} disabled={busy}>
            <FilePlus className="h-3 w-3" aria-hidden="true" />
            {t("radar.docs.add")}
          </Button>
        </Tooltip>
      </div>
      <DocumentChips />
      <DocumentErrors />
      <p className="ui-meta text-muted-foreground">{t("radar.docs.onlyThisMeeting")}</p>
    </div>
  );
}

function NamesField({ id, value, onCommit }: { id: "selfNames" | "otherNames"; value: string[]; onCommit: (names: string[]) => void }) {
  const t = useT("overlay");
  const helpId = useId();
  const [text, setText] = useState(value.join(", "));
  useEffect(() => setText(value.join(", ")), [value]);
  const commit = () => {
    const names = parseNames(text);
    if (names.join("\n") !== value.join("\n")) onCommit(names);
    else setText(value.join(", "));
  };
  return (
    <label className="flex flex-col gap-0.5">
      <span className="ui-meta font-semibold text-muted-foreground">{t(`radar.settings.${id}`)}</span>
      <input
        type="text"
        aria-describedby={helpId}
        aria-label={t(`radar.settings.${id}`)}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // Typing here is not a meeting shortcut.
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setText(value.join(", "));
        }}
        placeholder={t(`radar.settings.${id}Placeholder`)}
        maxLength={800}
        className="ui-focus min-h-8 min-w-0 rounded-md border border-border bg-transparent px-2 py-1 text-xs focus:border-primary"
      />
      <span id={helpId} className="ui-meta text-muted-foreground">{t(`radar.settings.${id}Help`)}</span>
    </label>
  );
}

function Settings() {
  const t = useT("overlay");
  const settings = useRadarStore((s) => s.settings);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/30 p-2">
      <NamesField id="selfNames" value={settings.selfNames} onCommit={(selfNames) => void saveRadarSettings({ ...settings, selfNames })} />
      <NamesField id="otherNames" value={settings.otherNames} onCommit={(otherNames) => void saveRadarSettings({ ...settings, otherNames })} />
      <Switch
        checked={settings.useModel}
        onChange={(useModel) => void saveRadarSettings({ ...settings, useModel })}
        label={t("radar.settings.useModel")}
        description={t("radar.settings.useModelHelp")}
      />
    </div>
  );
}

export function RadarSetup({ hasCards }: { hasCards: boolean }) {
  const t = useT("overlay");
  const noNames = useRadarStore((s) => s.settings.selfNames.length === 0);
  const count = useRadarStore((s) => s.documents.length);
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? (!hasCards && noNames);
  const Chevron = shown ? ChevronDown : ChevronRight;
  const title = t(hasCards ? "radar.configure" : "radar.settings.title");
  return (
    <div className="flex shrink-0 flex-col gap-1.5">
      {!hasCards && <Documents />}
      <Tooltip content={<ActionTip name={title} help={t("radar.settings.toggleHelp")} />}>
        <button
          type="button"
          onClick={() => setOpen(!shown)}
          aria-expanded={shown}
          className="ui-focus flex min-h-7 flex-wrap items-center gap-x-1 rounded px-1 text-left font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <Chevron className="h-3 w-3" aria-hidden="true" />
          {title}
          {hasCards && <span className="ui-meta ml-auto">{t("radar.docs.count", { count })}</span>}
        </button>
      </Tooltip>
      {shown && (
        <div className="flex flex-col gap-2" onFocus={() => setOpen(true)}>
          {hasCards && <Documents />}
          {noNames && <p className="text-muted-foreground">{t("radar.empty.noNames")}</p>}
          <Settings />
        </div>
      )}
    </div>
  );
}
