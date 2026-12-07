# Supervisor context: compact hooks and the session profiler

Two additions to the `anthill-claude` plugin that keep a long-running supervisor session's context small and make
a session's context cost measurable.

Background: a session that coordinates agents pays its whole context again on every turn, so its cost is
turns times context. A ten-hour supervisor session measured on a real project took 507 turns, grew from 60k to
534k tokens with no compaction, and processed 158M input tokens, 89% of them above 200k of context.

- **Compact hooks** make an early auto-compaction safe for a supervisor: they tell the compaction what to keep
  and put the supervisor's durable state files back into the fresh context.
- **`session-profile`** is a skill with a bundled script that measures where a session's context and turns went,
  without any agent reading the transcript.

Everything is Node (`.mjs`), standard library only, like the existing `hooks/scripts/`.

## 1. Compact hooks

### Activation

The hooks do something only when the environment variable `ANTHILL_SUPERVISOR` is `1`. The Anthill launcher
(`tools/supervise.ps1` / `tools/supervise.sh` in a project) sets it and starts the session with
`claude --autocompact 200k`. In every other session the script prints nothing and exits 0.

### Registration (`hooks/hooks.json`)

Two entries next to the existing `PostToolUse` ones:

- `PreCompact`, no matcher: `node "${CLAUDE_PLUGIN_ROOT}/hooks/scripts/supervisor-compact.mjs" precompact || true`, timeout 15.
- `SessionStart`, matcher `compact`: `node "${CLAUDE_PLUGIN_ROOT}/hooks/scripts/supervisor-compact.mjs" sessionstart || true`, timeout 15.

### `hooks/scripts/supervisor-compact.mjs <precompact|sessionstart>`

- Reads the hook payload JSON from stdin when present (it carries `cwd`); falls back to `process.cwd()`. Empty or
  invalid stdin is not an error.
- Project root: the nearest directory at or above `cwd` that contains `.anthill/supervisor/`. None found: print
  nothing.
