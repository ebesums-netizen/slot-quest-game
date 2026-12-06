// SLOT QUEST service worker: オフラインでも起動できるようにする
// 更新するときは VERSION の数字を上げてください（古いキャッシュが消えます）
var VERSION = "sq-0.3.1";
var CORE = ["./", "index.html", "config.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return; // GAS などの外部通信には介入しない
  // ネットワーク優先（最新を取りに行き、だめならキャッシュ）
  e.respondWith(fetch(r).then(function (res) {
    var copy = res.clone();
    caches.open(VERSION).then(function (c) { c.put(r, copy); });
    return res;
  }).catch(function () { return caches.match(r).then(function (m) { return m || caches.match("index.html"); }); }));
});
