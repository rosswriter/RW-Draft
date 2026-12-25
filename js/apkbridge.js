// (1.28.1) RW-Draft on Android (the APK): Chrome's File System Access (folders and files on the tablet: showDirectoryPicker,
// showOpenFilePicker, showSaveFilePicker and the handles they give), which Android's WebView hasn't got, given by
// the APK through Android's own file pickers (the Storage Access Framework). The same functions Chrome has, so the
// app itself is unchanged; as the desktop program's bridge (desktop/bridge.js), with Android's ways of moving bytes:
// reads come from https://rossfs.local/ (answered inside the APK, never the network), writes go through RWBridge.
// Also: Open With from the file apps (as Chrome's launchQueue), and the Back gesture closing what's open.
(() => {
  "use strict";
  // only inside the APK (it gives the page RWBridge); in Chrome and on the desktop this does nothing
  const N = window.RWBridge;
  if (!N || window.__rwAndroid) return;
  window.__rwAndroid = true;
  const TOKEN = N.token();
  const BASE = "https://rossfs.local/";

  // (1.28.2) inside the APK, what goes wrong is shown at the foot of the screen (for a screenshot): an error in the
  // page, or a request for the tablet's files that didn't get through
  const say = (msg) => {
    try {
      let bar = document.getElementById("apkerr");
      if (!bar) {
        if (!document.body) { document.addEventListener("DOMContentLoaded", () => say(msg)); return; }
        bar = document.createElement("div");
        bar.id = "apkerr";
        bar.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;background:#8b1e1e;color:#fff;font:13px/1.35 sans-serif;" +
          "padding:8px 34px 8px 10px;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.4);white-space:pre-wrap;max-height:40vh;overflow:auto";
        const x = document.createElement("button");
        x.textContent = "✕";
        x.style.cssText = "position:absolute;right:6px;top:4px;background:none;border:0;color:#fff;font-size:16px";
        x.onclick = () => bar.remove();
        bar.appendChild(x);
        document.body.appendChild(bar);
      }
      const line = document.createElement("div");
      line.textContent = "RW-Draft APK (" + (N.version ? N.version() : "?") + "): " + msg;
      bar.appendChild(line);
      while (bar.childNodes.length > 7) bar.childNodes[1].remove();
    } catch (e) { /* nothing more to do */ }
  };
  window.__rwApkSay = say;
  window.addEventListener("error", (e) => say((e.message || "Error") + (e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ")" : "")));
  window.addEventListener("unhandledrejection", (e) => { const r = e.reason; say("Unhandled: " + ((r && (r.name + ": " + r.message)) || String(r))); });

  function fail(j) { return new DOMException((j && j.message) || "The file couldn't be used.", (j && j.name) || "NotFoundError"); }
  async function call(op, args) {
    const q = new URLSearchParams(Object.assign({ t: TOKEN }, args || {}));
    let r;
    try { r = await fetch(BASE + op + "?" + q, { cache: "no-store" }); } catch (e) { say("the files request “" + op + "” didn't get through: " + e.message); throw fail({ name: "NotReadableError", message: "The tablet didn't answer: " + e.message }); }
    if (r.ok) return r;
    let j = {};
    try { j = await r.json(); } catch (e) { /* none */ }
    throw fail(j);
  }
  const json = async (op, args) => (await call(op, args)).json();
  const join = (d, n) => (d.endsWith("/") ? d + n : d + "/" + n);
  const parent = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
  const base = (p) => p.slice(p.lastIndexOf("/") + 1);
  const single = (p) => /^\/f\d+$/.test(p);           // a file chosen on its own (not in a folder chosen)
  function checkName(n) {
    if (typeof n !== "string" || !n || n === "." || n === ".." || n.includes("/") || n.includes("\0"))
      throw new TypeError("Name is not allowed.");
  }
  const TYPES = { txt: "text/plain", md: "text/markdown", html: "text/html", htm: "text/html", json: "application/json",
    xml: "application/xml", rtf: "application/rtf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf", epub: "application/epub+zip",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt:
    "application/vnd.oasis.opendocument.text", scrivx: "application/xml", rossnote: "text/plain",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
  const mimeOf = (n) => TYPES[(n.split(".").pop() || "").toLowerCase()] || "";

  class FileSystemHandle {
    constructor(kind, path, name) { this.kind = kind; this._p = path; this.name = name == null ? base(path) : name; }
    async isSameEntry(o) { return !!o && o.kind === this.kind && o._p === this._p; }
    async queryPermission(o) { return (await json("perm", { path: this._p, mode: (o && o.mode) || "read" })).state; }
    async requestPermission(o) { return (await json("perm", { path: this._p, mode: (o && o.mode) || "read", ask: "1" })).state; }
    async move(a, b) {
      let dir, name;
      if (typeof a === "string") { dir = parent(this._p); name = a; }
      else { dir = a._p; name = b == null ? this.name : b; }
      checkName(name);
      if (single(this._p)) throw fail({ name: "NotAllowedError", message: "A file opened on its own can't be moved from here." });
      const to = join(dir, name);
      await json("move", { from: this._p, to });
      this._p = to;
      this.name = name;
    }
  }

  // bytes to the tablet: a megabyte at a time, as base64 (the only way across), then put in place in one go
  async function writeAll(path, bytes) {
    const id = N.writeBegin(TOKEN, path);
    if (!id || id.startsWith("{")) throw fail(id ? JSON.parse(id) : null);
    const blob = new Blob([bytes]);
    const STEP = 768 * 1024;
    try {
      for (let at = 0; at < blob.size; at += STEP) {
        const b64 = await new Promise((ok, no) => {
          const fr = new FileReader();
          fr.onload = () => ok(String(fr.result).slice(String(fr.result).indexOf(",") + 1));
          fr.onerror = () => no(fr.error);
          fr.readAsDataURL(blob.slice(at, at + STEP));
        });
        const e = N.writeChunk(TOKEN, id, b64);
        if (e) throw fail(JSON.parse(e));
      }
      const e = N.writeCommit(TOKEN, id);
      if (e) throw fail(JSON.parse(e));
      for (;;) {                                        // (put in place away from the page: it doesn't freeze)
        const r = await json("written", { id });
        if (!r.wait) { if (r.error) throw fail(r.error); return; }
        await new Promise((ok) => setTimeout(ok, 40));
      }
    } catch (err) {
      try { N.writeAbort(TOKEN, id); } catch (e2) { /* gone */ }
      throw err;
    }
  }

  class FileSystemWritableFileStream {
    constructor(h, data) { this._h = h; this._d = data; this._pos = 0; this._done = false; }
    async _bytes(x) {
      if (typeof x === "string") return new TextEncoder().encode(x);
      if (x instanceof Blob) return new Uint8Array(await x.arrayBuffer());
      if (x instanceof ArrayBuffer) return new Uint8Array(x);
      if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
      throw new TypeError("This can't be written to a file.");
    }
    _grow(n) {
      if (n <= this._d.length) return;
      const d = new Uint8Array(n);
      d.set(this._d);
      this._d = d;
    }
    async write(x) {
      if (x && typeof x === "object" && "type" in x && !(x instanceof Blob) && !ArrayBuffer.isView(x)) {
        if (x.type === "seek") { this._pos = x.position; return; }
        if (x.type === "truncate") { return this.truncate(x.size); }
        if (x.position != null) this._pos = x.position;
        x = x.data;
      }
      const b = await this._bytes(x);
      this._grow(this._pos + b.length);
      this._d.set(b, this._pos);
      this._pos += b.length;
    }
    async seek(p) { this._pos = p; }
    async truncate(n) {
      if (n < this._d.length) this._d = this._d.slice(0, n);
      else this._grow(n);
      if (this._pos > n) this._pos = n;
    }
    async close() {
      if (this._done) return;
      this._done = true;
      await writeAll(this._h._p, this._d);
    }
    async abort() { this._done = true; }
    getWriter() {
      const w = this;
      return { write: (x) => w.write(x), close: () => w.close(), abort: () => w.abort(), releaseLock() {}, ready: Promise.resolve() };
    }
  }

  class FileSystemFileHandle extends FileSystemHandle {
    constructor(path, name) { super("file", path, name); }
    // the file kept beside this one (a book's <book>.notes): only in a folder chosen (a file opened on its own has
    // no folder that can be reached)
    companion(suffix) { return single(this._p) ? null : new FileSystemFileHandle(this._p + suffix, this.name + suffix); }
    async getFile() {
      const r = await call("read", { path: this._p });
      const b = await r.blob();
      return new File([b], this.name, { lastModified: Number(r.headers.get("X-Mtime")) || Date.now(), type: mimeOf(this.name) });
    }
    async createWritable(o) {
      let d = new Uint8Array(0);
      if (o && o.keepExistingData) d = new Uint8Array(await (await this.getFile()).arrayBuffer());
      return new FileSystemWritableFileStream(this, d);
    }
  }

  class FileSystemDirectoryHandle extends FileSystemHandle {
    constructor(path, name) { super("directory", path, name); }
    async getDirectoryHandle(name, o) {
      checkName(name);
      const p = join(this._p, name);
      const s = await json("stat", { path: p, create: o && o.create ? "directory" : "" });
      if (s.kind !== "directory") throw new DOMException("It's a file, not a folder.", "TypeMismatchError");
      return new FileSystemDirectoryHandle(p, name);
    }
    async getFileHandle(name, o) {
      checkName(name);
      const p = join(this._p, name);
      const s = await json("stat", { path: p, create: o && o.create ? "file" : "" });
      if (s.kind !== "file") throw new DOMException("It's a folder, not a file.", "TypeMismatchError");
      return new FileSystemFileHandle(p, name);
    }
    async removeEntry(name, o) {
      checkName(name);
      await json("remove", { path: join(this._p, name), recursive: o && o.recursive ? "1" : "" });
    }
    async resolve(h) {
      if (!h || h._p === this._p) return h ? [] : null;
      if (!h._p.startsWith(this._p.endsWith("/") ? this._p : this._p + "/")) return null;
      return h._p.slice(this._p.length).replace(/^\//, "").split("/");
    }
    async *entries() {
      for (const e of await json("list", { path: this._p })) {
        const p = join(this._p, e.name);
        yield [e.name, e.kind === "directory" ? new FileSystemDirectoryHandle(p, e.name) : new FileSystemFileHandle(p, e.name)];
      }
    }
    async *keys() { for await (const [n] of this.entries()) yield n; }
    async *values() { for await (const [, h] of this.entries()) yield h; }
    [Symbol.asyncIterator]() { return this.entries(); }
  }

  const abort = () => new DOMException("The user aborted a request.", "AbortError");
  const pickArgs = (mode, o) => ({ mode, id: (o && o.id) || "", multiple: o && o.multiple ? "1" : "",
    name: (o && o.suggestedName) || "", types: JSON.stringify((o && o.types) || []),
    all: o && o.excludeAcceptAllOption ? "" : "1", start: (o && o.startIn && o.startIn._p) || "" });
  // the picker opens at once; its answer is asked for every quarter second until it's given
  async function choose(mode, o) {
    let ticket;
    try { ({ ticket } = await json("pick", pickArgs(mode, o))); } catch (e) { say("the picker didn't open: " + e.name + ": " + e.message); throw e; }
    for (;;) {
      await new Promise((res) => setTimeout(res, 250));
      const r = await json("picked", { ticket });
      if (!r.wait) return r;
    }
  }
  window.showDirectoryPicker = async function (o) {
    const r = await choose("directory", o);
    if (!r.paths || !r.paths.length) throw abort();
    return new FileSystemDirectoryHandle(r.paths[0], r.names && r.names[0]);
  };
  window.showOpenFilePicker = async function (o) {
    const r = await choose("open", o);
    if (!r.paths || !r.paths.length) throw abort();
    return r.paths.map((p, i) => new FileSystemFileHandle(p, r.names && r.names[i]));
  };
  window.showSaveFilePicker = async function (o) {
    const r = await choose("save", o);
    if (!r.paths || !r.paths.length) throw abort();
    return new FileSystemFileHandle(r.paths[0], r.names && r.names[0]);
  };
  window.FileSystemHandle = FileSystemHandle;
  window.FileSystemFileHandle = FileSystemFileHandle;
  window.FileSystemDirectoryHandle = FileSystemDirectoryHandle;
  window.FileSystemWritableFileStream = FileSystemWritableFileStream;

  // The app keeps its folders' handles in IndexedDB (to open them again next time): a handle kept there comes back
  // as a plain object, so it's made a handle again when it's read.
  function revive(v, depth) {
    if (!v || typeof v !== "object" || depth > 4 || v instanceof FileSystemHandle) return v;
    if ((v.kind === "directory" || v.kind === "file") && typeof v._p === "string" && typeof v.name === "string")
      return v.kind === "directory" ? new FileSystemDirectoryHandle(v._p, v.name) : new FileSystemFileHandle(v._p, v.name);
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = revive(v[i], depth + 1);
    } else if (Object.getPrototypeOf(v) === Object.prototype) {
      for (const k of Object.keys(v)) v[k] = revive(v[k], depth + 1);
    }
    return v;
  }
  const rd = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "result");
  if (rd && rd.get) {
    const cache = new WeakMap();
    Object.defineProperty(IDBRequest.prototype, "result", {
      configurable: true, enumerable: rd.enumerable,
      get() {
        const v = rd.get.call(this);
        if (!v || typeof v !== "object" || v instanceof IDBDatabase || v instanceof IDBCursor) return v;
        if (cache.has(this)) return cache.get(this);
        const out = revive(v, 0);
        cache.set(this, out);
        return out;
      },
    });
  }
  const cd = Object.getOwnPropertyDescriptor(IDBCursorWithValue.prototype, "value");
  if (cd && cd.get) {
    Object.defineProperty(IDBCursorWithValue.prototype, "value", {
      configurable: true, enumerable: cd.enumerable, get() { return revive(cd.get.call(this), 0); } });
  }

  // Open With (from the file apps): given to the app as Chrome gives an installed web app its files (launchQueue)
  const waiting = [];
  let consumer = null;
  const give = (files) => { const lp = { files, targetURL: location.href }; if (consumer) consumer(lp); else waiting.push(lp); };
  const lq = { setConsumer(fn) { consumer = fn; while (waiting.length) fn(waiting.shift()); } };
  try { Object.defineProperty(window, "launchQueue", { value: lq, configurable: true, writable: true }); }
  catch (e) { try { const own = window.launchQueue; if (own) own.setConsumer = lq.setConsumer; } catch (e2) { /* none */ } }
  window.__rwLaunch = (list) => give(list.map((f) => new FileSystemFileHandle(f.path, f.name)));
  (async () => { try { const l = await json("launches", {}); if (l.length) window.__rwLaunch(l); } catch (e) { /* none */ } })();

  // the Back gesture: closes what's open (a dialog, a menu, the start page over your work, Present), as Esc does;
  // false when there's nothing to close (the APK then goes to the background, keeping your place)
  window.__rwBack = () => {
    const shown = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && getComputedStyle(e).display !== "none" && e.getClientRects().length > 0; };
    const open = document.querySelector(".present") || shown("#dialog") || shown("#menu") || shown("#submenu") || shown("#findbar")
      || (shown("#start") && document.querySelector("#start.over")) || document.body.classList.contains("hideall");
    if (!open) return false;
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
    return true;
  };
})();
