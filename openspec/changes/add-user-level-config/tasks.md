## 1. Locations and resolver

- [x] 1.1 Add a function that returns the user's factory directory (`SOFTWARE_FACTORY_HOME` or `~/.software-factory`), taking the environment as a parameter so tests can set it.
- [x] 1.2 Add a configuration resolver that reads the user file and the project file (or the `--config` file in place of the project file), merges by section and by role with lists replaced, validates the merged result with the existing schema, and returns the effective configuration with the source of each layer; read the file once when both resolve to the same real path.
- [x] 1.3 Name the source file in each attributable error (invalid JSON, bad value, incomplete section); for settings missing everywhere, say where configuration can be placed and that `init` writes a starter; when only a legacy `.factory/config.json` exists, say the folder is now `.software-factory`.
- [x] 1.4 Tests: default and relocated user directory; project only; project overrides user; user supplies what the project omits; one role changed; list replaced; required setting missing everywhere; invalid value and invalid JSON naming their file; explicit `--config` replaces only the project layer; same-folder case; the legacy hint; the configuration is read from the checkout and home, not from a run.

## 2. Move the project folder and the user prompts

- [ ] 2.1 Change the schema defaults: `risk.promptDir` to `.software-factory/prompts` and the default sensitive path to `.software-factory/config*`.
- [ ] 2.2 Use the resolver in the CLI for every command that reads configuration (including `prompts show` and the redaction used by export and archive) and change the default project paths and help text.
- [ ] 2.3 Move the default user prompt directory to `<user factory directory>/prompts`; keep the explicit `--user` and test-injected overrides working.
- [ ] 2.4 `init` writes the project starter into `.software-factory/config.json`; `init --user` writes the user file; neither overwrites an existing file.
- [ ] 2.5 Update every test and test support file that writes `.factory/...` (approval, cli, prompts, end-to-end support) and add tests for the default sensitive path, the user prompts location, and that legacy prompt locations are not loaded.

## 3. Visible loosening

- [ ] 3.1 Compute the loosened settings from the user and project layers as the design describes (approval action order, larger budgets, higher risk thresholds, sensitive patterns dropped); nothing when the user does not set the section or the layers are the same file.
- [ ] 3.2 Show them at the plan gate and record them in the trace through the mechanism used for a replaced role prompt; do not block the run.
- [ ] 3.3 Tests: each kind of loosening; stricter or equal settings list nothing; user section unset lists nothing; the plan gate still asks for approval when a project loosens the policy; the trace carries the record.

## 4. Documentation

- [ ] 4.1 Update `docs/configuration.md` (locations, layering and precedence, `SOFTWARE_FACTORY_HOME`, `init --user`, the loosening notice and why it is a warning) and the README.
- [ ] 4.2 Note in `docs/configuration.md` that `.software-factory` replaced `.factory` and why (another tool uses `.factory`).

## 5. Verification and pull request

- [ ] 5.1 Run the full local CI, validate the change and specs with `--strict`, and try the CLI by hand: user-only config, project override, a loosening project against a strict user file, and the home-is-a-repository case in a scratch directory.
- [ ] 5.2 With the maintainer's approval, push the branch and open a pull request with a conventional title (a `feat:` title: this is the first user-visible change for the first release); fix failures until `gate` is green; the maintainer merges.

## 6. After the merge

- [ ] 6.1 Archive this change on a branch and merge it through a pull request so the specs reach `openspec/specs/`.
