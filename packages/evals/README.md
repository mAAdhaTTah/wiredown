# @wiredown/evals

Manual evals of the whole workflow: does an agent that has the wiredown skill
and CLI write good screens and flows, and fix what the CLI reports without
wasted steps? They are never part of `pnpm test` or CI, and they cost money
(or subscription usage) each time they run.

## What a case is

A case puts an agent in a **scenario**: one part of the workflow, as a small
made-up project. The agent is `claude -p` in a temporary git repository that
holds the scenario's files, with the built `wiredown` first on PATH and the
skill installed by `wiredown skill`. It gets the scenario's task as its only
prompt, and a shell, the file tools and the Skill tool. Only the project's
own settings and skills load: no user settings, plugins, hooks or MCP
servers.

| Scenario              | The part of the workflow                             | Starts from                                    |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| `screens-from-brief`  | write screens, check them, look at the render        | a brief                                        |
| `flow-from-screens`   | build a flow with the flow commands, lint and render | clean screens and a brief of the steps         |
| `fix-check-errors`    | read `check`'s findings and fix the file             | a screens file with seeded errors and warnings |
| `fix-flow-lint`       | read `flow lint`'s findings and repair the drawing   | a flow made stale by a changed screens file    |
| `revise-after-review` | change a screen and an existing flow after a review  | a clean flow and a reviewer's comment          |

Scenarios are written for the eval, each for the part it tests, and none
reuses the skill's own example. They are in
[`src/scenarios.ts`](src/scenarios.ts); a scenario's files are in
`fixtures/<id>/workspace`, and the steps in `start` (flow commands, a folder
copied over) make the rest of its starting state, so drawings are built by
the CLI under test and not kept in the repository.

## What is scored

Every judge scores 0 to 1, and a case passes when each scores at least 0.8.

- **LintClean**: `wiredown lint` exits 0 on the project at the end.
- **ScreensPresent**: `screens.md` holds every block id the scenario needs.
- **FlowsSound**: each flow the scenario needs exists, embeds its screens,
  renders to PNG, and still has the nodes (and anything hand-drawn) it
  started with: a flow made again from nothing fails.
- **Efficiency**: 1 when the agent's tool calls are within the scenario's
  `budget`, and budget / calls beyond it. Its metadata has the count, the
  failed calls and the wall time.
- **Rubric**: a model reads the task, the commands the agent ran (with the
  output of the failed ones), its reply, the diff of the text files, each
  flow's structure, lint's findings, and the **rendered PNGs** (the flows
  before and after, and every screen), then passes or fails each of the
  scenario's criteria. The score is the share passed. The judge is
  `claude -p` with only the Read tool, since vitest-evals' own judge
  harnesses need an API key.

A case also fails when the session did not have the wiredown skill loaded.

The budgets were set above what `sonnet` took in a first run (see Results).
They measure that model on these tasks; a budget is not a property of the
task.

### Is the judge right?

`evals/judge.eval.ts` grades prepared solutions instead of an agent's work. A
scenario may have a `reference` (the commands of a good solution) and a
`degraded` one that lints clean but is poor: the import flow as a row of
unlabelled arrows with no decision, the stale flow deleted and made again
without its labels, highlights and notes. The judge must pass the first and
fail the second. It costs one judge call per solution and runs no agent.

Review the saved PNGs yourself before trusting a change in scores: the
rubric's calibration covers two scenarios, with solutions far apart.

## Running it

```sh
pnpm build                      # the agent runs the built CLI
pnpm eval                       # from the repository root: both suites
pnpm eval workflow              # the agent cases only
pnpm eval judge                 # the judge calibration only
pnpm eval workflow -t fix-flow  # one scenario
```

