// The MVP never shows green (TKT-48; the user's decision of 2026-12-14,
// `cardStatus` in answer.ts): seven review rounds each found notes the rules
// read as a clear answer when they were not. A lookup that checks out is amber
// with its source quoted, on both paths. The reading still decides what is
// quoted, both sides when sources disagree, so a later "but then reverted"
// shows on the card.
import { describe, expect, it } from "vitest";
import { fixedAnswer, verifyModelAnswer } from "./answer";
import { buildDocument } from "./documents";
import { buildQuery, searchDocuments } from "./search";

function lookUp(question: string, texts: string[]) {
  const docs = texts.map((t, i) => buildDocument(`/m/${i}.md`, t));
  const query = buildQuery(question);
  return { query, search: searchDocuments(docs, query), docs };
}

const yes = { status: "answerable" as const, answer: "abc123 已驗收通過。", citations: ["S1"], unconfirmed: [] };

describe("the MVP shows no green", () => {
  it.each([
    ["abc123 驗收了嗎？", "abc123 已驗收通過", "abc123 已驗收通過"],
    ["is abc123 verified?", "abc123 verified by QA on 12/10.", "verified by QA"],
    ["UED 1.7.4 上線了嗎？", "UED 1.7.4 已上線", "1.7.4 已上線"],
    ["abc123 驗收了嗎？", "| commit | 驗收 |\n| --- | --- |\n| abc123 | 已驗收 |", "已驗收"],
    ["abc123 驗收了嗎？", "abc123 尚未驗收", "尚未驗收"],
    // Seventh review: notes the rules read as a clear yes when they are not.
    ["abc123 驗收了嗎？", "| 狀態：已回滾 |\n| --- |\n| def456 已驗收 |\n| abc123 已驗收 |", "abc123 已驗收"],
    ["is abc123 verified?", "abc123 passed to QA", "passed to QA"],
    ["abc123 驗收了嗎？", "abc123 驗收測試通過 48/50", "48/50"],
  ])("%s / %j is amber on both paths, its source quoted", (question, text, quoted) => {
    const { query, search, docs } = lookUp(question, [text]);
    const fixed = fixedAnswer(query, search, 1);
    expect(fixed.status).toBe("needs_confirmation");
    expect(fixed.answer).toContain(quoted);
    const checked = verifyModelAnswer(yes, query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.source).toBe("fixed");
    expect(checked.answer).toContain(quoted);
  });

  it("is amber for a model's yes to a question it can't check", () => {
    const { query, search, docs } = lookUp("abc123 是誰負責？", ["abc123 負責人：小王"]);
    const checked = verifyModelAnswer({ ...yes, answer: "小王負責。" }, query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });

  it("quotes both sources that say opposite things, on amber", () => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", ["abc123 已驗收通過", "abc123 未驗收"]);
    const shown = { status: "needs_confirmation", answer: "abc123 已驗收通過\nabc123 未驗收", source: "fixed" };
    expect(fixedAnswer(query, search, 2)).toMatchObject(shown);
    expect(verifyModelAnswer(yes, query, search, docs)).toMatchObject(shown);
  });
});

describe("the MVP shows no conflict (2026-12-15)", () => {
  const models = ["answerable", "needs_confirmation", "conflict", "not_found"] as const;

  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收通過", "abc123 未驗收"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收通過", "abc123 已驗收通過"]],
    ["abc123 驗收了嗎？", ["## UED 1.7.4\n- abc123 尚未驗收\n\n## UED 1.7.3\n- abc123 已驗收通過"]],
    ["abc123 是誰負責？", ["abc123 負責人：小王", "abc123 負責人：小李"]],
  ])("never says sources disagree: %s / %j", (question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    const results = [
      fixedAnswer(query, search, texts.length),
      ...models.map((status) => verifyModelAnswer({ ...yes, status, citations: ["S1", "S2"] }, query, search, docs)),
    ];
    for (const shown of results) {
      expect(shown.status).not.toBe("conflict");
      expect(shown.notes.map((n) => n.code).filter((code) => /conflict/i.test(code))).toEqual([]);
    }
  });
});

// shortcut: a run of over 600 characters with no sentence end is cut in
// pieces and quoted clipped, so a no in a later piece shows neither on the
// answer line nor in the evidence (the card is amber all the same); revisit if
// real notes have such runs.
describe("an amber card quotes what hangs on the paragraph", () => {
  it.each([
    ["the next paragraph", "abc123 已驗收通過\n\n後來被 PM 退回重做。"],
    ["an indented list item", "- abc123 已驗收通過\n  - 後來被 PM 退回重做"],
    ["a lead-in above it", "以下後來被 PM 退回重做：\n\n- abc123 已驗收通過"],
  ])("in %s", (_where, text) => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", [text]);
    expect(fixedAnswer(query, search, 1).answer).toContain("退回");
    expect(verifyModelAnswer(yes, query, search, docs).answer).toContain("退回");
  });
});
