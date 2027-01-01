## Context

`cleanComment` in `src/run/comments.ts` strips invisible characters and then removes `<!--` up to `-->` or the end of the comment. `selectComments` uses it, and is called in two places in `src/orchestrator/drive.ts`: the watcher's check of a done run (`checkWatchedRun`) and the triage stage of a round (`advanceRound`).

Under CommonMark rules an unclosed `<!--` hides text when it starts a line. It can also hide text in the middle of a line when raw HTML is passed through there, because the browser then reads the rest as a comment. Examples are `<div>fine <!-- hidden` and `<!-- a --> fine <!-- hidden`.

## Decisions

- **Skip the whole comment instead of cutting it:** a fragment misleads the reviewer, and a cut that nobody hears about loses real requests.
- **Doubtful cases count as hidden:** skipping a harmless comment costs a person a look, while passing on a hidden one can steer an agent.
- **Any amount of indentation counts as a line start:** inside a list item, an opener indented by four or more spaces can still be hidden.
- **Task boxes and footnote labels count as markers:** whether GitHub hides an opener after them is not confirmed.
- **An HTML tag on any earlier line counts, not only in the same block:** working out where each HTML block ends would put a Markdown parser in a security filter.
- **"Starts with an HTML tag" means `<` followed by a letter, `/`, `!` or `?`, after the same indentation and markers:** it is simple and includes declarations and processing instructions. It also matches a link such as `<https://...>`, which is accepted.
- **The rules are applied to the text after invisible characters and closed comments are removed:** neither can then hide a line start or split a delimiter, and a closed marker comment that a bot puts on an earlier line does not count as a tag.
- **Where a closed comment ended is remembered during removal:** the rule for an opener later on the same line needs it, and the removed text no longer shows it.
- **Every unclosed opener is checked, not only the first:** a harmless quote must not cover for a hidden one.
- **`mayHideText(body: string): boolean` is a separate function from `cleanComment`:** one decides whether to skip, the other what an agent gets.
- **`cleanComment` still cuts from the first opener that may be hidden:** a future caller that forgets to ask `mayHideText` then fails safe.
- **Scan in linear time:** once no `-->` is left, stop looking for one, because a comment full of openers would otherwise be rescanned for each of them.
- **`selectComments` leaves skipped comments out of its result and reports them through an optional `onSkipped` callback with `{ id, author, url, createdAt }`:** its result type stays, and the callback cannot leak text.
- **The author's permission is checked before `onSkipped` is called:** otherwise strangers could fill the console and the status.
- **Only `checkWatchedRun` reports and records:** every new comment passes it, and the triage stage only has to leave the comment out. A comment edited into a doubtful one during a round is reported at the next check after the round.
- **Record the comment in `followUp.handled` and in `followUp.open` with `suspicious: true`:** the first stops a second warning, and `status` already prints the second. No schema change is needed.
- **Report each skipped comment once it is itself older than `settleMinutes`:** its author has time to correct it, and it does not hold up other comments.
- **Save the record before printing the warning:** if the watcher stops in between, the status still shows the comment.
- **Add the idle time since `updatedAt` to `waitedMs` when saving the record:** saving moves `updatedAt`, from which the next round works out how long the run was idle.
- **The warning is two lines on the watcher's normal output:** `warning: skipped a comment by @<login>: it may contain hidden text`, then the link indented by two spaces. With no login it says `an unknown account`.
- **Link, never text:** the console may be read by an agent or kept in a log file, and raw comment text can carry terminal control codes.

## Risks / Trade-offs

- A bot comment with `<details>` above a quoted unclosed `<!--` is skipped. Today it is cut, so the finding was already lost, and now a person is told.
- With `comments: everyone`, strangers can cause warnings. The default is `trusted`.
- A quoted `<!--` followed later by a real `-->` still loses the text between them, as now.
- Already present and not changed: a closed comment whose `-->` GitHub does not accept as the end, for example after a blank line inside an HTML block, may hide more on the page than the factory removes.

## Risk

high: it loosens a filter that keeps hidden instructions from agents, and a mistake would let one through.

## Setup

- install: `npm ci`

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Red check

- vitest: `npx vitest run {testFiles}`

## Assumptions

- GitHub follows the CommonMark rules for an unclosed `<!--`. This was not confirmed on GitHub during planning, because the call to its Markdown API was not permitted. A person should post one real comment with a quoted `<!--` and check it before merging.
- The settle time applies to skipped comments too. The brief did not say so; it follows how the watcher treats other comments.
- The existing "suspicious comment" line in `status` is clear enough for a skipped comment.
- A comment that holds nothing but an unclosed `<!--` and hidden text is reported as well, although today it is passed over silently.
- Comments already handled before this change are not looked at again.
