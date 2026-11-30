# Item plan — Specification

**Feature:** `item-plan`
**Repos:** `anthill-cli` (plan fields, `plan` verb, `work --start`, schema 5), `anthill-claude` (task-loop workflow, lead contract), `anthill-fw` (`delegate` and `triage` skills, templates)
**Status:** Specified 2026-11-30. Not implemented.
**Companion spec:** `anthill-claude/docs/specs/spec-task-loop.md` (the task loop: work directory, slots, roles, gates, fix loop, delivery). This spec defines how a run decides its route; everything else about the loop is in the companion.

A backlog item carries its own **plan**: three frontmatter fields that say
whether the item needs research, how its spec is produced, and how it is
tested, plus a `## Plan` body section holding the reasoning. The task loop
reads the plan from the item. A field that holds a value is a decision the
loop obeys; an empty field is a decision nobody has made yet, and the loop's
lead makes it, writes it to the item, and the loop then obeys it.

One rule covers every way an item reaches the loop:

| Who planned | Plan fields at launch | Plan stage |
|---|---|---|
| The supervisor, in an interactive session | all filled | does not run |
| Triage, from the item's text | some filled | fills the rest |
| Nobody (a key-only launch on a bare item) | all empty | fills all of them |
| An earlier run of the loop | all filled | does not run |

Normative words: **must** / **must not** are requirements; **may** is
permission. Requirements carry IDs (`F-IP-…`); tests, commits and changelogs
cite them.

---

## 1. Vocabulary and invariants

### 1.1 Vocabulary

| Term | Meaning |
|---|---|
| **plan field** | One of the item frontmatter fields `research`, `spec`, `test` (§2.1). |
| **decided** | A plan field that holds a value. |
| **undecided** | A plan field that is empty (absent from the frontmatter). |
| **resolved** | A route question the loop can answer without judgement: its plan field is decided, or the slot it governs is filled (§4.3). |
| **plan section** | The item body's `## Plan` section: dated entries of planning prose (§2.2). |
| **planner** | Whoever decides a plan field: triage, the controller, the user, or the loop's lead at the plan stage. |
| **preflight** | The mechanical start of a run: `anthill backlog work <KEY> --start --json` (§3.3). It claims the item, reads state and verifies placement. No judgement. |
| **start state** | The JSON object preflight prints. It is the loop script's only source of item state. |
| **plan stage** | The loop stage in which the lead decides the undecided plan fields (§4.4). It runs after `explore` and only when something is unresolved. |
| **test mode** | The kind of test an item calls for: `none`, `build`, `manual`, `unit`, `http`, `unity-play`, `ui-flow`. The last four are **tested** modes. |

### 1.2 Invariants

- **F-IP-I01 The plan is on the item.** Route decisions are read from the
  item's frontmatter. No launch argument carries a route decision and none
  overrides a plan field.
- **F-IP-I02 Decided means obeyed.** The loop never changes a decided plan
  field. The lead writes only undecided fields; the CLI enforces it
  (F-IP-C12).
- **F-IP-I03 Undecided means the lead decides, once.** The lead's decision is
  written to the item before the run acts on it, so a later run in any
  session reads it as decided.
- **F-IP-I04 Preflight carries no judgement and the plan stage runs no
  mechanics.** Claiming, state reading, placement verification and bindings
  lookup are the CLI's. The lead reads and decides.
- **F-IP-I05 Item state reaches the script as CLI JSON.** The script never
  takes slot state, plan fields or placement facts from an agent's prose.
- **F-IP-I06 Testing follows the item.** The path (trivial or tested) follows
  from the `test` field alone. When `verify` names a test, the lead's `test`
  includes a tested mode for it.
- **F-IP-I07 Provenance is in the Log.** Every write to a plan field, to the
  plan section or to a drafted `## Acceptance` appends a Log line naming the
  actor.

---

## 2. The plan on the item

### 2.1 Plan fields

| Key | Values | Set by | Meaning |
|---|---|---|---|
| `research` | `none` \| `needed` \| a path | `plan` verb; `attach` (path) | `none`: the item has no open question. `needed`: the loop runs the research stage. A path: research already exists at that file. |
| `spec` | `brief` \| `full` \| a path | `plan` verb; `attach` (path) | `brief`: the lead writes a 10–30 line spec. `full`: the spec-writer writes a full spec. A path: the spec already exists at that file. |
| `test` | list of test modes | `plan` verb | How the change is tested. Any tested mode puts the item on the tested path; otherwise the trivial path. |

