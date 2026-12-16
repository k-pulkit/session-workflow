# REVIEW (mode batch, loop)

One review for the whole step, whatever its size. Never split it yourself; the user may ask for a subset ("only 1.2"): then show that task's commits (`loop`: its part of the step's commit).

1. Write `### Report` in `Implementation.md`, about 15 lines:

```markdown
### Report
**What you get:** one client can no longer use up the API; request 101 in a second gets a 429.
- 1.1 refill with time — `src/bucket.ts:12`, commit 3fa9c1e
- 1.2 how long to wait — `src/bucket.ts:40`, commit 88b02d7
**Try it:** `npm start`, then `for i in $(seq 101); do curl -s -o /dev/null -w '%{http_code} ' localhost:3000/; done`. The last one is 429.
**Know this:** counts are lost on restart. Not tested: two servers.
**Read in this order:** `bucket.ts` → `limits.ts` → their tests
```

2. Guides on: one cognitune guide for the whole step (topic `guides`).
3. Report `batch_ready` (with `guide`, when guides are on), set `Status: REVIEW`.
4. `batch`: show the report in chat and wait. A change the user asks for is a new commit; update the report. It is there already: say so, with the proof. "approved" → event `approved`; "do X, then it's approved" → do X, say in a line what changed, and go on. `loop`: show the report and go on.

Run the "Try it" lines yourself before you write them.
