## Title

Make the dashboard board easier to scan

## Why

With seven equally wide columns, Done and Failed are off screen on common window sizes even when the other columns are empty. Cards lead with the run id and carry long reasons and commands, so a waiting decision is hard to spot.

## What Changes

- An empty column becomes a narrow strip that still shows its name, subtitle and count.
- A card leads with its title, followed by the run id. Its reason is cut to three lines; the details panel keeps the full text.
- The commands on cards are laid out compactly, whole and with their copy buttons.
- The page header is one row on wide windows and wraps on narrow ones, and the board fills the rest of the window height.
- A card shows its state (running, waiting, failed or finished) as a coloured edge and a text label.

## Requirements Brief

**Type:** improvement. **Outcome:** Done and Failed fit on screen without scrolling, and a waiting decision is easy to spot.

**Behaviour**

1. Columns: a column with no cards is at most 7rem wide and shows its name, subtitle and count, wrapped as needed. All seven stay, in the same order. Columns with cards keep the 18rem minimum and share the spare width.
2. Cards: the title comes first, then the run id, smaller and muted. The reason is cut to three lines; the details panel shows it in full.
3. Needs you cards keep the approve and reject commands and their copy buttons, laid out compactly. A long command wraps; none is shortened or hidden.
4. The header (title, four summary figures, filter) is one row on wide windows and wraps on narrow ones. The board fills the rest of the window height instead of a fixed 65vh.
5. Each card has a coloured edge and a text label for its state:
   - Finished: the run is finished. It takes priority over everything, and the card stays grey, including its edge.
   - Running: a live process is driving the run. It takes priority over waiting and failed.
   - Waiting: a Needs you or Plan approval run.
   - Failed: a failed run.
   - Any other card has neither edge nor label.

**Constraints:** change only the dashboard page, its board logic, their tests and the control plane spec. No new API fields, web fonts or dependencies, and no change to the content security policy, decisions or commands. Light and dark themes, keyboard focus and filtering keep working. Tests have no browser, so they check markup, styles and script behaviour.

**Not in scope:** the details panel, new data such as waiting time or budget, header count changes, jump links and connection status.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `control-plane`: narrow empty columns, card order and reason length, compact commands, card state, and page layout.

## Impact

- Code: `src/control-plane/page.ts` and `src/control-plane/board.ts`.
- Tests: the dashboard tests in `test/`.
- No change to the server, the API, dependencies or `docs/`.
