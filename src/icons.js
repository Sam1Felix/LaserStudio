// LaserStudio — line icon set (24×24, stroke = currentColor). Original drawings, MIT like the app.
const ICON_PATHS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16.5 9.5"/>',
  alert: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  flame: '<path d="M12 21c-3.6 0-6-2.4-6-5.6 0-3.4 2.6-5.4 3.6-8.4.4 1.8 1.4 2.9 2.4 3.4.3-2.8 1.6-5.2 3.4-6.9-.2 2.8 2.6 5.3 2.6 9.6 0 4.3-2.4 7.9-6 7.9z"/><path d="M12 21c-1.5 0-2.6-1.1-2.6-2.6 0-1.7 1.4-2.5 2-3.9.8 1.2 3.2 2 3.2 4 0 1.4-1.1 2.5-2.6 2.5z"/>',
  camera: '<path d="M4 8h3.2L9 5.5h6L16.8 8H20a1 1 0 011 1v9.5a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z"/><circle cx="12" cy="13.5" r="3.6"/>',
  bot: '<rect x="4.5" y="8" width="15" height="11" rx="3"/><path d="M12 4v4M9.2 13v.5M14.8 13v.5M9.5 16.5h5M2.5 12.5v3M21.5 12.5v3"/><circle cx="12" cy="3.5" r="1"/>',
  rotate: '<path d="M20 12a8 8 0 11-2.4-5.7"/><path d="M20 4.5v4h-4"/>',
  refresh: '<path d="M20 11a8 8 0 00-14.3-4.2L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0014.3 4.2L20 15.5"/><path d="M20 20v-4.5h-4.5"/>',
  upload: '<path d="M12 15.5V4M7 8.5L12 4l5 4.5"/><path d="M4.5 15v3.5a1.5 1.5 0 001.5 1.5h12a1.5 1.5 0 001.5-1.5V15"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="1.2"/>',
  enter: '<path d="M19 5v7a2 2 0 01-2 2H6"/><path d="M9.5 10.5L6 14l3.5 3.5"/>',
  send: '<path d="M4 12l16-8-6.5 16-2.5-6.5z"/><path d="M11 13.5L20 4"/>',
  note: '<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8.5 12.5h7M8.5 16h5"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  arrow: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  // materials
  wood: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10.5c4 0 5-1.5 9-1.5s5 1.5 9 1.5M3 14.5c3 0 4.5-1 7.5-1s4.5 1.5 10.5 1.5"/>',
  glass: '<path d="M6 3.5h12l-1.4 15.6a1.5 1.5 0 01-1.5 1.4H8.9a1.5 1.5 0 01-1.5-1.4z"/><path d="M6.6 9.5h10.8"/>',
  stone: '<path d="M4 17.5l2.5-8 5-4 6 2 3 6.5-3.5 5H7z"/><path d="M11.5 5.5l1 5.5 6 2.5M12.5 11l-4 8"/>',
  box: '<path d="M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5L12 11.5l8.5-4M12 11.5v9"/>',
  leather: '<path d="M5 8.5h14l-1.2 11a1.5 1.5 0 01-1.5 1.3H7.7a1.5 1.5 0 01-1.5-1.3z"/><path d="M9 8.5V7a3 3 0 016 0v1.5"/><path d="M8 12.5h8" stroke-dasharray="1.5 1.8"/>',
  metal: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="3.2"/>',
  acrylic: '<path d="M7 4h10l4 5.5-9 10.5-9-10.5z"/><path d="M3 9.5h18M9.5 4L12 20 14.5 4"/>',
  paper: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14.5 3.5V8H19"/>',
  fabric: '<path d="M4 6c2.7-1.6 5.3-1.6 8 0s5.3 1.6 8 0v12c-2.7 1.6-5.3 1.6-8 0s-5.3-1.6-8 0z"/><path d="M4 12c2.7-1.6 5.3-1.6 8 0s5.3 1.6 8 0" stroke-dasharray="1.5 1.8"/>',
  other: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
};

/** Inline SVG markup for an icon. */
function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] || ICON_PATHS.other}</svg>`;
}
const STATUS_ICON = { ok: 'checkCircle', test: 'alert', bad: 'xCircle' };
function statusIcon(s) { return icon(STATUS_ICON[s] || 'note', 'st-' + (s || 'none')); }

/** Replace <i data-icon="name"></i> placeholders in static markup. */
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon, el.className); });
}
