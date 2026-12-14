import assert from "node:assert/strict";
import { test } from "node:test";
import { diffDocument, sourceDocument } from "./source";

test("Source preserves Markdown delimiters, whitespace and literal HTML", () => {
  const text = "# Title\n\n**bold** and `code`  \n\t<script>alert(1)</script>\n~~~unknown\n<example>\n~~~";
  const source = sourceDocument(text);
  assert.equal(source.view, "source");
  assert.deepEqual(source.lines.map((line) => line.number), [1, 2, 3, 4, 5, 6, 7]);
  const lines = source.lines.map((line) => line.tokens.map((token) => typeof token === "string" ? token : token[0]).join(""));
  assert.equal(lines.join("\n"), text);
  assert.deepEqual(source.lines[0].tokens, [["# Title", "hljs-section"]]);
  assert.deepEqual(source.lines[2].tokens[0], ["**bold**", "hljs-strong"]);
});

test("Diff highlights both versions when the opening fence is outside the hunk", () => {
  const before = "```ts\n\n\n\n\nconst count = 1;\n```\n";
  const diff = diffDocument(before, before.replace("const count = 1;", "let count = 2;"));
  assert.ok(diff.view === "diff" && !("unavailable" in diff));
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.deepEqual(diff.lines[0].tokens, ["@@ -3,5 +3,5 @@"]);
  const removed = diff.lines.find((line) => line.oldNumber === 6);
  const added = diff.lines.find((line) => line.number === 6);
  assert.equal(removed?.number, undefined);
  assert.equal(added?.oldNumber, undefined);
  assert.deepEqual(removed?.tokens[0], ["const", "hljs-keyword"]);
  assert.deepEqual(added?.tokens[0], ["let", "hljs-keyword"]);
});

test("Diff distinguishes new files, unchanged text and a missing final newline", () => {
  const added = diffDocument(null, "New\n");
  assert.ok(added.view === "diff" && !("unavailable" in added));
  assert.equal(added.newFile, true);
  assert.deepEqual(added.lines[1], { number: 1, tokens: ["New"] });
  const clean = diffDocument("Same\n", "Same\r\n");
  assert.deepEqual(clean, { view: "diff", lines: [], added: 0, removed: 0, newFile: false });
  const changed = diffDocument("Same\n", "Same");
  assert.ok(changed.view === "diff" && !("unavailable" in changed));
  assert.deepEqual(changed.lines.at(-1)?.tokens, ["\\ No newline at end of file"]);
});
