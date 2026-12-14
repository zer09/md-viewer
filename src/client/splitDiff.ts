import type { CodeLine } from "../shared";

export type SplitRow = { left?: CodeLine; right?: CodeLine } | { note: CodeLine };

export function splitDiff(lines: CodeLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  const removed: CodeLine[] = [];
  const added: CodeLine[] = [];

  // Pair replacements in order, leaving a gap on the shorter side of each edit.
  function flushEdit() {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      rows.push({ left: removed[index], right: added[index] });
    }
    removed.length = 0;
    added.length = 0;
  }

  for (const [index, line] of lines.entries()) {
    // A missing-newline marker belongs on the same side as the preceding line.
    const marker = !line.oldNumber && !line.number && line.tokens[0] === "\\ No newline at end of file";
    const position = marker ? lines[index - 1] : line;
    if (position.oldNumber && !position.number) {
      removed.push(line);
    } else if (position.number && !position.oldNumber) {
      added.push(line);
    } else {
      flushEdit();
      if (line.oldNumber) rows.push({ left: line, right: line });
      else rows.push({ note: line });
    }
  }
  flushEdit();
  return rows;
}
