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

import { stripControls } from "../terminal/style.js";

export const MAX_TITLE = 100;

/** Remove what is never part of a title: terminal control characters, tabs and surrounding whitespace. */
export function cleanTitle(text: string): string {
  return stripControls(text).replace(/\t/g, "").trim();
}

/** Clean a run title and judge whether it can be used. A title that is too long is never cut. */
export function usableTitle(text: string | undefined): { title: string; problem?: never } | { problem: string; title?: never } {
  const title = cleanTitle(text ?? "");
  if (!title) return { problem: "the plan has no title" };
  if (/[\n\u2028\u2029]/.test(title)) return { problem: "the title has more than one line" };
  const length = [...title].length;
  if (length > MAX_TITLE) return { problem: `the title has ${length} characters; the limit is ${MAX_TITLE}` };
  return { title };
}
