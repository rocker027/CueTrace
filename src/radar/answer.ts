// Turns search hits into a radar card's result: either the model's short
// answer checked against its evidence, or a fixed-format answer quoted from
// the best paragraph when no model may or can answer.

import type { RadarAnswerRequest, RadarPassage } from "../lib/types";
import { documentsSignature, type RadarDocument } from "./documents";
import { extractIdentifiers, hasIdentifier, isHard, type Identifier } from "./identifiers";
import type { RadarHit, RadarQuery, SearchResult } from "./search";
import { isYesNoQuestion, polarityOf, statusOf, topicClauses, topicsOf, type Polarity } from "./polarity";
import {
  aboutOther, agreedStatus, clip, detectConflict, hasAll, listEvidence, quoteOf, quotedReading, readings, toEvidence, type RadarEvidence,
} from "./sources";
import { splitSentences } from "./text";

/** "answerable" is what the model may claim; a card never shows it (`cardStatus`). */
export type RadarStatus = "answerable" | "needs_confirmation" | "conflict" | "not_found" | "timeout";
/** What a lookup can end in: never "answerable" or "conflict" in the MVP. */
export type RadarResultStatus = Exclude<RadarStatus, "answerable" | "conflict">;

/**
 * shortcut: the MVP shows neither green ("answerable") nor "conflict": a lookup
 * that checks out stays "needs_confirmation", its source quoted for the user to
 * read, and sources the rules read as saying opposite things are both quoted on
 * an amber card. Review rounds kept finding notes the rules read wrongly as a
 * clear answer (7 rounds) or as a disagreement (rounds 8-10), so the user chose
 * this (2026-12-14, 2026-12-15); revisit once real meeting notes have been tried
 * on the target Mac (A9).
 */
function cardStatus(status: RadarStatus): RadarResultStatus {
  return status === "answerable" || status === "conflict" ? "needs_confirmation" : status;
}

/** Why a result is what it is. The UI words them; `model` text is the model's own. */
export type RadarNote =
  | { code: "noDocuments" }
  | { code: "missingIdentifier"; value: string }
  | { code: "otherVersionCited"; value: string }
  | { code: "unverifiedIdentifier"; value: string }
  | { code: "citationInvalid" }
  | { code: "versionChanged" }
  | { code: "answerUnsupported" }
  | { code: "answerNotChecked" }
  | { code: "notFromModel" }
  | { code: "modelUnavailable"; reason: string }
  | { code: "modelUnreadable" }
  | { code: "model"; text: string };

export interface RadarResult {
  status: RadarResultStatus;
  /** A short answer or quote (one line per side when sources read differently), or null when there is nothing to say. */
  answer: string | null;
  evidence: RadarEvidence[];
  notes: RadarNote[];
  source: "model" | "fixed";
}

export type { RadarAnswerRequest, RadarPassage };
export { detectConflict, polarityOf, type Polarity, type RadarEvidence };

interface ModelAnswer {
  status: Exclude<RadarStatus, "timeout">;
  answer: string;
  citations: string[];
  unconfirmed: string[];
}

const MAX_ANSWER_CHARS = 160;
const MAX_MODEL_NOTES = 3;
const MAX_NOTE_CHARS = 120;

function missingNotes(search: SearchResult): RadarNote[] {
  return search.missing.map((id) => ({ code: "missingIdentifier" as const, value: id.value }));
}

