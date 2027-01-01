# Tasks

## 1. Filter

- [x] 1.1 Keep an unclosed `<!--` in ordinary text, and leave comments that may hide text out of the selection. `cleanComment(body)` returns the cleaned text and still cuts from the first unclosed `<!--` that may be hidden. `mayHideText(body)` returns true when the comment has such an opener. `selectComments` leaves those comments out and, for authors whose comments are accepted, calls the optional `onSkipped` option with `{ id, author, url, createdAt }`. Verify with unit tests in `test/follow-up-comments.test.ts` for each scenario. Not in this task: printing or recording skipped comments, a Markdown parser, special treatment of inline code or code blocks, a marker for removed text, and changes to the length limit. (covers: comments-are-cleaned-before-any-agent-sees-them, whose-comments-a-round-considers, a-comment-that-may-hide-text-is-skipped) (interface: src/run/comments.ts exports cleanComment, mayHideText, selectComments) (depends: none)
  - [coder] Scan for closed comments in linear time; a comment made of thousands of unclosed openers must not be rescanned for each one.
  - [tester] Check both sides of each rule: text that must be skipped, and a near miss that must be kept, such as an opener after a word in a quote or list item.

## 2. Report

- [x] 2.1 Have the watcher's check report each settled skipped comment once: record it in the run as handled and as an open suspicious comment, then print the warning from `design.md` with its author and link. Update `docs/follow-up.md` to say which comments are skipped, where they are listed, how to see a comment's hidden text on GitHub, and that a genuine request is posted again as a new comment without the unclosed `<!--`. Verify with watcher tests that read the output, `status`, the trace, the replies and the agent calls. Not in this task: a trace event for skipped comments, a reply on GitHub, a dashboard change, a new setting, and a way to approve a skipped comment. (covers: a-skipped-comment-is-reported-to-the-person) (interface: src/orchestrator/drive.ts exports checkWatchedRun) (depends: 1.1)
  - [coder] Save the record before a round is started, and add the idle time to `waitedMs` in the same save.
  - [tester] Put a distinctive marker string in both the visible and the hidden part of the skipped comment, and look for it in the output, the status, the trace and every agent prompt.
