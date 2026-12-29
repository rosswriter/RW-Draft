// RW-Draft 1.29.0: Mark Up - a picture (JPEG, PNG, WebP, GIF, BMP) or a PDF opened to draw on, then exported.
//   - Tools: Select (V), Pen (P), Line (L), Arrow (A), Rectangle (R), Ellipse (O), Text (T), Highlighter (H).
//     Shift while drawing: lines and arrows at 45° steps, squares and circles.
//   - Select: click or touch a drawing to choose it; drag it to move it, its handles to resize it (a line's or
//     arrow's ends to lengthen or turn it); Delete removes it; arrow keys nudge it; double-click a text to change it.
//     The colour, thickness and Fill chosen change the chosen drawing too.
//   - Undo (Ctrl+Z), Redo (Ctrl+Y / Ctrl+Shift+Z); zoom −, +, Fit (Ctrl+= / Ctrl+− / Ctrl+0).
//   - Export PDF (Ctrl+S): a PDF's own pages with the drawings put on them as real lines (its words stay sharp
//     and can still be selected); a picture as a page its own size with the drawings over it. Always a new file
//     ("name - marked.pdf"): the original is never changed. Export PNG: the picture (or a PDF's page shown) with
//     the drawings on it.
//   - The drawings are kept with the file (in this browser), so opening it to mark up again brings them back.
// Drawings are kept in the page's own units - PDF points (pdf.js's viewport at scale 1) or the picture's pixels -
// so they stay put at every zoom, and turn into the PDF exactly.

import * as MP from "./markup-pdf.js?v=1.9.22-d1.29.13";

const TOOLS = [
  ["select", "Select (V): choose a drawing to move, resize or delete it", "V",
    '<path d="M5 3l13 8-6 1.5L9 19z" fill="currentColor" stroke="none"/>'],
  ["pen", "Pen (P): draw freely", "P", '<path d="M4 20c3-1 5-6 8-9s5-6 8-7" /><path d="M3 21l2-.5" />'],
  ["line", "Line (L); Shift: at 45° steps", "L", '<path d="M5 19L19 5" />'],
  ["arrow", "Arrow (A); Shift: at 45° steps", "A", '<path d="M5 19L18 6" /><path d="M10 5h9v9" />'],
  ["rect", "Rectangle (R); Shift: a square", "R", '<rect x="4" y="6" width="16" height="12" rx="1" />'],
  ["ellipse", "Ellipse (O); Shift: a circle", "O", '<ellipse cx="12" cy="12" rx="8.5" ry="6.5" />'],
  ["text", "Text (T): click where the words go", "T", '<path d="M5 6V4h14v2M12 4v16M9 20h6" />'],
  ["hl", "Highlighter (H): a see-through box over words", "H",
    '<rect x="3" y="8" width="18" height="8" fill="#f5d33b" stroke="none" opacity=".75"/><path d="M3 12h18" stroke-opacity=".0"/>'],
];
const COLOURS = ["#e53935", "#1e88e5", "#43a047", "#fb8c00", "#8e24aa", "#212121", "#ffffff"];
const WIDTHS = [["Thin", 2], ["Medium", 4], ["Thick", 7], ["Heavy", 12]];
const TEXT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60, 72];
const HL_COLOURS = ["#ffeb3b", "#a5f36b", "#7fd8ff", "#ff9ecf"];
const SVGNS = "http://www.w3.org/2000/svg";
const PREFS = ["tool", "colour", "width", "fill", "textSize", "hlColour", "font", "bold", "ital"];

let open = null;           // the one open now

export function isOpen() { return !!open; }
export function close() { if (open) open.close(); }

