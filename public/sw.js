/*
 * Service worker du site installable (Tour des Viewers).
 * Volontairement minimal : aucune page ni aucun script n'est gardé en cache (le jeu est toujours à jour après
 * une mise à jour du serveur) ; seule la page « hors ligne » est gardée, montrée quand le réseau manque.
 * L'API, Socket.IO, le stream (OBS) et l'admin ne passent jamais par ici.
 */
const CACHE = 'tdv-hors-ligne-v1';
const OFFLINE = '/hors-ligne.html';
const KEEP = [OFFLINE, '/img/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEEP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return; // tout le reste : réseau normal
  const url = new URL(req.url);
  if (url.origin !== location.origin || /^\/(api|socket\.io|stream|admin)\b/.test(url.pathname)) return;
  e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
});