- Never fails a session: any error path prints nothing and exits 0.
- Output is plain text on stdout (Claude Code adds a `PreCompact` hook's stdout to the compaction instructions
  and a `SessionStart` hook's stdout to the context).

`precompact` prints these instructions (wording may be tightened, content kept):

```
This is a supervisor session coordinating worker agents (a worker subagent reading this ignores it).
The summary must keep, exactly:
- every live agent: name, role, model, current assignment, its report file path, and whether it is running or idle;
- background commands still running and what each is for;
- every open question to the user or from a worker, and every decision taken on the user's behalf;
- the user's instructions and preferences stated in this session, verbatim;
- backlog items in flight: key, owner, state, the evidence still needed to close;
- commit hashes not yet verified.
Drop: log excerpts, command output, worker narrative and cause analysis (it is in the report files), results
already acted on, the text of briefs already sent.
```

`sessionstart` prints, in order, capped at 9000 characters in total (`[truncated]` appended when cut):

1. A header: the context was compacted; this session is still the supervisor; workers spawned earlier are still
   alive, so run `ListAgents` before acting; the files below are the source of truth over the summary; procedures
   are in `.claude/skills/supervisor/SKILL.md` and `.anthill/supervisor/bindings.md`.
2. `=== .anthill/supervisor/agenda.md ===` and the file's content (skipped when absent).
3. Each file named by `.anthill/supervisor/compact-include` (optional; one project-relative path per line, `#`
   comments and blank lines ignored, `*` allowed as a wildcard in the last path segment only), as
   `=== <relative path> ===` plus content, each cut at 3000 characters. A path that leaves the project root is
   ignored.
4. `=== newest report files in .anthill/supervisor/scratchpad (read on demand) ===` and the 12 newest file names
   with their modification time (`YYYY-MM-DD HH:mm`).

### Tests (`tests/supervisor-compact.spec.mjs`)

Spawn the script the way `tests/session-link.spec.mjs` spawns its script. Cases: without the variable both modes
print nothing; `precompact` with the variable prints the instructions; `sessionstart` in a temp project prints
the agenda, an included file matched by a `*` pattern and the scratchpad list; a project without `.anthill/`
prints nothing; a 20 000-character agenda is cut to the total cap; an include line with `..` is ignored.

## 2. `session-profile` skill

Files: `skills/session-profile/SKILL.md` and `skills/session-profile/profile.mjs` (the script sits beside the
skill file; the skill tells the agent to run it from the skill's base directory, which Claude Code states when it
loads a skill).

### `profile.mjs`

```
node profile.mjs --list [<project dir>]          newest 15 transcripts of the project (default: cwd)
node profile.mjs <transcript.jsonl> [--out <dir>] [--top 25]
```

Transcripts live in `~/.claude/projects/<slug>/<session id>.jsonl`, where `<slug>` is the project's absolute path
with every character outside `[A-Za-z0-9]` replaced by `-` (`E:\GameDev\Unity\battlehounds` →
`E--GameDev-Unity-battlehounds`). `--list` prints per transcript: file name, size, line count, first and last
timestamp, newest first.

A transcript is JSON lines. Only lines with `type` `user` or `assistant` and an object `message` are
conversation turns; other line types (`attachment`, `system`, `api-request`, …) are counted by type, and
`attachment` lines are sized by `attachment.type`. `message.content` is a string or a list of blocks (`text`,
`thinking`, `tool_use` with `id`/`name`/`input`, `tool_result` with `tool_use_id`/`content`). An assistant line
carries `message.id` and `message.usage` (`input_tokens`, `cache_read_input_tokens`,
`cache_creation_input_tokens`, `output_tokens`); several lines share one `message.id` (one API turn), so usage is
counted once per id. Context size of a turn = the three input fields summed.

The profile printed to stdout (plain text tables, about 150 lines):

1. **Line types** — count per `type`.
2. **Chars by category** — total chars, count and average for: assistant text; thinking; `tool_use:<Tool>` (for
   `Agent`, suffixed with `:<subagent_type>`; for `Skill`, with `:<skill>`); `tool_result:<Tool>`; user text split
   by kind (agent message — text containing `<teammate-message` or `<agent-message`; task notification —
   `<task-notification`; skill load — starts with `Base directory for this skill`; compaction summary; local
   command; plain user); `attachment:<type>`. Sorted by chars, top 40, with percentage of the total.
3. **Compactions** — `system` lines whose `subtype` starts with `compact`, and lines with `isCompactSummary`.
4. **Context growth** — number of API turns; about 40 evenly spaced rows (line, timestamp, context, output, cache
   read, cache write); peak context; summed output, cache-read and cache-write tokens; the 15 largest jumps
   between consecutive turns and the 6 largest drops; context at the start and end of each clock hour with the
   turn count.
5. **Turns by trigger** — each API turn is attributed to what preceded it: an agent idle notification (agent
   message whose body holds `"type":"idle_notification"`), an agent report (any other agent message), a task
   notification, user input, or the session's own tool results (`tool-loop`). Per trigger: turns, summed input
   tokens with share, summed output tokens.
6. **Turns by output size** — buckets 0–30, 30–150, 150–600, 600–2000, 2000+ output tokens: turns and summed
   input tokens. Then the count and input share of turns above 150k, 200k, 300k and 400k of context.
7. **Inbound agent messages** — per sender (`teammate_id` / `from` attribute): count and chars; per kind (idle
   notification, report): count, chars, average; chars of the fixed wrapper text around each message (the part
   outside the tag).
8. **Own tool use** — per tool: calls, input chars, result chars. `Bash` / `PowerShell` calls additionally grouped
   by the first command word after any leading `cd <dir> &&`, top 20.
9. **Outbound** — `SendMessage` count and chars per recipient; every `Agent` spawn (line, time, name, type, model,
   prompt chars).
10. **Largest blocks** — the top `--top` blocks by chars with line number, category and a 200-char preview.

With `--out <dir>` it also writes extract files for summarizer agents, each entry headed by
`##### line <n> <timestamp> …`:

- `inbound_messages_<k>.txt` — every agent message (`from=`, `kind=`, `chars=`), split into parts of at most
  220 000 characters at entry boundaries;
- `own_text.txt` — the session's own text and thinking blocks;
- `shell_calls.txt` — each shell call: command (cut at 1500 chars) and the first 600 chars of its result;
- `sends_and_spawns.txt` — every `SendMessage` body and `Agent` prompt.

The script streams the file line by line (transcripts reach tens of megabytes) and skips lines that are not JSON.

Two Python scripts that produced this analysis once are the reference for the logic:
`C:\Users\thewa\AppData\Local\Temp\claude\c24b6c4d87f76c6d\35ae6aca-9c74-4193-bec5-785f3fe42585\scratchpad\shape.py`
and `detail.py` in the same folder. `shape.py` has one known fault this script must not repeat: it sizes
`message` content on every line type, so copies of the conversation inside `api-request` lines are counted as
assistant text.

### `SKILL.md`

Frontmatter `name: session-profile` and a `description` that says when to use it (a session used far more
context or tokens than its job explains; a post-mortem of a supervisor or other long session). Body, at most
about 90 lines:

1. Pick the transcript: `node "<skill base directory>/profile.mjs" --list`; the user's description (time, size)
   selects it. Subagent transcripts sit in `<session id>/subagents/` beside it and can be profiled the same way.
2. Run the profile with `--out` pointing at a scratch directory. The main agent reads only the script's tables —
   never the transcript and never the extract files.
3. What the tables show, as a checklist: cost is turns times context (peak context, input share above 200k,
   compactions); what woke the session (turns by trigger; many turns with under 30 output tokens are wake-ups
   that did nothing); duplicated delivery (idle notifications about as numerous and as large as reports mean
   every report arrives twice); the session doing work itself (tool-loop share, shell calls by command, result
   chars); relaying (SendMessage volume next to inbound volume); repeated boilerplate in spawn prompts; the
   start-up baseline (context at the first turn).
4. Qualitative pass: one `haiku` subagent per extract file, in parallel, each told to read its whole file and
   answer a fixed question set with counts and example line numbers, in under 500 words. The skill carries the
   three question sets (inbound messages: redundancy, wake-ups carrying nothing, verbosity, chattiness per
   sender; shell calls: activities by purpose, repeated procedures that should be one script, investigation that
   belonged to a worker, polling, wasteful output; sends and spawns: repeated boilerplate, relays between agents,
   the recurring cycle, whether the session noticed its own context).
5. Report: the shape in numbers, the causes ranked by share of input tokens, and one fix per cause.

### Tests (`tests/session-profile.spec.mjs`)

A small fixture `tests/fixtures/session-profile/sample.jsonl` (about 20 lines: two user inputs, an agent report
and an idle notification from one sender, a task notification, assistant turns with usage where two lines share
one `message.id`, a `Bash` call and result, a `SendMessage`, an `Agent` spawn, an `api-request` line carrying a
message copy, one non-JSON line). Assert: API turn count dedupes by id; peak context; the `api-request` copy is
not sized as conversation; one idle notification and one report from the sender; trigger attribution of the turn
after each event; the extract files exist with the expected entry counts; `--list` on a temp projects directory
(override the home directory through the environment) lists the fixture.

## 3. Docs

- `README.md`: a Features bullet and a skills entry for `session-profile`; a Features bullet for the compact
  hooks stating the `ANTHILL_SUPERVISOR` switch.
- `CHANGELOG.md`: a `## Unreleased` section at the top with one bullet per addition.
- `.claude-plugin/plugin.json` and `marketplace.json`: mention both in the prose descriptions. The version is not
  changed here.
- The words the plugin's language feature replaces (`hooks/features/language-sanitization/terms.ts`) are not used
  in any new text.

## 4. Verification

- `node --test tests/` passes; `claude plugin validate .` passes.
- `node skills/session-profile/profile.mjs "C:\Users\thewa\.claude\projects\E--GameDev-Unity-battlehounds\4e48b884-f949-43f8-936e-38b7aba3e791.jsonl" --out <temp dir>`
  reports 507 API turns, peak context 533 775, cache-read sum 157 347 284, 200 inbound agent messages (103 idle
  notifications, 97 reports) and 37 `Agent` spawns.
