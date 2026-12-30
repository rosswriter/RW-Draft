// Ross PDF (web): the web version of Ross PDF, for the browser and (wrapped) Android. MuPDF draws the pages in a
// worker (worker.js); this page lays them out, chooses text, finds words, zooms (pinch, Ctrl+wheel), and keeps the
// recent files (store.js). Opened and saved through the browser, or through the Android app's bridge (RPBridge).
import * as Store from "./store.js";
import { ICONS } from "./icons.js";

const VERSION = "0.2.1";
const PX = 96 / 72;                  // screen pixels per point at 100%
const GAP = 14;                      // between pages

// ------------------------------------------------------------------ the worker
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let nextId = 1;
const waiting = new Map();
let workerReady;
const ready = new Promise((ok) => { workerReady = ok; });
worker.onmessage = (e) => {
  const m = e.data;
  if (m.ready) { workerReady(m); return; }
  const w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  if (m.error) w.no(new Error(m.error)); else w.ok(m.result);
};
worker.onerror = (e) => status("MuPDF couldn't start: " + (e.message || e));
function call(cmd, args, transfer) {
  return ready.then(() => new Promise((ok, no) => {
    const id = nextId++;
    waiting.set(id, { ok, no });
    worker.postMessage({ id, cmd, args }, transfer || []);
  }));
}

// ------------------------------------------------------------------ small helpers
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const prefs = {
  get(k, d) { try { const v = localStorage.getItem("rosspdf." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("rosspdf." + k, JSON.stringify(v)); } catch (e) { /* (private window) */ } },
};
function status(t) { $("statustext").textContent = t; }
// the interface size, as RW-Draft's (View ▸ Interface Size): menus, bars, panels, comment boxes and questions; the
// pages keep their own zoom. A box floating over the pages is placed in screen pixels: put() turns those into its own.
const UI_SIZES = [["Small", 90], ["Normal", 100], ["Large", 115], ["Larger", 130], ["Largest", 150]];
const uiz = () => Math.min(2, Math.max(0.8, (+prefs.get("ui", 100) || 100) / 100));
function applyUiSize() { document.documentElement.style.setProperty("--uiz", String(uiz())); }
function put(el, left, top) { const z = uiz(); if (left != null) el.style.left = left / z + "px"; if (top != null) el.style.top = top / z + "px"; }
const android = () => !!window.RPBridge;

// a question, as the Debian version's dialogs (OK / Cancel, or a word to type)
function ask({ title, text, input, value, ok = "OK", cancel = "Cancel", third }) {
  return new Promise((done) => {
    const a = $("ask");
    a.innerHTML = "";
    const box = el("div", "askbox");
    box.append(el("h3", null, title));
    if (text) box.append(el("p", null, text));
    let inp = null;
    if (input) { inp = el("input"); inp.type = input === "password" ? "password" : "text"; inp.value = value || ""; box.append(inp); }
    const btns = el("div", "askbtns");
    const finish = (v) => { a.hidden = true; a.innerHTML = ""; document.removeEventListener("keydown", key, true); done(v); };
    if (third) { const b3 = el("button", null, third); b3.onclick = () => finish(2); btns.append(b3); }
    if (cancel) { const c = el("button", null, cancel); c.onclick = () => finish(null); btns.append(c); }
    const go = el("button", "go", ok);
    go.onclick = () => finish(inp ? inp.value : 1);
    btns.append(go);
    box.append(btns);
    a.append(box);
    a.hidden = false;
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go.click(); }
    };
    document.addEventListener("keydown", key, true);
    (inp || go).focus();
    if (inp) inp.select();
  });
}

// ------------------------------------------------------------------ the document's state
const doc = {
  open: false, name: "", id: null, handle: null, androidUri: null,
  pages: [], outline: [], modified: false,
};
let zoom = prefs.get("zoom", 1);
let fit = prefs.get("fit", "width");      // "width", "page" or "" (a set zoom)
let tool = "text";                       // "text" (Choose Text) or "select" (Choose and Move)
const rendered = new Map();             // page -> { scale, canvas }
let layout = [];                         // page -> {x, y, w, h} (CSS pixels)
let current = 0;
let textSel = null;                      // { page, a, b, boxes, text }
let hits = [], hitAt = -1, lastFind = "";

// ------------------------------------------------------------------ opening and saving
async function openBytes(bytes, name, extra = {}) {
  status("Opening \u201c" + name + "\u201d\u2026");
  let r;
  try { r = await call("open", { bytes: bytes.slice(0), fileName: name }); }
  catch (e) { await ask({ title: "Ross PDF", text: "\u201c" + name + "\u201d couldn't be opened:\n" + e.message, cancel: null }); status("Ready."); return false; }
  while (r && r.needsPassword) {
    const pw = await ask({ title: "Password", text: "\u201c" + name + "\u201d is locked. Its password:", input: "password", ok: "Open" });
    if (pw == null) { await call("close"); status("Ready."); return false; }
    r = await call("unlock", { password: pw });
    if (r && r.ok === false) { r = { needsPassword: true }; continue; }
  }
  Object.assign(doc, { open: true, name, pages: r.pages, outline: r.outline, modified: false, handle: extra.handle || null, androidUri: extra.uri || null });
  textSel = null; hits = []; hitAt = -1; chosen = null;
  annots.clear();
  pictures.clear();
  thumbSel.clear();
  rendered.clear();
  tool = "text";
  showApp();
  relayout(true);
  buildThumbs();
  buildOutline();
  setTool("text");
  document.title = name + " \u2014 Ross PDF";
  status(`${r.pages.length} page${r.pages.length === 1 ? "" : "s"}.`);
  // on the recent list, with a picture of its first page
  thumbOfFirst().then((thumb) => Store.record({ id: extra.id, name, size: bytes.byteLength, pages: r.pages.length, bytes, thumb, handle: extra.handle || null, uri: extra.uri || null, folder: extra.folder || "" })
    .then((id) => { doc.id = id; })).catch(() => {});
  return true;
}

async function thumbOfFirst() {
  const p = doc.pages[0];
  if (!p) return "";
  const sc = Math.min(120 / p.w, 150 / p.h);
  const r = await call("render", { n: 0, scale: sc });
  const c = document.createElement("canvas");
  c.width = r.w; c.height = r.h;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
  return c.toDataURL("image/jpeg", 0.8);
}

async function chooseFile() {
  if (android()) { window.RPBridge.openFile(); return; }              // (the app's own picker: the file comes to __rpOpened)
  if (window.showOpenFilePicker) {
    try {
      const [h] = await window.showOpenFilePicker({ types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
      const f = await h.getFile();
      await openBytes(await f.arrayBuffer(), f.name, { handle: h });
    } catch (e) { if (e.name !== "AbortError") status(e.message); }
    return;
  }
  $("filein").value = "";
  $("filein").click();
}
$("filein").onchange = async () => { const f = $("filein").files[0]; if (f) await openBytes(await f.arrayBuffer(), f.name); };

// the Android app hands a file over (opened from its picker, or from another app): base64, in pieces
const incoming = new Map();
window.__rpBegin = (id, name, uri) => { incoming.set(id, { name, uri, parts: [] }); return true; };
window.__rpChunk = (id, b64) => { const f = incoming.get(id); if (f) f.parts.push(b64); return true; };
// the app's save picker, done: where it went (null: not saved)
let androidSaving = null;
window.__rpSaved = (uri, name) => {
  if (!uri) { status("Not saved."); androidSaving = null; return; }
  if (androidSaving === "other") { androidSaving = null; status("Saved: \u201c" + (name || "") + "\u201d."); return; }
  if (androidSaving === "doc") { doc.androidUri = uri; if (name) doc.name = name; doc.modified = false; call("saved"); }
  androidSaving = null;
  status("Saved: \u201c" + (name || "") + "\u201d.");
};
window.__rpEnd = (id) => {
  const f = incoming.get(id);
  if (!f) return false;
  incoming.delete(id);
  const bin = atob(f.parts.join(""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (pickWanted) { const w = pickWanted; pickWanted = null; w({ bytes: bytes.buffer, name: f.name }); return true; }
  openBytes(bytes.buffer, f.name, { uri: f.uri, id: "android|" + f.uri });
  return true;
};

async function saveBytes() { const r = await call("save", { garbage: false }); return new Uint8Array(r.bytes); }
function download(bytes, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function toAndroid(bytes, uri, name) {
  // (in pieces through the bridge: it writes them to the file Android gave)
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin);
  const id = window.RPBridge.writeBegin(uri || "", name);
  for (let i = 0; i < b64.length; i += 512 * 1024) window.RPBridge.writeChunk(id, b64.slice(i, i + 512 * 1024));
  return window.RPBridge.writeCommit(id);
}
async function save() {
  if (!doc.open) return;
  const bytes = await saveBytes();
  if (android()) {
    const r = toAndroid(bytes, doc.androidUri, doc.name);
    status(r === "ok" ? "Saved." : r === "picker" ? "Choose where to save it\u2026" : "Couldn't save: " + r);
    if (r === "ok") { doc.modified = false; call("saved"); }
    if (r === "picker") androidSaving = "doc";
    return;
  }
  if (doc.handle && doc.handle.createWritable) {
    try {
      const w = await doc.handle.createWritable();
      await w.write(bytes);
      await w.close();
      doc.modified = false;
      call("saved");
      status("Saved.");
      return;
    } catch (e) { status("Couldn't save there (" + e.message + "): saved as a download instead."); }
  }
  download(bytes, doc.name);
  doc.modified = false;
  status("Saved as a download: \u201c" + doc.name + "\u201d.");
}
async function saveCopy() {
  if (!doc.open) return;
  const bytes = await saveBytes();
  if (android()) { toAndroid(bytes, "", doc.name.replace(/\.pdf$/i, "") + " copy.pdf"); return; }
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: doc.name, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      status("Saved a copy: \u201c" + h.name + "\u201d.");
      return;
    } catch (e) { if (e.name === "AbortError") return; }
  }
  download(bytes, doc.name);
}
async function closeDoc() {
  if (!doc.open) return;
  if (doc.modified) {
    const k = await ask({ title: "Ross PDF", text: "\u201c" + doc.name + "\u201d has changes. Save them?", ok: "Save", cancel: "Cancel", third: "Don't Save" });
    if (k == null) return;
    if (k === 1) await save();
  }
  await call("close");
  doc.open = false;
  $("pages").innerHTML = "";
  $("thumbs").innerHTML = "";
  rendered.clear();
  document.title = "Ross PDF";
  showStart();
}

// ------------------------------------------------------------------ the start screen
let startFilter = "All", startScale = prefs.get("startScale", 1), recent = [], startSel = 0;
function showStart() {
  $("app").hidden = true;
  $("start").hidden = false;
  fillStart();
  $("slist").focus();
}
function showApp() { $("start").hidden = true; $("app").hidden = false; $("view").focus(); }
async function fillStart() {
  recent = await Store.list().catch(() => []);
  const q = $("sfind").value.trim().toLowerCase();
  const now = Date.now();
  let shown = recent.filter((r) => {
    if (startFilter === "Pinned" && !r.pinned) return false;
    if (startFilter === "This Week" && now - (r.when || 0) > 7 * 86400000) return false;
    if (startFilter === "Marked Up" && !r.marked) return false;
    return !q || r.name.toLowerCase().includes(q);
  });
  shown = shown.filter((r) => r.pinned).concat(shown.filter((r) => !r.pinned));
  const list = $("slist");
  list.innerHTML = "";
  if (!shown.length) { list.append(el("div", "sempty", recent.length ? "None of these." : "Nothing yet: what you open is listed here, to reopen with one tap.")); return; }
  startSel = Math.min(startSel, shown.length - 1);
  shown.forEach((r, k) => {
    const row = el("div", "srow" + (k === startSel ? " sel" : ""));
    row.dataset.id = r.id;
    let th;
    if (r.thumb) { th = el("img", "thumb"); th.src = r.thumb; th.alt = ""; } else th = el("div", "thumb thumbless");
    const tx = el("div", "stx");
    const nm = el("div", "snm" + (r.pinned ? " pin" : ""), r.name);
    tx.append(nm, el("div", "spt", r.folder || (r.uri ? "On this tablet" : r.bytes === null ? "" : "Kept in Ross PDF")));
    const meta = el("div", "smeta");
    meta.append(el("span", "kd", r.pages ? r.pages + (r.pages === 1 ? " page" : " pages") : ""), el("span", "kd", r.marked ? "Marked up" : ""), el("span", "wh", Store.whenText(r.when)));
    const x = el("button", "sx", "\u2715");
    x.title = "Take it off the list";
    x.onclick = async (e) => { e.stopPropagation(); await Store.remove(r.id); fillStart(); };
    row.append(th, tx, meta, x);
    row.onclick = () => openRecent(r);
    row.oncontextmenu = (e) => { e.preventDefault(); startMenu(r, e.clientX, e.clientY); };
    list.append(row);
  });
}
async function openRecent(r) {
  // a handle (desktop Chrome): read again, as it is now; otherwise the copy kept here
  if (r.handle && r.handle.getFile) {
    try {
      if ((await r.handle.queryPermission({ mode: "readwrite" })) !== "granted") await r.handle.requestPermission({ mode: "readwrite" });
      const f = await r.handle.getFile();
      return openBytes(await f.arrayBuffer(), f.name, { handle: r.handle, id: r.id });
    } catch (e) { /* fall back on the copy kept here */ }
  }
  if (android() && r.uri && window.RPBridge.reopen) { if (window.RPBridge.reopen(r.uri, r.name) === "ok") return true; }
  const bytes = await Store.bytesOf(r.id);
  if (!bytes) {
    if (await ask({ title: "Ross PDF", text: "\u201c" + r.name + "\u201d wasn't kept here (it's too big). Open it again from where it is?", ok: "Open\u2026" })) chooseFile();
    return false;
  }
  return openBytes(bytes, r.name, { id: r.id, handle: r.handle || null, uri: r.uri || null });
}
function startMenu(r, x, y) {
  popMenu([
    { label: "Open", run: () => openRecent(r) },
    { label: r.pinned ? "Unpin" : "Pin to the Top", run: async () => { await Store.setPinned(r.id, !r.pinned); fillStart(); } },
    "-",
    { label: "Take It Off the List", run: async () => { await Store.remove(r.id); fillStart(); } },
  ], x, y);
}
function startRows() { return [...$("slist").querySelectorAll(".srow")]; }
$("slist").addEventListener("keydown", async (e) => {
  const rows = startRows();
  if (!rows.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    startSel = Math.max(0, Math.min(rows.length - 1, startSel + (e.key === "ArrowDown" ? 1 : -1)));
    rows.forEach((r, k) => r.classList.toggle("sel", k === startSel));
    rows[startSel].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") { e.preventDefault(); rows[startSel].click(); }
  else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); await Store.remove(rows[startSel].dataset.id); fillStart(); }
  else if (e.key === "p" || e.key === "P") {
    const r = recent.find((x) => x.id === rows[startSel].dataset.id);
    if (r) { await Store.setPinned(r.id, !r.pinned); fillStart(); }
  } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { $("sfind").focus(); }
});
$("sfind").addEventListener("input", () => { startSel = 0; fillStart(); });
$("sfind").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); $("slist").focus(); }
  if (e.key === "Enter") { e.preventDefault(); const r = startRows()[0]; if (r) r.click(); }
  if (e.key === "Escape") { $("sfind").value = ""; fillStart(); $("slist").focus(); }
});
document.querySelectorAll("#start .chip").forEach((c) => c.onclick = () => {
  startFilter = c.dataset.f;
  document.querySelectorAll("#start .chip").forEach((x) => x.classList.toggle("on", x === c));
  startSel = 0;
  fillStart();
});
$("sopen").onclick = chooseFile;
$("sclear").onclick = async () => { await Store.clearUnpinned(); fillStart(); };
function setStartScale(v) { startScale = Math.max(0.8, Math.min(1.5, Math.round(v * 10) / 10)); prefs.set("startScale", startScale); $("start").style.setProperty("--s", startScale); }
$("ssmall").onclick = () => setStartScale(startScale - 0.1);
$("sbig").onclick = () => setStartScale(startScale + 0.1);
$("sdark").checked = prefs.get("startDarker", false);
$("start").classList.toggle("darker", $("sdark").checked);
$("sdark").onchange = () => { prefs.set("startDarker", $("sdark").checked); $("start").classList.toggle("darker", $("sdark").checked); };
$("start").addEventListener("dblclick", (e) => { if (!e.target.closest(".srow, button, input, label")) chooseFile(); });
$("ver").textContent = "VERSION " + VERSION;
$("today").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
setStartScale(startScale);

