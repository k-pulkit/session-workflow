import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import type { Context } from "hono";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".ico": "image/x-icon",
};

/** Serves the built web app from `web`; unknown paths are client routes and get index.html. */
export function webHandler(web: string | null) {
  return (c: Context) => {
    if (!web) return c.text("Web app not built. Run `npm run build`, or `npm run dev` and open http://localhost:5173.", 503);
    let rel = "";
    try {
      rel = decodeURIComponent(new URL(c.req.url).pathname).replace(/^\/+/, "");
    } catch {
      /* malformed % escape: treat it as a client route */
    }
    const file = resolve(web, rel);
    // Unknown paths are client routes: serve index.html.
    const ok = file.startsWith(web + sep) && existsSync(file) && statSync(file).isFile();
    const target = ok ? file : join(web, "index.html");
    const type = MIME[extname(target)] ?? "application/octet-stream";
    const cache = target.startsWith(join(web, "assets") + sep) ? "public, max-age=31536000, immutable" : "no-cache";
    return c.body(readFileSync(target), 200, { "content-type": type, "cache-control": cache });
  };
}

/**
 * Which build `web` holds: the hashed asset names its index.html loads (vite puts a content hash in each), read
 * fresh so a rebuild shows without a restart. "" when nothing is built; an open page reloads when this changes.
 */
export function buildId(web: string | null): string {
  if (!web) return "";
  try {
    return [...readFileSync(join(web, "index.html"), "utf8").matchAll(/\/assets\/([\w.-]+\.(?:js|css))/g)].map((m) => m[1]).sort().join(",");
  } catch {
    return "";
  }
}
