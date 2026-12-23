import { useRef, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Combobox, Dialog, InlineEdit, Popover, Select } from "./index";

afterEach(cleanup);

const options = [
  { value: "one", label: "Recipe archive", disabled: true },
  { value: "two", label: "Voice", searchText: "recording" },
  { value: "three", label: "Record" },
  { value: "four", label: "Offline", disabled: true },
];

describe("keyboard navigation in a popup", () => {
  it("skips unavailable choices at either edge and keeps the active option visible", async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(<Select label="Mode" value={null} onChange={pick} options={options} />);
    await user.click(screen.getByRole("combobox"));
    const list = screen.getByRole("listbox");
    const active = () => document.getElementById(list.getAttribute("aria-activedescendant") ?? "");
    expect(active()).toHaveTextContent("Voice");
    await user.keyboard("{End}");
    expect(active()).toHaveTextContent("Record");
    await user.keyboard("{Home}{Enter}");
    expect(pick).toHaveBeenCalledWith("two");
  });

  it("keeps the search open and its selection unchanged during candidate navigation", async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(<Combobox label="Mode" value={null} onChange={pick} options={options} />);
    await user.click(screen.getByRole("combobox"));
    const box = screen.getByRole("searchbox");
    const active = box.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    for (const key of ["ArrowDown", "Enter", "Escape"]) {
      expect(fireEvent.keyDown(box, { key, keyCode: 229 })).toBe(true);
      expect(box).toHaveFocus();
      expect(box.getAttribute("aria-activedescendant")).toBe(active);
      expect(pick).not.toHaveBeenCalled();
    }
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("orders names before descriptions and never chooses the disabled first match", async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(<Combobox label="Mode" value={null} onChange={pick} options={options} />);
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("rec");
    expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual(["Recipe archive", "Record", "Voice"]);
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter", isComposing: true });
    expect(pick).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(pick).toHaveBeenCalledWith("three");
  });

  it("keeps the full list in view while its opening animation and filtering change its size", async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(<Combobox label="Mode" value={null} onChange={pick} options={options} />);
    const opener = screen.getByRole("combobox");
    const x = window.innerWidth - 190;
    vi.spyOn(opener, "getBoundingClientRect").mockReturnValue(new DOMRect(x, 20, 160, 32));
    await user.click(opener);
    const search = screen.getByRole("searchbox");
    const box = search.parentElement!;
    const width = vi.spyOn(box, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(x, 58, 250, 80));
    fireEvent.change(search, { target: { value: "rec" } });
    expect(box.getBoundingClientRect().width).toBeLessThan(box.offsetWidth);
    expect(parseFloat(box.style.left) + box.offsetWidth).toBeLessThanOrEqual(window.innerWidth - 8);
    width.mockReturnValue(160);
    fireEvent.change(search, { target: { value: "record" } });
    expect(box.style.left).toBe(`${x}px`);
    expect(search).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(pick).toHaveBeenCalledWith("three");
    expect(opener).toHaveFocus();
  });

  it("does not end a rename or dismiss its dialog while an IME owns Enter, Escape or Tab", async () => {
    const commit = vi.fn();
    const close = vi.fn();
    const user = userEvent.setup();
    render(
      <Dialog open title="Workspace" onClose={close}>
        <InlineEdit label="Team" value="Team" onCommit={commit} />
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: /Team/ }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "營運ㄅ" } });
    for (const key of ["Escape", "Enter", "Tab"]) {
      expect(fireEvent.keyDown(box, { key, isComposing: true })).toBe(true);
      expect(fireEvent.keyDown(box, { key, keyCode: 229 })).toBe(true);
      expect(box).toHaveValue("營運ㄅ");
      expect(box).toHaveFocus();
    }
    expect(close).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "營運部" } });
    await user.keyboard("{Enter}");
    expect(commit).toHaveBeenCalledExactlyOnceWith("營運部");
    await waitFor(() => expect(screen.getByRole("button", { name: /Team/ })).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to the IME at both the dialog and document capture boundary", () => {
    const dismiss = vi.fn();
    const close = vi.fn();
    function Layers() {
      const anchor = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <Dialog open title="Options" onClose={close}>
          <button ref={anchor} onClick={() => setOpen(true)}>Search</button>
          <Popover open={open} anchorRef={anchor} onClose={() => { setOpen(false); dismiss(); }} label="Choose">
            <input aria-label="Filter" />
          </Popover>
        </Dialog>
      );
    }
    render(<Layers />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const box = screen.getByRole("textbox", { name: "Filter" });
    box.focus();
    fireEvent.keyDown(box, { key: "Escape", isComposing: true });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 229 });
    expect(dismiss).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(box).toHaveFocus();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(box).not.toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Search" })).toHaveFocus();
  });

  it("cycles through real tab stops, even with an inactive tab and a hidden section at the ends", async () => {
    const user = userEvent.setup();
    render(
      <Dialog open title="Settings" onClose={vi.fn()}>
        <button tabIndex={-1}>Inactive</button>
        <button>First</button>
        <button>Last</button>
        <div hidden><button>Hidden</button></div>
      </Dialog>,
    );
    expect(screen.getByText("First")).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByText("Last")).toHaveFocus();
    await user.tab();
    expect(screen.getByText("First")).toHaveFocus();
  });

  it("only the top dialog owns Tab and closing it restores the parent focus", async () => {
    function Layers() {
      const [child, setChild] = useState(false);
      return (
        <Dialog open title="Parent" onClose={vi.fn()}>
          <button>Parent first</button>
          <button onClick={() => setChild(true)}>Open</button>
          <Dialog open={child} title="Nested" onClose={() => setChild(false)}>
            <button>Child first</button>
            <button>Child last</button>
          </Dialog>
        </Dialog>
      );
    }
    const user = userEvent.setup();
    render(<Layers />);
    await user.click(screen.getByText("Open"));
    expect(screen.getByText("Child first")).toHaveFocus();
    await user.tab();
    expect(screen.getByText("Child last")).toHaveFocus();
    await user.tab();
    expect(screen.getByText("Child first")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByText("Open")).toHaveFocus();
  });

  it("continues from a portalled picker on Tab without leaving the dialog", async () => {
    const user = userEvent.setup();
    render(
      <Dialog open title="Settings" onClose={vi.fn()}>
        <button>First</button>
        <Combobox label="Mode" value={null} onChange={vi.fn()} options={options} />
        <button>Last</button>
      </Dialog>,
    );
    await user.click(screen.getByRole("combobox"));
    await user.tab();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("Last")).toHaveFocus();
  });
});
