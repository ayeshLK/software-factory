# verification-gates Specification

## Purpose

Defines the checks the factory itself runs to decide whether work is acceptable, so that no agent certifies its own output and the factory stays independent of language and test framework.

## Requirements

### Requirement: Pinned verification commands
The factory SHALL run only verification commands that were proposed in the plan and approved by a human at the plan gate, SHALL decide pass or fail from their exit status, and SHALL NOT let an agent or prompt file change them after approval.

#### Scenario: Command approved at plan gate
- **WHEN** a human approves a plan with a test command
- **THEN** the factory runs exactly that command at each verification point

#### Scenario: Agent substitutes a command
- **WHEN** an agent attempts to change the approved verification commands
- **THEN** the factory ignores the change and the run continues with the pinned commands

#### Scenario: Human overrides a command
- **WHEN** a human edits a proposed command before approving
- **THEN** the edited command is pinned

### Requirement: Tests must have run
A verification pass SHALL require both a zero exit status and evidence that tests ran, including that the change adds or modifies test files.

#### Scenario: Zero exit but no tests
- **WHEN** the test command exits zero and the change contains no test files
- **THEN** the gate fails

### Requirement: Red then green acceptance tests
For each task the tester SHALL write acceptance tests from the task's scenarios without reading the implementation, and the factory SHALL verify that those tests fail against the task's starting commit and pass against the finished implementation.

#### Scenario: Tests fail before implementation
- **WHEN** the tester's tests run against the task's starting commit
- **THEN** the factory confirms they fail

#### Scenario: Test passes on empty code
- **WHEN** an acceptance test passes against the task's starting commit
- **THEN** the gate rejects it as a non-discriminating test and returns it to the tester

#### Scenario: Tests pass after implementation
- **WHEN** the coder step finishes and the tests are in the working tree
- **THEN** the factory runs the pinned commands and the acceptance tests must pass

### Requirement: Scenario traceability
Each scenario identifier in the plan SHALL be claimed by at least one passing test, and the factory SHALL check this deterministically using a claim convention defined in the role prompts.

#### Scenario: Unclaimed scenario
- **WHEN** a scenario identifier is claimed by no test
- **THEN** the gate fails and lists the unclaimed identifiers

#### Scenario: Claimed but failing
- **WHEN** a test claiming a scenario fails
- **THEN** that scenario is reported as unverified

### Requirement: Spec immutability
After plan approval the factory SHALL detect any change to the approved plan content by comparing a content hash after every agent step.

#### Scenario: Plan changed by an agent
- **WHEN** the hash of the approved plan differs after an agent step
- **THEN** the run stops, the change is reported, and the step's result is discarded

### Requirement: Protected acceptance tests
After the acceptance tests are accepted, the factory SHALL prevent the coder from changing or deleting them, and SHALL restore any that were changed.

#### Scenario: Coder weakens an acceptance test
- **WHEN** a coder step changes an acceptance test file
- **THEN** the factory restores the file, fails the attempt and tells the coder the tests are protected

### Requirement: Plan is never a test location
The factory SHALL NOT classify any file under the plan directory as a test file, so the tester cannot write the plan.

#### Scenario: Reviewer writes a plan spec
- **WHEN** a tester or reviewer step changes a file under the plan directory whose path looks like a test directory
- **THEN** the factory treats it as a privilege violation

### Requirement: Reviewer diff review
After the gates pass, the reviewer SHALL review the diff for quality, security and scope creep and SHALL return a structured verdict that the factory records.

#### Scenario: Reviewer rejects
- **WHEN** the reviewer returns a rejection with comments
- **THEN** the comments are given to the coder for a retry within the retry limit

#### Scenario: Reviewer approves
- **WHEN** the reviewer approves and all gates pass
- **THEN** the task is marked done by the factory

### Requirement: Unknown claims name their files
A traceability failure for claimed ids that are not in the plan SHALL name the test files that make each claim.

#### Scenario: Typo in a claim
- **WHEN** two test files claim ids that are not in the plan
- **THEN** the failure lists each unknown id with the files that claim it

### Requirement: Final traceability judges unknown claims in the run's test files
The final traceability check SHALL count a plan scenario as claimed when any test file in the working tree claims it, and SHALL report a claimed id that is not in the plan only when a test file the run changed or added, compared with the commit the run started from, makes a claim that the same file did not make at that commit.

#### Scenario: Unchanged file contains claim-like text
- **WHEN** a test file the run did not touch contains `scenario: <id>` text that is not in the plan, such as fixture data for a parser
- **THEN** the final check ignores that text and does not block the run

#### Scenario: Run's own test claims an unknown id
- **WHEN** a test file the run changed adds a claim of an id that is not in the plan
- **THEN** the final check fails and lists the id

#### Scenario: Existing test already claims a retained scenario
- **GIVEN** a plan that carries forward a scenario already claimed by a test file the run did not touch
- **WHEN** the final check runs
- **THEN** the scenario counts as claimed and the run is not blocked

#### Scenario: Scenario claimed nowhere
- **WHEN** no test file in the working tree claims a plan scenario
- **THEN** the final check fails and lists the scenario as unclaimed

