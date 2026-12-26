// RossDraft / RW-Draft 1.21.1: a PDF presented, a page at a time, filling the screen, with drawing over it
// (a slide show saved from PowerPoint or LibreOffice as PDF, say).
//   - Next / previous: swipe, tap the right or left side (with the Hand), the arrow keys, Page Down / Up, Space;
//     the bar's ‹ ›; Esc (or Done) to finish.
//   - Zoomed in (1.20.4), the pages are one column: scroll on from the foot of a page into the next (a finger,
//     the wheel, the scroll bar, ↓, and Page Down / Space / a clicker a screenful at a time); ‹ › go to a page's top.
//   - Zoom (1.20.1): pinch with two fingers (with any tool), double-tap, Ctrl + the wheel or a trackpad pinch, + and −
//     (keys or the bar), Fit (0). Zoomed in, the page scrolls: drag it with one finger (the Hand) or two (any tool),
//     the wheel, the scroll bars at its edges. Drawings stay fixed to the page at any zoom.
//   - Boxes, circles (1.20.2), lines and arrows (1.21.1): touch one (with the Hand or its own tool) to choose it, or
//     draw one: a line's ends dragged lengthen and turn it (an arrow's head wherever it's taken); a box's or circle's
//     handles resize it; the middle (or the line itself) moves it. Delete removes it; Esc or a touch elsewhere lets it go.
//   - Draw: Pen, Highlighter (see-through), Line, Arrow, Box, Circle; six colours; three thicknesses; Eraser (a
//     touch takes away what it touches); Undo; Clear. A stylus draws even with the Hand chosen,
//     except zoomed in, when the Hand scrolls whatever touches it.
//   - The drawings stay with each page while the PDF is open (back and forth, and the next time it's presented),
//     and go when it's closed. Nothing is changed in the PDF.

const TOOLS = [["hand", "✋", "Hand: swipe or tap to move between pages; zoomed in, drag to scroll"], ["pen", "✎", "Pen"], ["hl", "▬", "Highlighter"],
  ["line", "╱", "Line"], ["arrow", "➚", "Arrow"], ["box", "▭", "Box"], ["circle", "◯", "Circle"],
  ["text", "T", "Text: tap where the words go (tap a text to change it)"], ["erase", "⌫", "Eraser: touch a drawing to take it away"]];
const INKS = ["#e53935", "#1e88e5", "#43a047", "#fdd835", "#212121", "#ffffff"];
const SIZES = [["Thin", 2], ["Medium", 4], ["Thick", 8]];
const ZMAX = 8;
const kept = new WeakMap();          // pdf.js document -> { page: [strokes] } (while it's open)

