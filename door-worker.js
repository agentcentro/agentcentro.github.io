// Only handle notification clicks. Door pages handle their own network requests.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const door = windows.find(client => ['/door','/door.html'].includes(new URL(client.url).pathname));
    if (door) return door.focus();
    return self.clients.openWindow('/door');
  })());
});
