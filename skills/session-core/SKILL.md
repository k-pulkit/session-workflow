---
name: session-core
description: Shared rules of the session workflow, short. Read before any other session skill (session-plan, session-design, session-executor, session-notes, session-debug, session-learn, session-flow) and whenever a session is active. Holds what is always true - where a session lives, calling update_plan first (its answer brings the instructions for each stage), phase, step and tasks, the modes pair, batch and loop, the approval rules, who writes which file, the banner and the Next line - and the list of topics the tool can explain. Its scripts are installed once, in the agent-turn tools folder (`<agent-turn>`).
---

<!-- Install replaces everything below the frontmatter with the repo's AGENTS.md (the single source of the shared rules) and makes `<agent-turn>` the absolute path of the one installed copy of tools/agent-turn/. Edit AGENTS.md, not this file. -->

The shared rules are in this repo's `AGENTS.md`; `scripts/install.py` writes them here.
