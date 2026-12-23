import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => undefined, set: async () => {}, onKeyChange: async () => () => {} }),
}));

import i18n, { getLanguage, LANGUAGES, setLanguage } from "../i18n";
import { AIResponsePanel } from "./AIResponsePanel";
import { useStreamStore } from "../stores/streamStore";
import { useMeetingStore } from "../stores/meetingStore";
import * as selection from "../lib/transcriptSelection";

const openSourceFile = vi.hoisted(() => vi.fn());
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  openSourceFile: (...args: unknown[]) => openSourceFile(...args),
}));

const T0 = 1_700_000_000_000;
const s = () => useStreamStore.getState();

function answer(mode: string, text: string) {
  act(() => {
    const id = crypto.randomUUID();
    s().setPending(mode, id);
    s().startStream(mode as never, "haiku", "Claude CLI", { requestId: id });
    s().appendToken(text);
    s().endStream(5);
  });
}

const tabs = () => within(screen.getByRole("tablist")).getAllByRole("tab").map((t) => t.textContent);

describe("AIResponsePanel", () => {
  beforeEach(() => {
    s().resetForMeeting();
    useMeetingStore.setState({ meetingStartTime: T0 });
  });
  afterEach(() => vi.useRealTimers());

  it("leaves a history answer and its reading position alone while tokens arrive", () => {
    answer("Assist", "Earlier answer");
    const commits = vi.fn();
    render(<Profiler id="answer" onRender={commits}><AIResponsePanel /></Profiler>);
    act(() => {
      s().startStream("Assist", "model", "local", { requestId: "next" });
      s().appendToken("Start");
    });
    fireEvent.click(screen.getByRole("tab", { name: "Assist" }));
    const panel = screen.getByRole("tabpanel");
    Object.defineProperties(panel, { scrollHeight: { value: 1000 }, clientHeight: { value: 300 } });
    panel.scrollTop = 123;
    fireEvent.scroll(panel);
    commits.mockClear();
    for (let i = 0; i < 20; i++) act(() => s().appendToken(" more"));
    expect(panel.scrollTop).toBe(123);
    expect(commits).not.toHaveBeenCalled();
    act(() => s().endStream(42));
    expect(panel.scrollTop).toBe(123);
    expect(panel).toHaveTextContent("Earlier answer");
    fireEvent.click(screen.getByRole("tab", { name: "Current" }));
    expect(panel).toHaveTextContent("Start" + " more".repeat(20));
  });

  it("follows new words until the reader scrolls up, then resumes on request", () => {
    vi.useFakeTimers();
    render(<AIResponsePanel />);
    const panel = screen.getByRole("tabpanel");
    Object.defineProperties(panel, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 300 } });
    act(() => {
      s().startStream("Assist", "model", "local", { requestId: "read" });
      s().appendToken("First words");
    });
    expect(panel).toHaveTextContent("First words");
    expect(panel.scrollTop).toBeGreaterThanOrEqual(700);
    panel.scrollTop = 110;
    fireEvent.scroll(panel);
    act(() => s().appendToken(" and more"));
    act(() => vi.advanceTimersByTime(100));
    expect(panel.scrollTop).toBe(110);
    expect(panel).toHaveTextContent("First words and more");
    fireEvent.click(screen.getByRole("button", { name: "Scroll to latest" }));
    expect(panel.scrollTop).toBeGreaterThanOrEqual(700);
    expect(panel).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Scroll to latest" })).toBeNull();
    Object.defineProperty(panel, "scrollHeight", { value: 1300 });
    act(() => s().appendToken(" words"));
    act(() => vi.advanceTimersByTime(100));
    expect(panel.scrollTop).toBeGreaterThanOrEqual(1000);
    act(() => s().endStream(210));
  });

  it("shows the first words immediately, groups bursts and flushes the full answer on completion", () => {
    vi.useFakeTimers();
    const commits = vi.fn();
    render(<Profiler id="answer" onRender={commits}><AIResponsePanel /></Profiler>);
    act(() => {
      s().startStream("Assist", "model", "local", { requestId: "burst" });
      s().appendToken("First");
    });
    expect(screen.getByText("First")).toBeVisible();
    commits.mockClear();
    for (let i = 0; i < 50; i++) act(() => s().appendToken(" part"));
    expect(commits.mock.calls.length).toBeLessThan(5);
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("First" + " part".repeat(50));
    act(() => s().appendToken(" **complete**"));
    act(() => s().endStream(123));
    expect(screen.getByText("complete").tagName).toBe("STRONG");
    act(() => s().resetForMeeting());
    act(() => vi.advanceTimersByTime(250));
    expect(screen.queryByText("complete")).toBeNull();
  });

  it("keeps previous answers reachable after a failed request", () => {
    answer("Assist", "Earlier answer");
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "failed");
      s().setError("Service unavailable");
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Service unavailable");
    fireEvent.click(screen.getByRole("tab", { name: "Assist" }));
    expect(screen.getByText("Earlier answer")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Current" }));
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("says what an answer was about, and the chip takes you back to those lines", () => {
    const reveal = vi.spyOn(selection, "revealSelection").mockReturnValue(true);
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", undefined, { segmentIds: ["a", "b", "c"], count: 3 });
      s().startStream("Assist", "haiku", "Claude CLI", { requestId: "r1" });
      s().appendToken("About those");
      s().endStream(5);
    });
    const chip = screen.getByRole("button", { name: "About 3 selected lines" });
    fireEvent.click(chip);
    expect(reveal).toHaveBeenCalledWith(["a", "b", "c"]);
    // an ordinary answer has no chip
    answer("Assist", "plain");
    expect(screen.queryByRole("button", { name: /^About / })).toBeNull();
    reveal.mockRestore();
  });

  it("the chip says 'line' for one", () => {
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", undefined, { segmentIds: ["a"], count: 1 });
      s().startStream("Assist", "haiku", "Claude CLI", { requestId: "r1" });
      s().appendToken("x");
      s().endStream(5);
    });
    expect(screen.getByRole("button", { name: "About 1 selected line" })).toBeTruthy();
  });

  it("an answer never loads a remote image", () => {
    const { container } = render(<AIResponsePanel />);
    answer("Assist", "Look ![x](https://evil.test/p.png?d=1) here");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("[Image: x]");
  });

  it("Current is the newest answer and is not repeated as a tab", () => {
    render(<AIResponsePanel />);
    answer("Assist", "first");
    answer("Shorten", "second");
    expect(tabs()).toEqual(["Current", "Assist"]);
    expect(screen.getByText("second")).toBeInTheDocument();
  });

  it.each(LANGUAGES.map(({ code }) => code))("keeps the visible History label and count together in the %s button name", async (code) => {
    const language = getLanguage();
    try {
      await act(() => setLanguage(code));
      answer("Assist", "First");
      answer("Recap", "Second");
      const view = render(<AIResponsePanel />);
      const label = i18n.t("overlay:aiResponse.history");
      const history = screen.getByRole("button", { name: i18n.t("overlay:aiResponse.historyLabel", { count: 2 }) });
      expect(history).toHaveTextContent(label + " 2");
      // Punctuation and spacing may differ when read aloud. The words and number stay in order.
      const normalize = (s: string) => s.replace(/[\p{P}\s]/gu, "");
      const visible = normalize(history.textContent!);
      expect(visible.length).toBeGreaterThan(1);
      expect(screen.getByRole("button", { name: (name) => normalize(name).includes(visible) })).toBe(history);
      view.rerender(<AIResponsePanel short />);
      expect(history).toHaveTextContent(/^2$/);
      expect(history).toHaveAccessibleName(i18n.t("overlay:aiResponse.historyLabel", { count: 2 }));
      view.unmount();
    } finally {
      await act(() => setLanguage(language));
    }
  });

  it("shows Current + the 4 previous answers; History lists them all and opens any", () => {
    render(<AIResponsePanel />);
    for (let i = 0; i < 7; i++) answer(i % 2 ? "Recap" : "Assist", `answer ${i}`);
    expect(tabs()).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "History, 7 answers" }));
    const list = screen.getByRole("dialog", { name: "All answers" });
    const items = within(list).getAllByRole("button").filter((b) => b.getAttribute("aria-label") !== "Close answer history");
    expect(items).toHaveLength(7);
    expect(items[0]).toHaveAttribute("aria-current", "true"); // the answer on screen
    expect(items[6]).toHaveTextContent("answer 0");

    fireEvent.click(items[6]);
    expect(screen.queryByRole("dialog", { name: "All answers" })).toBeNull();
    expect(screen.getByText("answer 0")).toBeInTheDocument();

    // Pin it from there: it gets its own pinned tab.
    fireEvent.click(screen.getByRole("button", { name: "Pin response" }));
    expect(s().pinnedResponses.map((r) => r.content)).toEqual(["answer 0"]);
    expect(tabs()).toHaveLength(6);
  });

  it("keeps history usable outside a short dock, with a single list stop and focus return", () => {
    render(<div data-dock-panel="assistant"><AIResponsePanel short /></div>);
    for (let i = 0; i < 12; i++) answer("Assist", `Short answer ${i}`);
    const open = screen.getByRole("button", { name: /History, 12/ });
    open.focus();
    fireEvent.click(open);
    const history = screen.getByRole("dialog", { name: "All answers" });
    expect(history.closest("[data-dock-panel]")).toBeNull();
    const rows = within(within(history).getByRole("list")).getAllByRole("button");
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1);
    fireEvent.keyDown(rows[0], { key: "End" });
    expect(document.activeElement).toBe(rows[11]);
    expect(rows[11].tabIndex).toBe(0);
    fireEvent.keyDown(rows[11], { key: "Tab" });
    expect(document.activeElement).toBe(within(history).getByRole("button", { name: "Close answer history" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(open);
    expect(screen.getByRole("button", { name: /Reading settings/ })).toBeTruthy();
  });

  it("history list: arrows move, Escape closes", () => {
    render(<AIResponsePanel />);
    answer("Assist", "a");
    answer("Recap", "b");
    fireEvent.click(screen.getByRole("button", { name: /History, 2/ }));
    const list = screen.getByRole("dialog", { name: "All answers" });
    const [newest, older] = within(list).getAllByRole("button").slice(1);
    expect(document.activeElement).toBe(newest);
    fireEvent.keyDown(newest, { key: "ArrowDown" });
    expect(document.activeElement).toBe(older);
    fireEvent.keyDown(older, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "All answers" })).toBeNull();
  });

  it("while waiting: phase, model, scope, lines sent and a live timer; then the timing", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    render(<AIResponsePanel />);

    act(() => s().setPending("FollowUp", "r1"));
    expect(screen.getByText("Sending…")).toBeInTheDocument();
    expect(screen.getByText("F/U")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
      s().startStream("FollowUp", "haiku", "Claude CLI", {
        requestId: "r1",
        scopeLabel: "Last 5 min",
        newLines: 0,
        sessionKey: "live:m:fast",
      });
    });
    expect(screen.getByText("Waiting for the first words…")).toBeInTheDocument();
    expect(screen.getByText("haiku · Claude CLI · Last 5 min · no new transcript since last answer")).toBeInTheDocument();
    expect(screen.getByText("0.3 s")).toBeInTheDocument();

    act(() => s().setPhase("thinking"));
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
      s().appendToken("Hello");
    });
    expect(screen.getByText("Writing…")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(600);
      s().endStream(1000);
    });
    expect(screen.queryByText("Writing…")).toBeNull();
    expect(screen.getByText("Last 5 min · 1.2 s · first words 0.6 s")).toBeInTheDocument();
  });

  it("shows activity lines while streaming and chips after; a notes chip opens the file", async () => {
    openSourceFile.mockResolvedValue(undefined);
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", { library: true, tools: false });
      s().startStream("Assist", "m", "Claude CLI", { requestId: "r1" });
      s().addActivity("r1", {
        kind: "notes",
        label: "Searching notes for 'Dana'",
        chip: { kind: "notes", label: "Dana.md", path: "D:\\V\\Dana.md" },
      });
      s().appendToken("Dana owns it.");
    });
    expect(screen.getByText("Searching notes for 'Dana'")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dana\.md/ })).toBeNull();

    act(() => s().endStream(5));
    expect(screen.queryByText("Searching notes for 'Dana'")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Dana\.md/ }));
    expect(openSourceFile).toHaveBeenCalledWith("D:\\V\\Dana.md");
  });

  it("a sources-failure notice shows above the answer, while it streams and after", () => {
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r2");
      // Before llm_stream_start, as the backend sends it.
      s().addActivity("r2", { kind: "notice", label: "Your sources were not used: Mira did not start.", chip: null });
      s().startStream("Assist", "m", "Claude CLI", { requestId: "r2" });
      s().appendToken("Answer text");
    });
    const notice = screen.getByText("Your sources were not used: Mira did not start.");
    const text = screen.getByText("Answer text");
    expect(notice.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => s().endStream(5));
    expect(screen.getByText("Your sources were not used: Mira did not start.")).toBeInTheDocument();
  });

  it("an answer without sources shows no chip row", () => {
    render(<AIResponsePanel />);
    answer("Assist", "plain answer");
    expect(screen.queryByLabelText("Sources used")).toBeNull();
  });

  it("the empty state names the key that runs Assist now", async () => {
    const { useConfigStore } = await import("../stores/configStore");
    render(<AIResponsePanel />);
    expect(screen.getByText("Space").tagName).toBe("KBD");
    act(() => useConfigStore.getState().setHotkeys({ ...useConfigStore.getState().hotkeys, mode_assist: "Q" }));
    expect(screen.getByText("Q").tagName).toBe("KBD");
    act(() => useConfigStore.getState().setHotkeys({ ...useConfigStore.getState().hotkeys, mode_assist: "Space" }));
  });
});
