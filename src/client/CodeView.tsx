import type { CodeDocument, CodeLine } from "../shared";
import { splitDiff } from "./splitDiff";

function Line({ line, mode }: { line?: CodeLine; mode: "source" | "inline" | "left" | "right" }) {
  if (!line) return <div className="diff-gap" aria-hidden="true" />;
  const diff = mode !== "source";
  const { oldNumber, number, tokens } = line;
  if (!number && !oldNumber) return <div className="diff-note">{tokens[0]}</div>;

  let change = "";
  let sign = "";
  if (diff && !oldNumber) {
    change = " added";
    sign = "+";
  } else if (diff && !number) {
    change = " removed";
    sign = "-";
  }

  return (
    <div className={`code-line${change}`}>
      {mode === "inline" && <span className="line-number" aria-hidden="true">{oldNumber}</span>}
      <span className="line-number" aria-hidden="true">{mode === "left" ? oldNumber : number}</span>
      {diff && <span className="line-sign">{sign}</span>}
      <code>{tokens.map((token, index) => typeof token === "string" ? token : (
        <span key={index} className={token[1]}>{token[0]}</span>
      ))}</code>
    </div>
  );
}

function SplitLines({ lines }: { lines: CodeLine[] }) {
  return (
    <div className="code-lines diff-lines split-lines">
      <div className="split-row split-labels">
        <span>Latest commit (HEAD)</span>
        <span>Working tree</span>
      </div>
      {splitDiff(lines).map((row, index) => {
        if ("note" in row) return <Line key={index} line={row.note} mode="inline" />;
        return (
          <div className="split-row" key={index}>
            <Line line={row.left} mode="left" />
            <Line line={row.right} mode="right" />
          </div>
        );
      })}
    </div>
  );
}

export function CodeView({ content, filename, split, onSplitChange }: {
  content: CodeDocument;
  filename: string;
  split: boolean;
  onSplitChange: (split: boolean) => void;
}) {
  if ("unavailable" in content) {
    return (
      <div className="page-state diff-unavailable" role="status">
        <strong>Diff unavailable</strong>
        <span>{content.unavailable}</span>
      </div>
    );
  }

  const diff = content.view === "diff";
  const hasLines = content.lines.length > 0;
  const showSplit = hasLines && diff && split;
  let emptyMessage = "This file is empty.";
  if (diff && !content.newFile) emptyMessage = "No changes since the latest commit (HEAD).";

  return (
    <article className="code-reader" aria-label={diff ? "Markdown diff" : "Markdown source"}>
      <header className="code-header">
        <strong title={filename}>{filename}</strong>
        {diff ? (
          <>
            <span>{content.newFile ? "New file · not in HEAD" : "HEAD vs. working tree"}</span>
            <span className="diff-counts">
              <span className="added">+{content.added}</span>
              <span className="removed">−{content.removed}</span>
            </span>
            {hasLines && (
              <div className="view-switch diff-switch" role="group" aria-label="Diff layout">
                <button type="button" aria-pressed={!split} onClick={() => { if (split) onSplitChange(false); }}>Inline</button>
                <button type="button" aria-pressed={split} onClick={() => { if (!split) onSplitChange(true); }}>Side-by-side</button>
              </div>
            )}
          </>
        ) : (
          <span>{content.lines.length.toLocaleString()} {content.lines.length === 1 ? "line" : "lines"}</span>
        )}
      </header>
      {!hasLines && <div className="empty-document" role="status">{emptyMessage}</div>}
      {showSplit && <SplitLines lines={content.lines} />}
      {hasLines && !showSplit && (
        <div className={`code-lines${diff ? " diff-lines" : ""}`}>
          {content.lines.map((line, index) => <Line key={index} line={line} mode={diff ? "inline" : "source"} />)}
        </div>
      )}
    </article>
  );
}
