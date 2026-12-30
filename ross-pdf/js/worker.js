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
function eachImage(n, fn) {
  const st = page(n).toStructuredText("preserve-images");
  try { st.walk({ onImageBlock(bbox, matrix, image) { fn(bbox, image); } }); }
  finally { st.destroy && st.destroy(); }
}
// the page's pictures stored as JPEG (DCTDecode), by their size: given back exactly as they're kept, not made again
function jpegsOn(n) {
  const out = new Map();
  if (!doc.isPDF || !doc.isPDF()) return out;
  const seen = new Set();
  const walk = (res, depth) => {
    if (!res || res.isNull() || depth > 3) return;
    const xo = res.get("XObject");
    if (!xo || xo.isNull()) return;
    xo.forEach((v) => {
      const o = v.resolve ? v.resolve() : v;
      if (!o || !(v.isStream() || o.isStream())) return;
      const key = v.isIndirect && v.isIndirect() ? v.asIndirect() : null;
      if (key != null) { if (seen.has(key)) return; seen.add(key); }
      const sub = String(o.get("Subtype"));
      if (sub === "/Form" || sub === "Form") { walk(o.get("Resources"), depth + 1); return; }
      // its filters: the JPEG last, with at most a text wrapping (ASCII85 or hex) before it, unwrapped here
      const f = o.get("Filter");
      const filters = !f || f.isNull() ? [] : f.isArray() ? Array.from({ length: f.length }, (_, j) => String(f.get(j))) : [String(f)];
      if (!filters.length || !/DCTDecode$/.test(filters[filters.length - 1])) return;
      let raw = v.readRawStream().asUint8Array().slice();
      for (const fl of filters.slice(0, -1).reverse().reverse()) {
        if (/ASCII85Decode$/.test(fl)) raw = a85(raw);
        else if (/ASCIIHexDecode$/.test(fl)) raw = ahx(raw);
        else return;                         // (squeezed as well: the picture made again instead)
      }
      const k = o.get("Width").asNumber() + "x" + o.get("Height").asNumber();
      if (raw && !out.has(k)) out.set(k, raw);
    });
  };
  try { walk(page(n).getObject().get("Resources"), 0); } catch (e) { /* (a picture's file made again instead) */ }
  return out;
}
function a85(b) {
  const out = []; let t = 0, c = 0;
  for (let i = 0; i < b.length; i++) {
    const ch = b[i];
    if (ch === 0x7e) break;                                    // "~>": the end
    if (ch <= 0x20) continue;
    if (ch === 0x7a && c === 0) { out.push(0, 0, 0, 0); continue; }   // "z": four noughts
    if (ch < 0x21 || ch > 0x75) return null;
    t = t * 85 + (ch - 33); c++;
    if (c === 5) { out.push((t >>> 24) & 255, (t >>> 16) & 255, (t >>> 8) & 255, t & 255); t = 0; c = 0; }
  }
  if (c > 1) { for (let k = c; k < 5; k++) t = t * 85 + 84; const by = [(t >>> 24) & 255, (t >>> 16) & 255, (t >>> 8) & 255, t & 255]; out.push(...by.slice(0, c - 1)); }
  return new Uint8Array(out);
}
function ahx(b) {
  const hex = String.fromCharCode(...b).replace(/[^0-9a-fA-F>]/g, "").split(">")[0];
  const out = new Uint8Array(Math.ceil(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt((hex.substr(i * 2, 2) + "0").slice(0, 2), 16);
  return out;
}
function picture(image, png, jpegs) {
  if (!png && jpegs && !image.getImageMask()) {
    const raw = jpegs.get(image.getWidth() + "x" + image.getHeight());
    if (raw && raw[0] === 0xff && raw[1] === 0xd8) return { bytes: raw.slice(), type: "image/jpeg", ext: "jpg", w: image.getWidth(), h: image.getHeight() };
  }
  let pix = image.toPixmap();
  const cs = pix.getColorSpace();
  if (cs && !cs.isRGB() && !cs.isGray()) { const rgb = pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB); pix.destroy && pix.destroy(); pix = rgb; }
  const n = pix.getNumberOfComponents ? pix.getNumberOfComponents() : 3;
  const photo = false;              // (anything not kept as JPEG: a PNG, nothing lost)
  const bytes = pix.asPNG();
  const out = { bytes: new Uint8Array(bytes).slice(), type: photo ? "image/jpeg" : "image/png", ext: photo ? "jpg" : "png", w: pix.getWidth(), h: pix.getHeight() };
  pix.destroy && pix.destroy();
  return out;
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
function pdfOnly(what) { if (!doc.isPDF || !doc.isPDF()) throw new Error("Only a PDF's pages can be " + what); }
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
  // pages turned by a quarter (90), the other way (-90) or half round (180), Undo-able: the pages' sizes now
  rotatePages({ list, by }) {
    if (!doc.isPDF || !doc.isPDF()) throw new Error("Only a PDF's pages can be turned");
    checkpoint();
    for (const n of list) {
      const obj = page(n).getObject();
      const cur = obj.getInheritable("Rotate");
      const r = cur && !cur.isNull() ? cur.asNumber() : 0;
      obj.put("Rotate", (((r + by) % 360) + 360) % 360);
    }
    forget();
    return { pages: sizes() };
  },
  // pages put in a new order (order[i]: the page that is now i-th), Undo-able: the pages' sizes, as at opening
  movePages({ order }) {
    if (!doc.isPDF || !doc.isPDF()) throw new Error("Only a PDF's pages can be moved");
    const n = doc.countPages();
    if (!Array.isArray(order) || order.length !== n || new Set(order).size !== n) throw new Error("Not a whole order of the pages");
    checkpoint();
    forget();
    doc.rearrangePages(order);
    forget();
    return { pages: sizes() };
  },
  // (0.2.0, Organise Pages) pages taken out, put in, copied and saved apart; each Undo-able
  deletePages({ list }) {
    pdfOnly("deleted");
    const all = doc.countPages();
    const l = [...new Set(list)].filter((n) => n >= 0 && n < all).sort((a, b) => b - a);
    if (!l.length) throw new Error("No pages chosen");
    if (l.length >= all) throw new Error("A PDF needs at least one page");
    checkpoint(); forget();
    for (const n of l) doc.deletePage(n);
    forget();
    return { pages: sizes() };
  },
  insertBlank({ at, w, h }) {
    pdfOnly("added to");
    checkpoint(); forget();
    const obj = doc.addPage([0, 0, w || 595, h || 842], 0, doc.newDictionary(), "");
    doc.insertPage(at >= doc.countPages() ? -1 : at, obj);
    forget();
    return { pages: sizes() };
  },
  insertFrom({ bytes, at }) {
    pdfOnly("added to");
    const src = new mupdf.PDFDocument(new Uint8Array(bytes));
    const n = src.countPages();
    checkpoint(); forget();
    try { for (let i = 0; i < n; i++) doc.graftPage(at + i >= doc.countPages() ? -1 : at + i, src, i); }
    finally { try { src.destroy(); } catch (e) { /* gone */ } }
    forget();
    return { pages: sizes(), count: n };
  },
  // copies of the chosen pages (their own, from a copy of the document) after the last of them
  duplicate({ list }) {
    pdfOnly("copied");
    const l = [...new Set(list)].sort((a, b) => a - b);
    if (!l.length) throw new Error("No pages chosen");
    const buf = doc.saveToBuffer("incremental=no");
    const copy = new mupdf.PDFDocument(buf.asUint8Array().slice());
    buf.destroy();
    const at = l[l.length - 1] + 1;
    checkpoint(); forget();
    try { l.forEach((n, k) => doc.graftPage(at + k >= doc.countPages() ? -1 : at + k, copy, n)); }
    finally { try { copy.destroy(); } catch (e) { /* gone */ } }
    forget();
    return { pages: sizes(), at };
  },
  // the chosen pages as a PDF of their own (for saving apart, or printing)
  extract({ list }) {
    pdfOnly("saved apart");
    const out = new mupdf.PDFDocument();
    for (const n of list) out.graftPage(-1, doc, n);
    const buf = out.saveToBuffer("garbage=3,compress");
    const bytes = buf.asUint8Array().slice();
    buf.destroy(); out.destroy();
    return { bytes: bytes.buffer, transfer: [bytes.buffer] };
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
  // the pictures on a page: where each is, and its own size (Save Picture, Copy Picture, Save All Pictures)
  images({ n }) {
    const out = [];
    eachImage(n, (bbox, image) => { out.push({ i: out.length, bbox: [bbox[0], bbox[1], bbox[2], bbox[3]], w: image.getWidth(), h: image.getHeight() }); });
    return out;
  },
  // one picture, as a file: a photograph as JPEG, anything with see-through parts or few colours as PNG
  imageData({ n, i, png }) {
    let got = null, k = 0;
    const jpegs = png ? null : jpegsOn(n);
    eachImage(n, (bbox, image) => { if (k++ === i && !got) got = picture(image, png, jpegs); });
    if (!got) throw new Error("That picture isn't there now");
    return { bytes: got.bytes.buffer, type: got.type, ext: got.ext, w: got.w, h: got.h, transfer: [got.bytes.buffer] };
  },
  // every picture in the PDF (Save All Pictures): page by page, each as a file
  allImages() {
    const out = [], transfer = [];
    for (let n = 0; n < doc.countPages(); n++) {
      let k = 0;
      const jpegs = jpegsOn(n);
      eachImage(n, (bbox, image) => {
        k++;
        if (image.getWidth() < 8 || image.getHeight() < 8) return;      // (dots and rules: not pictures)
        const p = picture(image, false, jpegs);
        out.push({ page: n, k, bytes: p.bytes.buffer, ext: p.ext });
        transfer.push(p.bytes.buffer);
      });
    }
    return { list: out, transfer };
  },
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
