import { describe, expect, it } from "vitest";
import { extractIdentifiers } from "./identifiers";
import { sentenceKey, splitSentences } from "./text";

const values = (text: string) => extractIdentifiers(text).map((id) => `${id.kind}:${id.value}`);

describe("radar identifiers", () => {
  it("finds versions, PRs, hashes, tickets and codes, also against Chinese text", () => {
    expect(values("升級到UED1.7.4版，PR #42 合併了 abc123，對應 TKT-48")).toEqual([
      "ticket:TKT-48", "pr:#42", "version:1.7.4", "hash:abc123", "code:UED",
    ]);
  });

  it("normalises how they are written", () => {
    expect(values("v2.0.1")).toEqual(["version:2.0.1"]);
    expect(values("PR 42 and pr#7")).toEqual(["pr:#42", "pr:#7"]);
    expect(values("Commit ABC123F")).toContain("hash:abc123f");
    expect(values("tkt-48")).toEqual(["ticket:TKT-48"]);
  });

  it("keeps a version whole at a sentence end and apart from its neighbours", () => {
    expect(values("新版是 1.7.4.")).toEqual(["version:1.7.4"]);
    expect(values("1.7.4 跟 1.7.3")).toEqual(["version:1.7.4", "version:1.7.3"]);
  });

  it("does not take words or plain numbers for hashes", () => {
    expect(values("deface 123456")).toEqual([]);
    expect(values("OK, PR")).toEqual([]);
  });
});

describe("radar sentences", () => {
  it("never splits inside a version", () => {
    expect(splitSentences("Rocker，1.7.4 驗了嗎？還有 v2.0 呢? OK. Thanks")).toEqual([
      "Rocker，1.7.4 驗了嗎？", "還有 v2.0 呢?", "OK.", "Thanks",
    ]);
  });

  it("gives a sentence the same key however it is punctuated", () => {
    expect(sentenceKey("Rocker，新版驗了嗎？")).toBe(sentenceKey("rocker 新版驗了嗎"));
  });
});
