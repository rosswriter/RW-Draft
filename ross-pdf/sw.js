// Keeps a copy of Ross PDF on the device, so it opens with no connection. The page is asked of the site first
// (for at most 2.5 s) so a new version arrives; the rest comes from the kept copy, made again for each version.
// Its own cache names ("rosspdf-"), so the other apps' offline copies on the same site are never touched.
const PREFIX = "rosspdf-";
const CACHE = PREFIX + "0.1.0";
const FILES = ["./", "index.html", "manifest.webmanifest", "css/app.css", "js/app.js", "js/worker.js", "js/store.js", "js/icons.js",
  "vendor/mupdf/mupdf.js", "vendor/mupdf/mupdf-wasm.js", "vendor/mupdf/mupdf-wasm.wasm",
  "icons/ross-pdf.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "../fonts/inter-latin-400-normal.woff2", "../fonts/inter-latin-600-normal.woff2", "../fonts/eb-garamond-latin-400-normal.woff2", "../fonts/eb-garamond-latin-400-italic.woff2"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (e.request.mode !== "navigate") {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      try { return await fetch(e.request); } catch (err) { return new Response("", { status: 504 }); }
    }
    const kept = await cache.match("index.html");
    try {
      const fresh = await Promise.race([fetch(e.request, { cache: "no-cache" }), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 2500))]);
      if (fresh && fresh.ok) { cache.put("index.html", fresh.clone()); return fresh; }
      return kept || fresh;
    } catch (err) { return kept || new Response("Ross PDF needs a connection the first time.", { status: 503 }); }
  })());
});