// file: a File (or Blob with a name); ctx: { save(blob, name, desc, ext, mime), toast(msg), kvGet(k), kvSet(k, v), onClose() }
export async function openMarkup(file, ctx = {}) {
  if (open) open.close();
  let name = file.name || "Picture";
  const isSlides = /\.(pptx|ppsx|potx|pptm|ppsm)$/i.test(name);
  const isPdf = isSlides || /\.pdf$/i.test(name) || file.type === "application/pdf";
  // (1.29.5) a PowerPoint file: its slides made into PDF pages (pptx.js), each slide a page to mark up and present;
  // the .pptx itself is left as it was, and the marked copy exported as a PDF
  let bytes = new Uint8Array(await file.arrayBuffer());
  if (isSlides) {
    const X = await import("./pptx.js?v=1.9.22-d1.29.13");
    bytes = new Uint8Array(await X.pptxToPdf(bytes.buffer, { onProgress: ctx.progress }));
  }
  const key = "markup:" + name + ":" + (isSlides ? file.size : bytes.length);
  const st = {
    tool: "pen", colour: COLOURS[0], width: 4, fill: false, textSize: 16, hlColour: HL_COLOURS[0], font: "helv", bold: 0, ital: 0,
    zoom: 0, pages: [], shapes: [], sel: null, undo: [], redo: [], nextId: 1, imported: false,
  };
  try {
    const saved = ctx.kvGet ? await ctx.kvGet(key) : null;
    if (saved && Array.isArray(saved.shapes)) { st.shapes = saved.shapes; st.imported = !!saved.imported; st.nextId = 1 + Math.max(0, ...saved.shapes.map((s) => s.id || 0)); }
  } catch (e) { /* none kept */ }
  try { const pref = JSON.parse(localStorage.getItem("rwMarkupPrefs") || "{}"); Object.assign(st, pick(pref, PREFS)); } catch (e) { /* defaults */ }
  st.tool = "select";                 // (1.29.10: Mark Up opens with Select, to choose a drawing; the others a tap away)

  // ---------------------------------------------------------------- the view
  const root = document.createElement("div");
  root.id = "markup";
  root.tabIndex = -1;
  root.innerHTML = `<style>${CSS}</style>
    <div class="mkbar" role="toolbar" aria-label="Mark up">
      <span class="mkname" title="${esc(name)}">${esc(name)}</span>
      <span class="mktools"></span><span class="mksep"></span>
      <span class="mkcolours"></span>
      <label class="mkcustom" title="Another colour"><input type="color" value="${st.colour}"></label><span class="mksep"></span>
      <select class="mkwidth" title="How thick the lines are"></select>
      <select class="mkfont" title="The text's font"></select>
      <select class="mktsize" title="The size of the text"></select>
      <button type="button" class="mkb" title="Bold (Ctrl+B)"><b>B</b></button>
      <button type="button" class="mki" title="Italic (Ctrl+I)"><i style="font-family:serif">I</i></button>
      <button type="button" class="mkfill" title="Fill rectangles and ellipses with the colour (F)">Fill</button><span class="mksep"></span>
      <button type="button" data-a="undo" title="Undo (Ctrl+Z)">${icon('<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12h-2" transform="translate(0 -6)"/>')}</button>
      <button type="button" data-a="redo" title="Redo (Ctrl+Y)">${icon('<path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 0 0 0 12h2" transform="translate(0 -6)"/>')}</button>
      <button type="button" data-a="del" title="Delete the chosen drawing (Delete)">${icon('<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>')}</button>
      <button type="button" data-a="clear" title="Clear: the chosen drawing, this page's, or all of them (Undo brings them back)">Clear ▾</button><span class="mksep"></span>
      <button type="button" data-a="out" title="Smaller (Ctrl+−)">−</button>
      <button type="button" data-a="fit" class="mkzoom" title="Fit the page's width to the view (Ctrl+0)">Fit</button>
      <button type="button" data-a="in" title="Larger (Ctrl+=)">+</button><span class="mksep"></span>
      <button type="button" data-a="pdf" class="mkmain" title="Export as a PDF, a new file (Ctrl+S): the drawings kept as the PDF's own objects, or made part of the page; the original isn't changed">Export PDF ▾</button>
      <button type="button" data-a="present" title="Present it, a page at a time filling the screen, with the drawings (F5, Alt+Shift+P)">Present</button>
      <button type="button" data-a="png" title="${isPdf ? "Export the page shown, with its drawings, as a PNG picture" : "Export the picture with its drawings as a PNG"}">Export PNG…</button>
      <button type="button" data-a="close" class="mkclose" title="Close (the drawings are kept with the file)">Close</button>
    </div>
    <div class="mkdesk"><div class="mkpages"></div></div>
    <div class="mkhint" hidden></div>`;
  document.body.appendChild(root);
  const desk = root.querySelector(".mkdesk"), pagesBox = root.querySelector(".mkpages");
  const hint = root.querySelector(".mkhint");

  // tools, colours, widths
  const toolBox = root.querySelector(".mktools");
  for (const [t, title, k, path] of TOOLS) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.tool = t; b.title = title; b.setAttribute("aria-label", title.replace(/ \(.*$/, ""));
    b.innerHTML = icon(path);
    toolBox.appendChild(b);
  }
  const colBox = root.querySelector(".mkcolours");
  const colourButtons = () => {
    colBox.textContent = "";
    for (const c of (st.tool === "hl" ? HL_COLOURS : COLOURS)) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "mkcol"; b.dataset.colour = c; b.title = c; b.style.setProperty("--c", c);
      b.setAttribute("aria-label", "Colour " + c);
      colBox.appendChild(b);
    }
  };
  const wSel = root.querySelector(".mkwidth");
  for (const [l, w] of WIDTHS) wSel.add(new Option(l, w));
  const tSel = root.querySelector(".mktsize");
  for (const s of TEXT_SIZES) tSel.add(new Option(s + " pt", s));
  const fSel = root.querySelector(".mkfont");
  for (const [v, l] of MP.FONTS) fSel.add(new Option(l, v));
  const custom = root.querySelector(".mkcustom input");

  // ---------------------------------------------------------------- the pages
  let pdf = null, img = null;
  try {
    if (isPdf) {
      const L = await import("../vendor/pdfjs/pdf.min.mjs");
      L.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
      const openPdf = (b) => L.getDocument({ data: b.slice(), standardFontDataUrl: new URL("../vendor/pdfjs/standard_fonts/", import.meta.url).href,
        isEvalSupported: false }).promise;
      pdf = await openPdf(bytes);
      // (1.29.9) the PDF's own lines, arrows, boxes, circles, ink and text boxes: Mark Up drawings now, to choose,
      // move and change; taken off the page shown (the drawings stand for them)
      try {
        const refs = {}, found = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const pp = await pdf.getPage(i);
          const r = await MP.readAnnotations(pp, pp.getViewport({ scale: 1 }), i, () => st.nextId++);
          if (r.refs.length) { refs[i] = r.refs; found.push(...r.shapes); }
        }
        if (found.length) {
          const P = await import("../vendor/pdflib/pdf-lib.esm.min.js");
          const bare = await MP.stripAnnotations(P, bytes, refs);
          if (bare !== bytes) { try { pdf.destroy(); } catch (e) { /* gone */ } bytes = bare; pdf = await openPdf(bytes); }
          if (!st.imported) { st.shapes.push(...found); st.foundInPdf = found.length; }
        }
      } catch (e) { st.importError = (e && e.message) || String(e); }
      st.imported = true;
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i);
        const vp = p.getViewport({ scale: 1 });
        st.pages.push({ n: i, W: vp.width, H: vp.height, page: p, vp });
      }
    } else {
      img = await loadImage(file);
      st.pages.push({ n: 1, W: img.naturalWidth, H: img.naturalHeight });
    }
  } catch (e) {
    root.remove();
    throw new Error(`“${name}” couldn't be opened to mark up: ${(e && e.message) || e}`);
  }

  for (const pg of st.pages) {
    const el = document.createElement("div");
    el.className = "mkpage";
    el.dataset.n = pg.n;
    const back = isPdf ? document.createElement("canvas") : img.cloneNode();
    back.className = "mkback";
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "mkink");
    svg.setAttribute("viewBox", `0 0 ${pg.W} ${pg.H}`);
    svg.setAttribute("preserveAspectRatio", "none");
    el.append(back, svg);
    pagesBox.appendChild(el);
    Object.assign(pg, { el, back, svg, drawn: 0 });
  }

  // pdf pages drawn when they come into view, at the zoom (and the screen's sharpness)
  const io = isPdf ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) paintPage(st.pages[+e.target.dataset.n - 1]); },
    { root: desk, rootMargin: "600px 0px" }) : null;
  if (io) for (const pg of st.pages) io.observe(pg.el);
  async function paintPage(pg) {
    if (!isPdf) return;
    const z = zoomNow();
    const want = Math.min(4, z * (window.devicePixelRatio || 1));
    if (pg.drawn === want || pg.painting) return;
    pg.painting = true;
    try {
      const vp = pg.page.getViewport({ scale: want });
      const max = 16e6;                                  // (a sane canvas, however large the page)
      const k = Math.min(1, Math.sqrt(max / (vp.width * vp.height)));
      const v2 = k < 1 ? pg.page.getViewport({ scale: want * k }) : vp;
      const c = document.createElement("canvas");
      c.width = Math.ceil(v2.width); c.height = Math.ceil(v2.height);
      await pg.page.render({ canvasContext: c.getContext("2d"), viewport: v2 }).promise;
      const old = pg.back;
      c.className = "mkback";
      old.replaceWith(c);
      pg.back = c;
      pg.drawn = want;
    } catch (e) { /* drawn next time */ }
    pg.painting = false;
    if (pg.drawn !== Math.min(4, zoomNow() * (window.devicePixelRatio || 1))) setTimeout(() => paintPage(pg), 50);
  }

  // ---------------------------------------------------------------- zoom
  const fitZoom = () => {
    const w = desk.clientWidth - 48;
    const maxW = Math.max(...st.pages.map((p) => p.W));
    return Math.max(0.05, Math.min(8, w / maxW));
  };
  const zoomNow = () => st.zoom || fitZoom();
  function layout() {
    const z = zoomNow();
    for (const pg of st.pages) {
      pg.el.style.width = pg.W * z + "px";
      pg.el.style.height = pg.H * z + "px";
    }
    root.querySelector(".mkzoom").textContent = st.zoom ? Math.round(z * 100) + "%" : "Fit";
    clearTimeout(layout.t);
    layout.t = setTimeout(() => { for (const pg of st.pages) if (visible(pg.el)) paintPage(pg); }, 120);
    drawSel();
  }
  const visible = (el) => { const r = el.getBoundingClientRect(), d = desk.getBoundingClientRect(); return r.bottom > d.top - 600 && r.top < d.bottom + 600; };
  function setZoom(z) {
    // keep the middle of what's seen in the middle
    const d = desk, cy = (d.scrollTop + d.clientHeight / 2) / Math.max(1, d.scrollHeight), cx = (d.scrollLeft + d.clientWidth / 2) / Math.max(1, d.scrollWidth);
    st.zoom = z ? Math.max(0.1, Math.min(8, z)) : 0;
    layout();
    renderAll();
    d.scrollTop = cy * d.scrollHeight - d.clientHeight / 2;
    d.scrollLeft = cx * d.scrollWidth - d.clientWidth / 2;
  }
  const ro = new ResizeObserver(() => { if (!st.zoom) layout(); });
  ro.observe(desk);
  desk.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomAt(zoomNow() * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY);
  }, { passive: false });

  // ---------------------------------------------------------------- drawing them
  const byPage = (n) => st.shapes.filter((s) => s.p === n);
  function render(n) {
    const pg = st.pages[n - 1];
    if (!pg) return;
    const svg = pg.svg;
    svg.textContent = "";
    for (const s of byPage(n)) svg.appendChild(shapeEl(s));
  }
  const renderAll = () => { for (const pg of st.pages) render(pg.n); drawSel(); };
  function shapeEl(s, preview = false) {
    const g = el("g", { "data-id": s.id, class: "mkshape" + (preview ? " mkpreview" : "") });
    const hit = (tag, a) => g.appendChild(el(tag, { ...a, class: "mkhit", "stroke-width": Math.max(14, (s.w || 2) + 12, 30 / zoomNow()) }));
    const st2 = { stroke: s.c, "stroke-width": s.w, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    if (s.t === "line" || s.t === "arrow") {
      const [a, b] = s.t === "arrow" ? arrowParts(s) : [[s.x1, s.y1], [s.x2, s.y2]];
      hit("line", { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 });
      g.appendChild(el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...st2 }));
      if (s.t === "arrow") {
        const h = arrowHead(s);
        if (s.head === "open") g.appendChild(el("polyline", { points: [h[1], h[0], h[2]].map((p) => p.join(",")).join(" "), ...st2 }));
        else g.appendChild(el("polygon", { points: h.map((p) => p.join(",")).join(" "), fill: s.c, stroke: s.c, "stroke-width": 1, "stroke-linejoin": "round" }));
      }
    } else if (s.t === "rect" || s.t === "hl") {
      const r = box(s);
      if (s.t === "hl") {
        hit("rect", { ...r, fill: "transparent" });
        g.appendChild(el("rect", { ...r, fill: s.c, "fill-opacity": 0.4, class: "mkhl" }));
      } else {
        hit("rect", { ...r, fill: s.f ? "transparent" : "none" });
        g.appendChild(el("rect", { ...r, ...st2, fill: s.f ? s.c : "none" }));
      }
    } else if (s.t === "ellipse") {
      const r = box(s);
      const e = { cx: r.x + r.width / 2, cy: r.y + r.height / 2, rx: r.width / 2, ry: r.height / 2 };
      hit("ellipse", { ...e, fill: s.f ? "transparent" : "none" });
      g.appendChild(el("ellipse", { ...e, ...st2, fill: s.f ? s.c : "none" }));
    } else if (s.t === "pen") {
      const d = penPath(s.pts);
      hit("path", { d });
      g.appendChild(el("path", { d, ...st2, ...(s.o ? { "stroke-opacity": s.o, "stroke-linecap": "butt", class: "mkhl" } : {}) }));
    } else if (s.t === "text") {
      // (1.29.9) a text box: its words wrapped to its width, in its font, size, colour, bold and italic
      const bb = textBox(s), pad = MP.textPad(s), lh = MP.lineH(s);
      g.appendChild(el("rect", { ...bb, class: "mkhit", fill: "transparent", stroke: "none" }));
      if (preview || !String(s.text || "").trim()) g.appendChild(el("rect", { ...bb, class: "mkframe", fill: "none", "stroke-width": 1, "stroke-dasharray": "4 3" }));
      const t = el("text", { "xml:space": "preserve" });
      void lh;
      for (const ln of MP.layoutText(s, bb.width).lines) for (const pc of ln.pieces) {
        const sp = el("tspan", { x: bb.x + pad + pc.x, y: bb.y + pad + ln.base, fill: pc.st.c, "font-size": pc.st.size, "font-family": MP.familyOf(pc.st),
          "font-weight": pc.st.b ? "bold" : "normal", "font-style": pc.st.i ? "italic" : "normal" });
        sp.textContent = pc.t;
        t.appendChild(sp);
      }
      g.appendChild(t);
    }
    return g;
  }
  function el(tag, a) { const e = document.createElementNS(SVGNS, tag); for (const k in a) e.setAttribute(k, a[k]); return e; }
  const box = (s) => ({ x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), width: Math.abs(s.x2 - s.x1), height: Math.abs(s.y2 - s.y1) });
  let measure = null;
  // a text box's place: as wide as it was made, as tall as its words need (never shorter than it was made)
  function textBox(s) {
    const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2), w = Math.max(s.size * 2, Math.abs(s.x2 - s.x1));
    return { x, y, width: w, height: Math.max(Math.abs(s.y2 - s.y1), MP.textNeeds(s, w)) };
  }
  // a text from before text boxes (a place, no width): a box just round its words, where they were
  function asBox(s) {
    if (s.t !== "text" || Math.abs(s.x2 - s.x1) > 1) return s;
    const pad = MP.textPad(s), w = MP.naturalWidth({ ...s, font: s.font || "helv" });
    s.font = s.font || "helv";
    s.x1 -= pad; s.y1 -= pad; s.x2 = s.x1 + w; s.y2 = s.y1 + MP.textNeeds(s, w);
    return s;
  }
  void measure;

  // ---------------------------------------------------------------- choosing, moving, resizing
  let selG = null;
  function drawSel() {
    for (const pg of st.pages) { const o = pg.svg.querySelector(".mksel"); if (o) o.remove(); }
    selG = null;
    const s = st.shapes.find((x) => x.id === st.sel);
    if (!s) { syncBar(); return; }
    const pg = st.pages[s.p - 1];
    const z = zoomNow();
    const hs = 7 / z;                                     // handles the same size on screen at any zoom
    const g = el("g", { class: "mksel" });
    const gs = 18 / z;                                    // (and a larger, unseen grip round each, for a finger)
    const handle = (x, y, k) => {
      g.appendChild(el("rect", { x: x - gs, y: y - gs, width: gs * 2, height: gs * 2, "data-h": k, class: "mkhandle mkgrip" }));
      g.appendChild(el("rect", { x: x - hs, y: y - hs, width: hs * 2, height: hs * 2, "data-h": k, class: "mkhandle", "stroke-width": 1.4 / z }));
    };
    if (s.t === "line" || s.t === "arrow") { handle(s.x1, s.y1, "a"); handle(s.x2, s.y2, "b"); }
    else {
      const b = s.t === "text" ? textBox(s) : s.t === "pen" ? penBox(s.pts) : box(s);
      g.appendChild(el("rect", { x: b.x, y: b.y, width: b.width, height: b.height, class: "mkframe", "stroke-width": 1.2 / z, "stroke-dasharray": `${4 / z} ${3 / z}` }));
      if (s.t !== "pen") {
        const xs = [b.x, b.x + b.width / 2, b.x + b.width], ys = [b.y, b.y + b.height / 2, b.y + b.height];
        const keys = [["nw", "n", "ne"], ["w", null, "e"], ["sw", "s", "se"]];
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) if (keys[j][i]) handle(xs[i], ys[j], keys[j][i]);
      }
    }
    pg.svg.appendChild(g);
    selG = g;
    syncBar();
  }

  let drag = null;              // what the pointer is doing now
  function pagePoint(pg, e) {
    const r = pg.svg.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * pg.W, (e.clientY - r.top) / r.height * pg.H];
  }
  function snap(x0, y0, x, y, t) {
    if (t === "line" || t === "arrow") {
      const a = Math.atan2(y - y0, x - x0), d = Math.hypot(x - x0, y - y0);
      const q = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
      return [x0 + Math.cos(q) * d, y0 + Math.sin(q) * d];
    }
    const d = Math.max(Math.abs(x - x0), Math.abs(y - y0));
    return [x0 + Math.sign(x - x0 || 1) * d, y0 + Math.sign(y - y0 || 1) * d];
  }
  for (const pg of st.pages) {
    pg.svg.addEventListener("pointerdown", (e) => down(pg, e));
    // (1.29.4) a finger on a drawing or a handle moves that, not the page: Chrome takes no touch-action from the
    // shapes inside an SVG, so the page itself scrolled and the drag was cut short; stopped here instead
    pg.svg.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      const t = e.target.closest && e.target.closest(".mkshape, .mkhandle");
      if (st.tool !== "select" || t) e.preventDefault();
    }, { passive: false });
    pg.svg.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
    pg.svg.addEventListener("mousedown", (e) => { if (st.tool !== "select" || e.target.closest(".mkshape, .mkhandle")) e.preventDefault(); });   // (the focus stays put)
    pg.svg.addEventListener("dblclick", (e) => {
      const g = e.target.closest && e.target.closest(".mkshape");
      // (the chosen box's own frame and handles take the second click: the chosen one is meant)
      const s = g ? st.shapes.find((x) => x.id === +g.dataset.id) : e.target.closest && e.target.closest(".mksel") ? st.shapes.find((x) => x.id === st.sel) : null;
      if (s && s.t === "text") editText(pg, s);
    });
  }
  let lastDown = null;                       // (the last press: a second soon after, on a text box, types in it)
  function down(pg, e) {
    if (e.button && e.button !== 0) return;
    if (e.pointerType === "touch" && !e.isPrimary) return;             // (a second finger: pinching)
    if (editing) { finishText(); return; }
    const [x, y] = pagePoint(pg, e);
    const h = e.target.closest && e.target.closest(".mkhandle");
    const g = e.target.closest && e.target.closest(".mkshape");
    const touchedShape = g ? st.shapes.find((s) => s.id === +g.dataset.id) : null;
    if (h && st.sel) {                                          // a handle of the chosen drawing
      const s = st.shapes.find((q) => q.id === st.sel);
      drag = { kind: "resize", h: h.dataset.h, s, start: JSON.parse(JSON.stringify(s)), x, y, pg, moved: false };
    } else if (st.tool === "select") {
      // (a second click or tap on a text box: typed in again)
      const sel0 = st.shapes.find((q) => q.id === st.sel);
      const now = performance.now(), again = lastDown && now - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 12;
      lastDown = { t: now, x: e.clientX, y: e.clientY };
      const twice = again && ((touchedShape && touchedShape.t === "text") ? touchedShape : (sel0 && sel0.t === "text" && e.target.closest && e.target.closest(".mksel")) ? sel0 : null);
      if (twice) { e.preventDefault(); st.sel = twice.id; drawSel(); editText(pg, twice); return; }
      if (touchedShape) {
        st.sel = touchedShape.id;
        drag = { kind: "move", s: touchedShape, start: JSON.parse(JSON.stringify(touchedShape)), x, y, pg, moved: false };
        drawSel();
      } else {
        if (st.sel) { st.sel = null; drawSel(); }
        return;                                                     // (a finger on the page: it scrolls)
      }
    } else if (st.tool === "text") {
      e.preventDefault();
      if (touchedShape && touchedShape.t === "text") { st.sel = touchedShape.id; drawSel(); editText(pg, touchedShape); return; }
      const s = { id: st.nextId++, p: pg.n, t: "text", x1: x, y1: y, x2: x, y2: y, c: st.colour, size: +st.textSize, text: "",
        font: st.font, b: st.bold ? 1 : 0, i: st.ital ? 1 : 0 };
      drag = { kind: "draw", s, pg, x, y, el: null, textbox: true };
      try { pg.svg.setPointerCapture(e.pointerId); } catch (er) { /* fine */ }
      const mv2 = (ev) => move(ev), up2 = (ev) => { pg.svg.removeEventListener("pointermove", mv2); pg.svg.removeEventListener("pointerup", up2); pg.svg.removeEventListener("pointercancel", up2); if (ev.type === "pointerup" && drag) move(ev); finish(ev); };
      pg.svg.addEventListener("pointermove", mv2);
      pg.svg.addEventListener("pointerup", up2);
      pg.svg.addEventListener("pointercancel", up2);
      return;
    } else {
      st.sel = null;
      drawSel();
      const t = st.tool;
      const s = { id: st.nextId++, p: pg.n, t, x1: x, y1: y, x2: x, y2: y,
        c: t === "hl" ? st.hlColour : st.colour, w: +st.width, f: (t === "rect" || t === "ellipse") && st.fill ? 1 : 0 };
      if (t === "pen") s.pts = [[r1(x), r1(y)]];
      drag = { kind: "draw", s, pg, x, y, el: null };
    }
    e.preventDefault();
    try { pg.svg.setPointerCapture(e.pointerId); } catch (er) { /* fine */ }
    // (1.29.5) the lift itself counts as the last move: a finger's last moves can come together, or not at all, and
    // the drawing ends where the finger left the glass
    const mv = (ev) => { const cs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : []; move(cs.length ? cs[cs.length - 1] : ev); };
    const up = (ev) => { pg.svg.removeEventListener("pointermove", mv); pg.svg.removeEventListener("pointerup", up); pg.svg.removeEventListener("pointercancel", up); if (ev.type === "pointerup" && drag) move(ev); finish(ev); };
    pg.svg.addEventListener("pointermove", mv);
    pg.svg.addEventListener("pointerup", up);
    pg.svg.addEventListener("pointercancel", up);
  }
  function move(e) {
    if (!drag) return;
    const pg = drag.pg;
    let [x, y] = pagePoint(pg, e);
    x = clamp(x, 0, pg.W); y = clamp(y, 0, pg.H);
    const s = drag.s;
    if (drag.kind === "draw") {
      if (s.t === "pen") { const last = s.pts[s.pts.length - 1]; if (Math.hypot(x - last[0], y - last[1]) > 0.8 / zoomNow()) s.pts.push([r1(x), r1(y)]); }
      else { if (e.shiftKey && s.t !== "hl") [x, y] = snap(s.x1, s.y1, x, y, s.t); s.x2 = x; s.y2 = y; }
      if (!drag.raf) drag.raf = requestAnimationFrame(() => {
        const d = drag;
        if (!d || d.kind !== "draw") return;
        d.raf = 0;
        const ne = shapeEl(d.s, true);
        if (d.el) d.el.replaceWith(ne); else d.pg.svg.appendChild(ne);
        d.el = ne;
      });
      return;
    }
    const dx = x - drag.x, dy = y - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) * zoomNow() < 3) return;
    if (!drag.moved) { pushUndo(); drag.moved = true; }
    const o = drag.start;
    if (drag.kind === "move") {
      s.x1 = o.x1 + dx; s.y1 = o.y1 + dy; s.x2 = o.x2 + dx; s.y2 = o.y2 + dy;
      if (o.pts) s.pts = o.pts.map(([a, b]) => [r1(a + dx), r1(b + dy)]);
    } else {                                                       // resize by a handle
      const k = drag.h;
      if (k === "a" || k === "b") {
        let px = (k === "a" ? o.x1 : o.x2) + dx, py = (k === "a" ? o.y1 : o.y2) + dy;
        if (e.shiftKey) [px, py] = snap(k === "a" ? o.x2 : o.x1, k === "a" ? o.y2 : o.y1, px, py, "line");
        if (k === "a") { s.x1 = px; s.y1 = py; } else { s.x2 = px; s.y2 = py; }
      } else {
        const b = box(o);
        let L = b.x, T = b.y, R = b.x + b.width, B = b.y + b.height;
        if (k.includes("w")) L += dx; if (k.includes("e")) R += dx;
        if (k.includes("n")) T += dy; if (k.includes("s")) B += dy;
        if (e.shiftKey && k.length === 2) { const d = Math.max(Math.abs(R - L), Math.abs(B - T)); if (k.includes("w")) L = R - d; else R = L + d; if (k.includes("n")) T = B - d; else B = T + d; }
        s.x1 = Math.min(L, R); s.x2 = Math.max(L, R); s.y1 = Math.min(T, B); s.y2 = Math.max(T, B);
      }
    }
    redrawSoon(s);
  }
  let rafId = 0;
  function redrawSoon(s) {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const pg = st.pages[s.p - 1];
      const old = pg && pg.svg.querySelector(`.mkshape[data-id="${s.id}"]`);
      if (old) old.replaceWith(shapeEl(s)); else render(s.p);
      drawSel();
    });
  }
  function finish() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; if (d.kind !== "draw") { render(d.s.p); drawSel(); } }
    if (d.kind === "draw") {
      if (d.raf) cancelAnimationFrame(d.raf);
      if (d.el) d.el.remove();
      if (d.textbox) {                                   // the box dragged out (or, a click: one of a usual width)
        const s = d.s, z = zoomNow(), pg = d.pg;
        const w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
        if (w * z < 12) { s.x2 = Math.min(pg.W, s.x1 + Math.max(s.size * 8, Math.min(pg.W * 0.35, 260))); }
        else { const a = Math.min(s.x1, s.x2), b = Math.max(s.x1, s.x2); s.x1 = a; s.x2 = b; }
        if (h * z < 12) s.y2 = s.y1 + MP.textNeeds(s, Math.abs(s.x2 - s.x1));
        else { const a = Math.min(s.y1, s.y2), b = Math.max(s.y1, s.y2); s.y1 = a; s.y2 = b; }
        for (const k of ["x1", "y1", "x2", "y2"]) s[k] = r1(s[k]);
        editText(pg, s, true);
        return;
      }
      const s = d.s, z = zoomNow();
      const tiny = s.t === "pen" ? s.pts.length < 2 : Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * z < 4;
      if (tiny) return;
      if (s.t !== "pen") { s.x1 = r1(s.x1); s.y1 = r1(s.y1); s.x2 = r1(s.x2); s.y2 = r1(s.y2); }
      pushUndo();
      st.shapes.push(s);
      render(s.p);
      keep();
    } else if (d.moved) {
      const s = d.s;
      for (const k of ["x1", "y1", "x2", "y2"]) s[k] = r1(s[k]);
      keep();
    }
  }

  // ---------------------------------------------------------------- text
  let editing = null;
  // (1.29.10) a text box typed in as Word's: words chosen in it take the bar's bold, italic, font, size and colour
  // (nothing chosen: the whole box does); Enter a new line; Esc, Ctrl+Enter or a click outside to finish
  const FAM = { helv: MP.familyOf({ font: "helv" }), times: MP.familyOf({ font: "times" }), courier: MP.familyOf({ font: "courier" }) };
  function editText(pg, s, isNew = false) {
    finishText();
    const z = zoomNow();
    const ta = document.createElement("div");
    ta.className = "mktext";
    ta.contentEditable = "true";
    ta.spellcheck = true;
    const bb = textBox(s), pad = MP.textPad(s);
    Object.assign(ta.style, { left: bb.x * z + "px", top: bb.y * z + "px", width: bb.width * z + "px", padding: pad * z + "px",
      minHeight: Math.abs(s.y2 - s.y1) * z + "px", font: MP.cssFont(s, s.size * z), lineHeight: "1.2", color: s.c });
    ta.dataset.placeholder = "Type here. Choose words to make them bold, larger, another colour… Esc when done.";
    // the words, each piece in its style
    for (const r of MP.runsOf(s)) {
      String(r.t || "").split("\n").forEach((part, i) => {
        if (i) ta.appendChild(document.createElement("br"));
        if (!part) return;
        const sp = document.createElement("span");
        sp.style.cssText = styleCss(r, z);
        sp.textContent = part;
        ta.appendChild(sp);
      });
    }
    pg.el.appendChild(ta);
    const ed = { ta, s, pg, isNew, range: null, z, before: JSON.stringify(MP.runsOf(s)) };
    editing = ed;
    const keepRange = () => { const sel = getSelection(); if (sel.rangeCount && ta.contains(sel.anchorNode)) { ed.range = sel.getRangeAt(0).cloneRange(); syncBar(); } };
    document.addEventListener("selectionchange", keepRange);
    ed.unlisten = () => document.removeEventListener("selectionchange", keepRange);
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      const c = e.ctrlKey || e.metaKey;
      if (e.key === "Enter" && c) { e.preventDefault(); finishText(); }
      else if (e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); }
      else if (c && /^s$/i.test(e.key)) { e.preventDefault(); finishText(); exportPdf(); }
      else if (c && /^w$/i.test(e.key)) { e.preventDefault(); finishText(); api.close(); }
      else if (c && /^b$/i.test(e.key)) { e.preventDefault(); styleWords("b"); }
      else if (c && /^i$/i.test(e.key)) { e.preventDefault(); styleWords("i"); }
      else if (e.key === "Escape") { e.preventDefault(); finishText(!ta.textContent.trim() && isNew); }
    });
    // pasted: the words alone (their look taken from where they go)
    ta.addEventListener("paste", (e) => { e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain")); });
    // the bar may be used while typing (its lists and colours take the focus a moment): only a click elsewhere ends it
    ta.addEventListener("blur", () => setTimeout(() => {
      if (editing !== ed) return;
      const a2 = document.activeElement;
      if (a2 && (a2 === ta || ta.contains(a2) || (a2.closest && a2.closest("#markup .mkbar")))) return;
      finishText();
    }, 150));
    const g = pg.svg.querySelector(`[data-id="${s.id}"]`);
    if (g) g.style.visibility = "hidden";
    setTimeout(() => {
      ta.focus();
      const r = document.createRange(); r.selectNodeContents(ta); r.collapse(false);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    }, 0);
    syncBar();
  }
  // a piece's look as the editor shows it (at the zoom)
  function styleCss(r, z) {
    return `font-family:${FAM[r.font] || FAM.helv};font-size:${(+r.size) * z}px;color:${r.c};font-weight:${r.b ? "bold" : "normal"};font-style:${r.i ? "italic" : "normal"}`;
  }
  // the words chosen in the box being typed (or, none chosen, all of them) given a look: b, i (toggled), font, size, c
  function styleWords(k, v) {
    const ed = editing;
    if (!ed) return false;
    const ta = ed.ta;
    ta.focus();
    const sel = getSelection();
    if (ed.range) { sel.removeAllRanges(); sel.addRange(ed.range); }
    let range = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!range || !ta.contains(range.commonAncestorContainer) || range.collapsed) {
      range = document.createRange(); range.selectNodeContents(ta);          // (nothing chosen: the whole box)
    }
    // each text node in the range, cut at the range's ends, wrapped in (or its own) span, given the look
    const nodes = [];
    const walker = document.createTreeWalker(ta, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (range.intersectsNode(n) && n.data.length) nodes.push(n);
    if (!nodes.length) return false;
    const first = nodes[0], last = nodes[nodes.length - 1];
    let so = range.startContainer === first ? range.startOffset : 0, eo = range.endContainer === last ? range.endOffset : last.data.length;
    const pieces = [];
    nodes.forEach((n, idx) => {
      let a = idx === 0 ? so : 0, b = idx === nodes.length - 1 ? eo : n.data.length;
      if (n === first && n === last) { a = so; b = eo; }
      if (a >= b) return;
      let mid = n;
      if (b < mid.data.length) mid.splitText(b);
      if (a > 0) mid = mid.splitText(a);
      pieces.push(mid);
    });
    if (!pieces.length) return false;
    // b and i: on for all of them unless all have it already (then off), as Word's
    const look = (n) => readLook(n.parentElement, ed.z);
    const allOn = (key) => pieces.every((n) => look(n)[key]);
    const val = k === "b" || k === "i" ? !allOn(k) : v;
    for (const n of pieces) {
      let sp = n.parentElement;
      if (sp === ta || sp.childNodes.length > 1) { const w = document.createElement("span"); w.style.cssText = styleCss(look(n), ed.z); n.replaceWith(w); w.appendChild(n); sp = w; }
      const L = { ...look(n), [k]: k === "size" ? +val : k === "b" || k === "i" ? (val ? 1 : 0) : val };
      sp.style.cssText = styleCss(L, ed.z);
    }
    const r2 = document.createRange();
    r2.setStart(pieces[0], 0); r2.setEnd(pieces[pieces.length - 1], pieces[pieces.length - 1].data.length);
    sel.removeAllRanges(); sel.addRange(r2);
    ed.range = r2.cloneRange();
    syncBar();
    return true;
  }
  // the look of the words in an element of the editor (from what the browser shows)
  function readLook(e, z) {
    const cs = getComputedStyle(e);
    const fam = cs.fontFamily.toLowerCase();
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cs.color) || [0, 0, 0, 0];
    return { b: (+cs.fontWeight || (cs.fontWeight === "bold" ? 700 : 400)) >= 600 ? 1 : 0, i: /italic|oblique/.test(cs.fontStyle) ? 1 : 0,
      c: "#" + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, "0")).join(""), size: r1(parseFloat(cs.fontSize) / z),
      font: /courier|mono/.test(fam) ? "courier" : /times|liberation serif|(^|,)\s*serif/.test(fam) ? "times" : "helv" };
  }
  // the editor's words back as the box's pieces
  function readRuns(ta, z) {
    const runs = [];
    const add = (t, L) => {
      const last = runs[runs.length - 1];
      if (last && last.b === L.b && last.i === L.i && last.c === L.c && last.size === L.size && last.font === L.font) last.t += t;
      else runs.push({ t, ...L });
    };
    let lastLook = readLook(ta, z);
    const walk = (node, top) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { if (n.data) { lastLook = readLook(n.parentElement, z); add(n.data.replace(/\u00a0/g, " "), lastLook); } }
        else if (n.nodeName === "BR") add("\n", lastLook);
        else if (n.nodeType === 1) {
          const block = /^(DIV|P)$/.test(n.nodeName);
          if (block && runs.length && !/\n$/.test(runs[runs.length - 1].t)) add("\n", lastLook);
          walk(n, false);
        }
      }
      void top;
    };
    walk(ta, true);
    // (the last line's own ending, and spaces at the very end, aren't kept)
    while (runs.length && !runs[runs.length - 1].t.replace(/\s+$/, "")) runs.pop();
    if (runs.length) runs[runs.length - 1].t = runs[runs.length - 1].t.replace(/\s+$/, "");
    return runs;
  }
  function finishText(cancel = false) {
    const ed = editing;
    if (!ed) return;
    editing = null;
    if (ed.unlisten) ed.unlisten();
    const runs = readRuns(ed.ta, ed.z);
    ed.ta.remove();
    const s = ed.s;
    if (!cancel) {
      const plain = runs.map((r) => r.t).join("");
      const changed = JSON.stringify(runs) !== ed.before;
      if (plain.trim() && (changed || ed.isNew)) {
        pushUndo();
        s.runs = runs; s.text = plain;
        Object.assign(s, { size: runs[0].size, font: runs[0].font, b: runs[0].b, i: runs[0].i, c: runs[0].c });   // (the box's own look: its first words')
        if (ed.isNew) st.shapes.push(s);
        st.sel = s.id;
      } else if (!plain.trim() && !ed.isNew) { pushUndo(); st.shapes = st.shapes.filter((x) => x !== s); st.sel = null; }
    }
    render(ed.pg.n);
    drawSel();
    keep();
    root.focus();
  }
  // a whole text box given a look (chosen, not being typed in): each of its pieces too
  function lookWhole(q, k, v) {
    q[k] = v;
    if (q.runs) for (const r of q.runs) r[k] = v;
  }

  // ---------------------------------------------------------------- undo, keeping
  function pushUndo() { st.undo.push(JSON.stringify(st.shapes)); if (st.undo.length > 200) st.undo.shift(); st.redo = []; syncBar(); }
  function undo() { if (!st.undo.length) return; st.redo.push(JSON.stringify(st.shapes)); st.shapes = JSON.parse(st.undo.pop()); afterHistory(); }
  function redo() { if (!st.redo.length) return; st.undo.push(JSON.stringify(st.shapes)); st.shapes = JSON.parse(st.redo.pop()); afterHistory(); }
  function afterHistory() { if (!st.shapes.some((s) => s.id === st.sel)) st.sel = null; renderAll(); keep(); }
  let keepT = 0;
  function keep() {
    syncBar();
    clearTimeout(keepT);
    keepT = setTimeout(() => { try { if (ctx.kvSet) ctx.kvSet(key, { shapes: st.shapes, at: Date.now(), imported: true }); } catch (e) { /* kept next time */ } }, 300);
  }
  function prefs() { try { localStorage.setItem("rwMarkupPrefs", JSON.stringify(pick(st, PREFS))); } catch (e) { /* fine */ } }
  function deleteSel() {
    if (!st.sel) return;
    pushUndo();
    const s = st.shapes.find((x) => x.id === st.sel);
    st.shapes = st.shapes.filter((x) => x.id !== st.sel);
    st.sel = null;
    if (s) render(s.p);
    drawSel();
    keep();
  }
  // (1.29.5) Clear: the chosen drawing, the page in view, or every drawing; Undo brings back what went
  function pageInView() {
    const d = desk.getBoundingClientRect();
    let best = 0, n = 1;
    for (const pg of st.pages) { const r = pg.el.getBoundingClientRect(); const v = Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top); if (v > best) { best = v; n = pg.n; } }
    return n;
  }
  let clearMenu = null;
  const closeClearMenu = () => { if (clearMenu) { clearMenu.remove(); clearMenu = null; } };
  function clearMenuOpen(btn) {
    if (clearMenu) { closeClearMenu(); return; }
    const n = pageInView();
    const m = document.createElement("div");
    m.className = "mkmenu";
    const item = (label, on, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label; b.disabled = !on;
      b.addEventListener("click", () => { closeClearMenu(); fn(); });
      m.appendChild(b);
    };
    item("Clear the Chosen Drawing (Delete)", !!st.sel, deleteSel);
    if (st.pages.length > 1) item(`Clear This Page (page ${n})`, byPage(n).length > 0, () => { pushUndo(); st.shapes = st.shapes.filter((x) => x.p !== n); if (st.sel && !st.shapes.some((x) => x.id === st.sel)) st.sel = null; renderAll(); keep(); say(`Page ${n}'s drawings taken away: Undo (Ctrl+Z) brings them back.`); });
    item(st.pages.length > 1 ? "Clear All Pages" : "Clear All Drawings", st.shapes.length > 0, () => { pushUndo(); st.shapes = []; st.sel = null; renderAll(); keep(); say("Every drawing taken away: Undo (Ctrl+Z) brings them back."); });
    root.appendChild(m);
    const r = btn.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left)) + "px";
    m.style.top = r.bottom + 4 + "px";
    clearMenu = m;
  }
  root.addEventListener("pointerdown", (e) => { if (clearMenu && !clearMenu.contains(e.target) && !e.target.closest('[data-a="clear"], [data-a="pdf"]')) closeClearMenu(); }, true);
  function exportMenuOpen(btn) {
    if (clearMenu) { closeClearMenu(); return; }
    const m = document.createElement("div");
    m.className = "mkmenu";
    const item = (label, sub, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.innerHTML = `${label}<small>${sub}</small>`;
      b.addEventListener("click", () => { closeClearMenu(); fn(); });
      m.appendChild(b);
    };
    item("PDF, the drawings kept as objects (Ctrl+S)", "Each line, arrow, box and text still its own: chosen, moved and changed again here, or in Master PDF Editor, PDF-XChange, Okular, Acrobat", () => exportPdf(false));
    item("PDF, the drawings made part of the page", "Flattened: they can't be moved or taken away any more", () => exportPdf(true));
    root.appendChild(m);
    const r = btn.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left)) + "px";
    m.style.top = r.bottom + 4 + "px";
    clearMenu = m;
  }

  // the bar's choices change the chosen drawing too
  function restyleSel(fn) {
    const s = st.shapes.find((x) => x.id === st.sel);
    if (!s) return;
    pushUndo();
    fn(s);
    render(s.p);
    drawSel();
    keep();
  }

  // ---------------------------------------------------------------- the bar
  function setTool(t) {
    if (editing) finishText();
    st.tool = t;
    if (t !== "select") { st.sel = null; drawSel(); }
    colourButtons();
    syncBar();
    prefs();
  }
  function syncBar() {
    for (const b of toolBox.children) b.classList.toggle("on", b.dataset.tool === st.tool);
    let s = st.shapes.find((x) => x.id === st.sel);
    if (editing) {                      // (typing: the bar shows the look of the words at the cursor, as Word's)
      let n = editing.range ? editing.range.startContainer : null;
      if (n && n.nodeType === 3) n = n.parentElement;
      if (n && n.nodeType !== 1) n = null;
      const L = n && editing.ta.contains(n) && editing.ta.textContent ? readLook(n, editing.z) : null;
      s = L ? { ...editing.s, ...L, t: "text" } : { ...editing.s, t: "text" };
    }
    const colour = s ? s.c : st.tool === "hl" ? st.hlColour : st.colour;
    for (const b of colBox.children) b.classList.toggle("on", b.dataset.colour.toLowerCase() === String(colour).toLowerCase());
    custom.value = /^#[0-9a-f]{6}$/i.test(colour) ? colour : "#000000";
    const showW = s ? !["text", "hl"].includes(s.t) : !["text", "hl", "select"].includes(st.tool);
    wSel.hidden = !showW;
    wSel.value = String(nearest(s && s.w ? s.w : st.width, WIDTHS.map((w) => w[1])));
    const showT = editing ? true : s ? s.t === "text" : st.tool === "text";
    tSel.hidden = !showT;
    const sz = s && s.size ? s.size : +st.textSize;
    if (![...tSel.options].some((o) => +o.value === r1(sz))) tSel.add(new Option(r1(sz) + " pt", r1(sz)));   // (a PDF's own size, as it is)
    tSel.value = String(r1(sz));
    fSel.hidden = !showT;
    fSel.value = (s && s.font) || st.font || "helv";
    for (const [cls, on] of [["mkb", s ? !!s.b : !!st.bold], ["mki", s ? !!s.i : !!st.ital]]) {
      const b = root.querySelector("." + cls);
      b.hidden = !showT;
      b.classList.toggle("on", showT && on);
    }
    const fillB = root.querySelector(".mkfill");
    fillB.hidden = !(s ? ["rect", "ellipse"].includes(s.t) : ["rect", "ellipse"].includes(st.tool));
    fillB.classList.toggle("on", s ? !!s.f : st.fill);
    root.querySelector('[data-a="undo"]').disabled = !st.undo.length;
    root.querySelector('[data-a="redo"]').disabled = !st.redo.length;
    root.querySelector('[data-a="del"]').disabled = !s;
    root.querySelector('[data-a="clear"]').disabled = !st.shapes.length;
    for (const pg of st.pages) pg.el.dataset.tool = st.tool;
  }
  function chooseColour(c) {
    if (editing) { st.colour = c; styleWords("c", c); prefs(); return; }
    if (st.sel) { const s = st.shapes.find((x) => x.id === st.sel); restyleSel((q) => { if (q.t === "text") lookWhole(q, "c", c); else q.c = c; }); if (s && s.t === "hl") st.hlColour = c; else st.colour = c; }
    else if (st.tool === "hl") st.hlColour = c; else st.colour = c;
    syncBar();
    prefs();
  }
  toolBox.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setTool(b.dataset.tool); });
  colBox.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) chooseColour(b.dataset.colour); });
  custom.addEventListener("input", () => chooseColour(custom.value));
  wSel.addEventListener("change", () => { st.width = +wSel.value; if (st.sel) restyleSel((s) => { if (s.w) s.w = st.width; }); prefs(); root.focus(); });
  tSel.addEventListener("change", () => { st.textSize = +tSel.value; if (styleWords("size", st.textSize)) return prefs(); if (st.sel) restyleSel((s) => { if (s.t === "text") lookWhole(s, "size", st.textSize); }); prefs(); root.focus(); });
  fSel.addEventListener("change", () => { st.font = fSel.value; if (styleWords("font", st.font)) return prefs(); if (st.sel) restyleSel((s) => { if (s.t === "text") lookWhole(s, "font", st.font); }); prefs(); root.focus(); });
  const toggleBI = (k, sk) => {
    if (styleWords(k)) return;
    const s0 = st.shapes.find((x) => x.id === st.sel);
    const on = !(s0 && s0.t === "text" ? s0[k] : st[sk]);
    st[sk] = on ? 1 : 0;
    if (s0 && s0.t === "text") restyleSel((q) => lookWhole(q, k, on ? 1 : 0));
    syncBar(); prefs();
  };
  root.querySelector(".mkb").addEventListener("click", () => toggleBI("b", "bold"));
  root.querySelector(".mki").addEventListener("click", () => toggleBI("i", "ital"));
  function restyleEditing() { /* (1.29.10: the words chosen take the look, by styleWords) */ }
  root.querySelector(".mkfill").addEventListener("click", () => {
    const s = st.shapes.find((x) => x.id === st.sel);
    if (s && (s.t === "rect" || s.t === "ellipse")) restyleSel((q) => { q.f = q.f ? 0 : 1; });
    else { st.fill = !st.fill; syncBar(); prefs(); }
  });
  const bar = root.querySelector(".mkbar");
  bar.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  bar.addEventListener("pointerdown", (e) => { if (editing && e.target.closest("button") && e.pointerType !== "mouse") e.preventDefault(); });
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    const a = b.dataset.a;
    if (a === "undo") undo();
    else if (a === "redo") redo();
    else if (a === "del") deleteSel();
    else if (a === "clear") clearMenuOpen(b);
    else if (a === "present") presentIt();
    else if (a === "out") setZoom(zoomNow() / 1.2);
    else if (a === "in") setZoom(zoomNow() * 1.2);
    else if (a === "fit") setZoom(0);
    else if (a === "pdf") exportMenuOpen(b);
    else if (a === "png") exportPng();
    else if (a === "close") api.close();
  });

  // keys: while Mark Up is open they're its own (the editor's shortcuts wait)
  let presenting = false;
  const keys = (e) => {
    if (!root.isConnected || presenting) return;
    if (e.target && e.target.closest && e.target.closest(".mktext")) return;
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey && e.key !== "Escape") return;
    const dlg = document.getElementById("dialog");
    if (dlg && (dlg.open || (!dlg.hidden && dlg.offsetParent))) return;          // (a dialog of the app's on top)
    const k = e.key, c = e.ctrlKey || e.metaKey;
    let done = true;
    if (c && (k === "z" || k === "Z") && !e.shiftKey) undo();
    else if (c && (k === "y" || k === "Y" || ((k === "z" || k === "Z") && e.shiftKey))) redo();
    else if (c && (k === "s" || k === "S")) exportPdf();
    else if (c && (k === "=" || k === "+")) setZoom(zoomNow() * 1.2);
    else if (c && k === "-") setZoom(zoomNow() / 1.2);
    else if (c && k === "0") setZoom(0);
    else if (c && (k === "w" || k === "W")) api.close();
    else if (c && (k === "b" || k === "B")) toggleBI("b", "bold");
    else if (c && (k === "i" || k === "I")) toggleBI("i", "ital");
    else if (k === "F5") presentIt();
    else if (e.altKey && e.shiftKey && !c && (e.code === "KeyP" || k === "p" || k === "P")) presentIt();   // (Alt+Shift+P, as in Ross Reader)
    else if (c || e.altKey) done = false;
    else if (k === "Delete" || k === "Backspace") deleteSel();
    else if ((k === "Enter" || k === "F2") && st.sel && (st.shapes.find((x) => x.id === st.sel) || {}).t === "text") {
      const q = st.shapes.find((x) => x.id === st.sel); editText(st.pages[q.p - 1], q);                // (a text box chosen: typed in again)
    }
    else if (k === "Escape") { if (st.sel) { st.sel = null; drawSel(); } }            // (Close, or Ctrl+W, closes)
    else if (k === "f" || k === "F") root.querySelector(".mkfill").click();
    else if (k.startsWith("Arrow") && st.sel) {
      const s = st.shapes.find((x) => x.id === st.sel);
      const step = (e.shiftKey ? 10 : 1) / zoomNow();
      const dx = k === "ArrowLeft" ? -step : k === "ArrowRight" ? step : 0, dy = k === "ArrowUp" ? -step : k === "ArrowDown" ? step : 0;
      if (!e.repeat) pushUndo();
      s.x1 += dx; s.x2 += dx; s.y1 += dy; s.y2 += dy;
      if (s.pts) s.pts = s.pts.map(([a, b]) => [a + dx, b + dy]);
      render(s.p); drawSel(); keep();
    } else {
      const t = TOOLS.find((x) => x[2] === k.toUpperCase());
      if (t && k.length === 1) setTool(t[0]); else done = false;
    }
    if (done) { e.preventDefault(); }
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", keys, true);

  function say(msg, ms = 2600) {
    hint.textContent = msg;
    hint.hidden = false;
    clearTimeout(say.t);
    say.t = setTimeout(() => { hint.hidden = true; }, ms);
  }

  // ---------------------------------------------------------------- export
  const base = name.replace(/\.[^.]+$/, "");
  // (1.29.1) the place to save it is asked for first, then the PDF made (so the tap that asked still counts)
  // (1.29.9) two kinds of PDF: the drawings kept as the PDF's own objects (annotations: chosen, moved and changed
  // again in Master PDF Editor, PDF-XChange, Okular, Acrobat - and here), or made part of the page (flattened)
  async function exportPdf(flat = false) {
    if (editing) finishText();
    const nm = base + (flat ? " - marked (flat).pdf" : " - marked.pdf");
    try {
      const got = ctx.save ? await ctx.save(() => makePdf(!flat), nm, "PDF", ".pdf", "application/pdf") : download(await makePdf(!flat), nm);
      hint.hidden = true;
      if (got) say(`Saved “${got}”.`, 3500);
    } catch (e) {
      say(`The PDF couldn't be made: ${(e && e.message) || e}`, 7000);
    }
  }
  async function makePdf(asObjects = false) {
    say("Making the PDF…", 20000);
    const P = await import("../vendor/pdflib/pdf-lib.esm.min.js");
    let doc, pageOf;
    if (isPdf) {
      doc = await P.PDFDocument.load(bytes, { ignoreEncryption: true });
      const pp = doc.getPages();
      pageOf = (n) => {
        const vp = st.pages[n - 1].vp;
        return { page: pp[n - 1], conv: (x, y) => vp.convertToPdfPoint(x, y), k: 1 };
      };
    } else {
      doc = await P.PDFDocument.create();
      const pic = await embedPicture(P, doc);
      const k = 0.75;                                          // (the picture's pixels at 96 to the inch)
      const W = st.pages[0].W, H = st.pages[0].H;
      const page = doc.addPage([W * k, H * k]);
      page.drawImage(pic, { x: 0, y: 0, width: W * k, height: H * k });
      pageOf = () => ({ page, conv: (x, y) => [x * k, (H - y) * k], k });
    }
    const fonts = {};
    if (asObjects) {
      for (const pg of st.pages) {
        const list = byPage(pg.n);
        if (!list.length) continue;
        const { page, conv, k } = pageOf(pg.n);
        await MP.writeAnnotations(P, doc, page, list, conv, k, fonts);
      }
    } else {
      // each text's own font (Helvetica, Times or Courier; bold, italic), embedded once
      const STD = { helv: ["Helvetica", "HelveticaBold", "HelveticaOblique", "HelveticaBoldOblique"], times: ["TimesRoman", "TimesRomanBold", "TimesRomanItalic", "TimesRomanBoldItalic"],
        courier: ["Courier", "CourierBold", "CourierOblique", "CourierBoldOblique"] };
      const fkey = (q) => (q.font || "helv") + (q.b ? 1 : 0) + (q.i ? 2 : 0);
      for (const q0 of st.shapes) if (q0.t === "text") for (const q of MP.runsOf(q0)) if (!fonts[fkey(q)]) fonts[fkey(q)] = await doc.embedFont(P.StandardFonts[STD[q.font || "helv"][(q.b ? 1 : 0) + (q.i ? 2 : 0)]]);
      const fontFor = (q) => fonts[fkey(q)];
      for (const pg of st.pages) {
        const list = byPage(pg.n);
        if (!list.length) continue;
        const { page, conv, k } = pageOf(pg.n);
        for (const q of list) drawPdfShape(P, page, q, conv, k, fontFor);
      }
    }
    doc.setProducer("RW-Draft Mark Up");
    const out = await doc.save();
    hint.hidden = true;
    return new Blob([out], { type: "application/pdf" });
  }
  async function embedPicture(P, doc) {
    if (/\.jpe?g$/i.test(name) || file.type === "image/jpeg") { try { return await doc.embedJpg(bytes); } catch (e) { /* drawn instead */ } }
    if (/\.png$/i.test(name) || file.type === "image/png") { try { return await doc.embedPng(bytes); } catch (e) { /* drawn instead */ } }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    const b = await new Promise((ok) => c.toBlob(ok, "image/png"));
    return doc.embedPng(new Uint8Array(await b.arrayBuffer()));
  }
  async function exportPng() {
    if (editing) finishText();
    let n = 1;
    if (isPdf) {                                        // the page most in view
      const d = desk.getBoundingClientRect();
      let best = 0;
      for (const pg of st.pages) { const r = pg.el.getBoundingClientRect(); const v = Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top); if (v > best) { best = v; n = pg.n; } }
    }
    const nm = base + (isPdf && st.pages.length > 1 ? ` - page ${n}` : "") + " - marked.png";
    try {
      const got = ctx.save ? await ctx.save(() => makePng(n), nm, "PNG picture", ".png", "image/png") : download(await makePng(n), nm);
      hint.hidden = true;
      if (got) say(`Saved “${got}”.`, 3500);
    } catch (e) {
      say(`The picture couldn't be made: ${(e && e.message) || e}`, 7000);
    }
  }
  async function makePng(n) {
    say("Making the picture…", 20000);
    const pg = st.pages[n - 1];
    const scale = isPdf ? Math.min(3, Math.sqrt(16e6 / (pg.W * pg.H))) : 1;
    const c = document.createElement("canvas");
    c.width = Math.round(pg.W * scale); c.height = Math.round(pg.H * scale);
    const g = c.getContext("2d");
    if (isPdf) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); await pg.page.render({ canvasContext: g, viewport: pg.page.getViewport({ scale }) }).promise; }
    else g.drawImage(img, 0, 0);
    g.save();
    g.scale(scale, scale);
    for (const s of byPage(n)) drawCanvasShape(g, s);
    g.restore();
    const blob = await new Promise((ok, no) => c.toBlob((b) => (b && b.size ? ok(b) : no(new Error("the picture came out empty"))), "image/png"));
    hint.hidden = true;
    return blob;
  }

  // (1.29.5) Present: the pages with the drawings on them, filling the screen a page at a time (Present's own pen,
  // shapes, Clear and zoom on top; what's drawn there is for the showing, and stays out of the marks here)
  async function presentIt() {
    if (presenting) return;
    if (editing) finishText();
    presenting = true;
    try {
      const start = isPdf ? pageInView() : 1;
      const blob = await makePdf();
      const L = await import("../vendor/pdfjs/pdf.min.mjs");
      L.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
      const doc = await L.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false,
        standardFontDataUrl: new URL("../vendor/pdfjs/standard_fonts/", import.meta.url).href }).promise;
      const { present } = await import("./present.js?v=1.9.22-d1.29.13");
      root.hidden = true;
      const show = await present(doc, start, { onEnd: null });
      api.presenting = show;
      const last = await show.finished;
      api.presenting = null;
      root.hidden = false;
      // (1.29.8) what was drawn while presenting comes back as drawings here (to move, change, export; Undo takes
      // them all away again)
      const got = fromPresent((typeof show.drawings === "function" ? show.drawings() : show.drawings) || {});
      if (got.length) {
        pushUndo();
        st.shapes.push(...got);
        renderAll();
        keep();
        say(`${got.length} drawing${got.length === 1 ? "" : "s"} from the presentation kept here: Undo (Ctrl+Z) takes ${got.length === 1 ? "it" : "them"} away.`, 5000);
      }
      try { doc.destroy(); } catch (e) { /* gone */ }
      if (isPdf && st.pages[last - 1]) st.pages[last - 1].el.scrollIntoView({ block: "start" });
    } catch (e) {
      root.hidden = false;
      say(`It couldn't be presented: ${(e && e.message) || e}`, 7000);
    }
    presenting = false;
    root.focus();
  }

  // Present's drawings (each point a share of its page's width and height) as drawings here, in the page's units
  function fromPresent(dr) {
    const out = [];
    for (const k of Object.keys(dr)) {
      const pg = st.pages[+k - 1];
      if (!pg) continue;
      for (const q of dr[k] || []) {
        if (q.hidden || !q.points || !q.points.length) continue;
        const P = q.points.map(([x, y]) => [r1(x * pg.W), r1(y * pg.H)]);
        const w = r1(Math.max(0.5, (q.width || 4) * pg.W / 1000));
        const base = { id: st.nextId++, p: pg.n, c: q.colour || "#e53935" };
        const [a, b] = [P[0], P[P.length - 1]];
        if (q.tool === "pen" || q.tool === "hl") out.push({ ...base, t: "pen", pts: P, w: q.tool === "hl" ? r1(w * 5) : w, ...(q.tool === "hl" ? { o: 0.35 } : {}), x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
        else if (q.tool === "line" || q.tool === "arrow") out.push({ ...base, t: q.tool, w, x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
        else if (q.tool === "box" || q.tool === "circle") out.push({ ...base, t: q.tool === "box" ? "rect" : "ellipse", w, f: q.fill ? 1 : 0,
          x1: Math.min(a[0], b[0]), y1: Math.min(a[1], b[1]), x2: Math.max(a[0], b[0]), y2: Math.max(a[1], b[1]) });
        else if (q.tool === "text" && q.text) out.push({ ...base, t: "text", x1: a[0], y1: a[1], x2: a[0], y2: a[1], size: r1(q.size * pg.W), text: q.text });
      }
    }
    return out;
  }

  // (1.29.5) two fingers pinched or spread: the pages smaller or larger, about the place between the fingers
  {
    const fingers = new Map();
    let pinch = null;
    desk.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch") return;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size === 2) {
        // a second finger: no drawing or moving goes on, and what the first began is let go
        if (drag) {
          const d = drag; drag = null;
          if (d.kind === "draw" && d.el) d.el.remove();
          else if (d.moved) { Object.assign(d.s, d.start); render(d.s.p); drawSel(); st.undo.pop(); }
        }
        const [a, b] = [...fingers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: zoomNow() };
      }
    }, true);
    desk.addEventListener("pointermove", (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (!pinch || fingers.size !== 2) return;
      const [a, b] = [...fingers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt(pinch.z * d / Math.max(1, pinch.d), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }, true);
    const lift = (e) => { fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; };
    desk.addEventListener("pointerup", lift, true);
    desk.addEventListener("pointercancel", lift, true);
    desk.addEventListener("touchstart", (e) => { if (e.touches.length >= 2) e.preventDefault(); }, { passive: false });
    desk.addEventListener("touchmove", (e) => { if (e.touches.length >= 2) e.preventDefault(); }, { passive: false });
  }
  // the zoom changed about a point on the screen (it stays under the fingers, or the pointer)
  function zoomAt(z, cx, cy) {
    z = Math.max(0.1, Math.min(8, z));
    const d = desk, r = d.getBoundingClientRect();
    const was = zoomNow();
    if (Math.abs(z - was) < 0.002) return;
    const px = d.scrollLeft + (cx - r.left), py = d.scrollTop + (cy - r.top);
    st.zoom = z;
    layout();
    const k = z / was;
    d.scrollLeft = px * k - (cx - r.left);
    d.scrollTop = py * k - (cy - r.top);
    clearTimeout(zoomAt.t);
    zoomAt.t = setTimeout(renderAll, 150);                 // (the finger-sized hit areas, once the fingers are still)
  }

  // ---------------------------------------------------------------- open, close
  const api = {
    root, state: st,
    close() {
      if (!root.isConnected) return;
      if (editing) finishText();
      if (api.presenting) { try { api.presenting.done(); } catch (e) { /* done */ } }
      closeClearMenu();
      clearTimeout(keepT);
      try { if (ctx.kvSet) ctx.kvSet(key, { shapes: st.shapes, at: Date.now(), imported: true }); } catch (e) { /* fine */ }
      window.removeEventListener("keydown", keys, true);
      if (io) io.disconnect();
      ro.disconnect();
      root.remove();
      if (pdf) { try { pdf.destroy(); } catch (e) { /* gone */ } }
      if (img && img.src.startsWith("blob:")) URL.revokeObjectURL(img.src);
      if (open === api) open = null;
      if (window.__rwMarkup === api) window.__rwMarkup = null;
      if (ctx.onClose) ctx.onClose();
    },
    exportPdf, exportPng, setTool, undo, redo, setZoom, zoomAt, presentIt, presenting: null,
  };
  open = api;
  window.__rwMarkup = api;           // (for the tests)
  for (const q of st.shapes) asBox(q);
  colourButtons();
  wSel.value = String(st.width);
  tSel.value = String(st.textSize);
  layout();
  renderAll();
  syncBar();
  root.focus();
  if (st.foundInPdf) say(`${st.foundInPdf} of the PDF's own drawing${st.foundInPdf === 1 ? " is" : "s are"} ready to choose, move and change (the Select tool, V).`, 5000);
  else if (st.shapes.length) say(`The drawings from last time are back (${st.shapes.length}). Clear takes them away.`, 4000);
  return api;
}

// ------------------------------------------------------------------ shapes in a PDF (pdf-lib), and on a canvas
function arrowHead(s) {
  const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const L = Math.max(10, s.w * 4), spread = 0.45;
  return [[s.x2, s.y2], [s.x2 - L * Math.cos(a - spread), s.y2 - L * Math.sin(a - spread)],
    [s.x2 - L * Math.cos(a + spread), s.y2 - L * Math.sin(a + spread)]];
}
// the shaft stops at the head's base, so a thick line doesn't poke through its point
function arrowParts(s) {
  const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1), L = Math.max(10, s.w * 4) * Math.cos(0.45) * 0.85;
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  const back = s.head === "open" ? 0 : Math.min(L, len);                 // (an open head: the line runs to its point)
  return [[s.x1, s.y1], [s.x2 - Math.cos(a) * back, s.y2 - Math.sin(a) * back]];
}
function penPath(pts) {
  if (!pts || !pts.length) return "";
  if (pts.length < 3) return "M" + pts.map((p) => p.join(" ")).join(" L");
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0]} ${pts[i][1]} ${r1(mx)} ${r1(my)}`;
  }
  const l = pts[pts.length - 1];
  return d + ` L${l[0]} ${l[1]}`;
}
function penBox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
// an ellipse as four curves (so it turns with the page's own turn, and goes into a PDF as a path)
function ellipseCurves(cx, cy, rx, ry) {
  const k = 0.5522847498;
  return [[cx + rx, cy], [[cx + rx, cy + ry * k], [cx + rx * k, cy + ry], [cx, cy + ry]], [[cx - rx * k, cy + ry], [cx - rx, cy + ry * k], [cx - rx, cy]],
    [[cx - rx, cy - ry * k], [cx - rx * k, cy - ry], [cx, cy - ry]], [[cx + rx * k, cy - ry], [cx + rx, cy - ry * k], [cx + rx, cy]]];
}
function hexRgb(P, c) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || "#000000") || [0, "00", "00", "00"];
  return P.rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255);
}
function drawPdfShape(P, page, s, conv, k, font) {
  // pdf-lib's drawSvgPath turns y upside down (from the point given): so the path is written in the PDF's own
  // units with y turned, and drawn from (0, 0) - after conv() has put every point where it goes on the page
  const pt = (x, y) => { const [a, b] = conv(x, y); return `${n2(a)} ${n2(-b)}`; };
  const colour = hexRgb(P, s.c);
  const line = { borderColor: colour, borderWidth: (s.w || 2) * k, borderLineCap: P.LineCapStyle.Round, x: 0, y: 0 };
  if (s.t === "line" || s.t === "arrow") {
    const [a, b] = s.t === "arrow" ? arrowParts(s) : [[s.x1, s.y1], [s.x2, s.y2]];
    page.drawSvgPath(`M${pt(a[0], a[1])} L${pt(b[0], b[1])}`, line);
    if (s.t === "arrow") {
      const h = arrowHead(s);
      if (s.head === "open") page.drawSvgPath(`M${pt(...h[1])} L${pt(...h[0])} L${pt(...h[2])}`, line);
      else page.drawSvgPath(`M${pt(...h[0])} L${pt(...h[1])} L${pt(...h[2])} Z`, { x: 0, y: 0, color: colour, borderColor: colour, borderWidth: 1 * k });
    }
  } else if (s.t === "rect" || s.t === "hl") {
    const x1 = Math.min(s.x1, s.x2), x2 = Math.max(s.x1, s.x2), y1 = Math.min(s.y1, s.y2), y2 = Math.max(s.y1, s.y2);
    const d = `M${pt(x1, y1)} L${pt(x2, y1)} L${pt(x2, y2)} L${pt(x1, y2)} Z`;
    if (s.t === "hl") page.drawSvgPath(d, { x: 0, y: 0, color: colour, opacity: 0.4, blendMode: P.BlendMode.Multiply });
    else page.drawSvgPath(d, s.f ? { ...line, color: colour } : line);
  } else if (s.t === "ellipse") {
    const x1 = Math.min(s.x1, s.x2), x2 = Math.max(s.x1, s.x2), y1 = Math.min(s.y1, s.y2), y2 = Math.max(s.y1, s.y2);
    const [start, ...curves] = ellipseCurves((x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) / 2, (y2 - y1) / 2);
    const d = `M${pt(...start)} ` + curves.map((c) => `C${pt(...c[0])} ${pt(...c[1])} ${pt(...c[2])}`).join(" ") + " Z";
    page.drawSvgPath(d, s.f ? { ...line, color: colour } : line);
  } else if (s.t === "pen") {
    const p = s.pts;
    if (!p.length) return;
    let d = `M${pt(...p[0])}`;
    if (p.length < 3) d += p.slice(1).map((q) => ` L${pt(...q)}`).join("");
    else {
      for (let i = 1; i < p.length - 1; i++) {
        // the screen's quadratic curves, as cubic ones (the same curve)
        const p0 = i === 1 ? p[0] : [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2];
        const p2 = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2];
        const c1 = [p0[0] + 2 / 3 * (p[i][0] - p0[0]), p0[1] + 2 / 3 * (p[i][1] - p0[1])];
        const c2 = [p2[0] + 2 / 3 * (p[i][0] - p2[0]), p2[1] + 2 / 3 * (p[i][1] - p2[1])];
        d += ` C${pt(...c1)} ${pt(...c2)} ${pt(...p2)}`;
      }
      d += ` L${pt(...p[p.length - 1])}`;
    }
    page.drawSvgPath(d, s.o ? { ...line, borderOpacity: s.o, borderLineCap: P.LineCapStyle.Butt, blendMode: P.BlendMode.Multiply } : line);
  } else if (s.t === "text") {
    const x0 = Math.min(s.x1, s.x2), y0 = Math.min(s.y1, s.y2), L = MP.layoutText(s);
    for (const ln of L.lines) for (const pc of ln.pieces) {
      if (!pc.t.trim()) continue;
      const f = typeof font === "function" ? font(pc.st) : font;
      const y = y0 + L.pad + ln.base, x = x0 + L.pad + pc.x;
      const [ax, ay] = conv(x, y), [bx, by] = conv(x + 10, y);
      const ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
      page.drawText(winAnsi(f, pc.t), { x: ax, y: ay, size: pc.st.size * k, font: f, color: hexRgb(P, pc.st.c), rotate: P.degrees(ang) });
    }
  }
}
// Helvetica holds only the WinAnsi letters: any others become "?" rather than stopping the PDF
function winAnsi(font, s) {
  let out = "";
  for (const ch of s) { try { font.encodeText(ch); out += ch; } catch (e) { out += "?"; } }
  return out;
}
function drawCanvasShape(g, s) {
  g.save();
  g.strokeStyle = s.c; g.fillStyle = s.c; g.lineWidth = s.w || 2; g.lineCap = "round"; g.lineJoin = "round";
  if (s.t === "line" || s.t === "arrow") {
    const [a, b] = s.t === "arrow" ? arrowParts(s) : [[s.x1, s.y1], [s.x2, s.y2]];
    g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
    if (s.t === "arrow") {
      const h = arrowHead(s);
      if (s.head === "open") { g.beginPath(); g.moveTo(...h[1]); g.lineTo(...h[0]); g.lineTo(...h[2]); g.stroke(); }
      else { g.lineWidth = 1; g.beginPath(); g.moveTo(...h[0]); g.lineTo(...h[1]); g.lineTo(...h[2]); g.closePath(); g.fill(); g.stroke(); }
    }
  } else if (s.t === "rect" || s.t === "hl") {
    const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2), w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
    if (s.t === "hl") { g.globalAlpha = 0.4; g.globalCompositeOperation = "multiply"; g.fillRect(x, y, w, h); }
    else { if (s.f) g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); }
  } else if (s.t === "ellipse") {
    const x = Math.min(s.x1, s.x2), y = Math.min(s.y1, s.y2), w = Math.abs(s.x2 - s.x1), h = Math.abs(s.y2 - s.y1);
    g.beginPath(); g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    if (s.f) g.fill();
    g.stroke();
  } else if (s.t === "pen") {
    if (s.o) { g.globalAlpha = s.o; g.globalCompositeOperation = "multiply"; g.lineCap = "butt"; }
    g.stroke(new Path2D(penPath(s.pts)));
  } else if (s.t === "text") {
    g.textBaseline = "alphabetic";
    const x0 = Math.min(s.x1, s.x2), y0 = Math.min(s.y1, s.y2), L = MP.layoutText(s);
    for (const ln of L.lines) for (const pc of ln.pieces) { g.font = MP.cssFont(pc.st); g.fillStyle = pc.st.c; g.fillText(pc.t, x0 + L.pad + pc.x, y0 + L.pad + ln.base); }
  }
  g.restore();
}

// ------------------------------------------------------------------ small things
function loadImage(file) {
  return new Promise((ok, no) => {
    const im = new Image();
    im.decoding = "async";
    im.onload = () => ok(im);
    im.onerror = () => no(new Error("not a picture this browser can show"));
    im.src = URL.createObjectURL(file);
  });
}
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  return name;
}
const icon = (inner) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = (v) => Math.round(v * 10) / 10;
const n2 = (v) => Math.round(v * 100) / 100;
const nearest = (v, list) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
function pick(o, ks) { const r = {}; for (const k of ks) if (o[k] !== undefined) r[k] = o[k]; return r; }

const CSS = `
#markup { position: fixed; inset: 0; z-index: 52; display: flex; flex-direction: column; background: var(--rw-desk, #5f6873); outline: none;
  font: 14px var(--uifont, system-ui, sans-serif); color: var(--rw-toolink, #222); }
#markup .mkbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 5px 8px; background: var(--rw-tool, #f4f6f9);
  border-bottom: 1px solid var(--rw-line, #c9d3df); zoom: var(--uiz, 1); }
#markup .mkname { font-weight: 600; max-width: 14ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 8px; }
#markup .mktools, #markup .mkcolours { display: flex; gap: 1px; align-items: center; }
#markup .mkbar button { min-width: 34px; height: 34px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: inherit;
  font: inherit; cursor: pointer; display: inline-grid; place-items: center; }
#markup .mkbar button:hover:not(:disabled) { background: color-mix(in srgb, currentColor 12%, transparent); }
#markup .mkbar button.on { background: var(--rw-accent, #2f7fd0); color: #fff; }
#markup .mkbar button:disabled { opacity: .38; cursor: default; }
#markup .mkbar button.mkmain { background: var(--rw-accent, #2f7fd0); color: #fff; font-weight: 600; }
#markup .mkbar button.mkmain:hover { filter: brightness(1.08); }
#markup .mksep { width: 1px; height: 24px; background: var(--rw-line, #c9d3df); margin: 0 6px; }
#markup .mkcol { min-width: 26px !important; width: 26px; height: 26px !important; padding: 0 !important; border-radius: 50% !important; }
#markup .mkcol::after { content: ""; width: 18px; height: 18px; border-radius: 50%; background: var(--c); box-shadow: inset 0 0 0 1px rgba(0,0,0,.28); }
#markup .mkcol.on { background: transparent !important; box-shadow: 0 0 0 2px var(--rw-accent, #2f7fd0); }
#markup .mkcustom { display: inline-grid; place-items: center; width: 30px; height: 30px; cursor: pointer; }
#markup .mkcustom input { width: 24px; height: 24px; padding: 0; border: 1px solid var(--rw-line, #bbb); border-radius: 50%; background: none; cursor: pointer; }
#markup .mkcustom input::-webkit-color-swatch-wrapper { padding: 0; } #markup .mkcustom input::-webkit-color-swatch { border: 0; border-radius: 50%; }
#markup select { height: 30px; border: 1px solid var(--rw-line, #c9d3df); border-radius: 5px; background: var(--rw-box, #fff); color: inherit; font: inherit; padding: 0 4px; }
/* (1.29.4) the controls a tool doesn't use are hidden but keep their room, so the bar never changes its height and
   the page never jumps under the mouse or finger when a drawing is chosen */
#markup .mkbar select[hidden], #markup .mkbar button[hidden] { display: inline-block !important; visibility: hidden; }
#markup .mkzoom { min-width: 54px !important; }
#markup .mkdesk { flex: 1; overflow: auto; overscroll-behavior: contain; }
#markup .mkpages { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 24px; width: max-content; min-width: 100%; box-sizing: border-box; }
#markup .mkpage { position: relative; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.35); flex: none; }
#markup .mkback { position: absolute; inset: 0; width: 100%; height: 100%; display: block; user-select: none; -webkit-user-drag: none; }
#markup .mkink { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; touch-action: none; cursor: crosshair; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#markup .mkpage[data-tool="select"] .mkink { touch-action: pan-x pan-y pinch-zoom; cursor: default; }
#markup .mkpage[data-tool="text"] .mkink { cursor: text; }
#markup .mkshape { touch-action: none; }
#markup .mkpage[data-tool="select"] .mkshape { cursor: move; }
#markup .mkhit { stroke: transparent; fill: none; pointer-events: all; }
#markup rect.mkhit[fill="none"], #markup ellipse.mkhit[fill="none"] { pointer-events: stroke; }
#markup .mkpage:not([data-tool="select"]) .mkhit { pointer-events: none; }
#markup .mkpage[data-tool="text"] .mkshape .mkhit { pointer-events: all; }
#markup .mkhl { mix-blend-mode: multiply; }
#markup .mkpreview { opacity: .85; }
#markup .mkframe { fill: none; stroke: var(--rw-accent, #2f7fd0); }
#markup .mkhandle { fill: #fff; stroke: var(--rw-accent, #2f7fd0); cursor: grab; touch-action: none; pointer-events: all; }
#markup .mkhandle.mkgrip { fill: transparent; stroke: none; }
#markup .mktext { position: absolute; z-index: 2; min-width: 80px; margin: 0; padding: 0; border: 1px dashed var(--rw-accent, #2f7fd0); outline: none;
  background: rgba(255,255,255,.85); font-family: Helvetica, Arial, sans-serif; line-height: 1.2; resize: none; overflow: hidden; white-space: pre; }