// ------------------------------------------------------------------ laying out and drawing the pages
function cssScale() { return zoom * PX; }
function fitZoom(kind) {
  const v = $("view");
  const w = v.clientWidth - 2 * GAP, h = v.clientHeight - 2 * GAP;
  const widest = Math.max(...doc.pages.map((p) => p.w)), tall = doc.pages[current] || doc.pages[0];
  if (kind === "width") return Math.max(0.1, w / (widest * PX));
  return Math.max(0.1, Math.min(w / (tall.w * PX), h / (tall.h * PX)));
}
function relayout(top) {
  if (!doc.open) return;
  const v = $("view");
  // the place being read kept where it is
  if (current >= doc.pages.length) current = Math.max(0, doc.pages.length - 1);
  const anchor = layout[current] && !top ? { page: current, frac: (v.scrollTop - layout[current].y) / layout[current].h } : null;
  if (fit) zoom = fitZoom(fit);
  const sc = cssScale();
  const widest = Math.max(...doc.pages.map((p) => p.w)) * sc;
  const width = Math.max(widest + 2 * GAP, v.clientWidth);
  let y = GAP;
  layout = doc.pages.map((p) => {
    const w = p.w * sc, h = p.h * sc;
    const r = { x: (width - w) / 2, y, w, h };
    y += h + GAP;
    return r;
  });
  const pages = $("pages");
  pages.style.width = width + "px";
  pages.style.height = y + "px";
  if (pages.children.length !== doc.pages.length) {
    pages.innerHTML = "";
    doc.pages.forEach((_, k) => {
      const d = el("div", "page");
      d.dataset.page = k;
      const m = el("div", "marks");
      d.append(m);
      pages.append(d);
    });
  }
  [...pages.children].forEach((d, k) => {
    const r = layout[k];
    Object.assign(d.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
  });
  if (anchor && layout[anchor.page]) v.scrollTop = layout[anchor.page].y + anchor.frac * layout[anchor.page].h;
  else if (top) v.scrollTop = 0;
  showZoom();
  drawMarks();
  drawVisible();
}
let drawing = false, drawAgain = false;
async function drawVisible() {
  if (!doc.open) return;
  if (drawing) { drawAgain = true; return; }
  drawing = true;
  const v = $("view");
  const top = v.scrollTop - 600, bottom = v.scrollTop + v.clientHeight + 600;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const want = Math.min(cssScale() * dpr, 6);
  const order = [];
  layout.forEach((r, k) => { if (r.y + r.h > top && r.y < bottom) order.push(k); });
  // the page in the middle first
  const mid = v.scrollTop + v.clientHeight / 2;
  order.sort((a, b) => Math.abs(layout[a].y + layout[a].h / 2 - mid) - Math.abs(layout[b].y + layout[b].h / 2 - mid));
  updateCurrent();
  for (const k of order) annotsOn(k).catch(() => {});
  for (const k of order) {
    const have = rendered.get(k);
    if (have && Math.abs(have.scale - want) < 0.01) continue;
    try {
      const r = await call("render", { n: k, scale: Math.min(want, 6000 / Math.max(doc.pages[k].w, doc.pages[k].h)) });
      if (!doc.open) break;
      const c = document.createElement("canvas");
      c.width = r.w; c.height = r.h;
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
      const d = $("pages").children[k];
      if (!d) continue;
      if (have && have.canvas.parentNode) have.canvas.remove();
      d.insertBefore(c, d.firstChild);
      rendered.set(k, { scale: want, canvas: c });
    } catch (e) { status(e.message); }
  }
  // pages far away let go (their memory back)
  for (const [k, r] of rendered) if (!order.includes(k) && Math.abs(k - current) > 6) { r.canvas.remove(); rendered.delete(k); }
  drawing = false;
  if (drawAgain) { drawAgain = false; drawVisible(); }
}
function updateCurrent() {
  const v = $("view");
  const mid = v.scrollTop + v.clientHeight / 3;
  let c = 0;
  layout.forEach((r, k) => { if (r.y <= mid) c = k; });
  if (c !== current) { current = c; markThumb(); }
  $("pageof").textContent = doc.open ? `Page ${current + 1} of ${doc.pages.length}` : "";
  const pb = document.querySelector(".pagebox");
  if (pb && document.activeElement !== pb) pb.value = current + 1;
}
function goToPage(k, box) {
  if (!layout[k]) return;
  const v = $("view");
  v.scrollTop = layout[k].y - GAP + (box ? Math.max(0, box[1] * cssScale() - v.clientHeight / 3) : 0);
  current = k;
  drawVisible();
}
function setZoom(z, keepAt) {
  const v = $("view");
  const old = cssScale();
  const at = keepAt || { x: v.clientWidth / 2, y: v.clientHeight / 2 };
  const ax = v.scrollLeft + at.x, ay = v.scrollTop + at.y;
  fit = "";
  zoom = Math.max(0.1, Math.min(8, z));
  prefs.set("zoom", zoom); prefs.set("fit", fit);
  relayout(false);
  const k = cssScale() / old;
  v.scrollLeft = ax * k - at.x;
  v.scrollTop = ay * k - at.y;
  drawVisible();
}
function setFit(kind) { fit = kind; prefs.set("fit", fit); relayout(false); }
function showZoom() { const z = document.querySelector(".zoombox"); if (z && document.activeElement !== z) z.value = fit === "width" ? "Fit Width" : fit === "page" ? "Fit Page" : Math.round(zoom * 100) + "%"; }
$("view").addEventListener("scroll", () => { drawVisible(); });
window.addEventListener("resize", () => { if (doc.open) relayout(false); });

// Ctrl+wheel (and a touchpad's pinch) zooms; two fingers pinch on a tablet
$("view").addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const r = $("view").getBoundingClientRect();
  setZoom(zoom * Math.exp(-e.deltaY / 300), { x: e.clientX - r.left, y: e.clientY - r.top });
}, { passive: false });
const touches = new Map();
let pinch = null;
$("view").addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch") return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    const [a, b] = [...touches.values()];
    const r = $("view").getBoundingClientRect();
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom, at: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top } };
  }
});
$("view").addEventListener("pointermove", (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size === 2) {
    const [a, b] = [...touches.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const z = pinch.z * d / pinch.d;
    if (Math.abs(z - zoom) / zoom > 0.04) setZoom(z, pinch.at);
  }
});
const lift = (e) => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
$("view").addEventListener("pointerup", lift);
$("view").addEventListener("pointercancel", lift);

// ------------------------------------------------------------------ the side panel: page pictures, bookmarks
let thumbObs = null;
function buildThumbs() {
  const t = $("thumbs");
  const keep = t.scrollTop;                      // (made again, as after Undo: it stays scrolled where it was)
  t.innerHTML = "";
  if (thumbObs) thumbObs.disconnect();
  const W = Math.max(60, $("side").clientWidth - 40);
  thumbObs = new IntersectionObserver((ents) => ents.forEach(async (en) => {
    if (!en.isIntersecting || en.target.dataset.done) return;
    en.target.dataset.done = 1;
    const k = +en.target.dataset.page;
    const p = doc.pages[k];
    if (!p) return;                         // (a page there no more: the panel's being made again)
    const sc = (W / p.w) * Math.min(window.devicePixelRatio || 1, 2);
    try {
      const r = await call("render", { n: k, scale: sc });
      const c = document.createElement("canvas");
      c.width = r.w; c.height = r.h;
      c.style.width = W + "px"; c.style.height = (W * p.h / p.w) + "px";
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
      const ph = en.target.querySelector(".ph");
      if (ph) ph.replaceWith(c);
    } catch (e) { /* (closed meanwhile) */ }
  }), { root: t, rootMargin: "300px" });
  doc.pages.forEach((p, k) => {
    const d = el("div", "th" + (k === current ? " on" : ""));
    d.dataset.page = k;
    const ph = el("div", "ph");
    ph.style.width = W + "px"; ph.style.height = (W * p.h / p.w) + "px";
    d.append(ph, el("span", null, String(k + 1)));
    if (thumbSel.has(k)) d.classList.add("sel");
    t.append(d);
    thumbObs.observe(d);
  });
  t.scrollTop = keep;
}
function markThumb() {
  document.querySelectorAll("#thumbs .th").forEach((d) => d.classList.toggle("on", +d.dataset.page === current));
  const on = document.querySelector("#thumbs .th.on");
  if (on && !$("side").classList.contains("closed")) on.scrollIntoView({ block: "nearest" });
}
function buildOutline() {
  const o = $("outline");
  o.innerHTML = "";
  const add = (items, depth) => items.forEach((it) => {
    const d = el("div", "ol", it.title || "(untitled)");
    d.style.paddingLeft = 8 + depth * 14 + "px";
    if (it.page >= 0) d.onclick = () => goToPage(it.page);
    o.append(d);
    add(it.kids || [], depth + 1);
  });
  add(doc.outline, 0);
  if (!doc.outline.length) o.append(el("div", "ol", "No bookmarks in this PDF."));
}
document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $("thumbs").hidden = b.dataset.tab !== "thumbs";
  $("outline").hidden = b.dataset.tab !== "outline";
});
function toggleSide(on) {
  const s = $("side");
  s.classList.toggle("closed", on === undefined ? !s.classList.contains("closed") : !on);
  prefs.set("side", !s.classList.contains("closed"));
  if (doc.open) relayout(false);
}
if (!prefs.get("side", window.innerWidth > 800)) $("side").classList.add("closed");
$("side").style.width = prefs.get("sideWidth", 190) + "px";
{ // the panel made wider or narrower by its edge
  const g = $("sidegrip");
  let start = null;
  g.addEventListener("pointerdown", (e) => { start = { x: e.clientX, w: $("side").clientWidth }; g.setPointerCapture(e.pointerId); });
  g.addEventListener("pointermove", (e) => { if (start) $("side").style.width = Math.max(120, Math.min(420, start.w + e.clientX - start.x)) + "px"; });
  g.addEventListener("pointerup", () => { if (!start) return; start = null; prefs.set("sideWidth", $("side").clientWidth); if (doc.open) { buildThumbs(); relayout(false); } });
}

// ------------------------------------------------------------------ choosing text, finding
function pagePoint(e) {
  const d = e.target.closest(".page");
  if (!d) return null;
  const r = d.getBoundingClientRect();
  const k = +d.dataset.page;
  const sc = cssScale();
  return { page: k, x: (e.clientX - r.left) / sc + doc.pages[k].x, y: (e.clientY - r.top) / sc + doc.pages[k].y };
}
// what a finger can pick up and move (not words' marks, which belong to their words)
const PICKUP = { Square: 1, Circle: 1, Line: 1, Ink: 1, FreeText: 1, Text: 1, Stamp: 1, Polygon: 1, PolyLine: 1, FileAttachment: 1 };
// a finger on an object (or a handle of the chosen one): the page mustn't scroll away under it
$("view").addEventListener("touchstart", (e) => {
  if (e.touches.length !== 1 || !doc.open) return;
  const t = e.touches[0];
  lastPointer = "touch";
  const target = document.elementFromPoint(t.clientX, t.clientY);
  const pgEl = target && target.closest && target.closest(".page");
  if (handleAt(t.clientX, t.clientY)) { e.preventDefault(); return; }
  if (!pgEl || tool !== "select") return;
  const r = pgEl.getBoundingClientRect(), k = +pgEl.dataset.page, sc = cssScale();
  const p = { page: k, x: (t.clientX - r.left) / sc + doc.pages[k].x, y: (t.clientY - r.top) / sc + doc.pages[k].y };
  if (annotAt(p)) e.preventDefault();
}, { passive: false });
$("view").addEventListener("touchmove", (e) => {
  if (dragging && (dragging.move || dragging.handle || dragging.shape || dragging.text)) e.preventDefault();
}, { passive: false });
// the marks over the pages: chosen words, words found, the chosen comment or mark (its handles), what's being drawn
function drawMarks() {
  queueMicrotask(selUi);
  const sc = cssScale();
  document.querySelectorAll(".page .marks").forEach((m) => { m.innerHTML = ""; });
  const marksOf = (page) => { const d = $("pages").children[page]; return d ? d.querySelector(".marks") : null; };
  const put = (page, box, cls) => {
    const m = marksOf(page);
    if (!m) return null;
    const p = doc.pages[page];
    const b = el("div", cls);
    Object.assign(b.style, { left: (box[0] - p.x) * sc + "px", top: (box[1] - p.y) * sc + "px", width: (box[2] - box[0]) * sc + "px", height: (box[3] - box[1]) * sc + "px" });
    m.append(b);
    return b;
  };
  if (textSel) textSel.boxes.forEach((b) => put(textSel.page, b, "mk-sel"));
  hits.forEach((h, k) => put(h.page, h.box, "mk-hit" + (k === hitAt ? " cur" : "")));
  const svgOn = (page) => {
    const m = marksOf(page);
    if (!m) return null;
    let g = m.querySelector("svg");
    if (!g) { g = document.createElementNS("http://www.w3.org/2000/svg", "svg"); g.setAttribute("class", "mk-svg"); m.append(g); }
    return g;
  };
  const P = (page, x, y) => [(x - doc.pages[page].x) * sc, (y - doc.pages[page].y) * sc];
  const svgEl = (g, tag, attrs) => { const e2 = document.createElementNS("http://www.w3.org/2000/svg", tag); Object.entries(attrs).forEach(([k, v]) => e2.setAttribute(k, v)); g.append(e2); return e2; };
  if (chosen) {
    let r = chosen.rect;
    if (dragging && dragging.move) { const dx = dragging.last.x - dragging.start.x, dy = dragging.last.y - dragging.start.y; r = [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]; }
    if (dragging && dragging.handle) r = handleRect(dragging);
    const g = svgOn(chosen.page);
    if (g) {
      const [x0, y0] = P(chosen.page, r[0], r[1]), [x1, y1] = P(chosen.page, r[2], r[3]);
      svgEl(g, "rect", { x: x0 - 3, y: y0 - 3, width: x1 - x0 + 6, height: y1 - y0 + 6, class: "mk-chosen" });
      const hz = lastPointer === "touch" ? 9 : 5;      // (a finger's: bigger, round)
      handlesOf(chosen, r).forEach(([hx, hy]) => { const [vx, vy] = P(chosen.page, hx, hy); svgEl(g, "rect", { x: vx - hz, y: vy - hz, width: 2 * hz, height: 2 * hz, rx: lastPointer === "touch" ? hz : 0, class: "mk-handle" }); });
    }
  }
  if (dragging && dragging.shape) {
    const d = dragging, g = svgOn(d.page);
    const col = cssColor(props.color), w = Math.max(1, props.width * sc);
    if (g) {
      const [ax, ay] = P(d.page, d.a.x, d.a.y), [bx, by] = P(d.page, d.b.x, d.b.y);
      if (d.shape === "pen") svgEl(g, "polyline", { points: d.pts.map(([x, y]) => P(d.page, x, y).join(",")).join(" "), fill: "none", stroke: col, "stroke-width": w, "stroke-linecap": "round", "stroke-linejoin": "round" });
      else if (d.shape === "line" || d.shape === "arrow") svgEl(g, "line", { x1: ax, y1: ay, x2: bx, y2: by, stroke: col, "stroke-width": w, "stroke-linecap": "round" });
      else if (d.shape === "ellipse") svgEl(g, "ellipse", { cx: (ax + bx) / 2, cy: (ay + by) / 2, rx: Math.abs(bx - ax) / 2, ry: Math.abs(by - ay) / 2, fill: props.fill ? cssColor(props.fill, 0.4) : "none", stroke: col, "stroke-width": w });
      else svgEl(g, "rect", { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay), fill: props.fill && d.shape === "rect" ? cssColor(props.fill, 0.4) : "none", stroke: d.shape === "textbox" ? "#2563eb" : col, "stroke-width": d.shape === "textbox" ? 1.5 : w, "stroke-dasharray": d.shape === "textbox" ? "5 3" : "" });
    }
  }
}

