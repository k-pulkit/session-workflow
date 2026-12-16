import { describe, expect, test } from 'claude-code/testing'

import {
  applyTodoCall, bandLine, boxLines, dashboardUrl, headerOf, lastTestLine, offFlowOf, stepperOf, widgetRows, workTreeLine, checklistOf, fallbackOptions, parseNextLine, contextText, pathMatches, stepStartOf, bannerOf, boxText, codeGateWarning, codeSectionMissing, editGateWarning, editedFile,
  focusOf, hasFocusMarker, isGoPrompt, isUnderClaudeDir, lookupDirs, resolvePath, sessionPathOf, nextLine, outstanding, paneRows, pickSession, relUnder, repoHeader, agentTurnSession, onBranch, driftBanner, driftOf, staleTurn, parseTurn, turnLines, interruptedLines, reloadTurn, subagentLine, withoutWrap, targetsRepo, choiceOf, matchChoices, noPlanOf, codeFactsOf, codeLines, carryText, unseenAnswers, MAX_ANSWERS, notesFileOf, isNoted, unnotedStaged, gitCommitOf, notedOfOutput, NO_PLAN, appPlanArgs, appWrapArgs,
  stageSummary, statusText, testLabel, testOutcome, viewOf, wfInput, archivedOf, outwardOf, pushAsked,
  bar, barSegs, boxLineSegs, boxLook, fitLine, lineText, paneLook, stagesOf, stepperLines, workTreeOf, lastTestOf, PLAIN_BELOW, CARD_CHROME,
  skillName, skillWarning,
} from './core'
import type { Line, Section, TurnState, TurnView, Wf } from './core'
import { lastPairedStep, pairedStepLine, parsePlan } from './vendor/plan.js'

const plan = (focusLine: string, mode = '') => `# Plan - demo
${mode}
## Phase 1 - Scaffold

- [x] Step 1 [quick]: set up the repo
- [x] Step 2 [build]: config loader

## Phase 2 - Parse

- [x] Step 1 [build]: read files
${focusLine}
- [ ] Step 3 [build]: wire the API
- [-] Step 4 [spike]: try a cache
`

const design = (status: string, step = '2', tag = 'build+hole', code = true) => `# Design (in progress) - demo

## Phase 2 / Step ${step} [${tag}] - parse widgets
Repo: acme/widgets
Status: ${status}
${code ? '\n### Code\n- `src/w.ts::parse`: new\n' : ''}`

const wf = (o: Partial<Wf>): Wf => ({ ok: true, stage: 'SPEC', required_now: [], message: 'm', valid_next_events: [], ...o })

const HOLE = '- [~] Step 2 [build+hole]: parse widgets'

describe('focusOf', () => {
  test('codeFactsOf and codeLines: changed files with note counts, bare files first, brief and attention', () => {
    const notes = JSON.stringify({ brief: 'Adds a. Then b.', notes: [{ file: 'src/a.ts', weight: 'attention' }, { file: 'src/a.ts', weight: 'core' }, { file: 'src/old.ts', weight: 'minor' }] })
    const c = codeFactsOf('3\t1\tsrc/a.ts\n2\t0\tsrc/b.ts\n1\t1\t.claude/sessions/x/Plan.md\n', ['src/new.ts'], notes)!
    expect(c.files.map(f => [f.path, f.notes])).toEqual([['src/b.ts', 0], ['src/new.ts', 0], ['src/a.ts', 2], ['src/old.ts', 1]])
    expect(c.brief).toBe("Adds a.")
    expect(c.attention).toBe(1)
    const text = codeLines(c).map(l => l.map(x => x.text).join(''))
    expect(text[0]).toBe('Code 4 files · 2 with notes')
    expect(text[1]).toBe('src/b.ts +2 −0 · no notes')
    expect(text.at(-1)).toBe('1 attention note — read it first')
    expect(codeFactsOf('', [], 'not json')).toBeUndefined()
    // Notes from another repo do not count on a same-named file here.
    const other = JSON.stringify({ repo: 'other/repo', notes: [{ file: 'README.md' }] })
    expect(codeFactsOf('1\t0\tREADME.md\n', [], other, '.')!.files).toEqual([{ path: 'README.md', add: 1, del: 0, notes: 0 }])
    // Cards on session files are not code: no Code panel from them alone, and they are not "noted" files.
    const cards = JSON.stringify({ notes: [{ in: 'session', file: 'Plan.md', weight: 'attention' }, { in: 'session', file: 'design/x.md' }] })
    expect(codeFactsOf('', [], cards)).toBeUndefined()
    expect(notesFileOf(cards).files).toEqual([])
  })

  test('noPlanOf: no plan first; in BUILD or REVIEW, changed code with no note call', () => {
  const t = { usedTool: true, reported: true, files: ['/r/a.ts', '/r/a.ts', '/r/.claude/sessions/x/Plan.md'], noted: false }
  expect(noPlanOf({ ...t, reported: false }, 'BUILD')).toBe('this turn reported no plan')
  expect(noPlanOf(t, 'BUILD')).toBe('this turn changed 1 file and left no notes')
  expect(noPlanOf(t, 'SPEC')).toBeUndefined()
  expect(noPlanOf({ ...t, noted: true }, 'REVIEW')).toBeUndefined()
  // Phase 52 (D3): a turn that only read, ran commands or talked changed nothing: no plan is owed.
  expect(noPlanOf({ usedTool: true, reported: false, files: [] }, 'BUILD')).toBeUndefined()
  expect(noPlanOf({ usedTool: true, reported: false }, undefined)).toBeUndefined()
  // A quick step or noted files: nothing needs a note, but an edit with no report still warns (phase review).
  expect(noPlanOf({ usedTool: true, reported: false, files: [], edited: ['/r/a.ts'] }, undefined)).toBe('this turn reported no plan')
})

test('notes rule helpers: noted files, staged files lacking notes, git commit and shell note commands', () => {
  expect(notesFileOf(JSON.stringify({ repo: 'app', waived: 'user said skip', notes: [{ file: 'src/a.ts' }, { line: 1 }] }))).toEqual({ files: ['src/a.ts'], waived: true, repo: 'app' })
  expect(notesFileOf('bad')).toEqual({ files: [], waived: false, repo: '' })
  expect(isNoted('src/a.ts', ['./src/a.ts'])).toBe(true)
  expect(isNoted('src/a.ts', ['a.ts'])).toBe(false) // exact, not a suffix
  // 5+ changed lines, not a lock file or session file, no note.
  expect(unnotedStaged('4\t1\tsrc/a.ts\x003\t1\tsrc/b.ts\x009\t0\tpackage-lock.json\x009\t0\tsrc/c.ts\x00-\t-\tlogo.png\x00', ['src/c.ts'])).toEqual(['src/a.ts'])
  expect(gitCommitOf('git add -A && git commit -m "x; git commit y"')).toEqual({})
  expect(gitCommitOf('git -C /w/app commit -am x')).toEqual({ dir: '/w/app' })
  expect(gitCommitOf('git -c user.name=x commit')).toEqual({})
  // cd before the commit names the folder, and is the base of a relative -C.
  expect(gitCommitOf('cd /w/other && git commit -m x')).toEqual({ dir: '/w/other' })
  expect(gitCommitOf('cd /w && git -C app commit')).toEqual({ dir: '/w/app' })
  // Unclear folder, partial commit, help or no commit at all: undefined, so the commit runs.
  for (const c of ["git -C '/w/my app' commit", 'cd ~/x && git commit', 'git commit src/a.ts -m x', 'git commit -m x -- src/a.ts', 'git commit --only -m x',
    'git commit --dry-run', 'git commit --help', 'git commit-tree abc', 'git log --grep commit', 'echo git commit', "cat > m.txt <<'EOF'\ngit commit -m x\nEOF", 'git tag -m "then git commit -m y" v1']) {
    expect(gitCommitOf(c)).toBeUndefined()
  }
  expect(gitCommitOf("git commit -F- <<'EOF'\ngit commit src/a.ts\nEOF")).toEqual({}) // the heredoc body is not read
  expect(notedOfOutput('agent-turn /s\nnoted: src/a.ts, src/b.ts\nrefused: src/c.ts: no line\n')).toEqual(['src/a.ts', 'src/b.ts'])
  expect(notedOfOutput('refused: x')).toEqual([])
  expect(carryText(NO_PLAN)).toBe('agent-turn: the last turn reported no plan. Call update_plan when work starts and wrap_up before a reply that waits on the user.')
  expect(carryText('this turn changed 2 files and left no notes')).toBe('agent-turn: the last turn changed 2 files and left no notes. Call the note tool on those files (why, risks, guesses).')
})

test('no Design entry for a [~] build step is SPEC', () => {
    const f = focusOf(parsePlan(plan(HOLE), '# Design\n\n_Empty_'))
    expect(f?.stage).toBe('SPEC')
    expect(f?.hasLogic).toBe(true)
    expect(f?.status).toBeUndefined()
  })

  test('reads the Status line', () => {
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, hole not yet filled')))?.stage).toBe('BUILD')
    expect(focusOf(parsePlan(plan(HOLE), design('REVIEW, batch 1 of 2')))?.stage).toBe('REVIEW')
    // SPEC answered is still SPEC for the rules CLI, but it no longer warns on edits (see edit gate).
    const answered = focusOf(parsePlan(plan(HOLE), design('SPEC answered')))
    expect(answered?.stage).toBe('SPEC')
    expect(editGateWarning('/r/src/a.ts', 'demo', answered, 'pair')).toBeUndefined()
  })

  test('last batch committed asks the rules for CLOSE', () => {
    const f = focusOf(parsePlan(plan(HOLE), design('REVIEW, last batch committed')))
    expect(f && wfInput(f, 'pair')).toEqual({ type: 'build', stage: 'REVIEW', event: 'commit', mode: 'pair' })
  })

  test('debugging is the DEBUG stage', () => {
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, debugging the parser')))?.stage).toBe('DEBUG')
    expect(focusOf(parsePlan(plan(HOLE), design('DEBUG')))?.stage).toBe('DEBUG')
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, cause not found yet')))?.stage).toBe('DEBUG')
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, diagnosing the KeyError')))?.stage).toBe('DEBUG')
  })

  test('cause found is back to BUILD, not DEBUG', () => {
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, cause found')))?.stage).toBe('BUILD')
    expect(focusOf(parsePlan(plan(HOLE), design('BUILD, cause found, fix in')))?.stage).toBe('BUILD')
  })

  test('open pair items come from the Code section, at build/BUILD in mode pair only', () => {
    const code = '# Design\n\n## Phase 2 / Step 2 [build] - parse widgets\nStatus: BUILD, move 1\n\n### Code\n- `src/a.ts::parse` (pair): new\n- `src/b.ts::tidy` [pair]: new\n- `src/c.ts::done` (pair, done): closed\n- `src/d.ts` (agent): wiring\n'
    const f = focusOf(parsePlan(plan('- [~] Step 2 [build]: parse widgets'), code))!
    expect(wfInput(f, 'pair')).toEqual({ type: 'build', stage: 'BUILD', event: 'enter', mode: 'pair', open_pair_items: 2 })
    expect(wfInput(f, 'batch')).not.toHaveProperty('open_pair_items')
    const spec = focusOf(parsePlan(plan('- [~] Step 2 [build]: parse widgets'), code.replace('BUILD, move 1', 'SPEC answered')))!
    expect(wfInput(spec, 'pair')).not.toHaveProperty('open_pair_items')
  })

  test('quick and spike start at BUILD', () => {
    const f = focusOf(parsePlan(plan('- [~] Step 2 [quick]: bump version'), ''))
    expect(f && wfInput(f, 'batch')).toEqual({ type: 'quick', stage: 'BUILD', event: 'enter', mode: 'batch' })
  })

  test('nothing in focus', () => {
    expect(focusOf(parsePlan(plan('- [ ] Step 2 [build]: parse'), ''))).toBeUndefined()
  })
})

