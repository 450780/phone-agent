// Service worker: makes the app installable and shows end-of-call notifications.
// No cache: the dashboard is always loaded from the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: e.data && e.data.text() }; }
  // iOS requires a notification to be shown for every message received
  e.waitUntil(self.registration.showNotification(d.title || "📞", {
    body: d.body || "",
    tag: d.tag || undefined,
    icon: "/robot-192.png",
    badge: "/robot-192.png",
    data: { url: d.url || "/" },
  }));
});

// A tap opens the app (or brings it to the front) on the log
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      await w.focus();
      w.postMessage({ type: "open-log" });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
