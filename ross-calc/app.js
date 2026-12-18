// Ross Calc (web) 1.10.0: a tiny spreadsheet for quick sums. The same features as the desktop program:
// sums with or without =, tap-to-point formulas, Σ, fill down/right, bold and shade, undo, dark mode,
// adjustable columns and rows, kept until you clear it, and (Chrome or Edge on a computer) Float: its own small
// window on top of other windows.
import { COLS, ROWS, colName, refName, parseRef, parseArea, asNumber, showNumber, CalcError, formulaBody,
  Sheet, shiftFormula, canPoint, FUNCTION_LIST, completeBrackets, sumSuggestion, commandFormula, commandSuggestions,
  preview, commandText, showPercent, moveRefs } from "./engine.js?v=1.10.0";
import { writeXLSX, readXLSX, readCSV, SHADE_RGB } from "./xlsx.js?v=1.10.0";

const VERSION = "1.10.0";
const STORE = "ross-calc";
const STD_W = 84;               // 1.8.2: smaller, to suit a calculator-sized window
const SHADES = [["yellow", "Yellow", "#FFF2A8"], ["green", "Green", "#D4EDC9"], ["blue", "Blue", "#D6E6FA"],
  ["pink", "Pink", "#F9D5DF"], ["orange", "Orange", "#FDDDB8"], ["grey", "Grey", "#E4E4E4"]];
const SHADE_KEYS = SHADES.map((s) => s[0]);

const $ = (id) => document.getElementById(id);
const suggestEl = document.getElementById("suggest");
const app = $("app"), bar = $("bar"), namebox = $("namebox"), formula = $("formula"), gridwrap = $("gridwrap"),
  grid = $("grid"), editor = $("celledit"), status = $("status"), dialog = $("dialog");
const doc = () => app.ownerDocument;           // the page, or the floating window
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const S = {
  sheet: new Sheet(), fmt: new Map(), widths: new Array(COLS).fill(STD_W), heights: new Map(),
  dark: false, pt: 14, cur: [0, 0], anchor: [0, 0], undo: [], redo: [], editing: null, point: null, copied: null, moving: null, freeze: 0,
  list: { id: "", name: "My List" },          // 1.8.2: the named list in this window
};
const key = (r, c) => r * 100 + c;
const cells = [];                   // cells[r][c]: the <td>
const rowHeads = [], colHeads = [];
let colEls = [];

// ------------------------------------------------------------------ building the grid
function build() {
  const cg = grid.querySelector("colgroup"), thead = grid.querySelector("thead"), tbody = grid.querySelector("tbody");
  cg.innerHTML = "";
  const rc = document.createElement("col");
  rc.className = "rowheadcol";
  cg.append(rc);
  colEls = [];
  for (let c = 0; c < COLS; c++) { const col = document.createElement("col"); cg.append(col); colEls.push(col); }
  const hr = document.createElement("tr");
  const corner = document.createElement("th");
  corner.className = "corner";
  corner.title = "Choose every cell";
  hr.append(corner);
  for (let c = 0; c < COLS; c++) {
    const th = document.createElement("th");
    th.className = "ch";
    th.dataset.c = c;
    th.textContent = colName(c);
    const h = document.createElement("span");
    h.className = "cresize";
    h.dataset.c = c;
    h.title = "Drag to make the column wider or narrower; double-click to fit";
    th.append(h);
    if (c > 0) {                       // the left side of the line belongs to the column before
      const l = document.createElement("span");
      l.className = "cresize l";
      l.dataset.c = c - 1;
      th.append(l);
    }
    hr.append(th);
    colHeads.push(th);
  }
  thead.append(hr);
  const frag = document.createDocumentFragment();
  for (let r = 0; r < ROWS; r++) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.className = "rh";
    th.dataset.r = r;
    th.textContent = r + 1;
    const h = document.createElement("span");
    h.className = "rresize";
    h.dataset.r = r;
    th.append(h);
    if (r > 0) {
      const t = document.createElement("span");
      t.className = "rresize t";
      t.dataset.r = r - 1;
      th.append(t);
    }
    tr.append(th);
    rowHeads.push(th);
    const row = [];
    for (let c = 0; c < COLS; c++) {
      const td = document.createElement("td");
      td.dataset.r = r;
      td.dataset.c = c;
      tr.append(td);
      row.push(td);
    }
    cells.push(row);
    frag.append(tr);
  }
  tbody.append(frag);
}

function applySizes() {
  app.style.setProperty("--pt", S.pt + "px");
  app.style.setProperty("--rowh", Math.round(S.pt * 2.25) + "px");
  app.style.setProperty("--rowhead", Math.round(S.pt * 3) + "px");
  grid.querySelector("col.rowheadcol").style.width = Math.round(S.pt * 3) + "px";
  let total = Math.round(S.pt * 3);
  S.widths.forEach((w, c) => { colEls[c].style.width = w + "px"; total += w; });
  grid.style.width = total + "px";
  for (let r = 0; r < ROWS; r++) {
    const h = S.heights.get(r);
    cells[r][0].parentElement.style.height = h ? h + "px" : "";
    if (h) for (const el of cells[r][0].parentElement.children) el.style.height = h + "px";
    else for (const el of cells[r][0].parentElement.children) el.style.height = "";
  }
  applyFreeze();
  if (S.editing) placeEditor();
}

function applyLook() {
  app.classList.toggle("dark", S.dark);
  doc().body.classList.toggle("dark", S.dark);
  document.body.classList.toggle("dark", S.dark);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = S.dark ? "#26272B" : "#3584E4";
}

// ------------------------------------------------------------------ showing the cells
const shown = new Set();            // cells that show something (text or format)

function renderCell(r, c) {
  const td = cells[r][c];
  let [text, isNum, err] = S.sheet.shown(r, c);
  const f = S.fmt.get(key(r, c)) || {};
  if (f.pct && isNum) {                          // 1.8.2: shown as a percentage
    try { const v = S.sheet.value(r, c); if (typeof v === "number") text = showPercent(v); } catch (e) { /* shown as is */ }
  }
  if (td.textContent !== text) td.textContent = text;
  td.classList.toggle("num", isNum);
  td.classList.toggle("err", err);
  td.classList.toggle("b", !!f.b);
  for (const k of SHADE_KEYS) td.classList.toggle("sh-" + k, f.bg === k);
  const raw = S.sheet.get(r, c);
  td.title = raw && formulaBody(raw) !== null ? raw : "";
  if (text || f.b || f.bg || f.pct) shown.add(key(r, c)); else shown.delete(key(r, c));
}

function refresh(extra = []) {
  S.sheet.cache.clear();
  const keys = new Set([...S.sheet.raw.keys(), ...S.fmt.keys(), ...shown, ...extra.map(([r, c]) => key(r, c))]);
  for (const k of keys) renderCell(Math.floor(k / 100), k % 100);
}

// ------------------------------------------------------------------ choosing cells
function area() {
  const [ar, ac] = S.anchor, [cr, cc] = S.cur;
  return [Math.min(ar, cr), Math.min(ac, cc), Math.max(ar, cr), Math.max(ac, cc)];
}
function chosenCells() {
  const [r1, c1, r2, c2] = area(), out = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push([r, c]);
  return out;
}

let painted = { sel: [], cur: null, heads: [] };
function paintSelection() {
  for (const td of painted.sel) td.classList.remove("sel");
  if (painted.cur) painted.cur.classList.remove("cur");
  for (const th of painted.heads) th.classList.remove("on");
  painted = { sel: [], cur: null, heads: [] };
  const [r1, c1, r2, c2] = area();
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { cells[r][c].classList.add("sel"); painted.sel.push(cells[r][c]); }
  const cur = cells[S.cur[0]][S.cur[1]];
  cur.classList.add("cur");
  painted.cur = cur;
  for (let c = c1; c <= c2; c++) { colHeads[c].classList.add("on"); painted.heads.push(colHeads[c]); }
  for (let r = r1; r <= r2; r++) { rowHeads[r].classList.add("on"); painted.heads.push(rowHeads[r]); }
  updateBar();
}

function select(r, c, extend = false) {
  if (S.suggest && !S.editing) hideSuggest();
  r = Math.max(0, Math.min(ROWS - 1, r));
  c = Math.max(0, Math.min(COLS - 1, c));
  S.cur = [r, c];
  if (!extend) S.anchor = [r, c];
  paintSelection();
  ensureVisible(r, c);
  saveSoon();
}
function selectArea(r1, c1, r2, c2) {
  S.anchor = [r2, c2];
  S.cur = [r1, c1];
  S.anchor = [r2, c2];
  paintSelection();
  ensureVisible(r1, c1);
}

// ------------------------------------------------------------------ frozen rows (1.10.0)
// The top rows (headings) stay in place under the column letters while the rest scroll beneath them, with a
// line under the last. ⋮ ▸ Freeze Top Row, or the cell menu's Freeze Rows Above Here; kept with the list and
// in XLSX files (LibreOffice and Excel open them frozen too).
let frozenRows = [];
function frozenHeight() {
  let h = 0;
  for (let r = 0; r < S.freeze; r++) h += cells[r][0].parentElement.offsetHeight;
  return h;
}
function applyFreeze() {
  for (const tr of frozenRows) {
    tr.classList.remove("frozen", "frozenlast");
    for (const el of tr.children) el.style.top = "";
  }
  frozenRows = [];
  if (!S.freeze) { grid.classList.remove("hasfrozen"); return; }
  let top = grid.tHead.offsetHeight;
  for (let r = 0; r < S.freeze && r < ROWS; r++) {
    const tr = cells[r][0].parentElement;
    tr.classList.add("frozen");
    for (const el of tr.children) el.style.top = top + "px";
    top += tr.offsetHeight;
    frozenRows.push(tr);
  }
  frozenRows[frozenRows.length - 1].classList.add("frozenlast");
  grid.classList.add("hasfrozen");
}
function setFreeze(n) {
  if (S.editing) endEdit(true);
  S.freeze = Math.max(0, Math.min(20, n | 0));
  applyFreeze();
  if (S.editing) placeEditor();
  status.textContent = S.freeze ? (S.freeze === 1 ? "The top row stays in place" : `The top ${S.freeze} rows stay in place`)
    + " (⋮ ▸ Freeze Top Row, or the cell menu, to undo it)" : "No rows frozen";
  saveSoon();
}
const toggleFreeze = () => setFreeze(S.freeze ? 0 : 1);
const freezeHere = () => setFreeze(S.cur[0]);
// a frozen cell being typed in stays where it shows
gridwrap.addEventListener("scroll", () => { if (S.editing && S.editing.r < S.freeze) placeEditor(); }, { passive: true });

function ensureVisible(r, c) {
  const td = cells[r][c], w = gridwrap;
  const headH = grid.tHead.offsetHeight + (r >= S.freeze ? frozenHeight() : 0), headW = Math.round(S.pt * 3);
  if (r < S.freeze) { /* always in view */ }
  else if (td.offsetTop - headH < w.scrollTop) w.scrollTop = td.offsetTop - headH;
  else if (td.offsetTop + td.offsetHeight > w.scrollTop + w.clientHeight) w.scrollTop = td.offsetTop + td.offsetHeight - w.clientHeight;
  if (td.offsetLeft - headW < w.scrollLeft) w.scrollLeft = td.offsetLeft - headW;
  else if (td.offsetLeft + td.offsetWidth > w.scrollLeft + w.clientWidth) w.scrollLeft = td.offsetLeft + td.offsetWidth - w.clientWidth;
}

function updateBar() {
  if (S.point) return;
  const [r1, c1, r2, c2] = area();
  if (doc().activeElement !== namebox)
    namebox.value = r1 === r2 && c1 === c2 ? refName(r1, c1) : refName(r1, c1) + ":" + refName(r2, c2);
  const [r, c] = S.cur;
  if (!S.editing && doc().activeElement !== formula) formula.value = S.sheet.get(r, c);
  $("b-bold").classList.toggle("on", !!(S.fmt.get(key(r, c)) || {}).b);
  const vals = [];
  const chosen = chosenCells();
  for (const [rr, cc] of chosen) {
    if (!S.sheet.get(rr, cc)) continue;
    try { const v = S.sheet.value(rr, cc); if (typeof v === "number") vals.push(v); } catch (e) { /* an error cell */ }
  }
  if (vals.length && chosen.length > 1) {
    const sum = vals.reduce((a, b) => a + b, 0);
    status.textContent = `Sum: ${showNumber(round(sum, 10))}     Average: ${showNumber(round(sum / vals.length, 4))}     Count: ${vals.length}`;
  } else if (vals.length === 1) status.textContent = "Value: " + showNumber(vals[0]);
  else status.textContent = app.clientWidth < 480 ? "Type 40+50, or A1+B1, SUM(B:B)"
    : "Type a sum (40+50) or a formula:  A1+B1-C1    SUM(A1:A10)    SUM(B:B)";
  status.style.whiteSpace = "pre";
}
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

// ------------------------------------------------------------------ changing cells (each change can be undone)
function commit(r, c, text) {
  S.point = null;
  hideSuggest();
  // now/today -> the date as words; addcol -> =SUM(B2:B5); =SUM(B2:B5 -> =SUM(B2:B5)
  text = commandText(text) || commandFormula(S.sheet, r, c, text) || completeBrackets(text);
  const old = S.sheet.get(r, c);
  if (text === old) { updateBar(); return; }
  S.undo.push([{ k: "raw", r, c, v: old }]);
  S.redo = [];
  S.sheet.set(r, c, text);
  refresh([[r, c]]);
  updateBar();
  saveSoon();
}

