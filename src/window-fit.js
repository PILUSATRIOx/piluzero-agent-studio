/**
 * Auto-fit for any monitor: window size, position and zoom are derived from the display's
 * WORK AREA (screen minus taskbar), in DIP — so 1366x768 @125%, 1280x720 @150%, 4K @200% and
 * multi-monitor setups all get a window that is fully visible and a layout that fits.
 *
 * Pure functions (no Electron import) so they can be unit-tested for many monitor configs.
 */
'use strict';

const PREF = { width: 1480, height: 920 };   // comfortable size on a large monitor
const MIN = { width: 1024, height: 640 };    // smallest the layout is designed for (CSS px)
const DESIGN = { width: 1200, height: 700 }; // below this work area the UI is zoomed out
const ZOOM_FLOOR = 0.75;                      // never smaller than this (readability)

/** Zoom factor for a work area: 1 on normal screens, < 1 only when the screen is too small. */
function zoomFor(wa) {
  const z = Math.min(wa.width / DESIGN.width, wa.height / DESIGN.height, 1);
  if (z >= 0.95) return 1; // the layout guard handles these sizes; keep text at full sharpness
  return Math.max(ZOOM_FLOOR, Math.round(z * 100) / 100);
}

/** Initial window bounds + minimum size for a work area, centred, never larger than it. */
function initialBounds(wa) {
  const z = zoomFor(wa);
  const width = Math.min(PREF.width, wa.width);
  const height = Math.min(PREF.height, wa.height);
  return {
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height,
    // minimum size scales with the zoom, and can never exceed the screen itself
    minWidth: Math.min(Math.round(MIN.width * z), wa.width),
    minHeight: Math.min(Math.round(MIN.height * z), wa.height),
    zoom: z
  };
}

/** Bounds pulled fully inside the work area (null when they already fit). */
function clampBounds(b, wa) {
  const width = Math.min(b.width, wa.width);
  const height = Math.min(b.height, wa.height);
  const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width);
  const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height);
  if (x === b.x && y === b.y && width === b.width && height === b.height) return null;
  return { x, y, width, height };
}

module.exports = { PREF, MIN, DESIGN, ZOOM_FLOOR, zoomFor, initialBounds, clampBounds };
