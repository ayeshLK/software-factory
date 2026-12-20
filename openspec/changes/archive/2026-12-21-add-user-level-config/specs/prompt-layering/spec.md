## MODIFIED Requirements

### Requirement: Override locations and precedence
The factory SHALL load role prompt overrides from built-in defaults, the `prompts` folder of the user's factory directory (`~/.software-factory/prompts` unless `SOFTWARE_FACTORY_HOME` names another) and the project's prompt directory (`.software-factory/prompts` unless configured), with project over user over built-in.

#### Scenario: Project overrides user
- **WHEN** both user and project provide a coder prompt
- **THEN** the project's is used

#### Scenario: User prompts location
- **WHEN** a coder prompt exists in the user's factory directory and the project has none
- **THEN** the user's prompt is used

#### Scenario: Legacy prompt locations are not read
- **WHEN** prompts exist only under the former `~/.config/software-factory/prompts` or the project's `.factory/prompts`
- **THEN** they are not loaded
