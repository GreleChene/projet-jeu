'use strict';
// Mode daltonien (repère de rareté) et site installable (manifeste, icônes, service worker)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const GD = require('../shared/constants');

const PUB = path.join(__dirname, '..', 'public');

test('mode daltonien : chaque rareté a sa propre forme et sa propre lettre', () => {
  const syms = GD.RARITIES.map((r) => r.sym), letters = GD.RARITIES.map((r) => r.letter);
  assert.strictEqual(new Set(syms).size, GD.RARITIES.length, 'formes toutes différentes');
  assert.strictEqual(new Set(letters).size, GD.RARITIES.length, 'lettres toutes différentes');
  GD.RARITIES.forEach((r, i) => {
    assert.strictEqual(r.letter, r.name[0].toUpperCase(), `la lettre est l’initiale du nom (${r.name})`);
    assert.strictEqual(GD.rarMark(i), r.sym + r.letter);
  });
  assert.strictEqual(GD.rarMark(99), GD.rarMark(0), 'rareté inconnue : repère du commun');
});

// taille d'une image PNG (en-tête IHDR)
const pngSize = (f) => { const b = fs.readFileSync(f); assert.strictEqual(b.toString('ascii', 1, 4), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('site installable : manifeste complet et icônes aux bonnes tailles', () => {
  const M = JSON.parse(fs.readFileSync(path.join(PUB, 'manifest.webmanifest'), 'utf8'));
  assert.strictEqual(M.lang, 'fr');
  assert.strictEqual(M.display, 'standalone');
  assert.strictEqual(M.start_url, '/');
  assert.ok(M.name && M.short_name.length <= 12, 'nom court lisible sous l’icône');
  const sizes = new Set();
  for (const ic of M.icons) {
    const [w, h] = pngSize(path.join(PUB, ic.src));
    assert.strictEqual(`${w}x${h}`, ic.sizes, ic.src);
    sizes.add(ic.sizes + ':' + ic.purpose);
  }
  for (const need of ['192x192:any', '512x512:any', '512x512:maskable']) assert.ok(sizes.has(need), need);
  // raccourcis vers des onglets qui existent
  const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  for (const s of M.shortcuts) assert.ok(html.includes(`data-tab="${s.url.split('#')[1]}"`), s.url);
  assert.ok(html.includes('rel="manifest"') && html.includes('/js/pwa.js'), 'manifeste et enregistrement dans la page');
  assert.deepStrictEqual(pngSize(path.join(PUB, 'img/apple-touch-icon.png')), [180, 180]);
});

test('service worker : seulement les pages, jamais l’API, Socket.IO, le stream ni l’admin', async () => {
  const src = fs.readFileSync(path.join(PUB, 'sw.js'), 'utf8');
  const handlers = {};
  const cached = [];
  const self = { addEventListener: (k, f) => { handlers[k] = f; }, skipWaiting: () => {}, clients: { claim: () => {} } };
  const caches = { open: async () => ({ addAll: async (l) => cached.push(...l) }), keys: async () => [], match: async (u) => 'hors-ligne:' + u };
  let net = 0;
  const fetch = async () => { net++; throw new Error('hors ligne'); };
  new Function('self', 'caches', 'fetch', 'location', 'URL', src)(self, caches, fetch, { origin: 'https://jeu.test' }, URL);
  let waited;
  handlers.install({ waitUntil: (p) => { waited = p; } });
  await waited;
  for (const f of cached) assert.ok(fs.existsSync(path.join(PUB, f)), 'fichier gardé hors ligne : ' + f);
  const call = (url, mode = 'navigate', method = 'GET') => { let r = null; handlers.fetch({ request: { url, mode, method }, respondWith: (p) => { r = p; } }); return r; };
  for (const u of ['/api/me', '/socket.io/?EIO=4', '/stream', '/admin', '/js/player.js']) assert.strictEqual(call('https://jeu.test' + u, u === '/js/player.js' ? 'no-cors' : 'navigate'), null, u);
  assert.strictEqual(call('https://ailleurs.test/'), null, 'autre site');
  assert.strictEqual(call('https://jeu.test/', 'navigate', 'POST'), null);
  assert.strictEqual(await call('https://jeu.test/'), 'hors-ligne:/hors-ligne.html', 'page hors ligne quand le réseau manque');
  assert.strictEqual(net, 1);
});
