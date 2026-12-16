import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { webHandler } from "../src/server/web.js";
import { insertComment } from "../src/server/writes.js";
import { makeRoot } from "./helpers.js";

const DRAFT = "Status: DRAFT\n\n## Choices\n\n- [DECIDE] cache or not?\n- [YOU] name it.\n";

describe("symlink escapes", () => {
  it("pending-review refuses a symlinked hand-off file (would append to Plan.md)", async () => {
    const { req, sess } = makeRoot({ "drafts/a.draft.md": "x" });
    symlinkSync("../Plan.md", join(sess, "drafts/.pending-review.md"));
    const before = readFileSync(join(sess, "Plan.md"), "utf8");
    const r = await req("/api/pending-review", { s: "demo", items: [{ p: "drafts/a.draft.md", line: 1, quote: "x", comment: "c" }] });
    expect(r.status).toBe(400);
    expect(readFileSync(join(sess, "Plan.md"), "utf8")).toBe(before);
  });

  it("archive-drafts refuses a drafts/ folder that is a symlink out of the session", async () => {
    const { req, sess, root } = makeRoot();
    const out = join(root, "elsewhere");
    mkdirSync(out);
    for (let i = 0; i < 12; i++) writeFileSync(join(out, `o${i}.md`), "done");
    symlinkSync(out, join(sess, "drafts"));
    const r = await req("/api/archive-drafts", { s: "demo" });
    expect(r.status).toBe(400);
    expect(readdirSync(out)).toHaveLength(12);
  });

  it("trash and archive-drafts refuse an archive/ folder that is a symlink out of the session", async () => {
    const files: Record<string, string> = { "drafts/old.draft.md": "x" };
    for (let i = 0; i < 12; i++) files[`drafts/d${i}.md`] = "done";
    const { req, sess, root } = makeRoot(files);
    const out = join(root, "outside-archive");
    mkdirSync(out);
    symlinkSync(out, join(sess, "archive"));
    expect((await req("/api/trash", { s: "demo", p: "drafts/old.draft.md" })).status).toBe(400);
    expect((await req("/api/archive-drafts", { s: "demo" })).status).toBe(400);
    expect(readdirSync(out)).toEqual([]);
  });
});

describe("host and origin checks", () => {
  const post = (host: string, origin?: string) => ({
    method: "POST",
    headers: { "content-type": "application/json", host, ...(origin ? { origin } : {}) },
    body: JSON.stringify({ s: "demo" }),
  });
  it("rejects a rebound Host and a cross-origin POST, allows same origin", async () => {
    const { app } = makeRoot();
    expect((await app.request("/api/config", { headers: { host: "evil.example:8765" } })).status).toBe(403);
    expect((await app.request("/api/archive-drafts", post("localhost:8765", "http://evil.example"))).status).toBe(403);
    expect((await app.request("/api/archive-drafts", post("localhost:8765", "http://localhost:9999"))).status).toBe(403);
    expect((await app.request("/api/archive-drafts", post("localhost:8765", "http://localhost:8765"))).status).toBe(200);
    for (const host of ["localhost:8765", "127.0.0.1:8765", "[::1]:8765", "localhost"]) {
      expect((await app.request("/api/config", { headers: { host } })).status, host).toBe(200);
    }
    expect((await app.request("/api/config")).status).toBe(200);
  });
  it("allows the configured --host", async () => {
    const { root } = makeRoot();
    const { createApp } = await import("../src/server/app.js");
    const app = createApp({ root, helpPath: join(root, "help.md"), skillPath: join(root, "x.md"), host: "192.168.1.5" });
    expect((await app.request("/api/config", { headers: { host: "192.168.1.5:8765" } })).status).toBe(200);
    expect((await app.request("/api/config", { headers: { host: "192.168.1.6:8765" } })).status).toBe(403);
  });
});

describe("CRLF files keep CRLF", () => {
  it("answerMarker inserts a CRLF line", async () => {
    const { req, sess } = makeRoot({ "drafts/x.draft.md": DRAFT.replace(/\n/g, "\r\n") });
    const r = await req("/api/marker", { s: "demo", p: "drafts/x.draft.md", line: 5, orig: "- [DECIDE] cache or not?\r", answer: "yes" });
    expect(r.status).toBe(200);
    const t = readFileSync(join(sess, "drafts/x.draft.md"), "utf8");
    expect(t.replace(/\r\n/g, "")).not.toContain("\n");
    expect(t).toContain("  A: yes\r\n");
  });
  it("answerMarker keeps CRLF when filling an empty placeholder", async () => {
    const { req, sess } = makeRoot({ "drafts/x.draft.md": "## A\r\n\r\n- [YOU] name it.\r\n  A:\r\n" });
    await req("/api/marker", { s: "demo", p: "drafts/x.draft.md", line: 3, orig: "- [YOU] name it.\r", answer: "n" });
    expect(readFileSync(join(sess, "drafts/x.draft.md"), "utf8")).toBe("## A\r\n\r\n- [YOU] name it.\r\n  A: n\r\n");
  });
  it("insertComment inserts CRLF lines", () => {
    const out = insertComment("Para one.\r\nNext para.\r\n", 1, "c");
    expect(out.text.replace(/\r\n/g, "")).not.toContain("\n");
    const li = insertComment("- item\r\n- two\r\n", 1, "c");
    expect(li.text).toBe("- item\r\n  [COMMENT: c]\r\n- two\r\n");
  });
});

describe("web handler", () => {
  it("serves index.html for a malformed % escape instead of a 500", async () => {
    const web = mkdtempSync(join(tmpdir(), "sui-web-"));
    writeFileSync(join(web, "index.html"), "<html>app</html>");
    const app = new Hono().get("*", webHandler(web));
    const r = await app.request("/s/%E0%A4%A");
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("<html>app</html>");
  });
});

describe("/raw sandbox", () => {
  it("sends a sandbox CSP", async () => {
    const { req } = makeRoot({ "lenses/v/index.html": "<script>1</script>" });
    const r = await req("/raw?s=demo&p=lenses/v/index.html");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
  });
});

describe("atomic writes", () => {
  it("answerMarker and addComment replace the file instead of writing through a hard link", async () => {
    const { req, sess, root } = makeRoot();
    const outA = join(root, "linked-a.md");
    writeFileSync(outA, DRAFT);
    linkSync(outA, join(sess, "drafts-x.md"));
    mkdirSync(join(sess, "drafts"));
    linkSync(outA, join(sess, "drafts/x.draft.md"));
    const r = await req("/api/marker", { s: "demo", p: "drafts/x.draft.md", line: 5, orig: "- [DECIDE] cache or not?", answer: "yes" });
    expect(r.status).toBe(200);
    expect(readFileSync(outA, "utf8")).toBe(DRAFT);
    expect(readFileSync(join(sess, "drafts/x.draft.md"), "utf8")).toContain("A: yes");

    const mtime = statSync(join(sess, "drafts-x.md")).mtimeMs / 1000;
    const c = await req("/api/comment", { s: "demo", p: "drafts-x.md", line: 1, mtime, comment: "hi" });
    expect(c.status).toBe(200);
    expect(readFileSync(outA, "utf8")).toBe(DRAFT);
    expect(readdirSync(join(sess, "drafts")).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});

describe("insertComment in a list item's fenced block", () => {
  it("indents the comment to the block so the list continues", () => {
    const doc = ["- item", "", "  ```", "  code", "  ```", "- next"].join("\n");
    const out = insertComment(doc, 5, "x");
    expect(out.text.split("\n").slice(5, 8)).toEqual(["", "  [COMMENT: x]", ""]);
  });
});
