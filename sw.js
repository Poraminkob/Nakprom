// Service worker: เปิดแอปเร็วขึ้น และเปิดหน้าแอปได้แม้ไม่มีเน็ต (ข้อมูล/การบันทึกต้องใช้อินเทอร์เน็ต)
const V = "visitor-v10";
const SHELL = ["./", "./index.html", "./app.js", "./boot.js", "./manifest.json", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"];
const CDN = ["www.gstatic.com", "cdnjs.cloudflare.com"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const same = url.origin === location.origin;
  if (!same && !CDN.includes(url.hostname)) return; // Firestore / Worker OCR ฯลฯ ไม่ผ่านแคช
  const code = same && (req.mode === "navigate" || /(\/|\.html|\.js|\.json)$/.test(url.pathname));
  if (code) {
    // หน้าแอปและสคริปต์: ลองเน็ตก่อนเพื่อให้ได้เวอร์ชันใหม่เสมอ ถ้าไม่มีเน็ตใช้ของที่แคชไว้
    e.respondWith(fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(req.mode === "navigate" ? "./index.html" : req, c)); } return r; })
      .catch(() => caches.match(req.mode === "navigate" ? "./index.html" : req).then(h => h || caches.match("./index.html"))));
    return;
  }
  // ไฟล์อื่น: ใช้ของแคชก่อน แล้วอัปเดตเบื้องหลัง
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(req, c)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if ("focus" in c) return c.focus();
    return self.clients.openWindow("./");
  }));
});
