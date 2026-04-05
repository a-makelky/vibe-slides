import type { DeckCompareResponse, DeckDiffHunk, DeckDiffLine } from "@vibe-slides/sdk";

function normalizeLines(source: string): string[] {
  const normalized = source.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines;
}

function buildLcsTable(currentLines: string[], targetLines: string[]): number[][] {
  const table = Array.from({ length: currentLines.length + 1 }, () =>
    Array<number>(targetLines.length + 1).fill(0),
  );

  for (let currentIndex = 1; currentIndex <= currentLines.length; currentIndex += 1) {
    for (let targetIndex = 1; targetIndex <= targetLines.length; targetIndex += 1) {
      if (currentLines[currentIndex - 1] === targetLines[targetIndex - 1]) {
        table[currentIndex][targetIndex] = table[currentIndex - 1][targetIndex - 1] + 1;
        continue;
      }

      table[currentIndex][targetIndex] = Math.max(
        table[currentIndex - 1][targetIndex],
        table[currentIndex][targetIndex - 1],
      );
    }
  }

  return table;
}

function buildDiffLines(currentSource: string, targetSource: string): DeckDiffLine[] {
  const currentLines = normalizeLines(currentSource);
  const targetLines = normalizeLines(targetSource);
  const table = buildLcsTable(currentLines, targetLines);
  const lines: DeckDiffLine[] = [];

  let currentIndex = currentLines.length;
  let targetIndex = targetLines.length;

  while (currentIndex > 0 || targetIndex > 0) {
    if (
      currentIndex > 0 &&
      targetIndex > 0 &&
      currentLines[currentIndex - 1] === targetLines[targetIndex - 1]
    ) {
      lines.push({
        kind: "context",
        text: currentLines[currentIndex - 1],
        currentLineNumber: currentIndex,
        targetLineNumber: targetIndex,
      });
      currentIndex -= 1;
      targetIndex -= 1;
      continue;
    }

    if (
      targetIndex > 0 &&
      (currentIndex === 0 || table[currentIndex][targetIndex - 1] > table[currentIndex - 1][targetIndex])
    ) {
      lines.push({
        kind: "added",
        text: targetLines[targetIndex - 1],
        targetLineNumber: targetIndex,
      });
      targetIndex -= 1;
      continue;
    }

    lines.push({
      kind: "removed",
      text: currentLines[currentIndex - 1] ?? "",
      currentLineNumber: currentIndex,
    });
    currentIndex -= 1;
  }

  return lines.reverse();
}

function getStartingLine(lines: DeckDiffLine[], key: "currentLineNumber" | "targetLineNumber"): number {
  return lines.find((line) => typeof line[key] === "number")?.[key] ?? 0;
}

function buildHunks(diffLines: DeckDiffLine[], contextLines: number): DeckDiffHunk[] {
  const changedIndexes = diffLines.flatMap((line, index) => (line.kind === "context" ? [] : [index]));

  if (changedIndexes.length === 0) {
    return [];
  }

  const ranges: Array<{ start: number; end: number }> = [];

  for (const changedIndex of changedIndexes) {
    const start = Math.max(0, changedIndex - contextLines);
    const end = Math.min(diffLines.length - 1, changedIndex + contextLines);
    const previousRange = ranges[ranges.length - 1];

    if (!previousRange || start > previousRange.end + 1) {
      ranges.push({ start, end });
      continue;
    }

    previousRange.end = Math.max(previousRange.end, end);
  }

  return ranges.map((range, index) => {
    const lines = diffLines.slice(range.start, range.end + 1);

    return {
      id: `hunk-${index + 1}`,
      startCurrentLine: getStartingLine(lines, "currentLineNumber"),
      startTargetLine: getStartingLine(lines, "targetLineNumber"),
      lines,
    };
  });
}

export function createDeckRevisionDiff(options: {
  deckPath: string;
  currentRevisionId?: string;
  currentRevisionName?: string;
  currentSource: string;
  targetRevisionId: string;
  targetRevisionName: string;
  targetSource: string;
  contextLines?: number;
}): DeckCompareResponse {
  const diffLines = buildDiffLines(options.currentSource, options.targetSource);
  const hunks = buildHunks(diffLines, Math.max(1, Math.min(options.contextLines ?? 2, 6)));
  const addedLines = diffLines.filter((line) => line.kind === "added").length;
  const removedLines = diffLines.filter((line) => line.kind === "removed").length;

  return {
    deckPath: options.deckPath,
    currentRevisionId: options.currentRevisionId,
    currentRevisionName: options.currentRevisionName,
    targetRevisionId: options.targetRevisionId,
    targetRevisionName: options.targetRevisionName,
    isCurrentTarget: options.currentRevisionId === options.targetRevisionId,
    isEmpty: hunks.length === 0,
    summary: {
      addedLines,
      removedLines,
      changedBlocks: hunks.length,
    },
    hunks,
  };
}
