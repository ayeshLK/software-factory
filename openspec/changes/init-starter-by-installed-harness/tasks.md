## 1. Starter and detection

- [x] 1.1 Replace the fixed starter with the three starters (both CLIs, Claude Code only, Codex only), each with the tester bound, in one table in the code
- [x] 1.2 Detect the installed CLIs with the adapters' version commands, in parallel; add `--harness claude|codex|both` that skips detection
- [x] 1.3 With neither CLI and no `--harness`, warn and ask on the terminal; stop with an error naming `--harness` and write nothing on no answer or no terminal; write the chosen starter with a not-found warning otherwise
- [x] 1.4 Name the starter used in the output and add the single-provider note

## 2. The user file and the project file

- [x] 2.1 Read the user file's role bindings without a repository, with the existing error for an unreadable or invalid file
- [x] 2.2 Make the project `init` write only the required roles the user file does not bind (the tester with any bindings), and `{}` when it binds all three; say so in the output when bindings go into a project file
- [x] 2.3 Move the repository lookup after the `--user` branch so `init --user` runs outside a repository; keep the project starter's repository error

## 3. Check before writing

- [x] 3.1 Run the pre-run check with the probe on the effective bindings before writing, with `--no-probe` to skip it
- [x] 3.2 On a failure list role, harness, model and reason; ask whether to write anyway with a terminal, and stop with exit code 2 and no file without one
- [x] 3.3 Create the file with the exclusive-create flag and report an existing file as not overwritten, including when two runs race

## 4. The probe report

- [x] 4.1 Make `run --probe` report whether parallel build is available for the tester's and the coder's bindings, naming the role, harness and what is missing when it is not, without failing the probe

## 5. Tests and docs

- [x] 5.1 Test each starter and the `--harness` override with fake adapters (both, Claude Code only, Codex only, named), and that each starter binds the tester and validates
- [x] 5.2 Test neither installed: an answer writes the starter with a warning, no answer and no terminal stop with exit code 2 and no file
- [x] 5.3 Test the project starter against a user file that binds all, some and none of the roles, including the output note and that `{}` loads
- [x] 5.4 Test the check: every binding passes, one fails with and without a terminal, `--no-probe`, and that a project file with no bindings is checked on the user file's bindings
- [x] 5.5 Test `init --user` outside a repository, the project starter's error there, two concurrent inits, and the probe's parallel-build line
- [x] 5.6 Update `README.md` and `docs/configuration.md` for the starters and options, and check `test/docs.test.ts` and the tests that claim the scenarios of the modified requirement
- [x] 5.7 Run `npm run ci` and `openspec validate --specs --strict`
