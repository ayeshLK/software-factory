# Tasks

## 1. Keep and show the last coder step

- [ ] 1.1 Keep the text of the coder's last step when a task, follow-up round or base merge stops for a person, show it in the stop message and `status`, and describe it in `docs/configuration.md` under "When the checks fail" and "Traces and redaction"; verify with pipeline and CLI tests of each scenario. Not in this task: the dashboard, a setting for the length, and changes to the stop reason or to existing evidence files. (covers: last-coder-step-kept-at-a-stop, last-coder-step-shown-to-the-person, last-coder-step-belongs-to-one-stop, coder-text-kept-out-of-the-trace, coder-text-cleaned-before-it-is-stored) (interface: src/run/coder-report.ts exports saveCoderReport, readCoderReport)
  - [coder] Use `stripControls` from `src/terminal/style.ts` and `createRedactor` from `src/trace/redact.ts`; do not write new patterns.
  - [tester] Use a stand-in coder whose reply is known, and check both that the text is shown and that `events.jsonl` and `run.json` hold none of it.
  - [tester] Test through the CLI, the pipeline helpers and the files of the run directory; the plan fixes no signatures for the declared functions.

## 2. Dashboard

- [ ] 2.1 Return the kept text as `coderReport` in the run detail, show it in the detail panel, and describe it in `docs/control-plane.md`; verify with API and panel tests of each scenario. Not in this task: a route for evidence files, the text on cards or in the run list, and answering `--fault` from the dashboard. (depends: 1.1) (covers: run-detail-api, metadata-only, coder-text-in-the-detail-panel)
  - [tester] Get the stopped run from a stand-in coder whose reply is known, and check both that the panel shows the text and that the events response holds none of it.
