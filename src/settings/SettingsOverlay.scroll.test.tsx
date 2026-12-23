// Settings tabs: every tab opens at the top (the scroll box is shared, so it kept the last tab's offset),
// the new Speakers & People page sits in the Meeting group, and a link can name a card to scroll to.
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: async () => {} }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
// The pages are not what is tested here: small stand-ins with the ids a link scrolls to.
vi.mock("./MeetingAudioSettings", () => ({ MeetingAudioSettings: () => <div data-testid="page-audio">Audio page</div> }));
vi.mock("./CalendarSettings", () => ({ CalendarSettings: () => <div data-testid="page-calendar">Calendar page</div> }));
vi.mock("./SpeakersPeopleSettings", () => ({
  SpeakersPeopleSettings: () => (
    <div data-testid="page-speakers">
      <div id="settings-speakers-card">Speakers card</div>
      <div id="settings-people-section">People section</div>
    </div>
  ),
}));

import { SettingsOverlay } from "./SettingsOverlay";
import { hotkeyRowId, openSettingsTab } from "./settingsNav";
import { useMeetingStore } from "../stores/meetingStore";

const scrollIntoView = vi.fn();

beforeEach(() => {
  useMeetingStore.setState({ settingsTab: "meeting_audio" });
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  scrollIntoView.mockReset();
  useMeetingStore.setState({ settingsTab: null });
});

/** The box that scrolls: the content area in the page layout, the panel in the small modal. */
const scrollBox = () => screen.getByRole("tabpanel");

it("presents a single full label and description when hovering a clipped tab name", async () => {
  const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
  try {
    const user = userEvent.setup();
    render(<SettingsOverlay />);
    const tab = screen.getByRole("tab", { name: "Calendar" });
    await user.hover(tab.querySelector("span:last-child")!);
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("Calendar");
    expect(tip).toHaveTextContent(/upcoming meetings/i);
    expect(tab).toHaveAttribute("aria-describedby", tip.id);
  } finally {
    width.mockRestore();
  }
});

describe.each([
  ["page", false],
  ["modal", true],
])("Settings tabs (%s layout)", (_name, isModal) => {
  it("uses one Tab stop and waits for activation before loading a settings page", async () => {
    const user = userEvent.setup();
    render(<SettingsOverlay isModal={isModal} />);
    const tabs = screen.getAllByRole("tab");
    const first = tabs[0];
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([first]);
    expect(first).toHaveAttribute("aria-controls", scrollBox().id);
    expect(scrollBox()).toHaveAttribute("aria-labelledby", first.id);
    first.focus();
    await user.keyboard(isModal ? "{ArrowRight}{ArrowRight}" : "{ArrowDown}{ArrowDown}");
    expect(tabs[2]).toHaveFocus();
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("page-calendar")).toBeInTheDocument();
    expect(scrollBox()).toHaveAccessibleName("Calendar");
    expect(tabs[2]).toHaveFocus();
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.keyboard("{End}");
    expect(tabs[tabs.length - 1]).toHaveFocus();
    await user.keyboard(isModal ? "{ArrowRight}" : "{ArrowDown}");
    expect(first).toHaveFocus();
    await user.tab();
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([tabs[2]]);
  });

  it("finds a page by description, handles no matches, and keeps Escape inside the finder", async () => {
    const user = userEvent.setup();
    render(<SettingsOverlay isModal={isModal} />);
    const finder = screen.getByRole("combobox", { name: "Find a setting" });
    await user.keyboard("{Control>}f{/Control}");
    const search = screen.getByRole("searchbox");
    expect(search).toHaveFocus();
    await user.type(search, "not-a-setting");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    await user.keyboard("{Escape}");
    expect(finder).toHaveFocus();
    expect(screen.getByTestId("page-audio")).toBeVisible();
    await user.click(finder);
    await user.type(screen.getByRole("searchbox"), "upcoming meetings");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("page-calendar")).toBeVisible();
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Calendar");
  });

  it("lists Speakers & People in the Meeting group after Calendar", () => {
    render(<SettingsOverlay isModal={isModal} />);
    const names = screen.getAllByRole("tab").map((tab) => tab.textContent);
    const at = names.indexOf("Calendar");
    expect(at).toBeGreaterThan(-1);
    expect(names[at + 1]).toBe("Speakers & People");
    expect(names[at - 2]).toBe("Audio & Devices");
  });

  it("opens every tab at the top, not where the last tab was scrolled to", async () => {
    const user = userEvent.setup();
    render(<SettingsOverlay isModal={isModal} />);
    scrollBox().scrollTop = 900;
    await user.click(screen.getByRole("tab", { name: "Calendar" }));
    expect(screen.getByTestId("page-calendar")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);

    scrollBox().scrollTop = 400;
    await user.click(screen.getByRole("tab", { name: "Speakers & People" }));
    expect(screen.getByTestId("page-speakers")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);
  });

  it("opens the tab a link asks for, at the top", () => {
    render(<SettingsOverlay isModal={isModal} />);
    scrollBox().scrollTop = 700;
    act(() => openSettingsTab("calendar"));
    expect(screen.getByTestId("page-calendar")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("brings the card a link names into view once its tab is drawn", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("speakers", "settings-people-section"));
    expect(screen.getByTestId("page-speakers")).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("settings-people-section"));
  });

  it("scrolls to the card again when the tab is already open", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("speakers", "settings-speakers-card"));
    scrollBox().scrollTop = 600;
    act(() => openSettingsTab("speakers", "settings-people-section"));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.contexts[1]).toBe(document.getElementById("settings-people-section"));
  });

  it("a General link opens Hotkeys at that action's row, centred and lit for a moment", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("hotkeys", hotkeyRowId("stealth")));
    const row = document.getElementById(hotkeyRowId("stealth"));
    expect(row).not.toBeNull();
    expect(screen.getByRole("tab", { name: "Hotkeys" }).getAttribute("aria-selected")).toBe("true");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(row);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(row!.classList.contains("ui-anchor-flash")).toBe(true);
  });

  it("ignores a tab that does not exist", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("nope", "settings-people-section"));
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
