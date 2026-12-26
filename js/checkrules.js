// 1.28.0: Writing Check's rules, as Ross Writer's (checkrules.py): slips, confused words, agreement, consistency
// and clarity. The word lists and patterns are one file both programs read: vendor/closeread/checkrules.json.
// Dialogue is left alone unless asked; a word read as voice (Creole, dialect) is never flagged, and agreement isn't
// checked in a sentence that has one. Each issue: {cat, rule, a, b (places in the document), text, msg, fixes, key, par}.
import * as C from "./closeread.js?v=1.9.22-d1.29.10";

export let R = null;
export let CATS = [];
export const CAT_LABEL = {};
let CONFUSED = [], AGREE = [], PASSIVE = null, ISE = null, ISE_FULL = null, VERY_RX = null, CLARITY = [];
let loading = null;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ap = (p) => p.split("'").join("['\u2019]");
// Python's (?i) patterns in JS: the same, with the flags as JS writes them
const rx = (p, f = "gi") => new RegExp(p, f + (/\\p\{/.test(p) ? "u" : ""));

export function loadRules() {
  if (!loading) loading = (async () => {
    await C.loadData();
    R = await (await fetch("vendor/closeread/checkrules.json" + C.QV)).json();
    CATS = R.CATS;
    for (const [k, v] of CATS) CAT_LABEL[k] = v;
    R.AN_EXCEPT = new Set(R.AN_EXCEPT);
    R.DOUBLE_OK = new Set(R.DOUBLE_OK);
    R.SUBJECT_BEFORE = new Set(R.SUBJECT_BEFORE);
    R.ISE_WORDS = new Set(R.ISE_WORDS);
    CONFUSED = R.CONFUSED.map(([p, m, f]) => [rx(ap(p)), m, f]);
    AGREE = R.AGREE.map(([p, m, f]) => [rx(ap(p)), m, f]);
    PASSIVE = rx(R.PASSIVE);
    ISE = rx(R.ISE);
    ISE_FULL = new RegExp("^(?:" + R.ISE + ")$", "i");
    VERY_RX = new RegExp("\\bvery (" + Object.keys(R.VERY).map((k) => esc(k.slice(5))).join("|") + ")\\b", "g");
    CLARITY = [[R.WORDY, "wordy", "Wordy"], [R.REDUNDANT, "redundant", "Says it twice"], [R.NOMINAL, "nominal", "A verb hidden in a noun"]].map(([lst, rule, what]) => {
      const phrases = [...lst].sort((x, y) => y[0].length - x[0].length);
      const table = new Map(lst.map(([ph, r]) => [ph.toLowerCase(), r]));
      return [new RegExp("\\b(?:" + phrases.map(([ph]) => esc(ph.toLowerCase())).join("|") + ")\\b", "g"), table, rule, what];
    });
  })();
  return loading;
}

// Python's m.expand(): \1 and the like
const expand = (m, s) => s.replace(/\\(\d)/g, (_, d) => m[+d] || "");

function sentencesWith(part) {
  const out = new Map();
  part.sents.forEach((s) => {
    const [pi, a, b, n, sp, fw] = s;
    let voice = false;
    for (let q = fw; q < fw + n; q++) if (part.voice.has(C.base(part.words[q][0]))) { voice = true; break; }
    if (!out.has(pi)) out.set(pi, []);
    out.get(pi).push([a, b, sp, voice]);
  });
  return out;
}

export function check(part, { off = [], dialogue = false, ignored = [], consistencyFrom = null } = {}) {
  off = new Set(off);
  ignored = new Set(ignored);
  const issues = [];
  const sentMap = sentencesWith(part);
  const add = (cat, rule, pi, a, b, msg, fixes) => {
    if (off.has(cat) || off.has(rule)) return;
    const text = part.pars[pi].slice(a, b);
    const key = `${rule}|${text.toLowerCase()}`;
    if (ignored.has(key)) return;
    const [A, B] = part.at(pi, a, b);
    issues.push({ cat, rule, a: A, b: B, text, msg, fixes: (fixes || []).filter((f) => f != null), key, par: pi });
  };
  const where = (pi, pos) => { for (const [a, b, sp, voice] of sentMap.get(pi) || []) if (a <= pos && pos < b) return [sp, voice]; return [false, false]; };
  const inSpeech = (pi, a) => (part.spans.get(pi) || []).some(([x, y]) => x <= a && a < y);
  const inScope = (pi, a, b, voiceOk = true) => {
    const [sp, voice] = where(pi, a);
    if ((sp || inSpeech(pi, a)) && !dialogue) return false;
    for (const m of C.finditer(C.WORD, part.pars[pi], a, b)) if (part.voice.has(C.base(m[0]))) return false;
    if (!voiceOk && voice) return false;
    return true;
  };
  const count = (s, ch) => s.split(ch).length - 1;
  const curlyDoc = part.pars.reduce((n, p) => n + count(p, "\u2019"), 0) >= part.pars.reduce((n, p) => n + count(p, "'"), 0);
  const keepCase = (orig, nw) => {
    if (curlyDoc || orig.includes("\u2019")) nw = nw.split("'").join("\u2019");
    if (C.isUpper(orig[0]) && nw) return nw[0].toUpperCase() + nw.slice(1);
    return nw;
  };
  let creoleN = 0;
  for (let i = 0; i < part.lw.length - 1; i++) {
    if (part.lw[i] === "an" && !"aeiouh".includes(part.lw[i + 1][0]) && !C.isUpper(part.words[i + 1][0][0])) creoleN++;
  }
  const creoleAn = creoleN >= 4;
  part.pars.forEach((par, pi) => {
    if (!par.trim()) return;
    // -- slips: doubled words (only the little words: Creole doubles content words on purpose)
    let prev = null;
    for (const m of C.finditer(C.WORD, par)) {
      const w = m[0].toLowerCase();
      if (prev && w === prev[0] && !R.DOUBLE_OK.has(w) && (C.STOP.has(w) || w === "a" || w === "i") && !C.isUpper(m[0][0])) {
        const between = par.slice(prev[2], m.index);
        if (between.trim() === "" && inScope(pi, prev[1], m.index + m[0].length)) {
          add("slip", "doubled", pi, prev[1], m.index + m[0].length, `The same word twice: “${prev[3]} ${m[0]}”`, [prev[3]]);
        }
      }
      prev = [w, m.index, m.index + m[0].length, m[0]];
    }
    // -- a / an
    for (const m of C.finditer(/\b(a|an|A|An)\s+([A-Za-z][\w'-]*)/g, par)) {
      const art = m[1], nxt = m[2], low = nxt.toLowerCase();
      const s1 = m.index, e1 = m.index + art.length, end = m.index + m[0].length;
      if (art.toLowerCase() === "an" && (C.STOP.has(low) || part.voice.has(low) || ["de", "dem", "dat"].includes(low) || creoleAn)) continue;
      if (!inScope(pi, s1, end, false)) continue;
      let vowel = "aeiou".includes(low[0]);
      if (R.AN_EXCEPT.has(low) || /^(hour|honest|honou|honor|heir)/.test(low)) vowel = true;
      const exPre = R.A_EXCEPT_PREFIX.some((x) => low.startsWith(x));
      if (exPre || (nxt.length > 1 && nxt === nxt.toUpperCase() && "UEO".includes(nxt[0]) && !/^[UE]/.test(nxt))) vowel = "aeio".includes(low[0]) && !exPre;
      if (nxt === nxt.toUpperCase() && nxt.length <= 5) vowel = "AEFHILMNORSX".includes(nxt[0]);
      if (art.toLowerCase() === "a" && vowel && inScope(pi, s1, end)) add("slip", "a-an", pi, s1, e1, "“an” before a vowel sound", [keepCase(art, "an")]);
      else if (art.toLowerCase() === "an" && !vowel && inScope(pi, s1, end)) add("slip", "a-an", pi, s1, e1, "“a” before a consonant sound", [keepCase(art, "a")]);
    }
    // -- spaces and punctuation
    for (const m of C.finditer(/(?<=\S) {2,}(?=\S)/g, par)) add("slip", "spaces", pi, m.index, m.index + m[0].length, "Two spaces", [" "]);
    for (const m of C.finditer(/(?<=\w) +([,;:.!?])(?![.\w])/g, par)) {
      const e = m.index + m[0].length;
      if (m[1] === "." && par.slice(e, e + 2) === "..") continue;
      add("slip", "space-before", pi, m.index, e, `A space before “${m[1]}”`, [m[1]]);
    }
    for (const m of C.finditer(/([,;])(?=[A-Za-z])/g, par)) {
      const e = m.index + 1;
      add("slip", "space-after", pi, m.index, e + 1, `No space after “${m[1]}”`, [m[1] + " " + par[e]]);
    }
    for (const m of C.finditer(/,,+|;;+|::+|!!!+|\?\?\?+|(?<!\.)\.\.(?!\.)/g, par)) {
      add("slip", "punct-repeat", pi, m.index, m.index + m[0].length, "Repeated punctuation", m[0].startsWith(".") ? [".", "…"] : [m[0][0]]);
    }
    if (count(par, "(") !== count(par, ")")) {
      const k = count(par, "(") > count(par, ")") ? par.indexOf("(") : par.indexOf(")");
      add("slip", "bracket", pi, k, k + 1, "A bracket that isn't closed (or opened)", []);
    }
    for (const m of C.finditer(/(?<![A-Z][a-z])(?<![A-Z])(\.)\s+([a-z])/g, par)) {
      const pre = par.slice(Math.max(0, m.index - 4), m.index).toLowerCase();
      if (/\b(mr|mrs|dr|st|etc|vs|e\.g|i\.e|no)$/.test(pre) || par.slice(Math.max(0, m.index - 2), m.index) === "..") continue;
      const s2 = m.index + m[0].length - 1;
      if (inScope(pi, s2, s2 + 2)) add("slip", "capital", pi, s2, s2 + 1, "A capital to start the sentence", [m[2].toUpperCase()]);
    }
    for (const m of C.finditer(/(?<=[a-z]{3})\.([a-z]{2,})\b/g, par)) {
      const e = m.index + m[0].length;
      const ctx = par.slice(Math.max(0, m.index - 30), e + 5);
      if (ctx.includes("/") || ctx.includes("@") || ctx.includes("www") || ctx.includes(".com")) continue;
      if (inScope(pi, m.index, e)) add("slip", "space-after", pi, m.index, e, "No space after the full stop", [". " + m[1][0].toUpperCase() + m[1].slice(1)]);
    }
    for (const m of C.finditer(/(?<![\w'\u2019])i(?![\w'\u2019])/g, par)) {
      if (inScope(pi, m.index, m.index + 1)) add("slip", "capital-i", pi, m.index, m.index + 1, "“I” is a capital", ["I"]);
    }
    // -- confused words and set phrases
    for (const [re, msg, fixes] of CONFUSED) {
      for (const m of C.finditer(re, par)) {
        const e = m.index + m[0].length;
        if (!inScope(pi, m.index, e)) continue;
        add("confused", "confused", pi, m.index, e, msg.includes("\\") ? expand(m, msg) : msg, (fixes || []).map((f) => keepCase(m[0], expand(m, f))));
      }
    }
    // -- agreement (never in a sentence with Creole in it; the pronoun must be the subject)
    for (const [re, msg, fixes] of AGREE) {
      for (const m of C.finditer(re, par)) {
        const e = m.index + m[0].length;
        if (!inScope(pi, m.index, e, false)) continue;
        const before = par.slice(0, m.index).trimEnd();
        const pw = before.match(/[A-Za-z\u2019']+$/);
        const lowM = m[0].toLowerCase();
        if (pw && C.isAlpha(before[before.length - 1]) && !R.SUBJECT_BEFORE.has(pw[0].toLowerCase()) && !/^(more|most)/.test(pw[0].toLowerCase())) {
          if (!/^(more|most)/.test(lowM)) continue;
        }
        add("agree", "agree", pi, m.index, e, expand(m, msg), (fixes || []).map((f) => keepCase(m[0], expand(m, f))));
      }
    }
    // -- clarity
    const low = par.toLowerCase();
    for (const [re, table, rule, what] of CLARITY) {
      for (const m of C.finditer(re, low)) {
        const e = m.index + m[0].length;
        const repl = table.get(m[0]);
        if (!inScope(pi, m.index, e)) continue;
        const orig = par.slice(m.index, e);
        const say = repl.length === 1 && repl[0] ? repl[0] : repl.map((r) => r || "(leave it out)").join(" or ");
        add("clarity", rule, pi, m.index, e, `${what}: “${say}”`, repl.map((r) => keepCase(orig, r)));
      }
    }
    for (const m of C.finditer(VERY_RX, low)) {
      const k = "very " + m[1], e = m.index + m[0].length;
      if (R.VERY[k] && inScope(pi, m.index, e)) add("clarity", "very", pi, m.index, e, `One stronger word: “${R.VERY[k]}”`, [keepCase(par.slice(m.index, e), R.VERY[k])]);
    }
    for (const m of C.finditer(PASSIVE, par)) {
      const e = m.index + m[0].length;
      if (inScope(pi, m.index, e)) add("clarity", "passive", pi, m.index, e, "Passive (who does it comes after ‘by’): an active sentence may be stronger", []);
    }
    for (const [a, b, sp] of sentMap.get(pi) || []) {
      const n = C.findall(C.WORD, par.slice(a, b)).length;
      if (n >= 50 && (dialogue || !sp)) add("clarity", "long", pi, a, b, `A sentence of ${n} words: worth a read aloud`, []);
    }
  });

  // -- consistency: the document's majority, the minority flagged
  const src = consistencyFrom || part;
  const words = new Map();
  for (const w of src.lw) words.set(w, (words.get(w) || 0) + 1);
  const by3 = new Map();
  for (const [w, c] of words) { const k = w.slice(0, 3); if (!by3.has(k)) by3.set(k, []); by3.get(k).push([w, c]); }
  const countForms = (st) => {
    if (st.length <= 5) return R.SHORT_ENDINGS.reduce((n, e) => n + (words.get(st + e.split("\u2019").join("'")) || 0), 0);
    return (by3.get(st.slice(0, 3)) || []).reduce((n, [w, c]) => n + (w.startsWith(st) ? c : 0), 0);
  };
  for (const [brit, amer] of R.BRIT_AMER) {
    const nb = countForms(brit);
    const na = countForms(amer) - (brit.startsWith(amer) ? countForms(brit) : 0);
    if (nb && na) {
      const [minority, majority] = nb >= na ? [amer, brit] : [brit, amer];
      const tail = minority.length <= 5 ? "((?:['\u2019]s|s)?)" : "(\\w*)";
      part.pars.forEach((par, pi) => {
        for (const m of C.finditer(new RegExp("\\b(" + esc(minority) + ")" + tail + "\\b", "gi"), par)) {
          const e = m.index + m[0].length;
          if (!inScope(pi, m.index, e)) continue;
          const orig = m[1];
          const nw = orig === orig.toLowerCase() ? majority : majority[0].toUpperCase() + majority.slice(1);
          add("consist", "spelling-variant", pi, m.index, e, `Mostly “${majority}” in this document`, [nw + m[2]]);
        }
      });
    }
  }
  const ise = { is: 0, iz: 0 };
  for (const [w, c] of words) {
    const m = w.match(ISE_FULL);
    if (m && R.ISE_WORDS.has(m[1].toLowerCase())) ise[m[2].toLowerCase()] += c;
  }
  if (ise.is && ise.iz) {
    const keepZ = ise.iz > ise.is;
    part.pars.forEach((par, pi) => {
      for (const m of C.finditer(ISE, par)) {
        const e = m.index + m[0].length;
        if (R.ISE_WORDS.has(m[1].toLowerCase()) && m[2].toLowerCase() === (keepZ ? "is" : "iz") && inScope(pi, m.index, e)) {
          add("consist", "ise-ize", pi, m.index, e, `Mostly “-${keepZ ? "ize" : "ise"}” in this document`, [m[1] + (keepZ ? "iz" : "is") + m[3]]);
        }
      }
    });
  }
  const full = src.pars.join("\n");
  const spaced = count(full, " \u2013 ") + count(full, " \u2014 "), closed = (full.match(/\w\u2014\w/g) || []).length;
  if (spaced && closed) {
    const wantSpaced = spaced >= closed;
    part.pars.forEach((par, pi) => {
      for (const m of C.finditer(wantSpaced ? /(?<=\w)\u2014(?=\w)/g : / [\u2013\u2014] /g, par)) {
        add("consist", "dash", pi, m.index, m.index + m[0].length, `Mostly ${wantSpaced ? "spaced en" : "closed em"} dashes in this document`, [wantSpaced ? " \u2013 " : "\u2014"]);
      }
    });
  }
  const curlyS = count(full, "\u2018"), curlyD = count(full, "\u201c");
  if (curlyS > 20 || curlyD > 20) {
    const kinds = (curlyS > 20 ? "'" : "") + (curlyD > 20 ? '"' : "");
    part.pars.forEach((par, pi) => {
      for (const m of C.finditer(new RegExp("[" + esc(kinds) + "]", "g"), par)) {
        const prv = m.index ? par[m.index - 1] : " ";
        const open = C.isSpace(prv) || "([\u2014".includes(prv);
        const fx = m[0] === "'" ? (open ? "\u2018" : "\u2019") : (open ? "\u201c" : "\u201d");
        add("consist", "quotes", pi, m.index, m.index + 1, "A straight quote in a document of curly ones", [fx]);
      }
    });
  }
  issues.sort((x, y) => x.a - y.a);   // (stable, as Python's)
  const out = [];
  let lastEnd = -1;
  for (const it of issues) {
    if (it.a < lastEnd && it.cat !== "clarity") continue;
    out.push(it);
    lastEnd = Math.max(lastEnd, it.b);
  }
  return out;
}
