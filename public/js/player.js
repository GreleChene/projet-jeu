/* Interface joueur : compte, personnalisation, IA et choix en direct pendant la bataille */
(function () {
  'use strict';
  const GD = window.GameData, P = GD.PALETTE;
  const { api, $, $$, el, toast, heroCanvas, ask } = window.UI;
  // Affichage choisi par le joueur (taille du texte, thème) : appliqué tout de suite, avant même la connexion
  const VIEW_SIZES = { s: '14px', m: '16px', l: '18px', xl: '20px' };
  function readView() { try { return { size: 'm', theme: 'sombre', cb: 'non', ...JSON.parse(localStorage.getItem('viewOpts') || '{}') }; } catch (e) { return { size: 'm', theme: 'sombre', cb: 'non' }; } }
  function applyView(v) {
    document.documentElement.style.fontSize = VIEW_SIZES[v.size] || '16px';
    document.documentElement.dataset.theme = v.theme === 'clair' ? 'clair' : 'sombre';
    document.documentElement.dataset.cb = v.cb === 'oui' ? '1' : '0'; // mode daltonien
  }
  function saveView(v) { try { localStorage.setItem('viewOpts', JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } applyView(v); }
  applyView(readView());
  // petites préférences gardées dans le navigateur (onglets, sections repliées, tri…)
  const store = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? def : v; } catch (e) { return def; } };
  const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } };

  let me = null;
  let live = null; // dernier état envoyé par le serveur
  let socket = null;
  let authMode = 'login';

  /* ============================== Authentification ============================== */
  // Héros de démonstration (écran de connexion) : un set complet par classe, raretés variées
  const DEMO_SETS = ['rempart', 'arcaniste', 'faucon', 'maitrebete', 'lamenuit', 'barde'];
  const DEMO_GEAR = DEMO_SETS.map((sid, i) => Object.fromEntries(GD.SLOTS.map((s) => [s, GD.TEMPLATES[`${sid}_${s}`] ? { t: `${sid}_${s}`, r: [3, 2, 1, 5, 2, 4][i] } : null])));
  (function authArt() {
    const cv = $('#authArt');
    const ctx = cv.getContext('2d');
    const specs = ['paladin', 'glace', 'arclong', 'necromancien', 'ombre', 'troubadour'];
    let t = 0;
    (function loop() {
      t += 1 / 60;
      ctx.clearRect(0, 0, cv.width, cv.height);
      specs.forEach((cls, i) => {
        window.Art.drawHero(ctx, 25 + i * 38, 120 + (i % 2) * 14, {
          cls, look: { cape: i * 2, skin: i % 5, hair: i }, gear: DEMO_GEAR[i],
          t: t + i, facing: 0, scale: 1.5
        });
      });
      if (!$('#auth').classList.contains('hidden')) requestAnimationFrame(loop);
    })();
  })();

  $$('[data-auth]').forEach((b) => b.addEventListener('click', () => {
    authMode = b.dataset.auth;
    $$('[data-auth]').forEach((x) => x.classList.toggle('active', x === b));
    $('#authSubmit').textContent = authMode === 'login' ? 'Se connecter' : 'Créer mon héros';
    $('#password').autocomplete = authMode === 'login' ? 'current-password' : 'new-password';
    $('#authError').textContent = '';
  }));

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#authError').textContent = '';
    try {
      const d = await api(authMode === 'login' ? '/api/login' : '/api/register', { body: { pseudo: $('#pseudo').value.trim(), password: $('#password').value } });
      start(d.user);
    } catch (err) { $('#authError').textContent = err.message; }
  });

  $('#logout').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  });

  api('/api/me').then((d) => start(d.user)).catch(() => $('#auth').classList.remove('hidden'));

  /* ============================== Démarrage ============================== */
  // Compte réinitialisé par l'admin : le navigateur oublie ce qu'il retenait de l'ancien compte, pour que le joueur
  // revoie le guide des débuts (déplié), le tutoriel des expéditions et les pastilles « nouveau ». Vrai si c'est le cas.
  function forgetAfterReset(u) {
    const at = (u && u.resetAt) || 0;
    if (!at) return false;
    try {
      const key = `resetSeen:${u.id}`;
      if (Number(localStorage.getItem(key)) >= at) return false;
      for (const k of ['guideOpen', 'miniTutoRt', 'achBannerHidden', 'wrSeen', `achSeen:${u.id}`]) localStorage.removeItem(k);
      localStorage.setItem(key, String(at));
      return true;
    } catch (e) { return false; }
  }

  function start(user) {
    if (forgetAfterReset(user)) guideOpen = true; // guide des débuts déplié
    me = user;
    $('#auth').classList.add('hidden');
    $('#app').classList.remove('hidden');
    if (me.role === 'admin') $('#hdrAdmin').classList.remove('hidden');
    heroCanvas($('#battleArt'), () => (me ? { cls: me.cls, look: me.look, gear: myGear(), cos: myCos(), mounted: isMounted(), dead: live && live.hero && !live.hero.alive, zombie: live && live.hero && live.hero.zombie } : null));
    heroCanvas($('#gearArt'), () => (me ? { cls: me.cls, look: me.look, gear: myGear(), cos: myCos(), mounted: isMounted() } : null));
    heroCanvas($('#equipArt'), () => (me ? { cls: me.cls, look: me.look, gear: myGear(), cos: myCos(), mounted: isMounted() } : null));
    // le chevalier monte à cheval une fois son ultime débloqué
    function isMounted() { return !!(me && GD.CLASSES[me.cls] && GD.CLASSES[me.cls].mount && GD.ultUnlocked(me.skills, me.cls)); }
    connect();
    renderAll();
    renderXp({ level: me.level, xp: me.xp, xpNext: me.xpNext, attrPoints: me.attrPoints });
    // lien direct vers un onglet (raccourcis de l'application installée : /#mini, /#bastion…)
    const want = decodeURIComponent(location.hash.slice(1));
    const wantBtn = /^[a-z]+$/.test(want) && $(`#tabs [data-tab="${want}"]`);
    if (wantBtn) { wantBtn.click(); history.replaceState(null, '', location.pathname + location.search); }
  }

  function setUser(u) { if (forgetAfterReset(u)) { location.reload(); return; } me = u; renderAll(); if (window.BastionGame && window.BastionGame.userChanged) window.BastionGame.userChanged(); }
  // garde-robe : cosmétiques portés, en version compacte pour le dessin (GD.wardrobeCos)
  function myCos() { return GD.wardrobeCos(me && me.wardrobe && me.wardrobe.eq); }
  // accès pour les onglets Expéditions (mini.js) et Garde-robe (wardrobe.js)
  window.PlayerApp = { me: () => me, myGear: () => myGear(), myCos: () => myCos(), setUser: (u) => setUser(u) };
  $('#toWardrobe').addEventListener('click', () => $('#tabs [data-tab="wardrobe"]').click());

  // Équipement porté { slot: {t, r} } à partir de l'inventaire
  function myGear() {
    const out = {};
    for (const s of GD.SLOTS) {
      const it = me.equip && me.equip[s] && me.inventory.find((x) => x.uid === me.equip[s]);
      out[s] = it ? { t: it.t, r: it.r, f: it.f || 0, fs: it.fs || {}, a: it.a || [] } : null;
    }
    return out;
  }

  function connect() {
    socket = io({ transports: ['websocket', 'polling'] });
    socket.on('state', (s) => { live = s; renderLive(); });
    // notifications (achat, don, échange…)
    socket.on('notify', async (text) => {
      toast(text);
      try { setUser((await api('/api/me')).user); } catch (e) { /* */ }
      if (!$('[data-view="market"]').classList.contains('hidden')) loadMarket();
    });
    // fin de partie : récapitulatif des récompenses
    socket.on('runEnd', (r) => {
      const line = (icon, label, v) => el('div', { class: 'reward-line' }, el('span', {}, typeof icon === 'string' ? icon + ' ' : icon, label), el('b', {}, v));
      UI.ask(el('div', {},
        el('p', {}, r.won ? 'Victoire ! Les trois fléaux sont vaincus.' : `La tour est tombée à la manche ${r.wave}.`),
        el('div', { class: 'reward-list' },
          line('⚔️', 'Monstres éliminés', String(r.kills)),
          r.dmg ? line('💥', 'Dégâts infligés', r.dmg.toLocaleString('fr-FR')) : '',
          r.heal ? line('💚', 'PV soignés', r.heal.toLocaleString('fr-FR')) : '',
          r.mvp ? line('🌟', 'Manches en MVP', String(r.mvp)) : '',
          r.harvest ? line('🧺', 'Récolte', GD.RES_IDS.map((k) => `${GD.RESOURCES[k].icon} ${r.harvest[k] || 0}`).join('  ')) : '',
          line('✨', 'Expérience', '+' + r.xp + ' XP'),
          line(hail(), ' Grêlons', '+' + r.gold),
          line('🧊', 'Glaçons', '+' + r.glacons),
          r.levels ? line('⬆️', 'Niveaux gagnés', '+' + r.levels) : '',
          (r.items || []).length ? line('🎁', 'Butin de boss', r.items.map((x) => `${GD.itemName(x, me.cls)} (${rarName(x.r)})`).join(', ')) : '')),
        { title: r.won ? '🏆 Récompenses de la victoire' : '🎁 Récompenses de la partie', ok: 'Super !', noCancel: true });
    });
    socket.on('connect_error', () => {});
    if (window.Conseil) window.Conseil.attach(socket);
  }
  // tchat de l'onglet Bataille : « Agrandir » ouvre l'onglet de la salle du Conseil
  $('#bChatBig').addEventListener('click', () => $('#tabs [data-tab="conseil"]').click());

  /* ============================== Onglets ============================== */
  $$('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => {
    if (window.GameAudio && !b.classList.contains('active')) window.GameAudio.sfx('tab');
    showRub(b.dataset.rub); rememberTab(b);
    $$('#tabs [data-tab]').forEach((x) => x.classList.toggle('active', x === b));
    $$('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== b.dataset.tab));
    if (b.dataset.tab === 'ladder') loadLadder();
    if (b.dataset.tab === 'collection') renderCollection();
    if (b.dataset.tab === 'ach') { markAchSeen(); renderAch(); }
    if (b.dataset.tab === 'market') loadMarket();
    if (b.dataset.tab === 'mini' && window.MiniGames) window.MiniGames.open();
    if (b.dataset.tab === 'daily' && window.DailyTab) window.DailyTab.open();
    if (b.dataset.tab === 'bastion' && window.BastionGame) window.BastionGame.open();
    if ((b.dataset.tab === 'conseil' || b.dataset.tab === 'battle') && window.Conseil) window.Conseil.opened(b.dataset.tab);
  }));

  /* ============================== Navigation : 5 rubriques ============================== */
  // Chaque onglet appartient à une rubrique (data-rub) ; la rubrique rouvre le dernier onglet utilisé
  const lastTab = (() => { try { return JSON.parse(localStorage.getItem('navLastTab') || '{}'); } catch (e) { return {}; } })();
  function showRub(rub) {
    $$('#tabs [data-tab]').forEach((b) => b.classList.toggle('hidden', b.dataset.rub !== rub));
    $$('#rubs [data-rub]').forEach((b) => b.classList.toggle('active', b.dataset.rub === rub));
  }
  function rememberTab(b) {
    lastTab[b.dataset.rub] = b.dataset.tab;
    try { localStorage.setItem('navLastTab', JSON.stringify(lastTab)); } catch (e) { /* stockage indisponible */ }
  }
  $$('#rubs [data-rub]').forEach((r) => r.addEventListener('click', () => {
    const rub = r.dataset.rub, want = lastTab[rub];
    const btn = (want && $(`#tabs [data-tab="${want}"][data-rub="${rub}"]`)) || $(`#tabs [data-rub="${rub}"]`);
    if (btn) btn.click();
    window.scrollTo({ top: 0 });
  }));
  showRub('jouer');
  // pastilles des rubriques : somme des pastilles de leurs onglets (« ! » pour une pastille sans nombre)
  function updateRubBadges() {
    for (const r of $$('#rubs [data-rub]')) {
      let n = 0, mark = false;
      for (const b of $$(`#tabs [data-rub="${r.dataset.rub}"] .badge`)) {
        const t = b.classList.contains('hidden') ? '' : b.textContent.trim();
        if (!t) continue;
        const v = parseInt(t, 10);
        if (v > 0) n += v; else mark = true;
      }
      const bd = r.querySelector('.badge');
      bd.textContent = n ? String(n) : mark ? '!' : '';
      bd.classList.toggle('hidden', !n && !mark);
    }
  }
  new MutationObserver(() => requestAnimationFrame(updateRubBadges)).observe($('#tabs'), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  // raccourcis clavier : 1 à 5 = rubriques (pas en écrivant, ni dans une fenêtre, ni dans les expéditions / le Bastion)
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !me) return;
    const tag = ((e.target && e.target.tagName) || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || (e.target && e.target.isContentEditable)) return;
    if (document.querySelector('.game-dialog-overlay')) return;
    if (!$('[data-view="mini"]').classList.contains('hidden') || !$('[data-view="bastion"]').classList.contains('hidden')) return;
    const i = ['1', '2', '3', '4', '5'].indexOf(e.key);
    if (i >= 0) { e.preventDefault(); $$('#rubs [data-rub]')[i].click(); }
  });

  /* ============================== Carte « Mon héros », guide des débuts, historique ============================== */
  function renderHeroSum() {
    const gear = myGear(), power = Object.values(gear).reduce((s, it) => s + (it ? GD.itemPower(it) : 0), 0);
    const worn = Object.values(gear).filter(Boolean).length;
    $('#heroSum').replaceChildren(
      el('span', { class: 'chip' }, `Niv. ${me.level}`),
      el('span', { class: 'chip', title: 'Puissance de l’équipement porté' }, `⚜ ${power}`),
      el('span', { class: 'chip', title: 'Emplacements d’équipement remplis' }, `🎒 ${worn}/${GD.SLOTS.length}`),
      me.title ? el('span', { class: 'chip gold', title: 'Titre équipé' }, `« ${me.title} »`) : '');
  }
  let guideOpen = store('guideOpen', true);
  function renderGuide() {
    const box = $('#guidePanel'), g = me.guide;
    if (!box || !g || g.claimed) { if (box) box.classList.add('hidden'); return; }
    const done = g.steps.filter((s) => s.done).length, R2 = GD.GUIDE.REWARD;
    box.classList.remove('hidden');
    box.replaceChildren(
      el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '🧭 Guide des débuts'), el('span', { class: 'chip' }, `${done} / ${g.steps.length}`),
        el('span', { class: 'small muted' }, `Récompense : ${R2.gold} Grêlons + ${R2.glacons} glaçon`), el('span', { class: 'spacer' }),
        el('button', { class: 'small', onclick: () => { guideOpen = !guideOpen; keep('guideOpen', guideOpen); renderGuide(); } }, guideOpen ? '▾ Replier' : '▸ Afficher')),
      el('div', { class: 'bar gold', style: 'margin:8px 0' }, el('span', { style: `width:${(100 * done) / g.steps.length}%` })),
      guideOpen ? el('div', { class: 'guide-steps' }, ...GD.GUIDE.STEPS.map((S) => {
        const st = g.steps.find((x) => x.id === S.id) || {};
        return el('div', { class: 'guide-step' + (st.done ? ' done' : '') }, el('span', { class: 'gs-check' }, st.done ? '✅' : '⬜'), el('span', {}, `${S.icon} ${S.label}`),
          st.done ? '' : el('button', { class: 'small', onclick: () => $(`#tabs [data-tab="${S.tab}"]`).click() }, 'Y aller'));
      })) : '',
      g.ready ? el('button', { class: 'primary', style: 'margin-top:10px', onclick: async () => {
        try { setUser((await api('/api/me/guide/claim', { body: {} })).user); toast(`🎁 Guide terminé : +${R2.gold} Grêlons et +${R2.glacons} glaçon !`); if (window.GameAudio) window.GameAudio.sfx('open'); } catch (e) { toast(e.message); }
      } }, `🎁 Récupérer ${R2.gold} Grêlons + ${R2.glacons} glaçon`) : '');
  }
  function renderRunLog() {
    const box = $('#runLog');
    if (!box) return;
    const list = (me.runLog || []).slice().reverse();
    if (!list.length) { box.replaceChildren(el('p', { class: 'small muted' }, 'Aucune partie terminée pour l’instant : rejoins une bataille de défense de tour !')); return; }
    const when = (t) => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    box.replaceChildren(...list.map((r) => el('div', { class: 'run-row' + (r.won ? ' won' : '') },
      el('span', { class: 'rr-res' }, r.won ? '🏆' : '💀'),
      el('div', { class: 'rr-main' },
        el('b', {}, r.won ? 'Victoire' : `Manche ${r.wave}`), el('span', { class: 'tiny muted' }, ` · ${(GD.MODES[r.mode] || {}).name || r.mode} · ${(GD.DIFFICULTIES[r.diff] || {}).name || r.diff}${r.tw && GD.TWISTS[r.tw] ? ` · ${GD.TWISTS[r.tw].icon} ${GD.TWISTS[r.tw].name}` : ''} · ${when(r.t)}`),
        el('div', { class: 'tiny' }, `⚔️ ${r.kills} éliminations · +${r.xp} XP · +${r.gold} Grêlons · +${r.glacons} 🧊${r.levels ? ` · +${r.levels} niveau(x)` : ''}`,
          (r.items || []).length ? ` · 🎁 ${r.items.map((x) => GD.itemName(x, me.cls)).join(', ')}` : '')))));
  }

  /* ============================== En-tête : notifications, affichage ============================== */
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'à l’instant';
    if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
    return `il y a ${Math.floor(s / 86400)} j`;
  };
  function closePops(except) { $$('.hdr-pop').forEach((p) => { if (p !== except) p.classList.add('hidden'); }); const pb = $('#hdrPlan'); if (pb && except !== $('#planPop')) pb.setAttribute('aria-expanded', 'false'); }
  document.addEventListener('click', (e) => { if (!e.target.isConnected) return; /* bouton redessiné pendant le clic */ if (!e.target.closest('.hdr-pop') && !e.target.closest('#hdrBell') && !e.target.closest('#hdrSettings') && !e.target.closest('#hdrPlan')) closePops(); });
  function renderBell() {
    if (!me) return;
    const unread = (me.notifs || []).filter((n) => n.t > (me.notifSeen || 0)).length;
    $('#bellBadge').textContent = unread > 9 ? '9+' : String(unread);
    $('#bellBadge').classList.toggle('hidden', !unread);
    const list = (me.notifs || []).slice().reverse();
    $('#notifPop').replaceChildren(el('div', { class: 'row' }, el('b', {}, '🔔 Notifications'), el('span', { class: 'spacer' }), el('span', { class: 'tiny muted' }, `${list.length} récente${list.length > 1 ? 's' : ''}`)),
      ...(list.length ? list.map((n) => el('div', { class: 'notif' + (n.t > (me.notifSeen || 0) ? ' unread' : '') }, el('div', {}, n.m), el('div', { class: 'tiny muted' }, ago(n.t))))
        : [el('p', { class: 'small muted' }, 'Rien pour l’instant : achats, dons, échanges, butin de fin de partie et succès s’afficheront ici, même s’ils arrivent pendant que tu n’es pas là.')]));
  }
  $('#hdrBell').addEventListener('click', async () => {
    const pop = $('#notifPop');
    closePops(pop);
    pop.classList.toggle('hidden');
    if (!pop.classList.contains('hidden') && (me.notifs || []).some((n) => n.t > (me.notifSeen || 0))) {
      try { const d = await api('/api/me/notifs/seen', { body: {} }); me.notifSeen = d.user.notifSeen; $('#bellBadge').classList.add('hidden'); } catch (e) { /* hors ligne */ }
    }
  });
  // affichage : taille du texte et thème (gardés dans le navigateur, appliqués dès le chargement par applyView)
  const VIEW_OPTS = { size: { s: 'Petit', m: 'Normal', l: 'Grand', xl: 'Très grand' }, theme: { sombre: '🌙 Sombre', clair: '☀️ Clair' }, cb: { non: 'Non', oui: '👁️ Oui' } };
  function renderSettings() {
    const cur = readView();
    const group = (title, key, opts) => el('div', { class: 'set-group' }, el('div', { class: 'small muted' }, title),
      el('div', { class: 'row', style: 'gap:6px' }, ...Object.entries(opts).map(([v, lab]) => el('button', { class: 'small' + (cur[key] === v ? ' primary' : ''), onclick: () => { saveView({ ...readView(), [key]: v }); renderSettings(); if (key === 'cb' && me) renderAll(); } }, lab))));
    $('#settingsPop').replaceChildren(el('b', {}, '⚙️ Affichage'), group('Taille du texte', 'size', VIEW_OPTS.size), group('Thème', 'theme', VIEW_OPTS.theme),
      group('Mode daltonien : rareté aussi indiquée par une forme et une lettre (● C, ▲ P, ◆ R, ■ É, ★ L, ✦ M)', 'cb', VIEW_OPTS.cb),
      appGroup(),
      el('div', { class: 'tiny muted', style: 'margin-top:8px' }, 'Raccourcis : touches 1 à 5 pour les rubriques.'));
  }
  // site installable (public/js/pwa.js) : bouton « Installer », ou la marche à suivre sur iPhone
  function appGroup() {
    const W = window.PWA;
    if (!W) return '';
    let body;
    if (W.standalone()) body = el('div', { class: 'small' }, '✅ Tu joues depuis l’application installée.');
    else if (W.canInstall()) body = el('button', { class: 'small primary', onclick: async () => { if (await W.install()) toast('📲 Application installée !'); renderSettings(); } }, '📲 Installer sur cet appareil');
    else if (W.ios()) body = el('div', { class: 'small' }, 'Sur iPhone / iPad (Safari) : touche ', el('b', {}, 'Partager ⬆️'), ' puis ', el('b', {}, '« Sur l’écran d’accueil »'), '.');
    else body = el('div', { class: 'tiny muted' }, 'Ton navigateur ne propose pas l’installation ici : ouvre le site dans Chrome, Edge ou Safari (menu ⋮ → « Installer l’application » / « Ajouter à l’écran d’accueil »).');
    return el('div', { class: 'set-group' }, el('div', { class: 'small muted' }, 'Application (icône sur l’écran d’accueil, plein écran)'), body);
  }
  if (window.PWA) window.PWA.onChange(() => { if (!$('#settingsPop').classList.contains('hidden')) renderSettings(); });
  $('#hdrSettings').addEventListener('click', () => { const p = $('#settingsPop'); closePops(p); renderSettings(); p.classList.toggle('hidden'); });
  $('#hdrIce').addEventListener('click', () => { $('#tabs [data-tab="equip"]').click(); const g = $('.ice-panel'); if (g) g.scrollIntoView({ behavior: 'smooth' }); });

  function renderAll() {
    const c = GD.CLASSES[me.cls];
    $('#hdrPseudo').replaceChildren(me.pseudo, me.title ? el('span', { class: 'hdr-title' }, ` « ${me.title} »`) : '');
    $('#hdrLevel').textContent = `Niv. ${me.level}`;
    $('#heroCls').textContent = c.name;
    $('#heroCls').style.color = c.color;
    renderBell();
    renderHeroSum();
    renderGuide();
    renderRunLog();
    // pastille des expéditions : œufs prêts à éclore, sinon énergie pleine
    const td = me.todo || {};
    $('#miniBadge').textContent = td.eggsReady ? String(td.eggsReady) : td.energyFull ? '⚡' : '';
    $('#miniBadge').title = td.eggsReady ? 'Œuf(s) prêt(s) à éclore' : td.energyFull ? 'Énergie pleine : lance une expédition !' : '';
    $('#miniBadge').classList.toggle('hidden', !td.eggsReady && !td.energyFull);
    renderClasses();
    renderAttrs();
    renderGear();
    renderEquip();
    renderAtelier();
    renderHouse();
    renderRules();
    renderMarket();
    renderAI();
    renderStats();
    renderAch();
    if (window.WardrobeTab) window.WardrobeTab.render(); // onglet Garde-robe (et sa pastille)
    if (window.DailyTab) window.DailyTab.render(); // onglet Du jour (quêtes, défis) et sa pastille
  }

  /* ============================== Bataille ============================== */
  $('#hdrJoin').addEventListener('click', () => { $('#tabs [data-tab="battle"]').click(); $('#joinBtn').click(); });
  $('#joinBtn').addEventListener('click', () => {
    $('#joinError').textContent = '';
    socket.emit('join', (r) => { if (r && r.error) $('#joinError').textContent = r.error; });
  });

  const PHASES = { lobby: 'En attente du lancement', intermission: 'Entracte', wave: 'Combat en cours', gameover: 'Défaite', victory: 'Victoire !' };

  // Planning (en haut de la page) : bataille en cours, ou prochain lancement automatique (heure de Paris)
  const PARIS_HM = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false });
  function renderPlan(r) {
    const chip = $('#hdrPlan');
    if (!chip || !r) return;
    const D = r.daily && typeof r.daily === 'object' && Array.isArray(r.daily.plan) ? r.daily : null;
    const [h, m] = PARIS_HM.format(new Date()).split(':').map(Number);
    const next = D ? GD.nextPlanSlot(D.plan, h * 60 + m) : null;
    const fmt = (t) => GD.hhmm(t).replace(':', ' h ').replace(' h 00', ' h');
    const kind = next && next.mode === 'classic' ? 'bataille classique (100 manches)' : 'bataille rapide';
    let txt;
    if (r.phase === 'intermission' || r.phase === 'wave') txt = `⚔️ Bataille en cours${r.wave ? ` · manche ${r.wave}` : ''}${r.canJoin ? ' · inscriptions ouvertes' : ''}`;
    else if (!next) txt = '🗓️ Bataille lancée par l’admin';
    else txt = `🗓️ Prochaine ${kind} : ${next.tomorrow ? 'demain' : next.at >= 18 * 60 ? 'ce soir' : 'aujourd’hui'} à ${fmt(next.at)}`;
    if ((r.phase === 'gameover' || r.phase === 'victory') && r.endsIn != null) txt = `🏁 Fin de partie dans ${Math.ceil(r.endsIn / 60)} min · ` + txt.replace('🗓️ ', '');
    chip.textContent = txt;
    const nx = $('#heroNext');
    if (nx) nx.textContent = txt;
    planRun = r;
    renderPlanPop();
  }

  // Fenêtre du planning (clic sur la puce de l'en-tête) : tous les horaires du jour, la prochaine bataille mise en avant
  let planRun = null, planSig = '';
  const fmtHM = (t) => GD.hhmm(t).replace(':', ' h ').replace(' h 00', ' h');
  const fmtWait = (min) => min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}` : `${Math.max(1, min)} min`;
  function renderPlanPop(force) {
    const pop = $('#planPop');
    if (!pop || pop.classList.contains('hidden')) return;
    const r = planRun || {};
    const D = r.daily && typeof r.daily === 'object' && Array.isArray(r.daily.plan) ? r.daily : null;
    const [h, m] = PARIS_HM.format(new Date()).split(':').map(Number);
    const now = h * 60 + m;
    const busy = ['intermission', 'wave'].includes(r.phase);
    // on ne redessine que si quelque chose a changé (les infos de partie arrivent très souvent)
    const sig = JSON.stringify([D, now, busy, r.slot, r.canJoin]);
    if (!force && sig === planSig) return;
    planSig = sig;
    const head = el('div', { class: 'row' }, el('b', {}, '🗓️ Planning des batailles'), el('span', { class: 'spacer' }), el('span', { class: 'tiny muted' }, 'heure de Paris'));
    const slots = D ? GD.planSlots(D.plan) : [];
    if (!slots.length) {
      pop.replaceChildren(head, el('p', { class: 'small muted' }, 'Pas de lancement automatique pour l’instant : les batailles sont lancées par l’admin, surveille le stream.'));
      return;
    }
    const next = GD.nextPlanSlot(D.plan, now), wait = D.wait || {};
    const rows = slots.map((s) => {
      const classic = s.mode === 'classic', M = GD.MODES[s.mode] || {};
      const w = Math.round((classic ? wait.classic : wait.quick) / 60) || (classic ? 10 : 5);
      const live = busy && r.slot === s.at;
      const isNext = !live && next && next.at === s.t;
      const past = !live && !isNext && s.t <= now;
      let tag = null;
      if (live) tag = el('span', { class: 'plan-tag live' }, r.canJoin ? '⚔️ Inscriptions ouvertes' : '⚔️ En cours');
      else if (isNext) tag = el('span', { class: 'plan-tag next' }, `${next.tomorrow ? 'Demain' : 'Prochaine'} · dans ${fmtWait((s.t - now + 1440) % 1440 || 1440)}`);
      else if (past) tag = el('span', { class: 'plan-tag' }, 'Passée');
      return el('div', { class: 'plan-row' + (isNext || live ? ' next' : '') + (past ? ' past' : '') },
        el('span', { class: 'plan-time' }, fmtHM(s.t)),
        el('div', { class: 'plan-info' },
          el('div', { class: 'row plan-head' }, el('b', {}, classic ? `🏰 Classique · ${M.waves || 100} manches` : '⚡ Partie rapide'), tag || ''),
          el('div', { class: 'tiny muted' }, classic
            ? `${w} min d’inscriptions, puis jusqu’à ≈ 1 h 15 de combat · sans recrues`
            : `${w} min d’inscriptions, puis ≈ 20 min de combat · recrues jusqu’à 3 héros`),
          isNext && D.twistNext ? el('div', { class: 'tiny plan-twist' }, '🎲 Avec un modificateur de partie surprise') : ''));
    });
    const go = el('button', { class: 'small primary', type: 'button', onclick: () => { pop.classList.add('hidden'); $('#hdrPlan').setAttribute('aria-expanded', 'false'); $('#tabs [data-tab="battle"]').click(); } }, '⚔️ Aller à la bataille');
    pop.replaceChildren(head, ...rows,
      el('p', { class: 'tiny muted plan-foot' }, 'Inscris-toi pendant les inscriptions depuis l’onglet ⚔️ Bataille, le stream ou !join sur le tchat Twitch. Sans aucun joueur au début de la 1re manche, la partie est annulée.'),
      el('div', { class: 'row' }, el('span', { class: 'spacer' }), go));
  }
  $('#hdrPlan').addEventListener('click', () => {
    const pop = $('#planPop');
    closePops(pop);
    pop.classList.toggle('hidden');
    $('#hdrPlan').setAttribute('aria-expanded', String(!pop.classList.contains('hidden')));
    renderPlanPop(true);
  });
  // l'heure avance même sans nouvelles infos de partie : « dans 2 h 15 », « passée »…
  setInterval(() => renderPlanPop(), 20e3);

  let lastVoteSig = '';
  function renderLive() {
    if (!live || !me) return;
    const r = live.run, h = live.hero;
    renderPlan(r);
    if (live.profile) renderXp(live.profile);
    // infos de partie
    const info = $('#runInfo');
    info.replaceChildren(
      el('div', { class: 'stats3' },
        el('div', { class: 'stat' }, el('b', {}, r.wave || '—'), el('span', { class: 'small muted' }, 'manche')),
        el('div', { class: 'stat' }, el('b', {}, r.heroes), el('span', { class: 'small muted' }, 'héros')),
        el('div', { class: 'stat' }, el('b', {}, GD.RES_IDS.map((k) => `${GD.RESOURCES[k].icon} ${(r.res || {})[k] || 0}`).join('  ')), el('span', { class: 'small muted' }, 'réserve de l’équipe'))
      ),
      el('p', {}, `${PHASES[r.phase] || r.phase}${r.paused ? ' (pause)' : ''}${r.phase === 'intermission' ? ` · prochaine manche dans ${r.timer}s` : ''}${r.phase === 'wave' ? ` · ${r.mobs} ennemis` : ''}`),
      r.phase !== 'lobby' ? el('p', { class: 'small' }, `${r.modeName} · ${(GD.DIFFICULTIES[r.difficulty] || {}).icon || ''} ${r.difficultyName} · manche ${r.wave}/${r.maxWave}`) : '',
      // modificateur de la partie (brouillard, nuit, boss en double…)
      r.phase !== 'lobby' && r.twist && GD.TWISTS[r.twist] ? el('div', { class: 'twist-chip' }, el('b', {}, `${GD.TWISTS[r.twist].icon} Modificateur : ${GD.TWISTS[r.twist].name}`), el('div', { class: 'small' }, GD.TWISTS[r.twist].desc)) : '',
      el('p', { class: 'small muted' }, r.era + (r.phase !== 'lobby' && !r.voting ? ` · prochain vote après la manche ${r.nextVote}` : '')),
      el('label', {}, 'Tour'),
      el('div', { class: 'bar' + (r.tower.hp / r.tower.max < 0.3 ? ' red' : '') }, el('span', { style: `width:${(100 * r.tower.hp) / r.tower.max}%` }), el('div', { class: 'label' }, `${r.tower.hp} / ${r.tower.max}`)),
      r.pact ? el('p', { style: 'color:var(--danger)' }, r.pact === 'active' ? '💀 Pacte de sang actif : récompenses ×2' : '💀 Pacte de sang à la prochaine manche') : '',
      // les 3 dernières améliorations choisies par l'équipe
      (r.history || []).length ? el('div', { class: 'up-history' }, el('label', {}, '🗳️ Dernières améliorations'),
        ...r.history.slice().reverse().filter((x) => GD.UPGRADES[x[0]]).map(([id, lvl, w]) => {
          const u = GD.UPGRADES[id], lv = lvl > 1 && !u.towerSpec && !u.challenge && !u.save && !u.nature && !u.revive ? ` (niv. ${lvl})` : '';
          return el('div', { class: 'small' }, `${u.icon} ${u.name}${lv}`, el('span', { class: 'muted' }, ` · manche ${w}`));
        })) : '',
      // historique des morts de la partie
      (r.deaths || []).length ? el('div', { class: 'up-history deaths' }, el('label', {}, `💀 Tombés au combat (${r.deaths.length})`),
        ...r.deaths.slice().reverse().map((d) => el('div', { class: 'small' }, el('b', { style: `color:${(GD.CLASSES[d.c] || {}).color || 'inherit'}` }, d.n), d.bot ? el('span', { class: 'muted' }, ' (bot)') : '',
          el('span', { class: 'muted' }, ` · manche ${d.w}${d.by ? ` · coup fatal : ${d.by}` : ''}`)))) : ''
    );
    // héros
    $('#notInRun').classList.toggle('hidden', !!h);
    $('#lockBanner').classList.toggle('hidden', !h);
    if (!h) {
      // le bouton n'apparaît que lorsqu'une bataille est lancée et que les inscriptions sont ouvertes
      $('#joinBtn').classList.toggle('hidden', !r.canJoin);
      $('#hdrJoin').classList.toggle('hidden', !r.canJoin);
      const left = r.joinEndsAt ? Math.max(0, Math.ceil((r.joinEndsAt - Date.now()) / 1000)) : null;
      $('#joinMsg').textContent = r.phase === 'lobby' ? '⏳ Aucune bataille en cours : le bouton apparaîtra quand l’admin en lancera une.'
        : r.canJoin ? `Les inscriptions sont ouvertes${left !== null ? ` encore ${left} s` : ''} ! (ou tape !join dans le chat Twitch)`
        : r.phase === 'gameover' || r.phase === 'victory' ? 'La bataille est terminée.' : '🔒 Les inscriptions pour cette bataille sont fermées. Rendez-vous à la prochaine !';
    }
    if (h) $('#hdrJoin').classList.add('hidden');
    $('#inRun').classList.toggle('hidden', !h);
    if (h) {
      $('#hpBar').style.width = `${(100 * h.hp) / h.maxHp}%`;
      $('#hpBar').style.background = h.zombie ? P.fx.poison : '';
      $('#hpLabel').textContent = `${h.hp} / ${h.maxHp}`;
      $('#ultWrap').classList.toggle('hidden', !h.hasUlt);
      $('#ultBar').style.width = `${h.ult * 100}%`;
      $('#ultName').textContent = h.ultName ? `— ${h.ultName}${h.ult >= 1 ? ' (PRÊT)' : ''}` : '';
      const st = [];
      if (!h.alive) st.push('☠️ Mort — seul un vote « Résurrection » de l’équipe peut te relever (tu gagnes quand même les récompenses jusqu’à la fin)');
      if (h.zombie) st.push('🧟 Zombie (perd 1% PV/s)');
      const BN = { fury: '⚔️ Fureur', shield: '🛡️ Bouclier', swift: '💨 Célérité', rapid: '🏹 Rafale', stealth: '👻 Invisible', beast: '🐺 Meute' };
      for (const [k, v] of Object.entries(h.buffs)) if (BN[k]) st.push(`${BN[k]} ${v}s`);
      const SN = { poison: '🟢 Empoisonné', burn: '🔥 Brûlé', slow: '❄️ Ralenti', freeze: '🧊 Gelé' };
      for (const s of h.status) if (SN[s]) st.push(SN[s]);
      if (h.building) st.push(h.building.hp > 0 ? `🏠 ${h.building.name}${h.building.shared > 1 ? ` (partagée à ${h.building.shared})` : ''} : ${h.building.hp}/${h.building.max} PV${h.resting ? ' (repos, soin en cours)' : ''}` : `🔥 ${h.building.name} détruite : plus de soin entre les manches`);
      $('#heroStatus').textContent = st.join(' · ') || `Dégâts ${h.dmg} · Armure ${h.armor}%`;
      renderLiveAI();
      $('#sKills').textContent = h.kills; $('#sXp').textContent = h.xp; $('#sGold').textContent = h.gold + (h.glacons ? ` · ${h.glacons} 🧊` : '');
    }
    // vote d'équipe
    const v = live.vote;
    $('#voteBox').classList.toggle('hidden', !v || !h);
    if (v && h) {
      $('#voteTimer').textContent = v.endsAt ? `${Math.max(0, Math.ceil((v.endsAt - Date.now()) / 1000))} s` : 'jusqu’au début de la manche suivante';
      const sig = JSON.stringify([v.options.map((o) => o.id), v.counts, v.mine, r.res]);
      if (sig !== lastVoteSig) {
        lastVoteSig = sig;
        $('#voteOpts').replaceChildren(...v.options.map((o) => {
          const up = GD.UPGRADES[o.id];
          const paid = o.cost && Object.keys(o.cost).length > 0;
          const afford = o.afford !== false;
          return el('button', { class: 'option' + (o.id === 'pact' ? ' challenge' : '') + (v.mine === o.id ? ' voted' : ''), disabled: !afford, onclick: () => socket.emit('vote', o.id) },
            el('span', { class: 'icon' }, up.icon),
            el('span', { class: 'name' }, `${up.name}${o.level && !up.revive ? ` (niv. ${o.level + 1})` : ''}`),
            el('span', { class: 'desc' }, up.desc),
            el('span', { class: 'desc', style: 'display:block;margin-top:6px;color:var(--gold)' }, `${paid ? GD.costText(o.cost) + ' · ' : ''}${v.counts[o.id] || 0} vote(s)`));
        }));
      }
    }
  }
  setInterval(() => { if (live) renderLive(); }, 1000);

  // Barre d'XP de l'onglet Bataille (mise à jour en direct)
  function renderXp(p) {
    if (me && p.glacons !== undefined && p.glacons !== me.glacons && !opening) {
      if (p.glacons > me.glacons) toast(`🧊 +${p.glacons - me.glacons} glaçon (manche passée) !`);
      me.glacons = p.glacons;
      renderEquip();
    }
    const pct = Math.min(100, (100 * p.xp) / p.xpNext);
    $('#bXpBar').style.width = `${pct}%`;
    $('#bXpLabel').textContent = `${p.xp} / ${p.xpNext} XP`;
    $('#bXpLvl').textContent = `niveau ${p.level}` + (p.attrPoints ? ` · ${p.attrPoints} point(s) de stat à répartir` : '');
    $('#xpBar').style.width = `${pct}%`;
    $('#xpLabel').textContent = `${p.xp} / ${p.xpNext} XP`;
    if (me && p.level !== me.level) {
      me.level = p.level; me.xp = p.xp; me.xpNext = p.xpNext; me.attrPoints = p.attrPoints;
      $('#hdrLevel').textContent = `Niv. ${me.level}`;
      api('/api/me').then((d) => setUser(d.user)).catch(() => {});
      toast(`Niveau ${p.level} ! +${GD.PROGRESSION.POINTS_PER_LEVEL} point de stat et +${GD.PROGRESSION.GLACONS_PER_LEVEL} glaçon 🧊`);
    }
  }

  /* ============================== Classes ============================== */
  function miniHero(cls, size) {
    const cv = el('canvas', { width: size || 56, height: size || 56 });
    heroCanvas(cv, () => ({ cls, look: me.look, gear: myGear() }), { scale: (size || 56) / 52, static: true, y: 0.92 });
    return cv;
  }

  let selSkill = null; // compétence affichée dans le détail de l’arbre
  let selOpen = false; // bulle d'action ouverte à côté de la pastille sélectionnée
  let popTimer = null;
  // ferme la bulle sans reconstruire l'arbre
  function closePop() {
    clearTimeout(popTimer);
    selOpen = false;
    const pop = document.querySelector('#classTree .tpop');
    if (pop) pop.remove();
  }
  // Zoom de l'arbre en étoile : null = ajusté à la largeur
  const TREE_BOARD = 1480;
  let treeZoom = null, keptZoom = null;
  const fitZoom = () => { const w = ($('#classTree .tboard-wrap') || {}).clientWidth || 0; return w ? Math.min(1, (w - 4) / TREE_BOARD) : 0.75; };
  function applyTreeZoom() {
    const wrap = $('#classTree .tboard-wrap');
    if (!wrap) return;
    const z = treeZoom || fitZoom();
    const sizer = wrap.firstChild, board = sizer.firstChild;
    sizer.style.width = `${TREE_BOARD * z}px`; sizer.style.height = `${TREE_BOARD * z}px`;
    board.style.transform = `scale(${z})`;
  }
  // Infobulle de l'arbre (au survol à la souris)
  let tipEl = null;
  function tipped(node, title, text, foot, color, id) {
    node.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || treeDrag.moved || (selOpen && selSkill === id)) return; // la bulle d'action est déjà ouverte
      tipEl ||= document.body.appendChild(el('div', { class: 'ttip hidden' }));
      tipEl.replaceChildren(el('b', { style: `color:${color || 'var(--gold)'}` }, title), el('div', {}, text), foot ? el('div', { class: 'tiny muted', style: 'margin-top:4px' }, foot) : '');
      tipEl.classList.remove('hidden');
      moveTip(e);
    });
    node.addEventListener('pointermove', moveTip);
    node.addEventListener('pointerleave', () => tipEl && tipEl.classList.add('hidden'));
    return node;
  }
  function moveTip(e) {
    if (!tipEl) return;
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    let x = e.clientX + 16, y = e.clientY + 16;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - 16;
    if (y + h > window.innerHeight - 8) y = e.clientY - h - 16;
    tipEl.style.left = `${Math.max(8, x)}px`; tipEl.style.top = `${Math.max(8, y)}px`;
  }
  // Glisser sur l'arbre (clic maintenu) pour le déplacer quand il est zoomé
  const treeDrag = { on: false, moved: false };
  function enableTreeDrag(wrap) {
    wrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      Object.assign(treeDrag, { on: true, moved: false, x: e.clientX, y: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop });
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!treeDrag.on) return;
      const dx = e.clientX - treeDrag.x, dy = e.clientY - treeDrag.y;
      if (!treeDrag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
      if (!treeDrag.moved) { treeDrag.moved = true; wrap.classList.add('dragging'); wrap.setPointerCapture(e.pointerId); if (tipEl) tipEl.classList.add('hidden'); }
      wrap.scrollLeft = treeDrag.sl - dx; wrap.scrollTop = treeDrag.st - dy;
      // la page défile aussi quand l'arbre est déjà au bord (mode « Ajuster »)
      if (!wrap.classList.contains('zoomed')) window.scrollBy(0, -(e.movementY || 0));
    });
    const end = () => { treeDrag.on = false; wrap.classList.remove('dragging'); setTimeout(() => { treeDrag.moved = false; }, 0); };
    wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
    // un glissement ne doit pas sélectionner la pastille sous le curseur
    wrap.addEventListener('click', (e) => { if (treeDrag.moved) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  function setTreeZoom(z) { treeZoom = z === null ? null : Math.max(0.25, Math.min(1.6, z)); renderClasses(); }
  // réajuste l'arbre quand la largeur change (ou quand l'onglet devient visible)
  if (window.ResizeObserver) new ResizeObserver(() => { if (treeZoom === null) applyTreeZoom(); }).observe(document.getElementById('classTree'));
  // Description et passifs d'une classe (infobulles de l'arbre)
  function passiveBlock(cls) {
    const L = GD.passiveLines(cls);
    return L.length ? 'Passif :\n' + L.map((l) => '• ' + l).join('\n') : 'Aucun passif : uniquement ses statistiques et son arme.';
  }
  // combos entre classes possibles (héros proche de la bonne classe ou famille)
  function comboBlock(cls) {
    const L = GD.combosFor(cls);
    return L.length ? '\n\nCombos (avec un héros proche) :\n' + L.map(([id, with_]) => `• ${GD.COMBOS[id].icon} ${GD.COMBOS[id].name} — avec ${GD.CLASSES[with_].name}`).join('\n') : '';
  }
  function classInfo(cls) { return `${GD.CLASSES[cls].desc}\n\n${passiveBlock(cls)}${comboBlock(cls)}`; }
  function renderClasses() {
    const PR = GD.PROGRESSION;
    const cur = GD.CLASSES[me.cls];
    const need = PR.xpForLevel(me.level);
    $('#lvlChip').textContent = `Niveau ${me.level}`;
    $('#xpBar').style.width = `${(100 * me.xp) / need}%`;
    $('#xpLabel').textContent = `${me.xp} / ${need} XP`;
    const tree = $('#classTree');
    const pts = GD.skillPoints(me);
    const sk = me.skills || {};
    $('#skillBadge').textContent = pts.free || '';

    const base = GD.familyOf(me.cls);
    const started = GD.startedBranch(sk);
    const lossNow = Math.floor(pts.spent * PR.SKILL_RESPEC_LOSS);

    // État d'une compétence (mêmes règles que le serveur)
    const stateOf = (n) => {
      const rank = sk[n.id] || 0;
      let reason = '';
      if (n.core) { /* toujours disponible */ }
      else if (n.init) {
        if (cur.tier === 0) { if (me.level < PR.CLASS_LEVEL) reason = `Niveau ${PR.CLASS_LEVEL} requis`; }
        else if (n.base !== base) reason = 'Branche bloquée';
      } else {
        if (cur.tier === 0 || n.base !== base) reason = cur.tier === 0 ? `Entre d’abord dans la branche ${GD.CLASSES[n.base].name}` : 'Branche bloquée';
        else if (started && started !== n.spec) reason = 'Branche bloquée';
        else if (n.step === 1 && (sk[`init_${n.base}`] || 0) < GD.SKILL_MAX_RANK) reason = `${GD.SKILLS[`init_${n.base}`].name} ${GD.SKILL_MAX_RANK}/${GD.SKILL_MAX_RANK} requis`;
        else if (n.ult && me.level < PR.ULT_LEVEL) reason = `Niveau ${PR.ULT_LEVEL} requis`;
      }
      if (!reason && n.requires && (sk[n.requires] || 0) < GD.requiredRank(n.requires)) reason = GD.SKILLS[n.requires].ult ? 'Débloque d’abord l’ultime' : `${GD.requiredRank(n.requires)} points requis dans « ${GD.SKILLS[n.requires].name} »`;
      if (!reason && rank >= n.max) reason = 'Rang maximum';
      if (!reason && pts.free < 1) reason = 'Pas de point libre';
      return { rank, can: !reason, reason };
    };
    const nodeTitle = (n) => (n.ult ? `${GD.CLASSES[n.spec].ultName} (ultime)` : n.name);
    const nodeText = (n) => (n.ult ? GD.CLASSES[n.spec].ultDesc : n.summon ? GD.summonText(n) : `${bonusLine(n.bonus)} par rang${n.post ? ' (améliore l’ultime)' : ''}`);

    // Pastille d'une compétence dans l'arbre (cliquer = voir le détail)
    const dot = (n) => {
      const st = stateOf(n);
      const cls = 'tnode' + (n.ult ? ' tult' : '') + (n.post ? ' tpost' : '') + (n.summon ? ' tsummon' : '') + (n.init ? ' tinit' : '') + (n.core ? ' tcore' : '')
        + (st.rank ? ' owned' : '') + (st.can ? ' can' : '') + (selSkill === n.id ? ' sel' : '');
      const label = n.ult ? '✨' : n.summon ? `${GD.SUMMONS[n.summon].icon}${st.rank ? st.rank : ''}` : `${st.rank}/${n.max}`;
      const bc = n.spec ? GD.CLASSES[n.spec].color : n.init ? GD.CLASSES[n.base].color : GD.CLASSES.habitant.color;
      if (n.ult) {
        const S = GD.CLASSES[n.spec];
        // seul le nom de l'ultime reste affiché ; son effet apparaît au survol
        return tipped(el('button', { class: cls, onclick: () => { selSkill = n.id; selOpen = true; renderClasses(); } },
          el('b', {}, `✨ ${S.ultName}`), el('em', {}, st.rank ? 'Débloqué' : `Niveau ${PR.ULT_LEVEL}`)), `✨ ${S.ultName}`, S.ultDesc, st.rank ? 'Débloqué' : st.reason || `Ultime · niveau ${PR.ULT_LEVEL}`, S.color, n.id);
      }
      return tipped(el('button', { class: cls, style: `--bc:${bc}`, 'data-sk': n.id, onclick: () => { selSkill = n.id; selOpen = true; renderClasses(); } }, label), nodeTitle(n), nodeText(n), `${st.rank}/${n.max}${st.reason && !st.can ? ' · ' + st.reason : ''}`, n.spec ? GD.CLASSES[n.spec].color : n.init ? GD.CLASSES[n.base].color : GD.CLASSES.habitant.color, n.id);
    };

    // Détail de la compétence sélectionnée
    if (!selSkill || !GD.SKILLS[selSkill]) selSkill = 'core_1';
    const sel = GD.SKILLS[selSkill], selSt = stateOf(sel);
    const entering = (sel.init && cur.tier === 0) || (sel.spec && cur.tier === 1);
    const who = sel.spec ? GD.CLASSES[sel.spec] : sel.init ? GD.CLASSES[sel.base] : GD.CLASSES.habitant;
    const actionBtn = () => el('button', { class: 'small' + (selSt.can ? ' primary' : ''), disabled: !selSt.can, onclick: () => learn(sel) }, selSt.can ? (entering ? `Devenir ${GD.CLASSES[sel.spec || sel.base].name} (+1)` : sel.ult ? 'Débloquer (1 pt)' : '+1') : `🔒 ${selSt.reason}`);
    // Indications générales
    $('#evoHint').replaceChildren(
      el('span', {}, 'Classe : ', el('b', { style: `color:${cur.color}` }, cur.name), ' · '),
      el('b', { style: 'color:var(--gold)' }, `${pts.free} point(s) de compétence`), ` à dépenser (1 tous les ${PR.SKILL_EVERY} niveaux · ${pts.spent} attribué(s)${pts.lost ? ` · ${pts.lost} perdu(s) en reconversion, récupérables avec un 📜 Parchemin de mémoire` : ''}).`,
      el('div', { class: 'small muted', style: 'margin-top:4px' }, `Le Paysan est au centre. Une branche par classe (dès le niveau ${PR.CLASS_LEVEL}), puis une sous-branche par spécialisation (ultime au niveau ${PR.ULT_LEVEL}). Dès qu’un point est placé dans une branche, les autres se grisent. Clique sur une pastille pour voir son effet.`),
      Object.keys(sk).length ? el('div', { class: 'row', style: 'margin-top:8px' },
        el('button', { class: 'small danger', onclick: () => respec(lossNow) }, `🔄 Se reconvertir (perte de ${lossNow} point${lossNow > 1 ? 's' : ''})`)) : '');

    // Arbre en étoile : le Paysan au centre, les classes tout autour, les sous-branches qui rayonnent vers l'extérieur
    const BOARD = TREE_BOARD, CX = BOARD / 2, CY = BOARD / 2;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', BOARD); svg.setAttribute('height', BOARD); svg.setAttribute('class', 'tlines');
    const at = (r, deg) => [CX + Math.cos((deg * Math.PI) / 180) * r, CY + Math.sin((deg * Math.PI) / 180) * r];
    const link = (a, b, color, on, dim) => {
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', a[0]); l.setAttribute('y1', a[1]); l.setAttribute('x2', b[0]); l.setAttribute('y2', b[1]);
      l.setAttribute('stroke', on ? color : '#4a3b5e'); l.setAttribute('stroke-width', on ? 5 : 3); l.setAttribute('stroke-linecap', 'round');
      if (dim) l.setAttribute('opacity', '0.35');
      svg.append(l);
    };
    const place = (node, p, extra) => { node.style.left = `${p[0]}px`; node.style.top = `${p[1]}px`; if (extra) node.classList.add(...extra.split(' ').filter(Boolean)); return node; };
    const items = [];
    const pos = {}; // position de chaque pastille (pour la bulle d'action)
    const R_CLASS = 160, R_LABEL = 245, R_NODES = [300, 344, 388, 432, 476], R_ULT = 552, R_POST = [632, 678];
    const P0 = GD.CLASSES.habitant;
    items.push(place(tipped(el('div', { class: 'tcenter' + (cur.tier === 0 ? ' here' : '') },
      miniHero('habitant', 48),
      el('div', { class: 'title', style: `color:${P0.color}` }, P0.name),
      dot(GD.SKILLS.core_1)), P0.name, classInfo('habitant'), null, P0.color), [CX, CY]));
    pos.core_1 = [CX, CY + 42];
    GD.BASE_CLASSES.forEach((b, k) => {
      const B = GD.CLASSES[b];
      const a0 = -90 + k * (360 / GD.BASE_CLASSES.length);
      const rowLocked = cur.tier > 0 && base !== b;
      const initOwned = (sk[`init_${b}`] || 0) > 0;
      link([CX, CY], at(R_CLASS, a0), B.color, initOwned, rowLocked);
      items.push(place(tipped(el('div', { class: 'tcls' + (base === b ? ' here' : ''), style: `--bc:${B.color}` },
        miniHero(b, 40),
        el('div', { class: 'tname', style: `color:${B.color}` }, B.name, base === b ? ' ✓' : '', rowLocked ? ' 🔒' : ''),
        dot(GD.SKILLS[`init_${b}`])), B.name, classInfo(b), null, B.color), at(R_CLASS, a0), rowLocked ? 'tlocked' : ''));
      { const c0 = at(R_CLASS, a0); pos[`init_${b}`] = [c0[0], c0[1] + 34]; }
      GD.specsOf(b).forEach((spec, j) => {
        const S = GD.CLASSES[spec];
        const a = a0 + (j - 1) * 21;
        const laneLocked = rowLocked || (base === b && started && started !== spec);
        const lk = laneLocked ? 'tlocked' : '';
        const ids = [1, 2, 3, 4, 5].map((n) => GD.SKILLS[`${spec}_${n}`]);
        let prev = at(R_CLASS + 34, a0);
        link(prev, at(R_LABEL - 18, a), S.color, (sk[ids[0].id] || 0) > 0, laneLocked);
        items.push(place(tipped(el('div', { class: 'tlbl' + (me.cls === spec ? ' here' : ''), style: `color:${S.color}` }, S.name, me.cls === spec ? ' ✓' : '', laneLocked ? ' 🔒' : ''), S.name, classInfo(spec), null, S.color), at(R_LABEL, a), lk));
        prev = at(R_LABEL + 16, a);
        ids.forEach((n, m) => {
          const p = at(R_NODES[m], a);
          link(prev, p, S.color, (sk[n.id] || 0) > 0, laneLocked);
          items.push(place(dot(n), p, lk));
          pos[n.id] = p;
          prev = p;
        });
        const ult = GD.SKILLS[`${spec}_ult`];
        const pu = at(R_ULT, a);
        link(prev, pu, S.color, (sk[ult.id] || 0) > 0, laneLocked);
        // compétences d'après-ultime, au bout de la sous-branche
        let pp = pu;
        [1, 2].map((k) => GD.SKILLS[`${spec}_u${k}`]).filter(Boolean).forEach((n, m) => {
          const p = at(R_POST[m], a);
          link(pp, p, S.color, (sk[n.id] || 0) > 0, laneLocked);
          items.push(place(dot(n), p, lk));
          pos[n.id] = p; pp = p;
        });
        const card = el('div', { class: 'tultcard', style: `--bc:${S.color}` }, dot(ult));
        items.push(place(card, pu, lk));
        pos[ult.id] = [pu[0] + 40, pu[1]];
      });
    });
    // bulle d'action à côté de la pastille cliquée : nom, rang et bouton pour y dépenser un point
    if (selOpen && pos[selSkill]) {
      const [px, py] = pos[selSkill];
      const pop = el('div', { class: 'tpop' + (px > CX + 250 ? ' left' : ''), style: `left:${px}px;top:${py}px;--bc:${who.color}` },
        el('button', { class: 'tpop-x', title: 'Fermer', onclick: () => closePop() }, '✕'),
        el('div', { class: 'tpop-head' }, el('b', { style: `color:${who.color}` }, nodeTitle(sel)), el('span', { class: 'chip small' }, sel.ult ? (selSt.rank ? 'Débloqué' : 'Ultime') : `${selSt.rank}/${sel.max}`)),
        el('div', { class: 'tiny', style: 'margin:4px 0 6px' }, nodeText(sel)),
        sel.init || sel.step === 1 ? el('div', { class: 'tiny muted', style: 'margin-bottom:6px' }, `Le premier point fait devenir ${who.name} et grise les autres branches.`) : '',
        sel.init || sel.step === 1 ? el('div', { class: 'tiny', style: 'margin-bottom:6px' }, passiveBlock(sel.spec || sel.base)) : '',
        actionBtn());
      items.push(pop);
      // la bulle se referme toute seule quand la souris s'en éloigne (et de sa pastille)
      const keepOpen = () => clearTimeout(popTimer);
      const leave = (e) => { if (e.pointerType === 'mouse') { clearTimeout(popTimer); popTimer = setTimeout(closePop, 450); } };
      pop.addEventListener('pointerenter', keepOpen); pop.addEventListener('pointerleave', leave);
      setTimeout(() => {
        const d = tree.querySelector(`.tboard [data-sk="${selSkill}"]`);
        if (d) { d.addEventListener('pointerenter', keepOpen); d.addEventListener('pointerleave', leave); }
      }, 0);
    }
    const board = el('div', { class: 'tboard', style: `width:${BOARD}px;height:${BOARD}px` }, svg, ...items);
    const sizer = el('div', { class: 'tsizer' }, board);
    const wrap = el('div', { class: 'tboard-wrap' + (treeZoom === null ? '' : ' zoomed') }, sizer);
    const zoomBar = el('div', { class: 'row tzoom' },
      el('span', { class: 'small muted' }, 'Zoom :'),
      el('button', { class: 'small', onclick: () => setTreeZoom((treeZoom || fitZoom()) / 1.25) }, '−'),
      el('button', { class: 'small' + (treeZoom === null ? ' primary' : ''), onclick: () => setTreeZoom(null) }, 'Ajuster'),
      el('button', { class: 'small', onclick: () => setTreeZoom((treeZoom || fitZoom()) * 1.25) }, '+'),
      el('span', { class: 'small muted' }, 'Survole une pastille pour voir son effet, clique dessus pour y placer un point. Maintiens le clic pour déplacer l’arbre.'));
    // garde la position de défilement de l'arbre zoomé quand on sélectionne une pastille
    const old = tree.querySelector('.tboard-wrap');
    const keep = old ? [old.scrollLeft, old.scrollTop] : null;
    // pendant la reconstruction, la page ne doit pas sauter (la pastille cliquée reste sous la souris)
    const pageY = window.scrollY;
    if (tree.offsetHeight) tree.style.minHeight = `${tree.offsetHeight}px`;
    tree.className = 'sktree';
    tree.replaceChildren(zoomBar, wrap);
    enableTreeDrag(wrap);
    if (tipEl) tipEl.classList.add('hidden');
    applyTreeZoom();
    if (keep && treeZoom === keptZoom) { wrap.scrollLeft = keep[0]; wrap.scrollTop = keep[1]; }
    keptZoom = treeZoom;
    tree.style.minHeight = '';
    if (Math.abs(window.scrollY - pageY) > 1) window.scrollTo(0, pageY);
  }

  async function learn(n) {
    $('#clsError').textContent = '';
    const cur = GD.CLASSES[me.cls];
    const PR = GD.PROGRESSION;
    const target = n.init && cur.tier === 0 ? n.base : n.spec && cur.tier === 1 ? n.spec : null;
    if (target) {
      const T = GD.CLASSES[target];
      if (!(await ask(`Placer ce point fait de toi un ${T.name}. Les autres branches seront grisées.\nTu pourras changer plus tard (reconversion), mais tu perdras ${Math.round(PR.SKILL_RESPEC_LOSS * 100)} % des points de compétence attribués et tes améliorations d’habitation seront remises à zéro (${Math.round(GD.HOUSE_RESPEC_REFUND * 100)} % des Grêlons remboursés).`, { title: `Devenir ${T.name} ?`, ok: `Devenir ${T.name}` }))) return;
    } else if (n.ult && !(await ask(`Débloquer l’ultime « ${GD.CLASSES[n.spec].ultName} » ?`, { title: '✨ Ultime' }))) return;
    try {
      setUser((await api('/api/me/skill', { body: { id: n.id } })).user);
      if (target) toast(`Tu es maintenant ${GD.CLASSES[target].name} !`);
    } catch (e) { $('#clsError').textContent = e.message; }
  }

  async function respec(loss) {
    $('#clsError').textContent = '';
    const refund = Math.floor(GD.houseSpent(me) * GD.HOUSE_RESPEC_REFUND);
    const ok = await ask(
      `• Tu perds DÉFINITIVEMENT ${loss} point(s) de compétence (${Math.round(GD.PROGRESSION.SKILL_RESPEC_LOSS * 100)}\u00a0% des points que tu as attribués).\n`
      + '• Ton arbre de compétences est remis à zéro.\n'
      + `• Tes améliorations d’habitation sont remises à zéro (${refund} Grêlons remboursés, ${Math.round(GD.HOUSE_RESPEC_REFUND * 100)}\u00a0%).\n`
      + '• Tu redeviens Paysan, au centre de l’arbre, et tu choisis à nouveau ta branche (tu peux reprendre la même).\n\n'
      + 'Confirmer la reconversion ?', { title: '⚠️ Reconversion', ok: 'Se reconvertir', danger: true });
    if (!ok) return;
    try {
      const d = await api('/api/me/respec', { method: 'POST' });
      setUser(d.user);
      toast(`Reconversion effectuée (−${d.lost} point${d.lost > 1 ? 's' : ''}${d.refund ? `, +${d.refund} Grêlons remboursés` : ''}). Choisis ta nouvelle classe.`);
      // retour à l'écran de choix de classe
      $$('#tabs [data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'hero'));
      $$('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== 'hero'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { $('#clsError').textContent = e.message; }
  }


  /* ============================== Statistiques ============================== */
  function renderAttrs() {
    const pts = me.attrPoints || 0;
    $('#ptsChip').textContent = `${pts} point${pts > 1 ? 's' : ''} disponible${pts > 1 ? 's' : ''}`;
    $('#ptsBadge').textContent = pts;
    $('#ptsBadge').classList.toggle('hidden', !pts);
    $('#attrList').replaceChildren(...GD.ATTR_IDS.map((id) => {
      const a = GD.ATTRIBUTES[id];
      return el('div', { class: 'attr' },
        el('span', { class: 'ico' }, a.icon),
        el('div', { class: 'info' }, el('div', {}, a.name), el('div', { class: 'small muted' }, a.desc)),
        el('span', { class: 'val' }, me.attrs[id] || 0),
        el('button', { class: 'primary', disabled: !pts, title: '+1', onclick: () => spend(id, 1) }, '+1'),
        pts >= 5 ? el('button', { class: 'small', onclick: () => spend(id, 5) }, '+5') : '');
    }));
    const st = GD.computeStats({ cls: me.cls, level: me.level, gear: myGear(), attrs: me.attrs });
    const rows = [
      ['❤️', 'PV max', st.maxHp],
      ['⚔️', 'Dégâts', Math.round(st.dmg * 10) / 10],
      ['🛡️', 'Défense', `${Math.round(st.armor * 100)}%`],
      ['🌀', 'Attaques / s', (1 / st.cd).toFixed(2)],
      ['👟', 'Déplacement', Math.round(st.speed)],
      ['🎯', 'Critique', `${Math.round(st.crit * 100)}%`],
      ['🏹', 'Portée', st.range],
      ['📈', 'Niveau', me.level]
    ];
    $('#derived').replaceChildren(...rows.map(([i, k, v]) => el('div', { class: 'stat' }, el('b', {}, v), el('span', { class: 'small muted' }, `${i} ${k}`))),
      Object.keys(st.mods || {}).length ? el('div', { class: 'mods-list small' }, el('b', {}, '✦ Effets actifs (équipement, compétences) : '),
        Object.entries(st.mods).map(([k, v]) => GD.bonusText(k, v)).join(' · ')) : '');
  }

  async function spend(attr, n) {
    $('#attrError').textContent = '';
    try { setUser((await api('/api/me/attrs', { body: { attr, n } })).user); }
    catch (e) { $('#attrError').textContent = e.message; }
  }
  $('#attrReset').addEventListener('click', async () => {
    if (!(await ask('Tous tes points de stat te seront rendus, à répartir à nouveau.', { title: 'Récupérer tes points de stat ?' }))) return;
    try { setUser((await api('/api/me/attrs/reset', { method: 'POST' })).user); } catch (e) { toast(e.message); }
  });

  /* ============================== Apparence & armurerie ============================== */
  function swatches(box, colors, key) {
    box.replaceChildren(...colors.map((c, i) => el('button', {
      class: 'swatch' + (me.look[key] === i ? ' sel' : ''), style: `background:${c}`, title: c, 'aria-label': `${key} ${i + 1}`,
      onclick: () => saveLook({ [key]: i })
    })));
  }

  async function saveLook(patch) {
    me.look = { ...me.look, ...patch };
    renderGear();
    try { setUser((await api('/api/me/look', { method: 'PUT', body: me.look })).user); } catch (e) { toast(e.message); }
  }
  // Une vignette (portrait du héros) par option de visage
  function faceOptions(box, key) {
    const names = GD.LOOK_OPTIONS[key];
    box.replaceChildren(...names.map((name, i) => {
      const cv = el('canvas', { width: 68, height: 68 });
      const look = { ...me.look, [key]: i };
      if (key !== 'eyes') look.eyes = me.look.eyes;
      window.Art.heroPortrait(cv.getContext('2d'), 68, 68, { cls: me.cls, look, gear: key === 'hairStyle' ? {} : myGear() });
      return el('button', { class: 'face-opt' + (me.look[key] === i ? ' sel' : ''), title: name, onclick: () => saveLook({ [key]: i }) }, cv, el('span', {}, name));
    }));
  }
  function renderGear() {
    swatches($('#swCape'), P.capes, 'cape');
    swatches($('#swSkin'), P.skin, 'skin');
    swatches($('#swHair'), P.hair, 'hair');
    faceOptions($('#optHair'), 'hairStyle');
    faceOptions($('#optEyes'), 'eyes');
    faceOptions($('#optNose'), 'nose');
    faceOptions($('#optMouth'), 'mouth');
  }

  /* ============================== Équipement & glaçons ============================== */
  const SLOT_ICONS = { head: '⛑️', body: '🦺', legs: '👖', feet: '👢', weapon: '🗡️', jewel: '💍' };
  let invFilter = 'all', invSet = 'all'; // filtre par emplacement, puis par set / favoris
  const R = (i) => GD.RARITIES[i] || GD.RARITIES[0];
  // La rareté secrète reste « ??? » tant que le joueur ne l'a pas trouvée
  const rarHidden = (r) => !!(GD.RARITIES[r] && GD.RARITIES[r].hidden && !me.mysticFound);
  const rarName = (r) => (rarHidden(r) ? '???' : UI.rarText(r, R(r).name));
  // repère de la rareté (mode daltonien) : posé sur chaque objet (attribut data-rk), affiché par le CSS seulement si le mode est actif
  const rarMark = (r) => (rarHidden(r) ? '?' : GD.rarMark(r));
  const rarColor = (r) => (GD.RARITIES[r] && GD.RARITIES[r].hidden && !me.mysticFound ? '#a596b8' : R(r).color);
  const LOCK_LABEL = { 'vente': '🏪 En vente', 'échange': '🔄 Proposé en échange' };
  // effet secondaire sans effet pour la classe du joueur (PV des invocations sans invocation, charge de l'ultime sans ultime) : grisé
  const OFF_TXT = 'sans effet pour ta classe';
  const affOff = (k) => !!me && GD.affixUseless(k, me.cls);
  const affText = (k, v) => GD.bonusText(k, v) + (affOff(k) ? ` (${OFF_TXT})` : '');
  const affLine = (k, v) => affOff(k)
    ? el('div', { class: 'aff-off', title: `Cet effet ne sert à rien pour ta classe actuelle (${(GD.CLASSES[me.cls] || { name: '?' }).name}) : tu peux le changer dans la forge (🔄).` }, '✦ ', GD.bonusText(k, v), el('span', { class: 'aff-off-tag' }, ` · ${OFF_TXT}`))
    : el('div', {}, '✦ ', GD.bonusText(k, v));

  // Carte d'objet réutilisable (inventaire, place marchande)
  function itemCard(it, opts = {}) {
    const t = GD.TEMPLATES[it.t], usable = GD.canUse(it.t, me.cls);
    const aff = GD.itemAffixes(it);
    const cv = itemCanvas(it);
    cv.title = itemTip(it, false);
    return el('div', { class: 'inv-item' + (usable || t.consumable || opts.noLock ? '' : ' locked') + (opts.worn ? ' worn' : ''), style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r) },
      cv,
      el('div', { class: 'meta' },
        el('span', { class: 'rtag' }, rarName(it.r)), it.fav ? el('span', { class: 'fav-tag', title: 'Favori : protégé du recyclage et de la fusion' }, ' ⭐') : '',
        t.consumable ? '' : el('span', { class: 'power-tag', title: 'Puissance de l’objet (statistiques et effets secondaires)' }, ` ⚜ ${GD.itemPower(it)}`),
        el('b', {}, GD.itemName(it, me.cls), it.f ? el('span', { class: 'forge-tag' }, ` +${it.f}`) : ''),
        t.jewel ? el('span', { class: 'muted' }, t.setJewel ? 'Bijou de set : effets secondaires seulement, compte pour le set' : 'Bijou : seulement des effets secondaires') : el('span', { class: 'muted' }, statsText(it)),
        aff.length ? el('div', { class: 'affix-lines' }, ...aff.map(([k, v]) => affLine(k, v))) : '',
        t.consumable ? el('div', { class: 'muted' }, 'Objet à usage unique')
          : t.jewel && !t.setJewel ? '' : el('div', { class: 'muted' }, `${t.boss ? '🎁 Set de boss ' : 'Set '}${GD.SETS[t.set].name}${t.families ? ' (' + t.families.map((f) => GD.CLASSES[f].name).join(', ') + ')' : ' (toutes classes)'}${usable ? '' : ' · pas pour ta classe'}`),
        ...(opts.lines || []).map((l) => el('div', { class: 'small' }, l)),
        opts.compare && !opts.worn ? diffEl(it) : ''),
      opts.buttons ? el('div', { class: 'btns' }, ...opts.buttons) : '');
  }
  const hail = () => el('span', { class: 'hail', 'aria-hidden': 'true' });
  const fmtPct = (x) => `${Math.round(x * 1000) / 10}%`;

  function wornUids() { return new Set(Object.values(me.equip || {})); }

  // Aperçu du héros portant un objet donné
  function itemCanvas(item, w, h, scale) {
    const cv = el('canvas', { width: w || 48, height: h || 56 });
    const tpl = GD.TEMPLATES[item.t];
    if (tpl.consumable || tpl.jewel) {
      const W = w || 48, H = h || 56, dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
      const c = cv.getContext('2d');
      c.scale(dpr, dpr);
      c.font = `${Math.round(Math.min(W, H) * 0.7)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(tpl.icon || '✨', W / 2, H / 2 + 2);
      return cv;
    }
    const slot = tpl.slot;
    const gear = { ...myGear(), [slot]: { t: item.t, r: item.r, f: item.f || 0, fs: item.fs || {}, a: item.a || [] } };
    heroCanvas(cv, () => ({ cls: me.cls, look: me.look, gear, moving: false }), { scale: scale || 0.95, static: true, y: 0.93 });
    return cv;
  }

  function statsText(item) {
    if (GD.TEMPLATES[item.t].consumable) return GD.TEMPLATES[item.t].desc;
    const st = GD.itemStats(item);
    return Object.entries(st).map(([k, v]) => `+${Math.round(v * 100)}% ${GD.STAT_NAMES[k]}`).join(' · ');
  }
  function bonusLine(b) { return Object.entries(b).map(([k, v]) => GD.bonusText(k, v)).join(', '); }

  // Comparaison : ce que change le fait d'équiper cet objet (à la place de la pièce portée au même emplacement),
  // bonus de set compris. null si l'objet n'est pas équipable ; { free } si l'emplacement est vide.
  function gearDiff(it) {
    const t = GD.TEMPLATES[it.t];
    if (!t || t.consumable || !GD.canUse(it.t, me.cls)) return null;
    const cur = myGear(), next = { ...cur, [t.slot]: { t: it.t, r: it.r, f: it.f || 0, fs: it.fs || {}, a: it.a || [] } };
    const base = { cls: me.cls, level: me.level, attrs: me.attrs, skills: me.skills };
    const a = GD.computeStats({ ...base, gear: cur }), b = GD.computeStats({ ...base, gear: next });
    const fr = (v, d) => `${v > 0 ? '+' : '−'}${String(Math.round(Math.abs(v) * d) / d).replace('.', ',')}`; // +1,5 / −3
    const pct = (v) => `${fr(v, 10)} %`, num = (v, d) => fr(v, d || 1);
    const rows = [
      ['❤️ PV', b.maxHp - a.maxHp, (v) => num(v)],
      ['⚔️ dégâts', b.dmg - a.dmg, (v) => num(v, 10)],
      ['🛡️ défense', (b.armor - a.armor) * 100, pct],
      ['💥 critique', (b.crit - a.crit) * 100, pct],
      ['⚡ vit. d’attaque', (a.cd / b.cd - 1) * 100, pct],
      ['👟 vitesse', b.speed - a.speed, (v) => num(v)],
      ['✨ ultime', (b.ultRate / a.ultRate - 1) * 100, pct],
      ['🏹 portée', b.range - a.range, (v) => num(v)]
    ].filter(([, v]) => Math.abs(v) >= 0.05).map(([label, v, f]) => ({ label, v, txt: `${f(v)} ${label}` }));
    // effets spéciaux (vol de vie, dégâts aux boss… et effets des sets à 6 pièces) gagnés ou perdus
    const am = a.mods || {}, bm = b.mods || {};
    for (const k of new Set([...Object.keys(am), ...Object.keys(bm)])) {
      if (k === 'range') continue;
      const v = (bm[k] || 0) - (am[k] || 0);
      if (Math.abs(v) < 1e-4) continue;
      const txt = GD.bonusText(k, Math.abs(v));
      const off = v > 0 && affOff(k); // effet gagné qui ne sert à rien à la classe : grisé
      rows.push({ v, off, txt: (/^\+/.test(txt) ? (v > 0 ? txt : txt.replace(/^\+/, '−')) : `${v > 0 ? '✦ gagne : ' : '✖ perd : '}${txt}`) + (off ? ` (${OFF_TXT})` : '') });
    }
    return { free: !cur[t.slot], rows };
  }
  function diffEl(it) {
    const d = gearDiff(it);
    if (!d) return '';
    return el('div', { class: 'gear-diff' },
      d.free ? el('span', { class: 'gd-free', title: 'Emplacement libre : s’équipe sans rien remplacer' }, '🆕 Libre') : '',
      d.rows.length ? d.rows.map((r) => el('span', { class: r.off ? 'off' : r.v > 0 ? 'up' : 'down' }, r.txt))
        : el('span', { class: 'muted' }, '= aucun changement de stats'));
  }

  function renderGold() {
    $('#hdrGold').replaceChildren(hail(), `${me.gold} Grêlons`);
    $('#hdrShards').textContent = `✨ ${me.shards || 0}`;
    $('#hdrIce').textContent = `🧊 ${me.glacons || 0}`;
    $('#hdrIce').classList.toggle('glow', (me.glacons || 0) > 0);
    $('#eqGold').replaceChildren(hail(), `${me.gold} Grêlons`);
  }

  function renderEquip() {
    renderGold();
    const n = me.glacons || 0;
    $('#iceCount').textContent = n;
    $('#iceBadge').textContent = n;
    $('#iceBadge').classList.toggle('hidden', !n);
    $('#openIce').disabled = !n;
    // ouverture sans animation : débloquée après GLACONS.FAST_OPEN_AFTER glaçons ouverts
    const need = GD.GLACONS.FAST_OPEN_AFTER, done = me.glaconsOpened || 0;
    $('#openIceFast').disabled = !n || done < need;
    $('#openIceFast').title = done < need ? `Disponible après ${need} glaçons ouverts (${done}/${need})` : 'Ouvre le glaçon sans l’animation';
    $('#openIceFast').replaceChildren(done < need ? `🔒 Sans animation (${done}/${need})` : '⏭️ Ouvrir sans animation');
    const P1 = GD.GLACONS.PRICE;
    $('#buyIce1').replaceChildren('Acheter 1 · ', hail(), String(P1));
    $('#buyIce5').replaceChildren('Acheter 5 · ', hail(), String(P1 * 5));
    $('#buyIce1').disabled = me.gold < P1;
    $('#buyIce5').disabled = me.gold < P1 * 5;
    $('#eqShards').textContent = `✨ ${me.shards || 0} éclats`;

    // objets portés
    const gear = myGear();
    $('#slots').replaceChildren(...GD.SLOTS.map((s) => {
      const it = gear[s];
      if (!it) return el('div', { class: 'slot empty', title: 'Voir les objets pour cet emplacement', onclick: () => showSlot(s) }, el('span', { class: 'ic' }, SLOT_ICONS[s]), GD.SLOT_NAMES[s], el('div', { class: 'muted' }, 'vide'));
      return el('div', { class: 'slot', style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r), title: `${itemTip(it, false)}\n(cliquer : voir les objets de cet emplacement)`, onclick: () => showSlot(s) },
        el('span', { class: 'ic' }, itemIcon(it)), el('div', { class: 'rtag' }, rarName(it.r)), GD.itemName(it, me.cls), it.f ? el('span', { class: 'forge-tag' }, ` +${it.f}`) : '');
    }));
    // statistiques de chaque objet porté (et total)
    const wornList = GD.SLOTS.filter((s) => gear[s]);
    const tot = {}, totAff = {};
    for (const s of wornList) {
      for (const [k, v] of Object.entries(GD.itemStats(gear[s]))) tot[k] = (tot[k] || 0) + v;
      for (const [k, v] of GD.itemAffixes(gear[s])) totAff[k] = (totAff[k] || 0) + v;
    }
    $('#wornDetail').replaceChildren(wornList.length ? el('details', { class: 'worn-detail', open: wornOpen, ontoggle: (e) => { wornOpen = e.target.open; } },
      el('summary', {}, '📋 Statistiques des objets portés'),
      ...wornList.map((s) => {
        const it = gear[s], t = GD.TEMPLATES[it.t], aff = GD.itemAffixes(it);
        return el('div', { class: 'worn-row', style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r) },
          el('span', { class: 'ic' }, itemIcon(it)),
          el('div', { class: 'wr-body' },
            el('div', {}, el('b', {}, GD.itemName(it, me.cls)), it.f ? el('span', { class: 'forge-tag' }, ` +${it.f}`) : '', ' ', el('span', { class: 'tiny', style: `color:${rarColor(it.r)}` }, rarName(it.r)), el('span', { class: 'power-tag' }, ` ⚜ ${GD.itemPower(it)}`)),
            t.jewel ? el('div', { class: 'small muted' }, t.setJewel ? `Bijou du set ${GD.SETS[t.set].name}` : 'Bijou') : el('div', { class: 'small muted' }, statsText(it)),
            aff.length ? el('div', { class: 'affix-lines' }, aff.map(([k, v]) => '✦ ' + affText(k, v)).join(' · ')) : ''),
          el('div', { class: 'wr-btns' }, el('button', { class: 'small', title: 'Forger cet objet (Atelier)', onclick: () => goAtelier(me.equip[s]) }, '🔨'),
            el('button', { class: 'small', title: 'Retirer cet objet', onclick: () => equip(null, s) }, '✖')));
      }),
      el('div', { class: 'worn-total small' }, el('b', {}, 'Total des objets (hors bonus de set) : '),
        [...Object.entries(tot).map(([k, v]) => `+${Math.round(v * 100)} % ${GD.STAT_NAMES[k]}`), ...Object.entries(totAff).map(([k, v]) => GD.bonusText(k, v))].join(' · ') || '—'))
      : '');
    // puissance de l'équipement porté (⚜)
    const power = Object.values(gear).reduce((s, it) => s + (it ? GD.itemPower(it) : 0), 0);
    $('#gearPower').replaceChildren(el('b', {}, `⚜ Puissance de l’équipement : ${power}`), el('span', { class: 'muted' }, ' (statistiques et effets secondaires des objets portés)'));
    renderOutfits();
    // bonus de set
    const sb = GD.setBonuses(gear);
    const sets = Object.entries(sb.count);
    $('#setInfo').replaceChildren(...(sets.filter(([sid]) => Object.keys(GD.SETS[sid].bonus).length).length ? sets.filter(([sid]) => Object.keys(GD.SETS[sid].bonus).length).map(([sid, cnt]) => {
      const set = GD.SETS[sid];
      const total = GD.setSize(sid);
      return el('div', { style: 'margin-bottom:6px' }, el('b', { style: `color:${set.main === '#2b2433' ? 'var(--text)' : set.main}` }, `Set ${set.name} (${cnt}/${total})`),
        ...Object.entries(set.bonus).map(([need, b]) => el('div', { class: cnt >= need ? '' : 'muted' }, `${cnt >= need ? '✅' : '▫️'} ${need} pièces : ${bonusLine(b)}`)));
    }) : [el('span', { class: 'muted' }, 'Porte plusieurs pièces d’un même set pour obtenir des bonus.')]));

    // inventaire
    const setName = (it) => (GD.SETS[GD.TEMPLATES[it.t].set] || {}).name || '';
    const SORTS = {
      rarete: (a, b) => b.r - a.r || GD.itemPower(b) - GD.itemPower(a),
      puissance: (a, b) => GD.itemPower(b) - GD.itemPower(a) || b.r - a.r,
      recent: (a, b) => (b.at || 0) - (a.at || 0),
      set: (a, b) => setName(a).localeCompare(setName(b)) || GD.SLOTS.indexOf(GD.TEMPLATES[a.t].slot) - GD.SLOTS.indexOf(GD.TEMPLATES[b.t].slot),
      nom: (a, b) => GD.itemName(a, me.cls).localeCompare(GD.itemName(b, me.cls))
    };
    const inv = me.inventory.slice().sort(SORTS[invSort] || SORTS.rarete);
    $('#invCount').textContent = `${inv.length} objet(s)`;
    $('#invSort').value = invSort;
    $('#invViewCards').classList.toggle('primary', invView !== 'list');
    $('#invViewList').classList.toggle('primary', invView === 'list');
    renderEqNav();
    $('#invTools').replaceChildren(
      el('button', { class: 'small primary', onclick: () => goAtelier(), title: 'Fusion et forge des objets' }, '⚒️ Atelier : fusion et forge'),
      el('button', { class: 'small', onclick: recycleBulk, title: 'Recycle tous les objets communs et peu communs qui ne sont ni portés, ni favoris ⭐, ni en vente, ni dans une tenue' }, '♻️ Recycler communs et peu communs'),
      el('button', { class: 'small', onclick: openTrash, disabled: !(me.trash || []).length, title: `Objets recyclés depuis moins de ${GD.TRASH.MINUTES} minutes : restaurables` }, `🗑️ Corbeille (${(me.trash || []).length})`),
      el('span', { class: 'tiny muted' }, `⭐ favori : protégé du recyclage et de la fusion · 🔨 forge : +${Math.round(GD.FORGE.LINE * 100)} % sur une ligne au choix par niveau, dans l’Atelier`));
    $('#invTabs').replaceChildren(...['all', 'libre', 'mieux', ...GD.SLOTS, 'consumable'].map((s) => el('button', { class: 'small' + (s === invFilter ? ' active' : ''), onclick: () => { invFilter = s; renderEquip(); } },
      s === 'all' ? 'Tout' : s === 'libre' ? '🆕 Sans remplacer' : s === 'mieux' ? '⬆️ Améliorations' : s === 'consumable' ? '📜 Parchemins' : `${SLOT_ICONS[s]} ${GD.SLOT_NAMES[s]}`)));
    const worn = wornUids();
    // ligne de filtres par set (sets présents dans l'inventaire) et favoris
    const setCount = {};
    for (const it of inv) { const sid = GD.TEMPLATES[it.t].set; if (sid) setCount[sid] = (setCount[sid] || 0) + 1; }
    const favN = inv.filter((it) => it.fav).length;
    if (invSet !== 'all' && invSet !== 'fav' && !setCount[invSet]) invSet = 'all';
    $('#invSets').replaceChildren(
      el('button', { class: 'small' + (invSet === 'all' ? ' active' : ''), onclick: () => { invSet = 'all'; renderEquip(); } }, 'Tous les sets'),
      el('button', { class: 'small' + (invSet === 'fav' ? ' active' : ''), onclick: () => { invSet = 'fav'; renderEquip(); } }, `⭐ Favoris (${favN})`),
      ...Object.keys(GD.SETS).filter((sid) => setCount[sid]).map((sid) => el('button', { class: 'small' + (invSet === sid ? ' active' : ''), onclick: () => { invSet = sid; renderEquip(); } },
        el('span', { class: 'set-dot', style: `background:${GD.SETS[sid].main};border-color:${GD.SETS[sid].trim || GD.SETS[sid].main}` }), `${GD.SETS[sid].name} (${setCount[sid]})`)));
    const q = invQuery.trim().toLowerCase();
    const keepSet = (it) => (invSet === 'all' || (invSet === 'fav' ? !!it.fav : GD.TEMPLATES[it.t].set === invSet))
      && (!q || [GD.itemName(it, me.cls), setName(it), rarName(it.r), ...GD.itemAffixes(it).map(([k]) => GD.AFFIXES[k].name)].join(' ').toLowerCase().includes(q));
    // « Sans remplacer » : équipables sur un emplacement vide ; « Améliorations » : plus de gains que de pertes
    const keep = (it) => {
      if (!keepSet(it)) return false;
      if (invFilter === 'all') return true;
      if (invFilter === 'libre' || invFilter === 'mieux') {
        if (worn.has(it.uid) || (me.locked || {})[it.uid]) return false;
        const d = gearDiff(it);
        if (!d) return false;
        return invFilter === 'libre' ? d.free : d.rows.some((r) => r.v > 0) && !d.rows.some((r) => r.v < 0);
      }
      return GD.TEMPLATES[it.t].slot === invFilter;
    };
    const list = inv.filter(keep);
    $('#invList').classList.toggle('compact', invView === 'list');
    $('#invList').replaceChildren(...(list.length ? list.map((it) => {
      const t = GD.TEMPLATES[it.t], usable = GD.canUse(it.t, me.cls), isWorn = worn.has(it.uid);
      const lock = (me.locked || {})[it.uid];
      const val = GD.recycleValue(it.r);
      return (invView === 'list' ? itemRow : itemCard)(it, {
        worn: isWorn, compare: !lock,
        lines: lock ? [LOCK_LABEL[lock]] : [],
        buttons: lock ? [el('button', { class: 'small', onclick: () => goMarket() }, 'Voir')] : [
          t.consumable ? el('button', { class: 'small primary', disabled: !me.skillLost, title: me.skillLost ? '' : 'Aucun point de compétence perdu', onclick: () => useItem(it) }, 'Utiliser')
            : isWorn ? el('button', { class: 'small', onclick: () => equip(null, t.slot) }, 'Retirer')
              : el('button', { class: 'small primary', disabled: !usable, onclick: () => equip(it.uid) }, 'Équiper'),
          t.consumable ? '' : el('button', { class: 'small' + (it.fav ? ' primary' : ''), title: it.fav ? 'Retirer des favoris' : 'Ajouter aux favoris (protégé du recyclage et de la fusion)', onclick: () => toggleFav(it) }, it.fav ? '⭐' : '☆'),
          t.consumable ? '' : el('button', { class: 'small', title: (it.f || 0) >= GD.FORGE.MAX ? 'Niveau maximal (Atelier)' : `Forger +${(it.f || 0) + 1} (Atelier)`, onclick: () => goAtelier(it.uid) }, `🔨${it.f ? ' +' + it.f : ''}`),
          isWorn || it.fav ? '' : el('button', { class: 'small', title: `Recycler contre ${val} Grêlons et ${GD.recycleShards(it)} éclats de glace`, onclick: () => recycle(it) }, '♻️ ', hail(), String(val)),
          isWorn ? '' : el('button', { class: 'small', onclick: () => goMarket(it.uid) }, '🏪')]
      });
    }) : [el('p', { class: 'muted' }, q ? `Aucun objet ne correspond à « ${invQuery.trim()} ».` : invFilter === 'libre' ? 'Aucun objet à mettre sur un emplacement vide.' : invFilter === 'mieux' ? 'Aucun objet meilleur que ceux que tu portes.' : 'Aucun objet. Fais fondre un glaçon pour en obtenir !')]));
  }

  /* ---------- Onglet Équipement : raccourcis, sections repliables, inventaire ---------- */
  let invSort = store('invSort', 'rarete'), invView = store('invView', 'cards'), invQuery = '';
  const eqCollapsed = store('eqCollapsed', {});
  const EQ_SECS = [['glacons', '🧊 Glaçons'], ['porte', '🛡️ Porté'], ['inventaire', '🎒 Inventaire'], ['atelier', '⚒️ Atelier']];
  function setCollapsed(k, v) {
    eqCollapsed[k] = v; keep('eqCollapsed', eqCollapsed);
    applyCollapse();
  }
  function applyCollapse() {
    for (const [k] of EQ_SECS) {
      const sec = $(`[data-sec="${k}"]`);
      if (!sec) continue;
      sec.classList.toggle('sec-collapsed', !!eqCollapsed[k]);
      const head = sec.querySelector('.sec-head');
      if (!head) continue;
      let t = head.querySelector('.sec-toggle');
      if (!t) { t = el('button', { class: 'small sec-toggle', onclick: () => setCollapsed(k, !eqCollapsed[k]) }); head.append(t); }
      t.textContent = eqCollapsed[k] ? '▸ Afficher' : '▾ Replier';
      t.title = eqCollapsed[k] ? 'Afficher cette partie' : 'Replier cette partie';
    }
  }
  function goSec(k) {
    if (eqCollapsed[k]) setCollapsed(k, false);
    const sec = $(`[data-sec="${k}"]`);
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function renderEqNav() {
    const worn = Object.values(me.equip || {}).filter(Boolean).length;
    const counts = { glacons: me.glacons || 0, porte: `${worn}/${GD.SLOTS.length}`, atelier: '', inventaire: me.inventory.length };
    $('#eqNav').replaceChildren(...EQ_SECS.map(([k, label]) => el('button', { class: 'small', onclick: () => goSec(k) }, label, counts[k] !== '' ? el('span', { class: 'tiny muted' }, ` ${counts[k]}`) : '')),
      (me.trash || []).length ? el('button', { class: 'small', onclick: openTrash, title: 'Objets recyclés restaurables' }, `🗑️ ${(me.trash || []).length}`) : '');
    applyCollapse();
  }
  // emplacement cliqué : l'inventaire montre les objets de cet emplacement
  function showSlot(s) {
    invFilter = s; invSet = 'all'; invQuery = ''; $('#invSearch').value = '';
    renderEquip();
    goSec('inventaire');
  }
  $('#invSearch').addEventListener('input', (e) => { invQuery = e.target.value; renderEquip(); });
  $('#invSort').addEventListener('change', (e) => { invSort = e.target.value; keep('invSort', invSort); renderEquip(); });
  $('#invViewCards').addEventListener('click', () => { invView = 'cards'; keep('invView', invView); renderEquip(); });
  $('#invViewList').addEventListener('click', () => { invView = 'list'; keep('invView', invView); renderEquip(); });
  // ligne compacte (vue « Liste ») : mêmes boutons qu'une carte, détails dans l'infobulle
  function itemRow(it, opts = {}) {
    const t = GD.TEMPLATES[it.t], aff = GD.itemAffixes(it);
    const d = opts.compare && !opts.worn ? gearDiff(it) : null;
    const gain = d && d.rows.filter((r) => r.v > 0).length, loss = d && d.rows.filter((r) => r.v < 0).length;
    return el('div', { class: 'inv-row' + (opts.worn ? ' worn' : '') + (GD.canUse(it.t, me.cls) || t.consumable ? '' : ' locked'), style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r), title: itemTip(it) },
      el('span', { class: 'ic' }, itemIcon(it)),
      el('div', { class: 'ir-main' },
        el('div', {}, el('b', {}, GD.itemName(it, me.cls)), it.f ? el('span', { class: 'forge-tag' }, ` +${it.f}`) : '', it.fav ? ' ⭐' : '', ' ',
          el('span', { class: 'tiny', style: `color:${rarColor(it.r)}` }, rarName(it.r)), t.consumable ? '' : el('span', { class: 'power-tag' }, ` ⚜ ${GD.itemPower(it)}`),
          opts.worn ? el('span', { class: 'tiny muted' }, ' · porté') : '', d && d.free ? el('span', { class: 'gd-free' }, '🆕') : '',
          gain ? el('span', { class: 'tiny', style: 'color:var(--ok)' }, ` ▲${gain}`) : '', loss ? el('span', { class: 'tiny', style: 'color:var(--danger)' }, ` ▼${loss}`) : ''),
        el('div', { class: 'tiny muted ir-sub' }, t.consumable ? t.desc : [t.jewel ? 'Bijou' : statsText(it), ...aff.map(([k, v]) => affText(k, v))].join(' · '), ...(opts.lines || []).map((l) => [' · ', l]))),
      opts.buttons ? el('div', { class: 'btns' }, ...opts.buttons) : '');
  }
  // corbeille : objets recyclés depuis moins de 10 minutes
  function openTrash() {
    const list = (me.trash || []).slice().reverse();
    if (!list.length) { toast('La corbeille est vide.'); return; }
    const left = (x) => Math.max(0, Math.ceil((x.trashAt + GD.TRASH.MINUTES * 60000 - Date.now()) / 60000));
    const restore = async (uid) => {
      try { const d = await api('/api/inventory/restore', { body: { uid } }); setUser(d.user); toast(`↩️ ${d.n} objet${d.n > 1 ? 's' : ''} restauré${d.n > 1 ? 's' : ''}`); $$('.game-dialog-overlay').forEach((o) => o.remove()); }
      catch (e) { toast(e.message); }
    };
    const tot = list.reduce((s, x) => ({ g: s.g + x.gold, s: s.s + x.shards }), { g: 0, s: 0 });
    ask(el('div', {},
      el('p', { class: 'small muted' }, `Les objets recyclés restent ici ${GD.TRASH.MINUTES} minutes. Les restaurer rend les Grêlons et les éclats qu’ils ont rapportés.`),
      el('div', { class: 'trash-list' }, ...list.map((x) => el('div', { class: 'inv-row', style: `--rc:${rarColor(x.r)}`, 'data-rk': rarMark(x.r), title: itemTip(x, false) },
        el('span', { class: 'ic' }, itemIcon(x)),
        el('div', { class: 'ir-main' }, el('b', {}, GD.itemName(x, me.cls)), ' ', el('span', { class: 'tiny', style: `color:${rarColor(x.r)}` }, rarName(x.r)),
          el('div', { class: 'tiny muted' }, `rendre ${x.gold} Grêlons et ${x.shards} éclats · encore ${left(x)} min`)),
        el('button', { class: 'small', onclick: () => restore(x.uid) }, '↩️ Restaurer')))),
      list.length > 1 ? el('button', { class: 'small primary', style: 'margin-top:8px', onclick: () => restore('all') }, `↩️ Tout restaurer (${tot.g} Grêlons · ${tot.s} éclats)`) : ''),
    { title: '🗑️ Corbeille', ok: 'Fermer', noCancel: true });
  }

  async function equip(uid, slot) {
    $('#invError').textContent = '';
    try { setUser((await api('/api/me/equip', { method: 'PUT', body: uid ? { uid } : { uid: null, slot } })).user); }
    catch (e) { $('#invError').textContent = e.message; }
  }
  async function useItem(it) {
    $('#invError').textContent = '';
    if (!(await ask(`Utiliser ce ${GD.TEMPLATES[it.t].name} pour récupérer 1 point de compétence perdu en reconversion ?`, { title: '📜 Parchemin de mémoire', ok: 'Utiliser' }))) return;
    try { setUser((await api('/api/inventory/use', { body: { uid: it.uid } })).user); toast('📜 +1 point de compétence récupéré !'); }
    catch (e) { $('#invError').textContent = e.message; }
  }
  async function recycle(it) {
    if ((it.r >= 3 || it.f) && !(await ask(`Recycler cet objet ${rarName(it.r).toLowerCase()}${it.f ? ` (+${it.f})` : ''} contre ${GD.recycleValue(it.r)} Grêlons et ${GD.recycleShards(it)} éclats de glace ?`, { title: '♻️ Recyclage', ok: 'Recycler', danger: true }))) return;
    try {
      const d = await api('/api/inventory/recycle', { body: { uid: it.uid } });
      setUser(d.user);
      toast(`♻️ +${d.gain} Grêlons · +${d.shards} ✨ éclats (corbeille 🗑️ : ${GD.TRASH.MINUTES} min pour annuler)`);
    }
    catch (e) { $('#invError').textContent = e.message; }
  }
  // Favori ⭐ : protège un objet du recyclage (groupé ou non) et de la fusion
  async function toggleFav(it) {
    try { setUser((await api('/api/inventory/fav', { body: { uid: it.uid } })).user); } catch (e) { $('#invError').textContent = e.message; }
  }
  // Recyclage groupé : communs et peu communs qui ne sont ni portés, ni favoris, ni en vente, ni dans une tenue
  async function recycleBulk() {
    const inOutfit = (uid) => (me.outfits || []).some((o) => o && Object.values(o.items || {}).includes(uid));
    const worn = wornUids(), list = me.inventory.filter((it) => it.r <= 1 && !GD.TEMPLATES[it.t].consumable && !it.fav && !worn.has(it.uid) && !(me.locked || {})[it.uid] && !inOutfit(it.uid));
    if (!list.length) { toast('Aucun objet commun ou peu commun à recycler.'); return; }
    const gold = list.reduce((s, it) => s + GD.recycleValue(it.r), 0), shards = list.reduce((s, it) => s + GD.recycleShards(it), 0);
    if (!(await ask(`Recycler ${list.length} objet(s) commun(s) et peu commun(s) (ni portés, ni favoris ⭐, ni en vente, ni dans une tenue) contre ${gold} Grêlons et ${shards} éclats de glace ?`, { title: '♻️ Recyclage groupé', ok: 'Tout recycler', danger: true }))) return;
    try { const d = await api('/api/inventory/recycle-bulk', { body: {} }); setUser(d.user); toast(`♻️ ${d.n} objets recyclés : +${d.gold} Grêlons · +${d.shards} ✨ éclats`); }
    catch (e) { $('#invError').textContent = e.message; }
  }
  /* ============================== Atelier : fusion et forge ============================== */
  let fzSel = [], fzFilter = 'all', fgSel = null, seriesR = null, seriesN = 1, wornOpen = true;
  const FUSE_R = [0, 1, 2, 3].filter((r) => r <= GD.FUSION.MAX_FROM); // raretés que l'on peut fusionner
  const skipAnim = () => { try { return localStorage.getItem('atelierSkip') === '1'; } catch (e) { return false; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visR = () => (me.mysticFound ? GD.RARITIES : GD.RARITIES.filter((r) => !r.hidden));
  const inOutfit = (uid) => (me.outfits || []).some((o) => o && Object.values(o.items || {}).includes(uid));
  const pctFr = (v) => { const d = Math.abs(v) < 0.1 ? 100 : 10; return `+${String(Math.round(v * 100 * d) / d).replace('.', ',')} %`; };
  const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const STAT_ICON = { hp: '❤️', armor: '🛡️', dmg: '⚔️', speed: '👟' };
  // objet utilisable en fusion : ni porté, ni favori, ni en vente / échange (la fusion en série évite aussi les tenues)
  const fusable = (it, worn) => !GD.TEMPLATES[it.t].consumable && !worn.has(it.uid) && !it.fav && !(me.locked || {})[it.uid] && it.r <= GD.FUSION.MAX_FROM;
  const itemIcon = (it) => { const t = GD.TEMPLATES[it.t]; return t.jewel || t.consumable ? t.icon : SLOT_ICONS[t.slot]; };
  function itemTip(it, compare = true) {
    const t = GD.TEMPLATES[it.t];
    if (!t) return '';
    const set = t.set && GD.SETS[t.set] && Object.keys(GD.SETS[t.set].bonus).length ? `Set ${GD.SETS[t.set].name}${t.boss ? ' (butin de boss)' : ''}` : '';
    const lines = [GD.itemName(it, me.cls) + (it.f ? ` +${it.f}` : ''), `${rarName(it.r)}${t.consumable ? '' : ` · ⚜ ${GD.itemPower(it)}`}`,
      t.consumable ? t.desc : t.jewel ? 'Bijou : effets secondaires seulement' : statsText(it), ...GD.itemAffixes(it).map(([k, v]) => (affOff(k) ? '⚠️ ' : '✦ ') + affText(k, v)), set];
    if (compare && it.uid && !wornUids().has(it.uid)) {
      const d = gearDiff(it);
      if (d) lines.push(d.free ? '— 🆕 emplacement libre' : '— comparé à l’objet porté :', ...d.rows.map((r) => `${r.v > 0 ? '▲' : '▼'} ${r.txt}`));
    }
    return lines.filter(Boolean).join('\n');
  }
  const rarLabel = (r) => el('b', { style: `color:${rarColor(r)}` }, rarName(r));
  const joinDots = (parts) => parts.flatMap((p, i) => (i ? [' · ', p] : [p]));

  // ouvre l'Atelier (avec un objet déjà choisi dans la forge)
  function goAtelier(forgeUid) {
    if (forgeUid) fgSel = forgeUid;
    const tab = $('#tabs [data-tab="equip"]');
    if (!tab.classList.contains('active')) tab.click();
    renderAtelier();
    const target = forgeUid ? $('#atelierRoot .atelier-forge') : $('#atelierRoot');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderAtelier() {
    const root = $('#atelierRoot');
    if (!root || !me) return;
    const old = $('#atelierRoot .chip-list'), scroll = old ? old.scrollTop : 0; // garde la position de la liste
    const worn = wornUids();
    const pool = me.inventory.filter((it) => fusable(it, worn));
    fzSel = fzSel.filter((uid) => pool.some((x) => x.uid === uid));
    root.replaceChildren(
      el('div', { class: 'panel atelier-head' }, el('div', { class: 'row sec-head', style: 'flex-wrap:wrap;gap:8px' },
        el('h2', { style: 'margin:0' }, '⚒️ Atelier'), el('span', { class: 'spacer' }),
        el('span', { class: 'chip gold' }, hail(), ` ${me.gold} Grêlons`),
        el('span', { class: 'chip', title: 'Éclats de glace : obtenus en recyclant, ils servent à la forge' }, `✨ ${me.shards || 0} éclats`),
        el('button', { class: 'small', onclick: () => { const inv = $('#invList'); if (inv) inv.closest('.panel').scrollIntoView({ behavior: 'smooth' }); } }, '🎒 Inventaire')),
      el('p', { class: 'small muted', style: 'margin:6px 0 0' }, 'Fusionne tes objets en trop pour monter en rareté, et forge tes meilleures pièces. Les objets portés, favoris ⭐ ou en vente ne sont jamais fusionnés.')),
      el('div', { class: 'atelier-grid' }, fusionPanel(pool), forgePanel(worn)));
    const cl = $('#atelierRoot .chip-list');
    if (cl) cl.scrollTop = scroll;
    applyCollapse();
  }

  // ---------- Fusion ----------
  function fusionPreview(sel) {
    if (sel.length < 3) return { ready: false };
    const r = sel[0].r, same = sel.every((x) => x.r === r), set = GD.TEMPLATES[sel[0].t].set;
    const sameSet = sel.every((x) => GD.TEMPLATES[x.t].set === set);
    return { ready: same && r <= GD.FUSION.MAX_FROM, same, r, set: sameSet ? set : null, cost: GD.FUSION.cost[r + 1], fail: GD.FUSION.fail[r + 1] };
  }
  function fusionPanel(pool) {
    const sel = fzSel.map((uid) => me.inventory.find((x) => x.uid === uid)).filter(Boolean);
    const F = fusionPreview(sel);
    const slots = el('div', { class: 'fz-slots' }, ...[0, 1, 2].map((i) => {
      const it = sel[i];
      if (!it) return el('div', { class: 'fz-slot' }, el('span', { class: 'muted small' }, 'Emplacement vide'));
      return el('div', { class: 'fz-slot filled', style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r), title: itemTip(it) + '\n(cliquer pour retirer)', onclick: () => { fzSel = fzSel.filter((x) => x !== it.uid); renderAtelier(); } },
        itemCanvas(it, 44, 50), el('b', { class: 'tiny' }, GD.itemName(it, me.cls), it.f ? ` +${it.f}` : ''), el('span', { class: 'tiny', style: `color:${rarColor(it.r)}` }, rarName(it.r)));
    }));
    let info;
    if (sel.length < 3) info = el('p', { class: 'fz-info muted' }, `Choisis 3 objets de même rareté ci-dessous (${sel.length}/3). Les 3 du même set → une pièce de ce set.`);
    else if (!F.same) info = el('p', { class: 'fz-info', style: 'color:var(--danger)' }, 'Les 3 objets doivent être de la même rareté.');
    else info = el('p', { class: 'fz-info' }, '→ 1 objet ', rarLabel(F.r + 1), F.set ? ` : une pièce du set ${GD.SETS[F.set].name}` : ' au hasard', ' · coût ', hail(), ` ${F.cost} · risque d’échec ${Math.round(F.fail * 100)} %`,
      sel.some((x) => x.f) ? el('span', { style: 'color:var(--danger)' }, ' · les niveaux de forge seront perdus') : '');
    const tabs = ['all', ...FUSE_R].map((r) => {
      const n = r === 'all' ? pool.length : pool.filter((it) => it.r === r).length, on = String(fzFilter) === String(r);
      return el('button', { class: 'small' + (on ? ' active' : ''), onclick: () => { fzFilter = r; renderAtelier(); } },
        r === 'all' ? `Toutes (${n})` : el('span', { style: on ? '' : `color:${rarColor(r)}` }, `${rarName(r)} (${n})`));
    });
    const setOf = (it) => GD.TEMPLATES[it.t].set || '';
    const shown = pool.filter((it) => fzFilter === 'all' || it.r === Number(fzFilter))
      .sort((a, b) => a.r - b.r || setOf(a).localeCompare(setOf(b)) || GD.itemName(a, me.cls).localeCompare(GD.itemName(b, me.cls)));
    return el('div', { class: 'panel atelier-fusion' },
      el('h3', { style: 'margin-top:0' }, '⚗️ Fusion'),
      el('div', { class: 'at-prices' }, 'Prix d’une fusion : ', ...joinDots(FUSE_R.map((r) => el('span', {}, rarLabel(r), ` ${GD.FUSION.cost[r + 1]} `, hail())))),
      el('div', { class: 'at-prices' }, 'Risque d’échec (1 ou 2 des 3 objets perdus) : ', ...joinDots(FUSE_R.map((r) => el('span', {}, rarLabel(r), ` ${Math.round(GD.FUSION.fail[r + 1] * 100)} %`)))),
      slots, info,
      el('div', { class: 'fz-actions' },
        el('button', { class: 'primary', disabled: !F.ready || me.gold < F.cost, onclick: () => doFuse(slots) }, '⚗️ Fusionner !'),
        el('button', { class: 'small', title: 'Complète avec des objets de la même rareté (du même set si possible), tirés au hasard', onclick: () => fzFill(pool) }, '🎲 Remplir au hasard'),
        el('button', { class: 'small', disabled: !sel.length, onclick: () => { fzSel = []; renderAtelier(); } }, 'Vider')),
      seriesBox(pool),
      el('label', { class: 'small fz-skip' }, el('input', { type: 'checkbox', checked: skipAnim(), onchange: (e) => { try { localStorage.setItem('atelierSkip', e.target.checked ? '1' : '0'); } catch (x) { /* stockage indisponible */ } } }), ' ⏩ Passer l’animation'),
      el('div', { class: 'chip-tabs' }, ...tabs),
      el('div', { class: 'chip-list' }, ...(shown.length ? shown.map((it) => el('button', {
        class: 'item-chip' + (fzSel.includes(it.uid) ? ' sel' : ''), style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r),
        title: itemTip(it) + (inOutfit(it.uid) ? '\n👔 dans une tenue enregistrée' : ''), onclick: () => pickChip(it)
      }, `${itemIcon(it)} ${GD.itemName(it, me.cls)}${it.f ? ` +${it.f}` : ''}${inOutfit(it.uid) ? ' 👔' : ''}`))
        : [el('span', { class: 'muted small' }, 'Aucun objet à fusionner ici (les objets portés, favoris ou en vente n’apparaissent pas).')])));
  }
  function pickChip(it) {
    if (fzSel.includes(it.uid)) fzSel = fzSel.filter((x) => x !== it.uid);
    else {
      const first = fzSel.length && me.inventory.find((x) => x.uid === fzSel[0]);
      if (first && first.r !== it.r) { toast('Les 3 objets doivent être de la même rareté : vide d’abord les emplacements.'); return; }
      if (fzSel.length >= 3) { toast('Les 3 emplacements sont pleins : retire un objet d’abord.'); return; }
      fzSel.push(it.uid);
    }
    renderAtelier();
  }
  // complète la sélection au hasard : même rareté, même set si possible, jamais un objet d'une tenue
  function fzFill(pool) {
    const sel = fzSel.map((uid) => me.inventory.find((x) => x.uid === uid)).filter(Boolean), need = 3 - sel.length;
    if (need <= 0) return;
    const free = pool.filter((it) => !fzSel.includes(it.uid) && !inOutfit(it.uid));
    const r = sel.length ? sel[0].r : fzFilter !== 'all' ? Number(fzFilter) : FUSE_R.find((x) => free.filter((it) => it.r === x).length >= need);
    let cand = free.filter((it) => it.r === r);
    if (r === undefined || cand.length < need) { toast('Pas assez d’objets de cette rareté (ni portés, ni favoris, ni en vente, ni dans une tenue).'); return; }
    const set0 = sel.length && sel.every((x) => GD.TEMPLATES[x.t].set === GD.TEMPLATES[sel[0].t].set) ? GD.TEMPLATES[sel[0].t].set : null;
    const sameSet = set0 ? cand.filter((it) => GD.TEMPLATES[it.t].set === set0) : [];
    if (sameSet.length >= need) cand = sameSet;
    for (let i = 0; i < need; i++) fzSel.push(cand.splice(Math.floor(Math.random() * cand.length), 1)[0].uid);
    renderAtelier();
  }
  let fusing = false;
  async function doFuse(slots) {
    const sel = fzSel.map((uid) => me.inventory.find((x) => x.uid === uid)).filter(Boolean);
    if (fusing || !fusionPreview(sel).ready) return;
    if (sel.some((x) => x.f) && !(await ask('Un des objets est forgé : ses niveaux de forge seront perdus. Continuer ?', { title: '⚗️ Fusion', ok: 'Fusionner', danger: true }))) return;
    const uids = fzSel.slice();
    fusing = true;
    let d;
    try {
      if (!skipAnim()) { // les 3 objets tremblent, brillent et se fondent (avant l'appel : rien ne vient couper l'animation)
        if (window.GameAudio) window.GameAudio.sfx('tab');
        slots.classList.add('fusing');
        await wait(950);
      }
      d = await api('/api/inventory/fuse', { body: { uids } });
    } catch (e) { toast(e.message); renderAtelier(); return; } finally { fusing = false; }
    fzSel = [];
    setUser(d.user);
    if (window.GameAudio) window.GameAudio.sfx('open');
    const r = d.fusion;
    if (r.ok) ask(el('div', { style: 'text-align:center' }, itemCanvas(r.item, 110, 120, 2.2), el('h3', { style: `color:${rarColor(r.item.r)};margin:.3em 0` }, `${rarName(r.item.r)} : ${GD.itemName(r.item, me.cls)}`),
      el('div', { class: 'small' }, GD.TEMPLATES[r.item.t].jewel ? 'Bijou : effets secondaires seulement' : statsText(r.item)), ...GD.itemAffixes(r.item).map(([k, v]) => el('div', { class: 'small affix-lines' }, affLine(k, v)))),
      { title: '⚗️ Fusion réussie !', ok: 'Super !', noCancel: true });
    else ask(el('div', {}, el('p', {}, 'La fusion a échoué…'), el('p', { class: 'small' }, `Objet${r.lost.length > 1 ? 's' : ''} perdu${r.lost.length > 1 ? 's' : ''} : ${r.lost.map((x) => GD.itemName(x, me.cls)).join(', ')}.`),
      el('p', { class: 'small muted' }, `${r.kept.length} objet${r.kept.length > 1 ? 's' : ''} rendu${r.kept.length > 1 ? 's' : ''}.`)), { title: '💥 Échec de la fusion', ok: 'Dommage…', noCancel: true });
  }
  // Fusion en série : n fusions d'un coup, objets tirés au hasard par le serveur
  function seriesBox(pool) {
    const MAXN = GD.FUSION.SERIES;
    const sPool = (r) => pool.filter((it) => it.r === r && !inOutfit(it.uid));
    if (seriesR === null || !FUSE_R.includes(seriesR)) { const r = FUSE_R.find((x) => sPool(x).length >= 3); seriesR = r === undefined ? 0 : r; }
    const have = sPool(seriesR).length, cost = GD.FUSION.cost[seriesR + 1], fail = GD.FUSION.fail[seriesR + 1];
    const maxN = Math.max(1, Math.min(MAXN, Math.floor(have / 3), Math.floor((me.gold || 0) / cost)));
    seriesN = Math.max(1, Math.min(MAXN, Math.floor(seriesN) || 1));
    const sum = el('div', { class: 'small' });
    const upd = () => {
      const need = seriesN * 3;
      sum.replaceChildren(`${seriesN} fusion${seriesN > 1 ? 's' : ''} → ${rarName(seriesR + 1).toLowerCase()} : ${need} objets utilisés, `, hail(), ` ${cost * seriesN} au plus · ${Math.round(fail * 100)} % d’échec par fusion`,
        have < need ? el('span', { style: 'color:var(--danger)' }, ` · il te faut ${need} objets, tu en as ${have}`) : '',
        (me.gold || 0) < cost * seriesN ? el('span', { style: 'color:var(--danger)' }, ` · il te faut ${cost * seriesN} Grêlons`) : '');
    };
    upd();
    return el('div', { class: 'fz-series' },
      el('div', {}, el('b', {}, '⚡ Fusion en série'), el('span', { class: 'small muted' }, ' — plusieurs fusions d’un coup, objets tirés au hasard (jamais les objets portés, favoris ⭐, en vente ou dans une tenue 👔)')),
      el('div', { class: 'row fz-series-row' },
        el('select', { onchange: (e) => { seriesR = Number(e.target.value); seriesN = 1; renderAtelier(); } }, ...FUSE_R.map((r) => el('option', { value: r, selected: r === seriesR }, `${rarName(r)} (${sPool(r).length})`))),
        el('span', {}, '×'),
        el('input', { type: 'number', min: 1, max: MAXN, value: seriesN, oninput: (e) => { seriesN = Math.max(1, Math.min(MAXN, Math.floor(Number(e.target.value)) || 1)); upd(); } }),
        el('button', { class: 'small', title: 'Autant de fusions que possible', onclick: () => { seriesN = maxN; renderAtelier(); } }, 'Max'),
        el('button', { class: 'primary small', disabled: have < 3 || (me.gold || 0) < cost, onclick: () => doSeries() }, '⚡ Fusionner en série')),
      sum);
  }
  async function doSeries() {
    const n = seriesN, r = seriesR, cost = GD.FUSION.cost[r + 1];
    if (!(await ask(`Lancer ${n} fusion${n > 1 ? 's' : ''} d’objets « ${rarName(r).toLowerCase()} » tirés au hasard (jusqu’à ${n * 3} objets et ${n * cost} Grêlons) ? Les objets portés, favoris, en vente ou dans une tenue ne sont jamais pris.`, { title: '⚡ Fusion en série', ok: 'Fusionner' }))) return;
    let d;
    try { d = await api('/api/inventory/fuse-series', { body: { r, n } }); } catch (e) { toast(e.message); return; }
    fzSel = [];
    setUser(d.user);
    if (window.GameAudio) window.GameAudio.sfx('open');
    const res = d.series.results, ok = res.filter((x) => x.ok), ko = res.filter((x) => !x.ok), lost = ko.reduce((s, x) => s + x.lost.length, 0);
    ask(el('div', {},
      el('p', {}, `${res.length} fusion${res.length > 1 ? 's' : ''} : `, el('b', { style: 'color:var(--ok)' }, `✅ ${ok.length} réussie${ok.length > 1 ? 's' : ''}`), ' · ',
        el('b', { style: 'color:var(--danger)' }, `💥 ${ko.length} échec${ko.length > 1 ? 's' : ''}`), lost ? ` (${lost} objet${lost > 1 ? 's' : ''} perdu${lost > 1 ? 's' : ''})` : ''),
      ok.length ? el('div', { class: 'chip-list', style: 'max-height:220px' }, ...ok.map((x) => el('span', { class: 'item-chip sel', style: `--rc:${rarColor(x.item.r)}`, 'data-rk': rarMark(x.item.r), title: itemTip(x.item) }, `${itemIcon(x.item)} ${GD.itemName(x.item, me.cls)}`))) : '',
      d.series.stop ? el('p', { class: 'small muted' }, d.series.stop === 'grelons' ? 'Série arrêtée : plus assez de Grêlons.' : 'Série arrêtée : plus assez d’objets de cette rareté.') : ''),
    { title: '⚡ Fusion en série', ok: 'Super !', noCancel: true });
  }

  // ---------- Forge ----------
  function forgePanel(worn) {
    const list = me.inventory.filter((it) => !GD.TEMPLATES[it.t].consumable);
    if (!fgSel || !list.some((x) => x.uid === fgSel)) fgSel = (list.find((x) => worn.has(x.uid)) || list[0] || {}).uid || null;
    const it = list.find((x) => x.uid === fgSel);
    const byPow = (a, b) => b.r - a.r || GD.itemPower(b) - GD.itemPower(a);
    const opt = (x) => el('option', { value: x.uid, selected: x.uid === fgSel }, `${x.ro ? '🔄 ' : ''}${GD.itemName(x, me.cls)}${x.f ? ` +${x.f}` : ''} — ${rarName(x.r)} · ⚜ ${GD.itemPower(x)}`);
    const wornL = list.filter((x) => worn.has(x.uid)).sort(byPow), rest = list.filter((x) => !worn.has(x.uid)).sort(byPow);
    const box = el('div', { class: 'panel atelier-forge' },
      el('h3', { style: 'margin-top:0' }, '🔨 Forge'),
      el('div', { class: 'at-prices' }, `Chaque niveau (${GD.FORGE.MAX} au plus par objet) renforce UNE ligne au choix de +${Math.round(GD.FORGE.LINE * 100)} % (statistique ou effet secondaire). Niveau N : ${GD.FORGE.gold} × rang × N² Grêlons et ${GD.FORGE.shards} × rang × N éclats (rang : `,
        ...joinDots(visR().map((_, i) => el('span', {}, rarLabel(i), ` ${i + 1}`))), ').'),
      list.length ? el('select', { class: 'fg-select', onchange: (e) => { fgSel = e.target.value; renderAtelier(); } },
        wornL.length ? el('optgroup', { label: 'Objets portés' }, ...wornL.map(opt)) : '',
        rest.length ? el('optgroup', { label: 'Inventaire' }, ...rest.map(opt)) : '')
        : el('p', { class: 'muted' }, 'Aucun objet à forger : brise un glaçon !'));
    if (!it) { box.append(recycleBox()); return box; }
    const f = it.f || 0, max = f >= GD.FORGE.MAX, lock = (me.locked || {})[it.uid], t = GD.TEMPLATES[it.t];
    const cost = max ? null : GD.forgeCost(it.r, f + 1);
    const okRes = !!cost && me.gold >= cost.gold && (me.shards || 0) >= cost.shards;
    // valeur d'une ligne (avec un niveau de plus sur cette seule ligne si plus = true)
    const valOf = (k, plus) => {
      const x = plus ? { ...it, fs: { ...(it.fs || {}), [k]: ((it.fs || {})[k] || 0) + 1 } } : it;
      return GD.AFFIXES[k] && !['hp', 'armor', 'dmg', 'speed'].includes(k) ? (GD.itemAffixes(x).find(([a]) => a === k) || [0, 0])[1] : GD.itemStats(x)[k];
    };
    const lines = GD.forgeLines(it).map((k) => ({ k, aff: !!GD.AFFIXES[k] && !STAT_ICON[k], label: GD.AFFIXES[k] && !STAT_ICON[k] ? `✦ ${GD.AFFIXES[k].name}` : `${STAT_ICON[k]} ${cap1(GD.STAT_NAMES[k])}`, n: (it.fs || {})[k] || 0 }));
    // réenchantement : une seule ligne par objet (la première changée), prix ×1,5 à chaque essai
    const rlKey = it.rl !== undefined && (it.a || [])[it.rl] ? it.a[it.rl][0] : null;
    const reCost = GD.reenchantCost(it), okRe = me.gold >= reCost.gold && (me.shards || 0) >= reCost.shards;
    const reBtn = (L) => {
      const other = rlKey && rlKey !== L.k;
      const why = other ? `Sur cet objet, seul l’effet « ${GD.AFFIXES[rlKey].name} » peut être changé.` : it.ro ? 'Choisis d’abord parmi les effets proposés.' : lock ? 'Objet en vente ou en échange.'
        : `Changer cet effet : ${GD.REENCHANT.CHOICES} effets proposés au choix, même qualité, forge de la ligne gardée — ${reCost.gold} Grêlons et ${reCost.shards} éclats${rlKey ? '' : ' (ensuite, seul cet effet pourra être changé sur cet objet)'}`;
      return el('button', { class: 'small fg-re' + (affOff(L.k) && !other ? ' glow' : ''), disabled: other || !!it.ro || !!lock || !okRe, title: why, onclick: () => doReenchant(it, reCost, L) }, '🔄');
    };
    box.append(
      el('div', { class: 'fg-head', style: `--rc:${rarColor(it.r)}`, 'data-rk': rarMark(it.r) }, itemCanvas(it, 56, 64),
        el('div', {}, el('b', {}, GD.itemName(it, me.cls), f ? el('span', { class: 'forge-tag' }, ` +${f}`) : ''),
          el('div', { class: 'small' }, rarLabel(it.r), el('span', { class: 'power-tag' }, ` ⚜ ${GD.itemPower(it)}`), worn.has(it.uid) ? el('span', { class: 'muted' }, ' · porté') : '',
            t.set && GD.SETS[t.set] && Object.keys(GD.SETS[t.set].bonus).length ? el('span', { class: 'muted' }, ` · set ${GD.SETS[t.set].name}`) : ''),
          el('div', { class: 'fg-pips', title: `Niveau de forge +${f} / +${GD.FORGE.MAX}` }, '★'.repeat(f) + '☆'.repeat(GD.FORGE.MAX - f), el('span', { class: 'small muted' }, ` +${f} / +${GD.FORGE.MAX}`)))),
      el('div', { class: 'fg-lines' }, ...(lines.length ? lines.map((L) => el('div', { class: 'fg-line' + (L.n ? ' forged' : '') + (L.aff && affOff(L.k) ? ' off' : '') },
        el('span', { class: 'fg-label' }, L.label, L.n ? el('span', { class: 'forge-tag', title: `${L.n} niveau${L.n > 1 ? 'x' : ''} de forge sur cette ligne` }, ` ${'▲'.repeat(L.n)}`) : '',
          L.aff && affOff(L.k) ? el('span', { class: 'aff-off-tag', title: 'Cet effet ne sert à rien pour ta classe actuelle : change-le avec 🔄.' }, ` ${OFF_TXT}`) : '',
          L.k === rlKey ? el('span', { class: 'tiny muted', title: 'Effet déjà réenchanté : c’est le seul qui peut encore changer sur cet objet.' }, ' 🔄') : ''),
        el('span', { class: 'fg-val' }, pctFr(valOf(L.k)), max ? '' : [' → ', el('span', { class: 'next' }, pctFr(valOf(L.k, true)))]),
        el('span', { class: 'fg-btns' },
          L.aff ? reBtn(L) : '',
          max ? el('span', { class: 'muted small' }, 'MAX') : el('button', { class: 'small primary', disabled: !okRes || !!lock, title: `Renforcer cette ligne (+${Math.round(GD.FORGE.LINE * 100)} %) : ${cost.gold} Grêlons et ${cost.shards} éclats`, onclick: () => doForge(it, cost, L) }, '🔨 +1'))))
        : [el('div', { class: 'small muted' }, 'Aucune statistique à renforcer.')])),
      reenchantBox(it, lines.some((L) => L.aff), reCost, rlKey),
      el('div', { class: 'fg-costs' }, ...Array.from({ length: GD.FORGE.MAX }, (_, i) => {
        const c = GD.forgeCost(it.r, i + 1);
        return el('span', { class: i < f ? 'done' : i === f ? 'next' : '', title: i < f ? 'Déjà forgé' : `Coût du niveau +${i + 1}` }, `+${i + 1} : ${c.gold} `, hail(), ` · ${c.shards} ✨`);
      })),
      max ? el('p', { class: 'small', style: 'color:var(--gold)' }, `Niveau maximal atteint (+${GD.FORGE.MAX}).`)
        : el('p', { class: 'small', style: 'margin:8px 0 0' }, `Prochain niveau (+${f + 1}) : `, hail(), ` ${cost.gold} · ✨ ${cost.shards}`, el('span', { class: 'muted' }, ` (tu as ${me.gold} et ${me.shards || 0} éclats) — clique 🔨 +1 sur la ligne à renforcer.`)),
      lock ? el('p', { class: 'small', style: 'color:var(--danger)' }, `Cet objet est ${lock === 'vente' ? 'en vente' : 'proposé en échange'} : il ne peut pas être forgé.`) : '',
      !max && !okRes && !lock ? el('p', { class: 'small', style: 'color:var(--danger)' }, (me.gold < cost.gold ? 'Pas assez de Grêlons. ' : '') + ((me.shards || 0) < cost.shards ? 'Pas assez d’éclats de glace : recycle des objets (♻️) pour en obtenir.' : '')) : '',
      recycleBox());
    return box;
  }
  function recycleBox() {
    const worn = wornUids();
    const n = me.inventory.filter((it) => it.r <= 1 && !GD.TEMPLATES[it.t].consumable && !it.fav && !worn.has(it.uid) && !(me.locked || {})[it.uid] && !inOutfit(it.uid)).length;
    return el('div', { class: 'fg-recycle' },
      el('div', { class: 'small muted' }, `✨ Les éclats de glace s’obtiennent en recyclant : ${GD.SHARDS.slice(0, visR().length).join(' / ')} selon la rareté, plus la moitié des éclats déjà mis dans la forge de l’objet.`),
      el('button', { class: 'small', disabled: !n, onclick: recycleBulk }, `♻️ Recycler communs et peu communs (${n})`));
  }
  async function doForge(it, cost, line) {
    const f = it.f || 0;
    if (cost.gold >= 1000 && !(await ask(`Renforcer « ${line.label.replace(/^\S+ /, '')} » de ${GD.itemName(it, me.cls)} (niveau +${f + 1}) pour ${cost.gold} Grêlons et ${cost.shards} éclats de glace ?`, { title: '🔨 Forge', ok: 'Forger' }))) return;
    try {
      setUser((await api('/api/inventory/forge', { body: { uid: it.uid, line: line.k } })).user);
      toast(`🔨 ${GD.itemName(it, me.cls)} +${f + 1} : ${line.label.replace(/^\S+ /, '')} renforcé !`);
      if (window.GameAudio) window.GameAudio.sfx('open');
    } catch (e) { toast(e.message); }
  }
  // Réenchantement : explication + prix, ou les effets proposés en attente de choix
  function reenchantBox(it, hasAff, reCost, rlKey) {
    if (!hasAff) return '';
    const ro = it.ro && Array.isArray(it.ro.o) && (it.a || [])[it.ro.i] ? it.ro : null;
    if (ro) {
      const [oldK, oldV] = it.a[ro.i], mul = GD.lineMul(it, oldK);
      return el('div', { class: 'reench-box pending' },
        el('b', {}, `🔄 Remplacer « ${GD.AFFIXES[oldK].name} » par :`),
        el('div', { class: 'reench-choices' }, ...ro.o.map(([k, v]) => el('button', { class: 'reench-choice' + (affOff(k) ? ' off' : ''), onclick: () => doPick(it, k) },
          el('b', {}, `✦ ${GD.AFFIXES[k].name}`), el('span', { class: 'small' }, GD.bonusText(k, +(v * mul).toFixed(4))), affOff(k) ? el('span', { class: 'aff-off-tag' }, OFF_TXT) : ''))),
        el('button', { class: 'small', onclick: () => doPick(it, 'keep') }, `Garder « ${affText(oldK, +(oldV * mul).toFixed(4))} »`),
        el('div', { class: 'tiny muted' }, 'Le prix est déjà payé : ces effets restent proposés jusqu’à ton choix, même si tu quittes la page.'));
    }
    return el('div', { class: 'reench-box' },
      el('div', { class: 'small' }, el('b', {}, '🔄 Réenchanter'), ` : change un effet secondaire (bouton 🔄 de la ligne). ${GD.REENCHANT.CHOICES} effets proposés au choix, de même qualité, la forge de la ligne est gardée. `,
        rlKey ? el('span', {}, `Sur cet objet, seul « ${GD.AFFIXES[rlKey].name} » peut encore changer.`) : el('span', {}, 'Une seule ligne par objet : la première que tu changes.')),
      el('div', { class: 'small' }, 'Prix : ', hail(), ` ${reCost.gold} · ✨ ${reCost.shards}`, el('span', { class: 'muted' }, ` (×${String(GD.REENCHANT.GROW).replace('.', ',')} à chaque essai sur cet objet${it.rn ? ` ; ${it.rn} essai${it.rn > 1 ? 's' : ''} déjà fait${it.rn > 1 ? 's' : ''}` : ''})`)));
  }
  async function doReenchant(it, cost, line) {
    if (cost.gold >= 1000 && !(await ask(`Réenchanter « ${GD.AFFIXES[line.k].name} » de ${GD.itemName(it, me.cls)} pour ${cost.gold} Grêlons et ${cost.shards} éclats de glace ?`, { title: '🔄 Réenchantement', ok: 'Réenchanter' }))) return;
    try {
      setUser((await api('/api/inventory/reenchant', { body: { uid: it.uid, line: line.k } })).user);
      toast('🔄 Choisis le nouvel effet !');
      if (window.GameAudio) window.GameAudio.sfx('open');
    } catch (e) { toast(e.message); }
  }
  async function doPick(it, k) {
    try {
      const d = await api('/api/inventory/reenchant/pick', { body: { uid: it.uid, pick: k } });
      setUser(d.user);
      toast(d.kept ? '🔄 Effet gardé.' : `🔄 Nouvel effet : ${GD.AFFIXES[k].name} !`);
    } catch (e) { toast(e.message); }
  }
  // Tenues enregistrées : 3 emplacements
  async function outfitAction(action, i) {
    try {
      let name;
      if (action === 'save') {
        const o = (me.outfits || [])[i];
        name = await UI.askText('Nom de la tenue :', (o && o.name) || `Tenue ${i + 1}`, { title: '💾 Enregistrer l’équipement porté' });
        if (name === null) return;
      }
      if (action === 'delete' && !(await ask('Supprimer cette tenue ? (les objets restent dans l’inventaire)', { title: '👔 Tenue', ok: 'Supprimer', danger: true }))) return;
      const d = await api('/api/me/outfit', { body: { action, i, name } });
      setUser(d.user);
      if (action === 'wear') toast(d.missing ? `👔 Tenue portée (${d.missing} objet(s) introuvable(s) ou indisponible(s))` : '👔 Tenue portée !');
    } catch (e) { $('#invError').textContent = e.message; }
  }
  function renderOutfits() {
    const box = $('#outfits');
    if (!box) return;
    box.replaceChildren(...[0, 1, 2].map((i) => {
      const o = (me.outfits || [])[i];
      const n = o ? Object.values(o.items || {}).filter(Boolean).length : 0;
      return el('div', { class: 'outfit' + (o ? '' : ' empty') },
        el('b', {}, o ? o.name : `Tenue ${i + 1}`), el('div', { class: 'tiny muted' }, o ? `${n} objet${n > 1 ? 's' : ''}` : 'vide'),
        el('div', { class: 'row', style: 'gap:4px;justify-content:center' },
          o ? el('button', { class: 'small primary', onclick: () => outfitAction('wear', i) }, 'Porter') : '',
          el('button', { class: 'small', title: 'Enregistrer l’équipement porté dans cette tenue', onclick: () => outfitAction('save', i) }, '💾'),
          o ? el('button', { class: 'small', title: 'Supprimer la tenue', onclick: () => outfitAction('delete', i) }, '🗑️') : ''));
    }));
  }

  /* ============================== Collection ============================== */
  // Toutes les pièces d'équipement, par set : trouvées (meilleure rareté) ou non ; succès de collection
  function renderCollection() {
    const root = $('#collectionRoot');
    if (!root || !me) return;
    const found = me.found || {}, all = Object.keys(GD.TEMPLATES).filter((k) => !GD.TEMPLATES[k].consumable);
    const n = all.filter((k) => found[k] !== undefined).length;
    const groups = [
      ['⚔️ Sets de classe', Object.keys(GD.SETS).filter((s) => GD.SETS[s].families && !GD.SETS[s].weaponOnly)],
      ['🌍 Sets universels', Object.keys(GD.SETS).filter((s) => !GD.SETS[s].families && !GD.SETS[s].boss && !GD.SETS[s].jewel)],
      ['🧑‍🌾 Armes du Paysan', Object.keys(GD.SETS).filter((s) => GD.SETS[s].weaponOnly)],
      ['💍 Bijoux', ['bijou']],
      ['🎁 Sets de boss (défense de tour)', Object.keys(GD.SETS).filter((s) => GD.SETS[s].boss)]
    ];
    const piece = (k) => {
      const t = GD.TEMPLATES[k], r = found[k];
      if (r === undefined) return el('div', { class: 'col-piece missing', title: t.boss ? 'Butin de boss' : 'Pas encore trouvé' }, el('div', { class: 'col-q' }, t.boss ? '🎁' : '❔'), el('div', { class: 'tiny muted' }, GD.SLOT_NAMES[t.slot]));
      return el('div', { class: 'col-piece', style: `--rc:${rarColor(r)}`, 'data-rk': rarMark(r), title: `${itemTip({ t: k, r, a: [] }, false)}\nMeilleure rareté trouvée : ${rarName(r)}` }, itemCanvas({ t: k, r, a: [] }, 44, 50), el('div', { class: 'tiny' }, t.jewel ? t.name : GD.itemName({ t: k }, me.cls)), el('div', { class: 'tiny', style: `color:${rarColor(r)}` }, rarName(r)));
    };
    root.replaceChildren(
      el('div', { class: 'panel' }, el('div', { class: 'row' }, el('h2', { style: 'margin:0' }, '📚 Collection'), el('span', { class: 'spacer' }), el('span', { class: 'chip' }, `${n} / ${all.length} pièces trouvées`)),
        el('div', { class: 'bar gold', style: 'margin-top:8px' }, el('span', { style: `width:${(100 * n) / all.length}%` })),
        el('p', { class: 'small muted' }, 'Chaque pièce trouvée (glaçon, fusion, butin de boss, achat…) entre dans ta collection, avec la meilleure rareté obtenue. Compléter un set débloque un succès (onglet 🏅) et son titre.')),
      ...groups.map(([title, sets]) => el('div', { class: 'panel' }, el('h3', {}, title), ...sets.map((sid) => {
        const S = GD.SETS[sid], list = GD.setTemplates(sid), got = list.filter((k) => found[k] !== undefined).length;
        const bonus = Object.entries(S.bonus || {});
        return el('div', { class: 'col-set' },
          el('div', { class: 'row' }, el('span', { class: 'set-dot', style: `background:${S.main};border-color:${S.trim || S.main}` }), el('b', {}, S.name), el('span', { class: 'tiny muted' }, S.families ? ` · ${S.families.map((f) => GD.CLASSES[f].name).join(', ')}` : S.boss ? ' · toutes classes · butin de boss' : ' · toutes classes'),
            el('span', { class: 'spacer' }), el('span', { class: 'chip small' + (got === list.length ? ' ok' : '') }, `${got} / ${list.length}${got === list.length ? ' ✓' : ''}`)),
          el('div', { class: 'col-pieces' }, ...list.map(piece)),
          bonus.length ? el('div', { class: 'tiny muted' }, bonus.map(([need, b]) => `${need} pièces : ${bonusLine(b)}`).join(' · ')) : '');
      }))));
  }
  async function buyIce(n) {
    $('#iceError').textContent = '';
    try { setUser((await api('/api/glacons/buy', { body: { n } })).user); toast(`🧊 +${n} glaçon${n > 1 ? 's' : ''}`); }
    catch (e) { $('#iceError').textContent = e.message; }
  }
  $('#buyIce1').addEventListener('click', () => buyIce(1));
  $('#buyIce5').addEventListener('click', () => buyIce(5));
  $('#openIce').addEventListener('click', () => openIce());
  $('#openIceFast').addEventListener('click', () => openIce(true));

  /* ---------- Animation : le glaçon fond (gouttes, flaque) et dévoile l'objet — public/js/icemelt.js ---------- */
  let melt = null;
  // « Passer l'animation » : la glace fond d'un coup, les attentes en cours se terminent aussitôt
  let skipIce = false, skipWake = null;
  const sleep = (ms) => (skipIce ? Promise.resolve() : new Promise((r) => { const id = setTimeout(r, ms); skipWake = () => { clearTimeout(id); r(); }; }));
  $('#iceSkip').addEventListener('click', (e) => { e.stopPropagation(); skipIce = true; if (skipWake) skipWake(); if (melt) melt.finish(); });
  let opening = false, lastFast = false;

  async function openIce(fast) {
    if (opening || !me.glacons) return;
    opening = true;
    skipIce = !!fast; lastFast = !!fast;
    // le bouton « Passer l'animation » n'apparaît qu'après GLACONS.FAST_OPEN_AFTER glaçons ouverts
    $('#iceSkip').classList.toggle('hidden', (me.glaconsOpened || 0) < GD.GLACONS.FAST_OPEN_AFTER);
    $('#iceError').textContent = '';
    const modal = $('#iceModal'), stage = $('#iceStage'), reveal = $('#iceReveal');
    if (!melt) melt = window.IceMelt.create($('#iceCanvas'), { w: 232, h: 200 });
    melt.reset(); // glaçon entier, en attendant la réponse du serveur
    stage.style.animation = 'none'; void stage.offsetWidth; stage.style.animation = ''; // il réapparaît à chaque ouverture
    reveal.classList.add('hidden');
    modal.classList.remove('hidden');
    let res;
    try { res = await api('/api/glacons/open', { method: 'POST' }); }
    catch (e) { modal.classList.add('hidden'); $('#iceError').textContent = e.message; opening = false; $('#iceSkip').classList.add('hidden'); if (melt) melt.stop(); return; }
    const item = res.item, rar = R(item.r);
    // la lueur intérieure trahit la rareté… le suspense monte avec elle ; plus l'objet est rare, plus la glace met de temps à fondre
    const glowCol = item.r >= 5 ? '#ff7ad9' : rar.color;
    modal.style.setProperty('--glow', glowCol);
    melt.setArt(itemCanvas(item, 72, 80, 1.35), itemCanvas(item, 120, 130, 2.3));
    const Au = window.GameAudio;
    await sleep(200);
    if (Au && !skipIce) Au.sfx('thaw');
    await melt.play({ rarity: item.r, color: glowCol, duration: skipIce ? 0 : 2000 + item.r * 350, onDrip: () => Au && Au.sfx('drip') });
    // la glace a fondu : l'objet surgit au-dessus de la flaque
    if (item.r >= 3) { const fl = el('div', { class: 'flash' }); document.body.append(fl); setTimeout(() => fl.remove(), 700); }
    if (Au) Au.sfx(item.r >= 4 ? 'revealEpic' : item.r >= 2 ? 'revealRare' : 'reveal');
    if (navigator.vibrate) navigator.vibrate(item.r >= 4 ? [80, 40, 160] : 60);
    await sleep(500);
    // révélation de l'objet
    $('#iceSkip').classList.add('hidden');
    setUser(res.user);
    const t = GD.TEMPLATES[item.t];
    const usableNow = GD.canUse(item.t, me.cls);
    reveal.className = 'reveal' + (item.r >= 5 ? ' mystic' : '');
    reveal.style.setProperty('--rc', rar.color);
    reveal.dataset.rk = GD.rarMark(item.r);
    reveal.replaceChildren(
      el('div', { class: 'rar' }, item.r >= 5 ? '✦ MYSTIQUE ✦' : UI.rarText(item.r, rar.name.toUpperCase())),
      item.r >= 5 ? el('div', { class: 'small', style: 'color:#ff7ad9' }, 'Tu as découvert une rareté secrète !') : '',
      el('h3', { style: 'margin:.2em 0' }, GD.itemName(item, me.cls)),
      el('div', { class: 'small muted' }, t.consumable ? 'Objet à usage unique · à utiliser depuis l’inventaire' : `${GD.SLOT_NAMES[t.slot]} · Set ${GD.SETS[t.set].name}`),
      el('div', { class: 'small', style: 'margin:6px 0 6px' }, statsText(item)),
      el('div', { style: 'margin:0 0 12px;display:flex;justify-content:center' }, diffEl(item)),
      // garde-robe : cosmétique rare en bonus (jamais en double)
      res.cosmetic && GD.WARDROBE.ITEMS[res.cosmetic] ? el('div', { class: 'ice-cos' }, '✨ Bonus rare : ', el('b', {}, GD.WARDROBE.ITEMS[res.cosmetic].name),
        ` (${GD.WARDROBE.SLOTS[GD.WARDROBE.ITEMS[res.cosmetic].slot].one.toLowerCase()}) ajouté à ta garde-robe ! `,
        el('button', { class: 'small', onclick: () => { closeIce(); $('#tabs [data-tab="wardrobe"]').click(); } }, '👗 Voir')) : '',
      el('div', { class: 'row', style: 'justify-content:center' },
        usableNow ? el('button', { class: 'primary', onclick: async () => { await equip(item.uid); closeIce(); } }, 'Équiper') : '',
        me.glacons ? el('button', { onclick: () => { opening = false; openIce(lastFast); } }, `🧊 Encore (${me.glacons})`) : '',
        el('button', { onclick: closeIce }, 'Fermer')));
    opening = false;
  }
  function closeIce() { $('#iceModal').classList.add('hidden'); opening = false; if (melt) melt.stop(); }
  $('#iceModal').addEventListener('click', (e) => { if (e.target.id === 'iceModal' && !opening) closeIce(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !opening) closeIce(); });

  /* ============================== Place marchande ============================== */
  let market = { listings: [], trades: [] };
  let mkFilter = 'all';
  let showcase = null; // objets d'un autre joueur (pour un échange)
  let wantUid = null;

  function goMarket(uid) {
    $$('#tabs [data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'market'));
    $$('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== 'market'));
    loadMarket().then(() => { if (uid) { $('#mkItem').value = uid; renderMkPreview(); } });
  }

  async function loadMarket() {
    try { market = await api('/api/market'); } catch (e) { return; }
    renderMarket();
  }

  function renderMarket() {
    if (!me) return;
    $('#mkGold').replaceChildren(hail(), `${me.gold} Grêlons`);
    $('#tradeBadge').textContent = me.incomingTrades || '';
    $('#tradeBadge').classList.toggle('hidden', !me.incomingTrades);
    // filtres
    const F = { all: 'Tout', mine: 'Pour ma classe', ...Object.fromEntries(GD.SLOTS.map((s) => [s, `${SLOT_ICONS[s]} ${GD.SLOT_NAMES[s]}`])) };
    $('#mkFilters').replaceChildren(...Object.entries(F).map(([k, v]) => el('button', { class: 'small' + (k === mkFilter ? ' active' : ''), onclick: () => { mkFilter = k; renderMarket(); } }, v)));
    const others = market.listings.filter((l) => !l.mine && l.item && (mkFilter === 'all' || (mkFilter === 'mine' ? GD.canUse(l.item.t, me.cls) : GD.TEMPLATES[l.item.t].slot === mkFilter)));
    $('#mkList').replaceChildren(...(others.length ? others.map((l) => itemCard(l.item, {
      noLock: true,
      lines: [`Vendu par ${l.seller}${l.reservedFor ? ' · 🔒 réservé pour toi' : ''}`],
      buttons: [el('button', { class: 'small primary', disabled: me.gold < l.price, onclick: () => buyListing(l) }, hail(), String(l.price))]
    })) : [el('p', { class: 'muted' }, 'Aucune annonce pour le moment.')]));
    // mes annonces
    const mine = market.listings.filter((l) => l.mine && l.item);
    $('#mkMine').replaceChildren(...(mine.length ? mine.map((l) => itemCard(l.item, {
      noLock: true,
      lines: [[hail(), `${l.price} Grêlons`, l.reservedFor ? ` · réservé à ${l.reservedFor}` : '']],
      buttons: [el('button', { class: 'small', onclick: () => mkAction('/api/market/cancel', { id: l.id }, 'Annonce retirée') }, 'Retirer')]
    })) : [el('p', { class: 'muted small' }, 'Aucun objet en vente.')]));
    // échanges
    const tr = market.trades;
    $('#mkTrades').replaceChildren(...(tr.length ? tr.map((t) => el('div', { class: 'panel', style: 'padding:10px;margin-bottom:8px' },
      el('div', { class: 'small' }, t.incoming ? `🔄 ${t.from} te propose :` : `🔄 Ta proposition à ${t.to} :`),
      el('div', { class: 'inv' }, t.give ? itemCard(t.give, { noLock: true, lines: [t.incoming ? 'Tu reçois' : 'Tu donnes'] }) : '', t.want ? itemCard(t.want, { noLock: true, lines: [t.incoming ? 'Tu donnes' : 'Tu reçois'] }) : ''),
      t.gold ? el('div', { class: 'small' }, '+ ', hail(), `${t.gold} Grêlons ${t.incoming ? 'pour toi' : 'de ta part'}`) : '',
      el('div', { class: 'row', style: 'margin-top:6px' }, ...(t.incoming
        ? [el('button', { class: 'small primary', onclick: () => mkAction(`/api/market/trade/${t.id}/accept`, {}, 'Échange réalisé ✅') }, 'Accepter'),
          el('button', { class: 'small danger', onclick: () => mkAction(`/api/market/trade/${t.id}/refuse`, {}, 'Échange refusé') }, 'Refuser')]
        : [el('button', { class: 'small', onclick: () => mkAction(`/api/market/trade/${t.id}/cancel`, {}, 'Proposition annulée') }, 'Annuler')]))
    )) : [el('p', { class: 'muted small' }, 'Aucun échange en cours.')]));
    // sélection de mes objets (hors objets portés, en vente ou en échange)
    const cur = $('#mkItem').value;
    const free = me.inventory.filter((it) => !wornUids().has(it.uid) && !(me.locked || {})[it.uid]).sort((a, b) => b.r - a.r);
    $('#mkItem').replaceChildren(el('option', { value: '' }, free.length ? '— Choisir un objet —' : 'Aucun objet disponible (retire les objets portés)'),
      ...free.map((it) => el('option', { value: it.uid }, `[${rarName(it.r)}] ${GD.itemName(it, me.cls)}${GD.canUse(it.t, me.cls) ? '' : ' (autre classe)'}`)));
    if (free.some((it) => it.uid === cur)) $('#mkItem').value = cur;
    renderMkPreview();
    renderShowcase();
  }

  function selectedItem() { return me.inventory.find((it) => it.uid === $('#mkItem').value) || null; }
  function renderMkPreview() {
    const it = selectedItem();
    $('#mkPreview').replaceChildren(it ? itemCard(it, { noLock: true }) : '');
    $('#mkTrade').disabled = !it || !wantUid;
  }
  $('#mkItem').addEventListener('change', renderMkPreview);

  function renderShowcase() {
    if (!showcase) { $('#mkShowcase').replaceChildren(); return; }
    $('#mkShowcase').replaceChildren(...(showcase.items.length ? showcase.items.map((it) => itemCard(it, {
      noLock: true,
      buttons: [el('button', { class: 'small' + (wantUid === it.uid ? ' primary' : ''), onclick: () => { wantUid = it.uid; renderShowcase(); renderMkPreview(); } }, wantUid === it.uid ? '✔ Choisi' : 'Choisir')]
    })) : [el('p', { class: 'muted small' }, `${showcase.pseudo} n’a aucun objet disponible à l’échange.`)]));
  }

  async function mkAction(url, body, okMsg) {
    $('#mkError').textContent = ''; $('#mkFormError').textContent = '';
    try { const d = await api(url, { body }); if (d.user) setUser(d.user); toast(okMsg); await loadMarket(); return true; }
    catch (e) { $('#mkError').textContent = e.message; $('#mkFormError').textContent = e.message; return false; }
  }
  async function buyListing(l) {
    if (!(await ask(`Acheter ${GD.itemName(l.item, me.cls)} pour ${l.price} Grêlons ?`, { title: '🏪 Achat', ok: 'Acheter' }))) return;
    mkAction('/api/market/buy', { id: l.id }, 'Objet acheté ! Il est dans ton inventaire.');
  }
  $('#mkSell').addEventListener('click', () => {
    const it = selectedItem();
    if (!it) { $('#mkFormError').textContent = 'Choisis un objet.'; return; }
    mkAction('/api/market/sell', { uid: it.uid, price: Number($('#mkPrice').value), reservedFor: $('#mkReserved').value.trim() || null }, 'Objet mis en vente 🏪');
  });
  $('#mkGift').addEventListener('click', async () => {
    const it = selectedItem(), to = $('#mkGiftTo').value.trim();
    if (!it || !to) { $('#mkFormError').textContent = 'Choisis un objet et un joueur.'; return; }
    if (!(await ask(`Offrir ${GD.itemName(it, me.cls)} à ${to} ?`, { title: '🎁 Cadeau', ok: 'Offrir' }))) return;
    mkAction('/api/market/gift', { uid: it.uid, to }, `🎁 Objet offert à ${to} !`);
  });
  $('#mkLoadShowcase').addEventListener('click', async () => {
    $('#mkFormError').textContent = '';
    wantUid = null;
    try { showcase = await api('/api/players/' + encodeURIComponent($('#mkTradeTo').value.trim()) + '/items'); }
    catch (e) { showcase = null; $('#mkFormError').textContent = e.message; }
    renderShowcase(); renderMkPreview();
  });
  $('#mkTrade').addEventListener('click', async () => {
    const it = selectedItem();
    if (!it || !wantUid || !showcase) return;
    const ok = await mkAction('/api/market/trade', { give: it.uid, want: wantUid, to: showcase.pseudo, gold: Number($('#mkTradeGold').value) || 0 }, `🔄 Proposition envoyée à ${showcase.pseudo}`);
    if (ok) { showcase = null; wantUid = null; renderShowcase(); }
  });

  /* ============================== Amélioration de bâtiment ============================== */
  (function houseArt() {
    const cv = $('#houseArt');
    const ctx = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = cv.width, h = cv.height;
    cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px';
    let t = 0;
    (function loop() {
      t += 1 / 60;
      if (me && !$('[data-view="house"]').classList.contains('hidden')) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const fam = GD.familyOf(me.cls);
        ctx.save(); ctx.translate(w / 2, h * 0.78); ctx.scale(1.9, 1.9);
        const v = GD.BUILDING_VARIANTS[me.cls];
        window.Art.drawBuilding(ctx, v ? v.key : fam, 0, 0, { hp: 1, t, color: GD.CLASSES[fam].color });
        ctx.restore();
        window.Art.drawHero(ctx, w / 2 + 70, h * 0.86, { cls: me.cls, look: me.look, gear: myGear(), t, scale: 1.4, moving: false, facing: Math.PI });
      }
      requestAnimationFrame(loop);
    })();
  })();

  function renderHouse() {
    const fam = GD.familyOf(me.cls);
    const def = GD.BUILDING_VARIANTS[me.cls] || GD.BUILDINGS.find((b) => b.family === fam) || GD.BUILDINGS[1];
    const hs = GD.houseOf(me);
    $('#houseTitle').textContent = `Mon habitation : ${def.name}`;
    $('#houseGold').replaceChildren(hail(), `${me.gold} Grêlons`);
    $('#houseStats').replaceChildren(
      el('div', { class: 'stat' }, el('b', {}, Math.round(GD.houseHp(me))), el('span', { class: 'small muted' }, '🧱 PV')),
      el('div', { class: 'stat' }, el('b', {}, `${Math.round(GD.houseHeal(me) * 100)}%`), el('span', { class: 'small muted' }, '🛏️ soin / s')),
      el('div', { class: 'stat' }, el('b', {}, hs.special[fam] || 0), el('span', { class: 'small muted' }, `${GD.HOUSE_SPECIALS[fam].icon} ${GD.HOUSE_SPECIALS[fam].name}`)));
    const card = (key, upg, lvl, nowTxt, nextTxt) => {
      const max = lvl >= upg.max;
      const cost = GD.houseCost(upg, lvl);
      return el('div', { class: 'attr' },
        el('span', { class: 'ico' }, upg.icon),
        el('div', { class: 'info' },
          el('div', {}, upg.name, ' ', el('span', { class: 'chip small' }, `niv. ${lvl}/${upg.max}`)),
          el('div', { class: 'small muted' }, `Actuel : ${nowTxt}`),
          max ? '' : el('div', { class: 'small' }, `Suivant : ${nextTxt}`)),
        max ? el('span', { class: 'chip small' }, 'Max')
          : el('button', { class: 'primary', disabled: me.gold < cost, onclick: () => buyHouse(key, upg.name) }, hail(), String(cost)));
    };
    const U = GD.HOUSE_UPGRADES, S = GD.HOUSE_SPECIALS[fam];
    const sl = hs.special[fam] || 0;
    $('#houseUpgrades').replaceChildren(
      card('hp', U.hp, hs.hp, U.hp.desc(U.hp.per * hs.hp), U.hp.desc(U.hp.per * (hs.hp + 1))),
      card('heal', U.heal, hs.heal, U.heal.desc(U.heal.per * hs.heal), U.heal.desc(U.heal.per * (hs.heal + 1))),
      card('special', S, sl, sl ? S.desc(fam === 'archer' ? sl : S.per * sl) : 'aucun effet', S.desc(fam === 'archer' ? sl + 1 : S.per * (sl + 1))),
      el('p', { class: 'small muted' }, 'Améliorations spéciales de tes autres classes : ' + (Object.entries(hs.special).filter(([f, v]) => v && f !== fam).map(([f, v]) => `${GD.HOUSE_SPECIALS[f].name} ${v}`).join(', ') || 'aucune')));
  }

  async function buyHouse(key, name) {
    $('#houseError').textContent = '';
    try { setUser((await api('/api/me/house', { body: { key } })).user); toast(`🏠 ${name} amélioré !`); }
    catch (e) { $('#houseError').textContent = e.message; }
  }

  /* ============================== Règles ============================== */
  function renderRules() {
    const PR = GD.PROGRESSION, G = GD.GLACONS;
    const voteEvery = (live && live.run && live.run.voteEvery) || 2;
    const sec = (title, ...kids) => el('div', { class: 'panel' }, el('h2', {}, title), ...kids);
    const ul = (items) => el('ul', {}, ...items.map((x) => el('li', {}, ...[].concat(x))));
    const table = (head, rows) => el('div', { class: 'table-wrap' }, el('table', {}, el('tr', {}, ...head.map((h) => el('th', {}, h))), ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', {}, c))))));
    const visible = GD.RARITIES.filter((r) => !r.hidden);
    $('#rules').replaceChildren(
      sec('🏰 Le but du jeu', el('p', {}, 'Une tour se dresse au centre de l’écran. Des vagues de monstres arrivent de tous les bords : si la tour (200 PV au départ) tombe, la partie est perdue. Il y a 100 manches à survivre.'),
        el('p', {}, 'Quand tu rejoins une bataille, la classe, les statistiques, les compétences, l’équipement et l’habitation de ton héros sont figés jusqu’à la fin de la partie (l’apparence et l’IA restent modifiables). Toutes les récompenses de la partie (XP, Grêlons, glaçons) sont versées à la fin de la partie, ou quand ton héros la quitte.'),
        el('p', {}, 'Ton héros se bat tout seul grâce à son IA. Toi, tu choisis sa classe, ses statistiques, son équipement et son comportement depuis ce site, et tu votes avec l’équipe.'),
        el('p', {}, 'IA : posture, cible prioritaire, usage de l’ultime, esquive des attaques de boss (toujours, seulement si blessé, ou jamais) et côté à garder (toute la carte, ou « Garder le nord / le sud / l’est / l’ouest » : ton héros se poste dans ce quart de la carte et n’y chasse que les monstres de ce côté, sauf pour se défendre). Tu peux la changer à tout moment, même en pleine bataille (onglet 🧠 IA, « IA en direct » dans l’onglet Bataille, ou le panneau « 🎮 Mon héros » de la vue du stream, où tu peux aussi voter).'),
        el('p', {}, 'Des batailles se lancent automatiquement à heures fixes (le planning est affiché en haut de la page : clique dessus pour voir tous les horaires) : des batailles rapides (35 manches, 5 minutes pour s’inscrire) et une bataille classique de 100 manches le soir (10 minutes pour s’inscrire). Sans aucun inscrit, la bataille est annulée ; en bataille rapide, à moins de 3 héros, des recrues (au quart du niveau du joueur le plus faible, sans armure) complètent l’équipe ; jamais de recrue en bataille classique. Après une défaite ou une victoire, l’écran de fin reste affiché 5 minutes, puis on attend la bataille suivante.'),
        el('p', {}, '🏛️ La salle du Conseil est le tchat du site (aussi affiché dans l’onglet Bataille pour discuter pendant la partie) : sois courtois, l’admin peut supprimer les messages et rendre muet. Clique sur un pseudo (salle du Conseil, classements) pour ouvrir la fiche du joueur : son héros, son titre, ses records, ses succès les plus rares et son familier.')),
      sec('⚡ Modes et difficultés', ul([
        `Classique : ${GD.MODES.classic.waves} manches.`,
        `Partie rapide : ${GD.MODES.quick.waves} manches, vote d’équipe à chaque manche, une seule zone dangereuse à la fois ; récompenses ×${GD.MODES.quick.rewards}.`,
        ...Object.values(GD.DIFFICULTIES).map((d) => `${d.icon} ${d.name} : monstres ×${d.mobHp} PV, ×${d.mobDmg} dégâts, ×${d.mobCount} nombre ; récompenses (XP, Grêlons) ×${d.rewards}.`),
        'L’admin choisit le mode et la difficulté au lancement de chaque partie.',
        'Modificateurs de partie : une bataille automatique sur deux en reçoit un (l’admin peut aussi en choisir un), annoncé au début et affiché en haut du stream et dans l’onglet Bataille :',
        ...Object.values(GD.TWISTS).map((T) => `${T.icon} ${T.name} : ${T.desc}`)])),
      sec('🧬 Classes', el('p', {}, `Tout le monde commence Paysan, au centre de l’arbre de compétences. Tu gagnes 1 point de compétence tous les ${PR.SKILL_EVERY} niveaux. Dès le niveau ${PR.CLASS_LEVEL}, place un point dans la branche d’une classe pour la devenir ; quand son initiation est à ${GD.SKILL_MAX_RANK}/${GD.SKILL_MAX_RANK}, place un point dans une sous-branche pour devenir cette spécialisation (5 compétences, puis l’ultime au niveau ${PR.ULT_LEVEL} et 2 compétences qui l’améliorent). Pour débloquer une compétence, il faut au moins 2 points dans la précédente. Les classes à invocations débloquent leurs créatures dans l’arbre : ${GD.SUMMON_CAP} invocations au plus, ${GD.SUMMON_CAP_MAX} avec la compétence d’après-ultime (au-delà de ${GD.SUMMON_CAP}, les plus récentes frappent à ${Math.round(GD.SUMMON_OVER_MUL * 100)} %). Dès qu’un point est placé dans une branche, les autres sont grisées : la reconversion remet l’arbre à zéro (${Math.round(PR.SKILL_RESPEC_LOSS * 100)} % des points perdus).`),
        ul(GD.BASE_CLASSES.map((b) => [el('b', { style: `color:${GD.CLASSES[b].color}` }, GD.CLASSES[b].name), ` → ${GD.specsOf(b).map((s) => `${GD.CLASSES[s].name} (${GD.CLASSES[s].ultName})`).join(' / ')}${GD.CLASSES[b].leash ? ` · reste à moins de ${GD.CLASSES[b].leash} px de la tour` : ''}`]))),
      sec('📊 Niveaux & statistiques', el('p', {}, `Les éliminations et les manches passées rapportent de l’XP. Monter de niveau n’augmente pas directement les statistiques : chaque niveau donne ${PR.POINTS_PER_LEVEL} point de stat à répartir librement (réinitialisation gratuite) et ${PR.GLACONS_PER_LEVEL} glaçon 🧊. Seuls les points de stat et l’équipement renforcent ton héros :`),
        ul(GD.ATTR_IDS.map((a) => `${GD.ATTRIBUTES[a].icon} ${GD.ATTRIBUTES[a].name} : ${GD.ATTRIBUTES[a].desc}`))),
      sec('💰 Monnaies', ul([
        [hail(), el('b', {}, 'Grêlons'), ' : ta monnaie personnelle, gagnée en combattant et conservée entre les parties. Elle sert à acheter des glaçons, à forger et à fusionner des objets, et tu en récupères en recyclant des objets.'],
        ['🪨🪵🫐 ', el('b', {}, 'Ressources (pierre, bois, baies)'), ` : en bataille, les héros récoltent automatiquement près des rochers, arbres et buissons de la carte (réserve de l’équipe, dépensée lors des votes ; la posture d’IA « Priorité à la récolte » s’y consacre ; pas de récolte pendant la préparation, avant la manche 1 ; un point vidé repousse ailleurs, plein, ${GD.HARVEST.REGROW_WAVES} manches plus tard). Une amélioration coûte la ressource principale de la tour (bois : attaque, pierre : défense, baies : soin) + 1/3 d’une autre ; la tour de mage demande deux ressources équilibrées. Dans les expéditions, elles vont sur ton compte.`]])),
      sec('🎲 Expéditions', ul([
        `Trois expéditions solo en temps réel, vues du dessus : ${Object.values(GD.MINI.MODES).map((m) => `${m.icon} ${m.name} (${GD.RESOURCES[m.res].icon} ${GD.RESOURCES[m.res].name.toLowerCase()})`).join(', ')}.`,
        `1 ⚡ par expédition ; 1 énergie toutes les ${GD.MINI.ENERGY_HOURS} h (${GD.MINI.ENERGY_MAX} au plus).`,
        'Commandes : ZQSD ou flèches (Maj : sprint) · clic gauche (maintenu) : attaquer vers la souris ; un clic sur un point de récolte lance son mini-jeu · clic droit (maintenu) : bouclier · E : compétence de l’arme (maintenue : arc long bandé) · A : potion · Espace : roulade (1 s d’invulnérabilité, 50 d’endurance ; pendant une récolte : tout lâcher) · F : seau / charrette (ou le marchand) · Échap : pause. Sur téléphone : joystick et boutons.',
        `Récolte en mini-jeu, propre à chaque zone (les monstres continuent d’avancer : choisis le bon moment) : ⛏️ caverne — 3 coups de pioche au bon moment (un coup parfait fait parfois tomber une 💎 gemme) ; 🪓 forêt — coups de hache en rythme (gauche / droite), puis l’arbre tombe vers ta souris et écrase les monstres ; 🫐 clairière — cueillir vite les baies mûres (pas les vertes ni les empoisonnées ; les 🌟 dorées soignent). Rendement de ×${String(GD.MINI.HV.MIN).replace('.', ',')} (tout raté) à ×${String(GD.MINI.HV.MAX).replace('.', ',')} (tout parfait) ; un coup reçu l’interrompt. Réglage « récolte rapide » : sans mini-jeu, rendement ×1.`,
        'Chaque zone a ses dangers et ses curiosités : caverne — obscurité (allume les lanternes), éboulements annoncés par une ombre (ils blessent aussi les monstres), filons cachés, air limité en profondeur ; forêt — buissons pour se cacher, pièges de chasseur, brouillard, sève dorée, et la colère de la forêt (des tréants au 4e arbre abattu dans une salle) ; clairière — pluie ou sécheresse, ruches (du 🍯 miel… et un essaim), lapins voleurs à rattraper.',
        `Environ une salle sur ${Math.round(1 / GD.MINI.ROOMS.event.chance)} est un événement, sans monstre : 🛤️ les wagonnets fous (caverne : minerai et gemme entre les voies), 🧙 le marchand perdu (forêt : 3 échanges), 🎪 le festival des récoltes (clairière : 30 s pour cueillir).`,
        'Outils de zone (pioche renforcée, hache affûtée, panier : +10 % de récolte par niveau), payés avec le butin rare de la zone (💎 gemme, 💧 sève dorée, 🍯 miel) et sa ressource.',
        `🗡️ Armurerie : en expédition, ton arme ne dépend pas de ta classe. L’épée est donnée à tous ; ${Object.values(GD.MINI.WEAPONS).filter((w) => w.craft).length} armes se fabriquent (ressources + butins des monstres) et ${Object.values(GD.MINI.WEAPONS).filter((w) => w.unlock).length} se débloquent en allant assez loin. Chaque arme a sa propre compétence (E) : ${Object.values(GD.MINI.WEAPONS).map((w) => `${GD.miniSkill(w).icon} ${GD.miniSkill(w).name}`).join(', ')} (détail dans l’armurerie).`,
        `Bouclier : il encaisse les coups avec ses points ; levé juste avant un coup, c’est une parade parfaite qui renvoie les dégâts (et les projectiles).`,
        `Chaque salle a ses points de récolte et ses monstres. La sortie apparaît au bout de ${GD.MINI.ROOMS.normal.exit} s (une cavité dans la caverne, une ouverture sur un côté ailleurs) ; ${GD.MINI.REINFORCE.after} s après l’entrée dans la salle (un peu plus en profondeur), des renforts arrivent toutes les ${GD.MINI.REINFORCE.every} s, sauf dans les salles d’élite et de gardien. Élite toutes les ${GD.MINI.ELITE_EVERY} salles, gardien de zone toutes les ${GD.MINI.BOSS_EVERY} : la sortie s’ouvre une fois vaincus, avec une récompense au choix. Chaque gardien a ses attaques annoncées au sol ; à la moitié de ses PV, il passe en phase 2 (plus rapide, une attaque en plus) et appelle ${GD.MINI.GUARD.minions} sbires qui le protègent ou le soignent : tue-les d’abord.`,
        `👹 Chaque monstre a sa façon de se battre (${[...new Set(Object.values(GD.MINI.MOB_BEHAVIOR).map((e) => e.b))].map((b) => `${GD.MINI.BEHAVIORS[b].icon} ${GD.MINI.BEHAVIORS[b].name.toLowerCase()}`).join(', ')}) et toute attaque dangereuse est annoncée au sol : une zone rouge qui se remplit, au contour blanc juste avant l’impact — sorti à temps, tu n’es jamais touché. Chaque élite a en plus un atout (${Object.values(GD.MINI.ELITE_MODS).map((e) => `${e.icon} ${e.name}`).join(', ')}). Survole un monstre pour voir ce qu’il fait ; la pause liste ceux de la zone.`,
        `Sac : ${GD.MINI.BAG.base} cases (1 case = ${GD.MINI.HARVEST.slot} ressources ou 1 butin de monstre). Vide-le dans le seau (caverne) ou la charrette (forêt, clairière), posé à un endroit au hasard de chaque salle ; « Renvoyer » met son contenu à l’abri (retour ${GD.MINI.CART.away} salles plus tard), « Rentrer » termine l’expédition (une fois les monstres de départ de la salle éliminés). Mort : tout le non-renvoyé est perdu, sauf ${Math.round(GD.MINI.DEATH_KEEP * 100)} % des ressources du sac.`,
        'Statistiques propres aux expéditions (PV, dégâts, armure, critique, bouclier ; vitesse et vitesse d’attaque avec les butins des monstres), améliorées avec les ressources ; le sac et le seau / la charrette s’agrandissent avec les butins des monstres. Une amélioration « Récolteur » par ressource augmente aussi ta récolte en défense de tour.',
        `🐾 Familiers : jusqu’à ${GD.PETS.ACTIVE_MAX} te suivent et se battent seuls. Adopte-les au chenil (${GD.PETS.KENNEL_PRICE} Grêlons) ou trouve un œuf (${Math.round(GD.PETS.EGG_CHANCE * 100)} % des récompenses d’élite et de gardien) : un monstre de la zone, avec une rareté. Leurs PV remontent avec le temps ; K.-O., ils se reposent jusqu’à ${Math.round(GD.PETS.REST_PCT * 100)} %. Niveau ${GD.PETS.MAIN_LEVEL} : ton familier principal te suit sur le stream. En expédition, tes familiers ont un contour et un anneau verts (les monstres, un anneau rouge).`])),
      sec('🏰 Bastion', ul([
        `Tower defense solo : une carte en cases générée au hasard à chaque partie (ta tour principale au milieu, un chemin toujours différent depuis un bord), des vagues de monstres, et entre deux vagues tout le temps qu’il faut pour construire. Une partie coûte ${Object.keys(GD.BASTION.ZONES).map((z) => `${GD.bastionPrice(z)} Grêlons (${GD.BASTION.ZONES[z].name})`).join(', ')}, dont la moitié est rendue si tu atteins la manche ${GD.BASTION.REFUND_WAVE} ; survivre à la manche ${GD.BASTION.WIN_WAVE} = victoire (zone suivante débloquée, puis mode infini au choix).`,
        `Zones, de plus en plus difficiles : ${Object.values(GD.BASTION.ZONES).map((z) => `${z.icon} ${z.name}`).join(', puis ')} (chacune débloquée par une victoire dans la précédente), un gardien toutes les 10 manches.`,
        'Bâtiments d’attaque (avec leur zone d’attaque), de support, de production (bois, pierre) et de richesse (or) : 3 niveaux, puis une spécialisation au choix. Défricher un arbre ou un rocher coûte de l’or. La tour principale tire sur une grande zone et s’améliore : PV, tir, territoire constructible, niveau des bâtiments et capacités à lancer pendant les vagues.',
        'Synergies : deux bâtiments qui partagent un côté se renforcent (bannière ou phare et tours, scierie et arbres, carrière et rochers, marché entouré de commerces…).',
        `Plans : chaque zone a les siens ; chaque gardien vaincu en lâche un, tiré au hasard parmi ceux que tu n’as pas encore (jamais de doublon), utilisable à partir de la partie suivante ; chaque gardien a un nombre maximal de plans à donner, et un œuf remplace son plan. Récompenses aussi : XP à chaque manche gagnée (moitié moins que dans la défense de tour, comme en expédition ; versée en fin de partie) et ${Math.round(GD.BASTION.EGG_CHANCE * 100)} % de chances d’un œuf de familier par gardien. Le Bastion ne rapporte pas de ressources des expéditions.`,
        `${GD.BASTION.RUNES.icon} ${GD.BASTION.RUNES.name} (méta-progression) : chaque manche survécue en rapporte (plus aux gardiens, à la victoire et dans les zones difficiles), même si la partie est perdue ensuite. Dans la ⚒️ Forge du bastion (accueil de l’onglet), elles achètent des améliorations permanentes : PV et dégâts de la tour principale, dégâts de chaque tour d’attaque, vitesse d’attaque, portée, or de départ et de fin de manche, production, recharge des capacités, et le 🕊️ Sceau d’apaisement qui baisse un peu la difficulté. Elles s’appliquent à partir de la partie suivante ; les monstres sont plus coriaces, plus rapides et frappent plus fort la tour (selon leur type) : sans améliorations, la victoire est rare. Le défi du jour n’en donne pas et impose sa propre Forge du jour, la même pour tout le monde (avec la même difficulté).`,
        'Sur téléphone : plein écran en paysage (la carte est tournée si le téléphone reste en portrait) ; pince pour zoomer, glisse pour te déplacer.',
        'Une mélodie par zone (calme pendant la construction, rythmée pendant les vagues) et des bruitages pour chaque action ; volumes réglables avec le bouton 🔊.'])),
      sec('🏅 Succès et titres', ul([
        `${GD.ACHIEVEMENTS.filter((a) => !a.legacy).length} succès en ${Object.keys(GD.ACH_CATS).length} catégories : ${Object.values(GD.ACH_CATS).map((c) => `${c.icon} ${c.name.toLowerCase()}`).join(', ')}.`,
        'Chaque succès débloque un titre (par exemple « Mangeur de glaçons » pour 500 glaçons ouverts). Équipe-le dans l’onglet Succès : il s’affiche au-dessus de ton héros sur le stream, dans le classement et en haut de ta page.',
        'Chaque succès rapporte aussi une récompense à récupérer selon son palier : 75 Grêlons ; 300 Grêlons + 1 glaçon ; 600 Grêlons + 2 glaçons ; 2 400 Grêlons + 1 œuf mystère (un familier de n’importe quelle zone, avec des probabilités de rareté démultipliées). Les succès difficiles dès le premier palier valent plus. Un nouveau succès s’affiche en haut de la page et en tête de l’onglet Succès, en surbrillance, jusqu’à ce que tu récupères sa récompense.',
        'Certains succès restent secrets tant que tu ne les as pas débloqués.'])),
      sec('👗 Garde-robe', ul([
        `Rubrique Héros → 👗 Garde-robe : ${Object.keys(GD.WARDROBE.ITEMS).length} cosmétiques purement visuels (aucune statistique) — ${Object.values(GD.WARDROBE.SLOTS).map((s) => `${s.icon} ${s.name.toLowerCase()}`).join(', ')}.`,
        'Une tenue change l’apparence de toute ton armure (tes objets et leurs statistiques restent les mêmes) ; les teintures recolorent l’armure (couleur principale et bordures). Traces de pas, auras, effets d’ultime et entrées en scène se voient sur le stream.',
        `D’où ils viennent : 🛒 la boutique (en Grêlons) ; 🏅 les succès ; 👹 les boss de la défense de tour (une tenue par boss, et des effets pour certains : être dans la partie quand le boss tombe suffit) ; 🎲 le mode solo (records des expéditions, victoires du Bastion…) ; ❄️ l’hiver (en boutique de décembre à février seulement) ; 💜 les abonnés Twitch (tous dès le palier 1 ou Prime, compte lié) ; la licorne s’obtient en débloquant toutes les autres montures ; 🧊 les glaçons (${Math.round(GD.WARDROBE.GLACON_CHANCE * 100)} % de chances d’un cosmétique rare en plus de l’objet).`,
        `Bouton « 👁 Essayer » pour voir un cosmétique sur ton héros avant de l’acheter ; ${GD.WARDROBE.PRESETS} styles enregistrés (apparence + cosmétiques) à remettre en un clic. Des succès récompensent les collections complètes.`])),
      sec('🧊 Glaçons', ul([
        `En défense de tour, tu gagnes ${G.PER_BOSS} glaçon pour chaque boss vaincu avec ton héros en jeu, et ${GD.PROGRESSION.GLACONS_PER_LEVEL} glaçon à chaque niveau gagné (partout dans le jeu).`,
        ['Un glaçon s’achète ', hail(), `${G.PRICE} Grêlons.`],
        `Chaque glaçon contient 1 objet (arme, armure ou bijou) : ${Math.round(G.UNIVERSAL_CHANCE * 100)}% une pièce universelle (sets universels et bijoux), ${Math.round((1 - G.UNIVERSAL_CHANCE - G.OTHER_CLASS_CHANCE) * 100)}% une pièce du set de ta famille de classes, ${Math.round(G.OTHER_CLASS_CHANCE * 100)}% une pièce du set d’une autre classe (à échanger ou vendre sur la place marchande). Un Paysan n’a que ses 2 armes : le reste de ses ${Math.round((1 - G.UNIVERSAL_CHANCE - G.OTHER_CLASS_CHANCE) * 100)}% va aux pièces universelles. Un glaçon sur ${Math.round(1 / G.SCROLL_CHANCE)} environ contient à la place un 📜 Parchemin de mémoire, qui rend 1 point de compétence perdu en reconversion (vendable et échangeable).`,
        `Les boss de la défense de tour lâchent parfois (${Math.round(GD.BOSS_LOOT.CHANCE * 100)} % par boss et par joueur) une pièce de leur set de boss 🎁, annoncée sur le stream et ajoutée à l’inventaire en fin de partie. Les glaçons n’en contiennent jamais.`,
        ['Recycler un objet rapporte des Grêlons (plus l’objet est rare, plus il en rapporte, au maximum le prix d’un glaçon : ', hail(), `${G.PRICE}) et des ✨ éclats de glace pour la forge (${GD.SHARDS.slice(0, (me.mysticFound ? GD.RARITIES : visible).length).join(' / ')} selon la rareté, plus la moitié des éclats déjà mis dans la forge de l’objet). Même un mauvais glaçon sert donc à quelque chose.`],
        'Bouton « ♻️ Recycler communs et peu communs » : recycle d’un coup tous les objets communs et peu communs qui ne sont ni portés, ni favoris ⭐, ni en vente, ni dans une tenue enregistrée.'])),
      sec('🔨 Atelier : forge, fusion et effets secondaires', ul([
        'L’Atelier ⚒️ (dans l’onglet Équipement) regroupe la fusion et la forge (le bouton 🔨 d’un objet de l’inventaire y amène directement sur cet objet).',
        `Forge : améliore un objet de +1 à +${GD.FORGE.MAX} ; chaque niveau renforce UNE seule ligne au choix (une statistique ou un effet secondaire) de +${Math.round(GD.FORGE.LINE * 100)} %, et on peut mettre plusieurs niveaux sur la même ligne (l’Atelier montre la valeur avant et après). Le niveau N coûte ${GD.FORGE.gold} × rang × N² Grêlons et ${GD.FORGE.shards} × rang × N éclats de glace (rang 1 pour un commun, 2 pour un peu commun…) : par exemple +1 sur un commun = ${GD.forgeCost(0, 1).gold} Grêlons et ${GD.forgeCost(0, 1).shards} éclats, +5 sur un légendaire = ${GD.forgeCost(4, 5).gold} Grêlons et ${GD.forgeCost(4, 5).shards} éclats.`,
        `Fusion : 3 objets de la même rareté, ni portés, ni favoris, ni en vente → 1 objet de la rareté suivante, tiré au hasard ; si les 3 sont du même set, une pièce de ce set. Clique les objets de la liste, ou « 🎲 Remplir au hasard » (même rareté, même set si possible). Coût : ${[1, 2, 3, 4].map((r) => `${GD.FUSION.cost[r]} Grêlons vers ${GD.RARITIES[r].name.toLowerCase()}`).join(', ')}. Risque d’échec : ${[1, 2, 3, 4].map((r) => `${Math.round(GD.FUSION.fail[r] * 100)} %`).join(' / ')} ; en cas d’échec, 1 ou 2 des 3 objets disparaissent (les Grêlons sont dépensés). Les niveaux de forge sont perdus et les objets légendaires ne se fusionnent pas.`,
        `Fusion en série : jusqu’à ${GD.FUSION.SERIES} fusions d’un coup pour une rareté, avec des objets tirés au hasard (jamais les objets portés, favoris, en vente ou dans une tenue enregistrée) ; elle s’arrête quand il n’y a plus assez d’objets ou de Grêlons.`,
        `Effets secondaires : à partir de la rareté rare, chaque pièce reçoit ${(me.mysticFound ? GD.RARITIES : visible).map((r, i) => GD.AFFIX_COUNT[i] ? `${GD.AFFIX_COUNT[i]} (${r.name.toLowerCase()})` : '').filter(Boolean).join(', ')} effet(s) tiré(s) au hasard : ${Object.values(GD.AFFIXES).map((a) => a.name.toLowerCase()).join(', ')}. Leur valeur varie un peu d’un objet à l’autre : deux objets du même modèle sont différents. Plafonds : vol de vie ${Math.round(GD.AFFIXES.leech.cap * 100)} %, dégâts aux boss ${Math.round(GD.AFFIXES.bossDmg.cap * 100)} %, portée ${Math.round(GD.AFFIXES.range.cap * 100)} %, récolte ${Math.round(GD.AFFIXES.harvest.cap * 100)} %, PV des invocations ${Math.round(GD.AFFIXES.summonHp.cap * 100)} %. Un effet qui ne sert à rien à ta classe actuelle (PV des invocations sans invocation ni familier, charge de l’ultime sans ultime) est grisé avec la mention « ${OFF_TXT} ».`,
        `🔄 Réenchanter (forge, bouton 🔄 d’une ligne d’effet secondaire) : remplace un effet secondaire par un autre, au choix parmi ${GD.REENCHANT.CHOICES}, tirés parmi les effets que l’objet n’a pas (ceux utiles à ta classe d’abord), de même qualité ; tu peux aussi garder l’ancien. Les niveaux de forge de la ligne passent au nouvel effet. Une seule ligne par objet : la première réenchantée est la seule qui peut encore changer. Prix : ${GD.REENCHANT.gold} Grêlons et ${GD.REENCHANT.shards} éclats × rang (un légendaire : ${GD.reenchantCost({ r: 4 }).gold} Grêlons et ${GD.reenchantCost({ r: 4 }).shards} éclats), ×${String(GD.REENCHANT.GROW).replace('.', ',')} à chaque nouvel essai sur le même objet ; payé au tirage, les choix restent proposés jusqu’à ta décision.`,
        `💍 Bijou (6e emplacement) : pas de statistiques, seulement des effets secondaires (${(me.mysticFound ? GD.RARITIES : visible).map((r, i) => GD.JEWEL_AFFIX_COUNT[i]).join(' / ')} selon la rareté). Chaque set a son bijou (6e pièce du set) ; les bijoux universels (anneau, amulette) n’ont pas de set mais leurs effets sont ${Math.round((GD.JEWEL_AFFIX_MUL - 1) * 100)} % plus forts.`,
        'La puissance ⚜ d’un objet résume ses statistiques et ses effets secondaires : une rareté plus haute est toujours plus puissante, quel que soit le modèle.',
        '⭐ Favori : un objet favori ne peut être ni recyclé ni fusionné. 👔 Tenues : enregistre jusqu’à 3 équipements complets et remets-les d’un clic (pratique après une reconversion ou pour changer de rôle).',
        '📚 Collection : l’onglet Collection montre toutes les pièces, trouvées ou non, avec la meilleure rareté obtenue ; compléter un set débloque un succès et son titre.',
        'Sur le stream, un héros qui porte du légendaire a une aura dorée, et du mystique une aura irisée.'])),
      sec('🏪 Place marchande', ul([
        'Mets tes objets en vente au prix que tu veux en Grêlons, éventuellement réservés à un joueur précis.',
        'Offre un objet à un autre joueur, ou propose-lui un échange : ton objet (+ des Grêlons si tu veux) contre un des siens.',
        'Un objet en vente ou proposé en échange ne peut pas être porté ni recyclé. Tu peux annuler à tout moment.'])),
      sec('💎 Raretés', el('p', {}, 'La rareté multiplie les bonus de l’objet et change son apparence. En mode daltonien (⚙️ Affichage), chaque rareté a aussi sa forme et sa lettre.'),
        table(['Rareté', 'Probabilité', 'Bonus', 'Recyclage'], [
          ...(me.mysticFound ? GD.RARITIES : visible).map((r) => [el('b', { style: `color:${r.color}` }, `${r.sym} ${r.letter} · ${r.name}`), fmtPct(r.p), `×${r.mult}`, [hail(), String(GD.recycleValue(GD.RARITIES.indexOf(r)))]])])),
      sec('🛡️ Sets d’équipement', el('p', {}, 'Il y a 6 emplacements : casque, torse, pantalon, chaussures, arme et bijou. Chaque famille de classes a son set (6 pièces : 4 pièces d’armure, l’arme et un bijou), et 3 sets universels (6 pièces) sont portables par toutes les classes : leur arme prend la forme de l’arme de ta classe. 4 sets de boss 🎁, plus puissants, ne s’obtiennent que sur les boss de la défense de tour. Le Paysan a aussi ses propres armes (Milicien, Pèlerin). Porter 2, 4 ou 6 pièces d’un même set donne des bonus, quelle que soit leur rareté, et les 6 pièces débloquent un effet spécial.'),
        table(['Set', 'Classes', 'Bonus'], Object.values(GD.SETS).map((s) => [el('b', {}, s.name), (s.families ? s.families.map((f) => GD.CLASSES[f].name).join(', ') : 'Toutes') + (s.boss ? ' (butin de boss)' : ''),
          el('div', {}, ...(Object.keys(s.bonus).length ? Object.entries(s.bonus).map(([n, b]) => el('div', {}, `${n} pièces : ${bonusLine(b)}`)) : [el('span', { class: 'muted' }, s.jewel ? 'Bijoux : pas de bonus de set' : 'Arme seule')]))]))),
      sec('🏠 Habitations', ul([
        'Un héros mort ne réapparaît pas : seul un vote « Résurrection » de l’équipe (proposé quand il y a au moins un mort) relève un héros mort au hasard, à 60 % de ses PV. Il continue de gagner les récompenses jusqu’à la fin de la partie.',
        `En bataille, chaque héros a son habitation, du type de sa classe (${GD.BALANCE.BUILDINGS_PER_CLASS} par classe au maximum ; au-delà, elle est partagée et les PV s’additionnent).`,
        'Entre les manches, chaque héros s’y soigne. Si elle est détruite, plus de soin jusqu’à la fin de la partie.',
        `Une reconversion remet les améliorations d’habitation à zéro et rembourse ${Math.round(GD.HOUSE_RESPEC_REFUND * 100)} % des Grêlons dépensés.`,
        'Onglet « Amélioration de bâtiment » : PV, puissance de soin (moyenne des occupants si partagée) et une amélioration spéciale par classe : ' + Object.entries(GD.HOUSE_SPECIALS).map(([f, sp]) => `${sp.icon} ${sp.name} (${GD.CLASSES[f].name})`).join(', ') + '.'])),
      sec('🗳️ Votes d’équipe', el('p', {}, `Toutes les ${voteEvery} manches, pendant la manche, les héros (et le chat Twitch) votent pour dépenser les ressources de l’équipe (🪨 pierre, 🪵 bois, 🫐 baies, récoltées sur la carte). Le vote reste ouvert pendant l’entracte ; l’option la plus votée est appliquée au début de la manche suivante :`),
        el('p', {}, 'Le premier vote choisit la spécialisation de la tour (gratuit). Ensuite, chaque vote propose 2 de ses 8 améliorations et le Pacte de sang (remplacé par la Résurrection s’il y a un mort). Si l’équipe ne peut payer aucune des deux améliorations, « Économiser » est aussi proposé. Seuls les joueurs et le chat votent (pas les bots ni les recrues) ; sans aucun vote, un choix payable est tiré au hasard (jamais le Pacte de sang).'),
        ...Object.entries(GD.TOWER_SPECS).map(([k, T]) => el('div', {}, el('b', { style: `color:${T.color}` }, `${T.icon} ${T.name}`), ` — ${T.desc}`,
          ul(Object.values(GD.UPGRADES).filter((u) => u.tower === k).map((u) => `${u.icon} ${u.name} : ${u.desc} (${u.max} niv.)`)))),
        ul([`${GD.UPGRADES.pact.icon} ${GD.UPGRADES.pact.name} : ${GD.UPGRADES.pact.desc}`, `${GD.UPGRADES.nature.icon} ${GD.UPGRADES.nature.name} (proposée au hasard quand la carte a été récoltée) : ${GD.UPGRADES.nature.desc}`, `${GD.UPGRADES.revive.icon} ${GD.UPGRADES.revive.name} : ${GD.UPGRADES.revive.desc} (coûte des baies)`, `${GD.UPGRADES.save.icon} ${GD.UPGRADES.save.name} (quand l’équipe ne peut rien payer) : ${GD.UPGRADES.save.desc}`])),
      sec('👹 Boss et 🤝 combos', ul([
        `🩸 Plaie maudite : tant qu’un boss est en vie, tous les soins des héros sont réduits de ${Math.round(GD.BALANCE.BOSS_HEAL_CUT * 100)} % (Mage de soin, vol de vie, parade, aura, combos, tour de soin).`,
        'Les boss annoncent leurs grosses attaques au sol : une zone rouge (cercle, anneau, souffle, fissures, couloir de charge, chutes venues du ciel) qui se remplit de la couleur de l’attaque, puis devient blanche juste avant l’impact. Sors de la zone à temps : c’est une esquive (moment fort et succès). Ton héros le fait tout seul selon son IA (« 🤸 Esquiver le boss » : toujours, seulement si blessé, ou jamais) ; en contrôle manuel, une roulade au bon moment protège aussi.',
        'À la moitié de ses PV, un boss s’enrage : il pousse un cri qui repousse les héros proches, devient plus rapide et attaque plus souvent… avec de nouvelles surprises. Une encoche dorée sur sa barre de vie marque ce moment.',
        `Combos : deux héros proches l’un de l’autre (sauf Paysan), avec des monstres autour, déclenchent un effet commun selon leurs classes — ${Object.keys(GD.COMBOS).length} combos. Chaque duo une fois toutes les ${GD.COMBO.PAIR_CD} s, chaque héros au plus une fois toutes les ${GD.COMBO.HERO_CD} s. Reste près de tes coéquipiers !`,
        ...Object.values(GD.COMBOS).map((c) => `${c.icon} ${c.name} (${GD.CLASSES[c.a].name} + ${GD.CLASSES[c.b].name}) : ${c.desc}`)])),
      sec('🌟 MVP de la manche', ul([
        'Entre deux manches, l’entracte dure 15 s (30 s avant une manche de boss). Le stream y montre le MVP de la manche : le joueur qui a fait le plus de dégâts (invocations, venin de l’Alchimiste et PV restants des monstres envoûtés par l’Enchanteresse compris), le meilleur soigneur et le meilleur récolteur (à partir de 2 joueurs ; les bots ne comptent pas). L’écran de fin montre les moments forts de la partie.',
      ])),
      sec('📅 Du jour : quêtes et défis', ul([
        `Chaque jour à minuit (heure de Paris), 3 nouvelles quêtes (une par catégorie : défense de tour, expéditions, autour du jeu), ${GD.QUESTS.REWARD.day.gold} Grêlons chacune, +${GD.QUESTS.REWARD.all.glacons} glaçon pour les 3. Chaque lundi, une quête de la semaine plus longue (${GD.QUESTS.REWARD.week.gold} Grêlons + ${GD.QUESTS.REWARD.week.glacons} glaçons). Une quête pas finie peut être changée une fois par jour ; une quête finie mais oubliée est récupérée toute seule le lendemain.`,
        'Défis du jour : une expédition et une partie de Bastion identiques pour tout le monde (même graine). Expédition : même zone, mêmes salles, même arme et même héros (améliorations imposées, sans familier), avec une contrainte. Bastion : même zone, même carte et même arsenal (7 bâtiments imposés, une spécialisation chacun, quels que soient tes plans), une contrainte (moins d’or, tour fragile, sans vente, tour limitée au niveau 5…) et des vagues du jour (nuée, géants, cuirassés…).',
        `Un seul essai par défi et par jour, gratuit (ni énergie, ni Grêlons). Score : la salle atteinte ou la manche survécue (mode infini compris), puis les monstres vaincus. Le classement ferme à minuit : 🥇 ${GD.DAILY.PODIUM[0].gold} Grêlons + ${GD.DAILY.PODIUM[0].glacons} glaçon, 🥈 ${GD.DAILY.PODIUM[1].gold}, 🥉 ${GD.DAILY.PODIUM[2].gold} (une place ne rapporte que si elle bat au moins un autre joueur). Le défi ne compte pas pour les records des expéditions et du Bastion, ni pour les plans.`
      ])),
      // pas de détails sur l'évolution du terrain ni sur les boss : c'est une surprise pour les joueurs
      sec('🌍 Le monde', el('p', {}, 'Le monde autour de la tour ne restera pas longtemps paisible… À vous de découvrir ce qui vous attend.'))
    );
  }

  /* ============================== IA ============================== */
  const AI_TITLES = { stance: '🗺️ Posture', zone: '🧭 Côté à garder', target: '🎯 Cible prioritaire', ult: '✨ Utilisation de l’ultime', dodge: '🤸 Esquiver le boss' };
  // IA en direct (onglet Bataille, pendant une partie) : menus compacts, reconstruits seulement si l'IA change
  let liveAISig = '';
  function renderLiveAI() {
    const box = $('#liveAI');
    if (!box || !me) return;
    const sig = JSON.stringify(me.ai);
    if (sig === liveAISig && box.childElementCount) return;
    liveAISig = sig;
    const O = GD.AI_OPTIONS;
    box.replaceChildren(...Object.keys(AI_TITLES).filter((k) => O[k]).map((key) => el('label', { class: 'live-ai-row' },
      el('span', { class: 'small' }, AI_TITLES[key]),
      el('select', { onchange: (e) => saveAI(key, e.target.value) }, ...Object.entries(O[key]).map(([val, label]) =>
        el('option', { value: val, selected: String(me.ai[key]) === String(val) }, label))))));
  }
  function renderAI() {
    const O = GD.AI_OPTIONS;
    $('#aiForm').replaceChildren(...Object.keys(AI_TITLES).filter((k) => O[k]).map((key) => el('div', {},
      el('h3', {}, AI_TITLES[key]),
      el('div', { class: 'radio-group' }, ...Object.entries(O[key]).map(([val, label]) => el('label', {},
        el('input', { type: 'radio', name: 'ai_' + key, value: val, checked: String(me.ai[key]) === String(val), onchange: () => saveAI(key, val) }), label)))
    )));
  }
  async function saveAI(key, val) {
    try {
      setUser((await api('/api/me/ai', { method: 'PUT', body: { [key]: val } })).user);
      $('#aiNotice').textContent = 'IA mise à jour ✓';
      if ($('[data-view="ai"]').classList.contains('hidden')) toast('🧠 IA mise à jour ✓');
      setTimeout(() => ($('#aiNotice').textContent = ''), 1500);
    } catch (e) { toast(e.message); }
  }

  /* ============================== Classement & compte ============================== */
  // Classement du Bastion (même liste que l'accueil de l'onglet Bastion) : une zone à la fois
  let bsLadder = null, bsLadderZone = Object.keys(GD.BASTION.ZONES)[0];
  function renderBsLadder() {
    if (!bsLadder) return;
    $('#ldBsTabs').replaceChildren(...Object.entries(GD.BASTION.ZONES).map(([k, Z]) => el('button', { class: 'small' + (bsLadderZone === k ? ' active' : ''), onclick: () => { bsLadderZone = k; renderBsLadder(); } }, `${Z.icon} ${Z.name}`)));
    const rows = bsLadder[bsLadderZone] || [];
    $('#ldBastion').replaceChildren(
      el('tr', {}, el('th', {}, '#'), el('th', {}, 'Pseudo'), el('th', {}, 'Meilleure manche'), el('th', {}, 'Victoires')),
      ...(rows.length ? rows.map((r, i) => el('tr', {}, el('td', {}, i + 1), el('td', {}, PlayerCard.link(r.pseudo), r.title ? el('div', { class: 'tiny ach-title' }, `« ${r.title} »`) : ''), el('td', {}, r.wave), el('td', {}, r.wins)))
        : [el('tr', {}, el('td', { colspan: 4, class: 'muted' }, 'Personne n’a encore joué dans cette zone.'))]));
  }
  // Classement des expéditions : meilleure salle par zone
  let miniLadder = null, miniLadderMode = Object.keys(GD.MINI.MODES)[0];
  function renderMiniLadder() {
    if (!miniLadder) return;
    $('#ldMiniTabs').replaceChildren(...Object.entries(GD.MINI.MODES).map(([k, M]) => el('button', { class: 'small' + (miniLadderMode === k ? ' active' : ''), onclick: () => { miniLadderMode = k; renderMiniLadder(); } }, `${M.icon} ${M.name}`)));
    const rows = miniLadder[miniLadderMode] || [];
    // spécialité de chaque zone : gemmes trouvées (caverne), arbres abattus (forêt), lapins rattrapés (clairière)
    const spec = { mine: '💎 Gemmes', foret: '🪓 Arbres abattus', champ: '🐰 Lapins rattrapés' }[miniLadderMode];
    $('#ldMini').replaceChildren(
      el('tr', {}, el('th', {}, '#'), el('th', {}, 'Pseudo'), el('th', {}, 'Meilleure salle'), el('th', {}, spec), el('th', {}, 'Expéditions')),
      ...(rows.length ? rows.map((r, i) => el('tr', {}, el('td', {}, i + 1), el('td', {}, PlayerCard.link(r.pseudo), r.title ? el('div', { class: 'tiny ach-title' }, `« ${r.title} »`) : ''), el('td', {}, r.room), el('td', {}, r.spec || 0), el('td', {}, r.runs)))
        : [el('tr', {}, el('td', { colspan: 5, class: 'muted' }, 'Personne n’a encore exploré cette zone.'))]));
  }
  async function loadLadder() {
    api('/api/bastion/ladder').then((d) => { bsLadder = d.ladder; renderBsLadder(); }).catch(() => {});
    api('/api/mini/ladder').then((d) => { miniLadder = d.ladder; renderMiniLadder(); }).catch(() => {});
    const { top } = await api('/api/leaderboard');
    $('#ladder').replaceChildren(
      el('tr', {}, el('th', {}, '#'), el('th', {}, 'Pseudo'), el('th', {}, 'Classe'), el('th', {}, 'Niveau'), el('th', {}, 'Meilleure manche'), el('th', {}, 'Éliminations')),
      ...top.map((u, i) => el('tr', {}, el('td', {}, i + 1), el('td', {}, PlayerCard.link(u.pseudo), u.title ? el('div', { class: 'tiny ach-title' }, `« ${u.title} »`) : ''), el('td', { style: `color:${GD.CLASSES[u.cls].color}` }, GD.CLASSES[u.cls].name), el('td', {}, u.level), el('td', {}, u.bestWave), el('td', {}, u.kills)))
    );
  }

  /* ---------- Liaison Twitch ---------- */
  let twitchChannel = 'hyoneko_', twitchOk = true; // twitchOk : le serveur lit bien le chat Twitch
  fetch('/api/info').then((r) => r.json()).then((d) => { twitchOk = d.twitchOk !== false; if (d.twitch) { twitchChannel = d.twitch; if (me) renderTwitch(); } renderSubRewards(d); renderPlan(d.run); }).catch(() => {});
  // Onglet Compte : ce que rapportent les abonnements Twitch
  function renderSubRewards(d) {
    const sub = d.subGrelons || 0, gift = d.giftGrelons || 0;
    const row = (icon, label, amount, note) => el('div', { class: 'reward-line' }, el('span', {}, `${icon} ${label}`, note ? el('div', { class: 'tiny muted' }, note) : ''), el('b', {}, hail(), ` ${amount} Grêlons`));
    const glaces = (n) => Math.floor(n / GD.GLACONS.PRICE);
    $('#subRewards').replaceChildren(el('div', { class: 'reward-list' },
      row('⭐', 'Abonnement palier 1 ou Prime', sub, `Réabonnements compris · soit ${glaces(sub)} glaçon(s)`),
      row('⭐⭐', 'Abonnement palier 2', sub * 2, '×2'),
      row('⭐⭐⭐', 'Abonnement palier 3', sub * 5, '×5'),
      row('🎁', 'Abonnement offert à quelqu’un', gift, 'Par abonnement offert, pour celui qui l’offre (même multiplicateur selon le palier)')),
      el('p', { class: 'small muted', style: 'margin-top:8px' }, 'Pas encore lié ? Tes Grêlons sont mis de côté et versés dès que tu lies ton compte Twitch ci-dessus (!lier CODE). Les dons anonymes ne rapportent rien.'));
  }
  let twitchCode = null;
  function renderTwitch() {
    $('#twitchLink').textContent = `twitch.tv/${twitchChannel}`;
    $('#twitchLink').href = `https://twitch.tv/${twitchChannel}`;
    if (me.twitchName) {
      $('#twitchState').replaceChildren(el('p', {}, '✅ Lié au compte Twitch ', el('b', {}, me.twitchName), '. Tape ', el('b', {}, '!join'), ' dans le chat pour rejoindre une bataille.'),
        el('button', { class: 'small', onclick: async () => { if (await ask('Ton compte ne sera plus lié à ton pseudo Twitch.', { title: 'Délier ton compte Twitch ?', ok: 'Délier', danger: true })) setUser((await api('/api/me/twitch/unlink', { method: 'POST' })).user); } }, 'Délier'));
      return;
    }
    $('#twitchState').replaceChildren(
      twitchOk ? '' : el('p', { class: 'bs-lock' }, '⚠️ Le jeu n’est pas connecté au chat Twitch en ce moment : la commande !lier ne sera pas lue. Préviens le streamer (page d’administration, encart Twitch).'),
      twitchCode ? el('p', { class: 'twitch-code' }, 'Tape ', el('b', {}, `!lier ${twitchCode}`), ` dans le chat de `, el('a', { href: `https://twitch.tv/${twitchChannel}`, target: '_blank', rel: 'noopener' }, `twitch.tv/${twitchChannel}`), ' (code valable 10 minutes ; s’il est refusé, le jeu le dit dans le fil du stream). Cette page se met à jour toute seule.') : '',
      el('button', { class: 'primary', onclick: async () => { const d = await api('/api/me/twitch/code', { method: 'POST' }); twitchCode = d.code; twitchChannel = d.channel; twitchOk = d.ok !== false; renderTwitch(); } }, twitchCode ? 'Nouveau code' : '🔗 Lier mon compte Twitch'));
  }

  /* ============================== Succès et titres ============================== */
  // Succès déjà vus (pastille de l'onglet), retenus dans le navigateur
  let achFilter = 'tous';
  const achSeenKey = () => `achSeen:${me.id}`;
  function achSeen() { try { return new Set(JSON.parse(localStorage.getItem(achSeenKey()) || '[]')); } catch (e) { return new Set(); } }
  function markAchSeen() { if (!me || !me.ach) return; try { localStorage.setItem(achSeenKey(), JSON.stringify(Object.keys(me.ach.done))); } catch (e) { /* */ } }
  const fmtN = (n) => String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  async function setTitle(id) {
    try { setUser((await api('/api/me/title', { body: { id } })).user); toast(id ? 'Titre équipé ✓' : 'Titre retiré'); } catch (e) { toast(e.message); }
  }
  // succès débloqués dont la récompense n'est pas encore récupérée (les plus récents d'abord)
  function achUnclaimed() {
    const S = me && me.ach;
    if (!S) return [];
    const got = S.got || {};
    return GD.ACHIEVEMENTS.filter((a) => S.done[a.id] && !got[a.id]).sort((a, b) => S.done[b.id] - S.done[a.id]);
  }
  const sumRewards = (list) => list.reduce((t, a) => ({ gold: t.gold + (a.reward.gold || 0), glacons: t.glacons + (a.reward.glacons || 0), egg: t.egg + (a.reward.egg || 0) }), { gold: 0, glacons: 0, egg: 0 });
  const rewardChip = (r, extra) => el('span', { class: 'ach-reward' + (extra ? ' ' + extra : ''), title: r.egg ? 'Œuf mystère : un familier de n’importe quelle zone, avec des probabilités de rareté démultipliées, prêt à éclore (onglet Expéditions)' : '' },
    '🎁 ', r.gold ? [hail(), ` ${r.gold}`] : '', r.glacons ? `${r.gold ? ' + ' : ''}🧊 ${r.glacons}` : '', r.egg ? ` + ✨🥚${r.egg > 1 ? ' ×' + r.egg : ''}` : '');
  let claiming = false;
  async function claimAch(id) {
    if (claiming) return;
    claiming = true;
    try {
      const d = await api('/api/me/ach/claim', { body: { id } });
      if (window.GameAudio) window.GameAudio.sfx('open');
      toast(`🎁 ${d.reward.n > 1 ? `${d.reward.n} récompenses récupérées` : 'Récompense récupérée'} : +${GD.achRewardText(d.reward)} !${d.reward.egg || d.reward.petEgg ? ` ${d.reward.egg ? 'L’œuf mystère' : 'L’œuf'} t’attend dans les familiers (onglet Expéditions) : il peut éclore tout de suite.` : ''}`);
      setUser(d.user);
    } catch (e) { toast(e.message); } finally { claiming = false; }
  }
  // bandeau du haut de page : visible tant qu'il reste des récompenses de succès à récupérer
  function renderAchBanner(list) {
    const b = $('#achBanner');
    if (!b) return;
    let hidden = [];
    try { hidden = JSON.parse(localStorage.getItem('achBannerHidden') || '[]'); } catch (e) { /* */ }
    const show = list.length && list.some((x) => !hidden.includes(x.id)); // refermé : revient seulement pour un nouveau succès
    b.classList.toggle('hidden', !show);
    if (!show) { b.replaceChildren(); return; }
    const a = list[0], tot = sumRewards(list);
    b.replaceChildren(
      el('span', { class: 'ach-banner-icon' }, a.icon),
      el('div', { class: 'ach-banner-text' },
        el('b', {}, list.length > 1 ? `${list.length} nouveaux succès` : 'Nouveau succès'), ' : ',
        el('span', { class: 'small' }, list.slice(0, 2).map((x) => x.name).join(' · ') + (list.length > 2 ? ' …' : '')), ' ', rewardChip(tot)),
      el('button', { class: 'small', onclick: () => $('#tabs [data-tab="ach"]').click() }, 'Voir'),
      el('button', { class: 'small primary', onclick: () => claimAch('tous') }, list.length > 1 ? '🎁 Tout récupérer' : '🎁 Récupérer'),
      el('button', { class: 'small ach-banner-x', title: 'Masquer (revient au prochain succès)', onclick: () => {
        try { localStorage.setItem('achBannerHidden', JSON.stringify(list.map((x) => x.id))); } catch (e) { /* */ }
        b.classList.add('hidden');
      } }, '✖'));
  }

  function renderAch() {
    const root = $('#achRoot');
    if (!root || !me || !me.ach) return;
    const S = me.ach, done = S.done || {}, got = S.got || {}, n = Object.keys(done).length;
    // succès d'un jeu retiré (legacy : les paris) : affichés seulement s'ils sont débloqués
    const all = GD.ACHIEVEMENTS.filter((a) => !a.legacy || done[a.id]);
    // pastille et bandeau : récompenses à récupérer
    const fresh = achUnclaimed();
    $('#achBadge').textContent = fresh.length; $('#achBadge').classList.toggle('hidden', !fresh.length);
    renderAchBanner(fresh);
    const cur = S.title && all.find((a) => a.id === S.title);
    const card = (a) => {
      const ok = !!done[a.id], hidden = a.hidden && !ok, v = S.v[a.stat] || 0, pct = Math.max(0, Math.min(100, (100 * v) / a.goal));
      const worn = S.title === a.id, isNew = ok && !got[a.id];
      return el('div', { class: 'ach-card' + (ok ? ' done' : '') + (hidden ? ' secret' : '') + (isNew ? ' fresh' : '') },
        isNew ? el('span', { class: 'ach-new' }, 'NOUVEAU') : '',
        el('div', { class: 'ach-icon' }, hidden ? '❔' : a.icon),
        el('div', { class: 'ach-body' },
          el('b', {}, hidden ? 'Succès secret' : a.name),
          el('div', { class: 'small muted' }, hidden ? '???' : a.desc),
          ok ? el('div', { class: 'tiny muted' }, `✓ Débloqué le ${new Date(done[a.id]).toLocaleDateString('fr-FR')}`)
            : el('div', { class: 'ach-prog' }, el('div', { class: 'bar' }, el('span', { style: `width:${pct}%` })), el('span', { class: 'tiny muted' }, `${fmtN(Math.min(v, a.goal))} / ${fmtN(a.goal)}`)),
          el('div', { class: 'ach-title-line' },
            hidden ? rewardChip({ gold: 0, glacons: 0 }, 'locked') : rewardChip(a.reward, ok ? (isNew ? '' : 'got') : 'locked'),
            isNew ? el('button', { class: 'small primary ach-claim', onclick: () => claimAch(a.id) }, 'Récupérer')
              : ok ? el('span', { class: 'tiny muted' }, '✓ récupérée') : ''),
          el('div', { class: 'ach-title-line' },
            el('span', { class: 'ach-title' + (ok ? '' : ' locked') }, hidden ? '🏷️ « ??? »' : `🏷️ « ${a.title} »`),
            ok ? el('button', { class: 'small' + (worn ? ' primary' : ''), onclick: () => setTitle(worn ? null : a.id) }, worn ? '✓ Équipé' : 'Équiper') : '')));
    };
    const keep = (a) => (achFilter === 'faits' ? !!done[a.id] : achFilter === 'afaire' ? !done[a.id] : true);
    const filterBtn = (k, label) => el('button', { class: 'small' + (achFilter === k ? ' selected' : ''), onclick: () => { achFilter = k; renderAch(); } }, label);
    root.replaceChildren(
      el('div', { class: 'panel' },
        el('h2', {}, '🏅 Succès et titres'),
        el('div', { class: 'row ach-head' },
          el('div', { class: 'ach-count' }, el('b', {}, `${n} / ${all.length}`), el('span', { class: 'small muted' }, ' succès débloqués'),
            el('div', { class: 'bar gold' }, el('span', { style: `width:${(100 * n) / all.length}%` }))),
          el('span', { class: 'spacer' }),
          el('div', {}, el('span', { class: 'small muted' }, 'Titre affiché : '), cur ? el('b', { class: 'ach-title' }, `« ${cur.title} »`) : el('span', { class: 'muted' }, 'aucun'),
            cur ? el('button', { class: 'small', style: 'margin-left:8px', onclick: () => setTitle(null) }, 'Retirer') : '')),
        el('p', { class: 'small muted' }, 'Chaque succès rapporte une récompense (Grêlons, et des glaçons pour les plus difficiles) et débloque un titre. Le titre équipé s’affiche au-dessus de ton héros sur le stream, dans le classement et en haut de ta page.'),
        el('div', { class: 'row' }, filterBtn('tous', 'Tous'), filterBtn('faits', '✓ Débloqués'), filterBtn('afaire', 'À débloquer'))),
      // nouveaux succès : en haut, en surbrillance, jusqu'à ce que la récompense soit récupérée
      fresh.length ? el('div', { class: 'panel ach-fresh-panel' },
        el('div', { class: 'row' }, el('h3', { class: 'ach-cat', style: 'margin:0' }, `🎉 Nouveaux succès (${fresh.length})`), el('span', { class: 'spacer' }),
          rewardChip(sumRewards(fresh)), el('button', { class: 'primary', onclick: () => claimAch('tous') }, fresh.length > 1 ? '🎁 Tout récupérer' : '🎁 Récupérer')),
        el('div', { class: 'ach-grid', style: 'margin-top:10px' }, ...fresh.map(card))) : '',
      ...Object.entries(GD.ACH_CATS).map(([cat, C]) => {
        const list = all.filter((a) => a.cat === cat), got = list.filter((a) => done[a.id]).length, shown = list.filter(keep);
        if (!shown.length) return '';
        return el('div', { class: 'panel' }, el('h3', { class: 'ach-cat' }, `${C.icon} ${C.name}`, el('span', { class: 'small muted' }, ` · ${got} / ${list.length}`)),
          el('div', { class: 'ach-grid' }, ...shown.map(card)));
      }));
  }

  function renderStats() {
    renderTwitch();
    const s = me.stats;
    $('#myStats').replaceChildren(...[['Parties', s.runs], ['Meilleure manche', s.bestWave], ['Éliminations', s.kills], ['Boss vaincus', s.bossKills], ['Morts', s.deaths], ['Grêlons 🧊', me.gold]]
      .map(([k, v]) => el('div', { class: 'stat' }, el('b', {}, v), el('span', { class: 'small muted' }, k))));
  }

  $('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#pwError').textContent = ''; $('#pwOk').textContent = '';
    try { await api('/api/me/password', { body: { current: $('#pwCur').value, next: $('#pwNew').value } }); $('#pwOk').textContent = 'Mot de passe modifié ✓'; e.target.reset(); }
    catch (err) { $('#pwError').textContent = err.message; }
  });

  // rafraîchit le profil (XP, Grêlons) régulièrement pendant la bataille
  setInterval(async () => {
    if (!me || document.hidden) return;
    try {
      const d = await api('/api/me');
      if (forgetAfterReset(d.user)) { location.reload(); return; } // réinitialisé pendant qu'il était sur la page
      const changed = d.user.level !== me.level || d.user.cls !== me.cls;
      me = d.user;
      if (!changed) renderEquip();
      if (!changed) renderAttrs();
      $('#hdrLevel').textContent = `Niv. ${me.level}`;
      $('#xpBar').style.width = `${(100 * me.xp) / me.xpNext}%`;
      $('#xpLabel').textContent = `${me.xp} / ${me.xpNext} XP`;
      if (changed) renderAll();
    } catch (e) { /* hors ligne */ }
  }, 5000);
})();