function setMany(changes) {          // [[r, c, text]] as one step
  const step = [];
  for (const [r, c, text] of changes) {
    const old = S.sheet.get(r, c);
    if (old !== text) { step.push({ k: "raw", r, c, v: old }); S.sheet.set(r, c, text); }
  }
  if (!step.length) return;
  S.undo.push(step);
  S.redo = [];
  refresh(step.map((s) => [s.r, s.c]));
  updateBar();
  saveSoon();
}

function setFormats(changes) {       // [[r, c, {b, bg}]] as one step
  const step = [];
  for (const [r, c, f] of changes) {
    const k = key(r, c), old = S.fmt.get(k) || {};
    const nf = {};
    if (f.b) nf.b = true;
    if (f.bg) nf.bg = f.bg;
    if (f.pct) nf.pct = true;
    if (JSON.stringify(old) !== JSON.stringify(nf)) {
      step.push({ k: "fmt", r, c, v: { ...old } });
      if (nf.b || nf.bg || nf.pct) S.fmt.set(k, nf); else S.fmt.delete(k);
    }
  }
  if (!step.length) return;
  S.undo.push(step);
  S.redo = [];
  refresh(step.map((s) => [s.r, s.c]));
  updateBar();
  saveSoon();
}

// 1.9.0: contents and formats as one step (a move, or a paste that brings its bold and shade):
// [[r, c, text, fmt]]; text or fmt left undefined is not changed
function setCells(changes) {
  const step = [];
  for (const [r, c, text, f] of changes) {
    if (text !== undefined) {
      const old = S.sheet.get(r, c);
      if (old !== text) { step.push({ k: "raw", r, c, v: old }); S.sheet.set(r, c, text); }
    }
    if (f !== undefined) {
      const k = key(r, c), old = S.fmt.get(k) || {}, nf = {};
      if (f.b) nf.b = true;
      if (f.bg) nf.bg = f.bg;
      if (f.pct) nf.pct = true;
      if (JSON.stringify(old) !== JSON.stringify(nf)) {
        step.push({ k: "fmt", r, c, v: { ...old } });
        if (nf.b || nf.bg || nf.pct) S.fmt.set(k, nf); else S.fmt.delete(k);
      }
    }
  }
  if (!step.length) return;
  S.undo.push(step);
  S.redo = [];
  refresh(step.map((s) => [s.r, s.c]));
  updateBar();
  saveSoon();
}

function swap(src, dst) {
  if (!src.length) return;
  const step = src.pop(), back = [];
  for (const s of step) {
    if (s.k === "raw") { back.push({ ...s, v: S.sheet.get(s.r, s.c) }); S.sheet.set(s.r, s.c, s.v); }
    else {
      const k = key(s.r, s.c);
      back.push({ ...s, v: { ...(S.fmt.get(k) || {}) } });
      if (s.v.b || s.v.bg || s.v.pct) S.fmt.set(k, { ...s.v }); else S.fmt.delete(k);
    }
  }
  dst.push(back);
  refresh(step.map((s) => [s.r, s.c]));
  select(step[0].r, step[0].c);
  saveSoon();
}
const undo = () => { if (!S.editing) swap(S.undo, S.redo); };
const redo = () => { if (!S.editing) swap(S.redo, S.undo); };

// ------------------------------------------------------------------ typing in a cell
function placeEditor() {
  const [r, c] = [S.editing.r, S.editing.c], td = cells[r][c];
  editor.style.left = td.offsetLeft + "px";
  // a frozen row shows where it's stuck, not where it would be (1.10.0)
  editor.style.top = (r < S.freeze ? td.getBoundingClientRect().top - gridwrap.getBoundingClientRect().top - gridwrap.clientTop
    + gridwrap.scrollTop : td.offsetTop) + "px";
  editor.style.width = Math.max(td.offsetWidth + 1, 90) + "px";
  editor.style.height = td.offsetHeight + 1 + "px";
  editor.classList.toggle("b", !!(S.fmt.get(key(r, c)) || {}).b);
}

function startEdit(text = null, mode = "edit") {
  const [r, c] = S.cur;
  if (S.editing) return;
  S.editing = { r, c, mode };
  S.point = null;
  ensureVisible(r, c);
  placeEditor();
  editor.hidden = false;
  editor.value = text === null ? S.sheet.get(r, c) : text;
  formula.value = editor.value;
  // 1.8.6: opened for typing over with nothing typed yet (a tablet keyboard's key comes in before its letter):
  // the entry stays in view, in the cell and on the formula line, until a letter replaces it
  editor.placeholder = formula.placeholder = mode === "enter" && text === "" ? S.sheet.get(r, c) : "";
  editor.focus({ preventScroll: true });
  const n = editor.value.length;
  editor.setSelectionRange(n, n);
  maybeSuggest(editor);
}

// ------------------------------------------------------------------ suggestions under the cell (1.5.0, 1.8.2)
// = in an empty cell under a column of numbers: =SUM of them. A word as it is typed (addcol, avg row, max…): the
// formulas it can stand for here, each with what it comes to. Tap one; Enter takes the first only for = or a whole
// word (so a label such as "Maximum" or "Address" is never turned into a sum); ↓ ↑ choose; Esc puts them away.
function maybeSuggest(ed) {
  const [r, c] = ed === editor && S.editing ? [S.editing.r, S.editing.c] : S.cur;
  const v = ed.value;
  let items = [], enter = -1;
  if (v.trim() === "=" && !S.sheet.get(r, c)) {
    const f = sumSuggestion(S.sheet, r, c);
    if (f) { items = [{ formula: f }]; enter = 0; }
  } else {
    items = commandSuggestions(S.sheet, r, c, v);
    if (items.length && items[0].exact) enter = 0;
  }
  if (!items.length) { hideSuggest(); return; }
  S.suggest = { ed, items, r, c, sel: enter };
  renderSuggest();
}

function renderSuggest() {
  const sg = S.suggest;
  suggestEl.innerHTML = "";
  sg.items.forEach((it, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sg" + (i === sg.sel ? " on" : "");
    if (it.name) {
      const top = document.createElement("div");
      top.className = "sg-top";
      const n = document.createElement("b");
      n.textContent = it.name;
      const d = document.createElement("span");
      d.className = "sg-desc";
      d.textContent = it.desc;
      top.append(n, d);
      b.append(top);
    }
    const bottom = document.createElement("div");
    bottom.className = "sg-f";
    const value = preview(S.sheet, it.formula);
    bottom.textContent = it.formula + (value !== "" ? "  =  " + value : "") +
      (it.count ? `   \u00b7 ${it.count} number${it.count === 1 ? "" : "s"}` : "");
    b.append(bottom);
    if (i === sg.sel) { const k = document.createElement("span"); k.className = "k"; k.textContent = "\u21B5"; b.append(k); }
    b.addEventListener("mousedown", (e) => e.preventDefault());       // the typing keeps its place
    b.addEventListener("click", () => { S.suggest.sel = i; acceptSuggest(false); });
    suggestEl.append(b);
  });
  suggestEl.hidden = false;
  const td = cells[sg.r][sg.c];
  let top = td.offsetTop + td.offsetHeight + 3;
  if (top + suggestEl.offsetHeight > gridwrap.scrollTop + gridwrap.clientHeight) top = td.offsetTop - suggestEl.offsetHeight - 3;
  const left = Math.max(gridwrap.scrollLeft + 2, Math.min(td.offsetLeft, gridwrap.scrollLeft + gridwrap.clientWidth - suggestEl.offsetWidth - 4));
  suggestEl.style.left = left + "px";
  suggestEl.style.top = Math.max(gridwrap.scrollTop + 2, top) + "px";
}
function hideSuggest() { S.suggest = null; suggestEl.hidden = true; }
function moveSuggest(d) {
  const sg = S.suggest;
  if (!sg) return false;
  const n = sg.items.length;
  sg.sel = sg.sel < 0 ? (d > 0 ? 0 : n - 1) : (sg.sel + d + n) % n;
  renderSuggest();
  return true;
}
function acceptSuggest(move) {
  const sg = S.suggest;
  if (!sg || sg.sel < 0) return false;
  const text = sg.items[sg.sel].formula;
  hideSuggest();
  if (sg.ed === editor && S.editing) { editor.value = text; endEdit(true, move ? 1 : 0, 0); }
  else {
    commit(sg.r, sg.c, text);
    formula.blur();
    gridwrap.focus({ preventScroll: true });
    select(sg.r + (move ? 1 : 0), sg.c);
  }
  return true;
}
suggestEl.addEventListener("pointerdown", (e) => e.stopPropagation());

function endEdit(save, dr = 0, dc = 0) {
  if (!S.editing) return;
  const { r, c, mode } = S.editing;
  const text = editor.value;
  editor.placeholder = formula.placeholder = "";
  // 1.8.5: typing over a cell that ends with nothing typed keeps the cell as it was (a tablet keyboard can send a
  // stray key as a filled cell is tapped; that must never wipe it). Delete, or the cell menu, still clears a cell.
  if (mode === "enter" && text === "") save = false;
  if (save && (dr || dc) && S.lastPointer === "touch") {
    // 1.8.2, on a tablet: the next cell is ready to type in, and the keyboard stays up
    S.editing = null;
    S.point = null;
    clearPointed();
    hideSuggest();
    commit(r, c, text);
    select(r + dr, c + dc);
    const [nr, nc] = S.cur;
    S.editing = { r: nr, c: nc, mode: "edit" };
    placeEditor();
    editor.value = S.sheet.get(nr, nc);
    formula.value = editor.value;
    const n = editor.value.length;
    editor.setSelectionRange(n, n);
    updateBar();
    return;
  }
  S.editing = null;
  S.point = null;
  clearPointed();
  hideSuggest();
  editor.hidden = true;
  if (save) commit(r, c, text); else updateBar();
  gridwrap.focus({ preventScroll: true });
  if (dr || dc) select(S.cur[0] + dr, S.cur[1] + dc);
  else updateBar();
}

editor.addEventListener("input", () => { S.point = null; clearPointed(); formula.value = editor.value; maybeSuggest(editor); });
editor.addEventListener("keydown", (e) => {
  const k = e.key;
  if (k === "Enter" && S.suggest && S.suggest.sel >= 0) { e.preventDefault(); acceptSuggest(true); }
  else if ((k === "ArrowDown" || k === "ArrowUp") && S.suggest) { e.preventDefault(); moveSuggest(k === "ArrowDown" ? 1 : -1); }
  else if (k === "Escape" && S.suggest) { e.preventDefault(); hideSuggest(); }
  else if (k === "Enter") { e.preventDefault(); endEdit(true, e.shiftKey ? -1 : 1, 0); }
  else if (k === "Tab") { e.preventDefault(); endEdit(true, 0, e.shiftKey ? -1 : 1); }
  else if (k === "Escape") { e.preventDefault(); endEdit(false); }
  else if (S.editing && S.editing.mode === "enter" && !e.shiftKey && !e.ctrlKey &&
           ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(k)) {
    e.preventDefault();
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
    endEdit(true, d[0], d[1]);
  }
});
editor.addEventListener("blur", () => {
  // tapping a toolbar button keeps the typing (buttons don't take the focus); anywhere else saves it
  setTimeout(() => { if (S.editing && doc().activeElement !== editor && !S.point) endEdit(true); }, 0);
});

// ------------------------------------------------------------------ the formula line
formula.addEventListener("input", () => { S.point = null; clearPointed(); maybeSuggest(formula); });
formula.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && S.suggest && S.suggest.sel >= 0) { e.preventDefault(); acceptSuggest(true); }
  else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && S.suggest) { e.preventDefault(); moveSuggest(e.key === "ArrowDown" ? 1 : -1); }
  else if (e.key === "Escape" && S.suggest) { e.preventDefault(); hideSuggest(); }
  else if (e.key === "Enter") {
    e.preventDefault();
    const [r, c] = S.cur;
    commit(r, c, formula.value);
    gridwrap.focus({ preventScroll: true });
    select(r + 1, c);
  } else if (e.key === "Escape") {
    e.preventDefault();
    S.point = null;
    clearPointed();
    formula.value = S.sheet.get(...S.cur);
    gridwrap.focus({ preventScroll: true });
  }
});
formula.addEventListener("focus", () => {
  if (S.editing) {                      // carry on in the long line
    const { r, c, mode } = S.editing;
    // 1.8.7: opened for typing over with nothing typed yet: the bar edits the entry itself, not an empty line
    const t = mode === "enter" && editor.value === "" ? S.sheet.get(r, c) : editor.value;
    editor.placeholder = formula.placeholder = "";
    S.editing = null;
    editor.hidden = true;
    S.cur = [r, c];
    formula.value = t;
  }
});
const formulaEdited = () => formula.value !== S.sheet.get(...S.cur);

// ------------------------------------------------------------------ the place box
namebox.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const a = parseArea(namebox.value);
    gridwrap.focus({ preventScroll: true });
    if (a) { S.anchor = [a[2], a[3]]; S.cur = [a[0], a[1]]; paintSelection(); ensureVisible(a[0], a[1]); }
    else updateBar();
  } else if (e.key === "Escape") { e.preventDefault(); gridwrap.focus(); updateBar(); }
});
namebox.addEventListener("focus", () => namebox.select());

// ------------------------------------------------------------------ pointing at cells while typing a formula
function pointingLine() {
  const lines = [];
  if (S.editing) lines.push(editor);
  if (doc().activeElement === formula && formulaEdited()) lines.push(formula);
  for (const ed of lines) {
    if (S.point && S.point.ed === ed) return ed;
    if (canPoint(ed.value, ed.selectionStart)) return ed;
  }
  return null;
}

