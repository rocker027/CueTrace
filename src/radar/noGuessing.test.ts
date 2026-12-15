// Regressions from the independent review: no answer may be green unless its
// sources say exactly that, about exactly what was asked.
import { describe, expect, it } from "vitest";
import { fixedAnswer, verifyModelAnswer } from "./answer";
import { buildDocument, splitBlocks } from "./documents";
import { extractIdentifiers } from "./identifiers";
import { buildQuery, searchDocuments } from "./search";

function lookUp(question: string, texts: string[]) {
  const docs = texts.map((t, i) => buildDocument(`/m/${i}.md`, t));
  const query = buildQuery(question);
  return { query, search: searchDocuments(docs, query), docs };
}

const model = (status: string, answer: string, citations: string[]) =>
  ({ status: status as "answerable", answer, citations, unconfirmed: [] });
const labels = (n: number) => Array.from({ length: n }, (_, i) => `S${i + 1}`);

describe("a pre-release is not the release (B1)", () => {
  it("keeps the suffix and keeps ranges apart", () => {
    expect(extractIdentifiers("UED 1.7.4-rc1 abc123").find((i) => i.kind === "version")?.value).toBe("1.7.4-rc1");
    expect(extractIdentifiers("v1.7.4-RC.2+build.5").find((i) => i.kind === "version")?.value).toBe("1.7.4-rc.2+build.5");
    expect(extractIdentifiers("1.7.3-1.7.4").filter((i) => i.kind === "version").map((i) => i.value)).toEqual(["1.7.3", "1.7.4"]);
  });

  it.each([
    ["UED 1.7.4 的 abc123 驗收了嗎？", "## UED 1.7.4-rc1\n- abc123 已驗收通過"],
    ["UED 1.7.4-rc1 的 abc123 驗收了嗎？", "## UED 1.7.4\n- abc123 已驗收通過"],
  ])("%s is not answered from %j", (question, doc) => {
    const { query, search, docs } = lookUp(question, [doc]);
    expect(fixedAnswer(query, search, 1).status).not.toBe("answerable");
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });
});

describe("an answer must say what its source says (B2)", () => {
  const doc = "## UED 1.7.4\n- 新版 abc123：只有 PR #42 合併，尚未驗收";

  it("quotes the source instead of a model answer that says the opposite", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [doc]);
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "answerUnsupported" });
    expect(checked.answer).toContain("尚未驗收");
    expect(checked.answer).not.toContain("已驗收通過");
  });

  it("does the same for an amber answer", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [doc]);
    const checked = verifyModelAnswer(model("needs_confirmation", "abc123 應該已通過。", ["S1"]), query, search, docs);
    expect(checked.answer).toContain("尚未驗收");
  });

  it("is not green on a bare yes", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", ["## UED 1.7.4\n- abc123 已驗收通過"]);
    const checked = verifyModelAnswer(model("answerable", "是的。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.answer).toContain("已驗收通過");
  });

  it("stays green when it agrees", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [doc]);
    const checked = verifyModelAnswer(model("answerable", "abc123 只合併了 PR #42，尚未驗收。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("answerable");
  });

  it("never makes an answer it can't check green", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 是誰負責？", ["## UED 1.7.4\n- abc123 負責人：小王"]);
    const checked = verifyModelAnswer(model("answerable", "abc123 由小李負責。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "answerNotChecked" });
  });
});

describe("sources that disagree (B3, S1)", () => {
  it("sees a conflict however the no is written", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [
      "## UED 1.7.4\n- abc123 已驗收通過",
      "## UED 1.7.4\n- abc123 沒有通過驗收",
    ]);
    expect(fixedAnswer(query, search, 2).status).toBe("conflict");
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("conflict");
  });

  it("is no conflict when the other source is about another version", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [
      "## UED 1.7.4\n- abc123 尚未驗收\n\n## UED 1.7.3\n- abc123 已驗收通過",
    ]);
    const checked = verifyModelAnswer(model("conflict", "兩份說法不一。", labels(search.hits.length)), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "conflictNeedsTwoSources" });
    expect(checked.notes.some((n) => n.code === "otherVersionCited")).toBe(true);
    expect(checked.answer).toContain("尚未驗收");
  });
});

