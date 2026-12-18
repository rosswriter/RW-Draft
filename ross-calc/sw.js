// Keeps a copy of Ross Calc on the device, so it opens with no connection. The page is asked of the site first
// (for at most 2.5 s) so a new version arrives; the rest carries ?v=<version> and comes from the kept copy.
// Its own cache names ("rosscalc-"), so RW-Draft's offline copy on the same site never clears it, nor it RW-Draft's.
const PREFIX = "rosscalc-";
const CACHE = PREFIX + "1.10.0";
const V = "?v=1.10.0";
const FILES = ["./", "index.html", "manifest.webmanifest", "calc.css" + V, "app.js" + V, "engine.js" + V, "xlsx.js" + V,
  "icons/ross-calc.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "../fonts/inter-latin-400-normal.woff2", "../fonts/inter-latin-600-normal.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE)
    .map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const page = e.request.mode === "navigate";
    if (!page) {
      const hit = await cache.match(e.request);
      if (hit) return hit;
      try { return await fetch(e.request); } catch (err) { return new Response("", { status: 504 }); }
    }
    const kept = await cache.match("index.html");
    try {
      const fresh = await Promise.race([fetch(e.request, { cache: "no-cache" }),
        new Promise((_, no) => setTimeout(() => no(new Error("slow")), 2500))]);
      if (fresh && fresh.ok) { cache.put("index.html", fresh.clone()); return fresh; }
      return kept || fresh;
    } catch (err) {
      return kept || new Response("Ross Calc needs a connection the first time.", { status: 503 });
    }
  })());
});
