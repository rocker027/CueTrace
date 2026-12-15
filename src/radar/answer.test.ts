import { describe, expect, it } from "vitest";
import { buildPassages, fixedAnswer, parseModelAnswer, verifyModelAnswer } from "./answer";
import { buildDocument, splitBlocks } from "./documents";
import { docA, docB, docElsewhere, REPORT_A } from "./fixtures";
import { buildQuery, searchDocuments } from "./search";

function lookUp(question: string, docs = [docA()]) {
  const query = buildQuery(question);
  const search = searchDocuments(docs, query);
  return { query, search, docs };
}

describe("radar documents", () => {
  it("keeps each list item as a paragraph under its headings", () => {
    const blocks = splitBlocks(REPORT_A);
    expect(blocks.map((b) => b.heading)).toEqual([
      "UED 發版報告 > UED 1.7.4", "UED 發版報告 > UED 1.7.4", "UED 發版報告 > UED 1.7.3",
    ]);
    expect(blocks[1].text).toContain("abc123");
  });

  it("gives paragraphs stable ids and the document a content version", () => {
    const a = docA();
    const again = docA();
    expect(a.paragraphs.map((p) => p.id)).toEqual(again.paragraphs.map((p) => p.id));
    expect(a.version).toBe(again.version);
    expect(buildDocument(a.path, REPORT_A + "\n- 補充").version).not.toBe(a.version);
    // Same file name, another folder: another document.
    expect(docElsewhere().name).toBe(a.name);
    expect(docElsewhere().id).not.toBe(a.id);
  });
});

describe("radar search (AC-03)", () => {
  it("finds only the paragraph about the asked hash", () => {
    const { search } = lookUp("新版 abc123 驗了嗎？");
    expect(search.hits.map((h) => h.paragraph.index)).toEqual([2]);
  });

  it("ranks a paragraph about another build of the same version lower and marks it", () => {
    const { search } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？");
    expect(search.hits[0].paragraph.text).toContain("abc123");
    const old = search.hits.find((h) => h.paragraph.text.includes("def456"));
    expect(old?.otherVersions.map((id) => id.value)).toEqual(["def456"]);
    expect(old!.score).toBeLessThan(search.hits[0].score);
  });

  it("reports an asked identifier no document has", () => {
    const { search } = lookUp("abc999 驗了嗎？");
    expect(search.missing.map((id) => id.value)).toEqual(["abc999"]);
  });

  it("finds nothing for an unrelated question", () => {
    expect(lookUp("午餐要吃什麼？").search.hits).toEqual([]);
  });
});

describe("radar fixed answers (AC-03)", () => {
  it("quotes that the new build is only merged, never that it passed", () => {
    const { query, search } = lookUp("新版 abc123 驗了嗎？");
    const result = fixedAnswer(query, search, 1);
    expect(result.status).toBe("needs_confirmation");
    expect(result.answer).toContain("尚未驗收");
    expect(result.answer).not.toContain("通過");
    expect(result.evidence[0]).toMatchObject({ cited: true, docName: "release-report.md", index: 2 });
    expect(result.notes).toContainEqual({ code: "notFromModel" });
  });

  it("says nothing was found, and why, instead of saying it wasn't done", () => {
    const { query, search } = lookUp("abc999 驗了嗎？");
    const result = fixedAnswer(query, search, 1);
    expect(result.status).not.toBe("answerable");
    expect(result.notes).toContainEqual({ code: "missingIdentifier", value: "abc999" });
    const none = lookUp("午餐要吃什麼？");
    expect(fixedAnswer(none.query, none.search, 1)).toMatchObject({ status: "not_found", answer: null });
    const empty = lookUp("abc123 驗了嗎？", []);
    expect(fixedAnswer(empty.query, empty.search, 0)).toMatchObject({ status: "not_found", notes: [{ code: "noDocuments" }] });
  });

  it("lists and quotes both sources when they disagree", () => {
    const { query, search } = lookUp("abc123 驗了嗎？", [docA(), docB()]);
    const result = fixedAnswer(query, search, 2);
    expect(result.status).toBe("needs_confirmation");
    expect(result.answer).toBe("abc123 驗收通過（QA 小李）\n新版 abc123：只有 PR #42 合併，尚未驗收");
    const cited = result.evidence.filter((e) => e.cited);
    expect(new Set(cited.map((e) => e.docName))).toEqual(new Set(["release-report.md", "qa-log.md"]));
  });

  it("only quotes when the question asks about a state", () => {
    const { query, search } = lookUp("abc123 是誰負責的？");
    expect(fixedAnswer(query, search, 1).status).toBe("needs_confirmation");
  });
});

