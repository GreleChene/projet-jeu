'use strict';
/*
 * Équipement : tirage des objets (glaçons, fusion), recyclage (Grêlons + éclats de glace), forge (+1 à +5),
 * fusion (3 objets de même rareté → 1 objet de la rareté suivante, avec un risque d'échec), favoris et tenues enregistrées.
 * Tout le hasard est côté serveur ; la page n'envoie que des identifiants d'objets.
 * Dépendances injectées par server/index.js : db (giveItem), lockOf (vente / échange en cours), ach (succès).
 */
const crypto = require('crypto');
const GD = require('../shared/constants');

class EquipError extends Error {}
const fail = (msg) => { throw new EquipError(msg); };

function create({ db, lockOf, ach }) {
  const find = (u, uid) => u.inventory.find((x) => x.uid === uid) || null;
  const isWorn = (u, uid) => Object.values(u.equip || {}).includes(uid);
  const inOutfit = (u, uid) => (u.outfits || []).some((o) => o && Object.values(o.items || {}).includes(uid));
  // retire un objet de l'inventaire (et le déséquipe)
  function take(u, uid) {
    const it = find(u, uid);
    if (!it) return null;
    u.inventory = u.inventory.filter((x) => x !== it);
    for (const s of GD.SLOTS) if (u.equip[s] === uid) delete u.equip[s];
    return it;
  }
  const newItem = (t, r, rnd) => ({ uid: crypto.randomUUID(), t, r, a: GD.rollAffixes(t, r, rnd), at: Date.now() });

  // Contenu d'un glaçon (ou d'une fusion au hasard) : 60% universel (bijoux compris), 35% set de sa classe
  // (moins si la classe a moins de 5 objets), 5% set d'une autre classe ; jamais de pièce de set de boss.
  // opts : { rarity (forcée), noScroll }
  function rollItem(cls, opts = {}, rnd = Math.random) {
    if (!opts.noScroll && rnd() < GD.GLACONS.SCROLL_CHANCE) return { uid: crypto.randomUUID(), t: 'memoire', r: GD.TEMPLATES.memoire.rarity, at: Date.now() };
    const all = Object.keys(GD.TEMPLATES).filter((t) => !GD.isConsumable(t) && !GD.TEMPLATES[t].boss);
    const fam = GD.familyOf(cls);
    const universal = all.filter((t) => !GD.TEMPLATES[t].families);
    const mine = all.filter((t) => GD.TEMPLATES[t].families && GD.TEMPLATES[t].families.includes(fam));
    const others = all.filter((t) => GD.TEMPLATES[t].families && !GD.TEMPLATES[t].families.includes(fam));
    const G = GD.GLACONS, x = rnd();
    const mineChance = (1 - G.UNIVERSAL_CHANCE - G.OTHER_CLASS_CHANCE) * Math.min(1, mine.length / 5);
    const pool = x < G.OTHER_CLASS_CHANCE ? others : x < G.OTHER_CLASS_CHANCE + mineChance ? mine : universal;
    const t = pool[Math.floor(rnd() * pool.length)];
    return newItem(t, opts.rarity !== undefined ? opts.rarity : GD.rollRarity(rnd), rnd);
  }

  // un objet que l'on peut détruire / transformer (pas porté, ni en vente ou en échange, ni favori)
  function usableForWork(u, it, what) {
    if (!it) fail('Objet introuvable');
    if (GD.isConsumable(it.t)) fail('Un parchemin ne se ' + what + ' pas.');
    if (isWorn(u, it.uid)) fail('Retire d’abord cet objet.');
    const lock = lockOf(u, it.uid);
    if (lock) fail(`Cet objet est en ${lock}.`);
    if (it.fav) fail('Cet objet est dans tes favoris ⭐ : retire-le des favoris d’abord.');
  }

  // Favori : protège un objet du recyclage et de la fusion
  function toggleFav(u, uid) {
    const it = find(u, uid);
    if (!it) fail('Objet introuvable');
    if (it.fav) delete it.fav; else it.fav = true;
    return !!it.fav;
  }

  // Recyclage : Grêlons + éclats de glace (+ la moitié des éclats investis dans la forge)
  function recycle(u, uid) {
    const it = find(u, uid);
    if (!it) fail('Objet introuvable');
    if (isWorn(u, it.uid)) fail('Retire d’abord cet objet.');
    const lock = lockOf(u, it.uid);
    if (lock) fail(`Cet objet est en ${lock}.`);
    if (it.fav) fail('Cet objet est dans tes favoris ⭐ : retire-le des favoris d’abord.');
    const gold = GD.recycleValue(it.r), shards = GD.recycleShards(it);
    take(u, it.uid);
    u.gold = (u.gold || 0) + gold;
    u.shards = (u.shards || 0) + shards;
    ach.add(u, 'recycled');
    // corbeille : l'objet reste restaurable quelques minutes (en rendant ce qu'il a rapporté)
    purgeTrash(u);
    u.trash.push({ it, gold, shards, at: Date.now() });
    if (u.trash.length > GD.TRASH.MAX) u.trash.splice(0, u.trash.length - GD.TRASH.MAX);
    return { gold, shards };
  }
  function purgeTrash(u) { const lim = Date.now() - GD.TRASH.MINUTES * 60000; u.trash = (u.trash || []).filter((x) => x && x.it && x.at > lim); }
  // Restaurer un objet recyclé (uid) ou toute la corbeille ('all') : on rend les Grêlons et les éclats gagnés
  function restore(u, uid) {
    purgeTrash(u);
    const list = uid === 'all' ? u.trash.slice() : u.trash.filter((x) => x.it.uid === uid);
    if (!list.length) fail(`Rien à restaurer (la corbeille garde les objets ${GD.TRASH.MINUTES} minutes).`);
    const gold = list.reduce((s, x) => s + x.gold, 0), shards = list.reduce((s, x) => s + x.shards, 0);
    if ((u.gold || 0) < gold) fail(`Il faut rendre ${gold} Grêlons.`);
    if ((u.shards || 0) < shards) fail(`Il faut rendre ${shards} éclats de glace (déjà dépensés ?).`);
    u.gold -= gold; u.shards -= shards;
    for (const x of list) if (!find(u, x.it.uid)) u.inventory.push(x.it);
    u.trash = u.trash.filter((x) => !list.includes(x));
    const c = ach.ensure(u).c; c.recycled = Math.max(0, (c.recycled || 0) - list.length); // pas de succès « recyclage » en boucle
    return { n: list.length, gold, shards };
  }
  // Recyclage groupé : tous les objets communs et peu communs (rareté ≤ maxR) qui ne sont ni portés, ni favoris,
  // ni en vente / échange, ni dans une tenue enregistrée (les parchemins sont gardés)
  function bulkList(u, maxR = 1) {
    return u.inventory.filter((it) => it.r <= maxR && !GD.isConsumable(it.t) && !it.fav && !isWorn(u, it.uid) && !lockOf(u, it.uid) && !inOutfit(u, it.uid));
  }
  function recycleBulk(u, maxR = 1) {
    const list = bulkList(u, Math.max(0, Math.min(1, maxR)));
    if (!list.length) fail('Aucun objet commun ou peu commun à recycler.');
    let gold = 0, shards = 0;
    for (const it of list) { const g = recycle(u, it.uid); gold += g.gold; shards += g.shards; }
    return { n: list.length, gold, shards };
  }

  // Forge : +1 niveau (5 au plus par objet) sur UNE ligne choisie (statistique ou effet secondaire), payé en Grêlons et éclats
  function forge(u, uid, line) {
    const it = find(u, uid);
    if (!it) fail('Objet introuvable');
    if (GD.isConsumable(it.t)) fail('Un parchemin ne se forge pas.');
    if (!GD.forgeLines(it).includes(line)) fail('Choisis la ligne à renforcer.');
    const lock = lockOf(u, it.uid);
    if (lock) fail(`Cet objet est en ${lock}.`);
    const f = it.f || 0;
    if (f >= GD.FORGE.MAX) fail(`Cet objet est déjà au niveau maximal (+${GD.FORGE.MAX}).`);
    const cost = GD.forgeCost(it.r, f + 1);
    if ((u.gold || 0) < cost.gold) fail(`Il faut ${cost.gold} Grêlons.`);
    if ((u.shards || 0) < cost.shards) fail(`Il faut ${cost.shards} éclats de glace (recycle des objets pour en obtenir).`);
    u.gold -= cost.gold; u.shards -= cost.shards;
    it.f = f + 1;
    it.fs = { ...(it.fs || {}), [line]: ((it.fs || {})[line] || 0) + 1 };
    if (it.f === GD.FORGE.MAX) ach.add(u, 'forged5');
    return { item: it, cost };
  }

  // Réenchantement : change UN effet secondaire (toujours le même ensuite sur cet objet) ; le serveur propose
  // GD.REENCHANT.CHOICES effets au choix (même qualité, d'abord ceux utiles à la classe) gardés dans it.ro jusqu'au choix
  function reenchant(u, uid, key, rnd = Math.random) {
    const it = find(u, uid);
    if (!it) fail('Objet introuvable');
    if (GD.isConsumable(it.t)) fail('Un parchemin ne se réenchante pas.');
    const lock = lockOf(u, it.uid);
    if (lock) fail(`Cet objet est en ${lock}.`);
    if (it.ro) fail('Choisis d’abord parmi les effets déjà proposés pour cet objet.');
    const a = it.a || [], i = a.findIndex(([k]) => k === key);
    if (i < 0 || !GD.AFFIXES[key]) fail('Choisis l’effet secondaire à changer.');
    if (it.rl !== undefined && it.rl !== i && a[it.rl]) fail(`Sur cet objet, seul l’effet « ${(GD.AFFIXES[a[it.rl][0]] || { name: '?' }).name} » peut être changé.`);
    const choices = GD.reenchantChoices(it, i, u.cls, rnd);
    if (!choices.length) fail('Aucun autre effet possible pour cet objet.');
    const cost = GD.reenchantCost(it);
    if ((u.gold || 0) < cost.gold) fail(`Il faut ${cost.gold} Grêlons.`);
    if ((u.shards || 0) < cost.shards) fail(`Il faut ${cost.shards} éclats de glace (recycle des objets pour en obtenir).`);
    u.gold -= cost.gold; u.shards -= cost.shards;
    it.rl = i;
    it.rn = (it.rn || 0) + 1;
    it.ro = { i, o: choices };
    ach.add(u, 'reenchants');
    return { item: it, cost, choices };
  }
  // choix parmi les effets proposés (clé d'effet), ou 'keep' pour garder l'ancien ; la forge de la ligne passe au nouvel effet
  function reenchantPick(u, uid, key) {
    const it = find(u, uid);
    if (!it) fail('Objet introuvable');
    if (!it.ro || !Array.isArray(it.ro.o)) fail('Aucun effet n’est proposé pour cet objet.');
    const lock = lockOf(u, it.uid);
    if (lock) fail(`Cet objet est en ${lock}.`);
    const { i, o } = it.ro, a = it.a || [];
    if (key !== 'keep') {
      const c = o.find(([k]) => k === key);
      if (!c || !a[i]) fail('Choisis un des effets proposés.');
      const old = a[i][0];
      a[i] = [c[0], c[1]];
      if (it.fs && it.fs[old]) { it.fs = { ...it.fs, [c[0]]: it.fs[old] }; delete it.fs[old]; }
    }
    delete it.ro;
    return { item: it, kept: key === 'keep' };
  }

  // Fusion de 3 objets de la même rareté : objet de la rareté suivante (du même set si les 3 en sont, sinon au hasard).
  // Échec possible (FUSION.fail) : 1 ou 2 des 3 objets disparaissent, les autres restent. Les Grêlons sont dépensés.
  function fusionInfo(u, uids) {
    const ids = [...new Set((uids || []).map(String))];
    if (ids.length !== 3) fail('Choisis 3 objets différents.');
    const items = ids.map((id) => find(u, id));
    for (const it of items) usableForWork(u, it, 'fusionne');
    const r = items[0].r;
    if (items.some((it) => it.r !== r)) fail('Les 3 objets doivent être de la même rareté.');
    if (r > GD.FUSION.MAX_FROM) fail('Les objets légendaires ne se fusionnent pas.');
    const set = GD.TEMPLATES[items[0].t].set;
    const sameSet = items.every((it) => GD.TEMPLATES[it.t].set === set);
    return { items, r, target: r + 1, set: sameSet ? set : null, cost: GD.FUSION.cost[r + 1], failChance: GD.FUSION.fail[r + 1] };
  }
  function fuse(u, uids, rnd = Math.random) {
    const F = fusionInfo(u, uids);
    if ((u.gold || 0) < F.cost) fail(`Il faut ${F.cost} Grêlons.`);
    u.gold -= F.cost;
    if (rnd() < F.failChance) {
      const n = rnd() < 0.5 ? 1 : 2, pool = F.items.slice(), lost = [];
      for (let i = 0; i < n; i++) lost.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
      for (const it of lost) take(u, it.uid);
      return { ok: false, lost: lost.map((it) => ({ t: it.t, r: it.r, a: it.a || [], f: it.f || 0 })), kept: pool.map((it) => it.uid) };
    }
    for (const it of F.items) take(u, it.uid);
    let item;
    if (F.set) { const list = GD.setTemplates(F.set); item = newItem(list[Math.floor(rnd() * list.length)], F.target, rnd); }
    else item = rollItem(u.cls, { rarity: F.target, noScroll: true }, rnd);
    const given = db.giveItem(u, item);
    ach.add(u, 'fusions');
    return { ok: true, item: given, set: F.set };
  }

  // Fusion en série : jusqu'à n fusions d'objets de rareté r tirés au hasard parmi ceux qui ne sont ni portés, ni favoris,
  // ni en vente / échange, ni dans une tenue ; s'arrête dès qu'il manque des objets ou des Grêlons.
  // Les objets rendus par une fusion ratée restent dans le lot.
  const seriesPool = (u, r) => u.inventory.filter((it) => it.r === r && !GD.isConsumable(it.t) && !it.fav && !isWorn(u, it.uid) && !lockOf(u, it.uid) && !inOutfit(u, it.uid));
  function fuseSeries(u, r, n, rnd = Math.random) {
    r = Number(r); n = Math.floor(Number(n));
    if (!Number.isInteger(r) || r < 0 || r > GD.FUSION.MAX_FROM) fail('Cette rareté ne se fusionne pas.');
    if (!(n >= 1)) fail('Nombre de fusions invalide.');
    n = Math.min(n, GD.FUSION.SERIES);
    const cost = GD.FUSION.cost[r + 1];
    if (seriesPool(u, r).length < 3) fail('Il faut au moins 3 objets de cette rareté (ni portés, ni favoris, ni en vente, ni dans une tenue).');
    if ((u.gold || 0) < cost) fail(`Il faut ${cost} Grêlons.`);
    const results = [];
    let stop = null;
    for (let i = 0; i < n; i++) {
      const pool = seriesPool(u, r);
      if (pool.length < 3) { stop = 'objets'; break; }
      if ((u.gold || 0) < cost) { stop = 'grelons'; break; }
      const pick = [];
      for (let k = 0; k < 3; k++) pick.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0].uid);
      results.push(fuse(u, pick, rnd));
    }
    return { results, stop, cost };
  }

  // Tenues enregistrées (3 au plus) : enregistrer l'équipement porté, le remettre d'un clic, supprimer
  const OUTFITS = 3;
  const cleanName = (s, i) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20) || `Tenue ${i + 1}`;
  function outfit(u, action, i, name) {
    i = Number(i);
    if (!Number.isInteger(i) || i < 0 || i >= OUTFITS) fail('Tenue inconnue');
    u.outfits ||= [];
    if (action === 'save') {
      u.outfits[i] = { name: cleanName(name !== undefined ? name : u.outfits[i] && u.outfits[i].name, i), items: { ...u.equip } };
      return { saved: true };
    }
    if (action === 'delete') { u.outfits[i] = null; return { deleted: true }; }
    if (action === 'rename') { if (!u.outfits[i]) fail('Tenue vide'); u.outfits[i].name = cleanName(name, i); return { renamed: true }; }
    if (action === 'wear') {
      const o = u.outfits[i];
      if (!o) fail('Cette tenue est vide : enregistre d’abord ton équipement.');
      let missing = 0;
      for (const s of GD.SLOTS) {
        const uid = o.items && o.items[s];
        if (!uid) { delete u.equip[s]; continue; }
        const it = find(u, uid);
        if (!it || !GD.canUse(it.t, u.cls) || lockOf(u, uid) || GD.TEMPLATES[it.t].slot !== s) { missing++; continue; }
        u.equip[s] = uid;
      }
      return { missing };
    }
    fail('Action inconnue');
  }

  return { EquipError, rollItem, toggleFav, recycle, bulkList, recycleBulk, forge, reenchant, reenchantPick, fusionInfo, fuse, seriesPool, fuseSeries, restore, purgeTrash, outfit, take, newItem, OUTFITS };
}

module.exports = { create, EquipError };