/** The answer without a model: the best paragraph's sentence, quoted. */
export function fixedAnswer(
  query: RadarQuery,
  search: SearchResult,
  docCount: number,
  extraNotes: RadarNote[] = [],
): RadarResult {
  const notes: RadarNote[] = [...extraNotes];
  if (docCount === 0) {
    return { status: "not_found", answer: null, evidence: [], notes: [{ code: "noDocuments" }, ...notes], source: "fixed" };
  }
  if (search.hits.length === 0) {
    return { status: "not_found", answer: null, evidence: [], notes: [...missingNotes(search), ...notes], source: "fixed" };
  }
  notes.push({ code: "notFromModel" }, ...missingNotes(search));
  const conflict = detectConflict(query, search.exactHits);
  if (conflict) {
    return {
      status: "needs_confirmation",
      answer: quoteBothSides(query, conflict),
      evidence: listEvidence(query, search, conflict),
      notes,
      source: "fixed",
    };
  }
  // Never green (`cardStatus`): the card quotes the paragraph about exactly
  // what was asked, with what hangs on it, for the user to read.
  const said = readings(query, search.exactHits);
  const { reading } = quotedReading(said, query.identifiers.filter(isHard));
  const quoted = reading?.hit ?? search.hits[0];
  return {
    status: "needs_confirmation",
    answer: quoteOf(reading?.text ?? quoted.paragraph.text, query),
    evidence: listEvidence(query, search, [quoted]),
    notes,
    source: "fixed",
  };
}

function quoteBothSides(query: RadarQuery, pair: readonly RadarHit[]): string {
  const topics = topicsOf(query.text);
  const other = aboutOther(query.identifiers.filter(isHard));
  const says = (status: Polarity) => (s: string, line: string) => !other(line) && topicClauses(s, topics).some((c) => polarityOf(c) === status);
  return readings(query, pair).map((r) => quoteOf(r.text, query, says(r.status))).join("\n");
}

/** The passages sent to the model, labelled S1, S2, ... in hit order. */
export function buildPassages(hits: readonly RadarHit[]): RadarPassage[] {
  return hits.map((h, i) => ({
    label: `S${i + 1}`,
    docName: h.doc.name,
    heading: h.paragraph.heading,
    version: h.doc.version,
    text: h.paragraph.text,
  }));
}

const MODEL_STATUSES = new Set(["answerable", "needs_confirmation", "conflict", "not_found"]);

/** The model's JSON reply, or null when it isn't one. */
export function parseModelAnswer(raw: string): ModelAnswer | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.status !== "string" || !MODEL_STATUSES.has(obj.status)) return null;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((item): item is string => typeof item === "string") : []);
  return {
    status: obj.status as ModelAnswer["status"],
    answer: typeof obj.answer === "string" ? obj.answer : "",
    citations: strings(obj.citations).map((c) => c.trim().toUpperCase()),
    unconfirmed: strings(obj.unconfirmed),
  };
}

function shortAnswer(text: string): string | null {
  const sentences = splitSentences(text.trim()).slice(0, 2).join("");
  return sentences ? clip(sentences, MAX_ANSWER_CHARS) : null;
}

/** A model answer being checked: what it will say, and why. Local to one check. */
interface Verdict {
  status: RadarStatus;
  answer: string | null;
  /** The answer shown is a source's sentence, not the model's words. */
  quoted: boolean;
  notes: RadarNote[];
  cited: RadarHit[];
}

function downgrade(v: Verdict, note: RadarNote): void {
  v.notes.push(note);
  if (v.status === "answerable" || v.status === "conflict") v.status = "needs_confirmation";
}

/**
 * Show a source's own sentences instead of the model's words; the source
 * counts as cited. `text` is what hangs on it too, when it was read so.
 */
function quote(v: Verdict, hit: RadarHit | undefined, query: RadarQuery, text = hit?.paragraph.text): void {
  v.answer = hit && text ? quoteOf(text, query) : null;
  v.quoted = true;
  if (hit && !v.cited.includes(hit)) v.cited.push(hit);
}

/** The cited hits about exactly what was asked (all of them when nothing exact was asked). */
function aboutAsked(hits: readonly RadarHit[], asked: readonly Identifier[]): RadarHit[] {
  return asked.length ? hits.filter((h) => hasAll(h, asked)) : [...hits];
}

function citedHits(model: ModelAnswer, hits: readonly RadarHit[], notes: RadarNote[]): RadarHit[] {
  const byLabel = new Map(hits.map((h, i) => [`S${i + 1}`, h]));
  const cited: RadarHit[] = [];
  for (const label of model.citations) {
    const hit = byLabel.get(label);
    if (!hit) notes.push({ code: "citationInvalid" });
    else if (!cited.includes(hit)) cited.push(hit);
  }
  return cited;
}

