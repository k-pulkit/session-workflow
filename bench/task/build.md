Turn `jobq.py` in this repo into a queue that several worker processes can share safely. Python standard library only. Keep it one module, `jobq.py`, importable from the repo root, and add your own tests.

**Queue(path, clock=time.time)**: `clock` returns seconds as a number and is the only source of time.

**put(kind, payload, *, priority=0, delay=0, max_attempts=3, key=None) -> id**
- A higher priority is taken first; for equal priority, the oldest job first.
- A job with a delay cannot be taken before `clock() + delay`.
- `key` makes a put idempotent: while a job with that key is waiting or leased, another put with the same key adds nothing and returns the existing id. Once that job is done or dead, the key can be used again.
- `max_attempts` below 1, or a negative delay, raises ValueError.

**take(*, kinds=None, lease=60) -> job or None**
- Returns a dict with `id`, `kind`, `payload`, `attempt` (1 on the first take) and `token`, and leases the job for `lease` seconds. Two processes never hold the same job at the same time.
- `kinds` limits the take to those kinds; an empty list takes nothing.
- When a lease runs out (`clock() >= taken + lease`), the job can be taken again, with a new token and the next attempt number. If it had no attempts left, it becomes dead instead and is not handed out.

**done(id, token)**, **fail(id, token, error="")**, **extend(id, token, lease=60)**
- All three raise `jobq.LeaseLost` when the token is not the current lease of that job, or that lease has run out.
- `done` finishes the job. `extend` makes the lease end at `clock() + lease`.
- `fail` puts the job back with a wait of `min(2 ** (attempt - 1) * 10, 600)` seconds, or makes it dead when it has no attempts left. The last error text is kept.

**stats()** returns `{"waiting": n, "leased": n, "done": n, "dead": n}`. A delayed job counts as waiting. A job whose lease has run out counts as waiting, or as dead when it has no attempts left.

**dead()** lists dead jobs, oldest first, as dicts with `id`, `kind`, `payload`, `attempts` and `error`. A job that died because its lease ran out has the error `"lease expired"`.

**revive(id)** puts a dead job back as waiting, with its attempts at 0 and no wait. It raises KeyError when there is no dead job with that id, and ValueError when the job's key is now in use by another waiting or leased job.

**Old databases**: a file written by the current version of `jobq.py` must open, with its jobs waiting (priority 0, 3 attempts).

**Command line**: `python3 jobq.py <db> put <kind> <json> [--priority N] [--delay S] [--key K]` prints the id; `stats` prints the stats as one JSON object; `dead` prints one JSON object per line; `revive <id>` prints nothing. An error (bad JSON, an unknown id) prints one line to stderr and exits 1, with no traceback.
