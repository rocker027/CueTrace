import { useEffect } from "react";
import { isImeKey } from "../lib/ime";
import { useAudioPlayerStore } from "@/stores/audioPlayerStore";

const CONTROL = 'input, textarea, select, button, a[href], [contenteditable="true"], [role="slider"], [role="tab"], [role="dialog"], [role="menu"]';

export function useAudioKeyboardShortcuts() {
  const audioElement = useAudioPlayerStore((s) => s.audioElement);

  useEffect(() => {
    if (!audioElement) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.activeElement?.closest(CONTROL)) return;

      const store = useAudioPlayerStore.getState();

      switch (e.key) {
        case " ":
          e.preventDefault(); // prevent scrolling
          store.toggle();
          break;
        case "ArrowLeft":
          e.preventDefault();
          store.seekToTime(store.currentTimeMs - (e.shiftKey ? 15000 : 5000));
          break;
        case "ArrowRight":
          e.preventDefault();
          store.seekToTime(store.currentTimeMs + (e.shiftKey ? 15000 : 5000));
          break;
        case "[":
          e.preventDefault();
          store.cycleSpeed("down");
          break;
        case "]":
          e.preventDefault();
          store.cycleSpeed("up");
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [audioElement]);
}