#### Scenario: Changed file keeps an earlier claim
- **GIVEN** a test file that claimed an id of earlier work when the run started
- **WHEN** the run changes the file, keeps the claim and the final check runs
- **THEN** the claim does not block the run

#### Scenario: Earlier claim copied to another file
- **WHEN** a test file the run changed or added claims an id that is not in the plan and that only another file claimed when the run started
- **THEN** the final check fails and lists the id

### Requirement: Scenarios covered only by existing tests are recorded
When the final check passes with plan scenarios claimed only by test files the run did not change, the factory SHALL record those scenario ids in the trace.

#### Scenario: Retained scenario relied on
- **WHEN** a plan scenario is claimed only by an unchanged test file and the final check passes
- **THEN** the final-traceability event lists that scenario id

### Requirement: Verification-only tasks run the pinned commands only
For a verification-only task the factory SHALL run no reviewer or coder step and write no acceptance tests, SHALL run the pinned commands, and SHALL mark the task done only when they pass. The task SHALL NOT change any file other than its own completion marker, and a failure SHALL wait for a person at once without retries, because no agent could repair it.

#### Scenario: Commands pass
- **WHEN** a verification-only task is reached and the pinned commands pass
- **THEN** the factory ticks the task and commits it, and makes no agent call

#### Scenario: Commands fail
- **WHEN** a verification-only task is reached and a pinned command fails
- **THEN** the run waits for a person with the failing output as evidence, and no agent step runs

#### Scenario: Marker cannot skip tests for real work
- **WHEN** a plan scenario is claimed by no test at the final check
- **THEN** the run is blocked whether or not any task was marked verification-only

### Requirement: Deleted acceptance tests stay deleted
A test file the tester deleted during verification SHALL be protected: if the coder recreates it, the factory SHALL delete it again and fail the attempt.

#### Scenario: Coder restores a deleted test
- **WHEN** the coder recreates a test file the tester deleted
- **THEN** the factory removes it and fails the attempt with the same feedback as for a changed acceptance test

### Requirement: Acceptance tests claim every covered scenario
A task's acceptance tests SHALL be accepted only when every scenario the task covers is claimed by a test file in the working tree. A sequential task SHALL be checked before the coder runs, and a parallel task in the tester's directory before the merge. Unclaimed ids SHALL go back to the tester within the task's retry limit. A task's own tests SHALL still claim at least one plan scenario.

#### Scenario: Covered scenario missed
- **WHEN** a sequential task covers two scenarios and the tester's tests claim only one of them
- **THEN** the attempt fails before any coder step, and the tester's next input names the missing id

#### Scenario: Covered scenario missed in a parallel task
- **WHEN** a parallel task's tests claim only one of its two covered scenarios
- **THEN** the tests are returned to the tester naming the missing id, the coder keeps working, and nothing is merged until the claims are complete

#### Scenario: Every covered scenario claimed
- **WHEN** the tester's tests claim every scenario the task covers and fail before the implementation
- **THEN** the tests are accepted and, for a sequential task, the coder step runs

#### Scenario: Covered scenario claimed by an existing test
- **WHEN** a test file the task did not change claims one covered scenario and the tester's tests claim the others
- **THEN** the tests are not returned for a missing claim

#### Scenario: Approved task without coverage
- **WHEN** a task covers no scenarios and the tester's tests claim one valid scenario
- **THEN** the claims are accepted

### Requirement: Superseded tests belong to the tester
A test that checks behavior the plan removes or changes SHALL be updated or deleted by the tester, never by the coder, and the claims of the scenarios the plan removes or replaces SHALL be removed with it. Other claims the file already has SHALL be kept. Tests that still describe behavior the plan keeps SHALL NOT be weakened. The tester's changes to existing tests SHALL be protected like the acceptance tests the tester writes.

#### Scenario: Tester retires a superseded test
- **WHEN** the tester's step deletes or rewrites an existing test that checks removed behavior
- **THEN** the change counts as an acceptance test change and the coder cannot undo it

#### Scenario: Coder cannot edit an existing test
- **WHEN** the coder changes or deletes a test file that already existed when the coder's step began and is not one of the protected acceptance tests
- **THEN** the factory restores the file, fails the attempt, and tells the coder to name the test as superseded instead

#### Scenario: Coder adds a new test
- **WHEN** the coder adds a test file that did not exist before
- **THEN** the factory removes it, without failing the attempt for that alone

### Requirement: The coder can nominate a superseded test to the tester
When the coder believes an existing failing test checks behavior the plan removes or changes, it MAY name that test without editing it, and the factory SHALL ask the tester, at most once per attempt, to decide. The tester MAY update or delete it. If the tester leaves it unchanged, the coder SHALL make it pass. This step follows the coder's step, whether the task was built in parallel or in sequence.

#### Scenario: Tester retires the nominated test
- **WHEN** the coder names a failing existing test as superseded and the tester deletes it
- **THEN** the factory re-runs the pinned commands without that test and the deletion is protected

#### Scenario: Tester declines
- **WHEN** the coder names a test as superseded and the tester leaves it unchanged
- **THEN** the test stays, the verification result stands, and the coder must make it pass

#### Scenario: Nomination of a protected or non-test file
- **WHEN** the coder names a file that is not an existing test, or an acceptance test of this task
- **THEN** the nomination is ignored

