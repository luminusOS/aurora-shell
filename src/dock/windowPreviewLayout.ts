export const PREVIEW_MAX_WIDTH = 224;
export const PREVIEW_MAX_HEIGHT = 140;
export const PREVIEW_GRID_SPACING = 8;

const CARD_HORIZONTAL_CHROME = 16;
const CARD_VERTICAL_CHROME = 46;
const POPUP_HORIZONTAL_CHROME = 32;
const POPUP_VERTICAL_CHROME = 24;
const HEADER_HEIGHT = 36;
const SCROLLBAR_RESERVE = 14;
const MAX_WORK_AREA_WIDTH_FRACTION = 0.8;
const MAX_WORK_AREA_HEIGHT_FRACTION = 0.76;
const MAX_BOTTOM_COLUMNS = 4;
const MAX_SIDE_COLUMNS = 3;

export type WindowPreviewLayoutInput = {
  windowCount: number;
  workAreaWidth: number;
  workAreaHeight: number;
  scaleFactor: number;
  vertical: boolean;
};

export type WindowPreviewLayout = {
  columns: number;
  rows: number;
  previewMaxWidth: number;
  previewMaxHeight: number;
  cellWidth: number;
  maxScrollHeight: number;
  needsScroll: boolean;
};

/**
 * Computes a bounded multi-row grid for dock window previews.
 *
 * Cards never overflow horizontally so vertical mouse-wheel scrolling always reaches every window.
 */
export function calculateWindowPreviewLayout({
  windowCount,
  workAreaWidth,
  workAreaHeight,
  scaleFactor,
  vertical,
}: WindowPreviewLayoutInput): WindowPreviewLayout {
  const safeScale = scaleFactor > 0 ? scaleFactor : 1;
  const count = Math.max(1, windowCount);
  const logicalWidth = workAreaWidth / safeScale;
  const logicalHeight = workAreaHeight / safeScale;

  const cardWidth = PREVIEW_MAX_WIDTH + CARD_HORIZONTAL_CHROME;
  const cardHeight = PREVIEW_MAX_HEIGHT + CARD_VERTICAL_CHROME;
  const headerReserve = count > 1 ? HEADER_HEIGHT : 0;

  const availableWidth = Math.max(
    cardWidth,
    Math.floor(logicalWidth * MAX_WORK_AREA_WIDTH_FRACTION) -
      POPUP_HORIZONTAL_CHROME -
      SCROLLBAR_RESERVE,
  );
  const availableHeight = Math.max(
    cardHeight,
    Math.floor(logicalHeight * MAX_WORK_AREA_HEIGHT_FRACTION) -
      POPUP_VERTICAL_CHROME -
      headerReserve,
  );

  const fittingColumns = Math.max(
    1,
    Math.floor((availableWidth + PREVIEW_GRID_SPACING) / (cardWidth + PREVIEW_GRID_SPACING)),
  );
  const fittingRows = Math.max(
    1,
    Math.floor((availableHeight + PREVIEW_GRID_SPACING) / (cardHeight + PREVIEW_GRID_SPACING)),
  );

  const columns = selectColumns(count, vertical, fittingColumns, fittingRows);
  const rows = Math.ceil(count / columns);
  const contentHeight = rows * cardHeight + (rows - 1) * PREVIEW_GRID_SPACING;

  return {
    columns,
    rows,
    previewMaxWidth: Math.round(PREVIEW_MAX_WIDTH * safeScale),
    previewMaxHeight: Math.round(PREVIEW_MAX_HEIGHT * safeScale),
    cellWidth: Math.round(cardWidth * safeScale),
    maxScrollHeight: availableHeight,
    needsScroll: contentHeight > availableHeight,
  };
}

function selectColumns(
  count: number,
  vertical: boolean,
  fittingColumns: number,
  fittingRows: number,
): number {
  if (vertical) {
    if (count <= fittingRows) return 1;

    const maxColumns = Math.min(MAX_SIDE_COLUMNS, fittingColumns);
    const minColumnsToFit = Math.ceil(count / fittingRows);
    return Math.min(maxColumns, Math.max(1, minColumnsToFit));
  }

  const maxColumns = Math.min(MAX_BOTTOM_COLUMNS, fittingColumns);
  if (count <= maxColumns) return count;

  const rows = Math.ceil(count / maxColumns);
  return Math.ceil(count / rows);
}