describe("what the model sees is what is checked (N6)", () => {
  it("cuts a long run with no sentence end", () => {
    const blocks = splitBlocks(`${"字".repeat(1500)} abc123 已驗收`);
    expect(blocks.length).toBeGreaterThan(2);
    for (const b of blocks) expect(Array.from(b.text).length).toBeLessThanOrEqual(600);
  });
});

describe("a sentence with two states (B2, second review)", () => {
  it.each([
    ["新版 abc123：只有 PR #42 合併，尚未驗收", "abc123 驗收了嗎？", "abc123 已驗收通過，但還沒上線。"],
    ["abc123 已驗收，尚未上線", "abc123 驗收了嗎？", "abc123 尚未驗收。"],
    ["abc123 已合併，QA 待驗", "abc123 合併了嗎？", "abc123 尚未合併。"],
    ["abc123 passed, 0 failed", "abc123 verified?", "abc123 is not verified."],
    ["abc123 code review 已通過，QA 待排", "abc123 QA 驗收了嗎？", "abc123 已驗收通過。"],
    ["abc123 code review 已通過", "abc123 QA 驗收了嗎？", "abc123 已驗收通過。"],
  ])("%s / %s / %s is never green, and the model's words are not shown", (doc, question, answer) => {
    const { query, search, docs } = lookUp(question, [doc]);
    const checked = verifyModelAnswer(model("answerable", answer, ["S1"]), query, search, docs);
    expect(checked.status).not.toBe("answerable");
    expect(checked.answer).not.toBe(answer);
  });

  it("is green for the state the source does settle, in the source's words", () => {
    const { query, search, docs } = lookUp("abc123 合併了嗎？", ["abc123 已合併，QA 待驗"]);
    const checked = verifyModelAnswer(model("answerable", "abc123 已合併。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("answerable");
    expect(checked.answer).toBe("abc123 已合併，QA 待驗");
    expect(checked.source).toBe("fixed");
  });

  it("is no conflict when the two sources speak of different states", () => {
    const { query, search } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？", [
      "## UED 1.7.4\n- abc123 已驗收，尚未上線",
      "## UED 1.7.4\n- abc123 驗收通過",
    ]);
    expect(fixedAnswer(query, search, 2).status).toBe("answerable");
  });

  it("tells numbered builds of one version apart (S6)", () => {
    const { query, search, docs } = lookUp("1.7.4-1060 的 abc123 驗收了嗎？", ["## UED 1.7.4-1052\n- abc123 已驗收通過"]);
    expect(fixedAnswer(query, search, 1).status).not.toBe("answerable");
    expect(verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs).status).not.toBe("answerable");
    expect(extractIdentifiers("1.7.4-1052.").find((i) => i.kind === "version")?.value).toBe("1.7.4-1052");
  });

  it("does not show model words that name an identifier its sources lack, even on amber", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 是誰負責？", ["## UED 1.7.4\n- abc123 負責人：小王"]);
    const checked = verifyModelAnswer(model("needs_confirmation", "abc123 在 PR #77 由小李負責。", ["S1"]), query, search, docs);
    expect(checked.notes).toContainEqual({ code: "unverifiedIdentifier", value: "#77" });
    expect(checked.answer).not.toContain("#77");
  });

  it("says a missing identifier once", () => {
    const { query, search, docs } = lookUp("UED 1.7.9 的 abc123 驗收了嗎？", ["## UED 1.7.4\n- abc123 已驗收通過"]);
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.notes.filter((n) => n.code === "missingIdentifier")).toHaveLength(1);
  });
});

