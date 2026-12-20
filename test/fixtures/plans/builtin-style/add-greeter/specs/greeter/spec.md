# Greeter

### Requirement: Greet by name
The service SHALL answer a greeting request with a greeting that contains the given name.

#### Scenario: Name given
- **WHEN** a client requests a greeting for "Ada"
- **THEN** the response contains "Hello, Ada"

#### Scenario: No name given
- **WHEN** a client requests a greeting without a name
- **THEN** the response contains "Hello, world"
