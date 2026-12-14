import assert from "node:assert/strict";
import { test } from "node:test";
import { diffDocument } from "../source";
import { splitDiff } from "./splitDiff";

function split(before: string | null, after: string) {
  const diff = diffDocument(before, after);
  assert.ok(diff.view === "diff" && !("unavailable" in diff));
  return splitDiff(diff.lines);
}

test("Side-by-side pairs edits and realigns unchanged lines after unequal blocks", () => {
  const rows = split("old\nextra\nsame\nlast\n", "new\nsame\nnext\nmore\n");
  const numbers = rows.map((row) => "note" in row ? "hunk" : [row.left?.oldNumber, row.right?.number]);
  assert.deepEqual(numbers, ["hunk", [1, 1], [2, undefined], [3, 2], [4, 3], [undefined, 4]]);
});

test("Side-by-side keeps insertions and deletions in separate hunks on their own sides", () => {
  const middle = "1\n2\n3\n4\n5\n6\n7\n8\n";
  const rows = split(`removed\n${middle}`, `${middle}added\n`);
  assert.equal(rows.filter((row) => "note" in row).length, 2);
  assert.deepEqual(rows[1], { left: { oldNumber: 1, tokens: ["removed"] }, right: undefined });
  assert.deepEqual(rows.at(-1), { left: undefined, right: { number: 9, tokens: ["added"] } });
});

test("Side-by-side keeps missing-newline markers with the affected version", () => {
  const rows = split("old", "new\n");
  assert.deepEqual(rows[1], { left: { oldNumber: 1, tokens: ["old"] }, right: { number: 1, tokens: ["new"] } });
  assert.deepEqual(rows[2], { left: { tokens: ["\\ No newline at end of file"] }, right: undefined });
  const added = split(null, "new");
  assert.deepEqual(added[2], { left: undefined, right: { tokens: ["\\ No newline at end of file"] } });
});
