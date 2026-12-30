import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CodeView } from "./client/CodeView";
import { fileType, matchesFilter } from "./fileTypes";
import { parseMarkdown } from "./markdown";
import { diffDocument, sourceDocument } from "./source";

test("Supported file extensions select a grammar and preserve the original source", () => {
  const samples = [
    ["md markdown", "markdown", "# Title"],
    ["py", "python", "def greet(): return True"],
    ["ts tsx", "typescript", "const count: number = 1;"],
    ["js jsx mjs cjs", "javascript", "const count = 1;"],
    ["json", "json", '{"enabled": true, "count": 3}'],
    ["sql", "sql", "SELECT name FROM users WHERE id = 1;"],
    ["rs", "rust", "fn main() {}"],
    ["go", "go", "func main() {}"],
    ["html htm", "html", "<h1>Title</h1>"],
    ["css", "css", "body { color: red; }"],
    ["scss", "scss", "$color: #fff;"],
    ["sh bash zsh", "bash", "echo \"hello\""],
  ];
  for (const [extensions, language, source] of samples) {
    for (const extension of extensions.split(" ")) {
      const name = `src/test.file.${extension.toUpperCase()}`;
      const type = fileType(name);
      assert.ok(type);
      assert.equal(type.language, language);
      assert.equal(matchesFilter(name, "all"), true);
      assert.equal(matchesFilter(name, "code"), language !== "markdown");
      assert.equal(matchesFilter(name, "markdown"), language === "markdown");
      const doc = sourceDocument(source, type.language);
      assert.equal(doc.view, "source");
      const tokens = doc.lines[0].tokens;
      assert.ok(tokens.some(Array.isArray), name);
      assert.equal(tokens.map((token) => typeof token === "string" ? token : token[0]).join(""), source);
    }
  }
});

test("Vue and files without a supported final extension stay out of every filter", () => {
  for (const name of ["App.vue", "main.ts.bak", "script.py/file", "settings.jsonc", "data.sqlite", ".env", "sh", "file.constructor"]) {
    assert.equal(fileType(name), undefined);
    for (const filter of ["all", "markdown", "code"] as const) assert.equal(matchesFilter(name, filter), false);
  }
});

test("Standalone HTML is text, and source diffs keep syntax colors and word highlights", () => {
  const source = sourceDocument('<script>alert(1)</script><img src="x" onerror="alert(2)">', "html");
  const html = renderToStaticMarkup(<CodeView content={source} filename="demo.html" split={false} onSplitChange={() => {}} />);
  assert.doesNotMatch(html, /<(script|img)\b/i);
  assert.match(html, /&lt;/);
  const diff = diffDocument("def old(): pass\n", "def new(): pass\n", "python");
  for (const split of [false, true]) {
    const output = renderToStaticMarkup(<CodeView content={diff} filename="demo.py" split={split} onSplitChange={() => {}} />);
    assert.match(output, /hljs-keyword">def</);
    assert.match(output, /diff-word">old</);
    assert.match(output, /diff-word">new</);
  }
});

test("Markdown links to supported source open in the viewer", async () => {
  const result = await parseMarkdown("[code](../src/main.ts) [external](https://example.org/main.ts)", "root-0", "docs/guide.md");
  assert.match(result.preambleHtml, /href="\/\?root=root-0.*path=src%2Fmain.ts"/);
  assert.match(result.preambleHtml, /href="https:\/\/example.org\/main.ts"/);
});
