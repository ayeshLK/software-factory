# Tasks

## 1. Keep and show the last coder step

- [x] 1.1 Completed and committed by hand, so this task changes nothing: run the pinned commands on the kept coder step already on the branch (`src/run/coder-report.ts`, the stop message, `status` and their tests). Its scenarios are listed under task 2.1 only so that they have an owner. (depends: none) (verify-only)

## 2. Dashboard

- [x] 2.1 Return the kept text as `coderReport` in the run detail, show it in the detail panel, and describe it in `docs/control-plane.md`; verify with API and panel tests of each scenario. Not in this task: a route for evidence files, the text on cards or in the run list, and answering `--fault` from the dashboard. (depends: 1.1) (covers: last-coder-step-kept-at-a-stop, last-coder-step-shown-to-the-person, last-coder-step-belongs-to-one-stop, coder-text-kept-out-of-the-trace, coder-text-cleaned-before-it-is-stored, run-detail-api, metadata-only, coder-text-in-the-detail-panel)
  - [tester] Get the stopped run from a stand-in coder whose reply is known, and check both that the panel shows the text and that the events response holds none of it.
