# REVIEW (mode pair)

Cut the finished step into batches by idea; each is one thing the user can explain in a sentence (one file by default).

1. Leave cards once per step (`note`, as `session-notes` says, with `brief`, `order`, `check`), then `batch_ready`. Notes go on lines you typed, never on a `pair` item's lines (`--json @file` for long notes in the shell). Check the answer to your `check` question against the code before you send it.
2. Say the bug check result in one line, then 3 lines: what changed, the file:line that decides the behavior, what to look at.
3. Wait for "commit". Commit messages are plain. More batches: the next one, the same way.

- `**Guides:** cognitune`: each staged batch gets its guide (topic `guides`).
- A change the user asks for: if you think it is small, ask "small change: code it now, or write it into Implementation.md first?"; otherwise (or on "first") hand it to session-design, which writes it into `Implementation.md`, then build it after the go.