- **F-IP-F01** The three keys are optional. An absent key is undecided.
- **F-IP-F02** `research` and `spec` hold either a keyword from the table or
  a path. A path is relative to the installation root, uses forward slashes
  and names an existing regular file inside the root. The keywords are
  reserved: a value equal to a keyword is never a path.
- **F-IP-F03** `test` is a YAML sequence of distinct test modes, serialised
  in flow style (`test: [unit, http]`). `none` appears only alone.
- **F-IP-F04** `verify` remains the item's free-text statement of how done is
  checked. `test` is the classification of that statement into modes.
- **F-IP-F05** In the `Item` struct the keys follow `verify`, in the order
  `research`, `spec`, `test`.

### 2.2 The plan section

`## Plan` sits between `## Triage` and `## Evidence`. The CLI appends
entries; it never rewrites one. An entry is a header line
`**<RFC3339 UTC>** — <actor>` followed by the planner's text:

```
## Plan
**2026-11-30T14:02:11Z** — task-loop:ANT-51
Approach: add the flag to `work`, reuse `ResolveWork` for the JSON.
Look at: internal/backlog/work.go, internal/cli/backlog_work.go.
Validation: unit (go test ./...); acceptance line 2 needs an e2e case in test/.
Open questions: none.
```

- **F-IP-F10** The text has the four labelled lines `Approach:`, `Look at:`,
  `Validation:`, `Open questions:`. Each may continue over following lines.
  An entry is at most 20 lines.
- **F-IP-F11** `Open questions:` lists the questions the research stage
  answers when `research` is `needed`; otherwise `none`.
- **F-IP-F12** `Validation:` says which test modes apply and why, and names
  any acceptance line that needs a specific kind of check.

### 2.3 What the item holds after a run

| Question | Where on the item |
|---|---|
| What must be true | `## Acceptance` |
| How it was planned, and by whom | `research`, `spec`, `test`; `## Plan`; `## Log` |
| What was run, and the result | `## Evidence`: build gate, compile gate, test results, acceptance checks, commits |
| Which tests cover which acceptance line | `## Evidence` → `Tests` (§4.6) |

To re-verify a delivered item: check out the commits listed in `## Evidence`
and run the commands listed there.

---

## 3. CLI (`anthill-cli`)

### 3.1 `anthill backlog plan`

```
anthill backlog plan <id> [--research none|needed] [--spec brief|full]
                          [--test <mode>[,<mode>…]]
                          [--plan-file <path>] [--acceptance-file <path>]
                          [--clear research|spec|test]…
                          [--force] [--by h] [--json]
```

- **F-IP-C10** At least one of the field flags, `--plan-file`,
  `--acceptance-file` or `--clear` is required (exit 3 otherwise). The verb
  succeeds from any status and whoever holds the claim.
- **F-IP-C11** `--research`, `--spec` and `--test` accept only the keywords
  and modes of §2.1 (exit 3 naming the legal values). Paths are written only
  by `attach` (§3.2).
- **F-IP-C12 Fill-only.** A field flag whose field already holds a different
  value is refused with exit 5, naming the field and its current value, and
  nothing is written (the call is atomic across all its flags). The same
  value is a no-op. `--force` overwrites. The lead never passes `--force` or
  `--clear`.
- **F-IP-C13** `--clear <field>` (repeatable) empties the field.
- **F-IP-C14** `--plan-file <path>` appends the file's trimmed content as one
  entry to `## Plan` (§2.2). An empty file is exit 3.
- **F-IP-C15** `--acceptance-file <path>` writes the file's trimmed content
  as the body of `## Acceptance` only when that section is empty; a
  non-empty section is exit 5 and `--force` does not change that.
- **F-IP-C16** One Log line per call lists what changed:
  `plan research=none spec=brief test=unit,http by <actor>`; a cleared field
  shows as `research=`; an appended entry adds `note`; a drafted acceptance
  adds `acceptance`. A call that changes nothing appends no line.
- **F-IP-C17** `--json` prints the item view, like other transitions.
- **F-IP-C18** `anthill backlog set research=…`, `spec=…` and `test=…` are
  refused with exit 3 and a message naming the `plan` verb.