/** "Answerable" needs every exact identifier in its sources, and no other version passed off as the one asked about. */
function checkAnswerable(v: Verdict, query: RadarQuery, search: SearchResult): void {
  const asked = query.identifiers.filter(isHard);
  if (v.cited.length === 0) downgrade(v, { code: "citationInvalid" });
  for (const id of asked) {
    if (!v.cited.some((h) => hasIdentifier(h.paragraph.identifiers, id))) downgrade(v, { code: "missingIdentifier", value: id.value });
  }
  for (const h of v.cited) {
    if (h.otherVersions.length > 0 && !hasAll(h, asked)) {
      downgrade(v, { code: "otherVersionCited", value: h.otherVersions.map((id) => id.value).join(", ") });
    }
  }
  const conflict = detectConflict(query, search.exactHits);
  if (v.status === "answerable" && conflict) {
    v.status = "conflict";
    for (const h of conflict) if (!v.cited.includes(h)) v.cited.push(h);
  }
}

/**
 * A conflict needs two cited sources about exactly what was asked that say
 * opposite things; the sources show it, so the model's words are not shown.
 */
function checkConflict(v: Verdict, query: RadarQuery, search: SearchResult): void {
  const asked = query.identifiers.filter(isHard);
  v.answer = null;
  const pair = detectConflict(query, v.cited) ?? detectConflict(query, search.exactHits);
  if (pair) {
    for (const h of pair) if (!v.cited.includes(h)) v.cited.push(h);
    return;
  }
  const other = v.cited.filter((h) => !hasAll(h, asked)).flatMap((h) => h.otherVersions.map((id) => id.value));
  if (other.length) downgrade(v, { code: "otherVersionCited", value: [...new Set(other)].join(", ") });
  downgrade(v, { code: "answerUnsupported" });
  quote(v, aboutAsked(v.cited, asked)[0], query);
}

/**
 * A status answer ("已驗收", "not yet") must say what every source about
 * exactly what was asked says, clearly. Its words are never shown: green shows
 * the source's sentences, and so does amber. Other answers can't be checked,
 * so they are never green; a yes or no about a state not listed ("回滾了嗎")
 * is quoted from its source too.
 */
function checkClaim(v: Verdict, model: ModelAnswer, query: RadarQuery, search: SearchResult): void {
  if (v.status !== "answerable" && v.status !== "needs_confirmation") return;
  const topics = topicsOf(query.text);
  const asked = query.identifiers.filter(isHard);
  const about = aboutAsked(v.cited, asked);
  if (topics.size === 0) {
    if (v.status === "answerable") downgrade(v, { code: "answerNotChecked" });
    if (isYesNoQuestion(query.text)) quote(v, about[0], query);
    return;
  }
  // With exact identifiers, every hit about them counts, cited, listed or not.
  // Without one, as on the fixed path, nothing says which hits are about the same thing.
  const said = readings(query, asked.length ? search.exactHits : v.cited);
  const { reading, named } = quotedReading(said, asked);
  const backed = agreedStatus(said);
  const claimed = statusOf(model.answer, topics);
  const agrees = asked.length > 0 && named && backed !== null && claimed === backed;
  if (!agrees && (claimed !== null || v.status === "answerable")) downgrade(v, { code: "answerUnsupported" });
  quote(v, reading?.hit ?? about[0], query, reading?.text);
}

/**
 * Sources about exactly what was asked that say opposite things make a
 * conflict whatever the model said, unless a document changed meanwhile.
 */
function checkSourcesDisagree(v: Verdict, query: RadarQuery, search: SearchResult): void {
  if (v.status === "conflict" || v.notes.some((n) => n.code === "versionChanged")) return;
  const pair = detectConflict(query, search.exactHits);
  if (!pair) return;
  v.status = "conflict";
  v.answer = null;
  v.quoted = true;
  for (const h of pair) if (!v.cited.includes(h)) v.cited.push(h);
}

