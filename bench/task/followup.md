Add **rate limits per kind** to the queue in this repo.

- `limit(kind, n, per)`: at most `n` jobs of that kind can be taken in any window of `per` seconds. It is stored in the database, so every process follows it. Calling it again replaces the limit; `limit(kind, None)` removes it. `n` below 1 or `per` not above 0 raises ValueError.
- `take` skips a kind that is at its limit and returns the best job of another kind instead, or None.
- Every take counts, retries too. A take counts for the window while `clock() < taken + per`. Takes made before the limit was set count as well.
- `limits()` returns `{kind: {"n": n, "per": per}}`.
- Command line: `limit <kind> <n> <per>` and `limit <kind> none` print nothing; `limits` prints one JSON object.

Everything that works today must keep working, including databases written before this change. Add tests.
