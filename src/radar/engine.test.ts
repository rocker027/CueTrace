import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RADAR_SETTINGS, useRadarStore } from "../stores/radarStore";
import type { RadarAnswerRequest } from "./answer";
import { LOOKUP_TIMEOUT_MS, MAX_CONCURRENT_LOOKUPS, RadarEngine, REPEAT_WINDOW_MS, type RadarLine } from "./engine";
import { docA, docB } from "./fixtures";

interface Pending {
  request: RadarAnswerRequest;
  resolve: (raw: string) => void;
  reject: (err: unknown) => void;
}

let clock = 0;
let ids = 0;
let pending: Pending[] = [];
let timers: { fn: () => void; at: number; handle: number }[] = [];
const cancel = vi.fn();

function engine() {
  return new RadarEngine({
    answer: (request) => new Promise((resolve, reject) => pending.push({ request, resolve, reject })),
    cancel,
    knownNames: () => ["阿明"],
    now: () => clock,
    newId: () => `id${++ids}`,
    setTimer: (fn, ms) => {
      const handle = ++ids;
      timers.push({ fn, at: clock + ms, handle });
      return handle;
    },
    clearTimer: (handle) => {
      timers = timers.filter((t) => t.handle !== handle);
    },
  });
}

function advance(ms: number) {
  clock += ms;
  const due = timers.filter((t) => t.at <= clock);
  timers = timers.filter((t) => t.at > clock);
  due.forEach((t) => t.fn());
}

let lineNo = 0;
function line(text: string, opts: Partial<RadarLine> = {}): RadarLine {
  return { id: `acc_${++lineNo}`, text, speaker: "Them", timestamp_ms: clock, is_final: true, ...opts };
}

const reply = (citation = "S1", answer = "abc123 只合併了 PR #42，尚未驗收。") =>
  JSON.stringify({ status: "answerable", answer, citations: [citation], unconfirmed: [] });

const flush = () => new Promise((r) => setTimeout(r, 0));
const cards = () => useRadarStore.getState().cards;
const card = (id: string) => cards().find((c) => c.id === id)!;

beforeEach(() => {
  clock = 1_000_000;
  ids = 0;
  lineNo = 0;
  pending = [];
  timers = [];
  cancel.mockReset();
  useRadarStore.setState({
    cards: [], selectedId: null, unread: [], documents: [docA()], docErrors: [],
    settings: { ...DEFAULT_RADAR_SETTINGS, selfNames: ["Rocker"] },
  });
});

describe("radar engine: triage into cards (AC-02)", () => {
  it("looks a named question up once, however often the line arrives", () => {
    const radar = engine();
    const l = line("Rocker，新版 abc123 驗了嗎？");
    radar.onLine(l);
    radar.onLine(l);
    radar.onLine({ ...l });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ route: "auto", state: "checking", question: "新版 abc123 驗了嗎？" });
    expect(pending).toHaveLength(1);
    // Said again in a new line a moment later: still one lookup.
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    expect(pending).toHaveLength(1);
    expect(cards()).toHaveLength(1);
  });

  it("looks the same question up again once the repeat window has passed", () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    advance(REPEAT_WINDOW_MS + 1);
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    expect(cards()).toHaveLength(2);
  });

  it("ignores questions to others, interim lines and the user's own lines", () => {
    const radar = engine();
    radar.onLine(line("Kevin，新版驗了嗎？"));
    radar.onLine(line("阿明，abc123 驗了嗎？"));
    radar.onLine(line("Rocker，新版 abc123 驗了嗎", { is_final: false }));
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？", { speaker: "User" }));
    expect(cards()).toEqual([]);
    expect(pending).toEqual([]);
  });

  it("lists an unnamed question without looking it up, and looks it up on request", async () => {
    const radar = engine();
    radar.onLine(line("新版 abc123 驗了嗎？"));
    expect(cards()[0]).toMatchObject({ route: "hint", state: "candidate" });
    expect(pending).toEqual([]);
    radar.requery(cards()[0].id);
    expect(pending).toHaveLength(1);
    pending[0].resolve(reply());
    await flush();
    expect(cards()[0].state).toBe("needs_confirmation");
  });

  it("looks up only the new sentence when a line grows", () => {
    const radar = engine();
    radar.onLine({ ...line("今天先看發版。"), id: "acc_x" });
    radar.onLine({ id: "acc_x", text: "今天先看發版。Rocker，新版 abc123 驗了嗎？", speaker: "Them", timestamp_ms: clock, is_final: true });
    expect(cards()).toHaveLength(1);
    expect(pending).toHaveLength(1);
  });

  it("starts over when the question grows, and drops the reply to its first half", async () => {
    const radar = engine();
    radar.onLine({ id: "acc_g", text: "Rocker，abc123 有驗嗎", speaker: "Them", timestamp_ms: clock, is_final: true });
    const first = pending[0];
    radar.onLine({ id: "acc_g", text: "Rocker，abc123 有驗嗎還是只有合併", speaker: "Them", timestamp_ms: clock, is_final: true });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].question).toBe("abc123 有驗嗎還是只有合併");
    expect(cancel).toHaveBeenCalledWith(first.request.requestId);
    first.resolve(reply("S1", "舊的回覆。"));
    await flush();
    expect(cards()[0].state).toBe("checking");
    pending[1].resolve(reply());
    await flush();
    // The result is the new request's ("verified, or only merged?" names two states: amber, in the source's words).
    expect(cards()[0].requestId).toBe(pending[1].request.requestId);
    expect(cards()[0].state).toBe("needs_confirmation");
    expect(cards()[0].result?.answer).toBe("新版 abc123：只有 PR #42 合併，尚未驗收");
  });
});