let pointedEls = [];
function clearPointed() { for (const td of pointedEls) td.classList.remove("pointed"); pointedEls = []; }
function showPointed(r1, c1, r2, c2) {
  clearPointed();
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { cells[r][c].classList.add("pointed"); pointedEls.push(cells[r][c]); }
  namebox.value = r1 === r2 && c1 === c2 ? refName(r1, c1) : refName(r1, c1) + ":" + refName(r2, c2);
  if (S.point && S.point.ed !== formula) formula.value = S.point.ed.value;
}

function pointAt(ed, r, c) {
  const name = refName(r, c);
  let t = ed.value, start;
  if (S.point && S.point.ed === ed) { start = S.point.start; t = t.slice(0, start) + t.slice(start + S.point.len); }
  else start = ed.selectionStart;
  ed.value = t.slice(0, start) + name + t.slice(start);
  ed.setSelectionRange(start + name.length, start + name.length);
  hideSuggest();
  S.point = { ed, start, len: name.length, from: [r, c] };
  showPointed(r, c, r, c);
}
function pointDrag(r, c) {
  const p = S.point;
  if (!p) return;
  const [a, b] = p.from;
  const r1 = Math.min(a, r), c1 = Math.min(b, c), r2 = Math.max(a, r), c2 = Math.max(b, c);
  const name = r1 === r2 && c1 === c2 ? refName(r1, c1) : refName(r1, c1) + ":" + refName(r2, c2);
  const t = p.ed.value;
  p.ed.value = t.slice(0, p.start) + name + t.slice(p.start + p.len);
  p.ed.setSelectionRange(p.start + name.length, p.start + name.length);
  p.len = name.length;
  showPointed(r1, c1, r2, c2);
}

// ------------------------------------------------------------------ pointer: cells
const cellAt = (x, y) => {
  const el = doc().elementFromPoint(x, y);
  const td = el && el.closest && el.closest("td");
  return td && td.dataset.r !== undefined ? [+td.dataset.r, +td.dataset.c] : null;
};

let drag = null;     // {kind: "cells"|"point"|"cols"|"rows"|"colsize"|"rowsize", ...}
let touch = null;    // a finger on a cell: a tap chooses, a drag scrolls

gridwrap.addEventListener("pointerdown", (e) => {
  S.lastPointer = e.pointerType;
  const t = e.target;
  if (e.button !== 0) return;
  if (t === editor) return;
  if (t.classList.contains("cresize")) return startColSize(e, +t.dataset.c);
  if (t.classList.contains("rresize")) return startRowSize(e, +t.dataset.r);
  const td = t.closest("td"), th = t.closest("th");
  if (td) {
    const r = +td.dataset.r, c = +td.dataset.c;
    const ed = pointingLine();
    if (ed) {                                       // put the cell's name in the formula being typed
      e.preventDefault();
      pointAt(ed, r, c);
      drag = { kind: "point" };
      gridwrap.setPointerCapture(e.pointerId);
      return;
    }
    if (S.editing) endEdit(true);
    // 1.8.7: a change made on the formula line is kept when another cell is tapped (not only with Enter)
    else if (doc().activeElement === formula && formulaEdited()) commit(...S.cur, formula.value);
    if (e.pointerType === "touch") { touch = { x: e.clientX, y: e.clientY, r, c, id: e.pointerId }; return; }
    e.preventDefault();
    if (S.moving) { moveTo(r, c); return; }       // 1.9.0: Move…, then a click where they go
    if (doc().activeElement !== gridwrap) gridwrap.focus({ preventScroll: true });
    select(r, c, e.shiftKey);
    drag = { kind: "cells" };
    gridwrap.setPointerCapture(e.pointerId);
    return;
  }
  if (th) {
    e.preventDefault();
    if (S.editing) endEdit(true);
    gridwrap.focus({ preventScroll: true });
    if (th.classList.contains("corner")) { S.anchor = [ROWS - 1, COLS - 1]; S.cur = [0, 0]; paintSelection(); return; }
    if (th.classList.contains("ch")) {
      const c = +th.dataset.c;
      if (e.shiftKey) { S.anchor = [ROWS - 1, S.anchor[1]]; S.cur = [0, c]; }
      else { S.anchor = [ROWS - 1, c]; S.cur = [0, c]; }
      paintSelection();
      drag = { kind: "cols", from: e.shiftKey ? S.anchor[1] : c };
    } else {
      const r = +th.dataset.r;
      if (e.shiftKey) { S.anchor = [S.anchor[0], COLS - 1]; S.cur = [r, 0]; }
      else { S.anchor = [r, COLS - 1]; S.cur = [r, 0]; }
      paintSelection();
      drag = { kind: "rows", from: e.shiftKey ? S.anchor[0] : r };
    }
    gridwrap.setPointerCapture(e.pointerId);
  }
});

gridwrap.addEventListener("pointermove", (e) => {
  if (touch && e.pointerId === touch.id && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 10) touch = null;
  if (!drag) return;
  if (drag.kind === "colsize") return moveColSize(e);
  if (drag.kind === "rowsize") return moveRowSize(e);
  const el = doc().elementFromPoint(e.clientX, e.clientY);
  if (!el) return;
  if (drag.kind === "cols" || drag.kind === "rows") {
    const th = el.closest("th"), td = el.closest("td");
    const hit = th || td;
    if (!hit) return;
    if (drag.kind === "cols" && hit.dataset.c !== undefined) {
      const c = +hit.dataset.c;
      S.anchor = [ROWS - 1, drag.from]; S.cur = [0, c]; paintSelection();
    } else if (drag.kind === "rows" && hit.dataset.r !== undefined) {
      const r = +hit.dataset.r;
      S.anchor = [drag.from, COLS - 1]; S.cur = [r, 0]; paintSelection();
    }
    return;
  }
  const at = cellAt(e.clientX, e.clientY);
  if (!at) return;
  if (drag.kind === "point") pointDrag(at[0], at[1]);
  else if (drag.kind === "cells" && (at[0] !== S.cur[0] || at[1] !== S.cur[1])) { S.cur = at; paintSelection(); }
});

gridwrap.addEventListener("pointerup", (e) => {
  if (touch && e.pointerId === touch.id) {
    const { r, c } = touch;
    touch = null;
    if (S.moving) { moveTo(r, c); return; }        // 1.9.0: Move…, then a tap where they go
    const [r1, c1, r2, c2] = area();
    const single = r1 === r2 && c1 === c2;
    if (single && S.cur[0] === r && S.cur[1] === c) startEdit(null, "edit");   // a second tap: type in it
    else if (!S.sheet.get(r, c)) { select(r, c); startEdit(null, "edit"); }    // 1.8.2: an empty cell: type at once
    else { select(r, c); gridwrap.focus({ preventScroll: true }); }
    return;
  }
  if (!drag) return;
  const kind = drag.kind;
  if (kind === "colsize") endColSize();
  else if (kind === "rowsize") endRowSize();
  drag = null;
  if (kind === "point" && S.point) S.point.ed.focus({ preventScroll: true });
  if (kind === "cells") { ensureVisible(...S.cur); updateBar(); }
});
gridwrap.addEventListener("pointercancel", () => { touch = null; if (drag && drag.kind === "colsize") endColSize(); drag = null; });

gridwrap.addEventListener("dblclick", (e) => {
  const t = e.target;
  if (t.classList.contains("cresize")) { fit(true, +t.dataset.c, +t.dataset.c); return; }
  if (t.classList.contains("rresize")) { standard(false, +t.dataset.r, +t.dataset.r); return; }
  const td = t.closest("td");
  if (td && !S.editing) { select(+td.dataset.r, +td.dataset.c); startEdit(null, "edit"); }
});

// right-click (or press and hold on a tablet)
gridwrap.addEventListener("contextmenu", (e) => {
  const th = e.target.closest("th"), td = e.target.closest("td");
  if (e.target === editor) return;
  e.preventDefault();
  if (th && !th.classList.contains("corner")) return headerMenu(th, e.clientX, e.clientY);
  if (td) {
    const r = +td.dataset.r, c = +td.dataset.c;
    if (touch || e.pointerType === "touch" || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) {
      touch = null;
      select(r, c, true);                    // press and hold on a tablet: choose from the first cell to here
      return;
    }
    const [r1, c1, r2, c2] = area();
    if (r < r1 || r > r2 || c < c1 || c > c2) select(r, c);
    cellMenu(e.clientX, e.clientY, r, c);
  }
});

// ------------------------------------------------------------------ column widths and row heights
let lastHandle = { what: "", t: 0 };
function twice(what) {               // a double-click on a handle (the drag's capture takes the browser's own)
  const now = Date.now(), again = lastHandle.what === what && now - lastHandle.t < 450;
  lastHandle = { what: again ? "" : what, t: now };
  return again;
}
function startColSize(e, c) {
  e.preventDefault();
  e.stopPropagation();
  if (twice("c" + c)) { fit(true, c, c); return; }
  drag = { kind: "colsize", c, x: e.clientX, w: S.widths[c] };
  gridwrap.setPointerCapture(e.pointerId);
}
function moveColSize(e) {
  if (Math.abs(e.clientX - drag.x) > 3) lastHandle.what = "";      // a drag, not the first click of a double-click
  const w = Math.max(30, Math.min(1200, Math.round(drag.w + e.clientX - drag.x)));
  const [r1, c1, r2, c2] = area();
  const all = r1 === 0 && r2 === ROWS - 1 && drag.c >= c1 && drag.c <= c2;   // whole columns chosen: all of them
  for (let c = all ? c1 : drag.c; c <= (all ? c2 : drag.c); c++) S.widths[c] = w;
  applySizes();
}
function endColSize() { saveSoon(); }
function startRowSize(e, r) {
  e.preventDefault();
  e.stopPropagation();
  if (twice("r" + r)) { standard(false, r, r); return; }
  drag = { kind: "rowsize", r, y: e.clientY, h: S.heights.get(r) || cells[r][0].offsetHeight };
  gridwrap.setPointerCapture(e.pointerId);
}
function moveRowSize(e) {
  if (Math.abs(e.clientY - drag.y) > 3) lastHandle.what = "";
  const h = Math.max(16, Math.min(400, Math.round(drag.h + e.clientY - drag.y)));
  S.heights.set(drag.r, h);
  applySizes();
}
function endRowSize() { saveSoon(); }

let measurer = null;
function textWidth(text, bold) {
  measurer = measurer || document.createElement("canvas").getContext("2d");
  const fam = getComputedStyle(app).fontFamily;
  measurer.font = `${bold ? 700 : 400} ${S.pt}px ${fam}`;
  return measurer.measureText(text).width;
}
function fit(cols, lo, hi) {
  for (let i = lo; i <= hi; i++) {
    if (cols) {
      let w = textWidth(colName(i), true) + 20;
      for (const k of shown) {
        if (k % 100 !== i) continue;
        const r = Math.floor(k / 100), f = S.fmt.get(k) || {};
        w = Math.max(w, textWidth(cells[r][i].textContent, f.b) + 14);
      }
      S.widths[i] = Math.max(40, Math.ceil(w));
    } else S.heights.delete(i);
  }
  applySizes();
  saveSoon();
}
function standard(cols, lo, hi) {
  for (let i = lo; i <= hi; i++) { if (cols) S.widths[i] = STD_W; else S.heights.delete(i); }
  applySizes();
  saveSoon();
}
async function askSize(cols, lo, hi) {
  const now = cols ? S.widths[lo] : (S.heights.get(lo) || Math.round(S.pt * 2.25));
  const v = await ask(cols ? "Column Width" : "Row Height", (cols ? "Width" : "Height") + " in pixels:", now);
  if (v === null) return;
  const n = Math.max(cols ? 30 : 16, Math.min(1200, Math.round(+v)));
  if (!isFinite(n)) return;
  for (let i = lo; i <= hi; i++) { if (cols) S.widths[i] = n; else S.heights.set(i, n); }
  applySizes();
  saveSoon();
}

function headerMenu(th, x, y) {
  const cols = th.classList.contains("ch");
  const at = cols ? +th.dataset.c : +th.dataset.r;
  const [r1, c1, r2, c2] = area();
  let lo = cols ? c1 : r1, hi = cols ? c2 : r2;
  if (at < lo || at > hi) {
    lo = hi = at;
    if (cols) { S.anchor = [ROWS - 1, at]; S.cur = [0, at]; } else { S.anchor = [at, COLS - 1]; S.cur = [at, 0]; }
    paintSelection();
  }
  const which = cols ? (lo === hi ? colName(lo) : colName(lo) + "–" + colName(hi)) : (lo === hi ? lo + 1 : `${lo + 1}–${hi + 1}`);
  showMenu(x, y, cols ? [
    { label: `Column Width… (${which})`, act: () => askSize(true, lo, hi) },
    { label: "Fit to Contents", act: () => fit(true, lo, hi) },
    { label: "Standard Width", act: () => standard(true, lo, hi) },
    "-",
    { label: "All Columns Standard Width", act: () => standard(true, 0, COLS - 1) },
  ] : [
    { label: `Row Height… (${which})`, act: () => askSize(false, lo, hi) },
    { label: "Standard Height", act: () => standard(false, lo, hi) },
    "-",
    { label: "All Rows Standard Height", act: () => standard(false, 0, ROWS - 1) },
  ]);
}