### 3.2 Attachments for `spec` and `research`

- **F-IP-C20** `anthill backlog attach <id> spec|research <path>` stores the
  root-relative path in the item's `spec` / `research` field. It overwrites a
  keyword or an earlier path. `<slot>.md` already present in the work
  directory is exit 5 unless `--replace`, which moves it to `history/` first.
  Log line: `attach <slot> <path>`.
- **F-IP-C21** `attach <id> spec|research --detach` empties the field (exit 4
  when the field holds no path).
- **F-IP-C22** The `spec` and `research` slots resolve as: `<slot>.md`
  present and non-empty → `kind: file`; else the field holds a path → `kind:
  attached` when the target exists, `kind: broken` when it does not; both a
  non-empty `<slot>.md` and a path → `kind: conflict`; otherwise `kind:
  empty`.
- **F-IP-C23** The attachable slots `instructions`, `requirements` and
  `context` use pointer files in the work directory
  (`spec-task-loop.md` §2.3).
- **F-IP-C24** The loop never writes to an attached document.
- **F-IP-C25** `anthill backlog work <id> --clear spec|research` also empties
  a path held in the field, so the slot is empty afterwards and the question
  is undecided again.

### 3.3 `anthill backlog work`

```
anthill backlog work <id> [--init] [--clear <slot>]… [--json]
anthill backlog work <id> --start [--placement current|branch|worktree]
                          [--branch <name>] [--checkout <dir>] [--worktree <path>] --json
```

- **F-IP-C30** `work --json` reports, beside the fields of
  `spec-task-loop.md` §5.4, the plan and whether the item has acceptance:

```json
{
  "id": "ANT-51", "status": "in-progress", "stage": "", "claimed-by": "task-loop:ANT-51",
  "verify": "go test ./...", "dir": ".anthill/backlog/work/ANT-51", "root": "E:/proj", "exists": true,
  "slots": { "…": {} },
  "problems": [],
  "plan": { "research": "", "spec": "docs/specs/foo.md", "test": ["unit"] },
  "acceptance": true
}
```

  `plan.research` and `plan.spec` are `""` when undecided; `plan.test` is
  `[]` when undecided. `acceptance` is true when `## Acceptance` holds
  non-whitespace text.
- **F-IP-C31 `--start`** is preflight. In order it: creates the work
  directory; records the claimant it found; claims the item as
  `task-loop:<KEY>` (canonical key) unless the item is already `in-progress`
  under that handle; verifies the placement; reads the bindings; prints the
  `work --json` object with one more key, `start`. It writes no `stage`.
  `--start` requires `--json`.

```json
"start": {
  "claimed": true,
  "claimed-by-before": "supervisor:worker-cli",
  "placement": { "mode": "branch", "ok": true, "reason": "",
                 "branch": "task-loop-ANT-51", "checkout": "E:/proj/anthill-cli", "repo": "" },
  "bindings":  { "exists": true, "recipes": ["unit"],
                 "path-bound": [ { "section": "recipe:unity-play", "value": "the Editor at E:/game" } ] }
}
```

- **F-IP-C32** Exit 0 whenever the item exists and the claim is held.
  Placement and bindings problems are data in the JSON, never an exit code.
  Exit 4 when the item does not exist.
- **F-IP-C33 Placement verification.** Without `--placement` the object is
  `{ "mode": "", "ok": true, … }` with empty strings. Git runs read-only, in
  `--checkout` when given, else the process working directory.
  - `current`: `branch` = `git branch --show-current`; `ok` true.
  - `branch` (needs `--branch`): `ok` when the current branch equals the
    name; else `reason` = `placement mismatch: expected <name>, found
    <current, or (detached)>`.
  - `worktree` (needs `--branch` and `--worktree`): `ok` when
    `git -C <path> rev-parse --show-toplevel` is the same directory as the
    path, its current branch equals the name, and the first `worktree` line
    of `git -C <path> worktree list --porcelain` (returned as `repo`) is a
    different directory. Reasons: `placement mismatch: expected worktree
    <path> on <name>, found <toplevel or the git error> on <current>`;
    `placement mismatch: <path> is the main checkout, not a linked worktree`.
    `checkout` is the path.
  - Directories compare ignoring separator style, a trailing separator and
    drive-letter case. A git command that cannot run gives `ok` false and
    `reason` = `placement: <the git error>`. A missing required flag is
    exit 3.
