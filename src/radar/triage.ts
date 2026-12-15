// Q&A radar triage: who a finished sentence is addressed to, and whether the
// radar looks it up on its own ("auto"), only lists it ("hint") or leaves it
// alone ("ignore").

import { looksLikeQuestion } from "../overlay/QuestionDetector";
import { normalizeText } from "./text";

export type RadarRoute = "auto" | "hint" | "ignore";

export interface TriageConfig {
  /** The user's own name and nicknames ("Rocker", "洛克"). */
  selfNames: readonly string[];
  /** Other people's names: a question to them is not for the user. */
  otherNames: readonly string[];
}

export interface Addressee {
  kind: "self" | "other";
  name: string;
}

export interface Triage {
  route: RadarRoute;
  /** The sentence without the name it was addressed with. */
  question: string;
  addressee: Addressee | null;
}

// Chinese question forms looksLikeQuestion doesn't know (A-not-A and friends).
const EXTRA_ZH_QUESTION = [
  "是不是", "有沒有", "有没有", "是否", "能不能", "可不可以", "會不會", "会不会", "要不要",
  "對不對", "对不对", "好不好", "了沒", "了没", "幾", "几",
  // "有驗嗎還是只有合併": an either-or question with 嗎 in the middle.
  "嗎還是", "吗还是", "呢還是", "呢还是",
];

// Requests that ask the user for an answer without a question form.
const ZH_REQUESTS = [
  "說一下", "说一下", "講一下", "讲一下", "確認一下", "确认一下", "看一下", "查一下", "告訴我", "告诉我",
  "解釋", "解释", "更新一下", "報告一下", "报告一下", "分享一下", "幫忙看", "帮忙看",
];
const EN_REQUESTS = ["tell me", "tell us", "can you check", "could you check", "please check", "give us", "update us"];

// Words that open a sentence before the name ("那 Rocker，", "請問 Rocker").
const LEAD_INS = [
  "那個", "那个", "對了", "对了", "所以", "然後", "然后", "請問", "请问", "想問", "想问",
  "那", "好", "嗯", "欸", "誒", "喔", "哦", "啊",
  "hey", "hi", "ok", "okay", "so", "um", "uh", "and", "well",
];

const VOCATIVE_BREAK = /^[\s,，、:：;；!！?？.。~～]/u;
const TRAILING_MARKS = /[\s?？!！.。~～]+$/u;

