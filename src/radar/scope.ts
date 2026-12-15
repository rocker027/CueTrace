// What a paragraph about the asked id is read together with. Notes often say
// the rest elsewhere: in the next paragraph ("後來被退回"), in a list item
// under it, in a lead-in or an item above it ("以下已回滾："), or in the next
// piece of a paragraph cut for length. None of those name the id, so each is
// read with the paragraph it hangs on. Under another heading, or in another
// document, a sentence that names no id can't be tied to it: a stated limit.

import type { RadarParagraph } from "./documents";
import { extractIdentifiers, isHard } from "./identifiers";
import type { RadarHit } from "./search";

const namesHardCache = new WeakMap<RadarParagraph, boolean>();

/** Whether a paragraph's own text, its heading aside, names an exact identifier. */
function namesHard(p: RadarParagraph): boolean {
  let named = namesHardCache.get(p);
  if (named === undefined) {
    named = extractIdentifiers(p.text).some(isHard);
    namesHardCache.set(p, named);
  }
  return named;
}

/** Above the hit: earlier pieces of its block, the items it is indented under, and the run of paragraphs naming no exact id. */
function above(all: readonly RadarParagraph[], at: number): RadarParagraph[] {
  const hit = all[at];
  const taken: RadarParagraph[] = [];
  let depth = hit.depth;
  let isNeighbour = true;
  for (let i = at - 1; i >= 0; i--) {
    const p = all[i];
    if (p.heading !== hit.heading) break;
    if (p.block === hit.block || p.depth < depth) {
      taken.push(p);
      depth = Math.min(depth, p.depth);
      if (p.block !== hit.block && namesHard(p)) isNeighbour = false;
    } else if (isNeighbour && !namesHard(p)) {
      taken.push(p);
    } else {
      isNeighbour = false;
      if (depth === 0) break;
    }
  }
  return taken.reverse();
}

/** Below the hit: later pieces of its block, the items indented under it, and the run of paragraphs naming no exact id. */
function below(all: readonly RadarParagraph[], at: number): RadarParagraph[] {
  const hit = all[at];
  const taken: RadarParagraph[] = [];
  for (let i = at + 1; i < all.length; i++) {
    const p = all[i];
    if (p.heading !== hit.heading) break;
    if (p.block !== hit.block && p.depth <= hit.depth && namesHard(p)) break;
    taken.push(p);
  }
  return taken;
}

/**
 * The paragraphs of `hit`'s document its reading takes in, in order, itself
 * included: every piece of its own block; the list items indented under it or
 * that it is indented under, whatever they name; and, under the same heading,
 * the paragraphs next to it up to the first that names an exact identifier.
 */
export function scopeOf(hit: RadarHit): RadarParagraph[] {
  const all = hit.doc.paragraphs;
  const at = all.indexOf(hit.paragraph);
  if (at < 0) return [hit.paragraph];
  return [...above(all, at), hit.paragraph, ...below(all, at)];
}

/**
 * What `hit` is read with: the text of its scope, pieces of one block joined
 * back into one paragraph, and the titles over it (its heading, a table's
 * header row), which are only checked for what speaks against it.
 */
export function readingOf(hit: RadarHit): { text: string; titles: string[] } {
  const scope = scopeOf(hit);
  const body = scope.filter((p) => p === hit.paragraph || !p.isTableHeader);
  const text = body.map((p, i) => (i === 0 ? "" : body[i - 1].block === p.block ? " " : "\n") + p.text).join("");
  const headers = scope.filter((p) => p !== hit.paragraph && p.isTableHeader).map((p) => p.text);
  return { text, titles: hit.paragraph.heading ? [hit.paragraph.heading, ...headers] : headers };
}
