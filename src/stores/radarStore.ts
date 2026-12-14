import { create } from "zustand";
import type { RadarResult } from "../radar/answer";
import type { RadarDocument } from "../radar/documents";
import type { RadarRoute } from "../radar/triage";

/** Where a card stands. The last five are a finished lookup's result. */
export type RadarCardState =
  | "candidate"
  | "queued"
  | "checking"
  | "answerable"
  | "needs_confirmation"
  | "conflict"
  | "not_found"
  | "timeout";

export interface RadarCard {
  id: string;
  /** "manual": the user asked for it ("Look up this line"). */
  route: Exclude<RadarRoute, "ignore"> | "manual";
  question: string;
  /** The line it was heard in, for "Go to the line". */
  segmentId: string | null;
  /** When it was said (meeting time, ms). */
  saidAtMs: number;
  /** The name it was addressed with, as heard. */
  addressee: string | null;
  speakerKey: string | null;
  state: RadarCardState;
  /** The lookup in flight; a reply for another id is old and ignored. */
  requestId: string | null;
  result: RadarResult | null;
  /** How long the last lookup took, from start to result. */
  elapsedMs: number | null;
}

export interface RadarSettings {
  /** The user's name and nicknames: a question that names one is looked up. */
  selfNames: string[];
  /** Colleagues' names: a question to one of them is ignored. */
  otherNames: string[];
  /** Let the on-device model write the short answer (else: quotes only). */
  useModel: boolean;
}

export interface RadarDocError {
  path: string;
  error: string;
}

export const DEFAULT_RADAR_SETTINGS: RadarSettings = { selfNames: [], otherNames: [], useModel: true };

/** Cards kept per meeting; the oldest go first. */
export const MAX_RADAR_CARDS = 50;

interface RadarState {
  cards: RadarCard[];
  /** The card the user is reading. New cards never replace it. */
  selectedId: string | null;
  /** Cards the user hasn't opened yet. */
  unread: string[];
  documents: RadarDocument[];
  docErrors: RadarDocError[];
  settings: RadarSettings;
  addCard: (card: RadarCard) => void;
  patchCard: (id: string, patch: Partial<RadarCard>) => void;
  removeCard: (id: string) => void;
  select: (id: string | null) => void;
  setDocuments: (documents: RadarDocument[], errors?: RadarDocError[]) => void;
  setSettings: (settings: RadarSettings) => void;
  /** A new meeting: no cards, no documents. Settings stay. */
  resetMeeting: () => void;
}

export const useRadarStore = create<RadarState>((set) => ({
  cards: [],
  selectedId: null,
  unread: [],
  documents: [],
  docErrors: [],
  settings: DEFAULT_RADAR_SETTINGS,
  addCard: (card) =>
    set((s) => {
      const cards = [card, ...s.cards].slice(0, MAX_RADAR_CARDS);
      const kept = new Set(cards.map((c) => c.id));
      const selectedId = s.selectedId && kept.has(s.selectedId) ? s.selectedId : null;
      return {
        cards,
        // Nothing open yet: the first card is what there is to read.
        selectedId: selectedId ?? card.id,
        unread: selectedId ? [...s.unread.filter((id) => kept.has(id)), card.id] : s.unread.filter((id) => kept.has(id)),
      };
    }),
  patchCard: (id, patch) =>
    set((s) => ({ cards: s.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
  removeCard: (id) =>
    set((s) => ({
      cards: s.cards.filter((c) => c.id !== id),
      selectedId: s.selectedId === id ? null : s.selectedId,
      unread: s.unread.filter((u) => u !== id),
    })),
  select: (id) => set((s) => ({ selectedId: id, unread: id ? s.unread.filter((u) => u !== id) : s.unread })),
  setDocuments: (documents, errors = []) => set({ documents, docErrors: errors }),
  setSettings: (settings) => set({ settings }),
  resetMeeting: () => set({ cards: [], selectedId: null, unread: [], documents: [], docErrors: [] }),
}));