describe("what is not clear is never green (B4, third review)", () => {
  const verifiedAnswer = "abc123 已驗收通過。";

  it.each([
    ["R1", "abc123 驗收了嗎？", ["abc123 已驗收。後續發現問題已回滾，重新待驗。"]],
    ["R2", "abc123 verified?", ["abc123 verified by QA on 12/10. Reverted on 12/12 after a crash; needs to be verified again."]],
    ["P2", "abc123 verified?", ["abc123 verified by QA", "abc123 to be verified next week"]],
    ["P3", "abc123 驗收了嗎？", ["abc123 已驗收通過", "abc123 等待驗收通過後上線"]],
  ])("%s: amber on both paths, quoting the source", (_, question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    expect(fixedAnswer(query, search, texts.length).status).toBe("needs_confirmation");
    const checked = verifyModelAnswer(model("answerable", verifiedAnswer, ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.source).toBe("fixed");
    expect(checked.answer).not.toBe(verifiedAnswer);
  });

  it("quotes the later sentence that takes the yes back (R1)", () => {
    const { query, search } = lookUp("abc123 驗收了嗎？", ["abc123 已驗收。後續發現問題已回滾，重新待驗。"]);
    expect(fixedAnswer(query, search, 1).answer).toBe("abc123 已驗收。後續發現問題已回滾，重新待驗。");
  });

  it("quotes the sentence about the asked state, not only the one with the identifier (P9)", () => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", ["abc123 已合併。尚未驗收。"]);
    const checked = verifyModelAnswer(model("needs_confirmation", "不確定。", ["S1"]), query, search, docs);
    expect(checked.answer).toBe("abc123 已合併。尚未驗收。");
  });

  it("stays green for a table row when another row is about another commit", () => {
    const { query, search } = lookUp("abc123 驗收了嗎？", ["| commit | 驗收 |\n| abc123 | 已驗收 |\n| def456 | 未驗收 |"]);
    expect(fixedAnswer(query, search, 1).status).toBe("answerable");
  });

  it("does not take a model's not-found over a source that speaks to it (P8)", () => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", ["abc123 已驗收通過"]);
    const checked = verifyModelAnswer(model("not_found", "", []), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "answerUnsupported" });
    expect(checked.answer).toBe("abc123 已驗收通過");
  });

  it.each([
    ["abc123 回滾了嗎？", "abc123 已回滾到 production 前一版。"],
    ["abc123 review 過了沒", "abc123 已經 review 完並上 production。"],
  ])("shows a yes or no the topics don't cover in the source's words (P5): %s", (question, answer) => {
    const { query, search, docs } = lookUp(question, ["abc123 由小王處理，週五前回覆。"]);
    const checked = verifyModelAnswer(model("answerable", answer, ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.answer).toBe("abc123 由小王處理，週五前回覆。");
    expect(checked.source).toBe("fixed");
  });

  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收，後來被撤回"]],
    ["abc123 verified?", ["abc123 verified by QA, but then reverted"]],
    ["abc123 驗收了嗎？", ["## UED 1.7.4\n- abc123 已驗收。\n- 12/12 更新：abc123 已回滾。"]],
    ["abc123 verified?", ["abc123 verified: no"]],
  ])("is never green when the yes was taken back or is a no: %s %j", (question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    expect(fixedAnswer(query, search, texts.length).status).not.toBe("answerable");
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.status).not.toBe("answerable");
  });

  it.each([
    "abc123 部分通過驗收", "abc123 驗收通過（僅 iOS）", "abc123 partially verified", "abc123 曾驗收通過", "abc123 驗收 80% 通過",
  ])("is never green on a yes that is partial or past: %s", (text) => {
    const { query, search } = lookUp(text.includes("verified") ? "abc123 verified?" : "abc123 驗收了嗎？", [text]);
    expect(fixedAnswer(query, search, 1).status).toBe("needs_confirmation");
  });

  it("keeps the clause that takes the yes back even when it names another identifier", () => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", ["abc123 已驗收，後因 PR #42 回滾"]);
    expect(fixedAnswer(query, search, 1).status).toBe("needs_confirmation");
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });

  it("is not green on the model path without an exact identifier, as on the fixed path", () => {
    const { query, search, docs } = lookUp("登入功能驗收了嗎？", ["登入功能已驗收通過", "登入功能尚未驗收"]);
    expect(fixedAnswer(query, search, 2).status).not.toBe("answerable");
    const checked = verifyModelAnswer(model("answerable", "登入功能已驗收通過。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });

  it("quotes the rollback with the yes it takes back", () => {
    const { query, search } = lookUp("abc123 驗收了嗎？", ["abc123 已驗收。12/12 abc123 已回滾。"]);
    expect(fixedAnswer(query, search, 1).answer).toBe("abc123 已驗收。12/12 abc123 已回滾。");
  });

  it("reads deploy as a state it can check", () => {
    const { query, search, docs } = lookUp("abc123 部署了嗎？", ["abc123 尚未部署"]);
    const checked = verifyModelAnswer(model("answerable", "abc123 已部署到 production。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "answerUnsupported" });
  });
});

describe("every paragraph about what was asked counts, listed or not (fourth review)", () => {
  const releaseNotes = [
    "## UED 1.7.4",
    "- 登入修正 已上線",
    "- 付款修正 已上線",
    "- 推播修正 已上線",
    "- 搜尋修正 已上線",
    "- 1.7.4 整體上線失敗，已回滾，改 12/20 重新上線",
  ].join("\n");

  it("V1: a rollback in the fifth item keeps the card amber, and the card lists it", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 上線了嗎？", [releaseNotes]);
    const fixed = fixedAnswer(query, search, 1);
    expect(fixed.status).toBe("needs_confirmation");
    expect(fixed.evidence.some((e) => e.text.includes("整體上線失敗"))).toBe(true);
    const checked = verifyModelAnswer(model("answerable", "1.7.4 已上線。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.evidence.some((e) => e.text.includes("整體上線失敗"))).toBe(true);
  });

  it("N8: a fifth source that says no is a conflict, and the card lists both sides", () => {
    const texts = [
      "abc123 iOS 驗收已完成，已驗收",
      "abc123 Android 已驗收",
      "abc123 web 已驗收",
      "abc123 後台 已驗收",
      "12/14 abc123 驗收失敗，退回",
    ];
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", texts);
    const fixed = fixedAnswer(query, search, texts.length);
    expect(fixed.status).toBe("conflict");
    expect(fixed.evidence.some((e) => e.cited && e.text.includes("驗收失敗"))).toBe(true);
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("conflict");
    expect(checked.evidence.some((e) => e.cited && e.text.includes("驗收失敗"))).toBe(true);
  });

  it("H1: a version named only in the heading is not green for the whole version", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 上線了嗎？", ["## UED 1.7.4\n- 登入修正 已上線"]);
    expect(fixedAnswer(query, search, 1).status).toBe("needs_confirmation");
    const checked = verifyModelAnswer(model("answerable", "1.7.4 已上線。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });

  it("H1: is green when the paragraph itself names the version", () => {
    const { query, search } = lookUp("UED 1.7.4 上線了嗎？", ["## UED 1.7.4\n- 1.7.4 已上線"]);
    expect(fixedAnswer(query, search, 1).status).toBe("answerable");
  });
});

describe("a no that names no state stops a yes (fourth review)", () => {
  it.each([
    ["N1", "abc123 驗收了嗎？", "abc123 已驗收。後來被退回重做。", "退回"],
    ["N2", "abc123 驗收了嗎？", "abc123 已驗收，但被 PM 打回", "打回"],
    ["N4", "is abc123 verified?", "abc123 verified by QA on 12/10. Rejected by PM on 12/12.", "Rejected"],
    ["R2", "is abc123 verified?", "abc123 verified by QA on 12/10. Reverted on 12/12 after a crash; needs to be verified again.", "Reverted"],
  ])("%s is amber on both paths and quotes the no", (_, question, text, no) => {
    const { query, search, docs } = lookUp(question, [text]);
    const fixed = fixedAnswer(query, search, 1);
    expect(fixed.status).toBe("needs_confirmation");
    expect(fixed.answer).toContain(no);
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.answer).toContain(no);
  });

  it("keeps the no when a long first sentence comes before it", () => {
    const text = `abc123 已驗收，${"這次驗收涵蓋登入、付款、推播與搜尋各流程，".repeat(5)}全部完成。後來被退回。`;
    const { query, search } = lookUp("abc123 驗收了嗎？", [text]);
    const fixed = fixedAnswer(query, search, 1);
    expect(fixed.status).toBe("needs_confirmation");
    expect(fixed.answer).toContain("後來被退回");
  });

  it.each([
    ["abc123 驗收了嗎？", "abc123 已驗收，尚未上線", "answerable"],
    ["abc123 驗收了嗎？", "abc123 驗收通過，沒問題", "answerable"],
  ])("leaves %s / %s as it was", (question, text, status) => {
    const { query, search } = lookUp(question, [text]);
    expect(fixedAnswer(query, search, 1).status).toBe(status);
  });
});

describe("green is default deny: every clause must be words the reader knows (fifth review, option B)", () => {
  it.each([
    ["U1", "abc123 驗收了嗎？", "abc123 已驗收。後來被退回待修。"],
    ["U2", "abc123 驗收了嗎？", "abc123 已驗收。後來被 PM 打回需要重做。"],
    ["U3", "abc123 驗收了嗎？", "abc123 已驗收，之後被 PM 打回。"],
    ["U4", "is abc123 verified?", "abc123 verified by QA on 12/10. Rejected by PM pending fixes."],
    ["U5", "is abc123 verified?", "abc123 verified by QA on 12/10. Rejected by PM until the crash is fixed."],
    ["N3", "is abc123 verified?", "abc123 verified by QA on 12/10. Reopened on 12/12 after a crash."],
    ["N5", "did abc123 pass QA?", "abc123 passed QA. Later found broken in prod."],
    ["N10", "is abc123 verified?", "abc123 verified, later invalidated"],
    ["N7b", "abc123 驗收了嗎？", "abc123 驗收通過條件為 QA 簽核"],
  ])("%s is amber on both paths", (_, question, text) => {
    const { query, search, docs } = lookUp(question, [`## UED 1.7.4\n${text}`]);
    expect(fixedAnswer(query, search, 1).status).toBe("needs_confirmation");
    const checked = verifyModelAnswer(model("answerable", "abc123 已驗收。", ["S1"]), query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
  });

  it.each([
    ["abc123 驗收了嗎？", "abc123 已驗收通過"],
    ["is abc123 verified?", "abc123 verified by QA on 12/10."],
    ["UED 1.7.4 上線了嗎？", "UED 1.7.4 已上線"],
    ["abc123 驗收了嗎？", "| commit | 驗收 |\n| abc123 | 已驗收 |"],
    ["abc123 驗收了嗎？", "abc123 尚未驗收"],
  ])("stays green when every word is known: %s / %j", (question, text) => {
    const { query, search } = lookUp(question, [text]);
    expect(fixedAnswer(query, search, 1).status).toBe("answerable");
  });

  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收，未發現問題"]],
    ["UED 1.7.4 上線了嗎？", ["## UED 1.7.4\n- 登入修正 已上線", "UED 1.7.4 已上線"]],
  ])("pays for it with amber on words it doesn't know: %s / %j", (question, texts) => {
    const { query, search } = lookUp(question, texts);
    expect(fixedAnswer(query, search, texts.length).status).toBe("needs_confirmation");
  });

  it("quotes the sentence it can't account for", () => {
    const { query, search } = lookUp("is abc123 verified?", ["abc123 verified by QA on 12/10. Reopened on 12/12 after a crash."]);
    expect(fixedAnswer(query, search, 1).answer).toContain("Reopened");
  });
});

describe("sources that disagree are a conflict whatever the model says (S7, fifth review)", () => {
  const texts = ["abc123 已驗收", "abc123 驗收失敗"];

  it.each([
    ["needs_confirmation", ["S1", "S2"]],
    ["not_found", []],
    ["answerable", ["S1"]],
  ])("model %s → conflict, both sources cited", (status, citations) => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", texts);
    const checked = verifyModelAnswer(model(status, "abc123 已驗收。", citations), query, search, docs);
    expect(checked.status).toBe("conflict");
    expect(checked.answer).toBeNull();
    expect(checked.evidence.filter((e) => e.cited)).toHaveLength(2);
  });

  it("claims no conflict when a document changed during the lookup", () => {
    const { query, search, docs } = lookUp("abc123 驗收了嗎？", texts);
    const changed = [docs[0], buildDocument("/m/1.md", "abc123 驗收失敗，已修好重測")];
    const checked = verifyModelAnswer(model("not_found", "", []), query, search, changed);
    expect(checked.status).toBe("needs_confirmation");
    const cited = verifyModelAnswer(model("needs_confirmation", "不確定。", ["S2"]), query, search, changed);
    expect(cited.status).toBe("needs_confirmation");
    expect(cited.notes).toContainEqual({ code: "versionChanged" });
  });
});
