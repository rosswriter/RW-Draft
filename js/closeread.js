// 1.28.0: Close Reading's engine, as Ross Writer's (closeread.py), for Writing Check and Close Reading. The text's
// paragraphs, sentences and words, each word marked as speech or narration; Creole and dialect read as voice, never
// as error. Data (vendor/closeread/, the same files as Ross Writer's): how common each word is (words.tsv.gz,
// wordfreq, CC BY-SA 4.0), measures from 19 public-domain books (shelf.json.gz), Creole spellings (creole.txt).

export const APOS = "\u2019";
export const WORD = /[A-Za-z\u00C0-\u024F]+(?:[\u2019'][A-Za-z\u00C0-\u024F]+)*/g;
export const STOP = new Set(`a an the and or but nor so yet for of to in on at by with from up down out over under into onto off about
above below after before around through across along against among between behind beyond during without within upon
toward towards as than then that this these those there here where when while who whom whose which what why how
i me my mine myself you your yours yourself he him his himself she her hers herself it its itself we us our ours
they them their theirs themselves one ones is am are was were be been being have has had having do does did doing
will would shall should can could may might must not no yes all any some each every both either neither such own
same other another more most much many few less least very too just only also even still again ever never always
if unless because though although whether until till since once ago now soon yet already almost quite rather
s t d ll m re ve o oh ah mr mrs miss dr st said says say`.split(/\s+/));
export const FILTER = ["saw", "see", "sees", "seeing", "seen", "heard", "hear", "hears", "hearing", "felt", "feel", "feels",
  "feeling", "noticed", "notice", "notices", "realised", "realized", "realise", "realize", "realises", "realizes", "watched",
  "watch", "watches", "watching", "wondered", "wonder", "wonders", "knew", "thought", "decided", "looked"];
export const STARTED = ["began to", "begin to", "begins to", "beginning to", "started to", "start to", "starts to", "starting to"];
export const HEDGES = ["seemed", "seem", "seems", "somehow", "almost", "perhaps", "maybe", "as if", "as though", "sort of",
  "kind of", "a little", "a bit", "somewhat", "slightly", "probably", "apparently", "something like"];
export const INTENS = ["very", "really", "just", "so", "quite", "rather", "truly", "extremely", "completely", "totally",
  "utterly", "absolutely", "suddenly"];
export const SPEECH_TAGS = new Set("said says say asked ask called shouted whispered cried told yelled".split(" "));
export const SPEECH = new Set("said says asked replied answered whispered shouted muttered murmured cried called told snapped added continued insisted laughed sighed".split(" "));
export const BODY = new Set(`eyes eye head face hand hands finger fingers feet foot lips mouth shoulder shoulders arm arms back
breath teeth voice gaze glance smile chin brow forehead neck knees fist palm cheek cheeks heart`.split(/\s+/));
export const DET = new Set(["the", "a", "an", "this", "that", "these", "those", "some", "de", "dat"]);
const ABBREV = /\b(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|Prof|Rev|Capt|Col|Gen|Lt|Sgt|No|vs|etc)\.$/;
const SENT_END = /([.!?\u2026]+[\u2019\u201d"')\]]*)(\s+)(?=[\u2018\u201c"(\[]?[A-Z0-9])/g;

export const ZIPF = new Map();
export let SHELF = {};
export const CREOLE = new Set();
let loading = null;
const DATA = "vendor/closeread/";
export const QV = "?v=1.9.22-d1.29.11";   // (the data kept offline with this version)
async function gunzipText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ": " + r.status);
  const s = r.body.pipeThrough(new DecompressionStream("gzip"));
  return await new Response(s).text();
}
export function loadData() {
  if (!loading) loading = (async () => {
    try {
      const t = await gunzipText(DATA + "words.tsv.gz" + QV);
      for (const line of t.split("\n")) { const k = line.indexOf("\t"); if (k > 0) ZIPF.set(line.slice(0, k), parseInt(line.slice(k + 1), 10) / 10); }
    } catch (e) { /* without it: no word is unusual */ }
    try { SHELF = JSON.parse(await gunzipText(DATA + "shelf.json.gz" + QV)); } catch (e) { SHELF = {}; }
    try {
      const t = await (await fetch(DATA + "creole.txt" + QV)).text();
      for (let line of t.split("\n")) { line = line.split("#")[0].trim().toLowerCase(); if (line) CREOLE.add(line); }
    } catch (e) { /* none */ }
  })();
  return loading;
}

export const isAlpha = (c) => !!c && /\p{L}/u.test(c);
export const isUpper = (c) => !!c && /\p{Lu}/u.test(c);
export const isSpace = (c) => !!c && /\s/.test(c);
export const norm = (w) => w.toLowerCase().split(APOS).join("'");
export function base(w) { const k = norm(w); return k.endsWith("'s") ? k.slice(0, -2) : k; }
export function stem(w) {
  w = w.toLowerCase().split(APOS).join("'");
  if (w.endsWith("'s")) w = w.slice(0, -2);
  for (const [suf, rep] of [["ies", "y"], ["ied", "y"], ["ing", ""], ["ed", ""], ["es", ""], ["s", ""], ["ly", ""]]) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) { w = w.slice(0, w.length - suf.length) + rep; break; }
  }
  if (w.length > 4 && w[w.length - 1] === w[w.length - 2] && !"ls".includes(w[w.length - 1])) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}
export function zipfOf(w) { const k = base(w); return ZIPF.get(k) || ZIPF.get(stem(k)) || 0; }
export const perK = (count, n) => (n ? 1000 * count / n : 0);

// matches of rx in s from a up to (not past) b, as Python's finditer(s, a, b)
export function* finditer(rx, s, a = 0, b = s.length) {
  const r = new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : rx.flags + "g");
  const t = b < s.length ? s.slice(0, b) : s;
  r.lastIndex = a;
  let m;
  while ((m = r.exec(t))) {
    if (m[0] === "") { r.lastIndex++; continue; }
    yield m;
  }
}
export const findall = (rx, s) => [...finditer(rx, s)].map((m) => m[0]);