function quoteConflict(v: Verdict, query: RadarQuery, search: SearchResult): void {
  const pair = detectConflict(query, v.cited) ?? detectConflict(query, search.exactHits);
  v.answer = pair ? quoteBothSides(query, pair) : null;
  v.quoted = true;
}

/** "Not found" is not shown when the documents name every exact identifier asked, whatever they say of it. */
function checkNotFound(v: Verdict, query: RadarQuery, search: SearchResult): void {
  if (v.status !== "not_found" || !query.identifiers.some(isHard)) return;
  const said = readings(query, search.exactHits);
  const isEveryIdFound = search.missing.length === 0;
  const named = said[0]?.hit ?? search.exactHits[0]
    ?? (isEveryIdFound ? search.hits.find((h) => h.matched.some(isHard)) : undefined);
  if (!named) return;
  v.status = "needs_confirmation";
  v.notes.push({ code: "answerUnsupported" });
  quote(v, named, query, said[0]?.text);
}

/** An answer may name no exact identifier its sources lack; such words are not shown. */
function checkNamedIdentifiers(v: Verdict, model: ModelAnswer, query: RadarQuery): void {
  if (v.status !== "answerable" && v.status !== "needs_confirmation") return;
  const unbacked = extractIdentifiers(model.answer).filter(isHard)
    .filter((id) => !v.cited.some((h) => hasIdentifier(h.paragraph.identifiers, id)));
  if (unbacked.length === 0) return;
  for (const id of unbacked) downgrade(v, { code: "unverifiedIdentifier", value: id.value });
  quote(v, aboutAsked(v.cited, query.identifiers.filter(isHard))[0], query);
}

function uniqueNotes(notes: readonly RadarNote[]): RadarNote[] {
  const seen = new Set<string>();
  return notes.filter((n) => {
    const key = JSON.stringify(n);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Checks the model's answer against the hits it was given and the documents
 * as they are now. Anything it can't back up makes it "needs confirmation".
 * The model's own words are shown only on amber, and only when they claim
 * nothing its sources contradict.
 */
export function verifyModelAnswer(
  model: ModelAnswer,
  query: RadarQuery,
  search: SearchResult,
  docsNow: readonly RadarDocument[],
): RadarResult {
  const notes: RadarNote[] = [...missingNotes(search)];
  const cited = citedHits(model, search.hits, notes);
  const answer = model.status === "not_found" ? null : shortAnswer(model.answer);
  const v: Verdict = { status: model.status, answer, quoted: false, notes, cited };
  // Green and conflict rest on every document, cited or not: if any was
  // added, removed or edited meanwhile, the answer is never either.
  if (search.documents !== documentsSignature(docsNow)) downgrade(v, { code: "versionChanged" });
  if (v.status === "answerable") checkAnswerable(v, query, search);
  if (v.status === "conflict") checkConflict(v, query, search);
  checkNamedIdentifiers(v, model, query);
  checkClaim(v, model, query, search);
  checkNotFound(v, query, search);
  checkSourcesDisagree(v, query, search);
  if (v.status === "conflict") quoteConflict(v, query, search);
  for (const text of model.unconfirmed.slice(0, MAX_MODEL_NOTES)) {
    if (text.trim()) v.notes.push({ code: "model", text: clip(text, MAX_NOTE_CHARS) });
  }
  return {
    status: cardStatus(v.status),
    answer: v.answer,
    evidence: listEvidence(query, search, v.cited),
    notes: uniqueNotes(v.notes),
    // Where the words shown come from.
    source: v.quoted ? "fixed" : "model",
  };
}

/** A lookup that ran out of time: what search found, and no answer. */
export function timeoutResult(search: SearchResult | null): RadarResult {
  return {
    status: "timeout",
    answer: null,
    evidence: (search?.hits ?? []).map((h) => toEvidence(h, false)),
    notes: [],
    source: "fixed",
  };
}
