import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({ load: vi.fn(async () => ({ get: async () => undefined, set: async () => {} })) }));

import { DEFAULT_RADAR_SETTINGS, useRadarStore, type RadarCard } from "../stores/radarStore";
import { docA } from "./fixtures";
import { RadarHeaderButton } from "./RadarHeaderButton";
import { RadarPanel } from "./RadarPanel";
import { startRadarFeed, stopRadarFeedForTests } from "./runtime";

const answered: RadarCard = {
  id: "c1",
  route: "auto",
  question: "UED 1.7.4 的 abc123 驗收了嗎？",
  segmentId: "seg_1",
  saidAtMs: 65_000,
  addressee: "Rocker",
  speakerKey: null,
  state: "needs_confirmation",
  requestId: "r1",
  elapsedMs: 1200,
  result: {
    status: "needs_confirmation",
    answer: "abc123 只合併了 PR #42，尚未驗收。",
    source: "model",
    notes: [{ code: "missingIdentifier", value: "PR #43" }],
    evidence: [{
      paragraphId: "doc#p3", docId: "doc", docName: "release-report.md", docVersion: "0123456789abcdef",
      heading: "UED 1.7.4", index: 3, text: "新版 abc123：只有 PR #42 合併，尚未驗收", cited: true, otherVersions: [],
    }],
  },
};

const hint = (id: string): RadarCard => ({
  ...answered, id, route: "hint", question: `第 ${id} 個問題怎麼看？`, addressee: null, state: "candidate", requestId: null, result: null, elapsedMs: null,
});

beforeEach(() => {
  useRadarStore.setState({
    cards: [], selectedId: null, unread: [], documents: [docA()], docErrors: [],
    settings: { ...DEFAULT_RADAR_SETTINGS, selfNames: ["Rocker"] },
  });
});

afterEach(() => {
  cleanup();
  stopRadarFeedForTests();
});

describe("radar panel", () => {
  it("asks for the user's name first, with the name field open", () => {
    useRadarStore.setState({ settings: DEFAULT_RADAR_SETTINGS });
    render(<RadarPanel />);
    expect(screen.getByText(/Add your name below/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Your names/ })).toBeTruthy();
  });

  it("shows the answer, why, and the paragraph it rests on", () => {
    useRadarStore.getState().addCard(answered);
    render(<RadarPanel />);
    const detail = screen.getByRole("region", { name: "Selected question" });
    expect(within(detail).getByText("abc123 只合併了 PR #42，尚未驗收。")).toBeTruthy();
    expect(within(detail).getByText("No document mentions PR #43.")).toBeTruthy();
    expect(within(detail).getByText("version 0123456")).toBeTruthy();
    expect(within(detail).getByText(/Asked of Rocker/)).toBeTruthy();
  });

  it("a new card never replaces the one being read; it is counted as new instead", () => {
    useRadarStore.getState().addCard(answered);
    render(<><RadarPanel /><RadarHeaderButton open onToggle={() => {}} /></>);
    act(() => useRadarStore.getState().addCard(hint("c2")));
    expect(useRadarStore.getState().selectedId).toBe("c1");
    expect(screen.getByRole("region", { name: "Selected question" }).textContent).toContain("abc123 只合併了");
    expect(screen.getByRole("button", { name: "Q&A radar, 1 new question" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /第 c2 個問題怎麼看/ }));
    expect(screen.getByRole("button", { name: "Q&A radar" })).toBeTruthy();
  });

  it("moves focus without opening unread questions and keeps one tab stop as questions arrive", async () => {
    const store = useRadarStore.getState();
    store.addCard(answered);
    store.addCard(hint("c2"));
    render(<RadarPanel />);
    const list = within(screen.getByRole("list", { name: "Questions heard" }));
    const [unread, selected] = list.getAllByRole("button");
    expect(list.getByRole("button", { name: /第 c2 個問題怎麼看.*Unread/ })).toBe(unread);
    expect(selected.getAttribute("aria-current")).toBe("true");
    selected.focus();
    fireEvent.keyDown(selected, { key: "ArrowUp" });
    expect(document.activeElement).toBe(unread);
    expect(useRadarStore.getState().selectedId).toBe("c1");
    await act(async () => store.addCard(hint("c3")));
    expect(list.getAllByRole("button").filter((b) => b.tabIndex === 0)).toEqual([unread]);
    fireEvent.click(unread);
    expect(unread.getAttribute("aria-current")).toBe("true");
    expect(useRadarStore.getState().unread).toEqual(["c3"]);
    fireEvent.keyDown(unread, { key: "Home" });
    expect(document.activeElement).toBe(list.getAllByRole("button")[0]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(selected);
  });

  it("keeps the name draft during composition and allows closing setup even with no names", () => {
    useRadarStore.setState({ settings: DEFAULT_RADAR_SETTINGS });
    render(<RadarPanel />);
    const input = screen.getByRole("textbox", { name: "Your names" }) as HTMLInputElement;
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
    fireEvent.change(input, { target: { value: " 林 " } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input.value).toBe(" 林 ");
    const button = screen.getByRole("button", { name: /Names and answers/ });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("textbox", { name: "Your names" })).toBeTruthy();
  });

  it("resets the evidence and reading position only when changing the selected question", () => {
    const store = useRadarStore.getState();
    store.addCard(answered);
    render(<RadarPanel />);
    const first = screen.getByRole("region", { name: "Selected question" });
    first.scrollTop = 61;
    fireEvent.click(within(first).getByRole("button", { name: /release-report/ }));
    act(() => store.addCard({ ...answered, id: "c2", question: "Another question" }));
    expect(first.scrollTop).toBe(61);
    expect(within(first).getByRole("button", { name: /release-report/ }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Another question/ }));
    const second = screen.getByRole("region", { name: "Selected question" });
    expect(second.scrollTop).toBe(0);
    expect(within(second).getByRole("button", { name: /release-report/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("Skip removes the card through the radar", () => {
    startRadarFeed({
      answer: () => new Promise(() => {}), cancel: () => {}, knownNames: () => [], now: () => 0,
      newId: () => "x", setTimer: () => 0, clearTimer: () => {},
    });
    useRadarStore.getState().addCard(answered);
    render(<RadarPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(useRadarStore.getState().cards).toHaveLength(0);
  });
});
