// Ross PDF (web): the document, held in a worker with MuPDF, so the pages draw without holding up the screen.
// Asked by the page (app.js) through messages {id, cmd, args}; it answers {id, result} or {id, error}.
import * as mupdf from "../vendor/mupdf/mupdf.js";

let doc = null;            // mupdf.PDFDocument (or another kind MuPDF opens, read only)
let name = "";
const pages = new Map();   // page number -> loaded page
const texts = new Map();   // page number -> structured text
let undoStack = [], redoStack = [];   // the whole document, as it was before each change (thirty at most)
let modified = false;

function page(n) {
  if (!pages.has(n)) pages.set(n, doc.loadPage(n));
  return pages.get(n);
}
function text(n) {
  if (!texts.has(n)) texts.set(n, page(n).toStructuredText("preserve-whitespace,preserve-spans"));
  return texts.get(n);
}
function forget() {
  for (const p of pages.values()) try { p.destroy(); } catch (e) { /* gone */ }
  for (const t of texts.values()) try { t.destroy(); } catch (e) { /* gone */ }
  pages.clear();
  texts.clear();
}
// before a change: the document as it was, for Undo
function checkpoint() {
  const buf = doc.saveToBuffer("incremental=no");
  undoStack.push(buf.asUint8Array().slice());
  buf.destroy();
  if (undoStack.length > 30) undoStack.shift();
  redoStack = [];
  modified = true;
}
function reopen(bytes) {
  forget();
  try { doc.destroy(); } catch (e) { /* gone */ }
  doc = mupdf.Document.openDocument(bytes, "application/pdf");
}
function annotsOf(n) { return page(n).getAnnotations ? page(n).getAnnotations() : []; }
function annotOf(n, i) { const a = annotsOf(n)[i]; if (!a) throw new Error("It isn't there any more"); return a; }
const TEXT_MARKUP = ["Highlight", "Underline", "StrikeOut", "Squiggly"];
function describe(a, i, n) {
  const t = a.getType();
  const r = { i, page: n, type: t, rect: a.getBounds() };
  try { r.color = a.getColor(); } catch (e) { r.color = []; }
  try { if (a.hasInteriorColor()) r.fill = a.getInteriorColor(); } catch (e) { /* none */ }
  try { if (a.hasBorder()) r.width = a.getBorderWidth(); } catch (e) { /* none */ }
  try { r.opacity = a.getOpacity(); } catch (e) { r.opacity = 1; }
  try { r.contents = a.getContents() || ""; } catch (e) { r.contents = ""; }
  try { if (a.hasAuthor()) r.author = a.getAuthor() || ""; } catch (e) { /* none */ }
  try { const d = a.getModificationDate(); r.modified = d ? d.getTime() : 0; } catch (e) { r.modified = 0; }
  try { if (a.hasLine()) r.line = a.getLine(); } catch (e) { /* none */ }
  try { if (a.hasLineEndingStyles()) r.ends = a.getLineEndingStyles(); } catch (e) { /* none */ }
  try { if (a.hasInkList()) r.ink = a.getInkList(); } catch (e) { /* none */ }
  try { if (a.hasQuadPoints()) r.quads = a.getQuadPoints(); } catch (e) { /* none */ }
  try { if (a.hasVertices()) r.vertices = a.getVertices(); } catch (e) { /* none */ }
  try { if (t === "FreeText") { const da = a.getDefaultAppearance(); r.fontSize = da.size; r.textColor = da.color; } } catch (e) { /* none */ }
  try { if (a.hasRichContents && a.hasRichContents()) r.rich = a.getRichContents(); } catch (e) { /* none */ }
  try {
    const o = a.getObject();
    const c = o.get("RossPDFComment"); if (c && c.isString()) r.html = c.asString();
    const q = o.get("RossPDFQuote"); if (q && q.isString()) r.quote = q.asString();
  } catch (e) { /* none */ }
  return r;
}
function stamp(a, author) {
  try { if (author && a.hasAuthor()) a.setAuthor(author); } catch (e) { /* none */ }
  try { a.setModificationDate(new Date()); } catch (e) { /* none */ }
}
function wordsIn(n, quads) {
  const t = text(n);
  const out = [];
  for (const q of quads || []) {
    const b = quad(q), cy = (b[1] + b[3]) / 2;
    const w = (t.copy([b[0] + 0.5, cy], [b[2] - 0.5, cy]) || "").trim();
    if (w) out.push(w);
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}
function shifted(pts, dx, dy) { return pts.map((p) => [p[0] + dx, p[1] + dy]); }
function sizes() {
  const out = [];
  for (let k = 0; k < doc.countPages(); k++) {
    const b = page(k).getBounds();
    out.push({ w: b[2] - b[0], h: b[3] - b[1], x: b[0], y: b[1] });
  }
  return out;
}
function outline(items) {
  return (items || []).map((o) => ({ title: o.title || "", page: o.page != null ? o.page : -1, uri: o.uri || "", kids: outline(o.down) }));
}
const quad = (q) => [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])];   // a quad, as a box

