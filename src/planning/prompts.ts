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

// The planner's rules and role live in src/prompts (core layer) and assets/prompts. This is the run input.
export function plannerPrompt(idea: string, feedback?: string): string {
  return `USER REQUEST: ${idea}${feedback ? `\n\nYour previous attempt failed the factory's checks. Fix these problems in the same change and do not create another one:\n${feedback}` : ""}`;
}
