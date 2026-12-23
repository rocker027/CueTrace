import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAudioPlayerStore } from "../stores/audioPlayerStore";
import { useAudioKeyboardShortcuts } from "./useAudioKeyboardShortcuts";

const initial = useAudioPlayerStore.getState();
afterEach(() => {
  cleanup();
  useAudioPlayerStore.setState(initial);
});

function Player() {
  useAudioKeyboardShortcuts();
  return <>
    <button>Save</button>
    <input />
    <div role="slider" tabIndex={0} />
    <div contentEditable />
    <div tabIndex={0} data-body />
  </>;
}

it("does not toggle or seek while the IME is processing a boundary key", () => {
  const toggle = vi.fn();
  const seekToTime = vi.fn();
  useAudioPlayerStore.setState({ audioElement: document.createElement("audio"), currentTimeMs: 20000, seekToTime, toggle });
  const { container } = render(<Player />);
  const page = container.querySelector<HTMLElement>("[data-body]")!;
  page.focus();
  for (const key of [" ", "ArrowRight", "ArrowLeft"]) {
    expect(fireEvent.keyDown(page, { key, keyCode: 229 })).toBe(true);
  }
  expect(toggle).not.toHaveBeenCalled();
  expect(seekToTime).not.toHaveBeenCalled();
  fireEvent.keyDown(page, { key: " " });
  expect(toggle).toHaveBeenCalledOnce();
});

it("leaves keys to interactive controls and preserves playback keys on the page", () => {
  const seekToTime = vi.fn();
  const toggle = vi.fn();
  useAudioPlayerStore.setState({ audioElement: document.createElement("audio"), currentTimeMs: 20000, seekToTime, toggle });
  const { container } = render(<Player />);
  for (const field of container.querySelectorAll<HTMLElement>("button,input,[role=slider],[contenteditable]")) {
    field.focus();
    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(field, { key: "ArrowRight" });
  }
  const page = container.querySelector<HTMLElement>("[data-body]")!;
  page.focus();
  fireEvent.keyDown(page, { key: " ", isComposing: true });
  fireEvent.keyDown(page, { key: "ArrowLeft", metaKey: true });
  expect(toggle).not.toHaveBeenCalled();
  expect(seekToTime).not.toHaveBeenCalled();
  fireEvent.keyDown(page, { key: " " });
  fireEvent.keyDown(page, { key: "ArrowRight", shiftKey: true });
  expect(toggle).toHaveBeenCalledOnce();
  expect(seekToTime).toHaveBeenCalledWith(35000);
});
