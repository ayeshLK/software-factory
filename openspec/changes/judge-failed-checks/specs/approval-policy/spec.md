# Spec Delta

## ADDED Requirements

### Requirement: A person can name the fault
When a run stops on a judgement, the person SHALL be able to answer with the role at fault, `code`, `test` or `both`, and an optional note. The task SHALL then carry on from its uncommitted work and protected tests, with its retries renewed and the note given to the role named. The stop message SHALL show the commands.

#### Scenario: Answer names the coder
- **WHEN** the person answers `code` with a note
- **THEN** the coder continues on the same work with the note, and no other step is repeated

#### Scenario: Answer names the tester
- **WHEN** the person answers `test`
- **THEN** the tester is asked in its private copy, without needing a spec reference or an unused round, and any line it changes is listed like any other

#### Scenario: Plain approval
- **WHEN** the person approves without naming a fault
- **THEN** the task starts again from its last commit, as today

#### Scenario: Work changed while waiting
- **WHEN** the worktree no longer matches what the run stopped with
- **THEN** the answer is refused and the run stays waiting

### Requirement: A changed assertion is shown and raises risk
When a run ships tests whose earlier accepted lines were changed or removed after a judgement, the pull request SHALL list, per task, the test file, the part of the spec and the lines removed and added, and the effective risk SHALL be at least medium. The factory SHALL compute the lines from the files.

#### Scenario: Assertion changed
- **WHEN** the tester changed an accepted line on a judged test fault
- **THEN** the pull request shows the old and new lines and its risk is at least medium

#### Scenario: Only added lines
- **WHEN** the revision removed and changed nothing
- **THEN** nothing is listed and the risk is not raised for it

### Requirement: Judgements and answers are recorded
The trace SHALL record each judgement's answer, each blind check's result and each fault a person names, as metadata only, and `report --all` SHALL count them, including how often a person's answer differed from the judge's.

#### Scenario: Counting disagreement
- **WHEN** a person answers `code` on a stop where the judge had said `test`
- **THEN** the report counts one judgement the person overruled
