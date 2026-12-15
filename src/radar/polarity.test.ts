import { describe, expect, it } from "vitest";
import { asksAboutStatus, dissents, isYesNoQuestion, polarityOf, saysPlainly, statusOf, titleDoubts, topicsOf } from "./polarity";

describe("radar polarity: done or not", () => {
  it.each([
    "abc123 尚未驗收", "abc123 未驗收", "abc123 沒有通過驗收", "abc123 没有通过验收", "abc123 未能通過", "abc123 無法通過",
    "abc123 還沒被驗收", "abc123 不算完成", "abc123 驗收失敗", "只有 PR #42 合併，尚未驗收",
    "abc123 not released", "abc123 not done", "abc123 unverified", "abc123 hasn't been verified", "abc123 hasn’t been verified",
    "abc123 not yet", "abc123 failed QA", "abc123 is blocked",
  ])("negative: %s", (s) => expect(polarityOf(s)).toBe("negative"));

  it.each([
    "abc123 已驗收通過", "abc123 已验收", "def456：QA 已驗收通過", "abc123 驗收通過，沒問題", "abc123 passed", "abc123 verified", "1.7.4 released",
    "PR #42 merged", "abc123 已合併",
  ])("positive: %s", (s) => expect(polarityOf(s)).toBe("positive"));

  it.each([
    "abc123 abandoned", "abc123 bypassed checks", "是否已通過？", "abc123 驗收通過了嗎", "abc123 已驗收，但不是全部", "abc123 合併了",
    "abc123 已驗收，尚未上線", "abc123 passed, 0 failed", "",
  ])("unknown: %s", (s) => expect(polarityOf(s)).toBeNull());

  // Review round 3 (B4): what has not happened yet, or happens only if, is no yes.
  it.each([
    "abc123 待驗", "abc123 pending review", "abc123 待通過驗收", "abc123 預計下週通過驗收", "需要通過 QA 驗收才能上線",
    "abc123 等待驗收通過後上線", "若驗收通過就上線", "abc123 to be verified next week", "abc123 will be verified",
    "abc123 needs to be verified again", "abc123 should be verified", "abc123 no longer verified",
    "abc123 merged without being verified", "abc123 awaiting QA, verified build pending", "驗收通過率 60%",
  ])("not yet, or only if: %s", (s) => expect(polarityOf(s)).toBeNull());

  it("knows a question about a state from any other question", () => {
    expect(asksAboutStatus("abc123 驗了嗎？")).toBe(true);
    expect(asksAboutStatus("is 1.7.4 released?")).toBe(true);
    expect(asksAboutStatus("who owns abc123?")).toBe(false);
    expect(asksAboutStatus("was it abandoned?")).toBe(false);
    expect(asksAboutStatus("這個經驗怎麼看？")).toBe(false);
    expect(asksAboutStatus("預測什麼時候好？")).toBe(false);
    expect(asksAboutStatus("abc123 部署了嗎？")).toBe(true);
  });

  it("knows a yes-or-no question from any other", () => {
    for (const q of ["abc123 回滾了嗎？", "review 過了沒", "abc123 有沒有回滾", "Alex, did we roll back abc123?", "Is abc123 live?"]) {
      expect(isYesNoQuestion(q), q).toBe(true);
    }
    for (const q of ["誰負責 abc123？", "what did we ship in 1.7.4?", "abc123 什麼時候上線？"]) {
      expect(isYesNoQuestion(q), q).toBe(false);
    }
  });
});

describe("radar status: only what the question asks about", () => {
  it("reads only the clauses about the asked state", () => {
    expect(statusOf("abc123 已驗收，尚未上線", topicsOf("驗收了嗎"))).toBe("positive");
    expect(statusOf("abc123 已驗收，尚未上線", topicsOf("上線了嗎"))).toBe("negative");
    expect(statusOf("abc123 code review 已通過，QA 待排", topicsOf("QA 驗收了嗎"))).toBeNull();
    expect(statusOf("abc123 code review 已通過", topicsOf("QA 驗收了嗎"))).toBeNull();
    expect(statusOf("abc123 passed, 0 failed", topicsOf("abc123 verified?"))).toBeNull();
    expect(statusOf("是的。", topicsOf("驗收了嗎"))).toBeNull();
    expect(statusOf("abc123 已驗收通過", topicsOf("誰負責"))).toBeNull();
  });

  it("reads every clause about the asked state, on every line", () => {
    expect(statusOf("abc123 已驗收。後續發現問題已回滾，重新待驗。", topicsOf("驗收了嗎"))).toBeNull();
    expect(statusOf("| abc123 | 已驗收 |\n| def456 | 未驗收 |", topicsOf("驗收了嗎"))).toBeNull();
    const aboutDef = (clause: string) => clause.includes("def456");
    expect(statusOf("| abc123 | 已驗收 |\n| def456 | 未驗收 |", topicsOf("驗收了嗎"), aboutDef)).toBe("positive");
  });
});

describe("radar plainness: only known words make green", () => {
  const names = (clause: string) => (clause.toLowerCase().includes("abc123") ? ["abc123"] : []);

  it.each([
    "abc123 已驗收通過", "abc123 verified by QA on 12/10.", "abc123 驗收通過，沒問題", "abc123 已驗收，尚未上線",
    "abc123 尚未驗收", "abc123 hasn't been verified yet", "PR 已合併，QA 待驗", "abc123 已驗收（12/10~12/12）",
    "- [x] abc123 已驗收", "1. abc123 已驗收 ✅", "| abc123 | `已驗收` |",
  ])("plain: %s", (text) => expect(saysPlainly(text, names)).toBe(true));

  it.each([
    "abc123 verified. Escalated on 12/12.", "abc123 驗收通過條件為 QA 簽核", "abc123 已驗收，未發現問題", "abc123 已驗收，負責人小王",
    // A platform or an environment is a scope, not a filler (S10, sixth review).
    "abc123 Android 已驗收", "abc123 deployed to dev", "abc123 web 已上線",
    // A sign that is not a check mark, or an open task box.
    "abc123 已驗收 ✕", "abc123 × 已驗收", "~~abc123 已驗收~~", "- [ ] abc123 已驗收", "abc123 已驗收 → 重測",
  ])("not plain: %s", (text) => expect(saysPlainly(text, names)).toBe(false));

  it("takes a platform the question names as a name", () => {
    const withAndroid = (clause: string) => [...names(clause), "android"];
    expect(saysPlainly("abc123 Android 已驗收", withAndroid)).toBe(true);
  });

  it("reads a title only for what speaks against what is under it", () => {
    for (const title of ["UED 發版報告 > UED 1.7.4", "| commit | 驗收 |", "Release Notes", "驗收紀錄"]) expect(titleDoubts(title), title).toBe(false);
    for (const title of ["已回滾", "僅 iOS", "Android 下週", "REOPENED", "NG", "⛔ Blocked", "Rejected", "待驗收", "被否決項目"]) {
      expect(titleDoubts(title), title).toBe(true);
    }
  });

  it("hears a no even with a wait or a later in the same clause", () => {
    expect(dissents("abc123 已驗收，之後被 PM 打回。")).toBe(true);
    expect(dissents("abc123 verified. Rejected by PM pending fixes.")).toBe(true);
    expect(dissents("abc123 verified. Reopened on 12/12.")).toBe(true);
    expect(dissents("abc123 已驗收，之後被 PM 否決")).toBe(true);
    expect(dissents("abc123 已驗收，尚未上線")).toBe(false);
  });
});
