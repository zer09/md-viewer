import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { diffDocument, sourceDocument } from "../source";
import { CodeView } from "./CodeView";
import { highlightWordChanges } from "./wordDiff";

test("Inline and side-by-side highlight the same words without changing Markdown or code colors", () => {
  const before = "Use **npm** here.\n```ts\nconst count = 1;\n```\n";
  const after = "Use **bun** here.\n```ts\nlet count = 2;\n```\n";
  const content = diffDocument(before, after);
  const original = structuredClone(content);
  for (const split of [false, true]) {
    const html = renderToStaticMarkup(<CodeView content={content} filename="test.md" split={split} onSplitChange={() => {}} />);
    assert.equal(html.includes("split-lines"), split);
    const marked = [...html.matchAll(/<span class="([^"]*diff-word)">([^<]*)<\/span>/g)];
    assert.deepEqual(marked.map((match) => match.slice(1)), [
      ["hljs-strong diff-word", "npm"], ["hljs-strong diff-word", "bun"],
      ["hljs-keyword diff-word", "const"], ["hljs-number diff-word", "1"],
      ["hljs-keyword diff-word", "let"], ["hljs-number diff-word", "2"],
    ]);
  }
  assert.deepEqual(content, original);
});

test("Word boundaries can cross syntax tokens without losing punctuation or whitespace", () => {
  const { inline } = highlightWordChanges([
    { oldNumber: 1, tokens: ["Use foo", ["bar", "hljs-string"], "\tcan’t?"] },
    { number: 1, tokens: ["Use baz  can’t!"] },
  ]);
  assert.deepEqual(inline[0].tokens, ["Use ", ["foo", "diff-word"], ["bar", "hljs-string diff-word"], ["\t", "diff-word"], "can’t", ["?", "diff-word"]]);
  assert.deepEqual(inline[1].tokens, ["Use ", ["baz  ", "diff-word"], "can’t", ["!", "diff-word"]]);
});

test("Context, unpaired lines, newline markers and Source keep their original highlighting", () => {
  const content = diffDocument("same\nold text\nextra\n", "same\nnew text");
  assert.ok(content.view === "diff" && !("unavailable" in content));
  const { inline } = highlightWordChanges(content.lines);
  assert.deepEqual(inline.filter((line) => line.oldNumber !== 2 && line.number !== 2),
    content.lines.filter((line) => line.oldNumber !== 2 && line.number !== 2));
  const source = sourceDocument("Use **bun** here.");
  const html = renderToStaticMarkup(<CodeView content={source} filename="test.md" split={false} onSplitChange={() => {}} />);
  assert.ok(!html.includes("diff-word"));
});
