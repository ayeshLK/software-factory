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

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Json {
  [key: string]: Json | string | number | boolean | string[] | undefined;
}
const json = (path: string): Json => JSON.parse(readFileSync(path, "utf8")) as Json;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});

// These settings decide what version the first release gets and how later ones are
// bumped. A silent change here could publish 1.0.0 by accident, so they are pinned.
describe("release configuration", () => {
  const config = json("release-please-config.json");
  const pkg = json("package.json");
  const root = obj(obj(config.packages)["."]);

  it("starts at 0.1.0 and stays below 1.0.0 until declared", () => {
    expect(root["initial-version"]).toBe("0.1.0");
    expect(root["bump-minor-pre-major"]).toBe(true);
  });

  it("releases the node package under its real name, with plain version tags", () => {
    expect(root["release-type"]).toBe("node");
    expect(root["package-name"]).toBe(pkg.name);
    expect(root["include-component-in-tag"]).toBe(false);
  });

  it("starts history at a recorded commit", () => {
    expect(config["bootstrap-sha"]).toMatch(/^[0-9a-f]{40}$/);
  });

  it("has one manifest entry for the package, equal to its version", () => {
    // A release pull request moves both together; a hand edit of only one would make the next release wrong.
    const manifest = json(".release-please-manifest.json");
    expect(Object.keys(manifest)).toEqual(["."]);
    expect(manifest["."]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).toBe(manifest["."]);
  });
});

describe("package metadata for publishing", () => {
  const pkg = json("package.json");

  it("is public, named in the organization scope and declares its source", () => {
    expect(pkg.private).toBeUndefined();
    expect(pkg.name).toBe("@ai-software-factory/software-factory");
    expect(pkg.publishConfig).toEqual({ access: "public" });
    expect(obj(pkg.repository).url).toBe("git+https://github.com/ayeshLK/software-factory.git");
  });

  it("installs the software-factory command and ships only the built output, assets, license and readme", () => {
    expect(pkg.bin).toEqual({ "software-factory": "dist/cli.js" });
    expect([...(pkg.files as string[])].sort()).toEqual(["LICENSE", "README.md", "assets", "dist"]);
  });
});

describe("release workflows", () => {
  it("do not use a dependency cache in the publish workflow, which builds what gets published", () => {
    const workflow = readFileSync(".github/workflows/release-publish.yml", "utf8");
    expect(workflow).not.toMatch(/^\s*cache:/m);
    // Every setup-node step switches automatic caching off, not only the build job's.
    const setups = workflow.match(/actions\/setup-node@/g)?.length ?? 0;
    const off = workflow.match(/package-manager-cache: false/g)?.length ?? 0;
    expect(setups).toBeGreaterThan(0);
    expect(off).toBe(setups);
  });

  it("hands npm an absolute archive path, which it would otherwise read as a GitHub user/repo shorthand", () => {
    const workflow = readFileSync(".github/workflows/release-publish.yml", "utf8");
    expect(workflow).toMatch(/echo "ARCHIVE=\$PWD\/\$\{archives\[0\]\}"/);
    expect(workflow).not.toMatch(/echo "ARCHIVE=\$\{archives/);
    expect(workflow).toContain('npm publish "$ARCHIVE"');
  });

  it("marks the release pull request through the labels API, which creates a missing label", () => {
    // `gh pr edit --add-label` refuses a label that does not exist, and release-please only creates "tagged" when it tags.
    const code = readFileSync(".github/workflows/release-publish.yml", "utf8").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(code).not.toContain("gh pr edit");
    expect(code).toContain('-f "labels[]=autorelease: tagged"');
    expect(code).toContain("autorelease:%20pending");
  });

  it("creates the tag at the reviewed commit first, then the release on that tag, and shows GitHub's answer when refused", () => {
    // The releases API creating the tag from a commit that is no longer the branch head was refused with a bare 403.
    const code = readFileSync(".github/workflows/release-publish.yml", "utf8").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(code).not.toMatch(/gh release create/);
    expect(code).toContain('"repos/$GITHUB_REPOSITORY/git/refs" -f "ref=refs/tags/$TAG" -f "sha=$COMMIT"');
    expect(code.indexOf("git/refs")).toBeLessThan(code.indexOf('"repos/$GITHUB_REPOSITORY/releases"'));
    expect(code).toContain("gh api -i"); // keep the status line and headers (X-Accepted-GitHub-Permissions) for the log
    expect(code).toContain("GitHub refused");
  });

  it("never checks out a ref taken from another job's output", () => {
    const workflow = readFileSync(".github/workflows/release-publish.yml", "utf8");
    expect(workflow).not.toMatch(/^\s*ref:\s*\$\{\{\s*needs\./m);
  });

  it("only the publish job can publish: write and OIDC permissions appear once, in the release environment", () => {
    const workflow = readFileSync(".github/workflows/release-publish.yml", "utf8");
    expect(workflow.match(/id-token: write/g)).toHaveLength(1);
    expect(workflow.match(/contents: write/g)).toHaveLength(1);
    expect(workflow).toMatch(/environment: release\n\s+permissions:\n\s+contents: write/);
  });

  it("only the prepare workflow reads the release token", () => {
    for (const f of ["ci.yml", "scheduled.yml", "release-publish.yml"]) {
      expect(readFileSync(`.github/workflows/${f}`, "utf8"), f).not.toContain("RELEASE_PLEASE_TOKEN");
    }
    expect(readFileSync(".github/workflows/release-prepare.yml", "utf8")).toContain("environment: release-prepare");
  });
});
