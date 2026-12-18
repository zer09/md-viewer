import { fileType } from "./fileTypes";
import type { ChangeStatus, DirtyFile } from "./shared";

function changeStatus(code: string): ChangeStatus {
  if (code.includes("D")) return "D";
  if (code.includes("R")) return "R";
  if (code.includes("A") || code.includes("C")) return "A";
  return "M";
}

export function parseChanges(output: string): DirtyFile[] {
  // With -z, Git separates names with NULs and puts a rename's destination first.
  const records = output.split("\0");
  const files = new Map<string, DirtyFile>();
  for (let i = 0; i < records.length; i++) {
    const xy = records[i].slice(0, 2);
    const path = records[i].slice(3);
    const from = /[RC]/.test(xy) ? records[++i] : undefined;
    if (!fileType(path)) continue;

    if (xy === "??") {
      // A staged deletion and its untracked replacement share one path in All dirty.
      const deleted = files.get(path);
      files.set(path, deleted ? { ...deleted, status: "M", unstaged: "?" } : { path, status: "?", unstaged: "?" });
      continue;
    }
    if (xy.includes("U") || xy === "AA" || xy === "DD") {
      // During a conflict the columns describe the two sides, not staged edits.
      files.set(path, { path, status: "U", unstaged: "U" });
      continue;
    }

    const file: DirtyFile = { path, status: changeStatus(xy) };
    if (xy[0] !== " ") file.staged = changeStatus(xy[0]);
    if (xy[1] !== " ") file.unstaged = changeStatus(xy[1]);
    if (xy.includes("R") && from && fileType(from)) file.previousPath = from;
    files.set(path, file);
  }
  return [...files.values()];
}
