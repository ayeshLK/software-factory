# Spec Delta

## ADDED Requirements

### Requirement: A root-relative missing module is matched to the declared interface
The red check SHALL count a missing module reported by an absolute path outside the exported copy as a good red only when Vitest reports it about an importing file in the copy, the whole path without its leading `/` is a declared interface path under the usual extension rules, and it does not start with `/@fs/`. Otherwise the run SHALL stop for a person as an environment error.

#### Scenario: Declared path reported from the root
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** Vitest prints `Error: Cannot find module '/src/slug.js' imported from <file>` and, under it, a code-frame line naming a file from the project root, where the real paths of both files are inside the copy
- **THEN** the failure counts as a good red

#### Scenario: Path without an extension
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug` as missing
- **THEN** the failure counts as a good red

#### Scenario: Path not declared
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/other.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: Path on disk that ends in a declared path
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/home/me/other/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: File served from outside the project root
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/@fs/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error

#### Scenario: Another runner's message
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** a bundler reports `Could not resolve "/src/slug.js"`
- **THEN** the run stops for a person as an environment error

#### Scenario: Node's own report
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** Node reports `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/src/slug.js' imported from` a file in the copy
- **THEN** the run stops for a person as an environment error

#### Scenario: Importing file outside the copy
- **GIVEN** the interface declares `src/slug.ts`
- **WHEN** the error reports `/src/slug.js` as missing, imported from a file outside the exported copy
- **THEN** the run stops for a person as an environment error

#### Scenario: No exported copy
- **GIVEN** the red check has no exported copy
- **WHEN** the error reports `/src/slug.js` as missing
- **THEN** the run stops for a person as an environment error
