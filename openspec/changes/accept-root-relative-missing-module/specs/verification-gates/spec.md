## ADDED Requirements

### Requirement: A root-relative missing module is matched to the declared interface
The red check SHALL count a missing module reported by an absolute path outside the exported copy as a good red only when the path without its leading `/` is a declared interface path, under the usual extension rules, and the importing file named in the error is inside the copy and has a relative import that leads to the same file. Otherwise the run SHALL stop for a person as an environment error.

#### Scenario: Dynamic import of a declared module
- **GIVEN** the interface declares `test/support/global-setup.ts` and `test/a.test.ts` in the exported copy contains `await import("./support/global-setup.js")`
- **WHEN** the error reports `/test/support/global-setup.js` as missing, imported from that test file
- **THEN** the failure counts as a good red

#### Scenario: Static import reported by its root-relative path
- **GIVEN** the interface declares `src/slug.ts` and `test/a.test.ts` in the exported copy calls `vi.mock` and contains `import { slugify } from "../src/slug.js"`
- **WHEN** the error reports `/src/slug.js` as missing, imported from that test file
- **THEN** the failure counts as a good red

#### Scenario: Import without an extension
- **GIVEN** the interface declares `src/slug.ts` and `test/a.test.ts` in the exported copy contains `await import("../src/slug")`
- **WHEN** the error reports `/src/slug` as missing, imported from that test file
- **THEN** the failure counts as a good red

#### Scenario: Root-relative path not declared
- **GIVEN** the interface declares `src/slug.ts` and `test/a.test.ts` in the exported copy contains `await import("../src/other.js")`
- **WHEN** the error reports `/src/other.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: Path on disk that ends in a declared path
- **GIVEN** the interface declares `src/slug.ts` and the importing test file in the exported copy contains a relative import that leads to it
- **WHEN** the error reports `/home/me/other/src/slug.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: Path on disk that equals a declared path
- **GIVEN** the interface declares `src/slug.ts` and the only import of a slug module in the importing test file is `await import("/src/slug.js")`
- **WHEN** the error reports `/src/slug.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: File served from outside the project root
- **GIVEN** the interface declares `src/slug.ts` and the importing test file in the exported copy contains a relative import that leads to it
- **WHEN** the error reports `/@fs/src/slug.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: Test root in a subfolder
- **GIVEN** the interface declares `src/slug.ts` and `packages/app/test/a.test.ts` in the exported copy contains `await import("../src/slug.js")`
- **WHEN** the error reports `/src/slug.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: Import path built at run time
- **GIVEN** the interface declares `src/slug.ts` and the importing test file in the exported copy loads it only with `import(name)`, where `name` is a variable set to `"../src/slug.js"`
- **WHEN** the error reports `/src/slug.js` as missing, imported from that test file
- **THEN** the run stops for a person as an environment error

#### Scenario: No importing file in the error
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug.js` as missing without naming an importing file
- **THEN** the run stops for a person as an environment error

#### Scenario: Importing file outside the copy or unreadable
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug.js` as missing, imported from a file that does not exist or whose real path is outside the exported copy
- **THEN** the run stops for a person as an environment error