// ------------------------------------------------------------------ dialogue
export function speechSpans(par) {
  const spans = [];
  if (par.includes("\u201c") || par.includes('"')) {
    for (const m of finditer(/\u201c[^\u201d]*(?:\u201d|$)|"[^"]*(?:"|$)/g, par)) spans.push([m.index, m.index + m[0].length]);
    if (spans.length && !par.includes("\u2018")) return spans;
  }
  let i = 0;
  const n = par.length;
  while (i < n) {
    const k = par.indexOf("\u2018", i);
    if (k < 0) break;
    if (k > 0 && isAlpha(par[k - 1])) { i = k + 1; continue; }
    let j = k + 1, end = -1, cand = -1;
    for (;;) {
      j = par.indexOf(APOS, j);
      if (j < 0) break;
      const nxt = j + 1 < n ? par[j + 1] : " ";
      const prv = j > 0 ? par[j - 1] : " ";
      if (isAlpha(nxt)) { j++; continue; }
      if (",.!?\u2026;:-\u2013\u2014".includes(prv) || ".,;:!?\u2026".includes(nxt) || j + 1 >= n) { end = j + 1; break; }
      if (cand < 0) cand = j + 1;
      if (par.indexOf("\u2018", j) < 0 && par.indexOf(APOS, j + 1) < 0) break;
      j++;
    }
    if (end < 0) end = cand > 0 ? cand : n;
    spans.push([k, end]);
    i = end;
  }
  spans.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return spans;
}
export function smarten(par) {
  if (!par.includes("'")) return par;
  const out = [...par];
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== "'") continue;
    const prv = i ? par[i - 1] : " ";
    const nxt = i + 1 < par.length ? par[i + 1] : " ";
    out[i] = (isSpace(prv) || "([{\u2014\u2013-\u201c\"".includes(prv)) && !isSpace(nxt) ? "\u2018" : APOS;
  }
  return out.join("");
}
export function sentences(par) {
  const out = [];
  let s = 0;
  for (const m of finditer(SENT_END, par)) {
    const end1 = m.index + m[1].length;
    if (ABBREV.test(par.slice(s, end1).replace(/[\u2019\u201d"')\]]+$/, ""))) continue;
    out.push([s, end1]);
    s = m.index + m[0].length;
  }
  if (s < par.length && par.slice(s).trim()) out.push([s, par.length]);
  return out;
}

const countUp = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by);

// ------------------------------------------------------------------ the text, prepared
// words: [word, par, start, end, in speech, sentence]; sents: [par, start, end, n words, mostly speech, first word]
export class Part {
  constructor(title, pars, pos = null, voiceExtra = []) {
    this.title = title;
    this.pars = pars.map(smarten);
    if (!pos) { pos = []; let p = 0; for (const t of this.pars) { pos.push(p); p += t.length + 1; } }
    this.pos = [...pos];
    this.words = [];
    this.spans = new Map();
    this.sents = [];
    this.pars.forEach((par, pi) => {
      if (!par.trim()) return;
      let spans = speechSpans(par);
      const keep = [];
      for (const [sa, sb] of spans) {
        const inner = findall(WORD, par.slice(sa, sb));
        const before = par.slice(0, sa).trimEnd();
        const lastWord = before.split(/\s+/).filter(Boolean).pop();
        if (inner.length <= 3 && before && isAlpha(before[before.length - 1]) && !(lastWord && SPEECH_TAGS.has(norm(lastWord)))) continue;
        keep.push([sa, sb]);
      }
      spans = keep;
      this.spans.set(pi, keep);
      const inspeech = (c) => { for (const [a, b] of spans) { if (a <= c && c < b) return true; if (a > c) break; } return false; };
      for (const [a, b] of sentences(par)) {
        const ws = [...finditer(WORD, par, a, b)];
        if (!ws.length) continue;
        const flags = ws.map((m) => inspeech(m.index));
        const si = this.sents.length;
        this.sents.push([pi, a, b, ws.length, flags.filter(Boolean).length * 2 > ws.length, this.words.length]);
        ws.forEach((m, q) => this.words.push([m[0], pi, m.index, m.index + m[0].length, flags[q], si]));
      }
    });
    this.n = this.words.length;
    this.lw = this.words.map((w) => norm(w[0]));
    this.st = this.lw.map(stem);
    this._index = new Map();
    this.n_narr = this.words.filter((w) => !w[4]).length;
    const firsts = new Set(this.sents.map((s) => s[5]));
    const caps = new Map(), lower = new Map(), inSpeech = new Map();
    this.words.forEach((w, idx) => {
      const k = base(w[0]);
      if (w[4]) countUp(inSpeech, k);
      if (isUpper(w[0][0])) {
        const pre = this.pars[w[1]].slice(Math.max(0, w[2] - 2), w[2]).trim();
        if (!firsts.has(idx) && !["\u2018", "\u201c", '"'].includes(pre)) countUp(caps, k);
      } else countUp(lower, k);
    });
    this.names = new Set([...caps].filter(([k, c]) => c >= 2 && (lower.get(k) || 0) <= 0.05 * c && !STOP.has(k) && k !== "i").map(([k]) => k));
    this.voice = new Set(voiceExtra);
    for (const k of new Set(this.words.map((w) => base(w[0])))) {
      if (this.names.has(k)) continue;
      if (CREOLE.has(k) || this.voice.has(k)) { this.voice.add(k); continue; }
      const z = ZIPF.get(k) || 0;
      if (z >= 2.6) continue;
      if (k.endsWith("in") && (ZIPF.get(k + "g") || 0) >= 3.0) this.voice.add(k);
      else if (!z && inSpeech.get(k)) this.voice.add(k);
    }
    this.voice_count = this.words.filter((w) => this.voice.has(base(w[0]))).length;
  }
  at(pi, a, b) { return [this.pos[pi] + a, this.pos[pi] + b]; }
  wordAt(i) { const w = this.words[i]; return this.at(w[1], w[2], w[3]); }
  sentAt(si) { const s = this.sents[si]; return this.at(s[0], s[1], s[2]); }
  snippet(pi, a, b, pad = 60) {
    const par = this.pars[pi];
    let s = Math.max(0, a - pad), e = Math.min(par.length, b + pad);
    while (s > 0 && par[s - 1] !== " ") s--;
    while (e < par.length && par[e] !== " ") e++;
    return (s > 0 ? "…" : "") + par.slice(s, e).trim() + (e < par.length ? "…" : "");
  }
  find(phrase, speech = false) {
    const want = phrase.toLowerCase().split(APOS).join("'").split(/\s+/).filter(Boolean);
    const n = want.length;
    if (!n) return [];
    let ix = this._index.get(speech);
    if (!ix) {
      ix = new Map();
      this.words.forEach((w, i) => { if (w[4] === speech) { const k = this.lw[i]; if (!ix.has(k)) ix.set(k, []); ix.get(k).push(i); } });
      this._index.set(speech, ix);
    }
    const out = [];
    for (const i of ix.get(want[0]) || []) {
      if (i + n <= this.lw.length && want.every((x, q) => this.lw[i + q] === x) && want.every((_, q) => this.words[i + q][4] === speech)) out.push([i, n]);
    }
    return out;
  }
  spanOf(i, n) { return [this.wordAt(i)[0], this.wordAt(i + n - 1)[1]]; }
}

// ------------------------------------------------------------------ small helpers, as Python's
// round(x, d): half to even, as Python rounds (so the figures match Ross Writer's)
export function rnd(x, d = 0) {
  // a true tie (the exact value ends in 5 just past the place): to even, as Python; else by the exact value
  const ex = Math.abs(x).toFixed(Math.min(100, d + 60));
  const k = ex.indexOf(".") + 1 + d;
  if (/^50*$/.test(ex.slice(k))) {
    const m = Math.pow(10, d), f = Math.floor(Math.abs(x) * m);
    return Math.sign(x) * (f % 2 === 0 ? f : f + 1) / m;
  }
  return parseFloat(x.toFixed(d));
}
const counter = (it) => { const m = new Map(); for (const k of it) m.set(k, (m.get(k) || 0) + 1); return m; };
// most_common: by count, ties in the order first seen
export const mostCommon = (m, n = Infinity) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
const setOf = (s) => new Set(s.split(/\s+/).filter(Boolean));
const pushTo = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };

// ------------------------------------------------------------------ echoes
export function echoes(part, window = 120, speech = false) {
  const last = new Map(), found = [];
  const { words, lw, st: sts } = part;
  const local = counter(sts.filter((_, i) => words[i][4] === speech));
  const where = new Map();
  words.forEach((x, i) => { if (x[4] === speech) pushTo(where, sts[i], i); });
  const starts = new Set(part.sents.map((s) => s[5]));
  for (let i = 0; i < words.length; i++) {
    const [w, , , , sp, si] = words[i];
    if (sp !== speech) continue;
    const k = lw[i];
    if (STOP.has(k) || k.length < 3) continue;
    const kb = k.endsWith("'s") ? k.slice(0, -2) : k;
    if (part.names.has(kb) || part.voice.has(kb)) continue;
    const st = sts[i];
    const z = ZIPF.get(kb) || ZIPF.get(st) || 0;
    let rare = z ? 6.0 - z : 4.5;
    const c = local.get(st) || 0;
    if (c >= 6) rare -= 0.45 * Math.log2(c / 5.0);
    if (rare <= 0.6) continue;
    const j = last.get(st);
    last.set(st, i);
    if (j === undefined || i - j > window) continue;
    const d = i - j;
    const score = rare * Math.exp(-d / 45.0);
    if (score < 0.55) continue;
    const wj = words[j];
    let kind = "";
    if (i + 1 < words.length && ["again", "too", "once"].includes(lw[i + 1])) kind = "again";
    else if (d <= 3 && si === wj[5]) kind = "figure";
    else if (starts.has(j) && starts.has(i) && si - wj[5] > 0 && si - wj[5] <= 2) kind = "opening";
    else {
      const bi = lw.slice(Math.max(0, i - 2), i), bj = lw.slice(Math.max(0, j - 2), j);
      const ai = lw.slice(i + 1, i + 3), aj = lw.slice(j + 1, j + 3);
      if (bi.length && bi.join(" ") === bj.join(" ") && ai.length && ai.join(" ") === aj.join(" ")) kind = "refrain";
    }
    if (!kind) {
      const near = (where.get(st) || []).filter((q) => i - 45 <= q && q < i + 45).length;
      if (near >= 3) kind = "riff";
    }
    found.push({ word: w, first: j, second: i, dist: d, score: rnd(score, 2), kind });
  }
  return found;
}

// ------------------------------------------------------------------ habits
export function habitShape(g) {
  const content = g.filter((x) => !STOP.has(x) && !DET.has(x));
  if (!content.length) return true;
  if (g.length === 2 && DET.has(g[0]) && !BODY.has(g[1])) return false;
  if (g.length === 2 && ["his", "her", "their", "my", "your", "its"].includes(g[0]) && !BODY.has(g[1])) return false;
  return true;
}
export function* ngrams(part, voiceOk = false) {
  const idx = [];
  part.words.forEach((w, i) => { if (!w[4]) idx.push(i); });
  const toks = idx.map((i) => part.lw[i]);
  for (const size of [2, 3, 4]) {
    for (let t = 0; t + size <= toks.length; t++) {
      if (idx[t + size - 1] - idx[t] !== size - 1) continue;
      const g = toks.slice(t, t + size);
      if (g.every((x) => STOP.has(x))) continue;
      if (g.some((x) => part.names.has(x) || (!voiceOk && part.voice.has(x)))) continue;
      if (!g.every((x) => (ZIPF.get(x) || 0) >= 4.3)) continue;
      if (!habitShape(g)) continue;
      yield [g.join(" "), idx[t], size];
    }
  }
}
export function habits(parts, top = 30, minCount = null) {
  const ref = (SHELF.ngrams) || {};
  const counts = new Map(), first = new Map();
  const n = parts.reduce((a, p) => a + p.n_narr, 0);
  if (minCount == null) minCount = Math.max(4, Math.min(8, Math.floor(n / 12000) + 3));
  parts.forEach((p, pn) => {
    for (const [g, i, size] of ngrams(p)) { counts.set(g, (counts.get(g) || 0) + 1); if (!first.has(g)) first.set(g, [pn, i, size]); }
  });
  const res = [];
  for (const [g, c] of counts) {
    if (c < minCount) continue;
    const mine = perK(c, n);
    const rr = ref[g] || 0;
    const ratio = (mine + 0.02) / (rr + 0.02);
    if (ratio < 2.2) continue;
    res.push({ phrase: g, count: c, per_k: rnd(mine, 2), ref_per_k: rnd(rr, 3), ratio: rnd(ratio, 1) });
  }
  res.sort((a, b) => -(Math.log(a.ratio) * Math.sqrt(a.count)) + (Math.log(b.ratio) * Math.sqrt(b.count)));
  const keep = [];
  for (const r of res) {
    if (keep.some((k) => k.phrase.includes(r.phrase) && k.count >= 0.8 * r.count)) continue;
    keep.push(r);
    if (keep.length >= top) break;
  }
  return keep;
}

// ------------------------------------------------------------------ rhythm
export function rhythm(part) {
  const narr = [];
  part.sents.forEach((s, si) => { if (!s[4]) narr.push(si); });
  const lens = narr.map((si) => part.sents[si][3]);
  if (!lens.length) return {};
  const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
  const sd = Math.sqrt(lens.reduce((a, x) => a + (x - mean) ** 2, 0) / lens.length);
  const runs = [];
  let cur = [0];
  for (let i = 1; i < lens.length; i++) {
    const band = cur.map((k) => lens[k]).concat([lens[i]]);
    const avg = band.reduce((a, b) => a + b, 0) / band.length;
    if (Math.max(...band) - Math.min(...band) <= Math.max(4, 0.35 * avg)) cur.push(i);
    else { if (cur.length >= 6) runs.push([cur[0], cur[cur.length - 1]]); cur = [i]; }
  }
  if (cur.length >= 6) runs.push([cur[0], cur[cur.length - 1]]);
  const firsts = narr.map((si) => part.lw[part.sents[si][5]]);
  const openRuns = [];
  let k = 0;
  while (k < firsts.length) {
    let m = k;
    while (m + 1 < firsts.length && firsts[m + 1] === firsts[k]) m++;
    if (m - k + 1 >= 3) openRuns.push([firsts[k], k, m]);
    k = m + 1;
  }
  const pron = new Set(["he", "she", "they", "i", "we", "it", "his", "her"]);
  const lead = counter(firsts);
  let pl = 0;
  for (const w of pron) pl += lead.get(w) || 0;
  return { n: lens.length, mean: rnd(mean, 1), sd: rnd(sd, 1), var: mean ? rnd(sd / mean, 2) : 0, lens, sents: narr, flat_runs: runs, open_runs: openRuns,
    pronoun_lead: rnd(pl / firsts.length, 2), top_openings: mostCommon(lead, 6),
    short: lens.filter((x) => x <= 5).length, long: lens.filter((x) => x >= 40).length };
}

// ------------------------------------------------------------------ distance
export const DIST_GROUPS = [["filter", "Filter verbs", FILTER], ["began", "“Began to”, “started to”", STARTED], ["hedges", "Hedges", HEDGES], ["intens", "Intensifiers", INTENS]];
export function distance(part) {
  const out = { n: part.n_narr };
  for (const [key, , lst] of DIST_GROUPS) {
    const o = {};
    for (const p of lst) { const c = part.find(p).length; if (c) o[p] = c; }
    out[key] = o;
  }
  const tags = [];
  const no = new Set(["only", "early", "family", "holy", "ugly", "lovely", "silly"]);
  for (let k = 0; k < part.words.length - 1; k++) {
    const a = part.lw[k], b = part.lw[k + 1];
    if (SPEECH.has(a) && b.endsWith("ly") && b.length > 4 && !part.words[k][4] && !no.has(b)) tags.push(k);
  }
  out.tags = tags;
  return out;
}

// ------------------------------------------------------------------ load
export function syllables(w) {
  w = w.toLowerCase();
  let n = (w.match(/[aeiouy]+/g) || []).length;
  if (w.endsWith("e") && n > 1 && !w.endsWith("le")) n--;
  return Math.max(1, n);
}
export function load(part) {
  const narr = [];
  part.sents.forEach((s, si) => { if (!s[4]) narr.push(si); });
  const longs = narr.filter((si) => part.sents[si][3] >= 35);
  const clusters = [];
  let i = 0;
  while (i < narr.length - 3) {
    const w4 = narr.slice(i, i + 4);
    if (w4.filter((si) => part.sents[si][3] >= 30).length >= 3) { clusters.push(w4); i += 4; } else i++;
  }
  const pw = counter(part.words.map((w) => w[1]));
  const longPars = [...pw].filter(([, c]) => c >= 220).map(([pi]) => pi).sort((a, b) => a - b);
  const words = part.words.filter((w) => !w[4] && !part.voice.has(base(w[0])) && zipfOf(w[0]) > 0).map((w) => w[0]);
  const syl = words.reduce((a, w) => a + syllables(w), 0);
  const ns = narr.length || 1;
  const fre = words.length ? 206.835 - 1.015 * (words.length / ns) - 84.6 * (syl / words.length) : 0;
  const abstract = words.filter((w) => w.length > 6 && /(tion|ment|ness|ity|ance|ence|ism)$/.test(w.toLowerCase()));
  return { long_sents: longs, clusters, long_pars: longPars, flesch: rnd(fre, 1), abstract_per_k: rnd(perK(abstract.length, words.length), 1) };
}
export function measures(part) { return { echoes: echoes(part), rhythm: rhythm(part), distance: distance(part), load: load(part) }; }
export function summaryNorms() { return SHELF.norms || {}; }

// ================================================================== scenes, characters, presence, edges
const ORNAMENT = /^[\s*#~\u2022\u00b7\u2042\u2051\u2043\u2014\u2013\-=+_.\u00a7\u2766\u273b\u2731]*$/;
export function sceneStarts(meta) {
  const n = meta.length;
  if (!n) return [0];
  const prose = [];
  meta.forEach((m, i) => { if (m.text.trim().length > 60) prose.push(i); });
  const bs = mostCommon(counter(prose.map((i) => meta[i].style)), 1);
  const bodyStyle = bs.length ? bs[0][0] : undefined;
  const bi = mostCommon(counter(prose.filter((i) => meta[i].style === bodyStyle).map((i) => Math.round(meta[i].indent || 0))), 1);
  const bodyInd = bi.length ? bi[0][0] : 0;
  const tops = prose.map((i) => meta[i].top || 0).sort((a, b) => a - b);
  const bodyTop = tops.length ? tops[Math.floor(tops.length / 2)] : 0;
  const opener = new Set();
  const byStyle = new Map();
  meta.forEach((m, i) => { if (m.style !== bodyStyle) pushTo(byStyle, m.style, i); });
  for (const [st, idx] of byStyle) {
    const good = idx.filter((i) => meta[i].text.trim().length > 60 && !meta[i].italic && i > 0 && meta[i - 1].style === bodyStyle);
    if (good.length >= 3 && good.length >= 0.5 * idx.length) opener.add(st);
  }
  const starts = [0];
  const startsWell = (t) => { t = t.trimStart(); return !!t && (isUpper(t[0]) || "\u2018\u201c\"'(".includes(t[0]) || /\d/.test(t[0])); };
  let i = 1;
  while (i < n) {
    const t = meta[i].text.trim();
    const prev = meta[i - 1];
    if ((!t || ORNAMENT.test(t)) && i + 1 < n) {
      let j = i + 1;
      while (j < n && (!meta[j].text.trim() || ORNAMENT.test(meta[j].text.trim()))) j++;
      if (j < n && ((ORNAMENT.test(t) && t) || (prev.text.trim().length > 0 && meta[j].text.length > 40))) {
        if (j - starts[starts.length - 1] > 1) starts.push(j);
      }
      i = j < n ? j + 1 : j;
      continue;
    }
    const isBodyPrev = prev.style === bodyStyle && prev.text.trim().length > 0;
    if (startsWell(t) && t.length > 40) {
      if (opener.has(meta[i].style) && isBodyPrev) starts.push(i);
      else if (bodyInd > 4 && Math.round(meta[i].indent || 0) <= 1 && Math.round(prev.indent || 0) >= bodyInd - 1 && meta[i].style === bodyStyle && !meta[i].italic) starts.push(i);
      else if ((meta[i].top || 0) > bodyTop + 10 && i - starts[starts.length - 1] > 1) starts.push(i);
    }
    i++;
  }
  return [...new Set(starts)].sort((a, b) => a - b);
}

export const TITLES = setOf(`mr mrs ms miss missa mister dr doctor ma pa tanty tantie tante uncle aunty auntie aunt granny grandma grandpa
father mother sister brother nen nennen mama papa mammy captain capt rev reverend pastor teacher mistress madame monsieur sir lady lord
baba bro sis officer sergeant inspector constable nurse judge`);
const PLACE_WORDS = setOf(`street road hill bay gap junction town river beach island isle estate village market church school point lane
avenue square park station harbour harbor mountain ridge valley bridge house hall hospital college street's city county parish district reef cove falls lake`);
const PLACE_BEFORE = setOf("in at on to from into towards toward near across through past outside inside around beyond of");
const PERSON_AFTER = setOf(`said says asked replied shouted whispered cried called laughed smiled nodded looked turned stood sat walked came
went was had did could would didn't wasn't hadn't knew felt thought took put got made told saw heard left kept began gave pulled pushed
raised stared shook is has does say tell come go gone wanted watched held reached and who herself himself`);
export const ROLES = ["the boy", "the girl", "the man", "the woman", "the old man", "the old woman", "the stranger", "the child",
  "the baby", "the doctor", "the priest", "the teacher", "the young man", "the young woman", "the little girl",
  "the little boy", "the new man", "the fisherman", "the white man", "the white woman", "the white girl",
  "the old couple", "the driver", "the soldier", "the nurse", "the officer", "the lady",
  "his mother", "her mother", "my mother", "his father", "her father", "my father", "their mother",
  "their father", "his wife", "her husband", "my wife", "my husband", "his brother", "her brother",
  "his sister", "her sister", "my sister", "my brother", "his grandmother", "her grandmother",
  "my grandmother", "the grandmother", "granny", "the mother", "the father"];
const capWord = (x) => x ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x;

export function characters(part, corrections = null, minCount = 3) {
  corrections = corrections || {};
  const merge = new Map(Object.entries(corrections.merge || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const nots = new Set((corrections.not || []).map((x) => x.toLowerCase()));
  const adds = [...(corrections.add || [])];
  const { words, lw } = part;
  const firsts = new Set(part.sents.map((s) => s[5]));
  const cand = new Map(), person = new Map(), place = new Map();
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (let i = 0; i < words.length; i++) {
    const w = words[i], t = w[0];
    if (!isUpper(t[0])) continue;
    const k = base(t);
    if (STOP.has(k) || TITLES.has(k) || k.length < 2) continue;
    if (!part.names.has(k) && !(!firsts.has(i) && (ZIPF.get(k) || 0) < 3.2)) continue;
    pushTo(cand, k, i);
    const prev = i ? lw[i - 1] : "";
    const nxt = i + 1 < lw.length ? lw[i + 1] : "";
    if (TITLES.has(prev.replace(/\.+$/, "")) || PERSON_AFTER.has(nxt) || lw[i].endsWith("'s") || SPEECH.has(prev)) inc(person, k);
    if (PLACE_BEFORE.has(prev) || (prev === "the" && i > 1 && PLACE_BEFORE.has(lw[i - 2])) || PLACE_WORDS.has(nxt)) inc(place, k);
    if (w[4] && i + 1 < words.length && ",!?".includes(part.pars[w[1]].slice(w[3], w[3] + 1) || "x")) inc(person, k);
  }
  const found = new Map();
  for (const [k, idx] of cand) {
    if (idx.length < minCount || nots.has(k)) continue;
    const pk = person.get(k) || 0, pl = place.get(k) || 0;
    if (pl > pk || pk < 2 || pk < 0.2 * idx.length) continue;
    found.set(k, [...idx]);
  }
  const keys = [...found.keys()].sort((a, b) => found.get(b).length - found.get(a).length);
  for (const k of [...keys]) {
    for (const big of keys) {
      if (big !== k && found.has(big) && found.has(k) && k.length >= 3 && big.startsWith(k) && found.get(k).length < found.get(big).length) {
        found.set(big, found.get(big).concat(found.get(k)));
        found.delete(k);
        break;
      }
    }
  }
  for (const r of ROLES) {
    const hits = part.find(r);
    if (hits.length >= Math.max(minCount, 4) && !nots.has(r)) found.set(r, hits.map(([i]) => i));
  }
  for (const a of adds) {
    const hits = part.find(a.toLowerCase());
    if (hits.length) found.set(a.toLowerCase(), hits.map(([i]) => i));
  }
  for (const [alias, name] of merge) {
    if (found.has(alias)) {
      const target = name.toLowerCase();
      if (!found.has(target)) found.set(target, []);
      found.set(target, found.get(target).concat(found.get(alias)));
      found.delete(alias);
    }
  }
  const out = [];
  const roleHead = ["the", "his", "her", "my", "their"];
  for (const [k, idx0] of found) {
    const idx = [...new Set(idx0)].sort((a, b) => a - b);
    let disp = k.includes(" ") && roleHead.includes(k.split(" ")[0]) ? k : k.split(" ").map(capWord).join(" ");
    const forms = counter(idx.filter((i) => !k.includes(" ") && isUpper(words[i][0][0])).map((i) => words[i][0].replace("\u2019s", "").replace("'s", "")));
    if (forms.size) {
      disp = mostCommon(forms, 1)[0][0];
      if (disp === disp.toUpperCase() && disp.length > 3) disp = capWord(disp);
    }
    out.push({ name: disp, key: k, kind: [...roleHead, "granny"].includes(k.split(" ")[0]) ? "role" : "name", count: idx.length, at: idx });
  }
  out.sort((a, b) => b.count - a.count);
  return out;
}

// ------------------------------------------------------------------ edges
const TIME_START = /^(every|each|one|that|this|next|the next|last|early|late|later|by|it was|it is|it's|mornings?|evenings?|nights?|afternoons?|weekends?|dawn|dusk|midnight|noon|sunday|monday|tuesday|wednesday|thursday|friday|saturday|january|february|march|april|may|june|july|august|september|october|november|december|in the|on the|at the|half past|the day|the night|the morning|the evening|the following|for the past|years|weeks|days|when)\b/i;
const TIME_WORDS = /\b(morning|evening|night|afternoon|day|week|month|year|season|hour|dawn|dusk|o'clock|o\u2019clock|midnight|noon|sunday|monday|friday|saturday|time)\b/i;
export const THINK = /\b(knew|thought|wondered|remembered|realised|realized|understood|believed|wished|hoped|imagined|supposed|decided|felt|forgot|forgotten|know|think|wonder|remember|never)\b/i;
export const EDGE_LABEL = { dialogue: "Dialogue", question: "A question", time: "Time or place", reflection: "Reflection", image: "An image", action: "Action" };
export function sentenceKind(part, si) {
  const [pi, a, b, n, sp, fw] = part.sents[si];
  const t = part.pars[pi].slice(a, b).trim();
  if (sp || "\u2018\u201c\"".includes(t[0] || "x")) return "dialogue";
  if (t.replace(/[\u2019\u201d"' ]+$/, "").endsWith("?")) return "question";
  if (TIME_START.test(t) && TIME_WORDS.test(t.slice(0, 60))) return "time";
  if (THINK.test(t)) return "reflection";
  const first = [];
  for (let q = fw; q < Math.min(fw + 4, fw + n); q++) first.push(part.lw[q]);
  const pron = new Set(["he", "she", "they", "i", "we", "you"]);
  const hasPron = first.some((x) => pron.has(x));
  if (first.length && (part.names.has(base(first[0])) || TITLES.has(first[0].replace(/\.+$/, "")))) return "action";
  if (first.length && ["the", "a", "an", "its", "their"].includes(first[0]) && !hasPron && !ROLES.includes(first.slice(0, 3).join(" ")) && !ROLES.includes(first.slice(0, 2).join(" "))) return "image";
  if (n <= 4 && !hasPron) return "image";
  return "action";
}
export function edges(part, scenes) {
  const bounds = [...scenes, part.pars.length];
  const out = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    const a = bounds[k], z = bounds[k + 1];
    const ss = [];
    part.sents.forEach((s, si) => { if (a <= s[0] && s[0] < z) ss.push(si); });
    while (ss.length > 1 && part.pars[part.sents[ss[0]][0]].trim().length < 40 && k === 0 && part.sents[ss[0]][0] < part.sents[ss[ss.length - 1]][0]) ss.shift();
    while (ss.length > 1 && k === bounds.length - 2) {
      const t = part.pars[part.sents[ss[ss.length - 1]][0]].trim();
      if (t.length < 40 && (t.toUpperCase() === t || /^[\dIVXLC]+\s*[:.]/.test(t))) ss.pop(); else break;
    }
    if (!ss.length) continue;
    const first = ss[0], last = ss[ss.length - 1];
    out.push({ scene: k, open: first, close: last, open_kind: sentenceKind(part, first), close_kind: sentenceKind(part, last), words: ss.reduce((x, s) => x + part.sents[s][3], 0) });
  }
  return out;
}

// ================================================================== speakers, voices, texture
export const SAY = setOf(`said says say saying asked asks ask replied replies answered answers whispered whispers shouted shouts
yelled yells muttered mutters murmured murmurs cried cries called calls told tells snapped snaps added adds
continued continues insisted insists laughed laughs sighed sighs growled growls hissed hisses grunted grunts
begged begs pleaded pleads protested protests warned warns agreed agrees declared declares demanded demands
explained explains repeated repeats roared roars screamed screams breathed breathes groaned groans mumbled mumbles
offered offers suggested suggests admitted admits announced announces barked barks bellowed bellows boomed booms
chuckled chuckles drawled drawls exclaimed exclaims gasped gasps purred purrs quipped retorted retorts sang sings
shrieked shrieks sneered sneers spat spits stammered stammers stuttered stutters teased teases urged urges wailed
wails went goes interrupted interrupts grumbled grumbles complained complains scolded scolds snorted snorts
sniffed sniffs cooed coos crooned croons yawned yawns sobbed sobs giggled giggles whimpered whimpers mouthed
cursed curses swore swears joked jokes ventured ventures conceded concedes countered counters prompted prompts
greeted greets hollered hollers bawled bawls steupsed`);
const PERSON_NOUNS = setOf(`man woman boy girl child baby men women boys girls fella fellas lady gentleman stranger
doctor priest teacher officer constable sergeant inspector ds dc pc driver soldier nurse shopkeeper fisherman
fishermen youth youths elder elders deacon pastor preacher mother father brother sister wife husband son daughter
uncle aunt aunty granny grandmother grandfather neighbour neighbor friend boss captain sailor vendor waiter barman
bartender guard warden prisoner rasta rastaman visitor tourist one`);
const MALE = new Set(["he", "him", "his", "himself"]);
const FEMALE = new Set(["she", "her", "hers", "herself"]);
const MALE_ROLES = new Set(["the boy", "the man", "the old man", "the young man", "the little boy", "the new man", "the fisherman",
  "the white man", "his father", "her father", "my father", "their father", "the father", "his brother",
  "her brother", "my brother", "her husband", "my husband", "the priest", "the soldier"]);
const FEMALE_ROLES = new Set(["the girl", "the woman", "the old woman", "the young woman", "the little girl", "the white woman",
  "the white girl", "his mother", "her mother", "my mother", "their mother", "the mother",
  "his sister", "her sister", "my sister", "his wife", "my wife", "his grandmother", "her grandmother",
  "my grandmother", "the grandmother", "granny", "the lady", "the nurse"]);
export const NARRATOR = "I (the narrator)";

function sexes(part, chars) {
  const lw = part.lw, sex = new Map();
  for (const c of chars) {
    const k = c.key;
    if (MALE_ROLES.has(k)) { sex.set(k, "m"); continue; }
    if (FEMALE_ROLES.has(k)) { sex.set(k, "f"); continue; }
    let m = 0, f = 0;
    for (const i of c.at.filter((x) => !part.words[x][4]).slice(0, 200)) {
      for (let q = i + 1; q < Math.min(lw.length, i + 12); q++) {
        if (MALE.has(lw[q])) { m++; break; }
        if (FEMALE.has(lw[q])) { f++; break; }
      }
    }
    sex.set(k, m > f * 1.5 ? "m" : f > m * 1.5 ? "f" : "");
  }
  return sex;
}

export function speakers(part, chars, corrections = null, narratorNames = [], scenes = []) {
  corrections = corrections || {};
  const { words, lw } = part;
  const charsAt = new Map(chars.map((c) => [c.key, new Set(c.at)]));
  const wordChar = new Map();
  for (const [k, at] of charsAt) for (const i of at) if (!wordChar.has(i)) wordChar.set(i, k);
  const namesLower = new Map();
  for (const c of chars) if (c.kind === "name") for (const piece of c.key.split(" ")) if (piece.length >= 3 && !namesLower.has(piece)) namesLower.set(piece, c.key);
  for (const nm of narratorNames) for (const piece of nm.toLowerCase().split(/\s+/)) if (piece.length >= 3) namesLower.set(piece, NARRATOR);
  const narrLower = new Set(narratorNames.map((x) => x.toLowerCase()));
  for (const [k, at] of charsAt) if (narrLower.has(k)) for (const i of at) wordChar.set(i, NARRATOR);
  const sex = sexes(part, chars);
  const firstPerson = words.filter((w, i) => !w[4] && ["i", "me", "my"].includes(lw[i])).length > 0.01 * Math.max(1, part.n_narr);
  const byPar = new Map();
  words.forEach((w, i) => pushTo(byPar, w[1], i));
  const topic = { m: null, f: null };
  let recent = [];
  const lines = [];
  let pair = [];
  let gap = 0;
  const note = (named) => {
    const bySent = new Map();
    for (const [i, k] of named) {
      pushTo(bySent, words[i][5], k);
      const at = recent.indexOf(k);
      if (at >= 0) recent.splice(at, 1);
      recent.push(k);
    }
    for (const si of [...bySent.keys()].sort((a, b) => a - b)) {
      const seen = new Set();
      for (const k of bySent.get(si)) { const sx = sex.get(k); if (sx && !seen.has(sx)) { seen.add(sx); topic[sx] = k; } }
    }
    recent = recent.slice(-8);
  };
  let before = null, still = null;
  const sentFirst = new Set(part.sents.map((s) => s[5]));
  const leadNo = new Set(["to", "at", "with", "and", "between", "of", "for", "from", "by", "like", "behind", "on"]);
  const subjects = (ws) => {
    const out = [];
    for (const i of ws) {
      if (wordChar.has(i) && !words[i][4] && !lw[i].endsWith("'s")) {
        const s0 = part.sents[words[i][5]][5];
        const lead = [];
        for (let q = s0; q < i; q++) if (!words[q][4]) lead.push(q);
        if (lead.length <= 3 && !lead.some((q) => leadNo.has(lw[q]))) out.push([i, wordChar.get(i)]);
      }
    }
    return out;
  };
  const roleSubject = (ws) => {
    for (const i of ws) {
      if (words[i][4] || !sentFirst.has(i) || lw[i] !== "the") continue;
      const ph = ["the"];
      for (let q = i + 1; q < Math.min(i + 4, lw.length); q++) {
        const w = lw[q];
        if (words[q][4] || STOP.has(w) || w.endsWith("ed") || SAY.has(w) || !isAlpha(words[q][0][0])) break;
        ph.push(w);
      }
      if (ph.length >= 2 && ph.length <= 3) {
        const k = ph.join(" "), last = ph[ph.length - 1];
        if (PERSON_NOUNS.has(last) || MALE_ROLES.has(k) || FEMALE_ROLES.has(k) || isUpper(words[i + ph.length - 1][0][0])) return k;
      }
    }
    return null;
  };
  const sceneSet = new Set(scenes || []);
  part.pars.forEach((par, pi) => {
    const ws = byPar.get(pi) || [];
    if (sceneSet.has(pi)) { pair = []; recent = []; before = null; still = null; }
    const named = ws.filter((i) => wordChar.has(i) && !words[i][4]).map((i) => [i, wordChar.get(i)]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const speech = ws.filter((i) => words[i][4]);
    if (!speech.length) {
      before = null;
      const subj = subjects(ws);
      if (subj.length) {
        const lastS = Math.max(...subj.map(([i]) => words[i][5]));
        before = subj.filter(([i]) => words[i][5] === lastS).map(([, k]) => k)[0];
      } else if (ws.length && ["he", "she"].includes(lw[ws[0]]) && topic[lw[ws[0]] === "he" ? "m" : "f"]) before = topic[lw[ws[0]] === "he" ? "m" : "f"];
      else if (ws.length) before = roleSubject(ws);
      note(named);
      if (ws.length) { gap++; if (gap >= 3) pair = []; }
      return;
    }
    gap = 0;
    const spans = part.spans.get(pi) || [];
    const text = spans.map(([a, b]) => par.slice(a, b)).join(" ");
    const key = text.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").trim().slice(0, 60);
    const narr = ws.filter((i) => !words[i][4]);
    const narrSet = new Set(narr);
    const addressed = new Set();
    for (const i of speech) {
      const k = lw[i] ? namesLower.get(base(lw[i])) : null;
      if (k) {
        const nxt = par.slice(words[i][3], words[i][3] + 1);
        const prv = par.slice(Math.max(0, words[i][2] - 2), words[i][2]);
        if ((nxt && ",!?.\u2026\u2019".includes(nxt)) || prv.includes(",")) addressed.add(k);
      }
    }
    let who = null, how = "";
    if (Object.prototype.hasOwnProperty.call(corrections, key)) { who = corrections[key]; how = "yours"; }
    if (who === null && still && spans.length && spans[0][0] <= 1) { who = still; how = "speech runs on"; }
    if (who === null) {
      for (const i of narr) {
        if (!SAY.has(lw[i])) continue;
        for (const q of [i - 1, i + 1, i - 2, i + 2, i + 3, i - 3]) {
          if (!narrSet.has(q)) continue;
          if (wordChar.has(q)) { who = wordChar.get(q); how = "tag"; break; }
          if (lw[q] === "he" || lw[q] === "she") {
            const sx = lw[q] === "he" ? "m" : "f";
            const same = named.filter(([j, k]) => sex.get(k) === sx && j < q && !lw[j].endsWith("'s")).map(([, k]) => k);
            who = same.length ? same[same.length - 1] : topic[sx];
            if (who == null) {
              const pool = [...pair, ...recent].reverse().filter((k) => k !== NARRATOR && [sx, ""].includes(sex.get(k) || "") && !addressed.has(k));
              who = pool.length ? pool[0] : null;
            }
            how = "tag (he/she)";
            break;
          }
          if (lw[q] === "i" && firstPerson) { who = NARRATOR; how = "tag"; break; }
        }
        if (who) break;
      }
    }
    if (who == null) {
      const cand = subjects(narr).map(([, k]) => k).filter((k) => !addressed.has(k));
      if (cand.length) { who = cand[0]; how = "action"; }
    }
    if (who == null && narr.length && lw[narr[0]] === "the") { const r = roleSubject(narr); if (r) { who = r; how = "action"; } }
    if (who == null && narr.length) {
      const first = lw[narr[0]];
      const after = narr[0] > speech[0];
      const reacting = after && narr.length > 1 && ["thought", "knew", "saw", "watched", "felt", "noticed", "wondered", "waited", "heard", "said", "nodded", "shook", "looked", "stared"].includes(lw[narr[1]]);
      if ((first === "he" || first === "she") && topic[first === "he" ? "m" : "f"]) { who = topic[first === "he" ? "m" : "f"]; how = "action (he/she)"; }
      else if ((first === "i" || first === "my") && firstPerson && !(reacting && lw[narr[1]] !== "said")) { who = NARRATOR; how = "action"; }
      else if (reacting && first === "i" && pair.length && pair[pair.length - 1] !== NARRATOR) { who = pair[pair.length - 1]; how = "turn"; }
      else if (reacting && first === "i") { const other = [...recent].reverse().filter((k) => k !== NARRATOR); if (other.length) { who = other[0]; how = "turn"; } }
      const w0 = words[narr[0]][0];
      if (who == null && isUpper(w0[0]) && !STOP.has(base(w0)) && (ZIPF.get(base(w0)) || 0) < 3.6 && w0.toLowerCase() !== "i") { who = base(w0); how = "action"; }
    }
    if (who == null && before && !addressed.has(before)) { who = before; how = "action before"; }
    if (who == null) {
      if (pair.length >= 2) { who = pair[pair.length - 2]; how = "turn"; }
      else if (pair.length === 1) {
        let other = [...recent].reverse().filter((k) => k !== pair[pair.length - 1] && !addressed.has(k));
        if (firstPerson && pair[pair.length - 1] !== NARRATOR) other = [NARRATOR, ...other];
        if (other.length) { who = other[0]; how = "turn"; }
      }
      if (who && addressed.has(who)) {
        const rest = pair.filter((k) => !addressed.has(k));
        who = rest.length ? rest[rest.length - 1] : null;
        how = who ? "turn" : "";
      }
    }
    if (who == null && addressed.size) {
      const other = [...recent].reverse().filter((k) => !addressed.has(k));
      if (other.length) { who = other[0]; how = "spoken to"; }
    }
    if (who == null) { who = ""; how = "unknown"; }
    lines.push({ para: pi, spans, text, speaker: who, how, key, words: speech.length, first: speech[0], last: speech[speech.length - 1] });
    before = null;
    const lastSpan = spans.length ? spans[spans.length - 1] : null;
    const tail = lastSpan ? par.slice(lastSpan[0], lastSpan[1]).trimEnd() : "";
    still = who && lastSpan && lastSpan[1] >= par.trimEnd().length - 1 && !["\u2019", "\u201d", '"'].includes(tail.slice(-1)) ? who : null;
    if (who) {
      const at = pair.indexOf(who);
      if (at >= 0) pair.splice(at, 1);
      pair.push(who);
      pair = pair.slice(-2);
      for (const k of addressed) if (k !== who && !pair.includes(k)) { pair.unshift(k); pair = pair.slice(-2); }
    }
    note(named);
  });
  return lines;
}

export function voiceProfiles(part, lines, minWords = 120) {
  const by = new Map();
  for (const ln of lines) if (ln.speaker) pushTo(by, ln.speaker, ln);
  const toks = new Map();
  for (const [k, ls] of by) {
    const t = [];
    for (const ln of ls) for (let i = ln.first; i <= ln.last; i++) if (part.words[i][4]) t.push(part.lw[i]);
    toks.set(k, t);
  }
  const keep = [...by.keys()].filter((k) => toks.get(k).length >= minWords);
  const allc = new Map();
  for (const k of keep) for (const w of toks.get(k)) allc.set(w, (allc.get(w) || 0) + 1);
  const total = [...allc.values()].reduce((a, b) => a + b, 0) || 1;
  const profs = {};
  for (const k of keep) {
    const t = toks.get(k), c = counter(t), n = t.length, others = total - n;
    const dist = [];
    for (const [w, x] of c) {
      if (x < 3 || w.length < 2) continue;
      const o = allc.get(w) - x;
      const mine = (x + 0.5) / (n + 1), theirs = (o + 0.5) / (others + 1);
      const z = ZIPF.get(w) || 0;
      const lift = Math.log(mine / theirs);
      if (lift > 0.7) dist.push([lift * Math.sqrt(x) + ((!z || part.voice.has(w)) ? 0.3 : 0), w, x]);
    }
    dist.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0) || b[2] - a[2]);
    const bi = new Map();
    for (let q = 0; q < t.length - 1; q++) { const g = t[q] + " " + t[q + 1]; bi.set(g, (bi.get(g) || 0) + 1); }
    const sig = mostCommon(bi, 40).filter(([g, x]) => x >= 3 && !g.split(" ").every((y) => STOP.has(y))).slice(0, 6);
    const texts = by.get(k).map((ln) => ln.text);
    const q = texts.filter((x) => x.includes("?")).length, ex = texts.filter((x) => x.includes("!")).length;
    const voice = t.filter((w) => part.voice.has(w) || (w.endsWith("'s") && part.voice.has(w.slice(0, -2)))).length;
    const L = by.get(k).length;
    profs[k] = { speaker: k, lines: L, words: n, per_line: rnd(n / L, 1), questions: rnd(q / L, 2), exclaims: rnd(ex / L, 2),
      creole: n ? rnd(voice / n, 2) : 0, theirs: dist.slice(0, 10).map(([, w, x]) => [w, x]), phrases: sig };
  }
  const namey = new Set([...part.names, ...TITLES, "miss", "missa", "mister", "sir"]);
  const common = mostCommon(allc, 120).map(([w]) => w).filter((w) => !namey.has(base(w))).slice(0, 80);
  const feats = {};
  for (const k of keep) {
    const c = counter(toks.get(k)), n = toks.get(k).length;
    feats[k] = common.map((w) => (c.get(w) || 0) / n).concat([profs[k].per_line, profs[k].questions, profs[k].creole]);
  }
  const names = common.concat(["(length of line)", "(questions)", "(Creole)"]);
  const z = {};
  for (const k of keep) z[k] = [];
  if (keep.length >= 2) {
    for (let j = 0; j < names.length; j++) {
      const col = keep.map((k) => feats[k][j]);
      const mu = col.reduce((a, b) => a + b, 0) / col.length;
      const sd = Math.sqrt(col.reduce((a, x) => a + (x - mu) ** 2, 0) / col.length) || 1.0;
      for (const k of keep) z[k].push((feats[k][j] - mu) / sd);
    }
  }
  const pairs = [];
  const LONG = { "(length of line)": "length to a line", "(questions)": "questions", "(Creole)": "Creole" };
  for (let i = 0; i < keep.length; i++) {
    for (const b_ of keep.slice(i + 1)) {
      const a_ = keep[i];
      const za = z[a_], zb = z[b_];
      const d = za.reduce((s, x, j) => s + Math.abs(x - zb[j]), 0) / Math.max(1, names.length);
      const diffs = za.map((x, j) => [Math.abs(x - zb[j]), names[j], x - zb[j]]).sort((p, q) => q[0] - p[0] || (p[1] < q[1] ? 1 : -1));
      const shared = za.map((x, j) => [Math.min(x, zb[j]), names[j], x > 0.6 && zb[j] > 0.6]).filter((r) => r[2]).sort((p, q) => q[0] - p[0] || (p[1] < q[1] ? 1 : -1));
      const whyApart = diffs.slice(0, 4).map(([, nm, sign]) => {
        const who = sign > 0 ? a_ : b_;
        return nm.startsWith("(") ? `${who}: more ${LONG[nm]}` : `${who} leans on “${nm}”`;
      });
      pairs.push({ a: a_, b: b_, delta: rnd(d, 2), shared: shared.slice(0, 4).map((r) => r[1]), apart: whyApart });
    }
  }
  pairs.sort((x, y) => x.delta - y.delta);
  return [keep.sort((x, y) => profs[y].words - profs[x].words).map((k) => profs[k]), pairs];
}

export const SENSES = {
  sight: setOf(`see saw seen sees seeing look looked looks looking watch watched watching glance glanced stare stared
    staring gaze gazed glimpse glimpsed light lit dark darkness shadow shadows bright brightness glint glinted
    gleam gleamed glow glowed glowing shine shone shining shimmer shimmered flash flashed flicker flickered
    sparkle dim pale colour colours color colors red blue green yellow white black grey gray gold golden silver
    purple pink orange brown eyes sun sunlight moon moonlight lamp candle blaze blazing`),
  sound: setOf(`hear heard hears hearing listen listened listening sound sounds sounded noise noises voice voices
    whisper whispered shout shouted scream screamed cry cried laugh laughed laughter hum hummed rumble rumbled
    roar roared bang banged clatter crash thud ring rang bell bells music song songs sing sang drum drums
    silence silent quiet loud hiss hissed creak creaked whistle whistled murmur murmured echo echoed buzz buzzed
    thunder rattle rattled click clicked knock knocked chime howl howled bark barked crow splash splashed tap
    tapped wail wailed groan groaned sob sobbed`),
  smell: setOf(`smell smelled smelt smells smelling scent scented stink stank stench odour odor fragrance fragrant
    perfume reek reeked sniff sniffed aroma whiff musty rotten rot smoke smoky incense rancid`),
  touch: setOf(`touch touched touching feel felt warm warmth cold hot heat cool rough smooth soft hard wet damp dry
    sharp sticky itch itched sting stung pain ache ached press pressed grip gripped stroke stroked brush
    brushed skin sweat sweated shiver shivered tremble trembled chill prickle tickle burn burned burnt numb
    slippery greasy clammy`),
  taste: setOf(`taste tasted tastes sweet sweetness sour bitter salt salty spicy pepper tongue lick licked swallow
    swallowed chew chewed flavour flavor delicious bland honey sugar mouthful sip sipped`),
};
const THING_START = new Set(["the", "a", "an", "its", "it", "there", "this", "that", "these", "those"]);
export const TEXTURE_LABEL = [["dialogue", "Dialogue"], ["action", "Action"], ["thought", "Thought"], ["description", "Description"]];
export function textureKind(part, si, charsFirst) {
  const [pi, a, b, n, sp, fw] = part.sents[si];
  if (sp) return "dialogue";
  const t = part.pars[pi].slice(a, b);
  if (THINK.test(t) || t.trimEnd().endsWith("?")) return "thought";
  const first = fw < part.lw.length ? part.lw[fw] : "";
  const head = part.lw.slice(fw, fw + 5);
  if (["he", "she", "they", "i", "we", "you"].includes(first) || charsFirst.has(fw)) {
    if (head.length > 1 && ["was", "were", "is", "are", "had", "has", "seemed"].includes(head[1])) {
      return !head.slice(2, 4).some((x) => x.endsWith("ed") || x.endsWith("ing")) ? "description" : "action";
    }
    return "action";
  }
  if (THING_START.has(first) || n <= 6) return "description";
  return "action";
}
export function texture(part, scenes, chars) {
  const starts = new Set();
  for (const c of chars) for (const i of c.at) starts.add(i);
  const bounds = [...((scenes && scenes.length) ? scenes : [0]), part.pars.length];
  const out = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    const a = bounds[k], z = bounds[k + 1];
    const mix = new Map(), sense = new Map();
    const sents = [];
    part.sents.forEach((s, si) => { if (a <= s[0] && s[0] < z) sents.push(si); });
    if (!sents.length) continue;
    for (const si of sents) {
      const s = part.sents[si];
      const kd = textureKind(part, si, starts);
      mix.set(kd, (mix.get(kd) || 0) + s[3]);
      if (!s[4]) {
        for (let q = s[5]; q < s[5] + s[3]; q++) {
          const w = part.lw[q];
          for (const sk in SENSES) if (SENSES[sk].has(w)) sense.set(sk, (sense.get(sk) || 0) + 1);
        }
      }
    }
    const n = [...mix.values()].reduce((x, y) => x + y, 0) || 1;
    const nn = sents.filter((si) => !part.sents[si][4]).reduce((x, si) => x + part.sents[si][3], 0) || 1;
    const m = {}, se = {}, sc = {};
    for (const [key] of TEXTURE_LABEL) m[key] = rnd((mix.get(key) || 0) / n, 3);
    for (const sk in SENSES) se[sk] = rnd(perK(sense.get(sk) || 0, nn), 1);
    for (const [sk, v] of sense) sc[sk] = v;
    out.push({ scene: k, words: n, first: sents[0], mix: m, senses: se, sense_counts: sc });
  }
  return out;
}
