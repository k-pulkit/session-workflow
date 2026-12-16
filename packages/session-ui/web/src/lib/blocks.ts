/**
 * Source line range of a rendered markdown block, from react-markdown's hast node positions.
 * A comment on a block is inserted after `data-le`. For a list item that is the end of the item's
 * own text, not of its nested list, so the comment stays with the item the user selected.
 * Pure (no DOM, no React), so tests can check it against real react-markdown output.
 */
interface Pos { start: { line: number }; end: { line: number } }
interface HNode { type?: string; tagName?: string; position?: Pos; children?: HNode[] }

export function blockLines(node: unknown, tag: string): { "data-ls": number; "data-le": number } | Record<string, never> {
  const n = node as HNode | undefined;
  const p = n?.position;
  if (!p) return {};
  let end = p.end.line;
  if (tag === "li" && n?.children) {
    const own = n.children.filter((c) => c.position && !(c.type === "element" && (c.tagName === "ul" || c.tagName === "ol")));
    if (own.length) end = Math.max(...own.map((c) => c.position!.end.line));
  }
  return { "data-ls": p.start.line, "data-le": end };
}
