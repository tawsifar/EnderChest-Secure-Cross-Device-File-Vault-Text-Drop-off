// EnderChest service worker: web push, notification clicks and the OS share target.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Pushes carry no payload (nothing to leak); just say something arrived.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('EnderChest', {
      body: 'Something new arrived in your chest.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'enderchest-new',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      return open ? open.focus() : self.clients.openWindow('/');
    }),
  );
});

// Files shared from the phone's share sheet are parked in a cache, then picked up by the app.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;
  event.respondWith(
    (async () => {
      const form = await event.request.formData();
      const cache = await caches.open('share-inbox');
      const stamp = Date.now();
      let i = 0;
      for (const file of form.getAll('files')) {
        if (!(file instanceof File)) continue;
        await cache.put(
          `/share-inbox/${stamp}-${i++}`,
          new Response(file, {
            headers: { 'content-type': file.type || 'application/octet-stream', 'x-name': encodeURIComponent(file.name) },
          }),
        );
      }
      const text = ['title', 'text', 'url'].map((k) => form.get(k)).filter(Boolean).join('\n');
      if (text) await cache.put(`/share-inbox/${stamp}-text`, new Response(text, { headers: { 'x-kind': 'text' } }));
      return Response.redirect('/?shared=1', 303);
    })(),
  );
});