- **F-IP-C34 Bindings.** `exists` is whether
  `.anthill/task-loop/bindings.md` exists under the root. `recipes` lists
  every tested mode that has a `### <mode>` heading under `## Test recipes`.
  `path-bound` lists every line that starts (after an optional list marker)
  with `Path-bound:`, with `section` = `build-gate` (under `## Build gate`),
  `test-compile-gate` (under `## Test compile gate`) or `recipe:<mode>`, and
  `value` = the rest of the line. A line whose value is `none` (any case) or
  an unfilled template placeholder (`<…>`) is not an entry.

### 3.4 Display, validation, schema

- **F-IP-C40** `show` prints the plan fields after `verify` when set;
  `research`, `spec`, `test` join `FieldNames`, the `Field` getter (`test`
  joined with `,`) and the item JSON view. `list --fields` accepts them.
- **F-IP-C41** `## Plan` joins the canonical section order: `Description`,
  `Acceptance`, `Triage`, `Plan`, `Evidence`, `Log`. `new` writes the heading
  in the skeleton.
- **F-IP-C42** `validate` gains `plan-value`: a `research` or `spec` keyword
  outside §2.1, a `test` entry outside the modes, a duplicate, or `none` with
  company. The `attach-target` rule covers a `spec` / `research` path whose
  target is missing; `slot-conflict` covers F-IP-C22's conflict.
- **F-IP-C43** `CurrentSchema` is `5`.

---

## 4. The task loop (`anthill-claude`)

### 4.1 Launch arguments

```js
{
  key: 'ANT-51',                  // required
  preset: 'build',                // optional: research | spec | build | full; default build
  until: 'end',                   // optional: research | spec | implement | end
  gates: { research: 'none', spec: 'none' },   // optional, each none | agent | escalate
  placement: { mode: 'branch', name: 'task-loop-ANT-51', checkout: 'E:/proj/anthill-cli' },
  models: {}, efforts: {},        // optional per-role overrides
  state: { … },                   // optional: the start state (F-IP-C31), as an object
}
```

- **F-IP-L01** A preset is shorthand for `until` and `gates`:

| Preset | `until` | Gates (research / spec) |
|---|---|---|
| `build` | `end` | `none` / `none` |
| `spec` | `spec` | `escalate` / `escalate` |
| `research` | `research` | `escalate` / `escalate` |
| `full` | `end` | `agent` / `agent` |

- **F-IP-L02** The arguments say how far the run goes, how it is supervised
  and where it commits. They carry no route decision (F-IP-I01). An unknown
  key among the route names `specDepth` and `research` is `bad args`.
- **F-IP-L03** `{ key }` alone is a complete launch.
- **F-IP-L04 Discovered research is reviewed.** When the lead decides
  `research: needed` in this run and the launch gave no `gates.research`
  value of its own (a preset's default does not count), the research gate
  of this run is `escalate`: the run ends `review` at `research-review`
  after the researcher. A launch that names `gates.research` gets that
  value.

### 4.2 Preflight in the script

- **F-IP-P01** With `args.state` the script uses it as the start state and
  runs no preflight agent.
- **F-IP-P02** Without it, the script runs one `preflight` agent (role
  `preflight`: type `loop-thinker`, model `haiku`, effort `low`). Its prompt
  is the exact command line —
  `anthill backlog work <key> --start [placement flags] --json` — and its
  schema is `{ exitCode: integer, stdout: string }`: the command's exit code
  and its standard output copied character for character. The script parses
  `stdout` with `JSON.parse`.
- **F-IP-P03** The placement flags are built from `args.placement`:
  `current` → `--placement current [--checkout <dir>]`; `branch` →
  `--placement branch --branch <name> [--checkout <dir>]`; `worktree` →
  `--placement worktree --branch <name> --worktree <path>`. A run whose
  `until` is `research` or `spec` passes no placement flag. An omitted
  placement is `current`.
- **F-IP-P04** The script validates the start state's shape (`id` string,
  `slots` with every slot key, `plan`, `acceptance`, `start.claimed`,
  `start.placement`, `start.bindings`). Rules, in order:

