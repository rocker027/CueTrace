import { useEffect, useRef } from "react";
import { Search } from "lucide-react";
import { isImeKey } from "../lib/ime";
import { formatShortcut } from "../lib/shortcutLabel";
import { Combobox, Tooltip, type SelectOption } from "../ui";
import { useT } from "../i18n";

export function SettingsFinder({ options, onSelect }: { options: SelectOption[]; onSelect: (id: string) => void }) {
  const t = useT("settings");
  const wrapper = useRef<HTMLDivElement>(null);
  const label = t("nav.find");

  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKey(event) || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() !== "f") return;
      const root = wrapper.current;
      const field = root?.querySelector<HTMLButtonElement>('[role="combobox"]');
      if (!root || !field || field.closest('[inert], [aria-hidden="true"]')) return;
      const dialog = document.querySelectorAll('[aria-modal="true"]');
      if (dialog.length && !dialog[dialog.length - 1].contains(root)) return;
      event.preventDefault();
      if (field.getAttribute("aria-expanded") === "true") {
        const list = document.getElementById(field.getAttribute("aria-controls") ?? "");
        list?.parentElement?.querySelector("input")?.select();
      } else {
        field.click();
      }
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  return (
    <Tooltip content={`${label} (${formatShortcut("CmdOrCtrl+F")})`}>
      <div ref={wrapper} className="min-w-0 flex-1">
        <Combobox
          value={null}
          label={label}
          placeholder={label}
          placeholderIcon={<Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          options={options}
          onChange={onSelect}
          className="w-full min-w-0"
        />
      </div>
    </Tooltip>
  );
}
