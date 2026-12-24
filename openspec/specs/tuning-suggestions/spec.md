# tuning-suggestions Specification

## Purpose

Help people who use the factory tune their own setup (role bindings, models and prompt files) with advisory suggestions that come from the repository's run history and always show the evidence behind them.

## Requirements

### Requirement: Suggest option on the report command
The `report` command SHALL accept a `--suggest` option. With it, the command SHALL read every run in the repository, print the aggregate report exactly as `report --all` does, and then print a section headed "Suggestions". Without `--suggest`, the `report` output SHALL be unchanged.

#### Scenario: Suggestions follow the aggregate report
- **WHEN** a user runs `report --suggest` in a repository with runs
- **THEN** the output starts with the same text `report --all` prints and is followed by a "Suggestions" section

#### Scenario: Plain report is unchanged
- **WHEN** a user runs `report --all` without `--suggest`
- **THEN** the output contains no "Suggestions" section

#### Scenario: Run id with suggest is refused
- **WHEN** a user runs `report <run> --suggest`
- **THEN** the command exits 2 and says that suggestions cover all runs

#### Scenario: Listed in help
- **WHEN** a user runs `software-factory --help`
- **THEN** the usage line for `report` includes `--suggest`

### Requirement: Low first-pass rate per role
The factory SHALL suggest a change for a role step (planner, tester, coder, reviewer) whose first-pass rate is below 50% over at least 5 units of work, with units and first pass defined as in the aggregate report. The suggestion SHALL name the role step, its rate and unit count, and propose trying another model or harness for the role or adding project context to that step's prompt file.

#### Scenario: Low coder first-pass rate
- **GIVEN** run history where the coder finished 6 tasks and only 2 were accepted on the first attempt
- **WHEN** a user runs `report --suggest`
- **THEN** a suggestion names the coder, shows 33% (2/6), and names `.software-factory/prompts/coder.md` and the coder role binding as things to change

#### Scenario: Rate at or above the threshold
- **GIVEN** run history where the coder finished 6 tasks and 3 were accepted on the first attempt
- **WHEN** a user runs `report --suggest`
- **THEN** no low first-pass suggestion is made for the coder

#### Scenario: Too few units for the role
- **GIVEN** run history where the coder finished 4 tasks and none was accepted on the first attempt
- **WHEN** a user runs `report --suggest`
- **THEN** no low first-pass suggestion is made for the coder

#### Scenario: Rate shown per binding
- **GIVEN** a low coder first-pass rate where some tasks ran on one harness and model and others on a different one
- **WHEN** a user runs `report --suggest`
- **THEN** the suggestion shows the first-pass rate and unit count for each harness and model separately

#### Scenario: Steps recorded under the old names
- **GIVEN** run history in which earlier runs recorded the test-writing step as `reviewer-verify` and the review step as `reviewer-review`
- **WHEN** a user runs `report --suggest`
- **THEN** those steps count as the tester's and the reviewer's, together with the steps recorded under the new names

### Requirement: Recurring gate failure
The factory SHALL suggest a change for any gate that failed in at least 3 distinct runs. The suggestion SHALL name the gate, the number of failures and runs, the role step responsible for passing that gate, and that role step's prompt file.

#### Scenario: Red gate failing across runs
- **GIVEN** the `red` gate failed in 3 different runs
- **WHEN** a user runs `report --suggest`
- **THEN** a suggestion names the `red` gate, the tester writing acceptance tests, and `.software-factory/prompts/tester.verify.md`

#### Scenario: Review gate failing across runs
- **GIVEN** the `review` gate failed in 3 different runs
- **WHEN** a user runs `report --suggest`
- **THEN** a suggestion names the `review` gate, the coder, and `.software-factory/prompts/coder.md`

#### Scenario: Old and new gate names count together
- **GIVEN** the test-writing step failed in two earlier runs under the gate names `reviewer-verify-step` and `privilege-reviewer-verify`, and in one later run under `tester-verify-step`
- **WHEN** a user runs `report --suggest`
- **THEN** the three failures count as one gate failing in 3 distinct runs and a suggestion names the tester

#### Scenario: Failures concentrated in too few runs
- **GIVEN** the `verification` gate failed 5 times, all within 2 runs
- **WHEN** a user runs `report --suggest`
- **THEN** no recurring gate failure suggestion is made for `verification`

### Requirement: Prompt change effect
When the role or additions prompt layer used by a role step changed between units of work, the factory SHALL compare the step's first-pass rate over the units just before and just after the change, each side having at least 3 units. If the rate moved by 20 percentage points or more, it SHALL report the step, the date of the first unit after the change, both rates and whether the rate rose or dropped.

