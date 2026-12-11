import type {
  LabDocumentToken,
  ReconstructedLabRow,
} from '../types/types.documents';

export function reconstructRowsFromTokens(
  tokens: LabDocumentToken[],
): ReconstructedLabRow[] {
  const cleanTokens = tokens
    .map((token) => ({
      ...token,
      text: token.text.trim(),
    }))
    .filter((token) => token.text.length > 0)
    .sort((left, right) => {
      if (left.page !== right.page) {
        return left.page - right.page;
      }

      const leftCenterY = left.bbox.y + left.bbox.height / 2;
      const rightCenterY = right.bbox.y + right.bbox.height / 2;

      if (Math.abs(leftCenterY - rightCenterY) > 0.1) {
        return leftCenterY - rightCenterY;
      }

      return left.bbox.x - right.bbox.x;
    });

  if (cleanTokens.length === 0) {
    return [];
  }

  const tokenHeightsByPage = new Map<number, number[]>();
  for (const token of cleanTokens) {
    const heights = tokenHeightsByPage.get(token.page) ?? [];
    heights.push(token.bbox.height);
    tokenHeightsByPage.set(token.page, heights);
  }

  const pageMedianHeightByPage = new Map<number, number>();
  const rowsByPage = new Map<number, Array<Array<LabDocumentToken>>>();

  for (const token of cleanTokens) {
    const rowGroups = rowsByPage.get(token.page) ?? [];
    const centerY = token.bbox.y + token.bbox.height / 2;
    // Row grouping tolerance scales with token height to stay robust across
    // mixed fonts while still avoiding cross-row merges.
    const rowTolerance = Math.max(3, token.bbox.height * 0.65);

    let targetRow: Array<LabDocumentToken> | undefined;
    for (const row of rowGroups) {
      const rowCenterY = average(
        row.map((entry) => entry.bbox.y + entry.bbox.height / 2),
      );
      if (Math.abs(rowCenterY - centerY) <= rowTolerance) {
        targetRow = row;
        break;
      }
    }

    if (!targetRow) {
      if (isPunctuationToken(token.text)) {
        const pageTokenHeights = tokenHeightsByPage.get(token.page) as number[];

        const pageMedianHeight =
          pageMedianHeightByPage.get(token.page) ?? median(pageTokenHeights);

        if (!pageMedianHeightByPage.has(token.page)) {
          pageMedianHeightByPage.set(token.page, pageMedianHeight);
        }

        targetRow = findBestOverlappingRow(token, rowGroups, pageMedianHeight);
      }
    }

    if (!targetRow) {
      targetRow = [];
      rowGroups.push(targetRow);
      rowsByPage.set(token.page, rowGroups);
    }

    targetRow.push(token);
  }

  const reconstructed: ReconstructedLabRow[] = [];

  const pages = [...rowsByPage.entries()].sort(
    ([left], [right]) => left - right,
  );

  for (const [page, rowGroups] of pages) {
    rowGroups.sort((left, right) => {
      const leftY = average(
        left.map((entry) => entry.bbox.y + entry.bbox.height / 2),
      );
      const rightY = average(
        right.map((entry) => entry.bbox.y + entry.bbox.height / 2),
      );
      return leftY - rightY;
    });

    for (const row of rowGroups) {
      row.sort((left, right) => left.bbox.x - right.bbox.x);

      const columns: string[] = [];
      let currentColumn: string[] = [];
      let previous: LabDocumentToken | undefined;

      for (const token of row) {
        if (!previous) {
          currentColumn.push(token.text);
          previous = token;
          continue;
        }

        const previousRight = previous.bbox.x + previous.bbox.width;
        const gap = token.bbox.x - previousRight;
        const gapThreshold = Math.max(18, previous.bbox.width * 0.75);

        if (gap > gapThreshold) {
          columns.push(currentColumn.join(' ').trim());
          currentColumn = [token.text];
        } else {
          currentColumn.push(token.text);
        }

        previous = token;
      }

      columns.push(currentColumn.join(' ').trim());

      const text = columns.join(' ').replace(/\s+/g, ' ').trim();
      reconstructed.push({
        page,
        y: average(row.map((entry) => entry.bbox.y + entry.bbox.height / 2)),
        columns,
        text,
      });
    }
  }

  return reconstructed;
}

function average(values: number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const midpoint = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[midpoint - 1] + sorted[midpoint]) / 2;
  }

  return sorted[midpoint];
}

function isPunctuationToken(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  return compact.length > 0 && !/[\p{L}\p{N}]/u.test(compact);
}

function findBestOverlappingRow(
  token: LabDocumentToken,
  rowGroups: Array<Array<LabDocumentToken>>,
  pageMedianHeight: number,
): Array<LabDocumentToken> | undefined {
  if (rowGroups.length === 0) {
    return undefined;
  }

  if (token.bbox.height > pageMedianHeight * 0.35) {
    return undefined;
  }

  const tokenTop = token.bbox.y;
  const tokenBottom = token.bbox.y + token.bbox.height;
  const tokenCenterY = token.bbox.y + token.bbox.height / 2;
  const tokenCenterX = token.bbox.x + token.bbox.width / 2;

  const scoredRows: Array<{ row: Array<LabDocumentToken>; score: number }> = [];

  for (const row of rowGroups) {
    const rowTop = Math.min(...row.map((entry) => entry.bbox.y));
    const rowBottom = Math.max(
      ...row.map((entry) => entry.bbox.y + entry.bbox.height),
    );
    const rowLeft = Math.min(...row.map((entry) => entry.bbox.x));
    const rowRight = Math.max(
      ...row.map((entry) => entry.bbox.x + entry.bbox.width),
    );
    const rowMedianHeight = median(row.map((entry) => entry.bbox.height));
    const rowCenterY = average(
      row.map((entry) => entry.bbox.y + entry.bbox.height / 2),
    );

    const overlap = Math.max(
      0,
      Math.min(tokenBottom, rowBottom) - Math.max(tokenTop, rowTop),
    );
    const overlapByToken = overlap / Math.max(1, token.bbox.height);
    const overlapByRow = overlap / Math.max(1, rowMedianHeight);

    if (overlapByToken < 0.5 && overlapByRow < 0.2) {
      continue;
    }

    const yDeltaNorm =
      Math.abs(tokenCenterY - rowCenterY) /
      Math.max(1, Math.max(rowMedianHeight, pageMedianHeight));

    const rowWidth = Math.max(1, rowRight - rowLeft);
    const xDistance =
      tokenCenterX >= rowLeft && tokenCenterX <= rowRight
        ? 0
        : Math.min(
            Math.abs(tokenCenterX - rowLeft),
            Math.abs(tokenCenterX - rowRight),
          );
    const xDistanceNorm = xDistance / rowWidth;

    const score =
      overlapByToken * 2 + overlapByRow - yDeltaNorm - xDistanceNorm * 0.5;

    scoredRows.push({ row, score });
  }

  if (scoredRows.length === 0) {
    return undefined;
  }

  scoredRows.sort((left, right) => right.score - left.score);

  const best = scoredRows[0];
  if (best.score < 0.75) {
    return undefined;
  }

  const nextBest = scoredRows[1];
  if (nextBest && best.score - nextBest.score < 0.2) {
    return undefined;
  }

  return best.row;
}