describe('banner', () => {
  test('SPEC with a hole', () => {
    const p = parsePlan(plan(HOLE), '')
    const b = bannerOf('demo', p, focusOf(p), wf({ stage: 'SPEC', required_now: ['design_questions(1-2)', 'code_plan', 'hole: name ...'] }))
    expect(b).toBe('[demo] P2/S2 build | PLAN ok > SPEC*(design_questions) > BUILD > REVIEW > CLOSE')
  })

  test('BUILD waits on done, and a batch mode shows after the type', () => {
    const p = parsePlan(plan(HOLE, '**Mode:** batch'), design('BUILD, hole not yet filled'))
    const b = bannerOf('demo', p, focusOf(p), wf({ stage: 'BUILD', valid_next_events: ['done', 'move_done', 'fail'] }))
    expect(b).toBe('[demo] P2/S2 build · batch | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  })

  test('mode pair shows nothing after the type; an old Pace light reads as pair', () => {
    const p = parsePlan(plan(HOLE, '**Pace:** light'), design('BUILD, hole not yet filled'))
    expect(bannerOf('demo', p, focusOf(p), wf({ stage: 'BUILD' }))).toBe('[demo] P2/S2 build | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  })

  test('BUILD with open pair items waits on a move', () => {
    const p = parsePlan(plan(HOLE), design('BUILD, move 1'))
    const b = bannerOf('demo', p, focusOf(p), wf({ stage: 'BUILD', required_now: ['move (2 pair items open)'], valid_next_events: ['move_done', 'fail'] }))
    expect(b).toBe('[demo] P2/S2 build | PLAN ok > SPEC ok > BUILD*(move) > REVIEW > CLOSE')
  })

  test('REVIEW in mode loop shows commit', () => {
    const p = parsePlan(plan(HOLE, '**Mode:** loop'), design('REVIEW, batch 1 of 1'))
    const b = bannerOf('demo', p, focusOf(p), wf({ stage: 'REVIEW', valid_next_events: ['batch_ready', 'commit'] }))
    expect(b).toContain('REVIEW*(commit)')
  })

  test('quick skips SPEC and REVIEW', () => {
    expect(stageSummary('quick', 'BUILD', 'done')).toBe('PLAN ok > SPEC- > BUILD*(done) > REVIEW- > CLOSE')
  })

  test('DEBUG shows as BUILD*(cause_found)', () => {
    const p = parsePlan(plan(HOLE), design('BUILD, debugging'))
    expect(bannerOf('demo', p, focusOf(p), wf({ stage: 'DEBUG', required_now: ['user_guess_first'] }))).toContain('BUILD*(cause_found)')
  })

  test('no rules output gives *(?)', () => {
    const p = parsePlan(plan(HOLE), '')
    expect(bannerOf('demo', p, focusOf(p), undefined)).toContain('SPEC*(?)')
  })

  test('no step in focus', () => {
    const p = parsePlan(plan('- [ ] Step 2 [build]: parse'), '')
    expect(bannerOf('demo', p, undefined, undefined)).toBe('[demo] P2 done 3/5 | PLAN ok > pick a step')
  })

  test('every phase moved to PlanDone.md: the plan is done, not P? 0/0', () => {
    const empty = parsePlan('# Plan — demo\n\n_All phases done; see PlanDone.md._\n', '')
    const done = parsePlan('## Phase 1 — A\n- [x] Step 1 [build]: a\n- [x] Step 2 [quick]: b\n- [-] Step 3 [build]: c\n', '')
    expect(bannerOf('demo', empty, undefined, undefined, archivedOf(done))).toBe('[demo] all done 2/2 | PLAN ok > plan the next phase')
    expect(bannerOf('demo', empty, undefined, undefined)).toBe('[demo] no steps yet | PLAN > plan the steps')
  })

  test('band: no "Next" when nothing is in focus (the banner already says pick a step)', () => {
    const p = parsePlan(plan('- [ ] Step 2 [build]: parse'), '')
    const v = viewOf('demo', p, undefined, undefined, [])
    expect(v.focused).toBe(false)
    expect(bandLine(v)).toBeUndefined()
  })

  test('outstanding at BUILD for a build with no pair items open', () => {
    const p = parsePlan(plan('- [~] Step 2 [build]: parse'), design('BUILD, no pair items', '2', 'build'))
    const f = focusOf(p)!
    expect(outstanding(wf({ stage: 'BUILD' }), f, 'pair')).toBe('done')
  })

  test('an old Pace loop line reads as mode loop: the step waits on done', () => {
    const p = parsePlan(plan(HOLE, '**Pace:** loop'), design('BUILD, hole not yet filled'))
    const f = focusOf(p)!
    expect(outstanding(wf({ stage: 'BUILD' }), f, 'loop')).toBe('done')
    expect(bannerOf('demo', p, f, wf({ stage: 'BUILD' }))).toBe('[demo] P2/S2 build · loop | PLAN ok > SPEC ok > BUILD*(done) > REVIEW > CLOSE')
  })
})

describe('sessions', () => {
  const c = (name: string, hasFocus: boolean, mtimeMs: number) => ({ name, hasFocus, mtimeMs })
  test('pin, then the session this conversation touched, then branch, then the only folder', () => {
    const cands = [c('a', false, 30), c('b', true, 10), c('c', true, 20), c('main', false, 1)]
    expect(pickSession(cands, { pinned: 'a' })).toBe('a')
    expect(pickSession(cands, { pinned: 'gone', branch: 'main' })).toBe('main')
    expect(pickSession(cands, { followed: 'b', branch: 'main' })).toBe('b')
    expect(pickSession(cands, { pinned: 'a', followed: 'b' })).toBe('a')
    expect(pickSession([c('x', false, 1)])).toBe('x')
    expect(pickSession([])).toBeUndefined()
    const on = (name: string) => ({ ...c(name, false, 1), isOnBranch: true })
    expect(pickSession([on('pets'), c('y', false, 2)], { branch: 'main' })).toBe('pets')
    expect(pickSession([on('pets'), on('y')], { branch: 'main' })).toBeUndefined()
    expect(onBranch('# P\n**Repos:** . (branch `main`, writable)\n', 'main')).toBe(true)
    expect(onBranch('# P\n**Repos:** . (branch main-2)\n', 'main')).toBe(false)
  })
  test('several sessions in a multi-repo workspace: no guess, not even the one with [~]', () => {
    // Another tab's in-focus session must not show up in this conversation.
    expect(pickSession([c('caster', true, 30), c('ui', false, 10)])).toBeUndefined()
    expect(pickSession([c('x', false, 1), c('y', false, 2)])).toBeUndefined()
  })
  test('agentTurnSession: the first output line of an agent-turn call names the session, nested names whole', () => {
    const R = '/w/.claude/sessions'
    expect(agentTurnSession('agent-turn /w/.claude/sessions/feature/rate-limit\n[feature/rate-limit] P2/S3 BUILD', R)).toEqual({ name: 'feature/rate-limit', dir: '/w/.claude/sessions/feature/rate-limit', root: '/w/.claude/sessions' })
    expect(agentTurnSession('agent-turn /w/.claude/sessions/ui/\n', `${R}/`)).toEqual({ name: 'ui', dir: '/w/.claude/sessions/ui', root: '/w/.claude/sessions' })
    // A path with no sessions folder, a later line, or any other output: nothing.
    // Outside the watched folder (a repo below the workspace): its own sessions folder.
    expect(agentTurnSession('agent-turn /w/repo/.claude/sessions/feature/x', R)).toEqual({ name: 'feature/x', dir: '/w/repo/.claude/sessions/feature/x', root: '/w/repo/.claude/sessions' })
    expect(agentTurnSession('agent-turn /other/place/ui', R)).toBeUndefined()
    expect(agentTurnSession('x\nagent-turn /w/.claude/sessions/ui', R)).toBeUndefined()
    expect(agentTurnSession('tail of /w/.claude/sessions/ui/Journal.md', R)).toBeUndefined()
    expect(agentTurnSession('', R)).toBeUndefined()
  })
  test('parseTurn: turn.json as a state; unreadable or a newer version is nothing', () => {
    const json = { version: 1, at: 't', conversation: 'c', session: 's', step: 'P2/S3', stage: 'BUILD', rules: null, plan: [{ text: 'a', state: 'done' }, { text: 'b', state: 'now' }, { text: 'c', state: 'odd' }], wrap: null, interrupted: false }
    expect(parseTurn(JSON.stringify(json), 'feature/x')).toEqual({ session: 'feature/x', step: 'P2/S3', stage: 'BUILD', at: 't', plan: [{ text: 'a', state: 'done' }, { text: 'b', state: 'now' }, { text: 'c', state: 'todo' }] })
    const wrapped = parseTurn(JSON.stringify({ ...json, wrap: { recap: 'did it', next: ['commit', 'explain'], tests: null, at: 't' }, interrupted: true }), 's')
    expect(wrapped?.wrap).toEqual({ recap: 'did it', next: ['commit', 'explain'] })
    expect(wrapped?.interrupted).toBe(true)
    expect(parseTurn(JSON.stringify({ ...json, version: 2 }), 's')).toBeUndefined()
    expect(parseTurn('{half', 's')).toBeUndefined()
    expect(parseTurn(undefined, 's')).toBeUndefined()
  })
  test('driftOf: the agent step or stage against the files; DEBUG is inside BUILD', () => {
    const t: TurnState = { session: 's', plan: [], step: 'P2/S3', stage: 'BUILD' }
    expect(driftOf(t, { stepId: 'P2/S3', stage: 'BUILD' })).toBeUndefined()
    expect(driftOf(t, { stepId: 'P1/S5', stage: 'BUILD' })).toBe('files say P1/S5')
    expect(driftOf(t, { stepId: 'P2/S3', stage: 'SPEC' })).toBe('files say SPEC')
    expect(driftOf(t, {})).toBe('files say no step in focus')
    expect(driftOf({ ...t, stage: 'CLOSE' }, {})).toBeUndefined()
    expect(driftOf(t, { stepId: 'P?/S4', stage: 'BUILD' })).toBeUndefined()
    expect(driftOf({ ...t, stage: 'DEBUG' }, { stepId: 'P2/S3', stage: 'BUILD' })).toBeUndefined()
    expect(driftOf({ session: 's', plan: [] }, { stepId: 'P1/S5', stage: 'BUILD' })).toBeUndefined()
    expect(driftOf(undefined, {})).toBeUndefined()
    expect(driftBanner('s', t, 'loop', 'files say P1/S5')).toBe('[s] P2/S3 BUILD · loop | files say P1/S5')
  })
  test('staleTurn: nothing in focus and a step past SPEC means the step closed', () => {
    const t: TurnState = { session: 's', plan: [], step: 'P6/S5', stage: 'REVIEW' }
    expect(staleTurn(t, false)).toBe(true)
    expect(staleTurn({ ...t, stage: 'SPEC' }, false)).toBe(false)
    expect(staleTurn(t, true)).toBe(false)
    expect(staleTurn({ session: 's', plan: [] }, false)).toBe(false)
  })
  test('turnLines: ticks, recap and tests; dimmed as the previous turn; nothing with no plan', () => {
    const t = { session: 's', plan: [{ text: 'a', state: 'done' as const }, { text: 'b', state: 'now' as const }, { text: 'c', state: 'todo' as const }], wrap: { recap: 'did it', next: ['go'], tests: '5 passed' } }
    expect(turnLines(t).map(lineText)).toEqual(['This turn 1/3', '✓ a', '● b', '○ c', 'Recap did it', 'Tests 5 passed'])
    const old = turnLines({ ...t, previous: true })
    expect(lineText(old[0]!)).toBe('Previous turn 1/3')
    expect(old.slice(0, 4).every(l => l.every(s => s.tone === 'dim'))).toBe(true)
    expect(lineText(turnLines({ ...t, interrupted: true })[0]!)).toBe('Interrupted 1/3')
    expect(turnLines({ session: 's', plan: [] })).toEqual([])
    expect(turnLines(undefined)).toEqual([])
  })
  test('the pane shows the turn and the drift chip; with no session the Next buttons still have a row', () => {
    const v: TurnView = { session: 's', steps: [], todos: [], mode: 'pair', turn: { session: 's', plan: [{ text: 'a', state: 'now' }], step: 'P2/S3', stage: 'BUILD' }, drift: 'files say P1/S5' }
    expect(paneRows(v).map(r => r.text)).toContain('P2/S3 BUILD · files say P1/S5')
    expect(paneRows(v).map(r => r.text)).toContain('● a')
    const look = paneLook(v, 80)
    if (look.plain) throw new Error('expected sections')
    expect(look.sections.map(s => s.kind).slice(0, 2)).toEqual(['header', 'turn'])
    expect(look.sections[0]!.lines.map(lineText)).toContain('P2/S3 BUILD  files say P1/S5 ')
    const none = paneLook({ steps: [], todos: [], nextOptions: ['go'] }, 80)
    expect(!none.plain && none.sections.some(s => s.kind === 'next' && s.buttons)).toBe(true)
    expect(paneRows({ steps: [], todos: [], nextOptions: ['go'] }).some(r => r.buttons)).toBe(true)
  })
  test('pickSession: candidates filtered to the repo pick the one there is, branch or not', () => {
    expect(pickSession([c('caster', true, 1)], { branch: 'feature/c', isRepoFiltered: true })).toBe('caster')
    expect(pickSession([c('caster', true, 1)], { branch: 'feature/c' })).toBeUndefined()
    expect(pickSession([c('a', true, 1), c('b', true, 2)], { branch: 'feature/c', isRepoFiltered: true })).toBeUndefined()
  })
  test('resolvePath: ., .., ~ and absolute paths', () => {
    expect(resolvePath('.', '/home/u/repos', '/home/u')).toBe('/home/u/repos')
    expect(resolvePath('../x/./y/', '/home/u/repos', '/home/u')).toBe('/home/u/x/y')
    expect(resolvePath('~/w', '/tmp', '/home/u')).toBe('/home/u/w')
    expect(resolvePath('/a/b/..', '/tmp')).toBe('/a')
  })

  test('sessionPathOf: a session folder, the sessions folder, or neither', () => {
    expect(sessionPathOf('/r/.claude/sessions/feature/x')).toEqual({ root: '/r/.claude/sessions', name: 'feature/x' })
    expect(sessionPathOf('/r/.claude/sessions')).toEqual({ root: '/r/.claude/sessions', name: undefined })
    expect(sessionPathOf('/r/src')).toBeUndefined()
  })

  test('lookupDirs: the cwd then its parents, stopping before $HOME and /', () => {
    expect(lookupDirs('/home/u/repos/frameworks/acme', '/home/u')).toEqual(['/home/u/repos/frameworks/acme', '/home/u/repos/frameworks', '/home/u/repos'])
    expect(lookupDirs('/ws/a/', '/home/u')).toEqual(['/ws/a', '/ws'])
    expect(lookupDirs('/home/u', '/home/u')).toEqual([])
    expect(lookupDirs('/', undefined)).toEqual([])
  })
  test('relUnder: a path inside a base, relative; else undefined', () => {
    expect(relUnder('/ws/frameworks/acme', '/ws')).toBe('frameworks/acme')
    expect(relUnder('/ws/frameworks/acme/', '/ws/')).toBe('frameworks/acme')
    expect(relUnder('/wsx/a', '/ws')).toBeUndefined()
    expect(relUnder('/ws', '/ws')).toBeUndefined()
  })
  test('targetsRepo: the Repos header names the repo as a whole path token', () => {
    const one = '# Plan\n**Repos:** `frameworks/acme` (branch `feature/c`, writable) — reference-only: `frameworks/acme/packages/caster`\n**Pace:** light\n'
    expect(targetsRepo(one, 'frameworks/acme')).toBe(true)
    expect(targetsRepo(one, 'frameworks/acme/packages/caster')).toBe(true)
    expect(targetsRepo(one, 'frameworks/co')).toBe(false)
    expect(targetsRepo(one, 'acme')).toBe(false)
    const bullets = '# Plan\n**Repos:**\n- `tvn/a` (branch `x`)\n- `frameworks/acme` (branch `y`)\n\n## Phase 1\n- `frameworks/other`\n'
    expect(targetsRepo(bullets, 'frameworks/acme')).toBe(true)
    expect(targetsRepo(bullets, 'tvn/a')).toBe(true)
    // Only the header and the bullets right under it count, not a later section.
    expect(targetsRepo(bullets, 'frameworks/other')).toBe(false)
    expect(repoHeader(bullets).split('\n').length).toBe(3)
    const bare = '**Repo:** frameworks/acme-other (branch main), frameworks/acme.\n'
    expect(targetsRepo(bare, 'frameworks/acme-other')).toBe(true)
    expect(targetsRepo(bare, 'frameworks/acme')).toBe(true)
    expect(targetsRepo('**Repos:** frameworks/acme-other, x/frameworks/acme\n', 'frameworks/acme')).toBe(false)
    expect(targetsRepo('# Plan\nno header\n', 'frameworks/acme')).toBe(false)
    expect(targetsRepo(one, '')).toBe(false)
    expect(targetsRepo('**Repos:** `a+b/c` x\n', 'a+b/c')).toBe(true)
  })
  test('in a git repo with no folder for the branch, no silent fallback', () => {
    const cands = [c('a', true, 30), c('feature/x', false, 1)]
    expect(pickSession(cands, { branch: 'feature/x' })).toBe('feature/x')
    expect(pickSession(cands, { branch: 'feature/y' })).toBeUndefined()
    expect(pickSession(cands, { branch: 'feature/y', pinned: 'a' })).toBe('a')
  })
  test('choiceOf: a session row a person can tell apart from the others', () => {
    const now = Date.UTC(2026, 10, 30, 12)
    const text = '# Plan — ui\n**Repos:** `experiments/skills` (branch `x`) — ref: y\n\n## Phase 2 — B\n- [x] Step 1: [build] a\n- [~] Step 2: [build] b\n- [ ] Step 3: [quick] c\n'
    expect(choiceOf('ui', parsePlan(text), text, now - 2 * 3600e3, now, 'ui')).toEqual(
      { name: 'ui', repo: 'experiments/skills', progress: 'P2/S2 in focus · 1/3', age: '2h', isCurrent: true })
    const bullets = '# Plan — m\n**Repos:**\n- `experiments/mesh-app` (branch `master`)\n## Phase 1 — A\n- [x] Step 1: [quick] a\n'
    expect(choiceOf('m', parsePlan(bullets), bullets, now - 3 * 86400e3, now, 'ui')).toEqual(
      { name: 'm', repo: 'experiments/mesh-app', progress: '1/1 done', age: '3d', isCurrent: false })
    const empty = '# Plan — e\n_All phases done; see PlanDone.md._\n'
    expect(choiceOf('e', parsePlan(empty), empty, now - 5 * 60e3, now, undefined)).toEqual(
      { name: 'e', repo: undefined, progress: 'no open steps', age: '5m', isCurrent: false })
  })
  test('matchChoices: exact, then prefix, then substring, any case', () => {
    const ch = (name: string) => ({ name, progress: '', age: '1h', isCurrent: false })
    const cs = [ch('caster-next'), ch('calculator-app'), ch('configure-caster-prod'), ch('mesh-app'), ch('cast')]
    expect(matchChoices(cs, 'c')).toEqual([0, 1, 2, 4])
    expect(matchChoices(cs, 'CAL')).toEqual([1])
    expect(matchChoices(cs, 'cast')).toEqual([4])
    expect(matchChoices(cs, 'mesh')).toEqual([3])
    expect(matchChoices(cs, 'zzz')).toEqual([])
    expect(matchChoices(cs, ' ')).toEqual([])
  })
  test('statusText lists the sessions to pick from when none is picked', () => {
    const t = statusText({ steps: [], todos: [], note: '2 sessions here', choices: [
      { name: 'ui', repo: 'experiments/skills', progress: '1/3 done', age: '2h', isCurrent: false },
      { name: 'm', progress: 'no open steps', age: '3d', isCurrent: false },
    ] })
    expect(t).toContain('1. ui — experiments/skills · 1/3 done · 2h ago')
    expect(t).toContain('2. m — no open steps · 3d ago')
    expect(t).toContain('/agent-turn use <number or name>')
  })
  test('focus marker', () => {
    expect(hasFocusMarker('- [ ] a\n  - [~] Step 2: b')).toBe(true)
    expect(hasFocusMarker('- [x] a')).toBe(false)
  })
})

describe('to-dos', () => {
  test('TodoWrite replaces the list', () => {
    const l = applyTodoCall([], 'TodoWrite', {
      todos: [
        { content: 'a', status: 'completed', activeForm: 'A' },
        { content: 'b', status: 'in_progress', activeForm: 'B' },
      ],
    })
    expect(l).toEqual([{ id: '1', content: 'a', status: 'completed' }, { id: '2', content: 'b', status: 'in_progress' }])
  })
  test('TaskCreate then TaskUpdate', () => {
    let l = applyTodoCall([], 'TaskCreate', { subject: 'write parser', description: 'x' }, 'Task #3 created successfully: write parser')!
    expect(l).toEqual([{ id: '3', content: 'write parser', status: 'pending' }])
    l = applyTodoCall(l, 'TaskUpdate', { taskId: '3', status: 'in_progress' })!
    expect(l[0]?.status).toBe('in_progress')
    l = applyTodoCall(l, 'TaskUpdate', { taskId: '3', status: 'deleted' })!
    expect(l).toEqual([])
  })
  test('other tools are not to-do calls', () => {
    expect(applyTodoCall([], 'Bash', { command: 'ls' })).toBeUndefined()
  })
})

describe('edits and tests', () => {
  test('edited file per tool', () => {
    expect(editedFile('Edit', { file_path: '/r/a.ts' })).toBe('/r/a.ts')
    expect(editedFile('NotebookEdit', { notebook_path: '/r/n.ipynb' })).toBe('/r/n.ipynb')
    expect(editedFile('Read', { file_path: '/r/a.ts' })).toBeUndefined()
    expect(isUnderClaudeDir('/home/u/repos/.claude/sessions/x/Design.md')).toBe(true)
    expect(isUnderClaudeDir('/home/u/repos/app/src/a.ts')).toBe(false)
  })
  test('test runner labels', () => {
    expect(testLabel('cd pkg && npm test')).toBe('npm test')
    expect(testLabel('npm run test -- --watch=false')).toBe('npm test')
    expect(testLabel('npx vitest run test/a.test.ts')).toBe('vitest')
    expect(testLabel('python3 -m pytest -q')).toBe('pytest')
    expect(testLabel('pytest tests/')).toBe('pytest')
    expect(testLabel('python3 tools/agent-turn/test_workflow_next.py')).toBe('tools/agent-turn/test_workflow_next.py')
    expect(testLabel('claude plugin test skills/agent-turn')).toBe('claude plugin test')
    expect(testLabel('git status')).toBeUndefined()
  })
  test('real runners at the start of a command segment', () => {
    expect(testLabel('npm test')).toBe('npm test')
    expect(testLabel('npx vitest run')).toBe('vitest')
    expect(testLabel('pytest -q')).toBe('pytest')
    expect(testLabel('python -m pytest')).toBe('pytest')
    expect(testLabel('uv run pytest')).toBe('pytest')
    expect(testLabel('go test ./...')).toBe('go test')
    expect(testLabel('cargo test')).toBe('cargo test')
    expect(testLabel('tox -e py')).toBe('tox')
    expect(testLabel('CI=1 FOO=bar npm test')).toBe('npm test')
    expect(testLabel('cd a; pytest')).toBe('pytest')
    expect(testLabel('npm run build || npx jest')).toBe('jest')
    expect(testLabel('python3 -m unittest discover')).toBe('unittest')
  })
  test('no false positives for installs, searches and file names', () => {
    for (const c of [
      'npm install -D vitest',
      'pip install pytest',
      'grep -rn jest src',
      'ls node_modules/vitest',
      'rg tox README.md',
      'cat tests/test_foo.py',
      'git add tests/test_x.py && git commit -m x',
      'echo "run pytest later"',
    ]) expect([c, testLabel(c)]).toEqual([c, undefined])
  })
  test('test outcomes', () => {
    expect(testOutcome(' Tests  12 passed (12)', false)).toEqual({ ok: true, summary: '12 passed' })
    expect(testOutcome('Exit code 1\n=== 3 failed, 9 passed in 1.2s ===', true)).toEqual({ ok: false, summary: '9 passed, 3 failed' })
    expect(testOutcome('Ran 34 tests in 0.1s\n\nOK', false)).toEqual({ ok: true, summary: 'Ran 34 tests' })
    expect(testOutcome(' 5 pass\n 0 fail', false)).toEqual({ ok: true, summary: '5 passed' })
    expect(testOutcome('weird output', false)).toEqual({ ok: undefined })
  })
})

describe('edit gate', () => {
  const p = parsePlan(plan(HOLE), '')
  const f = focusOf(p)
  test('warns on a source edit at SPEC', () => {
    expect(editGateWarning('/r/src/a.ts', 'demo', f, 'pair')).toBe("Session demo: P2/S2 is still at SPEC; source edits wait for 'go'")
  })
  test('quiet for session files, pace loop, later stages, quick steps', () => {
    expect(editGateWarning('/r/.claude/sessions/demo/Implementation.md', 'demo', f, 'pair')).toBeUndefined()
    expect(editGateWarning('/r/src/a.ts', 'demo', f, 'loop')).toBeUndefined()
    const b = focusOf(parsePlan(plan(HOLE), design('BUILD, hole not yet filled')))
    expect(editGateWarning('/r/src/a.ts', 'demo', b, 'pair')).toBeUndefined()
    const q = focusOf(parsePlan(plan('- [~] Step 2 [quick]: bump'), ''))
    expect(editGateWarning('/r/src/a.ts', 'demo', q, 'pair')).toBeUndefined()
    expect(editGateWarning('/r/src/a.ts', undefined, f, 'pair')).toBeUndefined()
  })
  test('warns at SPEC with no entry or an open SPEC status; quiet for answered and unknown statuses', () => {
    const at = (status: string) => focusOf(parsePlan(plan(HOLE), design(status)))
    expect(editGateWarning('/r/src/a.ts', 'demo', at('SPEC, questions asked'), 'pair')).toContain('still at SPEC')
    expect(editGateWarning('/r/src/a.ts', 'demo', at('SPEC answered'), 'pair')).toBeUndefined()
    expect(editGateWarning('/r/src/a.ts', 'demo', at('waiting on infra'), 'pair')).toBeUndefined()
  })
  test('quiet for the rest of a turn whose prompt was go', () => {
    expect(isGoPrompt('go')).toBe(true)
    expect(isGoPrompt('  Go! ')).toBe(true)
    expect(isGoPrompt('GO.')).toBe(true)
    expect(isGoPrompt('go on')).toBe(false)
    expect(isGoPrompt('good')).toBe(false)
    expect(editGateWarning('/r/src/a.ts', 'demo', f, 'pair', true)).toBeUndefined()
  })
})

describe('box', () => {
  test('nothing changed and no session: no box', () => {
    expect(boxText({ files: [], tests: [] })).toBeUndefined()
  })
  test('full box', () => {
    const text = boxText({
      banner: '[demo] P2/S2 build | ...',
      next: 'commit - The user reviews the batch',
      files: ['/r/a.ts', '/r/b.ts', '/r/a.ts', '/r/c.ts', '/r/d.ts', '/r/e.ts'],
      tests: [{ label: 'npm test', ok: true, summary: '12 passed' }, { label: 'pytest', ok: false }],
      cwd: '/r',
    })!
    expect(text.split('\n')).toEqual([
      '[demo] P2/S2 build | ...',
      'Changed: a.ts, b.ts, c.ts, d.ts (+1 more)',
      'Tests: npm test pass (12 passed) · pytest FAIL',
      'Next: commit - The user reviews the batch',
    ])
  })
  test('edits outside a session still get a box', () => {
    expect(boxText({ files: ['/x/a.ts'], tests: [] })).toBe('Changed: /x/a.ts')
  })
  test('next line', () => {
    const p = parsePlan(plan(HOLE), '')
    expect(nextLine(wf({ required_now: ['design_questions(1-2)'], message: 'Answer them.' }), focusOf(p), 'pair')).toBe('design_questions - Answer them.')
    expect(nextLine(undefined, undefined, 'pair')).toContain('pick a step')
  })
})

describe('Code section gate', () => {
  const at = (status: string, code: boolean, line = HOLE, tag = 'build+hole') => focusOf(parsePlan(plan(line), design(status, '2', tag, code)))
  test('missing past SPEC on a build step only', () => {
    expect(codeSectionMissing(at('BUILD, hole not yet filled', false))).toBe(true)
    expect(codeSectionMissing(at('SPEC answered', false))).toBe(true)
    expect(codeSectionMissing(at('BUILD, hole not yet filled', true))).toBe(false)
    expect(codeSectionMissing(at('SPEC, questions asked', false))).toBe(false)
    expect(codeSectionMissing(at('BUILD', false, '- [~] Step 2 [quick]: bump', 'quick'))).toBe(false)
    expect(codeSectionMissing(undefined)).toBe(false)
  })
  test('toast text; quiet for session files, pace loop and with a Code section', () => {
    const f = at('BUILD, hole not yet filled', false)
    expect(codeGateWarning('/r/src/a.ts', 'demo', f, 'pair')).toBe('Session demo: P2/S2: add the Code section to Implementation.md before building')
    expect(codeGateWarning('/r/.claude/sessions/demo/Implementation.md', 'demo', f, 'pair')).toBeUndefined()
    expect(codeGateWarning('/r/src/a.ts', 'demo', f, 'loop')).toBeUndefined()
    expect(codeGateWarning('/r/src/a.ts', 'demo', at('BUILD', true), 'pair')).toBeUndefined()
  })
  test('pane: one line under Status', () => {
    const p = parsePlan(plan(HOLE), design('BUILD, hole not yet filled', '2', 'build+hole', false))
    const rows = paneRows(viewOf('demo', p, focusOf(p), wf({ stage: 'BUILD' }), []), 200).map(r => r.text)
    const i = rows.indexOf('Status: BUILD, hole not yet filled')
    expect(rows[i + 1]).toBe('Implementation.md: no Code section')
  })
})

describe('pane', () => {
  const p = parsePlan(plan(HOLE), design('BUILD, hole not yet filled'))
  const f = focusOf(p)
  const todos = [{ id: '1', content: 'stub the hole', status: 'completed' as const }, { id: '2', content: 'write tests', status: 'in_progress' as const }]
  const v = viewOf('demo', p, f, wf({ stage: 'BUILD', message: 'Waiting on the hole.' }), todos)
  const DL = '- [~] Step 2 [build+hole]: parse widgets. why: new parser. design: [parse § Widgets](design/parse.md#widgets)'
  test('rows: header, stepper, step and design, Status, checklist, work tree, last test, Next, folded phase, hole and link, to-dos', () => {
    const dp = parsePlan(plan(DL), design('BUILD, hole not yet filled'))
    const j = '- [2026-11-17 14:30] code: Phase 2/Step 1 [build+hole] done; hole owned (code).\n'
    const rich = {
      ...viewOf('demo', dp, focusOf(dp), wf({ stage: 'BUILD', message: 'Waiting on the hole.' }), todos),
      header: headerOf('demo', 'pair', 'app', 'main'),
      checklist: checklistOf([{ kind: 'file' as const, path: 'src/a.ts', label: 'src/a.ts  parse' }, { kind: 'tests' as const, label: 'tests' }], ['src/a.ts']),
      workTree: 'Working tree: 2 files, +3 −1 · last commit abc1234 (25m ago)',
      lastTest: 'Last test: vitest pass (4 passed, 2m ago)',
      lastHole: pairedStepLine(lastPairedStep([{ session: 'demo', text: j }], '2026-12-01'), false),
      dashboard: dashboardUrl('demo'),
      nextOptions: ['done'],
    }
    const rows = paneRows(rich, 200)
    expect(rows.map(r => r.text)).toEqual([
      'demo · app@main · pair',
      'P2/S2 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○',
      'S2 build+hole parse widgets · design: design/parse.md#widgets',
      'Status: BUILD, hole not yet filled',
      'Checklist 1/2',
      '  [x] src/a.ts  parse',
      '  [ ] tests',
      'Working tree: 2 files, +3 −1 · last commit abc1234 (25m ago)',
      'Last test: vitest pass (4 passed, 2m ago)',
      'Next: done - Waiting on the hole.',
      'Phase 2 - Parse · 1/3 done  (folded: ✓ S1 – S4)',
      '  [~] S2 build+hole parse widgets',
      '  [ ] S3 build wire the API',
      'Last paired step: 14 days ago · ',
      'To-dos 1/2',
      '[x] stub the hole',
      '[~] write tests',
    ])
    expect(rows.find(r => r.text.startsWith('Next:'))?.buttons).toBe(true)
    expect(rows.find(r => r.link)?.link).toEqual({ href: 'http://localhost:8765/s/demo/now', label: 'Open in dashboard' })
    expect(statusText(rich)).toContain('Last paired step: 14 days ago · Open in dashboard (http://localhost:8765/s/demo/now)')
    expect(dashboardUrl('feature/x')).toBe('http://localhost:8765/s/feature%2Fx/now')
  })
  test('no focus step: the banner instead of the stepper, and no Next buttons row without options', () => {
    const np = parsePlan(plan('- [ ] Step 2 [build]: parse widgets'))
    const rows = paneRows(viewOf('demo', np, focusOf(np), undefined, []), 200)
    expect(rows[0]!.text).toBe('demo · pair')
    expect(rows[1]!.text).toMatch(/^\[demo\] P2 done /)
  })
  test('OFF-FLOW shows right under the header', () => {
    const rows = paneRows({ ...v, offFlow: 'answering how Glue bookmarks work' }, 200).map(r => r.text)
    expect(rows[1]).toBe('OFF-FLOW: answering how Glue bookmarks work')
  })
  test('rows are cut to the width', () => {
    expect(paneRows(v, 30).every(r => r.text.length <= 30)).toBe(true)
  })
  test('band line names the to-do in progress and the next item, never the banner', () => {
    const line = bandLine(v)
    expect(line).toBe(`To-dos 1/2: write tests · Next: ${v.next}`)
    expect(line).not.toContain(v.banner!)
    expect(bandLine({ steps: [], todos: [] })).toBeUndefined()
  })
  test('box: a turn that only has the banner draws nothing (the status line shows it)', () => {
    expect(boxText({ banner: v.banner, next: v.next, files: [], tests: [], cwd: '/r' })).toBeUndefined()
    expect(boxText({ next: v.next, files: ['/r/a.ts'], tests: [], cwd: '/r' })).toContain('Changed: a.ts')
  })
  test('no session', () => {
    expect(paneRows({ steps: [], todos: [], note: 'No session folders.' })[0]?.text).toBe('No session folders.')
  })
})

describe('context on start', () => {
  const DL = '- [~] Step 2 [build+hole]: parse widgets. why: new parser. design: [parse § Widgets](design/parse.md#widgets)'
  test('banner, step with its design link, and the next required item, under 400 characters', () => {
    const p = parsePlan(plan(DL), design('BUILD, hole not yet filled'))
    const v = viewOf('demo', p, focusOf(p), wf({ stage: 'BUILD', message: 'Waiting on the hole.' }), [])
    expect(v.stepTitle).toBe('S2 build+hole parse widgets')
    const lines = contextText(v)!.split('\n')
    expect(lines.length).toBe(4)
    expect(lines[0]).toMatch(/^Session state/)
    expect(lines[1]).toBe(v.banner)
    expect(lines[2]).toBe('Step: S2 build+hole parse widgets · design: design/parse.md#widgets')
    expect(lines[3]).toBe('Next required: done - Waiting on the hole.')
    expect(contextText(v)!.length).toBeLessThanOrEqual(400)
  })
  test('the head names when the block was built', () => {
    const p = parsePlan(plan(DL), design('BUILD'))
    const t = contextText(viewOf('demo', p, focusOf(p), undefined, []), 400, '21:04')!
    expect(t.split('\n')[0]).toMatch(/^Session state as of 21:04 \(agent-turn mod/)
    expect(t.length).toBeLessThanOrEqual(400)
  })
  test('nothing without a session; no Step line without a focus step', () => {
    expect(contextText({ steps: [], todos: [] })).toBeUndefined()
    const p = parsePlan(plan('- [ ] Step 2 [build]: parse widgets'))
    const t = contextText(viewOf('demo', p, focusOf(p), undefined, []))!
    expect(t).not.toContain('Step:')
    expect(t).toContain('Next required: pick a step')
  })
  test('long lines are cut so the whole stays under the limit', () => {
    const p = parsePlan(plan(HOLE), design('BUILD'))
    const v = { ...viewOf('demo', p, focusOf(p), wf({ stage: 'BUILD', message: 'x'.repeat(500) }), []), stepTitle: 'y'.repeat(300) }
    const t = contextText(v)!
    expect(t.length).toBeLessThanOrEqual(400)
    expect(t.split('\n').length).toBeLessThanOrEqual(6)
    expect(t).toContain('Next required:')
  })
})

describe('step checklist', () => {
  const items = [
    { kind: 'file' as const, path: 'src/a.ts', label: 'src/a.ts  parse' },
    { kind: 'file' as const, path: 'lib/c.py', label: 'lib/c.py' },
    { kind: 'tests' as const, label: 'tests  2 cases', cases: 2 },
  ]
  test('paths match exactly or by a whole-folder suffix, never by a basename alone', () => {
    expect(pathMatches('src/a.ts', 'src/a.ts')).toBe(true)
    expect(pathMatches('src/a.ts', 'pkg/src/a.ts')).toBe(true)
    expect(pathMatches('repo/src/a.ts', 'src/a.ts')).toBe(true)
    expect(pathMatches('src/a.ts', 'other/a.ts')).toBe(false)
    expect(pathMatches('src/a.ts', 'xsrc/a.ts')).toBe(false)
    expect(pathMatches('./src/', 'src/deep/x.ts')).toBe(true)
  })
  test('file items tick from the changed paths; tests only on a pass after the step start', () => {
    const c = checklistOf(items, ['pkg/src/a.ts'], { label: 'npm test', ok: true, at: 2000 }, 1000)
    expect(c.map(i => i.done)).toEqual([true, false, true])
    expect(checklistOf(items, [], { label: 'npm test', ok: true, at: 500 }, 1000)[2]!.done).toBe(false)
    expect(checklistOf(items, [], { label: 'npm test', ok: false, at: 2000 }, 1000)[2]!.done).toBe(false)
    expect(checklistOf(items, [], undefined)[2]!.done).toBe(false)
  })
  test('the step starts a minute after the newest code, spike or plan journal line', () => {
    const j = '- [2026-12-01 10:00] code: a\n- [2026-12-02 09:15] plan: b\n- [2026-12-03 08:00] note: c\n- [2026-12-03 08:05] decision: d\n'
    expect(stepStartOf(j)).toBe(new Date(2026, 11, 2, 9, 16).getTime())
    expect(stepStartOf('- [2026-12-03 08:00] note: c')).toBeUndefined()
  })
  test('pane, box and context show the checklist', () => {
    const p = parsePlan(plan(HOLE), design('BUILD, hole not yet filled'))
    const checklist = checklistOf(items, ['src/a.ts'], undefined)
    const v = { ...viewOf('demo', p, focusOf(p), wf({ stage: 'BUILD' }), []), checklist }
    const rows = paneRows(v, 200).map(r => r.text)
    const at = rows.indexOf('Checklist 1/3')
    expect(at).toBeGreaterThan(0)
    expect(rows.slice(at + 1, at + 4)).toEqual(['  [x] src/a.ts  parse', '  [ ] lib/c.py', '  [ ] tests  2 cases'])
    expect(boxText({ files: ['x'], tests: [], checklist: '1/3' })).toBe('Changed: x\nChecklist 1/3')
    expect(contextText(v)).toContain('\nOpen: lib/c.py, tests\n')
    expect(statusText(v)).toContain('Checklist 1/3')
  })
})

describe('next-step buttons', () => {
  test('the last non-empty line of the answer, split on |, trimmed, cut and capped', () => {
    expect(parseNextLine('Done.\n\nNext: go on | ask about `activate.py` | skip review\n\n')).toEqual(['go on', 'ask about `activate.py`', 'skip review'])
    expect(parseNextLine('Next: a | b\nmore text')).toBeUndefined()
    expect(parseNextLine('Next: 1|2|3|4|5|6|7')).toEqual(['1', '2', '3', '4', '5'])
    const long = parseNextLine(`Next: ${'x'.repeat(80)}`)!
    expect(long[0]!.length).toBe(60)
    expect(long[0]!.endsWith('…')).toBe(true)
    expect(parseNextLine('**Next:** `go` |  | commit')).toEqual(['go', 'commit'])
    expect(parseNextLine('Next:   ')).toBeUndefined()
    expect(parseNextLine('')).toBeUndefined()
  })
  test('fallback from the valid next events, in the words the user types', () => {
    const at = (line: string, status?: string) => {
      const p = parsePlan(plan(line), status ? design(status) : '# Design')
      return focusOf(p)
    }
    expect(fallbackOptions(wf({ stage: 'SPEC', valid_next_events: ['go'] }), at(HOLE))).toEqual(['go'])
    // move_done is listed either way; "move" is offered only while a move is outstanding.
    expect(fallbackOptions(wf({ stage: 'BUILD', valid_next_events: ['move_done', 'done', 'fail'] }), at(HOLE, 'BUILD'))).toEqual(['done', 'skip review'])
    expect(fallbackOptions(wf({ stage: 'BUILD', required_now: ['move (1 pair item open)'], valid_next_events: ['move_done', 'fail'] }), at(HOLE, 'BUILD'))).toEqual(['move', 'skip review'])
    expect(fallbackOptions(wf({ stage: 'BUILD', required_now: ['move (1 pair item open)'], valid_next_events: ['move_done', 'undo', 'enter'] }), at(HOLE, 'BUILD'))).toEqual(['move', 'undo', 'skip review'])
    expect(fallbackOptions(wf({ stage: 'BUILD', valid_next_events: ['move_done', 'undo', 'done', 'fail'] }), at(HOLE, 'BUILD'))).toEqual(['done', 'skip review'])
    expect(fallbackOptions(wf({ stage: 'REVIEW', valid_next_events: ['batch_ready', 'commit'] }), at(HOLE, 'REVIEW, batch 1 of 1'))).toEqual(['show the batch', 'commit'])
    expect(fallbackOptions(wf({ stage: 'BUILD', valid_next_events: ['done'] }), at('- [~] Step 2 [quick]: docs', 'BUILD'))).toEqual(['done'])
    expect(fallbackOptions(undefined, undefined)).toEqual([])
    expect(fallbackOptions(wf({ ok: false }), at(HOLE))).toEqual([])
  })
  test('headless box carries the options; options alone still make a box', () => {
    expect(boxLines({ files: ['x'], tests: [], options: ['go', 'commit'], headless: true })).toEqual(['Changed: x', 'Options: go · commit'])
    expect(boxLines({ files: ['x'], tests: [], options: ['go'] })).toEqual(['Changed: x'])
    expect(boxLines({ files: [], tests: [], options: ['go'], headless: true })).toEqual(['Options: go'])
    expect(boxLines({ files: [], tests: [], options: ['go'] })).toEqual([])
    expect(boxLines({ files: [], tests: [] })).toBeUndefined()
  })
  test('subagentLine: files once each and the last test run; the box carries it, alone too', () => {
    const pass = { label: 'npm test', ok: true, summary: '5 passed' }
    expect(subagentLine(['a.ts', 'b.ts', 'a.ts', 'c.ts'], [{ label: 'vitest', ok: false }, pass])).toBe('by subagents: 3 files, npm test 5 passed')
    expect(subagentLine(['a.ts'], [])).toBe('by subagents: 1 file')
    expect(subagentLine([], [{ label: 'pytest', ok: false }])).toBe('by subagents: pytest FAILED')
    expect(subagentLine([], [{ label: 'pytest', ok: false, summary: 'ran 12 tests' }])).toBe('by subagents: pytest FAILED (ran 12 tests)')
    expect(subagentLine([], [{ label: 'pytest', ok: true }])).toBe('by subagents: pytest passed')
    expect(subagentLine([], [{ label: 'pytest', ok: undefined }])).toBe('by subagents: pytest ran')
    expect(subagentLine([], [])).toBeUndefined()
    expect(boxLines({ files: [], tests: [], subagents: 'by subagents: 1 file' })).toEqual(['by subagents: 1 file'])
    expect(boxLines({ files: ['x'], tests: [pass], subagents: 'by subagents: 1 file', checklist: '1/2' })).toEqual(['Changed: x', 'Tests: npm test pass (5 passed)', 'by subagents: 1 file', 'Checklist 1/2'])
    expect(boxLineSegs('by subagents: 1 file', 1)).toEqual([{ text: 'by subagents: ', tone: 'dim' }, { text: '1 file' }])
  })
  test('interruptedLines: the reason, the files so far, the subagent line; one line with nothing changed', () => {
    expect(interruptedLines({ reason: 'aborted', files: ['/w/a.ts', '/w/a.ts', 'b.ts'], subagents: 'by subagents: 1 file', cwd: '/w' })).toEqual(['Interrupted', 'Changed: a.ts, b.ts', 'by subagents: 1 file'])
    expect(interruptedLines({ reason: 'error', files: [] })).toEqual(['Interrupted (error)'])
    expect(interruptedLines({ reason: 'refusal', files: [] })).toEqual(['Interrupted (refusal)'])
    expect(boxLineSegs('Interrupted (error)', 0)).toEqual([{ text: 'Interrupted (error)', tone: 'warning' }])
  })
  test('withoutWrap drops only the wrap-up; reloadTurn takes turn.json only from this conversation and only when newer', () => {
    const t: TurnState = { session: 's', step: 'P1/S1', plan: [{ text: 'a', state: 'now' }], wrap: { recap: 'r', next: ['go'] }, at: 't1' }
    expect(withoutWrap(t)).toEqual({ session: 's', step: 'P1/S1', plan: [{ text: 'a', state: 'now' }], at: 't1' })
    const json = (conversation: string, at: string) => JSON.stringify({ version: 1, at, conversation, session: 's', step: 'P1/S2', stage: 'BUILD', plan: [{ text: 'b', state: 'now' }], wrap: null, interrupted: false })
    expect(reloadTurn(json('c1', 't2'), 's', 'c1', t)?.step).toBe('P1/S2')
    expect(reloadTurn(json('c1', 't1'), 's', 'c1', t)).toBeUndefined()
    expect(reloadTurn(json('c1', 't1'), 's', 'c1', { session: '', plan: [] })?.step).toBe('P1/S2')
    expect(reloadTurn(json('other', 't2'), 's', 'c1', t)).toBeUndefined()
    expect(reloadTurn(json('c1', 't2'), 's', undefined, t)).toBeUndefined()
    expect(reloadTurn('not json', 's', 'c1', t)).toBeUndefined()
    expect(reloadTurn(undefined, 's', 'c1', t)).toBeUndefined()
  })
  test('parseTurn and reloadTurn read this conversation from turns, not the latest turn of another chat', () => {
    const turn = (conversation: string, step: string, at: string) => ({ version: 1, at, conversation, session: 's', step, stage: 'BUILD', plan: [{ text: step, state: 'now' }], wrap: null, interrupted: false })
    const file = JSON.stringify({ ...turn('c2', 'P1/S3', 't3'), turns: { c1: turn('c1', 'P1/S2', 't2'), c2: turn('c2', 'P1/S3', 't3') } })
    expect(parseTurn(file, 's', 'c1')?.step).toBe('P1/S2')
    expect(parseTurn(file, 's', 'c2')?.step).toBe('P1/S3')
    expect(parseTurn(file, 's')?.step).toBe('P1/S3')
    expect(parseTurn(file, 's', 'c9')).toBeUndefined()
    expect(reloadTurn(file, 's', 'c1', { session: 's', plan: [], at: 't1' })?.step).toBe('P1/S2')
    expect(parseTurn(JSON.stringify({ ...turn('c1', 'P1/S2', 't2'), version: 2, turns: { c1: turn('c1', 'P1/S2', 't2') } }), 's', 'c1')).toBeUndefined()
  })
})

describe('pane pieces', () => {
  const at = (line: string, status?: string) => focusOf(parsePlan(plan(line), status ? design(status) : '# Design'))!
  test('stepper: done, current, to come, skipped', () => {
    expect(stepperOf(at(HOLE, 'REVIEW, batch 1 of 2'), wf({ stage: 'REVIEW' }))).toBe('P2/S2 build  SPEC ✓  BUILD ✓  REVIEW ●  CLOSE ○')
    expect(stepperOf(at('- [~] Step 2 [quick]: docs', 'BUILD'), wf({ stage: 'BUILD' }))).toBe('P2/S2 quick  SPEC –  BUILD ●  REVIEW –  CLOSE ○')
    expect(stepperOf(at(HOLE), undefined)).toBe('P2/S2 build  SPEC ●  BUILD ○  REVIEW ○  CLOSE ○')
  })
  test('header: repo@branch only when known', () => {
    expect(headerOf('demo', 'loop', 'experiments/x', 'feature/y')).toBe('demo · experiments/x@feature/y · loop')
    expect(headerOf('demo', 'batch', undefined, 'main')).toBe('demo · main · batch')
    expect(headerOf('demo', 'pair')).toBe('demo · pair')
  })
  test('working tree: numstat sums, untracked added, last commit age', () => {
    const now = 1_000_000_000_000
    expect(workTreeLine('3\t1\tsrc/a.ts\n-\t-\timg.png\n', ['src/new.ts', 'src/a.ts'], { sha: 'abc1234', at: now - 25 * 60e3 }, now))
      .toBe('Working tree: 3 files, +3 −1 · last commit abc1234 (25m ago)')
    expect(workTreeLine('', [], { sha: 'abc1234', at: now - 3 * 3600e3 }, now)).toBe('Working tree: clean · last commit abc1234 (3h ago)')
    expect(workTreeLine('', [], undefined, now)).toBeUndefined()
  })
  test('last test: result word, summary and age', () => {
    const now = 1_000_000_000_000
    expect(lastTestLine({ label: 'vitest', ok: true, summary: '4 passed', at: now - 120e3 }, now)).toBe('Last test: vitest pass (4 passed, 2m ago)')
    expect(lastTestLine({ label: 'pytest', ok: false, at: now }, now)).toBe('Last test: pytest FAIL (0m ago)')
    expect(lastTestLine({ label: '', at: 0 }, now)).toBeUndefined()
    expect(lastTestLine(undefined, now)).toBeUndefined()
  })
  test('OFF-FLOW from the reply banner only', () => {
    expect(offFlowOf('```\n[demo] P2/S1 build | OFF-FLOW: answering how Glue bookmarks work\n```\nText.')).toBe('answering how Glue bookmarks work')
    expect(offFlowOf('```\n[demo] P2/S1 build | PLAN ok > SPEC*(go) > BUILD\n```')).toBeUndefined()
    expect(offFlowOf('a\nb\nc\nd\ne\n[demo] P1 | OFF-FLOW: late')).toBeUndefined()
    expect(offFlowOf('We discussed OFF-FLOW: work')).toBeUndefined()
  })
  test('widget: at most 3 rows; every pane row fits the width', () => {
    const p = parsePlan(plan(HOLE), design('BUILD, hole not yet filled'))
    const v = { ...viewOf('demo', p, focusOf(p), wf({ stage: 'BUILD' }), []), checklist: checklistOf([{ kind: 'tests' as const, label: 'tests' }], []) }
    expect(widgetRows(v).map(r => r.text)).toEqual([v.banner, 'S2 build+hole parse widgets', 'Checklist 0/1'])
    for (const w of [24, 40, 61]) expect(paneRows({ ...v, header: headerOf('demo', 'pair', 'a/very/long/repo/path/here', 'feature/x'), dashboard: dashboardUrl('demo') }, w).every(r => r.text.length + (r.link ? r.link.label.length : 0) <= w)).toBe(true)
  })
})

describe('Step 6 bug review', () => {
  test('context: a long banner keeps its stage; the whole stays under 400', () => {
    const p = parsePlan(plan(HOLE, '**Pace:** loop'), design('BUILD'))
    const v = { ...viewOf('client-limits-long-name', p, focusOf(p), wf({ stage: 'BUILD', message: 'x'.repeat(300) }), []), stepTitle: 'y'.repeat(300) }
    const lines = contextText(v)!.split('\n')
    expect(lines[1]).toBe(v.banner)
    expect(lines.join('\n').length).toBeLessThanOrEqual(400)
    expect(lines.some(l => l.startsWith('Next required:'))).toBe(true)
  })
  test('pathMatches: a root file name does not tick a nested item of the same name', () => {
    expect(pathMatches('packages/x/package.json', 'package.json')).toBe(false)
    expect(pathMatches('package.json', 'package.json')).toBe(true)
    expect(pathMatches('experiments/r/src/a.ts', 'src/a.ts')).toBe(true)
    expect(pathMatches('/abs/repo/src/a.ts', 'src/a.ts')).toBe(true)
  })
  test('offFlowOf: an example banner quoted below the real one does not count', () => {
    expect(offFlowOf('```\n[demo] P2/S1 build | PLAN ok > SPEC*(go) > BUILD\n```\nThe form is:\n[demo] P2/S1 build | OFF-FLOW: answering x')).toBeUndefined()
    expect(offFlowOf('[demo] P2/S1 build | OFF-FLOW: x\n[STEP] hi')).toBe('x')
  })
  test('parseNextLine: trailing punctuation is dropped', () => {
    expect(parseNextLine('Next: go | commit.')).toEqual(['go', 'commit'])
    expect(parseNextLine('Next: `go`; | fill it,')).toEqual(['go', 'fill it'])
  })
})

describe('pane look', () => {
  const DL = '- [~] Step 2 [build+hole]: parse widgets. why: new parser. design: [parse § Widgets](design/parse.md#widgets)'
  const dp = parsePlan(plan(DL), design('BUILD, hole not yet filled'))
  const now = new Date(2026, 11, 6, 11, 0).getTime()
  const todos = [{ id: '1', content: 'stub the hole', status: 'completed' as const }, { id: '2', content: 'write tests', status: 'in_progress' as const }]
  const rich: TurnView = {
    ...viewOf('demo', dp, focusOf(dp), wf({ stage: 'BUILD', message: 'Waiting on the hole.' }), todos),
    where: 'app@main',
    checklist: checklistOf([{ kind: 'file' as const, path: 'src/a.ts', label: 'src/a.ts  parse' }, { kind: 'tests' as const, label: 'tests  1 case' }], ['src/a.ts']),
    tree: workTreeOf('300\t80\tsrc/a.ts\n12\t8\tsrc/b.ts\n', ['c', 'd', 'e', 'f', 'g'], { sha: 'abc1234', at: now - 25 * 60e3 }, now),
    test: lastTestOf({ label: 'vitest', ok: true, summary: '4 passed', at: now - 120e3 }, now),
    lastHole: 'Last paired step: 20 days ago - due (over 14 days)',
    holeDue: true,
    dashboard: dashboardUrl('demo'),
    nextOptions: ['move', 'done'],
  }
  const look = (v: TurnView, w: number) => {
    const l = paneLook(v, w)
    if (l.plain) throw new Error('expected sections')
    return l
  }
  const sec = (v: TurnView, w: number, kind: Section['kind']) => look(v, w).sections.find(s => s.kind === kind)
  const texts = (s?: Section) => (s?.lines ?? []).map(lineText)
  const tone = (l: Line, text: string) => l.find(seg => seg.text.includes(text))?.tone

  test('bar: rounded, never full before the end nor empty after a start', () => {
    expect(bar(3, 6)).toEqual({ filled: '████', empty: '░░░░' })
    expect(bar(0, 6)).toEqual({ filled: '', empty: '░░░░░░░░' })
    expect(bar(6, 6)).toEqual({ filled: '████████', empty: '' })
    expect(bar(1, 100).filled).toBe('█')
    expect(bar(99, 100).empty).toBe('░')
    expect(bar(0, 0)).toEqual({ filled: '', empty: '░░░░░░░░' })
    expect(bar(9, 3)).toEqual({ filled: '████████', empty: '' })
    expect(lineText(barSegs(3, 6))).toBe('████░░░░ 3/6')
    expect(barSegs(3, 6).map(s => s.tone)).toEqual(['success', 'dim', 'dim'])
  })
  test('fitLine cuts across segments with an ellipsis', () => {
    const l: Line = [{ text: 'abc', tone: 'bold' }, { text: 'defgh' }]
    expect(fitLine(l, 20)).toEqual(l)
    expect(fitLine(l, 6)).toEqual([{ text: 'abc', tone: 'bold' }, { text: 'de…' }])
    expect(fitLine(l, 3)).toEqual([{ text: 'abc', tone: 'bold' }])
    expect(fitLine(l, 1)).toEqual([{ text: '…', tone: 'bold' }])
    expect(fitLine(l, 0)).toEqual([])
  })
  test('stepper: done success, current accent, todo and skipped dim; the outstanding item after it', () => {
    const f = focusOf(dp)!
    const cells = stagesOf(f, wf({ stage: 'BUILD' }))
    const [line] = stepperLines(cells, 'hole_filled', 60)
    expect(lineText(line!)).toBe('✓ SPEC ─ ● BUILD ─ ○ REVIEW ─ ○ CLOSE · hole_filled')
    expect(tone(line!, 'SPEC')).toBe('success')
    expect(tone(line!, 'BUILD')).toBe('accent')
    expect(tone(line!, 'REVIEW')).toBe('dim')
    expect(tone(line!, 'hole_filled')).toBe('accent')
    // Narrow: the outstanding item gets its own line.
    expect(stepperLines(cells, 'hole_filled', 45).map(lineText)).toEqual(['✓ SPEC ─ ● BUILD ─ ○ REVIEW ─ ○ CLOSE', '  waits on hole_filled'])
    const q = focusOf(parsePlan(plan('- [~] Step 2 [quick]: docs'), design('BUILD', '2', 'quick')))!
    const ql = stepperLines(stagesOf(q, wf({ stage: 'BUILD' })), undefined, 60)
    expect(lineText(ql[0]!)).toBe('– SPEC ─ ● BUILD ─ – REVIEW ─ ○ CLOSE')
    expect(tone(ql[0]!, 'REVIEW')).toBe('dim')
  })
  test('sections in order at 60 columns, every fact of the plain rows kept', () => {
    const l = look(rich, 60)
    expect(l.sections.map(s => s.kind)).toEqual(['header', 'stepper', 'step', 'evidence', 'next', 'phase', 'footer', 'todos'])
    expect(l.gap).toBe(1)
    expect(paneLook(rich, 60, 'inline')).toMatchObject({ gap: 0 })
    expect(texts(sec(rich, 60, 'header'))).toEqual(['demo  pair ', 'app@main'])
    expect(sec(rich, 60, 'header')!.lines[0]![2]).toEqual({ text: ' pair ', tone: 'accent', chip: true })
    expect(texts(sec(rich, 60, 'step'))).toEqual([
      'P2/S2 build+hole',
      'parse widgets',
      'design: design/parse.md#widgets',
      'Status BUILD, hole not yet filled',
      'Checklist ████░░░░ 1/2',
      '✓ src/a.ts  parse',
      '○ tests  1 case',
    ])
    expect(sec(rich, 60, 'step')!.card).toBe(true)
    const step = sec(rich, 60, 'step')!.lines
    expect(tone(step[5]!, '✓')).toBe('success')
    expect(tone(step[5]!, 'src/a.ts')).toBeUndefined()
    expect(tone(step[5]!, 'parse')).toBe('dim')
    expect(tone(step[6]!, '○')).toBe('dim')
    const ev = sec(rich, 60, 'evidence')!.lines
    expect(ev.map(lineText)).toEqual(['7 files +312 −88 · abc1234 25m ago', '✓ vitest pass · 4 passed · 2m ago'])
    expect(tone(ev[0]!, '+312')).toBe('success')
    expect(tone(ev[0]!, '−88')).toBe('error')
    expect(tone(ev[1]!, 'vitest')).toBe('success')
    expect(texts(sec(rich, 60, 'next'))).toEqual(['Next  done - Waiting on the hole.'])
    expect(sec(rich, 60, 'next')!.buttons).toBe(true)
    expect(texts(sec(rich, 60, 'phase'))).toEqual(['Phase 2 - Parse  ███░░░░░ 1/3', '● S2 build+hole parse widgets', '○ S3 build wire the API', '✓ 1 done · – 1 dropped'])
    expect(texts(sec(rich, 60, 'todos'))).toEqual(['To-dos ████░░░░ 1/2', '✓ stub the hole', '● write tests'])
    expect(sec(rich, 60, 'footer')!.link).toEqual({ href: 'http://localhost:8765/s/demo/now', label: 'Open in dashboard' })
  })
  test('hole due: the footer line in the warning color; dim when recent', () => {
    expect(sec(rich, 60, 'footer')!.lines[0]![0]!.tone).toBe('warning')
    const recent = { ...rich, lastHole: 'Last paired step: 2 days ago', holeDue: false }
    expect(sec(recent, 60, 'footer')!.lines[0]![0]!.tone).toBe('dim')
    // An older stored view has no holeDue: the line's own "due" decides.
    const { holeDue: _drop, ...old } = rich
    expect(sec(old, 60, 'footer')!.lines[0]![0]!.tone).toBe('warning')
  })
  test('a failed test in error, OFF-FLOW as a warning chip, a clean tree dim', () => {
    const v = { ...rich, offFlow: 'answering x', test: { label: 'pytest', ok: false, age: '0m' }, tree: { files: 0, add: 0, del: 0 } }
    const ev = sec(v, 60, 'evidence')!.lines
    expect(lineText(ev[0]!)).toBe('clean')
    expect(ev[1]![0]).toEqual({ text: '✗ pytest FAIL', tone: 'error' })
    expect(sec(v, 60, 'header')!.lines[2]![0]).toEqual({ text: ' OFF-FLOW ', tone: 'warning', chip: true })
  })
  test('under PLAIN_BELOW columns: the plain rows, no cards or bars', () => {
    const l = paneLook(rich, PLAIN_BELOW - 1)
    expect(l.plain).toBe(true)
    if (l.plain) expect(l.rows.map(r => r.text).join('\n')).not.toMatch(/[█░]/)
    expect(paneLook(rich, PLAIN_BELOW).plain).toBe(false)
  })
  test('every line fits: the width, a card the width less its chrome, a link row less its label', () => {
    const long = { ...rich, session: 's'.repeat(80), where: 'r'.repeat(90), stepName: 'n'.repeat(120), next: 'x'.repeat(200), lastHole: 'h'.repeat(100) }
    for (const w of [40, 52, 60, 100]) {
      for (const s of look(long, w).sections) {
        s.lines.forEach((l, i) => {
          const max = (s.card ? w - CARD_CHROME : w) - (s.link && i === s.lines.length - 1 ? s.link.label.length : 0)
          expect(lineText(l).length).toBeLessThanOrEqual(max)
        })
      }
    }
  })
  test('an older stored view (strings only, no structured fields) still draws', () => {
    const old: TurnView = {
      session: 'demo', header: 'demo · app@main · pair', focused: true, stepper: 'P1/S2 build  SPEC ✓  BUILD ●  REVIEW ○  CLOSE ○',
      stepTitle: 'S2 build+hole parse widgets', status: 'BUILD', workTree: 'Working tree: clean', lastTest: 'Last test: vitest pass (1m ago)',
      phaseTitle: 'Phase 1', progress: '1/2', steps: [{ marker: 'done', label: 'S1 x', isFocus: false }, { marker: 'focus', label: 'S2 y', isFocus: true }], todos: [],
    }
    const l = look(old, 60)
    expect(texts(l.sections.find(s => s.kind === 'header'))).toEqual(['demo', 'app@main'])
    expect(texts(l.sections.find(s => s.kind === 'stepper'))).toEqual([old.stepper])
    expect(texts(l.sections.find(s => s.kind === 'step'))).toEqual(['S2 build+hole parse widgets', 'Status BUILD'])
    expect(texts(l.sections.find(s => s.kind === 'evidence'))).toEqual(['Working tree: clean', 'Last test: vitest pass (1m ago)'])
    // Missing arrays do not throw either.
    expect(() => paneLook({ session: 'demo', phaseTitle: 'P' } as unknown as TurnView, 60)).not.toThrow()
  })
  test('no session: one dim note; with no step in focus the banner stands in for the stepper', () => {
    expect(texts(look({ steps: [], todos: [], note: 'No session folders.' }, 60).sections[0])).toEqual(['No session folders.'])
    const np = parsePlan(plan('- [ ] Step 2 [build]: parse widgets'))
    const v = viewOf('demo', np, focusOf(np), undefined, [])
    expect(texts(sec(v, 60, 'stepper'))[0]).toMatch(/^\[demo\] P2 done /)
    expect(sec(v, 60, 'step')).toBeUndefined()
  })
  test('box: labels dim, pass and FAIL colored, the checklist with a bar; plain under PLAIN_BELOW', () => {
    expect(boxLineSegs('Tests: vitest pass (4 passed) · pytest FAIL', 1)).toEqual([
      { text: 'Tests: ', tone: 'dim' }, { text: 'vitest pass (4 passed)', tone: 'success' }, { text: ' · ', tone: 'dim' }, { text: 'pytest FAIL', tone: 'error' },
    ])
    expect(lineText(boxLineSegs('Checklist 3/6', 2))).toBe('Checklist ████░░░░ 3/6')
    expect(boxLineSegs('Next: go', 3)[0]).toEqual({ text: 'Next: ', tone: 'accent' })
    expect(boxLineSegs('[demo] P1/S2 build | x', 0)).toEqual([{ text: '[demo] P1/S2 build | x', tone: 'bold' }])
    const lines = ['Changed: a.ts', 'Checklist 3/6', `Next: ${'x'.repeat(100)}`]
    expect(boxLook(lines).card).toBe(true)
    expect(boxLook(lines, 60).lines.every(l => lineText(l).length <= 60 - CARD_CHROME)).toBe(true)
    const narrow = boxLook(lines, 30)
    expect(narrow.card).toBe(false)
    expect(narrow.lines.map(lineText)).toEqual(['Changed: a.ts', 'Checklist 3/6', `Next: ${'x'.repeat(23)}…`])
  })
})

test('unseenAnswers: first read passes none and keeps the newest stamp; later, at most MAX_ANSWERS, newest last', () => {
  expect(unseenAnswers([], '')).toEqual({ answers: [], shown: '0' })
  const many = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`staged${i}`, { q: `q${i}`, a: `a${i}`, at: `t${i}` }]))
  expect(unseenAnswers([{ step: 'P1/S1', json: JSON.stringify(many) }], '').shown).toBe('t6')
  const r = unseenAnswers([{ step: 'P1/S1', json: JSON.stringify(many) }], '0')
  expect([r.answers.length, r.answers.at(-1)?.q, r.shown]).toEqual([MAX_ANSWERS, 'q6', 't6'])
})

describe('skill check', () => {
  test('warns once per stage when the owner was not loaded; a plugin prefix still counts as loaded', () => {
    const warned = new Set<string>()
    expect(skillWarning('build', new Set(), warned)).toBe('agent-turn: BUILD is owned by session-executor, which was not loaded in this conversation. Load it with the Skill tool and follow it.')
    expect(skillWarning('BUILD', new Set(), warned)).toBeUndefined() // once per stage
    expect(skillWarning('SPEC', new Set([skillName('x:session-design')]), new Set())).toBeUndefined()
    expect(skillWarning('DEBUG', new Set(['session-executor']), new Set())).toContain('session-debug')
    expect(skillWarning(undefined, new Set(), new Set())).toBeUndefined()
    expect(skillWarning('PLAN', new Set(), new Set())).toBeUndefined()
  })
})

test('app list: the Claude app\'s update_plan and wrap_up become agent_turn.py arguments (Phase 53)', () => {
  const items = [{ content: 'read', status: 'completed' }, { content: '-v flag', status: 'in_progress' }, { content: 'test', status: 'pending' }]
  expect(appPlanArgs({ items, intro: 'x', scope: 'continuation' })).toEqual(['--marks', 'x>.', '--', 'read', '-v flag', 'test'])
  // A pending item before the current one stays pending (phase review).
  expect(appPlanArgs({ items: [{ content: 'a', status: 'pending' }, { content: 'b', status: 'in_progress' }] })).toEqual(['--marks', '.>', '--', 'a', 'b'])
  expect(appPlanArgs({ advance: true })).toEqual(['--advance'])
  expect(appPlanArgs({ done: [2], start: 4 })).toEqual(['--done', '2', '--start', '4'])
  expect(appPlanArgs({ items: [{ content: 'a', status: 'completed' }] })).toEqual(['--marks', 'x', '--', 'a'])
  expect(appPlanArgs({})).toBeUndefined()
  expect(appPlanArgs({ items: 'bad' })).toBeUndefined()
  expect(appWrapArgs({ recap: 'Done.', ask: 'Push?', actions: [{ label: 'Push it' }, { action: 'commit' }, {}] })).toEqual(['--recap=Done.', '--next=Push it', '--next=commit'])
  expect(appWrapArgs({ recap: 'Only a recap.' })).toEqual(['--recap=Only a recap.'])
})

test('pushAsked and outwardOf: the same cases as hook.py', () => {
  for (const t of ['push it', 'commit and open a PR', 'ok ship', '/ship', "don't stop, push now", '<ci-monitor-event>x</ci-monitor-event>']) expect(pushAsked(t)).toBe(true)
  for (const t of ["commit, but don't push", 'no PR yet', 'yes', 'never push this', 'fix the parser']) expect(pushAsked(t)).toBe(false)
  for (const t of ["commit this and don't forget to push", "no need to wait: push to origin", "no PR, just push"]) expect(pushAsked(t)).toBe(true)
  for (const t of ["do not push, just commit and then push later", "commit it and I'll push myself", "push it myself later"]) expect(pushAsked(t)).toBe(false)
  for (const c of ["git commit -m \"$(cat <<'EOF'\nfeat: x\nEOF\n)\" && git push origin HEAD", "cat <<EOF > a\nx\nEOF\ngit push", "if x; then git push; fi", "sleep 1 & git push", "command git push", "sudo git push", "env FOO=1 git push", "timeout 60 git push", "/usr/bin/git push", "bash -c \"cd a && git push\"", "{ git push; }", "! git push", "(git push)", "git push origin main # -n"]) expect([c, outwardOf(c) !== undefined]).toEqual([c, true])
  for (const c of ["cat <<'EOF' > notes.md\ngit push\nEOF", "git status 2>&1 # then git push", "make push-image", "cat <<EOF\ngit push"]) expect([c, outwardOf(c)]).toEqual([c, undefined])
  expect(pushAsked('yes', 'done push stop')).toBe(true)
  expect(pushAsked('<task-notification>push</task-notification>')).toBeUndefined()
  for (const c of ['cd app && git push', 'git -C app push', 'gh pr create --fill', 'git commit -m x; git push origin HEAD']) expect(outwardOf(c)).toBeDefined()
  for (const c of ['git status', 'git push --dry-run', "echo 'git push'", 'git stash push', "git commit -m 'git push later'"]) expect(outwardOf(c)).toBeUndefined()
})

test('bannerOf names the task in progress', () => {
  const p = parsePlan('# P\n**Mode:** batch\n## Phase 1 — A\n- [x] Step 1 [build]: a\n- [~] Step 2 [build]: b\n  - [x] 2.1 x\n  - [~] 2.2 y\n', '## Phase 1 / Step 2 [build] — b\nStatus: SPEC\n')
  const f = focusOf(p)!
  expect(bannerOf('demo', p, f, undefined)).toContain('P1/S2 task 2.2 (1/2) build · batch')
  expect(wfInput(f, 'batch')).toEqual({ type: 'build', stage: 'SPEC', event: 'enter', mode: 'batch', phase_started: true, open_tasks: ['2.2'] })
})