// ---- comments and markup: each page's, read from the PDF
const annots = new Map();          // page -> its comments and marks
let chosen = null;                 // the chosen one
async function annotsOn(n) { if (!annots.has(n)) annots.set(n, await call("annots", { n })); return annots.get(n); }
function annotAt(p) {
  const list = annots.get(p.page) || [];
  let best = null, area = 1e18;
  const tol = 4 / cssScale();
  for (const a of list) {
    if (a.type === "Link" || a.type === "Widget" || a.type === "Popup") continue;
    const r = a.rect;
    if (p.x < r[0] - tol || p.x > r[2] + tol || p.y < r[1] - tol || p.y > r[3] + tol) continue;
    const ar = Math.max(1, r[2] - r[0]) * Math.max(1, r[3] - r[1]);
    if (ar <= area) { area = ar; best = a; }
  }
  return best;
}
function choose(a) {
  chosen = a;
  if (a) { textSel = null; showProps(a); status(KIND[a.type] ? KIND[a.type] + " chosen: drag to move it, its corners to size it, Delete removes it, double-click (or Shift+click) for its comment." : "Chosen."); }
  else showProps(null);
  drawMarks();
}
const KIND = { Text: "Note", FreeText: "Text box", Highlight: "Highlight", Underline: "Underline", StrikeOut: "Strike-out", Squiggly: "Squiggle", Line: "Line", Square: "Rectangle", Circle: "Ellipse", Ink: "Pen drawing", Polygon: "Area", PolyLine: "Lines", Stamp: "Stamp", FileAttachment: "Attachment" };
function handlesOf(a, r) {
  if (a.type === "Line" && a.line && !(dragging && (dragging.move || dragging.handle))) return a.line;
  if (["Square", "Circle", "FreeText", "Ink", "Stamp"].includes(a.type)) return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
  return [];
}
function handleAt(cx, cy) {
  if (!chosen) return null;
  const d = $("pages").children[chosen.page];
  if (!d) return null;
  const box = d.getBoundingClientRect(), sc = cssScale(), pg = doc.pages[chosen.page];
  const hs = handlesOf(chosen, chosen.rect);
  for (let k = 0; k < hs.length; k++) {
    const vx = box.left + (hs[k][0] - pg.x) * sc, vy = box.top + (hs[k][1] - pg.y) * sc;
    if (Math.hypot(vx - cx, vy - cy) < (lastPointer === "touch" ? 28 : 12)) return { k, line: chosen.type === "Line" };
  }
  return null;
}
function handleRect(d) {
  const r = chosen.rect.slice();
  if (d.handle.line) {
    const ends = chosen.line.map((q) => q.slice());
    ends[d.handle.k] = [d.p.x, d.p.y];
    return [Math.min(ends[0][0], ends[1][0]), Math.min(ends[0][1], ends[1][1]), Math.max(ends[0][0], ends[1][0]), Math.max(ends[0][1], ends[1][1])];
  }
  const k = d.handle.k;   // the corner across from the one taken stays put
  const fixed = [[r[2], r[3]], [r[0], r[3]], [r[0], r[1]], [r[2], r[1]]][k];
  return [Math.min(fixed[0], d.p.x), Math.min(fixed[1], d.p.y), Math.max(fixed[0], d.p.x), Math.max(fixed[1], d.p.y)];
}
async function finishHandle(d) {
  if (!d.p || !chosen) { drawMarks(); return; }
  let r;
  if (d.handle.line) { const ends = chosen.line.map((q) => q.slice()); ends[d.handle.k] = [d.p.x, d.p.y]; r = await call("setLineEnds", { n: chosen.page, i: chosen.i, a: ends[0], b: ends[1] }); }
  else r = await call("resize", { n: chosen.page, i: chosen.i, rect: handleRect(d) });
  await changed(chosen.page, r);
}
// after a change on a page: drawn again, its marks read again, the one changed chosen
async function changed(n, keep) {
  annots.delete(n);
  rendered.delete(n);
  const pg = $("pages").children[n];
  if (pg) pg.querySelectorAll("canvas").forEach((c) => c.remove());
  doc.modified = true;
  await annotsOn(n);
  chosen = keep && keep.i != null ? (annots.get(n) || [])[keep.i] || null : null;
  if (chosen) showProps(chosen);
  drawMarks();
  drawVisible();
  refreshThumb(n);
  updateUndo();
}
async function markText(kind) {
  if (!textSel || !textSel.boxes.length) return;
  const quads = textSel.boxes.map((b) => [b[0], b[1], b[2], b[1], b[0], b[3], b[2], b[3]]);
  const color = kind === "Highlight" ? (props.highlight || [1, 0.85, 0.1]) : props.color;
  const r = await call("add", { n: textSel.page, kind, quads, color, author: author() });
  const page = textSel.page;
  textSel = null;
  await changed(page, r);
  status(KIND[kind] + " made. Shift+click it (or double-click it) to comment on it.");
  return r;
}
async function placeNote(p) {
  const r = await call("add", { n: p.page, kind: "Text", a: [p.x - 10, p.y - 10], color: [1, 0.78, 0], author: author(), icon: "Comment" });
  await changed(p.page, r);
  openComment(chosen || r);
}
async function finishShape(d) {
  const sc = cssScale();
  const a = d.a, b = d.b;
  const small = Math.hypot(b.x - a.x, b.y - a.y) * sc < 4;
  const rect = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  let r = null;
  if (d.shape === "pen") {
    if (d.pts.length < 2) { drawMarks(); return; }
    r = await call("add", { n: d.page, kind: "Ink", strokes: [d.pts], color: props.color, width: props.width, author: author(), opacity: props.opacity });
  } else if (d.shape === "line" || d.shape === "arrow") {
    if (small) { drawMarks(); return; }
    r = await call("add", { n: d.page, kind: "Line", a: [a.x, a.y], b: [b.x, b.y], color: props.color, width: props.width, arrow: d.shape === "arrow", author: author(), opacity: props.opacity });
  } else if (d.shape === "textbox") {
    const box = small ? [a.x, a.y, a.x + 200, a.y + 40] : rect;
    const words = await ask({ title: "Text box", text: "Its words:", input: "text", ok: "Make It" });
    if (!words) { drawMarks(); return; }
    r = await call("add", { n: d.page, kind: "FreeText", rect: box, contents: words, size: props.size, color: props.color, author: author() });
  } else {
    if (small) { drawMarks(); return; }
    r = await call("add", { n: d.page, kind: SHAPE_TOOLS[d.shape], rect, color: props.color, fill: props.fill || undefined, width: props.width, author: author(), opacity: props.opacity });
  }
  await changed(d.page, r);
}
async function editBoxWords(a) {
  const w = await ask({ title: "The text box's words", input: "text", value: a.contents, ok: "Keep" });
  if (w == null || w === a.contents) return;
  const r = await call("style", { n: a.page, i: a.i, contents: w });
  await changed(a.page, r);
}
async function deleteChosen() {
  if (!chosen) return;
  const n = chosen.page;
  await call("remove", { n, i: chosen.i });
  chosen = null;
  await changed(n, null);
  status("Deleted. (Ctrl+Z brings it back.)");
}
async function undo(redo) {
  const r = await call(redo ? "redo" : "undo");
  if (!r.ok) { status(redo ? "Nothing to redo." : "Nothing to undo."); return; }
  doc.pages = r.pages;
  annots.clear();
  rendered.clear();
  document.querySelectorAll(".page canvas").forEach((c) => c.remove());
  chosen = null;
  doc.modified = true;
  relayout(false);
  buildThumbs();
  for (let k = 0; k < doc.pages.length; k++) annotsOn(k);
  updateUndo();
  if (ORG.open) { ORG.sel = new Set(orgChosen()); orgBuild(); }
  status(redo ? "Redone." : "Undone.");
}
async function updateUndo() {
  const r = await call("canUndo").catch(() => ({}));
  document.querySelectorAll(".tb[data-act=undo]").forEach((b) => { b.disabled = !r.undo; });
  document.querySelectorAll(".tb[data-act=redo]").forEach((b) => { b.disabled = !r.redo; });
}
function refreshThumb(n) {
  const t = document.querySelector(`#thumbs .th[data-page="${n}"]`);
  if (!t) return;
  const c = t.querySelector("canvas");
  if (c) { const ph = el("div", "ph"); ph.style.width = c.style.width; ph.style.height = c.style.height; c.replaceWith(ph); }
  delete t.dataset.done;
  if (thumbObs) { thumbObs.unobserve(t); thumbObs.observe(t); }
}

// ---- the properties: colour, thickness, text size, see-through (of the chosen one, or for new ones)
const props = { color: prefs.get("color", [0.86, 0.15, 0.15]), fill: null, width: prefs.get("width", 2), size: prefs.get("size", 12), opacity: 1, highlight: [1, 0.85, 0.1] };
const cssColor = (c, a = 1) => c && c.length >= 3 ? `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})` : "transparent";
const hexOf = (c) => "#" + (c && c.length >= 3 ? c.slice(0, 3) : [0, 0, 0]).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
function showProps(a) {
  const strip = document.querySelector(".props");
  if (!strip) return;
  const src = a || null;
  strip.querySelector(".pcolor").value = hexOf(src ? (src.type === "FreeText" ? src.textColor : src.color) : props.color);
  strip.querySelector(".pwidth").value = src && src.width != null ? src.width : props.width;
  strip.querySelector(".psize").value = src && src.fontSize ? src.fontSize : props.size;
  strip.querySelector(".pop").value = Math.round((src ? src.opacity : props.opacity) * 100);
  strip.querySelector(".pfill").checked = !!(src ? src.fill && src.fill.length : props.fill);
  strip.querySelector(".pdel").disabled = !src;
}
async function applyProps() {
  const strip = document.querySelector(".props");
  const color = fromHex(strip.querySelector(".pcolor").value);
  const width = parseFloat(strip.querySelector(".pwidth").value) || 1;
  const size = parseFloat(strip.querySelector(".psize").value) || 12;
  const opacity = Math.max(0.1, Math.min(1, (parseFloat(strip.querySelector(".pop").value) || 100) / 100));
  const fill = strip.querySelector(".pfill").checked ? color.map((v) => 1 - (1 - v) * 0.35) : null;
  if (chosen) {
    const isText = ["Highlight", "Underline", "StrikeOut"].includes(chosen.type);
    const r = await call("style", { n: chosen.page, i: chosen.i, color, width: isText ? undefined : width, opacity, size, fill: chosen.type === "Square" || chosen.type === "Circle" || chosen.type === "FreeText" ? fill : undefined });
    await changed(chosen.page, r);
  } else {
    Object.assign(props, { color, width, size, opacity, fill });
    prefs.set("color", color); prefs.set("width", width); prefs.set("size", size);
    if (tool === "highlight") props.highlight = color;
    status("For the next ones: this colour, thickness and size.");
  }
}

// ---- comments: a box with B, I, U, bullets and numbering (Shift+click, Ctrl+Alt+M, right-click, double-click)
let commentBox = null;
const author = () => prefs.get("author", "") || "Me";
async function commentAt(p) {
  await annotsOn(p.page);
  const a = annotAt(p);
  if (a) { openComment(a); return; }
  const w = await call("word", { n: p.page, p: [p.x, p.y] });
  if (w && w.text && w.text.trim()) {      // words on the page: a highlight on the word, and its comment
    textSel = { page: p.page, a: w.a, b: w.b, boxes: w.boxes, text: w.text };
    const r = await markText("Highlight");
    if (r) openComment(chosen || r);
    return;
  }
  openCommentOn(p.page, [p.x - 2, p.y - 2, p.x + 2, p.y + 2], "");
}
async function commentHere() {
  if (chosen) { openComment(chosen); return; }
  if (textSel && textSel.text) { const r = await markText("Highlight"); if (r) openComment(chosen || r); return; }
  status("Choose something (or words), then Ctrl+Alt+M; or Shift+click anything to comment on it.");
}
// the name on comments: asked once (a tablet has no login name to go by), kept; Comment ▸ Your Name on Comments changes it
async function nameOnce() {
  if (prefs.get("author", "")) return;
  const n = await ask({ title: "Your name on comments", text: "The name put on your comments (Comment \u25b8 Your Name on Comments changes it):", input: "text", value: "", ok: "Keep", cancel: "Not Now" });
  prefs.set("author", n && n.trim() ? n.trim() : "Me");
}
async function openComment(a) {
  closeComment(true);
  await nameOnce();
  let quote = a.quote || "";
  if (!quote && ["Highlight", "Underline", "StrikeOut", "Squiggly"].includes(a.type)) quote = await call("wordsUnder", { n: a.page, i: a.i });
  if (!quote && a.type === "FreeText") quote = a.contents;
  // (the name over a comment is its writer's; a mark with no comment yet: the one about to write it)
  const hasComment = !!(a.html || (a.type !== "FreeText" && (a.contents || "").trim()));
  buildComment({ page: a.page, near: a.rect, quote, html: a.html || "", plain: a.type === "FreeText" ? "" : a.contents, who: hasComment ? a.author || author() : author(), when: a.modified, annot: a, title: (KIND[a.type] || "Comment") + " \u00b7 page " + (a.page + 1) });
}
async function openCommentOn(page, on, quote) {
  closeComment(true);
  await nameOnce();
  buildComment({ page, near: on, quote, html: "", plain: "", who: author(), when: 0, annot: null, on, title: "Comment \u00b7 page " + (page + 1) });
}
function buildComment(c) {
  $("tip").hidden = true;
  const box = el("div", "cbox");
  box.append(el("div", "ctitle", c.title));
  if (c.quote && c.quote.trim()) {
    const q = el("div", "cquote");
    q.append(el("span", "con", "On: "), el("i", null, "\u201c" + (c.quote.length > 220 ? c.quote.slice(0, 218) + "\u2026" : c.quote) + "\u201d"));
    box.append(q, el("hr", "crule"));
  }
  box.append(el("div", "cby", "Comment \u2014 " + c.who));
  const bar = el("div", "cbar");
  const ed = el("div", "cedit");
  ed.contentEditable = "true";
  if (c.html) ed.innerHTML = cleanHtml(c.html);
  else ed.innerText = c.plain || "";
  const cmd = (name) => { ed.focus(); document.execCommand(name, false, null); states(); };
  const btn = (label, title, run, cls) => { const b = el("button", "cb" + (cls ? " " + cls : ""), label); b.title = title; b.onmousedown = (e) => e.preventDefault(); b.onclick = run; bar.append(b); return b; };
  const bB = btn("B", "Bold (Ctrl+B)", () => cmd("bold"), "b");
  const bI = btn("I", "Italic (Ctrl+I)", () => cmd("italic"), "i");
  const bU = btn("U", "Underline (Ctrl+U)", () => cmd("underline"), "u");
  bar.append(el("span", "csp"));
  const bL = btn("\u2022 \u2261", "Bullets", () => cmd("insertUnorderedList"));
  const bN = btn("1. \u2261", "Numbering", () => cmd("insertOrderedList"));
  btn("\u21e4", "Less indent (Shift+Tab)", () => cmd("outdent"));
  btn("\u21e5", "More indent (Tab)", () => cmd("indent"));
  const states = () => {
    bB.classList.toggle("on", document.queryCommandState("bold"));
    bI.classList.toggle("on", document.queryCommandState("italic"));
    bU.classList.toggle("on", document.queryCommandState("underline"));
    bL.classList.toggle("on", document.queryCommandState("insertUnorderedList"));
    bN.classList.toggle("on", document.queryCommandState("insertOrderedList"));
  };
  ed.addEventListener("keyup", states);
  ed.addEventListener("mouseup", states);
  ed.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); closeComment(false); }
    else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeComment(true); }
    else if (e.key === "Tab") { e.preventDefault(); cmd(e.shiftKey ? "outdent" : "indent"); }
  });
  box.append(bar, ed);
  const foot = el("div", "cfoot");
  foot.append(el("span", "cwho", c.when ? new Date(c.when).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : ""));
  const del = el("button", "cbtn", c.annot ? "Delete" : "Cancel");
  del.onclick = () => { if (!c.annot) { closeComment(false); return; } ed.innerHTML = ""; closeComment(true); };
  const keep = el("button", "cbtn go", "Keep");
  keep.title = "Keep it (Ctrl+Enter, or a click elsewhere)";
  keep.onclick = () => closeComment(true);
  foot.append(del, keep);
  box.append(foot);
  document.body.append(box);
  // beside what it's on: to its right if there's room, otherwise to its left
  const pg = $("pages").children[c.page].getBoundingClientRect(), sc = cssScale(), P = doc.pages[c.page];
  const nr = { l: pg.left + (c.near[0] - P.x) * sc, t: pg.top + (c.near[1] - P.y) * sc, r: pg.left + (c.near[2] - P.x) * sc };
  const bw = box.offsetWidth * uiz(), bh = box.offsetHeight * uiz();
  let x = nr.r + 14;
  if (x + bw > window.innerWidth - 6) x = nr.l - bw - 14;
  x = Math.max(6, Math.min(x, window.innerWidth - bw - 6));
  const y = Math.max(6, Math.min(nr.t - 10, window.innerHeight - bh - 6));
  put(box, x, y);
  commentBox = { box, ed, c, y };
  ed.focus();
  fitComment();
  const range = document.createRange(); range.selectNodeContents(ed); range.collapse(false);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  status("Comment: B, I, U, bullets and numbering (Tab and Shift+Tab for the level). Ctrl+Enter or a click elsewhere keeps it; Esc leaves it.");
}
// the on-screen keyboard takes the bottom of the screen: the comment box kept above it, its writing space smaller if need be
function fitComment() {
  if (!commentBox) return;
  const { box, ed } = commentBox;
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const top = window.visualViewport ? window.visualViewport.offsetTop : 0;
  ed.style.maxHeight = "";
  const z = uiz();
  let bh = box.offsetHeight * z;
  if (bh > vh - 12) { ed.style.maxHeight = Math.max(48, ed.offsetHeight - (bh - (vh - 12)) / z) + "px"; bh = box.offsetHeight * z; }
  const y = Math.max(top + 6, Math.min(commentBox.y, top + vh - bh - 6));
  put(box, null, y);
}
window.addEventListener("resize", fitComment);
if (window.visualViewport) window.visualViewport.addEventListener("resize", fitComment);
function cleanHtml(h) {
  // (Ross PDF for Debian keeps Qt's own HTML: only its body, its lists and its bold, italic, underlining kept)
  const t = document.createElement("template");
  t.innerHTML = h.replace(/^[\s\S]*<body[^>]*>/i, "").replace(/<\/body>[\s\S]*$/i, "");
  t.content.querySelectorAll("style, meta, title, head").forEach((x) => x.remove());
  t.content.querySelectorAll("span").forEach((sp) => {
    const st = sp.getAttribute("style") || "";
    let inner = sp.innerHTML;
    if (/font-weight:\s*(6|7|8|9|bold)/.test(st)) inner = "<b>" + inner + "</b>";
    if (/font-style:\s*italic/.test(st)) inner = "<i>" + inner + "</i>";
    if (/text-decoration:[^;]*underline/.test(st)) inner = "<u>" + inner + "</u>";
    sp.outerHTML = inner;
  });
  t.content.querySelectorAll("*").forEach((x) => { x.removeAttribute("style"); x.removeAttribute("class"); });
  return t.innerHTML.trim();
}
// the comment as plain text: "• " and "1. " for its lists (as other PDF readers show it)
function plainOf(node) {
  const lines = [];
  // a new line, unless the last is still empty (the browser's empty paragraphs, left by leaving a list, make no blank lines)
  const fresh = () => { if (!lines.length || lines[lines.length - 1].trim()) lines.push(""); };
  const walk = (n, depth, list) => {
    for (const ch of n.childNodes) {
      if (ch.nodeType === 3) { if (ch.textContent.trim() || lines.length) { if (!lines.length) lines.push(""); lines[lines.length - 1] += ch.textContent; } continue; }
      if (ch.nodeType !== 1) continue;
      const t = ch.tagName;
      if (t === "UL" || t === "OL") { walk(ch, depth + 1, { ordered: t === "OL", n: 0 }); continue; }
      if (t === "LI") {
        list.n++;
        const pad = "  ".repeat(Math.max(0, depth - 1));
        const mark = list.ordered ? (depth > 1 ? String.fromCharCode(96 + list.n) : list.n) + ". " : (depth > 1 ? "\u25e6 " : "\u2022 ");
        fresh();
        lines[lines.length - 1] = pad + mark;
        walk(ch, depth, list);
        continue;
      }
      if (t === "BR") { fresh(); continue; }
      if (t === "DIV" || t === "P") { fresh(); walk(ch, depth, list); continue; }
      walk(ch, depth, list);
    }
  };
  walk(node, 0, { ordered: false, n: 0 });
  return lines.map((l) => l.replace(/\u00a0/g, " ").replace(/\s+$/, "")).filter((l, k, a) => l.trim() || (k > 0 && k < a.length - 1)).join("\n").trim();
}
async function closeComment(keep) {
  if (!commentBox) return;
  const { box, ed, c } = commentBox;
  commentBox = null;
  const html = ed.innerText.trim() ? ed.innerHTML : "";
  const plain = html ? plainOf(ed) : "";
  box.remove();
  if (!keep) { status("Left as it was."); return; }
  if (c.annot) {
    const a = c.annot;
    if (a.type === "Text" && !plain && a.quote) { await call("remove", { n: a.page, i: a.i }); await changed(a.page, null); status("The comment taken away."); return; }
    if (plain === (a.type === "FreeText" ? "" : a.contents) && (html === "" ? !a.html : html === a.html)) { status("No change."); return; }
    const r = await call("setComment", { n: a.page, i: a.i, plain, html, author: author() });
    await changed(a.page, r);
    status(plain ? "Comment kept. Rest the pointer on it to read it; Comment > Export Comments lists them all." : "Comment taken off.");
  } else if (plain) {
    const r = await call("addComment", { n: c.page, on: c.on, plain, html, author: author(), quote: c.quote || "" });
    await changed(c.page, r);
    status("Comment kept, in a note beside it.");
  }
}
// resting the pointer on a comment: the words it's on, a rule, then the comment tagged with its writer's name
let tipAt = null;
function hoverAt(e) {
  if (!doc.open || e.pointerType === "touch") return;
  const p = pagePoint(e);
  const a = p ? annotAt(p) : null;
  const tip = $("tip");
  if (!a || !(a.contents || "").trim() || a.type === "FreeText") { tip.hidden = true; tipAt = null; return; }
  if (tipAt === a) { put(tip, Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth * uiz() - 6), Math.min(e.clientY + 16, window.innerHeight - tip.offsetHeight * uiz() - 6)); return; }
  tipAt = a;
  tip.innerHTML = "";
  const show = (quote) => {
    if (tipAt !== a) return;
    tip.innerHTML = "";
    if (quote) { const q = el("div", "cquote"); q.append(el("span", "con", "On: "), el("i", null, "\u201c" + quote.slice(0, 200) + "\u201d")); tip.append(q, el("hr", "crule")); }
    const by = el("div", "cby", "Comment" + (a.author ? " \u2014 " + a.author : ""));
    if (a.modified) by.append(el("span", "cwhen", " \u00b7 " + new Date(a.modified).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })));
    tip.append(by, el("div", "ctext", a.contents));
    tip.hidden = false;
    put(tip, Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth * uiz() - 6), Math.min(e.clientY + 16, window.innerHeight - tip.offsetHeight * uiz() - 6));
  };
  if (a.quote) show(a.quote);
  else if (["Highlight", "Underline", "StrikeOut"].includes(a.type)) call("wordsUnder", { n: a.page, i: a.i }).then(show);
  else show("");
}
$("view").addEventListener("pointerleave", () => { $("tip").hidden = true; tipAt = null; });