| Condition | Result |
|---|---|
| preflight agent died, `exitCode` ≠ 0, `stdout` not JSON, or shape invalid | `blocked`, `heldClaim: false`, reason `preflight: <what failed>`; no controller command |
| `start.claimed` false | `blocked`, `heldClaim: false`, reason `preflight: not claimed` |
| `problems` non-empty | `blocked`, reason `work directory: <first problem>` |
| `start.bindings.exists` false | `blocked`, reason `no .anthill/task-loop/bindings.md` |
| run reaches implement and `start.placement.ok` false | `blocked`, reason = `start.placement.reason` |
| run reaches implement, a `placement` argument was given and `start.placement.mode` differs from it | `blocked`, reason `placement mismatch: start state has mode <x>, launch has <y>` |

- **F-IP-P05** From the start state the script takes: the key (`id`), the
  handle `task-loop:<id>`, the recorded stage (`stage`), the slot booleans,
  the stored test-report result (`unknown` reads as `error`), the plan
  fields, the expected branch (`start.placement.branch`), and in worktree
  mode `ROOT` (`root`), `REPO` (`start.placement.repo`) and `CHECKOUT`.
  `takenOverFrom` is `start.claimed-by-before` when it names another handle.

### 4.3 Stage order and skip rules

```
preflight ─► explore? ─► plan? ─► research? ─► [research gate] ─► spec? ─► [spec gate]
  ─► implement ─► write-tests ─► run-tests ─► fix loop ─► delivery
```

A route question is **resolved** as follows:

| Question | Resolved when | Value |
|---|---|---|
| research | `plan.research` is decided, or the `research` slot is filled | filled slot or a path → nothing to run; `needed` → run research; `none` → skip |
| spec | `plan.spec` is decided, or the `spec` slot is filled | filled slot or a path → use it; `brief` → lead; `full` → spec-writer |
| test | `plan.test` is decided | the modes |

- **F-IP-S01 explore** runs when the `context` slot is empty.
- **F-IP-S02 plan** runs when any question is unresolved or `acceptance` is
  false. It runs after explore.
- **F-IP-S03** After the plan stage (or when it did not run) the script
  checks, with the test modes known:
  - a tested mode missing from `start.bindings.recipes` → `blocked`, reason
    `no test recipe for mode <m>`;
  - worktree placement and a `path-bound` entry whose section is
    `build-gate`, or (tested path) `test-compile-gate` or `recipe:<m>` for
    one of the item's tested modes → `blocked`, reason `worktree placement:
    <section> is path-bound: <value>`.
- **F-IP-S04 research** runs when research resolves to `needed` and the
  `research` slot is empty. When `until` is `research` and research resolves
  to `none`, the run ends `blocked` with reason `until research: the item's
  plan says research none`.
- **F-IP-S05 spec** runs as its own call when the `spec` slot is empty after
  the plan stage: `full` → spec-writer; `brief` → lead.
- **F-IP-S06** The research and spec gates, implement, write-tests,
  run-tests, the fix loop and delivery are as in `spec-task-loop.md` §3.4 and
  §3.6–§3.9. The path is tested when any mode in `test` is tested.
- **F-IP-S07** The run's return value carries
  `plan: { research, spec, test, decidedByRun: [<fields the lead wrote>] }`.

### 4.3a Resuming

A run resumes from the start state alone. Nobody has to have observed how
the earlier run ended, and no slot has to be cleared.

- **F-IP-R01 A stage writes its slot file last.** A stage that died left its
  slot empty, so the next run starts at that stage.
- **F-IP-R02 A stored test report is read by its result:**

| `test-report` slot | Next run |
|---|---|
| empty | run-tests |
| `Result: pass` | delivery from the report |
| `Result: fail` | classify the failure, then the fix loop |
| `Result: error`, or no parseable result | run-tests: the earlier run could not execute, so the report says nothing about the code |

- **F-IP-R03 The implementer starts from git.** Before its first change the
  implementer runs `git log --oneline --grep '^<KEY>:'` on the expected
  branch and treats the listed commits as work already done: it reads what
  they changed and implements only what the spec still lacks.
- **F-IP-R04** `anthill backlog work <KEY> --clear <slot>` is for redoing a
  stage that completed. It is never needed to resume.
- **F-IP-R05** A run that ended without the controller seeing its result
  leaves the item `in-progress` with its `stage` and the claim
  `task-loop:<KEY>`. Any later launch on the item resumes it; `--start`
  keeps the claim.

### 4.4 The plan stage contract (lead)

The lead runs on `loop-thinker`, model `sonnet`, effort `medium`. Its prompt
names the undecided fields, whether acceptance is missing, `until`, and
whether the brief spec is part of this call. It runs no git command and no
`anthill` verb beyond `stage`, `show`, `work` and `plan`.

1. `anthill backlog stage <KEY> plan --by task-loop:<KEY>`.
2. Read the item (`anthill backlog show <KEY>`), the slot paths from
   `anthill backlog work <KEY> --json`, `context.md`, `instructions.md` and
   `requirements.md` when filled, and `.anthill/task-loop/bindings.md`.
3. **Actionable?** When the description does not say what to change, return
   `blocked` with reason `not actionable: <what is missing>` and write
   nothing.
4. Decide each undecided field named in the prompt, and only those:
   - `research`: `needed` when a question that decides the design has no
     answer in the item, the slots or the code, and evidence can settle it.
     Signs: the item names alternatives without choosing; `context.md` shows
     no precedent for the change, or two viable approaches that touch
     different parts of the code; the item assumes something the code
     contradicts; the change depends on a library, API or protocol whose
     behaviour is not in the repo. Otherwise `none`. The questions go under
     `Open questions:` in the plan entry.
   - A question only the user can decide (what the product should do) is
     not research: return `escalate` with the escalation body and write
     nothing.
   - `spec`: `full` when research is `needed` or present, or
     `requirements.md` is filled, or the change adds or alters a public
     interface or data shape, or spans more than three files or more than
     one wave; else `brief`. The design is known and small → `brief`; known
     and large → `full`; unknown → research, then `full`.
   - `test`: the modes `verify` and `## Acceptance` call for. With an empty
     `verify`: the tested mode whose recipe covers the code `context.md`
     shows under change; `build` when only a build check applies; `none` for
     prose and configuration with no build. A `verify` that names a test
     always yields a tested mode (F-IP-I06).
