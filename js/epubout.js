// 1.28.0 (as Ross Writer): File ▸ Export ▸ Export as E-book (EPUB)…: the chosen notes or scenes as an EPUB 3 book,
// one chapter for each (a note with several Heading 1s: one for each of them), with its headings, lists, quotes,
// alignment, bold, italic and the rest, links and pictures. Readers that know only EPUB 2 find its NCX too.
import * as wordio from "./wordio.js?v=1.9.22-d1.29.11";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

function sniff(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b[0] === 0x47 && b[1] === 0x49) return "gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "webp";
  return null;
}

// lines (md.finalLines) -> chapters [{ title, lines }]
export function chaptersOf(parts) {
  const out = [];
  for (const { title, lines } of parts) {
    let cur = null;
    for (const ln of lines) {
      if (ln.kind === "h1" || !cur) {
        const t = ln.kind === "h1" ? ln.runs.map((r) => r.t || "").join("").trim() : title;
        cur = { title: t || title || "Chapter", lines: [] };
        out.push(cur);
      }
      cur.lines.push(ln);
    }
  }
  return out.filter((c) => c.lines.some((l) => l.runs.some((r) => (r.t || "").trim() || r.img)) || c.title);
}

async function runsHtml(runs, picture) {
  let h = "";
  for (const r of runs) {
    if (r.img) {
      const p = await picture(r.img);
      if (p) h += `<img src="${p.href}" alt="${esc(r.img.alt || "")}"/>`;
      continue;
    }
    if (!r.t) continue;
    let t = esc(r.t);
    const f = r.f || new Set();
    if (f.has("sup")) t = `<sup>${t}</sup>`;
    if (f.has("sub")) t = `<sub>${t}</sub>`;
    if (f.has("s")) t = `<s>${t}</s>`;
    if (f.has("u")) t = `<span class="u">${t}</span>`;
    if (f.has("h")) t = `<mark>${t}</mark>`;
    if (f.has("i")) t = `<em>${t}</em>`;
    if (f.has("b")) t = `<strong>${t}</strong>`;
    if (r.href && /^(https?:|mailto:)/i.test(r.href)) t = `<a href="${esc(r.href)}">${t}</a>`;
    h += t;
  }
  return h;
}

async function chapterXhtml(ch, lang, picture) {
  let body = "", list = null;
  const close = () => { if (list) { body += `</${list}>\n`; list = null; } };
  for (const ln of ch.lines) {
    const inner = await runsHtml(ln.runs, picture);
    const cls = ln.align && ln.align !== "left" ? ` class="${ln.align}"` : "";
    if (ln.kind === "ul" || ln.kind === "ol") {
      if (list !== ln.kind) { close(); list = ln.kind; body += `<${list}>\n`; }
      body += `<li>${inner}</li>\n`;
      continue;
    }
    close();
    if (/^h[1-6]$/.test(ln.kind || "")) body += `<${ln.kind}${cls}>${inner}</${ln.kind}>\n`;
    else if (ln.kind === "quote") body += `<blockquote><p>${inner}</p></blockquote>\n`;
    else if (!inner.trim()) body += "";
    else body += `<p${cls}>${inner}</p>\n`;
  }
  close();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">\n` +
    `<head><meta charset="UTF-8"/><title>${esc(ch.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n<body>\n${body}</body>\n</html>\n`;
}

const CSS = `body { font-family: serif; line-height: 1.5; margin: 0 5%; }
p { margin: 0; text-indent: 1.4em; }
h1 + p, h2 + p, h3 + p, p.center + p, blockquote + p { text-indent: 0; }
h1 { font-size: 1.6em; text-align: center; margin: 2em 0 1em; }
h2 { font-size: 1.3em; margin: 1.6em 0 .6em; }
h3 { font-size: 1.1em; margin: 1.2em 0 .4em; }
.center { text-align: center; text-indent: 0; margin: .8em 0; }
.right { text-align: right; }
.justify { text-align: justify; }
blockquote { margin: .8em 2em; font-style: italic; }
blockquote p { text-indent: 0; }
.u { text-decoration: underline; }
mark { background: #fff1a8; }
img { max-width: 100%; }
`;

// { title, author, lang, parts: [{ title, lines }], pictureBytes(img) -> Uint8Array|null } -> Blob
export async function makeEpub(o) {
  const lang = o.lang || "en-GB";
  const id = "urn:uuid:" + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(16));
  const chapters = chaptersOf(o.parts);
  const pics = new Map();
  const files = [];
  let k = 0;
  const picture = async (img) => {
    const key = img.target || img.src;
    if (pics.has(key)) return pics.get(key);
    let b = null;
    try { b = await o.pictureBytes(img); } catch (e) { b = null; }
    const ext = b ? sniff(b) : null;
    const got = ext ? { href: `images/p${++k}.${ext}`, ext, bytes: b } : null;
    pics.set(key, got);
    return got;
  };
  const docs = [];
  for (let i = 0; i < chapters.length; i++) docs.push([`ch${String(i + 1).padStart(3, "0")}.xhtml`, await chapterXhtml(chapters[i], lang, picture)]);
  const nav = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">\n` +
    `<head><meta charset="UTF-8"/><title>${esc(o.title)}</title></head>\n<body>\n<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>\n` +
    chapters.map((c, i) => `<li><a href="${docs[i][0]}">${esc(c.title)}</a></li>`).join("\n") + "\n</ol></nav>\n</body>\n</html>\n";
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${id}"/></head>` +
    `<docTitle><text>${esc(o.title)}</text></docTitle><navMap>` +
    chapters.map((c, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(c.title)}</text></navLabel><content src="${docs[i][0]}"/></navPoint>`).join("") +
    "</navMap></ncx>\n";
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const imgs = [...pics.values()].filter(Boolean);
  const opf = `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">\n` +
    `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${id}</dc:identifier><dc:title>${esc(o.title)}</dc:title>` +
    (o.author ? `<dc:creator>${esc(o.author)}</dc:creator>` : "") + `<dc:language>${lang}</dc:language><meta property="dcterms:modified">${now}</meta></metadata>\n<manifest>\n` +
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n` +
    `<item id="css" href="style.css" media-type="text/css"/>\n` +
    docs.map(([n], i) => `<item id="c${i + 1}" href="${n}" media-type="application/xhtml+xml"/>`).join("\n") + "\n" +
    imgs.map((p, i) => `<item id="i${i + 1}" href="${p.href}" media-type="${MIME[p.ext]}"/>`).join("\n") +
    `\n</manifest>\n<spine toc="ncx">\n` + docs.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("\n") + "\n</spine>\n</package>\n";
  files.push(["mimetype", "application/epub+zip", false]);
  files.push(["META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n`, true]);
  files.push(["OEBPS/content.opf", opf, true], ["OEBPS/nav.xhtml", nav, true], ["OEBPS/toc.ncx", ncx, true], ["OEBPS/style.css", CSS, true]);
  for (const [n, x] of docs) files.push(["OEBPS/" + n, x, true]);
  for (const p of imgs) files.push(["OEBPS/" + p.href, p.bytes, false]);
  return new Blob([await wordio.zip(files)], { type: "application/epub+zip" });
}
