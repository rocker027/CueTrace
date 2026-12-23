import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useRovingRows } from "./roving";

afterEach(cleanup);

function List({ own }: { own: boolean }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useRovingRows(el);
  return (
    <div ref={setEl}>
      <div data-rove-row {...(own ? { "data-context-menu": "" } : {})}>
        <button>Open row</button>
        <button>Row action</button>
      </div>
    </div>
  );
}

describe("rows and the Menu key", () => {
  it("a plain row moves into its own actions with the Menu key and with Shift+F10", () => {
    render(<List own={false} />);
    const first = screen.getByRole("button", { name: "Open row" });
    first.focus();
    fireEvent.keyDown(first, { key: "ContextMenu" });
    expect(screen.getByRole("button", { name: "Row action" })).toHaveFocus();
    first.focus();
    fireEvent.keyDown(first, { key: "F10", shiftKey: true });
    expect(screen.getByRole("button", { name: "Row action" })).toHaveFocus();
  });

  it("a row with a context menu of its own leaves the Menu key and Shift+F10 to that menu; Right still goes in", () => {
    render(<List own />);
    const first = screen.getByRole("button", { name: "Open row" });
    first.focus();
    const menuKey = fireEvent.keyDown(first, { key: "ContextMenu" });
    expect(menuKey).toBe(true); // not prevented: the browser sends the contextmenu event
    expect(first).toHaveFocus();
    const f10 = fireEvent.keyDown(first, { key: "F10", shiftKey: true });
    expect(f10).toBe(true);
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: "Row action" })).toHaveFocus();
  });
});

function ChangingList({ ids, disabled }: { ids: number[]; disabled?: number }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useRovingRows(el);
  return (
    <div ref={setEl}>
      {ids.map((id) => (
        <div data-rove-row key={id}>
          <button disabled={disabled === id}>Open {id}</button>
          <button>Action {id}</button>
        </div>
      ))}
    </div>
  );
}

describe("large and changing lists", () => {
  it("touches only the two affected tab stops as the focus moves", () => {
    const { container } = render(<ChangingList ids={Array.from({ length: 100 }, (_, i) => i)} />);
    const first = screen.getByText("Open 0");
    first.focus();
    const observer = new MutationObserver(() => {});
    observer.observe(container, { attributes: true, attributeFilter: ["tabindex"], subtree: true });
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const changed = observer.takeRecords().map((r) => r.target);
    observer.disconnect();
    expect(changed).toEqual([first, screen.getByText("Open 1")]);
    expect(screen.getByText("Open 1")).toHaveFocus();
  });

  it("preserves the focused item when rows reorder and finds the nearest stop after a removal", async () => {
    const view = render(<ChangingList ids={[0, 1, 2]} />);
    const stops = () => [...view.container.querySelectorAll("button")].filter((button) => button.tabIndex === 0);
    screen.getByText("Open 1").focus();
    view.rerender(<ChangingList ids={[0, 2, 1]} />);
    await Promise.resolve();
    expect(stops()).toEqual([screen.getByText("Open 1")]);
    view.rerender(<ChangingList ids={[0, 2]} />);
    await Promise.resolve();
    expect(stops()).toEqual([screen.getByText("Open 2")]);
    view.rerender(<ChangingList ids={[0, 2]} disabled={2} />);
    await Promise.resolve();
    expect(stops()).toEqual([screen.getByText("Action 2")]);
    view.rerender(<ChangingList ids={[]} />);
    await Promise.resolve();
    view.rerender(<ChangingList ids={[3, 4]} />);
    await Promise.resolve();
    expect(stops()).toEqual([screen.getByText("Open 3")]);
  });
});
