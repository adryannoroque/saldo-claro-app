/* Deixa o app abrir mesmo com internet ruim. Busca sempre a versão nova; a guardada só entra se a rede falhar.
   Guarda apenas os arquivos do app, nunca os dados da pessoa. */
const CAIXA = 'saldo-claro-app', ARQUIVOS = ['./', 'conta.js', 'vendor/supabase.js', 'manifest.webmanifest', 'icones/3d-192.png', 'icones/topo-96.png'];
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

/* Notificação de gasto ou recebimento. Quem entende o texto do banco é o mesmo código do app (Core.notice), tirado da página guardada:
   assim o aviso e o lançamento dizem a mesma coisa. */
const real = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
async function mensagem(d) {
  if (d.teste) return ['Notificações ligadas', 'É assim que o Saldo Claro vai avisar quando o dinheiro entrar ou sair.'];
  const pagina = await (await caches.match('./') || await fetch('./')).text(), Core = new Function(pagina.match(/<script id="core">([\s\S]*?)<\/script>/)[1] + ';return Core')();
  const x = Core.notice(d); if (!x) return null;
  /* Tudo o que o banco disse, em uma linha só: recolhida, a notificação mostra o título e o começo do texto. O nome fica de fora da procura. */
  const nome = /^(Compra|Movimento|Estorno)$/.test(x.desc) ? '' : x.desc, t = `${d.tit} ${nome ? d.t.replace(nome, ' ') : d.t}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const valor = real(x.tot || x.cents), final = t.match(/cart\w* (?:com )?final \D{0,4}(\d{4})\b/), entra = x.tipo === 'in', pix = /\bpix\b/.test(t), cartao = x.meio === 'cartao', duvida = x.dv === 'texto';
  const titulo = x.estorno ? `Estorno de ${valor} no cartão` : duvida ? `Movimento de ${valor}`
    : cartao ? (x.n ? `Compra de ${valor} em ${x.n}x` : x.dv === 'parc' ? `Compra parcelada de ${valor}` : `Compra de ${valor} ${/credito/.test(t) ? 'no crédito' : 'no cartão'}`)
    : `${entra ? 'Entrou' : 'Saiu'} ${valor} ${pix ? 'no Pix' : /debito/.test(t) ? 'no débito' : entra ? 'na conta' : 'da conta'}`;
  /* Curto, para caber com a notificação recolhida: nome comprido é cortado entre palavras, e a hora fica por conta do celular, que já mostra. */
  const curto = nome.length > 30 ? nome.slice(0, 31).replace(/\s+\S*$/, '').replace(/ (de|da|do|das|dos|e)$/i, '').slice(0, 30) : nome;
  const quem = curto && pix && !cartao && !duvida ? `${entra ? 'De' : 'Para'} ${curto}` : curto, app = d.app.replace(/ investimentos$/i, '');
  const corpo = [quem, x.n && x.dv !== 'parc' && `${x.n}x de ${real(x.cents)}`, cartao ? app + (final ? ` final ${final[1]}` : '') : `conta ${app}`].filter(Boolean).join(', ');
  return [titulo, corpo[0].toUpperCase() + corpo.slice(1) + (x.dv ? '. Confira no app' : '')];
}
self.addEventListener('push', e => e.waitUntil((async () => {
  const d = e.data.json();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('aviso');
  const m = await mensagem(d).catch(() => ['Novo movimento', 'Abra o Saldo Claro para ver.']);
  if (m) await self.registration.showNotification(m[0], { body: m[1], tag: d.id || 'teste', icon: 'icones/3d-192.png', badge: 'icones/topo-96.png', lang: 'pt-BR' });
})()));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => l.length ? l[0].focus() : self.clients.openWindow('./'))); });
