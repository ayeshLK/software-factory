# terminal-output Specification

## Purpose

Defines how the CLI decides whether to use colour, removes terminal control sequences from text it did not write, and renders Markdown that arrives in parts.

## Requirements

### Requirement: Colour decision
The CLI SHALL use colour on a stream only when the stream is a terminal and `NO_COLOR` is unset or empty. Without colour, every style function SHALL return its input unchanged.

#### Scenario: Terminal without NO_COLOR
- **WHEN** the stream's `isTTY` is true and `NO_COLOR` is unset or an empty string
- **THEN** colour is enabled

#### Scenario: NO_COLOR set
- **WHEN** the stream's `isTTY` is true and `NO_COLOR` is any non-empty string, including `0`
- **THEN** colour is disabled

#### Scenario: Not a terminal
- **WHEN** the stream's `isTTY` is false or missing
- **THEN** colour is disabled

#### Scenario: Styles with colour
- **WHEN** a style is created with colour and each of its functions is applied to a text
- **THEN** the results use these SGR codes: `user` 36, `planner` 1 and 35, `success` 32, `warning` 33, `failure` 31, `dim` 2, `bold` 1, `italic` 3 and `code` 34, and each result contains the text and ends its own styling

#### Scenario: Styles without colour
- **WHEN** a style is created without colour and each of its functions is applied to a text
- **THEN** each returns exactly that text

### Requirement: Control sequences are removed
Text cleaning SHALL remove complete CSI, OSC and other escape sequences, and then every remaining C0 and C1 control character and DEL, except newline and tab. A sequence SHALL NOT extend past the end of its line.

#### Scenario: Complete sequences
- **WHEN** a text contains a colour sequence, a cursor sequence, and an OSC title sequence ended by BEL or by ESC and a backslash
- **THEN** the sequences are removed whole and the text around them is unchanged

#### Scenario: Single control characters
- **WHEN** a text contains carriage return, backspace, BEL, DEL and a C1 character, as well as newlines and tabs
- **THEN** only the newlines, the tabs and the printable text remain

#### Scenario: Sequence that never ends
- **WHEN** a line contains an OSC sequence with no terminator and another line follows
- **THEN** the control characters are removed, the rest of that line is kept as text, and the next line is unchanged

### Requirement: Streamed Markdown with colour
With colour, the Markdown writer SHALL style headings, bold, italic, inline code, fenced code blocks, list items and links, and SHALL give the same visible text however the source is split into parts. Every other construct, and any marker nested inside a styled element, SHALL be written as it is in the source.

#### Scenario: Table rows
- **WHEN** a line that starts with `|` holds inline markers
- **THEN** the markers are kept, though Wrapping may still break the line

#### Scenario: Table without outer pipes
- **WHEN** a table row does not start with `|`
- **THEN** it is treated as prose, so its inline markers are styled

#### Scenario: Headings
- **WHEN** a line starts with one to six `#` characters and a space
- **THEN** the rest of the line is written in bold without the `#` characters

#### Scenario: Bold, italic and code
- **WHEN** a line contains `**a b**`, `*c*`, `_d_` and `` `e` ``
- **THEN** `a b` is bold, `c` and `d` are italic, `e` has the code style, and their markers are not shown

#### Scenario: Links
- **WHEN** a line contains `[docs](https://example.com/a)`
- **THEN** it is shown as `docs (https://example.com/a)`

#### Scenario: List items
- **WHEN** lines start with `- `, `* `, `+ ` or `1. `, with or without leading spaces
- **THEN** the first three markers are shown as `•`, the number is kept, and the leading spaces are kept

#### Scenario: Fenced code block
- **WHEN** a block between two lines of three backticks, the first with a language name, contains `**x**` and `# y`
- **THEN** its content lines are shown in the code style with their characters unchanged, and the two fence lines are not shown

#### Scenario: Text that is not a marker
- **WHEN** a line contains `snake_case_name`, `2 * 3 * 4`, `__init__` or an opening `**` or backtick that is never closed on that line
- **THEN** the line is written as it is in the source

