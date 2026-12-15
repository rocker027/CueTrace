import { describe, expect, it } from "vitest";
import { fixedAnswer, verifyModelAnswer } from "./answer";
import { buildDocument } from "./documents";
import { buildQuery, searchDocuments } from "./search";

type ModelReply = Parameters<typeof verifyModelAnswer>[0];

function lookUp(question: string, texts: string[]) {
  const docs = texts.map((t, i) => buildDocument(`/m/${i}.md`, t));
  const query = buildQuery(question);
  return { query, search: searchDocuments(docs, query), docs };
}

function citingAll(status: ModelReply["status"], answer: string, hitCount: number): ModelReply {
  return { status, answer, citations: Array.from({ length: hitCount }, (_, i) => `S${i + 1}`), unconfirmed: [] };
}

describe("sources that agree are quoted once, not side by side", () => {
  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 驗收未被退回"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 驗收沒有失敗"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 驗收無阻塞"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 驗收沒卡住"]],
    ["is abc123 verified?", ["abc123 verified by QA", "abc123 QA: no issues"]],
    ["is abc123 verified?", ["abc123 verified", "abc123 verification never failed"]],
    ["is abc123 verified?", ["abc123 verified", "abc123 QA not blocked"]],
    ["is abc123 tested?", ["abc123 tested", "abc123 test: no failures"]],
    ["is abc123 verified?", ["abc123 passed to QA", "abc123 not verified yet"]],
    ["abc123 驗收了嗎？", ["abc123 已合併 QA", "abc123 尚未驗收"]],
    ["is abc123 released?", ["abc123 deployed to staging", "abc123 not released yet"]],
    ["abc123 上線了嗎？", ["abc123 已部署測試環境", "abc123 尚未上線"]],
    ["is abc123 released?", ["abc123 merged to release", "abc123 not released yet"]],
    ["abc123 上線了嗎？", ["abc123 已部署 staging", "abc123 尚未上線"]],
    ["is abc123 deployed?", ["abc123 deployed to staging", "abc123 not deployed to prod"]],
    ["abc123 驗收通過了嗎？", ["abc123 測試通過", "abc123 尚未驗收"]],
    ["has abc123 passed verification?", ["abc123 test passed", "abc123 not verified yet"]],
    ["abc123 上線完成了嗎？", ["abc123 合併已完成", "abc123 尚未上線"]],
    ["abc123 驗收通過了嗎？", ["abc123 已驗收，未通過", "abc123 驗收未通過"]],
    ["abc123 驗收通過了嗎？", ["abc123 已驗收，不通過", "abc123 驗收失敗"]],
    ["abc123 驗收通過了嗎？", ["abc123 已驗收，未通過", "abc123 尚未通過驗收"]],
    ["abc123 驗收通過了嗎？", ["- abc123 驗收：已完成，結果：不通過\n- abc123 驗收未通過，退回修正"]],
    ["abc123 測試通過了嗎？", ["abc123 測試已完成，不通過", "abc123 測試失敗"]],
    ["did abc123 pass testing?", ["abc123 testing completed, not passed", "abc123 test failed"]],
    ["abc123 上線完成了嗎？", ["abc123 已上線，未完成", "abc123 上線未完成"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收，未通過", "abc123 驗收未通過"]],
    ["is abc123 verified?", ["abc123 verified, not passed", "abc123 verification failed"]],
    ["abc123 測試了嗎？", ["abc123 測試已完成，不通過", "abc123 測試失敗"]],
  ])("%s / %j", (question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    const fixed = fixedAnswer(query, search, docs.length);
    expect(fixed.status).toBe("needs_confirmation");
    expect(fixed.answer?.split("\n")).toHaveLength(1);
    for (const status of ["answerable", "needs_confirmation"] as const) {
      const checked = verifyModelAnswer(citingAll(status, "abc123 已驗收。", search.hits.length), query, search, docs);
      expect(checked.status).toBe("needs_confirmation");
      expect(checked.answer?.split("\n")).toHaveLength(1);
    }
  });
});

