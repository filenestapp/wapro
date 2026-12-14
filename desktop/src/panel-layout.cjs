'use strict';

// Renderer rectangles use CSS pixels; WebContentsView bounds use DIP, not
// physical pixels. Page zoom is the only scale needed here (not display DPI).
function toPanelViewBounds(rawBounds, contentBounds, zoomFactor) {
  if (
    !rawBounds ||
    !contentBounds ||
    !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rawBounds[key])) ||
    !Number.isFinite(zoomFactor) ||
    zoomFactor <= 0 ||
    !Number.isFinite(contentBounds.width) ||
    contentBounds.width < 1 ||
    !Number.isFinite(contentBounds.height) ||
    contentBounds.height < 1 ||
    rawBounds.width <= 0 ||
    rawBounds.height <= 0
  ) {
    return null;
  }

  const x = Math.min(
    contentBounds.width - 1,
    Math.max(0, Math.round(rawBounds.x * zoomFactor))
  );
  const y = Math.min(
    contentBounds.height - 1,
    Math.max(0, Math.round(rawBounds.y * zoomFactor))
  );
  const right = Math.min(
    contentBounds.width,
    Math.max(x + 1, Math.round((rawBounds.x + rawBounds.width) * zoomFactor))
  );
  const bottom = Math.min(
    contentBounds.height,
    Math.max(y + 1, Math.round((rawBounds.y + rawBounds.height) * zoomFactor))
  );
  return { x, y, width: right - x, height: bottom - y };
}

function synchronizeZoomFactor(source, targets) {
  if (!source || source.isDestroyed()) return;
  const factor = source.getZoomFactor();
  if (!Number.isFinite(factor) || factor <= 0) return;

  for (const target of targets) {
    if (
      target && !target.isDestroyed() &&
      Math.abs(target.getZoomFactor() - factor) > 0.000001
    ) {
      target.setZoomFactor(factor);
    }
  }
}

module.exports = { toPanelViewBounds, synchronizeZoomFactor };