describe("radar engine: the card queue (AC-04)", () => {
  it("never takes the card being read away when another arrives", () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    const a = cards()[0].id;
    expect(useRadarStore.getState().selectedId).toBe(a);
    radar.onLine(line("Rocker，1.7.3 上線了嗎？"));
    const b = cards()[0].id;
    expect(b).not.toBe(a);
    expect(useRadarStore.getState().selectedId).toBe(a);
    expect(useRadarStore.getState().unread).toEqual([b]);
  });

  it("keeps a re-asked card's old reply off it and off the other cards", async () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    radar.onLine(line("Rocker，1.7.3 上線了嗎？"));
    const [b, a] = cards().map((c) => c.id);
    const oldA = pending[0];
    radar.requery(a);
    expect(cancel).toHaveBeenCalledWith(oldA.request.requestId);
    const newA = pending[2];
    expect(newA.request.question).toBe("新版 abc123 驗了嗎？");

    oldA.resolve(reply("S1", "這是舊請求的回覆。"));
    await flush();
    expect(card(a).state).toBe("checking");
    expect(card(b).state).toBe("checking");

    newA.resolve(reply());
    await flush();
    expect(card(a).state).toBe("needs_confirmation");
    expect(card(a).result?.answer).toBe("新版 abc123：只有 PR #42 合併，尚未驗收");
    expect(card(b).state).toBe("checking");
  });

  it(`runs at most ${MAX_CONCURRENT_LOOKUPS} lookups and queues the rest`, async () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    radar.onLine(line("Rocker，1.7.3 上線了嗎？"));
    radar.onLine(line("Rocker，PR #42 合併了嗎？"));
    expect(cards().map((c) => c.state)).toEqual(["queued", "checking", "checking"]);
    expect(radar.activeCount()).toBe(MAX_CONCURRENT_LOOKUPS);
    pending[0].resolve(reply());
    await flush();
    expect(cards()[0].state).toBe("checking");
    expect(pending).toHaveLength(3);
  });

  it("times out without guessing, frees its place and ignores a late reply", async () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    const id = cards()[0].id;
    advance(LOOKUP_TIMEOUT_MS);
    expect(card(id)).toMatchObject({ state: "timeout", elapsedMs: LOOKUP_TIMEOUT_MS });
    expect(card(id).result).toMatchObject({ status: "timeout", answer: null });
    expect(cancel).toHaveBeenCalledWith(pending[0].request.requestId);
    expect(radar.activeCount()).toBe(0);
    pending[0].resolve(reply());
    await flush();
    expect(card(id).state).toBe("timeout");
  });

  it("drops a skipped card's lookup", async () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    const id = cards()[0].id;
    radar.dismiss(id);
    expect(cards()).toEqual([]);
    expect(cancel).toHaveBeenCalled();
    pending[0].resolve(reply());
    await flush();
    expect(cards()).toEqual([]);
  });
});