function cellMenu(x, y, r = S.cur[0], c = S.cur[1]) {
  showMenu(x, y, [
    // 1.8.8: the pressed cell's entry, ready to change (on a tablet: press and hold, then Edit)
    { label: "Edit", key: "F2", act: () => { select(r, c); startEdit(null, "edit"); } },
    "-",
    { label: "Cut", key: "Ctrl+X", act: () => copyCells(true) },
    { label: "Copy", key: "Ctrl+C", act: () => copyCells(false) },
    { label: "Paste", key: "Ctrl+V", act: pasteFromMenu },
    { label: "Move\u2026", act: startMove },
    "-",
    S.freeze ? { label: "Unfreeze the Top Rows", act: () => setFreeze(0) }
      : S.cur[0] > 0 ? { label: S.cur[0] === 1 ? "Freeze the Top Row" : `Freeze Rows 1\u2013${S.cur[0]} (Above Here)`, act: freezeHere }
      : { label: "Freeze the Top Row", act: () => setFreeze(1) },
    { label: "Bold", key: "Ctrl+B", act: toggleBold },
    { label: "Shade…", act: () => shadeMenu(x, y) },
    "-",
    { label: "Clear", key: "Delete", act: clearSelected },
    { label: "Clear Bold and Shade", act: clearFormatting },
  ]);
}

// ------------------------------------------------------------------ the keys
gridwrap.addEventListener("keydown", (e) => {
  if (e.target !== gridwrap) return;
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    PageDown: [Math.max(1, Math.floor(gridwrap.clientHeight / (S.pt * 2.25)) - 1), 0],
    PageUp: [-Math.max(1, Math.floor(gridwrap.clientHeight / (S.pt * 2.25)) - 1), 0] };
  if (moves[k] && !ctrl) {
    e.preventDefault();
    select(S.cur[0] + moves[k][0], S.cur[1] + moves[k][1], e.shiftKey);
    return;
  }
  if (k === "Home" && !ctrl) { e.preventDefault(); select(S.cur[0], 0, e.shiftKey); return; }
  if (k === "Home" && ctrl) { e.preventDefault(); select(0, 0); return; }
  if (k === "Enter") { e.preventDefault(); select(S.cur[0] + (e.shiftKey ? -1 : 1), S.cur[1]); return; }
  if (k === "Tab") { e.preventDefault(); select(S.cur[0], S.cur[1] + (e.shiftKey ? -1 : 1)); return; }
  if ((k === "Delete" || k === "Backspace") && !ctrl) { e.preventDefault(); clearSelected(); return; }
  if (k === "F2") { e.preventDefault(); startEdit(null, "edit"); return; }
  if (ctrl && !e.altKey && (k === "a" || k === "A")) { e.preventDefault(); S.anchor = [ROWS - 1, COLS - 1]; S.cur = [0, 0]; paintSelection(); return; }
  if (k.length === 1 && !ctrl && !e.altKey) {          // typing replaces the cell, as in any spreadsheet
    e.preventDefault();
    startEdit(k, "enter");
  } else if ((k === "Unidentified" || k === "Process" || e.isComposing) && !ctrl) {
    startEdit("", "enter");                              // a tablet keyboard: the letter lands in the cell's box
  }
});

// keys that work anywhere in Ross Calc
app.addEventListener("keydown", (e) => {
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  const inText = e.target === editor || e.target === formula || e.target === namebox;
  if (ctrl && !e.shiftKey && (k === "z" || k === "Z") && !inText) { e.preventDefault(); undo(); }
  else if (ctrl && ((k === "y" || k === "Y") || (e.shiftKey && (k === "z" || k === "Z"))) && !inText) { e.preventDefault(); redo(); }
  else if (ctrl && !e.shiftKey && (k === "b" || k === "B")) { e.preventDefault(); toggleBold(); }
  else if (ctrl && !e.shiftKey && (k === "d" || k === "D") && !inText) { e.preventDefault(); fillDown(); }
  else if (ctrl && !e.shiftKey && (k === "r" || k === "R") && !inText) { e.preventDefault(); fillRight(); }
  else if (ctrl && e.shiftKey && (k === "d" || k === "D")) { e.preventDefault(); toggleDark(); }
  else if (ctrl && (k === "=" || k === "+")) { e.preventDefault(); textSize(1); }
  else if (ctrl && (k === "-" || k === "_")) { e.preventDefault(); textSize(-1); }
  else if (ctrl && (k === "l" || k === "L")) { e.preventDefault(); namebox.focus(); }
  else if (e.altKey && (k === "=" || e.code === "Equal")) { e.preventDefault(); autoSum(); }
  else if (k === "F1") { e.preventDefault(); help(); }
  else if (ctrl && !e.shiftKey && (k === "o" || k === "O")) { e.preventDefault(); listsDialog(); }
  else if (ctrl && !e.shiftKey && (k === "f" || k === "F")) { e.preventDefault(); openFind(); }
  else if (ctrl && e.shiftKey && (k === "f" || k === "F")) { e.preventDefault(); if (findbar.hidden) openFind(); fillFilter(); filtersel.focus(); try { filtersel.showPicker(); } catch (er) { /* (older browsers: focused) */ } }
  else if (k === "F3" && e.target !== findtext) { e.preventDefault(); if (findbar.hidden) openFind(); else findStep(e.shiftKey ? -1 : 1); }
  else if (ctrl && e.shiftKey && (k === "s" || k === "S")) { e.preventDefault(); saveAsFile(); }
  else if (ctrl && !e.shiftKey && (k === "s" || k === "S")) { e.preventDefault(); saveToFile(); }
  else if (ctrl && !e.shiftKey && (k === "p" || k === "P")) { e.preventDefault(); printList(); }
});

// copy, cut and paste (the system's: Ctrl+C / Ctrl+X / Ctrl+V)
function tsv() {
  const [r1, c1, r2, c2] = area(), lines = [];
  for (let r = r1; r <= r2; r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) row.push(S.sheet.shown(r, c)[0]);
    lines.push(row.join("\t"));
  }
  return lines.join("\n");
}
function remember(text) {
  const [r1, c1, r2, c2] = area(), raw = [], fmt = [];
  for (let r = r1; r <= r2; r++) {
    const row = [], frow = [];
    for (let c = c1; c <= c2; c++) { row.push(S.sheet.get(r, c)); frow.push({ ...(S.fmt.get(key(r, c)) || {}) }); }
    raw.push(row); fmt.push(frow);
  }
  S.copied = { text, r1, c1, raw, fmt };       // 1.9.0: bold, shade and % go with it
}
gridwrap.addEventListener("copy", (e) => { if (e.target !== gridwrap) return; e.preventDefault(); const t = tsv(); e.clipboardData.setData("text/plain", t); remember(t); });
gridwrap.addEventListener("cut", (e) => { if (e.target !== gridwrap) return; e.preventDefault(); const t = tsv(); e.clipboardData.setData("text/plain", t); remember(t); clearSelected(); });
gridwrap.addEventListener("paste", (e) => { if (e.target !== gridwrap) return; e.preventDefault(); pasteText(e.clipboardData.getData("text/plain")); });

async function copyCells(cut) {
  const t = tsv();
  remember(t);
  try { await navigator.clipboard.writeText(t); } catch (err) { /* the copy here still works */ }
  if (cut) clearSelected();
}
async function pasteFromMenu() {
  let t = "";
  try { t = await navigator.clipboard.readText(); } catch (err) { t = S.copied ? S.copied.text : ""; }
  pasteText(t);
}
function pasteText(text) {
  if (!text) return;
  const [r0, c0, r2, c2] = area(), changes = [];
  const own = S.copied && S.copied.text === text.replace(/\r/g, "") ? S.copied : (S.copied && S.copied.text === text ? S.copied : null);
  if (own) {
    const h = own.raw.length, w = own.raw[0].length;
    const rows = h === 1 && w === 1 ? r2 - r0 + 1 : h, cols = h === 1 && w === 1 ? c2 - c0 + 1 : w;   // one cell over a block fills it
    for (let dr = 0; dr < rows; dr++) for (let dc = 0; dc < cols; dc++) {
      const r = r0 + dr, c = c0 + dc;
      if (r >= ROWS || c >= COLS) continue;
      const sr = own.r1 + (dr % h), sc = own.c1 + (dc % w);
      changes.push([r, c, shiftFormula(own.raw[dr % h][dc % w], r - sr, c - sc), own.fmt ? own.fmt[dr % h][dc % w] : undefined]);
    }
    setCells(changes);                           // 1.9.0: contents and their bold and shade, one Undo
    return;
  } else {
    text.replace(/\r/g, "").replace(/\n$/, "").split("\n").forEach((line, i) => line.split("\t").forEach((v, j) => {
      if (r0 + i < ROWS && c0 + j < COLS) changes.push([r0 + i, c0 + j, v.trim()]);
    }));
  }
  setMany(changes);
}

// ------------------------------------------------------------------ moving cells (1.9.0)
// Move…: the chosen cells are marked; the next click (or tap) on a cell moves them there, that cell
// becoming their top-left. Contents, bold, shade and % go with them, and the old place is emptied, as one
// Undo. Formulas that point into the moved cells follow them, as in a spreadsheet. Esc cancels.
let movePainted = [];
function paintMove() {
  for (const td of movePainted) td.classList.remove("moving");
  movePainted = [];
  if (!S.moving) return;
  const { r1, c1, r2, c2 } = S.moving;
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { cells[r][c].classList.add("moving"); movePainted.push(cells[r][c]); }
}
function moveEvent() { doc().dispatchEvent(new CustomEvent("rosscalc:move", { detail: { moving: !!S.moving } })); }
function startMove() {
  if (S.editing) endEdit(true);
  const [r1, c1, r2, c2] = area();
  S.moving = { r1, c1, r2, c2 };
  paintMove();
  status.textContent = (S.lastPointer === "touch" ? "Tap" : "Click") + " where they should go (their top-left cell). Esc cancels.";
  moveEvent();
}
function cancelMove() {
  if (!S.moving) return;
  S.moving = null;
  paintMove();
  updateBar();
  moveEvent();
}
function moveTo(tr, tc) {
  if (!S.moving) return;
  const { r1, c1, r2, c2 } = S.moving, h = r2 - r1 + 1, w = c2 - c1 + 1;
  S.moving = null;
  paintMove();
  tr = Math.max(0, Math.min(ROWS - h, tr));
  tc = Math.max(0, Math.min(COLS - w, tc));
  if (tr !== r1 || tc !== c1) {
    const to = new Map();
    for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
      to.set(key(tr + dr, tc + dc), [tr + dr, tc + dc, S.sheet.get(r1 + dr, c1 + dc), { ...(S.fmt.get(key(r1 + dr, c1 + dc)) || {}) }]);
    }
    const changes = [];
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!to.has(key(r, c))) changes.push([r, c, "", {}]);
    // formulas that point into the moved cells follow them (a total stays the total of the same cells)
    const dr = tr - r1, dc = tc - c1, follow = (t) => (t ? moveRefs(t, r1, c1, r2, c2, dr, dc) : t);
    for (const v of to.values()) v[2] = follow(v[2]);
    for (const k of [...S.sheet.raw.keys()]) {
      const r = Math.floor(k / 100), c = k % 100;
      if (to.has(k) || (r >= r1 && r <= r2 && c >= c1 && c <= c2)) continue;
      const t = S.sheet.get(r, c), nt = follow(t);
      if (nt !== t) changes.push([r, c, nt, undefined]);
    }
    setCells(changes.concat([...to.values()]));
  }
  S.anchor = [tr, tc];
  S.cur = [tr + h - 1, tc + w - 1];
  paintSelection();
  ensureVisible(tr, tc);
  moveEvent();
}
doc().addEventListener("keydown", (e) => { if (e.key === "Escape" && S.moving) { e.preventDefault(); e.stopPropagation(); cancelMove(); } }, true);

// ------------------------------------------------------------------ Σ, fx, =
function isNumberCell(r, c) {
  if (!S.sheet.get(r, c)) return false;
  try { return typeof S.sheet.value(r, c) === "number"; } catch (e) { return false; }
}
function autoSum() {
  if (S.editing) endEdit(true);
  const [r1, c1, r2, c2] = area();
  if (r1 !== r2 || c1 !== c2) {
    const ch = [];
    if (r2 > r1 || c1 === c2) { if (r2 + 1 < ROWS) for (let c = c1; c <= c2; c++) ch.push([r2 + 1, c, `=SUM(${refName(r1, c)}:${refName(r2, c)})`]); }
    else if (c2 + 1 < COLS) ch.push([r1, c2 + 1, `=SUM(${refName(r1, c1)}:${refName(r1, c2)})`]);
    setMany(ch);
    return;
  }
  const [r, c] = [r1, c1];
  let top = r;
  while (top - 1 >= 0 && isNumberCell(top - 1, c)) top--;
  if (top < r) return setMany([[r, c, `=SUM(${refName(top, c)}:${refName(r - 1, c)})`]]);
  let left = c;
  while (left - 1 >= 0 && isNumberCell(r, left - 1)) left--;
  if (left < c) return setMany([[r, c, `=SUM(${refName(r, left)}:${refName(r, c - 1)})`]]);
  formula.value = "=SUM()";
  formula.focus();
  formula.setSelectionRange(5, 5);
}
function activeLine() {
  if (S.editing) return editor;
  if (doc().activeElement === formula) return formula;
  return null;
}
function insertFunction(name) {
  let ed = activeLine();
  if (!ed) { ed = formula; formula.focus(); if (!formula.value.startsWith("=")) formula.value = "="; }
  let t = ed.value, pos = ed.selectionStart;
  if (!t.startsWith("=") && ed === formula && !formulaEdited()) { t = "="; pos = 1; }
  const ins = name + "(";
  ed.value = t.slice(0, pos) + ins + ")" + t.slice(pos);
  ed.focus();
  ed.setSelectionRange(pos + ins.length, pos + ins.length);
  S.point = null;
  if (ed === editor) formula.value = editor.value;
}
function startFormula() {
  if (S.editing) {
    if (!editor.value.startsWith("=")) editor.value = "=" + editor.value;
    editor.focus();
    maybeSuggest(editor);
    return;
  }
  if (matchMedia("(pointer: coarse)").matches) { startEdit("=", "edit"); return; }   // on a tablet: in the cell
  formula.value = "=";
  formula.focus();
  formula.setSelectionRange(1, 1);
  maybeSuggest(formula);
}

