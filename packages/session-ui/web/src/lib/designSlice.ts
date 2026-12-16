import { anchorText } from "@shared/slug";
import type { DesignLink, Step } from "@shared/plan";
import type { DesignTopic } from "./api";

// Every markdown link into design/ on the step line: `[dashboard § Review](design/dashboard.md#review)`.
const LINK = /\[([^\]]*)\]\(\s*<?(design\/[^)#>]+?\.md)(?:#([^)>\s]+))?>?\s*\)/g;

/** The step's design links, in order, without repeats; the parsed `designLink` covers a bare path. */
export function stepDesignLinks(s: Pick<Step, "text" | "designLink">): DesignLink[] {
  const out = new Map<string, DesignLink>();
  const add = (l: DesignLink) => { const k = `${l.path}#${l.anchor ?? ""}`; if (!out.has(k)) out.set(k, l); };
  for (const m of s.text.matchAll(LINK)) add({ label: m[1] || m[2], path: m[2], anchor: m[3] });
  if (s.designLink) add(s.designLink);
  return [...out.values()];
}

export interface DesignSlice {
  link: DesignLink;
  /** The topic the link points at; absent when there is no such file. */
  topic?: DesignTopic;
  /** The section heading, when the link has an anchor that resolves. */
  heading?: string;
  /** The section's markdown (heading excluded); absent when the anchor does not resolve. */
  body?: string;
}

/** The part of a design topic a link means: the anchored heading's section, or the file's opening for a bare link. */
export function sliceOf(link: DesignLink, topics: DesignTopic[]): DesignSlice {
  const topic = topics.find((t) => t.path === link.path);
  if (!topic) return { link };
  const lines = topic.text.replace(/\r/g, "").split("\n");
  const hs = topic.headings;
  const section = (i: number): DesignSlice => {
    const h = hs[i];
    // The section runs to the next heading at the same depth or above.
    const end = hs.slice(i + 1).find((x) => x.depth <= h.depth);
    return { link, topic, heading: h.text, body: lines.slice(h.line, end ? end.line - 1 : lines.length).join("\n").trim() };
  };
  if (link.anchor) {
    const want = anchorText(link.anchor).toLowerCase();
    const i = hs.findIndex((h) => h.slug === want);
    return i < 0 ? { link, topic } : section(i);
  }
  // A bare file link: the text under the title, up to the next heading; with none there, the first section.
  const start = hs[0]?.depth === 1 ? hs[0].line : 0;
  const next = hs.findIndex((x) => x.line > start);
  const opening = lines.slice(start, next >= 0 ? hs[next].line - 1 : lines.length).join("\n").trim();
  return opening || next < 0 ? { link, topic, body: opening || undefined } : section(next);
}
