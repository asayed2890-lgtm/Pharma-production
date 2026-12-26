// غيّر رقم النسخة بعد كل تعديل
const CACHE = 'pharma-v1';
const FILES = ['./','index.html','app.js','manifest.webmanifest','icon-192.png','icon-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k =>
  Promise.all(k.filter(n => n.startsWith('pharma-') && n !== CACHE).map(n => caches.delete(n))))));
// الشبكة أولًا، والنسخة المحفوظة عند انقطاعها. لا نخزن بيانات Supabase.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.url.includes('.supabase.co')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