export async function present(doc, start = 1, opts = {}) {
  const N = doc.numPages;
  let n = Math.max(1, Math.min(N, start | 0));
  const drawings = kept.get(doc) || {};
  kept.set(doc, drawings);
  const root = document.createElement("div");
  root.className = "present";
  root.tabIndex = -1;
  root.innerHTML = `<div class="pstage"><div class="pslide"></div><canvas class="pink"></canvas>
    <div class="pscroll pscrollx"><div></div></div><div class="pscroll pscrolly"><div></div></div></div>
    <div class="pbar"><button data-a="prev" title="The page before (←)">‹</button><span class="pnum"></span>
    <button data-a="next" title="The next page (→, Space)">›</button><span class="psep"></span>
    <button data-a="out" title="Smaller (−)">−</button><button data-a="fit" class="pzoom" title="Fit the page to the screen (0)">Fit</button><button data-a="width" class="pwidth" title="Fit the page's width to the screen (W): read down it">Width</button>
    <button data-a="in" title="Larger (+); or pinch, or double-tap">+</button><span class="psep"></span><span class="ptools"></span>
    <span class="psep"></span><span class="pinks"></span><span class="psep"></span><select class="psize" title="How thick (and how large the text)"></select><button data-a="fill" class="pfill" title="Fill boxes and circles with the colour">Fill</button>
    <button data-a="undo" title="Undo the last drawing (Ctrl+Z)">↶</button><button data-a="clear" title="Clear: the chosen drawing, this page's, or every page's">Clear ▾</button>
    <span class="psep"></span><button data-a="pin" class="ppin" title="Keep the bar showing (otherwise it tucks away while you present)">📌</button><button data-a="done" class="pdone" title="Finish (Esc)">Done</button></div>
    <button type="button" class="ptuck" title="The bar (move the mouse, or touch here)">▴</button>`;
  document.body.appendChild(root);
  const stage = root.querySelector(".pstage"), slide = root.querySelector(".pslide"), ink = root.querySelector(".pink");
  const num = root.querySelector(".pnum"), bar = root.querySelector(".pbar"), zb = root.querySelector(".pzoom");
  const sx = root.querySelector(".pscrollx"), sy = root.querySelector(".pscrolly");
  let tool = opts.tool || "hand", colour = INKS[0], width = 4, filled = false;
  let chosen = null, shaping = null;                // (the drawing chosen, and one being reshaped: see 1.20.2 below)
  const tb = root.querySelector(".ptools");
  for (const [id, label, title] of TOOLS) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.tool = id; b.textContent = label; b.title = title;
    b.onclick = () => setTool(id);
    tb.appendChild(b);
  }
  const ib = root.querySelector(".pinks");
  for (const c of INKS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pinkc"; b.dataset.c = c; b.style.background = c; b.title = "Colour";
    b.onclick = () => {
      colour = c;
      if (chosen) { undone.push({ recolour: chosen, before: chosen.colour, page: chosen.pg }); chosen.colour = c; paint(); mark(); return; }   // (1.29.8)
      mark(); if (tool === "hand" || tool === "erase") setTool("pen");
    };
    ib.appendChild(b);
  }
  // (1.29.8) any colour, as Mark Up's
  {
    const l = document.createElement("label");
    l.className = "pinkany"; l.title = "Another colour";
    const i = document.createElement("input");
    i.type = "color"; i.value = colour;
    i.oninput = () => { colour = i.value; if (chosen) { chosen.colour = colour; paint(); } mark(); if (tool === "hand" || tool === "erase") setTool("pen"); };
    l.appendChild(i); ib.appendChild(l);
  }
  const sz = root.querySelector(".psize");
  for (const [l, w] of SIZES) { const o = document.createElement("option"); o.value = w; o.textContent = l; sz.appendChild(o); }
  sz.value = String(width);
  sz.onchange = () => { width = +sz.value; };
  const setTool = (t) => { tool = t; mark(); };
  const mark = () => {
    for (const b of tb.children) b.classList.toggle("on", b.dataset.tool === tool);
    for (const b of ib.children) b.classList.toggle("on", b.dataset.c === colour);
    const fb = root.querySelector(".pfill");
    if (fb) { fb.classList.toggle("on", chosen && (chosen.tool === "box" || chosen.tool === "circle") ? !!chosen.fill : filled); }
    root.dataset.tool = tool;
  };
  mark();

  // --- the view (1.20.4): every page in one column, a little apart, each centred across; the column's top left at
  // (ox, oy) on the stage (CSS pixels), at fit × zoom. At Fit (zoom 1) one page shows, whole and alone, and the
  // swipes and taps turn pages; zoomed in, the column scrolls on, from the foot of one page to the top of the next.
  // Both canvases cover the stage; only what shows is drawn, so zooming far in stays sharp and light.
  const G = 12;                                      // (the space between pages, in the PDF's points)
  const sizes = [], tops = [], lefts = [];           // (each page's [width, height], top and left in the column, in points)
  let colW = 1, colH = 1, fit = 1, zoom = 1, ox = 0, oy = 0, W = 1, H = 1;
  let task = null, rt = 0, lastZoom = 0;
  const pages = new Map();                           // (the pages fetched, for drawing)
  const getPage = async (k) => { if (!pages.has(k)) pages.set(k, await doc.getPage(k)); return pages.get(k); };
  const dpr = () => window.devicePixelRatio || 1;
  const scale = () => fit * zoom;
  const zoomed = () => zoom > 1.001;
  const layout = () => {
    let y = 0; colW = 0;
    for (let k = 1; k <= N; k++) { const [w, h] = sizes[k]; tops[k] = y; y += h + G; colW = Math.max(colW, w); }
    colH = y - G;
    for (let k = 1; k <= N; k++) lefts[k] = (colW - sizes[k][0]) / 2;
  };
  const sizeStage = () => {
    W = stage.clientWidth; H = stage.clientHeight;
    const d = dpr();
    for (const c of [ink]) {
      c.style.left = "0px"; c.style.top = "0px"; c.style.width = W + "px"; c.style.height = H + "px";
      const cw = Math.round(W * d), ch = Math.round(H * d);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    }
  };
  const fitOf = (k) => Math.min(W / sizes[k][0], H / sizes[k][1]);
  // a page on the stage (CSS pixels)
  const rectOf = (k) => { const s = scale(); return { x: ox + lefts[k] * s, y: oy + tops[k] * s, w: sizes[k][0] * s, h: sizes[k][1] * s }; };
  // the page at a height on the stage (the space below a page counts as its own); at Fit, the one showing
  const pageAtY = (y) => {
    if (!zoomed()) return n;
    const Y = (y - oy) / scale();
    let k = 1;
    while (k < N && Y >= tops[k + 1] - G / 2) k++;
    return k;
  };
  const visible = () => {
    if (!zoomed()) return [n];
    const out = [];
    for (let k = 1; k <= N; k++) { const r = rectOf(k); if (r.y < H && r.y + r.h > 0) out.push(k); else if (r.y >= H) break; }
    return out;
  };
  // where a place on the stage is: its page, and its share across and down that page
  const where = (x, y, k = pageAtY(y)) => { const r = rectOf(k); return { k, fx: (x - r.x) / r.w, fy: (y - r.y) / r.h }; };
  const putAt = (a, x, y) => { const s = scale(); ox = x - (lefts[a.k] + a.fx * sizes[a.k][0]) * s; oy = y - (tops[a.k] + a.fy * sizes[a.k][1]) * s; };
  // keep it on the screen: at Fit the page showing, centred; zoomed in, the column, never pulled past its ends
  const clamp = () => {
    const s = scale();
    if (!zoomed()) { putAt({ k: n, fx: 0.5, fy: 0.5 }, W / 2, H / 2); return; }
    const w = colW * s, h = colH * s;
    ox = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, ox));
    oy = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, oy));
  };
  const zoomTo = (z, cx = W / 2, cy = H / 2) => {
    stopMotion(); lastZoom = Date.now();
    z = Math.max(1, Math.min(ZMAX, z));
    const a = where(cx, cy);                         // (the place under (cx, cy), kept there)
    if (!zoomed()) fit = fitOf(n);
    zoom = z;
    if (!zoomed()) fit = fitOf(n);                   // (back to Fit: the page in the middle, whole)
    putAt(a, cx, cy);
    view();
  };
  const panBy = (dx, dy) => { ox += dx; oy += dy; view(); };
  // (1.28.0) Fit Width: the page as wide as the screen, its top at the top; then read on down the column
  const fitWidth = () => {
    const k = n;
    const z = (W / sizes[k][0]) / (zoomed() ? fit : fitOf(k));
    try { localStorage.setItem("rwd-present-fit", "width"); } catch (e) { /* private */ }
    if (z <= 1.001) { zoomTo(1); return; }
    zoomTo(z);
    ox = 0;
    oy = -tops[k] * scale();
    view();
  };
  // --- 1.20.5: moving smoothly. A flick keeps the page going and slows it gently to a stop (as the tablet's own
  // scrolling does); the keys, the wheel and ‹ › glide to where they go rather than jump. A touch stops it.
  let motion = 0;
  const stopMotion = () => { if (motion) cancelAnimationFrame(motion); motion = 0; anim = null; };
  const now_ = () => performance.now();
  const frameNow = () => { if (frame) { cancelAnimationFrame(frame); frame = 0; } show(); };
  const fling = (vx, vy) => {             // (px per ms)
    stopMotion();
    let t = now_();
    const step = () => {
      const t1 = now_(), dt = Math.min(40, t1 - t); t = t1;
      const ox0 = ox, oy0 = oy;
      ox += vx * dt; oy += vy * dt;
      frameNow();
      if (ox === ox0) vx = 0;              // (at an end: stopped that way)
      if (oy === oy0) vy = 0;
      const f = Math.pow(0.9965, dt);
      vx *= f; vy *= f;
      motion = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    motion = requestAnimationFrame(step);
  };
  let anim = null;
  const glideBy = (dx, dy, ms = 240) => {
    const base = anim ? [anim.tx, anim.ty] : [ox, oy];
    if (motion && !anim) stopMotion();
    anim = { fx: ox, fy: oy, tx: base[0] + dx, ty: base[1] + dy, t0: now_(), ms };
    if (motion) return;
    const step = () => {
      if (!anim) { motion = 0; return; }
      const a = anim, u = Math.min(1, (now_() - a.t0) / a.ms), e = 1 - Math.pow(1 - u, 3);
      ox = a.fx + (a.tx - a.fx) * e; oy = a.fy + (a.ty - a.fy) * e;
      frameNow();
      if (u >= 1) { anim = null; motion = 0; return; }
      motion = requestAnimationFrame(step);
    };
    motion = requestAnimationFrame(step);
  };
  // 1.20.5, smooth scrolling: each page is drawn once at the zoom in use, into a picture of its own, and kept;
  // scrolling only slides those pictures (the graphics chip's work: nothing is drawn while the pages move). A page
  // coming near is drawn ahead, one at a time; pages far off are let go. While the zoom changes the pictures are
  // stretched, and drawn sharp again once it stops. The view is updated once a frame, however many moves come.
  const BUDGET = 12e6;                                // (a page's picture at most this many pixels: memory on a tablet)
  const pics = new Map();                             // page -> { el, strips, s (the scale it was drawn at), w, h (CSS px at s) }
  const STRIP = 512;                                  // (each picture cut in strips this many pixels high: only those on the
                                                      //  screen are shown, so the screen's compositing stays a screenful)
  let frame = 0, drawing = false, gen = 0;
  const view = () => { if (!frame) frame = requestAnimationFrame(show); };
  const show = () => {
    frame = 0;
    clamp();
    if (zoomed()) {                                  // (the page in the middle of the screen is the one "showing")
      const k = pageAtY(H / 2);
      if (k !== n) { n = k; num.textContent = `${n} / ${N}`; }
    }
    place();
    paint();
    bars();
    zb.textContent = zoomed() ? Math.round(zoom * 100) + "%" : "Fit";
    root.classList.toggle("zoomed", zoomed());
    clearTimeout(rt);
    if (needed().some((k) => !pics.has(k) || !pics.get(k).el.isConnected)) drawNext();      // (a page coming into view)
    rt = setTimeout(drawNext, 140);                   // (and, once things are still, sharp at this zoom)
  };
  // the pages to have pictures of: at Fit the one showing; zoomed in, those on the screen or within a screen of it
  const needed = (reach = H) => {
    if (!zoomed()) return [n];
    const out = [];
    for (let k = 1; k <= N; k++) { const r = rectOf(k); if (r.y < H + reach && r.y + r.h > -reach) out.push(k); else if (r.y >= H + reach) break; }
    return out;
  };
  // every picture put where its page is now (stretched, mid-zoom); pages far off let go
  const place = () => {
    const keep = new Set(needed(H * 2)), s = scale();
    for (const [k, p] of pics) {
      if (!keep.has(k)) { drop(p); pics.delete(k); continue; }
      const r = rectOf(k), sx_ = r.w / p.w, sy_ = r.h / p.h, d = dpr();
      for (const st of p.strips) {                    // (only the tiles on the screen shown)
        const y0 = r.y + st.top * sy_, y1 = y0 + st.hgt * sy_, x0 = r.x + st.left * sx_, x1 = x0 + st.wid * sx_;
        const on = y1 > -8 && y0 < H + 8 && x1 > -8 && x0 < W + 8;
        if (st.c.hidden === on) st.c.hidden = !on;
      }
      // (at the zoom it was drawn at: moved by whole screen pixels and not scaled, so it's copied, not resampled)
      p.el.style.transform = Math.abs(sx_ - 1) < 1e-4 && Math.abs(sy_ - 1) < 1e-4
        ? `translate3d(${Math.round(r.x * d) / d}px, ${Math.round(r.y * d) / d}px, 0)`
        : `translate3d(${r.x}px, ${r.y}px, 0) scale(${sx_}, ${sy_})`;
      p.el.hidden = !zoomed() && k !== n;
    }
    void s;
  };
  const drop = (p) => { p.el.remove(); for (const st of p.strips) st.c.width = 0; };
  // draw the next page that needs it (on the screen first, then those coming), one at a time
  const drawNext = async () => {
    if (drawing) return;
    const s = scale(), want = needed();
    const onScreen = want.filter((k) => { const r = rectOf(k); return r.y < H && r.y + r.h > 0; });
    const order = onScreen.concat(want.filter((k) => !onScreen.includes(k)).sort((a, b) => Math.abs(rectOf(a).y - H / 2) - Math.abs(rectOf(b).y - H / 2)));
    const zoomingNow = Date.now() - lastZoom < 130;
    const k = order.find((q) => !pics.has(q) || (!zoomingNow && Math.abs(pics.get(q).s / s - 1) > 1e-6));
    if (!k) return;
    drawing = true;
    const g0 = gen;
    try {
      const pg = await getPage(k);
      const [w0, h0] = sizes[k], w = w0 * s, h = h0 * s;
      const d = Math.min(dpr(), Math.sqrt(BUDGET / (w * h)));   // (very far in: a little less fine, to stay within memory)
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * d)); c.height = Math.max(1, Math.round(h * d));
      c.className = "ppage";
      c.style.width = w + "px"; c.style.height = h + "px";
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      const t = pg.render({ canvasContext: g, canvas: c, viewport: pg.getViewport({ scale: s * d }) });
      task = t;
      try { await t.promise; } catch (e) { return; }
      if (gen !== g0 || !root.isConnected) return;
      // cut in strips
      const el = document.createElement("div"), strips = [];
      el.className = "ppage";
      el.style.width = w + "px"; el.style.height = h + "px";
      // (cut a few tiles a frame, so a newly drawn page never holds the screen up)
      let made = 0;
      for (let y = 0; y < c.height; y += STRIP) for (let x = 0; x < c.width; x += STRIP) {
        if (++made % 6 === 0) { await new Promise((ok) => requestAnimationFrame(ok)); if (gen !== g0 || !root.isConnected) { c.width = 0; return; } }
        const hh = Math.min(STRIP, c.height - y), ww = Math.min(STRIP, c.width - x), sc = document.createElement("canvas");
        sc.width = ww; sc.height = hh;
        sc.getContext("2d").drawImage(c, x, y, ww, hh, 0, 0, ww, hh);
        const top = y / c.height * h, hgt = hh / c.height * h, left = x / c.width * w, wid = ww / c.width * w;
        sc.style.top = top + "px"; sc.style.height = hgt + "px"; sc.style.left = left + "px"; sc.style.width = wid + "px";
        sc.hidden = true;
        el.appendChild(sc);
        strips.push({ c: sc, top, hgt, left, wid, py: y, px: x });
      }
      const pw0 = c.width, ph0 = c.height;
      c.width = 0;
      const old = pics.get(k);
      pics.set(k, { el, strips, s, w, h, pw: pw0, ph: ph0 });
      slide.appendChild(el);
      if (old) drop(old);
      place();
    } finally {
      drawing = false; task = null;
      if (root.isConnected) setTimeout(drawNext, 0);    // (and the next, if any)
    }
  };
  // a page turned (at Fit) or the screen changed: the pictures redrawn afresh
  const fresh = () => {
    gen++;
    if (task) { try { task.cancel(); } catch (e) { /* done */ } }
    drawing = false;
    if (zoomed()) return;
    for (const [k, p] of pics) if (k !== n || Math.abs(p.s / scale() - 1) > 1e-6) { drop(p); pics.delete(k); }
  };
  const render = () => drawNext();
  // the screen's size changed (or the first time): the zoom and the place in the middle kept
  const showPage = async (keepView) => {
    const a = keepView ? where(W / 2, H / 2) : { k: n, fx: 0.5, fy: 0.5 };
    sizeStage();
    if (!keepView) zoom = 1;
    fit = fitOf(zoomed() ? a.k : n);
    putAt(a, W / 2, H / 2);
    num.textContent = `${n} / ${N}`;
    fresh();
    show();
    await render();
  };
  // to a page: at Fit, that page whole; zoomed in, its top at the top of the screen, the zoom and the place across kept
  const go = (to) => {
    to = Math.max(1, Math.min(N, to));
    chosen = null; shaping = null;
    if (zoomed()) { n = to; num.textContent = `${n} / ${N}`; stopMotion(); glideBy(0, -tops[to] * scale() - oy, 320); return; }
    if (to === n) return;
    n = to;
    fit = fitOf(n);
    num.textContent = `${n} / ${N}`;
    fresh();
    view();
    if (n < N) getPage(n + 1).catch(() => {});      // (the next page fetched ahead, so turning is quick)
  };
  // a screenful on (or back), zoomed in: on to the next page's top when the foot of this one is showing
  const screenful = (dir) => glideBy(0, -dir * H * 0.85, 320);

  // --- scroll bars along the stage's edges, when zoomed in (drag them with a mouse)
  const bars = () => {
    const w = colW * scale(), h = colH * scale(), z = zoomed();
    sx.hidden = !z || w <= W + 1; sy.hidden = !z || h <= H + 1;
    if (!sx.hidden) { const t = sx.firstChild; t.style.width = (100 * W / w) + "%"; t.style.left = (100 * -ox / w) + "%"; }
    if (!sy.hidden) { const t = sy.firstChild; t.style.height = Math.max(2, 100 * H / h) + "%"; t.style.top = (100 * -oy / h) + "%"; }
  };
  for (const [el, horiz] of [[sx, true], [sy, false]]) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (er) { /* */ }
      const r = el.getBoundingClientRect(), t = el.firstChild.getBoundingClientRect();
      const onThumb = horiz ? (e.clientX >= t.left && e.clientX <= t.right) : (e.clientY >= t.top && e.clientY <= t.bottom);
      const full = horiz ? colW * scale() : colH * scale(), track = horiz ? r.width : r.height;
      if (!onThumb) {        // a click beside the thumb: that part of the page brought into view
        const f = ((horiz ? e.clientX - r.left : e.clientY - r.top) / track);
        if (horiz) ox = W / 2 - f * full; else oy = H / 2 - f * full;
        view();
      }
      let last = horiz ? e.clientX : e.clientY;
      const mv = (ev) => {
        const now = horiz ? ev.clientX : ev.clientY, d = (now - last) * full / track;
        last = now;
        if (horiz) panBy(-d, 0); else panBy(0, -d);
      };
      const up = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
      el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
  }

  // --- drawings: points as shares of the page (0..1), so any screen, any zoom
  const strokes = (k = n) => (drawings[k] = drawings[k] || []);
  let inkBlank = false;                               // (nothing drawn on the drawing layer: no need to clear it again)
  const paint = (extra) => {
    const show = visible();
    const any = !!extra || !!chosen || show.some((k) => drawings[k] && drawings[k].length);
    if (!any && inkBlank) return;
    inkBlank = !any;
    const g = ink.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, ink.width, ink.height);
    for (const k of show) for (const s of strokes(k)) drawStroke(g, s, k);
    if (extra) drawStroke(g, extra, extra.pg);
    if (chosen && show.includes(chosen.pg) && strokes(chosen.pg).includes(chosen)) drawHandles(g, chosen);
  };
  // --- 1.20.2: a box or circle chosen (touched, or just drawn): moved by its middle, resized by its handles.
  // 1.21.1: a line or arrow too: a handle at each end, dragged to lengthen it or turn it any way (the arrow's head
  // pointing wherever it's taken), the line itself dragged to move it.
  // (chosen, shaping: declared with the tools above, 1.29.8)
  const SHAPES = new Set(["box", "circle", "line", "arrow", "text"]);
  const LINES = new Set(["line", "arrow"]);
  const boundsOf = (s) => {
    const [a, b] = [s.points[0], s.points[s.points.length - 1]];
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  };
  // the eight handles (corners and sides), as [which x (-1 left, 0 middle, 1 right), which y], on the stage in CSS px
  const handlesOf = (s) => {
    if (s.tool === "text") return [];               // (a text is moved, not stretched: its size is its thickness)
    if (LINES.has(s.tool)) {                        // (a line's two ends; the second the arrow's head)
      const r = rectOf(s.pg), [a, b] = [s.points[0], s.points[s.points.length - 1]];
      return [{ end: 0, x: r.x + a[0] * r.w, y: r.y + a[1] * r.h }, { end: 1, x: r.x + b[0] * r.w, y: r.y + b[1] * r.h }];
    }
    const [x0, y0, x1, y1] = boundsOf(s), r = rectOf(s.pg), out = [];
    for (const hy of [-1, 0, 1]) for (const hx of [-1, 0, 1]) {
      if (!hx && !hy) continue;
      out.push({ hx, hy, x: r.x + (hx < 0 ? x0 : hx > 0 ? x1 : (x0 + x1) / 2) * r.w, y: r.y + (hy < 0 ? y0 : hy > 0 ? y1 : (y0 + y1) / 2) * r.h });
    }
    return out;
  };
  const drawHandles = (g, s) => {
    const d = dpr(), [x0, y0, x1, y1] = boundsOf(s), r = rectOf(s.pg);
    g.save();
    if (!LINES.has(s.tool)) {
      g.setLineDash([6 * d, 4 * d]); g.lineWidth = 1.5 * d; g.strokeStyle = "#3d6fb6";
      g.strokeRect((r.x + x0 * r.w) * d, (r.y + y0 * r.h) * d, (x1 - x0) * r.w * d, (y1 - y0) * r.h * d);
      g.setLineDash([]);
    }
    for (const k of handlesOf(s)) {
      g.beginPath(); g.arc(k.x * d, k.y * d, 8 * d, 0, Math.PI * 2);
      g.fillStyle = "#fff"; g.fill(); g.lineWidth = 2.5 * d; g.strokeStyle = "#3d6fb6"; g.stroke();
    }
    g.restore();
  };
  const handleAt = (s, x, y) => {
    let best = null, bd = 24;                     // (a fingertip's reach)
    for (const k of handlesOf(s)) { const d = Math.hypot(k.x - x, k.y - y); if (d <= bd) { best = k; bd = d; } }
    return best;
  };
  const insideOf = (s, p) => { if (LINES.has(s.tool)) return false; const [x0, y0, x1, y1] = boundsOf(s); return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1; };
  // the box or circle at a place: its outline, or (for the one chosen) anywhere inside it
  const shapeAt = (p, k) => {
    if (chosen && chosen.pg === k && strokes(k).includes(chosen) && (insideOf(chosen, p) || near(chosen, p))) return chosen;
    const list = strokes(k);
    for (let i = list.length - 1; i >= 0; i--) if (SHAPES.has(list[i].tool) && near(list[i], p)) return list[i];
    return null;
  };
  const choose = (s) => { chosen = s; paint(); };
  // the page's size and place on the drawing canvas (device pixels)
  const pageBox = (k) => { const d = dpr(), r = rectOf(k); return { x: r.x * d, y: r.y * d, w: r.w * d, h: r.h * d }; };
  const drawStroke = (g, s, pk) => {
    if (s.hidden) return;
    const B = pageBox(pk || s.pg || n), k = B.w / 1000;          // (a line's thickness a share of the page's width: it grows as you zoom)
    g.save();
    g.lineCap = "round"; g.lineJoin = "round";
    g.strokeStyle = s.colour; g.fillStyle = s.colour;
    g.lineWidth = s.width * k * (s.tool === "hl" ? 5 : 1);
    if (s.tool === "hl") { g.globalAlpha = 0.35; g.lineCap = "butt"; }
    const P = s.points.map(([x, y]) => [B.x + x * B.w, B.y + y * B.h]);
    if (s.tool === "pen" || s.tool === "hl") {
      g.beginPath();
      P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (P.length === 1) g.lineTo(P[0][0] + 0.1, P[0][1]);
      g.stroke();
    } else if (P.length >= 2) {
      const [a, b] = [P[0], P[P.length - 1]];
      g.beginPath();
      if (s.tool === "line" || s.tool === "arrow") {
        g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        if (s.tool === "arrow") {
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = Math.max(12 * k, g.lineWidth * 4);
          g.beginPath();
          g.moveTo(b[0], b[1]);
          g.lineTo(b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45));
          g.lineTo(b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45));
          g.closePath(); g.fill();
        }
      } else if (s.tool === "box") {
        if (s.fill) g.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
        g.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      } else if (s.tool === "circle") {
        g.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 || 1, Math.abs(b[1] - a[1]) / 2 || 1, 0, 0, Math.PI * 2);
        if (s.fill) g.fill();
        g.stroke();
      } else if (s.tool === "text") {
        const px = s.size * B.w;
        g.font = `${px}px Helvetica, Arial, sans-serif`;
        g.textBaseline = "alphabetic";
        String(s.text || "").split("\n").forEach((ln, i) => g.fillText(ln, P[0][0], P[0][1] + px * 0.85 + i * px * 1.2));
      }
    }
    g.restore();
  };
  // (1.29.8) text: its size a share of the page's width (so it grows as you zoom), from the thickness chosen
  const textSize = (w) => 0.012 + w * 0.004;
  let measureG = null;
  const textBounds = (s) => {
    measureG = measureG || document.createElement("canvas").getContext("2d");
    measureG.font = "100px Helvetica, Arial, sans-serif";
    const lines = String(s.text || "").split("\n");
    const r = rectOf(s.pg), wpx = Math.max(...lines.map((l) => measureG.measureText(l).width)) / 100 * s.size;   // (in page widths)
    const x = s.points[0][0], y = s.points[0][1];
    s.points = [[x, y], [x + Math.max(wpx, s.size * 0.6), y + lines.length * s.size * 1.2 * (r.w / r.h)]];
  };
  let editing = null;
  const editText = (s, isNew) => {
    endText();
    const r = rectOf(s.pg), px = s.size * r.w;
    const ta = document.createElement("textarea");
    ta.className = "ptext";
    ta.value = s.text || "";
    ta.style.left = r.x + s.points[0][0] * r.w + "px";
    ta.style.top = r.y + s.points[0][1] * r.h + "px";
    ta.style.fontSize = px + "px";
    ta.style.color = s.colour;
    ta.placeholder = "Type, then Enter";
    stage.appendChild(ta);
    const grow = () => { ta.style.width = "1px"; ta.style.height = "1px"; ta.style.width = Math.max(120, ta.scrollWidth + 10) + "px"; ta.style.height = ta.scrollHeight + "px"; };
    ta.addEventListener("input", grow);
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); endText(); }
      else if (e.key === "Escape") { e.preventDefault(); endText(true); }
    });
    ta.addEventListener("blur", () => setTimeout(() => { if (editing && editing.ta === ta) endText(); }, 120));
    editing = { ta, s, isNew, was: s.text };
    s.hidden = true; paint();
    setTimeout(() => { ta.focus(); grow(); }, 0);
  };
  function endText(cancel = false) {
    const ed = editing;
    if (!ed) return;
    editing = null;
    const v = ed.ta.value.replace(/\s+$/, "");
    ed.ta.remove();
    const s = ed.s;
    delete s.hidden;
    if (!cancel) {
      if (ed.isNew) { if (v) { s.text = v; textBounds(s); strokes(s.pg).push(s); undone.push({ added: s, page: s.pg }); chosen = s; } }
      else if (v !== ed.was) {
        if (v) { undone.push({ retext: s, before: ed.was, page: s.pg }); s.text = v; textBounds(s); }
        else { const l = strokes(s.pg), i = l.indexOf(s); if (i >= 0) { l.splice(i, 1); undone.push({ removed: s, page: s.pg }); } chosen = null; }
      }
    }
    paint();
    root.focus();
  }
  const stageXY = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // a place under the finger: on the page beneath it (or on a given page)
  const at = (e, k) => { const [x, y] = stageXY(e), w = where(x, y, k); return [w.fx, w.fy]; };
  const pageUnder = (e) => pageAtY(stageXY(e)[1]);
  // which drawing is under a place (for the Eraser); the reach is about a fingertip on the screen, whatever the zoom
  const near = (s, p) => {
    const B = pageBox(s.pg || n), tol = 14 * dpr() + s.width * B.w / 1000;
    const pts = s.points.map(([x, y]) => [x * B.w, y * B.h]), q = [p[0] * B.w, p[1] * B.h];
    const dseg = (a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
      return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
    };
    if (s.tool === "pen" || s.tool === "hl" || s.tool === "line" || s.tool === "arrow") {
      const seg = s.tool === "pen" || s.tool === "hl" ? pts : [pts[0], pts[pts.length - 1]];
      for (let i = 0; i < seg.length; i++) if (dseg(seg[i], seg[Math.min(i + 1, seg.length - 1)]) <= tol * (s.tool === "hl" ? 3 : 1)) return true;
      return false;
    }
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (s.tool === "text") return q[0] >= Math.min(a[0], b[0]) - tol && q[0] <= Math.max(a[0], b[0]) + tol && q[1] >= Math.min(a[1], b[1]) - tol && q[1] <= Math.max(a[1], b[1]) + tol;
    if (s.tool === "box") {
      const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      return [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]].some(([u, v]) => dseg(u, v) <= tol);
    }
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2 || 1, ry = Math.abs(b[1] - a[1]) / 2 || 1;
    const d = Math.hypot((q[0] - cx) / rx, (q[1] - cy) / ry);
    return Math.abs(d - 1) * Math.min(rx, ry) <= tol;
  };
  const eraseAt = (p, k, once) => {
    const list = strokes(k);
    for (let i = list.length - 1; i >= 0; i--) if (near(list[i], p)) { if (list[i] === chosen) chosen = null; undone.push({ removed: list[i], page: k }); list.splice(i, 1); paint(); if (once) break; }
  };

  // --- fingers, stylus, mouse
  const undone = [];
  const touches = new Map();          // the fingers on the glass (pointerId -> [x, y] on the stage)
  let cur = null, swipe = null, drag = null, pinch = null, lastTap = null;
  const pinchState = () => {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, zoom };
  };
  ink.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    stopMotion();
    try { ink.setPointerCapture(e.pointerId); } catch (er) { /* (gone already) */ }
    e.preventDefault();
    if (e.pointerType === "touch") touches.set(e.pointerId, stageXY(e));
    if (touches.size >= 2) {                  // a second finger: pinch and scroll, whatever the tool; the stroke begun dropped
      cur = null; swipe = null; drag = null; stopMotion();
      if (shaping) { shaping.s.points = shaping.before; shaping = null; }
      pinch = pinchState();
      paint();
      return;
    }
    // (with the Hand, a stylus draws on the whole page, but zoomed in it scrolls, as a finger does: 1.20.3)
    const t = tool === "hand" && e.pointerType === "pen" && !zoomed() ? "pen" : tool;
    const pk = pageUnder(e);
    // a box or circle: its handles resize it, its middle moves it (with the Hand, Box or Circle chosen)
    if (editing) { endText(); return; }
    if (tool === "hand" || SHAPES.has(tool)) {
      const [sx0, sy0] = stageXY(e);
      const k = chosen && strokes(chosen.pg).includes(chosen) ? handleAt(chosen, sx0, sy0) : null;
      const s0 = k ? chosen : shapeAt(at(e, pk), pk);
      if (s0) {
        if (s0.tool === "text" && (tool === "text" || (s0 === chosen && e.detail >= 2))) { chosen = s0; editText(s0, false); return; }
        if (s0 !== chosen) choose(s0);
        if (LINES.has(s0.tool)) s0.points = [s0.points[0].slice(), s0.points[s0.points.length - 1].slice()];
        else { const [x0, y0, x1, y1] = boundsOf(s0); s0.points = [[x0, y0], [x1, y1]]; }
        shaping = { s: s0, k, from: at(e, s0.pg), before: s0.points.map((q) => q.slice()), moved: false };
        return;
      }
    }
    if (chosen) {                  // a touch away from it: let it go (and that touch does nothing else)
      const had = chosen;
      chosen = null; paint();
      if (had && (t === "hand")) { swipe = null; return; }
    }
    if (t === "hand") {
      swipe = { x: e.clientX, y: e.clientY, t: Date.now() };
      if (zoomed()) drag = { x: e.clientX, y: e.clientY, trail: [[e.timeStamp || now_(), e.clientX, e.clientY]] };
      return;
    }
    if (t === "erase") { eraseAt(at(e, pk), pk, true); cur = { tool: "erase" }; return; }
    if (t === "text") { if (editing) { endText(); return; } editText({ tool: "text", colour, width, size: textSize(width), pg: pk, points: [at(e, pk)], text: "" }, true); return; }
    cur = { tool: t, colour, width, pg: pk, points: [at(e, pk)], ...(filled && (t === "box" || t === "circle") ? { fill: true } : {}) };
  });
  ink.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" && touches.has(e.pointerId)) touches.set(e.pointerId, stageXY(e));
    if (pinch && touches.size >= 2) {
      const now = pinchState();
      const z = Math.max(1, Math.min(ZMAX, pinch.zoom * now.d / pinch.d));
      // the place under the fingers' middle stays under it, and follows it as they move
      const a = where(pinch.cx, pinch.cy);
      if (!zoomed()) fit = fitOf(n);
      zoom = z; lastZoom = Date.now();
      putAt(a, now.cx, now.cy);
      pinch.cx = now.cx; pinch.cy = now.cy;
      view();
      return;
    }
    if (shaping) {
      const S = shaping, p = at(e, S.s.pg), [[x0, y0], [x1, y1]] = S.before, r = rectOf(S.s.pg);
      const dx = p[0] - S.from[0], dy = p[1] - S.from[1];
      if (!S.moved && Math.hypot(dx * r.w, dy * r.h) < 3) return;
      S.moved = true;
      if (!S.k) S.s.points = [[x0 + dx, y0 + dy], [x1 + dx, y1 + dy]];          // moved whole
      else if (S.k.end != null) {                                                   // a line's end: anywhere
        S.s.points = S.k.end === 0 ? [[x0 + dx, y0 + dy], [x1, y1]] : [[x0, y0], [x1 + dx, y1 + dy]];
      } else {                                                                        // one edge or corner moved
        const nx0 = S.k.hx < 0 ? x0 + dx : x0, nx1 = S.k.hx > 0 ? x1 + dx : x1;
        const ny0 = S.k.hy < 0 ? y0 + dy : y0, ny1 = S.k.hy > 0 ? y1 + dy : y1;
        S.s.points = [[nx0, ny0], [nx1, ny1]];
      }
      paint();
      return;
    }
    if (drag) {
      panBy(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX; drag.y = e.clientY;
      drag.trail.push([e.timeStamp || now_(), e.clientX, e.clientY]);
      if (drag.trail.length > 8) drag.trail.shift();
      return;
    }
    if (!cur) return;
    if (cur.tool === "erase") {
      if (!(e.buttons & 1) && e.pointerType === "mouse") return;
      const pk = pageUnder(e);
      eraseAt(at(e, pk), pk);
      return;
    }
    const p = at(e, cur.pg);
    if (cur.tool === "pen" || cur.tool === "hl") cur.points.push(p);
    else cur.points[1] = p;
    paint(cur);
  });
  const finish = (e) => {
    touches.delete(e.pointerId);
    if (pinch) { if (touches.size < 2) pinch = null; return; }       // (lifting the fingers after a pinch does nothing more)
    if (shaping) {
      const S = shaping;
      shaping = null;
      if (S.moved) {
        if (!LINES.has(S.s.tool)) {
          const [x0, y0, x1, y1] = boundsOf(S.s);                // (dragged past the other side: turned round, kept tidy)
          S.s.points = [[x0, y0], [x1, y1]];
        }
        undone.push({ reshaped: S.s, before: S.before, page: S.s.pg });
      }
      paint();
      return;
    }
    if (swipe && (tool === "hand" || drag)) {
      const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, dt = Date.now() - swipe.t;
      const wasZoomed = !!drag, trail = drag && drag.trail;
      swipe = null; drag = null;
      // let go while moving: the page glides on (the speed over the last moments)
      if (trail && trail.length > 1) {
        const tEnd = e.timeStamp || now_(), recent = trail.filter((q) => tEnd - q[0] < 150);
        if (recent.length > 1) {
          const [a, b2] = [recent[0], recent[recent.length - 1]], dt = Math.max(8, b2[0] - a[0]);
          const vx = (b2[1] - a[1]) / dt, vy = (b2[2] - a[2]) / dt;
          if (Math.hypot(vx, vy) > 0.25 && tEnd - b2[0] < 100) { fling(vx, vy); return; }
        }
      }
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && dt < 500) {
        // a double tap: zoom in to twice there, or back to the whole page
        const [x, y] = stageXY(e), now = Date.now();
        if (lastTap && now - lastTap.t < 350 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
          clearTimeout(lastTap.timer); lastTap = null;
          if (zoom > 1.001) zoomTo(1); else zoomTo(2.5, x, y);
          return;
        }
        // a single tap (once it's clear it wasn't the first of two): the right two thirds onward, the left back;
        // zoomed in, a tap does nothing (it's for scrolling then)
        const timer = wasZoomed ? 0 : setTimeout(() => { lastTap = null; go(n + (x > W / 3 ? 1 : -1)); }, 300);
        lastTap = { t: now, x, y, timer };
        return;
      }
      if (!wasZoomed && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(n + (dx < 0 ? 1 : -1));
      return;
    }
    if (!cur) return;
    if (cur.tool !== "erase" && cur.points.length) {
      if (cur.tool === "pen" || cur.tool === "hl" || cur.points.length > 1) {
        strokes(cur.pg).push(cur); undone.push({ added: cur, page: cur.pg });
        if (SHAPES.has(cur.tool)) {                        // (a box, circle, line or arrow just drawn: ready to move or reshape)
          if (!LINES.has(cur.tool)) { const [x0, y0, x1, y1] = boundsOf(cur); cur.points = [[x0, y0], [x1, y1]]; }
          chosen = cur;
        }
      }
    }
    cur = null;
    paint();
  };
  ink.addEventListener("pointerup", finish);
  ink.addEventListener("pointercancel", (e) => {
    touches.delete(e.pointerId); if (touches.size < 2) pinch = null; cur = null; swipe = null; drag = null;
    if (shaping) { shaping.s.points = shaping.before; shaping = null; }
    paint();
  });
  // the wheel: Ctrl + wheel (and a trackpad's pinch) zooms there; otherwise it scrolls a zoomed page, and turns the
  // page when the whole page shows
  let wheelTurn = 0, wheelAt = 0;
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [x, y] = stageXY(e), dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY, dx = e.deltaMode === 1 ? e.deltaX * 30 : e.deltaX;
    if (e.ctrlKey || e.metaKey) { zoomTo(zoom * Math.exp(-dy / 200), x, y); return; }
    if (zoomed()) {
      const mx = -(e.shiftKey ? dy : dx), my = e.shiftKey ? 0 : -dy;
      if (e.deltaMode !== 0 || Math.abs(dy) >= 40 || Math.abs(dx) >= 40) glideBy(mx, my, 180);
      else { stopMotion(); panBy(mx, my); }
      return;
    }
    const now = Date.now();
    if (now - wheelAt > 250) wheelTurn = 0;            // (a new turn of the wheel, after a pause)
    wheelAt = now;
    if (wheelTurn === null) return;                     // (one page for one turn, however long it spins)
    wheelTurn += dy;
    if (Math.abs(wheelTurn) > 50) { go(n + (wheelTurn > 0 ? 1 : -1)); wheelTurn = null; }
  }, { passive: false });
  const undo = () => {
    const u = undone.pop();
    if (!u) return;
    const list = drawings[u.page] = drawings[u.page] || [];
    if (u.added) { const i = list.indexOf(u.added); if (i >= 0) list.splice(i, 1); }
    if (u.removed) list.push(u.removed);
    if (u.cleared) list.push(...u.cleared);
    if (u.clearedAll) for (const k of Object.keys(u.clearedAll)) (drawings[k] = drawings[k] || []).push(...u.clearedAll[k]);
    if (u.reshaped) u.reshaped.points = u.before;
    if (u.retext) { u.retext.text = u.before; textBounds(u.retext); }
    if (u.refill) { u.refill.fill = u.before; }
    if (u.recolour) { u.recolour.colour = u.before; }
    if (!visible().includes(u.page)) go(u.page); else paint();
  };
  const clear = () => {
    const list = strokes();
    if (!list.length) return;
    undone.push({ cleared: list.slice(), page: n });        // (one Undo brings them all back)
    drawings[n] = [];
    chosen = null;
    paint();
  };
  // (1.29.5) Clear: the chosen drawing, this page's drawings, or every page's; Undo brings back what went
  const clearChosen = () => {
    if (!chosen) return;
    const l = strokes(chosen.pg), i = l.indexOf(chosen);
    if (i >= 0) { l.splice(i, 1); undone.push({ removed: chosen, page: chosen.pg }); }
    chosen = null;
    paint();
  };
  const clearAll = () => {
    const all = {};
    for (const k of Object.keys(drawings)) if (drawings[k] && drawings[k].length) { all[k] = drawings[k].slice(); drawings[k] = []; }
    if (!Object.keys(all).length) return;
    undone.push({ clearedAll: all, page: n });
    chosen = null;
    paint();
  };
  let clearMenu = null;
  const closeClearMenu = () => { if (clearMenu) { clearMenu.remove(); clearMenu = null; } };
  const clearMenuOpen = (btn) => {
    if (clearMenu) { closeClearMenu(); return; }
    const pages = Object.keys(drawings).filter((k) => drawings[k] && drawings[k].length).length;
    const m = document.createElement("div");
    m.className = "pclearmenu";
    const item = (label, on, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label; b.disabled = !on;
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => { e.stopPropagation(); closeClearMenu(); fn(); });
      m.appendChild(b);
    };
    item("Clear the Chosen Drawing (Delete)", !!chosen, clearChosen);
    item("Clear This Page", strokes().length > 0, clear);
    item(`Clear All Pages${pages > 1 ? ` (${pages})` : ""}`, pages > 0, clearAll);
    root.appendChild(m);
    const r = btn.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left + r.width / 2 - m.offsetWidth / 2)) + "px";
    m.style.bottom = Math.max(8, innerHeight - r.top + 6) + "px";
    clearMenu = m;
  };
  root.addEventListener("pointerdown", (e) => { if (clearMenu && !clearMenu.contains(e.target) && !e.target.closest('[data-a="clear"]')) closeClearMenu(); }, true);

  // --- the bar's buttons, keys, and finishing
  let resolveDone;
  const finished = new Promise((ok) => { resolveDone = ok; });
  const done = async () => {
    if (editing) endText();
    stopMotion();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("fullscreenchange", onFs);
    if (document.fullscreenElement === root) { try { await document.exitFullscreen(); } catch (e) { /* left */ } }
    root.remove();
    resolveDone(n);
  };
  // the bar's buttons act on the finger's (or stylus's) lift itself: after drawing on the page, the tablet's browser
  // can leave out the click that should follow a tap (1.20.4). The click that does come is then not counted twice.
  let tapped = 0;
  bar.addEventListener("pointerup", (e) => {
    if (e.pointerType === "mouse") return;
    const b = e.target.closest("button");
    if (!b || !bar.contains(b)) return;
    tapped = Date.now();
    b.click();
  });
  bar.addEventListener("click", (e) => {
    if (e.isTrusted && Date.now() - tapped < 700) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  bar.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]");
    if (!a) return;
    ({ prev: () => go(n - 1), next: () => go(n + 1), undo, clear: () => clearMenuOpen(a), done,
      fill: () => {
        if (chosen && (chosen.tool === "box" || chosen.tool === "circle")) { undone.push({ refill: chosen, before: !!chosen.fill, page: chosen.pg }); chosen.fill = !chosen.fill; paint(); }
        else filled = !filled;
        mark();
      },
      in: () => zoomTo(zoom * 1.25), out: () => zoomTo(zoom / 1.25), width: fitWidth, pin: () => setPinned(!pinned),
      fit: () => { try { localStorage.setItem("rwd-present-fit", "fit"); } catch (e2) { /* private */ } zoomTo(1); } })[a.dataset.a]();
  });
  const onKey = (e) => {
    if (e.target && /^(SELECT|INPUT)$/.test(e.target.tagName) && e.key !== "Escape") return;
    if (e.target && e.target.classList && e.target.classList.contains("ptext")) return;          // (a text being typed)
    const k = e.key, z = zoomed(), step = 60;
    let used = true;
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "Z")) undo();
    else if (chosen && k === "Escape") { chosen = null; paint(); }
    else if (chosen && (k === "Delete" || k === "Backspace")) { const l = strokes(chosen.pg), i = l.indexOf(chosen); if (i >= 0) { l.splice(i, 1); undone.push({ removed: chosen, page: chosen.pg }); } chosen = null; paint(); }
    else if (k === "+" || k === "=") zoomTo(zoom * 1.25);
    else if (k === "-" || k === "_") zoomTo(zoom / 1.25);
    else if (k === "0") { try { localStorage.setItem("rwd-present-fit", "fit"); } catch (e2) { /* private */ } zoomTo(1); }
    else if (k === "w" || k === "W") fitWidth();
    // zoomed in, the arrows scroll, and Page Down / Up, Space (a presenter's clicker) a screenful, on through the
    // pages; at Fit they (and the rest) turn the page
    else if (z && k === "ArrowDown") glideBy(0, -step, 160);
    else if (z && k === "ArrowUp") glideBy(0, step, 160);
    else if (z && k === "ArrowRight") glideBy(-step, 0, 160);
    else if (z && k === "ArrowLeft") glideBy(step, 0, 160);
    else if (z && (k === "PageDown" || k === " " || k === "Enter")) screenful(e.shiftKey && k === " " ? -1 : 1);
    else if (z && (k === "PageUp" || k === "Backspace")) screenful(-1);
    else if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") go(n + 1);
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || k === "Backspace") go(n - 1);
    else if (k === "Home") go(1);
    else if (k === "End") go(N);
    else if (k === "Escape") done();
    else used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
    else if ((e.ctrlKey || e.metaKey || e.altKey) && !/^F\d+$/.test(k)) { e.preventDefault(); e.stopImmediatePropagation(); }   // (nothing behind it changed)
  };
  window.addEventListener("keydown", onKey, true);      // (before the reader's and the notes' own keys)
  // (1.28.0) the bar tucks away while you present: back with a move of the mouse, or a touch on the tab at the foot;
  // 📌 keeps it showing (remembered)
  let pinned = false, tuckT = 0;
  try { pinned = localStorage.getItem("rwd-present-pin") === "1"; } catch (e) { /* private */ }
  const overBar = () => bar.matches(":hover") || bar.contains(document.activeElement) && document.activeElement.tagName === "SELECT";
  const tuckSoon = () => { clearTimeout(tuckT); if (!pinned) tuckT = setTimeout(() => { if (overBar()) { tuckSoon(); return; } root.classList.add("tucked"); }, 2500); };
  const wake = () => { root.classList.remove("tucked"); tuckSoon(); };
  const setPinned = (v) => {
    pinned = !!v;
    try { localStorage.setItem("rwd-present-pin", pinned ? "1" : "0"); } catch (e) { /* private */ }
    root.classList.toggle("tuckable", !pinned);
    bar.querySelector(".ppin").classList.toggle("on", pinned);
    if (pinned) { clearTimeout(tuckT); root.classList.remove("tucked"); } else tuckSoon();
    onResize();
  };
  root.classList.toggle("tuckable", !pinned);
  bar.querySelector(".ppin").classList.toggle("on", pinned);
  root.addEventListener("mousemove", (e) => { if (e.movementX || e.movementY) wake(); });
  root.querySelector(".ptuck").addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); wake(); });
  bar.addEventListener("pointerdown", () => wake());
  tuckSoon();
  let rz = 0;
  const onResize = () => { clearTimeout(rz); rz = setTimeout(() => showPage(true), 120); };   // (the tablet turned: the zoom and place kept)
  window.addEventListener("resize", onResize);
  // leaving full screen with the device's own back gesture: finished too
  const onFs = () => { if (!document.fullscreenElement && root.isConnected && root.dataset.fs) done(); };
  document.addEventListener("fullscreenchange", onFs);
  try {
    if (root.requestFullscreen && opts.fullscreen !== false) { await root.requestFullscreen({ navigationUI: "hide" }); root.dataset.fs = "1"; }
  } catch (e) { /* the window's own size, then */ }
  root.focus();
  // the pages' sizes: the first shown at once, the rest as they come (most PDFs: all the same)
  {
    const p0 = await getPage(n), v = p0.getViewport({ scale: 1 });
    for (let k = 1; k <= N; k++) sizes[k] = [v.width, v.height];
    layout();
    (async () => {
      for (let k = 1; k <= N; k++) {
        if (!root.isConnected) return;
        const v1 = (await doc.getPage(k)).getViewport({ scale: 1 });
        if (v1.width !== sizes[k][0] || v1.height !== sizes[k][1]) {
          const a = where(W / 2, H / 2);
          sizes[k] = [v1.width, v1.height]; layout();
          if (!zoomed()) fit = fitOf(n);
          putAt(a, W / 2, H / 2); view();
        }
      }
    })().catch(() => {});
  }
  await showPage();
  try { if (localStorage.getItem("rwd-present-fit") === "width" && opts.fit !== "page") fitWidth(); } catch (e) { /* private */ }
  return {
    fitWidth, get pinned() { return pinned; }, setPinned, get tucked() { return root.classList.contains("tucked"); }, wake,
    finished, go, undo, clear, clearChosen, clearAll, setTool, done, zoomTo, panBy, chosenNow: () => chosen,
    get page() { return n; },
    get zoom() { return zoom; },
    get drawings() { return drawings; },
    get chosen() { return chosen; },
    // where the page is on the screen (client pixels)
    pageRect(k = n) { const r = stage.getBoundingClientRect(), p = rectOf(k); return { left: r.left + p.x, top: r.top + p.y, width: p.w, height: p.h }; },
    stageRect() { return stage.getBoundingClientRect(); },
    // (for checking:) drawn sharp at the zoom now? the drawn pages' colour at a place on the stage; dark pixels in a band
    get sharp() { const s = scale(); return needed(0).every((k) => pics.has(k) && Math.abs(pics.get(k).s / s - 1) < 1e-6); },
    // the drawn page's colour at a place on the stage ([0,0,0,0] off the pages)
    drawnAt(x, y) {
      const k = zoomed() ? pageAtY(y) : n, p = pics.get(k), r = rectOf(k);
      if (!p || x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) return [0, 0, 0, 0];
      const u = Math.floor((x - r.x) / r.w * p.pw), v = Math.floor((y - r.y) / r.h * p.ph);
      const st = p.strips.find((q) => u >= q.px && u < q.px + q.c.width && v >= q.py && v < q.py + q.c.height);
      return st ? [...st.c.getContext("2d").getImageData(u - st.px, v - st.py, 1, 1).data] : [0, 0, 0, 0];
    },
    darkIn(y0, y1) {
      let c = 0;
      for (const [k, p] of pics) {
        const r = rectOf(k);
        if (!zoomed() && k !== n) continue;
        for (const st of p.strips) {
          const sy0 = r.y + st.py / p.ph * r.h, sy1 = r.y + (st.py + st.c.height) / p.ph * r.h, a = Math.max(y0, sy0), b = Math.min(y1, sy1);
          if (b <= a) continue;
          const v0 = Math.floor((a - sy0) / (sy1 - sy0) * st.c.height), v1 = Math.ceil((b - sy0) / (sy1 - sy0) * st.c.height);
          const px = st.c.getContext("2d").getImageData(0, v0, st.c.width, Math.max(1, v1 - v0)).data;
          for (let i = 0; i < px.length; i += 4) if (px[i + 3] && px[i] < 128) c++;
        }
      }
      return c;
    },
    setColour(c) { colour = c; mark(); },
    setWidth(w) { width = w; sz.value = String(w); },
  };
}
