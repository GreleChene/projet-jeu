/*
 * Fiche publique d'un joueur : un clic sur un pseudo (classements, salle du Conseil, défis du jour) ouvre une fenêtre
 * avec son héros (apparence, équipement, cosmétiques), son titre, ses records, ses succès rares et son familier.
 * Un pseudo cliquable : PlayerCard.link(pseudo) (ou tout élément avec data-player="pseudo").
 */
(function () {
  'use strict';
  const { api, el, toast, heroCanvas } = window.UI;
  const GD = window.GameData;
  const A = window.Art;
  let opened = null; // fenêtre ouverte (une seule à la fois)

  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
  const since = (t) => (t ? new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

  // pseudo cliquable
  function link(pseudo, label, attrs = {}) {
    return el('button', { type: 'button', class: 'pl-link', 'data-player': pseudo, title: `Voir la fiche de ${pseudo}`, ...attrs }, label === undefined ? pseudo : label);
  }

  function close() {
    if (!opened) return;
    opened.overlay.remove();
    document.removeEventListener('keydown', opened.onKey, true);
    if (opened.prev && opened.prev.focus) opened.prev.focus();
    opened = null;
  }

  // vignette du familier (dessinée en boucle tant que la fenêtre est ouverte)
  function petCanvas(p) {
    const w = 120, h = 92, c = el('canvas', { class: 'pc-pet-art', width: w, height: h });
    const ctx = c.getContext('2d'), sprite = GD.petSprite(p.kind);
    let t = 0, seen = false;
    const frame = () => {
      if (c.isConnected) seen = true; else if (seen) return;
      t += 1 / 60;
      ctx.clearRect(0, 0, w, h);
      A.drawPet(ctx, sprite, w / 2, h - 12, { size: A.mobFit(sprite, h - 26, w - 20), t, facing: 0, stage: p.stage, moving: false });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return c;
  }

  const stat = (value, label) => el('div', { class: 'pc-stat' }, el('b', {}, value), el('span', {}, label));

  function render(P) {
    const C = GD.CLASSES[P.cls] || GD.CLASSES.habitant, R = P.records;
    const art = el('canvas', { class: 'pc-hero-art', width: 150, height: 170 });
    heroCanvas(art, () => ({ cls: P.cls, look: P.look, gear: P.gear, cos: P.cos, mounted: P.mounted, moving: false }), { scale: P.mounted ? 2.4 : 2.8, y: 0.86 });
    const worn = P.worn.map(([slot, id]) => {
      const S = GD.WARDROBE.SLOTS[slot], it = GD.WARDROBE.ITEMS[id];
      return el('span', { class: 'pc-chip', title: S.one }, `${S.icon} ${it.name}`);
    });
    const R0 = GD.RARITIES;
    const pet = P.pet ? el('div', { class: 'pc-pet' }, petCanvas(P.pet),
      el('div', {},
        el('b', { style: `color:${(R0[P.pet.rarity] || R0[0]).color}` }, P.pet.name),
        el('div', { class: 'tiny' }, `${UI.rarText(P.pet.rarity, (R0[P.pet.rarity] || R0[0]).name)} · niveau ${P.pet.level}`),
        el('div', { class: 'tiny muted' }, P.pet.main ? '⭐ Familier principal (suit son héros sur le stream)' : `${P.pet.count} familier${P.pet.count > 1 ? 's' : ''} au chenil`)))
      : el('p', { class: 'small muted' }, 'Pas encore de familier.');
    const T = R.tour;
    return el('div', { class: 'pcard' },
      el('button', { class: 'small pc-close', type: 'button', title: 'Fermer (Échap)', onclick: close }, '✖'),
      el('div', { class: 'pc-head' },
        el('div', { class: 'pc-hero' }, art),
        el('div', { class: 'pc-id' },
          el('h2', {}, (P.admin ? '⭐ ' : '') + P.pseudo),
          P.title ? el('div', { class: 'ach-title pc-title' }, `« ${P.title} »`) : el('div', { class: 'tiny muted' }, 'Aucun titre équipé'),
          el('div', { class: 'pc-cls' }, el('b', { style: `color:${C.color}` }, C.name), ` · niveau ${P.level}`),
          P.inRun ? el('div', { class: 'pc-live' }, '⚔️ En bataille en ce moment') : '',
          P.since ? el('div', { class: 'tiny muted' }, `Héros depuis le ${since(P.since)}`) : '',
          worn.length ? el('div', { class: 'pc-chips' }, ...worn) : el('div', { class: 'tiny muted' }, 'Aucun cosmétique porté'))),
      el('h3', {}, '🏰 Défense de tour'),
      el('div', { class: 'pc-stats' },
        stat(T.bestWave, 'meilleure manche'), stat(fmt(T.wins), 'victoires'), stat(fmt(T.runs), 'parties'),
        stat(fmt(T.kills), 'éliminations'), stat(fmt(T.bossKills), 'boss vaincus'), stat(fmt(T.combos), 'combos')),
      el('h3', {}, '🎲 Expéditions et 🧱 Bastion'),
      el('div', { class: 'pc-stats' },
        ...Object.entries(GD.MINI.MODES).map(([k, M]) => stat(R.mini[k] ? `salle ${R.mini[k]}` : '—', `🎲 ${M.icon} ${(GD.BASTION.ZONES[k] || M).name}`)),
        ...Object.entries(GD.BASTION.ZONES).map(([k, Z]) => stat(R.bastion[k] ? `manche ${R.bastion[k]}` : '—', `🧱 ${Z.icon} ${Z.name}`))),
      el('div', { class: 'tiny muted pc-line' }, `${fmt(R.expeditions)} expédition(s) · ${fmt(R.bastionWins)} victoire(s) au Bastion · ${R.achDone} / ${R.achTotal} succès · ${R.cosmetics} cosmétique(s) · collection ${R.collection} / ${R.collectionTotal}`),
      el('h3', {}, '🏅 Succès les plus rares'),
      P.rare.length ? el('div', { class: 'pc-rare' }, ...P.rare.map((a) => el('div', { class: 'pc-ach', title: a.desc },
        el('span', { class: 'pc-ach-icon' }, a.icon),
        el('div', {}, el('b', {}, a.name), el('div', { class: 'tiny ach-title' }, `« ${a.title} »`)),
        el('span', { class: 'pc-pct tiny' }, a.pct < 1 ? '< 1 %' : `${String(a.pct).replace('.', ',')} %`))))
        : el('p', { class: 'small muted' }, 'Aucun succès pour l’instant.'),
      el('div', { class: 'tiny muted' }, P.rare.length ? 'Pourcentage des joueurs qui ont aussi ce succès.' : ''),
      el('h3', {}, '🐾 Familier'),
      pet);
  }

  async function open(pseudo) {
    if (!pseudo) return;
    let d;
    try { d = await api('/api/players/' + encodeURIComponent(pseudo)); } catch (e) { toast(e.status === 401 ? 'Connecte-toi pour voir la fiche des joueurs.' : e.message); return; }
    close();
    const box = el('div', { class: 'panel game-dialog pc-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Fiche de ${d.player.pseudo}` }, render(d.player));
    const overlay = el('div', { class: 'modal game-dialog-overlay pc-overlay' }, box);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    opened = { overlay, onKey, prev: document.activeElement };
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    box.querySelector('.pc-close').focus();
  }

  // un clic sur n'importe quel pseudo cliquable de la page
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('[data-player]');
    if (!a || a.closest('.pc-dialog')) return;
    e.preventDefault();
    open(a.dataset.player);
  });

  window.PlayerCard = { open, close, link };
})();
