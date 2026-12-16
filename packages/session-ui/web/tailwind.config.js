import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const c = (v) => `rgb(var(--${v}) / <alpha-value>)`;

/** Every value is a CSS variable from src/tokens.css, so light and dark share one set of class names. */
export default {
  content: [here("./index.html"), here("./src/**/*.{ts,tsx}")],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        bg: c("bg"), panel: c("panel"), raised: c("raised"), line: c("line"), ink: c("ink"), muted: c("muted"),
        accent: c("accent"), "accent-ink": c("accent-ink"), good: c("good"), warn: c("warn"), bad: c("bad"),
        side: c("side"), rail: c("rail"), sel: c("sel"), status: c("status"),
        "line-strong": c("line-strong"), seg: c("seg"), "ink-2": c("ink-2"), "accent-hover": c("accent-hover"), "accent-soft": c("accent-soft"),
        // Step markers and step types: one hue each, so a plan reads at a glance.
        "m-todo": c("m-todo"), "m-focus": c("m-focus"), "m-done": c("m-done"), "m-dropped": c("m-dropped"),
        "t-hole": c("t-hole"), "t-build": c("t-build"), "t-quick": c("t-quick"), "t-spike": c("t-spike"),
      },
      fontFamily: { sans: ["var(--font-sans)"], mono: ["var(--font-mono)"] },
      // VS Code density for the chrome; reading text sets its own sizes (.prose-g).
      fontSize: {
        xs: ["var(--fs-label)", { lineHeight: "1.4" }],
        sm: ["var(--fs-body)", { lineHeight: "1.45" }],
        base: ["14px", { lineHeight: "1.5" }],
        // The token scale by role (tokens.css).
        title: ["var(--fs-title)", { lineHeight: "1.25" }],
        section: ["var(--fs-section)", { lineHeight: "1.35" }],
        body: ["var(--fs-body)", { lineHeight: "1.45" }],
        control: ["var(--fs-control)", { lineHeight: "1.4" }],
        small: ["var(--fs-small)", { lineHeight: "1.4" }],
        label: ["var(--fs-label)", { lineHeight: "1.4" }],
      },
      spacing: { t1: "var(--sp-1)", t2: "var(--sp-2)", t3: "var(--sp-3)", t4: "var(--sp-4)", t5: "var(--sp-5)", t6: "var(--sp-6)" },
      borderRadius: { ctl: "var(--r-ctl)", panel: "var(--r-panel)", pill: "var(--r-pill)" },
      opacity: { 8: "0.08", 12: "0.12", 35: "0.35", 45: "0.45", 55: "0.55", 85: "0.85" },
    },
  },
};