// ------------------------------------------------------------------ the quick signs × ÷ + − (1.8.0)
// Typing: the sign goes in where you are. Not typing: the cell opens with its contents and the sign after them
// (40 becomes 40+), ready for the next number or a tap on a cell.
function insertOp(op) {
  let ed = activeLine();
  if (!ed && doc().activeElement === formula) ed = formula;
  if (!ed) {
    const raw = S.sheet.get(...S.cur);
    startEdit(raw ? raw + op : "=", "edit");      // an empty cell: =, ready for a number or a tap on a cell
    S.point = null;
    return;
  }
  const t = ed.value, a = ed.selectionStart ?? t.length, b = ed.selectionEnd ?? a;
  ed.value = t.slice(0, a) + op + t.slice(b);
  ed.setSelectionRange(a + op.length, a + op.length);
  ed.focus({ preventScroll: true });
  S.point = null;
  clearPointed();
  hideSuggest();
  if (ed === editor) formula.value = editor.value;
}
for (const b of document.querySelectorAll("#opbar .op")) {
  b.addEventListener("mousedown", (e) => e.preventDefault());       // the typing keeps its place (and keyboard)
  b.addEventListener("pointerdown", (e) => { S.lastPointer = e.pointerType; });
  b.addEventListener("click", () => insertOp(b.dataset.op));
}

// ------------------------------------------------------------------ bold, shade, clear, fill
function toggleBold() {
  const ch = chosenCells();
  const make = !ch.every(([r, c]) => (S.fmt.get(key(r, c)) || {}).b);
  setFormats(ch.map(([r, c]) => [r, c, { ...(S.fmt.get(key(r, c)) || {}), b: make }]));
  if (S.editing) editor.classList.toggle("b", make);
}
function setShade(k) { setFormats(chosenCells().map(([r, c]) => [r, c, { ...(S.fmt.get(key(r, c)) || {}), bg: k }])); }
function clearFormatting() { setFormats(chosenCells().filter(([r, c]) => S.fmt.has(key(r, c))).map(([r, c]) => [r, c, {}])); }
function clearSelected() { setMany(chosenCells().filter(([r, c]) => S.sheet.get(r, c)).map(([r, c]) => [r, c, ""])); }
async function clearAll() {
  if (!S.sheet.raw.size && !S.fmt.size) return;
  const yes = await confirmBox("Clear All", "Clear every cell, with its bold and shade?",
    "Undo (Ctrl+Z, or ⋮ ▸ Undo) brings them back while Ross Calc is open.", "Clear All");
  if (!yes) return;
  const step = [];
  for (const [r, c, t] of S.sheet.entries()) step.push({ k: "raw", r, c, v: t });
  for (const [k, f] of S.fmt) step.push({ k: "fmt", r: Math.floor(k / 100), c: k % 100, v: { ...f } });
  S.sheet.raw.clear();
  S.sheet.cache.clear();
  S.fmt.clear();
  S.undo.push(step);
  S.redo = [];
  refresh();
  updateBar();
  saveSoon();
}
function fillDown() {
  let [r1, c1, r2, c2] = area();
  if (r1 === r2) { if (r1 === 0) return; r1--; }
  const ch = [];
  for (let c = c1; c <= c2; c++) { const raw = S.sheet.get(r1, c); for (let r = r1 + 1; r <= r2; r++) ch.push([r, c, shiftFormula(raw, r - r1, 0)]); }
  setMany(ch);
}
function fillRight() {
  let [r1, c1, r2, c2] = area();
  if (c1 === c2) { if (c1 === 0) return; c1--; }
  const ch = [];
  for (let r = r1; r <= r2; r++) { const raw = S.sheet.get(r, c1); for (let c = c1 + 1; c <= c2; c++) ch.push([r, c, shiftFormula(raw, 0, c - c1)]); }
  setMany(ch);
}

// ------------------------------------------------------------------ look and size
function toggleDark() { S.dark = !S.dark; applyLook(); saveSoon(); }
function textSize(step) {
  S.pt = Math.max(11, Math.min(26, S.pt + step));
  applySizes();
  saveSoon();
}

// ------------------------------------------------------------------ CSV
function saveCSV() {
  let maxR = -1, maxC = -1;
  for (const [r, c] of S.sheet.entries()) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  const q = (v) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  const lines = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) row.push(q(S.sheet.shown(r, c)[0]));
    lines.push(row.join(","));
  }
  const csv = lines.join("\r\n") + "\r\n";
  saveBytes(safeFile(S.list.name) + ".csv", "text/csv", new TextEncoder().encode("\uFEFF" + csv));   // \uFEFF: £ reads right in Excel
}

// ------------------------------------------------------------------ menus and dialogs
let openMenu = null;
function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
function showMenu(x, y, items, anchor = null) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "menu";
  m.setAttribute("role", "menu");
  for (const it of items) {
    if (it === "-") { m.append(document.createElement("hr")); continue; }
    const b = document.createElement("button");
    b.type = "button";
    if (it.check !== undefined) { const t = document.createElement("span"); t.className = "tick"; t.textContent = it.check ? "✓" : ""; b.append(t); }
    if (it.swatch) { const s = document.createElement("span"); s.className = "swatch"; s.style.background = it.swatch; b.append(s); }
    b.append(document.createTextNode(it.label));
    if (it.key) { const k = document.createElement("span"); k.className = "k"; k.textContent = isMac ? it.key.replace("Ctrl", "⌘") : it.key; b.append(k); }
    b.addEventListener("mousedown", (e) => e.preventDefault());        // the typing keeps its place
    b.addEventListener("click", () => { closeMenu(); it.act(); });
    m.append(b);
  }
  app.append(m);
  openMenu = m;
  const vw = doc().defaultView.innerWidth, vh = doc().defaultView.innerHeight;
  if (anchor) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 2; }
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(x, vw - w - 4)) + "px";
  m.style.top = Math.max(4, y + h > vh - 4 ? Math.max(4, y - h - (anchor ? anchor.offsetHeight + 4 : 0)) : y) + "px";
}
app.addEventListener("pointerdown", (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); }, true);
app.addEventListener("keydown", (e) => { if (e.key === "Escape" && openMenu) { e.stopPropagation(); closeMenu(); } }, true);

function shadeMenu(x, y, anchor) {
  showMenu(x, y, [...SHADES.map(([k, name, col]) => ({ label: name, swatch: col, act: () => setShade(k) })),
    "-", { label: "No Shade", act: () => setShade(null) }], anchor);
}

function moreMenu() {
  const items = [
    { label: "Lists\u2026 (open, new, rename, delete)", key: "Ctrl+O", act: listsDialog },
    { label: S.list.file ? `Save (to ${S.list.file.name})` : "Save (asks where, the first time)", key: "Ctrl+S", act: saveToFile },
    { label: "Save As\u2026 (to a new file: XLSX or CSV)", key: "Ctrl+Shift+S", act: saveAsFile },
    { label: "Open a File\u2026 (XLSX or CSV)", act: openFile },
    { label: "Print\u2026 (printer or PDF)", key: "Ctrl+P", act: printList },
    { label: "Find\u2026", key: "Ctrl+F", act: openFind },
    "-",
    { label: "Undo", key: "Ctrl+Z", act: undo },
    { label: "Redo", key: "Ctrl+Y", act: redo },
    "-",
    { label: "Fill Down (copy the top cell to the rest)", key: "Ctrl+D", act: fillDown },
    { label: "Fill Right", key: "Ctrl+R", act: fillRight },
    "-",
    { label: "Clear Chosen Cells", key: "Delete", act: clearSelected },
    { label: "Clear Bold and Shade", act: clearFormatting },
    { label: "Clear All…", act: clearAll },
    "-",
    { label: "Freeze Top Row", check: S.freeze > 0, act: toggleFreeze },
    { label: "Dark Mode", key: "Ctrl+Shift+D", check: S.dark, act: toggleDark },
    { label: "Larger Text", key: "Ctrl+=", act: () => textSize(1) },
    { label: "Smaller Text", key: "Ctrl+−", act: () => textSize(-1) },
  ];
  if (canFloat()) items.push({ label: floatWin ? "Bring Back from Floating" : "Float (on top of other windows)", act: toggleFloat });
  items.push("-", { label: "Save a CSV Copy\u2026 (what the cells show)", act: saveCSV },
    { label: "How to Use It", key: "F1", act: help });
  showMenu(0, 0, items, $("b-more"));
}

function openDialog(build) {
  return new Promise((resolve) => {
    dialog.innerHTML = "";
    build(dialog, (v) => { dialog.close(); resolve(v); });
    dialog.onclose = () => resolve(null);
    dialog.showModal();
  });
}
function confirmBox(title, text, more, yesLabel) {
  return openDialog((d, done) => {
    d.innerHTML = `<h2></h2><p class="t"></p><p class="m" style="opacity:.75"></p><div class="row"><button class="no">Cancel</button><button class="danger yes"></button></div>`;
    d.querySelector("h2").textContent = title;
    d.querySelector(".t").textContent = text;
    d.querySelector(".m").textContent = more;
    d.querySelector(".yes").textContent = yesLabel;
    d.querySelector(".yes").onclick = () => done(true);
    d.querySelector(".no").onclick = () => done(false);
  });
}
function ask(title, label, value) {
  return openDialog((d, done) => {
    d.innerHTML = `<h2></h2><p><label><span></span><br><input type="number" min="1" max="1200"></label></p><div class="row"><button class="no">Cancel</button><button class="go yes">OK</button></div>`;
    d.querySelector("h2").textContent = title;
    d.querySelector("label span").textContent = label;
    const inp = d.querySelector("input");
    inp.value = value;
    d.querySelector(".yes").onclick = () => done(inp.value);
    d.querySelector(".no").onclick = () => done(null);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); done(inp.value); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  });
}
function askText(title, label, value) {
  return openDialog((d, done) => {
    d.innerHTML = `<h2></h2><p><label><span></span><br><input type="text" class="wide" maxlength="60"></label></p><div class="row"><button class="no">Cancel</button><button class="go yes">OK</button></div>`;
    d.querySelector("h2").textContent = title;
    d.querySelector("label span").textContent = label;
    const inp = d.querySelector("input");
    inp.value = value;
    d.querySelector(".yes").onclick = () => done(inp.value.trim() || null);
    d.querySelector(".no").onclick = () => done(null);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); done(inp.value.trim() || null); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  });
}
function help() {
  openDialog((d, done) => {
    d.innerHTML = `<h2>How to Use Ross Calc</h2><pre></pre><div class="row"><button class="go">OK</button></div>`;
    d.querySelector("pre").textContent =
      "Type in a cell and press Enter (down) or Tab (across). On a tablet: tap a cell, tap it again to type.\n" +
      "Numbers can have £, commas or % (£1,250.50, 15%). A1+10% is A1 with 10% added; A1-10% takes 10% off.\n\n" +
      "Type a sum straight in: 40+50 shows 90 (the = is optional).\n" +
      "   4x5, 12×3, 100÷4 and £40+£12.50 work too.\n" +
      "   =A1+B1-C1        add and take away cells\n" +
      "   SUM(A1:A10)      add up a range;  SUM(B:B) the whole column B\n" +
      "   AVERAGE  MIN  MAX  COUNT  ROUND(A1; 2)  ABS\n" +
      "While typing a formula, tap or click a cell (or drag across cells) to put its name in.\n" +
      "= in an empty cell under a column of numbers offers =SUM(…) of them: tap it, or press Enter.\n" +
      "Words that become formulas (kept up to date): addcol, addrow (add up every number in the column above, the row to the left),\n" +
      "   avgcol, avgrow, maxcol, maxrow, mincol, minrow, countcol, countrow. \"add col\", \"average row\" work too;\n" +
      "   from three letters a list shows what each comes to: tap one.\n" +
      "A bracket left open is closed for you: =SUM(B2:B5 becomes =SUM(B2:B5).\n\n" +
      "× ÷ + − at the bottom put the sign in (40 becomes 40+; an empty cell starts with =): then type a number, or tap a cell.\n" +
      "x works as × too (4x5, A1xB1); A1+B1 and B2×B3 need no =.\n" +
      "Shortcut words: now (date and time), today (date); addr, addl, addu (or adda), addb: add every number to the\n" +
      "   right, left, above, below. % : A1 then B1, tap % for A1 as a percentage of B1; or % a sum, or a number.\n" +
      "Lists (⋮ ▸ Lists, or tap the list's name at the bottom): New, Open, Save As, Rename, Delete; each saves itself.\n" +
      "Find: Ctrl+F (or ⋮ ▸ Find); Enter for the next one, Esc to close.\n" +
      "Filter (Ctrl+Shift+F, or the list by Find): choose a name from the left column (Amazon…) to see only its rows, with their total; Ctrl+P then prints just those. All rows: everything again.\n" +
      "Save (Ctrl+S) writes over the list's own file; Save As (Ctrl+Shift+S) picks a new one (XLSX or CSV); Open a File reads XLSX or CSV as a new list. Print: Ctrl+P.\n" +
      "Σ (Alt+=): add up the numbers above (or to the left); with several cells chosen, totals go below them.\n" +
      "Choose several cells: drag across them (Shift+click), or on a tablet tap the first and press and hold the last.\n" +
      "Ctrl+D fill down, Ctrl+R fill right (formulas follow: A1 becomes A2).\n" +
      "Ctrl+B bold; ▧ shade. Delete clears what is in the chosen cells; Ctrl+Z undo.\n" +
      "Columns: drag the line between two letters; double-click it to fit; right-click (or press and hold) the letters for a set width. Rows the same.\n" +
      "⋮ ▸ Dark Mode (Ctrl+Shift+D); Ctrl+= / Ctrl+− larger or smaller text.\n" +
      (canFloat() ? "⧉ Float: Ross Calc in its own small window, on top of other windows.\n" : "") +
      "\nEverything is kept on this device, also after closing, until you clear it.\n" +
      (window.RossCalcAndroid ? "Resize the window by its edges; Ross Calc opens at that size next time.\n"
        : "To have it on the tablet's home screen: Chrome ⋮ ▸ Add to home screen.\n") + "\nRoss Calc " + VERSION;
    d.querySelector("button").onclick = () => done(true);
  });
}

