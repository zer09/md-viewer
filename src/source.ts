import { structuredPatch } from "diff";
import type { RootContent } from "hast";
import { common, createLowlight } from "lowlight";
import type { FileLanguage } from "./fileTypes";
import type { CodeDocument, CodeLine, SourceToken } from "./shared";

const highlighter = createLowlight(common);

function highlightLines(source: string, language: FileLanguage): SourceToken[][] {
  if (!source) return [];
  const lines: SourceToken[][] = [[]];

  function append(value: string, className: string) {
    const parts = value.split("\n");
    for (const [index, part] of parts.entries()) {
      if (index) lines.push([]);
      if (part) lines[lines.length - 1].push(className ? [part, className] : part);
    }
  }

  function collect(nodes: RootContent[], className = "", parseFences = language === "markdown") {
    for (const node of nodes) {
      if (node.type === "element") {
        const classes = node.properties.className;
        collect(node.children, Array.isArray(classes) ? classes.join(" ") : className, parseFences);
      } else if (node.type === "text") {
        // The Markdown grammar treats each fenced block as a single code token.
        const text = node.value;
        const fence = parseFences && className === "hljs-code" && /^(`{3,}|~{3,})[ \t]*([^\s`~]+)[^\n]*\n/.exec(text);
        if (fence && highlighter.registered(fence[2])) {
          const lastLine = text.lastIndexOf("\n") + 1;
          const end = text.slice(lastLine).trimStart().startsWith(fence[1]) ? lastLine : text.length;
          append(fence[0], "hljs-meta");
          collect(highlighter.highlight(fence[2], text.slice(fence[0].length, end)).children, "", false);
          append(text.slice(end), "hljs-meta");
        } else {
          append(text, className);
        }
      }
    }
  }

  try {
    collect(highlighter.highlight(language, source).children);
  } catch {
    // A grammar failure should never prevent reading the original text.
    lines.length = 1;
    lines[0] = [];
    append(source, "");
  }
  if (source.endsWith("\n")) lines.pop();
  return lines;
}

export function sourceDocument(source: string, language: FileLanguage = "markdown"): CodeDocument {
  const lines = highlightLines(source.replaceAll("\r\n", "\n"), language);
  return { view: "source", lines: lines.map((tokens, index) => ({ number: index + 1, tokens })) };
}

export function diffDocument(head: string | null, source: string, language: FileLanguage = "markdown"): CodeDocument {
  const before = (head ?? "").replaceAll("\r\n", "\n");
  const after = source.replaceAll("\r\n", "\n");
  const patch = structuredPatch("", "", before, after, undefined, undefined, { context: 3, timeout: 500 });
  if (!patch) return { view: "diff", unavailable: "The changes are too large to compare. Open Source to read the file." };

  // Highlight whole versions so hunks retain the context of fences and multiline code.
  const oldLines = patch.hunks.length ? highlightLines(before, language) : [];
  const newLines = patch.hunks.length ? highlightLines(after, language) : [];
  const lines: CodeLine[] = [];
  let added = 0;
  let removed = 0;
  for (const hunk of patch.hunks) {
    let oldNumber = hunk.oldStart;
    let number = hunk.newStart;
    const oldStart = hunk.oldLines ? oldNumber : oldNumber - 1;
    const newStart = hunk.newLines ? number : number - 1;
    lines.push({ tokens: [`@@ -${oldStart},${hunk.oldLines} +${newStart},${hunk.newLines} @@`] });
    for (const line of hunk.lines) {
      if (line.startsWith("+")) {
        lines.push({ number, tokens: newLines[number - 1] });
        number++;
        added++;
      } else if (line.startsWith("-")) {
        lines.push({ oldNumber, tokens: oldLines[oldNumber - 1] });
        oldNumber++;
        removed++;
      } else if (line.startsWith("\\")) {
        lines.push({ tokens: [line] });
      } else {
        lines.push({ oldNumber, number, tokens: newLines[number - 1] });
        oldNumber++;
        number++;
      }
    }
  }
  return { view: "diff", lines, added, removed, newFile: head === null };
}
