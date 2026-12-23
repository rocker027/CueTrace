import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColorPickerButton } from "../components/ColorPickerButton";
import { useConfigStore } from "../stores/configStore";
import { ReadingSettings } from "./ReadingSettings";

const initial = useConfigStore.getState();
afterEach(() => {
  cleanup();
  useConfigStore.setState(initial);
});

describe("reading controls", () => {
  it("edits the transcript independently of the translation, stops at the limit, and returns keyboard focus", async () => {
    const user = userEvent.setup();
    const increase = vi.fn((size: number) => useConfigStore.setState({ transcriptFontSize: size }));
    const color = vi.fn();
    useConfigStore.setState({ transcriptFontSize: 19, setTranscriptFontSize: increase, setTranslationTextColor: color });
    render(<ReadingSettings panel="transcript" />);
    const trigger = screen.getByRole("button", { name: /Transcript.*Reading settings/ });
    trigger.focus();
    await user.keyboard("{Enter}");
    const panel = within(screen.getByRole("dialog", { name: /Transcript.*Reading settings/ }));
    expect(panel.getByRole("button", { name: "Smaller transcript text" })).toHaveFocus();
    const more = panel.getByRole("button", { name: "Larger transcript text" });
    await user.click(more);
    expect(increase).toHaveBeenCalledWith(20);
    expect(more).toBeDisabled();
    await user.click(panel.getByRole("button", { name: "Translation color" }));
    await user.click(panel.getByRole("button", { name: "Sky" }));
    expect(color).toHaveBeenCalledWith("#7dd3fc");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("allows a full custom value to be typed or pasted, and ignores a truncated edit", async () => {
    const user = userEvent.setup();
    const color = vi.fn();
    render(<ColorPickerButton label="Highlight" value="#7dd3fc" onChange={color} />);
    const trigger = screen.getByRole("button", { name: "Highlight" });
    await user.click(trigger);
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "1a2");
    expect(color).not.toHaveBeenCalled();
    expect(input).toHaveValue("1a2");
    await user.type(input, "b3c");
    expect(color).toHaveBeenCalledWith("#1a2b3c");
    await user.clear(input);
    await user.paste("#aa66ff");
    expect(color).toHaveBeenLastCalledWith("#aa66ff");
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