// ------------------------------------------------------------------ Float: its own window, on top of the others
let floatWin = null;
const canFloat = () => "documentPictureInPicture" in window;
async function toggleFloat() {
  if (floatWin) { floatWin.close(); return; }
  if (S.editing) endEdit(true);
  closeMenu();
  const w = Math.max(320, Math.min(app.offsetWidth, 560)), h = Math.max(360, Math.min(app.offsetHeight, 640));
  const pw = await documentPictureInPicture.requestWindow({ width: w, height: h });
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const l = pw.document.createElement("link");
    l.rel = "stylesheet";
    l.href = link.href;
    pw.document.head.append(l);
  }
  pw.document.title = "Ross Calc";
  pw.document.body.append(app);
  pw.document.body.classList.toggle("dark", S.dark);
  document.body.classList.add("floating");
  floatWin = pw;
  $("b-float").classList.add("on");
  pw.addEventListener("pagehide", () => {
    document.body.prepend(app);
    document.body.classList.remove("floating");
    floatWin = null;
    $("b-float").classList.remove("on");
    closeMenu();
    gridwrap.focus({ preventScroll: true });
  });
  gridwrap.focus({ preventScroll: true });
}
$("b-back").addEventListener("click", () => { if (floatWin) floatWin.close(); });

// ------------------------------------------------------------------ the buttons
for (const b of bar.querySelectorAll(".tool")) b.addEventListener("mousedown", (e) => e.preventDefault());
$("b-fx").addEventListener("click", () => showMenu(0, 0, FUNCTION_LIST.map(([f, tip]) => ({ label: `${f}  –  ${tip}`, act: () => insertFunction(f) })), $("b-fx")));
$("b-sum").addEventListener("click", autoSum);
$("b-pct").addEventListener("click", percentButton);
$("b-list").addEventListener("click", listsDialog);
$("b-eq").addEventListener("click", startFormula);
$("b-bold").addEventListener("click", toggleBold);
$("b-shade").addEventListener("click", () => shadeMenu(0, 0, $("b-shade")));
$("b-more").addEventListener("click", moreMenu);
if (canFloat()) { $("b-float").hidden = false; $("b-float").addEventListener("click", toggleFloat); }

// ------------------------------------------------------------------ keeping it: named lists (1.8.0)
// Each list ("Anthropic credit", "Gas & electricity"…) is kept on this device by itself and saves itself as you type;
// the Lists menu opens, makes, copies (Save As), renames and deletes them. Settings (dark, text size) are for all.
const LISTS = "ross-calc-lists", SETTINGS = "ross-calc-settings", LISTKEY = (id) => "ross-calc-list:" + id;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { status.textContent = "Couldn't keep this on the device: " + e.message; return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* fine */ } },
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function readIndex() {
  const ix = store.get(LISTS);
  return ix && Array.isArray(ix.lists) ? ix : { current: "", lists: [] };
}
function writeIndex(ix) { store.set(LISTS, ix); }

function listData() {
  return {
    version: 1, app: "Ross Calc " + VERSION, name: S.list.name,
    cells: Object.fromEntries([...S.sheet.entries()].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([r, c, t]) => [refName(r, c), t])),
    widths: Object.fromEntries(S.widths.map((w, c) => [colName(c), w]).filter(([, w]) => w !== STD_W)),
    heights: Object.fromEntries([...S.heights].sort((a, b) => a[0] - b[0]).map(([r, h]) => [String(r + 1), h])),
    format: Object.fromEntries([...S.fmt].sort((a, b) => a[0] - b[0]).map(([k, f]) => [refName(Math.floor(k / 100), k % 100), f])),
    current: refName(...S.cur),
    freeze: S.freeze || 0,                                    // 1.10.0: rows kept in place at the top
    file: S.list.file || null, saved: S.list.saved || "",     // 1.8.2: the file it saves to, and what it held then
  };
}
// what the list holds, to tell whether it has changed since it was last saved to its file
function contentSig() {
  const d = listData();
  const sig = [d.cells, d.format, d.widths, d.heights];
  if (d.freeze) sig.push(d.freeze);                  // (so lists saved before 1.10.0 don't look changed)
  return JSON.stringify(sig);
}
function applyListData(data) {
  S.sheet = new Sheet();
  S.fmt = new Map();
  S.widths = new Array(COLS).fill(STD_W);
  S.heights = new Map();
  S.undo = [];
  S.redo = [];
  S.cur = [0, 0];
  S.anchor = [0, 0];
  S.freeze = 0;
  if (!data) return;
  if (Number.isFinite(data.freeze)) S.freeze = Math.max(0, Math.min(20, data.freeze | 0));
  for (const [name, text] of Object.entries(data.cells || {})) {
    const p = parseRef(name);
    if (p && typeof text === "string") S.sheet.set(p[0], p[1], text);
  }
  for (const [name, w] of Object.entries(data.widths || {})) {
    const p = parseRef(name + "1");
    if (p && Number.isFinite(w)) S.widths[p[1]] = Math.max(30, Math.min(1200, w));
  }
  for (const [name, h] of Object.entries(data.heights || {})) {
    const r = parseInt(name, 10) - 1;
    if (r >= 0 && r < ROWS && Number.isFinite(h)) S.heights.set(r, Math.max(16, h));
  }
  for (const [name, f] of Object.entries(data.format || {})) {
    const p = parseRef(name);
    if (!p || typeof f !== "object" || !f) continue;
    const nf = {};
    if (f.b === true) nf.b = true;
    if (SHADE_KEYS.includes(f.bg)) nf.bg = f.bg;
    if (f.pct === true) nf.pct = true;
    if (nf.b || nf.bg || nf.pct) S.fmt.set(key(p[0], p[1]), nf);
  }
  const cur = parseRef(data.current || "A1");
  if (cur) { S.cur = cur; S.anchor = cur; }
}

let saveTimer = 0;
function saveSoon() {
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 300);
  if (filterMode) setTimeout(refilter, 0);                    // 1.8.4: the rows shown, and their total, kept up to date
}
function save() {
  clearTimeout(saveTimer);
  showListName();
  store.set(SETTINGS, { dark: S.dark, text_size: S.pt });
  if (!S.list.id) return;
  if (!store.set(LISTKEY(S.list.id), listData())) return;
  const ix = readIndex();
  const e = ix.lists.find((l) => l.id === S.list.id);
  if (e) { e.name = S.list.name; e.updated = Date.now(); }
  else ix.lists.push({ id: S.list.id, name: S.list.name, updated: Date.now() });
  ix.current = S.list.id;
  writeIndex(ix);
}

function load() {
  const set = store.get(SETTINGS);
  const old = store.get(STORE);                     // before 1.8.0: one sheet
  const st = set || old || {};
  S.dark = !!st.dark;
  if (Number.isFinite(st.text_size)) S.pt = Math.max(11, Math.min(26, st.text_size));
  let ix = readIndex();
  if (!ix.lists.length) {                           // the first time: the sheet so far becomes "My List"
    const id = newId();
    ix = { current: id, lists: [{ id, name: "My List", updated: Date.now() }] };
    if (old) store.set(LISTKEY(id), { ...old, name: "My List" });
    writeIndex(ix);
  }
  const want = new URLSearchParams(location.search).get("list");
  const e = ix.lists.find((l) => l.id === want) || ix.lists.find((l) => l.id === ix.current) || ix.lists[0];
  const d0 = store.get(LISTKEY(e.id));
  S.list = { id: e.id, name: e.name, file: (d0 && d0.file) || null, saved: (d0 && d0.saved) || "" };
  applyListData(d0);
  showListName();
}

function showListName() {
  const chip = $("b-list");
  const f = S.list.file, dirty = !!f && S.list.saved !== contentSig();
  if (chip) {
    chip.querySelector("span").textContent = S.list.name + (dirty ? " \u2022" : "");
    chip.title = f ? `Saves to ${f.name}${dirty ? " (changes not saved to it yet: Ctrl+S)" : ""}. Tap for the Lists menu.`
      : "Lists: open another, make a new one, save, rename, delete (Ctrl+O)";
  }
  document.title = (dirty ? "\u2022 " : "") + (f && f.name ? f.name : S.list.name) + " – Ross Calc";   // 1.8.3: the file's name
}
function uniqueName(name) {
  const names = new Set(readIndex().lists.map((l) => l.name.toLowerCase()));
  if (!names.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!names.has(`${name} (${n})`.toLowerCase())) return `${name} (${n})`;
}
function showList() {
  applySizes();
  refresh();
  paintSelection();
  showListName();
  requestAnimationFrame(() => ensureVisible(...S.cur));
}
function openList(id) {
  if (!findbar.hidden) closeFind();
  if (S.editing) endEdit(true);
  save();
  const e = readIndex().lists.find((l) => l.id === id);
  if (!e) return;
  clearShown();
  const d0 = store.get(LISTKEY(e.id));
  S.list = { id: e.id, name: e.name, file: (d0 && d0.file) || null, saved: (d0 && d0.saved) || "" };
  applyListData(d0);
  showList();
  save();
  status.textContent = "Opened “" + e.name + "”";
}
function clearShown() {                             // empties the grid of the old list's cells before another is shown
  for (const k of [...shown]) {
    const td = cells[Math.floor(k / 100)][k % 100];
    td.textContent = "";
    td.className = "";
    td.title = "";
  }
  shown.clear();
}
function newList(name, data = null, file = null) {
  if (!findbar.hidden) closeFind();
  if (S.editing) endEdit(true);
  save();
  clearShown();
  S.list = { id: newId(), name: uniqueName(name), file, saved: "" };
  applyListData(data);
  if (file) S.list.saved = contentSig();            // just opened from it: nothing to save yet
  showList();
  save();
}
async function duplicateList() {                   // 1.8.2: (was Save As) a copy of the list, under a new name
  const name = await askText("Duplicate List", "A name for the copy of this list:", uniqueName(S.list.name + " copy"));
  if (!name) return;
  const data = listData();
  newList(name.trim(), data);
  status.textContent = "Made a copy: \u201c" + S.list.name + "\u201d";
}
async function renameList(id) {
  const ix = readIndex(), e = ix.lists.find((l) => l.id === id);
  if (!e) return;
  const name = await askText("Rename", "A new name for this list:", e.name);
  if (!name || !name.trim() || name.trim() === e.name) return;
  e.name = uniqueName(name.trim());
  writeIndex(ix);
  const d = store.get(LISTKEY(id));
  if (d) { d.name = e.name; store.set(LISTKEY(id), d); }
  if (id === S.list.id) { S.list.name = e.name; showListName(); }
}
async function deleteList(id) {
  const ix = readIndex(), e = ix.lists.find((l) => l.id === id);
  if (!e) return false;
  const yes = await confirmBox("Delete List", `Delete “${e.name}”?`,
    "It can't be brought back. (Save as XLSX first if you'd like to keep a copy.)", "Delete");
  if (!yes) return false;
  ix.lists = ix.lists.filter((l) => l.id !== id);
  store.del(LISTKEY(id));
  if (!ix.lists.length) {
    writeIndex(ix);
    S.list = { id: "", name: "" };
    newList("My List");
    return true;
  }
  writeIndex(ix);
  if (id === S.list.id) { S.list = { id: "", name: "" }; openList(ix.lists[0].id); }
  return true;
}