### Requirement: The tester is given the task's scenarios
The input for the tester's step SHALL list the ids of the scenarios the task covers and SHALL say that each needs a test that claims it. For a task that covers none, the input SHALL contain no such list.

#### Scenario: Covered scenarios listed
- **WHEN** the tester's input is built for a task that covers two of the plan's scenarios
- **THEN** it lists exactly those two ids as the ones the task must prove

#### Scenario: Task that covers nothing
- **WHEN** the tester's input is built for a task with no covered scenarios
- **THEN** it has no list of covered scenarios

### Requirement: A task with an interface builds its tests and code in parallel
A task that declares an interface SHALL have its tests and its code built at the same time, each in its own directory cut from the task's starting commit. The tester and the coder SHALL each receive the plan and the declared interface, and SHALL NOT receive the other's files, output or worktree. A task without an interface SHALL run the tester first and the coder second.

#### Scenario: Interface declared
- **WHEN** a task declares an interface
- **THEN** the tester and the coder start from the same commit in separate directories and neither can read the other's changes

#### Scenario: No interface declared
- **WHEN** a task declares no interface
- **THEN** the tester runs and is checked first, then the coder runs against the accepted tests as before

#### Scenario: Read boundary applied
- **WHEN** a parallel task starts
- **THEN** each role's harness is configured to deny reads of the other's directory, and a step or a command it starts that tries to read a file there is refused

#### Scenario: Read boundary cannot be applied
- **WHEN** the harness bound to either role cannot restrict reads
- **THEN** every task of the run is built in sequence and the trace records why

#### Scenario: Verification-only task
- **WHEN** a task is verification-only
- **THEN** neither a tester nor a coder runs, with or without an interface

#### Scenario: Follow-up request
- **WHEN** a follow-up round builds an accepted request
- **THEN** the tester runs before the coder, whether or not the plan task had an interface

### Requirement: Parallel work is merged and checked before it is accepted
When the tester and the coder both finish, the factory SHALL check the declared interface, merge the tests onto the coder's work, and run the pinned commands and acceptance tests on the merged tree. The tests SHALL be checked red as soon as the tester finishes, without waiting for the coder. A failure SHALL go only to the role that caused it.

#### Scenario: Declared module absent at the starting commit
- **WHEN** the tests fail against the starting commit because they import a module that the task's declared interface says it creates
- **THEN** the failure counts as a good red

#### Scenario: Unrelated missing dependency
- **WHEN** the tests fail against the starting commit because a module or command is missing that the interface does not name
- **THEN** the run stops for a person as an environment error and the tester is not asked to retry

#### Scenario: Tests pass on the starting commit
- **WHEN** the tester's tests pass against the task's starting commit
- **THEN** they are returned to the tester as non-discriminating while the coder keeps working

#### Scenario: Merged tree is green
- **WHEN** the tests and the code merge cleanly and every pinned command and acceptance test passes
- **THEN** the task goes on to the diff review

#### Scenario: Merged tests fail
- **WHEN** the merged tree fails an acceptance test
- **THEN** the failure is judged and goes to the role at fault, the tests are protected from the merge on, and the attempt counts against the task's retry limit

#### Scenario: Declared export missing
- **WHEN** the coder finishes and a declared path does not exist or does not contain a declared name
- **THEN** the attempt fails before the merge, with feedback that names the path and the missing name

#### Scenario: Red and green failures share the retry limit
- **WHEN** a task's retry limit is two, the tester's tests are returned once as non-discriminating, and the merged tree then fails once
- **THEN** the limit is reached, the task stops for a person, and neither role gets another attempt

#### Scenario: Task stops while both roles are working
- **WHEN** a task stops because its retry limit is reached or a budget is exhausted, and its uncommitted work is saved or there is none
- **THEN** both roles are stopped, the run's worktree is restored to the task's starting commit with untracked files removed, the tester's directory is deleted, and the trace holds only role, attempt and gate metadata with file paths and counts, never file contents

#### Scenario: Merge touches the same path
- **WHEN** the coder's worktree changed a path that the tester also wrote
- **THEN** the coder's change to that path is discarded, the tester's file is kept, and the attempt is reported with the path

### Requirement: The tester's directory carries the worktree's dependencies
When the factory cuts the tester's directory for a parallel task, it SHALL link the worktree's `node_modules` into it when the worktree has one, so the pinned commands in the red check can run the installed tools. The link SHALL NOT be committed in the directory.

#### Scenario: Dependencies installed by setup
- **WHEN** the setup command has installed `node_modules` in the worktree and a parallel task starts
- **THEN** the tester's directory links it and the pinned commands in the red check find the installed tools

#### Scenario: No dependencies in the worktree
- **WHEN** the worktree has no `node_modules`
- **THEN** the tester's directory is cut without one and nothing is linked

### Requirement: A missing tool in the red check is reported as missing dependencies
When a pinned command fails in the red check because a tool or command it needs is not found, the run SHALL stop for a person as an environment error whose reason says that a tool the command needs is missing from the tester's directory and that the plan's setup command is where dependencies are installed. The reason SHALL be fixed text, and the command's output SHALL go to an evidence file only.

