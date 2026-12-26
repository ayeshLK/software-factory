// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { stripControls, type Style } from "./style.js";

export interface MarkdownOptions {
  style: Style;
  indent?: string;
  columns?: number;
}

export interface MarkdownWriter {
  write(text: string): void;
  end(): void;
}

// Below this many columns, nothing wraps.
const MIN_COLUMNS = 20;
const LIST_MARKER = /^([-*+•]|\d+\.)$/;

type Styled = (text: string) => string;

interface Fragment {
  text: string;
  styled?: Styled;
}

// Stands for the text between a style's codes. Cleaned text never holds it.
const MARK = String.fromCharCode(0);

export function createMarkdownWriter(
  options: MarkdownOptions & { write(text: string): void },
): MarkdownWriter {
  const { style, indent = "", columns = 0 } = options;
  const width = columns >= MIN_COLUMNS ? columns : 0;
  const margin = length(indent);
  let raw = ""; // input that may end inside an escape sequence
  let surrogate = ""; // first half of a surrogate pair
  let out = "";
  let atLineStart = true;

  let line = ""; // the current source line, as far as it has arrived
  let pos = 0; // how much of it has been written
  let kind: "start" | "inline" | "heading" | "code" | "literal" | "fence" | "closing" = "start";
  let fence = 0; // backticks that opened the code block, 0 outside one
  let tildes = 0; // the same for a tilde block, which is written as it is
  // A code line's newline is held: before a closing fence it is not written.
  let held = false;
  let reset = ""; // closes the style of a heading or code line that is still open

  // Wrapping: the output line so far, and what waits for the end of a word.
  let column = margin; // code points written on it
  let words = 0; // words written from the current source line
  let item = false; // the source line starts with a list marker
  let hang = 0; // further indent of a list item's continuation lines
  let spaces: Fragment[] = [];
  let word: Fragment[] = [];

  const put = (text: string, styled?: Styled): void => {
    if (!text) return;
    if (atLineStart && text !== "\n") out += indent;
    out += styled ? styled(text) : text;
    atLineStart = text.endsWith("\n");
  };

  const putAll = (fragments: Fragment[]): void => {
    for (const { text, styled } of fragments) put(text, styled);
    column += measure(fragments);
  };

  const putWord = (): void => {
    if (!word.length) return;
    const size = measure(word);
    if (words === 1 && item) hang = column + measure(spaces) - margin;
    if (column + measure(spaces) + size > width) {
      if (words) {
        const under = Math.max(0, Math.min(hang, width - margin - size));
        put("\n");
        put(" ".repeat(under));
        column = margin + under;
        spaces = [];
      } else {
        // Leading spaces give way, so that no empty line is made of them.
        spaces = [{ text: " ".repeat(Math.max(0, width - column - size)) }];
      }
    }
    putAll(spaces);
    putAll(word);
    if (!words) item = LIST_MARKER.test(word.map((part) => part.text).join(""));
    words++;
    spaces = [];
    word = [];
  };

  // Writes what waits, and starts counting a new line.
  const finishLine = (): void => {
    putWord();
    if (column + measure(spaces) <= width) putAll(spaces);
    spaces = [];
    column = margin;
    words = hang = 0;
    item = false;
  };

  const emit = (text: string, styled?: Styled): void => {
    // Code block and fence lines are never wrapped.
    const unwrapped = kind === "code" || kind === "fence";
    if (!width || (unwrapped && text !== "\n")) return put(text, styled);
    for (const part of text.split(/(\n| +)/)) {
      if (!part) continue;
      if (part === "\n") {
        finishLine();
        put(part);
      } else if (part.startsWith(" ")) {
        putWord();
        spaces.push({ text: part, styled });
      } else word.push({ text: part, styled });
    }
  };

  const closeStyle = (): void => {
    out += reset;
    reset = "";
  };

  const release = (): void => {
    if (held) emit("\n");
    held = false;
  };

  // Decides what the line is, once enough of it has arrived.
  const startLine = (complete: boolean): void => {
    if (tildes) {
      kind = "literal";
      return;
    }
    if (fence) {
      const closing = /^ *(`{3,})[ \t]*$/.exec(line);
      if (!complete && (closing || /^ *`{0,2}$/.test(line))) return;
      if (closing && closing[1]!.length >= fence) {
        fence = 0;
        // After a code line, the fence line's own newline ends the block.
        kind = held ? "closing" : "fence";
        held = false;
      } else {
        release();
        kind = "code";
      }
      return;
    }
    const opening = /^ *(`{3,})[^`]*$/.exec(line);
    if (opening) {
      if (!complete) return;
      fence = opening[1]!.length;
      kind = "fence";
      return;
    }
    if (!complete && /^(#{1,6}| *`{0,2}| *~{1,2}| *([-*+]|\d+\.?))$/.test(line)) return;
    // The line that opens a tilde block is written as it is, like the block.
    if (/^ *~{3}/.test(line)) {
      kind = "literal";
      return;
    }

    const heading = /^#{1,6} /.exec(line);
    const item = /^( *)([-*+]|\d+\.) /.exec(line);
    if (heading) {
      pos = heading[0].length;
      kind = "heading";
    } else if (/^ *[>|]/.test(line)) {
      kind = "literal"; // block quotes and tables
    } else if (item) {
      // "- - -" and "* * *" are rules, not list items.
      if (!complete && /^ *[-*][-* ]*$/.test(line)) return;
      if (/^ *([-*])( *\1){2,} *$/.test(line)) kind = "literal";
      else {
        const marker = item[2]!;
        emit(`${item[1]!}${/\d/.test(marker) ? marker : "•"} `);
        pos = item[0].length;
        kind = "inline";
      }
    } else kind = "inline";
  };

  // Follows tilde blocks, once a line is complete.
  const trackTildes = (): void => {
    const run = /^ *(~{3,})(.*)$/.exec(line);
    if (fence || !run) return;
    const length = run[1]!.length;
    if (!tildes) tildes = length;
    else if (length >= tildes && /^[ \t]*$/.test(run[2]!)) tildes = 0;
  };

  const advance = (complete: boolean): void => {
    if (kind === "start") startLine(complete);
    if (kind === "start" || kind === "fence" || kind === "closing") return;
    if (kind === "inline") {
      while (pos < line.length) {
        const next = inline(line, pos, complete, style);
        if (!next) return; // the element is unfinished
        emit(next.text, next.styled);
        pos = next.end;
      }
      return;
    }
    const text = line.slice(pos);
    pos = line.length;
    if (!text) return;
    // A wrapped heading is styled word by word, so that no style crosses a break.
    if (kind === "heading" && width) return emit(text, style.bold);
    const styled = kind === "code" ? style.code : kind === "heading" ? style.bold : undefined;
    if (!styled || reset) return emit(text);
    // The style is opened once for the line, however many parts the line comes in.
    const [open, close] = styled(MARK).split(MARK) as [string, string];
    reset = close;
    emit(text, (part) => open + part);
  };

  // Without colour the source is written as it is, but wrapping still has to
  // tell code block lines from prose.
  const advancePlain = (complete: boolean): void => {
    if (kind === "start") {
      if (tildes) kind = "literal";
      else if (fence) kind = "code";
      // A line of backticks is a fence only if no other backtick follows.
      else if (!complete && /^ *(`{0,2}$|```)/.test(line)) return;
      else kind = /^ *```+[^`]*$/.test(line) ? "fence" : "literal";
    }
    emit(line.slice(pos));
    pos = line.length;
  };

  const endPlainLine = (): void => {
    const run = /^ *(`{3,})(.*)$/.exec(line);
    if (kind === "fence") fence = run![1]!.length;
    else if (kind === "code" && run && run[1]!.length >= fence && /^[ \t]*$/.test(run[2]!)) {
      fence = 0;
    }
    trackTildes();
    emit("\n");
  };

  const feed = (text: string): void => {
    if (!style.color && !width) {
      for (const part of text.split(/(\n)/)) emit(part);
      return;
    }
    for (const part of text.split(/(\n)/)) {
      if (part !== "\n") {
        if (!part) continue;
        line += part;
        if (style.color) advance(false);
        else advancePlain(false);
        continue;
      }
      if (style.color) {
        advance(true);
        trackTildes();
        closeStyle();
        if (kind === "code") held = true;
        else if (kind !== "fence") emit("\n");
      } else {
        advancePlain(true);
        endPlainLine();
      }
      line = "";
      pos = 0;
      kind = "start";
    }
  };

  const flush = (): void => {
    if (out) options.write(out);
    out = "";
  };

  return {
    write(text) {
      raw += text;
      const cut = unfinishedSequence(raw);
      let clean = surrogate + stripControls(raw.slice(0, cut));
      raw = raw.slice(cut);
      surrogate = "";
      const last = clean.charCodeAt(clean.length - 1);
      if (last >= 0xd800 && last <= 0xdbff) {
        surrogate = clean.slice(-1);
        clean = clean.slice(0, -1);
      }
      feed(clean);
      flush();
    },
    end() {
      feed(surrogate + stripControls(raw));
      raw = surrogate = "";
      if (line) (style.color ? advance : advancePlain)(true);
      closeStyle();
      release();
      finishLine();
      line = "";
      pos = 0;
      kind = "start";
      fence = tildes = 0;
      flush();
    },
  };
}

export function renderMarkdown(text: string, options: MarkdownOptions): string {
  let result = "";
  const writer = createMarkdownWriter({ ...options, write: (part) => (result += part) });
  writer.write(text);
  writer.end();
  return result;
}

// The number of code points.
function length(text: string): number {
  return [...text].length;
}

// A surrogate pair counts once, even if its halves are in two fragments.
function measure(fragments: Fragment[]): number {
  return length(fragments.map((part) => part.text).join(""));
}

interface Piece {
  text: string;
  end: number;
  styled?: (text: string) => string;
}

const WORD_BEFORE = /[\p{L}\p{N}]$/u;
const WORD_AFTER = /^[\p{L}\p{N}]/u;

// The next piece of a line from `start`, or undefined if more of the line is
// needed to tell what it is. An element that never closes is written as it is.
function inline(line: string, start: number, complete: boolean, style: Style): Piece | undefined {
  const literal = (end: number): Piece => ({ text: line.slice(start, end), end });
  const unclosed = (end: number) => (complete ? literal(end) : undefined);
  const char = line[start]!;

  const plain = line.slice(start).search(/[\\`*_[]/);
  if (plain !== 0) return literal(plain < 0 ? line.length : start + plain);

  if (char === "\\") {
    if (start + 1 === line.length) return unclosed(line.length);
    return literal(start + ("\\`*_[".includes(line[start + 1]!) ? 2 : 1));
  }
  if (char === "[") return link(line, start, complete);

  const runEnd = (from: number) => {
    let end = from;
    while (line[end] === char) end++;
    return end;
  };
  const open = runEnd(start);
  const length = open - start;
  if (open === line.length) return unclosed(open);
  if (/\s/.test(line[open]!)) return literal(open);
  if (char === "*" && length > 2) return literal(open);
  if (char === "_" && (length > 1 || WORD_BEFORE.test(line.slice(0, start).slice(-2)))) {
    return literal(open);
  }

  for (let at = findMarker(line, char, open); at >= 0; ) {
    const end = runEnd(at);
    // In "**a *b***" the closing run of three also closes the nested marker,
    // which belongs to the text.
    const nested =
      char === "*" && end - at === 3 && opensRun(line.slice(open, at), 3 - length) ? 3 - length : 0;
    if (end - at - nested === length && (char === "`" || !/[\s\\]/.test(line[at - 1]!))) {
      // The run may still grow, or a letter may follow.
      if (end === line.length && !complete) return undefined;
      if (char !== "_" || !WORD_AFTER.test(line.slice(end, end + 2))) {
        const styled = char === "`" ? style.code : length === 2 ? style.bold : style.italic;
        return { text: line.slice(open, at + nested), end, styled };
      }
    }
    at = findMarker(line, char, end);
  }
  // After an unclosed "**" or backtick, the rest of the line is written as it is.
  return unclosed(char === "`" || length === 2 ? line.length : open);
}

// Where `char` next appears outside inline code, whose markers are text. -1 if
// it does not, or if a backtick on the way is not closed.
function findMarker(line: string, char: string, from: number): number {
  if (char === "`") return line.indexOf(char, from);
  for (let at = from; at < line.length; at++) {
    if (line[at] === char) return at;
    if (line[at] !== "`" || line[at - 1] === "\\") continue;
    let after = at;
    while (line[after] === "`") after++;
    const length = after - at;
    at = after - 1;
    // A backtick before a space opens nothing.
    if (/\s/.test(line.charAt(after))) continue;
    const close = [...line.slice(after).matchAll(/`+/g)].find((run) => run[0].length === length);
    if (!close) return -1;
    at = after + close.index + length - 1;
  }
  return -1;
}

// Whether the text has a run of exactly `length` asterisks that could open an element.
function opensRun(text: string, length: number): boolean {
  return [...text.matchAll(/\*+(?=[^\s*])/g)].some((run) => run[0].length === length);
}

function link(line: string, start: number, complete: boolean): Piece | undefined {
  const bracket: Piece = { text: "[", end: start + 1 };
  const unclosed = complete ? bracket : undefined;
  // A link's text does not start with a space.
  if (/\s/.test(line.charAt(start + 1))) return bracket;
  let close = start + 1;
  while (close < line.length && line[close] !== "[" && line[close] !== "]") close++;
  if (close === line.length) return unclosed;
  const text = line.slice(start + 1, close);
  if (line[close] === "[" || !text) return bracket;
  if (close + 1 === line.length) return unclosed;
  if (line[close + 1] !== "(") return bracket;

  let depth = 0;
  for (let at = close + 2; at < line.length; at++) {
    const char = line[at]!;
    if (/\s/.test(char)) return bracket;
    if (char === "(") depth++;
    if (char !== ")" || depth-- > 0) continue;
    const address = line.slice(close + 2, at);
    if (!address) return bracket;
    // An image is written as it is.
    const image = line[start - 1] === "!";
    return { text: image ? line.slice(start, at + 1) : `${text} (${address})`, end: at + 1 };
  }
  return unclosed;
}

// Where an escape sequence that later text could still complete begins, or the
// length of the text. It mirrors the sequences that `stripControls` removes.
function unfinishedSequence(text: string): number {
  for (let at = 0; at < text.length; ) {
    const end = sequenceEnd(text, at);
    if (end === undefined) return at;
    at = end;
  }
  return text.length;
}

// The index after the sequence at `at` (or after the one character, if there is
// none), or undefined if the text stops inside it.
function sequenceEnd(text: string, at: number): number | undefined {
  const none = at + 1;
  let code = text.charCodeAt(at);
  let i = at + 1;
  if (code === 0x1b) {
    if (i === text.length) return undefined;
    // The two-byte form of a C1 introducer is that character minus 0x40.
    const next = text[i]!;
    if ("[]PX^_".includes(next)) {
      code = next.charCodeAt(0) + 0x40;
      i++;
    } else {
      while (within(text, i, " ", "/")) i++;
      if (i === text.length) return undefined;
      return within(text, i, "0", "~") ? i + 1 : none;
    }
  }
  if (code === 0x9b) {
    while (within(text, i, "0", "?")) i++;
    while (within(text, i, " ", "/")) i++;
    if (i === text.length) return undefined;
    return within(text, i, "@", "~") ? i + 1 : none;
  }
  if (![0x90, 0x98, 0x9d, 0x9e, 0x9f].includes(code)) return none;
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x9c || (c === 0x07 && code === 0x9d)) return i + 1;
    if (c === 0x0a) return none;
    if (c === 0x1b) {
      if (i + 1 === text.length) return undefined;
      return text[i + 1] === "\\" ? i + 2 : none;
    }
  }
  return undefined;
}

function within(text: string, at: number, low: string, high: string): boolean {
  const char = text[at];
  return char !== undefined && char >= low && char <= high;
}
