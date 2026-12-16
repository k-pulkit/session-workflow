/**
 * Heading anchors the way GitHub (and VS Code's preview) make them, so a `design:` link such as
 * `design/state.md#slots-and-outcomes` can be checked and followed. Pure and dependency-free.
 */

/** GitHub's slug for one heading: lower case, punctuation dropped, spaces to dashes. */
export function githubSlug(heading: string): string {
  return heading
    .replace(/<[^>]*>/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export interface HeadingRef {
  /** 1-based source line. */
  line: number;
  depth: number;
  text: string;
  /** The anchor, unique in the file. */
  slug: string;
}

/** Every heading in a markdown text with its anchor; repeats get -1, -2, ... like GitHub. Fenced code is skipped. */
export function headings(text: string): HeadingRef[] {
  const seen = new Map<string, number>();
  const out: HeadingRef[] = [];
  let fence = false;
  String(text ?? "").replace(/\r/g, "").split("\n").forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence;
      return;
    }
    if (fence) return;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (!m) return;
    const base = githubSlug(m[2]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ line: i + 1, depth: m[1].length, text: m[2].replace(/\*\*|__|`/g, ""), slug: n ? `${base}-${n}` : base });
  });
  return out;
}

/** Every heading anchor in a markdown text, in order. */
export function headingSlugs(text: string): string[] {
  return headings(text).map((h) => h.slug);
}

/** A link's anchor with its %-escapes read; one that is not valid %-text stays as it is. */
export function anchorText(anchor: string): string {
  try {
    return decodeURIComponent(anchor);
  } catch {
    return anchor;
  }
}
