// Text helpers shared by the Q&A radar: normalising, sentence splitting and
// the tokens search compares.

/** NFKC, lowercase, one space between words, trimmed. */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

/** A sentence's identity for dedupe: normalised, without punctuation or spaces. */
export function sentenceKey(sentence: string): string {
  return normalizeText(sentence).replace(/[\p{P}\p{S}\s]+/gu, "");
}

const HARD_STOPS = new Set(["。", "？", "！", "?", "!", "；", ";", "\n"]);

/**
 * Splits a transcript paragraph into sentences. A period ends a sentence
 * only before a space or the end, never inside "1.7.4" or "v2.0".
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let current = "";
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    current += ch;
    const next = chars[i + 1];
    const isPeriodStop = (ch === "." || ch === "…") && (next === undefined || /\s/u.test(next));
    if (!HARD_STOPS.has(ch) && !isPeriodStop) continue;
    // Keep a run of closing marks ("?!", "？」") with its sentence.
    while (chars[i + 1] !== undefined && /[?？!！。」』”"')）]/u.test(chars[i + 1])) {
      current += chars[++i];
    }
    if (current.trim()) out.push(current.trim());
    current = "";
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const HAN = /\p{Script=Han}/u;

/** Han characters that carry no topic on their own. */
const STOP_HAN = new Set(Array.from(
  "的了嗎吗呢吧啊呀喔哦欸誒嗯是在有和與与跟也都就還还要會会這这那個个們们你您我他她它說说請请問问一下到過过沒没不能可以把被讓让給给從从對对很再又才"
));

/** Two-character windows over each run of Han text (stop characters break a run). */
export function hanBigrams(text: string): Set<string> {
  const out = new Set<string>();
  let run: string[] = [];
  const flush = () => {
    for (let i = 0; i + 1 < run.length; i++) out.add(run[i] + run[i + 1]);
    run = [];
  };
  for (const ch of normalizeText(text)) {
    if (HAN.test(ch) && !STOP_HAN.has(ch)) run.push(ch);
    else flush();
  }
  flush();
  return out;
}

/** Han characters that carry a topic. */
export function hanChars(text: string): Set<string> {
  const out = new Set<string>();
  for (const ch of normalizeText(text)) if (HAN.test(ch) && !STOP_HAN.has(ch)) out.add(ch);
  return out;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "do", "does", "did", "to", "of", "in", "on",
  "for", "and", "or", "it", "this", "that", "what", "how", "why", "when", "where", "who", "which", "can",
  "could", "would", "you", "we", "i", "me", "my", "your", "our", "have", "has", "had", "with", "at", "by",
  "from", "about", "yet", "so", "ok", "okay",
]);

/** Latin words of two or more letters, lowercase, without common function words. */
export function latinWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of normalizeText(text).matchAll(/[a-z][a-z0-9_-]+/gu)) {
    if (!STOP_WORDS.has(m[0])) out.add(m[0]);
  }
  return out;
}

/** A stable short hash (FNV-1a, 64 bits as hex) for ids and content versions. */
export function stableHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
