// What the documents say about a question: each paragraph about exactly what
// was asked, read whole, and what a card quotes and lists from them. Green is
// default deny: a reading counts only when every clause is plainly understood.

import { extractIdentifiers, hasIdentifier, isHard, type Identifier } from "./identifiers";
import type { RadarHit, RadarQuery, SearchResult } from "./search";
import { dissents, polarityOf, saysPlainly, statusOf, takesBack, titleDoubts, topicClauses, topicsOf, type Polarity } from "./polarity";
import { readingOf } from "./scope";
import { hanBigrams, latinWords, splitSentences } from "./text";

export interface RadarEvidence {
  paragraphId: string;
  docId: string;
  docName: string;
  docVersion: string;
  heading: string | null;
  index: number;
  text: string;
  cited: boolean;
  otherVersions: string[];
}

const MAX_QUOTE_CHARS = 120;
/** A quote of several sentences keeps each this short, so a later "but then reverted" is never cut off. */
const MAX_QUOTED_SENTENCES = 3;
const MAX_SENTENCE_CHARS = 80;
/** Paragraphs beyond the best few that a card also lists: those it cites, or that say otherwise. */
const MAX_EXTRA_EVIDENCE = 4;

export function clip(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

export function toEvidence(hit: RadarHit, cited: boolean): RadarEvidence {
  return {
    paragraphId: hit.paragraph.id,
    docId: hit.doc.id,
    docName: hit.doc.name,
    docVersion: hit.doc.version,
    heading: hit.paragraph.heading,
    index: hit.paragraph.index,
    text: hit.paragraph.text,
    cited,
    otherVersions: hit.otherVersions.map((id) => id.value),
  };
}

export function hasAll(hit: RadarHit, ids: readonly Identifier[]): boolean {
  return ids.every((id) => hasIdentifier(hit.paragraph.identifiers, id));
}

/** A line naming exact identifiers, none of them the ones asked about, is about something else. */
export function aboutOther(asked: readonly Identifier[]): (line: string) => boolean {
  return (line) => {
    if (asked.length === 0) return false;
    const named = extractIdentifiers(line).filter(isHard);
    return named.length > 0 && !asked.some((id) => hasIdentifier(named, id));
  };
}

/**
 * What a clause may name without saying anything new: its exact identifiers
 * and the question's own words ("UED" in "UED 1.7.4 已上線" for "UED 1.7.4
 * 上線了嗎"), lower case. A loose code such as "REOPENED" or "NG" is a word,
 * not a name: it stays for the reader to account for.
 */
function namesFor(query: RadarQuery): (clause: string) => string[] {
  const asked = [...latinWords(query.text), ...hanBigrams(query.text)];
  return (clause) => [...extractIdentifiers(clause).filter(isHard).map((id) => id.value.toLowerCase()), ...asked];
}

function withoutListMarks(sentence: string): string {
  return sentence.replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/u, "").replace(/^\||\|$/gu, "").trim();
}

function joinSentences(sentences: readonly string[]): string {
  return sentences.reduce((joined, s) => (joined === "" ? s : `${joined}${/[\p{Script=Han}。！？；：，」』）]$/u.test(joined) ? "" : " "}${s}`), "");
}

/**
 * Whether `text` says anything about the asked state: a clause about it (not
 * one on a line about another id), or anywhere a rollback or a no.
 */
function speaksTo(text: string, topics: ReturnType<typeof topicsOf>, other: (line: string) => boolean): boolean {
  if (topics.size === 0) return false;
  return topicClauses(text, topics, other).length > 0 || takesBack(text) || dissents(text);
}

/** A sentence a card quotes: one that speaks to the asked state, or that the reader can't account for. */
function worthQuoting(sentence: string, query: RadarQuery, other: (line: string) => boolean): boolean {
  const topics = topicsOf(query.text);
  return speaksTo(sentence, topics, other) || (topics.size > 0 && !saysPlainly(sentence, namesFor(query)));
}

/**
 * What a card quotes from `text`: the sentence with most of the question's
 * identifiers and the sentences that speak to the state asked about, in order;
 * the last ones when there are many ("abc123 已驗收。後續回滾，重新待驗。").
 * With `keeps` (one side of a two-sided quote), lines about another id are left
 * out as the rules leave them out, a sentence `keeps` accepts on its own line is
 * added when none is picked, and only when no picked sentence keeps it after
 * clipping is the last one that does shown by its end, or whole.
 */
