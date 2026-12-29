// Ross PDF (web): the recent files, kept in the browser's own storage (IndexedDB) with the PDF itself,
// so a file reopens with one tap (on a tablet there's no path to open it by again). A file's handle is kept too
// where the browser has them (desktop Chrome), so Save writes back to it.
const DB = "ross-pdf", STORE = "recent", MAX = 30, KEEP_BYTES = 80 * 1024 * 1024;
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return dbp;
}
function tx(mode, fn) {
  return db().then((d) => new Promise((ok, no) => {
    const t = d.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => ok(out);
    t.onerror = () => no(t.error);
  }));
}
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

// the list, newest first (without the files' bytes)
export async function list() {
  const all = await tx("readonly", (s) => req(s.getAll()));
  return (all || []).map(({ bytes, ...rest }) => rest).sort((a, b) => (b.when || 0) - (a.when || 0));
}
export async function bytesOf(id) {
  const r = await tx("readonly", (s) => req(s.get(id)));
  return r ? r.bytes : null;
}
export async function get(id) { return tx("readonly", (s) => req(s.get(id))); }
// a file opened (or saved): put at the top, its bytes kept (up to a size), thirty at most (pinned ones never pushed off)
export async function record(entry) {
  const id = entry.id || (entry.name + "|" + (entry.size || 0));
  const old = await get(id).catch(() => null);
  const rec = Object.assign({}, old || {}, entry, { id, when: Date.now() });
  if (rec.bytes && rec.bytes.byteLength > KEEP_BYTES) rec.bytes = null;
  await tx("readwrite", (s) => req(s.put(rec)));
  const all = await list();
  const extra = all.filter((r) => !r.pinned).slice(MAX - all.filter((r) => r.pinned).length);
  if (extra.length) await tx("readwrite", (s) => Promise.all(extra.map((r) => req(s.delete(r.id)))));
  return id;
}
export async function remove(id) { await tx("readwrite", (s) => req(s.delete(id))); }
export async function setPinned(id, on) {
  const r = await get(id);
  if (r) { r.pinned = !!on; await tx("readwrite", (s) => req(s.put(r))); }
}
export async function clearUnpinned() {
  const all = await list();
  await tx("readwrite", (s) => Promise.all(all.filter((r) => !r.pinned).map((r) => req(s.delete(r.id)))));
}
export function whenText(t, now = new Date()) {
  if (!t) return "";
  const d = new Date(t);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86400000);
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return "Today, " + hm;
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
