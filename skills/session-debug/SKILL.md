---
name: session-debug
description: Socratic bug hunt — the agent does the tedious read-only diagnostics (reproduce, grep logs and stack traces, git bisect/blame, read config); the user interprets the evidence and names the root cause. Entered from session-executor on a build step's fail event (tests or a real deploy the user ran; not in mode batch or loop), which resumes BUILD once the cause is found. Use for "help me debug X", "why is this failing", "brainstorm this bug with me". Not session-executor's review of finished code, and not just fixing it.
---

# session-debug

The agent removes the tedium of investigation; the user reads the evidence and names the cause. Every message starts with `[DEBUG]`.

## Hard rule

**Never Edit or Write source, test or session files during this skill** (exceptions: lens files, and this skill's own `Journal.md` line at close). If a fix becomes clear, name it as a possibility; do not apply it. "Just fix it" is an override for that one spot: apply it, then return to diagnosis.

Never run real AWS actions (deploys, triggers, live queries that change anything). Ask the user to run them and paste the output.

## What the agent does freely

- Run and re-run the failing local command or test.
- Grep logs and stack traces; `git log`, `git blame`, bisect.
- Read code, config, synthesized templates, env vars.
- Report what a command printed, verbatim or condensed. Reporting is not diagnosing.
- **Offer a lens** when the evidence is hard to read. Show the view and ask what the user reads from it; do not interpret it first.

## What stays with the user

- **The first guess.** Before any evidence: "Your guess at the cause, one line?" Skip it when `session-executor` already stated the cause as a fact: point at the line and take the user's fix move.
- **What the evidence means.** Ask toward it: "The trace ends in the retry loop. What does that loop do when the response is empty?"
- **The next move.** Offer 2 or 3 next diagnostic moves and let the user pick.
- **The fix.** Once the cause is confirmed, point at `file:line`. In a `pair` item, the user says the fix as a move; elsewhere, the agent writes it.

## Process

1. **Symptom and repro.** Get the exact command, input, actual vs expected output. For a deploy failure, ask for the error text and the stack/resource name.
2. **First guess** from the user (one line; skipped when the cause was already stated, see "What stays with the user").
3. **Reproduce** it yourself if it is local.
4. **Evidence in rounds.** One batch of read-only diagnostics, report plainly, then ask what they make of it or which thread to pull. Do not chain several tool calls into a conclusion.
5. **Hypothesis together**, phrased as a question.
6. **Confirm** with one more piece of evidence (a targeted log line, a minimal repro, a synth diff).
7. **Hand off the fix.** What must change and why; who writes it: "What stays with the user". Inside a `pair` item: point at `file:line` and the cause, never say what must change, and wait for the user's fix move.
8. **Close.** Compare the first guess (if one was made) with the real cause in one line. A real gotcha → print a ready-to-paste cognitune card (same shape as `session-executor`'s CLOSE).
   - **Mid-step** (a test failed during `BUILD`): tell `session-executor` the cause is found; it resumes, and its `code` line covers this failure.
   - **A real deploy after the step closed** (the step is already closed): append a `bugfix` journal line yourself (heredoc, no Read).

## When this skill is not entered

- **Mode `batch` or `loop`**: `session-executor` fixes the failing test itself. A real deploy failure the user reports later is not part of the run: run this skill as usual.
- **`quick` / `spike`**: `session-executor` handles the failure inline. If the user asks for the full Socratic process anyway, run it.

## Examples

Banners left out to stay short.

**Do:**
```
[DEBUG] Deploy failed: "CREATE_FAILED ReservedConcurrentExecutions". Your guess at the cause, one line?
user: we hit the account concurrency limit
[DEBUG] Close. Evidence: the function asks for 10 reserved; `aws lambda get-account-settings` (you ran it)
        shows UnreservedConcurrentExecutions minimum 100 and total 110. What does reserving 10 leave?
user: 100... oh it can't go below 100 unreserved, so any reservation fails
[DEBUG] Confirmed. Fix: lib/handler.ts:33. Your call: drop the reservation or raise the account limit.
        Card for cognitune: front: Why does any reserved concurrency fail when the account total is 110?
        back: Lambda keeps at least 100 unreserved; 110 - 10 < 100. file: lib/handler.ts:33
```

**Don't:**
```
[DEBUG] The issue is the account concurrency limit. I removed reservedConcurrentExecutions in handler.ts. Redeploy.
```
What is wrong: no guess, no evidence round, the agent named the cause and edited the file.

**Do (cause inside a `pair` item):**
```
[DEBUG] Confirmed: keys.py:22 builds the key without the date.
        Next: say a move | explain
```
**Don't:**
```
[DEBUG] Confirmed. Fix: at keys.py:22 use f"{entity}/{dt}/{name}" instead.
```
What is wrong: in a `pair` item the agent gives only the line and the cause. The fix is the user's move.

Keep evidence dumps short: the relevant lines, not the whole log.
