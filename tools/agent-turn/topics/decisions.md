# The decision page

`design/decisions.md`, one `## Phase N` section, written before the phase's first step. It is the only design the user must read in mode `batch`, so it holds only what they would notice.

```markdown
## Phase 1 — Limit in memory

### 1. A client runs out of tokens
A script sends 200 requests in a second; the limit is 100.
- **Refuse at once** (my pick): requests 101-200 get a 429 and "retry in 1 s". The script has to handle it.
- **Wait in line**: all 200 succeed, the last ones a second late. A slow client can hold many connections.
A:

### I decided these
- Counts live in memory, so a restart forgets them. Risk: a restart gives everyone a full bucket.
- The client is the API key, else the IP address.
```

- A choice belongs in the list when the user would see it or use it: behavior, an API, what happens to their data, cost. Often there are one or two. None is fine: write "No choices for you in this phase." and the second list.
- Each choice starts from a concrete case, shows what happens under each option, and has a pick with its cost.
- "I decided these": one line each for choices inside the code. One that could lose or expose data goes first, marked **Risk**; with a real alternative to pick from, it is a choice and belongs above.
- `batch`: show the choices in chat too, then wait for one "go" for the whole phase. An answer that differs from a pick: write it under `A:`, follow it, and reword a task line it changes (say so in the reply; only a new step is a re-plan). "go" with no answer takes the picks: write `A: go (my pick)`. Journal one `decision` line per choice the user made.
- `loop`: write the page, take the picks, do not wait.
- Later in the phase a new choice the user would notice comes up: `batch` asks it then, in the same form; `loop` adds it to the page and says so in the report.
