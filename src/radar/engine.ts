// The Q&A radar's running side: turns finished transcript lines into cards,
// looks them up with at most two lookups at a time, and makes sure a reply
// only ever lands on the card and request it belongs to.

import { useRadarStore, type RadarCard } from "../stores/radarStore";
import {
  buildPassages, fixedAnswer, parseModelAnswer, timeoutResult, verifyModelAnswer,
  type RadarAnswerRequest, type RadarNote, type RadarResult,
} from "./answer";
import { documentsSignature } from "./documents";
import { buildQuery, searchDocuments, type SearchResult } from "./search";
import { sentenceKey, splitSentences } from "./text";
import { triageSentence, type Triage } from "./triage";

export const MAX_CONCURRENT_LOOKUPS = 2;
/** A lookup without a result by then shows "timed out" and never guesses. */
export const LOOKUP_TIMEOUT_MS = 8_000;
/** The same question again within this window is not looked up again. */
export const REPEAT_WINDOW_MS = 60_000;
/** Lines said just before a question that go along as context. */
const CONTEXT_LINES = 2;

export interface RadarLine {
  id: string;
  text: string;
  speaker: string;
  timestamp_ms: number;
  is_final: boolean;
  speakerKey?: string | null;
}

export interface RadarDeps {
  /** The on-device model's raw reply. Rejects when no such model may answer. */
  answer: (request: RadarAnswerRequest) => Promise<string>;
  cancel: (requestId: string) => void;
  /** Names of the people in this meeting the user has named (not the user). */
  knownNames: () => string[];
  now: () => number;
  newId: () => string;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

const isOtherParty = (speaker: string) => speaker === "Them" || speaker === "Interviewer";

interface Running {
  cardId: string;
  startedAt: number;
  timer: unknown;
  search: SearchResult | null;
}

function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return "unknown";
}

export class RadarEngine {
  private readonly deps: RadarDeps;
  /** Text of each final line when it was last read. */
  private readonly seenText = new Map<string, string>();
  /** `<line id>|<sentence key>` → the card made from it (or "" when none). */
  private readonly handled = new Map<string, string>();
  /** Question key (the question without who it was put to) → when it was last looked up on its own. */
  private readonly lastAuto = new Map<string, number>();
  /** Question key → when it last became a candidate card. */
  private readonly lastHint = new Map<string, number>();
  private readonly running = new Map<string, Running>();
  private queue: string[] = [];
  /** The last lines said, newest last (a growing line keeps its place). */
  private recentLines: { id: string; text: string }[] = [];
  /** Card id → the lines said just before its question. */
  private readonly contexts = new Map<string, string[]>();

  constructor(deps: RadarDeps) {
    this.deps = deps;
  }

  /** A transcript line, as it is now. Only finished lines of the other party count. */
  onLine(line: RadarLine): void {
    if (!line.is_final || this.seenText.get(line.id) === line.text) return;
    this.seenText.set(line.id, line.text);
    if (isOtherParty(line.speaker)) {
      for (const sentence of splitSentences(line.text)) this.onSentence(line, sentence);
    }
    this.recentLines = [...this.recentLines.filter((l) => l.id !== line.id), { id: line.id, text: line.text }].slice(-CONTEXT_LINES - 1);
  }

