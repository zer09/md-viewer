import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChanges } from "./changes";

test("Dirty counts each supported path once and keeps both staged and unstaged changes", () => {
  const output = [" M file.md", "AM src/code.ts", "MM both.py", "D  gone.rs", "?? new.go", "?? App.vue", "UU merge.js", ""].join("\0");
  assert.deepEqual(parseChanges(output), [
    { path: "file.md", status: "M", unstaged: "M" },
    { path: "src/code.ts", status: "A", staged: "A", unstaged: "M" },
    { path: "both.py", status: "M", staged: "M", unstaged: "M" },
    { path: "gone.rs", status: "D", staged: "D" },
    { path: "new.go", status: "?", unstaged: "?" },
    { path: "merge.js", status: "U", unstaged: "U" },
  ]);
});

test("Dirty reads NUL-delimited rename pairs without treating either filename as a status", () => {
  const output = ["R  ignored.vue", " M before.ts", "RM folder/new\nname.ts", "old name.ts", "R  new.md", "old.txt", ""].join("\0");
  assert.deepEqual(parseChanges(output), [
    { path: "folder/new\nname.ts", previousPath: "old name.ts", status: "R", staged: "R", unstaged: "M" },
    { path: "new.md", status: "R", staged: "R" },
  ]);
});

test("Dirty counts a staged deletion replaced on disk only once", () => {
  assert.deepEqual(parseChanges("D  replaced.md\0?? replaced.md\0"), [
    { path: "replaced.md", status: "M", staged: "D", unstaged: "?" },
  ]);
  assert.deepEqual(parseChanges(""), []);
});

test("Dirty lists unresolved conflicts only under Unstaged", () => {
  for (const code of ["DD", "AU", "UD", "UA", "DU", "AA", "UU"]) {
    assert.deepEqual(parseChanges(`${code} conflict.md\0`), [{ path: "conflict.md", status: "U", unstaged: "U" }]);
  }
});