// ---- the right-click menu on the page (and a long press with Choose and Move)
$("view").addEventListener("contextmenu", async (e) => {
  // (a finger held still while drawing or marking: no menu; a press and hold with Choose Text: the menu)
  if (dragging && !dragging.touchWait) { e.preventDefault(); return; }
  if (e.pointerType === "touch" && tool === "text" && !e.__more) { e.preventDefault(); return; }   // (the words chosen, their bar shown)
  if (!doc.open) return;
  const p = pagePoint(e);
  if (!p) return;
  e.preventDefault();
  await annotsOn(p.page);
  const a = annotAt(p);
  const items = [];
  const im = a ? null : await imageAt(p);     // a picture there: saved or copied, as in the Debian version
  if (im) items.push({ label: "Save Picture\u2026", run: () => savePicture(im) }, { label: "Copy Picture", run: () => copyPicture(im) }, "-");
  if (a) {
    choose(a);
    items.push({ label: (a.contents ? "Its Comment\u2026" : "Comment\u2026"), key: "Shift+Click", run: () => openComment(a) });
    if (a.type === "FreeText") items.push({ label: "Change the Words\u2026", run: () => editBoxWords(a) });
    items.push("-", { label: "Delete It", key: "Del", run: deleteChosen });
  } else if (textSel && textSel.text) {
    items.push({ label: "Copy", key: "Ctrl+C", run: copyText }, "-",
      { label: "Highlight", run: () => markText("Highlight") }, { label: "Underline", run: () => markText("Underline") }, { label: "Strike Out", run: () => markText("StrikeOut") },
      "-", { label: "Comment on the Chosen Words\u2026", key: "Ctrl+Alt+M", run: async () => { const r = await markText("Highlight"); if (r) openComment(chosen || r); } });
  } else {
    items.push({ label: "Comment Here\u2026", key: "Shift+Click", run: () => commentAt(p) }, { label: "A Note Here", run: () => placeNote(p) });
  }
  // this page, turned (as in the Pages menu)
  const turn = (by) => () => { thumbSel.clear(); thumbSel.add(p.page); showThumbSel(); rotatePages(by); };
  items.push("-", { label: "Rotate This Page Left", key: "Ctrl+Shift+L", run: turn(-90) }, { label: "Rotate This Page Right", key: "Ctrl+Shift+R", run: turn(90) }, { label: "Rotate This Page 180\u00b0", run: turn(180) });
  popMenu(items, e.clientX, e.clientY);
});

// ---- pictures in the PDF: Save Picture, Copy Picture (right-click, or press and hold on a tablet), Save All Pictures
const pictures = new Map();          // page -> its pictures: where each is, its size
async function imageAt(p) {
  if (!pictures.has(p.page)) { try { pictures.set(p.page, await call("images", { n: p.page })); } catch (e) { pictures.set(p.page, []); } }
  let best = null, area = 1e18;
  for (const im of pictures.get(p.page)) {
    const b = im.bbox;
    if (p.x < b[0] || p.x > b[2] || p.y < b[1] || p.y > b[3] || im.w < 8 || im.h < 8) continue;
    const ar = (b[2] - b[0]) * (b[3] - b[1]);
    if (ar < area) { area = ar; best = { ...im, page: p.page }; }
  }
  return best;
}
const baseName = () => (doc.name || "document").replace(/\.pdf$/i, "");
async function savePicture(im) {
  const r = await call("imageData", { n: im.page, i: im.i });
  await saveOut(new Uint8Array(r.bytes), `${baseName()} - page ${im.page + 1} picture ${im.i + 1}.${r.ext}`, r.type);
  if (!android()) status(`The picture saved: ${r.w} \u00d7 ${r.h} pixels, as ${r.ext === "jpg" ? "JPEG" : "PNG"}.`);
}
async function copyPicture(im) {
  const r = await call("imageData", { n: im.page, i: im.i, png: true });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(r.bytes)], { type: "image/png" }) })]);
    status(`The picture copied (${r.w} \u00d7 ${r.h} pixels): paste it where you want it.`);
  } catch (e) {
    status("This " + (android() ? "tablet" : "browser") + " won't take a picture on its clipboard here: Save Picture keeps it as a file instead.");
  }
}
async function saveAllPictures() {
  status("Finding the pictures\u2026");
  const r = await call("allImages");
  const list = r.list;
  if (!list.length) { await ask({ title: "Save All Pictures", text: "There are no pictures in this PDF.", cancel: null }); status(""); return; }
  if (list.length === 1) {
    const one = list[0];
    await saveOut(new Uint8Array(one.bytes), `${baseName()} - page ${one.page + 1} picture ${one.k}.${one.ext}`, one.ext === "jpg" ? "image/jpeg" : "image/png");
    return;
  }
  // (several: one zip file of them, as Android's save picker saves one file at a time)
  const ok = await ask({ title: "Save All Pictures", text: `${list.length} pictures, saved together in one zip file (each named by its page).`, ok: "Save" });
  if (!ok) return;
  const files = list.map((x) => [`${baseName()} - page ${x.page + 1} picture ${x.k}.${x.ext}`, new Uint8Array(x.bytes)]);
  await saveOut(zip(files), `${baseName()} - pictures.zip`, "application/zip");
  if (!android()) status(`${list.length} pictures saved, in \u201c${baseName()} - pictures.zip\u201d.`);
}