#### Scenario: Prompt edit followed by a drop
- **GIVEN** the coder passed first time in 3 of 3 tasks with one additions layer, and then in 1 of 4 tasks after the additions layer changed
- **WHEN** a user runs `report --suggest`
- **THEN** a suggestion reports that the coder's first-pass rate dropped from 100% to 25% after the prompt change, with the date of the change

#### Scenario: Small change in rate
- **GIVEN** the coder's first-pass rate moved from 67% to 75% across a change of its additions layer, with at least 3 units on each side
- **WHEN** a user runs `report --suggest`
- **THEN** no prompt change suggestion is made for the coder

#### Scenario: Core or input layer change ignored
- **GIVEN** only the core or input prompt layer hash differs between units, and the first-pass rate moved by more than 20 points
- **WHEN** a user runs `report --suggest`
- **THEN** no prompt change suggestion is made

#### Scenario: Too few units after the change
- **GIVEN** the additions layer for the coder changed and only 2 units followed the change
- **WHEN** a user runs `report --suggest`
- **THEN** no prompt change suggestion is made for that change

### Requirement: Cheaper model hint
The factory SHALL make a low-confidence suggestion to try a cheaper model for a role step whose first-pass rate is at least 80% over at least 5 units and whose agent calls account for at least 50% of the cost reported across all runs. Agent calls that report no cost SHALL be excluded from the share, and the suggestion SHALL state how many were excluded.

#### Scenario: Expensive role that rarely fails
- **GIVEN** the reviewer-review step passed first time in 5 of 5 tasks and its calls account for 60% of the reported cost
- **WHEN** a user runs `report --suggest`
- **THEN** a suggestion marked low confidence proposes trying a cheaper model for the reviewer and shows the rate and cost share

#### Scenario: Steps without cost are counted
- **GIVEN** a cheaper model hint is made and 4 agent calls in the history reported no cost
- **WHEN** a user runs `report --suggest`
- **THEN** the suggestion states that 4 calls without cost were left out

#### Scenario: Cheap role is not flagged
- **GIVEN** a role step with a 100% first-pass rate over 5 units whose calls account for 30% of the reported cost
- **WHEN** a user runs `report --suggest`
- **THEN** no cheaper model hint is made for that role

### Requirement: Suggestions show their evidence
Every suggestion SHALL show the numbers that triggered it and the ids of the runs it is based on. A suggestion that names a configuration setting SHALL include a JSON snippet of that setting as it appears in `.software-factory/config.json`.

#### Scenario: Run ids listed
- **GIVEN** a recurring gate failure suggestion based on runs A, B and C
- **WHEN** a user runs `report --suggest`
- **THEN** the suggestion lists the ids A, B and C

#### Scenario: Binding snippet included
- **WHEN** a suggestion proposes changing a role binding
- **THEN** it includes a JSON snippet of the form `"roles": { "<role>": { "harness": ..., "model": ... } }`

### Requirement: Not enough history and no suggestions
When no rule has enough data to be evaluated, the Suggestions section SHALL say "not enough run history yet" and state the smallest amount of history a rule needs. When at least one rule could be evaluated and none triggered, it SHALL say "no suggestions".

#### Scenario: Empty repository
- **GIVEN** a repository with no runs
- **WHEN** a user runs `report --suggest`
- **THEN** the Suggestions section says "not enough run history yet" and the command exits 0

#### Scenario: Healthy history
- **GIVEN** run history with at least 5 units per role step, all first-pass rates at or above 50%, no gate failing in 3 runs, no prompt layer change, and no role taking 50% of cost at an 80% rate
- **WHEN** a user runs `report --suggest`
- **THEN** the Suggestions section says "no suggestions"

### Requirement: Suggestions are advisory and use metadata only
Suggestions SHALL be printed only. Running `report --suggest` SHALL NOT change any configuration, prompt file or run state, SHALL NOT call a model, and SHALL NOT read evidence files or harness session logs. No suggestion SHALL propose changing the approval policy or budgets.

#### Scenario: Nothing is written
- **GIVEN** a repository with run history that triggers suggestions
- **WHEN** a user runs `report --suggest`
- **THEN** the configuration file, every prompt file and every run's state and event log are byte-for-byte unchanged

#### Scenario: Evidence content stays out
- **GIVEN** a run whose evidence file contains a distinctive marker string
- **WHEN** a user runs `report --suggest`
- **THEN** the output does not contain the marker string

#### Scenario: No policy or budget suggestions
- **WHEN** a user runs `report --suggest` on any run history
- **THEN** no suggestion mentions `policy` or `budgets`
