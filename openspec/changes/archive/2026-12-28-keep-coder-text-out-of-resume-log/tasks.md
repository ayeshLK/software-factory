# Tasks

## 1. Resume output

- [x] 1.1 Under `resume --no-prompt`, print where to read the kept coder step instead of its text; verify with tests of each new scenario and that a prompting `resume` and `status` still show the text
- [x] 1.2 Document it in `docs/configuration.md` and `docs/control-plane.md`; check the text against the spec

## 2. Checks

- [x] 2.1 Run `openspec validate keep-coder-text-out-of-resume-log --strict` and `npm run ci`
