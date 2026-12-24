## ADDED Requirements

### Requirement: The removed policy setting is rejected
The factory SHALL refuse to load a configuration in which any layer sets `policy`, and the error SHALL name the file that sets it and say that the setting was removed and should be deleted.

#### Scenario: Project file still sets policy
- **WHEN** the project configuration file contains a `policy` section
- **THEN** the factory refuses to start and the error names the project file, the `policy` setting, and says to delete it

#### Scenario: User file still sets policy
- **WHEN** the user configuration file contains a `policy` section
- **THEN** the error names the user file

#### Scenario: Starter file
- **WHEN** `init` writes a starter configuration
- **THEN** the file has no `policy` section and loads without error

## MODIFIED Requirements

### Requirement: The merged result is validated and errors name their source
The factory SHALL validate the merged configuration against the configuration schema before any run starts, SHALL report each problem with the setting's path, and SHALL name the file a problem came from when it can be attributed to one.

#### Scenario: Required setting missing everywhere
- **WHEN** no layer sets the role bindings
- **THEN** the factory refuses to start, names the missing settings and says where configuration can be placed and that `init` writes a starter

#### Scenario: Invalid value in one file
- **WHEN** the project file sets a role binding to an unknown harness
- **THEN** the error names the project file and the setting

#### Scenario: Unreadable file
- **WHEN** a configuration file is not valid JSON
- **THEN** the error names that file
