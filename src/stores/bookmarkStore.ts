import { create } from "zustand";
import type { MeetingBookmark } from "../lib/types";

interface BookmarkState {
  bookmarks: MeetingBookmark[];

  addBookmark: (timestampMs: number, note?: string, segmentId?: string) => MeetingBookmark;
  removeBookmark: (id: string) => void;
  toggleBookmark: (segmentId: string, timestampMs: number) => MeetingBookmark | null;
  updateBookmarkNote: (id: string, note: string) => void;
  getBookmarkForSegment: (segmentId: string) => MeetingBookmark | undefined;
  clearBookmarks: () => void;
}

// Each transcript line checks the same immutable list. Build its index once, retaining the
// first match (like Array.find) even when several notes point to the same segment.
const segmentIndexes = new WeakMap<MeetingBookmark[], Map<string, MeetingBookmark>>();

function bySegment(bookmarks: MeetingBookmark[]) {
  let index = segmentIndexes.get(bookmarks);
  if (!index) {
    index = new Map();
    for (const bookmark of bookmarks) {
      const id = bookmark.segment_id;
      if (id !== undefined && !index.has(id)) index.set(id, bookmark);
    }
    segmentIndexes.set(bookmarks, index);
  }
  return index;
}

export const useBookmarkStore = create<BookmarkState>((set, get) => ({
  bookmarks: [],

  addBookmark: (timestampMs, note, segmentId) => {
    const bookmark: MeetingBookmark = {
      id: `bookmark_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp_ms: timestampMs,
      segment_id: segmentId,
      note,
      created_at: new Date().toISOString(),
    };
    set((s) => ({ bookmarks: [...s.bookmarks, bookmark] }));
    return bookmark;
  },

  removeBookmark: (id) => {
    set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id) }));
  },

  toggleBookmark: (segmentId, timestampMs) => {
    const existing = get().getBookmarkForSegment(segmentId);
    if (existing) {
      get().removeBookmark(existing.id);
      return null;
    }
    return get().addBookmark(timestampMs, undefined, segmentId);
  },

  getBookmarkForSegment: (segmentId) => bySegment(get().bookmarks).get(segmentId),

  updateBookmarkNote: (id, note) => {
    set((s) => ({
      bookmarks: s.bookmarks.map((b) =>
        b.id === id ? { ...b, note } : b
      ),
    }));
  },

  clearBookmarks: () => {
    set({ bookmarks: [] });
  },
}));
