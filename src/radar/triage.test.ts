import { describe, expect, it } from "vitest";
import { triageSentence, type TriageConfig } from "./triage";

const config: TriageConfig = { selfNames: ["Rocker", "洛克"], otherNames: ["阿明"] };
const route = (s: string) => triageSentence(s, config)?.route ?? null;

describe("radar triage", () => {
  it("looks up a question that names the user, at the start or the end", () => {
    expect(triageSentence("Rocker，新版驗了嗎？", config)).toEqual({
      route: "auto",
      question: "新版驗了嗎？",
      addressee: { kind: "self", name: "rocker" },
    });
    expect(route("新版驗了嗎，Rocker？")).toBe("auto");
    expect(triageSentence("新版驗了嗎，Rocker？", config)?.question).toBe("新版驗了嗎？");
    expect(route("那 Rocker，1.7.4 有沒有驗")).toBe("auto");
    expect(route("好，Rocker，新版測了嗎")).toBe("auto");
    expect(route("rocker 你那邊 abc123 驗了嗎")).toBe("auto");
    expect(route("@Rocker abc123 呢？")).toBe("auto");
    expect(route("洛克，PR #42 合併了嗎")).toBe("auto");
  });

  it("looks up a request that names the user, without a question form", () => {
    expect(route("Rocker，說一下 1.7.4 的狀態")).toBe("auto");
    expect(route("Rocker, tell me where 1.7.4 stands")).toBe("auto");
  });

  it("ignores a question to someone else", () => {
    expect(route("Kevin，新版驗了嗎？")).toBe("ignore");
    expect(route("小王，你那邊好了嗎？")).toBe("ignore");
    expect(route("阿明 你那邊驗了嗎")).toBe("ignore");
    expect(route("陳經理，這版可以上線嗎？")).toBe("ignore");
  });

  it("only lists a question that names no one", () => {
    expect(route("新版驗了嗎？")).toBe("hint");
    expect(route("1.7.4 是不是已經上線")).toBe("hint");
    // An upper-case code before a comma is not a person.
    expect(route("UED，1.7.4 驗了嗎？")).toBe("hint");
    expect(route("所以，這版有沒有測")).toBe("hint");
    // "Rockers" is not "Rocker".
    expect(route("Rockers are fast, right?")).toBe("hint");
  });

  it("leaves statements and bare calls alone", () => {
    expect(route("我們下週再看。")).toBeNull();
    expect(route("Rocker，謝謝")).toBeNull();
    expect(route("Rocker？")).toBeNull();
    expect(route("")).toBeNull();
  });

  it("works without any names set up", () => {
    const empty: TriageConfig = { selfNames: [], otherNames: [] };
    expect(triageSentence("Rocker，新版驗了嗎？", empty)?.route).toBe("hint");
  });
});
