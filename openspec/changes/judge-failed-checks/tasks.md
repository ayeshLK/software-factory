# Tasks

## 1. Judge and route

- [x] 1.1 Add the judge phase: prompt key, core and role layers, input and verdict parsing; verify with prompt and verdict tests
- [x] 1.2 Judge failed checks after a coder step and route "code" and "cannot tell"; verify with end-to-end tests, including a parallel build and a follow-up, and that a merge is not judged

## 2. Test faults

- [ ] 2.1 Route "test" and "both" through the private copy with its own round and its own command output; verify that the tester's input holds nothing produced with the implementation
- [ ] 2.2 Accept broken-file and wrong-assertion requests only when grounded, and let a wrong line change with claims kept; verify with end-to-end tests for each scenario

- [ ] 2.5 Check the quoted lines and default to "code"; verify with tests that a missing quote stops the run
- [ ] 2.6 Add the blind check for changed or removed lines, with its model choice; verify with end-to-end tests that its input holds no implementation and that each answer does what the spec says

## 2b. A person names the fault

- [x] 2.3 Save what a judgement stop needs to carry on, and add `approve --fault` and `--note`; verify with end-to-end tests for each approval scenario, including a resumed process
- [x] 2.4 Show the judge's reason and the commands in the stop message and `status`; verify with CLI tests

## 3. What a person sees

- [ ] 3.1 List changed lines in the pull request and raise risk; verify with ship-gate and risk tests
- [x] 3.2 Record judgements, blind checks and answers, and count them in `report --all`; verify with report tests
- [x] 3.3 Document the judge in `docs/configuration.md`; check the text against the specs

## 4. Checks

- [ ] 4.1 Add `scripts/eval-judge.ts` with labelled cases (wrong test, wrong code, vague spec), run it with real models, and record how often a good test is blamed and a weakening passes
- [ ] 4.2 Run `openspec validate judge-failed-checks --strict` and `npm run ci`
