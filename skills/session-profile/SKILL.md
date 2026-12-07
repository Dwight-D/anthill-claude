---
name: session-profile
description: Measure where a Claude Code session's context and turns went, from its transcript, without reading the transcript. Use when a session used far more context or tokens than its job explains, or for a post-mortem of a supervisor or other long session (many turns, large context, many agent messages). Agents invoke it on their own; the user may also type /session-profile.
---

# session-profile

A session pays its whole context again on every turn, so its cost is turns
times context. `profile.mjs` (beside this file) turns a transcript into tables
that show both, and into extract files that cheap subagents read for the
qualitative part. You read only the tables.

Run the script from this skill's base directory (Claude Code states it when it
loads the skill); below, `<base>` is that directory.

## 1. Pick the transcript

```
node "<base>/profile.mjs" --list [<project dir>]
```

Lists the newest 15 transcripts of the project (default: the current
directory): file name, size, line count, first and last timestamp. The user's
description (time, size) selects one. Transcripts live in
`~/.claude/projects/<slug>/<session id>.jsonl`; a session's subagent
transcripts sit in `<session id>/subagents/` beside it and are profiled the
same way.

## 2. Run the profile

```
node "<base>/profile.mjs" <transcript.jsonl> --out <scratch dir> [--top 25]
```

`<scratch dir>` is a temp directory outside the project. Never read the
transcript or the extract files yourself: the transcript is large, private
user data. The tables (about 150 lines) are the whole input for steps 3 and 5.

The extracts: `inbound_messages_<k>.txt` (every agent message, parts of at
most 220 000 chars), `own_text.txt` (the session's text and thinking),
`shell_calls.txt` (each shell call and the start of its result),
`sends_and_spawns.txt` (every SendMessage body and Agent prompt).

## 3. Read the tables

- Cost shape: API turns, peak context, summed input tokens, the input share
  of turns above 200k context, compactions (section 3), context growth per
  hour (section 4).
- What woke the session (section 5): turns per trigger. Many turns with
  under 30 output tokens (section 6) are wake-ups that did nothing.
- Duplicated delivery: idle notifications about as numerous and as large as
  reports mean every report reaches the session twice (section 7).
- The session doing work itself: the tool-loop share, shell calls by command
  word, result chars per tool (section 8).
- Relaying: SendMessage volume next to inbound volume (sections 7 and 9).
- Repeated boilerplate in spawn prompts: prompt chars per spawn (section 9).
- Start-up baseline: the context at the first turn (section 4) and the
  largest blocks (section 10).

## 4. Qualitative pass

Spawn one `haiku` subagent per extract file, in parallel. Each reads its
whole file and answers its question set with counts and example line numbers,
in under 500 words.

Inbound messages (`inbound_messages_*.txt`, one agent per part):
1. How many messages repeat information the session already had (a report
   followed by an idle notification, a status that restates the last one)?
2. How many are wake-ups that carry nothing the session acted on?
3. Which messages are verbose, and what part could be dropped?
4. Per sender: how chatty is it (messages per hour, average size)?

Shell calls (`shell_calls.txt`):
1. Group the calls by purpose (git, backlog, logs, status polling, builds,
   file reads) with counts.
2. Which procedures repeat with the same shape and should be one script?
3. Which investigation belonged to a worker rather than the supervising session?
4. Where does the session poll, and how often?
5. Which results were large and mostly unused?

Sends and spawns (`sends_and_spawns.txt`):
1. Which boilerplate repeats across Agent prompts and SendMessage bodies?
2. Which messages only relay one agent's output to another?
3. What cycle recurs (spawn, report, verify, next spawn), and how long is it?
4. Does the session ever mention its own context size or compact itself?

## 5. Report

Three parts: the shape in numbers (turns, peak context, input tokens, share
above 200k, compactions); the causes ranked by share of input tokens, each
tied to the table or answer that shows it; one fix per cause.