  private onSentence(line: RadarLine, sentence: string): void {
    const key = sentenceKey(sentence);
    if (!key) return;
    const handledKey = `${line.id}|${key}`;
    if (this.handled.has(handledKey)) return;
    // The line grew and this sentence is a longer take of one already read.
    const earlier = [...this.handled.keys()].find((k) => {
      const [id, old] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
      return id === line.id && old !== key && key.startsWith(old);
    });
    const triage = triageSentence(sentence, this.triageConfig());
    const earlierCard = earlier ? this.handled.get(earlier) : undefined;
    if (earlier) this.handled.delete(earlier);
    // The card of the shorter take was skipped (or dropped off the list): the longer take stays skipped.
    if (earlierCard && !this.card(earlierCard)) {
      this.handled.set(handledKey, earlierCard);
      return;
    }
    if (!triage || triage.route === "ignore") {
      // A card's sentence that grew past what triage reads stays that card.
      this.handled.set(handledKey, earlierCard ?? "");
      return;
    }
    const card = earlierCard ? this.card(earlierCard) : undefined;
    const questionKey = sentenceKey(triage.question) || key;
    if (card && card.route !== "manual") {
      this.handled.set(handledKey, card.id);
      this.revise(card, triage, questionKey);
      return;
    }
    const now = this.deps.now();
    // "Rocker, is 1.7.3 out?" and "So Rocker, is 1.7.3 out?" are one question.
    const seen = triage.route === "auto" ? this.lastAuto.get(questionKey) : this.lastHint.get(questionKey);
    if (seen !== undefined && now - seen < REPEAT_WINDOW_MS) {
      this.handled.set(handledKey, "");
      return;
    }
    const id = this.addCard(triage, line);
    this.handled.set(handledKey, id);
    if (triage.route === "auto") {
      this.lastAuto.set(questionKey, now);
      this.start(id);
    } else {
      this.lastHint.set(questionKey, now);
    }
  }

  /**
   * A card's question grew. A card that is or was looked up starts over with the
   * new question, so no answer to the shorter one stays under it.
   */
  private revise(card: RadarCard, triage: Triage, questionKey: string): void {
    const promoted = card.route === "hint" && triage.route === "auto";
    useRadarStore.getState().patchCard(card.id, {
      question: triage.question,
      route: promoted ? "auto" : card.route,
      addressee: triage.addressee?.name ?? card.addressee,
    });
    if (triage.route === "auto") this.lastAuto.set(questionKey, this.deps.now());
    if (triage.route === "auto" || card.state !== "candidate") this.requery(card.id);
  }

  private triageConfig() {
    const { selfNames, otherNames } = useRadarStore.getState().settings;
    return { selfNames, otherNames: [...otherNames, ...this.deps.knownNames()] };
  }

  private contextBefore(lineId: string | null): string[] {
    return this.recentLines.filter((l) => l.id !== lineId).slice(-CONTEXT_LINES).map((l) => l.text);
  }

  private addCard(triage: Triage, line: RadarLine): string {
    const id = this.deps.newId();
    this.contexts.set(id, this.contextBefore(line.id));
    useRadarStore.getState().addCard({
      id,
      route: triage.route === "auto" ? "auto" : "hint",
      question: triage.question,
      segmentId: line.id,
      saidAtMs: line.timestamp_ms,
      addressee: triage.addressee?.name ?? null,
      speakerKey: line.speakerKey ?? null,
      state: "candidate",
      requestId: null,
      result: null,
      elapsedMs: null,
    });
    return id;
  }

  /** "Look up this line": a card of the user's own, looked up at once. */
  lookUp(text: string, segmentId: string | null, saidAtMs: number): string | null {
    const sentence = text.trim();
    if (!sentence) return null;
    const triage = triageSentence(sentence, this.triageConfig());
    const id = this.deps.newId();
    this.contexts.set(id, this.contextBefore(segmentId));
    useRadarStore.getState().addCard({
      id,
      route: "manual",
      question: triage?.addressee?.kind === "self" ? triage.question : sentence,
      segmentId,
      saidAtMs,
      addressee: triage?.addressee?.kind === "self" ? triage.addressee.name : null,
      speakerKey: null,
      state: "candidate",
      requestId: null,
      result: null,
      elapsedMs: null,
    });
    useRadarStore.getState().select(id);
    this.start(id);
    return id;
  }

  /** Look the card up again: its earlier lookup is stopped and its reply ignored. */
  requery(cardId: string): void {
    this.stopCard(cardId);
    this.start(cardId);
  }

  /** Skip the card: its lookup stops and it leaves the list. */
  dismiss(cardId: string): void {
    this.stopCard(cardId);
    this.contexts.delete(cardId);
    useRadarStore.getState().removeCard(cardId);
    this.pump();
  }

  /** A new meeting: every lookup stops and nothing of the last one remains. */
  reset(): void {
    for (const [requestId, run] of this.running) {
      this.deps.clearTimer(run.timer);
      this.deps.cancel(requestId);
    }
    this.running.clear();
    this.queue = [];
    this.seenText.clear();
    this.handled.clear();
    this.lastAuto.clear();
    this.lastHint.clear();
    this.recentLines = [];
    this.contexts.clear();
    useRadarStore.getState().resetMeeting();
  }

