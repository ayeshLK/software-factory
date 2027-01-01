# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
