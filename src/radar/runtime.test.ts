import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ value: undefined as unknown, set: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: vi.fn(async () => ({ get: async () => saved.value, set: saved.set })),
}));

import type { Meeting, SpeakerIdentity, TranscriptSegment } from "../lib/types";
import { useMeetingStore } from "../stores/meetingStore";
import { DEFAULT_RADAR_SETTINGS, useRadarStore } from "../stores/radarStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { RadarDeps } from "./engine";
import { docA } from "./fixtures";
import {
  MAX_LOOKUP_CHARS, MAX_NAMES, feedSegments, leftMeeting, lookUpSelection, namedPeople, parseNames, radarEngine,
  sanitizeSettings, saveRadarSettings, startRadarFeed, stopRadarFeedForTests,
} from "./runtime";

const speaker = (id: string, display_name: string, extra: Partial<SpeakerIdentity> = {}): SpeakerIdentity =>
  ({ id, display_name, source: "diarization", stats: {} as SpeakerIdentity["stats"], ...extra });

let n = 0;
const segment = (text: string, extra: Partial<TranscriptSegment> = {}): TranscriptSegment =>
  ({ id: `seg_${++n}`, text, speaker: "Them", timestamp_ms: 1_700_000_000_000 + n, is_final: true, confidence: 1, ...extra });

function fakeDeps(): RadarDeps & { asked: string[] } {
  let id = 0;
  const asked: string[] = [];
  return {
    asked,
    answer: (request) => {
      asked.push(request.question);
      return new Promise(() => {});
    },
    cancel: vi.fn(),
    knownNames: () => [],
    now: () => 1_000_000,
    newId: () => `id${++id}`,
    setTimer: () => 0,
    clearTimer: () => {},
  };
}

const meeting = (id: string | null) =>
  useMeetingStore.setState({ activeMeeting: id ? ({ id, title: id } as Meeting) : null });

beforeEach(() => {
  n = 0;
  saved.value = undefined;
  saved.set.mockReset();
  meeting("m1");
  useTranscriptStore.setState({ segments: [], selectedSegmentIds: [] });
  useRadarStore.setState({
    cards: [], selectedId: null, unread: [], documents: [docA()], docErrors: [],
    settings: { ...DEFAULT_RADAR_SETTINGS, selfNames: ["Rocker"] },
  });
});

afterEach(() => {
  stopRadarFeedForTests();
  meeting(null);
});

describe("radar names", () => {
  it("passes on only names the user gave, never placeholders, the user or the user's own names", () => {
    const speakers = {
      you: speaker("you", "You", { source: "fixed", typed: true }),
      them: speaker("them", "Them", { source: "fixed" }),
      s1: speaker("s1", "Speaker 1"),
      s2: speaker("s2", "Amy", { typed: true }),
      s3: speaker("s3", "Ben", { live_match: { band: "high" } as SpeakerIdentity["live_match"] }),
      s4: speaker("s4", "Cleo", { person_id: "p4" }),
      s5: speaker("s5", "rocker", { typed: true }),
    };
    expect(namedPeople(speakers, ["Rocker"])).toEqual(["Amy", "Ben", "Cleo"]);
  });

  it("reads a typed list with any separator, once each, within the limits", () => {
    expect(parseNames("Rocker, 小洛、Rock\n rocker ；Rk")).toEqual(["Rocker", "小洛", "Rock", "Rk"]);
    expect(parseNames(" , ,")).toEqual([]);
    expect(parseNames(Array.from({ length: 30 }, (_, i) => `n${i}`).join(","))).toHaveLength(MAX_NAMES);
  });

  it("turns any saved value into valid settings", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_RADAR_SETTINGS);
    expect(sanitizeSettings({ selfNames: ["A", 3, "A"], otherNames: "x", useModel: "yes" })).toEqual({
      selfNames: ["A"], otherNames: [], useModel: true,
    });
    expect(sanitizeSettings({ useModel: false }).useModel).toBe(false);
  });

  it("saves cleaned settings and uses them at once", async () => {
    await saveRadarSettings({ selfNames: ["Rocker", "rocker", " "], otherNames: [], useModel: false });
    expect(useRadarStore.getState().settings).toEqual({ selfNames: ["Rocker"], otherNames: [], useModel: false });
    expect(saved.set).toHaveBeenCalledWith("settings", { selfNames: ["Rocker"], otherNames: [], useModel: false });
  });
});