// the Lists menu: tap a list to open it
function listsDialog() {
  if (S.editing) endEdit(true);
  save();
  openDialog((d, done) => {
    const draw = () => {
      d.innerHTML = `<h2>Lists</h2><div class="lists"></div>
        <div class="row left"><button class="new">New List</button><button class="dup">Duplicate\u2026</button><button class="open">Open a File\u2026</button></div>
        <div class="row left"><button class="save">Save</button><button class="saveas">Save As\u2026</button><button class="csv">CSV Copy\u2026</button></div>
        <p class="filenote"></p>
        <div class="row"><button class="go close">Close</button></div>`;
      const box = d.querySelector(".lists");
      const ix = readIndex();
      for (const l of [...ix.lists].sort((a, b) => a.name.localeCompare(b.name))) {
        const row = document.createElement("div");
        row.className = "lrow" + (l.id === S.list.id ? " cur" : "");
        const name = document.createElement("button");
        name.className = "lname";
        name.textContent = l.name;
        const when = document.createElement("small");
        when.textContent = l.id === S.list.id ? "open now" : l.updated ? new Date(l.updated).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
        name.append(when);
        name.onclick = () => { done(true); if (l.id !== S.list.id) openList(l.id); };
        const ren = document.createElement("button");
        ren.className = "lbtn"; ren.title = "Rename"; ren.textContent = "✎";
        ren.onclick = async () => { d.close(); await renameList(l.id); listsDialog(); };
        const del = document.createElement("button");
        del.className = "lbtn"; del.title = "Delete"; del.textContent = "✕";
        del.onclick = async () => { d.close(); await deleteList(l.id); listsDialog(); };
        row.append(name, ren, del);
        box.append(row);
      }
      d.querySelector(".new").onclick = async () => {
        d.close();
        const nm = await askText("New List", "A name for the new list:", uniqueName("List " + (readIndex().lists.length + 1)));
        if (nm && nm.trim()) newList(nm.trim());
      };
      d.querySelector(".dup").onclick = () => { d.close(); duplicateList(); };
      d.querySelector(".open").onclick = () => { done(true); openFile(); };
      d.querySelector(".save").onclick = () => { done(true); saveToFile(); };
      d.querySelector(".saveas").onclick = () => { done(true); saveAsFile(); };
      d.querySelector(".csv").onclick = () => { done(true); saveCSV(); };
      d.querySelector(".filenote").textContent = S.list.file ? `\u201c${S.list.name}\u201d saves to ${S.list.file.name}`
        : `\u201c${S.list.name}\u201d has no file yet: Save asks where.`;
      d.querySelector(".close").onclick = () => done(true);
    };
    draw();
  });
}

// ------------------------------------------------------------------ files: XLSX and CSV (1.8.0)
const safeFile = (name) => (name || "Ross Calc").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Ross Calc";
function b64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }
async function saveBytes(name, mime, bytes) {
  if (window.RossCalcAndroid) {                      // the tablet app asks where to save
    if (window.RossCalcAndroid.saveFileBase64) window.RossCalcAndroid.saveFileBase64(name, mime, b64(bytes));
    else window.RossCalcAndroid.saveFile(name, mime, new TextDecoder().decode(bytes));
    return;
  }
  const w = doc().defaultView;
  if (w.showSaveFilePicker) {                        // Chrome or Edge on a computer: the usual Save dialog
    try {
      const ext = name.slice(name.lastIndexOf("."));
      const h = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: ext === ".csv" ? "CSV" : "Spreadsheet", accept: { [mime]: [ext] } }] });
      const f = await h.createWritable();
      await f.write(bytes);
      await f.close();
      status.textContent = "Saved " + h.name;
      return;
    } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = doc().createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  a.download = name;
  doc().body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
