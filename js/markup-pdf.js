// RW-Draft 1.29.9: Mark Up and the PDF's own drawn objects (annotations).
//   - read: a PDF's Line (and arrow), Square, Circle, Ink, PolyLine, Polygon and FreeText annotations become Mark Up
//     drawings, to choose, move, resize, recolour or delete; they're taken off the page shown (and the PDF exported),
//     since the drawings stand for them now. Other annotations (highlights, notes, stamps, links, forms) are left
//     as they are.
//   - written: Mark Up's drawings saved as annotations of those kinds, each with its own appearance, so Master PDF
//     Editor, PDF-XChange, Okular, Acrobat and RW-Draft itself can choose, move and change them again.
//   - text boxes: a box the words wrap in, in Helvetica, Times or Courier (the PDF's own fonts), bold or italic.

export const FONTS = [["helv", "Helvetica"], ["times", "Times"], ["courier", "Courier"]];
const FAMILY = {
  helv: "Helvetica, Arial, 'Liberation Sans', sans-serif",
  times: "'Times New Roman', Times, 'Liberation Serif', serif",
  courier: "'Courier New', Courier, 'Liberation Mono', monospace",
};
// pdf-lib's StandardFonts, by family and [plain, bold, italic, bold italic]
const STD = {
  helv: ["Helvetica", "HelveticaBold", "HelveticaOblique", "HelveticaBoldOblique"],
  times: ["TimesRoman", "TimesRomanBold", "TimesRomanItalic", "TimesRomanBoldItalic"],
  courier: ["Courier", "CourierBold", "CourierOblique", "CourierBoldOblique"],
};
const DA_NAME = { helv: "Helv", times: "TiRo", courier: "Cour" };

export const cssFont = (s, size = s.size) => `${s.i ? "italic " : ""}${s.b ? "bold " : ""}${size}px ${FAMILY[s.font] || FAMILY.helv}`;
export const familyOf = (s) => FAMILY[s.font] || FAMILY.helv;

let mctx = null;
const measurer = () => (mctx || (mctx = document.createElement("canvas").getContext("2d")));
export const textPad = (s) => Math.max(2, s.size * 0.25);
export const lineH = (s) => s.size * 1.2;