5. **Acceptance** (only when the prompt says it is missing): write 2–6
   observable, checkable outcomes derived from the description to
   `<work dir>/acceptance-draft.md`.
6. Write the plan entry (F-IP-F10) to `<work dir>/plan-entry.md`.
7. Persist in one command:
   `anthill backlog plan <KEY> [--research …] [--spec …] [--test …]
   --plan-file <work dir>/plan-entry.md [--acceptance-file …] --by
   task-loop:<KEY> --json`. Exit 5 (a field was decided meanwhile): read the
   item again and return the values it holds.
8. **Brief spec** (only when the prompt says so): run
   `anthill backlog stage <KEY> spec --by task-loop:<KEY>` and write
   `spec.md` at depth brief (`spec-task-loop.md` F-TL-W14).

The script asks for the brief spec in the plan call when the `spec` slot is
empty, `until` is not `research`, and research is resolved to something
other than `needed` before the call. Since the spec question may be
undecided at that point, the prompt states it conditionally: "write the
brief spec if you decide `brief` and `none`".

Return schema:

```js
{ status: 'ok' | 'blocked' | 'escalate', reason: string, escalation?: ESCALATION,
  research: string, spec: string, test: [mode],   // the item's values after the plan command
  decided: [ 'research' | 'spec' | 'test' ],       // the fields this call wrote
  wroteAcceptance: boolean, wroteBriefSpec: boolean }
```

**Must not:** edit code or tests; write any file but `plan-entry.md`,
`acceptance-draft.md` and a brief `spec.md`; pass `--force` or `--clear`;
change a decided field; run builds or tests.

### 4.5 Lead contract outside the plan stage

The lead's contract holds three tasks: the plan stage (§4.4), the separate
brief-spec call (`spec-task-loop.md` F-TL-S04), and failure classification in
the fix loop (`spec-task-loop.md` §3.7).

### 4.6 Evidence carries the test map

- **F-IP-E01** On the tested path `evidence.md` holds, after
  `## Compile gate`, a section `## Tests (test-writer, tests.md)` with the
  `Cases`, `Files` and `Recipe` sections of `tests.md` copied verbatim. The
  test-runner writes it; `deliver --evidence-file` appends it to the item's
  `## Evidence` with the rest.

### 4.7 Agent starts per run