// ---- comments exported, as in RW-Draft (and Ross PDF for Debian): Word or text
async function exportComments() {
  const list = await call("comments");
  if (!list.length) { await ask({ title: "Export Comments", text: "There are no comments in this PDF yet. (Shift+click anything to comment on it.)", cancel: null }); return; }
  const k = await ask({ title: "Export Comments", text: `${list.length} comment${list.length === 1 ? "" : "s"}, each with its page, the words it's on, and who wrote it and when.`, ok: "Word", third: "Text", cancel: "Cancel" });
  if (k == null) return;
  const base = doc.name.replace(/\.pdf$/i, "");
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const entries = list.map((r) => {
    let html = r.html ? cleanHtml(r.html) : "";
    const node = document.createElement("div");
    if (html) node.innerHTML = html; else node.innerText = r.type === "FreeText" ? "" : r.contents;
    return { r, node, plain: html ? plainOf(node) : (r.type === "FreeText" ? "" : r.contents) };
  });
  const head = (r) => ["Page " + (r.page + 1), r.quote && r.type === "Text" ? "Comment" : KIND[r.type] || "Comment", r.modified ? new Date(r.modified).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : ""].filter(Boolean).join(" \u00b7 ");
  const by = (r) => r.author ? "Comment \u2014 " + r.author : "Comment";
  if (k === 2) {
    const out = ["Comments: " + base, today, ""];
    for (const { r, plain } of entries) {
      out.push(head(r));
      const has = plain.trim() !== "";      // (a text box with no comment: only its words)
      if (r.quote) { out.push("  On: \u201c" + r.quote + "\u201d"); if (has) out.push("  " + "\u2500".repeat(40)); }
      if (has) { out.push("  " + by(r) + ":"); plain.split("\n").forEach((l) => out.push("  " + l)); }
      out.push("");
    }
    await saveOut(new TextEncoder().encode(out.join("\n")), base + " - comments.txt", "text/plain");
  } else {
    await saveOut(docx(entries, base, today, head, by), base + " - comments.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }
}
async function saveOut(bytes, name, type) {
  if (android()) { toAndroid(bytes, "", name, type); return; }
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      status("Saved: \u201c" + h.name + "\u201d.");
      return;
    } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  status("Saved as a download: \u201c" + name + "\u201d.");
}
// a Word document (its lists real Word lists): zipped by hand, as the Debian version does
function docx(entries, title, today, head, by) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const run = (t, b, i, u, extra = "") => `<w:r>${b || i || u || extra ? "<w:rPr>" + (b ? "<w:b/>" : "") + (i ? "<w:i/>" : "") + (u ? '<w:u w:val="single"/>' : "") + extra + "</w:rPr>" : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  const para = (runs, pPr = "") => `<w:p>${pPr ? "<w:pPr>" + pPr + "</w:pPr>" : ""}${runs}</w:p>`;
  let body = para(run("Comments: " + title), '<w:pStyle w:val="Heading1"/>') + para(run(today, false, true));
  let nums = "", nextNum = 3;
  const inl = (n, f = {}) => {   // the runs of a paragraph or list item, its bold, italic, underlining kept
    let out = "";
    for (const ch of n.childNodes) {
      if (ch.nodeType === 3) { if (ch.textContent) out += run(ch.textContent.replace(/\u00a0/g, " "), f.b, f.i, f.u); continue; }
      if (ch.nodeType !== 1) continue;
      const t = ch.tagName;
      if (t === "UL" || t === "OL") continue;
      if (t === "BR") { out += "<w:r><w:br/></w:r>"; continue; }
      out += inl(ch, { b: f.b || t === "B" || t === "STRONG", i: f.i || t === "I" || t === "EM", u: f.u || t === "U" });
    }
    return out;
  };
  const INLINE = ["B", "I", "U", "STRONG", "EM", "SPAN", "FONT", "A", "SUB", "SUP"];
  const blocks = (n, depth, listId) => {     // paragraphs and list items, each a Word paragraph (a list item: a real Word list item)
    let out = "", loose = "";
    const flush = () => { if (loose) { out += para(loose, '<w:ind w:left="240"/><w:spacing w:after="40"/>'); loose = ""; } };
    const list = (l) => {
      let id = 1;
      if (l.tagName === "OL") { id = nextNum++; nums += `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`; }
      for (const li of l.children) {
        if (li.tagName === "UL" || li.tagName === "OL") { out += blocksOf(li, depth + 1); continue; }
        if (li.tagName !== "LI") continue;
        out += para(inl(li), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${Math.min(2, depth)}"/><w:numId w:val="${id}"/></w:numPr><w:spacing w:after="20"/>`);
        for (const sub of li.children) if (sub.tagName === "UL" || sub.tagName === "OL") out += blocksOf(sub, depth + 1);
      }
    };
    const blocksOf = (l, d) => { const save = depth; depth = d; const before = out; out = ""; list(l); const mine = out; out = before; depth = save; return mine; };
    for (const ch of n.childNodes) {
      if (ch.nodeType === 3) { if (ch.textContent.trim()) loose += run(ch.textContent.replace(/\u00a0/g, " ")); continue; }
      if (ch.nodeType !== 1) continue;
      if (INLINE.includes(ch.tagName)) { loose += inl(wrap(ch)); continue; }
      if (ch.tagName === "BR") { flush(); continue; }
      flush();
      if (ch.tagName === "UL" || ch.tagName === "OL") { list(ch); continue; }
      out += blocks(ch, depth, listId);
    }
    flush();
    return out;
  };
  const wrap = (x) => { const d = document.createElement("div"); d.append(x.cloneNode(true)); return d; };
  for (const { r, node, plain } of entries) {
    body += para(run(head(r), true), '<w:keepNext/><w:spacing w:before="240" w:after="60"/>');
    if (r.quote) body += para(run("On: ", true) + run("\u201c" + r.quote + "\u201d", false, true),
      '<w:keepNext/><w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="C9A227"/><w:bottom w:val="single" w:sz="6" w:space="4" w:color="BFBFBF"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F6F1DC"/><w:ind w:left="240"/><w:spacing w:after="80"/>');
    if (!plain.trim()) continue;          // (a text box with no comment: only its words)
    body += para(run(by(r), true, false, false, '<w:color w:val="2563EB"/><w:sz w:val="20"/>'), '<w:keepNext/><w:ind w:left="240"/><w:spacing w:after="40"/>');
    body += r.html ? blocks(node, 0, 1) : plain.split("\n").map((l) => para(run(l), '<w:ind w:left="240"/><w:spacing w:after="40"/>')).join("");
  }
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const document_ = `${X}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const bul = ["\u2022", "\u25e6", "\u25aa"], fmt = ["decimal", "lowerLetter", "lowerRoman"];
  const lv0 = [0, 1, 2].map((k) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${bul[k]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + 360 * k}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
  const lv1 = [0, 1, 2].map((k) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${fmt[k]}"/><w:lvlText w:val="%${k + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + 360 * k}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
  const numbering = `${X}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lv0}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lv1}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>${nums}</w:numbering>`;
  const styles = `${X}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style></w:styles>`;
  const types = `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;
  const rels = `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const drels = `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`;
  return zip([["[Content_Types].xml", types], ["_rels/.rels", rels], ["word/document.xml", document_], ["word/_rels/document.xml.rels", drels], ["word/styles.xml", styles], ["word/numbering.xml", numbering]]);
}
function zip(files) {
  const enc = new TextEncoder();
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[i] = c >>> 0; }
  const crc = (d) => { let c = 0xffffffff; for (const b of d) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts = [], central = [];
  let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of files) {
    const n = enc.encode(name), d = typeof text === "string" ? enc.encode(text) : text, c = crc(d);
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0)]);
    parts.push(head, n, d);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), n);
    off += head.length + n.length + d.length;
  }
  const clen = central.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(clen), ...u32(off), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

// ---- the pointer on the pages: every tool
let dragging = null;
const MARK_TOOLS = { highlight: "Highlight", underline: "Underline", strike: "StrikeOut" };
const SHAPE_TOOLS = { line: "Line", arrow: "Line", rect: "Square", ellipse: "Circle", textbox: "FreeText", pen: "Ink" };
$("view").addEventListener("pointerdown", async (e) => {
  $("tip").hidden = true;
  if (!doc.open || (e.button !== 0 && e.pointerType === "mouse")) return;
  if (commentBox) { closeComment(true); return; }
  $("view").focus();
  const p = pagePoint(e);
  // Shift+click (or Alt+click, where the desktop lets it through): a comment on whatever's there
  if ((e.shiftKey || e.altKey) && !e.ctrlKey && p) { e.preventDefault(); commentAt(p); return; }
  if (e.pointerType === "touch" && touches.size > 1) return;             // (two fingers: a pinch)
  if (tool === "select") {
    const a = p ? annotAt(p) : null;
    const h = handleAt(e.clientX, e.clientY);
    if (h) { e.preventDefault(); dragging = { handle: h, p, start: p }; $("view").setPointerCapture(e.pointerId); return; }
    if (a) {
      e.preventDefault();
      choose(a);
      const d = dragging = { move: a, start: p, last: p, page: p.page, x: e.clientX, y: e.clientY };
      $("view").setPointerCapture(e.pointerId);
      // (a finger held still on it: its menu, as a right-click gives it)
      if (e.pointerType === "touch") d.timer = setTimeout(() => {
        if (dragging !== d || d.wandered) return;
        dragging = null; haptic(); drawMarks();
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: d.x, clientY: d.y });
        ev.__more = true;
        e.target.dispatchEvent(ev);
      }, 600);
      return;
    }
    if (chosen) choose(null);
    if (e.pointerType !== "touch") dragging = { pan: true, x: e.clientX, y: e.clientY, sl: $("view").scrollLeft, st: $("view").scrollTop };
    return;
  }
  if (!p) { textSel = null; drawMarks(); return; }
  if (tool === "note") { e.preventDefault(); placeNote(p); return; }
  if (SHAPE_TOOLS[tool]) {
    e.preventDefault();
    dragging = { shape: tool, page: p.page, a: p, b: p, pts: [[p.x, p.y]] };
    $("view").setPointerCapture(e.pointerId);
    return;
  }
  // Choose Text, and the tools that mark text (highlight, underline, strike out)
  if (e.pointerType === "touch" && tool === "text") {
    const d = dragging = { touchWait: true, p, t: Date.now(), x: e.clientX, y: e.clientY, id: e.pointerId };
    d.timer = setTimeout(() => {
      if (dragging !== d || d.moved) return;
      d.fired = true; haptic();
      const a = annotAt(d.p);
      if (a && PICKUP[a.type]) {                     // picked up, to move with the finger; Choose and Move for it
        setTool("select");
        choose(a);
        dragging = { move: a, start: d.p, last: d.p, page: d.p.page, x: d.x, y: d.y, wandered: true };
        try { $("view").setPointerCapture(d.id); } catch (er) { /* (gone) */ }
        status("Picked up: move it with your finger. (Choose and Move now: a tap on the paper puts it down.)");
        return;
      }
      chooseWord(d.p).then((got) => {
        if (got || (dragging && dragging !== d)) return;      // (still held is fine: this hold is what asks)
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: d.x, clientY: d.y });   // (its menu: a picture's Save and Copy, or Comment Here)
        ev.__more = true;
        const tgt = document.elementFromPoint(d.x, d.y);
        (tgt || $("view")).dispatchEvent(ev);
      });
    }, 450);
    return;
  }
  e.preventDefault();
  dragging = { text: true, p };
  $("view").setPointerCapture(e.pointerId);
});
$("view").addEventListener("pointermove", async (e) => {
  if (!dragging) { hoverAt(e); return; }
  if (dragging.pan) {
    $("view").scrollLeft = dragging.sl - (e.clientX - dragging.x);
    $("view").scrollTop = dragging.st - (e.clientY - dragging.y);
    return;
  }
  if (dragging.touchWait) { if (Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) > 10) { dragging.moved = true; clearTimeout(dragging.timer); } return; }
  const page = dragging.page != null ? dragging.page : dragging.p ? dragging.p.page : 0;
  const p = pagePointAt(e.clientX, e.clientY, page);
  if (dragging.move) {
    if (Math.hypot(e.clientX - (dragging.x || e.clientX), e.clientY - (dragging.y || e.clientY)) > 8) { dragging.wandered = true; clearTimeout(dragging.timer); }
    dragging.last = p; drawMarks(); return;
  }
  if (dragging.handle) { dragging.p = p; drawMarks(); return; }
  if (dragging.shape) { dragging.b = p; if (dragging.shape === "pen") dragging.pts.push([p.x, p.y]); drawMarks(); return; }
  if (!dragging.text) return;
  if (dragging.busy) { dragging.next = p; return; }
  dragging.busy = true;
  await chooseTo(p);
  dragging && (dragging.busy = false);
  if (dragging && dragging.next) { const n = dragging.next; dragging.next = null; chooseTo(n); }
});
async function chooseTo(p) {
  const d = dragging;
  if (!d) return;
  const r = await call("choose", { n: d.p.page, a: [d.p.x, d.p.y], b: [p.x, p.y] });
  if (dragging !== d) return;          // (the drag over meanwhile: its end decides)
  textSel = { page: dragging.p.page, a: [dragging.p.x, dragging.p.y], b: [p.x, p.y], boxes: r.boxes, text: r.text };
  drawMarks();
}
function pagePointAt(cx, cy, page) {
  const d = $("pages").children[page];
  const r = d.getBoundingClientRect();
  const sc = cssScale();
  return { page, x: (cx - r.left) / sc + doc.pages[page].x, y: (cy - r.top) / sc + doc.pages[page].y };
}
$("view").addEventListener("pointerup", async (e) => {
  const d = dragging;
  dragging = null;
  if (!d) return;
  if (d.touchWait) {
    clearTimeout(d.timer);
    if (!d.fired && !d.moved && e.type !== "pointercancel" && textSel) { textSel = null; drawMarks(); }   // a tap: nothing chosen now
    return;
  }
  if (d.move) {
    clearTimeout(d.timer);
    const dx = d.last.x - d.start.x, dy = d.last.y - d.start.y;
    if (Math.hypot(dx, dy) * cssScale() > 3) { const r = await call("move", { n: d.page, i: d.move.i, dx, dy }); await changed(d.page, r); status("Moved. (Ctrl+Z puts it back.)"); }
    else drawMarks();
    return;
  }
  if (d.handle) { await finishHandle(d); return; }
  if (d.shape) { await finishShape(d); return; }
  if (d.text) {   // the words up to where it let go
    const p = pagePointAt(e.clientX, e.clientY, d.p.page);
    if (Math.hypot(p.x - d.p.x, p.y - d.p.y) * cssScale() > 2) {
      const r = await call("choose", { n: d.p.page, a: [d.p.x, d.p.y], b: [p.x, p.y] });
      textSel = { page: d.p.page, a: [d.p.x, d.p.y], b: [p.x, p.y], boxes: r.boxes, text: r.text };
      drawMarks();
    }
  }
  if (d.text && textSel && textSel.text) {
    if (MARK_TOOLS[tool]) { await markText(MARK_TOOLS[tool]); return; }
    status(`Chosen: ${textSel.text.length} characters. Ctrl+C copies them; right-click (or press and hold) for more.`);
  }
});
$("view").addEventListener("dblclick", (e) => {
  const p = pagePoint(e);
  if (!p || !doc.open) return;
  const a = annotAt(p);
  if (a && (tool === "select" || tool === "text")) { if (a.type === "FreeText") editBoxWords(a); else openComment(a); return; }
  if (tool === "text" || tool === "select") chooseWord(p);
});
async function chooseWord(p) {
  const r = await call("word", { n: p.page, p: [p.x, p.y] });
  if (!r || !(r.text || "").trim()) return false;       // (no word there: a picture, empty paper)
  textSel = { page: p.page, a: r.a, b: r.b, boxes: r.boxes, text: r.text };
  drawMarks();
  status("Chosen: \u201c" + r.text.trim() + "\u201d. Ctrl+C copies it.");
  return true;
}
async function copyText() {
  if (!textSel || !textSel.text) return;
  try { await navigator.clipboard.writeText(textSel.text); status("Copied."); }
  catch (e) { status("The browser didn't allow copying: " + e.message); }
}
async function find(needle, back) {
  if (!doc.open || !needle) { hits = []; hitAt = -1; drawMarks(); return; }
  if (needle !== lastFind) {
    lastFind = needle;
    hits = await call("find", { needle });
    hitAt = -1;
    if (!hits.length) { status("\u201c" + needle + "\u201d isn't in this PDF."); drawMarks(); return; }
    // the first from the page being read
    hitAt = hits.findIndex((h) => h.page >= current) - (back ? 1 : 0);
    if (hitAt < 0) hitAt = back ? hits.length - 1 : 0;
  } else hitAt = (hitAt + (back ? -1 : 1) + hits.length) % hits.length;
  const h = hits[hitAt];
  if (!h) return;
  goToPage(h.page, h.box);
  drawMarks();
  status(`${hitAt + 1} of ${hits.length}: \u201c${needle}\u201d (Enter: the next; Shift+Enter: the one before).`);
}

// ------------------------------------------------------------------ tools, menus, the toolbar
const TOOL_HINTS = {
  select: "Choose and Move: click a comment or mark to choose it (drag to move it, its corners to size it, Delete removes it); drag empty paper to move about.",
  text: "Choose Text: drag across words (on a tablet, press and hold a word); double-click a word. Shift+click anything to comment on it.",
  highlight: "Highlight: drag across the words.", underline: "Underline: drag across the words.", strike: "Strike Out: drag across the words.",
  note: "Note: click where it goes.", textbox: "Text Box: drag out its box (or click), then type its words.",
  line: "Line: drag from one end to the other.", arrow: "Arrow: drag from its tail to its point.", rect: "Rectangle: drag out its box.",
  ellipse: "Ellipse: drag out its box.", pen: "Pen: draw.",
};
function setTool(t) {
  tool = t;
  if (t !== "select" && chosen) choose(null);
  document.querySelectorAll(".tb[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  $("view").style.cursor = t === "text" || MARK_TOOLS[t] ? "text" : t === "select" ? "default" : "crosshair";
  // a finger draws with the drawing tools; otherwise it scrolls
  $("view").style.touchAction = SHAPE_TOOLS[t] || MARK_TOOLS[t] ? "none" : "pan-x pan-y";
  status(TOOL_HINTS[t] || "");
}
const ACTIONS = {
  open: { label: "Open\u2026", key: "Ctrl+O", run: chooseFile },
  save: { label: "Save", key: "Ctrl+S", run: save, needs: true },
  saveCopy: { label: "Save a Copy\u2026", key: "Ctrl+Shift+S", run: saveCopy, needs: true },
  close: { label: "Close", key: "Ctrl+W", run: closeDoc, needs: true },
  home: { label: "Recent Files", run: () => { if (doc.open) closeDoc(); else showStart(); } },
  copy: { label: "Copy", key: "Ctrl+C", run: copyText, needs: true },
  undo: { label: "Undo", key: "Ctrl+Z", run: () => undo(false), needs: true },
  redo: { label: "Redo", key: "Ctrl+Shift+Z", run: () => undo(true), needs: true },
  del: { label: "Delete", key: "Del", run: deleteChosen, needs: true },
  highlight: { label: "Highlight", key: "H", run: () => markOrTool("highlight"), needs: true },
  underline: { label: "Underline", key: "U", run: () => markOrTool("underline"), needs: true },
  strike: { label: "Strike Out", key: "K", run: () => markOrTool("strike"), needs: true },
  note: { label: "Note", key: "N", run: () => setTool("note"), needs: true },
  textbox: { label: "Text Box", key: "X", run: () => setTool("textbox"), needs: true },
  line: { label: "Line", key: "L", run: () => setTool("line"), needs: true },
  arrow: { label: "Arrow", key: "A", run: () => setTool("arrow"), needs: true },
  rect: { label: "Rectangle", key: "R", run: () => setTool("rect"), needs: true },
  ellipse: { label: "Ellipse", key: "E", run: () => setTool("ellipse"), needs: true },
  pen: { label: "Pen", key: "P", run: () => setTool("pen"), needs: true },
  comment: { label: "Comment\u2026", key: "Ctrl+Alt+M", run: () => commentHere(), needs: true },
  organise: { label: "Organise Pages\u2026", key: "Ctrl+Shift+O", run: () => (ORG.open ? orgClose() : orgOpen()), needs: true },
  delPages: { label: "Delete Pages", run: () => deletePages(), needs: true },
  dupPages: { label: "Duplicate Pages", run: () => duplicatePages(), needs: true },
  blankPage: { label: "Insert a Blank Page", run: () => insertBlankPage(), needs: true },
  insertPages: { label: "Insert Pages from a File\u2026", run: () => insertPagesFrom(), needs: true },
  extractPages: { label: "Extract Pages\u2026", run: () => extractPages(), needs: true },
  print: { label: "Print\u2026", key: "Ctrl+P", run: () => printPages(), needs: true },
  pagesUp: { label: "Move Up", key: "Ctrl+Shift+\u2191", run: () => movePagesBy(-1), needs: true },
  pagesDown: { label: "Move Down", key: "Ctrl+Shift+\u2193", run: () => movePagesBy(1), needs: true },
  pagesStart: { label: "Move to the Start", key: "Ctrl+Shift+Home", run: () => movePagesTo(0), needs: true },
  pagesEnd: { label: "Move to the End", key: "Ctrl+Shift+End", run: () => movePagesTo(doc.pages.length), needs: true },
  pagesTo: { label: "Move To\u2026", run: () => movePagesAsk(), needs: true },
  rotLeft: { label: "Rotate Left", key: "Ctrl+Shift+L", run: () => rotatePages(-90), needs: true },
  rotRight: { label: "Rotate Right", key: "Ctrl+Shift+R", run: () => rotatePages(90), needs: true },
  rot180: { label: "Rotate 180\u00b0", run: () => rotatePages(180), needs: true },
  saveAllPictures: { label: "Save All Pictures\u2026", run: () => saveAllPictures(), needs: true },
  pagesAsPictures: { label: "Save Pages as Pictures\u2026", run: () => savePagesAsPictures(), needs: true },
  exportComments: { label: "Export Comments\u2026", run: () => exportComments(), needs: true },
  yourName: { label: "Your Name on Comments\u2026", run: async () => { const n = await ask({ title: "Your name", text: "The name put on your comments:", input: "text", value: prefs.get("author", ""), ok: "Keep" }); if (n && n.trim()) prefs.set("author", n.trim()); } },
  find: { label: "Find\u2026", key: "Ctrl+F", run: () => { const f = document.querySelector(".findbox"); f.focus(); f.select(); }, needs: true },
  select: { label: "Choose and Move", key: "Esc", run: () => setTool("select"), needs: true },
  text: { label: "Choose Text", key: "T", run: () => setTool("text"), needs: true },
  zoomIn: { label: "Zoom In", key: "Ctrl++", run: () => setZoom(zoom * 1.2), needs: true },
  zoomOut: { label: "Zoom Out", key: "Ctrl+\u2212", run: () => setZoom(zoom / 1.2), needs: true },
  fitWidth: { label: "Fit Width", key: "Ctrl+2", run: () => setFit("width"), needs: true },
  fitPage: { label: "Fit Page", key: "Ctrl+0", run: () => setFit("page"), needs: true },
  actual: { label: "Actual Size", key: "Ctrl+1", run: () => setZoom(1), needs: true },
  side: { label: "Side Panel", key: "F4", run: () => toggleSide(), check: () => !$("side").classList.contains("closed") },
  words: { label: "Words on the Toolbar", run: () => { const on = !prefs.get("words", false); prefs.set("words", on); $("toolbar").classList.toggle("words", on); }, check: () => prefs.get("words", false) },
  ...Object.fromEntries(UI_SIZES.map(([l, v]) => ["ui" + v, { label: `Interface Size: ${l} (${v}%)`, run: () => setUiSize(v), check: () => (+prefs.get("ui", 100) || 100) === v }])),
  uiBigger: { label: "Interface Larger", key: "Ctrl+Alt+=", run: () => stepUi(1) },
  uiSmaller: { label: "Interface Smaller", key: "Ctrl+Alt+\u2212", run: () => stepUi(-1) },
  dark: { label: "Dark", run: () => { const on = !document.documentElement.classList.contains("dark"); prefs.set("dark", on); document.documentElement.classList.toggle("dark", on); }, check: () => document.documentElement.classList.contains("dark") },
  first: { label: "First Page", key: "Home", run: () => goToPage(0), needs: true },
  last: { label: "Last Page", key: "End", run: () => goToPage(doc.pages.length - 1), needs: true },
  about: { label: "About Ross PDF", run: () => ask({ title: "Ross PDF " + VERSION, text: "A PDF editor, the web version of Ross PDF for Debian and Ubuntu.\nMuPDF (AGPL) draws its pages.\n\n\u00a9 Jacob Ross", cancel: null }) },
};
const MENUS = [
  ["File", ["open", "home", "-", "save", "saveCopy", "-", "pagesAsPictures", "saveAllPictures", "-", "print", "-", "close"]],
  ["Edit", ["undo", "redo", "-", "copy", "del", "-", "find", "-", "select", "text"]],
  ["Pages", ["organise", "-", "rotLeft", "rotRight", "rot180", "-", "blankPage", "insertPages", "dupPages", "delPages", "-", "pagesUp", "pagesDown", "pagesStart", "pagesEnd", "pagesTo", "extractPages"]],
  ["Comment", ["comment", "-", "highlight", "underline", "strike", "-", "note", "textbox", "line", "arrow", "rect", "ellipse", "pen", "-", "exportComments", "yourName"]],
  ["View", ["zoomIn", "zoomOut", "actual", "fitWidth", "fitPage", "-", "first", "last", "-", "side", "words", "dark", "-", ...UI_SIZES.map(([, v]) => "ui" + v), "uiBigger", "uiSmaller"]],
  ["Help", ["about"]],
];
let openMenu = null;
function popMenu(items, x, y, from) {
  closeMenu();
  const m = el("div", "menu");
  items.forEach((it) => {
    if (it === "-") { m.append(el("hr")); return; }
    const a = typeof it === "string" ? ACTIONS[it] : it;
    const b = el("button");
    b.append(el("span", null, (a.check && a.check() ? "\u2713 " : "") + a.label));
    if (a.key) b.append(el("span", "k", a.key));
    b.disabled = !!(a.needs && !doc.open);
    b.onclick = () => { closeMenu(); a.run(); };
    m.append(b);
  });
  document.body.append(m);
  const r = m.getBoundingClientRect();
  put(m, Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), Math.max(4, Math.min(y, window.innerHeight - r.height - 4)));
  openMenu = { m, from };
  if (from) from.classList.add("open");
}
function closeMenu() { if (openMenu) { openMenu.m.remove(); if (openMenu.from) openMenu.from.classList.remove("open"); openMenu = null; } }
document.addEventListener("pointerdown", (e) => { if (openMenu && !e.target.closest(".menu") && !e.target.closest(".menubar > button")) closeMenu(); }, true);
MENUS.forEach(([name, items]) => {
  const b = el("button", null, name);
  b.onclick = () => { if (openMenu && openMenu.from === b) { closeMenu(); return; } const r = b.getBoundingClientRect(); popMenu(items, r.left, r.bottom + 2, b); };
  b.onpointerenter = () => { if (openMenu && openMenu.from && openMenu.from !== b) b.onclick(); };
  $("menubar").append(b);
});
function tbButton(icon, act, word, extra = {}) {
  const a = ACTIONS[act];
  const b = el("button", "tb");
  b.innerHTML = ICONS[icon] + `<span class="w">${word}</span>`;
  b.title = a.label.replace("\u2026", "") + (a.key ? "  (" + a.key + ")" : "");
  b.onclick = () => a.run();
  b.dataset.act = act;
  Object.entries(extra).forEach(([k, v]) => { b.dataset[k] = v; });
  $("toolbar").append(b);
  return b;
}
function tsep() { $("toolbar").append(el("span", "tsep")); }
tbButton("home", "home", "Recent");
tbButton("open", "open", "Open");
tbButton("save", "save", "Save");
tsep();
tbButton("zoomout", "zoomOut", "Smaller");
{
  const z = el("input", "zoombox");
  z.setAttribute("list", "zooms");
  z.title = "Zoom";
  const dl = el("datalist");
  dl.id = "zooms";
  ["50%", "75%", "100%", "125%", "150%", "200%", "Fit Width", "Fit Page"].forEach((v) => { const o = el("option"); o.value = v; dl.append(o); });
  z.onchange = () => {
    const v = z.value.trim();
    if (/width/i.test(v)) setFit("width"); else if (/page/i.test(v)) setFit("page");
    else { const n = parseFloat(v); if (n > 5) setZoom(n / 100); }
    $("view").focus();
  };
  $("toolbar").append(z, dl);
}
tbButton("zoomin", "zoomIn", "Bigger");
tbButton("fitwidth", "fitWidth", "Width");
tsep();
{
  const p = el("input", "pagebox");
  p.title = "Go to a page";
  p.inputMode = "numeric";
  p.onchange = () => { const n = parseInt(p.value, 10); if (n >= 1 && n <= doc.pages.length) goToPage(n - 1); $("view").focus(); };
  $("toolbar").append(p);
}
tbButton("organise", "organise", "Organise");
tsep();
tbButton("undo", "undo", "Undo", { act: "undo" });
tbButton("redo", "redo", "Redo", { act: "redo" });
tsep();
tbButton("select", "select", "Choose", { tool: "select" });
tbButton("text", "text", "Text", { tool: "text" });
tsep();
tbButton("highlight", "highlight", "Highlight", { tool: "highlight" });
tbButton("underline", "underline", "Underline", { tool: "underline" });
tbButton("strike", "strike", "Strike", { tool: "strike" });
tbButton("note", "note", "Note", { tool: "note" });
tbButton("textbox", "textbox", "Text Box", { tool: "textbox" });
tbButton("line", "line", "Line", { tool: "line" });
tbButton("arrow", "arrow", "Arrow", { tool: "arrow" });
tbButton("rect", "rect", "Box", { tool: "rect" });
tbButton("ellipse", "ellipse", "Ellipse", { tool: "ellipse" });
tbButton("pen", "pen", "Pen", { tool: "pen" });
tbButton("comment", "comment", "Comment");
tsep();
{ // the properties: of the chosen one, or for new ones
  const strip = el("span", "props");
  strip.innerHTML = '<input type="color" class="pcolor" title="Colour"><select class="pwidth" title="Thickness"><option value="0.5">0.5</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="5">5</option><option value="8">8</option></select>'
    + '<input type="number" class="psize" min="4" max="144" step="1" title="Text size (points)"><label class="pfl" title="Filled (boxes and ellipses)"><input type="checkbox" class="pfill">Fill</label>'
    + '<input type="number" class="pop" min="10" max="100" step="10" title="See-through (per cent shown)"><button class="tb pdel" title="Delete the chosen one (Del)">\u2715</button>';
  $("toolbar").append(strip);
  strip.querySelectorAll("input, select").forEach((x) => x.addEventListener("change", () => applyProps()));
  strip.querySelector(".pdel").onclick = () => deleteChosen();
  showProps(null);
}
tsep();
tbButton("panel", "side", "Panel");
{
  const f = el("input", "findbox");
  f.type = "search";
  f.placeholder = "Find (Ctrl+F)";
  f.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); find(f.value.trim(), e.shiftKey); }
    if (e.key === "Escape") { f.value = ""; lastFind = ""; find(""); $("view").focus(); }
  });
  $("toolbar").append(f);
}
$("toolbar").classList.toggle("words", prefs.get("words", false));
document.documentElement.classList.toggle("dark", prefs.get("dark", window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches));

// the keys
document.addEventListener("keydown", (e) => {
  if (!$("ask").hidden) return;
  if (e.key === "Escape" && openMenu) { e.preventDefault(); closeMenu(); return; }      // (Esc: a menu shut, first)
  const inField = e.target.matches && e.target.matches("input, textarea");
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === "o") { e.preventDefault(); chooseFile(); return; }
  if (ctrl && e.altKey && (k === "=" || k === "+")) { e.preventDefault(); stepUi(1); return; }
  if (ctrl && e.altKey && (k === "-" || k === "_")) { e.preventDefault(); stepUi(-1); return; }
  if ($("app").hidden) return;
  if (ctrl && k === "s") { e.preventDefault(); e.shiftKey ? saveCopy() : save(); return; }
  if (ctrl && k === "w") { e.preventDefault(); closeDoc(); return; }
  if (ctrl && !e.shiftKey && k === "p") { e.preventDefault(); printPages(); return; }
  if (ctrl && e.shiftKey && k === "o") { e.preventDefault(); ORG.open ? orgClose() : orgOpen(); return; }
  if (ctrl && k === "f") { e.preventDefault(); ACTIONS.find.run(); return; }
  if (ctrl && (k === "=" || k === "+")) { e.preventDefault(); setZoom(zoom * 1.2); return; }
  if (ctrl && k === "-") { e.preventDefault(); setZoom(zoom / 1.2); return; }
  if (ctrl && k === "0") { e.preventDefault(); setFit("page"); return; }
  if (ctrl && k === "1") { e.preventDefault(); setZoom(1); return; }
  if (ctrl && k === "2") { e.preventDefault(); setFit("width"); return; }
  if (inField) return;
  if (ctrl && k === "c") { if (textSel && textSel.text) { e.preventDefault(); copyText(); } return; }
  if (e.key === "F4") { e.preventDefault(); toggleSide(); return; }
  if (e.key === "F3") { e.preventDefault(); find(document.querySelector(".findbox").value.trim(), e.shiftKey); return; }
  if (e.key === "Escape") { if (chosen) { choose(null); return; } if (textSel || hits.length) { textSel = null; hits = []; lastFind = ""; drawMarks(); } else setTool("select"); return; }
  if (!ctrl && k === "t") { setTool("text"); return; }
  if (ctrl && e.altKey && k === "m") { e.preventDefault(); commentHere(); return; }
  if (ctrl && e.shiftKey && !e.altKey && (k === "l" || k === "r")) { e.preventDefault(); rotatePages(k === "l" ? -90 : 90); return; }
  if (ctrl && e.shiftKey && !e.altKey && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    if (e.key === "ArrowUp") movePagesBy(-1); else if (e.key === "ArrowDown") movePagesBy(1); else if (e.key === "Home") movePagesTo(0); else movePagesTo(doc.pages.length);
    return;
  }
  if (ctrl && k === "z") { e.preventDefault(); undo(e.shiftKey); return; }
  if (ctrl && k === "y") { e.preventDefault(); undo(true); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && chosen) { e.preventDefault(); deleteChosen(); return; }
  if (chosen && e.key.startsWith("Arrow")) {
    e.preventDefault();
    const st = e.shiftKey ? 10 : 1;
    const dx = e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0, dy = e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0;
    call("move", { n: chosen.page, i: chosen.i, dx, dy }).then((r) => changed(chosen.page, r));
    return;
  }
  const letters = { h: "highlight", u: "underline", k: "strike", n: "note", x: "textbox", l: "line", a: "arrow", r: "rect", e: "ellipse", p: "pen" };
  if (!ctrl && !e.altKey && letters[k]) { e.preventDefault(); ACTIONS[letters[k]].run(); return; }
  if (e.key === "Home" && !ctrl) { e.preventDefault(); goToPage(0); return; }
  if (e.key === "End" && !ctrl) { e.preventDefault(); goToPage(doc.pages.length - 1); return; }
});
window.addEventListener("beforeunload", (e) => { if (doc.modified) { e.preventDefault(); e.returnValue = ""; } });

// files dropped on the window open
window.addEventListener("dragover", (e) => { e.preventDefault(); });
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer.files || [])].find((x) => /\.pdf$/i.test(x.name) || x.type === "application/pdf");
  if (f) await openBytes(await f.arrayBuffer(), f.name);
});

// Android's back button: the menu, a choice, the document, in turn
window.__rpBack = () => {
  if (openMenu) { closeMenu(); return true; }
  if (commentBox) { closeComment(false); return true; }
  if (chosen) { choose(null); return true; }
  if (!$("ask").hidden) { const c = $("ask").querySelector(".askbtns button:not(.go)"); if (c) c.click(); else $("ask").hidden = true; return true; }
  if (textSel) { textSel = null; drawMarks(); return true; }
  if (doc.open) { closeDoc(); return true; }
  return false;
};
// a file opened in the browser as the app was asked to (?open=, from the Android app, or the launch queue)
if (window.launchQueue) window.launchQueue.setConsumer(async (p) => {
  const h = p.files && p.files[0];
  if (h) { const f = await h.getFile(); openBytes(await f.arrayBuffer(), f.name, { handle: h }); }
});
ready.then((r) => { status("Ready. (MuPDF " + (r.version || "") + ")"); });
showStart();
window.RossPDF = { openBytes, doc, call, orgOpen: () => orgOpen(), orgClose: () => orgClose(), get org() { return ORG; }, setTool, find, setZoom, setFit, goToPage, VERSION, get chosen() { return chosen; }, get textSel() { return textSel; }, annotsOn, plainOf, exportComments, docx, commentHere, undo, get tool() { return tool; } };   // (for the tests)
if ("serviceWorker" in navigator && !android() && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// a mark tool with words already chosen: they're marked at once; otherwise the tool, to drag across words
async function markOrTool(t) {
  if (textSel && textSel.text) { await markText(MARK_TOOLS[t]); return; }
  setTool(t);
}

function setUiSize(v) {
  prefs.set("ui", v);
  applyUiSize();
  if (doc.open) relayout(false);      // (the panel and bars take a different room: the pages fitted again)
  status("Interface size " + v + "%.");
}
function stepUi(d) {
  const vals = UI_SIZES.map(([, v]) => v), cur = +prefs.get("ui", 100) || 100;
  let k = vals.indexOf(cur); if (k < 0) k = 1;
  setUiSize(vals[Math.max(0, Math.min(vals.length - 1, k + d))]);
}
applyUiSize();


// ---- moving pages: in the Pages panel (drag with the mouse; on a tablet, press and hold, feel it, then drag),
// the Pages menu, or Ctrl+Shift+Up / Down / Home / End. The moved pages stay chosen and in view.
const thumbSel = new Set();             // pages chosen in the Pages panel
function chosenPagesList() { if (ORG.open) return orgChosen(); const l = [...thumbSel].filter((k) => k < doc.pages.length).sort((a, b) => a - b); return l.length ? l : [current]; }
function haptic() {
  try { if (window.RPBridge && RPBridge.haptic) { RPBridge.haptic(); return; } } catch (e) { /* (the browser's way, then) */ }
  try { if (navigator.vibrate) navigator.vibrate(18); } catch (e) { /* none */ }
}
function showThumbSel() { document.querySelectorAll("#thumbs .th").forEach((d) => d.classList.toggle("sel", thumbSel.has(+d.dataset.page))); }
// the chosen pages put before page `before` (0: the start; the page count: the end), kept together
function orderBefore(list, before) {
  const n = doc.pages.length, rest = [];
  for (let i = 0; i < n; i++) if (!list.includes(i)) rest.push(i);
  let at = 0;
  while (at < rest.length && rest[at] < before) at++;
  return { order: [...rest.slice(0, at), ...list, ...rest.slice(at)], moved: list.map((_, k) => at + k) };
}
async function applyOrder(order, moved) {
  if (order.every((v, i) => v === i)) { status("Nothing moved."); return; }
  let r;
  try { r = await call("movePages", { order }); } catch (e) { await ask({ title: "Pages", text: e.message, cancel: null }); return; }
  const t = $("thumbs"), keep = t.scrollTop;
  const olds = [...t.querySelectorAll(".th")];
  doc.pages = r.pages;
  annots.clear(); pictures.clear(); rendered.clear();
  chosen = null; textSel = null; hits = []; hitAt = -1;
  document.querySelectorAll(".page canvas").forEach((c) => c.remove());
  doc.modified = true;
  // the panel's pictures go with their pages (not drawn again), numbered anew
  t.innerHTML = "";
  order.forEach((old, i) => { const d = olds[old]; if (!d) return; d.dataset.page = i; d.querySelector("span").textContent = String(i + 1); t.append(d); });
  thumbSel.clear(); moved.forEach((k) => thumbSel.add(k));
  showThumbSel();
  t.scrollTop = keep;
  relayout(false);
  goToPage(moved[0]);
  const first = t.querySelector(`.th[data-page="${moved[0]}"]`);
  if (first) first.scrollIntoView({ block: "nearest" });
  updateUndo();
  if (ORG.open) { ORG.sel = new Set(moved); orgBuild(); const m = document.querySelector(`#oggrid .og[data-page="${moved[0]}"]`); if (m) m.scrollIntoView({ block: "nearest" }); }
  const n = order.length;
  status((moved.length === 1 ? `Page moved to place ${moved[0] + 1} of ${n}.` : `${moved.length} pages moved to places ${moved[0] + 1}\u2013${moved[moved.length - 1] + 1} of ${n}.`) + " (Ctrl+Z undoes it.)");
}
function movePagesBy(by) {
  if (!doc.open) return;
  const l = chosenPagesList(), n = doc.pages.length;
  if ((by < 0 && l[0] === 0) || (by > 0 && l[l.length - 1] >= n - 1)) { status(by < 0 ? "Already at the start." : "Already at the end."); return; }
  const rest = [];
  for (let i = 0; i < n; i++) if (!l.includes(i)) rest.push(i);
  let at = 0;
  while (at < rest.length && rest[at] < l[0]) at++;
  at = Math.max(0, Math.min(rest.length, at + by));
  applyOrder([...rest.slice(0, at), ...l, ...rest.slice(at)], l.map((_, k) => at + k));
}
function movePagesTo(before) { if (!doc.open) return; const { order, moved } = orderBefore(chosenPagesList(), before); applyOrder(order, moved); }
async function movePagesAsk() {
  if (!doc.open) return;
  const l = chosenPagesList(), n = doc.pages.length;
  if (!l.length) { status("Tick the pages to move first."); return; }
  const which = l.length === 1 ? `Page ${l[0] + 1}` : `These ${l.length} pages`;
  const a = await ask({ title: "Move To", text: `${which} to go before page (${n + 1} for the end):`, input: "number", value: String(l[0] + 1), ok: "Move" });
  if (a == null || a === false) return;
  const to = parseInt(a, 10);
  if (!(to >= 1 && to <= n + 1)) { await ask({ title: "Move To", text: `A page from 1 to ${n + 1}, please.`, cancel: null }); return; }
  movePagesTo(to - 1);
}
function pageMenuItems(k, before) {
  const items = [
    { label: "Rotate Left", key: "Ctrl+Shift+L", run: () => rotatePages(-90) },
    { label: "Rotate Right", key: "Ctrl+Shift+R", run: () => rotatePages(90) },
    { label: "Rotate 180\u00b0", run: () => rotatePages(180) },
    "-",
    { label: "Move Up", key: "Ctrl+Shift+\u2191", run: () => movePagesBy(-1) },
    { label: "Move Down", key: "Ctrl+Shift+\u2193", run: () => movePagesBy(1) },
    { label: "Move to the Start", key: "Ctrl+Shift+Home", run: () => movePagesTo(0) },
    { label: "Move to the End", key: "Ctrl+Shift+End", run: () => movePagesTo(doc.pages.length) },
    { label: "Move To\u2026", run: () => movePagesAsk() },
  ];
  if (k != null) items.push("-", thumbSel.has(k) && thumbSel.size > 1
    ? { label: "Unchoose This Page", run: () => { thumbSel.delete(k); showThumbSel(); } }
    : { label: "Choose This Page Too", run: () => { (before && before.size ? before : new Set([current])).forEach((i) => thumbSel.add(i)); thumbSel.add(k); showThumbSel(); status(`${thumbSel.size} pages chosen: move or turn them together.`); } });
  return items;
}
// the panel: press, drag, let go
{
  const t = $("thumbs");
  let press = null, drag = null, line = null, ghost = null, scrollTimer = null;
  const thAt = (e) => e.target.closest && e.target.closest("#thumbs .th");
  // (a finger held still to drag: the panel mustn't scroll under it)
  t.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
  t.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (press && press.type === "touch") return;          // (a press and hold: our own, below)
    const d = thAt(e); if (!d || !doc.open) return;
    const k = +d.dataset.page;
    if (!thumbSel.has(k)) { thumbSel.clear(); thumbSel.add(k); showThumbSel(); }
    popMenu(pageMenuItems(k), e.clientX, e.clientY);
  });
  t.addEventListener("pointerdown", (e) => {
    const d = thAt(e);
    if (!d || !doc.open || (e.pointerType === "mouse" && e.button !== 0)) return;
    press = { d, k: +d.dataset.page, x: e.clientX, y: e.clientY, type: e.pointerType, id: e.pointerId, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey };
    if (e.pointerType === "mouse") e.preventDefault();
    if (e.pointerType !== "mouse") press.timer = setTimeout(() => { if (press && !press.moved) { haptic(); startDrag(e.clientX, e.clientY); } }, 380);
  });
  function startDrag(x, y) {
    const k = press.k;
    press.before = new Set(thumbSel);
    if (!thumbSel.has(k)) { thumbSel.clear(); thumbSel.add(k); }
    showThumbSel();
    const list = chosenPagesList();
    drag = { list, x, y, still: true };
    try { t.setPointerCapture(press.id); } catch (e) { /* (gone) */ }
    document.querySelectorAll("#thumbs .th").forEach((d) => d.classList.toggle("dragging", list.includes(+d.dataset.page)));
    line = el("div", "dropline"); t.append(line);
    ghost = el("div", "thghost");
    const c = press.d.querySelector("canvas");
    if (c) { const g = document.createElement("canvas"); g.width = c.width; g.height = c.height; g.getContext("2d").drawImage(c, 0, 0); g.style.width = "70px"; ghost.append(g); }
    if (list.length > 1) ghost.append(el("b", null, String(list.length)));
    document.body.append(ghost);
    dragMove(x, y);
    scrollTimer = setInterval(() => {              // near the panel's top or bottom: it scrolls on
      if (!drag) return;
      const r = t.getBoundingClientRect();
      if (drag.y < r.top + 44) t.scrollTop -= 14;
      else if (drag.y > r.bottom - 44) t.scrollTop += 14;
      else return;
      dragMove(drag.x, drag.y);
    }, 30);
  }
  function dragMove(x, y) {
    drag.x = x; drag.y = y;
    if (Math.hypot(x - press.x, y - press.y) > 8) drag.still = false;
    ghost.style.left = x + 12 + "px"; ghost.style.top = y - 20 + "px";
    const ths = [...t.querySelectorAll(".th")];
    let before = ths.length, top = null;
    for (const d of ths) { const r = d.getBoundingClientRect(); if (y < r.top + r.height / 2) { before = +d.dataset.page; top = d.offsetTop - 7; break; } }
    if (top == null) { const last = ths[ths.length - 1]; top = last ? last.offsetTop + last.offsetHeight + 2 : 0; }
    drag.before = before;
    line.style.top = top + "px";
  }
  t.addEventListener("pointermove", (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (drag) { e.preventDefault(); dragMove(e.clientX, e.clientY); return; }
    const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.type === "mouse") { if (far > 6) startDrag(e.clientX, e.clientY); }
    else if (far > 10) { press.moved = true; clearTimeout(press.timer); }        // (a finger scrolling the panel)
  });
  function endDrag() {
    clearInterval(scrollTimer);
    if (line) line.remove(); if (ghost) ghost.remove();
    line = ghost = null;
    document.querySelectorAll("#thumbs .th.dragging").forEach((d) => d.classList.remove("dragging"));
  }
  const up = (e) => {
    if (!press || e.pointerId !== press.id) return;
    clearTimeout(press.timer);
    const p0 = press, d0 = drag;
    press = null; drag = null;
    if (d0) {
      endDrag();
      if (d0.still && p0.type !== "mouse") {      // held and let go without moving: the page's menu
        // (its menu acts on the held page, or on all the chosen ones if it's among them; "Choose This Page Too" adds it to those)
        const before = p0.before || new Set();
        thumbSel.clear(); (before.has(p0.k) ? before : new Set([p0.k])).forEach((i) => thumbSel.add(i));
        showThumbSel();
        popMenu(pageMenuItems(p0.k, before), p0.x, p0.y);
        return;
      }
      const { order, moved } = orderBefore(d0.list, d0.before);
      applyOrder(order, moved);
      return;
    }
    if (e.type === "pointercancel" || p0.moved) return;
    // a click or a tap: the page chosen (Ctrl: one more or one less; Shift: all from the last), and shown
    if (p0.ctrl) { thumbSel.has(p0.k) ? thumbSel.delete(p0.k) : thumbSel.add(p0.k); }
    else if (p0.shift && thumbSel.size) { const a = Math.min(...thumbSel), b = p0.k; thumbSel.clear(); for (let i = Math.min(a, b); i <= Math.max(a, b); i++) thumbSel.add(i); }
    else { thumbSel.clear(); thumbSel.add(p0.k); }
    showThumbSel();
    goToPage(p0.k);
  };
  t.addEventListener("pointerup", up);
  t.addEventListener("pointercancel", up);
}