describe("radar model answers", () => {
  it("reads the model's JSON, also inside a code fence", () => {
    expect(parseModelAnswer('```json\n{"status":"answerable","answer":"x","citations":["s1"],"unconfirmed":[]}\n```'))
      .toEqual({ status: "answerable", answer: "x", citations: ["S1"], unconfirmed: [] });
    expect(parseModelAnswer("sorry")).toBeNull();
    expect(parseModelAnswer('{"status":"maybe"}')).toBeNull();
  });

  it("labels passages in hit order and sends them as text only", () => {
    const { search } = lookUp("新版 abc123 驗了嗎？");
    const passages = buildPassages(search.hits);
    expect(passages[0]).toMatchObject({ label: "S1", docName: "release-report.md" });
    expect(Object.keys(passages[0]).sort()).toEqual(["docName", "heading", "label", "text", "version"]);
  });

  it("won't call it confirmed when it cites a paragraph about another build", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？");
    const old = `S${search.hits.findIndex((h) => h.paragraph.text.includes("def456")) + 1}`;
    const result = verifyModelAnswer(
      { status: "answerable", answer: "abc123 只合併了 PR #42，還沒驗收。舊版 1.7.4 的 def456 才驗過。多的一句。", citations: ["S1", old], unconfirmed: ["驗收日期未定"] },
      query, search, docs,
    );
    // The def456 paragraph is about another build: citing it as proof makes the answer unconfirmed.
    expect(result.status).toBe("needs_confirmation");
    expect(result.notes).toContainEqual({ code: "otherVersionCited", value: "def456" });
    // A status answer is shown in the source's words, never the model's.
    expect(result.answer).toBe("新版 abc123：只有 PR #42 合併，尚未驗收");
    expect(result.source).toBe("fixed");
    expect(result.notes).toContainEqual({ code: "model", text: "驗收日期未定" });
  });

  it("quotes a clean answer's source, with nothing against it, and is still not green", () => {
    const { query, search, docs } = lookUp("新版 abc123 驗了嗎？");
    const result = verifyModelAnswer(
      { status: "answerable", answer: "abc123 只合併了 PR #42，尚未驗收。", citations: ["S1"], unconfirmed: [] },
      query, search, docs,
    );
    expect(result.status).toBe("needs_confirmation");
    expect(result.notes.filter((n) => n.code !== "model")).toEqual([]);
    expect(result.answer).toBe("新版 abc123：只有 PR #42 合併，尚未驗收");
    expect(result.evidence.filter((e) => e.cited).map((e) => e.index)).toEqual([2]);
  });

  it("never lets the new build pass on the old build's evidence", () => {
    const { query, search, docs } = lookUp("UED 1.7.4 的 abc123 驗收了嗎？");
    const s2 = `S${search.hits.findIndex((h) => h.paragraph.text.includes("def456")) + 1}`;
    const result = verifyModelAnswer(
      { status: "answerable", answer: "新版已驗收通過。", citations: [s2], unconfirmed: [] },
      query, search, docs,
    );
    expect(result.status).toBe("needs_confirmation");
    expect(result.notes).toContainEqual({ code: "missingIdentifier", value: "abc123" });
  });

  it("flags identifiers, citations and documents it can't back up", () => {
    const { query, search, docs } = lookUp("新版 abc123 驗了嗎？");
    const invented = verifyModelAnswer(
      { status: "answerable", answer: "abc123 在 PR #77 驗過。", citations: ["S1", "S9"], unconfirmed: [] },
      query, search, docs,
    );
    expect(invented.status).toBe("needs_confirmation");
    expect(invented.notes).toContainEqual({ code: "unverifiedIdentifier", value: "#77" });
    expect(invented.notes).toContainEqual({ code: "citationInvalid" });

    const changed = buildDocument(docs[0].path, REPORT_A + "\n- 新增一行");
    const stale = verifyModelAnswer(
      { status: "answerable", answer: "abc123 尚未驗收。", citations: ["S1"], unconfirmed: [] },
      query, search, [changed],
    );
    expect(stale.notes).toContainEqual({ code: "versionChanged" });
    expect(stale.status).toBe("needs_confirmation");
  });

  it("quotes both sides instead of a one-sided answer when the sources disagree", () => {
    const { query, search, docs } = lookUp("abc123 驗了嗎？", [docA(), docB()]);
    const s = `S${search.hits.findIndex((h) => h.doc.name === "qa-log.md") + 1}`;
    const result = verifyModelAnswer(
      { status: "answerable", answer: "abc123 驗收通過。", citations: [s], unconfirmed: [] },
      query, search, docs,
    );
    expect(result).toMatchObject({
      status: "needs_confirmation",
      answer: "abc123 驗收通過（QA 小李）\n新版 abc123：只有 PR #42 合併，尚未驗收",
      source: "fixed",
    });
    expect(result.evidence.filter((e) => e.cited)).toHaveLength(2);
  });

  it("does not show a model's conflict that one source can't back", () => {
    const { query, search, docs } = lookUp("新版 abc123 驗了嗎？");
    const result = verifyModelAnswer({ status: "conflict", answer: "說法不一。", citations: ["S1"], unconfirmed: [] }, query, search, docs);
    expect(result.status).toBe("needs_confirmation");
    expect(result.notes).toContainEqual({ code: "answerUnsupported" });
    expect(result.answer).not.toContain("說法不一");
  });
});

describe("radar documents from elsewhere (AC-07)", () => {
  it("only ever searches the documents added for this meeting", () => {
    const { search } = lookUp("abc123 驗了嗎？", [docA()]);
    expect(search.hits.every((h) => h.doc.path.startsWith("/meeting/a/"))).toBe(true);
  });
});