  /** Lookups in flight (for tests and the panel). */
  activeCount(): number {
    return this.running.size;
  }

  private card(id: string): RadarCard | undefined {
    return useRadarStore.getState().cards.find((c) => c.id === id);
  }

  private stopCard(cardId: string): void {
    this.queue = this.queue.filter((id) => id !== cardId);
    const card = this.card(cardId);
    if (!card?.requestId) return;
    const run = this.running.get(card.requestId);
    if (!run) return;
    this.running.delete(card.requestId);
    this.deps.clearTimer(run.timer);
    this.deps.cancel(card.requestId);
  }

  private start(cardId: string): void {
    if (!this.card(cardId)) return;
    if (this.running.size >= MAX_CONCURRENT_LOOKUPS) {
      if (!this.queue.includes(cardId)) this.queue.push(cardId);
      // An answer to what the card asked before must not show while it waits.
      useRadarStore.getState().patchCard(cardId, { state: "queued", requestId: null, result: null, elapsedMs: null });
      return;
    }
    this.run(cardId);
  }

  private pump(): void {
    while (this.running.size < MAX_CONCURRENT_LOOKUPS && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (this.card(next)?.state === "queued") this.run(next);
    }
  }

  private run(cardId: string): void {
    const card = this.card(cardId)!;
    const requestId = this.deps.newId();
    const timer = this.deps.setTimer(() => this.onTimeout(requestId), LOOKUP_TIMEOUT_MS);
    const run: Running = { cardId, startedAt: this.deps.now(), timer, search: null };
    this.running.set(requestId, run);
    useRadarStore.getState().patchCard(cardId, { state: "checking", requestId, result: null, elapsedMs: null });

    const { documents, settings } = useRadarStore.getState();
    const query = buildQuery(card.question);
    const search = searchDocuments(documents, query);
    run.search = search;
    if (!settings.useModel || search.hits.length === 0) {
      this.finish(requestId, fixedAnswer(query, search, documents.length));
      return;
    }
    const request: RadarAnswerRequest = {
      requestId,
      question: card.question,
      context: this.contexts.get(cardId) ?? [],
      passages: buildPassages(search.hits),
    };
    // Without a usable reply, the documents are quoted as they are now: one
    // added or edited meanwhile is looked up again, never read stale.
    const fallback = (note: RadarNote) => {
      const docsNow = useRadarStore.getState().documents;
      const searchNow = search.documents === documentsSignature(docsNow) ? search : searchDocuments(docsNow, query);
      this.finish(requestId, fixedAnswer(query, searchNow, docsNow.length, [note]));
    };
    this.deps.answer(request).then(
      (raw) => {
        const parsed = parseModelAnswer(raw);
        if (!parsed) return fallback({ code: "modelUnreadable" });
        this.finish(requestId, verifyModelAnswer(parsed, query, search, useRadarStore.getState().documents));
      },
      (err) => fallback({ code: "modelUnavailable", reason: errorText(err) }),
    );
  }

  private finish(requestId: string, result: RadarResult): void {
    const run = this.running.get(requestId);
    // Timed out, looked up again or skipped meanwhile: this reply is old.
    if (!run) return;
    this.running.delete(requestId);
    this.deps.clearTimer(run.timer);
    const card = this.card(run.cardId);
    if (card?.requestId === requestId) {
      useRadarStore.getState().patchCard(run.cardId, {
        state: result.status,
        result,
        elapsedMs: this.deps.now() - run.startedAt,
      });
    }
    this.pump();
  }

  private onTimeout(requestId: string): void {
    const run = this.running.get(requestId);
    if (!run) return;
    this.running.delete(requestId);
    this.deps.cancel(requestId);
    useRadarStore.getState().patchCard(run.cardId, {
      state: "timeout",
      result: timeoutResult(run.search),
      elapsedMs: this.deps.now() - run.startedAt,
    });
    this.pump();
  }
}