// ---- chosen words, by finger: two big handles to drag each end (a magnifier shows just where it is), and a bar of
// what to do with the words: Copy, Highlight, Underline, Strike Out, Comment, and the rest (⋯)
let lastPointer = "mouse";
window.addEventListener("pointerdown", (e) => { lastPointer = e.pointerType || "mouse"; }, true);
const sh = { a: null, b: null, bar: null, loupe: null, drag: null, busy: false, next: null };
function selEnds() {
  const b = textSel.boxes, f = b[0], l = b[b.length - 1];
  return { a: { x: f[0], y: f[3], top: f[1] }, b: { x: l[2], y: l[3], top: l[1] } };
}
function selUi() {
  const on = textSel && textSel.boxes && textSel.boxes.length && lastPointer === "touch" && doc.open;
  if (!on) { for (const k of ["a", "b", "bar"]) if (sh[k] && !sh.drag) sh[k].hidden = true; return; }
  if (!sh.a) {
    for (const k of ["a", "b"]) {
      const h = el("div", "selhandle " + k);
      h.append(el("i"));
      h.addEventListener("pointerdown", (e) => grabHandle(e, k));
      sh[k] = h;
    }
    sh.bar = el("div", "selbar");
    const btn = (label, fn) => { const b = el("button", null, label); b.addEventListener("pointerdown", (e) => e.stopPropagation()); b.addEventListener("click", (e) => { e.stopPropagation(); fn(e); }); sh.bar.append(b); };
    btn("Copy", () => { copyText(); });
    btn("Highlight", () => markText("Highlight"));
    btn("Underline", () => markText("Underline"));
    btn("Strike", () => markText("StrikeOut"));
    btn("Comment", () => commentHere());
    btn("\u22ef", (e) => {                  // the full menu, as a right-click gives it
      const r = sh.bar.getBoundingClientRect();
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.bottom + 8 });
      ev.__more = true;
      const pg = $("pages").children[textSel.page];
      (pg.querySelector(".marks") || pg).dispatchEvent(ev);
    });
    sh.loupe = el("div", "loupe");
    sh.loupe.append(document.createElement("canvas"), el("i"));
    sh.loupe.hidden = true;
    document.body.append(sh.loupe);
  }
  const pg = $("pages").children[textSel.page];
  if (!pg) return;
  const P = doc.pages[textSel.page], sc = cssScale();
  const ends = selEnds();
  for (const k of ["a", "b"]) {
    const h = sh[k];
    if (h.parentNode !== pg && !(sh.drag && sh.drag.k === k)) pg.append(h);
    h.hidden = false;
    h.style.left = (ends[k].x - P.x) * sc + "px";
    h.style.top = (ends[k].y - P.y) * sc + "px";
  }
  if (sh.bar.parentNode !== pg) pg.append(sh.bar);
  sh.bar.hidden = !!sh.drag;
  const topY = (Math.min(ends.a.top, ends.b.top) - P.y) * sc;
  const midX = ((ends.a.x + ends.b.x) / 2 - P.x) * sc;
  sh.bar.style.left = Math.max(4, Math.min(pg.clientWidth - sh.bar.offsetWidth - 4, midX - sh.bar.offsetWidth / 2)) + "px";
  sh.bar.style.top = (topY - sh.bar.offsetHeight - 10 < 4 ? (Math.max(ends.a.y, ends.b.y) - P.y) * sc + 44 : topY - sh.bar.offsetHeight - 10) + "px";
}
function grabHandle(e, k) {
  e.preventDefault(); e.stopPropagation();
  const h = sh[k];
  try { h.setPointerCapture(e.pointerId); } catch (er) { /* (gone) */ }
  const r = h.getBoundingClientRect();
  // the end of the words is at the handle's top: the finger, lower down, moves it from there (so it isn't under the finger)
  const ends = selEnds(), mine = k === "a" ? ends.a : ends.b;
  sh.drag = { k, dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - r.top, other: k === "a" ? ends.b : ends.a, page: textSel.page, lineH: Math.max(1, mine.y - mine.top) };
  sh.bar.hidden = true;
  haptic();
  const move = (ev) => {
    if (!sh.drag) return;
    ev.preventDefault();
    // the handle's top is the line's foot: the end goes in the middle of the line above it (at any zoom)
    const px = ev.clientX - sh.drag.dx, footY = ev.clientY - sh.drag.dy;
    const p = pagePointAt(px, footY, sh.drag.page);
    p.y -= sh.drag.lineH / 2;
    const py = footY - (sh.drag.lineH / 2) * cssScale();
    showLoupe(px, py, ev.clientY);
    moveEnd(p);
  };
  const done = () => {
    h.removeEventListener("pointermove", move);
    h.removeEventListener("pointerup", done);
    h.removeEventListener("pointercancel", done);
    sh.drag = null;
    sh.loupe.hidden = true;
    selUi();
    if (textSel && textSel.text) status("Chosen: \u201c" + textSel.text.trim().slice(0, 80) + "\u201d.");
  };
  h.addEventListener("pointermove", move);
  h.addEventListener("pointerup", done);
  h.addEventListener("pointercancel", done);
}
// (one call at a time: the latest point waits its turn)
async function moveEnd(p) {
  if (sh.busy) { sh.next = p; return; }
  sh.busy = true;
  try {
    const o = sh.drag ? sh.drag.other : null;
    if (o) {
      // (the end held still: just inside its letter, so it stays where it was)
      const a = sh.drag.k === "a" ? [p.x, p.y] : [o.x + 0.5, o.top + (o.y - o.top) / 2];
      const b = sh.drag.k === "a" ? [o.x - 0.5, o.top + (o.y - o.top) / 2] : [p.x, p.y];
      const r = await call("choose", { n: p.page, a, b });
      if (r && r.boxes && r.boxes.length && sh.drag) { textSel = { page: p.page, a, b, boxes: r.boxes, text: r.text }; drawMarks(); }
    }
  } finally {
    sh.busy = false;
    if (sh.next) { const q = sh.next; sh.next = null; moveEnd(q); }
  }
}
// the magnifier: the page's own picture, twice the size, just above the finger, a line where the end will be
function showLoupe(px, py, fingerY) {
  const pg = $("pages").children[sh.drag.page];
  const src = pg && pg.querySelector("canvas");
  if (!src) return;
  const L = sh.loupe, c = L.querySelector("canvas");
  const W = 168, H = 68, z = 2;
  const pr = pg.getBoundingClientRect(), k = src.width / pr.width;
  if (c.width !== W * 2) { c.width = W * 2; c.height = H * 2; c.style.width = W + "px"; c.style.height = H + "px"; }
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  const sx = (px - pr.left - W / (2 * z)) * k, sy = (py - pr.top - H / (2 * z)) * k;
  g.drawImage(src, sx, sy, (W / z) * k, (H / z) * k, 0, 0, c.width, c.height);
  L.hidden = false;
  L.style.left = Math.max(4, Math.min(window.innerWidth - W - 4, px - W / 2)) + "px";
  L.style.top = Math.max(4, Math.min(fingerY, py) - H - 64) + "px";
}