| Variable                    | Default                  | Meaning                                    |
| --------------------------- | ------------------------ | ------------------------------------------ |
| `WIREDOWN_EVAL_MODEL`       | `sonnet`                 | the agent's `--model` (alias or full name) |
| `WIREDOWN_EVAL_JUDGE_MODEL` | `sonnet`                 | the judge's `--model`                      |
| `WIREDOWN_EVAL_RUNS`        | `1`                      | runs per scenario                          |
| `WIREDOWN_EVAL_CONCURRENCY` | `2`                      | cases in flight at once                    |
| `WIREDOWN_EVAL_TIMEOUT_MS`  | `900000`                 | per `claude -p` session                    |
| `WIREDOWN_EVAL_RESULTS`     | `packages/evals/results` | where run directories go                   |

Sessions go through the headless Claude Code CLI, so they run on the
logged-in subscription with no API key:

```sh
claude -p --model <model> --output-format stream-json --verbose \
  --tools Bash,Read,Write,Edit,Glob,Grep,Skill --allowedTools <the same> \
  --strict-mcp-config --setting-sources project --no-session-persistence
```

with the task on stdin. Variables that tie a process to a parent Claude Code
session are removed, so the evals also run from inside a Claude Code
session; the login (`CLAUDE_CONFIG_DIR`) is kept. Before the cases, one
trivial call checks that `claude -p` works and fails the run with claude's
own message if it does not.

The agent's shell is not confined to its project folder. The tasks give it
no reason to leave it, but run the evals where that is acceptable.

## Results

Each run writes `results/<timestamp>/` (ignored by git):

- `results.json`: Vitest's JSON report with every case's scores and their
  reasons, commands, checks, diff and usage. Browse it with
  `pnpm --filter @wiredown/evals exec vitest-evals serve results/<timestamp>/results.json`.
- `<scenario>-<run>/`: the case's final `screens.md` and flows, `changes.diff`,
  the flow PNGs (`before/` holds the flows as the case started), and
  `screens/<id>.png`.

### A first run

Three runs per scenario on `sonnet`, judged by `sonnet`, on 2026-12-28 (this
package's first version): 12 of 15 cases passed. LintClean, ScreensPresent,
FlowsSound and Efficiency were 1.00 in every case; the three failures were
all the Rubric.

| Scenario              | Passed | Tool calls | Agent cost a case | What the Rubric failed                                      |
| --------------------- | ------ | ---------- | ----------------- | ----------------------------------------------------------- |
| `screens-from-brief`  | 3 of 3 | 7          | $0.11             |                                                             |
| `flow-from-screens`   | 1 of 3 | 6 to 7     | $0.08             | two arrows left without labels; a diagonal arrow back       |
| `fix-check-errors`    | 2 of 3 | 4 to 6     | $0.06 to $0.08    | a field rewritten so that its label reads "Reason \| input" |
| `fix-flow-lint`       | 3 of 3 | 8 to 9     | $0.08 to $0.09    | (0.80 once: an arrow ending on a frame's title)             |
| `revise-after-review` | 3 of 3 | 15 to 18   | $0.18 to $0.19    | (0.80 once: the declined-card alert drawn as an info alert) |

The 15 agent sessions cost $1.56 as `claude -p` reports it and took two and
a half minutes at five cases at once. The judge's sessions are not in that
figure: their cost is not recorded. The judge calibration passed 4 of 4.

Three runs per scenario is still few: read the table as what the eval can
show, not as the workflow's pass rate.

## Limitations

- N is small: five scenarios, one run each by default. A pass or a fail of
  one case is an anecdote; use `WIREDOWN_EVAL_RUNS` before concluding.
- The scenarios are small and made up. They say how the parts of the
  workflow go, not how a large real PRD goes.
- One agent (Claude Code) and one model family.
- The rubric judge is a model of the same family as the agent, calibrated on
  two scenarios only.
- Efficiency counts tool calls, so it rewards skipping the render-and-look
  step the skill asks for; the rubric's readability criterion is what
  catches a drawing nobody looked at.

## Unit tests

`tests/` runs in `pnpm test` and calls no model: the `claude -p` runner
against a stand-in executable, the judges on made-up cases, and every
scenario's starting state and prepared solutions through the built CLI
(build first).
