/** Match literal text in the original string. Lowercasing first can shift offsets after a dotted I. */
export function transcriptPattern(query: string): RegExp {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
}