// ---- turning pages: the chosen ones (in the Pages panel, or the one in view), a quarter either way or half round
async function rotatePages(by) {
  if (!doc.open) return;
  const l = chosenPagesList();
  if (!l.length) { status("Tick the pages to turn first."); return; }
  let r;
  try { r = await call("rotatePages", { list: l, by }); } catch (e) { await ask({ title: "Rotate", text: e.message, cancel: null }); return; }
  doc.pages = r.pages;
  annots.clear(); pictures.clear(); rendered.clear();
  chosen = null; textSel = null; hits = []; hitAt = -1;
  document.querySelectorAll(".page canvas").forEach((c) => c.remove());
  doc.modified = true;
  relayout(false);
  buildThumbs();
  showThumbSel();
  updateUndo();
  if (ORG.open) orgBuild();
  const what = l.length === 1 ? `Page ${l[0] + 1}` : `${l.length} pages`;
  status(`${what} turned ${by === 180 ? "half round" : by > 0 ? "to the right" : "to the left"}. (Ctrl+Z undoes it.)`);
}

// ------------------------------------------------------------------ (0.2.0) pages taken out, put in, copied, saved apart, printed
// After any change to the pages: the view, the Pages panel and (when open) Organise Pages made again.
function pagesChanged(pages, chooseNow) {
  doc.pages = pages;
  annots.clear(); pictures.clear(); rendered.clear();
  chosen = null; textSel = null; hits = []; hitAt = -1;
  document.querySelectorAll(".page canvas").forEach((c) => c.remove());
  doc.modified = true;
  if (current >= pages.length) current = pages.length - 1;
  relayout(false);
  thumbSel.clear();
  if (chooseNow) chooseNow.forEach((k) => thumbSel.add(k));
  buildThumbs();
  showThumbSel();
  updateUndo();
  if (ORG.open) { ORG.sel = new Set(chooseNow || []); orgBuild(); }
}
const pagesWord = (l) => (l.length === 1 ? `page ${l[0] + 1}` : `${l.length} pages`);
async function deletePages() {
  if (!doc.open) return;
  const l = chosenPagesList();
  if (!l.length) { status("Tick the pages to delete first."); return; }
  if (l.length >= doc.pages.length) { await ask({ title: "Delete pages", text: "A PDF needs at least one page: leave one of them out.", cancel: null }); return; }
  const ok = await ask({ title: "Delete pages", text: `Delete ${pagesWord(l)}?`, ok: "Delete" });
  if (!ok) return;
  let r;
  try { r = await call("deletePages", { list: l }); } catch (e) { await ask({ title: "Delete pages", text: e.message, cancel: null }); return; }
  pagesChanged(r.pages, []);
  goToPage(Math.min(l[0], doc.pages.length - 1));
  status(`Deleted ${pagesWord(l)}. (Ctrl+Z brings ${l.length === 1 ? "it" : "them"} back.)`);
}
async function duplicatePages() {
  if (!doc.open) return;
  const l = chosenPagesList();
  if (!l.length) { status("Tick the pages to copy first."); return; }
  let r;
  try { r = await call("duplicate", { list: l }); } catch (e) { await ask({ title: "Duplicate", text: e.message, cancel: null }); return; }
  const copies = l.map((_, k) => r.at + k);
  pagesChanged(r.pages, copies);
  goToPage(r.at);
  status((l.length === 1 ? `A copy of page ${l[0] + 1} put in as page ${r.at + 1}.` : `Copies of the ${l.length} pages put in as pages ${r.at + 1}\u2013${r.at + l.length}.`) + " (Ctrl+Z undoes it.)");
}
function whereToPut() { const l = chosenPagesList(); return l.length ? l[l.length - 1] + 1 : doc.pages.length; }
async function insertBlankPage() {
  if (!doc.open) return;
  const at = whereToPut(), near = doc.pages[Math.min(at, doc.pages.length - 1)] || { w: 595, h: 842 };
  let r;
  try { r = await call("insertBlank", { at, w: near.w, h: near.h }); } catch (e) { await ask({ title: "Blank page", text: e.message, cancel: null }); return; }
  pagesChanged(r.pages, [at]);
  goToPage(at);
  status(`A blank page put in as page ${at + 1}. (Ctrl+Z undoes it.)`);
}
// a PDF chosen for its pages only (not opened): its bytes
let pickWanted = null;
function pickPdfBytes() {
  return new Promise(async (resolve) => {
    if (android()) { pickWanted = resolve; window.RPBridge.openFile(); return; }
    if (window.showOpenFilePicker) {
      try { const [h] = await window.showOpenFilePicker({ types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] }); const f = await h.getFile(); resolve({ bytes: await f.arrayBuffer(), name: f.name }); }
      catch (e) { resolve(null); }
      return;
    }
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "application/pdf,.pdf";
    inp.onchange = async () => { const f = inp.files[0]; resolve(f ? { bytes: await f.arrayBuffer(), name: f.name } : null); };
    inp.click();
  });
}
async function insertPagesFrom() {
  if (!doc.open) return;
  const at = whereToPut();
  const got = await pickPdfBytes();
  if (!got) return;
  let r;
  try { r = await call("insertFrom", { bytes: got.bytes, at }); } catch (e) { await ask({ title: "Insert pages", text: "\u201c" + got.name + "\u201d's pages couldn't be put in: " + e.message, cancel: null }); return; }
  const added = Array.from({ length: r.count }, (_, k) => at + k);
  pagesChanged(r.pages, added);
  goToPage(at);
  status(`${r.count} page${r.count === 1 ? "" : "s"} from \u201c${got.name}\u201d put in from page ${at + 1}. (Ctrl+Z undoes it.)`);
}
// bytes saved as a file of their own (not this document): where the person says
async function saveOther(bytes, name) {
  if (android()) {
    const r = toAndroid(bytes, "", name);
    if (r === "picker") { androidSaving = "other"; status("Choose where to save it\u2026"); }
    else status(r === "ok" ? "Saved." : "Couldn't save: " + r);
    return;
  }
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      status("Saved as \u201c" + h.name + "\u201d.");
    } catch (e) { if (e.name !== "AbortError") status("Couldn't save: " + e.message); }
    return;
  }
  download(bytes, name);
  status("Saved to Downloads as \u201c" + name + "\u201d.");
}
const stemOf = () => (doc.name || "Pages").replace(/\.pdf$/i, "");
async function extractPages() {
  if (!doc.open) return;
  const l = chosenPagesList();
  if (!l.length) { status("Tick the pages to extract first."); return; }
  const r = await call("extract", { list: l });
  const name = `${stemOf()} - ${l.length === 1 ? "page " + (l[0] + 1) : "pages " + (l[0] + 1) + "-" + (l[l.length - 1] + 1)}.pdf`;
  await saveOther(new Uint8Array(r.bytes), name);
}
// printing: the chosen pages (ticked in Organise Pages, or several in the Pages panel), else the whole document
async function printPages() {
  if (!doc.open) return;
  const l = ORG.open ? orgChosen() : thumbSel.size > 1 ? chosenPagesList() : [];
  const bytes = l.length ? new Uint8Array((await call("extract", { list: l })).bytes) : await saveBytes();
  const name = l.length ? `${stemOf()} (${pagesWord(l)})` : stemOf();
  if (android() && window.RPBridge.printBegin) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const b64 = btoa(bin);
    const id = window.RPBridge.printBegin(name);
    for (let i = 0; i < b64.length; i += 512 * 1024) window.RPBridge.printChunk(id, b64.slice(i, i + 512 * 1024));
    const r = window.RPBridge.printCommit(id);
    status(r === "ok" ? `Printing ${l.length ? pagesWord(l) : "the document"}: choose the printer\u2026` : "Couldn't print: " + r);
    return;
  }
  // (a browser: the PDF in a frame of its own, printed from there; if the browser won't, opened to print)
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  f.src = url;
  document.body.append(f);
  let done = false;
  setTimeout(() => { if (!done) { done = true; f.remove(); window.open(url, "_blank"); status("The PDF is open in a tab of its own: print it from there."); } }, 5000);
  f.onload = () => {
    if (done) return;
    done = true;
    try { f.contentWindow.focus(); f.contentWindow.print(); status(`Printing ${l.length ? pagesWord(l) : "the document"}\u2026`); }
    catch (e) { window.open(url, "_blank"); status("The PDF is open in a tab of its own: print it from there."); }
    setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 120000);
  };
}