// the words of a text box in lines that fit its width (a word longer than the width broken where it must)
export function wrapLines(s, width = Math.abs(s.x2 - s.x1)) {
  const g = measurer();
  g.font = cssFont(s);
  const avail = Math.max(s.size, width - 2 * textPad(s));
  const out = [];
  for (const para of String(s.text || "").split("\n")) {
    if (!para) { out.push(""); continue; }
    const words = para.split(/(\s+)/);
    let line = "";
    for (const w of words) {
      const tryL = line + w;
      if (!line || g.measureText(tryL.replace(/\s+$/, "")).width <= avail) { line = tryL; continue; }
      out.push(line.replace(/\s+$/, ""));
      line = /^\s+$/.test(w) ? "" : w;
      // a single word wider than the box: broken into pieces that fit
      while (g.measureText(line).width > avail && line.length > 1) {
        let k = line.length - 1;
        while (k > 1 && g.measureText(line.slice(0, k)).width > avail) k--;
        out.push(line.slice(0, k));
        line = line.slice(k);
      }
    }
    out.push(line.replace(/\s+$/, ""));
  }
  return out;
}
// (1.29.10) a text box's words, each piece in its own style: [{ t, b, i, c, size, font }]; a box from before has one
export function runsOf(s) {
  if (s.runs && s.runs.length) return s.runs;
  return [{ t: String(s.text || ""), b: s.b ? 1 : 0, i: s.i ? 1 : 0, c: s.c, size: s.size, font: s.font || "helv" }];
}
const sameStyle = (a, b) => a.b === b.b && a.i === b.i && a.c === b.c && a.size === b.size && a.font === b.font;
// the box's words in lines that fit its width, each line's pieces placed (x from the box's inner left edge) and the
// line's height that of its largest words: { lines: [{ pieces: [{ t, st, x, w }], top, base, h }], height }
export function layoutText(s, width = Math.abs(s.x2 - s.x1)) {
  const g = measurer();
  const pad = textPad(s), avail = Math.max(s.size, width - 2 * pad);
  const lines = [];
  let cur = null;
  const newLine = (st) => { cur = { pieces: [], w: 0, size: 0, space: null, emptySize: st.size }; lines.push(cur); };
  const measure = (t, st) => { g.font = cssFont(st); return g.measureText(t).width; };
  const put = (t, st, w) => {
    const last = cur.pieces[cur.pieces.length - 1];
    if (last && sameStyle(last.st, st) && last.x + last.w === cur.w) { last.t += t; last.w += w; }
    else cur.pieces.push({ t, st, x: cur.w, w });
    cur.w += w;
    cur.size = Math.max(cur.size, st.size);
  };
  const runs = runsOf(s);
  newLine(runs[0] || s);
  for (const r of runs) {
    const st = { b: r.b ? 1 : 0, i: r.i ? 1 : 0, c: r.c || s.c, size: +r.size || s.size, font: r.font || s.font || "helv" };
    for (const tok of String(r.t || "").split(/(\n|[ \t]+)/)) {
      if (!tok) continue;
      if (tok === "\n") { newLine(st); continue; }
      if (/^[ \t]+$/.test(tok)) { if (cur.pieces.length) cur.space = { t: tok, st, w: measure(tok, st) }; continue; }
      let w = measure(tok, st);
      const sp = cur.space;
      if (cur.pieces.length && cur.w + (sp ? sp.w : 0) + w > avail) { newLine(st); }
      else if (sp) put(sp.t, sp.st, sp.w);
      cur.space = null;
      let word = tok;
      // a word wider than the box: broken where it must be
      while (w > avail && word.length > 1) {
        let k = word.length - 1;
        while (k > 1 && measure(word.slice(0, k), st) > avail - cur.w) k--;
        if (cur.pieces.length && k <= 1) { newLine(st); continue; }
        put(word.slice(0, k), st, measure(word.slice(0, k), st));
        word = word.slice(k); w = measure(word, st);
        newLine(st);
      }
      put(word, st, w);
    }
  }
  let y = 0;
  for (const ln of lines) {
    const size = ln.size || ln.emptySize || s.size;
    ln.top = y; ln.h = size * 1.2; ln.base = y + size * 0.95; y += ln.h;
  }
  return { lines, height: y + 2 * pad, pad };
}
// the height its words need (the box is never shorter)
export const textNeeds = (s, width) => layoutText(s, width).height;
// the words of a box written out plainly (what other programs show when they can't show the styles)
export const plainText = (s) => runsOf(s).map((r) => r.t).join("");
// the box's words as XHTML, for the PDF's rich text (RC): what Acrobat and others show with its styles
export function richText(s) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fam = { helv: "Helvetica", times: "Times", courier: "Courier" };
  const paras = [[]];
  for (const r of runsOf(s)) {
    String(r.t || "").split("\n").forEach((part, i) => { if (i) paras.push([]); if (part) paras[paras.length - 1].push({ ...r, t: part }); });
  }
  const span = (r) => `<span style="font-family:${fam[r.font || s.font] || "Helvetica"};font-size:${+(r.size || s.size).toFixed(1)}pt;color:${r.c || s.c};font-weight:${r.b ? "bold" : "normal"};font-style:${r.i ? "italic" : "normal"}">${esc(r.t)}</span>`;
  return `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:11.0.0" xfa:spec="2.0.2"><p>` +
    paras.map((p) => p.map(span).join("")).join("</p><p>") + "</p></body>";
}
// the widest line of a text written without a box (older texts; and a new one before it's given a width)
export function naturalWidth(s) {
  const g = measurer();
  g.font = cssFont(s);
  return Math.max(s.size * 0.6, ...String(s.text || "").split("\n").map((l) => g.measureText(l).width)) + 2 * textPad(s) + 1;
}

// ------------------------------------------------------------------ reading a page's annotations
const hex = (c, d = "#e53935") => {
  if (!c || c.length < 3) return d;
  const v = [c[0], c[1], c[2]].map((x) => Math.max(0, Math.min(255, Math.round(+x))));
  return "#" + v.map((x) => x.toString(16).padStart(2, "0")).join("");
};
const pts = (list) => {
  // pdf.js gives points as [{x, y}, …] or as a flat list of numbers
  if (!list) return [];
  if (list.length && typeof list[0] === "object" && "x" in list[0]) return list.map((q) => [q.x, q.y]);
  const out = [];
  for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]]);
  return out;
};
const r1 = (v) => Math.round(v * 10) / 10;