| Situation | Agents |
|---|---|
| Plan decided, spec attached, context filled, trivial path | implementer |
| Plan decided, spec attached, tested path | explorer, implementer, test-writer, test-runner |
| Plan decided as `brief`, trivial path | explorer, lead (brief spec), implementer |
| Bare item, key-only launch, trivial path | preflight, explorer, lead (plan + brief spec), implementer |

A relaunch of an item whose plan is decided starts no lead for planning.

---

## 5. Framework (`anthill-fw`)

### 5.1 `delegate` skill

- **F-IP-D01 Preconditions.** The item exists and has a `## Description`
  that says what to change. No live worker holds it. The bindings file is
  filled.
- **F-IP-D02 Plan what the session knows.** The controller sets every plan
  field it can decide from its context with `anthill backlog plan <KEY> …`,
  writes `## Acceptance` when the session settled it, and leaves the rest
  undecided for the loop:

| Situation | Controller sets |
|---|---|
| A spec exists in the project | `anthill backlog attach <KEY> spec <path>` |
| Requirements settled, design not | `--spec full`, and `requirements.md` |
| Open questions to answer first | `--research needed`, questions in `--plan-file` |
| A small change with settled intent | `--research none --spec brief` |
| Testing decided with the user | `--test …` |

- **F-IP-D03 Start.** `anthill backlog work <KEY> --start [placement flags]
  --json`; a placement `ok: false` is fixed before launch.
- **F-IP-D04 Launch** with `{ key, state, placement, preset | until, gates }`,
  `state` being the JSON object from F-IP-D03, passed unchanged.
- **F-IP-D05 Outcome.** The return's `plan.decidedByRun` names the fields the
  lead decided; the controller reads the item's `## Plan` entry before
  closing an item whose `test` the run decided.
- **F-IP-D06 Re-planning.** To change a decision: `anthill backlog plan <KEY>
  --force …` or `--clear <field>`, clear the slots the change invalidates
  (`work --clear`), relaunch.

### 5.2 `triage` skill

- **F-IP-T01** When a plan field is evident from the item's text alone,
  triage sets it with `anthill backlog plan <KEY> …` in the same pass as the
  `triage` verb. It reads no code and runs no exploration for this. A field
  that is not evident stays undecided.
- **F-IP-T02** Evident examples: a documentation or wording fix →
  `--research none --spec brief --test none`; a `verify` that is a unit-test
  command → `--test unit`; an item whose description states unanswered
  questions, or names alternatives without choosing → `--research needed`;
  disposition `design` → `--spec full`.
- **F-IP-T03** Triage never sets `research: none` or `spec: brief` on an
  item it cannot fully judge from the text: whether the code makes the
  change harder than the text suggests is the lead's call after explore.

### 5.3 Templates and docs

- The backlog README template describes the plan fields, the `## Plan`
  section and the `plan` verb.
- The task-loop bindings template states that `### <mode>` headings under
  `## Test recipes` and `Path-bound:` lines are read by the CLI (F-IP-C34).

---

## 6. Integration

This is the one section that describes the transition from the released
state (CLI 0.5.0, plugin 0.12.0, framework `75f5ca3`).

### 6.1 `anthill-cli`

- `internal/backlog/item.go`: add `Research`, `Spec` (`string`) and `Test`
  (`[]string`, `yaml:"test,omitempty,flow"`) after `Verify`.
- `internal/backlog/enums.go`: test-mode and keyword sets; `Plan` in
  `SectionOrder` after `Triage`; the three keys stay out of `settableKeys`.
- `internal/backlog/work.go`: `WorkView` gains `Plan` and `Acceptance`;
  `resolveSlot` reads the item field for `spec` and `research` (F-IP-C22);
  `Attach` / `Detach` write the field for those two slots; new `StartWork`.
- New `internal/backlog/placement.go` (git read-only checks, F-IP-C33) and
  `bindings.go` (F-IP-C34).
- `internal/cli/backlog_work.go`: `--start` and its flags; new `plan`
  command.
- **Migration v4 → v5** (`anthill backlog migrate`, idempotent): for every
  `work/<KEY>/spec.attach` and `research.attach` whose item exists, write
  the path into the item's field and delete the pointer file; then stamp
  `schema: 5`. Items gain no field otherwise.