// ------------------------------------------------------------------ (0.2.0) Organise Pages: the whole document as a grid
const ORG = { open: false, sel: new Set(), anchor: -1, obs: null };
function orgChosen() { return [...ORG.sel].filter((k) => k < doc.pages.length).sort((a, b) => a - b); }
// the pages' size in the grid: the one chosen, else 150 (two across on a narrow screen)
function orgW() {
  const set = +prefs.get("orgW", 0);
  const dflt = innerWidth < 760 ? Math.max(80, Math.min(150, Math.floor((innerWidth - 20 - 10) / 2) - 24)) : 150;
  return Math.max(80, Math.min(360, set || dflt));
}
function orgOpen() {
  if (!doc.open || ORG.open) return;
  closeMenu();
  ORG.open = true;
  ORG.sel = new Set(thumbSel.size > 1 ? thumbSel : []);
  ORG.anchor = -1;
  const o = $("organise");
  o.style.setProperty("--statush", $("status").offsetHeight + "px");
  o.hidden = false;
  orgBars();
  orgBuild();
  const on = document.querySelector(`#oggrid .og[data-page="${current}"]`);
  if (on) on.scrollIntoView({ block: "center" });
  status("Organise Pages: tap pages to tick them (Shift+click for a run), then use the bar below. Hold a page, then drag it, to move it. Done or Esc: back to the page.");
}
function orgClose() {
  if (!ORG.open) return;
  ORG.open = false;
  $("organise").hidden = true;
  const l = orgChosen();
  thumbSel.clear(); l.forEach((k) => thumbSel.add(k));
  showThumbSel();
  if (l.length) goToPage(l[0]);
  status("");
}
function orgCount() {
  const n = ORG.sel.size, all = doc.pages.length;
  $("ogcount").textContent = n ? `${n} of ${all} chosen` : `${all} page${all === 1 ? "" : "s"}`;
  document.querySelectorAll("#ogbar button[data-needs]").forEach((b) => { b.disabled = !n; });
}
function orgShowSel() { document.querySelectorAll("#oggrid .og").forEach((d) => d.classList.toggle("sel", ORG.sel.has(+d.dataset.page))); orgCount(); }
function orgChooseWhere(f) { ORG.sel = new Set(); doc.pages.forEach((_, k) => { if (f(k)) ORG.sel.add(k); }); orgShowSel(); }
function orgBars() {
  const pills = $("ogpills");
  if (!pills.children.length) {
    const pill = (t, tip, fn) => { const b = el("button", null, t); b.title = tip; b.onclick = fn; pills.append(b); };
    pill("All", "Tick every page", () => orgChooseWhere(() => true));
    pill("None", "Untick every page", () => orgChooseWhere(() => false));
    pill("Odd", "Tick pages 1, 3, 5\u2026", () => orgChooseWhere((k) => k % 2 === 0));
    pill("Even", "Tick pages 2, 4, 6\u2026", () => orgChooseWhere((k) => k % 2 === 1));
    pill("To the End", "From the first ticked page (or page 1) to the last", () => { const l = orgChosen(), from = l.length ? l[0] : 0; orgChooseWhere((k) => k >= from); });
    pill("Range\u2026", "Tick pages by number: 3-10, 15", async () => {
      const a = await ask({ title: "Choose pages", text: `Pages to tick (for example 3-10, 15; of ${doc.pages.length}):`, input: "text", value: "", ok: "Tick" });
      if (!a || a === true) return;
      const want = new Set();
      for (const part of String(a).split(/[,;\s]+/).filter(Boolean)) {
        const m = /^(\d+)\s*[-\u2013]\s*(\d+)$/.exec(part);
        if (m) { let x = +m[1], y = +m[2]; if (x > y) [x, y] = [y, x]; for (let k = x; k <= y; k++) want.add(k - 1); }
        else if (+part > 0) want.add(+part - 1);
      }
      orgChooseWhere((k) => want.has(k));
    });
    document.querySelector("#organise [data-og=undo]").innerHTML = ICONS.undo;
    document.querySelector("#organise [data-og=redo]").innerHTML = ICONS.redo;
    document.querySelector("#organise [data-og=undo]").onclick = () => undo(false);
    document.querySelector("#organise [data-og=redo]").onclick = () => undo(true);
    document.querySelector("#organise [data-og=done]").onclick = orgClose;
    const bar = $("ogbar");
    const btn = (icon, t, tip, fn, needs) => { const b = el("button"); b.innerHTML = ICONS[icon] + `<span>${t}</span>`; b.title = tip; b.dataset.og = icon; if (needs) b.dataset.needs = 1; b.onclick = fn; bar.append(b); };
    btn("rotl", "Rotate Left", "Turn the ticked pages to the left", () => rotatePages(-90), true);
    btn("rotr", "Rotate Right", "Turn the ticked pages to the right", () => rotatePages(90), true);
    btn("rot180", "Turn 180\u00b0", "Turn the ticked pages upside down", () => rotatePages(180), true);
    btn("trash", "Delete", "Delete the ticked pages", deletePages, true);
    btn("duplicate", "Duplicate", "Copies of the ticked pages, after the last of them", duplicatePages, true);
    btn("blankpage", "Blank Page", "A blank page after the last ticked page (or at the end)", insertBlankPage, false);
    btn("insertfile", "Insert Pages", "Pages from another PDF, after the last ticked page (or at the end)", insertPagesFrom, false);
    btn("moveto", "Move To\u2026", "The ticked pages to go before a page you say", movePagesAsk, true);
    btn("extract", "Extract\u2026", "The ticked pages saved as a PDF of their own", extractPages, true);
    btn("picture", "As Pictures\u2026", "Save the ticked pages (or the page in view) as pictures, PNG or JPEG", savePagesAsPictures, false);
    btn("print", "Print\u2026", "Print the ticked pages (or all, when none are ticked)", printPages, false);
    const sz = el("label", "ogsize");
    sz.append(document.createTextNode("Size"));
    const r = el("input"); r.type = "range"; r.min = 80; r.max = 360; r.step = 10; r.value = orgW(); r.id = "ogsize";
    r.oninput = () => { prefs.set("orgW", +r.value); orgBuild(); };
    sz.append(r); bar.append(sz);
  }
  $("ogsize").value = orgW();
}
function orgBuild() {
  const g = $("oggrid"), keep = g.scrollTop, W = orgW();
  g.style.setProperty("--ogw", W + "px");
  g.innerHTML = "";
  if (ORG.obs) ORG.obs.disconnect();
  ORG.obs = new IntersectionObserver((ents) => ents.forEach(async (en) => {
    if (!en.isIntersecting || en.target.dataset.done) return;
    en.target.dataset.done = 1;
    const k = +en.target.dataset.page, p = doc.pages[k];
    if (!p) return;
    const fitW = Math.min(W, W * 1.32 * p.w / p.h);
    const sc = (fitW / p.w) * Math.min(window.devicePixelRatio || 1, 2);
    try {
      const r = await call("render", { n: k, scale: sc });
      const c = document.createElement("canvas");
      c.width = r.w; c.height = r.h;
      c.style.width = fitW + "px"; c.style.height = (fitW * p.h / p.w) + "px";
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
      const ph = en.target.querySelector(".ph");
      if (ph) ph.replaceWith(c);
    } catch (e) { /* (closed meanwhile) */ }
  }), { root: g, rootMargin: "400px" });
  doc.pages.forEach((p, k) => {
    const d = el("div", "og" + (ORG.sel.has(k) ? " sel" : ""));
    d.dataset.page = k;
    const card = el("div", "card"), ph = el("div", "ph");
    const fitW = Math.min(W, W * 1.32 * p.w / p.h);
    ph.style.width = fitW + "px"; ph.style.height = (fitW * p.h / p.w) + "px";
    card.append(ph);
    d.append(card, el("span", "tick"), el("span", "num", String(k + 1)));
    g.append(d);
    ORG.obs.observe(d);
  });
  g.scrollTop = keep;
  orgCount();
}
// a tap (or click) ticks or unticks; Shift+click ticks a run; a finger held still picks the page up (a buzz), the
// mouse after a small move: dragged, the ticked pages (or this one) go where it's let go; a quick stroke scrolls
(() => {
  const g = $("oggrid");
  let st = null, flick = 0;
  function dropAt(x, y) {
    const items = [...g.querySelectorAll(".og")];
    for (let k = 0; k < items.length; k++) {
      const r = items[k].getBoundingClientRect();
      if (y < r.top - 7) return k;                                  // (a row above this one)
      if (y <= r.bottom + 7 && x < r.left + r.width / 2) return k;
    }
    return items.length;
  }
  function showDrop(i) {
    const items = [...g.querySelectorAll(".og")];
    let line = document.querySelector(".ogdrop"); if (!line) { line = el("div", "ogdrop"); document.body.append(line); }
    const ref = items[Math.min(i, items.length - 1)];
    if (!ref) return;
    const r = ref.getBoundingClientRect(), x = i >= items.length ? r.right + 5 : r.left - 9;
    Object.assign(line.style, { left: x + "px", top: r.top + "px", height: r.height + "px" });
  }
  function begin(p) {
    st.drag = true;
    const k = st.k;
    st.list = ORG.sel.has(k) ? orgChosen() : [k];
    st.list.forEach((j) => { const d = g.querySelector(`.og[data-page="${j}"]`); if (d) d.classList.add("dragging"); });
    const gh = el("div", "ogghost"), c = g.querySelector(`.og[data-page="${k}"] canvas`);
    if (c) { const cc = document.createElement("canvas"); cc.width = c.width; cc.height = c.height; cc.getContext("2d").drawImage(c, 0, 0); gh.append(cc); }
    if (st.list.length > 1) gh.append(el("div", "num", st.list.length + " pages"));
    document.body.append(gh); st.ghost = gh;
    move(p);
  }
  function move(p) {
    st.px = p.clientX; st.py = p.clientY;
    st.ghost.style.left = p.clientX - 55 + "px"; st.ghost.style.top = p.clientY - 40 + "px";
    st.to = dropAt(p.clientX, p.clientY); showDrop(st.to);
    if (st.hx == null) { st.hx = p.clientX; st.hy = p.clientY; }
    if (!st.moved && Math.hypot(p.clientX - st.hx, p.clientY - st.hy) > 8) st.moved = true;
    const r = g.getBoundingClientRect(), zone = Math.min(50, r.height * 0.12);
    st.scroll = !st.moved ? 0 : p.clientY < r.top + zone ? -12 : p.clientY > r.bottom - zone ? 12 : 0;
    if (st.scroll && !st.timer) st.timer = setInterval(() => { if (!st) return; g.scrollTop += st.scroll; st.to = dropAt(st.px, st.py); showDrop(st.to); }, 16);
    if (!st.scroll && st.timer) { clearInterval(st.timer); st.timer = null; }
  }
  function end(drop) {
    if (!st) return null;
    const s = st; st = null;
    clearTimeout(s.hold); if (s.timer) clearInterval(s.timer);
    if (s.ghost) s.ghost.remove();
    const line = document.querySelector(".ogdrop"); if (line) line.remove();
    if (s.drag) {
      g.querySelectorAll(".og.dragging").forEach((d) => d.classList.remove("dragging"));
      if (drop && s.px != null) {
        const before = dropAt(s.px, s.py);
        const { order, moved } = orderBefore(s.list, before);
        if (!order.every((v, i) => v === i)) { ORG.sel = new Set(s.list); applyOrder(order, moved); }
      }
    }
    return s;
  }
  g.addEventListener("contextmenu", (e) => { if (e.target.closest(".og")) e.preventDefault(); }, true);
  g.addEventListener("pointerdown", (e) => {
    const d = e.target.closest(".og"); if (!d || e.button > 0) return;
    cancelAnimationFrame(flick);
    st = { k: +d.dataset.page, x: e.clientX, y: e.clientY, touch: e.pointerType !== "mouse", id: e.pointerId, ly: e.clientY, lt: performance.now(), v: 0, shift: e.shiftKey };
    if (st.touch) {
      try { g.setPointerCapture(e.pointerId); } catch (er) { /* none */ }
      st.hold = setTimeout(() => { if (!st || st.scrolling) return; st.held = true; haptic(); begin({ clientX: st.x, clientY: st.y }); }, 380);
    }
  });
  g.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const far = Math.hypot(e.clientX - st.x, e.clientY - st.y);
    if (!st.drag) {
      if (st.touch) {
        if (!st.scrolling && far > 10) { st.scrolling = true; clearTimeout(st.hold); }
        if (st.scrolling) { const now = performance.now(), dy = e.clientY - st.ly; g.scrollTop -= dy; st.v = 0.8 * (dy / Math.max(1, now - st.lt)) + 0.2 * st.v; st.ly = e.clientY; st.lt = now; }
        return;
      }
      if (far > 6) { try { g.setPointerCapture(e.pointerId); } catch (er) { /* none */ } begin(e); }
      return;
    }
    e.preventDefault(); move(e);
  });
  g.addEventListener("pointerup", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const s = end(true);
    if (s.scrolling) {
      let v = s.v * 16, last = performance.now();
      const go = (now) => { const dt = Math.min(40, now - last) / 16; last = now; g.scrollTop -= v * dt; v *= Math.pow(0.94, dt); if (Math.abs(v) > 0.4) flick = requestAnimationFrame(go); };
      if (Math.abs(v) > 1) flick = requestAnimationFrame(go);
      return;
    }
    if (s.drag && s.moved) return;
    // a tap: tick or untick (Shift+click: the run from the last ticked)
    const k = s.k;
    if (s.shift && ORG.anchor >= 0) { const a = Math.min(ORG.anchor, k), b = Math.max(ORG.anchor, k); for (let j = a; j <= b; j++) ORG.sel.add(j); }
    else if (ORG.sel.has(k)) ORG.sel.delete(k);
    else { ORG.sel.add(k); ORG.anchor = k; }
    orgShowSel();
  });
  g.addEventListener("pointercancel", () => end(false));
  document.addEventListener("touchmove", (e) => { if (st && (st.drag || st.scrolling)) e.preventDefault(); }, { passive: false });
  g.addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault(); prefs.set("orgW", Math.max(80, Math.min(360, orgW() + (e.deltaY < 0 ? 20 : -20)))); $("ogsize").value = orgW(); orgBuild(); }, { passive: false });
  // keys while organising: Esc (back), Delete, Ctrl+A, Ctrl + / −
  document.addEventListener("keydown", (e) => {
    if (!ORG.open || document.querySelector(".dialog, .ask") && document.querySelector(".dialog, .ask").offsetParent) return;
    const c = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!closeMenu()) orgClose(); return; }
    if (e.key === "Delete" && !c) { e.preventDefault(); e.stopPropagation(); if (ORG.sel.size) deletePages(); return; }
    if (c && (e.key === "a" || e.key === "A")) { e.preventDefault(); e.stopPropagation(); orgChooseWhere(() => true); return; }
    if (c && !e.altKey && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "\u2212")) { e.preventDefault(); e.stopPropagation(); prefs.set("orgW", Math.max(80, Math.min(360, orgW() + (e.key === "-" || e.key === "\u2212" ? -24 : 24)))); $("ogsize").value = orgW(); orgBuild(); }
  }, true);
})();

// ------------------------------------------------------------------ (0.2.1) pages saved as pictures, as the Debian version's File ▸ Save Pages as Pictures
// which pages, PNG or JPEG, how sharp (dpi); one page: one picture file; several: one zip of them (Android's save
// picker saves one file at a time)
function choicesDialog(title, rows, ok) {
  return new Promise((done) => {
    const a = $("ask");
    a.innerHTML = "";
    const box = el("div", "askbox");
    box.append(el("h3", null, title));
    const got = {};
    for (const r of rows) {
      const line = el("label", "askrow");
      line.append(el("span", null, r.label));
      const s = el("select");
      r.options.forEach(([v, t]) => { const o = el("option", null, t); o.value = v; s.append(o); });
      s.value = String(r.value);
      s.dataset.key = r.key;
      line.append(s);
      box.append(line);
      got[r.key] = s;
    }
    const btns = el("div", "askbtns");
    const finish = (v) => { a.hidden = true; a.innerHTML = ""; document.removeEventListener("keydown", key, true); done(v); };
    const c = el("button", null, "Cancel"); c.onclick = () => finish(null); btns.append(c);
    const go = el("button", "go", ok);
    go.onclick = () => finish(Object.fromEntries(Object.entries(got).map(([k, s]) => [k, s.value])));
    btns.append(go);
    box.append(btns);
    a.append(box);
    a.hidden = false;
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
      else if (e.key === "Enter" && e.target.tagName !== "SELECT") { e.preventDefault(); e.stopPropagation(); go.click(); }
    };
    document.addEventListener("keydown", key, true);
    go.focus();
  });
}
async function pagePicture(k, dpi, type) {
  const r = await call("render", { n: k, scale: dpi / 72 });
  const c = document.createElement("canvas");
  c.width = r.w; c.height = r.h;
  const g = c.getContext("2d");
  if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
  const im = new ImageData(new Uint8ClampedArray(r.data), r.w, r.h);
  if (type === "image/jpeg") { const t = document.createElement("canvas"); t.width = r.w; t.height = r.h; t.getContext("2d").putImageData(im, 0, 0); g.drawImage(t, 0, 0); }
  else g.putImageData(im, 0, 0);
  const blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("The picture was too big to make: try a lower sharpness."))), type, 0.92));
  c.width = c.height = 0;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: r.w, h: r.h };
}
async function savePagesAsPictures() {
  if (!doc.open) return;
  const ticked = ORG.open ? orgChosen() : thumbSel.size ? [...thumbSel].filter((k) => k < doc.pages.length).sort((a, b) => a - b) : [];
  const whichOpts = [["all", `Every page (${doc.pages.length})`]];
  if (ticked.length) whichOpts.push(["chosen", ORG.open ? `The ticked pages (${ticked.length})` : `The pages chosen in the Pages panel (${ticked.length})`]);
  whichOpts.push(["view", `The page in view (page ${current + 1})`]);
  const v = await choicesDialog("Save Pages as Pictures", [
    { key: "which", label: "Pages", value: ticked.length ? "chosen" : "view", options: whichOpts },
    { key: "fmt", label: "As", value: prefs.get("picFmt", "png"), options: [["png", "PNG (sharpest; for text)"], ["jpeg", "JPEG (smaller; for photos)"]] },
    { key: "dpi", label: "Sharpness", value: prefs.get("picDpi", 150), options: [[72, "72 dpi (screen)"], [100, "100 dpi"], [150, "150 dpi"], [200, "200 dpi"], [300, "300 dpi (print)"], [600, "600 dpi"]] },
  ], "Save");
  if (!v) return;
  prefs.set("picFmt", v.fmt); prefs.set("picDpi", +v.dpi);
  const list = v.which === "all" ? doc.pages.map((_, k) => k) : v.which === "chosen" ? ticked : [current];
  const type = v.fmt === "jpeg" ? "image/jpeg" : "image/png", ext = v.fmt === "jpeg" ? "jpg" : "png", dpi = +v.dpi;
  const files = [];
  try {
    for (const k of list) {
      status(`Making the picture of page ${k + 1}${list.length > 1 ? ` (${files.length + 1} of ${list.length})` : ""}\u2026`);
      const p = await pagePicture(k, dpi, type);
      files.push([`${baseName()} - page ${k + 1}.${ext}`, p.bytes, p]);
    }
  } catch (e) { await ask({ title: "Save Pages as Pictures", text: e.message, cancel: null }); status(""); return; }
  if (files.length === 1) {
    await saveOut(files[0][1], files[0][0], type);
    if (!android()) status(`Page ${list[0] + 1} saved as a picture: ${files[0][2].w} \u00d7 ${files[0][2].h} pixels (${dpi} dpi).`);
    return;
  }
  await saveOut(zip(files.map(([n, b]) => [n, b])), `${baseName()} - pages as pictures.zip`, "application/zip");
  if (!android()) status(`${files.length} pages saved as pictures (${dpi} dpi), together in \u201c${baseName()} - pages as pictures.zip\u201d.`);
}
