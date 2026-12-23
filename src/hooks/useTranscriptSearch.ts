import { useState, useMemo, useCallback, useEffect } from "react";
import type { MergedSegment } from "../lib/mergeSegments";

export interface SearchMatch {
  segmentIndex: number;
  startOffset: number;
}

export interface TranscriptSearchState {
  query: string;
  setQuery: (q: string) => void;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  matches: SearchMatch[];
  currentMatchIndex: number;
  nextMatch: () => void;
  prevMatch: () => void;
  totalMatches: number;
}

// Search exactly the text on screen, after trimming and merging. Offsets in a second
// source segment are relative to the merged row, just like the marks drawn by TranscriptRow.
export function useTranscriptSearch(rows: readonly MergedSegment[], original = false): TranscriptSearchState {
  const [query, setQueryRaw] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [cursor, setCursor] = useState(0);

  const setQuery = useCallback((value: string) => {
    setQueryRaw(value);
    setCursor(0);
  }, []);

  const matches = useMemo(() => {
    if (!query.trim()) return [];
    // Literal, non-overlapping matches in the original string. Lowercasing the whole
    // string would shift UTF-16 offsets after letters such as uppercase dotted I.
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    const result: SearchMatch[] = [];
    rows.forEach((row, segmentIndex) => {
      if (row.hidden || row.removed) return;
      const text = original ? row.originalText : row.text;
      for (const match of text.matchAll(pattern)) result.push({ segmentIndex, startOffset: match.index });
    });
    return result;
  }, [rows, original, query]);

  useEffect(() => setCursor(0), [rows, original]);
  const currentMatchIndex = cursor < matches.length ? cursor : 0;
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
  }, [setQuery]);

  const nextMatch = useCallback(() => {
    if (matches.length === 0) return;
    setCursor((prev) => (prev + 1) % matches.length);
  }, [matches.length]);

  const prevMatch = useCallback(() => {
    if (matches.length === 0) return;
    setCursor((prev) => (prev - 1 + matches.length) % matches.length);
  }, [matches.length]);

  return {
    query,
    setQuery,
    isOpen,
    open,
    close,
    matches,
    currentMatchIndex,
    nextMatch,
    prevMatch,
    totalMatches: matches.length,
  };
}
