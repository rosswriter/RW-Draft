// Ross Calc's sums and formulas: the same rules as the desktop program (desktop/ross_calc.py).
// Formulas with or without =:  40+50   4x5   £40+£12.50   =A1+B1-C1   SUM(A1:A10)   SUM(B:B)
export const COLS = 26;   // A to Z
export const ROWS = 200;

export const colName = (c) => String.fromCharCode(65 + c);
export const refName = (r, c) => colName(c) + (r + 1);

export function parseRef(text) {
  const m = /^\$?([A-Za-z]{1,2})\$?(\d+)$/.exec(String(text).trim());
  if (!m) return null;
  const letters = m[1].toUpperCase(), num = parseInt(m[2], 10);
  if (letters.length !== 1 || num < 1 || num > ROWS) return null;
  return [num - 1, letters.charCodeAt(0) - 65];
}

export function parseArea(text) {
  const t = String(text).trim().toUpperCase();
  if (t.includes(":")) {
    const [a, b] = t.split(":", 2);
    if (/^\$?[A-Z]$/.test(a) && /^\$?[A-Z]$/.test(b)) {
      const c1 = a.charCodeAt(a.length - 1) - 65, c2 = b.charCodeAt(b.length - 1) - 65;
      return [0, Math.min(c1, c2), ROWS - 1, Math.max(c1, c2)];
    }
    const p = parseRef(a), q = parseRef(b);
    if (!p || !q) return null;
    return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
  }
  const p = parseRef(t);
  return p ? [p[0], p[1], p[0], p[1]] : null;
}

// a typed entry as a number ('£1,250.50' -> 1250.5, '15%' -> 0.15), or null for words
export function asNumber(raw) {
  let t = String(raw).trim().replace(/[, ]/g, "");
  if (!t) return null;
  const pct = t.endsWith("%");
  if (pct) t = t.slice(0, -1);
  let neg = false;
  if (t.startsWith("-")) { neg = true; t = t.slice(1); }
  t = t.replace(/^[£$€]+/, "");
  if (t.startsWith("-")) { neg = !neg; t = t.slice(1); }
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  let v = parseFloat(t);
  if (neg) v = -v;
  return pct ? v / 100 : v;
}

export function showNumber(v) {
  if (!isFinite(v)) return "#NUM!";
  if (v === Math.trunc(v) && Math.abs(v) < 1e15) return String(v === 0 ? 0 : v);
  let s = Math.abs(v) >= 1e-6 ? v.toFixed(10) : v.toPrecision(10);
  if (s.includes(".") && !s.includes("e")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

export class CalcError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const TOKEN = new RegExp(String.raw`\s*(?:` +
  String.raw`(?<area>\$?[A-Za-z]\$?\d+:\$?[A-Za-z]\$?\d+|(?<![A-Za-z])\$?[A-Za-z]:\$?[A-Za-z](?![A-Za-z(\d]))` +
  String.raw`|(?<ref>\$?[A-Za-z]{1,2}\$?\d+(?![A-Za-z(]))` +
  String.raw`|(?<num>(?:\d+(?:\.\d*)?|\.\d+)%?)` +
  String.raw`|(?<name>[A-Za-z_][A-Za-z_0-9]*)` +
  String.raw`|(?<op>[-+*/^(),;])` +
  `)`, "y");

export function tokenize(src) {
  const out = [];
  src = src.replace(/\s+$/, "");
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m || TOKEN.lastIndex === pos) throw new CalcError("#ERR");
    pos = TOKEN.lastIndex;
    for (const k of ["area", "ref", "num", "name", "op"]) {
      if (m.groups[k] !== undefined) { out.push([k, m.groups[k]]); break; }
    }
  }
  return out;
}

const numbers = (args) => {
  const out = [];
  for (const a of args) {
    if (Array.isArray(a)) { for (const x of a) if (typeof x === "number") out.push(x); }
    else if (typeof a === "number") out.push(a);
  }
  return out;
};

