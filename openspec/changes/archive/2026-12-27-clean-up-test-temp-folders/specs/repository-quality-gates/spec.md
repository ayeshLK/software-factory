## ADDED Requirements

### Requirement: Test runs remove their temporary files
A run of the test suite SHALL place the temporary files of its tests, including the throwaway user data directory, in a single folder named `software-factory-tests-` plus a random suffix inside the system temp directory, and SHALL remove that folder when the run ends, whatever the test result. When `SOFTWARE_FACTORY_KEEP_TEST_TMP` is `1`, the run SHALL keep the folder and print its path. A failure to remove the folder SHALL be reported as a warning and SHALL NOT change the test result.

#### Scenario: Tests share one temporary folder
- **WHEN** a test asks for the system temp directory or the user data directory during a run
- **THEN** both are inside that run's single `software-factory-tests-` folder

#### Scenario: Passing run
- **WHEN** a run whose tests create temporary folders without removing them ends with every test passing
- **THEN** neither the run's folder nor any folder the tests created remains in the system temp directory, and the run exits with code 0

#### Scenario: Failing run
- **WHEN** a run whose tests create temporary folders without removing them ends with a failing test
- **THEN** neither the run's folder nor any folder the tests created remains in the system temp directory, and the run exits with a non-zero code

#### Scenario: Folder kept on request
- **WHEN** a run ends with `SOFTWARE_FACTORY_KEEP_TEST_TMP` set to `1`
- **THEN** the run's folder and the files the tests created in it remain, and the run's output contains the folder's path

#### Scenario: Removal fails
- **WHEN** the run's folder cannot be removed at the end of a run
- **THEN** a warning containing the folder's path is printed and the cleanup finishes without an error

#### Scenario: Variable is documented
- **WHEN** a contributor reads `CONTRIBUTING.md`
- **THEN** it names `SOFTWARE_FACTORY_KEEP_TEST_TMP` and says that it keeps a test run's temporary folder
