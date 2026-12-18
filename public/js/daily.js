'use strict';
/*
 * Onglet « 📅 Du jour » (rubrique Jouer) : quêtes du jour et de la semaine (me.quests, server/quests.js),
 * défis du jour à graine partagée — expédition et Bastion — avec leur classement du jour et le podium de la veille
 * (/api/daily, server/daily.js). Un défi se lance ici, puis se joue dans son onglet (Expéditions ou Bastion).
 */
(function () {
  const GD = window.GameData, X = window.Expedition, M = GD.MINI, B = GD.BASTION;
  const { api, $, el, toast, ask } = window.UI;
  const me = () => (window.PlayerApp && window.PlayerApp.me()) || null;
  const view = () => $('[data-view="daily"]');
  const shown = () => { const v = view(); return !!v && !v.classList.contains('hidden'); };
  const HAIL = '🌨️', ICE = '🧊';
  let D = null, fetchedAt = 0, timer = 0, busy = false;

  // durée lisible : « 3 j 4 h », « 9 h 05 », « 12 min »
  function dur(ms) {
    const m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mn = m % 60;
    if (d) return `${d} j ${h} h`;
    if (h) return `${h} h ${String(mn).padStart(2, '0')}`;
    return `${Math.max(1, mn)} min`;
  }
  const rewardText = (R) => [R.gold ? `${R.gold} ${HAIL}` : '', R.glacons ? `${R.glacons} ${ICE}` : ''].filter(Boolean).join(' + ');
  const fmtDay = (day) => { const [, m, d] = String(day).split('-'); return `${d}/${m}`; };
  // compte à rebours (mis à jour chaque seconde) : base = millisecondes restantes au moment du chargement
  const countdown = (base, at) => el('span', { class: 'dj-cd', 'data-base': String(base), 'data-at': String(at) }, dur(base));
  function tick() {
    for (const c of document.querySelectorAll('.dj-cd')) c.textContent = dur(Number(c.dataset.base) - (Date.now() - Number(c.dataset.at)));
  }

  /* ---------------- chargement ---------------- */
  async function load() {
    try { D = (await api('/api/daily')).daily; fetchedAt = Date.now(); render(); } catch (e) { /* hors ligne */ }
  }
  function open() {
    render();
    load();
    clearInterval(timer);
    timer = setInterval(() => {
      if (!shown()) { clearInterval(timer); timer = 0; return; }
      if (Date.now() - fetchedAt > 30e3) load(); else tick();
    }, 1000);
  }

  /* ---------------- quêtes ---------------- */
  async function claim(which) {
    if (busy) return;
    busy = true;
    try {
      const r = await api('/api/quests/claim', { body: { which } });
      window.PlayerApp.setUser(r.user);
      const g = r.gain;
      toast(`🎁 ${g.n > 1 ? `${g.n} quêtes récupérées` : 'Quête récupérée'} : +${rewardText(g)}${g.bonus ? ' (bonus des 3 quêtes du jour !)' : ''}`);
      if (window.GameAudio) window.GameAudio.sfx('open');
    } catch (e) { toast(e.message); }
    busy = false; render();
  }
  async function reroll(i) {
    if (busy) return;
    if (!(await ask(`Changer cette quête contre une autre de la même catégorie ? (${GD.QUESTS.REROLL} changement par jour)`, { title: '🔄 Changer de quête', ok: 'Changer' }))) return;
    busy = true;
    try { const r = await api('/api/quests/reroll', { body: { i } }); window.PlayerApp.setUser(r.user); } catch (e) { toast(e.message); }
    busy = false; render();
  }
  function questCard(q, opts) {
    const ready = !q.got && q.p >= q.n, Cat = q.cat ? GD.QUESTS.CATS[q.cat] : null;
    const action = q.got ? el('span', { class: 'chip' }, '✅ Récupérée')
      : ready ? el('button', { class: 'primary small', disabled: busy, onclick: () => claim(opts.which) }, `🎁 ${rewardText(opts.reward)}`)
        : opts.canReroll ? el('button', { class: 'small', disabled: busy, title: 'Changer cette quête (une fois par jour)', onclick: () => reroll(opts.which) }, '🔄') : '';
    return el('div', { class: 'dj-quest' + (q.got ? ' done' : ready ? ' ready' : '') },
      el('span', { class: 'dj-qi' }, q.icon),
      el('div', { class: 'dj-qm' },
        el('div', {}, el('b', {}, q.label), Cat ? el('span', { class: 'tiny muted' }, ` · ${Cat.icon} ${Cat.name}`) : ''),
        el('div', { class: 'bar gold dj-qbar' }, el('span', { style: `width:${Math.min(100, (100 * q.p) / q.n)}%` }), el('div', { class: 'label' }, `${Math.min(q.p, q.n)} / ${q.n}`)),
        q.got || ready ? '' : el('div', { class: 'tiny muted' }, `Récompense : ${rewardText(opts.reward)}`)),
      action);
  }
  function questsPanel() {
    const Q = me().quests;
    if (!Q) return '';
    const R = GD.QUESTS.REWARD, at = Date.now();
    const readyN = Q.list.filter((q) => !q.got && q.p >= q.n).length + (!Q.wk.got && Q.wk.p >= Q.wk.n ? 1 : 0);
    const allGot = Q.list.every((q) => q.got);
    return el('div', { class: 'panel dj-panel' },
      el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '📋 Quêtes du jour'), el('span', { class: 'chip' }, '⏳ nouvelles dans ', countdown(Q.resetIn, at)),
        el('span', { class: 'spacer' }), readyN >= 2 ? el('button', { class: 'primary small', disabled: busy, onclick: () => claim('tous') }, `🎁 Tout récupérer (${readyN})`) : ''),
      el('p', { class: 'small muted', style: 'margin:6px 0' }, `Trois quêtes chaque jour, une par catégorie. ${Q.rr ? `Tu peux changer une quête pas finie (🔄, ${Q.rr} fois aujourd’hui).` : 'Changement de quête déjà utilisé aujourd’hui.'} Une quête finie mais oubliée est récupérée toute seule le lendemain.`),
      el('div', { class: 'dj-quests' }, ...Q.list.map((q, i) => questCard(q, { which: i, reward: R.day, canReroll: Q.rr > 0 }))),
      el('div', { class: 'dj-bonus' + (allGot ? ' done' : '') }, allGot ? '✅' : '🎁', ` Les 3 quêtes du jour récupérées : +${rewardText(R.all)} en bonus`),
      el('div', { class: 'row', style: 'margin-top:12px' }, el('h3', { style: 'margin:0' }, '🗓️ Quête de la semaine'), el('span', { class: 'chip' }, '⏳ jusqu’à lundi : ', countdown(Q.weekIn, at))),
      el('div', { class: 'dj-quests' }, questCard(Q.wk, { which: 'week', reward: R.week })));
  }

  /* ---------------- défis du jour ---------------- */
  async function start(kind) {
    if (busy || !D) return;
    const txt = kind === 'mini'
      ? 'Un seul essai aujourd’hui, gratuit (sans énergie). Ton score : la salle atteinte (puis les monstres vaincus). Tu ne pourras pas lancer d’autre expédition avant la fin de celle-ci.'
      : 'Un seul essai aujourd’hui, gratuit. Ton score : la manche survécue (puis les monstres vaincus), mode infini compris. Ta partie de Bastion habituelle ne doit pas être en cours.';
    if (!(await ask(txt, { title: kind === 'mini' ? '🧭 Défi d’expédition du jour' : '🏰 Défi du Bastion du jour', ok: 'C’est parti !' }))) return;
    busy = true;
    try {
      const r = await api('/api/daily/start', { body: { kind } });
      D = r.daily; fetchedAt = Date.now();
      window.PlayerApp.setUser(r.user);
      busy = false;
      $(`#tabs [data-tab="${kind}"]`).click();
    } catch (e) { busy = false; toast(e.message); render(); }
  }
  // héros imposé du défi d'expédition (améliorations du défi + contrainte)
  function miniHero(def) {
    const st = GD.miniStats(GD.DAILY.MINI_UP), Mod = GD.dailyMod(def.mod);
    const hp = Math.round(st.hp * (Mod.hp || 1)), dmg = Math.round(st.dmg * (Mod.dmg || 1) * 10) / 10;
    const pots = Mod.potions !== undefined ? Mod.potions : M.POTIONS + (GD.DAILY.MINI_UP.potion || 0);
    return `❤️ ${hp} PV · ⚔️ ${String(dmg).replace('.', ',')} dégâts · 🎒 ${X.bagCap(GD.DAILY.MINI_UP)} cases · 🧪 ${pots} potion${pots > 1 ? 's' : ''} · sans familier`;
  }
  function boardList(kind) {
    const Bd = D.boards[kind], unit = kind === 'mini' ? 'salle' : 'manche';
    if (!Bd.n) return el('p', { class: 'small muted' }, 'Personne n’a encore joué ce défi aujourd’hui : à toi l’honneur !');
    const medal = ['🥇', '🥈', '🥉'];
    const rows = Bd.top.map((e, i) => el('li', { class: 'dj-row' + (e.me ? ' me' : '') },
      el('span', { class: 'dj-rk' }, medal[i] || `${i + 1}.`), el('span', { class: 'dj-who' }, PlayerCard.link(e.p)), el('b', {}, `${unit} ${e.s}`),
      el('span', { class: 'tiny muted' }, `💀 ${e.k}${e.done ? '' : ' · ⏳ en cours'}`)));
    const mine = Bd.me && Bd.me.rank > Bd.top.length ? el('li', { class: 'dj-row me' }, el('span', { class: 'dj-rk' }, `${Bd.me.rank}.`), el('span', { class: 'dj-who' }, PlayerCard.link(Bd.me.p)), el('b', {}, `${unit} ${Bd.me.s}`), el('span', { class: 'tiny muted' }, `💀 ${Bd.me.k}`)) : '';
    return el('ol', { class: 'dj-board' }, ...rows, mine, el('li', { class: 'tiny muted dj-n' }, `${Bd.n} joueur${Bd.n > 1 ? 's' : ''} aujourd’hui`));
  }
  // Arsenal du Bastion du jour : les seuls bâtiments permis, chacun avec sa seule spécialisation
  function arsenalList(ars) {
    if (!ars.length) return '';
    const BA = window.BastionArt;
    return el('div', { class: 'dj-arsenal' }, el('div', { class: 'small' }, el('b', {}, '🧰 Arsenal du jour'), el('span', { class: 'muted' }, ' — seuls bâtiments permis, une spécialisation chacun')),
      el('div', { class: 'dj-ars' }, ...ars.map((k) => {
        const [t, sp] = k.split('/'), T = B.BUILDINGS[t], S = T && T.specs[sp];
        if (!T) return '';
        return el('div', { class: 'dj-ar', title: `${T.name} (${B.CATS[T.cat].name}) — ${T.desc}${S ? `\nSpécialisation : ${S.name} — ${S.desc}` : ''}` },
          BA ? BA.iconCanvas(t, S ? 3 : 1, S ? sp : null, 30) : el('span', {}, T.icon),
          el('div', {}, el('div', { class: 'dj-arn' }, T.name), S ? el('div', { class: 'tiny muted' }, `${S.icon} ${S.name}`) : ''));
      })));
  }
  // Forge du jour : améliorations de la Forge du bastion imposées, les mêmes pour tout le monde
  function forgeList(forge) {
    const keys = Object.keys(B.META).filter((k) => forge && forge[k]);
    if (!keys.length) return '';
    return el('div', { class: 'dj-arsenal' }, el('div', { class: 'small' }, el('b', {}, '⚒️ Forge du jour'), el('span', { class: 'muted' }, ' — les mêmes améliorations pour tout le monde (les tiennes ne comptent pas)')),
      el('div', { class: 'dj-tags' }, ...keys.map((k) => { const M = B.META[k]; return el('span', { class: 'chip', title: `${M.name} — ${M.desc} (niveau ${forge[k]} / ${M.max})` }, `${M.icon} ${M.name} ${GD.bastionMetaText(k, forge[k])}`); })));
  }
  function challengeCard(kind) {
    const def = D.def[kind], played = D.played[kind], running = D.running && D.running[kind], my = D.boards[kind].me;
    let head, lines;
    if (kind === 'mini') {
      const Mo = M.MODES[def.mode], W = GD.miniWeapon(def.weapon), Mod = GD.dailyMod(def.mod);
      head = `🧭 Expédition du jour · ${Mo.icon} ${Mo.name}`;
      lines = [
        el('div', { class: 'dj-tags' }, el('span', { class: 'chip' }, `${W.icon} ${W.name}`), el('span', { class: 'chip gold', title: Mod.desc }, `${Mod.icon} ${Mod.name}`)),
        el('p', { class: 'small' }, `${Mod.desc} Mêmes salles, même arme et même héros pour tout le monde.`),
        el('p', { class: 'tiny muted' }, `Héros du défi : ${miniHero(def)}.`)
      ];
    } else {
      const Z = B.ZONES[def.zone], R = GD.dailyRule(def.rule), Wv = GD.dailyWave(def.wave);
      head = `🏰 Bastion du jour · ${Z.icon} ${Z.name}`;
      lines = [
        el('div', { class: 'dj-tags' }, el('span', { class: 'chip gold', title: R.desc }, `${R.icon} ${R.name}`), Wv ? el('span', { class: 'chip', title: Wv.desc }, `${Wv.icon} ${Wv.name}`) : ''),
        el('ul', { class: 'small dj-rules' }, el('li', {}, el('b', {}, 'Contrainte : '), R.desc), Wv ? el('li', {}, el('b', {}, 'Vagues : '), Wv.desc) : ''),
        arsenalList(def.arsenal || []),
        forgeList(def.forge),
        el('p', { class: 'tiny muted' }, 'Même carte, même arsenal et même Forge pour tout le monde, quels que soient tes plans et tes améliorations. Récompense de la partie : l’XP et les 🔷 Runes de la Forge des manches (ni plans, ni œufs). Le mode infini compte pour le classement.')
      ];
    }
    const status = running ? el('button', { class: 'primary', onclick: () => $(`#tabs [data-tab="${kind}"]`).click() }, '▶️ Reprendre le défi')
      : played ? el('div', { class: 'dj-mine' }, '✅ Joué aujourd’hui', my ? ` · ${kind === 'mini' ? 'salle' : 'manche'} ${my.s} · ${my.rank}${my.rank > 1 ? 'e' : 'er'} sur ${D.boards[kind].n}` : '')
        : el('button', { class: 'primary', disabled: busy, onclick: () => start(kind) }, '🏁 Relever le défi (gratuit, 1 essai)');
    return el('div', { class: 'panel dj-card' }, el('h3', { style: 'margin-top:0' }, head), ...lines, status, el('h4', { class: 'dj-sub' }, '🏆 Classement du jour'), boardList(kind));
  }
  function lastPanel() {
    const L = D.last;
    if (!L) return '';
    const col = (kind, title) => el('div', {}, el('b', { class: 'small' }, title),
      L[kind] && L[kind].length ? el('ol', { class: 'dj-board' }, ...L[kind].slice(0, 3).map((e, i) => el('li', { class: 'dj-row' }, el('span', { class: 'dj-rk' }, ['🥇', '🥈', '🥉'][i]), el('span', { class: 'dj-who' }, PlayerCard.link(e.p)), el('b', {}, `${kind === 'mini' ? 'salle' : 'manche'} ${e.s}`))))
        : el('p', { class: 'small muted' }, 'Personne.'));
    return el('div', { class: 'panel' }, el('h3', { style: 'margin-top:0' }, `🏆 Podiums du ${fmtDay(L.day)}`), el('div', { class: 'grid two' }, col('mini', '🧭 Expédition'), col('bastion', '🏰 Bastion')));
  }
  function challengesPanel() {
    if (!D) return el('div', { class: 'panel' }, el('h2', {}, '🏁 Défis du jour'), el('p', { class: 'small muted' }, 'Chargement…'));
    const P = GD.DAILY.PODIUM;
    return el('div', {},
      el('div', { class: 'panel dj-panel' },
        el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '🏁 Défis du jour'), el('span', { class: 'chip' }, '⏳ classement fermé dans ', countdown(D.resetIn, fetchedAt))),
        el('p', { class: 'small muted', style: 'margin:6px 0 0' }, `Mêmes conditions pour tout le monde, un seul essai par défi, gratuit. À minuit (heure de Paris), le podium de chaque défi gagne : 🥇 ${rewardText(P[0])} · 🥈 ${rewardText(P[1])} · 🥉 ${rewardText(P[2])} (seulement en battant d’autres joueurs).`)),
      el('div', { class: 'grid two' }, challengeCard('mini'), challengeCard('bastion')),
      lastPanel());
  }

  /* ---------------- rendu ---------------- */
  function updateBadge() {
    const b = $('#dailyBadge'), td = (me() && me().todo) || {};
    if (!b) return;
    const n = td.quests || 0;
    b.textContent = n ? String(n) : td.daily ? '!' : '';
    b.title = n ? 'Quête(s) finie(s) à récupérer' : td.daily ? 'Défi(s) du jour pas encore joué(s)' : '';
    b.classList.toggle('hidden', !n && !td.daily);
  }
  function render() {
    updateBadge();
    const root = $('#dailyRoot');
    if (!root || !me() || !shown()) return;
    root.replaceChildren(
      el('div', { class: 'panel dj-head' }, el('h2', { style: 'margin:0' }, '📅 Du jour'),
        el('p', { class: 'small muted', style: 'margin:4px 0 0' }, 'Des quêtes et des défis qui changent chaque jour à minuit (heure de Paris) : reviens chaque jour !')),
      questsPanel(), challengesPanel());
  }

  window.DailyTab = { open, render, load };
})();