const cmds = {
  open({ bytes, fileName }) {
    if (doc) { forget(); try { doc.destroy(); } catch (e) { /* gone */ } }
    name = fileName || "document.pdf";
    doc = mupdf.Document.openDocument(new Uint8Array(bytes), name.toLowerCase().endsWith(".pdf") ? "application/pdf" : name);
    undoStack = []; redoStack = []; modified = false;
    if (doc.needsPassword()) return { needsPassword: true };
    return cmds.info();
  },
  unlock({ password }) {
    const ok = doc.authenticatePassword(password);
    if (!ok) return { ok: false };
    forget();
    return Object.assign({ ok: true }, cmds.info());
  },
  info() {
    let ol = [];
    try { ol = outline(doc.loadOutline()); } catch (e) { ol = []; }
    let title = "";
    try { title = doc.getMetaData("info:Title") || ""; } catch (e) { title = ""; }
    return { pages: sizes(), outline: ol, title, isPdf: !!doc.isPDF && doc.isPDF() };
  },
  // a page drawn at a scale (pixels per point): its pixels, handed over
  render({ n, scale }) {
    const pix = page(n).toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
    const w = pix.getWidth(), h = pix.getHeight();
    const rgb = pix.getPixels();
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { rgba[j] = rgb[i]; rgba[j + 1] = rgb[i + 1]; rgba[j + 2] = rgb[i + 2]; rgba[j + 3] = 255; }
    pix.destroy();
    return { w, h, data: rgba.buffer, transfer: [rgba.buffer] };
  },
  // words chosen between two points (page points): where they lie, and what they say
  choose({ n, a, b }) {
    const t = text(n);
    const quads = t.highlight(a, b) || [];
    return { boxes: quads.map(quad), text: t.copy(a, b) || "" };
  },
  word({ n, p }) {
    const t = text(n);
    const q = t.snap(p, p, "words");
    if (!q) return null;
    const box = quad(q);
    const a = [box[0] + 0.1, (box[1] + box[3]) / 2], b = [box[2] - 0.1, (box[1] + box[3]) / 2];
    return { boxes: (t.highlight(a, b) || []).map(quad), text: t.copy(a, b) || "", a, b };
  },
  find({ needle }) {
    const hits = [];
    for (let k = 0; k < doc.countPages(); k++) {
      const found = page(k).search(needle) || [];
      for (const group of found) {
        let box = null;
        for (const q of group) { const r = quad(q); box = box ? [Math.min(box[0], r[0]), Math.min(box[1], r[1]), Math.max(box[2], r[2]), Math.max(box[3], r[3])] : r; }
        if (box) hits.push({ page: k, box });
      }
    }
    return hits;
  },
  pageText({ n }) { return text(n).asText(); },
  links({ n }) {
    return (page(n).getLinks() || []).map((l) => {
      let to = -1;
      try { if (!l.isExternal()) to = doc.resolveLink(l).page != null ? doc.resolveLink(l).page : doc.resolveLink(l); } catch (e) { to = -1; }
      return { box: l.getBounds(), uri: l.getURI() || "", page: typeof to === "number" ? to : -1, external: !!l.isExternal() };
    });
  },
  // ---- comments and markup
  annots({ n }) { return annotsOf(n).map((a, i) => describe(a, i, n)); },
  add({ n, kind, rect, quads, a, b, strokes, color, fill, width, contents, size, author, opacity, icon, arrow }) {
    checkpoint();
    const p = page(n);
    const an = p.createAnnotation(kind);
    if (quads) an.setQuadPoints(quads);
    if (rect && !quads) an.setRect(rect);
    if (kind === "Line") { an.setLine(a, b); if (arrow) an.setLineEndingStyles("None", "OpenArrow"); }
    if (kind === "Ink") an.setInkList(strokes);
    if (kind === "Text") { an.setRect([a[0], a[1], a[0] + 20, a[1] + 20]); if (icon) try { an.setIcon(icon); } catch (e) { /* (an icon it lacks) */ } }
    if (color) an.setColor(color);
    if (fill) try { an.setInteriorColor(fill); } catch (e) { /* none */ }
    if (width != null) try { an.setBorderWidth(width); } catch (e) { /* none */ }
    if (typeof opacity === "number") an.setOpacity(opacity);
    if (kind === "FreeText") { an.setDefaultAppearance("Helv", size || 12, color || [0, 0, 0]); an.setColor([]); }
    if (contents) an.setContents(contents);
    stamp(an, author);
    an.update();
    texts.delete(n);
    const all = annotsOf(n);
    return describe(all[all.length - 1], all.length - 1, n);
  },
  move({ n, i, dx, dy }) {
    checkpoint();
    const a = annotOf(n, i);
    if (a.hasQuadPoints()) a.setQuadPoints(a.getQuadPoints().map((q) => q.map((v, k) => v + (k % 2 ? dy : dx))));
    else if (a.hasInkList()) a.setInkList(a.getInkList().map((s) => shifted(s, dx, dy)));
    else if (a.hasLine()) { const [p, q] = a.getLine(); a.setLine([p[0] + dx, p[1] + dy], [q[0] + dx, q[1] + dy]); }
    else if (a.hasVertices()) a.setVertices(shifted(a.getVertices(), dx, dy));
    else { const r = a.getRect(); a.setRect([r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]); }
    a.update();
    return describe(a, i, n);
  },
  resize({ n, i, rect }) {
    checkpoint();
    const a = annotOf(n, i);
    if (a.hasInkList()) {        // a drawing stretched to its new box
      const old = a.getBounds();
      const sx = (rect[2] - rect[0]) / Math.max(1, old[2] - old[0]), sy = (rect[3] - rect[1]) / Math.max(1, old[3] - old[1]);
      a.setInkList(a.getInkList().map((s) => s.map((p) => [rect[0] + (p[0] - old[0]) * sx, rect[1] + (p[1] - old[1]) * sy])));
    } else a.setRect(rect);
    a.update();
    return describe(a, i, n);
  },
  setLineEnds({ n, i, a: p, b: q }) { checkpoint(); const a = annotOf(n, i); a.setLine(p, q); a.update(); return describe(a, i, n); },
  style({ n, i, color, fill, width, opacity, size, contents }) {
    checkpoint();
    const a = annotOf(n, i);
    const t = a.getType();
    if (t === "FreeText") {
      const da = a.getDefaultAppearance();
      a.setDefaultAppearance("Helv", size || da.size || 12, color || da.color || [0, 0, 0]);
      if (contents != null) a.setContents(contents);
      if (fill !== undefined) try { a.setColor(fill || []); } catch (e) { /* none */ }
    } else {
      if (color) a.setColor(color);
      if (fill !== undefined) try { a.setInteriorColor(fill || []); } catch (e) { /* none */ }
    }
    if (width != null) try { a.setBorderWidth(width); } catch (e) { /* none */ }
    if (opacity != null) a.setOpacity(opacity);
    a.update();
    return describe(a, i, n);
  },
  remove({ n, i }) { checkpoint(); page(n).deleteAnnotation(annotOf(n, i)); return true; },
  // a comment: plain (its bullets and numbers as text, for other readers) and as written (Ross PDF's copy)
  setComment({ n, i, plain, html, author }) {
    checkpoint();
    const a = annotOf(n, i);
    if (a.getType() !== "FreeText") a.setContents(plain || "");
    const o = a.getObject();
    if (html) o.put("RossPDFComment", doc.newString(html)); else o.delete("RossPDFComment");
    stamp(a, author);
    a.update();
    return describe(a, i, n);
  },
  addComment({ n, on, plain, html, author, quote }) {
    checkpoint();
    const p = page(n);
    const b = page(n).getBounds();
    const x = Math.min(on[2] + 2, b[2] - 22), y = Math.max(b[1], on[1] - 4);
    const an = p.createAnnotation("Text");
    an.setRect([x, y, x + 20, y + 20]);
    an.setColor([1, 0.78, 0]);
    an.setContents(plain);
    const o = an.getObject();
    if (html) o.put("RossPDFComment", doc.newString(html));
    if (quote) o.put("RossPDFQuote", doc.newString(quote));
    stamp(an, author);
    an.update();
    const all = annotsOf(n);
    return describe(all[all.length - 1], all.length - 1, n);
  },
  wordsUnder({ n, i }) { const a = annotOf(n, i); return a.hasQuadPoints() ? wordsIn(n, a.getQuadPoints()) : ""; },
  comments() {
    const out = [];
    for (let n = 0; n < doc.countPages(); n++) {
      const list = annotsOf(n).map((a, i) => describe(a, i, n)).filter((r) => r.type !== "Link" && r.type !== "Widget" && r.type !== "Popup" && ((r.contents || "").trim() || r.html));
      list.sort((a, b) => Math.abs(a.rect[1] - b.rect[1]) > 4 ? a.rect[1] - b.rect[1] : a.rect[0] - b.rect[0]);
      for (const r of list) {
        if (!r.quote && TEXT_MARKUP.includes(r.type)) r.quote = wordsIn(n, r.quads);
        if (r.type === "FreeText") r.quote = r.contents;    // a text box: its words are what it's on
        out.push(r);
      }
    }
    return out;
  },
  undo() {
    if (!undoStack.length) return { ok: false };
    const cur = doc.saveToBuffer("incremental=no");
    redoStack.push(cur.asUint8Array().slice());
    cur.destroy();
    reopen(undoStack.pop());
    modified = true;
    return Object.assign({ ok: true }, cmds.info());
  },
  redo() {
    if (!redoStack.length) return { ok: false };
    const cur = doc.saveToBuffer("incremental=no");
    undoStack.push(cur.asUint8Array().slice());
    cur.destroy();
    reopen(redoStack.pop());
    modified = true;
    return Object.assign({ ok: true }, cmds.info());
  },
  canUndo() { return { undo: undoStack.length > 0, redo: redoStack.length > 0, modified }; },
  saved() { modified = false; return true; },
  save({ garbage }) {
    const pdf = doc.asPDF ? doc.asPDF() : doc;
    const buf = pdf.saveToBuffer(garbage ? "garbage=3,compress" : "incremental=no");
    const bytes = buf.asUint8Array().slice();
    buf.destroy();
    return { bytes: bytes.buffer, transfer: [bytes.buffer] };
  },
  close() {
    forget();
    if (doc) try { doc.destroy(); } catch (e) { /* gone */ }
    doc = null;
    return true;
  },
};

self.onmessage = (e) => {
  const { id, cmd, args } = e.data;
  try {
    if (!cmds[cmd]) throw new Error("Ross PDF doesn't know \u201c" + cmd + "\u201d");
    if (cmd !== "open" && !doc) throw new Error("No PDF is open");
    const result = cmds[cmd](args || {});
    const transfer = result && result.transfer ? result.transfer : [];
    if (result && result.transfer) delete result.transfer;
    self.postMessage({ id, result }, transfer);
  } catch (err) {
    self.postMessage({ id, error: (err && err.message) || String(err) });
  }
};
self.postMessage({ ready: true, version: mupdf.version || "" });