// 1.8.2: each list remembers its file. Save (Ctrl+S) writes over it without asking; Save As (Ctrl+Shift+S) asks for
// a new one (XLSX, or CSV), which from then on is the list's file. Where the file is kept:
//   "handle"  Chrome or Edge on a computer: the file itself (allowed once per visit, when asked)
//   "android" the tablet app: the file itself, through the app
//   "copy"    other browsers: a new copy is downloaded each time (they can't write over a file)
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const fileType = (name) => (/\.csv$/i.test(name) ? "csv" : "xlsx");
let idbP = null;
function idb() {
  if (!idbP) idbP = new Promise((res) => {
    try {
      const r = indexedDB.open("ross-calc", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("files");
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
  return idbP;
}
async function idbDo(mode, fn) {
  const db = await idb();
  if (!db) return null;
  return new Promise((res) => {
    try {
      const tx = db.transaction("files", mode), st = tx.objectStore("files");
      const rq = fn(st);
      rq.onsuccess = () => res(rq.result ?? null);
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
const keepHandle = (id, h) => idbDo("readwrite", (st) => st.put(h, id));
const getHandle = (id) => idbDo("readonly", (st) => st.get(id));

// the list as the file's bytes: XLSX keeps everything; a list's own CSV keeps formulas as typed (=SUM(B2:B5))
async function fileBytes(type) {
  if (type === "csv") return new TextEncoder().encode("﻿" + csvText(true));
  return writeXLSX({ name: S.list.name, sheet: S.sheet, fmt: S.fmt, widths: S.widths, heights: S.heights, stdWidth: STD_W, freeze: S.freeze });
}
function csvText(formulas) {
  let maxR = -1, maxC = -1;
  for (const [r, c] of S.sheet.entries()) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
  const q = (v) => (/[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  const lines = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) {
      const raw = S.sheet.get(r, c), body = raw ? formulaBody(raw) : null;
      row.push(q(formulas && body !== null ? "=" + body.replace(/;/g, ",") : S.sheet.shown(r, c)[0]));
    }
    lines.push(row.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
function savedNow(msg) {
  S.list.saved = contentSig();
  save();
  status.textContent = msg;
}
async function saveToFile() {
  if (S.editing) endEdit(true);
  const f = S.list.file;
  if (!f) return saveAsFile();
  const type = f.type || fileType(f.name), mime = type === "csv" ? "text/csv" : XLSX_MIME;
  const bytes = await fileBytes(type);
  if (f.where === "android" && window.RossCalcAndroid && window.RossCalcAndroid.writeUri) {
    if (window.RossCalcAndroid.writeUri(f.uri, b64(bytes))) return savedNow("Saved to " + f.name);
    status.textContent = `Couldn't write to ${f.name} (moved or deleted?): choose where to save it.`;
    return saveAsFile();
  }
  if (f.where === "handle") {
    const h = await getHandle(S.list.id);
    if (h) {
      try {
        let ok = (await h.queryPermission({ mode: "readwrite" })) === "granted";
        if (!ok) ok = (await h.requestPermission({ mode: "readwrite" })) === "granted";
        if (ok) {
          const w = await h.createWritable();
          await w.write(bytes);
          await w.close();
          return savedNow("Saved to " + f.name);
        }
      } catch (e) { /* asked where, below */ }
    }
    status.textContent = `Couldn't write to ${f.name}: choose where to save it.`;
    return saveAsFile();
  }
  // a browser that can't write over a file: a fresh copy, under the same name
  downloadBytes(f.name, mime, bytes);
  savedNow(`Saved a new copy of ${f.name} (this browser can't write over a file)`);
}
async function saveAsFile() {
  if (S.editing) endEdit(true);
  const suggested = safeFile(S.list.name) + "." + ((S.list.file && S.list.file.type) || "xlsx");
  if (window.RossCalcAndroid && window.RossCalcAndroid.saveFileBase64) {
    // the app asks where; once written, it tells the page (RossCalcSaved) and that file becomes the list's
    pendingSave = { id: S.list.id };
    const type = fileType(suggested);
    window.RossCalcAndroid.saveFileBase64(suggested, type === "csv" ? "text/csv" : XLSX_MIME, b64(await fileBytes(type)));
    return;
  }
  const w = doc().defaultView;
  if (w.showSaveFilePicker) {
    let h;
    try {
      h = await w.showSaveFilePicker({ suggestedName: suggested, types: [
        { description: "Spreadsheet (XLSX)", accept: { [XLSX_MIME]: [".xlsx"] } },
        { description: "CSV", accept: { "text/csv": [".csv"] } }] });
    } catch (e) { if (e.name === "AbortError") return; h = null; }
    if (h) {
      const type = fileType(h.name);
      const wr = await h.createWritable();
      await wr.write(await fileBytes(type));
      await wr.close();
      await keepHandle(S.list.id, h);
      S.list.file = { name: h.name, type, where: "handle" };
      return savedNow("Saved to " + h.name + " — Ctrl+S saves to it from now on");
    }
  }
  const name = await askText("Save As", "A name for the file (.xlsx, or .csv):", suggested);
  if (!name) return;
  const file = /\.(xlsx|csv)$/i.test(name) ? name : name + ".xlsx", type = fileType(file);
  downloadBytes(file, type === "csv" ? "text/csv" : XLSX_MIME, await fileBytes(type));
  S.list.file = { name: file, type, where: "copy" };
  savedNow("Saved " + file + " (to Downloads)");
}
let pendingSave = null;
window.RossCalcSaved = (uri, name) => {               // the tablet app: written, here is where
  if (!pendingSave || pendingSave.id !== S.list.id) return;
  pendingSave = null;
  S.list.file = { name, type: fileType(name), where: "android", uri };
  savedNow("Saved to " + name + " — Ctrl+S saves to it from now on");
};
function downloadBytes(name, mime, bytes) {
  const a = doc().createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  a.download = name;
  doc().body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
async function saveXLSX() { return saveToFile(); }  // (kept for anything that still calls it)

async function openFile() {
  if (window.RossCalcAndroid && window.RossCalcAndroid.openFile) { window.RossCalcAndroid.openFile(); return; }
  const w = doc().defaultView;
  if (w.showOpenFilePicker) {
    let h;
    try {
      [h] = await w.showOpenFilePicker({ types: [{ description: "Spreadsheets", accept: {
        [XLSX_MIME]: [".xlsx"], "text/csv": [".csv"], "text/plain": [".txt"] } }] });
    } catch (e) { if (e.name === "AbortError") return; h = null; }
    if (h) {
      const f = await h.getFile();
      if (await openBytes(f.name, new Uint8Array(await f.arrayBuffer()), { name: f.name, type: fileType(f.name), where: "handle" }))
        await keepHandle(S.list.id, h);
      return;
    }
  }
  const inp = doc().createElement("input");
  inp.type = "file";
  inp.accept = ".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain";
  inp.style.display = "none";
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    inp.remove();
    if (f) await openBytes(f.name, new Uint8Array(await f.arrayBuffer()), { name: f.name, type: fileType(f.name), where: "copy" });
  };
  doc().body.append(inp);
  inp.click();
}
// a file's contents -> a new list named after the file, which saves back to it (Ctrl+S)
async function openBytes(fileName, bytes, file = null) {
  try {
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const got = isZip ? await readXLSX(bytes) : readCSV(new TextDecoder().decode(bytes));
    const data = { cells: {}, widths: {}, heights: {}, format: {}, freeze: got.freeze || 0 };
    for (const [r, c, raw] of got.cells) data.cells[refName(r, c)] = raw;
    for (const [r, c, f] of got.fmt) data.format[refName(r, c)] = JSON.parse(JSON.stringify(f));
    for (const [c, w] of Object.entries(got.widths)) data.widths[colName(+c)] = w;
    for (const [r, h] of Object.entries(got.heights)) data.heights[String(+r + 1)] = h;
    const name = fileName.replace(/\.(xlsx|csv|txt)$/i, "").trim() || got.name || "Opened";
    newList(name, data, file && !/\.txt$/i.test(fileName) ? file : null);
    status.textContent = `Opened “${fileName}” as the list “${S.list.name}”` +
      (got.skipped ? ` (${got.skipped} cell${got.skipped === 1 ? "" : "s"} beyond Z or row ${ROWS} left out)` : "");
    return true;
  } catch (e) {
    confirmBox("Couldn't Open the File", fileName, String(e.message || e), "OK");
    return false;
  }
}
window.RossCalcOpenFile = (name, base64, uri, writable) => {   // the tablet app hands a chosen file here
  const bin = atob(base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return openBytes(name, bytes, uri && writable ? { name, type: fileType(name), where: "android", uri } : { name, type: fileType(name), where: "copy" });
};

// ------------------------------------------------------------------ Find (1.8.1): Ctrl+F
// Looks in what the cells show and in what was typed (formulas too), capitals or not. Enter: the next one;
// Shift+Enter: the one before; Esc: close. Every match is outlined in amber.
const findbar = $("findbar"), findtext = $("findtext"), findcount = $("findcount");
let findHits = [], findAt = -1;
function openFind() {
  if (S.editing) endEdit(true);
  findbar.hidden = false;
  fillFilter();
  findtext.focus();
  findtext.select();
  runFind(false);
}
function closeFind() {
  if (filterMode) setFilter(null);                 // 1.8.4: every row back
  findbar.hidden = true;
  for (const [r, c] of findHits) cells[r][c].classList.remove("found");
  findHits = [];
  findAt = -1;
  findcount.textContent = "";
  gridwrap.focus({ preventScroll: true });
}
function runFind(jump = true) {
  for (const [r, c] of findHits) cells[r][c].classList.remove("found");
  findHits = [];
  findAt = -1;
  const q = findtext.value.trim().toLowerCase();
  if (!q) { findcount.textContent = ""; return; }
  const keys = [...S.sheet.raw.keys()].sort((a, b) => a - b);
  for (const k of keys) {
    const r = Math.floor(k / 100), c = k % 100;
    const shownText = cells[r][c].textContent.toLowerCase(), raw = S.sheet.get(r, c).toLowerCase();
    if (shownText.includes(q) || raw.includes(q)) findHits.push([r, c]);
  }
  for (const [r, c] of findHits) cells[r][c].classList.add("found");
  if (filterMode === "find") applyFilter();
  if (!findHits.length) { if (!filterMode) findcount.textContent = "none"; return; }
  // the first one from where you are
  const here = S.cur[0] * 100 + S.cur[1];
  findAt = findHits.findIndex(([r, c]) => r * 100 + c >= here);
  if (findAt < 0) findAt = 0;
  showFind(jump);
}
function showFind(jump = true) {
  findcount.textContent = filterMode ? rowsText(filterRows().length) : `${findAt + 1} of ${findHits.length}`;
  if (jump) { const [r, c] = findHits[findAt]; select(r, c); }
}
function findStep(d) {
  if (!findHits.length) { runFind(); return; }
  findAt = (findAt + d + findHits.length) % findHits.length;
  showFind(true);
}
findtext.addEventListener("input", () => runFind(true));
findtext.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
  else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  else if (e.key === "F3") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
});

// ------------------------------------------------------------------ Filter (1.8.4)
// A drop-down of the names in the left column ("Amazon (6)"); one chosen: only its rows (and the heading row) shown,
// printed and totalled. Or the rows with what's typed in Find. All rows (or closing Find): everything again.
const filtersel = $("filtersel");
let filterMode = null;          // null, "find", or { c, k (the name in small letters), name }
const rowsText = (n) => `${n} row${n === 1 ? "" : "s"}`;
function headingRow() {
  let h = null;
  for (const k of S.sheet.raw.keys()) { const r = Math.floor(k / 100); if (h === null || r < h) h = r; }
  return h;
}
function nameColumn() {
  const head = headingRow();
  for (let c = 0; c < COLS; c++)
    for (const [k, raw] of S.sheet.raw)
      if (k % 100 === c && Math.floor(k / 100) !== head && raw.trim() && asNumber(raw) === null && formulaBody(raw) === null) return c;
  return null;
}
function fillFilter() {
  const opts = [["", "All rows"]];
  const q = findtext.value.trim();
  if (q) opts.push(["find", `Rows with \u201c${q}\u201d`]);
  const c = nameColumn(), names = new Map();
  if (c !== null) {
    const head = headingRow();
    for (const k of S.sheet.raw.keys()) {
      const r = Math.floor(k / 100);
      if (k % 100 !== c || r === head) continue;
      const t = cells[r][c].textContent.trim();
      if (!t || asNumber(t) !== null) continue;
      const lk = t.toLowerCase();
      if (!names.has(lk)) names.set(lk, { name: t, n: 0 });
      names.get(lk).n++;
    }
    [...names.entries()].sort((a, b) => a[1].name.toLowerCase().localeCompare(b[1].name.toLowerCase()))
      .forEach(([lk, v]) => opts.push([`name:${c}:${lk}`, `${v.name} (${v.n})`]));
  }
  const cur = filterMode === "find" ? "find" : filterMode ? `name:${filterMode.c}:${filterMode.k}` : "";
  filtersel.replaceChildren(...opts.map(([v, t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; return o; }));
  filtersel.value = opts.some(([v]) => v === cur) ? cur : "";
}
function filterRows() {
  const head = headingRow(), m = filterMode;
  if (m && m !== "find") {
    const out = [];
    for (const k of S.sheet.raw.keys()) {
      const r = Math.floor(k / 100);
      if (k % 100 === m.c && r !== head && cells[r][m.c].textContent.trim().toLowerCase() === m.k) out.push(r);
    }
    return out.sort((a, b) => a - b);
  }
  if (m === "find") return [...new Set(findHits.map(([r]) => r))].filter((r) => r !== head).sort((a, b) => a - b);
  return [];
}
function filterLabel() { return filterMode && filterMode !== "find" ? filterMode.name : findtext.value.trim(); }
function filterTotal() {
  const rows = filterRows(), head = headingRow(), parts = [];
  for (let c = 0; c < COLS; c++) {
    let total = 0, n = 0, money = "", places = 0;
    for (const r of rows) {
      if (!S.sheet.get(r, c)) continue;
      let v;
      try { v = S.sheet.value(r, c); } catch (e) { continue; }
      if (typeof v !== "number" || !isFinite(v)) continue;
      total += v; n++;
      const shown = cells[r][c].textContent.trim();
      if ("£$€".includes(shown[0]) && shown[0]) money = shown[0];
      if (shown.includes(".")) places = Math.max(places, Math.min(2, shown.split(".").pop().replace(/%$/, "").length));
    }
    if (!n) continue;
    let name = "";
    if (head !== null) { const h = cells[head][c].textContent.trim(); if (h && asNumber(h) === null) name = h; }
    let num = money ? Math.abs(total).toFixed(2) : places ? total.toFixed(places) : showNumber(Math.round(total * 1e10) / 1e10);
    if (money) num = (total < 0 ? "-" : "") + money + num;
    parts.push(`${name || colName(c)} ${num}`);
  }
  return `${filterLabel()}: ${rowsText(rows.length)}` + parts.map((p) => " \u00b7 " + p).join("");
}
let filtering = false;
function applyFilter() {
  const m = filterMode, on = !!(m && (m !== "find" || findtext.value.trim()));
  const keep = new Set(filterRows()), head = headingRow();
  if (head !== null) keep.add(head);
  for (let r = 0; r < ROWS; r++) cells[r][0].parentElement.classList.toggle("filtered", on && !keep.has(r));
  filtering = on;
  if (on) status.textContent = filterTotal();
}
function setFilter(mode) {
  filterMode = mode;
  if (mode && findbar.hidden) openFind();
  applyFilter();
  fillFilter();
  if (mode) findcount.textContent = rowsText(filterRows().length);
  else { if (findHits.length) showFind(false); else findcount.textContent = ""; status.textContent = "Every row shown again"; }
}
function refilter() {
  if (!filterMode) return;
  if (filterMode === "find") runFind(false); else applyFilter();
  findcount.textContent = rowsText(filterRows().length);
}
filtersel.addEventListener("focus", fillFilter);
filtersel.addEventListener("mousedown", fillFilter);
filtersel.addEventListener("change", () => {
  const v = filtersel.value;
  if (!v) setFilter(null);
  else if (v === "find") setFilter("find");
  else { const [, c, k] = v.match(/^name:(\d+):(.*)$/s); setFilter({ c: +c, k, name: filtersel.selectedOptions[0].textContent.replace(/ \(\d+\)$/, "") }); }
});
$("find-next").addEventListener("click", () => findStep(1));
$("find-prev").addEventListener("click", () => findStep(-1));
$("find-close").addEventListener("click", closeFind);
for (const id of ["find-next", "find-prev", "find-close"]) $(id).addEventListener("mousedown", (e) => e.preventDefault());

// ------------------------------------------------------------------ the % button (1.8.0)
// Typing a sum: it goes in, shown as a percentage. Two cells chosen (A1 then B1): the next empty cell gets the first
// as a percentage of the second. One cell (or more): switches between 0.25 and 25%.
function percentButton() {
  const line = S.editing ? editor : (doc().activeElement === formula && formulaEdited() ? formula : null);
  if (line) {
    const [r, c] = S.editing ? [S.editing.r, S.editing.c] : S.cur;
    if (!line.value.trim()) return;
    if (S.editing) endEdit(true); else { commit(r, c, formula.value); formula.blur(); gridwrap.focus({ preventScroll: true }); }
    setFormats([[r, c, { ...(S.fmt.get(key(r, c)) || {}), pct: true }]]);
    return;
  }
  const [r1, c1, r2, c2] = area();
  const across = r1 === r2 && c2 === c1 + 1, down = c1 === c2 && r2 === r1 + 1;
  if (across || down) {
    const top = refName(...S.anchor), bottom = refName(...S.cur);
    let r = across ? r1 : r2 + 1, c = across ? c2 + 1 : c1;
    while (r < ROWS && c < COLS && S.sheet.get(r, c)) { if (across) c++; else r++; }
    if (r >= ROWS || c >= COLS) return;
    const step = [{ k: "raw", r, c, v: S.sheet.get(r, c) }, { k: "fmt", r, c, v: { ...(S.fmt.get(key(r, c)) || {}) } }];
    S.sheet.set(r, c, `=${top}/${bottom}`);
    S.fmt.set(key(r, c), { ...(S.fmt.get(key(r, c)) || {}), pct: true });
    S.undo.push(step);
    S.redo = [];
    refresh([[r, c]]);
    select(r, c);
    saveSoon();
    status.textContent = `${top} as a percentage of ${bottom}`;
    return;
  }
  const ch = chosenCells();
  const make = !ch.every(([r, c]) => (S.fmt.get(key(r, c)) || {}).pct);
  setFormats(ch.map(([r, c]) => [r, c, { ...(S.fmt.get(key(r, c)) || {}), pct: make }]));
}

// ------------------------------------------------------------------ printing at 14 point (1.8.0)
function printHTML() {
  let maxR = -1, maxC = -1;
  for (const k of new Set([...S.sheet.raw.keys(), ...S.fmt.keys()])) { maxR = Math.max(maxR, Math.floor(k / 100)); maxC = Math.max(maxC, k % 100); }
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const rows = [];
  for (let r = 0; r <= maxR; r++) {
    if (filtering && cells[r][0].parentElement.classList.contains("filtered")) continue;   // 1.8.4: just the rows shown
    const tds = [];
    for (let c = 0; c <= maxC; c++) {
      const td = cells[r][c], f = S.fmt.get(key(r, c)) || {};
      const st = [];
      if (f.b) st.push("font-weight:bold");
      if (f.bg) st.push("background:#" + SHADE_RGB[f.bg]);
      if (td.classList.contains("num") || td.classList.contains("err")) st.push("text-align:right");
      if (td.classList.contains("err")) st.push("color:#C0392B");
      tds.push(`<td${st.length ? ` style="${st.join(";")}"` : ""}>${esc(td.textContent)}</td>`);
    }
    rows.push(`<tr>${tds.join("")}</tr>`);
  }
  const cols = S.widths.slice(0, maxC + 1).map((w) => `<col style="width:${Math.round(w * 1.25)}px">`).join("");
  const when = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(S.list.name)}</title><style>
@page { margin: 14mm; }
body { font-family: Inter, "Helvetica Neue", Arial, sans-serif; font-size: 14pt; color: #000; margin: 0;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h1 { font-size: 16pt; margin: 0 0 2pt; } .when { font-size: 10pt; color: #555; margin: 0 0 10pt; }
table { border-collapse: collapse; table-layout: fixed; }
td { border: 1px solid #999; padding: 3pt 5pt; height: 1.25em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.filtered { font-size: 12pt; margin: 0 0 8pt; }
</style></head><body><h1>${esc(S.list.name)}</h1><div class="when">Ross Calc · ${esc(when)}</div>
${filtering ? `<p class="filtered"><b>Filtered:</b> ${esc(filterTotal())}</p>` : ""}
${maxR < 0 ? "<p>(This list is empty.)</p>" : `<table><colgroup>${cols}</colgroup>${rows.join("")}</table>`}</body></html>`;
}
function printList() {
  if (S.editing) endEdit(true);
  const html = printHTML();
  if (window.RossCalcAndroid && window.RossCalcAndroid.print) { window.RossCalcAndroid.print(html, S.list.name); return; }
  const fr = doc().createElement("iframe");
  fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  fr.srcdoc = html;
  fr.onload = () => {
    try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { status.textContent = "Couldn't print: " + e.message; }
    setTimeout(() => fr.remove(), 60000);
  };
  doc().body.append(fr);
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") save(); });
window.addEventListener("pagehide", save);

// ------------------------------------------------------------------ the window: calculator-sized
// Opened from its own icon on a computer (Chrome or Edge), Ross Calc asks for a calculator-sized window at the right
// of the screen, or the size and place you last gave it. (On Android the tablet decides the window's size; this
// does nothing there, and the layout fits whatever size it is given.)
const WIN = "ross-calc-window";
const standalone = matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches;
function fitWindow() {
  if (!standalone || /Android/.test(navigator.userAgent)) return;
  let want = null;
  try { want = JSON.parse(localStorage.getItem(WIN) || "null"); } catch (e) { want = null; }
  const sw = screen.availWidth, sh = screen.availHeight;
  const w = want ? want.w : 380, h = want ? want.h : Math.min(660, sh - 80);
  const x = want ? want.x : sw - w - 24, y = want ? want.y : 40;
  try {
    window.resizeTo(Math.min(w, sw), Math.min(h, sh));
    window.moveTo(Math.max(0, Math.min(x, sw - 120)), Math.max(0, Math.min(y, sh - 120)));
  } catch (e) { /* not allowed here */ }
  let t = 0;
  const keep = () => { clearTimeout(t); t = setTimeout(() => {
    try { localStorage.setItem(WIN, JSON.stringify({ w: outerWidth, h: outerHeight, x: screenX, y: screenY })); } catch (e) { /* fine */ }
  }, 500); };
  window.addEventListener("resize", keep);
  setInterval(() => { if (want && (screenX !== want.x || screenY !== want.y)) { want = { x: screenX, y: screenY }; keep(); } }, 2000);
}

// ------------------------------------------------------------------ start
if (window.RossCalcAndroid) document.body.classList.add("in-app");     // the app's window has rounded corners too
fitWindow();
build();
load();
applyLook();
applySizes();
refresh();
paintSelection();
requestAnimationFrame(() => { ensureVisible(...S.cur); gridwrap.focus({ preventScroll: true }); });
window.RossCalc = { S, select, commit, startEdit, endEdit, autoSum, toggleBold, setShade, toggleDark, fillDown, undo, redo,
  clearSelected, textSize, fit, standard, pasteText, save, area, copyCells, pasteFromMenu, startMove, cancelMove, moveTo, setFreeze, toggleFreeze, percentButton, listsDialog, newList, openList,
  renameList, deleteList, saveXLSX, saveToFile, saveAsFile, duplicateList, contentSig, openBytes, printHTML, printList, readIndex, openFind, closeFind, findStep };

if ("serviceWorker" in navigator && location.protocol === "https:" && !window.RossCalcAndroid)
  navigator.serviceWorker.register("sw.js").catch(() => { /* works without the offline copy too */ });
