// Whether a sentence says a thing is done (verified, passed, released) or not.
// One rule: a known negative phrase, or a negator just before a status word,
// is negative; a positive word with no negator anywhere is positive; both, a
// question, a plan or condition ("待驗", "預計通過", "to be verified"), a
// hand-off ("passed to QA", "已部署測試環境"), or neither is unknown. A no
// turned around ("未被退回", "no issues") says nothing. Unknown never makes an
// answer "answerable".
// `statusOf` asks this only of the clauses about the state the question asks
// about: "已驗收，尚未上線" answers "驗收了嗎" with yes and "上線了嗎" with no.
// Green is default deny: `saysPlainly` holds only when every clause is made
// of words this file knows, so "Reopened on 12/12" or "驗收通過條件為 QA 簽核"
// leaves a card amber however its keywords read.

import { normalizeText } from "./text";

export type Polarity = "positive" | "negative" | null;

const STATUS_ZH = "(?:通過|通过|驗收|验收|驗證|验证|驗|验|測試|测试|測|测|上線|上线|發布|发布|部署|完成|合併|合并)";
const NEGATOR_ZH = "(?:沒有|没有|沒|没|未能|未曾|未|無法|无法|不能|不算|不是|不|尚未|還沒有|还没有|還沒|还没|並未|并未|從未|从未)";
/** "沒有通過", "未能通過", "還沒被驗收", "不算完成". */
const NEGATED_ZH = new RegExp(`${NEGATOR_ZH}\\s*(?:有\\s*)?(?:被\\s*)?(?:能\\s*)?(?:再\\s*)?${STATUS_ZH}`, "u");
const NEGATIVE_ZH = [
  "失敗", "失败", "退回", "打回", "卡住", "阻塞", "回滾", "回滚", "尚未", "還沒", "还没",
  "否決", "否决", "駁回", "驳回", "拒絕", "拒绝", "作廢", "作废", "取消",
];
const NEGATIVE_EN =
  /\b(?:not|never|cannot)\b|\b[a-z]+n['’]t\b|\bun(?:verified|tested|released|merged|approved|finished)\b|\bfail(?:s|ed|ing|ure)?\b|\b(?:blocked|rejected|reverted|reopen(?:ed|s)?|declined|denied|cancell?ed|deprecated|invalid|wontfix|ng|wip|todo)\b|\b(?:in progress|on hold)\b|[:：]\s*(?:no|false)\b|[❌✗✘]/u;
/**
 * Not yet, or only if: a plan, a wait, a need or a condition says nothing about
 * what has happened ("待通過驗收", "預計下週通過", "needs to be verified",
 * "merged without being verified"). A rate is not a state either ("通過率 60%").
 */
const UNSETTLED = new RegExp(
  "待|預計|预计|預定|预定|計劃|计划|計畫|打算|準備|准备|等待|等候|若|如果|假如|一旦|除非|需要|必須|必须|應該|应该|應當|应当" +
    "|才能|才可|才會|才会|將會|将会|即將|即将|將要|将要|之後|之后|以後|以后|下週|下周|明天|稍後|稍后|率|完成度|進度|进度" +
    "|暫停|暂停|擱置|搁置|延後|延后|延期|重開|重开|重新" +
    "|\\b(?:to be|will|would|should|must|needs? to|has to|have to|going to|no longer|without|pending|awaiting|waiting" +
    "|scheduled|planned|expected|expect|if|once|unless|until|rate|postponed|paused)\\b",
  "u",
);
/** Only partly, or only once: "部分通過", "驗收通過（僅 iOS）", "曾驗收", "almost done", "80% passed". */
const QUALIFIED = /部分|大致|大部分|幾乎|几乎|基本上|初步|僅|仅|只有|只在|只限|曾|原本|原先|本來|本来|暫時|暂时|\d+\s*%|\b(?:partially|partly|mostly|almost|nearly|only|half|previously|initially|temporarily)\b/u;
/** Undone afterwards: a rollback or revert takes back whatever was said before it. */
const TAKEN_BACK = /撤回|撤銷|撤销|回滾|回滚|退版|\brevert(?:ed|s)?\b|\broll(?:ed|s)? ?back\b|\brollback\b|\bbacked out\b/u;
/** "沒問題" (no problem) says nothing against the status. */
const NO_PROBLEM = /沒有?問題|没有?问题/gu;

const POSITIVE_ZH = [
  "已驗收", "已验收", "驗收通過", "验收通过", "已驗證", "已验证", "驗證通過", "验证通过", "測試通過", "测试通过",
  "已通過", "已通过", "通過", "通过", "已完成", "已上線", "已上线", "已發布", "已发布", "已部署", "已合併", "已合并",
];
const POSITIVE_EN = /\b(?:passed|verified|released|deployed|done|approved|completed|shipped|merged)\b/u;
/** Any negator at all: with one, a positive word is not taken at its word ("已驗收，但不是全部"). */
const ANY_NEGATOR = new RegExp(`${NEGATOR_ZH}|${NEGATIVE_EN.source}`, "u");
/** A question does not state anything ("是否已通過？"). */
const QUESTION = /[?？]|是否|是不是|有沒有|有没有|[嗎吗]/u;
/** A question answered by yes or no, whatever it asks about ("部署了嗎", "did we roll back?"). */
const YES_NO =
  /[嗎吗][?？]?\s*$|了沒|了没|沒有[?？]?\s*$|没有[?？]?\s*$|有沒有|有没有|是不是|是否|能不能|會不會|会不会|可不可以|對不對|对不对|(?:^|[,，:：]\s*)(?:is|are|was|were|did|does|do|has|have|had|can|could|will|would|should)\b/u;

/** What a negator turns around: "未通過", "not released", "hasn't been verified". */
const NEGATED_SPANS = new RegExp(
  `${NEGATED_ZH.source}|\\b(?:not|never|cannot|[a-z]+n['’]t)\\b(?:\\s+(?:yet|been|be|fully|really|quite))*\\s+[a-z]+`,
  "gu",
);

/**
 * The states a question can ask about, each with the words that name it. A
 * lone "驗" or "測" counts unless a word holds it ("經驗", "預測").
 */
const TOPICS = {
  verify: ["驗收", "验收", "驗證", "验证", "(?<![經经體体考實实])[驗验]", "qa", "verified", "verify", "verification", "accepted", "acceptance"],
  test: ["測試", "测试", "(?<![預预猜推觀观監监探偵侦])[測测]", "tested", "test", "testing"],
  release: ["上線", "上线", "發布", "发布", "發版", "发版", "上架", "部署", "released", "release", "shipped", "live", "deployed", "deploy", "deployment"],
  merge: ["合併", "合并", "merged", "merge"],
  pass: ["通過", "通过", "passed", "pass"],
  done: ["完成", "好了", "done", "finished", "completed", "ready"],
} as const;
export type StatusTopic = keyof typeof TOPICS;

const LATIN = /^[a-z]+$/u;
function topicPattern(topics: Iterable<StatusTopic>): RegExp | null {
  const words = [...topics].flatMap((t) => TOPICS[t]);
  return words.length ? new RegExp(words.map((w) => (LATIN.test(w) ? `\\b${w}\\b` : w)).join("|"), "u") : null;
}
const TOPIC_PATTERNS = new Map((Object.keys(TOPICS) as StatusTopic[]).map((t) => [t, topicPattern([t])!]));

/** A known no word, whatever else the text says ("之後被 PM 打回", "rejected pending fixes"). */
function hasNegativeCue(lower: string): boolean {
  return NEGATED_ZH.test(lower) || NEGATIVE_ZH.some((w) => lower.includes(w)) || NEGATIVE_EN.test(lower);
}

const NEGATED_NO = new RegExp(
  `(?:${NEGATOR_ZH}|無|无|毫無|毫无)\\s*(?:有\\s*)?(?:被\\s*)?(?:${NEGATIVE_ZH.join("|")})` +
    "|\\b(?:not|never|no|[a-z]+n['’]t)\\s+(?:been\\s+|be\\s+)?" +
    "(?:blocked|rejected|reverted|declined|denied|fail(?:s|ed|ing|ures?)?|issues?|problems?|bugs?|blockers?)\\b",
  "gu",
);
const HANDED_OFF = new RegExp(
  "\\b(?:to|for|into|on)\\s+(?:the\\s+)?(?:qa|test|testing|staging|stage|dev|uat|sit|beta|release|review)\\b" +
    "|(?:合併|合并|發布|发布|部署|交|上傳|上传)\\s*(?:到|至|給|给)?\\s*(?:qa|測試|测试|staging|dev|uat|預發|预发|release)" +
    "|測試環境|测试环境|測試機|测试机|staging|預發|预发",
  "u",
);

export function polarityOf(text: string): Polarity {
  const lower = normalizeText(text).replace(NO_PROBLEM, "").replace(NEGATED_NO, " ");
  if (QUESTION.test(lower) || UNSETTLED.test(lower)) return null;
  const negative = hasNegativeCue(lower);
  // "未通過" also holds "通過": what a negator turns around is not a yes.
  const rest = lower.replace(NEGATED_SPANS, " ");
  const positive = POSITIVE_ZH.some((w) => rest.includes(w)) || POSITIVE_EN.test(rest);
  if (negative) return positive ? null : "negative";
  if (HANDED_OFF.test(lower)) return null;
  // A qualifier never stops a no, only a yes.
  return positive && !ANY_NEGATOR.test(lower) && !QUALIFIED.test(lower) ? "positive" : null;
}

const GENERIC_TOPICS: ReadonlySet<StatusTopic> = new Set(["pass", "done"]);

/** The states `question` asks about ("驗了嗎" → verify); none for "who", "when" and the like. */
export function topicsOf(question: string): Set<StatusTopic> {
  const lower = normalizeText(question);
  const named = [...TOPIC_PATTERNS].filter(([, pattern]) => pattern.test(lower)).map(([topic]) => topic);
  const isQualified = named.some((t) => !GENERIC_TOPICS.has(t));
  return new Set(isQualified ? named.filter((t) => !GENERIC_TOPICS.has(t)) : named);
}

export function asksAboutStatus(question: string): boolean {
  return topicsOf(question).size > 0;
}

export function isYesNoQuestion(question: string): boolean {
  return YES_NO.test(normalizeText(question));
}

const LIST_MARK = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/u;
const CLAUSE_END = /[，,；;。！？!?、\n]|\.(?=\s|$)|\s[-–—]\s|\b(?:but|while|and)\b|但是?|不過|不过|而且/iu;

type ClauseFilter = (line: string) => boolean;
const NONE_OTHER: ClauseFilter = () => false;

/**
 * The clauses of `text`, less the lines `isAboutOther` sets aside (a table row
 * about another commit, say). A line is judged whole, so "abc123 已驗收，後因
 * PR #42 回滾" keeps its second clause.
 */
function clausesOf(text: string, isAboutOther: ClauseFilter): string[] {
  // Case is kept for `isAboutOther`: identifiers such as "TKT-48" are upper case.
  // A list mark says nothing, and "1." is no sentence end.
  return text.normalize("NFKC").split("\n")
    .filter((line) => !isAboutOther(line))
    .flatMap((line) => line.replace(LIST_MARK, "").split(CLAUSE_END))
    .map((c) => c.replace(/\s+/gu, " ").trim())
    .filter((c) => c !== "");
}

/** The clauses of `text` that name one of the states asked about. */
export function topicClauses(text: string, topics: ReadonlySet<StatusTopic>, isAboutOther = NONE_OTHER): string[] {
  const pattern = topicPattern(topics);
  return pattern ? clausesOf(text, isAboutOther).filter((c) => pattern.test(c.toLowerCase())) : [];
}

const ANY_STATE = topicPattern(Object.keys(TOPICS) as StatusTopic[])!;
const SPECIFIC_STATE = topicPattern(["verify", "test", "release", "merge"])!;

/**
 * Whether `text` has a no, a "not yet" or an "only" that names no state but
 * a bare pass or done (後來被退回重做; 未通過; Android 下週; 僅 iOS; rejected
 * by PM). Every line counts, even one that names another id: it may still be
 * about the thing asked, so it stops a yes.
 */
export function dissents(text: string): boolean {
  return clausesOf(text, NONE_OTHER).some((c) => {
    const lower = normalizeText(c).replace(NO_PROBLEM, "");
    return !SPECIFIC_STATE.test(lower)
      && (hasNegativeCue(lower) || ANY_NEGATOR.test(lower) || QUALIFIED.test(lower) || UNSETTLED.test(lower));
  });
}

/**
 * Words that claim nothing on their own: fillers, roles, dates, date ranges
 * and times. A platform or environment ("iOS", "dev") is not one: "abc123
 * Android 已驗收" says nothing of iOS, so it counts only when the question names it.
 */
const NEUTRAL = new RegExp(
  "無誤|无误|正常|已經|已经|已|都|皆|均|了|過|过|經|经|由|被|於|于|在|並|并|也|全部|順利|顺利|正式|的|是|和|與|与|及|新版|本次|這次|这次|此次|目前" +
    "|\\d{1,4}[/.-]\\d{1,2}(?:[/.-]\\d{1,4})?|(?<=\\d)\\s*~\\s*(?=\\d)|\\d{1,2}:\\d{2}|\\d{1,2}\\s*月\\s*\\d{1,2}\\s*[日號号]?" +
    "|\\b(?:by|on|at|in|to|the|a|an|has|have|had|been|was|were|is|are|be|it|all|now|yet|already|successfully|fully" +
    "|today|yesterday|and|of|for|no issues?|ok|okay|lgtm|qa|pm|rd|po|pr|mr|v|build|commit|team)\\b",
  "gu",
);
/** Every word this file reads a state, a yes or a no from. */
const KNOWN = [
  new RegExp(ANY_STATE.source, "gu"),
  new RegExp(NEGATOR_ZH, "gu"),
  new RegExp(NEGATIVE_EN.source, "gu"),
  new RegExp(POSITIVE_EN.source, "gu"),
  new RegExp(UNSETTLED.source, "gu"),
  new RegExp(QUALIFIED.source, "gu"),
  new RegExp(TAKEN_BACK.source, "gu"),
  NEUTRAL,
];

/**
 * Marks that say nothing: punctuation, table, quote and list marks, code
 * quotes and check marks. Every other sign is left for the reader to account
 * for: "~~" strikes words out, and "⛔", "✕" or "×" may turn them around.
 */
const NEUTRAL_MARKS = /[\p{P}\s|>+`✅✔✓☑\uFE0F]+/gu;
/** A ticked task box says nothing new; an open one says not done. */
const DONE_BOX = /\[[x✓✔]\]/gu;
const OPEN_BOX = /\[\s*\]/u;

/** What is left of `clause` once identifiers, every known word and neutral marks are taken out. */
function residueOf(clause: string, namesIn: (clause: string) => string[]): string {
  if (OPEN_BOX.test(clause)) return "[ ]";
  let rest = normalizeText(clause).replace(DONE_BOX, " ").replace(NO_PROBLEM, " ");
  for (const word of [...namesIn(clause), ...POSITIVE_ZH, ...NEGATIVE_ZH]) rest = rest.split(word).join(" ");
  for (const pattern of KNOWN) rest = rest.replace(pattern, " ");
  return rest.replace(NEUTRAL_MARKS, "");
}

/** A sign other than a neutral mark or a check mark ("⛔", "✕", "×", "~~"). */
const SIGN = /~|[^\p{L}\p{N}\p{M}\p{P}\s|>+`✅✔✓☑]/u;

/**
 * Whether a title over a paragraph (its heading, a table's header row) says
 * anything against what is under it: a no, a "not yet", an "only", a
 * take-back or a sign ("## 已回滾", "## 僅 iOS", "| ⛔ |"). Its other words
 * are names ("UED 發版報告", "| commit | 驗收 |"), not read: a title made of
 * words this file does not know is a stated limit.
 */
export function titleDoubts(title: string): boolean {
  const lower = normalizeText(title).replace(NO_PROBLEM, "");
  return hasNegativeCue(lower) || ANY_NEGATOR.test(lower) || QUALIFIED.test(lower) || UNSETTLED.test(lower)
    || TAKEN_BACK.test(lower) || SIGN.test(lower);
}

/**
 * Whether every clause of `text`, lines about other ids included, is made only
 * of words this file knows, so its reading can be trusted for green.
 * `namesIn` gives the hard identifiers and asked words a clause names, lower case.
 */
export function saysPlainly(text: string, namesIn: (clause: string) => string[]): boolean {
  return clausesOf(text, NONE_OTHER).every((c) => residueOf(c, namesIn) === "");
}

/** Whether any line of `text` says something was rolled back or reverted ("後來被撤回", "then reverted"). */
export function takesBack(text: string): boolean {
  return clausesOf(text, NONE_OTHER).some((c) => TAKEN_BACK.test(c.toLowerCase()));
}

/**
 * What `text` says about the states asked about: what every clause about them
 * says, if they all say the same and nothing was taken back; else unknown. A
 * no elsewhere stops a yes ("已驗收。後來被退回"), never a no.
 */
export function statusOf(text: string, topics: ReadonlySet<StatusTopic>, isAboutOther = NONE_OTHER): Polarity {
  if (takesBack(text)) return null;
  const said = new Set(topicClauses(text, topics, isAboutOther).map(polarityOf));
  const status = said.size === 1 ? [...said][0] : null;
  return status === "positive" && dissents(text) ? null : status;
}
