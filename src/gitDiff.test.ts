import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { CodeDocument, DiffScope } from "./shared";

test("Dirty compares the two versions chosen by the group", async (t) => {
  const repo = await mkdtemp(path.join(os.tmpdir(), "md-viewer-diff-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  // Keep the test index, identity and Git configuration separate from the user's repository.
  const git = (...args: string[]) => execFileSync("git", ["--literal-pathspecs", ...args], {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: "1" },
  });
  const write = (name: string, text: string) => writeFile(path.join(repo, name), text);
  git("init", "-q");
  process.env.MD_VIEWER_ROOTS = repo;
  process.env.MD_VIEWER_PORT = "0";
  const { server } = await import("./server");
  t.after(() => { server.close(); });
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/document`;
  const request = (name: string, scope?: string) => {
    const query = new URLSearchParams({ root: "root-0", path: name, view: "diff" });
    if (scope) query.set("scope", scope);
    return fetch(`${url}?${query}`);
  };
  const diff = async (name: string, scope?: DiffScope) => {
    const response = await request(name, scope);
    assert.equal(response.status, 200);
    const result = await response.json() as CodeDocument;
    assert.ok(result.view === "diff" && "lines" in result);
    assert.equal(result.scope, scope);
    return result;
  };

  await mkdir(path.join(repo, "docs"));
  const name = "docs/a [draft].md";
  await write(name, "original\n");
  await write("old.md", "keep this\n");
  await write("deleted.md", "remove this\n");
  await write("missing.md", "initial\n");
  git("add", ".");
  assert.equal((await diff(name, "staged")).newFile, true);
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Base versions");

  await write(name, "staged\n");
  await write("new.md", "added\n");
  await write("missing.md", "edited\n");
  await rename(path.join(repo, "old.md"), path.join(repo, "renamed.md"));
  await rm(path.join(repo, "deleted.md"));
  git("add", "-A");
  await write(name, "working\n");
  await write("new.md", "added\nmore\n");
  await write("renamed.md", "keep this\nextra\n");
  await write("deleted.md", "replacement\n");
  await rm(path.join(repo, "missing.md"));

  await t.test("partially staged edits have distinct before and after lines", async () => {
    const changes = async (scope?: DiffScope) => (await diff(name, scope)).lines.slice(1).map((line) => line.tokens.join(""));
    assert.deepEqual(await changes("staged"), ["original", "staged"]);
    assert.deepEqual(await changes("unstaged"), ["staged", "working"]);
    assert.deepEqual(await changes(), ["original", "working"]);
  });

  await t.test("a newly staged file and a rename use the index as the unstaged baseline", async () => {
    assert.equal((await diff("new.md", "staged")).added, 1);
    const edited = await diff("new.md", "unstaged");
    assert.equal(edited.newFile, false);
    assert.equal(edited.added, 1);
    const renamed = await diff("renamed.md", "staged");
    assert.equal(renamed.previousPath, "old.md");
    assert.equal(renamed.lines.length, 0);
    const extra = await diff("renamed.md", "unstaged");
    assert.equal(extra.previousPath, undefined);
    assert.equal(extra.added, 1);
  });

  await t.test("deletion in the staging area is independent of a missing file on disk", async () => {
    const deleted = await diff("deleted.md", "staged");
    assert.ok(deleted.deleted && !deleted.workingTreeMissing);
    assert.equal(deleted.removed, 1);
    assert.equal((await diff("deleted.md", "unstaged")).newFile, true);
    const staged = await diff("missing.md", "staged");
    assert.ok(staged.workingTreeMissing && !staged.deleted);
    assert.equal(staged.added, 1);
    const missing = await diff("missing.md", "unstaged");
    assert.ok(missing.deleted && missing.workingTreeMissing);
    assert.deepEqual(missing.lines[1].tokens, ["edited"]);
  });

  await t.test("scope cannot select an arbitrary Git revision or bypass file limits", async () => {
    assert.equal((await request(name, "HEAD~1")).status, 400);
    assert.equal((await request("../missing.md", "staged")).status, 403);
    await write("large.md", "x".repeat(5 * 1024 * 1024 + 1));
    git("add", "large.md");
    await write("large.md", "small\n");
    for (const scope of ["staged", "unstaged"]) {
      const result = await (await request("large.md", scope)).json();
      assert.match(result.unavailable, /5 MB/);
    }
  });
});
