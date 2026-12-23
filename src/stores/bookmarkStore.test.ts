import { afterEach, describe, expect, it } from "vitest";
import type { MeetingBookmark } from "../lib/types";
import { useBookmarkStore } from "./bookmarkStore";

const state = useBookmarkStore.getState;
afterEach(() => state().clearBookmarks());

describe("live transcript bookmarks", () => {
  it("keeps the first bookmark on a line through note edits, toggling, clearing and replacement", () => {
    const first = state().addBookmark(1100, "first", "line");
    const second = state().addBookmark(1200, "next", "line");
    const free = state().addBookmark(1300, "timestamp only");
    expect(state().getBookmarkForSegment("line")).toBe(first);
    expect(state().getBookmarkForSegment("undefined")).toBeUndefined();
    state().updateBookmarkNote(first.id, "updated");
    expect(state().getBookmarkForSegment("line")?.note).toBe("updated");
    expect(state().toggleBookmark("line", 1200)).toBeNull();
    expect(state().getBookmarkForSegment("line")).toBe(second);
    state().removeBookmark(second.id);
    expect(state().getBookmarkForSegment("line")).toBeUndefined();
    expect(state().bookmarks).toEqual([free]);
    const added = state().toggleBookmark("line", 1400);
    expect(state().getBookmarkForSegment("line")).toBe(added);
    state().clearBookmarks();
    expect(state().getBookmarkForSegment("line")).toBeUndefined();
    useBookmarkStore.setState({ bookmarks: [second, first] });
    expect(state().getBookmarkForSegment("line")).toBe(second);
  });

  it("reads the bookmarks at most once when all the transcript rows check one snapshot", () => {
    let reads = 0;
    const bookmarks: MeetingBookmark[] = Array.from({ length: 120 }, (_, index) => ({
      id: String(index),
      timestamp_ms: index * 5000,
      created_at: new Date(index * 5000).toISOString(),
      get segment_id() {
        reads++;
        return String(index * 10);
      },
    }));
    useBookmarkStore.setState({ bookmarks });
    const matches = Array.from({ length: 1200 }, (_, i) => state().getBookmarkForSegment(String(i))).filter(Boolean);
    expect(matches).toEqual(bookmarks);
    expect(reads).toBeLessThanOrEqual(bookmarks.length);
  });
});