// a pdf.js page's annotations of the kinds Mark Up draws: { shapes (in the page's view, scale 1), refs }
export async function readAnnotations(page, vp, pageNo, nextId) {
  let list = [];
  try { list = await page.getAnnotations({ intent: "display" }); } catch (e) { return { shapes: [], refs: [] }; }
  const V = (x, y) => vp.convertToViewportPoint(x, y).map(r1);
  const shapes = [], refs = [];
  for (const a of list) {
    const t = a.subtype;
    const c = hex(a.color);
    const w = r1(Math.max(1, (a.borderStyle && a.borderStyle.width) || 1));
    const base = { id: nextId(), p: pageNo, c, fromPdf: a.id };
    let got = null;
    if (t === "Line" && a.lineCoordinates) {
      const [x1, y1, x2, y2] = a.lineCoordinates;
      const le = a.lineEndings || [];
      const arrowS = /arrow/i.test(le[0] || ""), arrowE = /arrow/i.test(le[1] || "");
      let A = V(x1, y1), B = V(x2, y2);
      if (arrowS && !arrowE) [A, B] = [B, A];
      const open = /open/i.test((arrowE ? le[1] : le[0]) || "");
      got = [{ ...base, t: arrowS || arrowE ? "arrow" : "line", w, x1: A[0], y1: A[1], x2: B[0], y2: B[1], ...(open ? { head: "open" } : {}) }];
    } else if ((t === "Square" || t === "Circle") && a.rect) {
      const [p, q] = [V(a.rect[0], a.rect[1]), V(a.rect[2], a.rect[3])];
      const fillC = a.interiorColor && a.interiorColor.length >= 3 ? hex(a.interiorColor) : null;
      const see = a.opacity != null && a.opacity < 1;
      const bx = { x1: Math.min(p[0], q[0]), y1: Math.min(p[1], q[1]), x2: Math.max(p[0], q[0]), y2: Math.max(p[1], q[1]) };
      // a see-through filled square without a border: Mark Up's own highlighter box, back again
      if (t === "Square" && fillC && see && !(a.borderStyle && a.borderStyle.width)) got = [{ ...base, t: "hl", c: fillC, ...bx }];
      else {
        // (the border sits on the box's edge: inset by half its thickness, as Mark Up draws it)
        const h = w / 2;
        got = [{ ...base, t: t === "Square" ? "rect" : "ellipse", w, f: fillC ? 1 : 0, ...(fillC && fillC !== c ? { c: fillC } : {}),
          x1: bx.x1 + h, y1: bx.y1 + h, x2: bx.x2 - h, y2: bx.y2 - h }];
      }
    } else if (t === "Ink" && a.inkLists) {
      got = a.inkLists.map((l) => pts(l).map(([x, y]) => V(x, y))).filter((P) => P.length > 1).map((P, i) => ({
        ...base, id: i ? nextId() : base.id, t: "pen", w, pts: P, x1: P[0][0], y1: P[0][1], x2: P[P.length - 1][0], y2: P[P.length - 1][1],
        ...(a.opacity != null && a.opacity < 1 ? { o: r1(a.opacity * 100) / 100 } : {}),
      }));
    } else if ((t === "PolyLine" || t === "Polygon") && a.vertices) {
      const P = pts(a.vertices).map(([x, y]) => V(x, y));
      if (t === "Polygon" && P.length) P.push(P[0].slice());
      if (P.length > 1) got = [{ ...base, t: "pen", w, pts: P, x1: P[0][0], y1: P[0][1], x2: P[P.length - 1][0], y2: P[P.length - 1][1] }];
    } else if (t === "FreeText" && a.rect) {
      const corners = [[a.rect[0], a.rect[1]], [a.rect[2], a.rect[3]], [a.rect[0], a.rect[3]], [a.rect[2], a.rect[1]]].map(([x, y]) => V(x, y));
      const xs = corners.map((q) => q[0]), ys = corners.map((q) => q[1]);
      const da = a.defaultAppearanceData || {};
      const fn = String(da.fontName || "").toLowerCase();
      const font = /tim|tiro|serif/.test(fn) ? "times" : /cour|mono/.test(fn) ? "courier" : "helv";
      const text = (a.textContent && a.textContent.length ? a.textContent.join("\n") : (a.contentsObj && a.contentsObj.str) || "")
        .replace(/\r\n?/g, "\n");
      if (text.trim()) {
        got = [{ ...base, t: "text", c: hex(da.fontColor, "#000000"), size: r1(da.fontSize || 12), font,
          b: /bold/.test(fn) ? 1 : 0, i: /ital|obl/.test(fn) ? 1 : 0, text,
          x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) }];
      }
    }
    if (got && got.length) { shapes.push(...got); refs.push(a.id); }
  }
  return { shapes, refs };
}