#### Scenario: Tool not found
- **WHEN** a pinned command fails in the red check with `command not found` or `: not found`
- **THEN** the run stops for a person with the reason naming the command, the missing tool in the tester's directory and the plan's setup command

#### Scenario: Reason carries no output
- **WHEN** the run stops for a missing tool
- **THEN** the trace holds the fixed reason only, and the last line of the output is in the evidence file

### Requirement: The reviewer rejects only for the task and its scenarios
The reviewer's core prompt layer SHALL tell it to judge the diff against the described work and its scenarios, and to reject only when one is not met, the changed code has a defect or security problem, the diff departs from a design decision, or it adds a file or mechanism the plan does not name. Other points go in `concerns`. Each rejection names the task line, scenario, design line or file it rests on.

#### Scenario: Scope guidance in the core layer
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer lists the reasons for rejecting, says other points go in `concerns` and says a rejection names the task line, scenario, design line or file it rests on

#### Scenario: Replacement prompt keeps the guidance
- **WHEN** a replacement role prompt is in use for the review phase
- **THEN** the core layer still contains the same guidance

### Requirement: A task's check leaves earlier claims alone
When a task's tests are checked, a claim of an id that is not in the plan SHALL be reported only when its file did not make it at the commit the run started from, or, in a follow-up round, on the branch as the round found it.

#### Scenario: Tester adds a test to a file with an earlier claim
- **WHEN** the tester changes a test file that claimed an id of earlier work and keeps that claim
- **THEN** the tests are not returned for it

#### Scenario: Tester adds a misspelled claim
- **WHEN** the tester adds a claim of an id that is not in the plan to such a file
- **THEN** the tests are returned naming that id and file

### Requirement: Each agent is given only its own role's directions
The input for a plan task SHALL give the coder the task's shared text and `[coder]` directions, and the tester the shared text and `[tester]` directions. The reviewer SHALL be given both, each labelled with its role. The factory SHALL do the selecting; an agent SHALL NOT be asked to skip lines.

#### Scenario: Coder and tester inputs
- **WHEN** the inputs are built for a task with directions for both roles
- **THEN** the coder's input has no `[tester]` direction and the tester's has no `[coder]` direction

#### Scenario: Reviewer input
- **WHEN** the reviewer's input is built for that task
- **THEN** it lists both sets, labelled by role

#### Scenario: Review comment quotes a direction
- **WHEN** feedback for a coder retry quotes a `[tester]` direction word for word
- **THEN** the quoted text is left out of the coder's input

### Requirement: The reviewer is given the plan's design
The reviewer's input SHALL include the plan's `design.md` for a task review and a merge review. A follow-up review SHALL NOT include it.

#### Scenario: Design in the review input
- **WHEN** the reviewer's input is built
- **THEN** it includes the text of the plan's `design.md`

### Requirement: The design binds the reviewer
The reviewer's core layer SHALL tell it that the design's decisions and accepted risks are binding: it asks for no change that contradicts them and does not reject for an accepted risk. A scenario SHALL win over the design, and the conflict goes in `concerns`.

#### Scenario: Design guidance in the core layer
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer says the design is binding and what wins over it

### Requirement: The reviewer reports every finding at once
The reviewer's core layer SHALL tell it to report in one reply every reason it has to reject, most serious first.

#### Scenario: One complete reply
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer asks for all findings at once, ordered by seriousness

### Requirement: Only the tester creates, updates or deletes tests
The factory SHALL keep test files under the tester's authority. After a coder step it SHALL delete each test file the step created, record that it did, and judge the rest of the step as usual. The removal alone SHALL NOT fail the attempt. A coder's update or deletion of a test SHALL still be restored and fail the attempt, as SHALL recreating a test the tester deleted. Files brought in by a merge of the base branch SHALL be kept.

#### Scenario: New test file removed
- **WHEN** the coder creates a test file
- **THEN** the file is deleted before the pinned commands run, the removal is recorded and the attempt goes on

#### Scenario: Merge of the base branch
- **WHEN** the coder resolves conflicts in a merge that brings in test files
- **THEN** those files are kept

### Requirement: The reviewer asks the tester for missing tests
The reviewer's core layer SHALL tell it that only the tester writes tests, and to ask only for tests of the spec, never of the implementation. Each entry in the verdict's `tests` list names the scenario, `[tester]` direction or follow-up request it tests, and the behavior to assert. Tests it would merely like SHALL go in `concerns`.

#### Scenario: Guidance on tests
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer asks for missing tests in `tests`, each for a named part of the spec and never for how the code works

### Requirement: A test request must rest on the spec
The factory SHALL accept a test request only when it names a scenario the task covers, one of the task's `[tester]` directions, or a restated request of the follow-up round. It SHALL NOT pass any other request to the tester; it SHALL record it as a concern.

#### Scenario: Request with no basis in the spec
- **WHEN** a request names nothing the task has
- **THEN** the tester does not receive it and it is recorded as a concern

#### Scenario: Nothing left to act on
- **WHEN** a rejection has no comments and none of its requests is accepted
- **THEN** the review is treated as unusable

