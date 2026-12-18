// Ross Calc Phone 1.0.0: Ross Calc with a calculator keypad, for the phone.
// The sums, lists, files, Find, filter, bold and shade are Ross Calc's own (../ross-calc/app.js, engine.js and
// xlsx.js), loaded as they are; nothing here changes them. This file adds the phone's parts:
// - the keys (1–9, 0, ., ⌫, + − × ÷, Σ, ( ), =), which type into the cell, so the phone's keyboard stays down;
// - the phone's keyboard only for words: in column A (where the names go), or with ABC at the bottom;
// - two columns across the screen (standard-width columns are drawn wider; a column you've sized keeps its size);
// - the line above the keys, dragged up for bigger keys or down for more rows;
// - the search button.
// Lists are kept under Ross Calc's own names, so on the same phone and browser both show the same lists; XLSX
// and CSV files (Save, Open a File) open in Ross Calc on the laptop and tablet too.
import "../ross-calc/app.js?v=1.8.9";

const VERSION = "1.0.0";
const RC = window.RossCalc;
const S = RC.S;
const $ = (id) => document.getElementById(id);
const app = $("app"), gridwrap = $("gridwrap"), grid = $("grid"), editor = $("celledit"), formula = $("formula"),
  findbar = $("findbar"), findtext = $("findtext"), opbar = $("opbar");
const STD_W = 84;                                  // Ross Calc's standard column width
const KEYS = "ross-calc-phone-keys";               // the keys' height, as you last dragged it
const keep = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* fine */ } },
};

// dark the first time (Ross Calc keeps the choice after that: ⋮ ▸ Dark Mode)
if (!keep.get("ross-calc-settings") && !S.dark) RC.toggleDark();

// ------------------------------------------------------------------ which keyboard
// The keys type numbers and signs; the phone's own keyboard comes up only for words.
let abc = false;
const wantsWords = () => abc || (S.editing ? S.editing.c : S.cur[1]) === 0 || document.activeElement === findtext;
function setKeyboard(col) {
  const words = abc || col === 0;
  const mode = words ? "text" : "none";
  for (const el of [editor, formula]) {
    if (el.inputMode === mode) continue;
    el.inputMode = mode;
    if (document.activeElement === el) { el.blur(); el.focus({ preventScroll: true }); }   // so the phone sees it
  }
}
// before Ross Calc opens a tapped cell, set the keyboard for its column
gridwrap.addEventListener("pointerdown", (e) => {
  const td = e.target.closest && e.target.closest("td");
  if (td && e.target !== editor) setKeyboard(+td.dataset.c);
}, true);
formula.addEventListener("focus", () => setKeyboard(S.cur[1]), true);
editor.addEventListener("focus", () => setKeyboard(S.editing ? S.editing.c : S.cur[1]), true);
$("p-abc").addEventListener("pointerdown", (e) => e.preventDefault());
$("p-abc").addEventListener("click", () => {
  abc = !abc;
  $("p-abc").classList.toggle("on", abc);
  if (!S.editing && document.activeElement !== formula) RC.startEdit(null, "edit");
  setKeyboard(S.editing ? S.editing.c : S.cur[1]);
});