describe("radar engine: answers", () => {
  it("sends only the question, a little context and the found passages", () => {
    const radar = engine();
    radar.onLine(line("我們看一下發版狀況。"));
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    const { request } = pending[0];
    expect(request.question).toBe("新版 abc123 驗了嗎？");
    expect(request.context).toEqual(["我們看一下發版狀況。"]);
    expect(request.passages.map((p) => p.label)).toEqual(["S1"]);
  });

  it("quotes the documents when the model is off", () => {
    useRadarStore.getState().setSettings({ ...useRadarStore.getState().settings, useModel: false });
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    expect(pending).toEqual([]);
    expect(cards()[0]).toMatchObject({ state: "needs_confirmation", result: { source: "fixed" } });
  });

  it("falls back to quotes when no on-device model may answer", async () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    pending[0].reject({ message: "radar.notOnDevice" });
    await flush();
    expect(cards()[0].result?.notes).toContainEqual({ code: "modelUnavailable", reason: "radar.notOnDevice" });
    expect(cards()[0].result?.source).toBe("fixed");
  });

  it("quotes the documents as they are now when the model fails after one changed", async () => {
    for (const fail of [(p: Pending) => p.reject({ message: "radar.notOnDevice" }), (p: Pending) => p.resolve("not json")]) {
      useRadarStore.setState({ cards: [], documents: [docA()] });
      pending = [];
      const radar = engine();
      radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
      useRadarStore.getState().setDocuments([docA(), docB()]);
      fail(pending[0]);
      await flush();
      expect(cards()[0].state).toBe("needs_confirmation");
      expect(cards()[0].result?.answer?.split("\n")).toHaveLength(2);
      expect(cards()[0].result?.evidence.map((e) => e.docName)).toContain("qa-log.md");
    }
  });

  it("says there are no documents yet", () => {
    useRadarStore.getState().setDocuments([]);
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    expect(cards()[0]).toMatchObject({ state: "not_found", result: { notes: [{ code: "noDocuments" }] } });
  });

  it("looks up a line the user picked, from either side", () => {
    const radar = engine();
    const id = radar.lookUp("abc123 驗了嗎？", "acc_9", 42)!;
    expect(card(id)).toMatchObject({ route: "manual", state: "checking", segmentId: "acc_9" });
    expect(useRadarStore.getState().selectedId).toBe(id);
  });

  it("forgets everything of the last meeting", () => {
    const radar = engine();
    radar.onLine(line("Rocker，新版 abc123 驗了嗎？"));
    radar.reset();
    expect(useRadarStore.getState()).toMatchObject({ cards: [], documents: [], selectedId: null });
    expect(cancel).toHaveBeenCalled();
    expect(radar.activeCount()).toBe(0);
  });
});

describe("radar engine: review regressions", () => {
  it("shows no answer to the shorter question while the longer one waits its turn (S2)", async () => {
    const radar = engine();
    radar.onLine({ ...line("Rocker，abc123 有驗嗎"), id: "grow" });
    pending[0].resolve(reply());
    await flush();
    expect(cards()[0].result).not.toBeNull();
    // Two other lookups take both places; then the answered line grows.
    radar.onLine(line("Rocker，UED 1.7.4 的 abc123 驗收了嗎？"));
    radar.onLine(line("Rocker，PR #42 合併了嗎？"));
    radar.onLine({ id: "grow", text: "Rocker，abc123 有驗嗎還是只有合併", speaker: "Them", timestamp_ms: clock, is_final: true });
    const grown = cards().find((c) => c.question.includes("還是只有合併"))!;
    expect(grown).toMatchObject({ state: "queued", result: null, elapsedMs: null });
  });

  it("looks a hint up again when its question grows after the user looked it up (S2)", () => {
    const radar = engine();
    radar.onLine({ ...line("新版 abc123 驗了嗎"), id: "hint" });
    radar.requery(cards()[0].id);
    expect(pending).toHaveLength(1);
    radar.onLine({ id: "hint", text: "新版 abc123 驗了嗎還是只有合併", speaker: "Them", timestamp_ms: clock, is_final: true });
    expect(cards()).toHaveLength(1);
    expect(pending).toHaveLength(2);
    expect(cancel).toHaveBeenCalledWith(pending[0].request.requestId);
    expect(pending[1].request.question).toContain("還是只有合併");
  });

  it("takes a question with another lead-in for the same question (S4)", () => {
    const radar = engine();
    radar.onLine(line("Rocker，1.7.3 上線了嗎？"));
    radar.onLine(line("那 Rocker，1.7.3 上線了嗎？"));
    expect(cards()).toHaveLength(1);
    expect(pending).toHaveLength(1);
  });

  it("keeps a skipped card skipped when its line grows (N3)", () => {
    const radar = engine();
    radar.onLine({ ...line("Rocker，abc123 有驗嗎"), id: "skip" });
    radar.dismiss(cards()[0].id);
    radar.onLine({ id: "skip", text: "Rocker，abc123 有驗嗎還是只有合併", speaker: "Them", timestamp_ms: clock, is_final: true });
    expect(cards()).toEqual([]);
    expect(pending).toHaveLength(1);
  });
});
