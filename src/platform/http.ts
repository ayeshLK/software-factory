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

import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";

export async function listen({ port, handler }: { port: number; handler: RequestListener }): Promise<{
  port: number;
  close(): Promise<void>;
}> {
  const server = createServer(handler);
  const host = "127.0.0.1";
  await once(server.listen({ port, host }), "listening");

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a bound TCP address");
  }

  return {
    port: address.port,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
