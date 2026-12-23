import type { MouseEvent } from "react";
import { Bookmark, BookmarkX, MessageSquarePlus, Copy } from "lucide-react";
import { useT } from "../i18n";
import { ContextMenuAt } from "../ui/ContextMenu";
import { pointOf, type ContextMenuRequest } from "../ui/contextMenuStore";
import { showToast } from "../stores/toastStore";

export type TranscriptMenuPosition = Pick<ContextMenuRequest, "x" | "y" | "returnTo">;

export function transcriptMenuPosition(e: MouseEvent): TranscriptMenuPosition | null {
  if (e.defaultPrevented || !(e.target instanceof Element) || e.target.closest("input, textarea, [contenteditable=true]")) return null;
  e.preventDefault();
  const returnTo = e.target.closest<HTMLElement>("button, [tabindex]");
  return { ...pointOf(e), returnTo };
}

interface TranscriptContextMenuProps extends TranscriptMenuPosition {
  isBookmarked: boolean;
  onBookmark: () => void;
  onAddNote: () => void;
  text: string;
  copiedMessage?: string;
  onClose: () => void;
}

export function TranscriptContextMenu({
  isBookmarked, onBookmark, onAddNote, text, copiedMessage, onClose, ...position
}: TranscriptContextMenuProps) {
  const t = useT("overlay");
  const common = useT("chat");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(copiedMessage ?? common("answer.copied"), "success");
    } catch {
      showToast(common("answer.copyFailed"), "error");
    }
  };

  return (
    <ContextMenuAt
      onClose={onClose}
      request={{
        ...position,
        label: t("panels.transcript"),
        items: [
          {
            id: "bookmark",
            icon: isBookmarked ? BookmarkX : Bookmark,
            label: isBookmarked ? t("transcriptMenu.removeBookmark") : t("transcriptMenu.bookmark"),
            help: isBookmarked ? t("transcriptMenu.help.removeBookmark") : t("transcriptMenu.help.bookmark"),
            onSelect: onBookmark,
          },
          { id: "note", icon: MessageSquarePlus, label: t("transcriptMenu.addNote"), onSelect: onAddNote },
          { id: "copy", icon: Copy, label: t("transcriptMenu.copyText"), onSelect: copy },
        ],
      }}
    />
  );
}