### Requirement: Requested tests are written without sight of the implementation
When a rejection lists tests, the factory SHALL give them to the tester in a directory cut from the task's starting commit plus the accepted tests, with reading the worktree, the repository's git directory and the harnesses' saved sessions denied. The tester's input SHALL hold the plan, its directions and the requests, never the diff or the reviewer's comments. The result SHALL pass the same test checks, then replace the accepted tests.

#### Scenario: Tester adds the requested test
- **WHEN** the reviewer rejects with a test request
- **THEN** the tester revises the tests in its own directory, they are checked red against the starting commit and merged as the new protected tests

#### Scenario: Only tests were wanted
- **WHEN** the rejection has a test request and no other comment, and the pinned commands pass with the revised tests
- **THEN** no coder step runs and the diff is reviewed again

#### Scenario: Code must change too
- **WHEN** the rejection also has comments, or the revised tests fail
- **THEN** the coder gets the comments and, in the same attempt, any failing output as feedback

#### Scenario: Nothing changed
- **WHEN** the tester returns without changing a test file
- **THEN** the return is rejected and the earlier tests stay

#### Scenario: Claims kept
- **WHEN** the revised tests no longer claim a scenario the earlier ones claimed
- **THEN** they are rejected and the earlier tests stay

#### Scenario: No read boundary
- **WHEN** the harness cannot deny reads of the worktree
- **THEN** the run stops for a person with the requests, and the tester is not run

### Requirement: Tests are sent back once per task
Each request round SHALL count against the task's retry limit. An interrupted task starts again from its last commit, without the revised tests, and may have a round again. A review and a judgement each SHALL have one round per task; a second test request from the same one SHALL stop the run for a person, who can name the fault.

#### Scenario: Second request
- **WHEN** the reviewer asks for tests again after the tester has revised them
- **THEN** the run stops for a person, showing the request

### Requirement: A failed check is judged before it is sent on
When a pinned command fails after a coder step, the factory SHALL ask the reviewer to judge the failure, giving it the plan, the diff and the failing output, and SHALL send it to the role at fault. It SHALL NOT do so for a merge of the base branch, a round with no coder, or a verification in which every command that failed only ran out of time.

#### Scenario: The code is at fault
- **WHEN** the judge answers "code"
- **THEN** the coder gets the failing output and the judge's note on what to fix

#### Scenario: A test is at fault
- **WHEN** the judge answers "test"
- **THEN** the tester is asked, in its private copy, and no coder step runs if the checks then pass

#### Scenario: Both are at fault
- **WHEN** the judge answers "both"
- **THEN** the tester revises first, then the coder gets the note and any failing output

#### Scenario: Cannot tell
- **WHEN** the judge cannot tell, or its reply is unusable
- **THEN** the run stops for a person with the judge's reason and the evidence, and no further agent step runs

#### Scenario: Every failure
- **WHEN** a task's checks fail for the first time, and not only by running out of time
- **THEN** they are judged, as on every later time

### Requirement: A test fault names what the factory can check
The factory SHALL accept a test fault only when it names an accepted test file of the task and either says the file cannot run or pass the project's checks, or names the scenario or `[tester]` direction an assertion contradicts. Otherwise the judgement is unusable.

#### Scenario: Broken test file
- **WHEN** the judge names a test file with a syntax or lint error
- **THEN** the request is accepted

#### Scenario: Wrong assertion with no basis
- **WHEN** the judge says an assertion is wrong and names nothing in the spec
- **THEN** the run stops for a person

### Requirement: A judged tester sees no implementation
The tester asked after a judgement SHALL get the request and SHALL NOT get the failing output from the worktree, the diff, or the judge's note on the code. It may run the checks itself in its private copy, under the same read denials.

#### Scenario: What the tester is given
- **WHEN** the tester is asked after a judgement
- **THEN** its input holds no output produced with the implementation present

### Requirement: The tester may change what contradicts the spec
On a judged fault the tester MAY change or remove lines of the named test. Every scenario claim SHALL be kept, and the revised tests SHALL pass the checks a returned test passes today, including failing on the starting commit.

#### Scenario: Wrong assertion replaced
- **WHEN** the tester replaces a wrong assertion and keeps the claims
- **THEN** the revised test is accepted and protected

#### Scenario: Claim dropped
- **WHEN** the revision drops a scenario claim
- **THEN** it is rejected and the earlier test stays

### Requirement: A test fault quotes what it rests on
A judgement that an assertion is wrong SHALL quote the line of the spec and the line of the test. The factory SHALL accept it only when both are found word for word, the first in the named scenario or `[tester]` direction and the second in the named file.

#### Scenario: Quote not found
- **WHEN** either quoted line is not there
- **THEN** the judgement is unusable and the run stops for a person

### Requirement: A changed assertion passes a blind check
When a revision after a judgement changes an accepted test file at all, the factory SHALL ask a second agent which version checks the spec better, giving it only the spec text and the two versions, unlabelled and in no fixed order, without sight of the implementation. It stands only if the new version wins, or ties on a broken-file request; otherwise the run stops for a person.

#### Scenario: New version wins
- **WHEN** the blind check prefers the revised version
- **THEN** the run carries on without a person

#### Scenario: Old version wins or unclear
- **WHEN** it prefers the earlier version or cannot say
- **THEN** the run stops for a person, who can name the fault

