// The radar of the meeting window: one engine for the window's whole life, fed by
// the transcript, reset when the meeting changes. The meeting view remounts (Settings
// replaces it for a while), so nothing here may live in a component.

import { load, type Store } from "@tauri-apps/plugin-store";
import { radarAnswer, radarCancel } from "../lib/ipc";
import { sendableIds } from "../lib/transcriptSelection";
import { REVEAL_PANEL_EVENT } from "../live-notes/jump";
import type { SpeakerIdentity, TranscriptSegment } from "../lib/types";
import { useMeetingStore } from "../stores/meetingStore";
import { DEFAULT_RADAR_SETTINGS, useRadarStore, type RadarSettings } from "../stores/radarStore";
import { useSpeakerStore } from "../stores/speakerStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { RadarEngine, type RadarDeps } from "./engine";
import { normalizeText } from "./text";

const SETTINGS_FILE = "radar.json";
const SETTINGS_KEY = "settings";
/** Lines read again on each transcript change: a final line can still grow for a while. */
const TAIL_LINES = 12;
export const MAX_NAMES = 20;
export const MAX_NAME_CHARS = 40;
/** The backend reads this much of a question; a long pick keeps its end, where the question usually is. */
export const MAX_LOOKUP_CHARS = 400;

/**
 * Names of the people in this meeting the user has named, so a question to one of
 * them is not taken for one to the user. Placeholders ("Them", "Speaker 2") are not names.
 */
export function namedPeople(speakers: Record<string, SpeakerIdentity>, selfNames: readonly string[]): string[] {
  const self = new Set(selfNames.map(normalizeText));
  const out: string[] = [];
  for (const s of Object.values(speakers)) {
    if (s.id === "you" || !(s.typed || s.live_match || s.person_id)) continue;
    const name = s.display_name.trim();
    if (name && !self.has(normalizeText(name)) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** A name list as typed: commas, 、 or new lines between names; blanks and repeats dropped. */
export function parseNames(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,，、;；\n]/u)) {
    const name = part.trim().slice(0, MAX_NAME_CHARS);
    if (name && !out.some((n) => normalizeText(n) === normalizeText(name))) out.push(name);
  }
  return out.slice(0, MAX_NAMES);
}

/** Saved settings, whatever their shape, as valid settings. */
export function sanitizeSettings(saved: unknown): RadarSettings {
  if (!saved || typeof saved !== "object") return DEFAULT_RADAR_SETTINGS;
  const o = saved as Record<string, unknown>;
  const names = (v: unknown) => (Array.isArray(v) ? parseNames(v.filter((n) => typeof n === "string").join("\n")) : []);
  return {
    selfNames: names(o.selfNames),
    otherNames: names(o.otherNames),
    useModel: typeof o.useModel === "boolean" ? o.useModel : DEFAULT_RADAR_SETTINGS.useModel,
  };
}

/** Hands the last lines to the engine; it skips what it has already read. */
export function feedSegments(engine: Pick<RadarEngine, "onLine">, segments: readonly TranscriptSegment[]): void {
  for (const s of segments.slice(-TAIL_LINES)) {
    if (!s.is_final || s.pending_text !== undefined || s.hidden) continue;
    engine.onLine({
      id: s.id,
      text: s.text,
      speaker: s.speaker,
      timestamp_ms: s.timestamp_ms,
      is_final: true,
      speakerKey: s.speaker_tag ?? null,
    });
  }
}

/**
 * A meeting ended or another one began: what the radar holds belongs to the last one.
 * Documents added before the first meeting of the window are kept for it.
 */
export function leftMeeting(previous: string, current: string): boolean {
  return previous !== "" && previous !== current;
}

function realDeps(): RadarDeps {
  return {
    answer: (request) => radarAnswer(request),
    cancel: (requestId) => {
      radarCancel(requestId).catch(() => {});
    },
    knownNames: () => namedPeople(useSpeakerStore.getState().speakers, useRadarStore.getState().settings.selfNames),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}

let engine: RadarEngine | null = null;
let stopFeed: (() => void) | null = null;
let settingsStore: Promise<Store> | null = null;

/** The window's radar, or null where it does not run (the launcher's demo, other windows). */
export function radarEngine(): RadarEngine | null {
  return engine;
}

function store(): Promise<Store> {
  settingsStore ??= load(SETTINGS_FILE, { autoSave: true, defaults: {} });
  return settingsStore;
}

async function loadSettings(): Promise<void> {
  try {
    const saved = await (await store()).get<unknown>(SETTINGS_KEY);
    useRadarStore.getState().setSettings(sanitizeSettings(saved));
  } catch (err) {
    console.warn("[radar] settings could not be read; using the defaults:", err);
  }
}

/** Keeps the settings for the next meeting. Reading the names is local; they are never sent anywhere. */
export async function saveRadarSettings(settings: RadarSettings): Promise<void> {
  const clean = sanitizeSettings(settings);
  useRadarStore.getState().setSettings(clean);
  try {
    await (await store()).set(SETTINGS_KEY, clean);
  } catch (err) {
    console.warn("[radar] settings could not be saved:", err);
  }
}

/**
 * Starts the radar of this window once; later calls do nothing. `deps` replaces the
 * real backend (tests).
 */
export function startRadarFeed(deps: RadarDeps = realDeps()): RadarEngine {
  if (engine && stopFeed) return engine;
  const running = new RadarEngine(deps);
  engine = running;
  let meeting = useMeetingStore.getState().activeMeeting?.id ?? "";
  const unMeeting = useMeetingStore.subscribe((s) => {
    const now = s.activeMeeting?.id ?? "";
    if (now === meeting) return;
    const left = leftMeeting(meeting, now);
    meeting = now;
    if (left) running.reset();
  });
  // Between meetings the last one's lines are still on screen for a while: they are not read again.
  const unTranscript = useTranscriptStore.subscribe((s, prev) => {
    if (meeting && s.segments !== prev.segments) feedSegments(running, s.segments);
  });
  if (meeting) feedSegments(running, useTranscriptStore.getState().segments);
  stopFeed = () => {
    unMeeting();
    unTranscript();
  };
  void loadSettings();
  return running;
}

/**
 * "Look up" on the picked transcript lines: one card of the user's own, looked up at
 * once and shown in the radar panel. False when there is nothing to look up.
 */
export function lookUpSelection(): boolean {
  const running = engine;
  if (!running) return false;
  const transcript = useTranscriptStore.getState();
  const ids = new Set(sendableIds(transcript.segments, transcript.selectedSegmentIds));
  const lines = transcript.segments.filter((s) => ids.has(s.id));
  const text = lines.map((s) => s.text.trim()).join(" ").trim().slice(-MAX_LOOKUP_CHARS);
  const last = lines[lines.length - 1];
  if (!text || !last) return false;
  running.lookUp(text, last.id, last.timestamp_ms);
  transcript.clearSelection();
  window.dispatchEvent(new CustomEvent(REVEAL_PANEL_EVENT, { detail: { panel: "radar" } }));
  return true;
}

/** Tests: forget the window's radar. */
export function stopRadarFeedForTests(): void {
  stopFeed?.();
  stopFeed = null;
  engine?.reset();
  engine = null;
  settingsStore = null;
}
