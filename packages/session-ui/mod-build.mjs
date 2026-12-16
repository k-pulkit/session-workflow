// Copies the pure Plan.md parser into the agent-turn mod as one ES module.
// A mod can only import files inside its own folder, and the installer copies
// skills/session-* and skills/agent-turn alone, so the mod gets a committed bundle, not an import.
//   node mod-build.mjs           write the bundle and its .d.ts
//   node mod-build.mjs --check   exit 1 when the committed copy is stale
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src/shared/plan.ts");
const outDir = join(here, "../../skills/agent-turn/hooks/vendor");
// The sha256 line lets test/mod-vendor.test.ts spot a stale copy without a rebuild.
const sha = createHash("sha256").update(readFileSync(src)).digest("hex");
const BANNER = `// Generated from packages/session-ui/src/shared/plan.ts by \`npm run build:mod\`. Do not edit.\n// plan.ts sha256: ${sha}`;

export async function bundle() {
  const res = await build({
    entryPoints: [src], bundle: true, format: "esm", target: "es2022", write: false, legalComments: "none",
    banner: { js: BANNER },
  });
  // tsc writes the .d.ts to a fresh OS temp folder, removed (only it) afterwards.
  const tmp = mkdtempSync(join(tmpdir(), "mod-dts-"));
  try {
    execFileSync(join(here, "node_modules/.bin/tsc"), [
      src, "--declaration", "--emitDeclarationOnly", "--target", "es2022", "--module", "esnext",
      "--moduleResolution", "bundler", "--outDir", tmp,
    ]);
    return { js: res.outputFiles[0].text, dts: `${BANNER}\n${readFileSync(join(tmp, "plan.d.ts"), "utf8")}` };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { js, dts } = await bundle();
  const files = { "plan.js": js, "plan.d.ts": dts };
  if (process.argv.includes("--check")) {
    const stale = Object.entries(files).filter(([n, t]) => !existsSync(join(outDir, n)) || readFileSync(join(outDir, n), "utf8") !== t);
    if (stale.length) {
      console.error(`stale: ${stale.map(([n]) => n).join(", ")}; run npm run build:mod`);
      process.exit(1);
    }
    console.log("agent-turn vendor copy is up to date");
  } else {
    for (const [n, t] of Object.entries(files)) writeFileSync(join(outDir, n), t);
    console.log(`wrote ${Object.keys(files).join(", ")} to ${outDir}`);
  }
}
