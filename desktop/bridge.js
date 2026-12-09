// RW-Draft on the desktop: the browser's File System Access (folders and files on this computer: showDirectoryPicker,
// showOpenFilePicker, showSaveFilePicker and the handles they give), which Debian's web engine (WebKitGTK) hasn't got,
// given by rw-draft (the desktop program) through its own little server, with Debian's own file dialogs. The app
// itself is unchanged: it finds the same functions Chrome has.
(() => {
  "use strict";
  const TOKEN = "@TOKEN@";
  const BASE = "/__rossfs/";

  async function call(op, args, body) {
    const r = await fetch(BASE + op + "?" + new URLSearchParams(args || {}), {
      method: body === undefined ? "GET" : "POST", headers: { "X-Ross-Token": TOKEN }, body, cache: "no-store" });
    if (r.ok) return r;
    let j = {};
    try { j = await r.json(); } catch (e) { /* none */ }
    throw new DOMException(j.message || "The file couldn't be used.", j.name || "NotFoundError");
  }
  const json = async (op, args, body) => (await call(op, args, body)).json();
  const join = (d, n) => (d.endsWith("/") ? d + n : d + "/" + n);
  const parent = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
  const base = (p) => p.slice(p.lastIndexOf("/") + 1);
  function checkName(n) {
    if (typeof n !== "string" || !n || n === "." || n === ".." || n.includes("/") || n.includes("\0"))
      throw new TypeError("Name is not allowed.");
  }
  const TYPES = { txt: "text/plain", md: "text/markdown", html: "text/html", htm: "text/html", json: "application/json",
    xml: "application/xml", rtf: "application/rtf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf", epub: "application/epub+zip",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt:
    "application/vnd.oasis.opendocument.text", scrivx: "application/xml", rossnote: "text/plain" };
  const mimeOf = (n) => TYPES[(n.split(".").pop() || "").toLowerCase()] || "";

  class FileSystemHandle {
    constructor(kind, path, name) { this.kind = kind; this._p = path; this.name = name == null ? base(path) : name; }
    async isSameEntry(o) { return !!o && o.kind === this.kind && o._p === this._p; }
    async queryPermission() { return "granted"; }
    async requestPermission() { return "granted"; }
    async move(a, b) {
      let dir, name;
      if (typeof a === "string") { dir = parent(this._p); name = a; }
      else { dir = a._p; name = b == null ? this.name : b; }
      checkName(name);
      const to = join(dir, name);
      await json("move", { from: this._p, to });
      this._p = to;
      this.name = name;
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
      await call("write", { path: this._h._p }, this._d);
    }
    async abort() { this._done = true; }
    getWriter() {
      const w = this;
      return { write: (x) => w.write(x), close: () => w.close(), abort: () => w.abort(), releaseLock() {}, ready: Promise.resolve() };
    }
  }

  class FileSystemFileHandle extends FileSystemHandle {
    constructor(path, name) { super("file", path, name); }
    // (1.27.0) the file kept beside this one (a book's <book>.notes): the desktop app lets it in with the book
    companion(suffix) { return new FileSystemFileHandle(this._p + suffix, this.name + suffix); }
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
    all: o && o.excludeAcceptAllOption ? "" : "1" });
  // (1.25.1) the dialog opens at once; its answer is asked for every quarter second until it's given. (One request
  // held open while you chose was given up by the web engine, and the file chosen never arrived.)
  async function choose(mode, o) {
    const { ticket } = await json("pick", pickArgs(mode, o));
    for (;;) {
      await new Promise((res) => setTimeout(res, 250));
      const r = await json("picked", { ticket });
      if (!r.wait) return r;
    }
  }
  window.showDirectoryPicker = async function (o) {
    const r = await choose("directory", o);
    if (!r.paths || !r.paths.length) throw abort();
    return new FileSystemDirectoryHandle(r.paths[0]);
  };
  window.showOpenFilePicker = async function (o) {
    const r = await choose("open", o);
    if (!r.paths || !r.paths.length) throw abort();
    return r.paths.map((p) => new FileSystemFileHandle(p));
  };
  window.showSaveFilePicker = async function (o) {
    const r = await choose("save", o);
    if (!r.paths || !r.paths.length) throw abort();
    return new FileSystemFileHandle(r.paths[0]);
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
})();
