// Green and conflict rest on every document, not only the cited ones (S8,
// sixth review): a document added, removed or edited while the model answered
// leaves the card amber, and a fallback quotes the documents as they are now.
import { describe, expect, it } from "vitest";
import { verifyModelAnswer } from "./answer";
import { buildDocument } from "./documents";
import { buildQuery, searchDocuments } from "./search";

const QUESTION = "abc123 驗收了嗎？";
const green: Parameters<typeof verifyModelAnswer>[0] = { status: "answerable", answer: "abc123 已驗收通過。", citations: ["S1"], unconfirmed: [] };

function lookUpThenChange(before: Record<string, string>, after: Record<string, string>) {
  const docs = Object.entries(before).map(([path, text]) => buildDocument(path, text));
  const query = buildQuery(QUESTION);
  const search = searchDocuments(docs, query);
  const docsNow = Object.entries(after).map(([path, text]) => buildDocument(path, text));
  return { query, search, docsNow };
}

describe("a document that changed during a lookup (S8)", () => {
  it("is never green when an uncited document was edited", () => {
    const { query, search, docsNow } = lookUpThenChange(
      { "/m/a.md": "abc123 已驗收通過", "/m/b.md": "abc123 已驗收通過" },
      { "/m/a.md": "abc123 已驗收通過", "/m/b.md": "abc123 已驗收通過。後來被 PM 退回" },
    );
    const checked = verifyModelAnswer(green, query, search, docsNow);
    expect(checked.status).toBe("needs_confirmation");
    expect(checked.notes).toContainEqual({ code: "versionChanged" });
  });

  it("is never green when a document was added or removed", () => {
    const changes: Record<string, string>[] = [{ "/m/a.md": "abc123 已驗收通過", "/m/c.md": "abc123 未驗收" }, {}];
    for (const after of changes) {
      const { query, search, docsNow } = lookUpThenChange({ "/m/a.md": "abc123 已驗收通過" }, after);
      expect(verifyModelAnswer(green, query, search, docsNow).status).toBe("needs_confirmation");
    }
  });

  it("does not make a conflict out of sources that changed", () => {
    const before = { "/m/a.md": "abc123 已驗收通過", "/m/b.md": "abc123 未驗收" };
    const after = { "/m/a.md": "abc123 已驗收通過", "/m/b.md": "abc123 已驗收通過" };
    const { query, search, docsNow } = lookUpThenChange(before, after);
    for (const model of [green, { ...green, status: "conflict" as const }, { ...green, status: "conflict" as const, citations: ["S1", "S2"] }]) {
      const checked = verifyModelAnswer(model, query, search, docsNow);
      expect(checked.status, model.status).toBe("needs_confirmation");
      expect(checked.answer?.split("\n"), model.status).toHaveLength(1);
    }
  });

  it("still quotes both sides when nothing changed", () => {
    const docs = { "/m/a.md": "abc123 已驗收通過", "/m/b.md": "abc123 未驗收" };
    const { query, search, docsNow } = lookUpThenChange(docs, docs);
    expect(verifyModelAnswer(green, query, search, docsNow)).toMatchObject({
      status: "needs_confirmation", answer: "abc123 已驗收通過\nabc123 未驗收",
    });
  });
});