describe("radar feed", () => {
  it("reads only finished, shown lines", () => {
    const onLine = vi.fn();
    feedSegments({ onLine }, [
      segment("a", { is_final: false }),
      segment("b", { pending_text: "more" }),
      segment("c", { hidden: true }),
      segment("d", { speaker_tag: "S2" }),
    ]);
    expect(onLine).toHaveBeenCalledTimes(1);
    expect(onLine.mock.calls[0][0]).toMatchObject({ text: "d", speakerKey: "S2", is_final: true });
  });

  it("starts once: a remounted meeting view makes no second card for the same line", () => {
    const deps = fakeDeps();
    const first = startRadarFeed(deps);
    useTranscriptStore.setState({ segments: [segment("Rocker，UED 1.7.4 的 abc123 驗收了嗎？")] });
    expect(useRadarStore.getState().cards).toHaveLength(1);
    // The view remounts (Settings closed): the same engine, and the old lines read again change nothing.
    expect(startRadarFeed(fakeDeps())).toBe(first);
    useTranscriptStore.setState({ segments: [...useTranscriptStore.getState().segments] });
    expect(useRadarStore.getState().cards).toHaveLength(1);
    expect(deps.asked).toHaveLength(1);
  });

  it("loads the saved names when it starts", async () => {
    saved.value = { selfNames: ["小洛"], otherNames: ["阿明"], useModel: false };
    startRadarFeed(fakeDeps());
    await vi.waitFor(() => expect(useRadarStore.getState().settings.selfNames).toEqual(["小洛"]));
    expect(useRadarStore.getState().settings).toMatchObject({ otherNames: ["阿明"], useModel: false });
  });

  it("forgets a meeting once it ends or another begins, and keeps documents added before the first", () => {
    expect(leftMeeting("", "m1")).toBe(false);
    expect(leftMeeting("m1", "m1")).toBe(false);
    expect(leftMeeting("m1", "")).toBe(true);
    expect(leftMeeting("m1", "m2")).toBe(true);

    meeting(null);
    startRadarFeed(fakeDeps());
    meeting("m1");
    expect(useRadarStore.getState().documents).toHaveLength(1);
    useTranscriptStore.setState({ segments: [segment("Rocker，UED 1.7.4 的 abc123 驗收了嗎？")] });
    expect(useRadarStore.getState().cards).toHaveLength(1);

    const reset = vi.spyOn(radarEngine()!, "reset");
    meeting("m2");
    expect(reset).toHaveBeenCalledTimes(1);
    expect(useRadarStore.getState().cards).toHaveLength(0);
    expect(useRadarStore.getState().documents).toHaveLength(0);
    meeting("m2");
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("radar feed between meetings (S3)", () => {
  it("does not read the last meeting's lines again once it has ended", () => {
    const deps = fakeDeps();
    startRadarFeed(deps);
    const asked = segment("Rocker，UED 1.7.4 的 abc123 驗收了嗎？");
    useTranscriptStore.setState({ segments: [asked] });
    expect(useRadarStore.getState().cards).toHaveLength(1);
    meeting(null);
    // A late change of the old transcript (an interim line dropped) gives a new array.
    useTranscriptStore.setState({ segments: [asked] });
    expect(useRadarStore.getState().cards).toHaveLength(0);
    meeting("m2");
    expect(useRadarStore.getState().cards).toHaveLength(0);
    expect(deps.asked).toHaveLength(1);
  });

  it("reads nothing at start when no meeting runs", () => {
    meeting(null);
    useTranscriptStore.setState({ segments: [segment("Rocker，UED 1.7.4 的 abc123 驗收了嗎？")] });
    startRadarFeed(fakeDeps());
    expect(useRadarStore.getState().cards).toHaveLength(0);
  });
});

describe("look up the picked lines", () => {
  it("does nothing where the radar does not run", () => {
    useTranscriptStore.setState({ segments: [segment("abc123 驗了嗎")], selectedSegmentIds: ["seg_1"] });
    expect(lookUpSelection()).toBe(false);
    expect(useRadarStore.getState().cards).toHaveLength(0);
  });

  it("makes one card of the user's own from the picked lines and shows the radar", () => {
    const deps = fakeDeps();
    startRadarFeed(deps);
    const reveal = vi.fn();
    window.addEventListener("nexq:reveal-panel", reveal);
    const a = segment("我們先看 UED 1.7.4", { speaker: "User" });
    const b = segment("abc123 驗收了嗎", { speaker: "User" });
    useTranscriptStore.setState({ segments: [a, b], selectedSegmentIds: [a.id, b.id] });

    expect(lookUpSelection()).toBe(true);
    window.removeEventListener("nexq:reveal-panel", reveal);

    const [card] = useRadarStore.getState().cards;
    expect(card).toMatchObject({ route: "manual", question: "我們先看 UED 1.7.4 abc123 驗收了嗎", segmentId: b.id });
    expect(useRadarStore.getState().selectedId).toBe(card.id);
    expect(useTranscriptStore.getState().selectedSegmentIds).toEqual([]);
    expect((reveal.mock.calls[0][0] as CustomEvent).detail).toEqual({ panel: "radar" });
  });

  it("keeps the end of a long pick, where the question is", () => {
    startRadarFeed(fakeDeps());
    const long = segment(`${"前情提要".repeat(200)} abc123 驗收了嗎`, { speaker: "User" });
    useTranscriptStore.setState({ segments: [long], selectedSegmentIds: [long.id] });
    lookUpSelection();
    const q = useRadarStore.getState().cards[0].question;
    expect(q.length).toBeLessThanOrEqual(MAX_LOOKUP_CHARS);
    expect(q.endsWith("abc123 驗收了嗎")).toBe(true);
  });
});
