/*
 * Site installable sur téléphone (et ordinateur) : enregistre le service worker (public/sw.js) et garde la proposition
 * d'installation du navigateur pour le bouton « 📲 Installer » du menu ⚙️ Affichage.
 * window.PWA = { standalone(), canInstall(), install(), ios() }
 */
(function () {
  'use strict';
  let deferred = null; // proposition d'installation (Chrome, Edge, Android)
  const listeners = [];
  const changed = () => listeners.forEach((f) => { try { f(); } catch (e) { /* */ } });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* pas de service worker : le site marche quand même */ }); });
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; changed(); });
  window.addEventListener('appinstalled', () => { deferred = null; changed(); });
  const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  // iPhone / iPad : pas de bouton d'installation, il faut passer par « Partager » → « Sur l'écran d'accueil »
  const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  async function install() {
    if (!deferred) return false;
    const d = deferred; deferred = null;
    d.prompt();
    const r = await d.userChoice.catch(() => null);
    changed();
    return !!(r && r.outcome === 'accepted');
  }
  window.PWA = { standalone, canInstall: () => !!deferred, install, ios, onChange: (f) => listeners.push(f) };
  if (standalone()) document.documentElement.classList.add('standalone');
})();