const FUNCS = {
  SUM: (a) => numbers(a).reduce((s, x) => s + x, 0),
  AVERAGE: (a) => { const n = numbers(a); if (!n.length) throw new CalcError("#DIV/0!"); return n.reduce((s, x) => s + x, 0) / n.length; },
  MIN: (a) => { const n = numbers(a); return n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = numbers(a); return n.length ? Math.max(...n) : 0; },
  COUNT: (a) => numbers(a).length,
  ROUND: (a) => {
    if (a.length < 1 || a.length > 2 || Array.isArray(a[0])) throw new CalcError("#ERR");
    const places = a.length === 2 ? Math.trunc(num(a[1])) : 0, q = Math.pow(10, places), x = num(a[0]) * q;
    return Math.floor(Math.abs(x) + 0.5 + 1e-9) * (x >= 0 ? 1 : -1) / q;      // 2.5 -> 3, as people expect
  },
  ABS: (a) => { if (a.length !== 1 || Array.isArray(a[0])) throw new CalcError("#ERR"); return Math.abs(num(a[0])); },
};
FUNCS.AVG = FUNCS.MEAN = FUNCS.AVERAGE;
export const FUNCTION_LIST = [["SUM", "add up"], ["AVERAGE", "the average"], ["MIN", "the smallest"], ["MAX", "the largest"],
  ["COUNT", "how many numbers"], ["ROUND", "round: ROUND(A1; 2)"], ["ABS", "without the minus sign"]];

function num(v) {
  if (Array.isArray(v)) throw new CalcError("#VALUE!");
  if (v === null || v === undefined) return 0;
  if (typeof v === "string") throw new CalcError("#VALUE!");
  return v;
}

class Parser {
  constructor(sheet, tokens) { this.sheet = sheet; this.t = tokens; this.i = 0; }
  peek() { return this.t[this.i] || [null, null]; }
  is(op) { const p = this.peek(); return p[0] === "op" && p[1] === op; }
  take() { return this.t[this.i++] || [null, null]; }
  expect(op) { const t = this.take(); if (t[0] !== "op" || t[1] !== op) throw new CalcError("#ERR"); }
  run() {
    const v = this.expr();
    if (this.i !== this.t.length) throw new CalcError("#ERR");
    if (Array.isArray(v)) throw new CalcError("#VALUE!");
    return v;
  }
  expr() {
    let v = this.term();
    while (this.is("+") || this.is("-")) {
      const op = this.take()[1];
      // 1.8.9: A1+10% is A1 with 10% added, A1-10% is A1 with 10% taken off (as on a calculator)
      const [k, val] = this.peek(), after = this.t[this.i + 1];
      if (k === "num" && val.endsWith("%") && (!after || (after[0] === "op" && "+-),;".includes(after[1])))) {
        this.take();
        const p = parseFloat(val) / 100;
        v = op === "+" ? num(v) + num(v) * p : num(v) - num(v) * p;
        continue;
      }
      const w = this.term();
      v = op === "+" ? num(v) + num(w) : num(v) - num(w);
    }
    return v;
  }
  term() {
    let v = this.unary();
    while (this.is("*") || this.is("/")) {
      const op = this.take()[1], w = this.unary();
      if (op === "*") v = num(v) * num(w);
      else { if (num(w) === 0) throw new CalcError("#DIV/0!"); v = num(v) / num(w); }
    }
    return v;
  }
  unary() {
    if (this.is("-")) { this.take(); return -num(this.unary()); }
    if (this.is("+")) { this.take(); return num(this.unary()); }
    return this.power();
  }
  power() {
    let v = this.primary();
    if (this.is("^")) {
      this.take();
      v = Math.pow(num(v), num(this.unary()));
      if (!isFinite(v)) throw new CalcError("#NUM!");
    }
    return v;
  }
  primary() {
    const [kind, val] = this.take();
    if (kind === "num") return val.endsWith("%") ? parseFloat(val) / 100 : parseFloat(val);
    if (kind === "ref") {
      const p = parseRef(val);
      if (!p) throw new CalcError("#REF!");
      return this.sheet.value(p[0], p[1]);
    }
    if (kind === "area") {
      const a = parseArea(val);
      if (!a) throw new CalcError("#REF!");
      return this.sheet.areaValues(a);
    }
    if (kind === "name") {
      const f = FUNCS[val.toUpperCase()];
      if (!f) throw new CalcError("#NAME?");
      this.expect("(");
      const args = [];
      if (!this.is(")")) {
        for (;;) {
          args.push(this.expr());
          if (this.is(",") || this.is(";")) { this.take(); continue; }
          break;
        }
      }
      this.expect(")");
      return f(args);
    }
    if (kind === "op" && val === "(") {
      const v = this.expr();
      this.expect(")");
      return v;
    }
    throw new CalcError("#ERR");
  }
}