describe("sources that disagree are both quoted on an amber card", () => {
  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 驗收失敗"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 未驗收"]],
    ["abc123 上線了嗎？", ["abc123 已上線", "abc123 尚未上線"]],
    ["is abc123 released?", ["abc123 released to production", "abc123 not released yet"]],
    ["abc123 上線了嗎？", ["abc123 已部署正式環境", "abc123 尚未上線"]],
    ["PR #42 合併了嗎？", ["PR #42 已合併", "PR #42 未合併"]],
    ["is abc123 verified?", ["abc123 verified by QA", "abc123 failed QA"]],
    ["is abc123 verified?", ["abc123 verified by QA", "abc123 not verified"]],
    ["abc123 驗收了嗎？", ["abc123 驗收通過（QA 小李）", "abc123 尚未驗收"]],
    ["abc123 驗收通過了嗎？", ["abc123 驗收通過", "abc123 驗收未通過"]],
    ["is abc123 deployed?", ["abc123 deployed", "abc123 not deployed"]],
    ["abc123 測試通過了嗎？", ["abc123 測試通過", "abc123 測試失敗"]],
    ["abc123 驗收了嗎？", ["abc123 已驗收，已完成", "abc123 驗收失敗"]],
  ])("%s / %j", (question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    const shown = { status: "needs_confirmation", answer: texts.join("\n"), source: "fixed" };
    const fixed = fixedAnswer(query, search, docs.length);
    expect(fixed).toMatchObject(shown);
    expect(fixed.evidence.filter((e) => e.cited)).toHaveLength(2);
    for (const status of ["answerable", "needs_confirmation", "conflict", "not_found"] as const) {
      const checked = verifyModelAnswer(citingAll(status, "請看出處。", search.hits.length), query, search, docs);
      expect(checked, status).toMatchObject(shown);
      expect(checked.evidence.filter((e) => e.cited)).toHaveLength(2);
    }
  });

  const LONG = "abc123 登入逾時修正（iOS 與 Android 兩端，含 API 逾時重試機制、錯誤提示文案調整、埋點事件補齊、單元測試補齊、設定頁調整、說明文件更新、相關回歸項目、效能量測與監控告警設定，由小李與小王共同負責）";

  it.each([
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正。驗收未通過。原因：API 逾時。負責人：小李。"], "已驗收", "驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "- abc123 登入逾時修正\n  驗收：未通過\n  原因：API 逾時\n  負責人：小李"], "已驗收", "驗收：未通過"],
    ["abc123 驗收了嗎？", ["abc123 登入逾時修正。驗收通過。測試人員：小李。備註：無。", "abc123 驗收未通過"], "驗收通過", "驗收未通過"],
    ["is abc123 verified?", ["abc123 verified by QA", "abc123 login timeout fix. Verification failed. Cause: API timeout. Owner: Lee."], "verified by QA", "Verification failed"],
    ["abc123 測試了嗎？", ["abc123 測試通過", "abc123（登入）\n測試結果：失敗\n環境：UAT\n負責人：小李"], "測試通過", "測試結果：失敗"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", `${LONG}，經 QA 小組於 12/14 下午複驗後判定驗收未通過`], "已驗收", "判定驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", `${LONG}驗收未通過。原因：API 逾時。`], "已驗收", "驗收未通過"],
    ["abc123 驗收了嗎？", [`${LONG}，經 QA 小組於 12/14 下午複驗後判定驗收通過`, "abc123 驗收未通過"], "判定驗收通過", "驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正\n驗收：未通過\n原因：API 逾時\n負責人：小李\ndef456 驗收未通過"], "已驗收", "驗收：未通過"],
    ["abc123 驗收了嗎？", ["abc123 登入逾時修正\n驗收：通過\n測試人員：小李\n備註：無\ndef456 已驗收", "abc123 驗收未通過"], "驗收：通過", "驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正。12.14 驗收未通過。"], "已驗收", "12.14 驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正（PR #42）。#42 驗收未通過。"], "已驗收", "#42 驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 登入逾時修正。12.14 驗收通過。", "abc123 驗收未通過"], "12.14 驗收通過", "驗收未通過"],
    ["is abc123 verified?", ["abc123 verified by QA", "abc123 login timeout fix. 1.7.4 verification failed."], "verified by QA", "1.7.4 verification failed"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正。驗收未通過。原因：API 逾時。負責人：小李。\ndef456 已修正。驗收未通過。"], "已驗收", "驗收未通過"],
    ["abc123 驗收了嗎？", ["abc123 已驗收", "abc123 登入逾時修正。驗收未通過。原因：API 逾時。負責人：小李。def456 也驗收未通過。"], "已驗收", "驗收未通過"],
  ])("keeps each side's yes or no in its line: %s / %j", (question, texts, yes, no) => {
    const { query, search, docs } = lookUp(question, texts);
    const answers = [
      fixedAnswer(query, search, docs.length).answer,
      ...(["answerable", "needs_confirmation", "conflict", "not_found"] as const)
        .map((status) => verifyModelAnswer(citingAll(status, "請看出處。", search.hits.length), query, search, docs).answer),
    ];
    for (const answer of answers) {
      const [first, second, ...rest] = (answer ?? "").split("\n");
      expect(rest).toEqual([]);
      expect(first).toContain(yes);
      expect(second).toContain(no);
      expect(answer).not.toContain("def456");
    }
  });

  it.each([
    [["abc123 已驗收", "abc123 登入修正。驗收未通過。後來修正後已通過。負責人：小李。"], 1, ["驗收未通過", "後來修正後已通過"]],
    [["abc123 已驗收", "abc123 login fix. Verification failed. Fixed and passed on 12/14. Owner: Lee."], 1, ["Verification failed", "Fixed and passed on 12/14"]],
    [["abc123 登入逾時修正。驗收通過。\ndef456 已修正。驗收未通過。", "abc123 驗收未通過"], 0, ["驗收通過"]],
  ])("keeps a later take-back and leaves out another id's lines: %j", (texts, side, shown) => {
    const question = texts[0].includes("login") || texts[1].includes("login") ? "is abc123 verified?" : "abc123 驗收了嗎？";
    const { query, search, docs } = lookUp(question, texts);
    const line = fixedAnswer(query, search, docs.length).answer?.split("\n")[side] ?? "";
    for (const words of shown) expect(line).toContain(words);
    if (side === 0) expect(line).not.toContain("未通過");
  });
});

