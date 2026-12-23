import { useEffect, useState } from "react";
import { onAudioLevel } from "../lib/events";
import type { AudioLevelEvent } from "../lib/types";

interface AudioLevelState {
  micLevel: number;
  systemLevel: number;
  roomLevel: number;
  micPeak: number;
  systemPeak: number;
  roomPeak: number;
}

const SILENCE: AudioLevelState = {
  micLevel: 0,
  systemLevel: 0,
  roomLevel: 0,
  micPeak: 0,
  systemPeak: 0,
  roomPeak: 0,
};

const CHANNELS = {
  Mic: ["micLevel", "micPeak"],
  System: ["systemLevel", "systemPeak"],
  Room: ["roomLevel", "roomPeak"],
} as const;

function smoothLevel(previous: AudioLevelState, event: AudioLevelEvent): AudioLevelState {
  if (event.source === "SystemReference") return previous;
  const [level, peak] = CHANNELS[event.source];
  const nextLevel = previous[level] * 0.7 + event.level * 0.3;
  const nextPeak = event.peak > previous[peak] ? event.peak : previous[peak] * 0.95;
  if (previous[level] === nextLevel && previous[peak] === nextPeak) return previous;
  return { ...previous, [level]: nextLevel, [peak]: nextPeak };
}

function useLevels<T>(enabled: boolean, select: (state: AudioLevelState) => T): T {
  const [value, setValue] = useState(() => select(SILENCE));

  useEffect(() => {
    if (!enabled) {
      setValue(select(SILENCE));
      return;
    }
    let mounted = true;
    let levels = SILENCE;
    let last = select(levels);
    let unlisten: (() => void) | undefined;
    onAudioLevel((event) => {
      if (!mounted) return;
      levels = smoothLevel(levels, event);
      const next = select(levels);
      if (Object.is(last, next)) return;
      last = next;
      setValue(next);
    }).then((stop) => {
      if (mounted) unlisten = stop;
      else stop();
    }).catch((error) => console.warn("[audio] Level meter unavailable", error));

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [enabled, select]);

  return value;
}

const allLevels = (levels: AudioLevelState) => levels;
export function useAudioLevel(): AudioLevelState {
  return useLevels(true, allLevels);
}

const activity = ({ micLevel, systemLevel, roomLevel }: AudioLevelState) =>
  (micLevel > 0.02 ? 1 : 0) | (systemLevel > 0.02 ? 2 : 0) | (roomLevel > 0.02 ? 4 : 0);

export function useAudioActivity(enabled: boolean) {
  const active = useLevels(enabled, activity);
  return { micActive: !!(active & 1), systemActive: !!(active & 2), roomActive: !!(active & 4) };
}
