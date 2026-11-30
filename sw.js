// بيحفظ ملفات الموقع عشان يفتح من غير نت (البيانات نفسها بتتحفظ في app.js)
const CACHE = 'cable-prep-v2';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'excel.js', 'config.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.hostname.endsWith('supabase.co')) return; // البيانات دايمًا من السيرفر
  // الشبكة الأول (عشان التحديثات توصل)، ولو مفيش نت من الكاش
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok && (url.origin === location.origin || SHELL.includes(e.request.url))) {
        const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