// Name shapes that are surely a person: "Kevin", "小王", "王哥", "陳經理".
const LATIN_NAME = /^[A-Z][a-z][A-Za-z'.-]{0,18}$/u;
const HAN_NAME = /^(?:[小老阿]\p{Script=Han}{1,2}|\p{Script=Han}{1,3}(?:哥|姐|姊|總|总|經理|经理|老師|老师|主管))$/u;
const LATIN_NOT_NAMES = new Set([
  "Ok", "Okay", "So", "Well", "Yes", "No", "Hi", "Hey", "Right", "Sorry", "Now", "Then", "Also", "And",
  "But", "Anyway", "Alright", "Sure", "Thanks", "Great", "Good", "Cool", "Fine", "First", "Next", "Finally",
  "Btw", "Actually", "Basically", "Honestly", "Wait", "Look", "Listen", "Guys", "Everyone", "Team",
]);

function cleanNames(names: readonly string[]): string[] {
  return [...new Set(names.map((n) => normalizeText(n)).filter((n) => n.length > 0))]
    // Longest first, so "rocker哥" wins over "rocker".
    .sort((a, b) => b.length - a.length);
}

function isLatin(ch: string | undefined): boolean {
  return ch !== undefined && /[a-z0-9]/iu.test(ch);
}

/** `name` at the start of `lower`, ending at a word edge. */
function startsWithName(lower: string, name: string): boolean {
  if (!lower.startsWith(name)) return false;
  const next = lower.charAt(name.length);
  if (next === "") return true;
  // A Latin name must end where the word ends ("rockers" is not "rocker").
  if (isLatin(name.charAt(name.length - 1)) && isLatin(next)) return false;
  return VOCATIVE_BREAK.test(next) || /[你您]/u.test(next) || !isLatin(next);
}

function stripLeadIns(text: string): string {
  let rest = text;
  for (let changed = true; changed;) {
    changed = false;
    const lower = rest.toLowerCase();
    for (const lead of LEAD_INS) {
      if (!lower.startsWith(lead)) continue;
      const after = rest.slice(lead.length);
      // "so" must be a word of its own; Chinese lead-ins need a break or a space after them.
      if (!VOCATIVE_BREAK.test(after) && !/^\s/u.test(after)) continue;
      rest = after.replace(/^[\s,，、:：]+/u, "");
      changed = true;
      break;
    }
  }
  return rest;
}

function removeName(text: string, at: "start" | "end", length: number): string {
  const rest = at === "start" ? text.slice(length) : text.slice(0, text.length - length);
  return rest.replace(/^[\s,，、:：]+|[\s,，、:：]+$/gu, "").trim();
}

interface Found {
  addressee: Addressee;
  question: string;
}

function findListed(sentence: string, names: string[], kind: Addressee["kind"]): Found | null {
  const head = stripLeadIns(sentence.trim());
  const lowerHead = normalizeText(head);
  for (const name of names) {
    if (startsWithName(lowerHead, name)) {
      return { addressee: { kind, name }, question: removeName(head, "start", name.length) };
    }
  }
  const body = sentence.trim();
  const tailMarks = body.match(TRAILING_MARKS)?.[0] ?? "";
  const core = body.slice(0, body.length - tailMarks.length);
  const lowerCore = normalizeText(core);
  for (const name of names) {
    if (!lowerCore.endsWith(name) || lowerCore.length === name.length) continue;
    const before = lowerCore.charAt(lowerCore.length - name.length - 1);
    if (/[\s,，、]/u.test(before)) {
      return { addressee: { kind, name }, question: removeName(core, "end", name.length) + tailMarks.trim() };
    }
  }
  const lower = normalizeText(body);
  for (const name of names) {
    // "@rocker", or "rocker 你…" anywhere in the sentence.
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    if (new RegExp(`@${escaped}(?![a-z0-9])|(?<![a-z0-9])${escaped}\\s*[你您]`, "u").test(lower)) {
      return { addressee: { kind, name }, question: body };
    }
  }
  return null;
}

/** A leading "Kevin，" or "小王，" names someone the user doesn't know about. */
function findUnlistedPerson(sentence: string): Found | null {
  const head = stripLeadIns(sentence.trim());
  const m = head.match(/^([^\s,，、:：]{1,20})\s*[,，、:：]/u);
  if (!m) return null;
  const word = m[1];
  const person = (LATIN_NAME.test(word) && !LATIN_NOT_NAMES.has(word)) || HAN_NAME.test(word);
  if (!person) return null;
  return { addressee: { kind: "other", name: normalizeText(word) }, question: removeName(head, "start", m[0].length) };
}

/** Who `sentence` is addressed to, if it names someone. */
export function findAddressee(sentence: string, config: TriageConfig): Found | null {
  const self = cleanNames(config.selfNames);
  const selfSet = new Set(self);
  const others = cleanNames(config.otherNames).filter((n) => !selfSet.has(n));
  const listed = findListed(sentence, self, "self") ?? findListed(sentence, others, "other");
  // Without the user's own names, any name might be theirs: nothing is ruled out.
  return listed ?? (self.length > 0 ? findUnlistedPerson(sentence) : null);
}

/** A question by form, in English or Chinese. */
export function isRadarQuestion(sentence: string): boolean {
  if (looksLikeQuestion(sentence)) return true;
  const body = sentence.trim();
  return EXTRA_ZH_QUESTION.some((w) => body.includes(w));
}

function isRequest(sentence: string): boolean {
  const lower = normalizeText(sentence);
  return ZH_REQUESTS.some((w) => lower.includes(w)) || EN_REQUESTS.some((w) => lower.includes(w));
}

/**
 * How the radar treats one finished sentence of the other party, or null
 * when it is neither a question nor addressed to anyone.
 */
export function triageSentence(sentence: string, config: TriageConfig): Triage | null {
  const text = sentence.trim();
  if (!text) return null;
  const found = findAddressee(text, config);
  const question = found?.question || text;
  if (found?.addressee.kind === "other") {
    return { route: "ignore", question, addressee: found.addressee };
  }
  if (found?.addressee.kind === "self") {
    // A bare "Rocker?" calls for attention; there is nothing to look up yet.
    if (!/[\p{L}\p{N}]/u.test(found.question)) return null;
    if (!isRadarQuestion(text) && !isRequest(text)) return null;
    return { route: "auto", question, addressee: found.addressee };
  }
  return isRadarQuestion(text) ? { route: "hint", question: text, addressee: null } : null;
}
