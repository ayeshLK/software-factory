## MODIFIED Requirements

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