#### Scenario: Only added lines
- **WHEN** the revision only adds lines to an accepted test
- **THEN** the blind check runs all the same, as an added line can stop an assertion from running

#### Scenario: A person asked for the change
- **WHEN** the revision follows a person's `test` answer
- **THEN** no blind check runs

### Requirement: A judged revision keeps to the named files
On a judge's request, the factory SHALL reject a revision that changes a test file the judgement did not name.

#### Scenario: Another test edited
- **WHEN** the tester also changes a test that was not named
- **THEN** the revision is rejected

### Requirement: A root-relative missing module is matched to the declared interface
The red check SHALL count a missing module reported by an absolute path outside the exported copy as a good red only when Vitest reports it about an importing file in the copy, the whole path without its leading `/` is a declared interface path under the usual extension rules, and it does not start with `/@fs/`. Otherwise the run SHALL stop for a person as an environment error.

#### Scenario: Declared path reported from the root
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** Vitest prints `Error: Cannot find module '/src/slug.js' imported from <file>` and, under it, a code-frame line naming a file from the project root, where the real paths of both files are inside the copy
- **THEN** the failure counts as a good red

#### Scenario: Path without an extension
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug` as missing
- **THEN** the failure counts as a good red

#### Scenario: Path not declared
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/other.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: Path on disk that ends in a declared path
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/home/me/other/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: File served from outside the project root
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/@fs/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: Another runner's message
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** a bundler reports `Could not resolve "/src/slug.js"`
- **THEN** the run stops for a person as an environment error

#### Scenario: Node's own report
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** Node reports `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/src/slug.js' imported from` a file in the copy
- **THEN** the run stops for a person as an environment error

#### Scenario: Importing file outside the copy
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug.js` as missing, imported from a file outside the exported copy
- **THEN** the run stops for a person as an environment error

#### Scenario: No exported copy
- **GIVEN** the red check has no exported copy
- **WHEN** the error reports `/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error

### Requirement: The coder can report a conflict with the design
In a plan task, when a coder step answers review comments, leaves the code unchanged and replies with a line `CONFLICT: design.md, "<line>"`, the factory SHALL treat it as a reported conflict if the first such line quotes a whole line of the approved `design.md`, ignoring surrounding spaces and the list marker. Any other `CONFLICT` line SHALL be ignored and the attempt SHALL go on as it would without it.

#### Scenario: Line found
- **WHEN** the coder answers a rejection with no code change and quotes a bullet of `design.md` without its list marker
- **THEN** the pinned commands run, and the reviewer is then asked to reconsider instead of making an ordinary review

#### Scenario: Line not found
- **WHEN** the quoted text is only part of a line of `design.md`, or is not in it
- **THEN** the report is ignored and the reviewer makes an ordinary review

#### Scenario: Code changed as well
- **WHEN** the coder changes a source file and also reports a conflict
- **THEN** the report is ignored and the change is checked and reviewed as usual

#### Scenario: No review to answer
- **WHEN** the coder reports a conflict in its first step, or in a step that only answers failed checks
- **THEN** the report is ignored

#### Scenario: Checks fail
- **WHEN** the coder reports a conflict and a pinned command then fails
- **THEN** the failure is judged as usual and the reviewer is not asked to reconsider

#### Scenario: Several lines
- **WHEN** a reply has two `CONFLICT` lines and only the second quotes a line of `design.md`
- **THEN** the report is ignored

#### Scenario: Locked test changed
- **WHEN** the coder reports a conflict and changes a protected test or the approved plan
- **THEN** the change is undone and the attempt or the run fails as it does without a report

#### Scenario: Follow-up round
- **WHEN** the coder replies with a `CONFLICT` line in a follow-up round
- **THEN** the report is ignored

### Requirement: The reviewer reconsiders a reported conflict once
For each reported conflict the factory SHALL ask the reviewer once to review the work again, giving it the usual review input, the quoted design line and the comments the coder answered. The reply SHALL say whether the reviewer withdraws or insists, and SHALL name a contested request apart from every other change.

#### Scenario: Withdrawn with nothing else to change
- **WHEN** the reviewer withdraws and approves
- **THEN** the task is done without another coder or reviewer step, and the run does not stop

#### Scenario: Withdrawn with other changes
- **WHEN** the reviewer withdraws and still asks for other changes
- **THEN** those changes go to the coder or the tester as after any rejection, and the run does not stop

#### Scenario: Reviewer insists
- **WHEN** the reviewer insists
- **THEN** the run stops for a person, the uncommitted work is kept, and the stop message and `status` show the design line, the contested request and the commands that answer

#### Scenario: Reply cannot be used
- **WHEN** the reconsider step fails, changes a file, or gives a reply that does not clearly withdraw or insist
- **THEN** any changed file is restored and the run stops for a person as if the reviewer had insisted, showing the comments the coder answered as the request

### Requirement: A settled conflict stays settled on its task
Once a person settles a conflict, later coder, review, reconsider and judge steps of that task SHALL be told the design line and the decision, also after the task is started again. The contested request SHALL be included only when the person took the review.

