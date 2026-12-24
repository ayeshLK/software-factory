# pr-follow-up Specification

## Purpose

Defines the bounded round that takes a finished run back into the factory to resolve review comments and base conflicts on its open pull request, under the same safety rules as the original work.

## Requirements

### Requirement: A round reopens the finished run
A follow-up round SHALL move a done run with an open pull request to building, reuse its worktree, branch, approved plan and pinned commands, and return it to done when it ends. No other path SHALL take a run out of done.

#### Scenario: Round completes
- **WHEN** a round pushes its changes
- **THEN** the run is done again with the same pull request

#### Scenario: Resume still refuses a done run
- **WHEN** a person resumes a done run
- **THEN** the factory refuses and reports the terminal state

### Requirement: Rounds are limited and budgeted
Each round SHALL start with a fresh call and time budget. After the configured number of rounds on one pull request, further work SHALL wait for a person, whose approval renews the allowance. A round that runs out of budget or retries SHALL wait for a person rather than fail the run.

#### Scenario: Round limit reached
- **WHEN** new comments arrive after the last allowed round
- **THEN** the run awaits a person and no agent runs

#### Scenario: Approval renews the rounds
- **WHEN** a person approves a run that reached its round limit
- **THEN** a new round handles the waiting comments

#### Scenario: Budget exhausted in a round
- **WHEN** a round exceeds its call budget
- **THEN** the run awaits a person, nothing is pushed, and approving continues it with a fresh budget

### Requirement: The branch is brought up to date without rewriting it
Before other work, a round SHALL bring commits that people pushed to the pull request into the run's branch. The factory SHALL NOT force-push. If the remote branch was rewritten, or the commits change the approved plan, the run SHALL wait for a person.

#### Scenario: A person pushed a commit
- **WHEN** a round starts after a person pushed a commit to the pull request
- **THEN** the round's changes are made on top of that commit

#### Scenario: Remote branch rewritten
- **WHEN** the remote branch no longer contains the commit the factory last pushed
- **THEN** the run awaits a person and nothing is pushed

#### Scenario: Pushed commit changes the plan
- **WHEN** a pushed commit changes the approved plan
- **THEN** the run awaits a person

#### Scenario: Commit pushed during the round
- **WHEN** a person pushes a commit while the round is working
- **THEN** the factory brings it in and repeats the final checks before pushing

### Requirement: Base conflicts are resolved by a merge
When the pull request conflicts with its base, a round SHALL merge the base into the branch. The coder SHALL resolve conflicts in files that are not tests and the reviewer SHALL resolve those in test files. The result SHALL pass the pinned commands and the reviewer's review before it is committed.

#### Scenario: Source file conflict
- **WHEN** a source file conflicts with the base
- **THEN** the coder resolves it and the branch contains a merge commit of the base

#### Scenario: Test file conflict
- **WHEN** a test file conflicts with the base
- **THEN** the reviewer resolves it and a change to it by the coder is rejected

#### Scenario: Conflict markers left behind
- **WHEN** a resolution leaves conflict markers in a file
- **THEN** the attempt fails and the merge is tried again within the retry limit

#### Scenario: Plan conflict
- **WHEN** a file of the approved plan conflicts
- **THEN** the run awaits a person and no agent edits the plan

### Requirement: Which comments are considered
A round SHALL consider unhandled review comments, review summaries and conversation comments, except resolved threads and the factory's own posts. With the trusted setting it SHALL consider only people with write access and GitHub App bots.

#### Scenario: Anyone by default
- **WHEN** a person without write access comments and the setting is everyone
- **THEN** the comment is considered

#### Scenario: Trusted only
- **WHEN** the setting is trusted and a person without write access comments
- **THEN** no round starts for that comment and no agent sees it

#### Scenario: Factory's own reply
- **WHEN** the only new comment is one the factory posted
- **THEN** no round starts

#### Scenario: Copied marker
- **WHEN** another account posts a comment containing the factory's marker
- **THEN** the comment is not treated as the factory's own

### Requirement: Comments are cleaned before any agent sees them
Before a comment is given to an agent, the factory SHALL remove content a reader of the page cannot see, such as HTML comments and invisible characters, and SHALL limit its length.

#### Scenario: Hidden instruction
- **WHEN** a comment contains an instruction inside an HTML comment
- **THEN** no agent's prompt contains that instruction

#### Scenario: Invisible characters
- **WHEN** a comment contains zero-width or bidirectional control characters
- **THEN** they are removed before an agent sees the comment

### Requirement: Comments are filtered before the coder starts
The reviewer role SHALL judge every comment in a read-only step before any code is changed for it, marking each as fix, decline, needs a person or no action. Harmful requests SHALL be declined and flagged, and requests that contradict the approved plan SHALL go to a person.

#### Scenario: Harmful request
- **WHEN** the filter marks a comment as suspicious
- **THEN** the coder does not run for it and the run's status flags it to the person

