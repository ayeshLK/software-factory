## Risk

high. The code change is small, but it loosens a safety gate that every task with an interface passes through.

## Context

`classifyRed` in `src/pipeline/parallel.ts` reads the output of the failed commands, and `namesDeclaredFile` decides whether a missing module is a declared one. It rejects every absolute path outside the exported copy.

Read in the source of Vitest 5.1.2 and Vite 8.4.4:

- Vitest gives the test file an address without the project root, such as `/test/a.test.ts` (`normalizeResolvedIdToUrl`).
- Vite's module runner joins a relative dynamic import to that address (`dynamicRequest`), so the missing file is reported as `/test/support/global-setup.js`. An absolute import is reported unchanged.
- Vitest's error is `Cannot find module '<path>' imported from <file>`, where the file is an absolute path on disk without quotes. One Vite error puts the file in quotes.

## Goals / Non-Goals

**Goals:** accept the expected failure in its root-relative form, and stop the run whenever the evidence is unclear.

**Non-Goals:** a Vitest root in a subfolder, import paths built at run time, other error formats, new settings.

## Decisions

- **Match the whole path, not its end.** A path on disk such as `/home/me/other/src/slug.js` ends in a declared path but is another file.
- **Also require the importing file to agree.** The path alone cannot tell the project root from the disk root or from a subfolder root; the import text and its folder can.
- **Take the importing file from the text right after the missing module, up to the end of that line, with optional quotes.** Each reported module is then checked against its own importer, and paths with spaces work.
- **Compare real paths to decide that the importing file is inside the copy.** A linked `node_modules` or other link must not count as the copy.
- **Look only for a quoted relative path directly after `from`, `import` or `import(`.** A path in any other string is not an import, and a full parser is not worth a dependency.
- **Resolve the import from the importing file's folder and compare it with the same declared entry, using the existing extension rules.** Both conditions must name one file.
- **Stop the run when the importing file is missing from the error, outside the copy or unreadable.** This is what happens today, so doubt never loosens the gate.
- **Leave the reason and evidence text as they are.** The importing file's contents must never reach the trace.
- **Do not read the root from Vitest's `RUN` line.** The factory keeps only the end of long output, so the line can be missing.
- **Do not check whether the path exists on disk.** The module is missing in every case, and the answer would depend on the machine.

## Risks / Trade-offs

- An importing file could hold both a matching relative import and an unrelated absolute one → the red check could pass wrongly, but the task still needs its tests to pass on the finished code.
- An import form the text search does not know stops the run → the same result as today.

## Verification

- ci: `npm run ci`

## Setup

- install: `npm ci`

## Assumptions

- The live failures, including the `vi.mock` one, are as the background note reports; they were not rerun while planning.
- Other Vitest versions use the same error wording. If one does not, the new rule does not apply and the failure is handled as it is today.
