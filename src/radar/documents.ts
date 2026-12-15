// The documents added to the radar for this meeting, cut into paragraphs that
// keep a stable id (document + position) and the document's version (a hash
// of its text), so evidence can be checked against what is loaded now.

import { extractIdentifiers, type Identifier } from "./identifiers";
import { hanBigrams, hanChars, latinWords, normalizeText, stableHash } from "./text";

export interface RadarParagraph {
  /** `<docId>#p<index>`: the same text at the same place keeps its id. */
  id: string;
  docId: string;
  /** 1-based position in the document. */
  index: number;
  /** The Markdown headings above it ("Release > UED 1.7.4"), or null. */
  heading: string | null;
  text: string;
  /** Leading spaces of its first line: a list item indented under another is deeper. */
  depth: number;
  /** The block it was cut from: the pieces of one long paragraph share it. */
  block: number;
  /** A table's header row: a title over the rows, like a heading. */
  isTableHeader: boolean;
  identifiers: Identifier[];
  bigrams: Set<string>;
  chars: Set<string>;
  words: Set<string>;
}

export interface RadarDocument {
  /** From the file's path: two files with the same name stay apart. */
  id: string;
  name: string;
  path: string;
  /** Hash of the text: changes whenever the file's content changes. */
  version: string;
  paragraphs: RadarParagraph[];
}

/** A paragraph longer than this is cut at sentence ends (the backend shows the model up to 1200 characters of one). */
const MAX_PARAGRAPH_CHARS = 600;

const HEADING = /^(#{1,6})\s+(.*)$/u;
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,3}[.)])\s+/u;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}/u;

interface Block {
  heading: string | null;
  text: string;
  depth: number;
  block: number;
  isTableHeader: boolean;
}

function indentOf(line: string): number {
  return (line.match(/^[ \t]*/u)?.[0] ?? "").replace(/\t/gu, "    ").length;
}

function headingPath(stack: string[]): string | null {
  const parts = stack.filter(Boolean);
  return parts.length ? parts.join(" > ") : null;
}

/** Cuts markdown or plain text into paragraph blocks under their headings. */
export function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const stack: string[] = [];
  let lines: string[] = [];
  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) blocks.push({ heading: headingPath(stack), text: body, depth: indentOf(lines[0]), block: blocks.length, isTableHeader: false });
    lines = [];
  };
  for (const raw of text.replace(/\r\n?/gu, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = line.match(HEADING);
    if (heading) {
      flush();
      const level = heading[1].length;
      stack.length = level - 1;
      stack[level - 1] = heading[2].trim();
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (TABLE_RULE.test(line)) {
      // The row just above a table's rule is its header.
      const last = blocks[blocks.length - 1];
      if (lines.length === 0 && last?.text.startsWith("|")) blocks[blocks.length - 1] = { ...last, isTableHeader: true };
      continue;
    }
    // Each list item and table row is a fact of its own.
    if (LIST_ITEM.test(line) || line.trimStart().startsWith("|")) flush();
    lines.push(line);
    if (line.trimStart().startsWith("|")) flush();
  }
  flush();
  return blocks.flatMap((b) => cutLong(b));
}

/** Pieces of at most the paragraph size: a run with no sentence end is cut where it gets too long. */
function pieces(text: string): string[] {
  return text.split(/(?<=[。！？!?])|(?<=\.)\s+/u).flatMap((piece) => {
    const chars = Array.from(piece);
    if (chars.length <= MAX_PARAGRAPH_CHARS) return [piece];
    const out: string[] = [];
    for (let i = 0; i < chars.length; i += MAX_PARAGRAPH_CHARS) out.push(chars.slice(i, i + MAX_PARAGRAPH_CHARS).join(""));
    return out;
  });
}

/**
 * Cuts a long paragraph at sentence ends. No paragraph is longer than the limit,
 * so what the model is shown and what its answer is checked against are the same text.
 */
function cutLong(block: Block): Block[] {
  if (Array.from(block.text).length <= MAX_PARAGRAPH_CHARS) return [block];
  const parts: Block[] = [];
  let current = "";
  for (const piece of pieces(block.text)) {
    if (current && Array.from(current).length + Array.from(piece).length > MAX_PARAGRAPH_CHARS) {
      parts.push({ ...block, text: current.trim() });
      current = "";
    }
    current += piece;
  }
  if (current.trim()) parts.push({ ...block, text: current.trim() });
  return parts;
}

/** Which documents, at which versions: changes when one is added, removed or edited. */
export function documentsSignature(docs: readonly RadarDocument[]): string {
  return docs.map((d) => `${d.id}@${d.version}`).sort().join("|");
}

export function fileName(path: string): string {
  const parts = path.split(/[\\/]/u);
  return parts[parts.length - 1] || path;
}

export function buildDocument(path: string, text: string): RadarDocument {
  const docId = `doc-${stableHash(path)}`;
  const paragraphs = splitBlocks(text).map((block, i): RadarParagraph => {
    const searchable = block.heading ? `${block.heading}\n${block.text}` : block.text;
    return {
      id: `${docId}#p${i + 1}`,
      docId,
      index: i + 1,
      heading: block.heading,
      text: block.text,
      depth: block.depth,
      block: block.block,
      isTableHeader: block.isTableHeader,
      identifiers: extractIdentifiers(searchable),
      bigrams: hanBigrams(searchable),
      chars: hanChars(searchable),
      words: latinWords(searchable),
    };
  });
  return { id: docId, name: fileName(path), path, version: stableHash(normalizeText(text)), paragraphs };
}