// ------------------------------------------------------------------ the keys
function line() {                                  // where the keys type: the cell, the formula bar or Find
  if (S.editing) return editor;
  const a = document.activeElement;
  return a === formula || a === findtext ? a : null;
}
function typeText(t) {
  const ed = line();
  if (!ed) { RC.startEdit(t, "enter"); return; }   // a chosen cell: typing replaces it, as in Ross Calc
  const v = ed.value, a = ed.selectionStart ?? v.length, b = ed.selectionEnd ?? a;
  ed.value = v.slice(0, a) + t + v.slice(b);
  ed.setSelectionRange(a + t.length, a + t.length);
  ed.focus({ preventScroll: true });
  ed.dispatchEvent(new Event("input", { bubbles: true }));
}
function backspace() {
  let ed = line();
  if (!ed) {                                       // a chosen cell: open it, then take the last character off
    if (!S.sheet.get(...S.cur)) return;
    RC.startEdit(null, "edit");
    ed = editor;
  }
  const v = ed.value;
  let a = ed.selectionStart ?? v.length, b = ed.selectionEnd ?? a;
  if (a === b) { if (a === 0) return; a -= 1; }
  ed.value = v.slice(0, a) + v.slice(b);
  ed.setSelectionRange(a, a);
  ed.focus({ preventScroll: true });
  ed.dispatchEvent(new Event("input", { bubbles: true }));
}
function enterKey(el) {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
}
function equals() {
  const ed = line();
  if (ed) { enterKey(ed); return; }                // finish: the cell shows the answer, and the next one is ready
  RC.startEdit("=", "edit");                       // nothing being typed: start a formula (under numbers: =SUM offered)
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}
for (const b of opbar.querySelectorAll("button")) {
  // the key never takes the focus, so the typing (and the cursor) stay where they are
  b.addEventListener("pointerdown", (e) => { S.lastPointer = e.pointerType; e.preventDefault(); });
  if (b.classList.contains("op")) continue;        // + − × ÷: Ross Calc's own (40 becomes 40+, an empty cell =)
  b.addEventListener("click", () => {
    const t = b.dataset.t, k = b.dataset.k;
    if (t) typeText(t);
    else if (k === "back") backspace();
    else if (k === "eq") equals();
    else if (k === "sum") RC.autoSum();
  });
}
// holding ⌫ keeps deleting
{
  const back = opbar.querySelector('[data-k="back"]');
  let held = 0, rep = 0;
  const stop = () => { clearTimeout(held); clearInterval(rep); };
  back.addEventListener("pointerdown", () => { stop(); held = setTimeout(() => { rep = setInterval(backspace, 80); }, 450); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) back.addEventListener(ev, stop);
}

// ------------------------------------------------------------------ search
const findBtn = $("p-find");
findBtn.addEventListener("pointerdown", (e) => e.preventDefault());
findBtn.addEventListener("click", () => { if (findbar.hidden) RC.openFind(); else RC.closeFind(); });
new MutationObserver(() => findBtn.classList.toggle("on", !findbar.hidden)).observe(findbar, { attributes: true });

// ------------------------------------------------------------------ Bold and Shade at the top of ⋮
// (Ross Calc has them on its bar, which the phone hasn't room for; pressing and holding a cell has them too)
const SHADES = [["yellow", "Yellow"], ["green", "Green"], ["blue", "Blue"], ["pink", "Pink"], ["orange", "Orange"],
  ["grey", "Grey"], ["", "No shade"]];
$("b-more").addEventListener("click", () => {
  const menus = document.querySelectorAll(".menu");
  const m = menus[menus.length - 1];
  if (!m || m.dataset.phone) return;
  m.dataset.phone = "1";
  const done = () => m.remove();
  const bold = document.createElement("button");
  bold.innerHTML = '<span class="tick"></span><b>Bold</b>';
  bold.addEventListener("pointerdown", (e) => e.preventDefault());
  bold.addEventListener("click", () => { done(); RC.toggleBold(); });
  const row = document.createElement("div");
  row.className = "pshades";
  for (const [k, label] of SHADES) {
    const s = document.createElement("button");
    s.className = "pswatch" + (k ? "" : " none");
    s.title = s.ariaLabel = label;
    if (k) s.style.background = `var(--sh-${k})`; else s.textContent = "\u2715";
    s.addEventListener("pointerdown", (e) => e.preventDefault());
    s.addEventListener("click", () => { done(); RC.setShade(k || null); });
    row.append(s);
  }
  const hr = document.createElement("hr");
  m.prepend(bold, row, hr);
  // keep it on the screen with the two new rows
  const r = m.getBoundingClientRect();
  if (r.bottom > innerHeight - 4) m.style.top = Math.max(4, innerHeight - 4 - r.height) + "px";
});

// ------------------------------------------------------------------ two columns across the screen
// Ross Calc's standard-width columns are drawn half the grid's width each, here only; nothing in the list changes.
// A column you have made wider or narrower (in Ross Calc or here) keeps that size.
const wide = document.createElement("style");
document.head.append(wide);
let lastRule = "";
function phoneWidth() {
  const rh = grid.querySelector("col.rowheadcol");
  const rhw = rh ? rh.getBoundingClientRect().width || parseFloat(rh.style.width) || 44 : 44;
  return Math.max(STD_W, Math.floor((gridwrap.clientWidth - rhw) / 2));
}
function widen() {
  const w = phoneWidth();
  const cols = grid.querySelectorAll("colgroup col:not(.rowheadcol)");
  let total = 0;
  cols.forEach((col, c) => {
    const std = S.widths[c] === STD_W;
    col.classList.toggle("pw", std);
    total += std ? w : S.widths[c];
  });
  const rh = grid.querySelector("col.rowheadcol");
  total += rh ? parseFloat(rh.style.width) || 44 : 44;
  const rule = `#grid col.pw { width: ${w}px !important; } #grid { width: ${total}px !important; }`;
  if (rule !== lastRule) { wide.textContent = rule; lastRule = rule; }
  if (S.editing) placeEditor();
}
function placeEditor() {                           // the cell being typed in may have just grown
  const td = grid.querySelector(`td[data-r="${S.editing.r}"][data-c="${S.editing.c}"]`);
  if (!td) return;
  editor.style.left = td.offsetLeft + "px";
  editor.style.top = td.offsetTop + "px";
  editor.style.width = Math.max(td.offsetWidth + 1, 90) + "px";
  editor.style.height = td.offsetHeight + 1 + "px";
}
let widenQueued = false;
const widenSoon = () => { if (widenQueued) return; widenQueued = true; requestAnimationFrame(() => { widenQueued = false; widen(); }); };
new MutationObserver(widenSoon).observe(grid.querySelector("colgroup"), { attributes: true, subtree: true, attributeFilter: ["style"] });
new ResizeObserver(widenSoon).observe(gridwrap);
// sizing a widened column starts from the width you see
gridwrap.addEventListener("pointerdown", (e) => {
  const h = e.target.closest && e.target.closest(".cresize");
  if (!h) return;
  const c = +h.dataset.c - (h.classList.contains("l") ? 1 : 0);
  if (c >= 0 && S.widths[c] === STD_W) S.widths[c] = phoneWidth();
}, true);
widen();

// ------------------------------------------------------------------ the line above the keys
const split = $("split");
function setKeys(px) {
  const h = app.clientHeight;
  const v = Math.round(Math.max(170, Math.min(h * 0.72, px)));
  app.style.setProperty("--keys", v + "px");
  return v;
}
const savedKeys = keep.get(KEYS);
if (Number.isFinite(savedKeys)) setKeys(savedKeys);
let sp = null;
split.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  sp = { y: e.clientY, h: opbar.getBoundingClientRect().height, id: e.pointerId };
  split.setPointerCapture(e.pointerId);
  split.classList.add("drag");
});
split.addEventListener("pointermove", (e) => { if (sp && e.pointerId === sp.id) setKeys(sp.h + (sp.y - e.clientY)); });
const endSplit = (e) => {
  if (!sp || e.pointerId !== sp.id) return;
  keep.set(KEYS, setKeys(sp.h + (sp.y - e.clientY)));
  sp = null;
  split.classList.remove("drag");
  widenSoon();
};
split.addEventListener("pointerup", endSplit);
split.addEventListener("pointercancel", endSplit);
split.addEventListener("dblclick", () => { app.style.removeProperty("--keys"); keep.set(KEYS, null); });

// the title in the phone's app list
const retitle = () => { if (/ – Ross Calc$/.test(document.title)) document.title = document.title + " Phone"; };
new MutationObserver(retitle).observe(document.querySelector("title"), { childList: true });
retitle();
window.RossCalcPhone = { VERSION, widen, setKeys, typeText, backspace, equals, wantsWords };
