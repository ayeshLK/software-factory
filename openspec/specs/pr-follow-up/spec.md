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
When the pull request conflicts with its base, a round SHALL merge the base into the branch. The coder SHALL resolve conflicts in files that are not tests and the tester SHALL resolve those in test files. The result SHALL pass the pinned commands and the reviewer's review before it is committed.

#### Scenario: Source file conflict
- **WHEN** a source file conflicts with the base
- **THEN** the coder resolves it and the branch contains a merge commit of the base

#### Scenario: Test file conflict
- **WHEN** a test file conflicts with the base
- **THEN** the tester resolves it and a change to it by the coder is rejected

#### Scenario: Conflict markers left behind
- **WHEN** a resolution leaves conflict markers in a file
- **THEN** the attempt fails and the merge is tried again within the retry limit

#### Scenario: Plan conflict
- **WHEN** a file of the approved plan conflicts
- **THEN** the run awaits a person and no agent edits the plan

### Requirement: Comments are cleaned before any agent sees them
Before an agent sees a comment, the factory SHALL remove invisible characters, then closed HTML comments wherever they are, and SHALL limit its length. Any `<!--` left is unclosed. It may be hidden if only whitespace or quote, list, task-box or footnote markers precede it on its line, if a closed HTML comment ended earlier on its line, or if its line or an earlier one starts with an HTML tag. Any other unclosed `<!--` SHALL be kept with the text after it.

#### Scenario: Hidden instruction
- **WHEN** a comment contains an instruction inside an HTML comment
- **THEN** no agent's prompt contains that instruction

#### Scenario: Invisible characters
- **WHEN** a comment contains zero-width or bidirectional control characters
- **THEN** they are removed before an agent sees the comment

#### Scenario: Closed comment in any place
- **WHEN** a closed HTML comment is in the middle of a sentence, at the start of a line, in a quote, in a list, or spread over several lines
- **THEN** it is removed and the text around it is kept

#### Scenario: Quoted opener in a sentence
- **WHEN** a comment says "This string may still contain [`<!--`](1), which may cause an HTML element injection vulnerability." below a heading
- **THEN** the cleaned comment contains the whole sentence and everything after it

#### Scenario: Quoted opener below a closed comment
- **WHEN** a closed HTML comment is on an earlier line than a sentence that quotes an unclosed `<!--`
- **THEN** the closed comment is removed and the whole sentence is kept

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
The coder and the tester's and the reviewer's steps SHALL receive the filter's short restatement of each accepted request and SHALL NOT be given the original text of any comment.

#### Scenario: Comment text withheld
- **WHEN** a comment with a distinctive marker string is accepted as a fix and restated without it
- **THEN** no coder prompt contains the marker string

### Requirement: Fixes go through the coder-reviewer loop
Accepted requests SHALL be built with the same privileges, protected tests, plan check, retries, pinned commands and reviewer verdict as a plan task. A request that changes behavior SHALL have a test that fails before the coder starts. For other requests the pinned commands SHALL pass without a new test.

#### Scenario: Behavior change
- **WHEN** an accepted request changes behavior
- **THEN** the tester writes a test that fails before the coder runs and passes after

#### Scenario: Rename
- **WHEN** the accepted requests change no behavior
- **THEN** the coder runs without a new test and the pinned commands must pass

#### Scenario: Request about a test
- **WHEN** an accepted request asks for a change to an existing test
- **THEN** the tester makes the change, not the coder

#### Scenario: Reviewer rejects a fix
- **WHEN** the reviewer rejects the fix
- **THEN** the coder tries again within the retry limit and nothing is pushed until the reviewer approves

### Requirement: Every push is verified and its risk recorded
Before pushing, the factory SHALL re-run the final checks and compute risk from the round's own changes, including the files where it resolved conflicts, and record it in the trace. The factory SHALL NOT ask anyone before pushing to the open pull request; the person who merges it is the gate. Output of failed final checks SHALL be kept only in a new evidence file, never replacing another, that the gate event references and the stop reason names.

#### Scenario: Policy is auto
- **WHEN** the final checks pass for a round
- **THEN** the changes are pushed without asking

#### Scenario: Sensitive path touched
- **WHEN** a round changes a sensitive path
- **THEN** the changes are pushed without asking, and the round's risk is recorded as high in the trace

#### Scenario: Merged base changes do not raise risk
- **WHEN** the merged base brings in a sensitive file that had no conflict
- **THEN** that file does not raise the round's risk

#### Scenario: Final checks fail
- **WHEN** a pinned command fails in the final checks
- **THEN** nothing is pushed and the run awaits a person

#### Scenario: Output of failed checks is kept
- **GIVEN** a round with one pinned command that fails and one that passes in the final checks
- **WHEN** the run stops for a person
- **THEN** the round's `final-verification` gate event references `evidence/follow-up-final-verification-1.txt`, which holds the failing command, its name, its exit code and its output in the format the ship gate uses, and nothing from the passing command

#### Scenario: Stop reason names the output file
- **WHEN** the run stops because a pinned command failed in the final checks
- **THEN** the stop reason names the failing command and the evidence file that the gate event references

#### Scenario: Checks fail again in the same round
- **GIVEN** a run that stopped because its final checks failed
- **WHEN** a person approves it and the final checks fail again with different output
- **THEN** there are two evidence files, numbered 1 and 2, each holding the output of its own failure, and each gate event references its own file

#### Scenario: Checks fail in different rounds
- **GIVEN** a run with an evidence file from failed final checks in an earlier round
- **WHEN** the final checks of a later round fail with different output
- **THEN** the later file takes the next unused number, so there are two evidence files, each holding the output of its own failure, and each gate event references its own file

