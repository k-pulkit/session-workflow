// Holds the two themes readable: text colours against the page colour, by the WCAG contrast ratio.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Tokens first (tokens.css), then the rules that use them (index.css).
const css = ["web/src/tokens.css", "web/src/index.css"].map((f) => readFileSync(join(process.cwd(), f), "utf8")).join("\n");

const lum = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: number[], b: number[]) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const tokens = (selector: string) => {
  const block = css.split(`${selector} {`)[1].split("}")[0];
  return (name: string) => block.match(new RegExp(`--${name}: (\\d+) (\\d+) (\\d+);`))!.slice(1).map(Number);
};

describe("theme contrast", () => {
  for (const selector of [":root", ".dark"]) {
    it(`${selector} ink and muted are readable on the page`, () => {
      const t = tokens(selector);
      expect(ratio(t("ink"), t("bg"))).toBeGreaterThanOrEqual(7);
      expect(ratio(t("muted"), t("bg"))).toBeGreaterThanOrEqual(4.5);
    });
  }

  for (const selector of [":root", ".dark"]) {
    it(`${selector} every text colour is readable on the page, a card, a chip and the selected row`, () => {
      const t = tokens(selector);
      for (const fg of ["ink", "ink-2", "muted", "accent", "good", "warn", "bad", "t-build", "t-quick", "t-spike", "t-hole"])
        for (const on of ["bg", "panel", "raised", "side", "sel"]) expect(ratio(t(fg), t(on)), `${fg} on ${on}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t("accent-ink"), t("accent")), "text on an accent button").toBeGreaterThanOrEqual(4.5);
    });

    it(`${selector} every card kind pill is readable`, () => {
      const t = tokens(selector);
      for (const k of ["why", "decision", "core", "risk", "data", "yours", "note"]) {
        expect([k, ratio(t(`k-${k}-ink`), t(`k-${k}`))]).toEqual([k, expect.any(Number)]);
        expect(ratio(t(`k-${k}-ink`), t(`k-${k}`)), k).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

describe("dashboard font", () => {
  it("turns on Inter's dashboard features and tabular numbers on the body, not in prose", () => {
    const body = css.match(/\nbody \{([^}]*)\}/)![1];
    expect(body).toMatch(/font-feature-settings:\s*"cv11",\s*"ss03",\s*"tnum"/);
    const prose = css.match(/\.prose-g \{([^}]*)\}/)![1];
    expect(prose).not.toMatch(/tnum/);
  });
});

describe("note cards read like comments", () => {
  it("card text is 12.5px", () => {
    expect(css).toMatch(/\.guide-note-text \{ font-size: 12\.5px;/);
  });
  it("a card is indented and capped in width", async () => {
    const src = readFileSync(join(process.cwd(), "web/src/components/Cards.tsx"), "utf8");
    expect(src).toMatch(/card-v guide-note[^"]*ml-10[^"]*max-w-\[44rem\]/);
  });
});

describe("the code window", () => {
  it("takes its colours from the page's tokens, so it is light on a light page", () => {
    expect(css).toMatch(/\.peek \{[^}]*background: rgb\(var\(--bg\)\)/);
    expect(css).not.toMatch(/--peek-/);
  });
});

describe("pane buttons", () => {
  it("centre their label with flex at a fixed height", () => {
    expect(css).toMatch(/\.pane-btn \{ @apply inline-flex h-7 items-center justify-center/);
    expect(css).toMatch(/\.stage-seg \{ @apply flex-1 border-t-\[6px\] pt-1/);
  });
  it("Next options are copy chips, the first one primary", () => {
    const src = readFileSync(join(process.cwd(), "web/src/components/SessionPane.tsx"), "utf8");
    expect(src).toMatch(/data-primary=\{i === 0 \|\| undefined\}[\s\S]{0,200}className="copy-chip"/);
  });
});

describe("design and implementation read as documents", () => {
  it("puts them on a sheet, with plain headings", () => {
    expect(css).toMatch(/\.doc-sheet \{[^}]*background: rgb\(var\(--panel\)\)/);
    expect(css).not.toMatch(/counter\(doc-h2/);
  });
});
