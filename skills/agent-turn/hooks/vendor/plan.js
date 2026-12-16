// Generated from packages/session-ui/src/shared/plan.ts by `npm run build:mod`. Do not edit.
// plan.ts sha256: 98aeb46995e4692f1ed6f0ad871c7dfea9996e7fa168f352d86581d9036120d8

// src/shared/plan.ts
var MODES = ["pair", "batch", "loop"];
var PACE_TO_MODE = { full: "pair", light: "pair", loop: "loop" };
var MARKERS = { " ": "todo", "~": "focus", x: "done", X: "done", "-": "dropped" };
var TYPE_ALIASES = {
  "build+hole": "build+hole",
  build: "build",
  quick: "quick",
  spike: "spike",
  learn: "build+hole",
  ship: "build"
};
var CHECKBOX = /^(\s*)[-*+]\s+\[([ xX~-])\](\*)?(?:\s+|$)(.*)$/;
var TASK = /^(?:\*\*)?(\d+(?:[a-z]\d*)?\.\d+)(?:\*\*)?[:.]?\s+(.*)$/i;
var TASK_WHO = /^[(\[`]\s*(pair|agent)\b[^)\]`]*[)\]`]\s*[:—–-]?\s*/i;
var HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
var PHASE_HEAD = /^(?:\*\*)?(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+(\d+)\b(?:\*\*)?\s*(.*)$/i;
var LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
var TYPE_TAG = /\[\s*(build\s*\+\s*hole|build|quick|spike|learn|ship)\s*\]/i;
var OUTCOME = /\bOutcome\s+(\d{4}-\d\d-\d\d)\s*:\s*/i;
var REASON = /(?:^|[—–;(.]|--|\s-)\s*why\b[^:]{0,40}:\s*/i;
var MODE_PREFIX = String.raw`^\s*(?:>\s*)*(?:[-*+]\s+)?(?:\*\*|__)?(Mode|Pace)\b`;
var MODE_LINE = new RegExp(`${MODE_PREFIX}(?:\\*\\*|__)?\\s*:(?:\\*\\*|__)?\\s*(.*?)\\s*$`, "i");
var MODE_LIKE = new RegExp(`${MODE_PREFIX}(?:\\*\\*|__)?\\s*(?:[=\u2014\u2013-]|\\*\\*|__|$|[a-z]+\\s*$)`, "i");
var RID = String.raw`R\d+(?:\.\d+)*`;
var COVERS = new RegExp(String.raw`\bcovers\s*:?\s*(${RID}(?:\s*(?:[,;]\s*(?:and\s+)?|and\s+)${RID})*)`, "gi");
function stripCovers(s) {
  return s.replace(COVERS, " ");
}
function coversIn(s) {
  const ids = [];
  for (const m of s.matchAll(COVERS)) {
    for (const x of m[1].split(/\s*(?:[,;]|\band\b)\s*/i)) {
      const id = x.toUpperCase();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}
var DESIGN_LINK = /\bdesign\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(?:\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))\s*\)|`?([^\s`()[\]]+\.md(?:#[^\s`)]*)?)`?)/i;
var DESIGN_LINK_TEXT = new RegExp(String.raw`[.;,]?\s*` + DESIGN_LINK.source + String.raw`[.;,]?`, "i");
function designLinkIn(s) {
  const m = DESIGN_LINK.exec(s);
  if (!m) return void 0;
  const target = (m[2] ?? m[3] ?? m[4].replace(/[.,;:!?]+$/, "")).trim();
  const hash = target.indexOf("#");
  const path = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? "" : target.slice(hash + 1);
  let p = path;
  try {
    p = decodeURI(path);
  } catch {
  }
  return { label: m[1]?.replace(/\*\*|__/g, "").trim() || target, path: p, ...anchor ? { anchor } : {} };
}
function plain(s) {
  return s.replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
}
function normType(raw) {
  const key = raw.toLowerCase().replace(/\s+/g, "");
  const type = TYPE_ALIASES[key] ?? "build";
  return key === type && raw === key ? { type } : { type, typeRaw: raw };
}
function trimSep(s) {
  return s.replace(/^[\s:;,.—–-]+/, "").replace(/[\s:;,.—–-]+$/, "").trim();
}
function parseStepText(raw) {
  let s = plain(raw);
  const out = { step: null, title: "", covers: [] };
  const head = /^Step\s+(\d+(?:[a-z]\d*)?)\b\s*/i.exec(s);
  if (head) {
    out.step = head[1].toLowerCase();
    s = s.slice(head[0].length);
    for (let i = 0; i < 2; i++) {
      const repo = /^\(([^()]{1,80})\)\s*/.exec(s);
      if (repo && !out.repo) {
        out.repo = repo[1].replace(/`/g, "").trim();
        s = s.slice(repo[0].length);
        continue;
      }
      const tag = /^\[([^\]]{1,20})\]\s*/.exec(s);
      if (tag && !out.type && TYPE_TAG.test(tag[0])) {
        Object.assign(out, normType(TYPE_TAG.exec(tag[0])[1]));
        s = s.slice(tag[0].length);
      }
    }
    s = s.replace(/^[:.\s—–-]+/, "");
  }
  if (!out.type) {
    const tag = TYPE_TAG.exec(s);
    if (tag) {
      Object.assign(out, normType(tag[1]));
      s = (s.slice(0, tag.index) + s.slice(tag.index + tag[0].length)).replace(/\s{2,}/g, " ").replace(/\s+([:;,])/g, "$1");
    }
  }
  out.covers = coversIn(s);
  const dl = designLinkIn(raw.replace(/\s+/g, " "));
  if (dl) out.designLink = dl;
  const oc = OUTCOME.exec(s);
  if (oc) {
    out.outcome = { date: oc[1], text: s.slice(oc.index + oc[0].length).trim() };
    s = s.slice(0, oc.index);
  }
  const why = REASON.exec(s);
  if (why) {
    let r = trimSep(s.slice(why.index + why[0].length));
    if (why[0].includes("(") && r.endsWith(")")) r = r.slice(0, -1).trim();
    out.reason = r;
    s = s.slice(0, why.index);
  }
  out.title = trimSep(s.replace(COVERS, " ").replace(/\s+([,;.])/g, "$1").replace(/([,;])(?:\s*[,;])+/g, "$1").replace(/\s{2,}/g, " "));
  return out;
}
function parseDesign(text) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^#{2,3}\s+(?:\d{4}-\d\d-\d\d\s*[—–-]+\s*)?Phase\s+(\d+)\s*\/\s*Step\s+(\d+(?:[a-z]\d*)?)\b(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const info = { phase: Number(m[1]), step: m[2].toLowerCase(), heading: lines[i].replace(/^#+\s+/, "").trim(), line: i + 1 };
    const tag = TYPE_TAG.exec(m[3]);
    if (tag) info.type = normType(tag[1]).type;
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const st = /^\s*(?:[-*+]\s+)?(?:\*\*)?Status(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/.exec(lines[j]);
      if (st) {
        info.status = st[1].trim();
        break;
      }
    }
    info.hasCode = hasCodeSection(lines.slice(i + 1));
    const repo = entryRepo(lines.slice(i + 1));
    if (repo) info.repo = repo;
    if (info.hasCode) {
      info.codeItems = codeItems(lines.slice(i + 1));
      info.openPairItems = openPairItems(lines.slice(i + 1));
      const next = designNext(lines.slice(i + 1));
      if (next) info.designNext = next;
    }
    return info;
  }
  return void 0;
}
function hasCodeSection(lines) {
  let fence = false;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) continue;
    if (/^#{1,2}\s/.test(l)) return false;
    if (/^###\s+(?:\*\*)?Code\b/i.test(l)) return true;
  }
  return false;
}
function entryRepo(lines) {
  for (const l of lines) {
    if (/^#{1,3}\s/.test(l)) return void 0;
    const m = /^\s*(?:[-*+]\s+)?(?:\*\*)?Repos?(?:\*\*)?\s*:(?:\*\*)?\s*`?([^`\s(,]+)/i.exec(l);
    if (m) return m[1];
  }
  return void 0;
}
var FILE_EXT = /\.(?:tsx?|jsx?|mjs|cjs|py|md|json|ya?ml|toml|sh|css|scss|html|sql|txt|go|rs|java|kt|rb|ini|cfg|lock|d\.ts)$/i;
var TESTS_LINE = /^(\s*)(?:([-*+])\s+)?(?:\*\*)?(?:tests?|test cases)(?:\*\*)?\s*:/i;
function refPath(ref) {
  const p = ref.trim().replace(/::[\w.$<>#-]+$/, "").replace(/:\d+(?:-\d+)?$/, "");
  if (!/^[\w.@~/+-]+$/.test(p) || /^\.+$/.test(p)) return void 0;
  return p.includes("/") || FILE_EXT.test(p) ? p : void 0;
}
function codeItems(lines) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  let inCode = false;
  let fence = false;
  let testsIndent = null;
  let tests;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence || /^\s*(```|~~~)/.test(l)) continue;
    if (/^#{1,3}\s/.test(l)) {
      if (inCode) break;
      inCode = /^###\s+(?:\*\*)?Code\b/i.test(l);
      continue;
    }
    if (!inCode || !l.trim()) continue;
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(l);
    if (testsIndent !== null && tests) {
      if (bullet && bullet[1].length > testsIndent) {
        tests.cases = (tests.cases ?? 0) + 1;
        continue;
      }
      testsIndent = null;
    }
    const t = TESTS_LINE.exec(l);
    if (t && !tests) {
      tests = { kind: "tests", label: "tests", cases: 0 };
      out.push(tests);
      testsIndent = t[2] ? t[1].length : -1;
      continue;
    }
    if (!bullet) continue;
    const m = /^[^`]*`([^`]+)`(.*)$/.exec(bullet[2]);
    const path = m ? refPath(m[1]) : void 0;
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const note = m[2].replace(/^[\s:—–-]+/, "").replace(/`/g, "").trim();
    out.push({ kind: "file", path, label: note ? `${path}  ${note}` : path });
  }
  if (tests?.cases) tests.label = `tests  ${tests.cases} case${tests.cases === 1 ? "" : "s"}`;
  return out;
}
var PAIR_MARK = /[(\[`]\s*pair\b([^)\]`]*)[)\]`]/i;
function openPairItems(lines) {
  return pairScan(lines).open;
}
function designNext(lines) {
  return pairScan(lines).next;
}
function pairScan(lines) {
  let next;
  let inCode = false;
  let fence = false;
  let open = 0;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (/^#{1,3}\s/.test(l)) {
      if (inCode) break;
      inCode = /^###\s+(?:\*\*)?Code\b/i.test(l);
      continue;
    }
    if (!inCode || !/^\s*[-*+]\s/.test(l)) continue;
    const m = PAIR_MARK.exec(l);
    if (!m || /\bdone\b/i.test(m[1])) continue;
    if (++open === 1 && /\bto design\b/i.test(m[1])) next = /\b\d+(?:[a-z]\d*)?\.\d+\b/i.exec(l.slice(0, m.index))?.[0] ?? "the step";
  }
  return { open, next };
}
function pastSpec(status) {
  const s = (status ?? "").trim();
  return /^SPEC\s+answered\b/i.test(s) || /^(BUILD|DEBUG|REVIEW)\b/i.test(s);
}
function missingCodeSection(type, status, hasCode) {
  return (type === "build" || type === "build+hole") && pastSpec(status) && hasCode !== true;
}
function parsePlan(planText, designText) {
  const lines = String(planText ?? "").replace(/\r/g, "").split("\n");
  const model = {
    title: "",
    phases: [],
    preamble: [],
    mode: "pair",
    counts: { todo: 0, focus: 0, done: 0, dropped: 0, total: 0 }
  };
  let phase = null;
  let step = null;
  let stepIndent = 0;
  let task = null;
  let taskIndent = 0;
  let inFence = false;
  let phaseLevel = 0;
  const ensurePhase = () => {
    if (!phase) {
      phase = { number: null, title: "", line: 0, steps: [], notes: [] };
      model.phases.push(phase);
    }
    return phase;
  };
  const note = (l) => {
    if (step) step.notes.push(l);
    else if (phase) phase.notes.push(l);
    else model.preamble.push(l);
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    if (inFence || /^\s*(```|~~~)/.test(l)) {
      note(l);
      continue;
    }
    const h = HEADING.exec(l);
    if (h) {
      const level = h[1].length;
      const text = plain(h[2]);
      const ph = PHASE_HEAD.exec(text);
      step = null;
      if (level === 1 && !model.title) {
        model.title = text;
        continue;
      }
      if (ph && level >= 2) {
        phase = { number: Number(ph[1]), title: trimSep(ph[2]), line: i + 1, steps: [], notes: [] };
        phaseLevel = level;
        model.phases.push(phase);
        continue;
      }
      if (phase && phase.number !== null && level > phaseLevel) {
        note(l);
        continue;
      }
      phase = { number: null, title: text, line: i + 1, steps: [], notes: [] };
      phaseLevel = level;
      model.phases.push(phase);
      continue;
    }
    const cb = CHECKBOX.exec(l);
    const indent = cb ? cb[1].replace(/\t/g, "    ").length : 0;
    const isStep = cb && (indent <= 1 || /^(?:\*\*)?Step\s+\d/i.test(cb[4]) || !step);
    if (cb && isStep) {
      const parts = parseStepText(cb[4]);
      step = {
        marker: MARKERS[cb[2]] ?? "todo",
        optional: !!cb[3],
        phase: ensurePhase().number,
        ...parts,
        line: i + 1,
        text: cb[4].trim(),
        notes: [],
        tasks: []
      };
      stepIndent = indent;
      task = null;
      ensurePhase().steps.push(step);
      continue;
    }
    const tm = cb && step && TASK.exec(cb[4].trim());
    if (cb && step && tm) {
      const who = TASK_WHO.exec(tm[2]);
      task = { marker: MARKERS[cb[2]] ?? "todo", id: tm[1], text: tm[2].slice(who?.[0].length ?? 0).trim(), line: i + 1 };
      if (who) task.who = who[1].toLowerCase();
      taskIndent = indent;
      step.tasks.push(task);
      continue;
    }
    if (step && task && l.trim() && !LIST_ITEM.test(l) && l.search(/\S/) > taskIndent) {
      task.text = `${task.text} ${l.trim()}`;
      continue;
    }
    if (step && l.trim() && !LIST_ITEM.test(l) && /^\s+/.test(l) && l.search(/\S/) > stepIndent) {
      step.text = `${step.text} ${l.trim()}`;
      const keepType = step.type;
      Object.assign(step, parseStepText(step.text));
      if (!step.type && keepType) step.type = keepType;
      continue;
    }
    if (step && l.trim() && !(/^\s/.test(l) || cb && indent > stepIndent)) {
      step = null;
    }
    if (!l.trim()) {
      const nxt = lines.slice(i + 1).find((x) => x.trim());
      if (step && !(nxt && /^\s+\S/.test(nxt))) step = null;
      continue;
    }
    note(l);
  }
  for (const p of model.phases) {
    for (const s of p.steps) {
      if (!s.outcome) {
        for (const n of s.notes) {
          const oc = OUTCOME.exec(plain(n));
          if (oc) {
            const t = plain(n);
            s.outcome = { date: oc[1], text: t.slice(oc.index + oc[0].length).trim() };
            break;
          }
        }
      }
      for (const n of s.notes) {
        for (const id of coversIn(plain(n))) if (!s.covers.includes(id)) s.covers.push(id);
        if (!s.designLink) {
          const dl = designLinkIn(n.replace(/\s+/g, " "));
          if (dl) s.designLink = dl;
        }
      }
      model.counts[s.marker]++;
      model.counts.total++;
    }
  }
  let modeFence = false;
  const found = {};
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) {
      modeFence = !modeFence;
      continue;
    }
    if (modeFence) continue;
    const h = HEADING.exec(l);
    if (h && h[1].length >= 2 && PHASE_HEAD.test(plain(h[2]))) break;
    const mm = MODE_LINE.exec(l);
    const like = mm ? null : MODE_LIKE.exec(l);
    const key = ((mm ?? like)?.[1] ?? "").toLowerCase();
    if (!key || found[key]) continue;
    if (mm) {
      const v = plain(mm[2]).replace(/[`*_]/g, "").trim();
      found[key] = { value: v.toLowerCase().split(/[\s(—–-]/)[0], raw: v || l.trim(), line: i + 1 };
    } else found[key] = { raw: l.trim(), line: i + 1 };
  }
  const fromMode = found.mode?.value !== void 0 && MODES.includes(found.mode.value) ? found.mode.value : void 0;
  const fromPace = found.pace?.value !== void 0 ? PACE_TO_MODE[found.pace.value] : void 0;
  if (found.mode) {
    model.modeLine = found.mode.line;
    model.modeFrom = "mode";
    if (fromMode) model.mode = fromMode;
    else {
      model.modeRaw = found.mode.raw;
      if (fromPace) model.mode = fromPace;
    }
  } else if (found.pace) {
    model.modeLine = found.pace.line;
    model.modeFrom = "pace";
    if (fromPace) model.mode = fromPace;
    else model.modeRaw = found.pace.raw;
  }
  model.phases = model.phases.filter((p) => p.number !== null || p.steps.length);
  const design = designText ? parseDesign(designText) : void 0;
  if (design) {
    model.design = design;
    const hit = allSteps(model).find((s) => s.phase === design.phase && s.step === design.step);
    if (hit) hit.design = design;
  }
  model.focus = allSteps(model).find((s) => s.marker === "focus") ?? allSteps(model).find((s) => s.design);
  return model;
}
function taskProgress(s) {
  const live = s.tasks.filter((t) => t.marker !== "dropped");
  const now = live.find((t) => t.marker === "focus") ?? live.find((t) => t.marker === "todo");
  return { done: live.filter((t) => t.marker === "done").length, total: live.length, ...now ? { now } : {} };
}
function allSteps(m) {
  return m.phases.flatMap((p) => p.steps);
}
function phaseProgress(p) {
  const live = p.steps.filter((s) => s.marker !== "dropped");
  return { done: live.filter((s) => s.marker === "done").length, total: live.length };
}
var PAIR_DUE_DAYS = 14;
var CODE_ENTRY = /^[-*]\s+\[(\d{4}-\d\d-\d\d(?: \d\d:\d\d)?)\]\s*code\s*:\s*(.*)$/i;
var PAIRED = /\bpaired\s*\(\s*(\d+)\s+moves?\s*\)/gi;
var OWNED = /\bhole owned\b|\buser hand[- ]wrote\b|\buser wrote the (?:pseudocode|failing tests|tests)\b/i;
function isPaired(text) {
  return [...text.matchAll(PAIRED)].some((m) => Number(m[1]) >= 1) || OWNED.test(text);
}
function dayNumber(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 864e5);
}
function lastPairedStep(journals, today) {
  const now = today ?? (() => {
    const d = /* @__PURE__ */ new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  let best = null;
  for (const j of journals) {
    String(j.text ?? "").replace(/\r/g, "").split("\n").forEach((l, i) => {
      const m = CODE_ENTRY.exec(l);
      if (!m || !isPaired(m[2])) return;
      if (best && m[1] <= best.stamp) return;
      best = { session: j.session, stamp: m[1], line: i + 1, days: Math.max(0, dayNumber(now) - dayNumber(m[1].slice(0, 10))) };
    });
  }
  return best;
}
function pairDue(h) {
  return !h || h.days > PAIR_DUE_DAYS;
}
function pairedStepLine(h, withWhere = true) {
  const due = pairDue(h) ? ` - due (over ${PAIR_DUE_DAYS} days)` : "";
  if (!h) return `Last paired step: none in any Journal.md${due}`;
  const ago = h.days === 0 ? "today" : h.days === 1 ? "1 day ago" : `${h.days} days ago`;
  return `Last paired step: ${ago}${withWhere ? ` (${h.session}, ${h.stamp.slice(0, 10)})` : ""}${due}`;
}
var HOLE_DUE_DAYS = PAIR_DUE_DAYS;
var lastOwnedHole = lastPairedStep;
var holeDue = pairDue;
var ownedHoleLine = pairedStepLine;
export {
  DESIGN_LINK_TEXT,
  HOLE_DUE_DAYS,
  MODES,
  PACE_TO_MODE,
  PAIR_DUE_DAYS,
  allSteps,
  codeItems,
  designLinkIn,
  designNext,
  hasCodeSection,
  holeDue,
  lastOwnedHole,
  lastPairedStep,
  missingCodeSection,
  openPairItems,
  ownedHoleLine,
  pairDue,
  pairedStepLine,
  parseDesign,
  parsePlan,
  parseStepText,
  pastSpec,
  phaseProgress,
  stripCovers,
  taskProgress
};