#### Scenario: Design kept
- **WHEN** a later review of the task runs after a person kept the design
- **THEN** its input says that a person decided the line holds, and does not contain the dropped request

#### Scenario: Same line reported again
- **GIVEN** a person kept the design on a line
- **WHEN** the coder reports a conflict on that line again in the task and the reviewer insists
- **THEN** the request is dropped without a stop: other changes go to the coder, and with none the task is done

#### Scenario: Same line and an unusable reply
- **GIVEN** a person kept the design on a line
- **WHEN** the coder reports that line again and the reviewer's reply cannot be used
- **THEN** the attempt fails as for any unusable review and the run does not stop for the conflict

#### Scenario: Review taken
- **WHEN** a later review of the task runs after a person took the review
- **THEN** its input holds the line and the accepted request, and says that a person accepted this departure from the design

#### Scenario: Accepted departure contested
- **WHEN** the coder reports a conflict on a line whose departure a person accepted
- **THEN** the report is ignored

#### Scenario: Task started again
- **WHEN** a task with a settled conflict is later started again from its last commit
- **THEN** its coder and review inputs still hold the decision

#### Scenario: Another task
- **WHEN** another task of the run is built
- **THEN** its inputs do not mention the decision

### Requirement: The red check runs the task's test files when the plan says how
When the run has a pinned red check command, the red check SHALL run it, instead of the verification commands, once for each test file that the task added or changed, that exists, and that claims at least one of the task's scenarios. `{testFiles}` SHALL be replaced by that one path. The red check SHALL pass only when every such run fails. With no pinned command, or no such file, the red check SHALL run the verification commands.

#### Scenario: Every file fails
- **GIVEN** a task with two new test files that claim its scenarios
- **WHEN** the command fails for both
- **THEN** the red check passes and no verification command ran

#### Scenario: One file passes
- **WHEN** the command passes for one of the task's two new test files
- **THEN** the tests are rejected, naming that file

#### Scenario: Unrelated failing test
- **GIVEN** a test elsewhere in the project that fails
- **WHEN** the task's new test passes without the implementation
- **THEN** the tests are rejected

#### Scenario: Helper file
- **WHEN** the tester also adds a helper file that claims no scenario
- **THEN** the command is not run for the helper

#### Scenario: Broken environment
- **GIVEN** a task with a declared interface
- **WHEN** a run of the command fails because a tool is missing
- **THEN** the run stops for a person, as it does for a verification command

#### Scenario: Command cannot start
- **GIVEN** a task with or without a declared interface
- **WHEN** a run of the command exits with status 126 or 127
- **THEN** the run stops for a person

### Requirement: Only plain file names go into the red check command
Test file paths SHALL be put into the red check command only when each holds nothing but letters, digits and `._/@+-` and starts with a letter, digit or `_`. Otherwise the red check SHALL run the verification commands.

#### Scenario: Path with shell characters
- **WHEN** a test file's name holds a space, a quote or `$(`
- **THEN** the red check command is not run and the verification commands are run instead

### Requirement: A targeted red is confirmed by a green
When the red check used the red check command, the factory SHALL run it again for each of the same files once the implementation passes verification, and each SHALL pass. When one does not, the factory SHALL run the verification commands against the task's starting commit with the task's tests, and SHALL accept the tests only when that check is red. The trace SHALL record that it fell back, without file contents or command output.

#### Scenario: Green confirms
- **WHEN** the command passes for every file after verification
- **THEN** the task goes on to review

#### Scenario: The command selects nothing
- **GIVEN** a new test file the runner does not pick up, so the command fails both before and after the implementation
- **WHEN** the green run fails
- **THEN** the full red check runs, and the tests are rejected if it passes

#### Scenario: Green rewrites a test
- **WHEN** a green run exits successfully after changing a test file
- **THEN** it does not confirm the red, and the full red check decides

#### Scenario: Fallback agrees
- **WHEN** a green run fails and the full red check is red
- **THEN** the tests are accepted and the trace records the fallback

### Requirement: A stop over read isolation keeps requests and notes apart
When a person answers `test` or `both` and the tester cannot be kept from the implementation, the run SHALL stop again without running the tester. It SHALL keep the reviewer's test requests, the person's note, the failing output and the judge's note apart from each other. The stop message SHALL show the requests and SHALL NOT show the note as one of them.

#### Scenario: Stopped again
- **GIVEN** a run that stopped with test requests from the reviewer
- **WHEN** the person answers `test` with a note and the harness cannot deny reads
- **THEN** no tester step runs, and the new stop message holds the text of the requests and not the text of the note

#### Scenario: Answered when reads can be denied
- **GIVEN** a run with test requests from the reviewer that stopped again over read isolation after an answer with a note
- **WHEN** the person answers `test` without a note and the harness can now deny reads
- **THEN** the tester works in its private copy, and its input holds the reviewer's requests and the earlier note

#### Scenario: Several stops in a row
- **GIVEN** a run with test requests from the reviewer that stopped over read isolation after an answer with a note, and again after an answer without one
- **WHEN** the person answers `both` and the harness can now deny reads
- **THEN** the tester's input holds the reviewer's requests and the note

