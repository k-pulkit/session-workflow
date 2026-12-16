/** help.md as data: each `# ` heading is a group, each `## ` heading a part with a markdown body. */
export interface HelpPart { id: string; title: string; body: string }
export interface HelpGroup { title: string; intro: string; parts: HelpPart[] }

export const slug = (s: string) => s.toLowerCase().replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Splits help text into groups and parts; headings inside code fences are left alone. */
export function parseHelp(text: string): HelpGroup[] {
  const groups: HelpGroup[] = [];
  let g: HelpGroup | null = null;
  let p: HelpPart | null = null;
  let fence = false;
  const add = (line: string) => {
    if (p) p.body += `${line}\n`;
    else if (g) g.intro += `${line}\n`;
  };
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,2}) (.+)$/.exec(line);
    if (!h) {
      add(line);
      continue;
    }
    if (h[1] === "#") {
      g = { title: h[2].trim(), intro: "", parts: [] };
      groups.push(g);
      p = null;
    } else {
      if (!g) groups.push((g = { title: "Help", intro: "", parts: [] }));
      p = { id: slug(h[2]), title: h[2].trim(), body: "" };
      g.parts.push(p);
    }
  }
  for (const x of groups) {
    x.intro = x.intro.trim();
    for (const y of x.parts) y.body = y.body.trim();
  }
  return groups;
}

/** Which help part Ctrl+H opens on a page. */
export function helpFor(pathname: string): string {
  if (pathname === "/") return "sessions-page";
  if (pathname.startsWith("/settings")) return "settings-page";
  if (pathname.startsWith("/alignment")) return "alignment-page";
  const m = /^\/s\/[^/]+\/?([^/?]*)/.exec(pathname);
  if (!m) return "";
  const page: Record<string, string> = {
    "": "now-page", now: "now-page", tasks: "now-page", plan: "now-page", overview: "now-page", turn: "turn-page", cards: "cards-page", design: "design-page",
    requirements: "requirements-page", file: "files-page", journal: "journal-page", review: "now-page", alignment: "alignment-page",
  };
  return page[m[1]] ?? "";
}
