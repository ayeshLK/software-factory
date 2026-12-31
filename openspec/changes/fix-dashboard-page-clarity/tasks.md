## 1. Cards and dialog

- [ ] 1.1 Limit every card title to three lines with styles on a `span.card-title-text` inside the `button.card-title`, following the contract in design.md, with the whole text kept in the page. Verified by tests that render cards, filter them, open the detail panel and check the served styles. Not in this task: an expand control, a tooltip, shortening text in the script, or changes to the detail panel. (depends: none) (covers: run-cards) (interface: src/control-plane/page.ts exports dashboardPage, dashboardScript)
  - [tester] Update the existing tests that read the title from `.card-title` (`test/run-title-board.test.ts`, `test/control-plane-board-cards.test.ts`) to read `.card-title-text`; clicks still go to `.card-title`.
- [ ] 1.2 Say in the reject dialog that rejecting is final and label its confirm button `Reject run`, setting the explanation and the label for each action whenever the dialog opens, with the texts in design.md. Verified by tests that open the reject, approve and finish dialogs in turn. Not in this task: other changes to the dialog's layout, fields, validation or requests. (depends: 1.1) (covers: rejection-is-final) (interface: src/control-plane/page.ts exports dashboardPage, dashboardScript)

## 2. Refresh warning

- [ ] 2.1 Show a failed refresh of the run list in `#refresh-warning`, with the error and the time of the last successful refresh, until a refresh succeeds or the token changes, and keep the status line from saying there are no runs before a list has loaded, following the contract in design.md. Verified by tests that make the run list or the report request fail and recover while filtering, copying and changing the token. Not in this task: a retry button, request timeouts, a stale mark on the detail panel, or errors for metrics or reports. (depends: 1.2) (covers: refresh-warning, runs-not-loaded-yet, page-layout) (interface: src/control-plane/page.ts exports dashboardPage, dashboardScript)

## 3. Columns

- [ ] 3.1 Give all seven columns the same width with a 15rem minimum, and remove the `data-empty` mark from the served markup, the styles and `renderBoard`. Verified by tests that check the served markup and styles and render boards with and without a filter. Not in this task: resizable, collapsible or saved widths, and reordering or hiding columns. (depends: 2.1) (covers: equal-column-widths) (interface: src/control-plane/page.ts exports dashboardPage, dashboardScript)
  - [tester] Replace the `narrow empty columns` tests in `test/control-plane-board-layout.test.ts`; that requirement is removed.
