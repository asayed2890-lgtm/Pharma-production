const CACHE = 'pharma-v24';
const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(
    ['./', LIB, 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'].map(u => c.add(u)))));
});
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(k => Promise.all(k.filter(n => n.startsWith('pharma-') && n !== CACHE).map(n => caches.delete(n))))
  .then(() => self.clients.claim())));
// الشبكة أولًا مع حفظ نسخة، وعند انقطاعها تُستخدم النسخة المحفوظة. بيانات Supabase لا تُخزن هنا.
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.url.includes('.supabase.co')) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(r, copy))); }
    return res;
  }).catch(async () => (await caches.match(r, {ignoreSearch:true})) || (r.mode === 'navigate' ? caches.match('./') : Response.error())));
});
