# Design

## Context

A single module with two pure functions.

## Decisions

Standard library only.

## Risk

low - pure functions in a new module, no existing callers.

## Verification

- test: `python3 -m pytest -q`
- lint: `python3 -m compileall -q .`

## Assumptions

- Python 3 with pytest available.
- Slugs are ASCII only.
