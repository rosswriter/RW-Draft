// (RW-Draft's copy of miniPaint 5.0.1, MIT licence, Vilius L.: github.com/viliusle/miniPaint)
// Keeps miniPaint on the device, so it opens with no connection. The page is asked of the site first (for at most
// 2.5 s), the rest comes from the kept copy. The AI parts (the background remover and the like: large) are kept the
// first time they're used. Its own cache names ("minipaint-"), so RW-Draft's and Ross Calc's copies are left alone.
const PREFIX = "minipaint-";
const CACHE = PREFIX + "5.0.1-1";
const FILES = [ "./", "index.html", "manifest.webmanifest", "MIT-LICENSE.txt", "dist/103.bundle.js", "dist/234.bundle.js", "dist/236.bundle.js", "dist/237.bundle.js", "dist/238.bundle.js", "dist/259.bundle.js", "dist/265.bundle.js", "dist/273.bundle.js", "dist/282.bundle.js", "dist/298.bundle.js", "dist/3.bundle.js", "dist/411.bundle.js", "dist/479.bundle.js", "dist/543.bundle.js", "dist/617.bundle.js", "dist/63.bundle.js", "dist/661.bundle.js", "dist/695.bundle.js", "dist/730.bundle.js", "dist/765.bundle.js", "dist/769.bundle.js", "dist/8.bundle.js", "dist/800.bundle.js", "dist/826.bundle.js", "dist/840.bundle.js", "dist/860.bundle.js", "dist/876.bundle.js", "dist/932.bundle.js", "dist/942.bundle.js", "dist/bundle.js", "images/apple-touch-icon.png", "images/favicon.png", "images/favicon.svg", "images/logo.avif", "images/logo.svg", "images/preview-source.jpg", "images/preview.avif", "images/preview.jpg", "images/sample.json", "images/icons/adjustment.svg", "images/icons/align-bottom.svg", "images/icons/align-center.svg", "images/icons/align-left.svg", "images/icons/align-middle.svg", "images/icons/align-right.svg", "images/icons/align-top.svg", "images/icons/animation.svg", "images/icons/arrow-down.svg", "images/icons/blur.svg", "images/icons/bold.svg", "images/icons/brush.svg", "images/icons/bulge_pinch.svg", "images/icons/chevron.svg", "images/icons/clone.svg", "images/icons/crop.svg", "images/icons/delete.svg", "images/icons/desaturate.svg", "images/icons/distribute-horizontal.svg", "images/icons/distribute-vertical.svg", "images/icons/dodge_burn.svg", "images/icons/erase.svg", "images/icons/external.png", "images/icons/fill.svg", "images/icons/folder-new.svg", "images/icons/folder.svg", "images/icons/gradient.png", "images/icons/grid.png", "images/icons/heal.svg", "images/icons/italic.svg", "images/icons/lasso.svg", "images/icons/layer-clip.svg", "images/icons/layer-down.svg", "images/icons/layer-duplicate.svg", "images/icons/layer-gradient.svg", "images/icons/layer-mask.svg", "images/icons/layer-new.svg", "images/icons/layer-raster.svg", "images/icons/layer-up.svg", "images/icons/link.svg", "images/icons/lock.svg", "images/icons/magic_erase.svg", "images/icons/magic_wand.svg", "images/icons/media.svg", "images/icons/menu.svg", "images/icons/panels.svg", "images/icons/pencil.svg", "images/icons/pick_color.svg", "images/icons/refresh.svg", "images/icons/remove.svg", "images/icons/select.svg", "images/icons/selection.svg", "images/icons/shape.svg", "images/icons/sharpen.svg", "images/icons/smudge.svg", "images/icons/strikethrough.svg", "images/icons/text.svg", "images/icons/tools.svg", "images/icons/transform.svg", "images/icons/trash.svg", "images/icons/underline.svg", "images/icons/undo.svg", "images/icons/view-off.svg", "images/icons/view.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png" ];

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
  if (!url.pathname.startsWith(new URL("./", self.registration.scope).pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (e.request.mode !== "navigate") {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const r = await fetch(e.request);
        if (r.ok && /\/dist\//.test(url.pathname)) cache.put(e.request, r.clone());     // (the AI parts, kept once used)
        return r;
      } catch (err) { return new Response("", { status: 504 }); }
    }
    const kept = await cache.match("index.html");
    try {
      const fresh = await Promise.race([fetch(e.request, { cache: "no-cache" }),
        new Promise((_, no) => setTimeout(() => no(new Error("slow")), 2500))]);
      if (fresh && fresh.ok) { cache.put("index.html", fresh.clone()); return fresh; }
      return kept || fresh;
    } catch (err) {
      return kept || new Response("miniPaint needs a connection the first time.", { status: 503 });
    }
  })());
});
