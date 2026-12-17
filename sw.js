// Offline support: the whole app is cached on the phone. Only this site's own files are ever fetched.
const VERSION = "2026-12-17c";
const CACHE = "planstudio-" + VERSION;
const FILES = [
  "./", "index.html", "manifest.webmanifest", "css/style.css",
  "js/app.js", "js/geom.js", "js/fromscan.js", "js/resize.js", "js/catalog.js", "js/plan2d.js", "js/store.js", "js/view3d.js", "js/models3d.js", "js/sheet.js",
  "vendor/three.module.js", "vendor/three.core.js", "vendor/OrbitControls.js", "vendor/RoomEnvironment.js", "vendor/RoundedBoxGeometry.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("planstudio-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => (req.mode === "navigate" ? caches.match("index.html") : Response.error())))
  );
});