#### Scenario: Ship gate evidence is left alone
- **GIVEN** a run whose evidence holds `final-verification.txt` from the ship gate
- **WHEN** the final checks of a follow-up round fail
- **THEN** that file is unchanged and the round's output is in a file of its own

#### Scenario: Checks fail again after a commit is pushed during them
- **GIVEN** final checks that fail while someone pushes a commit to the pull request
- **WHEN** the factory brings the commit in and the checks fail again
- **THEN** each failure has its own evidence file, and the stop reason names the file of the last one

#### Scenario: Check output stays out of the trace
- **GIVEN** a pinned command that prints a distinctive string and fails in the final checks
- **WHEN** the run stops for a person
- **THEN** the string is in the evidence file and in neither `events.jsonl` nor `run.json`

#### Scenario: Exported check output is redacted
- **GIVEN** an evidence file from failed final checks that holds a string the redaction rules match
- **WHEN** the run is exported
- **THEN** the export includes the file with that string redacted

#### Scenario: Passing checks write no file
- **WHEN** every pinned command passes in the final checks, whether or not the traceability check passes
- **THEN** no evidence file for follow-up checks is written and the `final-verification` gate event has no evidence reference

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

### Requirement: Whose comments a round considers
A round SHALL consider unhandled review comments, review summaries and conversation comments, except resolved threads, the factory's own posts and comments skipped because they may hide text. With the trusted setting it SHALL consider only people with write access and GitHub App bots.

#### Scenario: Everyone when configured
- **WHEN** a person without write access comments and the setting is everyone
- **THEN** the comment is considered

#### Scenario: Trusted by default
- **WHEN** no setting is configured and a person without write access comments
- **THEN** no round starts for that comment and no agent sees it

#### Scenario: Factory's own reply
- **WHEN** the only new comment is one the factory posted
- **THEN** no round starts

#### Scenario: Copied marker
- **WHEN** another account posts a comment containing the factory's marker
- **THEN** the comment is not treated as the factory's own

### Requirement: A comment that may hide text is skipped
The factory SHALL skip the whole of a comment that contains an unclosed `<!--` that may be hidden, so that no agent sees any part of it. It SHALL judge the whole comment, before its length is limited, and SHALL still consider the other comments.

#### Scenario: Opener starts a line
- **WHEN** an unclosed `<!--` is the first thing on the first line or on a later line of a comment
- **THEN** the comment is skipped

#### Scenario: Indented opener
- **WHEN** only spaces or tabs, in any number, precede an unclosed `<!--` on its line
- **THEN** the comment is skipped

#### Scenario: Opener after quote or list markers
- **WHEN** only quote, bullet, numbered-list, task-box or footnote markers, alone or nested, precede an unclosed `<!--` on its line
- **THEN** the comment is skipped

#### Scenario: Any line ending
- **WHEN** the line before an unclosed `<!--` ends with a line feed, a carriage return and line feed, or a carriage return alone
- **THEN** the comment is skipped

#### Scenario: Opener after a closed comment on its line
- **WHEN** a closed HTML comment ends on a line, also one that began on an earlier line, and an unclosed `<!--` follows visible text later on that line
- **THEN** the comment is skipped

#### Scenario: Opener with an HTML tag before it
- **WHEN** a line starts with an HTML tag, also after indentation or quote or list markers, and an unclosed `<!--` is later on that line or on any line below it
- **THEN** the comment is skipped

#### Scenario: Invisible characters around an opener
- **WHEN** invisible characters are before an unclosed `<!--` at the start of a line, or between the characters of that `<!--`
- **THEN** the comment is skipped

#### Scenario: Harmless opener before a hidden one
- **WHEN** a comment quotes an unclosed `<!--` in a sentence and has another unclosed `<!--` at the start of a later line
- **THEN** the comment is skipped

#### Scenario: Hidden opener beyond the length limit
- **WHEN** an unclosed `<!--` starts a line after the point where a long comment would be cut
- **THEN** the comment is skipped

#### Scenario: Other comments go on
- **WHEN** one comment may hide text and another does not
- **THEN** only the other comment is considered, and no agent's prompt contains text of the first

### Requirement: A skipped comment is reported to the person
Once a skipped comment is older than the settle time, the watcher SHALL print one warning with its author and link and list it in the run's status as suspicious. The warning, the status and the trace SHALL NOT contain its text, and the factory SHALL NOT reply to it. Comments from people whose comments are not accepted SHALL NOT be reported.

#### Scenario: Warning and status
- **WHEN** the watcher finds a settled comment that may hide text
- **THEN** its output has a warning that names the author and the link, the run's status lists the link as a suspicious comment, and neither contains the comment's text

#### Scenario: Warned once
- **WHEN** the watcher checks the same pull request again
- **THEN** it prints no second warning and the status lists the comment once

#### Scenario: Only skipped comments
- **WHEN** every new comment may hide text
- **THEN** no round starts, no agent runs, nothing is pushed and no reply is posted

#### Scenario: Reported while others are handled
- **WHEN** one settled comment may hide text and another asks for a fix
- **THEN** a round handles the other comment, and the status still lists the skipped one after the round

#### Scenario: Comment not settled yet
- **WHEN** a comment that may hide text is younger than the settle time
- **THEN** it is not reported yet, no agent sees it, and it does not delay the other comments

#### Scenario: Author not accepted
- **WHEN** the setting is trusted and a person without write access posts a comment that may hide text
- **THEN** there is no warning and the status does not list it

#### Scenario: Waiting is not counted as work
- **WHEN** a skipped comment is reported on a run that has been done for hours
- **THEN** the run's working time does not grow by those hours