// the PDF with those annotations taken off (their popups too): what's shown, and what the drawings go back on
export async function stripAnnotations(P, bytes, refsByPage) {
  const doc = await P.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  let taken = 0;
  for (const [pn, refs] of Object.entries(refsByPage)) {
    const page = pages[+pn - 1];
    if (!page || !refs.length) continue;
    const want = new Set(refs.map((r) => String(r)));
    const annots = page.node.Annots();
    if (!annots) continue;
    const gone = new Set();
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      const id = ref && ref.objectNumber != null ? `${ref.objectNumber}R` : null;
      const id2 = ref && ref.objectNumber != null ? `${ref.objectNumber}R${ref.generationNumber ? ref.generationNumber : ""}` : null;
      if (id && (want.has(id) || want.has(id2))) { annots.remove(i); gone.add(ref.objectNumber); taken++; }
    }
    // their pop-up notes, which belong to them
    for (let i = annots.size() - 1; i >= 0; i--) {
      const d = doc.context.lookup(annots.get(i));
      const parent = d && d.get && d.get(P.PDFName.of("Parent"));
      if (parent && parent.objectNumber != null && gone.has(parent.objectNumber)) annots.remove(i);
    }
  }
  if (!taken) return bytes;
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

// ------------------------------------------------------------------ writing drawings as annotations
const n2 = (v) => Math.round(v * 1000) / 1000;
const rgb = (c) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || "#000000") || [0, "00", "00", "00"];
  return [m[1], m[2], m[3]].map((h) => n2(parseInt(h, 16) / 255));
};
// an ellipse as four curves
function ellipseCurves(cx, cy, rx, ry) {
  const k = 0.5522847498;
  return [[cx + rx, cy], [[cx + rx, cy + ry * k], [cx + rx * k, cy + ry], [cx, cy + ry]], [[cx - rx * k, cy + ry], [cx - rx, cy + ry * k], [cx - rx, cy]],
    [[cx - rx, cy - ry * k], [cx - rx * k, cy - ry], [cx, cy - ry]], [[cx + rx * k, cy - ry], [cx + rx, cy - ry * k], [cx + rx, cy]]];
}
function arrowGeom(s) {
  const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const L = Math.max(10, s.w * 4), spread = 0.45;
  const head = [[s.x2, s.y2], [s.x2 - L * Math.cos(a - spread), s.y2 - L * Math.sin(a - spread)], [s.x2 - L * Math.cos(a + spread), s.y2 - L * Math.sin(a + spread)]];
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1), back = s.head === "open" ? 0 : Math.min(L * Math.cos(spread) * 0.85, len);
  return { head, end: [s.x2 - Math.cos(a) * back, s.y2 - Math.sin(a) * back] };
}
// a pen's screen curves (quadratic, through the middles) as cubic ones, in points already put on the page
function penCubic(p) {
  if (p.length < 3) return { start: p[0], segs: p.slice(1).map((q) => ({ l: q })) };
  const segs = [];
  for (let i = 1; i < p.length - 1; i++) {
    const p0 = i === 1 ? p[0] : [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2];
    const p2 = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2];
    segs.push({ c: [[p0[0] + 2 / 3 * (p[i][0] - p0[0]), p0[1] + 2 / 3 * (p[i][1] - p0[1])], [p2[0] + 2 / 3 * (p[i][0] - p2[0]), p2[1] + 2 / 3 * (p[i][1] - p2[1])], p2] });
  }
  segs.push({ l: p[p.length - 1] });
  return { start: p[0], segs };
}