#### Scenario: Contradicts the plan
- **WHEN** a comment asks for something the approved plan rules out
- **THEN** it is left for a person, the plan is unchanged, and the other comments are still handled

#### Scenario: Filter cannot write
- **WHEN** the filter step changes a file
- **THEN** the change is reverted and its answer is discarded

#### Scenario: No action needed
- **WHEN** every new comment is only praise or information
- **THEN** no code changes, nothing is pushed and no reply is posted

### Requirement: An unclear filter answer goes to a person
If the filter's answer cannot be read or does not cover each comment exactly once, the factory SHALL ask once more, and if it is still unusable SHALL leave the comments for a person.

#### Scenario: Filter fails twice
- **WHEN** the filter's answer is unusable twice
- **THEN** no coder runs for the comments and they are left for a person

### Requirement: The coder sees only restated requests
The coder and the reviewer's test and review steps SHALL receive the filter's short restatement of each accepted request and SHALL NOT be given the original text of any comment.

#### Scenario: Comment text withheld
- **WHEN** a comment with a distinctive marker string is accepted as a fix and restated without it
- **THEN** no coder prompt contains the marker string

### Requirement: Fixes go through the coder-reviewer loop
Accepted requests SHALL be built with the same privileges, protected tests, plan check, retries, pinned commands and reviewer verdict as a plan task. A request that changes behavior SHALL have a test that fails before the coder starts. For other requests the pinned commands SHALL pass without a new test.

#### Scenario: Behavior change
- **WHEN** an accepted request changes behavior
- **THEN** the reviewer writes a test that fails before the coder runs and passes after

#### Scenario: Rename
- **WHEN** the accepted requests change no behavior
- **THEN** the coder runs without a new test and the pinned commands must pass

#### Scenario: Request about a test
- **WHEN** an accepted request asks for a change to an existing test
- **THEN** the reviewer makes the change, not the coder

#### Scenario: Reviewer rejects a fix
- **WHEN** the reviewer rejects the fix
- **THEN** the coder tries again within the retry limit and nothing is pushed until the reviewer approves

### Requirement: The final checks and policy guard every push
Before pushing, the factory SHALL re-run the final checks, compute risk from the round's own changes, including the files where it resolved conflicts, and apply the approval policy. The watcher SHALL NOT prompt: when a person is required, the run SHALL wait for `approve` and a note SHALL be posted on the pull request.

#### Scenario: Policy is auto
- **WHEN** the round's risk maps to auto
- **THEN** the changes are pushed without asking

#### Scenario: Sensitive path touched
- **WHEN** a round changes a sensitive path and high risk needs a person
- **THEN** nothing is pushed, the run awaits a person, and the pull request has a note naming the `approve` command

#### Scenario: Merged base changes do not raise risk
- **WHEN** the merged base brings in a sensitive file that had no conflict
- **THEN** that file does not raise the round's risk

#### Scenario: Final checks fail
- **WHEN** a pinned command fails in the final checks
- **THEN** nothing is pushed and the run awaits a person

### Requirement: Each handled comment gets a factory-written reply
At the end of a round the factory SHALL reply to each comment marked fix, decline or needs a person, saying which commit addresses it, why it was declined, or that a person will look. Replies SHALL be fixed text chosen by the factory and SHALL contain no text written by an agent. The factory SHALL NOT resolve threads.

#### Scenario: Fixed comment
- **WHEN** a round pushes a fix for a comment
- **THEN** the reply names the commit

#### Scenario: Declined comment
- **WHEN** a comment is declined
- **THEN** the reply gives the factory's text for the decline reason and none of the filter's own words

#### Scenario: Interrupted while replying
- **WHEN** the watcher stops after some replies were posted and continues later
- **THEN** the remaining comments are answered and none is answered twice

### Requirement: A person can end a waiting round
Rejecting a run that waits in a follow-up round SHALL end the round and stop watching the run, and SHALL return the run to done rather than failed. Commits that were not pushed SHALL be kept under a named reference and removed from the branch.

#### Scenario: Round rejected
- **WHEN** a person rejects a run that waits in a follow-up round
- **THEN** the run is done, it is no longer watched, and the output names where the unpushed work is kept

### Requirement: Status shows follow-up work
The status of a run SHALL show how many follow-up rounds it has had, whether it is being watched, and the comments left for a person or flagged as suspicious, with links to them.

#### Scenario: Comment left for a person
- **WHEN** a round left a comment for a person
- **THEN** the run's status lists it with its link

### Requirement: Follow-up is traced as metadata
The trace SHALL record each round's start, filter result counts, push and replies, and SHALL NOT contain comment text, restated requests or the filter's explanations.

#### Scenario: No comment text in the trace
- **WHEN** a comment with a distinctive marker string is handled
- **THEN** no event in the run's trace contains the marker string

### Requirement: Follow-up never merges the pull request
No follow-up path SHALL merge or close a pull request.

#### Scenario: Pull request stays open
- **WHEN** a round ends for any reason
- **THEN** the pull request is still open, unless a person merged or closed it
