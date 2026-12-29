## Risk

high. The code change is small, but it loosens a safety gate that every task with an interface passes through.

## Context

`classifyRed` in `src/pipeline/parallel.ts` reads the output of the failed commands, and `namesDeclaredFile` decides whether a missing module is a declared one. It rejects every absolute path outside the exported copy.

Read in the source of Vitest 5.1.2 and Vite 8.4.4:

- Vitest gives the test file an address without the project root, such as `/test/a.test.ts` (`normalizeResolvedIdToUrl`).
- Vite's module runner joins a relative dynamic import to that address (`dynamicRequest`), so the missing file is reported as `/test/support/global-setup.js`. An absolute import is reported unchanged.
- Vitest's error is `Cannot find module '<path>' imported from <file>`, where the file is an absolute path on disk without quotes. One Vite error puts the file in quotes.

## Goals / Non-Goals

**Goals:** accept the expected failure in its root-relative form.

**Non-Goals:** a Vitest root in a subfolder, other error formats, new settings.

## Decisions

- **Match the whole path, not its end.** A path on disk such as `/home/me/other/src/slug.js` ends in a declared path but is another file.
- **Do not read the importing file.** A first version required it to import the same path. Telling an import from a comment, a string or a method call without a parser kept failing on new cases, and a parser is not worth a dependency.
- **Accept only Vitest's message.** an `Error:` line with those words and, under it, a code-frame line naming a file from the project root, which may be the importer's caller. The whole frame is read as the path unless nothing at all is there, and only then is one leading function name dropped. Both must be files; Node, other runners and bundlers print something else and are handled as before. The whole importer path and the framed one are resolved, without reading either, and both real paths must be in the copy. Colors are stripped first. If Vitest changes its layout, the run stops for a person.
- **Keep `/@fs/` a stop.** Vite uses it for files on disk.
- **Accept only with an exported copy.** Without one there is no project root to speak of, as before.
- **Do not check whether the path exists on disk.** The module is missing in every case, and the answer would depend on the machine.

## Risks / Trade-offs

- A real file path at the root of the disk that equals a declared path would count as red → unlikely, and the task still needs its tests to pass on the finished code.

## Verification

- ci: `npm run ci`

## Setup

- install: `npm ci`

## Assumptions

- The live failures, including the `vi.mock` one, are as the background note reports; they were not rerun while planning.
- Other Vitest versions use the same error wording. If one does not, the new rule does not apply and the failure is handled as it is today.
