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
export const QV = "?v=1.9.22-d1.27.3";   // (the data kept offline with this version)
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
