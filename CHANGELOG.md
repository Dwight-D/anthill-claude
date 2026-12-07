# Changelog

## Unreleased

- supervisor compact hooks: a `PreCompact` hook adds instructions to the compaction (what a supervisor's summary keeps and drops) and a `SessionStart` hook with matcher `compact` puts `.anthill/supervisor/agenda.md`, the files listed in `.anthill/supervisor/compact-include` and the newest report file names back into the fresh context, capped at 9000 characters. Both run `hooks/scripts/supervisor-compact.mjs` and do something only when `ANTHILL_SUPERVISOR=1`; every other session gets no output.
- `session-profile` skill: `skills/session-profile/profile.mjs` reads a session transcript and prints where its context and turns went (context growth, turns by trigger, inbound agent messages, tool use, outbound messages, largest blocks); `--out` writes extract files for cheap summarizer agents; `--list` shows a project's newest transcripts. The skill carries the procedure and the question sets for the summarizers.

## 0.14.0

- task-loop (ANT-40): every line of an item's `## Acceptance` gets one acceptance entry, in order, with status `passed`, `failed` or `pending` (the `CHECK` shape changes: `passed` boolean becomes `status`, plus `line`, `owner`, `reason`, `cases`). Lines tagged `[controller]` or `[user]`, and untagged lines no role can check, are recorded `pending`: they never enter the fix loop or classify, and the run delivers with the evidence line counting passed and pending entries by owner and the untagged pending line numbers. Delivery blocks when the entries do not cover every line of the start state's `acceptanceLines` (needs a CLI with ANT-53; an older CLI skips the coverage check).

- task-loop (ANT-52): an implementer `partial` return with empty `remaining` and non-empty `brokenTests` makes one continuation (prompt `WAVES: none`, counted against the 2) that writes api.md and returns done, so the run reaches write-tests instead of blocking `incomplete: no remaining waves named`; empty `remaining` with empty `brokenTests` still blocks. The implementer contract states the rule: every wave implemented and the gate failing only on `brokenTests` files is `done`; `partial` is for unfinished waves only.

## 0.13.0

- task-loop (ANT-49): a launch without a `placement` argument runs preflight with `--placement current`, so a run that reaches implement gets the checked-out branch as `start.placement.branch` and a non-empty expected branch. Research and spec runs still pass no placement flag.
- now-pane (ANT-47): a NEEDS REVIEW (n) section lists every item waiting for a person, one row per item with key, status, claimant, age, the review reason (`validation`, `research-review`, `spec-review`, `escalated`, `blocked`) and the file to review. It reads `anthill backlog list --review --json`. Items in the review list leave ACTIVE and VALIDATION, and blocked items get rows instead of the bare `BLOCKED (n)` count. Needs a CLI that carries `list --review` (ANT-46; released after 0.5.0); with an older CLI the command fails and ACTIVE, VALIDATION and `BLOCKED (n)` render as before.
- task-loop (ANT-44): the route is read from the item. The script takes the item state from the CLI's start state (`anthill backlog work <KEY> --start --json`, F-IP-C31), passed as the launch argument `state` or fetched by a new `preflight` role (haiku, `{ exitCode, stdout }`, parsed with `JSON.parse`); a failed preflight, an unclaimed item, a work-directory problem, missing bindings and a placement problem block as specified in F-IP-P04. The stage order is preflight, explore, plan, research, spec, implement, write-tests, run-tests. The plan stage runs the lead only when `research`, `spec` or `test` is undecided or the item has no `## Acceptance`; it writes the missing fields with `anthill backlog plan` (fill-only), may write the brief spec in the same call, and the return value carries `plan: { research, spec, test, decidedByRun }`. Research the lead decides on is reviewed (`gates.research` `escalate`) unless the launch names its own research gate. `specDepth` and `research` are no longer launch arguments (`bad args`); presets are shorthand for `until` and `gates`. A stored test report with `Result: error` reruns the tests; the implementer starts from `git log --grep` of the item key; the test-runner copies the `Tests` sections of `tests.md` into `evidence.md`. The lead contract drops claim, slot copy, placement and recipe checks. Needs a CLI with schema 5 (`work --start`, `plan`). Tests: `tests/task-loop.spec.mjs` is rewritten separately.

## 0.12.0

- session hook: after `anthill backlog new` without `--reporter`, the PostToolUse hook runs `anthill backlog reporter <key>` for each key the command printed, so the item records who filed it: `worker` for a subagent or in-process teammate, the session's marked role (`anthill session role supervisor`) or `user` for the main loop. The hook sets `ANTHILL_TIER` (`subagent` when the payload has an `agent_id`, else `main`) and `CLAUDE_CODE_SESSION_ID` on every CLI command it runs. Needs an `anthill` CLI with `backlog reporter`; an older CLI logs one line to `~/.claude/anthill-session-hook.log` and nothing else changes.
- session hook: `anthill session link` is called without `--role`; the CLI resolves the role from `ANTHILL_TIER`. The role no longer derives from `CLAUDE_CODE_CHILD_SESSION`, which is set in every hook command and labelled every main-session record `worker`.

## 0.11.0

- task-loop (ANT-38): worktree placement. `placement: { mode: 'worktree', name, path }` (absolute `path`, no `'`) is a third mode; a bad shape blocks as bad args with no agent. The plan verifies that `path` is a linked worktree on branch `name`, resolves the installation root and the main checkout (plan returns `root` and `repo`), and blocks with `placement mismatch: …` otherwise. Every later prompt carries `PLACEMENT` (all modes) and, in worktree mode, `ROOT`, `REPO`, `CHECKOUT` and `BRANCH`, names the work directory as an absolute path under `ROOT` and writes `anthill --root '<ROOT>' …`; roles run code commands inside `CHECKOUT` and confirm the branch with `git -C '<CHECKOUT>' branch --show-current`. A `Path-bound:` entry in bindings on the build gate, test compile gate or a needed recipe blocks worktree placement at plan. Runs with `until` research or spec ignore placement. The loop never creates or removes a worktree; the return value reports `placement: { mode, branch, path }`.
- task-loop (ANT-29): the implementer build gate is enforced. The implementer return gains `brokenTests` and a `partial` status with `remaining` wave ids. A gate exit != 0 with empty `brokenTests` blocks naming the gate; non-empty `brokenTests` routes to the test-writer (first pass and fix rounds), whose contract allows compile repair in exactly those files and no assertion change. A `partial` return starts a fresh implementer for `remaining` (at most 2 continuations), then blocks `incomplete: <waves>` with the api slot empty. A full spec is a core (Goal, Design, Waves index, Acceptance, How to verify) plus one section per wave, read selectively; a brief spec stays 10 to 30 lines.
- task-loop (ANT-37): delivery is a controller command. The script validates the return (acceptance checks all passed, build gate exit 0 or Result pass), then emits `stage <KEY> deliver` and `deliver <KEY> --evidence … --evidence-file …` in `controllerCommands` with outcome `delivered`; a failing check returns `blocked` with no deliver command. The implementer and test-runner write `evidence.md` and never deliver; the `deliver-only` mode, the `DELIVER: yes|no` prompts and the `delivery` return field are removed (`EVIDENCE: yes|no` and `MODE: from-report` replace them).
- task-loop (ANT-36): runner evidence is per-return. `acceptanceChecks` is required on the test-runner return, and every runner return replaces `out.evidence.acceptance` (and `tests`), so no check from an earlier fix round survives.
- task-loop (ANT-28): every role reads `instructions.md` when filled; the classifier honours a controller routing there for a listed test (evidence rules and `environment` win) and the Arrange rule makes a test whose own setup prevents the behaviour a `test-bug`. The implementer may return `misrouted` in a fix round when the fix is a test edit: the reroute counts as a fix round and goes to the test-writer; elsewhere it blocks. A test-runner `Result: error` blocks as environment without a classify call.
- task-loop (ANT-35): placement is a controller-prepared launch argument `placement` (`{mode:'current'}` default, or `{mode:'branch', name}`; unknown mode, missing name and `worktree` block as bad args). Plan resolves the expected branch (`placement mismatch` blocks when the checkout is elsewhere) and passes it to the implementer, test-writer and test-runner as `EXPECTED BRANCH`; those roles verify it before committing/running and never create, check out or switch a branch. The base-branch record and switch-back rule is removed; the return value reports `placement`.

## 0.10.0

- agents: the task loop's types are renamed `loop-thinker`, `loop-coder`, `loop-researcher`, `loop-frontend-tester`; `explorer` and `sheets` keep their names. The workflow references the new names.
- agents: worker types `coder`, `thinker`, `researcher` for hand-written briefs (supervisor workers, ad-hoc subagents): the loop type's tools plus SendMessage, with the framework's `autonomous` skill preloaded. Their descriptions say which briefs they fit, so a spawning model picks them over `general-purpose`.
- explore: spawns `anthill-claude:explorer` (haiku, `worker-explore` preloaded) instead of the built-in `Explore` agent.

## 0.9.1

- task-loop: the role contracts carry no rule about which tool writes files. Encoding is guarded at commit time: `.githooks/pre-commit` rejects staged text that is not valid UTF-8 or that adds a U+FFFD replacement character, and `.gitattributes` normalises line endings to LF. Enable the hook once per clone: `git config core.hooksPath .githooks`.

## 0.9.0

- task-loop: `models` and `efforts` launch arguments override the role table per run, e.g. `models: { 'spec-writer': 'sonnet' }`; the return value reports the models used.
- task-loop: `delivery` is a required field of the implementer and test-runner returns, so a run that delivered is never reported as blocked.
- task-loop: the implementer and test-writer contracts state that file content changes only through Edit/Write (no shell-written content, existing encoding and line endings kept). The implementer creates and checks out the `task-loop-<KEY>` work branch before the first change, confirms it, never commits on `main`, and returns it as the required `branch` field (also in the run's return value); the test-writer and test-runner verify that branch is checked out.
- task-loop: the delivering agent (the implementer on the trivial path, the test-runner on the tested path) runs every evidence command or check the item's `## Acceptance` names and records each (command, exit code, last lines) in `evidence.md` under `## Acceptance checks` and in the return value as `evidence.acceptance = { by, checks }`. A failing check is a failed stage: the trivial path returns blocked with the check as reason; the tested path's report is `Result: fail` and enters the fix loop. No new stage or agent. Spec F-TL-D06.

## 0.8.0

- task-loop: `workflows/task-loop.js` carries one backlog item through plan, research, explore, spec, implement, write-tests and run-tests to delivery, one fresh role agent per stage (lead, researcher, explorer, spec-writer, reviewer, implementer, test-writer, test-runner). Presets `build`, `spec`, `research`, `full`; gates `none` / `agent` / `escalate`; a fix loop of at most 2 rounds; delivery by the last working agent; terminal writes other than delivery returned to the controller as `controllerCommands`. Launched as `anthill-claude:task-loop` with an `args` object. Needs `anthill` 0.3.0 or newer (`stage`, `attach`, `work`). Spec `docs/specs/spec-task-loop.md`.
- agents: `thinker`, `coder`, `researcher`, `frontend-tester` and `sheets` tool-profile types; `explorer` reduced to the type frame (its contract is in the workflow).
- now-pane: a row shows `<status> · <stage>` when the item carries a task-loop stage.

## 0.7.0

- task-loop (wave 1 probe): `workflows/task-loop.js` v0 resolves `args` and runs one `anthill-claude:explorer` agent that writes `.anthill/backlog/work/<KEY>/context.md`, returning `{outcome: 'review', stage: 'explore', probe}`; `agents/explorer.md` (haiku, `worker-explore` preloaded); `worker-explore` accepts a `REPORT TO <path>` line naming the one file the explorer may write. Spec `docs/specs/spec-task-loop.md` §8.
- spark-nodes: qualified Spark keys for local workspaces (`¤sp:PAY-12`; prefix any case, stored uppercase). Nodes are identified by the `ref` string from `spark query` (fields now `key,scope,ref,…`), falling back to the integer `key` when `ref` is absent (older Spark); a batch whose `scope` and `ref` disagree is rejected. Every `spark` call runs with the session's cwd; lookups are batched per scope; a failing workspace batch (ambiguous project key, Spark without `local-workspaces`) is negatively cached and does not count toward turning the feature off. State keys (`spark-nodes`, `spark-open`, …) are ref strings; `SparkNode.key` is a string. Spec `docs/specs/spec-spark-nodes.md` §11. Failure handling is per scope (F-SPK-L08): three failures switch off only that scope; an absent global DB (Spark E04) switches off only global mentions, so workspace chips keep working; a workspace answering with unparseable output is backed off for 5 minutes instead of being re-spawned on every scan.
- spark-nodes: transcript scans read `$.session.messages()` with no range argument and cut the window (last 200 / after the last seen uuid / last 50) client-side; the engine rejects ranged reads, which left every chip undrawn. A message list without uuids falls back to the last 50.

## 0.6.0

- skills: the plugin installs `explore` (delegates codebase discovery to a haiku explorer subagent and works from its fact summary) and `worker-explore` (the explorer-side report contract). Files live in `skills/`, which Claude Code loads from the plugin root.

## 0.5.0

- spark-nodes: chips under assistant replies and composer prompts for Spark nodes mentioned as `¤sp:n` / `¤spark:n` (`¤` is U+00A4; outside code; the bare `[n]` form is no longer detected); pressing a chip opens a box with the node's title, type and summary; "Show content" fetches the full content on demand. Data from `spark query --json --all --fields …` (batched, non-mutating; never `spark show`). Inert when `spark` is not on PATH. Needs `spark` with `query-fields`; "Show content" needs `node-content` (spark spec-json-output.md F-JSON-R07).
- now-pane: key mentions also accept the namespaced form `¤ah:ANT-74` / `¤anthill:ANT-74` (and `/ant ¤ah:ANT-74`); a bare key right after another program's namespace (`¤jira:ANT-74`) is excluded. Shared registry in `hooks/mentions.ts`; spec `docs/specs/spec-mentions.md`.
- theme: `hooks/theme.ts`, one map from semantic roles to theme keys; the Spark chips use it. The Now pane's hardcoded colors are not migrated yet (follow-up).

## 0.4.2

- now-pane: the installation is discovered on demand from the session's cwd when `session.start` did not find it (cleared or resumed sessions, module reloads), instead of staying "no anthill installation in this session" for the whole session.

## 0.4.1

- now-pane: the key-chip hover card opens above the chip row as an absolutely positioned box, so a reveal no longer pushes the neighbouring chips aside or scrolls the transcript; each card lights only for its own chip in its own message.
- now-pane: keyboard hotkeys — `1`–`9` open pane rows; `b`/`c`/`o`/`t` press back / copy key / open file / transcript in the detail view; `/ant help` lists every key.

## 0.4.0

- now-pane: a docked `Anthill · <PREFIX>` pane listing the installation's active and validation backlog items (`anthill backlog list --active --json`, `list --json`, `session list --json`), refreshed on session start, after each turn and after each backlog verb; a detail view per item (`show --json`) with `copy key`, `open file`, `transcript` and `back`; key chips with a hover card under assistant replies and composer prompts that mention `<PREFIX>-N`; a status-line count; the `/ant` command (`/ant` toggles, `/ant 74` opens an item). Inert outside an installation. Needs `anthill` 0.2.0 (item keys).
- `$.state` contract in `types/index.d.ts` (`plugin.json` `types`).
- parse-anthill-command: `REFRESH_VERBS` and `refreshVerb()` for the pane's refresh trigger; `VERBS` and session linking unchanged.
- timestamps, session-correlation: the hooks are registered with one-of matchers (`{ component: [...] }`, `{ tool: [...] }`) instead of a loop, so `tsc -p .` type-checks the repo; behavior unchanged.
- Tests: `claude plugin test .` runs `tests/now-pane.test.tsx` beside the Node specs.

## 0.3.0

- session-correlation: `anthill backlog claim|deliver|close|block|release` commands are linked to the Claude Code session, subagent and transcript in the anthill sessions ledger via `anthill session link` (classic PostToolUse hook plus a mod `tool.call` handler). Needs an `anthill` CLI with the `session` commands.

## 0.2.0

- language-sanitization: rewrites wording that trips model safeguards in prompts, Agent briefs and SendMessage messages, with a toast.

## 0.1.0

- timestamps: `HH:MM:SS` above each user message and assistant reply.
