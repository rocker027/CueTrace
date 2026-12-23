import { createContext, useContext, type HTMLAttributes, type ReactNode } from "react";
import type { TranscriptSegment } from "../lib/types";

// Only the row shell and its text need the query. Keep speaker controls, bookmarks,
// tips and translation subscriptions mounted across searches in a long meeting.
export const TranscriptSearch = createContext<RegExp | null>(null);

export function SearchableLine({ segment, pickIds, ...props }: HTMLAttributes<HTMLDivElement> & {
  segment: TranscriptSegment;
  pickIds?: string;
}) {
  const pattern = useContext(TranscriptSearch);
  const hidden = pattern !== null && segment.text.search(pattern) < 0;
  return (
    <div
      {...props}
      aria-hidden={hidden || undefined}
      data-segment-id={hidden ? undefined : segment.id}
      data-segment-ids={hidden ? undefined : pickIds}
    />
  );
}

export function HighlightedText({ text }: { text: string }) {
  const pattern = useContext(TranscriptSearch);
  if (!pattern || text.search(pattern) < 0) return text;

  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > start) parts.push(text.slice(start, match.index));
    parts.push(
      <mark key={match.index} className="rounded-sm bg-highlight/30 text-foreground">
        {match[0]}
      </mark>,
    );
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}