export function quoteOf(text: string, query: RadarQuery, keeps?: (sentence: string, line: string) => boolean): string {
  const units = text.split("\n").flatMap((line) => splitSentences(line).map((s) => ({ s, line })));
  const sentences = units.map((u) => u.s);
  if (sentences.length === 0) return clip(text, MAX_QUOTE_CHARS);
  const other = aboutOther(query.identifiers.filter(isHard));
  const speaks = (s: string) => worthQuoting(s, query, other);
  const usable = (i: number) => keeps === undefined || !other(units[i].line);
  const keepsAt = (i: number, s = sentences[i]) => keeps !== undefined && keeps(s, units[i].line);
  const ownAt = (i: number, s = sentences[i]) => keepsAt(i, s) && !other(s);
  const wants = sentences.some((_, i) => ownAt(i)) ? ownAt : keepsAt;
  const score = (s: string) => {
    const ids = extractIdentifiers(s);
    return query.identifiers.filter((id) => hasIdentifier(ids, id)).length * 10 + (speaks(s) ? 2 : 0) + (polarityOf(s) ? 1 : 0);
  };
  let best = 0;
  sentences.forEach((s, i) => {
    if (score(s) > score(sentences[best])) best = i;
  });
  const speaking = sentences.map((s, i) => (speaks(s) && i !== best && usable(i) ? i : -1)).filter((i) => i >= 0);
  let picked = [best, ...speaking.slice(-(MAX_QUOTED_SENTENCES - 1))];
  if (keeps && !picked.some((i) => wants(i))) {
    const kept = sentences.map((_, i) => (wants(i) ? i : -1)).filter((i) => i >= 0).pop();
    if (kept !== undefined) picked = [best, kept, ...speaking.filter((i) => i !== kept).slice(-(MAX_QUOTED_SENTENCES - 1))];
  }
  picked = [...new Set(picked)].sort((a, b) => a - b);
  const max = picked.length === 1 ? MAX_QUOTE_CHARS : MAX_SENTENCE_CHARS;
  const heads = picked.map((i) => clip(withoutListMarks(sentences[i]), max));
  if (!keeps || heads.some((h, k) => wants(picked[k], h))) return joinSentences(heads);
  const last = [...picked].reverse().find((i) => wants(i));
  return joinSentences(picked.map((i, k) => (i === last ? clipKeeping(withoutListMarks(sentences[i]), max, (s) => wants(i, s) && !other(s)) : heads[k])));
}

function clipKeeping(sentence: string, max: number, keeps: (sentence: string) => boolean): string {
  const head = clip(sentence, max);
  if (keeps(head)) return head;
  const tail = `…${Array.from(sentence.trim()).slice(-(max - 1)).join("")}`;
  return keeps(tail) ? tail : sentence.trim();
}

/** What one paragraph about exactly what was asked, with what hangs on it, says about the state asked about. */
export interface Reading {
  hit: RadarHit;
  /** The paragraph and what hangs on it (`readingOf`), titles aside: what a card quotes from. */
  text: string;
  status: Polarity;
  /** Every clause is made of words the reader knows: only then may it make a card green. */
  plain: boolean;
}

/**
 * The hits with every exact identifier asked that speak to the state asked
 * about, each read whole with what hangs on it (`readingOf`): "abc123
 * 已驗收。後續回滾，重新待驗" says no one thing, and "abc123 已回滾" or
 * "abc123 被退回" unsays the rest, as does a title over it ("## 已回滾"). A
 * hit that names them all but says no state counts too, as unknown, when the
 * reader can't account for its words ("abc123 blorf"): it may say otherwise.
 */
export function readings(query: RadarQuery, hits: readonly RadarHit[]): Reading[] {
  const topics = topicsOf(query.text);
  const asked = query.identifiers.filter(isHard);
  const other = aboutOther(asked);
  const names = namesFor(query);
  return hits.filter((h) => hasAll(h, asked)).flatMap((hit): Reading[] => {
    const { text, titles } = readingOf(hit);
    const isDoubted = titles.some(titleDoubts);
    const plain = !isDoubted && saysPlainly(text, names);
    if (speaksTo(text, topics, other)) return [{ hit, text, status: isDoubted ? null : statusOf(text, topics, other), plain }];
    return topics.size > 0 && asked.length > 0 && !plain ? [{ hit, text, status: null, plain }] : [];
  });
}

/**
 * The reading a card quotes: one whose own text names an asked identifier
 * when there is one. A heading alone ("## UED 1.7.4" over "登入修正 已上線")
 * does not answer for the whole version.
 */
export function quotedReading(said: readonly Reading[], asked: readonly Identifier[]): { reading?: Reading; named: boolean } {
  const named = said.find((r) => {
    const own = extractIdentifiers(r.hit.paragraph.text);
    return asked.some((id) => hasIdentifier(own, id));
  });
  return { reading: named ?? said[0], named: named !== undefined };
}

/** The hits a card lists: the best few, then any it cites or that say otherwise beyond them. */
export function listEvidence(query: RadarQuery, search: SearchResult, cited: readonly RadarHit[]): RadarEvidence[] {
  const said = readings(query, search.exactHits);
  const dissent = said.filter((r) => r.status === null || !r.plain || r.status !== said[0].status).map((r) => r.hit);
  const extra = [...new Set([...cited, ...dissent])].filter((h) => !search.hits.includes(h)).slice(0, MAX_EXTRA_EVIDENCE);
  const citedHits = new Set(cited);
  return [...search.hits, ...extra].map((h) => toEvidence(h, citedHits.has(h)));
}

/**
 * The one thing every reading says; unknown when any says nothing clear, has
 * words the reader can't account for, or they differ.
 */
export function agreedStatus(said: readonly Reading[]): Polarity {
  if (said.some((r) => !r.plain)) return null;
  const statuses = new Set(said.map((r) => r.status));
  return statuses.size === 1 ? [...statuses][0] : null;
}

/**
 * Two paragraphs about exactly what was asked that say opposite things about
 * the state asked about ("abc123 已驗收" here, "abc123 未驗收" there).
 */
export function detectConflict(query: RadarQuery, hits: readonly RadarHit[]): [RadarHit, RadarHit] | null {
  if (!query.identifiers.some(isHard)) return null;
  const said = readings(query, hits);
  const positive = said.find((r) => r.status === "positive");
  const negative = said.find((r) => r.status === "negative");
  return positive && negative ? [positive.hit, negative.hit] : null;
}