describe("a model's not-found does not hide a source that names what was asked", () => {
  const notFound: ModelReply = { status: "not_found", answer: "文件中沒有找到。", citations: [], unconfirmed: [] };

  it.each([
    ["abc123 驗收了嗎？", "| commit | 驗收 |\n| --- | --- |\n| abc123 | ✅ |", "✅"],
    ["abc123 驗收了嗎？", "| commit | 驗收 |\n| --- | --- |\n| abc123 | 通過 |", "通過"],
    ["abc123 驗收了嗎？", "| commit | 驗收日 |\n| --- | --- |\n| abc123 | 12/10 |", "12/10"],
    ["is abc123 verified?", "| commit | QA |\n| --- | --- |\n| abc123 | OK |", "OK"],
    ["abc123 驗收了嗎？", "| commit | 驗收 |\n| --- | --- |\n| abc123 | 已完成 |", "已完成"],
    ["abc123 回滾了嗎？", "abc123 已於 12/13 回滾", "回滾"],
    ["was abc123 reverted?", "abc123 was reverted on 12/13", "reverted"],
    ["is PR #42 approved?", "PR #42 approved by PM", "approved"],
    ["abc123 被退回了嗎？", "abc123 被 PM 退回", "退回"],
    ["PR #42 review 了嗎？", "PR #42 已 review", "review"],
    ["abc123 驗收了嗎？", "abc123 已合併", "已合併"],
    ["abc123 跟 def456 驗收了嗎？", "| commit | 驗收 |\n| --- | --- |\n| abc123 | ✅ |\n| def456 | ✅ |", "abc123 | ✅"],
    ["abc123 和 def456 驗收了嗎？", "- abc123 已驗收\n- def456 已驗收", "abc123 已驗收"],
    ["1.7.4 的 abc123 驗收了嗎？", "UED 1.7.4 發版清單\n\n- abc123 已驗收", "abc123 已驗收"],
    ["are abc123 and def456 verified?", "- abc123: verified by QA\n- def456: verified by QA", "verified by QA"],
  ])("%s / %j", (question, text, quoted) => {
    const { query, search, docs } = lookUp(question, [text]);
    const fixed = fixedAnswer(query, search, 1);
    const checked = verifyModelAnswer(notFound, query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.source).toBe("fixed");
    expect(checked.answer).toContain(quoted);
    expect(checked.notes.map((n) => n.code)).toContain("answerUnsupported");
    expect(fixed.status).toBe("needs_confirmation");
  });

  it.each([
    ["Android 登入逾時修正的 abc123 跟 def456 上線前驗收通過了嗎？", "abc123 ✅"],
    ["did the Android login timeout fix abc123 and def456 pass QA verification before the release?", "abc123 ✅"],
  ])("sends the rows naming each asked id to the model even when other paragraphs outscore them: %s", (question, quoted) => {
    const crowded = question.startsWith("did")
      ? ["Android login timeout fix: QA verification plan before the release, pass criteria agreed.", "Android login timeout fix: the release needs QA verification to pass first.", "Login timeout fix on Android: QA verification before the release must pass.", "Android login timeout fix should pass QA verification before the release."]
      : ["Android 登入逾時修正：上線前需要驗收通過。", "Android 登入逾時修正的驗收計畫：上線前通過。", "登入逾時修正（Android）上線前驗收通過標準已確認。", "Android 登入逾時修正上線前要驗收通過才可以上線。"];
    const { query, search, docs } = lookUp(question, [[...crowded, "- abc123 ✅\n- def456 ✅"].join("\n\n")]);
    expect(search.hits.map((h) => h.paragraph.text).join("\n")).toContain("abc123");
    const checked = verifyModelAnswer(notFound, query, search, docs);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.answer).toContain(quoted);
  });

  it.each([
    ["abc999 驗收了嗎？", ["abc123 已驗收", "def456 已驗收"]],
    ["abc123 跟 abc999 驗收了嗎？", ["abc123 已驗收"]],
  ])("stays not found when no document names %s", (question, texts) => {
    const { query, search, docs } = lookUp(question, texts);
    expect(verifyModelAnswer(notFound, query, search, docs).status).toBe("not_found");
  });
});
