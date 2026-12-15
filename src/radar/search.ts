// Finds the paragraphs of this meeting's documents that bear on a question.
// Exact identifiers count most; a paragraph about another version of the same
// kind ("def456" when "abc123" was asked) is pushed down and marked.

import { documentsSignature, type RadarDocument, type RadarParagraph } from "./documents";
import { extractIdentifiers, hasIdentifier, isHard, type Identifier } from "./identifiers";
import { hanBigrams, hanChars, latinWords } from "./text";

export interface RadarQuery {
  text: string;
  identifiers: Identifier[];
  bigrams: Set<string>;
  chars: Set<string>;
  words: Set<string>;
}

export interface RadarHit {
  doc: RadarDocument;
  paragraph: RadarParagraph;
  score: number;
  /** The question's identifiers this paragraph contains. */
  matched: Identifier[];
  /** Same-kind hard identifiers here that the question did not ask about. */
  otherVersions: Identifier[];
}

export interface SearchResult {
  /** The best hits, at most the limit: what the model sees and the card lists. */
  hits: RadarHit[];
  /**
   * Every hit with all of the question's hard identifiers, best first, with no
   * limit: what decides green and conflict. Empty when none were asked.
   */
  exactHits: RadarHit[];
  /** Hard identifiers of the question that no paragraph contains. */
  missing: Identifier[];
  /** `documentsSignature` of the documents searched: a later answer checks they are still the same. */
  documents: string;
}

const HARD_WEIGHT = 10;
const CODE_WEIGHT = 3;
const BIGRAM_WEIGHT = 1;
const CHAR_WEIGHT = 0.3;
const WORD_WEIGHT = 1.5;
/** A paragraph only about another version keeps this much of its score. */
const OTHER_VERSION_FACTOR = 0.3;
/** Without an identifier match, this much topic overlap is needed to count. */
const MIN_TOPIC_SCORE = 2;
export const DEFAULT_HIT_LIMIT = 4;

export function buildQuery(text: string): RadarQuery {
  return {
    text,
    identifiers: extractIdentifiers(text),
    bigrams: hanBigrams(text),
    chars: hanChars(text),
    words: latinWords(text),
  };
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const token of a) if (b.has(token)) n++;
  return n;
}

function scoreParagraph(query: RadarQuery, p: RadarParagraph): Omit<RadarHit, "doc" | "paragraph"> {
  const matched = query.identifiers.filter((id) => hasIdentifier(p.identifiers, id));
  const askedHard = query.identifiers.filter(isHard);
  const otherVersions = p.identifiers.filter(
    (id) => isHard(id) && askedHard.some((a) => a.kind === id.kind) && !hasIdentifier(askedHard, id)
  );
  const idScore = matched.reduce((s, id) => s + (isHard(id) ? HARD_WEIGHT : CODE_WEIGHT), 0);
  const topic = overlap(query.bigrams, p.bigrams) * BIGRAM_WEIGHT
    + overlap(query.chars, p.chars) * CHAR_WEIGHT
    + overlap(query.words, p.words) * WORD_WEIGHT;
  if (idScore === 0 && topic < MIN_TOPIC_SCORE) return { score: 0, matched, otherVersions };
  let score = idScore + topic;
  const matchedHard = matched.some(isHard);
  if (!matchedHard && otherVersions.length > 0) score *= OTHER_VERSION_FACTOR;
  return { score, matched, otherVersions };
}

/** The best paragraphs for `question` across `docs`, best first. */
export function searchDocuments(
  docs: readonly RadarDocument[],
  question: string | RadarQuery,
  limit = DEFAULT_HIT_LIMIT,
): SearchResult {
  const query = typeof question === "string" ? buildQuery(question) : question;
  const hits: RadarHit[] = [];
  for (const doc of docs) {
    for (const paragraph of doc.paragraphs) {
      const scored = scoreParagraph(query, paragraph);
      if (scored.score > 0) hits.push({ doc, paragraph, ...scored });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.paragraph.index - b.paragraph.index);
  const missing = query.identifiers.filter(
    (id) => isHard(id) && !docs.some((d) => d.paragraphs.some((p) => hasIdentifier(p.identifiers, id)))
  );
  const askedHard = query.identifiers.filter(isHard);
  const exactHits = askedHard.length
    ? hits.filter((h) => askedHard.every((id) => hasIdentifier(h.paragraph.identifiers, id)))
    : [];
  return { hits: withEveryAskedId(hits, askedHard, limit), exactHits, missing, documents: documentsSignature(docs) };
}

/** The best `limit` hits, with the best paragraph naming each asked exact identifier in place of a hit naming none. */
function withEveryAskedId(hits: readonly RadarHit[], askedHard: readonly Identifier[], limit: number): RadarHit[] {
  const best = hits.slice(0, limit);
  for (const id of askedHard) {
    if (best.some((h) => hasIdentifier(h.paragraph.identifiers, id))) continue;
    const named = hits.find((h) => hasIdentifier(h.paragraph.identifiers, id));
    const slot = best.map((h) => h.matched.some(isHard)).lastIndexOf(false);
    if (named && slot >= 0) best[slot] = named;
  }
  return best.sort((a, b) => b.score - a.score || a.paragraph.index - b.paragraph.index);
}