- `docs/BACKLOG_V2_SPEC.md`: §1.1 (three rows), §1.2 (`## Plan`), §2.2,
  §6.5 (`plan`, `attach`, `work --start`), §6.6 (`plan-value`), §9
  (v4 → v5). `CHANGELOG.md`.
- Tests (`test/`): `backlog_plan_test.go` (fill-only, `--force`, `--clear`,
  atomicity, Log line, `set` refusal, plan-file append, acceptance-file
  only-when-empty); `backlog_attach_test.go` (field storage for spec and
  research, pointer files for the others, detach); `backlog_work_test.go`
  (`plan` and `acceptance` in JSON; `--start` claim, takeover, relaunch
  no-op claim, each placement mode against temp git repos including a
  linked worktree, bindings parsing); `backlog_migrate_test.go` (v4 → v5);
  `validate_test.go` (`plan-value`).

### 6.2 `anthill-claude`

- `workflows/task-loop.js`: remove the `PLAN` schema, `planPrompt`, the
  `specDepth` and preset-research arguments and `depthFor`; add the
  `preflight` role, start-state validation (F-IP-P04), the stage order of
  §4.3, the plan-stage schema and prompt (§4.4); the lead contract loses
  its claim, slot-copy, placement and missing-recipe steps; the frame's
  first-command line drops the plan exception; the test-runner contract
  gains F-IP-E01; a stored `error` report runs the tests instead of blocking
  (F-IP-R02); the implementer contract gains F-IP-R03; the research gate
  follows F-IP-L04.
- `docs/specs/spec-task-loop.md`: §1.1 (`lead`, `preset`), §1.4, §3.1–§3.3,
  §3.5, §3.10 (schemas), §3.12, §3.13 and §4.3 are rewritten to this spec's
  flow; F-TL-I06 and F-TL-I08 point at F-IP-I05 and F-IP-I06; §2.2's
  `evidence.md` layout gains the `Tests` section; §2.3 covers the three
  pointer-file slots.
- `tests/task-loop.spec.mjs`: cases for `state` given and absent, each row
  of F-IP-P04, plan stage skipped when resolved, plan stage run when one
  field is undecided, brief spec inside the plan call, F-IP-S03 and
  F-IP-S04 blocks, `bad args` for `specDepth`, each row of F-IP-R02, and
  F-IP-L04 with and without an explicit `gates.research`.
- Requires CLI ≥ the release carrying schema 5; `CHANGELOG.md` states it.

### 6.3 `anthill-fw`

- `.claude/skills/delegate/SKILL.md`: sections 1–4 rewritten to §5.1; the
  preset table becomes the F-IP-D02 table.
- `.claude/skills/triage/SKILL.md`: add §5.2.
- Backlog README and bindings templates per §5.3; `CHANGELOG.md`.
- Consumer action: upgrade the CLI, `anthill backlog migrate`,
  `anthill sync`, update the plugin.

### 6.4 Waves

| Wave | Repo | Content | Gate |
|---|---|---|---|
| 0 | — | Probe: a `haiku` `loop-thinker` agent relays a 1.5 kB JSON stdout through `{ exitCode, stdout }` and `JSON.parse` succeeds, 5 of 5 runs. A failure changes F-IP-P02 to a field-by-field schema. | orchestrator |
| 1 | `anthill-cli` | Fields, `plan` verb, attach storage, validation, display, schema 5, migration | `go build ./... && go vet ./...`, `go test -count=1 ./...` |
| 2 | `anthill-cli` | `work --json` additions, `--start`, placement, bindings | same |
| 3 | `anthill-claude` | Script, contracts, tests, companion spec | `claude plugin validate .`, `node --test tests/`, `claude plugin test .` |
| 4 | `anthill-fw` | Skills and templates | cross-references resolve; CHANGELOG |
| 5 | parent | CLI release, template ref bump, `migrate`, `sync`, plugin release; one key-only run and one fully planned run on real items | both runs delivered |

Waves 1 and 2 are sequential (same files). Wave 3 needs wave 2's JSON
shape; wave 4 needs wave 3's argument names.

### 6.5 Out of scope

- Acceptance-line-to-check coverage (ANT-40).
- A declared vocabulary for `verify`.
- Per-repo granularity of `Path-bound:` entries.
- Frontmatter storage for `instructions`, `requirements` and `context`
  attachments.