#### Scenario: Element split between parts
- **WHEN** a source that uses all seven elements is written one character at a time
- **THEN** the visible text and the styled words are the same as when it is written in one part

### Requirement: Streamed Markdown without colour
Without colour, the Markdown writer SHALL write the source with its Markdown markers, and SHALL still remove control sequences, indent and wrap.

#### Scenario: Source kept
- **WHEN** a source that uses all seven elements is written without colour, without an indent and without a column count
- **THEN** the output equals the source and contains no escape character

#### Scenario: Cleaned and indented
- **WHEN** a source with an escape sequence is written without colour and with an indent of two spaces
- **THEN** the sequence is removed and every line that is not empty starts with two spaces

### Requirement: What the writer holds back
The Markdown writer SHALL write text as it arrives and SHALL hold back only what it needs to decide how to write it: an unfinished inline element, line marker or escape sequence, a partial word when wrapping, and the first half of a surrogate pair. Nothing but the first half of a surrogate pair and the state of an open code block SHALL be carried past the end of a line. Ending the writer SHALL write what is held and SHALL NOT add a newline.

#### Scenario: Escape sequence split between parts
- **WHEN** an escape sequence is cut at any point between two parts
- **THEN** no piece of the sequence appears in the output

#### Scenario: Unfinished escape sequence
- **WHEN** a part ends inside an OSC sequence that has no terminator, and later parts contain text, a newline and another line
- **THEN** the held text is written without control characters once the newline arrives, and the next line is written normally

#### Scenario: End with held text
- **WHEN** the writer is ended after `see **this`
- **THEN** the output is `see **this` with no newline added

#### Scenario: Partial words without wrapping
- **WHEN** no column count is given and a part ends in the middle of a plain word
- **THEN** that part of the word is written at once

#### Scenario: Surrogate pair split between parts
- **WHEN** a part ends with the first half of a surrogate pair and the next part starts with the second half, with or without a column count
- **THEN** the two halves are written together in one call

### Requirement: Wrapping
With a column count of 20 or more, the Markdown writer SHALL wrap prose between words so that no line, including its indent, has more code points than the column count, unless a single word is longer. Styling codes and hidden markers SHALL NOT count. Display width SHALL NOT be considered. A list item's continuation lines SHALL align under its text. A word that fits the line but not the space after that indent SHALL start further left, so that the line stays within the column count.

#### Scenario: Wrap between words
- **WHEN** a paragraph longer than the column count is written with an indent of two spaces
- **THEN** it is broken only at spaces, every resulting line starts with the indent, and no line has more code points than the column count

#### Scenario: No column count or a narrow terminal
- **WHEN** the column count is missing or is 19
- **THEN** no line break is added to the source, while a column count of 20 does wrap

#### Scenario: Long word
- **WHEN** a word is longer than the column count
- **THEN** it is written whole on its own line

#### Scenario: Code points are counted
- **WHEN** a line of words made of characters outside the basic plane has exactly as many code points as the column count, indent included
- **THEN** it is not wrapped, and with one more code point it is

#### Scenario: Split does not move the wrap
- **WHEN** the same text with surrogate pairs near the wrap point is written in one part, and again split inside each pair
- **THEN** both outputs are identical

#### Scenario: Code block lines
- **WHEN** a code block line is longer than the column count, with or without colour
- **THEN** it is indented and not wrapped

#### Scenario: Long table row or block quote
- **WHEN** a table row or block quote is longer than the column count, with or without colour
- **THEN** it is wrapped like prose, so its line layout is not kept

#### Scenario: Wrapped list item
- **WHEN** a list item is longer than the column count and each of its words fits after the marker
- **THEN** its continuation lines align under the first character of the item's text

#### Scenario: Styling does not count
- **WHEN** a paragraph with bold and code elements is wrapped with colour
- **THEN** the breaks fall where they would for the visible text alone
