/* Deixa o app abrir mesmo com internet ruim. Busca sempre a versão nova; a guardada só entra se a rede falhar.
   Guarda apenas os arquivos do app, nunca os dados da pessoa. */
const CAIXA = 'saldo-claro-app', ARQUIVOS = ['./', 'conta.js', 'vendor/supabase.js', 'manifest.webmanifest', 'icones/3d-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CAIXA).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && !u.search) { const copia = r.clone(); e.waitUntil(caches.open(CAIXA).then(c => c.put(e.request, copia))); }
    return r;
  }).catch(async x => { const c = await caches.open(CAIXA), r = await c.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await c.match('./')); if (r) return r; throw x; }));
});