#### Scenario: New note
- **GIVEN** a run with test requests from the reviewer that stopped again over read isolation after an answer with a note
- **WHEN** the person answers `test` with another note and the harness can now deny reads
- **THEN** the tester's input holds the reviewer's requests and the new note, and not the earlier one

### Requirement: A kept note reaches only the roles it was given to
After a stop over read isolation, the factory SHALL give the coder the person's kept note only when it came with an answer that named the coder. Otherwise a later answer that names the coder without a new note SHALL give it the failing output and the judge's note.

#### Scenario: Note given for the tests
- **GIVEN** a judged failure answered `test` with a note, and a new stop over read isolation
- **WHEN** the person answers `code` without a note
- **THEN** the coder's input holds the failing output and the judge's note, and not the person's note

#### Scenario: Note given for both
- **GIVEN** a judged failure answered `both` with a note, and a new stop over read isolation
- **WHEN** the person answers `code` without a note
- **THEN** the coder's input holds the failing output and the person's note

#### Scenario: Tests first and then both
- **GIVEN** a judged failure answered `test` with a note, and a new stop over read isolation
- **WHEN** the person answers `both` without a note and the harness can now deny reads
- **THEN** the tester's input holds the person's note and the coder's input does not

### Requirement: A verification that only timed out stops for a person
When a pinned command failed in the verification of a plan task or a follow-up build, and every command that failed did so only by running out of time, the run SHALL stop for a person. It SHALL keep the uncommitted work and the protected tests, and SHALL NOT start a judge step or any other agent step. A merge of the base branch SHALL be handled as any failed merge check.

#### Scenario: Stop without a judge
- **WHEN** the only failing command of a task's verification ran out of time
- **THEN** the run is in `awaiting_human`, no judge step ran, no further coder or tester step ran, and the coder's changes are still in the worktree

#### Scenario: Reason of the stop
- **WHEN** a run stops because the command `test` ran out of time at a limit of 1000 milliseconds
- **THEN** the run's reason holds `test`, `timed out`, `1000 ms` and `budgets.maxCommandMs`, and names the evidence file with the output

#### Scenario: Several commands timed out
- **WHEN** two commands of a verification ran out of time and the others passed
- **THEN** the run stops without a judge step and the reason names both commands

#### Scenario: Commands that answer the stop
- **WHEN** a run stops for a timeout and `status` is run
- **THEN** the stop message and `status` both say that `approve <run>` runs the checks again and show `--fault code|test|both`, and neither says that approving starts the task again

#### Scenario: Timeout together with a real failure
- **WHEN** one command ran out of time and another exited with an error
- **THEN** the judge is asked with the output of both, and its answer is followed as for any failure

#### Scenario: Last allowed attempt
- **GIVEN** a task with no retries left
- **WHEN** its verification only times out
- **THEN** the run stops for the timeout, and the reason does not say that the retry limit was reached

#### Scenario: Missing claim as well
- **WHEN** a verification only timed out and the task's tests also have a claim problem
- **THEN** the run stops for the timeout without a judge step

#### Scenario: Corrected tests time out before the coder
- **GIVEN** a judge that put a failure on a test alone, and a tester that corrected it
- **WHEN** the checks of the corrected tests only time out
- **THEN** no coder step runs and the run stops for the timeout

#### Scenario: Protected test changed by the stopped command
- **WHEN** a command changes a protected test and then runs out of time
- **THEN** the test is put back to its accepted content before the run stops

#### Scenario: Follow-up round
- **WHEN** the verification of a follow-up build only times out
- **THEN** the round stops for a person without a judge step and its uncommitted work is kept

#### Scenario: Follow-up round with no coder
- **WHEN** the verification of a round of test requests alone only times out
- **THEN** no further tester step runs, and the stop message offers `--fault test|both` and not `code`

### Requirement: A command that ran out of time is named plainly
Wherever a pinned command that ran out of time stops a run, the reason SHALL name the command, say that it timed out, and give the limit and the setting `budgets.maxCommandMs`. This covers the setup, a red check that stops the run, a verification-only task, and the final checks of a run and of a follow-up round. What the run does at each of these stops SHALL stay as it is. A command that failed otherwise SHALL keep its wording.

#### Scenario: Setup
- **WHEN** the setup command `install` runs out of time
- **THEN** the reason names `install`, says it timed out, and holds the limit and `budgets.maxCommandMs`

#### Scenario: Red check
- **GIVEN** a task with a declared interface that is built in parallel
- **WHEN** its red check stops the run because a command ran out of time
- **THEN** the reason names the command, says it timed out, and holds the limit and `budgets.maxCommandMs`

#### Scenario: Verification-only task
- **WHEN** a command runs out of time in a verification-only task
- **THEN** the reason names the command, says it timed out, and holds the limit and `budgets.maxCommandMs`, and approving runs the commands again without an agent step

#### Scenario: Final checks of a run
- **WHEN** one command runs out of time in the final checks and another exits with status 1
- **THEN** the reason says that the first timed out, with the limit and `budgets.maxCommandMs`, and that the second failed with exit 1

#### Scenario: Final checks of a follow-up round
- **WHEN** a command runs out of time in the final checks of a follow-up round
- **THEN** the reason names the command, says it timed out, holds the limit and `budgets.maxCommandMs`, and still names the evidence file
