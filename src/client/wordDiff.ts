import { diffWordsWithSpace, type Change } from "diff";
import type { CodeLine, SourceToken } from "../shared";
import { splitDiff } from "./splitDiff";

function lineText(line: CodeLine): string {
  return line.tokens.map((token) => typeof token === "string" ? token : token[0]).join("");
}

function markWords(tokens: SourceToken[], changes: Change[]): SourceToken[] {
  const result: SourceToken[] = [];
  let index = 0;
  let offset = 0;

  // A word can cross syntax tokens, and one syntax token can contain many words.
  for (const token of tokens) {
    const [text, syntax] = typeof token === "string" ? [token, ""] : token;
    let start = 0;
    while (start < text.length) {
      const change = changes[index];
      const length = Math.min(text.length - start, change.value.length - offset);
      const part = text.slice(start, start + length);
      const className = change.added || change.removed ? `${syntax} diff-word`.trim() : syntax;
      result.push(className ? [part, className] : part);
      start += length;
      offset += length;
      if (offset === change.value.length) {
        index++;
        offset = 0;
      }
    }
  }
  return result;
}

export function highlightWordChanges(lines: CodeLine[]) {
  // Both layouts share the same line copies, leaving the original response untouched.
  const inline = lines.map((line) => ({ ...line }));
  const rows = splitDiff(inline);
  for (const row of rows) {
    if ("note" in row) continue;
    const { left, right } = row;
    if (!left?.oldNumber || !right?.number || left === right) continue;

    const before = lineText(left);
    const after = lineText(right);
    // Keep line highlighting if a very large replacement would stall the reader.
    if (before.length + after.length > 65_536) continue;
    const changes = diffWordsWithSpace(before, after, { maxEditLength: 512 });
    if (!changes) continue;
    left.tokens = markWords(left.tokens, changes.filter((change) => !change.added));
    right.tokens = markWords(right.tokens, changes.filter((change) => !change.removed));
  }
  return { inline, rows };
}