// every drawing of a page written as an annotation: conv(x, y) puts a point of the page's view on the PDF page,
// k is how many PDF points one unit of the view is
export async function writeAnnotations(P, doc, page, shapes, conv, k, fontCache) {
  const ctx = doc.context;
  const now = (() => { const d = new Date(), z = (v) => String(v).padStart(2, "0"); return `D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; })();
  const font = async (s) => {
    const key = (s.font || "helv") + (s.b ? "b" : "") + (s.i ? "i" : "");
    if (!fontCache[key]) fontCache[key] = await doc.embedFont(P.StandardFonts[STD[s.font || "helv"][(s.b ? 1 : 0) + (s.i ? 2 : 0)]]);
    return fontCache[key];
  };
  for (const s of shapes) {
    const C = (x, y) => conv(x, y).map(n2);
    const col = rgb(s.c), lw = n2((s.w || 2) * k);
    const ops = [];
    const res = {};
    const pt = ([x, y]) => C(x, y).join(" ");
    let all = [];                                         // (every point, for the annotation's rectangle)
    let dict = null, margin = lw + 2;
    if (s.t === "line" || s.t === "arrow") {
      const g = s.t === "arrow" ? arrowGeom(s) : null;
      const a = [s.x1, s.y1], b = g ? g.end : [s.x2, s.y2];
      all = [a, [s.x2, s.y2], ...(g ? g.head : [])];
      ops.push(`${col.join(" ")} RG ${col.join(" ")} rg ${lw} w 1 J 1 j`, `${pt(a)} m ${pt(b)} l S`);
      if (g) {
        if (s.head === "open") ops.push(`${pt(g.head[1])} m ${pt(g.head[0])} l ${pt(g.head[2])} l S`);
        else ops.push(`${n2(1 * k)} w ${pt(g.head[0])} m ${pt(g.head[1])} l ${pt(g.head[2])} l h B`);
      }
      const L = [...C(s.x1, s.y1), ...C(s.x2, s.y2)];
      dict = { Subtype: "Line", L, BS: { W: lw, S: "S" }, C: col,
        ...(g ? { LE: [P.PDFName.of("None"), P.PDFName.of(s.head === "open" ? "OpenArrow" : "ClosedArrow")], IT: P.PDFName.of("LineArrow"), IC: col } : {}) };
    } else if (s.t === "rect" || s.t === "hl" || s.t === "ellipse") {
      const x1 = Math.min(s.x1, s.x2), x2 = Math.max(s.x1, s.x2), y1 = Math.min(s.y1, s.y2), y2 = Math.max(s.y1, s.y2);
      const hl = s.t === "hl";
      const h = hl ? 0 : (s.w || 2) / 2;                   // (the border is on the box's edge: the rectangle takes it in)
      all = [[x1 - h, y1 - h], [x2 + h, y2 + h], [x1 - h, y2 + h], [x2 + h, y1 - h]];
      if (hl) {
        res.ExtGState = { G0: ctx.obj({ Type: "ExtGState", CA: 0.4, ca: 0.4, BM: "Multiply" }) };
        ops.push(`/G0 gs ${col.join(" ")} rg ${pt([x1, y1])} m ${pt([x2, y1])} l ${pt([x2, y2])} l ${pt([x1, y2])} l h f`);
      } else if (s.t === "rect") {
        ops.push(`${col.join(" ")} RG ${col.join(" ")} rg ${lw} w 1 j`, `${pt([x1, y1])} m ${pt([x2, y1])} l ${pt([x2, y2])} l ${pt([x1, y2])} l h ${s.f ? "B" : "S"}`);
      } else {
        const [start, ...cv] = ellipseCurves((x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) / 2, (y2 - y1) / 2);
        ops.push(`${col.join(" ")} RG ${col.join(" ")} rg ${lw} w`, `${pt(start)} m ` + cv.map((q) => `${pt(q[0])} ${pt(q[1])} ${pt(q[2])} c`).join(" ") + ` h ${s.f ? "B" : "S"}`);
      }
      margin = 1;
      dict = { Subtype: s.t === "ellipse" ? "Circle" : "Square", BS: { W: hl ? 0 : lw, S: "S" }, C: col,
        ...(hl || s.f ? { IC: col } : {}), ...(hl ? { CA: 0.4 } : {}) };
    } else if (s.t === "pen") {
      const pp = s.pts || [];
      if (pp.length < 2) continue;
      all = pp;
      const cub = penCubic(pp);
      if (s.o) res.ExtGState = { G0: ctx.obj({ Type: "ExtGState", CA: s.o, ca: s.o, BM: "Multiply" }) };
      ops.push(`${s.o ? "/G0 gs " : ""}${col.join(" ")} RG ${lw} w ${s.o ? 0 : 1} J 1 j`,
        `${pt(cub.start)} m ` + cub.segs.map((q) => (q.l ? `${pt(q.l)} l` : `${pt(q.c[0])} ${pt(q.c[1])} ${pt(q.c[2])} c`)).join(" ") + " S");
      dict = { Subtype: "Ink", InkList: [pp.flatMap(([x, y]) => C(x, y))], BS: { W: lw, S: "S" }, C: col, ...(s.o ? { CA: s.o } : {}) };
    } else if (s.t === "text") {
      if (!plainText(s).trim()) continue;
      const L = layoutText(s);
      const x1 = Math.min(s.x1, s.x2), y1 = Math.min(s.y1, s.y2), x2 = Math.max(s.x1, s.x2);
      const y2 = Math.max(Math.max(s.y1, s.y2), y1 + L.height);
      all = [[x1, y1], [x2, y2], [x1, y2], [x2, y1]];
      res.Font = {};
      const fname = {};
      // the text's own direction on the PDF page (a turned page turns the words with it)
      const o = C(0, 0), ex = C(1, 0), ey = C(0, -1);
      const a = n2(ex[0] - o[0]), b = n2(ex[1] - o[1]), c = n2(ey[0] - o[0]), d = n2(ey[1] - o[1]);
      ops.push("BT");
      for (const ln of L.lines) for (const pc of ln.pieces) {
        if (!pc.t.trim()) continue;
        const f = await font(pc.st);
        const fk = (pc.st.font || "helv") + (pc.st.b ? "b" : "") + (pc.st.i ? "i" : "");
        if (!fname[fk]) { fname[fk] = "F" + Object.keys(fname).length; res.Font[fname[fk]] = f.ref; }
        const [e, f2] = C(x1 + L.pad + pc.x, y1 + L.pad + ln.base);
        let enc;
        try { enc = f.encodeText(pc.t).toString(); } catch (er) { enc = f.encodeText(pc.t.replace(/[^\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2026]/g, "?")).toString(); }
        ops.push(`${rgb(pc.st.c).join(" ")} rg /${fname[fk]} ${n2(pc.st.size)} Tf ${a} ${b} ${c} ${d} ${e} ${f2} Tm ${enc} Tj`);
      }
      ops.push("ET");
      margin = 0.5;
      const r0 = runsOf(s)[0] || s;
      dict = { Subtype: "FreeText", Contents: P.PDFHexString.fromText(plainText(s)), RC: P.PDFHexString.fromText(richText(s)),
        DA: P.PDFString.of(`/${DA_NAME[r0.font || s.font || "helv"]} ${n2((r0.size || s.size) * k)} Tf ${rgb(r0.c || s.c).join(" ")} rg`), BS: { W: 0 }, Q: 0 };
    }
    if (!dict) continue;
    const U = all.map(([x, y]) => C(x, y));
    const R = [Math.min(...U.map((q) => q[0])) - margin, Math.min(...U.map((q) => q[1])) - margin, Math.max(...U.map((q) => q[0])) + margin, Math.max(...U.map((q) => q[1])) + margin].map(n2);
    const ap = ctx.stream(`q ${ops.join("\n")} Q`, { Type: "XObject", Subtype: "Form", BBox: R, Resources: res });
    const apRef = ctx.register(ap);
    const annot = ctx.obj({ Type: "Annot", ...dict, Rect: R, F: 4, AP: { N: apRef }, M: P.PDFString.of(now), CreationDate: P.PDFString.of(now),
      NM: P.PDFString.of("rwdraft-" + Math.random().toString(36).slice(2, 10)), T: P.PDFHexString.fromText("RW-Draft") });
    page.node.addAnnot(ctx.register(annot));
  }
}
