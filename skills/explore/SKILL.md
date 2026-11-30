---
name: explore
description: Delegate codebase discovery to a cheap haiku explorer subagent and work from its fact summary instead of reading code yourself. Use whenever you need to find particular functionality, the files and interfaces behind a feature, or the area of code to change, for research or before implementing. Agents invoke it on their own; the user may also type /explore.
---

# explore (parent side)

Discovery is cheap-model work. Spawn a haiku explorer, get a fact summary,
and decide the design yourself. Do not grep or read broadly in your own
context first.

## Spawn

Call the Agent tool with `subagent_type: "anthill-claude:explorer"`. The
type runs on haiku and has the `worker-explore` contract preloaded (facts
only, no recommendations, compact report, the numbered sections), so the
brief does not restate it. The brief is the only context the explorer has.
Write it self-contained:

1. The repo root and the stack in one line (see the project `CLAUDE.md`).
2. The task in one or two sentences, plus the backlog item or spec path if
   one exists (read it yourself first so the brief is accurate).
3. Optionally a line `REPORT TO <path>` when the report must land in a
   file as well as come back in the result.
4. A numbered list of what to find, tailored to the task. Typical entries:
   - the entry points and server-authoritative paths (Commands, RPCs)
   - the data model (ScriptableObjects, catalogs, ids, enums)
   - existing config, settings and how they load, persist and sync
   - the dev console and command conventions (host-only gates)
   - bots / AI that touch the same data
   - existing restriction, validation or related concepts, and tests
   - the `docs/` sections that cover the area
5. A length cap (about 900 words).

Parallel explorers are fine for independent areas; send them in one message.
Do not spawn one for a lookup whose target you already know.

## Treat the result

- The summary is facts: files, responsibilities, method signatures.
  Discard any recommendation it makes and form your own design.
- Work from the summary. Open code only where it is incomplete or you need
  detail beyond the signatures, and then read just those regions
  (offset/limit), not whole files.
- Treat unverified claims as unverified. The explorer states what it did
  not check; confirm those points before relying on them (for example, a
  grep for a symbol it only inferred).
- Never delegate the design. If the summary shows the task is multi-file
  and non-trivial, continue with the spec-first workflow from the user's
  global instructions.