// the = is optional: 40+50 shows 90; 4x5, 12×3, 100÷4, £40+£12.50, 1,250-50 work too
const DATE_LIKE = /^(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})$/;          // 14/12/2026: words
const PHONE_LIKE = /^(\+?0\d{2,}[\s-]\d.*|\+\d{6,}.*|\(?0\d{2,}\)?\s*\d{3,}.*)$/;          // 07700-900123: words

export function normalise(body) {
  return body.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-")
    .replace(/(?<=[\d)%])\s*[xX]\s*(?=[\d(.£$€]|\$?[A-Za-z]\$?\d)/g, "*")      // 4x5, A1xB1, A1 x 3
    .replace(/[£$€](?=\s*[\d.])/g, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
}

const DRY = { value: () => 1, areaValues: () => [1] };
const bodyCache = new Map();

// what is to be worked out, if this entry is a formula (with or without =); null for a number or words
export function formulaBody(text) {
  if (bodyCache.has(text)) return bodyCache.get(text);
  const out = findBody(text);
  if (bodyCache.size > 5000) bodyCache.clear();
  bodyCache.set(text, out);
  return out;
}

function findBody(text) {
  const t = String(text).trim();
  if (t.startsWith("=")) return t.length > 1 ? normalise(t.slice(1)) : null;
  if (!t || asNumber(t) !== null || DATE_LIKE.test(t) || PHONE_LIKE.test(t)) return null;
  const body = normalise(t);
  let toks;
  try { toks = tokenize(body); } catch (e) { return null; }
  const sums = toks.slice(1).some(([k, v]) => k === "op" && "+-*/^".includes(v)) ||
    toks.some(([k], i) => k === "name" && toks[i + 1] && toks[i + 1][0] === "op" && toks[i + 1][1] === "(");
  if (!sums) return null;
  // without =, cell names joined only by dashes (Q1-Q2, A4-A5) could be a heading; a number, a function, or
  // 1.8.1: cell names alone (Q1+Q2, W1-W2, A4-A5) could be a heading, so a number or a function makes it a sum;
  // for a sum of cells alone, start with = (the × ÷ + − buttons do that themselves)
  if (!toks.some(([k]) => k === "num" || k === "name")) return null;
  try { new Parser(DRY, toks).run(); }
  catch (e) {
    if (!(e instanceof CalcError) || ["#ERR", "#NAME?", "#REF!", "#VALUE!"].includes(e.code)) return null;
  }
  return body;
}

export class Sheet {
  constructor() { this.raw = new Map(); this.cache = new Map(); this.busy = new Set(); }
  key(r, c) { return r * 100 + c; }
  get(r, c) { return this.raw.get(this.key(r, c)) || ""; }
  set(r, c, text) {
    if (text) this.raw.set(this.key(r, c), text); else this.raw.delete(this.key(r, c));
    this.cache.clear();
  }
  *entries() { for (const [k, t] of this.raw) yield [Math.floor(k / 100), k % 100, t]; }

  // a number, a string or null (empty); errors throw CalcError
  value(r, c) {
    const key = this.key(r, c);
    if (this.cache.has(key)) {
      const v = this.cache.get(key);
      if (v instanceof CalcError) throw v;
      return v;
    }
    const text = this.raw.get(key) || "";
    if (!text) return null;
    const body = formulaBody(text);
    if (body === null) {
      const n = asNumber(text);
      const v = n !== null ? n : text;
      this.cache.set(key, v);
      return v;
    }
    if (this.busy.has(key)) throw new CalcError("#CYCLE!");
    this.busy.add(key);
    let v;
    try {
      v = new Parser(this, tokenize(body)).run();
      if (v === null || v === undefined) v = 0;
    } catch (e) {
      const err = e instanceof CalcError ? e : new CalcError(e instanceof RangeError ? "#CYCLE!" : "#ERR");
      this.cache.set(key, err);
      throw err;
    } finally {
      this.busy.delete(key);
    }
    this.cache.set(key, v);
    return v;
  }

  areaValues([r1, c1, r2, c2]) {
    const out = [];
    const keys = [...this.raw.keys()].sort((a, b) => a - b);
    for (const k of keys) {
      const r = Math.floor(k / 100), c = k % 100;
      if (r >= r1 && r <= r2 && c >= c1 && c <= c2) out.push(this.value(r, c));
    }
    return out;
  }

  // [text to show, is it a number, is it an error]
  shown(r, c) {
    const text = this.get(r, c);
    if (!text) return ["", false, false];
    let v;
    try { v = this.value(r, c); } catch (e) { return [e.code || "#ERR", false, true]; }
    if (v === null) return ["", false, false];
    if (typeof v === "string") return [v, false, false];
    if (formulaBody(text) === null) return [text.trim(), true, false];   // a typed number shows as typed
    return [showNumber(v), true, false];
  }
}

const SHIFTABLE = /(?<![A-Za-z$])(\$?)([A-Za-z])(\$?)(\d+)(?![A-Za-z(\d])|(?<![A-Za-z$])(\$?)([A-Za-z]):(\$?)([A-Za-z])(?![A-Za-z(\d])/g;

// a formula copied dr rows down and dc columns across: A1 becomes A2 and so on; $A$1 stays
export function shiftFormula(text, dr, dc) {
  const body = formulaBody(text);
  if (body === null || (dr === 0 && dc === 0)) return text;
  const out = body.replace(SHIFTABLE, (m, d1, col, d2, row, e1, a, e2, b) => {
    if (col) {
      const nc = col.toUpperCase().charCodeAt(0) - 65 + (d1 ? 0 : dc), nr = parseInt(row, 10) + (d2 ? 0 : dr);
      if (nc < 0 || nc >= COLS || nr < 1 || nr > ROWS) return "#REF!";
      return d1 + colName(nc) + d2 + nr;
    }
    const na = a.toUpperCase().charCodeAt(0) - 65 + (e1 ? 0 : dc), nb = b.toUpperCase().charCodeAt(0) - 65 + (e2 ? 0 : dc);
    if (na < 0 || na >= COLS || nb < 0 || nb >= COLS) return "#REF!";
    return e1 + colName(na) + ":" + e2 + colName(nb);
  });
  return (text.trim().startsWith("=") ? "=" : "") + out;
}

// 1.9.0: cells r1..r2, c1..c2 moved dr rows down and dc across: every name in a formula that points into
// them follows them (B3 becomes B13), $ or not, as in a spreadsheet; other names stay. Whole columns (A:B) stay.
export function moveRefs(text, r1, c1, r2, c2, dr, dc) {
  const body = formulaBody(text);
  if (body === null || (dr === 0 && dc === 0)) return text;
  let changed = false;
  const out = body.replace(SHIFTABLE, (m, d1, col, d2, row) => {
    if (!col) return m;
    const c = col.toUpperCase().charCodeAt(0) - 65, r = parseInt(row, 10) - 1;
    if (r < r1 || r > r2 || c < c1 || c > c2) return m;
    const nc = c + dc, nr = r + dr;
    if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) return m;
    changed = true;
    return d1 + colName(nc) + d2 + (nr + 1);
  });
  if (!changed) return text;
  return (text.trim().startsWith("=") ? "=" : "") + out;
}

const POINT_AFTER = "=+-*/^(,;:";

// while typing a formula, may a tap on a cell put its name in? (after = + - * / ( and so on)
export function canPoint(text, cursor) {
  const before = text.slice(0, cursor).replace(/\s+$/, "");
  if (!before || !POINT_AFTER.includes(before[before.length - 1])) return false;
  if (text.startsWith("=")) return true;
  const open = (before.match(/\(/g) || []).length - (before.match(/\)/g) || []).length;
  return "+-*/^(".includes(before[before.length - 1]) && formulaBody(before + "1" + ")".repeat(Math.max(0, open))) !== null;
}

// 1.5.0: a bracket left open is closed at the end:  =SUM(B2:B5  ->  =SUM(B2:B5)   (only for sums, not words)
export function completeBrackets(text) {
  const open = (text.match(/\(/g) || []).length - (text.match(/\)/g) || []).length;
  if (open <= 0) return text;
  const done = text.replace(/\s+$/, "") + ")".repeat(open);
  return formulaBody(done) !== null ? done : text;
}

// 1.5.0: = in an empty cell under a column of numbers (two or more): =SUM of them (or of those to the left)
export function sumSuggestion(sheet, r, c) {
  // 1.6.1: the whole column above (gaps and headings are no matter: only numbers count), two numbers or more
  const col = scan(sheet, r, c, "col");
  if (col && col.count >= 2) return `=SUM(${col.range})`;
  const row = scan(sheet, r, c, "row");
  if (row && row.count >= 2) return `=SUM(${row.range})`;
  return null;
}

// ------------------------------------------------------------------ words that become formulas (1.6.0)
// addcol, addrow, avgcol, maxrow… (also "add col", "add column", "sum row", "average column"): typed in a cell, they
// become the formula, kept up to date:  addcol under B2:B5  ->  =SUM(B2:B5)
// 1.6.1: every way of saying it, with or without a space: add/sum/total, avg/average/mean, max, min, count;
// col/cols/column/columns, row/rows
const COLS_W = ["col", "cols", "column", "columns"], ROWS_W = ["row", "rows"];
const say = (verbs, nouns) => verbs.flatMap((v) => nouns.flatMap((n) => [v + n, v + " " + n]));
export const COMMANDS = [
  { name: "addcol", fn: "SUM", dir: "col", desc: "add up the column above", words: say(["add", "sum", "total"], COLS_W) },
  { name: "addrow", fn: "SUM", dir: "row", desc: "add up the row to the left", words: say(["add", "sum", "total"], ROWS_W) },
  { name: "avgcol", fn: "AVERAGE", dir: "col", desc: "average of the column above", words: say(["avg", "average", "mean"], COLS_W) },
  { name: "avgrow", fn: "AVERAGE", dir: "row", desc: "average of the row to the left", words: say(["avg", "average", "mean"], ROWS_W) },
  { name: "maxcol", fn: "MAX", dir: "col", desc: "largest in the column above", words: say(["max"], COLS_W) },
  { name: "maxrow", fn: "MAX", dir: "row", desc: "largest in the row to the left", words: say(["max"], ROWS_W) },
  { name: "mincol", fn: "MIN", dir: "col", desc: "smallest in the column above", words: say(["min"], COLS_W) },
  { name: "minrow", fn: "MIN", dir: "row", desc: "smallest in the row to the left", words: say(["min"], ROWS_W) },
  { name: "countcol", fn: "COUNT", dir: "col", desc: "how many numbers in the column above", words: say(["count"], COLS_W) },
  { name: "countrow", fn: "COUNT", dir: "row", desc: "how many numbers in the row to the left", words: say(["count"], ROWS_W) },
  // 1.8.0: every number above, below, to the left or to the right
  { name: "addu", fn: "SUM", dir: "up", desc: "add up every number above", words: ["addu", "adda", ...say(["add", "sum", "total"], ["above", "up"])] },
  { name: "addb", fn: "SUM", dir: "down", desc: "add up every number below", words: ["addb", ...say(["add", "sum", "total"], ["below", "down"])] },
  { name: "addl", fn: "SUM", dir: "left", desc: "add up every number to the left", words: ["addl", ...say(["add", "sum", "total"], ["left"])] },
  { name: "addr", fn: "SUM", dir: "right", desc: "add up every number to the right", words: ["addr", ...say(["add", "sum", "total"], ["right"])] },
];

// 1.8.0: now and today put in the date (and time) as it is when typed, as words that don't change later
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DATE_WORDS = [
  { name: "today", desc: "today's date", words: ["today"] },          // not "date": that's a heading
  { name: "now", desc: "the date and time now", words: ["now"] },
];
export function dateText(kind, d) {
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  if (kind === "today") return day;
  return `${day}, ${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}`;
}
// the words a typed now/today stands for, or null
export function commandText(text, d = new Date()) {
  const t = cmdText(text);
  const k = DATE_WORDS.find((w) => w.words.includes(t));
  return k ? dateText(k.name, d) : null;
}
// 1.8.0: a fraction shown as a percentage: 0.25 -> 25%
export const showPercent = (v) => showNumber(Math.round(v * 100 * 100) / 100) + "%";   // to 2 decimals: 33.33%

const cmdText = (text) => String(text).trim().replace(/^=\s*/, "").toLowerCase().replace(/\s+/g, " ");

function isNumberAt(sheet, r, c) {
  if (!sheet.get(r, c)) return false;
  try { return typeof sheet.value(r, c) === "number"; } catch (e) { return false; }
}

// 1.6.1: every number above in the column (dir "col"), or to the left in the row ("row"), however many empty cells or
// headings lie between: {range, count} from the first number to the cell before this one, or null if there are none
// A total already there (a formula over a range of this same column, or row) starts the count again after it, so
// a second total adds up what came after the first, not the first total over again.
function isTotal(sheet, r, c, dir) {
  const raw = sheet.get(r, c);
  const body = raw ? formulaBody(raw) : null;
  if (body === null) return false;
  let toks;
  try { toks = tokenize(body); } catch (e) { return false; }
  return toks.some(([k, v]) => {
    if (k !== "area") return false;
    const a = parseArea(v);
    return a && (dir === "col" ? a[1] === c && a[3] === c : a[0] === r && a[2] === r);
  });
}
// 1.8.1: does this cell's formula take in (tr, tc), straight or through other cells? (=A9 at the top of a column
// whose total is A9: then the total must leave it out, or it would add itself: #CYCLE!)
function refersTo(sheet, r, c, tr, tc, seen = new Set()) {
  const k = r * 100 + c;
  if (seen.has(k)) return false;
  seen.add(k);
  const raw = sheet.get(r, c);
  const body = raw ? formulaBody(raw) : null;
  if (body === null) return false;
  let toks;
  try { toks = tokenize(body); } catch (e) { return false; }
  for (const [kind, v] of toks) {
    if (kind === "ref") {
      const p = parseRef(v);
      if (!p) continue;
      if (p[0] === tr && p[1] === tc) return true;
      if (refersTo(sheet, p[0], p[1], tr, tc, seen)) return true;
    } else if (kind === "area") {
      const a = parseArea(v);
      if (!a) continue;
      if (tr >= a[0] && tr <= a[2] && tc >= a[1] && tc <= a[3]) return true;
      for (const key of sheet.raw.keys()) {
        const rr = Math.floor(key / 100), cc = key % 100;
        if (rr >= a[0] && rr <= a[2] && cc >= a[1] && cc <= a[3] && refersTo(sheet, rr, cc, tr, tc, seen)) return true;
      }
    }
  }
  return false;
}
// 1.8.1: the heading at the top of a column (or the start of a row) is never counted, even when it looks like a
// number: a year (2026) or a percentage (50%). Words are left out anyway; an ordinary amount (25, £80) is counted.
function looksLikeHeading(sheet, r, c) {
  const raw = sheet.get(r, c).trim();
  if (!raw || formulaBody(raw) !== null) return false;
  return /^(19|20)\d\d$/.test(raw) || /%$/.test(raw);
}
// 1.8.0: four ways: "up" (also "col"), "down", "left" (also "row"), "right"; counted from the far end towards the cell,
// so a total already there starts the count again (the numbers between it and this cell are the ones taken)
const WAYS = { col: "up", row: "left" };
export function scan(sheet, r, c, dir) {
  const way = WAYS[dir] || dir;
  const vertical = way === "up" || way === "down";
  const toward = way === "up" || way === "left" ? 1 : -1;        // the step from the far end towards the cell
  const here = vertical ? r : c, size = vertical ? ROWS : COLS;
  const near = here - toward;                                       // the cell next to this one, on that side
  let i = toward > 0 ? 0 : size - 1;
  let far = -1, count = 0, before = null;
  const td = vertical ? "col" : "row";
  let firstFilled = true;                                           // the heading, when counting up or leftwards
  for (; toward > 0 ? i < here : i > here; i += toward) {
    const [rr, cc] = vertical ? [i, c] : [r, i];
    if (!sheet.get(rr, cc)) continue;
    if (toward > 0 && firstFilled) { firstFilled = false; if (looksLikeHeading(sheet, rr, cc)) continue; }
    if (isTotal(sheet, rr, cc, td) || refersTo(sheet, rr, cc, r, c)) {
      if (count) before = { far, count, end: i - toward };
      far = -1; count = 0; continue;
    }
    if (isNumberAt(sheet, rr, cc)) { if (far < 0) far = i; count++; }
  }
  let end = near;
  // nothing new since the last total: the numbers before it (countcol under a total counts them)
  if (far < 0 && before) ({ far, count, end } = before);
  if (far < 0) return null;
  const a = Math.min(far, end), b = Math.max(far, end);
  return { range: vertical ? `${refName(a, c)}:${refName(b, c)}` : `${refName(r, a)}:${refName(r, b)}`, count };
}
export function commandRange(sheet, r, c, dir) {
  const s = scan(sheet, r, c, dir);
  return s ? s.range : null;
}

// the formula a typed word stands for here, or null (an exact word only: "Maximum" stays a word)
export function commandFormula(sheet, r, c, text) {
  const t = cmdText(text);
  const cmd = COMMANDS.find((k) => k.words.includes(t));
  if (!cmd) return null;
  const range = commandRange(sheet, r, c, cmd.dir);
  return range ? `=${cmd.fn}(${range})` : null;
}

// words that start with what is typed (three letters on), each with its formula here: [{name, desc, formula, exact}]
export function commandSuggestions(sheet, r, c, text, d = new Date()) {
  const t = cmdText(text);
  if (t.length < 3 || !/^[a-z ]+$/.test(t)) return [];
  const out = [];
  for (const k of COMMANDS) {
    const hit = k.words.find((w) => w.startsWith(t) || w.replace(/ /g, "").startsWith(t.replace(/ /g, "")));
    if (!hit) continue;
    const found = scan(sheet, r, c, k.dir);
    if (!found) continue;
    out.push({ name: k.name, desc: k.desc, formula: `=${k.fn}(${found.range})`, count: found.count, exact: k.words.includes(t) });
  }
  for (const k of DATE_WORDS) {
    if (!k.words.some((w) => w.startsWith(t))) continue;
    out.push({ name: k.name, desc: k.desc, formula: dateText(k.name, d), exact: k.words.includes(t), words: true });
  }
  out.sort((a, b) => (b.exact - a.exact));
  return out.slice(0, 6);
}

// what a formula would come to here (for showing beside a suggestion): the text to show
export function preview(sheet, formula) {
  const body = formulaBody(formula);
  if (body === null) return "";
  try {
    const v = new Parser(sheet, tokenize(body)).run();
    return typeof v === "number" ? showNumber(v) : String(v ?? "");
  } catch (e) { return e.code || "#ERR"; }
}
