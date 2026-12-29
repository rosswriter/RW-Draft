// Ross PDF (web): the toolbar's icons, the Debian version's line pictures drawn as SVG (24 × 24), in the text colour
// with a touch of colour.
const Y = "#facc15", R = "#dc2626", B = "#257ddc";
const s = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const ICONS = {
  home: s(`<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>`),
  open: s(`<path d="M3 19V6h6l2 2h7v3"/><path d="M3 19l3.5-8H21l-3.5 8z"/>`),
  save: s(`<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="4" width="8" height="5"/><rect x="7" y="13" width="10" height="7" rx="1"/><path d="M13.5 5.5v2" stroke="${B}"/>`),
  undo: s(`<path d="M5 10h10c7 0 7 10 0 10h-5"/><path d="M9 6 5 10l4 4"/>`),
  redo: s(`<g transform="translate(24 0) scale(-1 1)"><path d="M5 10h10c7 0 7 10 0 10h-5"/><path d="M9 6 5 10l4 4"/></g>`),
  zoomout: s(`<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5 20 20" stroke-width="2.2"/><path d="M7 10h6"/>`),
  zoomin: s(`<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5 20 20" stroke-width="2.2"/><path d="M7 10h6M10 7v6"/>`),
  select: `<svg viewBox="0 0 24 24"><path d="M6 3v15l3.8-3.6 2.8 6.1 2.6-1.2-2.8-5.9 5.1-.4z" fill="currentColor"/></svg>`,
  text: s(`<path d="M4 4h4M4 20h4M6 4v16"/><path d="M11 9h9" stroke="${B}" stroke-width="5"/><path d="M11 14h9M11 19h6"/>`),
  panel: s(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>`),
  find: s(`<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>`),
  fitwidth: s(`<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M6 12h12M8.5 9.5 6 12l2.5 2.5M15.5 9.5 18 12l-2.5 2.5"/>`),
  prev: s(`<path d="M15 6l-6 6 6 6"/>`),
  next: s(`<path d="M9 6l6 6-6 6"/>`),
  highlight: s(`<path d="M3 19h10" stroke="${Y}" stroke-width="6"/><path d="M9 15 17 4l4 3-8 11z"/><path d="M9 15l-1 3h5"/>`),
  underline: `<svg viewBox="0 0 24 24"><text x="12" y="17" text-anchor="middle" font-size="16" font-weight="700" font-family="Inter, sans-serif" fill="currentColor">U</text><path d="M5 20.5h14" stroke="${B}" stroke-width="2" stroke-linecap="round"/></svg>`,
  strike: `<svg viewBox="0 0 24 24"><text x="12" y="18" text-anchor="middle" font-size="17" font-weight="700" font-family="Inter, sans-serif" fill="currentColor">S</text><path d="M4 12.5h16" stroke="${R}" stroke-width="2" stroke-linecap="round"/></svg>`,
  note: s(`<path d="M4 5h16v11h-9l-4 4v-4H4z" fill="${Y}" fill-opacity=".35"/><path d="M8 9h8M8 12.5h6"/>`),
  textbox: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="4" width="18" height="16" stroke-dasharray="3 2" stroke-width="1.4"/><text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="700" font-family="Inter, sans-serif" fill="currentColor" stroke="none">T</text></svg>`,
  line: s(`<path d="M4 20 20 4"/>`),
  arrow: s(`<path d="M4 20 19 5M11 5h8v8"/>`),
  rect: s(`<rect x="3.5" y="6" width="17" height="12"/>`),
  ellipse: s(`<ellipse cx="12" cy="12" rx="9" ry="6"/>`),
  pen: s(`<path d="M3 20c3-4 5 2 8-1" stroke="${B}"/><path d="M13 15 20 5l2 1.5-7 10-2.5 1z"/>`),
  comment: s(`<path d="M4 5h16v11h-9l-4 4v-4H4z"/><path d="M12 7.5v6M9 10.5h6" stroke="${B}"/>`),
  more: s(`<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>`),
};