#markup .mkmenu { position: fixed; z-index: 3; display: flex; flex-direction: column; min-width: 240px; padding: 5px; border-radius: 8px; zoom: var(--uiz, 1);
  background: var(--rw-tool, #fff); border: 1px solid var(--rw-line, #c9d3df); box-shadow: 0 8px 26px rgba(0,0,0,.25); }
#markup .mkmenu button { height: 38px; padding: 0 12px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
#markup .mkmenu button:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); }
#markup .mkmenu button:disabled { opacity: .38; cursor: default; }
#markup .mkmenu button:has(small) { height: auto; padding: 8px 12px; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; max-width: 420px; }
#markup .mkmenu small { font-size: 12px; opacity: .7; white-space: normal; }
#markup .mktext { white-space: pre-wrap !important; overflow-wrap: break-word; box-sizing: border-box; outline: none; cursor: text; }
#markup .mktext:empty::before { content: attr(data-placeholder); opacity: .45; }
#markup .mkb, #markup .mki { min-width: 30px !important; }
#markup[hidden] { display: none; }
#markup .mkhint { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); background: rgba(20,24,30,.9); color: #fff;
  padding: 8px 14px; border-radius: 8px; font-size: 14px; pointer-events: none; max-width: 80vw; }
html.dark #markup .mkpage, body.dark #markup .mkpage { box-shadow: 0 2px 14px rgba(0,0,0,.6); }
`;
