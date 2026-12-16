/** Resolves a relative link against the folder of `base` ("drafts/a.md" + "../Plan.md" -> "Plan.md"). */
export function resolveRel(base: string, rel: string): string {
  const parts = base.split("/").slice(0, -1);
  for (const seg of rel.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}
