// Identifiers the radar must match exactly: versions, PR numbers, commit
// hashes, ticket keys and upper-case codes. "1.7.4" never matches "1.7.3",
// and an identifier written against Chinese text ("UED1.7.4版") still counts.

export type IdentifierKind = "version" | "pr" | "hash" | "ticket" | "code";

export interface Identifier {
  kind: IdentifierKind;
  /** Normalised: versions without "v" and lowercase ("1.7.4-rc1"), PRs as "#42", hashes lowercase, tickets and codes uppercase. */
  value: string;
}

/** Kinds a question must find in its evidence before an answer can count as verified. */
export const HARD_KINDS: ReadonlySet<IdentifierKind> = new Set(["version", "pr", "hash", "ticket"]);

const TICKET = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9}-\d{1,6})(?![A-Za-z0-9])/gu;
const PR = /(?:(?<![A-Za-z0-9])(?:PR|MR)\s*#?\s*|#\s*)(\d{1,6})(?!\d)/giu;
// A pre-release or build suffix is part of the version: "1.7.4-rc1" and "1.7.4-1052" are not "1.7.4".
// A number right before another dotted number is a range, so "1.7.3-1.7.4" stays two versions.
const VERSION = /(?<![\d.])v?(\d{1,4}(?:\.\d{1,4}){1,3}(?:-(?:[a-z][0-9a-z]*|\d+(?!\d|\.\d))(?:[.-][0-9a-z]+)*)?(?:\+[0-9a-z]+(?:\.[0-9a-z]+)*)?)(?!\d|\.\d)/giu;
const HASH = /(?<![0-9A-Za-z])([0-9a-f]{6,40})(?![0-9A-Za-z])/giu;
// Letters only: "UED1.7.4" is the code UED and the version 1.7.4.
const CODE = /(?<![A-Za-z0-9])([A-Z]{2,10})(?![A-Za-z])/gu;

/** Upper-case words that are not identifiers ("OK", "PR" alone). */
const NOT_CODES = new Set(["OK", "PR", "MR", "AM", "PM", "TV", "ID"]);

function push(out: Identifier[], seen: Set<string>, kind: IdentifierKind, value: string) {
  const key = `${kind}:${value}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ kind, value });
}

/** Every identifier in `text`, in order of kind, each once. */
export function extractIdentifiers(text: string): Identifier[] {
  const src = text.normalize("NFKC");
  const out: Identifier[] = [];
  const seen = new Set<string>();
  const ticketParts = new Set<string>();
  for (const m of src.matchAll(TICKET)) {
    const value = m[1].toUpperCase();
    push(out, seen, "ticket", value);
    for (const part of value.split("-")) ticketParts.add(part);
  }
  for (const m of src.matchAll(PR)) push(out, seen, "pr", `#${m[1]}`);
  for (const m of src.matchAll(VERSION)) push(out, seen, "version", m[1].toLowerCase());
  for (const m of src.matchAll(HASH)) {
    const value = m[1].toLowerCase();
    // A hash has letters and digits: "deface" is a word, "123456" a number.
    if (/\d/u.test(value) && /[a-f]/u.test(value)) push(out, seen, "hash", value);
  }
  for (const m of src.matchAll(CODE)) {
    const value = m[1];
    if (NOT_CODES.has(value) || ticketParts.has(value)) continue;
    push(out, seen, "code", value);
  }
  return out;
}

export function isHard(id: Identifier): boolean {
  return HARD_KINDS.has(id.kind);
}

export function sameIdentifier(a: Identifier, b: Identifier): boolean {
  return a.kind === b.kind && a.value === b.value;
}

export function hasIdentifier(list: readonly Identifier[], id: Identifier): boolean {
  return list.some((x) => sameIdentifier(x, id));
}

/** How an identifier reads in the UI: "1.7.4", "#42", "abc123", "TKT-48". */
export function identifierLabel(id: Identifier): string {
  return id.value;
}
