## Context

The dashboard is one HTML string with inline styles and one script string in `src/control-plane/page.ts`. The script starts with the pure functions in `src/control-plane/board.ts` (`boardLogic`). Tests run the script in `node:vm` against small DOM stand-ins (`test/support/dashboard.ts`) and match the styles as text; there is no browser.

## Goals / Non-Goals

**Goals:** the behaviour in the delta spec, with no change to the server or the API.

**Non-Goals:** the detail panel, new data, header count changes, jump links, connection status, and `docs/`.

## Markup and style contract

Tests and code both use these names.

| What | Name |
| --- | --- |
| Column without cards | `data-empty="true"` on `.column`; the attribute is absent when it has cards |
| State of a card | `data-card-state` on `.card`: `running`, `waiting`, `failed` or `finished`; absent when there is none |
| State label | one element of class `card-state`; absent when there is none |
| Run id on a card | an element whose only class is `muted`, as today |
| Reason on a card | an element of class `card-reason` |
| Commands on a card | `.card .commands`, `.card .command`, `.card code` |

## Decisions

- **Flex board.** The board becomes a flex row, because the tracks of the present grid cannot depend on whether a column has cards. A column is `flex: 1 0 18rem; min-width: 18rem`, and `.column[data-empty]` is `flex: 0 0 7rem; min-width: 0; max-width: 7rem`.
- **Column height.** Columns use `align-items: flex-start` on the board and `min-height: 100%`, because stretched flex columns would end at the board's height, and long columns would then run out of their background and lose their sticky heading.
- **Empty mark set by the script.** `renderBoard` sets or deletes `dataset.empty` from the filtered runs, because it already knows the count. The served markup starts with every column marked, because no column has cards yet.
- **Whole headings.** Column headings may break words (`overflow-wrap: anywhere`), so nothing in a 7rem column is clipped.
- **State in the board logic.** `cardState(run)` in `boardLogic` returns `{ key, label }` or `null`, so the priority order is a pure function that tests can call.
- **`data-card-state`, not `data-state`.** Columns are found by `data-state`, and a second use on cards would make that lookup ambiguous.
- **State label placement.** The label shares a line with the run id, after it, so the title stays first and the state is near the top.
- **Labels replace chips.** On cards the state label replaces the `Running…` and `Finished` chips, so no state shows twice. The detail panel shares `decisionActions` and keeps its `Running…` chip. The text stays `Running…`, matching the panel and `docs/control-plane.md`.
- **Colours.** Running uses `--progress`, waiting `--attention`, failed `--failure` and finished `--muted`, because work items already use these for the same meanings in both themes.
- **Edge survives hover.** The edge is a wider `border-inline-start`, and its rules come after the `.card:hover, .card:focus-within` rule, which otherwise recolours every border.
- **Reason cut with CSS.** The card's reason uses `-webkit-line-clamp: 3`, as the panel's descriptions do, so the script keeps the whole text and nothing is measured.
- **Commands wrap.** Commands on cards use smaller text and tighter gaps and wrap, because a typical command is wider than an 18rem card, and one line would cut or hide it. The styles are scoped to `.card`, so the panel is unchanged.
- **Header row.** The header is a wrapping flex row with no breakpoint. A smaller title (at most 1.4rem), figures sized to their content and a filter with a 14rem basis make it fit one row from about 1200px.
- **Board height.** `#dashboard` is a flex column of `height: 100vh`, then `100dvh`, and the board is `flex: 1 1 auto` with `min-height: 18rem`, so it fills what is left and the page scrolls only when the window is very short.

## Risks / Trade-offs

- Filtering can narrow and widen columns while the person types. This follows from the request.
- Layout cannot be measured in the tests. After the run, look at the page at 1366 and 1600 px in both themes.

## Risk

low: only the dashboard's page, styles and board logic change; the API, decisions, security policy and token handling do not.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- A column emptied by the filter narrows like any other empty column.
- A wide window is about 1200px or more.
- Waiting covers Needs you and Plan approval. The "Waiting for a person" figure still counts only Needs you.
- Running means a live process drives the run (`driving` in the run list). A Building run without one has no label.
- A done run that is not finished has no edge or label.
- A run without a title still shows its full request as the card title.
- The `resume` command on Plan approval cards gets the same compact layout, because it uses the same block.
- `docs/control-plane.md` is not updated, because the request limits which files change.
