import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChanges } from "./changes";

test("Dirty combines index and worktree changes and only lists supported files", () => {
  const output = [" M file.md", "AM src/code.ts", "MM both.py", "D  gone.rs", "?? new.go", "?? App.vue", "UU merge.js", ""].join("\0");
  assert.deepEqual(parseChanges(output), [
    { path: "file.md", status: "M" },
    { path: "src/code.ts", status: "A" },
    { path: "both.py", status: "M" },
    { path: "gone.rs", status: "D" },
    { path: "new.go", status: "?" },
    { path: "merge.js", status: "U" },
  ]);
});

test("Dirty reads NUL-delimited rename pairs without treating either filename as a status", () => {
  const output = ["R  ignored.vue", " M before.ts", "RM folder/new\nname.ts", "old name.ts", "R  new.md", "old.txt", ""].join("\0");
  assert.deepEqual(parseChanges(output), [
    { path: "folder/new\nname.ts", previousPath: "old name.ts", status: "R" },
    { path: "new.md", status: "R" },
  ]);
});

test("Dirty counts a staged deletion replaced on disk only once", () => {
  assert.deepEqual(parseChanges("D  replaced.md\0?? replaced.md\0"), [{ path: "replaced.md", status: "M" }]);
  assert.deepEqual(parseChanges(""), []);
});
