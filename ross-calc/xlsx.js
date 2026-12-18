// Ross Calc 1.8.2: XLSX files (today's Excel format, which LibreOffice, Excel and Google Sheets open), written and
// read here with no other library: a .xlsx is a zip of a few XML files. Formulas, bold, shading, percentages,
// £/$/€ amounts, column widths and row heights go across; so do they come back.
import { COLS, ROWS, colName, refName, parseRef, asNumber, formulaBody, shiftFormula, showNumber } from "./engine.js?v=1.10.0";

// ------------------------------------------------------------------ zip
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

async function zip(files) {          // [[name, string]] -> Uint8Array
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, text] of files) {
    const nameB = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const packed = await deflate(data);
    const method = packed ? 8 : 0, body = packed || data;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, body.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nameB.length, true);
    parts.push(new Uint8Array(h.buffer), nameB, body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true); c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nameB.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), nameB);
    offset += 30 + nameB.length + body.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

async function unzip(bytes) {         // Uint8Array -> Map(name -> string)
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("This isn't an XLSX file (no zip directory).");
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const dec = new TextDecoder(), out = new Map();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    const data = method === 8 ? await inflate(raw) : method === 0 ? raw : null;
    if (data) out.set(name.replace(/^\//, ""), dec.decode(data));
  }
  return out;
}

// ------------------------------------------------------------------ writing
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
export const SHADE_RGB = { yellow: "FFF2A8", green: "D4EDC9", blue: "D6E6FA", pink: "F9D5DF", orange: "FDDDB8", grey: "E4E4E4" };
const EXCEL_ERRORS = ["#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#NULL!"];
const CURRENCY = { "£": '"£"#,##0.00', "$": '"$"#,##0.00', "€": '"€"#,##0.00' };

export function excelFormula(body) {
  // Ross Calc's own spellings to Excel's: ; between a function's parts becomes , (both work in Ross Calc)
  return body.replace(/;/g, ",").replace(/^\s+/, "");
}

// list: {name, sheet (an engine Sheet), fmt: Map(r*100+c -> {b, bg, pct}), widths: [px], heights: Map(r -> px), stdWidth}
export async function writeXLSX(list) {
  const { sheet, fmt } = list;
  const keys = new Set([...sheet.raw.keys(), ...fmt.keys()]);
  const byRow = new Map();
  for (const k of keys) {
    const r = Math.floor(k / 100), c = k % 100;
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r).push(c);
  }
  // styles: one per bold / shade / number look in use
  const styles = [{ b: false, bg: null, num: 0 }], styleKey = new Map([["0||0", 0]]);
  const numFmts = new Map();          // code -> id (164 on)
  const fills = ["none", "gray125"], fillOf = new Map();
  const numId = (code) => {
    if (code === "0%") return 9;
    if (code === "0.00%") return 10;
    if (!numFmts.has(code)) numFmts.set(code, 164 + numFmts.size);
    return numFmts.get(code);
  };
  const styleFor = (b, bg, num) => {
    const k = `${b ? 1 : 0}|${bg || ""}|${num}`;
    if (!styleKey.has(k)) { styleKey.set(k, styles.length); styles.push({ b, bg, num }); }
    if (bg && !fillOf.has(bg)) { fillOf.set(bg, fills.length); fills.push(bg); }
    return styleKey.get(k);
  };
  const rowsXml = [];
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const ht = list.heights && list.heights.get(r);
    const cellsXml = [];
    for (const c of byRow.get(r).sort((a, b) => a - b)) {
      const raw = sheet.get(r, c), f = fmt.get(r * 100 + c) || {};
      let value = null, err = null;
      if (raw) { try { value = sheet.value(r, c); } catch (e) { err = e.code || "#ERR"; } }
      let num = 0;
      const body = raw ? formulaBody(raw) : null;
      const n = raw && body === null ? asNumber(raw) : null;
      if (f.pct || (n !== null && raw.trim().endsWith("%"))) {
        const v = n !== null ? n : value;
        num = numId(typeof v === "number" && Math.abs(v * 100 - Math.round(v * 100)) < 1e-9 ? "0%" : "0.00%");
      } else if (n !== null) {
        const m = /[£$€]/.exec(raw);
        if (m) num = numId(CURRENCY[m[0]]);
      }
      const s = styleFor(!!f.b, f.bg || null, num);
      const sAttr = s ? ` s="${s}"` : "";
      const ref = refName(r, c);
      if (!raw) { cellsXml.push(`<c r="${ref}"${sAttr}/>`); continue; }
      if (body !== null) {
        const fx = `<f>${esc(excelFormula(body))}</f>`;
        if (err) cellsXml.push(EXCEL_ERRORS.includes(err) ? `<c r="${ref}"${sAttr} t="e">${fx}<v>${esc(err)}</v></c>` : `<c r="${ref}"${sAttr}>${fx}</c>`);
        else if (typeof value === "number") cellsXml.push(`<c r="${ref}"${sAttr}>${fx}<v>${value}</v></c>`);
        else cellsXml.push(`<c r="${ref}"${sAttr} t="str">${fx}<v>${esc(value ?? "")}</v></c>`);
      } else if (n !== null) cellsXml.push(`<c r="${ref}"${sAttr}><v>${n}</v></c>`);
      else cellsXml.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(raw)}</t></is></c>`);
    }
    rowsXml.push(`<row r="${r + 1}"${ht ? ` ht="${(ht * 0.75).toFixed(2)}" customHeight="1"` : ""}>${cellsXml.join("")}</row>`);
  }
  const cols = [];
  (list.widths || []).forEach((w, c) => {
    if (w && w !== list.stdWidth) cols.push(`<col min="${c + 1}" max="${c + 1}" width="${Math.max(1, (w - 5) / 7).toFixed(2)}" customWidth="1"/>`);
  });
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${list.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${list.freeze}" topLeftCell="A${list.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : ""}<sheetFormatPr defaultRowHeight="15"/>${cols.length ? `<cols>${cols.join("")}</cols>` : ""}<sheetData>${rowsXml.join("")}</sheetData></worksheet>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts.size ? `<numFmts count="${numFmts.size}">${[...numFmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join("")}</numFmts>` : ""}
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="${fills.length}">${fills.map((f) => f === "none" || f === "gray125" ? `<fill><patternFill patternType="${f}"/></fill>`
    : `<fill><patternFill patternType="solid"><fgColor rgb="FF${SHADE_RGB[f]}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${styles.length}">${styles.map((st) => `<xf numFmtId="${st.num}" fontId="${st.b ? 1 : 0}" fillId="${st.bg ? fillOf.get(st.bg) : 0}" borderId="0" xfId="0"${st.num ? ' applyNumberFormat="1"' : ""}${st.b ? ' applyFont="1"' : ""}${st.bg ? ' applyFill="1"' : ""}/>`).join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const name = (list.name || "Ross Calc").replace(/[\[\]:*?/\\]/g, " ").slice(0, 31) || "Ross Calc";
  return zip([
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(name)}" sheetId="1" r:id="rId1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", sheetXml],
    ["xl/styles.xml", stylesXml],
  ]);
}

// ------------------------------------------------------------------ reading
const BUILTIN_FMT = { 9: "0%", 10: "0.00%", 14: "d/m/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "d/m/yyyy h:mm", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isDateFmt = (code) => !!code && /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")) && !/[0#]/.test(code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/[ms]+\.0+/i, ""));
function serialToText(v, code) {
  const d = new Date(Math.round((v - 25569) * 86400000));
  const day = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  const hasTime = /h/i.test(code) || (v % 1 !== 0 && /[hs]/i.test(code));
  const time = `${String(d.getUTCHours()).padStart(2, "0")}.${String(d.getUTCMinutes()).padStart(2, "0")}`;
  if (v < 1) return time;
  return hasTime ? `${day}, ${time}` : day;
}
const nearestShade = (rgb) => {
  const t = [parseInt(rgb.slice(0, 2), 16), parseInt(rgb.slice(2, 4), 16), parseInt(rgb.slice(4, 6), 16)];
  if (t.every((x) => x > 248)) return null;                        // white: no shade
  let best = null, bd = 1e9;
  for (const [k, hex] of Object.entries(SHADE_RGB)) {
    const s = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    const dd = s.reduce((n, x, i) => n + (x - t[i]) ** 2, 0);
    if (dd < bd) { bd = dd; best = k; }
  }
  return best;
};

function parseXml(text) {
  const d = new DOMParser().parseFromString(text, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new Error("This file's contents couldn't be read.");
  return d;
}
const kids = (el, name) => [...el.childNodes].filter((n) => n.nodeType === 1 && n.localName === name);
const kid = (el, name) => kids(el, name)[0] || null;
const all = (el, name) => [...el.getElementsByTagNameNS("*", name)];
const textOf = (el) => all(el, "t").map((t) => t.textContent).join("");

// bytes of an .xlsx -> {cells: [[r, c, raw]], fmt: [[r, c, {b, bg, pct}]], widths: {c: px}, heights: {r: px}, name, skipped}
export async function readXLSX(bytes) {
  const files = await unzip(bytes);
  const get = (p) => files.get(p);
  let sheetPath = "xl/worksheets/sheet1.xml", name = "";
  if (get("xl/workbook.xml")) {
    const wb = parseXml(get("xl/workbook.xml"));
    const first = all(wb, "sheet")[0];
    if (first) {
      name = first.getAttribute("name") || "";
      const rid = first.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || first.getAttribute("r:id");
      const rels = get("xl/_rels/workbook.xml.rels");
      if (rels && rid) {
        const rel = all(parseXml(rels), "Relationship").find((x) => x.getAttribute("Id") === rid);
        if (rel) { const t = rel.getAttribute("Target"); sheetPath = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""); }
      }
    }
  }
  if (!get(sheetPath)) throw new Error("No sheet found in this file.");
  const shared = get("xl/sharedStrings.xml") ? all(parseXml(get("xl/sharedStrings.xml")), "si").map(textOf) : [];
  // styles: per style number, {b, bg, code}
  const xf = [];
  if (get("xl/styles.xml")) {
    const st = parseXml(get("xl/styles.xml"));
    const custom = {};
    for (const n of all(st, "numFmt")) custom[n.getAttribute("numFmtId")] = n.getAttribute("formatCode");
    const fontsEl = all(st, "fonts")[0], fillsEl = all(st, "fills")[0], xfsEl = all(st, "cellXfs")[0];
    const fonts = fontsEl ? kids(fontsEl, "font").map((f) => { const b = kid(f, "b"); return !!b && b.getAttribute("val") !== "0" && b.getAttribute("val") !== "false"; }) : [];
    const fillList = fillsEl ? kids(fillsEl, "fill").map((f) => {
      const p = kid(f, "patternFill");
      if (!p || p.getAttribute("patternType") !== "solid") return null;
      const fg = kid(p, "fgColor");
      const rgb = fg && fg.getAttribute("rgb");
      return rgb ? nearestShade(rgb.slice(-6)) : null;
    }) : [];
    if (xfsEl) for (const x of kids(xfsEl, "xf")) {
      const id = x.getAttribute("numFmtId") || "0";
      xf.push({ b: !!fonts[+x.getAttribute("fontId") || 0], bg: fillList[+x.getAttribute("fillId") || 0] || null,
        code: custom[id] || BUILTIN_FMT[id] || "" });
    }
  }
  const ws = parseXml(get(sheetPath));
  // 1.10.0: rows frozen at the top (a pane frozen below them)
  let freeze = 0;
  const pane = all(ws, "pane")[0];
  if (pane && /^frozen/.test(pane.getAttribute("state") || "")) freeze = Math.max(0, Math.min(20, parseInt(pane.getAttribute("ySplit") || "0", 10) || 0));
  const cells = [], fmt = [], widths = {}, heights = {}, sharedF = new Map();
  let skipped = 0;
  const yes = (v) => v === "1" || v === "true";
  for (const col of all(ws, "col")) {
    const w = parseFloat(col.getAttribute("width"));
    if (!w || !yes(col.getAttribute("customWidth"))) continue;          // only widths set by hand
    const a = +col.getAttribute("min"), b = Math.min(+col.getAttribute("max"), COLS);
    for (let c = a; c <= b; c++) if (w) widths[c - 1] = Math.round(w * 7 + 5);
  }
  for (const row of all(ws, "row")) {
    const ht = parseFloat(row.getAttribute("ht"));
    const rn = +row.getAttribute("r") - 1;
    if (yes(row.getAttribute("customHeight")) && ht && rn < ROWS) heights[rn] = Math.round(ht / 0.75);
    for (const c of kids(row, "c")) {
      const p = parseRef(c.getAttribute("r") || "");
      if (!p) { if ((c.textContent || "").trim()) skipped++; continue; }
      const [r, cc] = p;
      const style = xf[+(c.getAttribute("s") || 0)] || { b: false, bg: null, code: "" };
      const t = c.getAttribute("t") || "n";
      const fEl = kid(c, "f"), vEl = kid(c, "v");
      let raw = "";
      let pct = false;
      if (fEl) {
        let ftext = fEl.textContent;
        const si = fEl.getAttribute("si");
        if (fEl.getAttribute("t") === "shared" && si !== null) {
          if (ftext) sharedF.set(si, { text: ftext, r, c: cc });
          else if (sharedF.has(si)) { const m = sharedF.get(si); ftext = shiftFormula("=" + m.text, r - m.r, cc - m.c).replace(/^=/, ""); }
        }
        if (ftext) raw = "=" + ftext.replace(/_xlfn\./g, "").replace(/_xlws\./g, "");
        if (/%/.test(style.code)) pct = true;
      }
      if (!raw) {
        const v = vEl ? vEl.textContent : "";
        if (t === "s") raw = shared[+v] ?? "";
        else if (t === "inlineStr") raw = textOf(c);
        else if (t === "str" || t === "e") raw = v;
        else if (t === "b") raw = v === "1" ? "TRUE" : "FALSE";
        else if (v !== "") {
          const n = parseFloat(v);
          const code = style.code;
          if (/%/.test(code)) raw = showNumber(Math.round(n * 100 * 1e9) / 1e9) + "%";
          else if (isDateFmt(code)) raw = serialToText(n, code);
          else {
            const m = /(["']?)([£$€])\1/.exec(code);
            if (m) {
              const neg = n < 0, a = Math.abs(n);
              raw = (neg ? "-" : "") + m[2] + a.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            } else raw = showNumber(n);
          }
        }
      }
      if (raw) cells.push([r, cc, raw]);
      if (style.b || style.bg || pct) fmt.push([r, cc, { b: style.b || undefined, bg: style.bg || undefined, pct: pct || undefined }]);
    }
  }
  return { cells, fmt, widths, heights, name, skipped, freeze };
}

// ------------------------------------------------------------------ CSV
export function readCSV(text) {
  text = text.replace(/^﻿/, "");
  const sep = (() => {                   // , or ; or a tab, whichever the first line uses most
    const line = text.split(/\r?\n/, 1)[0] || "";
    const n = (ch) => line.split(ch).length;
    return n("\t") > n(",") && n("\t") > n(";") ? "\t" : n(";") > n(",") ? ";" : ",";
  })();
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const cells = [];
  let skipped = 0;
  rows.forEach((r, i) => r.forEach((v, j) => {
    if (!v.trim()) return;
    if (i >= ROWS || j >= COLS) { skipped++; return; }
    cells.push([i, j, v.trim()]);
  }));
  return { cells, fmt: [], widths: {}, heights: {}, skipped };
}
