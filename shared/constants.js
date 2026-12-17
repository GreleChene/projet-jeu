/*
 * Données partagées serveur / navigateur.
 * Source unique de vérité pour les classes, armures, monstres, palette graphique…
 * (UMD : utilisable via require() côté Node et via <script> côté navigateur -> window.GameData)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GameData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WORLD = { W: 1920, H: 1080, CX: 960, CY: 540, TOWER_R: 64, TILE: 40 };
  // Dézoom du stream pendant les vagues : les monstres apparaissent au bord de cette vue élargie (dans la brume)
  WORLD.WAVE_ZOOM = 0.75;
  WORLD.SPAWN_MX = Math.round((WORLD.W / WORLD.WAVE_ZOOM - WORLD.W) / 2); // marge horizontale visible au-delà de la carte
  WORLD.SPAWN_MY = Math.round((WORLD.H / WORLD.WAVE_ZOOM - WORLD.H) / 2); // marge verticale

  /* ------------------------------------------------------------------ */
  /* Palette : TOUTES les couleurs du jeu viennent d'ici (cohérence).    */
  /* Style : aplats + contour sombre unique (OUTLINE), ombre portée douce */
  /* ------------------------------------------------------------------ */
  const PALETTE = {
    outline: '#1d1626',
    shadow: 'rgba(20,12,30,0.28)',
    ui: { bg: '#15111c', panel: '#221b2d', panel2: '#2c2339', border: '#4a3b5e', text: '#f3ead7', muted: '#a596b8', gold: '#f2c14e', danger: '#e2504c', ok: '#6cc86a', accent: '#8f6bd9' },
    stone: ['#8d8597', '#6e6679', '#524b5d', '#3c3546'],
    wood: ['#a8703f', '#83532c', '#5e3a1f'],
    // 5 teintes naturelles puis 5 teintes fantaisie (orange, rouge, bleu, vert, violet)
    skin: ['#f6d2b0', '#e2ab7f', '#bf8358', '#8e5a37', '#5d3a24', '#f0904a', '#d9503f', '#6a9ae8', '#7cc46a', '#a07ad8'],
    hair: ['#2b1d14', '#6b3f1f', '#c88a3a', '#e8d27a', '#b7b0a8', '#a23b2a'],
    capes: ['#c0392b', '#2f6fd1', '#2e9e57', '#8e44ad', '#e67e22', '#f1c40f', '#16a2a8', '#d35d9c', '#ecf0f1', '#34495e'],
    biome: {
      prairie: { ground: ['#69b847', '#6dbd4a', '#72c24d', '#66b444'], dark: '#3f7f2a', accent: ['#f7e463', '#f28cb1', '#ffffff', '#b58cf2'] },
      frost: { ground: ['#d3e3ee', '#d9e7f1', '#e0ecf4', '#cddfeb'], dark: '#7d9db8', accent: ['#9fd3ff', '#ffffff', '#6aa6d6'] },
      poison: { ground: ['#3e4b2b', '#42502d', '#3a4628', '#465530'], dark: '#1f2715', accent: ['#9dff3a', '#c6ff5e', '#58e01f', '#b14cff'] },
      fire: { ground: ['#3d2b27', '#432f29', '#382824', '#48312a'], dark: '#1c1210', accent: ['#ff7a1a', '#ffb02e', '#ff3d1a', '#ffd76a'] }
    },
    fx: { heal: '#7dff8a', poison: '#9dff3a', burn: '#ff7a1a', frost: '#9fd3ff', crit: '#ffd23f', shadow: '#5b4a7a', holy: '#ffe58a', xp: '#b58cf2' }
  };

  /* ------------------------------------------------------------------ */
  /* Classes                                                              */
  /* tier 0 = habitant, 1 = classe de base, 2 = spécialisation           */
  /* ------------------------------------------------------------------ */
  const CLASSES = {
    habitant: { name: 'Paysan', tier: 0, parent: null, color: '#b89b72', weapon: 'club', hp: 100, dmg: 8, range: 36, cd: 1.0, speed: 82, armor: 0, desc: 'Tout le monde commence ici, au centre de l’arbre. Un bâton, du courage.' },

    soldat: { name: 'Soldat', tier: 1, parent: 'habitant', guard: { r: 120, red: 0.1 }, color: '#c0392b', weapon: 'sword', shield: true, hp: 170, dmg: 12, range: 42, cd: 0.9, speed: 80, armor: 0.15, desc: 'Combattant au corps à corps, solide et fiable.' },
    paladin: { name: 'Paladin', tier: 2, parent: 'soldat', parry: { chance: 0.15, heal: 0.05 }, color: '#f2c14e', weapon: 'hammer', shield: true, hp: 240, dmg: 15, range: 46, cd: 0.95, speed: 78, armor: 0.25, ult: 'whirl', ultName: 'Tourbillon sacré', ultDesc: "Coup d'épée en cercle : 250% des dégâts à tous les ennemis autour.", desc: 'Rempart sacré du royaume.' },
    berserker: { name: 'Barbare', tier: 2, parent: 'soldat', color: '#a8322d', weapon: 'greataxe', hp: 225, dmg: 18, range: 46, cd: 0.95, speed: 84, armor: 0.12, rage: { max: 0.4, leech: 0.03 }, ult: 'frenzy', ultName: 'Frénésie', ultDesc: 'Pendant 8 s : +50 % de vitesse d’attaque, ne peut pas tomber sous 1 PV, chaque coup touche les ennemis proches. Ensuite ralenti 2 s.', desc: 'Plus il est blessé, plus il frappe fort (+40 % de dégâts sous 30 % de PV) ; se soigne de 3 % des dégâts infligés.' },
    chevalier: { name: 'Chevalier', tier: 2, parent: 'soldat', momentum: { dist: 150, mult: 2, stun: 0.5 }, color: '#2f6fd1', weapon: 'lance', shield: true, mount: 'horse', hp: 215, dmg: 17, range: 52, cd: 0.9, speed: 86, armor: 0.2, ult: 'charge', ultName: 'Charge héroïque', ultDesc: 'Charge en avant et inflige 200% de ses dégâts de base sur sa trajectoire.', desc: 'Lance au poing, toujours en première ligne. Monte à cheval (+16 % de vitesse) une fois l’ultime débloqué.' },

    mage: { name: 'Mage', tier: 1, parent: 'habitant', unstable: { every: 5, r: 60, mult: 0.8 }, color: '#8e44ad', weapon: 'staff', projectile: 'orb', hp: 90, dmg: 14, range: 260, cd: 1.2, speed: 75, armor: 0, desc: 'Lance des orbes arcaniques à distance.' },
    glace: { name: 'Mage de glace', tier: 2, parent: 'mage', color: '#6ec6ff', weapon: 'staff', projectile: 'ice', hp: 100, dmg: 15, range: 270, cd: 1.15, speed: 75, armor: 0.05, onHit: { slow: 0.35, dur: 1.5 }, ult: 'frostcone', ultName: 'Vague de froid', ultDesc: 'Cône glacial devant lui : 150 % des dégâts et gèle les ennemis 2,5 s.', desc: 'Ralentit tout ce qu’il touche.' },
    feu: { name: 'Mage de feu', tier: 2, parent: 'mage', color: '#ff6a1a', weapon: 'staff', projectile: 'fire', hp: 95, dmg: 18, range: 270, cd: 1.2, speed: 75, armor: 0.03, onHit: { burn: 0.25, dur: 3 }, ult: 'fireball', ultName: 'Boule de feu', ultDesc: 'Énorme boule de feu qui explose : 300 % des dégâts de base du héros en zone.', desc: 'Tout finit en cendres.' },
    soin: { name: 'Mage de soin', tier: 2, parent: 'mage', color: '#7dff8a', weapon: 'staff', projectile: 'holy', hp: 110, dmg: 10, range: 240, cd: 1.2, speed: 78, armor: 0.05, healer: true, heal: { pct: 0.07, dmg: 0.8, every: 3, ult: 0.4 }, ult: 'massheal', ultName: 'Bénédiction', ultDesc: 'Soigne tous les alliés de 40 % de leurs PV max.', desc: 'Soigne régulièrement l’allié le plus blessé.' },

    eleveur: { name: 'Éleveur', tier: 1, parent: 'habitant', color: '#2e9e57', weapon: 'whip', hp: 120, dmg: 9, range: 110, cd: 1.0, speed: 80, armor: 0.05, summons: { wolf: 1 }, desc: 'Combat aux côtés d’un loup apprivoisé.' },
    dompteur: { name: 'Dompteur', tier: 2, parent: 'eleveur', color: '#d98c3a', weapon: 'whip', hp: 150, dmg: 11, range: 120, cd: 1.0, speed: 80, armor: 0.08, pets: ['rat', 'wolf', 'bear'], extraPets: ['bear', 'wolf', 'rat'], ult: 'beastcall', ultName: 'Cri de la meute', ultDesc: 'Soigne ses bêtes et augmente leurs dégâts de 50 % pendant 10 s.', desc: 'Rats, loups et ours obéissent à sa voix (6 invocations au plus).' },
    fauconnier: { name: 'Fauconnier', tier: 2, parent: 'eleveur', color: '#b5835a', weapon: 'falcon', hp: 135, dmg: 11, range: 130, cd: 1.0, speed: 82, armor: 0.06, pets: ['pigeon', 'eagle', 'falcon'], extraPets: ['falcon', 'eagle', 'pigeon'], ult: 'hawkstorm', ultName: 'Nuée de rapaces', ultDesc: 'Ses oiseaux sont soignés et foncent sur les ennemis les plus proches : ils les aveuglent définitivement et font 50 % de dégâts en plus pendant 5 s.', desc: 'Ses pigeons harcèlent les ennemis, son aigle les marque (+100 % de dégâts reçus), ses faucons frappent fort (6 invocations au plus).' },
    necromancien: { name: 'Nécromancien', tier: 2, parent: 'eleveur', color: '#5b4a7a', weapon: 'scythe', hp: 130, dmg: 11, range: 140, cd: 1.0, speed: 78, armor: 0.05, pets: ['slime', 'zombie', 'skelarcher'], extraPets: ['skelarcher', 'zombie', 'slime'], ult: 'revive', ultName: 'Relève-toi', ultDesc: 'Ramène un allié mort à la vie avec 60 % de ses PV (sans allié mort : invoque 3 de ses créatures en renfort).', desc: 'Invoque slimes, zombies et squelettes archers (6 invocations au plus).' },

    archer: { name: 'Archer', tier: 1, parent: 'habitant', pierce: 2, color: '#27ae60', weapon: 'bow', projectile: 'arrow', hp: 100, dmg: 11, range: 340, cd: 0.9, speed: 85, armor: 0.02, desc: 'Tire de très loin.' },
    arbaletrier: { name: 'Arbalétrier', tier: 2, parent: 'archer', knock: 25, color: '#7f8c8d', weapon: 'crossbow', projectile: 'bolt', hp: 120, dmg: 17, range: 360, cd: 1.15, speed: 82, armor: 0.06, ult: 'rapidfire', ultName: 'Tir en rafale', ultDesc: 'Vitesse d’attaque ×3 pendant 6 s.', desc: 'Carreaux lourds, cadence implacable.' },
    trappeur: { name: 'Trappeur', tier: 2, parent: 'archer', color: '#6b8e23', weapon: 'shortbow', projectile: 'arrow', hp: 120, dmg: 13, range: 300, cd: 0.85, speed: 86, armor: 0.04, traps: { every: 6, max: 4, root: 2, mult: 3 }, ult: 'thorns', ultName: 'Champ de ronces', ultDesc: 'Zone de ronces géante pendant 10 s sur le flanc le plus menacé : monstres ralentis de 60 %.', desc: 'Pose des pièges à mâchoires qui immobilisent les monstres.' },
    arclong: { name: 'Arc long', tier: 2, parent: 'archer', farshot: { per: 20, max: 0.25 }, color: '#16a085', weapon: 'longbow', projectile: 'arrow', hp: 110, dmg: 15, range: 460, cd: 1.0, speed: 85, armor: 0.04, ult: 'tripleshot', ultName: 'Triple flèche', ultDesc: '3 flèches perforantes à 150% des dégâts de base.', desc: 'La plus longue portée du royaume.' },

    assassin: { name: 'Assassin', tier: 1, parent: 'habitant', backstab: 0.5, color: '#34495e', weapon: 'daggers', hp: 95, dmg: 15, range: 34, cd: 0.7, speed: 118, armor: 0.02, crit: 0.25, desc: 'Rapide, coups critiques fréquents.' },
    ombre: { name: 'Ombre', tier: 2, parent: 'assassin', color: '#5b4a7a', weapon: 'daggers', hp: 115, dmg: 18, range: 34, cd: 0.65, speed: 122, armor: 0.04, crit: 0.3, stealth: { every: 10, dur: 3 }, ult: 'smoke', ultName: 'Écran de fumée', ultDesc: 'Nuage de fumée : les alliés à l’intérieur deviennent invisibles pour les monstres.', desc: 'Disparaît toutes les 10 s.' },
    alchimiste: { name: 'Alchimiste', tier: 2, parent: 'assassin', color: '#7fd13b', weapon: 'flask', projectile: 'flask', hp: 110, dmg: 13, range: 210, cd: 0.9, speed: 112, armor: 0.03, crit: 0.2, venom: { max: 5, pct: 0.15, dur: 5, boss: 1.5 }, ult: 'acid', ultName: 'Pluie d’acide', ultDesc: '5 fioles sur les plus grands groupes : flaques d’acide pendant 6 s (3 doses de poison par seconde, +30 % de dégâts reçus).', desc: 'Ses fioles empoisonnent (jusqu’à 5 doses cumulées) ; poison renforcé contre les boss.' },
    fleche: { name: 'Flèche', tier: 2, parent: 'assassin', color: '#e74c3c', weapon: 'daggers', hp: 110, dmg: 19, range: 34, cd: 0.7, speed: 125, armor: 0.03, crit: 0.3, dash: { every: 6, range: 320 }, ult: 'chaindash', ultName: 'Danse mortelle', ultDesc: 'Dash critique derrière un ennemi ; s’il meurt, enchaîne sur un autre (5 fois au plus).', desc: 'Toutes les 6 s, surgit derrière l’ennemi le plus faible.' },


    menestrel: { name: 'Ménestrel', tier: 1, parent: 'habitant', color: '#d6457a', weapon: 'lute', projectile: 'note', pierce: 2, hp: 120, dmg: 9, range: 160, cd: 1.0, speed: 82, armor: 0.04, aura: { atkspd: 0.08, dmg: 0, r: 180 }, desc: 'Ses notes traversent les monstres ; les héros proches attaquent 8 % plus vite.' },
    troubadour: { name: 'Troubadour', tier: 2, parent: 'menestrel', color: '#ff9f43', weapon: 'lute', projectile: 'note', pierce: 3, hp: 140, dmg: 11, range: 170, cd: 0.95, speed: 82, armor: 0.05, aura: { atkspd: 0.12, dmg: 0.06, r: 200 }, ult: 'anthem', ultName: 'Hymne de bravoure', ultDesc: 'Pendant 8 s, tous les héros vivants ont +30 % de dégâts et +20 % de vitesse d’attaque (les hymnes ne se cumulent pas).', desc: 'Les héros proches attaquent 12 % plus vite et frappent 6 % plus fort.' },
    tambour: { name: 'Tambour de guerre', tier: 2, parent: 'menestrel', color: '#b5651d', weapon: 'drum', hp: 175, dmg: 11, range: 60, cd: 1.0, speed: 80, armor: 0.1, splash: 70, aura: { atkspd: 0.08, dmg: 0, r: 180 }, quake: { every: 7, r: 130, stun: 0.6, push: 45 }, ult: 'thunder', ultName: 'Roulement de tonnerre', ultDesc: 'Grande onde autour de lui : étourdit les monstres 2,5 s (boss ralentis) et inflige 300 % des dégâts.', desc: 'Toutes les 7 s, une onde de choc repousse et étourdit les monstres proches.' },
    enchanteresse: { name: 'Enchanteresse', tier: 2, parent: 'menestrel', color: '#ff7ad9', weapon: 'harp', projectile: 'charm', hp: 115, dmg: 12, range: 230, cd: 1.0, speed: 82, armor: 0.04, aura: { atkspd: 0.08, dmg: 0, r: 180 }, charm: { chance: 0.1, dur: 3 }, ult: 'enchant', ultN: 4, ultName: 'Chant envoûtant', ultDesc: 'Charme les 4 monstres les plus proches, où qu’ils soient, pendant 10 s : ils se battent pour l’équipe, puis meurent. Les boss proches sont seulement étourdis.', desc: '10 % de chances par attaque de charmer un monstre 3 s (il n’attaque plus).' }
  };
  const BASE_CLASSES = ['soldat', 'mage', 'eleveur', 'archer', 'assassin', 'menestrel'];

  /*
   * Arbres de compétences : une branche par spécialisation.
   * 3 compétences passives (3 rangs chacune), puis l'ultime en bout de branche
   * (débloquer l'ultime = devenir la spécialisation ; un seul ultime à la fois).
   */
  const SKILL_TREE = {
    paladin: [['Foi inébranlable', { hp: 0.05 }], ['Aura de protection', { armor: 0.03 }], ['Bouclier sacré', { hp: 0.06 }], ['Ferveur', { dmg: 0.04 }], ['Rempart vivant', { armor: 0.03 }]],
    berserker: [['Sang chaud', { dmg: 0.05 }], ['Peau épaisse', { hp: 0.05 }], ['Soif de sang', { leech: 0.01 }], ['Rage bouillonnante', { atkspd: 0.04 }], ['Carnage', { crit: 0.03 }]],
    chevalier: [['Entraînement martial', { dmg: 0.05 }], ['Galop', { speed: 0.05 }], ['Lance affûtée', { dmg: 0.06 }], ['Armure de joute', { armor: 0.03 }], ['Fougue', { atkspd: 0.04 }]],
    glace: [['Froid mordant', { frostMul: 0.1 }], ['Armure de givre', { armor: 0.03 }], ['Cœur de glace', { hp: 0.05 }], ['Gel profond', { frostMul: 0.1 }], ['Blizzard', { dmg: 0.05 }]],
    feu: [['Étincelle', { dmg: 0.05 }], ['Combustion', { burnMul: 0.15 }], ['Pyromancie', { dmg: 0.06 }], ['Brasier', { burnMul: 0.15 }], ['Âme ardente', { crit: 0.03 }]],
    soin: [['Prière', { healMul: 0.1 }], ['Lumière bénie', { armor: 0.02, hp: 0.03 }], ['Grâce', { healMul: 0.1 }], ['Robe sacrée', { hp: 0.05 }], ['Sanctuaire', { healMul: 0.1 }]],
    dompteur: [['Rats', {}, 'rat'], ['Complicité', { hp: 0.05 }], ['Loups', {}, 'wolf'], ['Instinct sauvage', { dmg: 0.05 }], ['Ours', {}, 'bear']],
    fauconnier: [['Pigeons', {}, 'pigeon'], ['Gant de cuir', { hp: 0.05 }], ['Aigle', {}, 'eagle'], ['Marque profonde', { mark: 0.1 }], ['Faucons', {}, 'falcon']],
    necromancien: [['Slimes', {}, 'slime'], ['Rites sombres', { dmg: 0.05 }], ['Zombies', {}, 'zombie'], ['Peau morte', { armor: 0.03 }], ['Squelettes archers', {}, 'skelarcher']],
    arbaletrier: [['Mécanisme huilé', { atkspd: 0.05 }], ['Carreaux lourds', { dmg: 0.05 }], ['Visée', { crit: 0.03 }], ['Cadence', { atkspd: 0.05 }], ['Perforation', { dmg: 0.05 }]],
    trappeur: [['Mâchoires d’acier', { trapRoot: 0.3 }], ['Ingéniosité', { trapMax: 1 }], ['Épines', { dmg: 0.05 }], ['Pistage', { speed: 0.05 }], ['Embuscade', { crit: 0.03 }]],
    arclong: [['Œil perçant', { crit: 0.03 }], ['Tension de la corde', { dmg: 0.05 }], ['Pas léger', { speed: 0.05 }], ['Archerie royale', { dmg: 0.05 }], ['Sang-froid', { crit: 0.03 }]],
    ombre: [['Discrétion', { speed: 0.05 }], ['Lames empoisonnées', { dmg: 0.05 }], ['Danse des ombres', { crit: 0.03 }], ['Voile', { stealthDur: 0.5 }], ['Assassinat', { dmg: 0.06 }]],
    alchimiste: [['Dosage', { venomMax: 1 }], ['Concentré', { venomMul: 0.05 }], ['Lancer précis', { atkspd: 0.05 }], ['Antidote', { hp: 0.05 }], ['Corrosion', { dmg: 0.05 }]],
    fleche: [['Précision', { crit: 0.03 }], ['Vivacité', { atkspd: 0.05 }], ['Exécution', { dmg: 0.06 }], ['Course', { speed: 0.05 }], ['Lame fatale', { crit: 0.03 }]],
    troubadour: [['Voix portante', { auraR: 0.15 }], ['Crescendo', { dmg: 0.05 }], ['Harmonie', { hp: 0.05 }], ['Mélodie entraînante', { auraPow: 0.1 }], ['Vibrato', { atkspd: 0.04 }]],
    tambour: [['Peau tendue', { hp: 0.05 }], ['Cadence', { quakeCd: 0.5 }], ['Écho', { quakeR: 0.1 }], ['Grondement', { dmg: 0.05 }], ['Tonnerre', { quakeStun: 0.2 }]],
    enchanteresse: [['Doigts agiles', { atkspd: 0.05 }], ['Mélopée', { charmChance: 0.02 }], ['Grâce', { crit: 0.03 }], ['Fascination', { charmDur: 0.5 }], ['Sérénade', { dmg: 0.05 }]]
  };
  // Compétences débloquées après l'ultime : elles améliorent l'ultime (ou le nombre d'invocations)
  const POST_ULT = {
    paladin: [['Ferveur divine', { ultDmg: 0.25 }], ['Onde sacrée', { ultArea: 0.15 }]],
    berserker: [['Fureur sans fin', { ultDur: 1 }], ['Massacre', { ultDmg: 0.15 }]],
    chevalier: [['Charge dévastatrice', { ultDmg: 0.3 }], ['Élan', { ultArea: 0.15 }]],
    glace: [['Hiver éternel', { ultDur: 0.5 }], ['Cône élargi', { ultArea: 0.15 }]],
    feu: [['Explosion', { ultDmg: 0.25 }], ['Déflagration', { ultArea: 0.15 }]],
    soin: [['Miracle', { ultHeal: 0.08 }], ['Bouclier béni', { ultDur: 2 }]],
    dompteur: [['Horde', { summonCap: 1 }], ['Rage animale', { ultDmg: 0.15 }]],
    fauconnier: [['Volée', { summonCap: 1 }], ['Fureur des cieux', { ultDur: 1 }]],
    necromancien: [['Armée des morts', { summonCap: 1 }], ['Résurrection', { ultHeal: 0.1 }]],
    arbaletrier: [['Rafale prolongée', { ultDur: 1 }], ['Carreaux explosifs', { ultDmg: 0.15 }]],
    trappeur: [['Ronces tenaces', { ultDur: 2 }], ['Taillis', { ultArea: 0.15 }]],
    arclong: [['Volée de flèches', { ultCount: 1 }], ['Pointes d’acier', { ultDmg: 0.2 }]],
    ombre: [['Brouillard épais', { ultDur: 2 }], ['Nuage étendu', { ultArea: 0.15 }]],
    alchimiste: [['Pluie redoublée', { ultCount: 1 }], ['Acide persistant', { ultDur: 1 }]],
    fleche: [['Danse infinie', { ultCount: 1 }], ['Coup fatal', { ultDmg: 0.15 }]],
    troubadour: [['Rappel', { ultDur: 1 }], ['Hymne héroïque', { ultDmg: 0.1 }]],
    tambour: [['Fracas', { ultDmg: 0.25 }], ['Résonance', { ultArea: 0.15 }]],
    enchanteresse: [['Chœur envoûtant', { ultCount: 1 }], ['Transe', { ultDur: 1 }]]
  };
  // Invocations débloquées par les nœuds de l'arbre (6 au plus, 9 avec la compétence d'après-ultime)
  const SUMMONS = {
    rat: { name: 'Rats', icon: '🐀', role: 'frappe à 45 % des dégâts du héros et empoisonne 2 s' },
    wolf: { name: 'Loups', icon: '🐺', role: 'frappe à 75 % des dégâts du héros, 1,5 fois plus vite que lui' },
    bear: { name: 'Ours', icon: '🐻', role: 'frappe à 150 % des dégâts du héros, à 0,9× sa vitesse' },
    pigeon: { name: 'Pigeons', icon: '🕊️', role: 'frappe à 40 % des dégâts du héros, 1,5 fois plus vite que lui' },
    eagle: { name: 'Aigle', icon: '🪶', role: 'marque un ennemi toutes les 5 s : +50 % de dégâts reçus pendant 3 s' },
    falcon: { name: 'Faucons', icon: '🦅', role: 'frappe à 110 % des dégâts du héros' },
    slime: { name: 'Slimes', icon: '🟢', role: '300 % des PV du héros, frappe à 55 % de ses dégâts et ralentit 2 s' },
    zombie: { name: 'Zombies', icon: '🧟', role: '90 % des PV du héros, frappe à 80 % de ses dégâts' },
    skelarcher: { name: 'Squelettes archers', icon: '🏹', role: 'frappe à 75 % des dégâts du héros, tire 1,1 fois plus vite que lui, 1,2 fois ses chances de critique' }
  };
  // 1 créature au rang 1 du nœud, une 2e au rang SUMMON_SECOND_RANK
  const SUMMON_CAP = 6, SUMMON_CAP_MAX = 9, SUMMON_RANK_POWER = 0.2, SUMMON_SECOND_RANK = 3;
  // au-delà de SUMMON_CAP créatures (compétence d'après-ultime, set du Maître-bête), les plus récentes frappent à 50 %
  const SUMMON_OVER_MUL = 0.5;
  // une invocation toutes les SUMMON_EVERY s jusqu'au quota ; SUMMON_RESPAWN s après la mort d'une invocation
  const SUMMON_EVERY = 20, SUMMON_RESPAWN = 10; // doublés avec le nerf des invocateurs (10 → 20 s, 5 → 10 s)
  // Arbre d'initiation (avant le choix de classe) : une compétence liée à chaque classe.
  // En choisissant sa classe, les points des autres initiations sont rendus.
  const INITIATION = {
    soldat: ['Entraînement de recrue', { hp: 0.04 }],
    mage: ['Lecture des grimoires', { dmg: 0.04 }],
    eleveur: ['Ami des bêtes', { hp: 0.02, dmg: 0.02 }],
    archer: ['Tir à la cible', { crit: 0.02 }],
    assassin: ['Pas de velours', { speed: 0.03, crit: 0.01 }],
    menestrel: ['Gammes', { atkspd: 0.04 }]
  };
  const SKILL_MAX_RANK = 3;
  const SKILLS = {};
  // Centre de l'arbre (le Paysan) : disponible à tout moment, ne bloque aucune branche
  SKILLS.core_1 = { id: 'core_1', core: true, name: 'Courage du paysan', bonus: { hp: 0.02, dmg: 0.02 }, max: SKILL_MAX_RANK, requires: null };
  for (const [base, [name, bonus]] of Object.entries(INITIATION)) {
    SKILLS[`init_${base}`] = { id: `init_${base}`, init: true, base, name, bonus, max: SKILL_MAX_RANK, requires: null };
  }
  for (const [spec, nodes] of Object.entries(SKILL_TREE)) {
    const base = CLASSES[spec].parent;
    nodes.forEach(([name, bonus, summon], i) => {
      SKILLS[`${spec}_${i + 1}`] = { id: `${spec}_${i + 1}`, base, spec, step: i + 1, name, bonus, summon: summon || null, max: SKILL_MAX_RANK, requires: i ? `${spec}_${i}` : null };
    });
    SKILLS[`${spec}_ult`] = { id: `${spec}_ult`, base, spec, step: nodes.length + 1, ult: true, max: 1, requires: `${spec}_${nodes.length}` };
    (POST_ULT[spec] || []).forEach(([name, bonus], i) => {
      SKILLS[`${spec}_u${i + 1}`] = { id: `${spec}_u${i + 1}`, base, spec, step: nodes.length + 2 + i, post: true, name, bonus, max: SKILL_MAX_RANK, requires: i ? `${spec}_u${i}` : `${spec}_ult` };
    });
  }
  // Pour placer un point dans un nœud, il faut au moins 2 points dans le nœud précédent (1 pour l'ultime)
  const REQUIRED_RANK = 2;
  const requiredRank = (id) => Math.min(REQUIRED_RANK, (SKILLS[id] || { max: 1 }).max);
  // Invocations débloquées d'un héros : { type: rang du nœud }
  function summonRanks(skills, cls) {
    const out = {};
    for (const [id, r] of Object.entries(skills || {})) { const n = SKILLS[id]; if (r > 0 && n && n.summon && n.spec === cls) out[n.summon] = r; }
    return out;
  }
  // Effet d'un nœud d'invocation, pour l'affichage
  // Effets d'une créature, calculés à partir de ses statistiques (affichés dans les infobulles de l'arbre)
  function summonEffects(kind) {
    const d = MOBS['ally_' + kind];
    if (!d) return [];
    const pct = (v) => `${Math.round(v * 100)} %`;
    const out = [`PV : ${pct(d.hp)} de ceux du héros`, `Dégâts : ${pct(d.dmg)} de ceux du héros${d.ranged ? ' (tir à distance)' : ''}`];
    if (d.atkMul) out.push(`Vitesse d’attaque : ${String(d.atkMul).replace('.', ',')}× celle du héros`);
    if (d.critMul) out.push(`Critique : ${String(d.critMul).replace('.', ',')}× les chances du héros`);
    if (d.poison) out.push(`Empoisonne ${d.poison.dur} s (${pct(d.poison.pct)} des dégâts du héros par seconde)`);
    if (d.onHit && d.onHit.slow) out.push(`Ralentit de ${pct(d.onHit.slow)} pendant ${d.onHit.dur} s`);
    if (d.marks) out.push(`Marque un ennemi toutes les ${d.marks.every} s : +${pct(d.marks.v)} de dégâts reçus pendant ${d.marks.dur} s`);
    if (d.flying) out.push('Vole');
    return out;
  }
  // Passifs d'une classe, décrits à partir de ses données (affichés dans l'arbre de compétences)
  function passiveLines(cls) {
    const c = CLASSES[cls];
    if (!c) return [];
    const pct = (v) => `${Math.round(v * 100)} %`, sec = (v) => `${String(v).replace('.', ',')} s`;
    const out = [];
    if (c.rage) out.push(`Rage : jusqu’à +${pct(c.rage.max)} de dégâts quand ses PV baissent (maximum sous 30 % de PV) ; se soigne de ${pct(c.rage.leech)} des dégâts infligés`);
    if (c.onHit && c.onHit.slow) out.push(`Ses projectiles ralentissent de ${pct(c.onHit.slow)} pendant ${sec(c.onHit.dur)}`);
    if (c.onHit && c.onHit.burn) out.push(`Ses projectiles brûlent : ${pct(c.onHit.burn)} de ses dégâts par seconde pendant ${sec(c.onHit.dur)}`);
    if (c.healer) out.push(`Toutes les ${c.heal.every} s, soigne l’allié le plus blessé (${pct(c.heal.pct)} de ses PV max + ${pct(c.heal.dmg)} des dégâts du héros)`);
    if (c.summons) out.push(`Invocation : ${Object.entries(c.summons).map(([k, n]) => `${n} ${(SUMMONS[k] || { name: k }).name.toLowerCase().replace(/s$/, '')} ${(SUMMONS[k] || {}).icon || ''}`).join(', ')} à ses côtés`);
    if (c.pets) out.push(`Invocations débloquées dans l’arbre : ${c.pets.map((k) => `${SUMMONS[k].icon} ${SUMMONS[k].name}`).join(', ')} (${SUMMON_CAP} au plus, ${SUMMON_CAP_MAX} après l’ultime ; au-delà de ${SUMMON_CAP}, les suivantes frappent à ${Math.round(SUMMON_OVER_MUL * 100)} %)`);
    if (c.traps) out.push(`Pose un piège à mâchoires toutes les ${sec(c.traps.every)} (${c.traps.max} au plus) : immobilise ${sec(c.traps.root)} et inflige ${pct(c.traps.mult)} des dégâts`);
    if (c.stealth) out.push(`Devient invisible ${sec(c.stealth.dur)} toutes les ${sec(c.stealth.every)}`);
    if (c.venom) out.push(`Ses fioles empoisonnent : jusqu’à ${c.venom.max} doses, ${pct(c.venom.pct)} des dégâts par dose et par seconde pendant ${sec(c.venom.dur)} ; +${pct(c.venom.boss - 1)} contre les boss`);
    if (c.dash) out.push(`Toutes les ${sec(c.dash.every)}, surgit derrière l’ennemi le plus faible (portée ${c.dash.range}) et frappe à 220 %`);
    if (c.aura) out.push(`Aura : les héros à moins de ${c.aura.r} px attaquent ${pct(c.aura.atkspd)} plus vite${c.aura.dmg ? ` et font +${pct(c.aura.dmg)} de dégâts` : ''}`);
    if (c.pierce > 1) out.push(`${c.projectile === 'note' ? 'Ses notes traversent' : 'Tir perçant : ses flèches traversent'} jusqu’à ${c.pierce} monstres alignés`);
    if (c.quake) out.push(`Toutes les ${sec(c.quake.every)}, onde de choc (rayon ${c.quake.r}) : repousse et étourdit ${sec(c.quake.stun)} les monstres proches (boss ralentis)`);
    if (c.splash) out.push(`Ses coups touchent aussi les ennemis autour (60 % des dégâts, rayon ${c.splash})`);
    if (c.charm) out.push(`${pct(c.charm.chance)} de chances par attaque de charmer un monstre ${sec(c.charm.dur)} (il n’attaque plus)`);
    if (c.guard) out.push(`Garde : les héros à moins de ${c.guard.r} px de lui reçoivent ${pct(c.guard.red)} de dégâts en moins`);
    if (c.parry) out.push(`Parade sacrée : ${pct(c.parry.chance)} de chances de parer une attaque (dégâts annulés) et de se soigner de ${pct(c.parry.heal)} de ses PV max`);
    if (c.momentum) out.push(`Élan : après une course de plus de ${c.momentum.dist} px, son premier coup fait ${pct(c.momentum.mult)} des dégâts et renverse le monstre (${sec(c.momentum.stun)})`);
    if (c.unstable) out.push(`Orbe instable : toutes les ${c.unstable.every} attaques, l’orbe explose en zone (rayon ${c.unstable.r}, ${pct(c.unstable.mult)} des dégâts)`);
    if (c.knock) out.push(`Carreau lourd : chaque carreau repousse le monstre de ${c.knock} px (pas les boss)`);
    if (c.farshot) out.push(`Tir de loin : +1 % de dégâts par tranche de ${c.farshot.per} px entre lui et sa cible (jusqu’à +${pct(c.farshot.max)})`);
    if (c.backstab) out.push(`Coup dans le dos : +${pct(c.backstab)} de dégâts sur un monstre qui attaque un autre héros ou la tour, ou qui est ralenti, gelé ou marqué`);
    if (c.crit && c.crit >= 0.2) out.push(`Coups critiques fréquents : ${pct(c.crit)} de chances de base`);
    if (c.mount) out.push('Monte à cheval (+16 % de vitesse) une fois l’ultime débloqué');
    return out;
  }
  function summonText(n) {
    const S = SUMMONS[n.summon];
    return [`Invocation : ${S.name} ${S.icon}`, ...summonEffects(n.summon).map((l) => `• ${l}`),
      `Rang 1 : 1 créature · rang ${SUMMON_SECOND_RANK} : 2 créatures · +${Math.round(SUMMON_RANK_POWER * 100)} % de PV et de dégâts par rang`,
      `Une invocation toutes les ${SUMMON_EVERY} s (${SUMMON_RESPAWN} s après une mort) · ${SUMMON_CAP} invocations au plus (${SUMMON_CAP_MAX} après l’ultime ; au-delà de ${SUMMON_CAP}, les plus récentes frappent à ${Math.round(SUMMON_OVER_MUL * 100)} %)`].join('\n');
  }
  // Branche (spécialisation) déjà entamée : les autres branches sont alors bloquées
  // Arbre : le centre (Paysan), une branche par classe (initiation), une sous-branche par spécialisation.
  // Mettre un point dans une branche fait devenir la classe (puis la spécialisation) et grise les autres.
  const ultUnlocked = (skills, cls) => !!(skills && CLASSES[cls] && CLASSES[cls].tier === 2 && skills[`${cls}_ult`]);
  const startedBranch = (skills) => {
    for (const [id, r] of Object.entries(skills || {})) if (r > 0 && SKILLS[id] && SKILLS[id].spec) return SKILLS[id].spec;
    return null;
  };
  const skillsOfFamily = (base) => Object.values(SKILLS).filter((n) => n.base === base);
  function skillPoints(u) {
    const earned = Math.floor((u.level || 1) / PROGRESSION.SKILL_EVERY);
    const spent = Object.values(u.skills || {}).reduce((a, b) => a + b, 0);
    return { earned, spent, lost: u.skillLost || 0, free: Math.max(0, earned - spent - (u.skillLost || 0)) };
  }
  // Bonus cumulés des compétences
  function skillBonus(skills) {
    const out = {};
    for (const [id, rank] of Object.entries(skills || {})) {
      const n = SKILLS[id];
      if (!n || !n.bonus) continue;
      for (const [k, v] of Object.entries(n.bonus)) out[k] = (out[k] || 0) + v * rank;
    }
    return out;
  }
  const CLASS_IDS = Object.keys(CLASSES);
  const specsOf = (base) => CLASS_IDS.filter((id) => CLASSES[id].parent === base && CLASSES[id].tier === 2);

  /* ------------------------------------------------------------------ */
  /* Progression                                                         */
  /* ------------------------------------------------------------------ */
  // Le niveau n'augmente PAS les statistiques : seuls les points de stat (et l'équipement) le font.
  // Chaque niveau rapporte des points de stat et des glaçons.
  const PROGRESSION = {
    CLASS_LEVEL: 7, // niveau pour entrer dans une branche de classe (le Paysan est le centre de l'arbre ; identifiant interne « habitant »)
    ULT_LEVEL: 30, // niveau requis pour débloquer l'ultime (bout de branche)
    MAX_LEVEL: 100,
    POINTS_PER_LEVEL: 1,
    GLACONS_PER_LEVEL: 1,
    SKILL_EVERY: 2, // 1 point de compétence tous les X niveaux
    SKILL_RESPEC_LOSS: 0.25, // reconversion : part des points attribués définitivement perdue
    XP_BASE: 60, // XP pour passer de lvl à lvl+1 = XP_BASE × lvl^XP_EXP
    XP_EXP: 1.45,
    xpForLevel: (lvl) => Math.round(PROGRESSION.XP_BASE * Math.pow(lvl, PROGRESSION.XP_EXP))
  };

  /*
   * Réglages généraux d'équilibrage (à modifier ici, dans le code)
   */
  const BALANCE = {
    TOWER_BASE_HP: 200,
    ULT_TIME: 60, // secondes pour charger un ultime
    REVIVE_HP: 0.6, // vote « Résurrection » / Infirmerie : part des PV max rendus au héros réanimé
    // Tour de mage (nerf) : dégâts de base des sorts, rebonds de l'éclair, Amplification / Canalisation par niveau, malus contre les boss
    MAGE_TOWER: { fire: 15, meteor: 30, zap: 14, bounce: 1, falloff: 0.15, amp: 0.12, rate: 0.06, boss: 0.4 },
    BOSS_HEAL_CUT: 0.4, // Plaie maudite : soins des héros −40 % tant qu'un boss est en vie
    INTERMISSION_HEAL: 0.1, // soin de la tour à chaque entracte (part des PV max des héros) ; +13 % par niveau de « Fontaine de vie »
    WAVE_HP_LINEAR: 0.05, // PV des monstres : +5 % par manche — × (1 + LIN×(m-1) + QUAD×(m-1)²)
    WAVE_HP_QUAD: 0,
    WAVE_DMG: 0.02, // dégâts des monstres : +2 % par manche — × (1 + DMG×(m-1))
    // Renforcement selon le nombre de joueurs : chaque valeur « PAR_HÉROS » est multipliée par (joueurs − 1)^HERO_SCALE_EXP.
    // Un exposant > 1 fait progresser la difficulté un peu plus vite que le nombre de joueurs (10 joueurs : un peu plus
    // que 2 fois la hausse de 5 joueurs), tout en laissant les grandes équipes aller plus loin.
    HERO_SCALE_EXP: 1.05,
    HP_PER_HERO: 0.015, // PV des monstres en plus par héros présent
    DMG_PER_HERO: 0.01, // dégâts des monstres en plus par héros présent
    WAVE_DURATION_BASE: 8, // durée d'apparition des monstres (s) = BASE + PAR_MANCHE×m + PAR_HÉROS×héros (objectif : partie classique ≈ 1 h)
    WAVE_DURATION_PER_WAVE: 0.05,
    WAVE_DURATION_PER_HERO: 0.4,
    WAVE_DURATION_MAX: 30,
    MOB_COUNT_BASE: 6, // nombre de monstres : (BASE + PAR_MANCHE×m) × facteur joueurs
    MOB_COUNT_PER_WAVE: 0.85,
    MOB_COUNT_PER_HERO: 0.1,
    MOB_COUNT_HERO_CAP: 12,
    MAX_WAVE_MOBS: 450,
    ELITE_BASE: 0.02, // chance d'élite : BASE + PAR_MANCHE×m (max ELITE_MAX)
    ELITE_PER_WAVE: 0.003,
    ELITE_MAX: 0.25,
    ELITE_HP: 3.5,
    ELITE_DMG: 1.5,
    BOSS_HP_BASE: 0.5, // PV des boss : × (BASE + PAR_HÉROS × héros)
    BOSS_HP_PER_HERO: 0.06,
    MOB_DMG: 0.4, // multiplicateur des dégâts de tous les monstres (calibré : 5 héros niv. 10 atteignent la manche 10 d'une partie rapide normale ; partie classique ≈ 1 h)
    BOSS_DMG: 0.6, // multiplicateur des dégâts des boss (en plus)
    BOSS_WAVE_EXP: 0.7, // les PV des boss suivent la croissance par manche à la puissance 0,7 (plus douce)
    TOWER_KEEP_PCT: 0.1, // vote « Donjon renforcé » : part des PV max de la tour ajoutée (et soignée) par niveau
    WAVE_XP_BASE: 10, // récompense de fin de manche (par héros)
    WAVE_XP_PER_WAVE: 4,
    WAVE_GRELONS_BASE: 2,
    WAVE_GRELONS_PER_WAVE: 0.5,
    HAZARD_BASE: 2, // zones dangereuses du biome par manche = BASE + PAR_MANCHE×m (max HAZARD_MAX)
    HAZARD_PER_WAVE: 0.08,
    HAZARD_MAX: 4,
    HAZARD_ICE_SLOW: 0.35, // zone de glace : ralentissement des héros
    HAZARD_POISON_PCT: 0.01, // zone de poison : % des PV max perdus…
    HAZARD_POISON_EVERY: 3, // …toutes les X secondes
    HAZARD_LAVA_PCT: 0.01, // zone de lave : % des PV max perdus…
    HAZARD_LAVA_EVERY: 2, // …toutes les X secondes
    BUILDING_HP: 100, // PV d'une habitation (s'additionnent quand plusieurs joueurs la partagent)
    BUILDINGS_PER_CLASS: 5, // habitations max par classe ; au-delà, les joueurs partagent
    BUILDING_HEAL: 0.25 // soin par seconde (part des PV max) dans son bâtiment pendant l'entracte
  };

  /*
   * Bâtiments : chaque héros a sa petite habitation, du type de sa classe (2 archers = 2 tours de guet).
   * Chaque classe a son secteur autour de la tour (angle en degrés, 0 = est, 90 = sud ; le nord reste libre
   * car la tour est dessinée en hauteur). Les classes de soutien sont les plus proches.
   */
  const BUILDINGS = [
    { family: 'habitant', name: 'Chaumière', angle: 129, dist: 160 },
    { family: 'mage', name: 'Tour des mages', angle: 171, dist: 200 },
    { family: 'eleveur', name: 'Étable', angle: 321, dist: 215 },
    { family: 'archer', name: 'Tour de guet', angle: 213, dist: 235 },
    { family: 'assassin', name: 'Repaire', angle: 3, dist: 245 },
    { family: 'soldat', name: 'Caserne', angle: 87, dist: 255 },
    { family: 'menestrel', name: 'Taverne', angle: 291, dist: 230 }
  ];
  const ellipsePos = (angleDeg, dist) => ({ x: WORLD.CX + Math.cos((angleDeg * Math.PI) / 180) * dist * 1.35, y: WORLD.CY + Math.sin((angleDeg * Math.PI) / 180) * dist * 0.85 });
  // Emplacements possibles : anneaux autour de la tour, y compris au nord (la tour peut alors les cacher en partie,
  // mais jamais entièrement : le corps de la tour reste dégagé)
  const BUILDING_SPOTS = [];
  // (espacement prévu pour les grandes habitations ; le plus éloigné reste dans le cercle où se tiennent les héros)
  const BUILDING_RINGS = [100, 152, 204];
  for (const d of BUILDING_RINGS) {
    const step = Math.max(6, (82 / (d * 1.1)) * (180 / Math.PI));
    for (let a = 0; a < 360; a += step) {
      const p = ellipsePos(a, d);
      if (Math.abs(p.x - WORLD.CX) < 100 && p.y > WORLD.CY - 340 && p.y < WORLD.CY + 150) continue; // derrière / devant la tour
      if (p.x < 50 || p.x > WORLD.W - 50 || p.y < 70 || p.y > WORLD.H - 40) continue;
      BUILDING_SPOTS.push({ a, d, ...p });
    }
  }
  // Classes de soutien (ferme, mine, scierie, chaumière) : au plus près de la tour
  const SUPPORT_FAMILIES = ['habitant'];
  // Choisit un emplacement libre, sans chevaucher les habitations existantes : les classes de soutien prennent
  // l'anneau libre le plus proche de la tour ; les autres un emplacement au hasard (classes mélangées), un peu plus loin.
  function placeBuilding(family, taken, rnd) {
    const r = rnd || Math.random;
    const free = BUILDING_SPOTS.filter((s) => !taken.some((t) => (t.x - s.x) ** 2 + (t.y - s.y) ** 2 < 78 * 78)); // léger chevauchement toléré
    // plus de place libre : l'emplacement le moins encombré (chevauchement plutôt qu'un bâtiment hors du cercle)
    if (!free.length) {
      let best = BUILDING_SPOTS[0], bd = -1;
      for (const s of BUILDING_SPOTS) { const d = Math.min(...taken.map((t) => (t.x - s.x) ** 2 + (t.y - s.y) ** 2)); if (d > bd) { bd = d; best = s; } }
      return { x: best.x, y: best.y };
    }
    let pool;
    if (SUPPORT_FAMILIES.includes(family)) {
      const dmin = Math.min(...free.map((s) => s.d));
      pool = free.filter((s) => s.d === dmin);
    } else {
      pool = free.filter((s) => s.d > BUILDING_RINGS[0]);
      if (!pool.length) pool = free;
    }
    const s = pool[Math.floor(r() * pool.length)];
    return { x: s.x, y: s.y };
  }
  // Variante d'habitation selon la spécialisation (les paysans spécialisés ont leur propre bâtiment)
  // (les dessins de la ferme, de la mine et de la scierie restent disponibles dans art.js)
  const BUILDING_VARIANTS = {};
  /*
   * Améliorations d'habitation (achetées avec des Grêlons, conservées d'une partie à l'autre).
   * PV : s'additionnent quand l'habitation est partagée. Soin : moyenne des occupants (pas de double soin).
   * Spéciale : propre au type de bâtiment (donc à la classe actuelle du joueur).
   */
  const HOUSE_UPGRADES = {
    hp: { name: 'Murs renforcés', icon: '🧱', per: 0.12, max: 10, cost: 80, growth: 1.45, desc: (v) => `+${Math.round(v * 100)}% de PV pour ton habitation` },
    heal: { name: 'Lits douillets', icon: '🛏️', per: 0.1, max: 10, cost: 100, growth: 1.45, desc: (v) => `+${Math.round(v * 100)}% de puissance de soin` }
  };
  const HOUSE_SPECIALS = {
    habitant: { name: 'Foyer chaleureux', icon: '🔥', per: 0.03, max: 5, cost: 150, growth: 1.7, desc: (v) => `+${Math.round(v * 100)}% d’XP gagnée` },
    mage: { name: 'Bibliothèque', icon: '📚', per: 0.03, max: 5, cost: 200, growth: 1.7, desc: (v) => `+${Math.round(v * 100)}% de charge de l’ultime` },
    eleveur: { name: 'Enclos', icon: '🐺', per: 0.06, max: 5, cost: 200, growth: 1.7, desc: (v) => `+${Math.round(v * 100)}% de PV et dégâts des invocations` },
    archer: { name: 'Vigie', icon: '🏹', per: 1, max: 5, cost: 220, growth: 1.7, desc: (v) => (v ? `la tour de guet tire sur les ennemis proches (niveau ${v})` : 'la tour de guet tire sur les ennemis proches') },
    assassin: { name: 'Pièges', icon: '🪤', per: 0.05, max: 5, cost: 200, growth: 1.7, desc: (v) => `les ennemis proches du repaire sont ralentis de ${Math.round(v * 100)}%` },
    soldat: { name: 'Râtelier d’armes', icon: '🛡️', per: 0.01, max: 5, cost: 200, growth: 1.7, desc: (v) => `+${Math.round(v * 100)}% de défense` },
    menestrel: { name: 'Scène', icon: '🎵', per: 0.06, max: 5, cost: 200, growth: 1.7, desc: (v) => `+${Math.round(v * 100)}% de puissance et de rayon de l’aura` }
  };
  const houseCost = (def, lvl) => Math.round(def.cost * Math.pow(def.growth, lvl));
  const HOUSE_RESPEC_REFUND = 0.75; // reconversion : part des Grêlons dépensés remboursée
  // Grêlons dépensés en améliorations d'habitation
  function houseSpent(u) {
    const h = houseOf(u);
    let total = 0;
    const sum = (def, lvl) => { for (let i = 0; i < lvl; i++) total += houseCost(def, i); };
    sum(HOUSE_UPGRADES.hp, h.hp); sum(HOUSE_UPGRADES.heal, h.heal);
    for (const [f, lvl] of Object.entries(h.special)) if (HOUSE_SPECIALS[f]) sum(HOUSE_SPECIALS[f], lvl);
    return total;
  }
  // Niveaux d'amélioration d'un profil : { hp, heal, special: { famille: niveau } }
  const houseOf = (u) => ({ hp: 0, heal: 0, ...(u && u.house), special: { ...((u && u.house && u.house.special) || {}) } });
  const houseHp = (u) => BALANCE.BUILDING_HP * (1 + HOUSE_UPGRADES.hp.per * houseOf(u).hp);
  const houseHeal = (u) => BALANCE.BUILDING_HEAL * (1 + HOUSE_UPGRADES.heal.per * houseOf(u).heal);
  const houseSpecial = (u, family) => (houseOf(u).special[family] || 0);

  const buildingPos = (b) => placeBuilding(b.family, []);

  /* ------------------------------------------------------------------ */
  /* Statistiques : 1 point gagné à chaque niveau, réparti librement      */
  /* ------------------------------------------------------------------ */
  const pct = (v) => (Math.round(v * 1000) / 10).toString().replace('.', ',');
  const attr = (name, icon, per, what) => ({ name, icon, per, what, get desc() { return `+${pct(this.per)}% ${this.what} par point`; } });
  const ATTRIBUTES = {
    vie: attr('Vie', '❤️', 0.06, 'de PV max'),
    force: attr('Force', '⚔️', 0.05, 'de dégâts'),
    defense: attr('Défense', '🛡️', 0.02, 'de réduction des dégâts'),
    agilite: attr('Agilité', '🌀', 0.04, 'de vitesse d’attaque'),
    vitesse: attr('Vitesse', '👟', 0.03, 'de vitesse de déplacement'),
    critique: attr('Critique', '🎯', 0.015, 'de chances de coup critique')
  };
  const ATTR_IDS = Object.keys(ATTRIBUTES);
  const emptyAttrs = () => Object.fromEntries(ATTR_IDS.map((k) => [k, 0]));

  // Statistiques finales d'un héros (utilisé par le serveur ET affiché sur la page joueur)
  function computeStats(o) {
    const c = CLASSES[o.cls] || CLASSES.habitant;
    const a = { ...emptyAttrs(), ...(o.attrs || {}) };
    const up = o.upgrades || {};
    const gear = gearFor(o.cls, o.gear);
    let ihp = 0, iarmor = 0, idmg = 0, ispeed = 0;
    for (const s of SLOTS) if (gear[s]) { const st = itemStats(gear[s]); ihp += st.hp || 0; iarmor += st.armor || 0; idmg += st.dmg || 0; ispeed += st.speed || 0; }
    const sb = { ...setBonuses(gear).bonus };
    // effets secondaires des objets portés (forge comprise), plafonnés
    for (const s of SLOTS) if (gear[s]) for (const [k, v] of itemAffixes(gear[s])) sb[k] = (sb[k] || 0) + v;
    for (const [k, A] of Object.entries(AFFIXES)) if (A.cap && sb[k] > A.cap) sb[k] = A.cap;
    for (const [k, v] of Object.entries(skillBonus(o.skills))) sb[k] = (sb[k] || 0) + v;
    const A = ATTRIBUTES;
    const baseDmg = c.dmg * (1 + A.force.per * a.force + idmg + (sb.dmg || 0));
    return {
      maxHp: Math.round(c.hp * (1 + ihp + (sb.hp || 0) + A.vie.per * a.vie) * (1 + 0.08 * (up.so_vigor || 0))),
      baseDmg,
      dmg: baseDmg * (1 + 0.12 * (up.at_forge || 0)),
      armor: Math.min(0.75, (c.armor || 0) + iarmor + (sb.armor || 0) + A.defense.per * a.defense + 0.06 * (up.df_armor || 0)),
      cd: c.cd / (1 + A.agilite.per * a.agilite + (sb.atkspd || 0) + 0.08 * (up.at_cry || 0) + 0.04 * (up.mg_haste || 0)),
      speed: c.speed * (1 + A.vitesse.per * a.vitesse + ispeed + (sb.speed || 0)),
      crit: Math.min(0.8, (c.crit || 0.05) + A.critique.per * a.critique + (sb.crit || 0) + 0.05 * (up.at_crit || 0)),
      ultRate: (1 + (sb.ult || 0)) * (1 + 0.08 * (up.mg_focus || 0)),
      range: Math.round(c.range * (1 + (sb.range || 0))),
      leash: c.leash || 9999,
      // bonus de spécialisation (rayon d'aura, pièges, poison…)
      mods: Object.fromEntries(Object.entries(sb).filter(([k]) => SKILL_MODS[k]))
    };
  }

  /* ------------------------------------------------------------------ */
  /* Équipement : objets uniques trouvés dans les glaçons                */
  /* Chaque objet = un modèle (pièce d'un set) + une rareté              */
  /* ------------------------------------------------------------------ */
  // Famille d'une classe : la classe de base (les spécialisations héritent de leur parent)
  const familyOf = (cls) => {
    const c = CLASSES[cls] || CLASSES.habitant;
    return c.tier === 2 ? c.parent : cls;
  };

  // Emplacements : 5 pièces de set (casque, torse, pantalon, chaussures, arme) + 1 bijou (anneau ou amulette, hors set)
  const SLOTS = ['head', 'body', 'legs', 'feet', 'weapon', 'jewel'];
  const SET_SLOTS = ['head', 'body', 'legs', 'feet', 'weapon'];
  const SLOT_NAMES = { head: 'Casque', body: 'Torse', legs: 'Pantalon', feet: 'Chaussures', weapon: 'Arme', jewel: 'Bijou' };

  // Raretés. « shape » = niveau de détail du dessin (1 à 4). La rareté mystique est secrète.
  // sym + letter : repère de la rareté pour le mode daltonien (une forme et une lettre différentes par rareté)
  const RARITIES = [
    { id: 'commun', sym: '●', letter: 'C', name: 'Commun', color: '#b8b3c2', mult: 1, p: 0.5, shape: 1, recycle: 0.05 },
    { id: 'peu_commun', sym: '▲', letter: 'P', name: 'Peu commun', color: '#6cc86a', mult: 1.25, p: 0.28, shape: 1, recycle: 0.1 },
    { id: 'rare', sym: '◆', letter: 'R', name: 'Rare', color: '#4a9cff', mult: 1.55, p: 0.14, shape: 2, recycle: 0.2 },
    { id: 'epique', sym: '■', letter: 'É', name: 'Épique', color: '#b066ff', mult: 1.9, p: 0.06, shape: 3, recycle: 0.4 },
    { id: 'legendaire', sym: '★', letter: 'L', name: 'Légendaire', color: '#ff9f1a', mult: 2.4, p: 0.019, shape: 3, recycle: 0.7 },
    { id: 'mystique', sym: '✦', letter: 'M', name: 'Mystique', color: '#2fd6e0', mult: 3.2, p: 0.001, shape: 4, recycle: 1, hidden: true }
  ];
  // repère de la rareté (mode daltonien), ex. « ◆R »
  const rarMark = (r) => { const R = RARITIES[r] || RARITIES[0]; return R.sym + R.letter; };
  function rollRarity(rnd) {
    let x = (rnd || Math.random)();
    for (let i = RARITIES.length - 1; i >= 0; i--) { x -= RARITIES[i].p; if (x < 0) return i; }
    return 0;
  }

  // Glaçons (coffres)
  // Contenu : 60% set universel (bijoux compris), 35% set de sa classe, 5% set d'une AUTRE classe (à échanger sur la place marchande)
  const GLACONS = { PRICE: 75, PER_BOSS: 1, START: 3, UNIVERSAL_CHANCE: 0.6, OTHER_CLASS_CHANCE: 0.05, FAST_OPEN_AFTER: 20, SCROLL_CHANCE: 0.03 };
  // Recyclage : rapporte des Grêlons, une fraction du prix d'un glaçon selon la rareté (au maximum le prix d'un glaçon),
  // et des éclats de glace (pour la forge). Le montant en Grêlons suit automatiquement GLACONS.PRICE.
  const recycleValue = (r) => Math.max(1, Math.round(GLACONS.PRICE * Math.min(1, (RARITIES[r] || RARITIES[0]).recycle)));
  const SHARDS = [1, 2, 4, 8, 15, 30]; // éclats de glace rendus par le recyclage, selon la rareté
  const TRASH = { MINUTES: 10, MAX: 80 }; // corbeille : objets recyclés restaurables pendant 10 minutes

  // Guide des débuts (page joueur) : étapes à cocher (vérifiées par le serveur, server/profile.js) et récompense
  const GUIDE = {
    STEPS: [
      { id: 'look', icon: '🎨', label: 'Personnalise ton héros', tab: 'gear' },
      { id: 'glacon', icon: '🧊', label: 'Fais fondre un glaçon', tab: 'equip' },
      { id: 'equip', icon: '🎒', label: 'Équipe un objet', tab: 'equip' },
      { id: 'battle', icon: '⚔️', label: 'Termine une bataille de défense de tour', tab: 'battle' },
      { id: 'classe', icon: '🧬', label: 'Choisis ta classe (niveau 7)', tab: 'hero' },
      { id: 'mini', icon: '🎲', label: 'Termine une expédition', tab: 'mini' }
    ],
    REWARD: { gold: 150, glacons: 1 }
  };

  // Forge : +1 à +5 par objet ; chaque niveau renforce UNE ligne au choix (statistique ou effet secondaire) de LINE (+15 %),
  // niveaux par ligne dans it.fs ({ hp: 2, leech: 1 }), total dans it.f.
  // Niveau L d'un objet de rareté r (rang r + 1) : gold × rang × L² Grêlons et shards × rang × L éclats de glace
  // (de plus en plus cher : +5 sur un légendaire = 3 125 Grêlons et 50 éclats).
  const FORGE = { MAX: 5, LINE: 0.15, gold: 25, shards: 2 };
  const forgeCost = (r, level) => ({ gold: FORGE.gold * (r + 1) * level * level, shards: FORGE.shards * (r + 1) * level });
  // éclats investis pour amener un objet de rareté r au niveau f (la moitié est rendue au recyclage)
  const forgeShardsSpent = (r, f) => { let n = 0; for (let L = 1; L <= (f || 0); L++) n += forgeCost(r, L).shards; return n; };
  const recycleShards = (it) => SHARDS[it.r] + Math.floor(forgeShardsSpent(it.r, it.f) / 2);

  // Fusion : 3 objets de la même rareté → 1 objet de la rareté suivante (au hasard ; du même set si les 3 en sont).
  // Coût en Grêlons et risque d'échec selon la rareté obtenue (index) ; en cas d'échec, 1 ou 2 des 3 objets disparaissent.
  // Les légendaires ne se fusionnent pas (la rareté mystique reste un pur coup de chance).
  const FUSION = { cost: [0, 20, 50, 120, 300], fail: [0, 0.15, 0.25, 0.5, 0.7], MAX_FROM: 3, SERIES: 50 }; // SERIES : fusions en série au plus

  // Butin des boss (défense de tour) : chaque boss vaincu a CHANCE de donner à chaque héros (joueur) une pièce
  // du set de boss de son ère ; la rareté est tirée deux fois (la meilleure est gardée). Versé en fin de partie.
  const BOSS_LOOT = { CHANCE: 0.1, SETS: { frost: 'hiver', poison: 'fleau', fire: 'magma', mix: 'chaos' } };

  /*
   * Puissance d'un objet (sert à équilibrer les modèles et au score ⚜ affiché) : PV ×1, défense ×1,6, dégâts ×1,5, vitesse ×0,8.
   * Toutes les pièces d'un même emplacement ont le même budget de puissance (les sets de boss un peu plus) :
   * une rareté de plus donne donc toujours un objet plus puissant (test dans equipment.test.js). Le style ne fait
   * que répartir ce budget entre les statistiques.
   */
  const STAT_WEIGHT = { hp: 1, armor: 1.6, dmg: 1.5, speed: 0.8 };
  const SLOT_BUDGET = { head: 0.09, body: 0.15, legs: 0.09, feet: 0.065, weapon: 0.195 };
  const STYLE_SPLIT = {
    heavy: { hp: 0.55, armor: 0.45 },
    worker: { hp: 0.65, armor: 0.35 },
    leather: { hp: 0.5, armor: 0.25, speed: 0.25 },
    cloth: { hp: 0.45, armor: 0.15, dmg: 0.4 }
  };
  const FEET_SPLIT = { leather: { hp: 0.45, armor: 0.2, speed: 0.35 } }; // bottes de cuir : plus de vitesse
  const STYLE_NOUNS = {
    heavy: { head: 'Heaume', body: 'Cuirasse', legs: 'Jambières', feet: 'Solerets' },
    cloth: { head: 'Chapeau', body: 'Robe', legs: 'Chausses', feet: 'Souliers' },
    leather: { head: 'Capuche', body: 'Brigandine', legs: 'Pantalon', feet: 'Bottes' },
    worker: { head: 'Chapeau', body: 'Tablier', legs: 'Salopette', feet: 'Bottes' }
  };
  function budgetStats(split, budget) {
    const o = { hp: 0, armor: 0, dmg: 0, speed: 0 };
    for (const [k, s] of Object.entries(split)) o[k] = +((budget * s) / STAT_WEIGHT[k]).toFixed(4);
    return o;
  }

  /*
   * Sets. families = familles autorisées (null = toutes les classes) ; weapon = répartition du budget de l'arme.
   * bonus[n] = bonus actif quand n pièces du set sont portées : statistiques (hp/dmg/armor/speed/crit/atkspd/ult)
   * et, à 5 pièces, un effet qui change le jeu (clé de SKILL_MODS). boss : set de boss (butin des boss de l'ère « era »).
   */
  const SETS = {
    rempart: { name: 'Rempart', of: 'du Rempart', families: ['soldat'], style: 'heavy', main: '#b8c1cc', trim: '#4e6d95', bonus: { 2: { hp: 0.1 }, 4: { armor: 0.08 }, 6: { dmg: 0.15, thorns: 0.12 } } },
    arcaniste: { name: 'Arcaniste', of: 'de l’Arcaniste', families: ['mage'], style: 'cloth', main: '#3b5bb5', trim: '#f2c14e', bonus: { 2: { dmg: 0.1 }, 4: { ult: 0.25 }, 6: { dmg: 0.15, arcBurst: 0.15 } } },
    maitrebete: { name: 'Maître-bête', of: 'du Maître-bête', families: ['eleveur'], style: 'leather', main: '#6e4526', trim: '#2e9e57', bonus: { 2: { hp: 0.1 }, 4: { dmg: 0.12 }, 6: { ult: 0.25, summonCap: 1, summonHp: 0.2 } } },
    faucon: { name: 'Œil-de-faucon', of: 'de l’Œil-de-faucon', families: ['archer'], style: 'leather', main: '#3f5a3a', trim: '#c8a24a', bonus: { 2: { crit: 0.05 }, 4: { atkspd: 0.15 }, 6: { dmg: 0.15, pierceShot: 0.25 } } },
    lamenuit: { name: 'Lame-nuit', of: 'de la Lame-nuit', families: ['assassin'], style: 'leather', main: '#2b2433', trim: '#e74c3c', bonus: { 2: { speed: 0.1 }, 4: { crit: 0.1 }, 6: { dmg: 0.2, killStealth: 2 } } },
    barde: { name: 'Barde', of: 'du Barde', families: ['menestrel'], style: 'cloth', main: '#a33a6a', trim: '#f2c14e', bonus: { 2: { atkspd: 0.08 }, 4: { ult: 0.25 }, 6: { dmg: 0.12, auraHeal: 0.01 } } },
    // sets universels (toutes classes) : 6 pièces, arme et bijou compris (le même budget qu'une arme de classe, un peu moins de dégâts)
    voyageur: { name: 'Voyageur', of: 'du Voyageur', families: null, style: 'leather', main: '#9a6a3e', trim: '#5e3a1f', weapon: { dmg: 0.88, speed: 0.12 }, bonus: { 2: { speed: 0.06 }, 4: { hp: 0.1 }, 6: { dmg: 0.06, secondWind: 0.3 } } },
    givre: { name: 'Givre éternel', of: 'du Givre éternel', families: null, style: 'heavy', main: '#bfe6ff', trim: '#2f6fd1', weapon: { dmg: 0.88, armor: 0.12 }, bonus: { 2: { armor: 0.05 }, 4: { hp: 0.12 }, 6: { dmg: 0.06, frostTouch: 0.2 } } },
    braise: { name: 'Braise', of: 'de Braise', families: null, style: 'cloth', main: '#9b2f4a', trim: '#ff7a1a', weapon: { dmg: 1 }, bonus: { 2: { dmg: 0.06 }, 4: { crit: 0.06 }, 6: { dmg: 0.06, emberTouch: 0.15 } } },
    // armes du Paysan (avant le choix de classe) : arme seule, sans armure
    milice: { name: 'Milicien', of: 'du Milicien', families: ['habitant'], weaponOnly: true, style: 'worker', main: '#8a6a40', trim: '#c9a040', weapon: { dmg: 0.92, hp: 0.08 }, bonus: {} },
    pelerin: { name: 'Pèlerin', of: 'du Pèlerin', families: ['habitant'], weaponOnly: true, style: 'leather', main: '#6b5a3a', trim: '#8fc0e0', weapon: { dmg: 0.88, speed: 0.12 }, bonus: {} },
    // sets de boss (toutes classes) : seulement sur les boss de la défense de tour (et par fusion de 3 de leurs pièces)
    hiver: { name: 'Couronne de givre', of: 'de la Couronne de givre', families: null, boss: true, era: 'frost', budget: 1.08, style: 'heavy', main: '#e8f6ff', trim: '#4aa3df', weapon: { dmg: 0.9, armor: 0.1 }, bonus: { 2: { hp: 0.12 }, 4: { armor: 0.08 }, 6: { dmg: 0.1, critFreeze: 1 } } },
    fleau: { name: 'Fléau putride', of: 'du Fléau putride', families: null, boss: true, era: 'poison', budget: 1.08, style: 'leather', main: '#4a6b2a', trim: '#b14cff', weapon: { dmg: 1 }, bonus: { 2: { dmg: 0.1 }, 4: { crit: 0.08 }, 6: { dmg: 0.1, plague: 0.2 } } },
    magma: { name: 'Cœur de magma', of: 'du Cœur de magma', families: null, boss: true, era: 'fire', budget: 1.08, style: 'heavy', main: '#3a1d14', trim: '#ff7a1a', weapon: { dmg: 1 }, bonus: { 2: { dmg: 0.12 }, 4: { atkspd: 0.12 }, 6: { dmg: 0.1, magmaKill: 0.4 } } },
    chaos: { name: 'Écho du Chaos', of: 'de l’Écho du Chaos', families: null, boss: true, era: 'mix', budget: 1.08, style: 'cloth', main: '#2b1f3a', trim: '#ff4fd8', weapon: { dmg: 1 }, bonus: { 2: { dmg: 0.12, hp: 0.06 }, 4: { ult: 0.25 }, 6: { dmg: 0.12, chaosStrike: 3 } } },
    // bijoux universels : hors set (aucun bonus de set), seulement des effets secondaires, plus forts que ceux des bijoux de set
    bijou: { name: 'Bijoux', of: '', families: null, jewel: true, style: 'cloth', main: '#f2c14e', trim: '#2fd6e0', bonus: {} }
  };
  // Bijou de chaque set (6e pièce, nécessaire au bonus à 6 pièces) : nom et icône
  const SET_JEWELS = {
    rempart: ['Chevalière du Rempart', '💍'], arcaniste: ['Amulette de l’Arcaniste', '🔮'], maitrebete: ['Collier de crocs du Maître-bête', '🦷'],
    faucon: ['Anneau de l’Œil-de-faucon', '💍'], lamenuit: ['Croissant de la Lame-nuit', '🌙'], barde: ['Médaillon du Barde', '🎵'],
    voyageur: ['Boussole du Voyageur', '🧭'], givre: ['Amulette du Givre éternel', '❄️'], braise: ['Anneau de Braise', '🔥'],
    hiver: ['Sceau de la Couronne de givre', '💠'], fleau: ['Fiole du Fléau putride', '🧪'], magma: ['Anneau du Cœur de magma', '🌋'], chaos: ['Œil de l’Écho du Chaos', '🧿']
  };
  // Modèles d'objets : une pièce par emplacement et par set (arme comprise) et le bijou du set, plus les bijoux universels
  const TEMPLATES = {};
  for (const [sid, set] of Object.entries(SETS)) {
    if (set.jewel) continue;
    const mul = set.budget || 1;
    for (const slot of SET_SLOTS) {
      if (set.weaponOnly && slot !== 'weapon') continue;
      const split = slot === 'weapon' ? set.weapon || { dmg: 1 } : (slot === 'feet' && FEET_SPLIT[set.style]) || STYLE_SPLIT[set.style];
      TEMPLATES[`${sid}_${slot}`] = {
        set: sid, slot, style: set.style, families: set.families, boss: !!set.boss,
        name: slot === 'weapon' ? `Arme ${set.of}` : `${STYLE_NOUNS[set.style][slot]} ${set.of}`,
        ...budgetStats(split, SLOT_BUDGET[slot] * mul)
      };
    }
    // bijou du set : aucune statistique, seulement des effets secondaires (moins forts qu'un bijou universel), compte pour le set
    if (SET_JEWELS[sid]) {
      const [name, icon] = SET_JEWELS[sid];
      TEMPLATES[`${sid}_jewel`] = { set: sid, slot: 'jewel', families: set.families, boss: !!set.boss, jewel: true, setJewel: true, name, icon, hp: 0, armor: 0, dmg: 0, speed: 0 };
    }
  }
  // Bijoux universels : aucune statistique de base, seulement des effets secondaires (1 à 3 selon la rareté, ×1,5), hors set
  TEMPLATES.bijou_anneau = { set: 'bijou', slot: 'jewel', families: null, jewel: true, name: 'Anneau', icon: '💍', hp: 0, armor: 0, dmg: 0, speed: 0 };
  TEMPLATES.bijou_amulette = { set: 'bijou', slot: 'jewel', families: null, jewel: true, name: 'Amulette', icon: '📿', hp: 0, armor: 0, dmg: 0, speed: 0 };
  // Objets à usage unique (pas des pièces d'équipement) : trouvés dans les glaçons, échangeables et vendables.
  // Parchemin de mémoire : rend 1 point de compétence perdu lors d'une reconversion.
  TEMPLATES.memoire = { slot: 'consumable', consumable: 'skill', name: 'Parchemin de mémoire', icon: '📜', rarity: 3, desc: 'Rend 1 point de compétence perdu en reconversion', hp: 0, armor: 0, dmg: 0, speed: 0 };
  const isConsumable = (tid) => !!(TEMPLATES[tid] && TEMPLATES[tid].consumable);
  const setSize = (sid) => Object.values(TEMPLATES).filter((t) => t.set === sid).length;
  const setTemplates = (sid) => Object.keys(TEMPLATES).filter((k) => TEMPLATES[k].set === sid);
  const STAT_NAMES = { hp: 'PV', dmg: 'dégâts', armor: 'défense', speed: 'vitesse', crit: 'critique', atkspd: 'vitesse d’attaque', ult: 'charge de l’ultime' };

  /*
   * Effets secondaires (objets rares et plus, bijoux) : tirés au hasard à la création de l'objet, jamais deux fois le même.
   * Valeur = base × multiplicateur de la rareté × 0,8 à 1,2 (bijoux : ×1,5). Le total porté est plafonné (cap).
   * Les clés sont des statistiques (crit, atkspd, ult) ou des bonus spéciaux (SKILL_MODS).
   */
  const AFFIXES = {
    leech: { name: 'Vol de vie', of: 'du vampire', base: 0.02, cap: 0.25 },
    bossDmg: { name: 'Dégâts aux boss', of: 'du tueur de géants', base: 0.06, cap: 0.8 },
    range: { name: 'Portée', of: 'de l’œil lointain', base: 0.05, cap: 0.35 },
    harvest: { name: 'Récolte', of: 'du cueilleur', base: 0.1, cap: 1.5 },
    ult: { name: 'Charge de l’ultime', of: 'de l’éveil', base: 0.06 },
    summonHp: { name: 'PV des invocations', of: 'du dompteur', base: 0.1, cap: 0.6 },
    crit: { name: 'Critique', of: 'de précision', base: 0.015 },
    atkspd: { name: 'Vitesse d’attaque', of: 'de célérité', base: 0.03 }
  };
  const AFFIX_COUNT = [0, 0, 1, 2, 2, 3];        // pièces de set, selon la rareté
  const JEWEL_AFFIX_COUNT = [1, 1, 2, 2, 3, 3];  // bijoux (universels et de set)
  const JEWEL_AFFIX_MUL = 1.5;                  // bijoux universels seulement (un bijou de set compte pour le set)
  // valeur d'un effet secondaire : base × rareté (× 1,5 pour un bijou universel) × (0,8 à 1,2 selon la qualité q, de 0 à 1)
  const affixMul = (tid, r) => { const t = TEMPLATES[tid] || {}; return (RARITIES[r] || RARITIES[0]).mult * (t.jewel && !t.setJewel ? JEWEL_AFFIX_MUL : 1); };
  const affixValue = (tid, r, k, q) => +(AFFIXES[k].base * affixMul(tid, r) * (0.8 + 0.4 * q)).toFixed(4);
  // qualité d'un effet déjà tiré (sa place dans la fourchette de valeurs), de 0 à 1
  const affixQuality = (tid, r, k, v) => { const b = AFFIXES[k] ? AFFIXES[k].base * affixMul(tid, r) : 0; return b ? Math.max(0, Math.min(1, (v / b - 0.8) / 0.4)) : 0.5; };
  function rollAffixes(tid, r, rnd) {
    const t = TEMPLATES[tid];
    if (!t || t.consumable) return [];
    rnd = rnd || Math.random;
    const n = (t.jewel ? JEWEL_AFFIX_COUNT : AFFIX_COUNT)[r] || 0, keys = Object.keys(AFFIXES), out = [];
    while (out.length < n && keys.length) {
      const k = keys.splice(Math.floor(rnd() * keys.length), 1)[0];
      out.push([k, affixValue(tid, r, k, rnd())]);
    }
    return out;
  }
  // Effet secondaire sans effet pour une classe : PV des invocations sans invocation, charge de l'ultime sans ultime (Paysan, classes de base)
  function affixUseless(k, cls) {
    const c = CLASSES[cls];
    if (k === 'summonHp') return !(c && (c.summons || (c.pets && c.pets.length)));
    if (k === 'ult') return !(c && c.ult);
    return false;
  }
  // Réenchantement (forge de l'Atelier) : change UN effet secondaire d'un objet — toujours le même ensuite (it.rl = son rang),
  // parmi CHOICES effets proposés que l'objet n'a pas (d'abord ceux utiles à la classe), même qualité, forge de la ligne gardée ;
  // prix : gold / shards × rang de rareté, × GROW à chaque essai sur cet objet (it.rn), choix en attente dans it.ro
  const REENCHANT = { gold: 50, shards: 3, GROW: 1.5, CHOICES: 3 };
  function reenchantCost(it) {
    const k = ((it && it.r) || 0) + 1, m = REENCHANT.GROW ** ((it && it.rn) || 0);
    return { gold: Math.round((REENCHANT.gold * k * m) / 5) * 5, shards: Math.round(REENCHANT.shards * k * m) };
  }
  function reenchantChoices(it, i, cls, rnd) {
    rnd = rnd || Math.random;
    const a = (it && it.a) || [], line = a[i];
    if (!line || !AFFIXES[line[0]]) return [];
    const have = new Set(a.map(([k]) => k)), pool = Object.keys(AFFIXES).filter((k) => !have.has(k));
    const good = pool.filter((k) => !affixUseless(k, cls)), bad = pool.filter((k) => affixUseless(k, cls)), out = [];
    for (const list of [good, bad]) while (out.length < REENCHANT.CHOICES && list.length) out.push(list.splice(Math.floor(rnd() * list.length), 1)[0]);
    const q = affixQuality(it.t, it.r, line[0], line[1]);
    return out.map((k) => [k, affixValue(it.t, it.r, k, q)]);
  }
  // Forge d'une ligne (statistique ou effet secondaire) : +15 % par niveau mis sur cette ligne
  const lineMul = (item, k) => 1 + FORGE.LINE * Math.max(0, Math.min(FORGE.MAX, ((item && item.fs) || {})[k] || 0));
  // Effets secondaires d'un objet, forge comprise
  const itemAffixes = (item) => ((item && item.a) || []).filter(([k]) => AFFIXES[k]).map(([k, v]) => [k, +(v * lineMul(item, k)).toFixed(4)]);
  // Lignes que la forge peut renforcer : statistiques de base, puis effets secondaires
  const forgeLines = (item) => {
    const t = TEMPLATES[item && item.t];
    if (!t || t.consumable) return [];
    return [...['hp', 'armor', 'dmg', 'speed'].filter((k) => t[k]), ...((item.a || []).map(([k]) => k).filter((k) => AFFIXES[k]))];
  };

  // Bonus propres à une spécialisation (mécaniques de classe), effets secondaires et effets de set, affichés avec leur propre format
  const SKILL_MODS = {
    leech: (v) => `+${fmtNum(v * 100)} % de vol de vie`,
    frostMul: (v) => `+${Math.round(v * 100)} % de ralentissement du givre`,
    burnMul: (v) => `+${Math.round(v * 100)} % de dégâts de brûlure`,
    healMul: (v) => `+${Math.round(v * 100)} % de soins`,
    stealthDur: (v) => `+${fmtNum(v)} s d’invisibilité`,
    auraPow: (v) => `+${Math.round(v * 100)} % de puissance de l’aura`,
    charmDur: (v) => `+${fmtNum(v)} s de charme`,
    summonCap: (v) => `+${v} invocation${v > 1 ? 's' : ''} au maximum (jusqu’à 9 ; au-delà de 6, à 50 % des dégâts)`,
    ultDmg: (v) => `+${Math.round(v * 100)} % de puissance de l’ultime`,
    ultArea: (v) => `+${Math.round(v * 100)} % de zone de l’ultime`,
    ultDur: (v) => `+${fmtNum(v)} s de durée de l’ultime`,
    ultHeal: (v) => `+${Math.round(v * 100)} % de PV rendus par l’ultime`,
    ultCount: (v) => `+${v} cible${v > 1 ? 's' : ''} / projectile${v > 1 ? 's' : ''} pour l’ultime`,
    mark: (v) => `+${Math.round(v * 100)} % de dégâts reçus par les ennemis marqués`,
    trapRoot: (v) => `+${fmtNum(v)} s d’immobilisation des pièges`,
    trapMax: (v) => `+${v} piège${v > 1 ? 's' : ''} maximum`,
    venomMax: (v) => `+${v} dose${v > 1 ? 's' : ''} de poison maximum`,
    venomMul: (v) => `+${Math.round(v * 100)} % de dégâts du poison`,
    auraR: (v) => `+${Math.round(v * 100)} % de rayon de l’aura`,
    quakeCd: (v) => `onde de choc ${fmtNum(v)} s plus tôt`,
    quakeR: (v) => `+${Math.round(v * 100)} % de rayon de l’onde`,
    quakeStun: (v) => `+${fmtNum(v)} s d’étourdissement`,
    charmChance: (v) => `+${Math.round(v * 100)} % de chance de charme`,
    // effets secondaires des objets
    bossDmg: (v) => `+${fmtNum(v * 100)} % de dégâts aux boss`,
    range: (v) => `+${fmtNum(v * 100)} % de portée`,
    harvest: (v) => `+${fmtNum(v * 100)} % de récolte`,
    summonHp: (v) => `+${fmtNum(v * 100)} % de PV des invocations`,
    // effets des sets à 5 pièces
    thorns: (v) => `renvoie ${Math.round(v * 100)} % des dégâts reçus au corps à corps`,
    arcBurst: (v) => `${Math.round(v * 100)} % de chance que l’attaque explose (50 % des dégâts autour)`,
    pierceShot: (v) => `${Math.round(v * 100)} % de chance que le tir traverse les ennemis (3 au plus)`,
    killStealth: (v) => `invisible ${fmtNum(v)} s après chaque élimination`,
    auraHeal: (v) => `soigne les héros proches de ${fmtNum(v * 100)} % de leurs PV par seconde`,
    secondWind: (v) => `une fois par manche, sous 25 % de PV (même sur un coup mortel), regagne ${Math.round(v * 100)} % de ses PV`,
    frostTouch: (v) => `les attaques ralentissent de ${Math.round(v * 100)} % pendant 2 s`,
    emberTouch: (v) => `les attaques brûlent (${Math.round(v * 100)} % des dégâts par seconde pendant 3 s)`,
    critFreeze: (v) => `les coups critiques gèlent la cible ${fmtNum(v)} s (moins longtemps les boss)`,
    plague: (v) => `les attaques empoisonnent (${Math.round(v * 100)} % des dégâts par seconde, 4 s) ; +15 % de dégâts aux monstres empoisonnés`,
    magmaKill: (v) => `chaque élimination provoque une explosion de flammes (${Math.round(v * 100)} % des dégâts autour)`,
    chaosStrike: (v) => `toutes les 8 s, l’attaque suivante inflige ×${v} dégâts`
  };
  const fmtNum = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
  // Texte d'un bonus (statistique ou bonus de spécialisation)
  const bonusText = (k, v) => (SKILL_MODS[k] ? SKILL_MODS[k](v) : `+${fmtNum(v * 100)}% ${STAT_NAMES[k]}`);

  // Un objet (modèle) est-il utilisable par cette classe ?
  function canUse(tid, cls) {
    const t = TEMPLATES[tid];
    if (!t || t.consumable) return false;
    return !t.families || t.families.includes(familyOf(cls));
  }
  // Statistiques d'un objet selon sa rareté et son niveau de forge
  function itemStats(item) {
    const t = TEMPLATES[item.t], r = RARITIES[item.r] || RARITIES[0];
    if (!t) return {};
    const out = {};
    for (const k of ['hp', 'armor', 'dmg', 'speed']) if (t[k]) out[k] = +(t[k] * r.mult * lineMul(item, k)).toFixed(4);
    return out;
  }
  // Score de puissance d'un objet (⚜) : statistiques pondérées, effets secondaires compris
  function itemPower(item) {
    const t = TEMPLATES[item && item.t];
    if (!t || t.consumable) return 0;
    let p = 0;
    for (const [k, v] of Object.entries(itemStats(item))) p += v * (STAT_WEIGHT[k] || 1);
    for (const [k, v] of itemAffixes(item)) p += (v / AFFIXES[k].base) * 0.03;
    return Math.round(p * 100);
  }
  // Nom affiché : les armes prennent le nom de l'arme réelle de la classe (marteau, arbalète…) ; un bijou universel, celui de son 1er effet
  const WEAPON_KIND = { club: 'Gourdin', sword: 'Épée', hammer: 'Marteau', lance: 'Lance', staff: 'Bâton', whip: 'Fouet', scythe: 'Faux', bow: 'Arc', longbow: 'Arc long', crossbow: 'Arbalète', daggers: 'Dagues' };
  function itemName(item, cls) {
    const t = TEMPLATES[item && item.t];
    if (!t) return '?';
    if (t.jewel) { if (t.setJewel) return t.name; const a = (item.a || [])[0]; return a && AFFIXES[a[0]] ? `${t.name} ${AFFIXES[a[0]].of}` : t.name; }
    if (t.slot !== 'weapon') return t.name;
    // arme universelle : prend la forme de l'arme de la classe du joueur
    if (!t.families) return `${(cls && CLASSES[cls] && WEAPON_KIND[CLASSES[cls].weapon]) || 'Arme'} ${SETS[t.set].of}`;
    const fam = t.families[0];
    const c = cls && familyOf(cls) === fam ? CLASSES[cls] : CLASSES[fam];
    return `${WEAPON_KIND[c.weapon] || 'Arme'} ${SETS[t.set].of}`;
  }
  // Équipement porté et utilisable : { slot: {t, r, f, a} | null }
  function gearFor(cls, gear) {
    const out = {};
    for (const s of SLOTS) {
      const it = (gear || {})[s];
      out[s] = it && TEMPLATES[it.t] && TEMPLATES[it.t].slot === s && canUse(it.t, cls) ? it : null;
    }
    return out;
  }
  // Nombre de pièces portées par set et bonus actifs
  function setBonuses(gear) {
    const count = {};
    for (const it of Object.values(gear)) if (it && TEMPLATES[it.t]) { const s = TEMPLATES[it.t].set; count[s] = (count[s] || 0) + 1; }
    const bonus = {};
    const active = [];
    for (const [sid, n] of Object.entries(count)) {
      for (const [need, b] of Object.entries(SETS[sid].bonus)) {
        if (n >= Number(need)) { active.push({ set: sid, pieces: Number(need), bonus: b }); for (const [k, v] of Object.entries(b)) bonus[k] = (bonus[k] || 0) + v; }
      }
    }
    return { count, bonus, active };
  }
  // Pièce de set de boss tirée au hasard (rareté tirée deux fois, la meilleure est gardée)
  function rollBossItem(era, rnd) {
    rnd = rnd || Math.random;
    const sid = BOSS_LOOT.SETS[era] || BOSS_LOOT.SETS.frost, list = setTemplates(sid);
    const t = list[Math.floor(rnd() * list.length)], r = Math.max(rollRarity(rnd), rollRarity(rnd));
    return { t, r, a: rollAffixes(t, r, rnd) };
  }
  // Apparence d'une pièce pour le dessin
  function itemLook(item) {
    const t = TEMPLATES[item && item.t];
    if (!t || !t.set || t.jewel) return null;
    const set = SETS[t.set], r = RARITIES[item.r] || RARITIES[0];
    return { style: t.style, shape: r.shape, main: set.main, trim: item.r >= 5 ? '#2fd6e0' : item.r >= 4 ? '#f2c14e' : set.trim, rune: item.r >= 5, rarity: item.r };
  }
  // Couleur du métal des armes selon le niveau de forme (0 = arme de départ)
  const WEAPON_METAL = ['#d8dde3', '#c9cfd6', '#eef3f8', '#9fd3ff', '#f2c14e'];

  /* ------------------------------------------------------------------ */
  /* IA personnalisable                                                  */
  /* ------------------------------------------------------------------ */
  const AI_OPTIONS = {
    stance: { offensive: 'Offensive (chasse partout)', balanced: 'Équilibrée', defensive: 'Défensive (près de la tour)', home: 'Garde de son habitation (reste près d’elle)', harvest: 'Priorité à la récolte (selon les besoins de l’équipe)', harvest_baies: 'Récolte : baies 🫐 en priorité', harvest_bois: 'Récolte : bois 🪵 en priorité', harvest_pierre: 'Récolte : pierre 🪨 en priorité' },
    target: { nearest: 'Le plus proche', weakest: 'Le plus faible', strongest: 'Le plus fort (élites, boss)', tower: 'Ceux qui attaquent la tour (jusqu’à leur mort)' },
    ult: { asap: 'Dès qu’il est prêt', smart: 'Au bon moment (groupe / urgence)', boss: 'Garder pour les boss' },
    // côté de la carte (par rapport à la tour) que le héros surveille : il y attend et y chasse en priorité
    zone: { libre: 'Toute la carte', nord: 'Garder le nord', sud: 'Garder le sud', est: 'Garder l’est', ouest: 'Garder l’ouest' },
    // attaques annoncées au sol par les boss : sortir de la zone (moins de coups donnés) ou rester et encaisser
    dodge: { always: 'Toujours esquiver les attaques annoncées', hurt: 'Esquiver seulement si blessé (moins de 50 % de PV)', never: 'Ne jamais esquiver (continue d’attaquer)' }
  };
  const DEFAULT_AI = { stance: 'balanced', target: 'nearest', ult: 'smart', zone: 'libre', dodge: 'always' };
  // Contrôle manuel du héros (page /stream) : le joueur déplace son héros, l'attaque reste automatique ;
  // clic gauche = attaque ciblée (bonus de dégâts), Espace = esquive (bond + invulnérabilité), E = ultime.
  // Sans commande pendant IDLE s (ou à la déconnexion), l'IA reprend la main.
  const CONTROL = { IDLE: 20, AIM_BONUS: 0.10, DODGE: { dist: 120, dur: 0.18, inv: 0.6, cd: 3 } };
  // posture de récolte : null (pas de récolte), 'auto' (besoins de l'équipe) ou la ressource prioritaire
  const harvestPrio = (st) => (st === 'harvest' ? 'auto' : typeof st === 'string' && st.startsWith('harvest_') ? st.slice(8) : null);
  // secteur d'un point par rapport à la tour (quart de la carte, en tenant compte de sa forme allongée)
  function sectorOf(x, y) {
    const nx = (x - WORLD.CX) / WORLD.W, ny = (y - WORLD.CY) / WORLD.H;
    return Math.abs(nx) >= Math.abs(ny) ? (nx >= 0 ? 'est' : 'ouest') : ny >= 0 ? 'sud' : 'nord';
  }

  /* ------------------------------------------------------------------ */
  /* Lancements automatiques de la défense de tour                       */
  /* ------------------------------------------------------------------ */
  // planning (heure de Paris) : liste d'horaires, chacun avec son mode (MODES : rapide ou classique de 100 manches).
  // Par défaut (planning B, choix du propriétaire) : rapides à 14 h, 17 h et 23 h, classique à 21 h.
  const AUTO_PLAN = [{ at: '14:00', mode: 'quick' }, { at: '17:00', mode: 'quick' }, { at: '21:00', mode: 'classic' }, { at: '23:00', mode: 'quick' }];
  const AUTO_PLAN_MAX = 24;
  // planning nettoyé : horaires « HH:MM » valides, mode connu, un seul lancement par horaire, dans l'ordre de la journée
  function sanitizePlan(list) {
    const seen = new Map();
    for (const x of Array.isArray(list) ? list : []) {
      const at = x && String(x.at || '');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) continue;
      seen.set(at, { at, mode: x.mode === 'classic' ? 'classic' : 'quick' });
    }
    return [...seen.values()].sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, AUTO_PLAN_MAX);
  }
  // horaires en minutes depuis minuit : [{ t, at, mode }]
  function planSlots(plan) { return sanitizePlan(plan).map((x) => ({ t: Number(x.at.slice(0, 2)) * 60 + Number(x.at.slice(3)), at: x.at, mode: x.mode })); }
  // prochain horaire à partir de « minutes » (minutes depuis minuit) : { at: minutes, mode, tomorrow }
  function nextPlanSlot(plan, minutes) {
    const slots = planSlots(plan);
    if (!slots.length) return null;
    const s = slots.find((x) => x.t > minutes);
    return s ? { at: s.t, mode: s.mode, tomorrow: false } : { at: slots[0].t, mode: slots[0].mode, tomorrow: true };
  }
  // horaire à lancer maintenant : le plus récent (éventuellement la veille) s'il date de moins de « window » minutes → { t, mode, late }
  function dueAutoSlot(plan, minutes, window = 30) {
    let best = null;
    for (const s of planSlots(plan)) { const late = (minutes - s.t + 1440) % 1440; if (!best || late < best.late) best = { t: s.t, mode: s.mode, late }; }
    return best && best.late <= window ? best : null;
  }
  const hhmm = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;

  /* ------------------------------------------------------------------ */
  /* La salle du Conseil (tchat du site)                                 */
  /* ------------------------------------------------------------------ */
  // STREAM : messages affichés sur le stream (les plus récents), STREAM_SHOW : secondes avant qu'un message s'efface du stream
  const CHAT = { MAX_LEN: 200, KEEP: 150, RATE: 0.5, BURST: 3, MUTE_HOURS: 24, STREAM: 6, STREAM_SHOW: 75 };

  /* ------------------------------------------------------------------ */
  /* Défense de tour : MVP de la manche et moments forts                 */
  /* ------------------------------------------------------------------ */
  // MVP : à chaque entracte, le stream montre le héros (joueur) qui a fait le plus de dégâts, de soins et de récolte
  // pendant la manche (entracte précédent compris) ; l'écran de fin montre les « moments forts » de la partie.
  const MVP = {
    CATS: [
      { id: 'dmg', icon: '⚔️', name: 'Plus de dégâts' },
      { id: 'heal', icon: '💚', name: 'Meilleur soigneur' },
      { id: 'hv', icon: '🧺', name: 'Meilleur récolteur' }
    ],
    // moments forts de la partie (écran de fin) : [statistique du héros, icône, titre, unité]
    HIGHLIGHTS: [
      ['runDmg', '⚔️', 'Destructeur', 'dégâts'],
      ['runBossDmg', '👹', 'Tueur de boss', 'dégâts aux boss'],
      ['runBigHit', '💥', 'Plus gros coup', 'en un coup'],
      ['runHeal', '💚', 'Ange gardien', 'PV soignés'],
      ['runHv', '🧺', 'Grand récolteur', 'ressources'],
      ['runMvp', '🌟', 'MVP le plus souvent', 'fois MVP'],
      ['runDodges', '🤸', 'Insaisissable', 'esquives'],
      ['runCombos', '🤝', 'Esprit d’équipe', 'combos']
    ]
  };

  /* ------------------------------------------------------------------ */
  /* Revenir chaque jour : quêtes du jour / de la semaine, défis du jour  */
  /* ------------------------------------------------------------------ */
  // Jour et semaine de jeu (heure de Paris, quel que soit le fuseau du serveur ou du navigateur) : « AAAA-MM-JJ »
  const PARIS_FMT = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  function parisParts(ms) {
    const p = {};
    for (const x of PARIS_FMT.formatToParts(new Date(ms === undefined ? Date.now() : ms))) p[x.type] = x.value;
    return { day: `${p.year}-${p.month}-${p.day}`, sec: (Number(p.hour) % 24) * 3600 + Number(p.minute) * 60 + Number(p.second) };
  }
  const parisDay = (ms) => parisParts(ms).day;
  // numéro du jour (jours depuis le 01/01/1970) d'une date « AAAA-MM-JJ », et l'inverse
  const dayNum = (day) => { const [y, m, d] = String(day).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  const dayOfNum = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  // semaine de jeu : le lundi de la semaine (heure de Paris)
  const parisWeek = (ms) => { const n = dayNum(parisDay(ms)); return dayOfNum(n - ((new Date(n * 864e5).getUTCDay() + 6) % 7)); };
  // millisecondes avant minuit (heure de Paris), et avant lundi minuit
  const msToParisMidnight = (ms) => (86400 - parisParts(ms).sec) * 1000;
  const msToParisMonday = (ms) => { const n = dayNum(parisDay(ms)); return msToParisMidnight(ms) + ((7 - ((new Date(n * 864e5).getUTCDay() + 6) % 7) - 1) * 864e5); };
  // petit hasard déterministe (mulberry32) à partir d'un texte : mêmes tirages sur le serveur et dans la page
  function seededRand(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Quêtes (server/quests.js) : chaque jour, 3 quêtes (une par catégorie) tirées pour chaque joueur, et une quête de la semaine.
   * Progression : ce qu'un compteur de succès (stat, voir server/achievements.js value) a gagné depuis l'attribution de la quête.
   * Une quête peut être changée REROLL fois par jour (si elle n'est pas finie). Les quêtes finies mais pas récupérées le sont
   * automatiquement au changement de jour / de semaine (rien n'est perdu). */
  const QUESTS = {
    CATS: { tour: { name: 'Défense de tour', icon: '⚔️' }, mini: { name: 'Expéditions', icon: '🧭' }, autre: { name: 'Autour du jeu', icon: '🎒' } },
    DAY: [
      { id: 'kills', cat: 'tour', stat: 'kills', n: 100, icon: '💀', label: (n) => `Élimine ${n} monstres en défense de tour` },
      { id: 'games', cat: 'tour', stat: 'games', n: 1, icon: '⚔️', label: () => 'Termine une partie de défense de tour' },
      { id: 'harvest', cat: 'tour', stat: 'harvest', n: 30, icon: '🧺', label: (n) => `Récolte ${n} ressources en défense de tour` },
      { id: 'expe', cat: 'mini', stat: 'expeditions', n: 1, icon: '🧭', label: () => 'Termine une expédition' },
      { id: 'miniKills', cat: 'mini', stat: 'miniKills', n: 40, icon: '🗡️', label: (n) => `Vaincs ${n} monstres en expédition` },
      { id: 'banked', cat: 'mini', stat: 'banked', n: 150, icon: '🏠', label: (n) => `Mets ${n} ressources à l’abri en expédition` },
      { id: 'elites', cat: 'mini', stat: 'elites', n: 1, icon: '⚔️', label: () => 'Vaincs une élite en expédition' },
      { id: 'parries', cat: 'mini', stat: 'parries', n: 8, icon: '🔰', label: (n) => `Réussis ${n} parades parfaites en expédition` },
      { id: 'trophies', cat: 'mini', stat: 'trophies', n: 8, icon: '🦴', label: (n) => `Rapporte ${n} butins de monstres` },
      { id: 'glacons', cat: 'autre', stat: 'glacons', n: 2, icon: '🧊', label: (n) => `Fais fondre ${n} glaçons` },
      { id: 'bastion', cat: 'autre', stat: 'bastionGames', n: 1, icon: '🏰', label: () => 'Termine une partie de Bastion' },
      { id: 'bastionKills', cat: 'autre', stat: 'bastionKills', n: 150, icon: '🏹', label: (n) => `Vaincs ${n} monstres au Bastion` },
      { id: 'defi', cat: 'autre', stat: 'dailyPlayed', n: 1, icon: '📅', label: () => 'Joue un défi du jour (expédition ou Bastion)' },
      { id: 'recycled', cat: 'autre', stat: 'recycled', n: 5, icon: '♻️', label: (n) => `Recycle ${n} objets` }
    ],
    WEEK: [
      { id: 'w_quests', stat: 'quests', n: 12, icon: '📅', label: (n) => `Termine ${n} quêtes du jour` },
      { id: 'w_games', stat: 'games', n: 5, icon: '⚔️', label: (n) => `Termine ${n} parties de défense de tour` },
      { id: 'w_kills', stat: 'kills', n: 600, icon: '💀', label: (n) => `Élimine ${n} monstres en défense de tour` },
      { id: 'w_expe', stat: 'expeditions', n: 8, icon: '🧭', label: (n) => `Termine ${n} expéditions` },
      { id: 'w_miniKills', stat: 'miniKills', n: 300, icon: '🗡️', label: (n) => `Vaincs ${n} monstres en expédition` },
      { id: 'w_defis', stat: 'dailyPlayed', n: 5, icon: '🏆', label: (n) => `Joue ${n} défis du jour` },
      { id: 'w_bastion', stat: 'bastionGames', n: 3, icon: '🏰', label: (n) => `Termine ${n} parties de Bastion` }
    ],
    REWARD: { day: { gold: 60 }, all: { glacons: 1 }, week: { gold: 400, glacons: 2 } }, // all : bonus des 3 quêtes du jour
    REROLL: 1
  };
  const questDef = (id) => QUESTS.DAY.find((q) => q.id === id) || QUESTS.WEEK.find((q) => q.id === id) || null;

  /* Défis du jour (server/daily.js) : chaque jour, une expédition et une partie de Bastion identiques pour tout le monde
   * (graine du jour), avec une contrainte ; un seul essai par défi et par jour, gratuit (ni énergie, ni Grêlons).
   * Classement du jour : salle atteinte / manche survécue, puis monstres vaincus, puis le plus tôt.
   * Au changement de jour, le podium est récompensé (PODIUM) — seulement s'il a fallu battre d'autres joueurs. */
  const DAILY = {
    // expédition : même zone, mêmes salles, même arme et même héros pour tout le monde (améliorations imposées, sans familier)
    MINI_UP: { vie: 6, force: 6, armure: 4, precision: 3, bouclier: 3, vitesse: 1, endurance: 1, cadence: 1, sac: 1, chariot: 1, potion: 1 },
    MINI_TOOL: 1,
    MINI_MODS: [
      { id: 'classique', icon: '⚖️', name: 'Classique', desc: 'Aucune contrainte : le héros du défi tel quel.' },
      { id: 'sanspotion', icon: '🚫', name: 'Sans potion', desc: 'Aucune potion de soin.', potions: 0 },
      { id: 'verre', icon: '🔪', name: 'Canon de verre', desc: 'PV ×0,6, mais dégâts ×1,4.', hp: 0.6, dmg: 1.4 },
      { id: 'colosse', icon: '🗿', name: 'Colosse', desc: 'PV ×1,5, mais dégâts ×0,75.', hp: 1.5, dmg: 0.75 },
      { id: 'vif', icon: '💨', name: 'Vif-argent', desc: 'Vitesse +30 % et vitesse d’attaque +15 %, mais PV ×0,8.', hp: 0.8, speed: 1.3, haste: 0.15 },
      { id: 'lynx', icon: '🎯', name: 'Œil de lynx', desc: '+20 % de chances de critique, mais aucune potion.', crit: 0.2, potions: 0 }
    ],
    /* Bastion : même zone, même carte et même ARSENAL pour tout le monde — les bâtiments et LA spécialisation de chacun sont
     * imposés, quels que soient les plans du joueur —, plus une contrainte et des vagues du jour.
     * Arsenal (7 bâtiments) : scierie et carrière toujours, 2 bâtiments d'attaque (dont au moins une tour qui touche les
     * volants : archers ou mage), 2 de support et 1 « bonus » (ferme ou richesse) ; une seule spécialisation chacun. */
    // Forge du jour : améliorations de la Forge du bastion imposées (les mêmes pour tous, celles du joueur ne comptent pas),
    // achetées au hasard (graine du jour) avec ce budget de Runes ; les dégâts d'une tour seulement si elle est dans l'arsenal.
    // Avec elle, le défi a la difficulté normale du Bastion (BASTION.HARD).
    BASTION_FORGE: 640,
    BASTION_ARSENAL: { always: ['scierie', 'carriere'], air: ['archers', 'mage'], attaque: 2, support: 2, extra: ['ferme', 'marche', 'banque', 'taverne', 'mine_or'] },
    BASTION_RULES: [
      { id: 'maigre', icon: '🪙', name: 'Trésor maigre', desc: 'Moins d’or au départ : 140 au lieu de 200.', start: { or: 140 } },
      { id: 'fragile', icon: '💔', name: 'Tour fragile', desc: 'La tour principale a 30 % de PV en moins.', castleHp: 0.7 },
      { id: 'sacre', icon: '🌳', name: 'Terre sacrée', desc: 'Défrichage interdit : arbres et rochers restent en place.', noClear: true },
      { id: 'sanssoin', icon: '💗', name: 'Sans soin d’urgence', desc: 'Le soin d’urgence de la tour principale est interdit.', noAbil: ['soin'] },
      { id: 'muette', icon: '🤐', name: 'Tour muette', desc: 'Aucune capacité de la tour principale (soin d’urgence compris).', noAbil: ['pluie', 'gel', 'reparation', 'soin', 'colere', 'cor'] },
      { id: 'modeste', icon: '🏚️', name: 'Tour modeste', desc: 'La tour principale ne dépasse pas le niveau 5 (territoire, capacités et niveau des bâtiments limités).', castleLvl: 5 },
      { id: 'sansvente', icon: '🔒', name: 'Sans retour', desc: 'Vente interdite, sauf un bâtiment construit depuis la dernière vague.', noSell: true },
      { id: 'disette', icon: '🥖', name: 'Disette', desc: 'Or de fin de manche divisé par deux.', waveGold: 0.5 }
    ],
    // vagues du jour : modificateurs des monstres (nombre, PV, vitesse, armure, gardiens, or)
    BASTION_WAVES: [
      { id: 'nuee', icon: '🐜', name: 'Nuée', desc: '+40 % de monstres, mais 25 % de PV en moins.', count: 1.4, hp: 0.75 },
      { id: 'geants', icon: '🦣', name: 'Géants', desc: '35 % de monstres en moins, mais +50 % de PV.', count: 0.65, hp: 1.5 },
      { id: 'course', icon: '💨', name: 'Course folle', desc: 'Monstres 20 % plus rapides, mais 10 % de PV en moins.', spd: 1.2, hp: 0.9 },
      { id: 'cuirasses', icon: '🛡️', name: 'Cuirassés', desc: 'Tous les monstres ont 15 % d’armure de plus (la magie l’ignore).', armor: 0.15 },
      { id: 'colosses', icon: '👑', name: 'Gardiens colossaux', desc: 'Gardiens : PV ×1,6 ; or des monstres +25 %.', bossHp: 1.6, gold: 1.25 },
      { id: 'prime', icon: '💰', name: 'Prime de guerre', desc: 'Or des monstres +50 %, mais +15 % de PV.', gold: 1.5, hp: 1.15 }
    ],
    PODIUM: [{ gold: 250, glacons: 1 }, { gold: 150 }, { gold: 100 }],
    BOARD: 10,   // joueurs affichés dans le classement du jour
    HIST: 7      // jours de podiums gardés
  };
  // Défis d'un jour « AAAA-MM-JJ » : zone (à tour de rôle), arme, contrainte et graines tirées du jour ;
  // Bastion : arsenal (« bâtiment/spécialisation », le même pour tous) et vagues du jour tirés à part
  function dailyDef(day) {
    const n = dayNum(day), rnd = seededRand('defi:' + day), modes = Object.keys(MINI.MODES), zones = Object.keys(BASTION.ZONES);
    const pick = (a, r = rnd) => a[Math.floor(r() * a.length)];
    const weapon = pick(Object.keys(MINI.WEAPONS)), mod = pick(DAILY.MINI_MODS);
    rnd(); // (ancien tirage de la contrainte du Bastion : garde les mêmes graines)
    const rb = seededRand('defi-bastion:' + day), A = DAILY.BASTION_ARSENAL, Bd = BASTION.BUILDINGS;
    const rule = pick(DAILY.BASTION_RULES, rb), wave = pick(DAILY.BASTION_WAVES, rb);
    const types = [...A.always], take = (list, k) => { const l = list.filter((t) => !types.includes(t)); for (let i = 0; i < k && l.length; i++) types.push(l.splice(Math.floor(rb() * l.length), 1)[0]); };
    const ofCat = (cat) => Object.keys(Bd).filter((t) => Bd[t].cat === cat);
    take(A.air, 1); take(ofCat('attaque'), A.attaque - 1); take(ofCat('support'), A.support); take(A.extra, 1);
    const arsenal = types.map((t) => `${t}/${pick(Object.keys(Bd[t].specs), rb)}`);
    // Forge du jour (tirage à part : ne change pas les autres graines)
    const rf = seededRand('defi-forge:' + day), forge = {};
    const keys = Object.keys(BASTION.META).filter((k) => !BASTION.META[k].dmg || types.includes(BASTION.META[k].dmg));
    for (let budget = DAILY.BASTION_FORGE; ;) {
      const ok = keys.filter((k) => { const c = bastionMetaCost(k, forge[k] || 0); return c !== null && c <= budget; });
      if (!ok.length) break;
      const k = ok[Math.floor(rf() * ok.length)];
      budget -= bastionMetaCost(k, forge[k] || 0); forge[k] = (forge[k] || 0) + 1;
    }
    return {
      day,
      mini: { mode: modes[((n % modes.length) + modes.length) % modes.length], weapon, mod: mod.id, seed: Math.floor(rnd() * 1e9) },
      bastion: { zone: zones[(((n + 1) % zones.length) + zones.length) % zones.length], rule: rule.id, wave: wave.id, arsenal, forge, seed: Math.floor(rnd() * 2147483647) >>> 0 }
    };
  }
  const dailyMod = (id) => DAILY.MINI_MODS.find((m) => m.id === id) || DAILY.MINI_MODS[0];
  // contrainte inconnue (partie commencée avant un changement de la liste) : rien
  const dailyRule = (id) => DAILY.BASTION_RULES.find((r) => r.id === id) || { id, icon: '📅', name: 'Défi', desc: '' };
  const dailyWave = (id) => DAILY.BASTION_WAVES.find((r) => r.id === id) || null;
  // Règles du moteur du Bastion (G.rules) pour un défi : contrainte + vagues + arsenal ; plans = l'arsenal
  function dailyBastionRules(def) {
    const R = dailyRule(def.rule), Wv = dailyWave(def.wave), ars = def.arsenal || [];
    const rules = { ...R, wave: Wv ? Wv.id : null };
    delete rules.icon; delete rules.name; delete rules.desc;
    if (Wv) { rules.wv = { ...Wv }; for (const k of ['id', 'icon', 'name', 'desc']) delete rules.wv[k]; }
    if (ars.length) rules.only = ars.map((k) => k.split('/')[0]);
    const plans = ars.flatMap((k) => { const t = k.split('/')[0]; return (BASTION.BUILDINGS[t] || {}).plan ? [t, k] : [k]; });
    if (def.forge) { rules.meta = { ...def.forge }; rules.hard = true; } // Forge du jour + difficulté normale (défis créés avant : ni l'une ni l'autre)
    return { rules, plans };
  }

  /* ------------------------------------------------------------------ */
  /* Personnalisation du visage (5 choix par trait)                      */
  /* ------------------------------------------------------------------ */
  const LOOK_OPTIONS = {
    hairStyle: ['Courte', 'En pics', 'Longue', 'Crête', 'Chignon'],
    eyes: ['Ronds', 'Brillants', 'Endormis', 'Féroces', 'Grands'],
    nose: ['Petit', 'Pointu', 'Rond', 'Retroussé', 'Crochu'],
    mouth: ['Sourire', 'Neutre', 'Étonnée', 'Rieuse', 'Croc']
  };
  const DEFAULT_LOOK = { cape: 0, skin: 1, hair: 0, hairStyle: 0, eyes: 0, nose: 0, mouth: 0 };
  // Apparence aléatoire (nouveaux comptes, bots)
  function randomLook(rnd) {
    const r = rnd || Math.random, pick = (n) => Math.floor(r() * n);
    return { cape: pick(PALETTE.capes.length), skin: pick(5), hair: pick(PALETTE.hair.length), hairStyle: pick(5), eyes: pick(5), nose: pick(5), mouth: pick(5) };
  }
  // Valide et complète une apparence (valeurs hors limites -> défaut)
  function sanitizeLook(l) {
    const o = l || {}, ok = (v, n) => Number.isInteger(v) && v >= 0 && v < n;
    const lim = { cape: PALETTE.capes.length, skin: PALETTE.skin.length, hair: PALETTE.hair.length, hairStyle: 5, eyes: 5, nose: 5, mouth: 5 };
    const out = {};
    for (const k of Object.keys(lim)) out[k] = ok(o[k], lim[k]) ? o[k] : DEFAULT_LOOK[k];
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Monstres                                                            */
  /* era : 1 = givre (1-30), 2 = corruption (31-60), 3 = feu (61-90)      */
  /* ------------------------------------------------------------------ */
  const MOBS = {
    // Ère 1 — prairie / givre
    gobelin: { name: 'Gobelin', era: 1, from: 1, shape: 'goblin', color: '#5fae3a', hp: 32, dmg: 5, speed: 62, range: 22, cd: 1, size: 13, xp: 4, gold: 1, w: 10 },
    loup: { name: 'Loup', era: 1, from: 2, shape: 'wolf', color: '#8a8378', hp: 24, dmg: 4, speed: 108, range: 22, cd: 0.8, size: 13, xp: 4, gold: 1, w: 7 },
    gobelin_archer: { name: 'Gobelin archer', era: 1, from: 3, shape: 'goblin', bow: true, color: '#4d8f2f', hp: 22, dmg: 5, speed: 58, range: 200, cd: 1.6, size: 12, ranged: 'arrow', xp: 5, gold: 1, w: 5 },
    sanglier: { name: 'Sanglier', era: 1, from: 4, shape: 'boar', color: '#7a5135', hp: 65, dmg: 9, speed: 72, range: 24, cd: 1.1, size: 16, xp: 7, gold: 2, w: 5 },
    loup_neige: { name: 'Loup des neiges', era: 1, from: 6, shape: 'wolf', color: '#e3edf5', hp: 42, dmg: 6, speed: 112, range: 22, cd: 0.8, size: 14, onHit: { slow: 0.25, dur: 1.2 }, xp: 7, gold: 2, w: 6 },
    golem_glace: { name: 'Golem de glace', era: 1, from: 11, shape: 'golem', color: '#9fd3ff', hp: 170, dmg: 14, speed: 40, range: 30, cd: 1.6, size: 22, xp: 18, gold: 5, w: 3 },
    esprit_givre: { name: 'Esprit du givre', era: 1, from: 16, shape: 'wisp', color: '#bfe6ff', hp: 38, dmg: 7, speed: 70, range: 220, cd: 1.8, size: 12, ranged: 'frost', onHit: { slow: 0.3, dur: 1.5 }, xp: 9, gold: 2, w: 4 },
    treant: { name: 'Arbre déraciné', era: 1, from: 999, shape: 'treant', color: '#2f6b4a', hp: 130, dmg: 12, speed: 46, range: 30, cd: 1.4, size: 20, xp: 14, gold: 4, w: 0 },
    // expéditions uniquement (champ de baies) : jamais en défense de tour
    corbeau: { name: 'Corbeau', era: 1, from: 999, shape: 'bird', color: '#2c2c38', hp: 28, dmg: 5, speed: 120, range: 20, cd: 0.9, size: 11, xp: 5, gold: 1, w: 0 },
    gelee_caverne: { name: 'Gelée des cavernes', era: 1, from: 999, shape: 'slime', color: '#7fa8c8', hp: 36, dmg: 5, speed: 50, range: 22, cd: 1.1, size: 12, onHit: { slow: 0.3, dur: 2 }, xp: 5, gold: 1, w: 0 },
    araignee_cristal: { name: 'Araignée de cristal', era: 1, from: 999, shape: 'spider', color: '#6a4fa8', hp: 60, dmg: 8, speed: 90, range: 200, cd: 1.4, size: 12, ranged: 'frost', xp: 9, gold: 2, w: 0 },
    sentinelle_obsidienne: { name: 'Sentinelle d’obsidienne', era: 1, from: 999, shape: 'golem', color: '#3a2e44', hp: 220, dmg: 15, speed: 38, range: 30, cd: 1.6, size: 20, xp: 20, gold: 5, w: 0 },
    renard: { name: 'Renard', era: 1, from: 999, shape: 'wolf', color: '#d9772e', hp: 28, dmg: 5, speed: 115, range: 22, cd: 0.8, size: 12, xp: 4, gold: 1, w: 0 },
    ours_noir: { name: 'Ours noir', era: 1, from: 999, shape: 'bear', color: '#2e2a30', hp: 150, dmg: 13, speed: 60, range: 28, cd: 1.3, size: 18, xp: 15, gold: 4, w: 0 },
    squelette_maudit: { name: 'Squelette archer maudit', era: 1, from: 999, shape: 'skeleton', color: '#c8d0b8', hp: 55, dmg: 8, speed: 70, range: 220, cd: 1.5, size: 13, ranged: 'arrow', xp: 10, gold: 2, w: 0 },
    mulot: { name: 'Mulot', era: 1, from: 999, shape: 'rat', color: '#a87a4e', hp: 20, dmg: 4, speed: 120, range: 18, cd: 0.8, size: 9, xp: 3, gold: 1, w: 0 },
    lievre: { name: 'Lièvre', era: 1, from: 999, shape: 'rabbit', color: '#a8865a', hp: 40, dmg: 6, speed: 110, range: 20, cd: 0.9, size: 12, xp: 6, gold: 1, w: 0 },
    feu_follet: { name: 'Feu follet', era: 1, from: 999, shape: 'wisp', color: '#e8902e', hp: 60, dmg: 10, speed: 70, range: 220, cd: 1.6, size: 13, ranged: 'fire', onHit: { burn: 3, dur: 3 }, xp: 12, gold: 3, w: 0 },

    // Ère 2 — corruption verte
    rampant: { name: 'Rampant putride', era: 2, from: 31, shape: 'crawler', color: '#7fd13b', hp: 80, dmg: 8, speed: 70, range: 22, cd: 1, size: 14, onHit: { poison: 3, dur: 4 }, xp: 10, gold: 3, w: 9 },
    crapaud: { name: 'Crapaud toxique', era: 2, from: 32, shape: 'toad', color: '#58a62a', hp: 60, dmg: 7, speed: 55, range: 210, cd: 1.8, size: 14, ranged: 'poison', onHit: { poison: 3, dur: 3 }, xp: 11, gold: 3, w: 5 },
    champignon: { name: 'Champignon explosif', era: 2, from: 33, shape: 'shroom', color: '#b14cff', hp: 50, dmg: 26, speed: 78, range: 26, cd: 1, size: 13, explode: { radius: 90, poison: 4, dur: 4 }, xp: 9, gold: 3, w: 4 },
    mutant: { name: 'Mutant', era: 2, from: 36, shape: 'zombie', color: '#6b8f3a', hp: 240, dmg: 16, speed: 42, range: 28, cd: 1.5, size: 20, xp: 22, gold: 6, w: 3 },
    araignee: { name: 'Araignée', era: 2, from: 40, shape: 'spider', color: '#3e4a2a', hp: 45, dmg: 6, speed: 120, range: 20, cd: 0.7, size: 11, onHit: { poison: 2, dur: 3 }, xp: 7, gold: 2, w: 5 },

    // Ère 3 — feu
    diablotin: { name: 'Diablotin', era: 3, from: 61, shape: 'imp', color: '#e5462e', hp: 90, dmg: 10, speed: 105, range: 22, cd: 0.8, size: 12, onHit: { burn: 3, dur: 3 }, xp: 12, gold: 3, w: 9 },
    salamandre: { name: 'Salamandre', era: 3, from: 62, shape: 'salamander', color: '#ff8a1a', hp: 80, dmg: 10, speed: 60, range: 230, cd: 1.7, size: 14, ranged: 'fire', onHit: { burn: 3, dur: 3 }, xp: 13, gold: 3, w: 5 },
    chien_infernal: { name: 'Chien infernal', era: 3, from: 64, shape: 'hound', color: '#5a2320', hp: 120, dmg: 13, speed: 120, range: 24, cd: 0.8, size: 15, xp: 14, gold: 4, w: 5 },
    elementaire: { name: 'Élémentaire de feu', era: 3, from: 67, shape: 'elemental', color: '#ff7a1a', hp: 360, dmg: 20, speed: 40, range: 30, cd: 1.5, size: 22, aura: { burn: 2, radius: 70 }, xp: 28, gold: 8, w: 3 },

    // Bosses (abilities : slam / summon / volley / charge / rain / ring / cone / cross / leap — voir BOSS_PHASE)
    // p2 : phase 2 (à 50 % des PV) — name, speed (×), cd (× les temps de recharge), mod (réglages changés par type), add (nouvelles attaques)
    sanglier_geant: { name: 'Sanglier géant', boss: 1, shape: 'boar', color: '#5e3a22', hp: 600, dmg: 22, speed: 55, range: 40, cd: 1.4, size: 38, xp: 120, gold: 40, abilities: [{ type: 'charge', cd: 7, dmg: 2 }], p2: { name: 'Ruée furieuse', speed: 1.2, cd: 0.85, mod: { charge: { chain: 2 } }, add: [{ type: 'slam', cd: 8, radius: 150, dmg: 1.2 }] } },
    yeti: { name: 'Yéti', boss: 1, shape: 'golem', color: '#f2f6fa', hp: 900, dmg: 28, speed: 50, range: 46, cd: 1.6, size: 42, xp: 180, gold: 60, abilities: [{ type: 'slam', cd: 6, radius: 150, dmg: 1.5, slow: 0.4 }], p2: { name: 'Avalanche', speed: 1.15, cd: 0.85, add: [{ type: 'rain', cd: 7, n: 4, r: 75, dmg: 1.1, el: 'frost', slow: 0.5 }] } },
    loup_alpha: { name: 'Loup alpha', boss: 1, shape: 'wolf', color: '#5c5650', hp: 1100, dmg: 30, speed: 90, range: 40, cd: 1, size: 36, xp: 240, gold: 80, abilities: [{ type: 'summon', cd: 8, mob: 'loup_neige', count: 4 }, { type: 'leap', cd: 9, r: 120, dmg: 1.4 }], p2: { name: 'Hurlement de la meute', speed: 1.25, cd: 0.75, add: [{ type: 'ring', cd: 8, ri: 80, ro: 260, dmg: 0.9, el: 'frost', slow: 0.5 }] } },
    golem_ancien: { name: 'Golem de givre ancien', boss: 1, shape: 'golem', color: '#7cb8e8', hp: 1400, dmg: 40, speed: 38, range: 50, cd: 1.8, size: 48, xp: 320, gold: 110, abilities: [{ type: 'slam', cd: 6, radius: 180, dmg: 1.5, slow: 0.5 }, { type: 'volley', cd: 9, count: 12, proj: 'frost', dmg: 0.6 }], p2: { name: 'Onde glaciale', speed: 1.1, cd: 0.85, add: [{ type: 'ring', cd: 8, ri: 110, ro: 320, dmg: 1.2, el: 'frost', slow: 0.5 }] } },
    sorciere_givre: { name: 'Sorcière du givre', boss: 1, shape: 'wisp', color: '#d6f0ff', hp: 1500, dmg: 30, speed: 55, range: 260, cd: 1.4, size: 34, ranged: 'frost', onHit: { slow: 0.4, dur: 2 }, xp: 380, gold: 130, abilities: [{ type: 'volley', cd: 5, count: 16, proj: 'frost', dmg: 0.7 }, { type: 'summon', cd: 10, mob: 'esprit_givre', count: 4 }, { type: 'rain', cd: 8, n: 3, r: 70, dmg: 1, el: 'frost', slow: 0.4 }], p2: { name: 'Blizzard', speed: 1.15, cd: 0.8, mod: { rain: { n: 6, r: 80 } } } },
    treant_colossal: { name: 'Tréant colossal', boss: 2, shape: 'treant', color: '#24563a', hp: 2500, dmg: 55, speed: 32, range: 60, cd: 2, size: 70, xp: 900, gold: 350, abilities: [{ type: 'slam', cd: 6, radius: 220, dmg: 1.4, slow: 0.4 }, { type: 'summon', cd: 9, mob: 'treant', count: 3 }], p2: { name: 'Racines furieuses', speed: 1.1, cd: 0.85, add: [{ type: 'cross', cd: 7, len: 460, w: 36, dmg: 1.2, slow: 0.6 }] } },

    crapaud_roi: { name: 'Crapaud-roi', boss: 1, shape: 'toad', color: '#3f8a1e', hp: 1800, dmg: 45, speed: 45, range: 240, cd: 1.6, size: 40, ranged: 'poison', onHit: { poison: 6, dur: 4 }, xp: 450, gold: 150, abilities: [{ type: 'volley', cd: 6, count: 14, proj: 'poison', dmg: 0.6 }, { type: 'leap', cd: 8, r: 130, dmg: 1.3, el: 'poison', poison: 6, puddle: true }], p2: { name: 'Marée toxique', speed: 1.1, cd: 0.8, add: [{ type: 'ring', cd: 8, ri: 90, ro: 300, dmg: 1, el: 'poison', poison: 6 }] } },
    araignee_reine: { name: 'Araignée reine', boss: 1, shape: 'spider', color: '#2b3320', hp: 2000, dmg: 50, speed: 70, range: 46, cd: 1.2, size: 42, onHit: { poison: 6, dur: 4 }, xp: 520, gold: 170, abilities: [{ type: 'summon', cd: 7, mob: 'araignee', count: 6 }, { type: 'cone', cd: 8, len: 340, half: 0.42, dmg: 1, el: 'poison', slow: 0.6 }], p2: { name: 'Couvée', speed: 1.2, cd: 0.75, add: [{ type: 'leap', cd: 7, r: 110, dmg: 1.3, el: 'poison', poison: 5 }] } },
    champignon_titan: { name: 'Champignon titan', boss: 1, shape: 'shroom', color: '#9a2fe6', hp: 2200, dmg: 55, speed: 40, range: 50, cd: 1.6, size: 48, xp: 600, gold: 190, abilities: [{ type: 'slam', cd: 6, radius: 200, dmg: 1.2, poison: 8 }, { type: 'summon', cd: 9, mob: 'champignon', count: 4 }], p2: { name: 'Pluie de spores', speed: 1.1, cd: 0.85, add: [{ type: 'rain', cd: 7, n: 5, r: 80, dmg: 0.9, el: 'poison', poison: 6, puddle: true }] } },
    abomination: { name: 'Abomination', boss: 1, shape: 'zombie', color: '#4f6e2a', hp: 2500, dmg: 70, speed: 42, range: 56, cd: 1.6, size: 52, xp: 700, gold: 220, abilities: [{ type: 'charge', cd: 7, dmg: 2 }, { type: 'slam', cd: 8, radius: 170, dmg: 1.3, poison: 6 }], p2: { name: 'Folie', speed: 1.2, cd: 0.85, mod: { charge: { chain: 2 } } } },
    liche_putride: { name: 'Liche putride', boss: 1, shape: 'wisp', color: '#a8ff5e', hp: 2600, dmg: 55, speed: 55, range: 280, cd: 1.3, size: 38, ranged: 'poison', onHit: { poison: 8, dur: 4 }, xp: 800, gold: 250, abilities: [{ type: 'volley', cd: 5, count: 18, proj: 'poison', dmg: 0.6 }, { type: 'summon', cd: 10, mob: 'mutant', count: 2 }, { type: 'cross', cd: 9, len: 420, w: 30, dmg: 1, el: 'poison', poison: 6 }], p2: { name: 'Anneau de peste', speed: 1.1, cd: 0.8, add: [{ type: 'ring', cd: 8, ri: 100, ro: 320, dmg: 1.1, el: 'poison', poison: 8 }] } },
    mere_spore: { name: 'La Mère-Spore', boss: 2, shape: 'mother', color: '#c6ff5e', hp: 4000, dmg: 80, speed: 28, range: 70, cd: 2, size: 80, xp: 2000, gold: 700, abilities: [{ type: 'volley', cd: 5, count: 20, proj: 'poison', dmg: 0.5 }, { type: 'summon', cd: 7, mob: 'champignon', count: 5 }, { type: 'slam', cd: 9, radius: 260, dmg: 1.2, poison: 10 }], p2: { name: 'Floraison', speed: 1.1, cd: 0.85, add: [{ type: 'rain', cd: 7, n: 6, r: 85, dmg: 0.9, el: 'poison', poison: 8, puddle: true }] } },

    seigneur_diablotin: { name: 'Seigneur diablotin', boss: 1, shape: 'imp', color: '#b8251a', hp: 2800, dmg: 75, speed: 80, range: 46, cd: 1, size: 36, onHit: { burn: 8, dur: 3 }, xp: 900, gold: 280, abilities: [{ type: 'summon', cd: 6, mob: 'diablotin', count: 6 }, { type: 'leap', cd: 8, r: 120, dmg: 1.4, el: 'fire', burn: 8 }], p2: { name: 'Rage infernale', speed: 1.3, cd: 0.7, add: [{ type: 'cone', cd: 8, len: 300, half: 0.5, dmg: 1.1, el: 'fire', burn: 8 }] } },
    salamandre_ancienne: { name: 'Salamandre ancienne', boss: 1, shape: 'salamander', color: '#ff5a1a', hp: 3000, dmg: 70, speed: 50, range: 280, cd: 1.4, size: 44, ranged: 'fire', onHit: { burn: 10, dur: 3 }, xp: 1000, gold: 300, abilities: [{ type: 'volley', cd: 5, count: 18, proj: 'fire', dmg: 0.6 }, { type: 'cone', cd: 7, len: 360, half: 0.4, dmg: 1.2, el: 'fire', burn: 10 }], p2: { name: 'Brasier', speed: 1.1, cd: 0.85, add: [{ type: 'rain', cd: 7, n: 5, r: 80, dmg: 1, el: 'fire', burn: 8 }] } },
    cerbere: { name: 'Cerbère', boss: 1, shape: 'hound', color: '#3a1512', hp: 3200, dmg: 90, speed: 95, range: 50, cd: 0.9, size: 46, xp: 1100, gold: 330, abilities: [{ type: 'charge', cd: 6, dmg: 2 }, { type: 'summon', cd: 9, mob: 'chien_infernal', count: 3 }, { type: 'cone', cd: 8, len: 320, half: 0.38, dmg: 1.1, el: 'fire', burn: 8 }], p2: { name: 'Trois têtes', speed: 1.15, cd: 0.85, mod: { cone: { heads: 3 }, charge: { chain: 2 } } } },
    golem_obsidienne: { name: 'Golem d’obsidienne', boss: 1, shape: 'golem', color: '#2a2030', hp: 3500, dmg: 110, speed: 36, range: 56, cd: 1.8, size: 54, xp: 1300, gold: 380, abilities: [{ type: 'slam', cd: 6, radius: 220, dmg: 1.4, burn: 10 }, { type: 'cross', cd: 9, len: 440, w: 34, dmg: 1.1, el: 'fire', burn: 8 }], p2: { name: 'Éruption', speed: 1.1, cd: 0.85, add: [{ type: 'rain', cd: 6, n: 6, r: 85, dmg: 1.1, el: 'fire', burn: 10 }] } },
    phenix_noir: { name: 'Phénix noir', boss: 1, shape: 'wisp', color: '#ff3d1a', hp: 3400, dmg: 80, speed: 75, range: 300, cd: 1.2, size: 40, ranged: 'fire', onHit: { burn: 10, dur: 3 }, xp: 1400, gold: 400, abilities: [{ type: 'volley', cd: 4, count: 20, proj: 'fire', dmg: 0.55 }, { type: 'rain', cd: 8, n: 3, r: 75, dmg: 1, el: 'fire', burn: 8 }], p2: { name: 'Ailes de braise', speed: 1.2, cd: 0.8, mod: { rain: { n: 6 } }, add: [{ type: 'ring', cd: 9, ri: 100, ro: 330, dmg: 1, el: 'fire', burn: 10 }] } },
    geant_magma: { name: 'Géant de magma', boss: 2, shape: 'elemental', color: '#ff5a1a', hp: 5000, dmg: 140, speed: 30, range: 80, cd: 2, size: 90, aura: { burn: 8, radius: 160 }, xp: 4000, gold: 1200, abilities: [{ type: 'slam', cd: 6, radius: 280, dmg: 1.4, burn: 14 }, { type: 'volley', cd: 7, count: 22, proj: 'fire', dmg: 0.5 }, { type: 'summon', cd: 10, mob: 'elementaire', count: 2 }], p2: { name: 'Fissures de lave', speed: 1.1, cd: 0.85, add: [{ type: 'cross', cd: 7, len: 520, w: 40, dmg: 1.2, el: 'fire', burn: 12 }, { type: 'rain', cd: 8, n: 5, r: 90, dmg: 1, el: 'fire', burn: 10 }] } },

    // Invocations alliées (dessinées avec le même style)
    ally_wolf: { name: 'Loup', ally: true, shape: 'wolf', color: '#9a8a74', hp: 0.6, dmg: 0.75, atkMul: 1.5, speed: 115, range: 22, cd: 0.8, size: 12 },
    ally_bear: { name: 'Ours', ally: true, shape: 'boar', color: '#6b4a2e', hp: 1.6, dmg: 1.5, atkMul: 0.9, speed: 75, range: 30, cd: 1.3, size: 18 },
    ally_skeleton: { name: 'Squelette', ally: true, shape: 'skeleton', color: '#e8e2cf', hp: 0.5, dmg: 0.5, speed: 85, range: 24, cd: 1, size: 12 },
    ally_rat: { name: 'Rat', ally: true, shape: 'rat', color: '#7d7684', hp: 0.25, dmg: 0.45, speed: 125, range: 18, cd: 0.9, size: 9, poison: { pct: 0.15, dur: 2 } },
    ally_slime: { name: 'Slime', ally: true, shape: 'slime', color: '#58c84a', hp: 3.0, dmg: 0.55, speed: 60, range: 22, cd: 1.1, size: 12, onHit: { slow: 0.3, dur: 2 } },
    ally_zombie: { name: 'Zombie', ally: true, shape: 'zombie', color: '#7a9a5a', hp: 0.9, dmg: 0.8, speed: 50, range: 26, cd: 1.3, size: 15 },
    ally_falcon: { name: 'Faucon', ally: true, flying: true, shape: 'bird', color: '#9a6a3e', hp: 0.45, dmg: 1.1, speed: 175, range: 20, cd: 1.0, size: 10 },
    ally_pigeon: { name: 'Pigeon', ally: true, flying: true, shape: 'bird', color: '#9aa3b0', hp: 0.25, dmg: 0.4, atkMul: 1.5, speed: 165, range: 18, cd: 0.8, size: 8 },
    ally_eagle: { name: 'Aigle', ally: true, flying: true, shape: 'bird', color: '#4a3220', hp: 0.7, dmg: 0.75, speed: 150, range: 24, cd: 1.2, size: 13, marks: { every: 5, v: 0.5, dur: 3 } },
    ally_skelarcher: { name: 'Squelette archer', ally: true, ranged: true, shape: 'skeleton', color: '#e8e2cf', hp: 0.5, dmg: 0.75, atkMul: 1.1, critMul: 1.2, speed: 80, range: 230, cd: 1.4, size: 12 }
  };
  const MOB_IDS = Object.keys(MOBS);

  // Bosses par manche
  const BOSS_WAVES = {
    5: ['sanglier_geant'], 10: ['yeti'], 15: ['loup_alpha'], 20: ['golem_ancien'], 25: ['sorciere_givre'], 30: ['treant_colossal'],
    35: ['crapaud_roi'], 40: ['araignee_reine'], 45: ['champignon_titan'], 50: ['abomination'], 55: ['liche_putride'], 60: ['mere_spore'],
    65: ['seigneur_diablotin'], 70: ['salamandre_ancienne'], 75: ['cerbere'], 80: ['golem_obsidienne'], 85: ['phenix_noir'], 90: ['geant_magma'],
    95: ['golem_ancien', 'liche_putride', 'cerbere'],
    100: ['treant_colossal', 'mere_spore', 'geant_magma']
  };

  /*
   * Boss à phases : attaques annoncées au sol (le sol se remplit avant l'impact) et phase 2 à 50 % des PV.
   * Les formes sont posées « au sol » : écrasées verticalement (SQUASH), comme dessinées sur le stream.
   *   slam  : cercle autour du boss          rain  : pluie de projectiles sur les héros proches (n impacts de rayon r)
   *   ring  : onde en anneau (ri → ro) : sûr tout près du boss ou loin      cone : souffle devant le boss (len, demi-angle half, heads)
   *   cross : 4 fissures en croix (len, demi-largeur w), en + puis en ×      leap : bond sur un héros (cercle r à l'arrivée)
   *   charge (chain : charges enchaînées)
   * Éléments (el) : stone (par défaut), fire (brûlure), poison (poison ; puddle = flaque), frost (ralentit).
   * Pendant qu'il prépare un souffle, une onde, des fissures ou un bond, le boss ne bouge pas et n'attaque pas.
   */
  const BOSS_PHASE = {
    AT: 0.5, // phase 2 sous 50 % des PV
    ROAR: { t: 1.3, dmg: 0.7, push: 90 }, // cri de la phase 2 : onde de choc annoncée autour du boss, qui repousse
    TELE: { slam: 1.1, rain: 1.5, ring: 1.6, cone: 1.25, cross: 1.4, leap: 1.2, flight: 0.35 }, // durées d'annonce (s)
    SQUASH: 0.6, // hauteur des formes au sol (cercle → ellipse)
    ELEMENTS: ['stone', 'fire', 'poison', 'frost'],
    RAIN_RANGE: 520 // la pluie vise les héros à cette distance du boss
  };

  /*
   * Combos entre classes : deux héros proches (moins de COMBO.R) dont les classes forment une paire déclenchent un effet commun.
   * a / b : une classe (spécialisation) ou une famille (classe de base) ; une paire de classes passe avant celle de leurs familles.
   * Le Paysan n'a pas de combo. Effets (combinables) :
   *   blast : explosion autour du monstre le plus proche du duo — dmg × moyenne des dégâts des deux héros, r ; statuts :
   *           slow, freeze (s), blind (s), burn / poison (× dégâts du héros par seconde), mark (dégâts reçus +x %), knock (recul)
   *   strike : un coup terrible sur le monstre le plus résistant près du duo (× somme des dégâts des deux héros)
   *   stun : r, freeze (s) — les boss sont seulement ralentis
   *   mark : r, v, dur — tous les monstres autour reçoivent plus de dégâts
   *   volley : n projectiles (proj) tirés par les deux héros, × dégâts du tireur (mult), burn
   *   zone : sorte (thorns, acid), r, t — posée au sol sous les monstres
   *   heal : % des PV max des héros proches ; allyHeal : % des PV des invocations des deux héros
   *   buff : { swift, fury, shield, stealth } (s) pour les héros proches (RB) ; ult : charge d'ultime en plus (les deux héros)
   */
  const COMBO = { R: 170, RB: 240, CHECK: 0.5, PAIR_CD: 30, HERO_CD: 20, NEED: 260, FEED_EVERY: 6 };
  const COMBOS = {
    // paires de spécialisations
    vapeur: { a: 'glace', b: 'feu', icon: '💨', name: 'Explosion de vapeur', color: '#dff3ff', desc: 'Grosse explosion de vapeur : dégâts de zone et monstres aveuglés.', blast: { dmg: 2.4, r: 160, blind: 3 } },
    lumiere: { a: 'paladin', b: 'soin', icon: '✨', name: 'Lumière sacrée', color: '#fff3a0', desc: 'Soigne les héros proches (20 % de leurs PV) et brûle les monstres autour.', heal: 0.2, blast: { dmg: 1.2, r: 170 } },
    peste: { a: 'necromancien', b: 'alchimiste', icon: '☠️', name: 'Peste noire', color: '#9be33a', desc: 'Une flaque d’acide ronge les monstres et les empoisonne.', zone: { kind: 'acid', r: 130, t: 6 }, blast: { dmg: 1, r: 140, poison: 0.4 } },
    // même famille
    phalange: { a: 'soldat', b: 'soldat', icon: '🛡️', name: 'Phalange', color: '#c9d3df', desc: 'Boucliers levés : les héros proches subissent deux fois moins de dégâts pendant 5 s ; les monstres sont repoussés.', buff: { shield: 5 }, blast: { dmg: 1, r: 120, knock: 50 } },
    surcharge: { a: 'mage', b: 'mage', icon: '🔮', name: 'Surcharge arcanique', color: '#c58cff', desc: 'Explosion d’énergie pure qui ralentit les monstres.', blast: { dmg: 2, r: 150, slow: 0.4 } },
    meute: { a: 'eleveur', b: 'eleveur', icon: '🐾', name: 'Appel de la meute', color: '#c8a070', desc: 'Les invocations des deux héros sont soignées (30 %) et les héros proches accélèrent.', allyHeal: 0.3, buff: { swift: 5 } },
    salve: { a: 'archer', b: 'archer', icon: '🏹', name: 'Salve croisée', color: '#ffe7a0', desc: 'Une pluie de 12 flèches sur les monstres autour.', volley: { n: 12, proj: 'arrow', mult: 0.8 } },
    execution: { a: 'assassin', b: 'assassin', icon: '🗡️', name: 'Exécution', color: '#ff4d6d', desc: 'Les deux lames frappent ensemble le monstre le plus résistant.', strike: { mult: 2.2 } },
    duo: { a: 'menestrel', b: 'menestrel', icon: '🎶', name: 'Duo enchanteur', color: '#ff9fd0', desc: 'Les héros proches frappent plus fort et plus vite pendant 6 s.', buff: { fury: 6, swift: 6 } },
    // familles différentes
    runique: { a: 'soldat', b: 'mage', icon: '⚔️', name: 'Lame runique', color: '#9fd3ff', desc: 'Onde runique : dégâts de zone, les monstres touchés subissent +25 % de dégâts pendant 4 s.', blast: { dmg: 1.6, r: 130, mark: 0.25 } },
    ruee: { a: 'soldat', b: 'eleveur', icon: '🐗', name: 'Charge de la meute', color: '#c08040', desc: 'Les monstres autour sont renversés et étourdis.', blast: { dmg: 1.4, r: 140, knock: 70, freeze: 0.8 } },
    couverture: { a: 'soldat', b: 'archer', icon: '🛡️', name: 'Couverture', color: '#e0c080', desc: 'Boucliers pour les héros proches (5 s) et une volée de flèches.', buff: { shield: 5 }, volley: { n: 6, proj: 'arrow', mult: 0.7 } },
    tenaille: { a: 'soldat', b: 'assassin', icon: '🔪', name: 'Prise en tenaille', color: '#ff6a4d', desc: 'Un coup terrible sur le monstre le plus résistant, qui reste marqué.', strike: { mult: 1.8, mark: 0.2 } },
    hymne: { a: 'soldat', b: 'menestrel', icon: '🎺', name: 'Hymne des braves', color: '#ffd34d', desc: 'Les héros proches frappent 40 % plus fort pendant 6 s.', buff: { fury: 6 } },
    ronces: { a: 'mage', b: 'eleveur', icon: '🌿', name: 'Ronces enchantées', color: '#6fbf4a', desc: 'Des ronces surgissent sous les monstres : ils sont ralentis et empoisonnés.', zone: { kind: 'thorns', r: 140, t: 8 }, blast: { dmg: 1.1, r: 140, poison: 0.3 } },
    enflammees: { a: 'mage', b: 'archer', icon: '🔥', name: 'Flèches enflammées', color: '#ff9a3c', desc: '10 flèches de feu qui brûlent les monstres.', volley: { n: 10, proj: 'fire', mult: 0.8, burn: 0.25 } },
    eclat: { a: 'mage', b: 'assassin', icon: '✶', name: 'Éclat aveuglant', color: '#fff6c0', desc: 'Un éclair de lumière : dégâts et monstres aveuglés 4 s (une attaque sur deux ratée).', blast: { dmg: 1.4, r: 160, blind: 4 } },
    arcanique: { a: 'mage', b: 'menestrel', icon: '🎼', name: 'Chant arcanique', color: '#b98cff', desc: 'Les héros proches attaquent plus vite (6 s) ; l’ultime des deux héros se charge.', buff: { swift: 6 }, ult: 0.15 },
    chasse: { a: 'eleveur', b: 'archer', icon: '🦅', name: 'Chasse royale', color: '#d8c4a0', desc: 'Tous les monstres autour sont marqués (+30 % de dégâts reçus, 6 s) ; une volée de flèches suit.', mark: { r: 260, v: 0.3, dur: 6 }, volley: { n: 6, proj: 'arrow', mult: 0.7 } },
    embuscade: { a: 'eleveur', b: 'assassin', icon: '🐍', name: 'Embuscade', color: '#7fd13b', desc: 'Morsures venimeuses : poison et monstres immobilisés 1 s.', blast: { dmg: 1.3, r: 140, poison: 0.5, freeze: 1 } },
    berceuse: { a: 'eleveur', b: 'menestrel', icon: '🎵', name: 'Berceuse', color: '#bfe6ff', desc: 'Les monstres autour s’endorment 2,5 s (les boss sont seulement ralentis).', stun: { r: 200, freeze: 2.5 } },
    lames: { a: 'archer', b: 'assassin', icon: '🌧️', name: 'Pluie de lames', color: '#d8dde3', desc: '12 projectiles sur les monstres autour.', volley: { n: 12, proj: 'arrow', mult: 0.7 } },
    rythme: { a: 'archer', b: 'menestrel', icon: '🥁', name: 'Rythme de chasse', color: '#ffb347', desc: 'Les héros proches attaquent 40 % plus vite pendant 6 s.', buff: { swift: 6 } },
    danse: { a: 'assassin', b: 'menestrel', icon: '💃', name: 'Danse des lames', color: '#ff7ad9', desc: 'Tourbillon de lames autour du duo, qui disparaît ensuite 2 s (invisible).', blast: { dmg: 1.8, r: 120 }, stealth: 2 }
  };
  const COMBO_IDS = Object.keys(COMBOS);
  // combo de deux classes (ou null) : la paire de spécialisations passe avant la paire de familles
  function comboOf(a, b) {
    if (!CLASSES[a] || !CLASSES[b]) return null;
    const fa = familyOf(a), fb = familyOf(b);
    const score = (x, cls, fam) => (x === cls ? 2 : x === fam ? 1 : 0);
    let best = null, bs = 0;
    for (const id of COMBO_IDS) {
      const c = COMBOS[id];
      const s1 = score(c.a, a, fa) && score(c.b, b, fb) ? score(c.a, a, fa) + score(c.b, b, fb) : 0;
      const s2 = score(c.a, b, fb) && score(c.b, a, fa) ? score(c.a, b, fb) + score(c.b, a, fa) : 0;
      const sc = Math.max(s1, s2);
      if (sc > bs) { bs = sc; best = id; }
    }
    return best;
  }
  // combos possibles pour une classe : [[id, classe ou famille partenaire]]
  function combosFor(cls) {
    if (!CLASSES[cls]) return [];
    const f = familyOf(cls), out = [];
    for (const id of COMBO_IDS) {
      const c = COMBOS[id];
      if (c.a === cls || c.a === f) out.push([id, c.b]);
      else if (c.b === cls || c.b === f) out.push([id, c.a]);
    }
    return out;
  }

  /*
   * Modificateurs de partie (« twists ») : une partie rapide automatique sur deux (réglage twistEvery) en reçoit un,
   * tiré au hasard (jamais le même deux fois de suite) ; l'admin peut aussi en choisir un au lancement.
   * Effets lus par le moteur : mobHp, mobDmg, mobSpeed, mobCount (×, monstres hors boss pour PV et vitesse), elite (× chance),
   * bossDouble (chaque boss arrive avec son jumeau : PV de chacun ×), hunt (portée de chasse maximale des héros),
   * aggro (× portée de repérage des monstres), towerRange (× portée de la tour), rewards (× XP et Grêlons), gold (× Grêlons),
   * glacons (× glaçons des boss), bossLoot (× chance de butin de boss). view : effet visuel sur le stream (fog, night).
   */
  const TWISTS = {
    brouillard: { icon: '🌫️', name: 'Brouillard', view: 'fog', short: 'Héros et tour voient moins loin · récompenses +10 %', desc: 'Un épais brouillard : les héros chassent moins loin et la tour tire moins loin. Récompenses +10 %.', hunt: 420, towerRange: 0.8, rewards: 1.1 },
    rapides: { icon: '💨', name: 'Monstres rapides', short: 'Monstres 35 % plus rapides, 15 % de PV en moins', desc: 'Les monstres courent 35 % plus vite, mais ont 15 % de PV en moins.', mobSpeed: 1.35, mobHp: 0.85 },
    butin: { icon: '💰', name: 'Double butin', short: 'Grêlons, glaçons et butin des boss ×2', desc: 'Grêlons ×2, glaçons des boss ×2 et deux fois plus de chances de trouver une pièce de set de boss.', gold: 2, glacons: 2, bossLoot: 2 },
    deuxboss: { icon: '👹', name: 'Boss en double', short: 'Chaque boss arrive avec son jumeau', desc: 'Chaque boss arrive avec son jumeau (chacun un peu moins résistant) : deux fois plus de glaçons.', bossDouble: 0.72 },
    nuit: { icon: '🌙', name: 'Nuit', view: 'night', short: 'Monstres +15 % de dégâts · récompenses +20 %', desc: 'La nuit tombe : les monstres frappent 15 % plus fort et repèrent les héros de plus loin. Récompenses +20 %.', mobDmg: 1.15, aggro: 1.2, rewards: 1.2 },
    nuee: { icon: '🐜', name: 'Nuée', short: '1,5 fois plus de monstres, bien moins résistants', desc: 'Une fois et demie plus de monstres, mais bien moins résistants.', mobCount: 1.5, mobHp: 0.62 },
    elites: { icon: '⭐', name: 'Horde d’élite', short: 'Trois fois plus d’élites', desc: 'Trois fois plus d’élites (plus résistants, mais quatre fois plus de récompenses chacun).', elite: 3 }
  };
  const TWIST_IDS = Object.keys(TWISTS);
  // identifiant de modificateur valide (pas une propriété héritée comme « constructor »)
  const isTwist = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(TWISTS, id);
  // modificateur tiré au hasard (pas le même que le précédent)
  function pickTwist(prev, rand) {
    const list = TWIST_IDS.filter((id) => id !== prev);
    return list[Math.floor((rand || Math.random)() * list.length)];
  }

  /* ------------------------------------------------------------------ */
  /* Améliorations d'équipe                 */
  /* ------------------------------------------------------------------ */

  // Améliorations d'équipe (votées pendant l'entracte avec les écus de la partie)
  /*
   * Spécialisation de la tour : choisie au premier vote d'équipe (gratuit). Ensuite, chaque vote propose
   * 2 des 8 améliorations de cette tour, le Pacte de sang et « Économiser » (+ la Résurrection s'il y a un mort).
   */
  const TOWER_SPECS = {
    attaque: { name: 'Tour d’attaque', icon: '⚔️', color: '#c0392b', desc: 'Tirs puissants sur une cible unique et gros bonus d’attaque pour les héros.' },
    defense: { name: 'Tour de défense', icon: '🛡️', color: '#4e6d95', desc: 'Remparts autour des habitations (nord, sud, est, ouest) et défense des héros.' },
    soin: { name: 'Tour de soin', icon: '💚', color: '#2e9e57', desc: 'Soins des héros, murets autour des habitations, réanimation.' },
    mage: { name: 'Tour de mage', icon: '🔮', color: '#8e44ad', desc: 'Sorts de zone (feu, givre, éclairs, météores ; −40 % contre les boss), vitesse d’attaque et charge d’ultime des héros.' }
  };
  const UPGRADES = {
    // premier vote : spécialisation de la tour (gratuite)
    spec_attaque: { towerSpec: 'attaque', name: 'Tour d’attaque', icon: '⚔️', desc: TOWER_SPECS.attaque.desc, cost: 0, growth: 1, max: 1 },
    spec_defense: { towerSpec: 'defense', name: 'Tour de défense', icon: '🛡️', desc: TOWER_SPECS.defense.desc, cost: 0, growth: 1, max: 1 },
    spec_soin: { towerSpec: 'soin', name: 'Tour de soin', icon: '💚', desc: TOWER_SPECS.soin.desc, cost: 0, growth: 1, max: 1 },
    spec_mage: { towerSpec: 'mage', name: 'Tour de mage', icon: '🔮', desc: TOWER_SPECS.mage.desc, cost: 0, growth: 1, max: 1 },
    // ---- tour d'attaque
    at_bolt: { tower: 'attaque', name: 'Grande arbalète', icon: '🏹', desc: 'La tour tire des carreaux sur une cible unique (boss et élites d’abord) ; +50 % de dégâts par niveau', cost: 60, growth: 1.45, max: 6 },
    at_rate: { tower: 'attaque', needs: 'at_bolt', name: 'Mécanisme rapide', icon: '⚙️', desc: '+20 % de cadence de tir de la tour', cost: 90, growth: 1.5, max: 5 },
    at_sniper: { tower: 'attaque', needs: 'at_bolt', name: 'Tir de précision', icon: '🎯', desc: '+30 % de dégâts de la tour contre les boss et les élites', cost: 100, growth: 1.5, max: 5 },
    at_mark: { tower: 'attaque', needs: 'at_bolt', name: 'Marque de la tour', icon: '📍', desc: 'Les cibles de la tour subissent +10 % de dégâts pendant 4 s', cost: 120, growth: 1.6, max: 3 },
    at_forge: { tower: 'attaque', name: 'Forge de guerre', icon: '🔨', desc: '+12 % de dégâts pour tous les héros', cost: 90, growth: 1.45, max: 8 },
    at_cry: { tower: 'attaque', name: 'Cri de guerre', icon: '📯', desc: '+8 % de vitesse d’attaque pour tous les héros', cost: 110, growth: 1.5, max: 5 },
    at_crit: { tower: 'attaque', name: 'Œil du chasseur', icon: '👁️', desc: '+5 % de chances de critique pour tous les héros', cost: 100, growth: 1.5, max: 5 },
    at_execute: { tower: 'attaque', name: 'Coup de grâce', icon: '🗡️', desc: 'Les héros font +20 % de dégâts aux monstres sous 30 % de PV', cost: 120, growth: 1.55, max: 4 },
    // ---- tour de défense
    df_wall_n: { tower: 'defense', wall: 'n', name: 'Rempart nord', icon: '🧱', desc: 'Construit (puis renforce) un rempart au nord des habitations : les monstres doivent le casser, et il arrête leurs tirs venus de l’extérieur', cost: 70, growth: 1.5, max: 3 },
    df_wall_s: { tower: 'defense', wall: 's', name: 'Rempart sud', icon: '🧱', desc: 'Construit (puis renforce) un rempart au sud des habitations : les monstres doivent le casser, et il arrête leurs tirs venus de l’extérieur', cost: 70, growth: 1.5, max: 3 },
    df_wall_e: { tower: 'defense', wall: 'e', name: 'Rempart est', icon: '🧱', desc: 'Construit (puis renforce) un rempart à l’est des habitations : les monstres doivent le casser, et il arrête leurs tirs venus de l’extérieur', cost: 70, growth: 1.5, max: 3 },
    df_wall_w: { tower: 'defense', wall: 'w', name: 'Rempart ouest', icon: '🧱', desc: 'Construit (puis renforce) un rempart à l’ouest des habitations : les monstres doivent le casser, et il arrête leurs tirs venus de l’extérieur', cost: 70, growth: 1.5, max: 3 },
    df_stone: { tower: 'defense', name: 'Pierre taillée', icon: '🪨', desc: '+30 % de PV pour tous les remparts (et les répare) ; dresse une tour d’angle entre deux remparts voisins pour fermer le passage', cost: 100, growth: 1.5, max: 5 },
    df_spikes: { tower: 'defense', name: 'Pieux', icon: '🔱', desc: 'Les monstres qui frappent un rempart se blessent', cost: 90, growth: 1.5, max: 4 },
    df_armor: { tower: 'defense', name: 'Armurerie', icon: '🛡️', desc: '+6 % de réduction de dégâts pour tous les héros', cost: 110, growth: 1.5, max: 5 },
    df_keep: { tower: 'defense', name: 'Donjon renforcé', icon: '🏰', desc: '+10 % de PV max pour la tour (et autant de soin)', cost: 60, growth: 1.25, max: 10 },
    // ---- tour de soin
    so_fountain: { tower: 'soin', name: 'Fontaine de vie', icon: '⛲', desc: 'Soin d’entracte de la tour : +13 % de PV (10 % → 75 % au niveau 5)', cost: 70, growth: 1.45, max: 5 },
    so_wall: { tower: 'soin', name: 'Murets', icon: '🌿', desc: 'Construit (puis renforce) de petits murets tout autour des habitations', cost: 90, growth: 1.5, max: 3 },
    so_wallheal: { tower: 'soin', needs: 'so_wall', name: 'Murets bénis', icon: '✨', desc: 'Les murets soignent un peu les héros à côté (0,4 % de PV par seconde par niveau)', cost: 100, growth: 1.6, max: 2 },
    so_vigor: { tower: 'soin', name: 'Vigueur', icon: '❤️', desc: '+8 % de PV max pour tous les héros', cost: 90, growth: 1.45, max: 5 },
    so_regen: { tower: 'soin', name: 'Souffle de vie', icon: '💚', desc: 'Les héros régénèrent 0,3 % de leurs PV max par seconde', cost: 110, growth: 1.55, max: 4 },
    so_leech: { tower: 'soin', name: 'Bénédiction', icon: '🕊️', desc: 'Les héros se soignent de 1 % des dégâts qu’ils infligent', cost: 100, growth: 1.5, max: 3 },
    so_cleanse: { tower: 'soin', name: 'Purification', icon: '💧', desc: 'Poison et brûlure durent 25 % moins longtemps sur les héros', cost: 80, growth: 1.5, max: 3 },
    so_sanctuary: { tower: 'soin', name: 'Sanctuaire des âmes', icon: '⛑️', desc: 'Réanime 1 héros mort à la fin de chaque manche (2 au niveau 2)', cost: 180, growth: 1.8, max: 2 },
    // ---- tour de mage
    mg_fire: { tower: 'mage', name: 'Boule de feu', icon: '🔥', desc: 'La tour lance des boules de feu sur le plus gros groupe de monstres', cost: 80, growth: 1.5, max: 5 },
    mg_frost: { tower: 'mage', name: 'Nova de givre', icon: '❄️', desc: 'Onde de givre autour de la tour : ralentit les monstres, et les gèle à partir du niveau 3', cost: 90, growth: 1.5, max: 4 },
    mg_lightning: { tower: 'mage', name: 'Chaîne d’éclairs', icon: '⚡', desc: 'Un éclair qui rebondit sur 1 monstre de plus par niveau (−15 % de dégâts à chaque rebond)', cost: 100, growth: 1.5, max: 4 },
    mg_meteor: { tower: 'mage', name: 'Pluie de météores', icon: '☄️', desc: 'Toutes les 15 s, des météores tombent sur les monstres (2 par niveau)', cost: 150, growth: 1.6, max: 3 },
    mg_amp: { tower: 'mage', name: 'Amplification', icon: '✴️', desc: '+12 % de dégâts des sorts de la tour', cost: 100, growth: 1.5, max: 5 },
    mg_rate: { tower: 'mage', name: 'Canalisation', icon: '⏳', desc: 'Sorts de la tour 6 % plus fréquents', cost: 100, growth: 1.5, max: 5 },
    mg_haste: { tower: 'mage', name: 'Hâte', icon: '💨', desc: '+4 % de vitesse d’attaque pour tous les héros', cost: 80, growth: 1.45, max: 5 },
    mg_focus: { tower: 'mage', name: 'Concentration', icon: '🔮', desc: 'Les ultimes des héros se chargent 8 % plus vite', cost: 90, growth: 1.45, max: 5 },
    // proposée seulement s'il y a au moins un héros mort (les héros ne réapparaissent pas d'eux-mêmes)
    revive: { name: 'Résurrection', icon: '💖', desc: 'Réanime un héros mort au hasard à 60% de ses PV', cost: 40, growth: 1.3, max: 999, revive: true },
    pact: { name: 'Pacte de sang', icon: '💀', desc: 'Manche suivante : ennemis +50% PV et nombre, récompenses ×2', cost: 0, growth: 1, max: 999, challenge: true },
    // proposée au hasard dans les votes quand la carte a été bien récoltée
    nature: { name: 'Vitalité de la nature', icon: '🌱', desc: 'Les points de récolte de la carte récupèrent 30 % de leurs ressources', cost: 0, growth: 1, max: 999, nature: true },
    // proposée quand l'équipe ne peut payer aucune des deux améliorations de la tour
    save: { name: 'Économiser', icon: '🪙', desc: 'Ne rien acheter cette fois : les ressources restent de côté pour une prochaine amélioration', cost: 0, growth: 1, max: 999, save: true }
  };

  /* ------------------------------------------------------------------ */
  /* Ressources (pierre, bois, baies) : récoltées par les héros sur la carte (réserve d'équipe de la partie)
   * et gagnées dans les expéditions (réserve du compte)                                                     */
  /* ------------------------------------------------------------------ */
  const RESOURCES = {
    pierre: { name: 'Pierre', icon: '🪨', color: '#9aa3ae', node: 'rocher' },
    bois: { name: 'Bois', icon: '🪵', color: '#a8703f', node: 'arbre' },
    baies: { name: 'Baies', icon: '🫐', color: '#7a4fd6', node: 'buisson' }
  };
  const RES_IDS = Object.keys(RESOURCES);
  // ressource principale de chaque tour (la tour de mage équilibre les trois)
  const TOWER_RES = { attaque: 'bois', defense: 'pierre', soin: 'baies' };
  const HARVEST = {
    PER_KIND: 10,         // points de récolte de chaque sorte au début d'une partie
    AMOUNT: [110, 180],   // ressources dans un point de récolte
    RANGE: 70,            // un héros à moins de RANGE px d'un point récolte automatiquement
    RATE: 1.5,            // ressources par seconde et par héros
    PAUSE_MUL: 0.5,       // pendant l'entracte, on récolte deux fois moins vite
    NATURE_REGROW: 0.3,   // vote « Vitalité de la nature » : part des ressources rendue à chaque point
    NATURE_CHANCE: 0.4,   // chance que ce choix apparaisse dans un vote (si la carte a été entamée)
    REGROW_WAVES: 5,      // un point vidé repousse ailleurs, plein, à la fin de la 5e manche qui suit
    START: 30             // réserve de chaque ressource au début de la partie
  };
  // Coût d'une amélioration au niveau lvl, en ressources : sa ressource principale + 1/3 d'une autre
  // (tour de mage : deux ressources à peu près équilibrées). Résurrection : des baies.
  function upgradeResCost(id, lvl) {
    const u = UPGRADES[id];
    if (!u || u.challenge || u.nature || u.save || u.towerSpec || !u.cost) return {};
    const v = Math.round(u.cost * Math.pow(u.growth, lvl || 0));
    if (u.revive) return { baies: v };
    const k = Object.keys(UPGRADES).filter((x) => UPGRADES[x].tower === u.tower).indexOf(id);
    if (u.tower === 'mage') {
      const [a, b] = [['pierre', 'bois'], ['bois', 'baies'], ['baies', 'pierre']][k % 3];
      return { [a]: Math.round(v * 0.7), [b]: Math.round(v * 0.62) };
    }
    const main = TOWER_RES[u.tower], others = RES_IDS.filter((r) => r !== main);
    return { [main]: v, [others[k % 2]]: Math.round(v / 3) };
  }
  const canPay = (stock, cost) => Object.entries(cost).every(([r, n]) => (stock[r] || 0) >= n);
  const costText = (cost) => Object.entries(cost).map(([r, n]) => `${RESOURCES[r].icon} ${n}`).join(' + ');

  /* ------------------------------------------------------------------ */
  /* Expéditions solo (onglet « Expéditions ») : en temps réel, */
  /* vues du dessus, de salle en salle (simulation : expedition.js).     */
  /* Chaque mode rapporte une ressource et des butins au compte.         */
  /* ------------------------------------------------------------------ */
  const MINI = {
    ENERGY_MAX: 3,          // charges d'énergie au plus
    ENERGY_HOURS: 6,        // 1 énergie toutes les 6 h ; une expédition coûte 1 énergie
    ELITE_EVERY: 5,         // toutes les 5 salles : une salle d'élite (la sortie apparaît une fois l'élite vaincue)
    BOSS_EVERY: 10,         // toutes les 10 salles : le gardien de la zone (au changement de décor)
    DECOR_ROOMS: 10,        // un nouveau décor toutes les 10 salles (3 décors, puis le dernier se répète)
    POTIONS: 2,             // potions de soin par expédition (touche A : 35 % des PV)
    POTION_HEAL: 0.35,
    // Statistiques d'expédition (propres aux expéditions, améliorées avec les ressources du compte)
    BASE: { hp: 100, dmg: 10, armor: 0, crit: 0.05, shield: 20, speed: 150, haste: 0, stamina: 100 }, // speed : px/s ; haste : vitesse d'attaque en plus
    // Arène vue du dessus (une salle = un écran)
    ARENA: { W: 960, H: 600, WALL: 40 },
    // shotDmg : les tirs et sorts (classes à distance) font 60 % des dégâts d'un coup d'arme, en échange de la sécurité
    HERO: { speed: 175, radius: 14, atkCd: 0.42, shotCd: 0.5, shotDmg: 0.6, meleeRange: 64, meleeArc: 1.1, shotSpeed: 540, shotRange: 380, harvestReach: 66, skillCd: 6 },
    // Bouclier (clic droit maintenu) : il encaisse les coups avec ses points ; parade parfaite = coup reçu juste après l'avoir levé
    SHIELD: { parryWindow: 0.22, regen: 0.25, regenDelay: 1, breakTime: 2, slow: 0.5 },
    HARVEST: { perHit: 2, slot: 15 },        // ressources par coup de récolte ; une case du sac = 15 ressources ou 1 butin
    BAG: { base: 5, per: 5, pocket: 5 },     // sac : 5 cases (+5 par niveau) ; au niveau max, poche sécurisée de 5 cases
    CART: { base: 10, per: 10, away: 2 },    // seau / charrette : 10 cases (+10 par niveau) ; renvoyé(e), revient 2 salles plus tard
    DEATH_KEEP: 0.25,       // mort : on ne garde que 25 % des ressources du sac (rien du reste non renvoyé)
    REINFORCE: { after: 20, every: 5, count: 2 }, // 20 s après l'entrée dans la salle, des renforts arrivent toutes les 5 s (jamais de butin ; aucun en salle d'élite ou de gardien)
    SPRINT: { mult: 1.5, drain: 34, regen: 22, delay: 0.6, min: 15 }, // Maj : sprint ×1,5 ; endurance dépensée par seconde, rechargée après 0,6 s, 15 pour repartir
    // Espace : roulade — bond rapide (0,3 s), puis 1 s d'invulnérabilité ; coûte 50 d'endurance, qui ne remonte pas pendant l'invulnérabilité
    ROLL: { cost: 50, invuln: 1, dash: 0.3, speed: 500 },
    // monstres présents au départ d'une salle normale ou riche (à éliminer avant de pouvoir rentrer) : 3, puis +1 toutes les 6 salles (8 au plus) ;
    // chaque monstre en plus retarde les renforts de 2 s (20 s → 30 s au plus)
    START_MOBS: 3, MOBS_EVERY: 6, MOBS_MAX: 8, REINF_PER_MOB: 2,
    FOUNTAIN: { hps: 10, time: 3 },  // fontaine des salles de repos : 10 PV/s pendant 3 s au total
    ROOMS: {
      normal: { name: 'Salle', icon: '🗡️', exit: 10, nodes: [3, 4], mobs: true },
      riche: { name: 'Salle riche', icon: '🌟', exit: 20, nodes: [7, 9], mobs: true, chance: 0.12 },
      repos: { name: 'Salle de repos', icon: '⛲', exit: 10, nodes: [1, 2], mobs: false, chance: 0.06 },
      elite: { name: 'Salle d’élite', icon: '⚔️', exit: 0, nodes: [2, 2], mobs: true },
      gardien: { name: 'Gardien de zone', icon: '👑', exit: 0, nodes: [1, 2], mobs: true },
      // salle d'événement (environ 1 salle sur 8) : différente dans chaque zone (voir EVENTS), sans monstre ni renfort
      event: { name: 'Événement', icon: '🎉', exit: 6, nodes: [0, 0], mobs: false, chance: 0.15 }
    },
    // Butins des monstres (1 case du sac chacun) : servent à améliorer le sac et le seau / la charrette
    TROPHIES: {
      os: { name: 'Os', icon: '🦴', zone: 'mine' }, cristal: { name: 'Éclat de cristal', icon: '💠', zone: 'mine' },
      obsidienne: { name: 'Cœur d’obsidienne', icon: '🔮', zone: 'mine', rare: true },
      peau: { name: 'Peau de bête', icon: '🐾', zone: 'foret' }, croc: { name: 'Croc', icon: '🦷', zone: 'foret' },
      crane: { name: 'Crâne maudit', icon: '💀', zone: 'foret', rare: true },
      plume: { name: 'Plume', icon: '🪶', zone: 'champ' }, ecaille: { name: 'Écaille', icon: '🐚', zone: 'champ' },
      braise: { name: 'Braise de feu follet', icon: '🔥', zone: 'champ', rare: true },
      // butin rare des élites et des gardiens (toutes les zones) : soigne entièrement un familier au camp, même K.-O.
      fiole: { name: 'Potion de familier', icon: '🧴', zone: null, rare: true, pet: true },
      // butin rare propre à chaque zone (récolte réussie, ruches, événements) : il sert à améliorer l'outil de la zone
      gemme: { name: 'Gemme', icon: '💎', zone: 'mine', rare: true, zoneLoot: true },
      seve: { name: 'Sève dorée', icon: '💧', zone: 'foret', rare: true, zoneLoot: true },
      miel: { name: 'Rayon de miel', icon: '🍯', zone: 'champ', rare: true, zoneLoot: true }
    },
    /* Récolte en mini-jeu (un par zone) : le temps continue de s'écouler (les monstres aussi). Rendement : de ×0,4 (tout raté) à ×1,5
     * (tout parfait) de ce que contient le point, +10 % par niveau de l'outil de la zone. Jamais zéro.
     * Réglage « récolte rapide » (page) : pas de mini-jeu, rendement ×1 coup après coup comme avant. */
    HV: {
      MIN: 0.4, MAX: 1.5, TOOL: 0.1,
      SAFE: 70,          // un monstre à moins de 70 px (entre les bords) : le clic attaque au lieu de lancer la récolte (retour joueur)
      CHUNK: [8, 0.4],   // une récolte prend au plus 8 + 0,4 × salle de ce que contient le point (les gros points en demandent plusieurs)
      SCORE: { perfect: 1, good: 0.6, miss: 0 },
      // caverne : 3 coups de pioche au bon moment (un curseur traverse la jauge ; un coup raté fait rebondir la pioche)
      mine: { strikes: 3, pass: 0.95, zone: [0.42, 0.82], good: 0.11, perfect: 0.035, toolGood: 0.012, toolPerfect: 0.006, pause: 0.25, missPause: 0.6 },
      // forêt : 6 coups en rythme, gauche puis droite en alternance ; l'arbre tombe ensuite vers la visée
      foret: { beats: 6, every: 0.46, lead: 0.75, good: 0.15, perfect: 0.06, toolWin: 0.012, sap: 0.7,
        fall: { len: 190, w: 30, dmg: 2.5, stun: 1.5, tool: 0.25 } },
      // clairière : cueillir les baies mûres qui apparaissent sur le buisson (pas les vertes ni les empoisonnées)
      // (assoupli : baies visibles 1,5 s, moins rapprochées, plus de mûres, vertes moins pénalisantes, poison plus doux)
      champ: { time: 3.6, toolTime: 0.2, slots: 8, life: 1.5, toolLife: 0.1, every: [0.3, 0.45], ripe: 0.68, green: 0.2, greenPenalty: 0.25, poisonDmg: 0.03, goldHeal: 0.12, combo: 4 },
      // durée minimale d'une récolte (secondes réelles) : borne du serveur
      MIN_TIME: { mine: 1.4, foret: 3.0, champ: 2.2 }
    },
    // Mécaniques propres à chaque zone (salles générées par graine : identiques sur la page et au serveur)
    ZONES: {
      mine: {
        dark: [0.9, 0.93, 0.92],     // obscurité hors de la torche du héros et des lanternes (selon le décor)
        lanterns: [2, 3], lanternR: 170, // lanternes à allumer (en passant à côté) : elles éclairent la salle pour de bon
        gem: 0.12,                   // 12 % des points de récolte cachent une gemme (un coup parfait la fait tomber)
        vein: { chance: 0.35, amt: 1.8 }, // filon caché contre un mur : +80 % de pierre, toujours une gemme
        // éboulements : une ombre annonce les pierres qui tombent ; elles blessent tout le monde (monstres compris)
        rocks: { first: [6, 9], every: [8, 12], warn: 1.3, r: 50, count: [1, 2, 3], hero: 0.14, mob: 2.5, stun: 1 },
        air: { from: 11, time: [0, 70, 55], dps: 0.03 } // salles profondes : réserve d'air (s), puis 3 % des PV max par seconde
      },
      foret: {
        trees: 1.5, treeAmt: 0.75, sap: 0.15, // plus d'arbres (chacun un peu moins de bois) ; 15 % ont de la sève dorée
        wrath: { at: 4, first: 2, max: 4 }, // colère de la forêt : au 4e arbre abattu dans une salle, 2 tréants ; puis 1 par arbre (4 au plus)
        bushes: 2, bushR: 38,        // buissons où se cacher (les monstres perdent la trace du héros)
        traps: [2, 3], trap: { hero: 0.08, root: 1, mob: 2, mobRoot: 2.2 }, // pièges de chasseur (héros et monstres)
        fog: [0.3, 0.55, 0.6], fogWake: 170 // brouillard : les monstres voient moins loin
      },
      champ: {
        weather: { pluie: 0.25, secheresse: 0.2 }, rain: { slow: 0.88, amt: 1.3 }, drought: { rate: 0.015, floor: 0.4 },
        hive: { chance: 0.35, hp: 3, r: 18 },   // ruche : du miel, mais un essaim qui pique tout le monde
        swarm: { life: 7, speed: 105, r: 40, every: 0.5, hero: 0.03, mob: 0.6 },
        rabbit: { chance: 0.45, at: [8, 14], speed: 200, steal: 5 }, // lapin voleur : file avec des baies d'un buisson
        goldBerry: 0.2                // 20 % des buissons cachent une baie dorée (soin)
      }
    },
    /* Comportements des monstres des expéditions : chaque monstre a le sien (MOB_BEHAVIOR), et toute attaque dangereuse
     * est annoncée au sol (zone rouge qui se remplit) : un héros sorti à temps de la zone n'est jamais touché.
     * dmg : multiplicateur des dégâts du monstre ; every : recharge (s) ; range : distance à sa cible pour se lancer ;
     * warn : durée de l'annonce (s). Les gardiens ont leurs propres attaques. */
    BEHAVIORS: {
      charge: { icon: '🐗', name: 'Chargeur', desc: 'S’arrête, montre son couloir, puis fonce tout droit ; contre un mur, il reste étourdi.', every: [4.5, 6.5], range: [110, 340], warn: 0.8, speed: 540, len: 320, dmg: 1.4, wallStun: 1.8, trail: 34 },
      leap: { icon: '🐸', name: 'Sauteur', desc: 'Bondit sur une zone marquée au sol : sors du cercle.', every: [4.5, 6.5], range: [90, 330], warn: 0.85, r: 58, dmg: 1.2, slow: [0.55, 1.6], puddle: 48 },
      bomb: { icon: '💥', name: 'Explosif', desc: 'S’approche, gonfle vite puis explose (les autres monstres en prennent un peu) : éloigne-toi tout de suite, ou tue-le avant.', trigger: 75, fuse: 0.8, r: 90, dmg: 2.6, mobDmg: 0.6 },
      split: { icon: '🧫', name: 'Diviseur', desc: 'Se sépare en 2 petits à sa mort.', n: 2, hp: 0.4, size: 0.72, dmg: 0.6, pop: 0.45 },
      guard: { icon: '🛡️', name: 'Blindé', desc: 'Son bouclier arrête les coups de face : contourne-le, ou frappe juste après sa grosse frappe.', front: 1.15, cut: 0.75, turn: 2.2, every: [5, 7], range: [0, 150], warn: 0.9, len: 135, half: 0.75, dmg: 1.5, open: 1.8 },
      support: { icon: '📯', name: 'Soutien', desc: 'Renforce les monstres proches et fuit le héros : à tuer en premier.', every: [5, 6.5], cast: 0.5, r: 240, dur: 4.5, again: 2.5, keep: 140, flee: 0.55, haste: 1.35, shield: 0.25 },
      burrow: { icon: '🕳️', name: 'Fouisseur', desc: 'S’enfouit (intouchable), puis ressort sous le héros : bouge quand le sol tremble.', every: [6, 8], travel: 2.5, warn: 0.8, r: 52, dmg: 1.3, out: 0.6 },
      zone: { icon: '🔥', name: 'Poseur de zones', desc: 'Couvre le sol de flaques (feu, lave) ou de toiles qui ralentissent : n’y reste pas.', every: [7.5, 10], warn: 1, r: 60, pool: 0.7, life: 3.5, dps: 0.3, hit: 0.3, web: 0.5, lava: { n: 3, r: 46, spread: 75, warn: 1.1, dmg: 0.9, life: 3 } },
      shooter: { icon: '🎯', name: 'Tireur', desc: 'Tire à sa façon : en éventail, en croix, en rafale, des bombes ou un rayon.' },
      skirmish: { icon: '🐺', name: 'Harceleur', desc: 'Mord puis recule, et revient par un autre côté.', back: [150, 190], rest: [0.9, 1.4] },
      rage: { icon: '😡', name: 'Enragé', desc: 'Sous la moitié de ses PV, il devient plus rapide et plus fort.', at: 0.5, speed: 1.45, dmg: 1.3, cd: 0.7 },
      blink: { icon: '✨', name: 'Téléporteur', desc: 'Disparaît et réapparaît près du héros (une lueur annonce où), puis tire en éventail.', every: [5.5, 7], warn: 0.6, dist: [150, 200], dmg: 0.45 }
    },
    // tirs des tireurs (dmg : multiplicateur des dégâts par projectile ; every : capacité à part, en plus du tir normal ; slow : [vitesse, durée] ;
    // cd : temps entre deux tirs × cd — éventail et rafale ×1,3 (retour joueur : à 3 ou 4 archers, les flèches s'empilaient))
    SHOTS: {
      fan: { name: 'en éventail', n: 3, spread: 0.24, dmg: 0.65, cd: 1.3 },
      cross: { name: 'en croix', every: [3.5, 4.5], warn: 0.5, speed: 200, dmg: 0.7 },
      burst: { name: 'en rafale', n: 3, gap: 0.16, dmg: 0.55, cd: 1.3 },
      lob: { name: 'des bombes', flight: 1, r: 48, dmg: 1.1, cd: 2 },
      beam: { name: 'un rayon', every: [5, 6.5], warn: 1.4, lock: 0.55, len: 720, w: 12, dmg: 1.4, slow: [0.65, 1.2] }
    },
    // comportement de chaque monstre des zones (sh : tir ; el : élément ; buff : renfort du soutien ; child : nom des petits ;
    // melee : se bat au corps à corps ici même s'il tire dans la défense de tour)
    MOB_BEHAVIOR: {
      gobelin: { b: 'shooter', sh: 'lob' }, araignee: { b: 'leap' }, gelee_caverne: { b: 'split', child: 'Petite gelée' },
      golem_glace: { b: 'guard' }, esprit_givre: { b: 'shooter', sh: 'cross' }, araignee_cristal: { b: 'zone', el: 'web' },
      chien_infernal: { b: 'charge', el: 'fire' }, elementaire: { b: 'zone', el: 'lava' }, sentinelle_obsidienne: { b: 'shooter', sh: 'beam' },
      loup: { b: 'skirmish' }, sanglier: { b: 'charge' }, renard: { b: 'support', buff: 'haste' },
      loup_neige: { b: 'leap', el: 'frost' }, treant: { b: 'guard' }, ours_noir: { b: 'rage' },
      mutant: { b: 'split', child: 'Rejeton mutant' }, champignon: { b: 'bomb' }, squelette_maudit: { b: 'shooter', sh: 'burst' },
      corbeau: { b: 'charge', dive: true }, gobelin_archer: { b: 'shooter', sh: 'fan' }, mulot: { b: 'burrow' },
      crapaud: { b: 'leap', el: 'poison', melee: true }, rampant: { b: 'split', child: 'Larve putride' }, lievre: { b: 'skirmish' },
      diablotin: { b: 'support', buff: 'shield' }, salamandre: { b: 'zone', el: 'fire' }, feu_follet: { b: 'blink' }
    },
    // atout d'une élite (en plus de son comportement), tiré au hasard avec la salle ; affiché avec son nom
    ELITE_MODS: {
      rapide: { icon: '⚡', name: 'rapide', desc: 'plus rapide, attaques et recharges plus courtes', speed: 1.3, cd: 0.7 },
      volatile: { icon: '💥', name: 'volatile', desc: 'explose à sa mort (zone annoncée)', r: 95, fuse: 1.1, dmg: 2 },
      protecteur: { icon: '🛡️', name: 'protecteur', desc: 'les monstres proches subissent 40 % de dégâts en moins', r: 220, cut: 0.4 }
    },
    /* Gardiens des expéditions (une salle sur 10) : chacun a ses attaques annoncées au sol (mêmes formes que les boss de la
     * défense de tour : cercle, anneau, cône, croix, couloir de charge, chutes), puis une phase 2 à AT des PV (cri, plus rapide,
     * recharges plus courtes, une attaque en plus ; nom, vitesse et recharges : MOBS[type].p2) où il appelle 2 sbires, une seule
     * fois : ils le protègent (shield : −30 % de dégâts subis chacun) ou le soignent (heal : 1,5 % de ses PV max par seconde
     * chacun) tant qu'ils vivent, et s'enfuient à sa mort (jamais de butin ni d'XP). Un héros sorti à temps d'une zone annoncée
     * n'est jamais touché. intro : entrée en scène (s) ; roar : cri de la phase 2 (s) ; gcd : pause entre deux attaques (s). */
    GUARD: {
      AT: 0.5, intro: 1.8, roar: 1.2, gcd: 1.1, minions: 2, shield: 0.3, heal: 0.015, hp: 1, // hp : × PV des gardiens
      // every : recharge (s) ; warn : durée de l'annonce (s) ; dmg : × dégâts du gardien ; range : distance à sa cible pour la lancer
      ATTACKS: {
        slam: { icon: '💥', name: 'onde de choc', every: 6.5, warn: 1, r: 130, dmg: 1.3, range: [0, 150] },
        ring: { icon: '⭕', name: 'anneau', every: 8.5, warn: 1.2, r0: 95, r1: 235, dmg: 1.2, range: [0, 420] },
        cone: { icon: '🔺', name: 'souffle', every: 6.5, warn: 0.9, len: 270, half: 0.55, dmg: 1.3, range: [0, 280] },
        cross: { icon: '✖️', name: 'croix', every: 8, warn: 1.1, len: 640, w: 46, dmg: 1.2, range: [0, 600] },
        charge: { icon: '🐗', name: 'charge', every: 7.5, warn: 0.9, len: 430, speed: 560, dmg: 1.5, stun: 1.3, range: [120, 520] },
        leap: { icon: '🐸', name: 'bond', every: 7, warn: 1, r: 95, dmg: 1.4, range: [110, 500] },
        rocks: { icon: '☄️', name: 'chutes', every: 7.5, warn: 1.1, n: 4, r: 56, spread: 125, gap: 0.22, dmg: 1.1, range: [0, 620] },
        webs: { icon: '🕸️', name: 'toiles', every: 8, warn: 1, n: 3, r: 62, spread: 110, gap: 0.2, dmg: 0.4, life: 5, range: [0, 560] },
        line: { icon: '🌿', name: 'racines', every: 7, warn: 1, len: 600, w: 54, dmg: 1.3, range: [0, 600] },
        volley: { icon: '🎯', name: 'salve', every: 5, n: 5, spread: 0.22, dmg: 0.6, range: [0, 520] }
      },
      // slow : [vitesse, durée] infligé par les attaques de cet élément ; pool : flaque laissée (r, durée, dps × dégâts du gardien)
      ELEMENTS: {
        poison: { col: 'poison', pool: { r: 46, life: 3.5, dps: 0.25 } },
        frost: { col: 'frost', slow: [0.6, 1.4] },
        fire: { col: 'fire', pool: { r: 40, life: 3, dps: 0.28 } },
        lava: { col: 'lava', pool: { r: 42, life: 3, dps: 0.3 } },
        earth: { col: 'earth', slow: [0.55, 1.3] },
        hit: { col: 'hit' }
      },
      // atk : attaques de base ; p2 : attaque ajoutée en phase 2 ; minion : sbires (un monstre de la même zone) ; role : shield | heal
      BOSSES: {
        araignee_reine: { title: 'Reine des galeries', el: 'poison', atk: ['cone', 'webs'], p2: 'leap', minion: 'araignee', role: 'shield' },
        golem_ancien: { title: 'Cœur de l’hiver', el: 'frost', atk: ['slam', 'volley', 'charge'], p2: 'ring', minion: 'esprit_givre', role: 'heal' },
        golem_obsidienne: { title: 'Forgeron des abîmes', el: 'lava', atk: ['slam', 'cross', 'charge'], p2: 'rocks', minion: 'elementaire', role: 'heal' },
        loup_alpha: { title: 'Chef de meute', el: 'frost', atk: ['charge', 'leap'], p2: 'ring', minion: 'loup', role: 'shield' },
        treant_colossal: { title: 'Gardien des racines', el: 'earth', atk: ['slam', 'line', 'volley'], p2: 'cross', minion: 'treant', role: 'heal' },
        abomination: { title: 'L’Indicible', el: 'poison', atk: ['charge', 'slam', 'cone'], p2: 'rocks', minion: 'squelette_maudit', role: 'shield' },
        crapaud_roi: { title: 'Roi du marais', el: 'poison', atk: ['leap', 'volley'], p2: 'ring', minion: 'crapaud', role: 'heal' },
        salamandre_ancienne: { title: 'Flamme ancienne', el: 'fire', atk: ['cone', 'charge', 'volley'], p2: 'rocks', minion: 'salamandre', role: 'shield' },
        phenix_noir: { title: 'Phénix des cendres', el: 'fire', atk: ['rocks', 'cross', 'volley'], p2: 'ring', minion: 'feu_follet', role: 'heal' }
      }
    },
    // Salles d'événement (une par zone)
    EVENTS: {
      mine: { key: 'rails', name: 'Les wagonnets fous', icon: '🛤️', exit: 6, nodes: [0, 0], desc: 'Traverse les voies sans te faire renverser : du minerai et une gemme traînent entre les rails.',
        lanes: 4, carts: { speed: [300, 420], every: [2.2, 3.2] }, hit: 0.18, piles: 4 },
      foret: { key: 'marchand', name: 'Le marchand perdu', icon: '🧙', exit: 6, nodes: [2, 3], desc: 'Un marchand égaré propose trois échanges (une fois chacun).' },
      champ: { key: 'festival', name: 'Festival des récoltes', icon: '🎪', exit: 30, nodes: [10, 12], goldBerry: 0.5, desc: '30 secondes pour cueillir un maximum de baies, sans monstre !' }
    },
    // Marchand perdu (forêt) : 3 offres tirées au hasard ; on paie avec le contenu du sac
    MERCHANT: [
      { id: 'bois', name: 'Fagots', icon: '🪵', give: { common: 2 }, get: { res: 25, per: 3 } },
      { id: 'potion', name: 'Potion de soin', icon: '🧪', give: { res: 30 }, get: { potion: 1 } },
      { id: 'seve', name: 'Fiole de sève', icon: '💧', give: { common: 3 }, get: { trophy: 'seve' } },
      { id: 'soin', name: 'Tisane', icon: '🍵', give: { res: 20 }, get: { heal: 0.5 } },
      { id: 'force', name: 'Pierre à aiguiser', icon: '🗡️', give: { rare: 1 }, get: { dmg: 0.15 } }
    ],
    /* Armes des expéditions : elles ne dépendent pas de la classe. L'épée est donnée à tous ; les autres se fabriquent
     * au camp (ressources + butins des monstres) ou se débloquent avec un record de profondeur.
     * style : melee (coup en arc devant le héros), shot (projectile), magic (projectile ; compétence : explosion)
     * dmg : × dégâts d'expédition ; cd : secondes entre deux coups ; reach / arc : portée et largeur du coup ;
     * range / speed : portée et vitesse du projectile ; effets : stun, crit, pierce, splash, freeze, burn ; px : dessin ;
     * sk : sa compétence (touche E, MINI.SKILLS). */
    WEAPONS: {
      epee: { name: 'Épée courte', icon: '🗡️', px: 'sword', sk: 'tourbillon', style: 'melee', dmg: 1, cd: 0.42, reach: 64, arc: 1.1, start: true, desc: 'Équilibrée et fiable : l’arme de départ de tout aventurier.' },
      marteau: { name: 'Marteau de guerre', icon: '🔨', px: 'hammer', sk: 'seisme', style: 'melee', dmg: 1.35, cd: 0.62, reach: 66, arc: 1.0, stun: 0.18, craft: { pierre: 220, os: 6 }, desc: 'Lent mais lourd : 18 % de chances d’étourdir 0,8 s.' },
      hache: { name: 'Grande hache', icon: '🪓', px: 'greataxe', sk: 'moulinet', style: 'melee', dmg: 1.2, cd: 0.56, reach: 68, arc: 1.6, craft: { bois: 220, croc: 6 }, desc: 'Coups très larges : touche tout ce qui est devant toi.' },
      lance: { name: 'Lance', icon: '🔱', px: 'lance', sk: 'percee', style: 'melee', dmg: 1.05, cd: 0.46, reach: 96, arc: 0.5, craft: { bois: 160, pierre: 80, peau: 6 }, desc: 'Longue portée mais coup étroit : garde les monstres à distance.' },
      dagues: { name: 'Dagues jumelles', icon: '🔪', px: 'daggers', sk: 'ombre', style: 'melee', dmg: 0.62, cd: 0.27, reach: 56, arc: 1.0, crit: 0.12, unlock: { best: 15 }, desc: 'Très rapides, +12 % de chances de critique.' },
      faux: { name: 'Faux du moissonneur', icon: '🌾', px: 'scythe', sk: 'moisson', style: 'melee', dmg: 1.1, cd: 0.6, reach: 74, arc: 2.6, unlock: { zone: 'champ', room: 20 }, desc: 'Fauche presque tout autour du héros.' },
      arc: { name: 'Arc court', icon: '🏹', px: 'shortbow', sk: 'pluie', style: 'shot', proj: 'arrow', dmg: 0.6, cd: 0.5, range: 380, speed: 540, craft: { bois: 180, plume: 6 }, desc: 'Tire à distance (60 % des dégâts d’un coup d’épée, mais en sécurité).' },
      arbalete: { name: 'Arbalète', icon: '🎯', px: 'crossbow', sk: 'explosif', style: 'shot', proj: 'bolt', dmg: 0.95, cd: 0.85, range: 420, speed: 620, pierce: 1, craft: { bois: 200, pierre: 200, ecaille: 8 }, desc: 'Carreaux lourds qui traversent un monstre.' },
      arclong: { name: 'Arc long', icon: '🏹', px: 'longbow', sk: 'tircharge', style: 'shot', proj: 'arrow', dmg: 0.72, cd: 0.58, range: 540, speed: 700, unlock: { zone: 'foret', room: 20 }, desc: 'La plus longue portée : tire de très loin.' },
      baton: { name: 'Bâton arcanique', icon: '🪄', px: 'staff', tint: '#b48cff', sk: 'nova', style: 'magic', proj: 'orb', dmg: 0.6, cd: 0.5, range: 380, speed: 540, splash: 45, craft: { baies: 200, cristal: 6 }, desc: 'Ses orbes éclatent : la moitié des dégâts aux monstres tout proches.' },
      givre: { name: 'Bâton de givre', icon: '❄️', px: 'staff', tint: '#6ec6ff', sk: 'blizzard', style: 'magic', proj: 'ice', dmg: 0.55, cd: 0.5, range: 380, speed: 520, freeze: 0.2, unlock: { zone: 'mine', room: 20 }, desc: '20 % de chances de geler la cible 0,8 s.' },
      feu: { name: 'Bâton de feu', icon: '🔥', px: 'staff', tint: '#ff6a1a', sk: 'meteore', style: 'magic', proj: 'fire', dmg: 0.55, cd: 0.5, range: 380, speed: 520, burn: 0.3, craft: { baies: 300, plume: 8, braise: 1 }, desc: 'Brûle la cible : 30 % des dégâts par seconde pendant 2 s.' }
    },
    /* Compétences des armes (touche E) : une par arme. cd : recharge (s) ; dmg : × dégâts d'expédition du héros (sans le
     * multiplicateur de dégâts de l'arme) ; r : rayon ; range : portée de la visée ; stun / freeze : durée (s), moitié moins
     * sur un gardien ; ward : part des dégâts subis évitée pendant la compétence ; desc : texte de l'armurerie et de l'aide ;
     * fast : le héros traverse la salle d'un coup (l'anti-triche
     * n'attend pas qu'il s'approche des monstres). Dégâts au plus sur un même monstre par utilisation : miniSkillPeak
     * (borne de l'anti-triche). */
    SKILLS: {
      tourbillon: { name: 'Tourbillon', icon: '🌀', cd: 6, r: 95, dmg: 2.2, desc: 'frappe tous les monstres autour du héros' },
      seisme: { name: 'Séisme', icon: '💥', cd: 7, len: 280, half: 0.55, speed: 700, dmg: 1.9, stun: 1.2, desc: 'une onde fend le sol devant le héros : dégâts et monstres étourdis 1,2 s (leurs attaques préparées sont interrompues)' },
      moulinet: { name: 'Moulinet', icon: '🌪️', cd: 7, dur: 1.5, n: 6, r: 90, dmg: 0.85, move: 1, ward: 0.4, desc: 'le héros tournoie 1,5 s en avançant et frappe tout autour de lui 6 fois ; −40 % de dégâts subis pendant ce temps (la roulade l’arrête)' },
      percee: { name: 'Percée', icon: '💨', cd: 6, len: 250, speed: 1100, w: 56, dmg: 2, fast: true, desc: 'une ruée vers la souris qui transperce les monstres sur son passage (invulnérable pendant la ruée)' },
      ombre: { name: 'Pas de l’ombre', icon: '🌑', cd: 8, n: 3, range: 330, gap: 0.2, dmg: 0.6, fast: true, desc: '3 sauts dans le dos des monstres proches, chacun un coup critique (invulnérable pendant ce temps)' },
      moisson: { name: 'Moisson', icon: '🌙', cd: 8, r: 145, dmg: 1.6, heal: 0.01, healMax: 3, desc: 'un grand cercle fauche tout autour du héros ; chaque monstre touché rend 1 % des PV (3 au plus)' },
      pluie: { name: 'Pluie de flèches', icon: '🌧️', cd: 7, range: 420, r: 95, delay: 0.35, n: 6, every: 0.3, dmg: 0.45, desc: 'des flèches pleuvent pendant 1,8 s sur la zone visée' },
      explosif: { name: 'Carreau explosif', icon: '💣', cd: 6, speed: 650, range: 460, r: 90, dmg: 2.2, desc: 'un carreau qui explose au premier monstre touché (ou au bout de sa course)' },
      tircharge: { name: 'Tir chargé', icon: '🎯', cd: 6, full: 1, min: 1.2, max: 4, speed: 1100, range: 720, move: 0.5, hold: true, desc: 'maintiens E pour bander l’arc (1 s), relâche : une flèche qui transperce tout sur sa ligne (plus forte bien chargée)' },
      nova: { name: 'Nova', icon: '🔮', cd: 6, range: 300, r: 95, dmg: 1.2, desc: 'une explosion là où tu vises' },
      blizzard: { name: 'Blizzard', icon: '🌨️', cd: 8, range: 400, r: 110, dur: 3, n: 6, dmg: 0.25, slow: 0.5, after: 1.5, freeze: 1.2, desc: 'une tempête de neige de 3 s sur la zone visée : les monstres dedans sont ralentis, puis gelés 1,2 s au bout de 1,5 s' },
      meteore: { name: 'Météore', icon: '☄️', cd: 7, range: 420, r: 100, delay: 0.8, dmg: 2.2, burn: 0.25, desc: 'un météore s’écrase sur la zone visée, annoncée au sol : gros dégâts et brûlure' }
    },
    GRELONS_REWARD: { base: 45, per: 6 }, // récompense « Bourse de Grêlons » (élite, gardien) : 45 + 6 × salle (75 à la 1re élite, salle 5)
    DROPS: { normal: 0.2, eliteCommons: 2, eliteRare: 0.25, bossCommons: 3, petPotion: { elite: 0.1, boss: 0.25 } }, // butins : 20 % par monstre ; élite 2 (+ rare 25 %) ; gardien : rare + 3 ; potion de familier : élite 10 %, gardien 25 %
    MODES: {
      mine: {
        name: 'Exploration de la caverne', icon: '⛏️', res: 'pierre', verb: 'Descendre dans la caverne', exit: 'hole', cart: 'seau',
        desc: 'Descends de cavité en cavité : filons de pierre et monstres des profondeurs.',
        decors: [
          { name: 'Galeries de terre', subs: ['Entrée étayée', 'Puits aux lanternes', 'Rails abandonnés', 'Salle des wagonnets', 'Boyau étroit', 'Éboulis'] },
          { name: 'Cavernes de cristal', subs: ['Grotte d’améthyste', 'Lac souterrain', 'Forêt de stalagmites', 'Géode géante', 'Pont de pierre', 'Veines bleues'] },
          { name: 'Profondeurs de magma', subs: ['Rivière de lave', 'Forge naine en ruine', 'Salle d’obsidienne', 'Cheminée volcanique', 'Trône du roi nain', 'Gouffre ardent'] }
        ],
        mobs: [['gobelin', 'araignee', 'gelee_caverne'], ['golem_glace', 'esprit_givre', 'araignee_cristal'], ['chien_infernal', 'elementaire', 'sentinelle_obsidienne']], // 3 monstres par zone, chacun dans une seule zone
        bosses: [{ type: 'araignee_reine' }, { type: 'golem_ancien' }, { type: 'golem_obsidienne' }], // gardiens (attaques : GUARD.BOSSES)
        trophies: { common: ['os', 'cristal'], rare: 'obsidienne' }, loot: 'gemme', tool: 'pioche'
      },
      foret: {
        name: 'Visite de la forêt', icon: '🌲', res: 'bois', verb: 'Entrer dans la forêt', exit: 'side', cart: 'charrette',
        desc: 'Avance de clairière en clairière : bois de qualité et bêtes sauvages.',
        decors: [
          { name: 'Sous-bois', subs: ['Clairière', 'Sentier moussu', 'Ruisseau', 'Souche géante', 'Ronds de champignons', 'Cabane de bûcheron'] },
          { name: 'Forêt profonde', subs: ['Chênes centenaires', 'Brume matinale', 'Marais', 'Racines géantes', 'Ruines oubliées', 'Cercle de pierres'] },
          { name: 'Bois maudit', subs: ['Arbres morts', 'Toiles d’araignée', 'Feux follets', 'Cimetière oublié', 'Tronc creux', 'Cœur de la forêt'] }
        ],
        mobs: [['loup', 'sanglier', 'renard'], ['loup_neige', 'treant', 'ours_noir'], ['mutant', 'champignon', 'squelette_maudit']],
        bosses: [{ type: 'loup_alpha' }, { type: 'treant_colossal' }, { type: 'abomination' }],
        trophies: { common: ['peau', 'croc'], rare: 'crane' }, loot: 'seve', tool: 'cognee'
      },
      champ: {
        name: 'Récolte de la clairière', icon: '🫐', res: 'baies', verb: 'Partir dans la clairière', exit: 'side', cart: 'charrette',
        desc: 'Traverse haies et collines : buissons chargés de baies et nuisibles affamés.',
        decors: [
          { name: 'Champs ensoleillés', subs: ['Haies de mûres', 'Meules de foin', 'Épouvantail', 'Moulin', 'Ruches', 'Verger'] },
          { name: 'Collines sauvages', subs: ['Buissons épineux', 'Rochers moussus', 'Prairie fleurie', 'Pont de bois', 'Ferme abandonnée', 'Vieux puits'] },
          { name: 'Vallée crépusculaire', subs: ['Coucher de soleil', 'Champ de citrouilles', 'Buissons géants', 'Tour en ruine', 'Lucioles', 'Autel des récoltes'] }
        ],
        mobs: [['corbeau', 'gobelin_archer', 'mulot'], ['crapaud', 'rampant', 'lievre'], ['diablotin', 'salamandre', 'feu_follet']],
        bosses: [{ type: 'crapaud_roi' }, { type: 'salamandre_ancienne' }, { type: 'phenix_noir' }],
        trophies: { common: ['plume', 'ecaille'], rare: 'braise' }, loot: 'miel', tool: 'panier'
      }
    },
    // Récompenses d'élite et de gardien (3 tirées au hasard ; l'œuf a 10 % de chances d'en faire partie)
    ELITE_REWARDS: {
      dmg: { name: 'Force du vainqueur', icon: '⚔️', desc: '+20 % de dégâts jusqu’à la fin de l’expédition' },
      hp: { name: 'Endurance', icon: '❤️', desc: '+20 % de PV max (et soin de ce bonus) jusqu’à la fin de l’expédition' },
      crit: { name: 'Œil vif', icon: '🎯', desc: '+10 % de chances de critique jusqu’à la fin de l’expédition' },
      heal: { name: 'Repos', icon: '💚', desc: 'Soigne tous les PV' },
      res: { name: 'Trésor de l’élite', icon: '💰', desc: 'Un gros tas de la ressource de la zone, à ramasser' },
      grelons: { name: 'Bourse de Grêlons', icon: '🌨️', desc: 'Des Grêlons tout de suite (gardés même en cas de mort)' },
      potion: { name: 'Fiole', icon: '🧪', desc: '+1 potion de soin' },
      egg: { name: 'Œuf mystérieux', icon: '🥚', desc: 'Un œuf de familier (monstre de cette zone, rareté au hasard) : il éclot 30 min plus tard, même si tu tombes' }
    },
    // Améliorations du compte (ressources, ou butins des monstres pour le sac et le seau / la charrette)
    UPGRADES: {
      // statistiques d'expédition (stat : statistique améliorée, per : gain par niveau)
      vie: { stat: 'hp', per: 15, name: 'Vitalité', icon: '❤️', desc: '+15 PV max en expédition', res: 'baies', cost: 70, growth: 1.17, max: 20 },
      force: { stat: 'dmg', per: 2, name: 'Force', icon: '⚔️', desc: '+2 dégâts en expédition', res: 'bois', cost: 70, growth: 1.17, max: 20 },
      armure: { stat: 'armor', per: 0.03, name: 'Armure', icon: '🛡️', desc: '+3 % de réduction des dégâts en expédition', res: 'pierre', cost: 90, growth: 1.2, max: 15 },
      precision: { stat: 'crit', per: 0.02, name: 'Précision', icon: '🎯', desc: '+2 % de chances de critique en expédition', res: 'bois', cost: 90, growth: 1.22, max: 10 },
      bouclier: { stat: 'shield', per: 10, name: 'Bouclier', icon: '🔰', desc: '+10 points de bouclier (parade au clic droit)', res: 'pierre', cost: 90, growth: 1.22, max: 10 },
      // vitesse de déplacement et vitesse d'attaque : payées avec les butins des monstres (costs[niveau actuel])
      vitesse: { stat: 'speed', per: 10, trophy: true, name: 'Vitesse', icon: '👟', desc: '+10 de vitesse de déplacement en expédition', max: 5,
        costs: [{ plume: 4, peau: 4 }, { plume: 7, croc: 7 }, { ecaille: 10, os: 10 }, { plume: 14, cristal: 14, braise: 1 }, { peau: 18, ecaille: 18, crane: 1, obsidienne: 1 }] },
      endurance: { stat: 'stamina', per: 25, trophy: true, name: 'Endurance', icon: '🏃', desc: '+25 d’endurance pour le sprint (Maj) en expédition', max: 5,
        costs: [{ os: 3, peau: 3 }, { plume: 6, ecaille: 6 }, { cristal: 9, croc: 9 }, { os: 12, plume: 12, braise: 1 }, { peau: 15, cristal: 15, crane: 1, obsidienne: 1 }] },
      cadence: { stat: 'haste', per: 0.08, trophy: true, name: 'Vitesse d’attaque', icon: '⚡', desc: '+8 % de vitesse d’attaque (et de récolte) en expédition', max: 5,
        costs: [{ croc: 4, cristal: 4 }, { os: 7, ecaille: 7 }, { croc: 10, plume: 10 }, { cristal: 14, peau: 14, obsidienne: 1 }, { os: 18, croc: 18, braise: 1, crane: 1 }] },
      // sac et seau / charrette : payés avec les butins des monstres (costs[niveau actuel])
      sac: { trophy: true, name: 'Sac', icon: '🎒', desc: '+5 cases de sac ; au niveau max, poche sécurisée (5 cases jamais perdues)', max: 5,
        costs: [{ os: 5, peau: 5 }, { plume: 8, cristal: 8 }, { croc: 12, ecaille: 12 }, { os: 16, peau: 16, obsidienne: 1 }, { plume: 20, cristal: 20, crane: 1, braise: 1 }] },
      chariot: { trophy: true, name: 'Seau / charrette', icon: '🛒', desc: '+10 cases (seau dans la caverne, charrette dans la forêt et la clairière)', max: 5,
        costs: [{ ecaille: 5, cristal: 5 }, { croc: 8, plume: 8 }, { os: 12, peau: 12 }, { braise: 1, cristal: 16, croc: 16 }, { obsidienne: 1, crane: 1, ecaille: 20, peau: 20 }] },
      bounty: { perMode: true, name: 'Gros butin', icon: '💎', desc: '+15 % de ressources par point de récolte', cost: 110, growth: 1.6, max: 6 },
      jackpot: { perMode: true, name: 'Coup de chance', icon: '🍀', desc: '+4 % de chances qu’un point de récolte soit doré (×1,5, plus avec « Fortune »)', cost: 140, growth: 1.65, max: 5 },
      fortune: { perMode: true, name: 'Fortune', icon: '👑', desc: 'Les points dorés donnent 0,5× de plus (×1,5 → ×3)', cost: 350, growth: 2, max: 3 },
      potion: { name: 'Sacoche de potions', icon: '🧪', desc: '+1 potion de soin par expédition', res: 'baies', cost: 200, growth: 2, max: 3 },
      // une amélioration de récolte par ressource (harvest_pierre, harvest_bois, harvest_baies), payée avec cette ressource
      harvest: { perRes: true, name: 'Récolteur', icon: '🧺', desc: '+10 % de récolte de cette ressource pour ton héros en défense de tour', cost: 150, growth: 1.5, max: 10 },
      // outils de zone : payés avec le butin rare de la zone (gemme, sève dorée, miel) et sa ressource (costs[niveau actuel])
      pioche: { tool: 'mine', name: 'Pioche renforcée', icon: '⛏️', desc: 'Caverne : +10 % de pierre à chaque récolte, zone de coup parfait plus large', max: 5,
        costs: [{ gemme: 1, pierre: 120 }, { gemme: 2, pierre: 220 }, { gemme: 3, pierre: 360 }, { gemme: 4, pierre: 540 }, { gemme: 6, pierre: 800 }] },
      cognee: { tool: 'foret', name: 'Hache affûtée', icon: '🪓', desc: 'Forêt : +10 % de bois à chaque récolte, rythme plus tolérant, arbres qui frappent plus fort en tombant', max: 5,
        costs: [{ seve: 1, bois: 120 }, { seve: 2, bois: 220 }, { seve: 3, bois: 360 }, { seve: 4, bois: 540 }, { seve: 6, bois: 800 }] },
      panier: { tool: 'champ', name: 'Panier', icon: '🧺', desc: 'Clairière : +10 % de baies à chaque récolte, baies visibles plus longtemps', max: 5,
        costs: [{ miel: 1, baies: 120 }, { miel: 2, baies: 220 }, { miel: 3, baies: 360 }, { miel: 4, baies: 540 }, { miel: 6, baies: 800 }] }
    }
  };
  // Grêlons de la récompense « Bourse de Grêlons » dans la salle room
  const miniGrelons = (room) => MINI.GRELONS_REWARD.base + MINI.GRELONS_REWARD.per * room;
  // Nom et icône d'un type de salle (les salles d'événement dépendent de la zone)
  const miniRoomInfo = (mode, type) => (type === 'event' ? MINI.EVENTS[mode] : MINI.ROOMS[type]) || MINI.ROOMS.normal;
  // Niveau de l'outil d'une zone (pioche, hache, panier)
  const miniToolLvl = (mode, up) => ((up || {})[(MINI.MODES[mode] || {}).tool] || 0);
  // Multiplicateur maximal de récolte d'un point (tout parfait + outil de la zone + familiers « butin ») : borne du serveur
  const miniHarvestCap = (mode, up, petLoot) => MINI.HV.MAX * (1 + MINI.HV.TOOL * miniToolLvl(mode, up)) * (1 + Math.min(0.5, petLoot || 0));
  // Armes d'expédition
  const miniWeapon = (id) => MINI.WEAPONS[id] || MINI.WEAPONS.epee;
  // compétence d'une arme (identifiant ou arme) : { id, ...MINI.SKILLS[id] }
  const miniSkill = (w) => { const W = typeof w === 'string' ? miniWeapon(w) : w || MINI.WEAPONS.epee, id = MINI.SKILLS[W.sk] ? W.sk : 'tourbillon'; return { id, ...MINI.SKILLS[id] }; };
  // dégâts au plus d'une compétence sur un même monstre par utilisation (× dégâts du héros ; critique compris pour le Pas de l'ombre,
  // brûlure comprise pour le Météore) : borne de l'anti-triche
  function miniSkillPeak(SK) {
    switch (SK.id) {
      case 'moulinet': return SK.dmg * SK.n;
      case 'ombre': return SK.dmg * SK.n * 2;
      case 'pluie': case 'blizzard': return SK.dmg * SK.n;
      case 'tircharge': return SK.max;
      case 'meteore': return SK.dmg * (1 + SK.burn * 2);
      default: return SK.dmg;
    }
  }
  function miniWeaponUnlocked(W, best) {
    if (!W || !W.unlock) return false;
    const b = best || {};
    return W.unlock.best ? Math.max(0, ...Object.values(b)) >= W.unlock.best : (b[W.unlock.zone] || 0) >= W.unlock.room;
  }
  // armes disponibles : celle de départ, celles fabriquées, et celles débloquées par un record de profondeur
  function miniArmory(m) {
    const have = new Set((m && m.weapons && m.weapons.have) || []);
    return Object.keys(MINI.WEAPONS).filter((id) => MINI.WEAPONS[id].start || have.has(id) || miniWeaponUnlocked(MINI.WEAPONS[id], m && m.best));
  }
  const miniUnlockText = (W) => (W && W.unlock ? (W.unlock.best ? `atteins la salle ${W.unlock.best} d’une expédition` : `atteins la salle ${W.unlock.room} — ${MINI.MODES[W.unlock.zone].name.toLowerCase()}`) : '');
  // Coûts mêlant ressources du compte (pierre, bois, baies) et butins des monstres
  const miniStockOf = (m, k) => (RESOURCES[k] ? ((m && m.res) || {})[k] || 0 : ((m && m.trophies) || {})[k] || 0);
  const miniCanPay = (m, cost) => !!cost && Object.entries(cost).every(([k, n]) => miniStockOf(m, k) >= n);
  // Identifiant d'une amélioration d'expédition (luck_mine, potion, harvest…) et son coût au niveau lvl
  function miniUpgradeCost(id, lvl) {
    const [key, suf] = id.split('_');
    const u = MINI.UPGRADES[key];
    if (!u || (u.perMode && !MINI.MODES[suf]) || (u.perRes && !RESOURCES[suf])) return null;
    if (u.trophy || u.tool) return u.costs[lvl || 0] ? { ...u.costs[lvl || 0] } : null; // butins des monstres (outils : butin rare + ressource de la zone)
    const v = Math.round(u.cost * Math.pow(u.growth, lvl || 0));
    return { [u.perMode ? MINI.MODES[suf].res : u.perRes ? suf : u.res]: v };
  }
  // Texte d'un coût : ressources (🪨 12) ou butins des monstres (🦴 5)
  const miniCostText = (cost) => Object.entries(cost || {}).map(([k, n]) => `${(RESOURCES[k] || MINI.TROPHIES[k] || { icon: k }).icon} ${n}`).join(' + ');
  const isTrophyCost = (id) => !!(MINI.UPGRADES[id.split('_')[0]] || {}).trophy;
  const miniUpgradeIds = () => Object.entries(MINI.UPGRADES).flatMap(([k, u]) => (u.perMode ? Object.keys(MINI.MODES).map((m) => `${k}_${m}`) : u.perRes ? RES_IDS.map((r) => `${k}_${r}`) : [k]));

  /* ------------------------------------------------------------------ */
  /* Familiers (expéditions) : achetés au chenil (Grêlons) ou éclos d'un œuf (récompense d'élite rare). */
  /* 2 familiers actifs par expédition ; ils suivent le héros et se battent seuls. Leurs PV ne remontent*/
  /* qu'avec le temps ; un familier K.-O. se repose jusqu'à 50 % de ses PV avant de repartir.          */
  /* ------------------------------------------------------------------ */
  const PETS = {
    ACTIVE_MAX: 2,
    HIT_CHANCE: 0.2,          // chance qu'un coup de monstre vise un familier plutôt que le héros
    REST_PCT: 0.5,            // un familier K.-O. doit remonter à 50 % de ses PV avant d'être réutilisé
    REGEN_PER_HOUR: 0.1,      // hors expédition : +10 % des PV max par heure
    KENNEL_PRICE: GLACONS.PRICE * 10, // prix d'un animal du chenil : 10 glaçons
    EGG_CHANCE: 0.15,         // chance que « Œuf mystérieux » fasse partie des récompenses d'élite et de gardien
    INCUBATION_MIN: 30,       // un œuf éclot 30 minutes après avoir été trouvé
    // œuf mystère (récompense des succès du 4e palier) : un monstre de n'importe quelle zone, prêt à éclore tout de suite,
    // rareté Légendaire (90 %) ou Mystique (10 %) ; tiré de préférence parmi les familiers qu'il améliore (pas de doublon inutile)
    MYSTERY_EGG: { rarity: 4, top: 5, topChance: 0.1 },
    DUP_RES: [5, 8, 12, 17, 23, 30], // œuf en double : ressources de la zone selon la rareté (30 au plus)
    MAX_LEVEL: 20,
    EVOLVE: [10, 20],         // évolutions (purement esthétiques)
    MAIN_LEVEL: 10,           // niveau requis pour accompagner le héros en défense de tour (purement esthétique)
    xpForLevel: (l) => 60 + 30 * l,
    expeditionXp: (room) => 20 + 10 * room,
    /* Effets (valeurs de rareté commune ; multipliées par la rareté pour les œufs) :
     *  bite   : morsure, % des dégâts du héros à chaque attaque du familier   aoe : % des dégâts du héros aux monstres proches (toutes les 3 s)
     *  poison / burn : la cible subit ce % des dégâts du héros par seconde pendant 2 s
     *  mark   : la cible subit +% de dégâts       weaken : la cible inflige −% de dégâts
     *  freeze / stun : chance de geler (1,2 s) ou d'étourdir (1 s) la cible
     *  guard  : absorbe ce % du 1er coup reçu par le héros dans chaque salle
     *  heal   : soigne ce % des PV max du héros toutes les 4 s
     *  taunt  : attire les coups (chance en plus d'être visé)        ranged : à distance, seuls les monstres qui tirent le touchent
     *  loot   : +% de ressources à chaque récolte       sniff : récolte seul les points proches
     *  carry  : cases de sac en plus (× 30)    rally : +% de dégâts du héros */
    KINDS: {
      // chenil (un peu moins puissants que l'idée de départ ; toujours en rareté commune)
      k_loup: { size: 14, name: 'Loup', icon: '🐺', sprite: 'ally_wolf', kennel: true, hp: 70, fx: { bite: 0.25 } },
      k_tortue: { size: 15, name: 'Tortue', icon: '🐢', sprite: 'pet_turtle', kennel: true, hp: 130, fx: { guard: 0.7 } },
      k_lapin: { size: 13, name: 'Lapin', icon: '🐰', sprite: 'pet_rabbit', kennel: true, hp: 50, fx: { heal: 0.03 } },
      k_faucon: { size: 12, name: 'Faucon', icon: '🦅', sprite: 'ally_falcon', kennel: true, hp: 45, fx: { mark: 0.15 } },
      k_ecureuil: { size: 12, name: 'Écureuil', icon: '🐿️', sprite: 'pet_squirrel', kennel: true, hp: 35, fx: { loot: 0.1, sniff: 1 } },
      k_ours: { size: 16, name: 'Ours porteur', icon: '🐻', sprite: 'ally_bear', kennel: true, hp: 160, fx: { carry: 0.1 } },
      // œufs : monstres des zones des expéditions (le nom vient de MOBS)
      gobelin: { hp: 60, fx: { bite: 0.2, loot: 0.05 } },
      gobelin_archer: { hp: 45, fx: { bite: 0.2, ranged: 1 } },
      araignee: { hp: 45, fx: { poison: 0.15 } },
      golem_glace: { hp: 150, fx: { guard: 0.5, taunt: 0.15 } },
      esprit_givre: { hp: 40, fx: { freeze: 0.12, ranged: 1 } },
      diablotin: { hp: 50, fx: { burn: 0.18 } },
      chien_infernal: { hp: 75, fx: { bite: 0.3 } },
      salamandre: { hp: 55, fx: { burn: 0.15, ranged: 1 } },
      elementaire: { hp: 110, fx: { aoe: 0.12 } },
      loup: { hp: 70, fx: { bite: 0.22, rally: 0.05 } },
      sanglier: { hp: 110, fx: { stun: 0.15 } },
      loup_neige: { hp: 75, fx: { bite: 0.2, freeze: 0.06 } },
      rampant: { hp: 65, fx: { poison: 0.12, weaken: 0.05 } },
      treant: { hp: 140, fx: { heal: 0.03, taunt: 0.1 } },
      mutant: { hp: 170, fx: { taunt: 0.25 } },
      crapaud: { hp: 60, fx: { weaken: 0.12 } },
      champignon: { hp: 45, fx: { aoe: 0.08, weaken: 0.05 } },
      corbeau: { hp: 40, fx: { mark: 0.1, loot: 0.06, ranged: 1 } },
      gelee_caverne: { hp: 70, fx: { weaken: 0.08, taunt: 0.1 } },
      araignee_cristal: { hp: 50, fx: { freeze: 0.1, ranged: 1 } },
      sentinelle_obsidienne: { hp: 180, fx: { guard: 0.6, taunt: 0.2 } },
      renard: { hp: 45, fx: { bite: 0.18, loot: 0.08 } },
      ours_noir: { hp: 170, fx: { bite: 0.2, taunt: 0.15 } },
      squelette_maudit: { hp: 50, fx: { bite: 0.22, mark: 0.05, ranged: 1 } },
      mulot: { hp: 30, fx: { loot: 0.12, sniff: 1 } },
      lievre: { hp: 45, fx: { heal: 0.025, rally: 0.04 } },
      feu_follet: { hp: 45, fx: { burn: 0.12, aoe: 0.05, ranged: 1 } }
    }
  };
  const PET_CAPS = { freeze: 0.4, stun: 0.4, taunt: 0.5, guard: 1, heal: 0.08, carry: 0.3, loot: 0.5, mark: 0.5, weaken: 0.5, rally: 0.3 };
  // Effets d'un familier selon sa rareté (sniff / ranged ne changent pas)
  function petPower(kind, rarity) {
    const K = PETS.KINDS[kind], m = (RARITIES[rarity || 0] || RARITIES[0]).mult, out = {};
    if (!K) return out;
    for (const [k, v] of Object.entries(K.fx)) out[k] = k === 'sniff' || k === 'ranged' ? v : Math.min(PET_CAPS[k] || 9, +(v * m).toFixed(3));
    return out;
  }
  const petMaxHp = (kind, rarity) => Math.round((PETS.KINDS[kind] || { hp: 50 }).hp * (1 + ((RARITIES[rarity || 0] || RARITIES[0]).mult - 1) / 2));
  const petStage = (level) => (level >= PETS.EVOLVE[1] ? 2 : level >= PETS.EVOLVE[0] ? 1 : 0);
  const petName = (kind) => { const K = PETS.KINDS[kind]; return K ? K.name || (MOBS[kind] ? MOBS[kind].name : kind) : kind; };
  const petSprite = (kind) => (PETS.KINDS[kind] && PETS.KINDS[kind].sprite) || kind;
  // Description lisible des effets
  function petFxText(kind, rarity) {
    const f = petPower(kind, rarity), p = (v) => `${Math.round(v * 100)} %`;
    const T = {
      bite: (v) => `mord les monstres : ${p(v)} de tes dégâts par attaque`, aoe: (v) => `frappe les monstres autour de lui (toutes les 3 s) : ${p(v)} de tes dégâts`,
      poison: (v) => `empoisonne : ${p(v)} de tes dégâts par seconde pendant 2 s`, burn: (v) => `brûle : ${p(v)} de tes dégâts par seconde pendant 2 s`,
      mark: (v) => `marque sa cible : +${p(v)} de dégâts subis`, weaken: (v) => `affaiblit sa cible : −${p(v)} de dégâts`,
      freeze: (v) => `${p(v)} de chances de geler sa cible (1,2 s)`, stun: (v) => `${p(v)} de chances d’étourdir sa cible (1 s)`,
      guard: (v) => `absorbe ${p(v)} du premier coup reçu dans chaque salle`, heal: (v) => `soigne ${p(v)} de tes PV max toutes les 4 s`,
      taunt: (v) => `attire les coups (+${p(v)} de chances d’être visé)`, ranged: () => 'reste à distance : seuls les monstres qui tirent peuvent le toucher',
      loot: (v) => `+${p(v)} de ressources à chaque récolte`, sniff: () => 'récolte tout seul les points proches',
      carry: (v) => `+${Math.round(v * 30)} cases de sac`, rally: (v) => `+${p(v)} de dégâts pour le héros`
    };
    return Object.entries(f).map(([k, v]) => (T[k] ? T[k](v) : k));
  }

  // Statistiques d'expédition d'un joueur (base + améliorations « Vitalité », « Force »…)
  function miniStats(up) {
    const s = { ...MINI.BASE };
    for (const u of Object.values(MINI.UPGRADES)) if (u.stat) s[u.stat] += u.per * ((up || {})[Object.keys(MINI.UPGRADES).find((k) => MINI.UPGRADES[k] === u)] || 0);
    s.armor = Math.min(0.6, s.armor);
    return s;
  }
  // multiplicateur du coup de chance : ×1,5, +0,5 par niveau de « Fortune » (×3 au maximum)
  const miniJackpotMul = (up, mode) => 1.5 + 0.5 * ((up || {})['fortune_' + mode] || 0);
  // Décor d'une salle : 0-2 selon la profondeur, sous-décor 0-5 tiré de la salle et de la graine de l'expédition
  function miniDecor(room, seed) {
    const d = Math.min(2, Math.floor((room - 1) / MINI.DECOR_ROOMS));
    let h = (room * 2654435761 + (seed | 0) * 40503) >>> 0; h ^= h >>> 15;
    return { decor: d, sub: (h >>> 0) % 6 };
  }
  // Remparts (tour de défense) et murets (tour de soin) : segments autour des habitations
  const WALLS = {
    D: 250,             // rayon (repère elliptique des habitations) où se dressent les remparts
    SPAN: 36,           // chaque côté couvre ±SPAN degrés (les angles restent ouverts sans tour d'angle)
    STEP: 12,           // un segment tous les STEP degrés
    SIDES: { e: 0, s: 90, w: 180, n: 270 },
    // tours d'angle (Pierre taillée) : entre deux remparts voisins construits
    CORNERS: { se: ['s', 'e', 45], sw: ['s', 'w', 135], nw: ['n', 'w', 225], ne: ['n', 'e', 315] },
    HP: { wall: 260, muret: 120, corner: 420 }, // PV d'un segment au niveau 1 (× 1 + 0,5 par niveau, × la manche)
    REPAIR: 0.05        // part des PV réparée à chaque fin de manche (entracte)
  };

  /* ------------------------------------------------------------------ */
  /* Biomes / ères                                                       */
  /* ------------------------------------------------------------------ */
  const ERAS = [
    { id: 'frost', name: 'L’Hiver éternel', from: 1, to: 30 },
    { id: 'poison', name: 'La Corruption', from: 31, to: 60 },
    { id: 'fire', name: 'Les Terres brûlées', from: 61, to: 90 },
    { id: 'mix', name: 'Le Chaos', from: 91, to: 100 }
  ];
  /*
   * Modes de partie et difficultés (choisis par l'admin au lancement).
   * Partie rapide : 35 manches en 4 ères de 10-10-10-5 ; le terrain se corrompt à chaque manche ;
   * une seule zone dangereuse à la fois ; récompenses un peu moins intéressantes.
   */
  const MODES = {
    classic: { name: 'Classique', waves: 100, rewards: 1, hazardMax: 99, powerScale: 1 },
    // powerScale : puissance des monstres de la manche n = celle de la manche n × powerScale en classique
    // voteEvery : vote d'équipe toutes les N manches (sinon, réglage de l'admin)
    quick: { name: 'Partie rapide', waves: 35, rewards: 0.85, hazardMax: 1, powerScale: 1, voteEvery: 1 }
  };
  const DIFFICULTIES = {
    facile: { name: 'Facile', icon: '🟢', mobHp: 0.7, mobDmg: 0.75, mobCount: 0.85, rewards: 0.7 },
    normal: { name: 'Normal', icon: '🟡', mobHp: 1, mobDmg: 1, mobCount: 1, rewards: 1 },
    difficile: { name: 'Difficile', icon: '🔴', mobHp: 1.45, mobDmg: 1.3, mobCount: 1.2, rewards: 1.4 }
  };
  // Manche « équivalente » du mode classique (monstres, boss, puissance) : en partie rapide,
  // chaque ère de 10 manches couvre une ère classique de 30 manches ; les 5 dernières couvrent 91-100.
  function equivalentWave(mode, w) {
    if (mode !== 'quick') return w;
    if (w <= 30) { const era = Math.ceil(w / 10) - 1, i = w - era * 10; return era * 30 + i * 3; }
    return 90 + (w - 30) * 2;
  }
  // Ère affichée pour une manche (partie rapide : 1-10, 11-20, 21-30, 31-35)
  function eraFor(mode, w) {
    if (mode !== 'quick') return eraOfWave(w);
    return ERAS[Math.min(3, Math.floor((Math.max(1, w) - 1) / 10))];
  }

  const eraOfWave = (w) => ERAS.find((e) => w >= e.from && w <= e.to) || ERAS[ERAS.length - 1];

  /* Codes réseau compacts (instantanés serveur -> écran) */
  const NET = {
    PROJ_KINDS: ['arrow', 'bolt', 'orb', 'ice', 'fire', 'holy', 'frost', 'poison', 'fireball', 'rock', 'ballista', 'note', 'charm', 'flask', 'meteor'],
    ZONE_KINDS: ['smoke', 'poison', 'telegraph', 'tline', 'fire', 'ice', 'toxic', 'lava', 'trap', 'thorns', 'acid', 'tring', 'tcone', 'tcross', 'trock'],
    HF: { DEAD: 1, STEALTH: 2, ZOMBIE: 4, ATTACK: 8, FURY: 16, SHIELD: 32, SLOW: 64, POISON: 128, BURN: 256, ULT: 1024, RETREAT: 2048, DASH: 4096, SONG: 8192, ANTHEM: 16384, MANUAL: 32768 },
    MF: { ELITE: 1, BOSS: 2, ATTACK: 4, SLOW: 8, POISON: 16, BURN: 32, CHARGE: 64, FROZEN: 128, CHARM: 256, MARK: 512, BLIND: 1024, ENRAGE: 2048 }
  };

  /* ------------------------------------------------------------------ */
  /* Bastion (onglet « Bastion ») : défense de tour solo sur une carte en cases, générée au hasard    */
  /* à chaque partie. Entre deux vagues (sans limite de temps), le joueur construit, améliore et vend */
  /* des bâtiments (attaque, support, production, richesse), défriche (contre de l'or) et améliore la */
  /* tour principale. Simulation partagée : shared/bastion.js (la page joue, le serveur rejoue).      */
  /* Unités : distances en cases, durées en secondes.                                                */
  /* ------------------------------------------------------------------ */
  const BASTION = {
    PRICE: { champ: 75, foret: 100, mine: 125 }, // Grêlons pour lancer une partie, selon la zone (bastionPrice)
    REFUND_PART: 0.5,       // part du prix rendue en atteignant la manche REFUND_WAVE (bastionRefund)
    REFUND_WAVE: 30,        // atteindre la manche 30 (survivre aux 29 premières) rend la moitié du prix
    WIN_WAVE: 30,           // survivre à la manche 30 : victoire (zone suivante débloquée), puis mode infini au choix
    PATH: { grow: [34, 50], min: 44, max: 80 }, // longueur du chemin (en cases) : tracé sinueux, puis le plus court vers une porte de la tour
    COLS: 30, ROWS: 18,     // carte : 30 × 18 cases ; la tour principale occupe les 2 × 2 cases du milieu
    GLACON_FROM: 40, GLACON_EVERY: 10, // mode infini : 1 glaçon à la manche 40, puis toutes les 10 manches
    HEAL_MUL: { treant: 0.6 },         // soigneurs plus faibles selon le monstre (tréants de la forêt)
    TICK: 0.05,             // pas de simulation (20 par seconde)
    SPEEDS: [1, 2, 3],      // vitesses de jeu pendant les vagues
    START: { or: 200, bois: 40, pierre: 40 },
    // ressources de la partie (elles disparaissent à la fin : ce ne sont pas celles des expéditions)
    RES: { or: { name: 'Or', icon: '🪙' }, bois: { name: 'Bois', icon: '🪵' }, pierre: { name: 'Pierre', icon: '🪨' } },
    SELL: 0.7,              // vente : 70 % de ce que le bâtiment a coûté (100 % de ce qui a été payé depuis la dernière vague)
    MAX_BARRICADES: 4,
    // sanctuaire entre deux vagues (retour joueur) : les barricades de sa zone reçoivent l'équivalent de « sec » secondes
    // de son soin, au plus « max » de leurs PV max (en plus des 30 % de réparation de toutes les barricades)
    SANCT_REST: { sec: 10, max: 0.3 },
    // défrichage : coûte de l'or, libère la case et rapporte un peu de bois ou de pierre
    CLEAR: { arbre: { name: 'Arbre', icon: '🌳', cost: 25, gain: { bois: 10 } }, rocher: { name: 'Rocher', icon: '🪨', cost: 35, gain: { pierre: 10 } } },
    WAVE_GOLD: [20, 3],     // or de fin de vague : 20 + 3 × manche
    // monstres : PV × (1 + LIN × (m − 1) + QUAD × (m − 1)² + LATE × (m − LATE_FROM)² après la manche LATE_FROM)
    // × (1 + EXP)^(m − EXP_FROM) après la manche EXP_FROM (mode infini) × multiplicateur de la zone :
    // une montée douce au début, plus raide après la manche 15, puis de plus en plus raide après la manche 30
    SCALE: { hpLin: 0.09, hpQuad: 0.006, hpLate: 0.06, lateFrom: 15, hpExp: 0.05, expFrom: 30, leak: 0.04, gold: 0.02, atk: 0.06 },
    VERSION: 2,             // format de l'état d'une partie (G.v) : 2 = tour principale sur 10 niveaux, bâtiments jusqu'au niveau 6
    // Surcoût de chaque nouvel exemplaire d'un même bâtiment (prix de construction) : +x par exemplaire déjà construit, selon la
    // catégorie (production et richesse : réduit par la Forge « ecoCost », attaque : « atkCost ») ; production et richesse :
    // au plus (niveau de la tour principale + ECO_CAP) exemplaires de chaque type
    EXTRA: { production: 0.3, richesse: 0.3, attaque: 0.1 },
    ECO_CAP: 5,
    // Niveaux 5 et 6 (après la spécialisation, qui est le niveau 4) : statistiques du niveau 3 × mul (dégâts, PV, soins, primes,
    // production…) et + add × (niveau − 4) (zone, ralentissement…) ; coût = celui de la spécialisation × cost
    HIGH: { mul: [1.5, 2.1], scale: ['dmg', 'hp', 'heal', 'castleHeal', 'bounty', 'cap', 'resCap', 'perObstacle'], add: { range: 0.2, slow: 0.05, reveal: 0.3, rate: 0.01, resRate: 0.0025 }, cost: [1.25, 1.6] },
    // nombre de monstres d'une vague : BASE + PER × m + QUAD × m² ; intervalle entre deux apparitions (s)
    WAVES: { base: 5, per: 1, quad: 0.012, gap: 1, gapMin: 0.35, gapPer: 0.012, groupGap: 1.2, bossShare: 0.6 },
    ENRAGE: 300,            // au bout de 5 min de vague, les monstres restants s'énervent (×2, plus rien ne les bloque)
    // Tour principale : 10 niveaux (PV, tir, territoire constructible, niveau max des bâtiments, une capacité tous les 2 niveaux)
    CASTLE: {
      name: 'Tour principale', icon: '🏰',
      // grande zone d'attaque : presque tout le territoire de départ (cercle autour du centre de la tour)
      // (niveau 1 : avec 2 tours d'archers, elle tient les manches 1 à 3)
      hp: [100, 125, 155, 190, 230, 275, 325, 380, 440, 500], dmg: [10, 13, 17, 22, 28, 35, 44, 55, 68, 84], cd: 1,
      range: [5.6, 5.8, 6, 6.2, 6.4, 6.6, 6.8, 7, 7.2, 7.4],
      territory: [4, 6, 8, 10, 11, 12, 13, 14, 15, 15], // rayon (en cases autour de la tour) où l’on peut construire et défricher ; 15 = toute la carte
      bldgMax: [2, 3, 4, 4, 5, 5, 6, 6, 6, 6],           // niveau max des bâtiments (4 = spécialisation, 5 et 6 ensuite)
      cost: [null, { or: 200, bois: 40, pierre: 40 }, { or: 350, bois: 60, pierre: 60 }, { or: 550, bois: 85, pierre: 85 }, { or: 800, bois: 110, pierre: 110 },
        { or: 1100, bois: 140, pierre: 140 }, { or: 1450, bois: 175, pierre: 175 }, { or: 1850, bois: 215, pierre: 215 }, { or: 2300, bois: 260, pierre: 260 }, { or: 2800, bois: 310, pierre: 310 }],
      // réparation (entre deux manches) : +hp PV, au plus max fois par entracte ; coût en pierre = (pierre + perWave × manches
      // gagnées) × mul à chaque réparation du même entracte
      repair: { cost: { pierre: 15 }, perWave: 3, mul: 1.2, max: 4, hp: 15 }
    },
    // Capacités de la tour principale, utilisables pendant les vagues (rechargées au début de chaque vague) : une tous les 2 niveaux
    // de la tour principale ; hpPct : dégâts = part des PV d'un monstre normal de la manche (× la Forge « Baliste royale »)
    ABILITIES: {
      pluie: { name: 'Pluie de flèches', icon: '🏹', level: 2, cd: 20, radius: 1.4, hpPct: 0.4, target: true, desc: 'Une volée de flèches sur la zone visée : 40 % des PV d’un monstre normal de la manche (l’armure compte).' },
      gel: { name: 'Gel', icon: '❄️', level: 4, cd: 35, radius: 2, freeze: 2.5, target: true, desc: 'Gèle les monstres de la zone visée pendant 2,5 s (moitié moins pour un boss).' },
      reparation: { name: 'Réparation d’urgence', icon: '🔨', level: 6, cd: 9999, heal: 0.3, target: false, desc: 'Rend 30 % des PV de la tour principale (une fois par vague).' },
      // soin d'urgence : débloqué par la Forge (« Infirmerie » : 2 % des PV rendus par niveau), payé en or ;
      // coût = (base + perWave × (manche − 1) + perSec × secondes écoulées dans la manche) × mul à chaque usage
      soin: { name: 'Soin d’urgence', icon: '💗', level: 1, meta: 'soin', cd: 4, target: false, cost: { base: 30, perWave: 10, perSec: 2, mul: 1.5 }, desc: 'Rend une part des PV de la tour principale (2 à 20 % selon la Forge) contre de l’or, à tout moment de la manche : de plus en plus cher au fil de la manche et à chaque usage.' },
      colere: { name: 'Colère du bastion', icon: '☄️', level: 8, cd: 45, radius: 1.8, hpPct: 1, magic: true, target: true, desc: 'Un météore sur la zone visée : 100 % des PV d’un monstre normal de la manche (magique : ignore l’armure).' },
      cor: { name: 'Cor de guerre', icon: '📯', level: 10, cd: 60, dur: 8, rate: 0.5, target: false, desc: 'Les bâtiments d’attaque et la tour principale tirent 50 % plus vite pendant 8 s.' }
    },
    CATS: {
      attaque: { name: 'Attaque', icon: '⚔️' }, support: { name: 'Support', icon: '🛡️' },
      production: { name: 'Production', icon: '🪓' }, richesse: { name: 'Richesse', icon: '💰' }
    },
    /* Bâtiments : 3 niveaux (cost[niveau − 1]), puis une spécialisation au choix parmi 2 (niveau 4, specCost), puis les niveaux 5
     * et 6 (HIGH : il faut une spécialisation, donc son plan ; sans plan, un bâtiment s'arrête au niveau 3).
     * plan : il faut trouver son plan (0 = disponible dès le départ) ; chaque spécialisation a aussi son plan.
     * zone : zone dont les gardiens lâchent ses plans (le bâtiment s'il en faut un, et ses deux spécialisations).
     * lv : statistiques par niveau. Attaque : dmg, cd (s), range (zone d'attaque, en cases), splash (rayon de l'explosion).
     * fx des spécialisations : dmgMul, cdMul, range, crit + critMul, pierce (ignore l'armure), splash, burn (part des dégâts sur burnDur s),
     *   stun (s), chain + chainMul, mark (+% de dégâts subis pendant markDur s), hpMul, armor, soldiers, slow, dps, freezeEvery + freeze,
     *   reveal, vuln, castleRegen, healMul, thorns, prodMul, prodAdd, perAdj, capMul, rate, bounty, synMul (effets de voisinage multipliés). */
    BUILDINGS: {
      archers: {
        cat: 'attaque', name: 'Tour d’archers', icon: '🏹', plan: 0, zone: 'champ', desc: 'Tire vite sur un monstre, au sol ou dans les airs.',
        cost: [{ or: 60, bois: 8 }, { or: 75, bois: 10, pierre: 5 }, { or: 110, bois: 15, pierre: 10 }],
        lv: [{ dmg: 6, cd: 0.7, range: 2.6 }, { dmg: 14, cd: 0.65, range: 2.8 }, { dmg: 28, cd: 0.6, range: 3 }],
        atk: { air: true, ground: true, proj: 'arrow', speed: 10 },
        specCost: { or: 200, bois: 60, pierre: 30 },
        specs: {
          elite: { name: 'Tireurs d’élite', icon: '🎯', desc: '25 % de coups critiques (×2,5) et +0,8 case de portée', fx: { crit: 0.25, critMul: 2.5, range: 0.8 } },
          arbaletes: { name: 'Arbalétriers', icon: '🏹', desc: 'Carreaux perforants : ignorent l’armure, +50 % de dégâts, tirs 20 % plus lents', fx: { pierce: 1, dmgMul: 1.5, cdMul: 1.2 } }
        }
      },
      catapulte: {
        cat: 'attaque', name: 'Catapulte', icon: '☄️', plan: 1, zone: 'champ', desc: 'Lance des pierres qui frappent tout autour du point d’impact. Ne touche pas les monstres volants.',
        cost: [{ or: 85, pierre: 15 }, { or: 100, pierre: 20, bois: 5 }, { or: 150, pierre: 30, bois: 10 }],
        lv: [{ dmg: 16, cd: 2.6, range: 3.4, splash: 0.85 }, { dmg: 36, cd: 2.5, range: 3.6, splash: 0.9 }, { dmg: 72, cd: 2.4, range: 3.8, splash: 1 }],
        atk: { air: false, ground: true, proj: 'rock', speed: 5.5 },
        specCost: { or: 240, pierre: 80, bois: 30 },
        specs: {
          feu: { name: 'Feu grégeois', icon: '🔥', desc: 'Pierres enflammées : brûlure de 50 % des dégâts en plus sur 3 s', fx: { burn: 0.5, burnDur: 3 } },
          lourde: { name: 'Pierres lourdes', icon: '🪨', desc: '+30 % de dégâts, et les monstres touchés sont étourdis 0,6 s', fx: { dmgMul: 1.3, stun: 0.6 } }
        }
      },
      mage: {
        cat: 'attaque', name: 'Tour de mage', icon: '🔮', plan: 2, zone: 'foret', desc: 'Sort magique : ignore l’armure, touche le sol et les airs.',
        cost: [{ or: 100, bois: 8, pierre: 8 }, { or: 115, bois: 12, pierre: 12 }, { or: 165, bois: 18, pierre: 18 }],
        lv: [{ dmg: 12, cd: 1.3, range: 2.8 }, { dmg: 27, cd: 1.25, range: 3 }, { dmg: 54, cd: 1.2, range: 3.2 }],
        atk: { air: true, ground: true, magic: true, proj: 'orb', speed: 8 },
        specCost: { or: 260, bois: 50, pierre: 60 },
        specs: {
          foudre: { name: 'Foudre en chaîne', icon: '⚡', desc: 'Le sort rebondit sur 2 autres monstres proches (60 % des dégâts)', fx: { chain: 2, chainMul: 0.6 } },
          arcane: { name: 'Arcanes', icon: '✨', desc: 'Marque la cible : elle subit +25 % de dégâts pendant 3 s', fx: { mark: 0.25, markDur: 3 } }
        }
      },
      caserne: {
        cat: 'attaque', name: 'Caserne', icon: '🛡️', plan: 2, zone: 'foret', desc: 'Ses soldats se postent sur le chemin le plus proche (dans sa zone) et bloquent les monstres au sol.',
        cost: [{ or: 80, bois: 25 }, { or: 90, bois: 30, pierre: 10 }, { or: 130, bois: 40, pierre: 25 }],
        lv: [{ soldiers: 2, hp: 45, dmg: 5, range: 1.6 }, { soldiers: 2, hp: 100, dmg: 11, range: 1.8 }, { soldiers: 3, hp: 160, dmg: 18, range: 2 }],
        atk: { soldiers: true, cd: 1, respawn: 8 },
        specCost: { or: 220, bois: 60, pierre: 50 },
        specs: {
          chevaliers: { name: 'Chevaliers', icon: '🐴', desc: 'Soldats : PV ×1,8 et −30 % de dégâts subis', fx: { hpMul: 1.8, armor: 0.3 } },
          lanciers: { name: 'Lanciers', icon: '🔱', desc: '+1 soldat et +40 % de dégâts', fx: { soldiers: 1, dmgMul: 1.4 } }
        }
      },
      givre: {
        cat: 'support', name: 'Totem de givre', icon: '❄️', plan: 1, zone: 'champ', desc: 'Ralentit les monstres dans sa zone.',
        cost: [{ or: 70, pierre: 20 }, { or: 80, pierre: 30 }, { or: 120, pierre: 45, bois: 15 }],
        lv: [{ slow: 0.3, range: 1.6 }, { slow: 0.4, range: 1.8 }, { slow: 0.5, range: 2 }],
        specCost: { or: 200, pierre: 70, bois: 30 },
        specs: {
          blizzard: { name: 'Blizzard', icon: '🌨️', desc: 'Ralentit 15 % de plus et inflige 6 dégâts magiques par seconde dans sa zone', fx: { slow: 0.15, dps: 6 } },
          prison: { name: 'Prison de glace', icon: '🧊', desc: 'Gèle le monstre le plus avancé de sa zone pendant 1,2 s, toutes les 3 s', fx: { freezeEvery: 3, freeze: 1.2 } }
        }
      },
      banniere: {
        cat: 'support', name: 'Bannière', icon: '🚩', plan: 2, zone: 'foret', desc: 'Les bâtiments d’attaque qui la touchent (côté commun) font plus de dégâts.',
        cost: [{ or: 60, bois: 25 }, { or: 80, bois: 35 }, { or: 120, bois: 50 }],
        lv: [{}, {}, {}],
        specCost: { or: 200, bois: 80 },
        specs: {
          guerre: { name: 'Étendard de guerre', icon: '⚔️', desc: 'Bonus de dégâts des voisins ×1,5', fx: { synMul: 1.5 } },
          tambours: { name: 'Tambours', icon: '🥁', desc: 'Les bâtiments d’attaque voisins attaquent aussi 20 % plus vite', fx: {} }
        }
      },
      phare: {
        cat: 'support', name: 'Phare', icon: '🗼', plan: 0, zone: 'mine', desc: 'Révèle les monstres camouflés dans sa zone ; les bâtiments d’attaque qui le touchent portent plus loin.',
        cost: [{ or: 50, pierre: 20 }, { or: 60, pierre: 30 }, { or: 90, pierre: 45 }],
        lv: [{ reveal: 2.6 }, { reveal: 3 }, { reveal: 3.4 }],
        specCost: { or: 180, pierre: 70 },
        specs: {
          vigie: { name: 'Vigie', icon: '👁️', desc: 'Révèle 1,5 case plus loin ; bonus de portée des voisins doublé', fx: { reveal: 1.5, synMul: 2 } },
          signal: { name: 'Feu de signal', icon: '🔥', desc: 'Les monstres dans sa zone subissent +15 % de dégâts', fx: { vuln: 0.15 } }
        }
      },
      sanctuaire: {
        cat: 'support', name: 'Sanctuaire', icon: '⛪', plan: 2, zone: 'mine', desc: 'Répare les barricades et soigne les soldats de sa zone ; soigne la tour principale après chaque vague.',
        cost: [{ or: 90, pierre: 30 }, { or: 100, pierre: 40 }, { or: 150, pierre: 55, bois: 20 }],
        lv: [{ heal: 4, range: 2, castleHeal: 8 }, { heal: 8, range: 2.2, castleHeal: 14 }, { heal: 14, range: 2.4, castleHeal: 22 }],
        specCost: { or: 220, pierre: 80 },
        specs: {
          benediction: { name: 'Bénédiction', icon: '🙏', desc: 'Soigne aussi la tour principale de 1 PV par seconde pendant les vagues', fx: { castleRegen: 1 } },
          gardiens: { name: 'Gardiens', icon: '😇', desc: 'Soins doublés ; les soldats de sa zone font +30 % de dégâts', fx: { healMul: 2, soldierDmg: 0.3 } }
        }
      },
      barricade: {
        cat: 'support', name: 'Barricade', icon: '🧱', plan: 0, zone: 'mine', path: true, desc: 'Se construit sur le chemin : les monstres au sol s’y arrêtent et l’attaquent jusqu’à la détruire. Réparée de 30 % après chaque vague.',
        cost: [{ or: 20, bois: 30 }, { or: 25, bois: 45 }, { or: 35, bois: 65 }],
        lv: [{ hp: 150 }, { hp: 330 }, { hp: 650 }],
        specCost: { or: 160, bois: 100 },
        specs: {
          pieux: { name: 'Pieux', icon: '🌵', desc: 'Les monstres qui l’attaquent subissent 8 dégâts par seconde', fx: { thorns: 8 } },
          rempart: { name: 'Rempart', icon: '🏯', desc: 'PV ×1,8', fx: { hpMul: 1.8 } }
        }
      },
      scierie: {
        cat: 'production', name: 'Scierie', icon: '🪚', plan: 0, zone: 'champ', desc: 'Produit du bois après chaque vague, plus pour chaque arbre qui la touche.',
        cost: [{ or: 50 }, { or: 60, bois: 10 }, { or: 90, bois: 20, pierre: 10 }],
        lv: [{ prod: { bois: 14 }, perObstacle: 4 }, { prod: { bois: 22 }, perObstacle: 5 }, { prod: { bois: 32 }, perObstacle: 6 }],
        obstacle: 'arbre',
        specCost: { or: 180, bois: 40, pierre: 40 },
        specs: {
          bucherons: { name: 'Bûcherons', icon: '🪓', desc: '+60 % de bois', fx: { prodMul: 1.6 } },
          negoce: { name: 'Négoce du bois', icon: '🪙', desc: '+25 or après chaque vague', fx: { prodAdd: { or: 25 } } }
        }
      },
      carriere: {
        cat: 'production', name: 'Carrière', icon: '⛏️', plan: 0, zone: 'mine', desc: 'Produit de la pierre après chaque vague, plus pour chaque rocher qui la touche.',
        cost: [{ or: 60 }, { or: 70, bois: 10 }, { or: 100, bois: 20, pierre: 10 }],
        lv: [{ prod: { pierre: 12 }, perObstacle: 4 }, { prod: { pierre: 19 }, perObstacle: 5 }, { prod: { pierre: 28 }, perObstacle: 6 }],
        obstacle: 'rocher',
        specCost: { or: 180, bois: 40, pierre: 40 },
        specs: {
          taille: { name: 'Pierre taillée', icon: '🧱', desc: '+60 % de pierre', fx: { prodMul: 1.6 } },
          orpaillage: { name: 'Orpaillage', icon: '🪙', desc: '+25 or après chaque vague', fx: { prodAdd: { or: 25 } } }
        }
      },
      ferme: {
        cat: 'production', name: 'Ferme', icon: '🌾', plan: 1, zone: 'champ', desc: 'Nourrit la garnison : soigne la tour principale après chaque vague.',
        cost: [{ or: 40, bois: 15 }, { or: 50, bois: 25 }, { or: 80, bois: 35 }],
        lv: [{ castleHeal: 6 }, { castleHeal: 12 }, { castleHeal: 20 }],
        specCost: { or: 160, bois: 60 },
        specs: {
          grenier: { name: 'Grenier', icon: '🏚️', desc: 'Soins doublés', fx: { healMul: 2 } },
          ecuries: { name: 'Écuries', icon: '🐎', desc: 'Les casernes voisines renvoient leurs soldats 40 % plus vite', fx: {} }
        }
      },
      marche: {
        cat: 'richesse', name: 'Marché', icon: '🏪', plan: 0, zone: 'foret', desc: 'Rapporte de l’or après chaque vague.',
        cost: [{ or: 70, bois: 15 }, { or: 80, bois: 25 }, { or: 120, bois: 35, pierre: 15 }],
        lv: [{ prod: { or: 20 } }, { prod: { or: 34 } }, { prod: { or: 52 } }],
        specCost: { or: 200, bois: 50, pierre: 30 },
        specs: {
          guilde: { name: 'Guilde marchande', icon: '🤝', desc: '+50 % d’or', fx: { prodMul: 1.5 } },
          foire: { name: 'Foire', icon: '🎪', desc: '+10 or par bâtiment qui le touche', fx: { perAdj: 10 } }
        }
      },
      banque: {
        cat: 'richesse', name: 'Banque', icon: '🏦', plan: 2, zone: 'mine', desc: 'Après chaque vague, des intérêts sur l’or que tu gardes, et un peu sur le bois et la pierre (plafonnés).',
        cost: [{ or: 120, pierre: 30 }, { or: 130, pierre: 40 }, { or: 180, pierre: 60, bois: 20 }],
        // rate / cap : intérêts sur l'or ; resRate / resCap : sur le bois et la pierre (chacun son plafond) — relevés après un retour joueur
        lv: [{ rate: 0.06, cap: 40, resRate: 0.01, resCap: 10 }, { rate: 0.08, cap: 65, resRate: 0.015, resCap: 15 }, { rate: 0.1, cap: 100, resRate: 0.02, resCap: 25 }],
        specCost: { or: 240, pierre: 80 },
        specs: {
          coffre: { name: 'Coffre-fort', icon: '🔐', desc: 'Plafond des intérêts doublé', fx: { capMul: 2 } },
          usure: { name: 'Usurier', icon: '📈', desc: '+4 % d’intérêts', fx: { rate: 0.04 } }
        }
      },
      taverne: {
        cat: 'richesse', name: 'Taverne', icon: '🍺', plan: 1, zone: 'foret', desc: 'Prime : chaque monstre vaincu dans sa zone rapporte de l’or en plus.',
        cost: [{ or: 70, bois: 20 }, { or: 80, bois: 30 }, { or: 120, bois: 40, pierre: 15 }],
        lv: [{ bounty: 1, range: 2.2 }, { bounty: 2, range: 2.4 }, { bounty: 3, range: 2.6 }],
        specCost: { or: 200, bois: 60, pierre: 20 },
        specs: {
          chasseurs: { name: 'Chasseurs de primes', icon: '💰', desc: '+1 case de zone et +2 or par monstre', fx: { range: 1, bounty: 2 } },
          fete: { name: 'Fête', icon: '🎉', desc: 'Les bâtiments d’attaque voisins attaquent 15 % plus vite', fx: {} }
        }
      },
      mine_or: {
        cat: 'richesse', name: 'Mine d’or', icon: '💎', plan: 2, zone: 'mine', filon: true, desc: 'Se construit seulement sur un filon d’or : beaucoup d’or après chaque vague.',
        cost: [{ or: 120, bois: 30 }, { or: 140, bois: 40, pierre: 20 }, { or: 200, bois: 60, pierre: 40 }],
        lv: [{ prod: { or: 40 } }, { prod: { or: 65 } }, { prod: { or: 95 } }],
        specCost: { or: 260, bois: 60, pierre: 60 },
        specs: {
          profond: { name: 'Filon profond', icon: '⛏️', desc: '+60 % d’or', fx: { prodMul: 1.6 } },
          joaillier: { name: 'Joaillier', icon: '💍', desc: '+30 % d’or et +12 pierre', fx: { prodMul: 1.3, prodAdd: { pierre: 12 } } }
        }
      }
    },
    /* Synergies : bâtiments qui se touchent (côté commun). a : voisin (type, type/spécialisation, @catégorie,
     * #arbre / #rocher / #tour pour les cases), b : bâtiment qui reçoit le bonus. fx : dmg (+% de dégâts), range (+cases),
     * rate (+% de vitesse d'attaque), soldierHp, soldierDmg, respawn (−% de temps), prod (+% de production), cap (+% de plafond),
     * heal (+% de soins). v : valeur, ou [niveau 1, 2, … 6] du voisin (la spécialisation du voisin peut la multiplier : synMul).
     * max : nombre de voisins de ce genre comptés au plus. */
    SYNERGIES: [
      { a: 'banniere', b: '@attaque', fx: 'dmg', v: [0.15, 0.25, 0.35, 0.35, 0.42, 0.5], name: 'Bannière' },
      { a: 'banniere/tambours', b: '@attaque', fx: 'rate', v: 0.2, name: 'Tambours' },
      { a: 'phare', b: '@attaque', fx: 'range', v: [0.4, 0.6, 0.8, 0.8, 0.95, 1.1], name: 'Phare' },
      { a: 'taverne/fete', b: '@attaque', fx: 'rate', v: 0.15, name: 'Fête' },
      { a: '#tour', b: '@attaque', fx: 'dmg', v: 0.1, max: 1, name: 'Sous la tour' },
      { a: 'archers', b: 'archers', fx: 'rate', v: 0.1, max: 2, name: 'Garnison' },
      { a: 'scierie', b: 'archers', fx: 'dmg', v: 0.15, max: 1, name: 'Flèches neuves' },
      { a: 'carriere', b: 'catapulte', fx: 'dmg', v: 0.2, max: 1, name: 'Munitions' },
      { a: 'givre', b: 'mage', fx: 'dmg', v: 0.2, max: 1, name: 'Givre arcanique' },
      { a: 'mage', b: 'mage', fx: 'range', v: 0.3, max: 2, name: 'Cercle des mages' },
      { a: 'ferme', b: 'caserne', fx: 'soldierHp', v: 0.25, max: 2, name: 'Rations' },
      { a: 'taverne', b: 'caserne', fx: 'soldierDmg', v: 0.2, max: 1, name: 'Moral' },
      { a: 'sanctuaire', b: 'caserne', fx: 'respawn', v: 0.3, max: 1, name: 'Prières' },
      { a: 'ferme/ecuries', b: 'caserne', fx: 'respawn', v: 0.4, max: 1, name: 'Écuries' },
      { a: 'ferme', b: 'ferme', fx: 'heal', v: 0.2, max: 4, name: 'Champs' },
      { a: '@production', b: 'marche', fx: 'prod', v: 0.15, max: 4, name: 'Commerce' },
      { a: '@richesse', b: 'marche', fx: 'prod', v: 0.15, max: 4, name: 'Commerce' },
      { a: 'marche', b: 'banque', fx: 'cap', v: 0.5, max: 1, name: 'Dépôts' },
      { a: '#arbre', b: 'scierie', fx: 'obst', name: 'Forêt voisine' },
      { a: '#rocher', b: 'carriere', fx: 'obst', name: 'Rochers voisins' }
    ],
    // Types de monstres (statistiques à la manche 1, avant le multiplicateur de la zone)
    ROLES: {
      normal: { name: 'Normal', icon: '👾', from: 1, hp: 30, spd: 1.25, armor: 0, leak: 2, gold: 4, atk: 4, desc: 'Suit le chemin.' },
      rapide: { name: 'Rapide', icon: '💨', from: 3, hp: 18, spd: 2.1, armor: 0, leak: 2, gold: 3, atk: 3, desc: 'Très rapide, peu de PV.' },
      blinde: { name: 'Blindé', icon: '🛡️', from: 5, hp: 56, spd: 0.85, armor: 0.45, leak: 4, gold: 7, atk: 7, desc: 'Armure : −45 % des dégâts physiques (la magie et les tirs perforants l’ignorent).' },
      volant: { name: 'Volant', icon: '🪽', from: 6, hp: 22, spd: 1.35, armor: 0, fly: true, leak: 2, gold: 5, atk: 0, desc: 'Vole droit vers la tour, au-dessus du chemin, des barricades et des soldats. Les catapultes ne le touchent pas.' },
      separateur: { name: 'Séparateur', icon: '🫧', from: 8, hp: 42, spd: 1.05, armor: 0, split: 2, leak: 2, gold: 5, atk: 4, desc: 'Se divise en 2 petits monstres à sa mort.' },
      soigneur: { name: 'Soigneur', icon: '💚', from: 11, hp: 36, spd: 1.05, armor: 0, heal: 0.04, leak: 2, gold: 7, atk: 3, desc: 'Soigne les monstres proches (4 % de leurs PV toutes les 2 s ; les soins ne se cumulent pas et un soigneur n’en soigne jamais un autre).' },
      camoufle: { name: 'Camouflé', icon: '👻', from: 13, hp: 28, spd: 1.45, armor: 0, stealth: true, leak: 3, gold: 6, atk: 4, desc: 'Invisible : seuls un phare (dans sa zone) ou la tour principale le révèlent.' }
    },
    // petits monstres nés d'un séparateur : part des PV max du parent, vitesse ×1,25
    SPLIT: { hp: 0.3, spd: 1.25, gold: 1, leak: 1 },
    // Gardiens (toutes les 10 manches). abil : summon (k, role, n, every), stomp (étourdit les bâtiments proches),
    // charge (accélère), aura (soigne les monstres proches, % des PV max par seconde), rebirth (renaît une fois), fly
    // (version 2 : PV −40 %, vitesse ÷ 2, dégâts à la tour principale × 1,5 — des gardiens battables, mais à ne pas laisser passer ;
    // le phénix noir vole droit vers la tour, un trajet ~4 fois plus court que le chemin : PV −60 % et vitesse ÷ 5 ;
    // retour joueur « il arrive trop vite, avec trop de PV » : vitesse −35 % (0,12 → 0,078) et renaissance à 35 % au lieu de 50 %)
    // tip : avertissement affiché avec l'aperçu de la vague et à son lancement
    BOSSES: {
      araignee_reine: { hp: 228, spd: 0.275, armor: 0.1, leak: 30, gold: 100, atk: 30, abil: { summon: { every: 12, k: 'araignee', role: 'rapide', n: 1 } } },
      golem_ancien: { hp: 480, spd: 0.2, armor: 0.35, leak: 53, gold: 160, atk: 45, abil: { stomp: { every: 7, radius: 1.8, stun: 2 } } },
      golem_obsidienne: { hp: 750, spd: 0.2, armor: 0.25, leak: 75, gold: 240, atk: 60, abil: { stomp: { every: 8, radius: 1.8, stun: 2 }, summon: { every: 15, k: 'gelee_caverne', role: 'separateur', n: 1 } } },
      loup_alpha: { hp: 222, spd: 0.375, armor: 0, leak: 30, gold: 100, atk: 30, abil: { charge: { every: 6, dur: 1.5, mult: 2.4 }, summon: { every: 14, k: 'loup', role: 'rapide', n: 1 } } },
      treant_colossal: { hp: 630, spd: 0.19, armor: 0.25, leak: 60, gold: 160, atk: 45, abil: { aura: { heal: 0.008, radius: 2 }, summon: { every: 18, k: 'treant', role: 'soigneur', n: 1 } } },
      abomination: { hp: 600, spd: 0.225, armor: 0.3, leak: 75, gold: 240, atk: 65, abil: { charge: { every: 7, dur: 1.5, mult: 2.2 }, stomp: { every: 8, radius: 1.8, stun: 2 } } },
      crapaud_roi: { hp: 228, spd: 0.25, armor: 0, leak: 30, gold: 100, atk: 30, abil: { summon: { every: 14, k: 'crapaud', role: 'soigneur', n: 1 } } },
      salamandre_ancienne: { hp: 600, spd: 0.275, armor: 0.3, leak: 53, gold: 160, atk: 45, abil: { charge: { every: 6, dur: 1.5, mult: 2.2 }, summon: { every: 15, k: 'salamandre', role: 'blinde', n: 1 } } },
      phenix_noir: { hp: 500, spd: 0.078, armor: 0, fly: true, leak: 75, gold: 240, atk: 0, abil: { rebirth: 0.35, summon: { every: 14, k: 'feu_follet', role: 'volant', n: 1 } }, tip: 'Il vole tout droit vers la tour principale (sans suivre le chemin) et renaît une fois : entoure la tour de bâtiments qui touchent les volants.' }
    },
    // Zones (cartes) : obstacles, monstres par type (variantes selon la manche : 1-10, 11-20, 21+), gardiens des manches 10, 20, 30
    ZONES: {
      champ: {
        name: 'Clairière', icon: '🫐', hp: 1.05, unlock: null, xp: 1,
        desc: 'Prés ensoleillés à perte de vue : nuées volantes, rongeurs pressés et crapauds guérisseurs. La première zone.',
        obst: { arbre: 0.04, rocher: 0.04, filons: 2 },
        roster: { normal: ['gobelin_archer', 'gobelin_archer', 'diablotin'], rapide: ['mulot', 'lievre'], blinde: ['salamandre'], volant: ['corbeau', 'feu_follet'], soigneur: ['crapaud'], separateur: ['rampant'] },
        bosses: ['crapaud_roi', 'salamandre_ancienne', 'phenix_noir']
      },
      foret: {
        name: 'Forêt', icon: '🌲', hp: 1.24, unlock: 'champ', xp: 1.25,
        desc: 'Bois touffus : meutes rapides, arbres guérisseurs et renards camouflés. Pas de monstre volant.',
        obst: { arbre: 0.18, rocher: 0.04, filons: 2 },
        roster: { normal: ['sanglier', 'sanglier', 'mutant'], rapide: ['loup', 'loup_neige'], blinde: ['ours_noir'], soigneur: ['treant'], separateur: ['champignon'], camoufle: ['renard', 'squelette_maudit'] },
        bosses: ['loup_alpha', 'treant_colossal', 'abomination']
      },
      mine: {
        name: 'Caverne', icon: '⛏️', hp: 1.46, unlock: 'foret', xp: 1.5,
        desc: 'Galeries de pierre claire et de cristal : monstres blindés, gelées qui se divisent, esprits volants et araignées camouflées. La zone la plus dure.',
        obst: { arbre: 0.05, rocher: 0.1, filons: 3 },
        roster: { normal: ['gobelin', 'gobelin', 'elementaire'], rapide: ['araignee', 'chien_infernal'], blinde: ['golem_glace', 'sentinelle_obsidienne'], volant: ['esprit_givre'], separateur: ['gelee_caverne'], camoufle: ['araignee_cristal'] },
        bosses: ['araignee_reine', 'golem_ancien', 'golem_obsidienne']
      }
    },
    // Récompenses : XP par manche gagnée (× la zone), plans de la zone et œuf (15 %) à chaque gardien vaincu
    XP: { base: 10, per: 4 },     // (gains divisés par 1,5)
    // plans lâchés par les gardiens, tirés au hasard parmi ceux de la zone qui ne sont pas encore trouvés (jamais de doublon) :
    // 1 par gardien, 2 pour celui de la manche 30, +1 à la première victoire dans la zone
    // capShare : part des plans de la zone que chaque gardien (manche 10, 20, 30 — puis à nouveau en mode infini) peut donner
    // au total, toutes parties confondues ; un œuf de familier remplace le plan de ce gardien-là
    PLANS: { boss: 1, final: 2, firstWin: 1, capShare: [0.3, 0.3, 0.4] },
    EGG_CHANCE: 0.15,
    // Difficulté (relevée avec la méta-progression, qui la compense), selon le type de monstre : PV, vitesse, dégâts à la
    // tour principale quand il l'atteint (leak) et aux soldats / barricades (atk). Pas au défi du jour (difficulté d'origine).
    // La Forge peut l'adoucir un peu (amélioration « calme » : −x % sur tout).
    // Progressive : HARD_RAMP.from (50 %) du durcissement à la manche 1, puis 100 % à partir de la manche HARD_RAMP.full (10).
    HARD_RAMP: { from: 0.5, full: 10 },
    HARD: {
      normal: { hp: 1.3, spd: 1.08, leak: 1.5, atk: 1.25 },
      rapide: { hp: 1.2, spd: 1.12, leak: 1.5, atk: 1.2 },
      blinde: { hp: 1.4, spd: 1.04, leak: 1.5, atk: 1.4 },
      volant: { hp: 1.25, spd: 1.12, leak: 1.5, atk: 1 },
      separateur: { hp: 1.35, spd: 1.06, leak: 1.5, atk: 1.2 },
      soigneur: { hp: 1.25, spd: 1.08, leak: 1.5, atk: 1.2 },
      camoufle: { hp: 1.25, spd: 1.1, leak: 1.35, atk: 1.2 },
      boss: { hp: 1.45, spd: 1.06, leak: 1.3, atk: 1.3 }
    },
    /* Méta-progression : les Runes 🔷, monnaie propre au Bastion (jamais au défi du jour), gagnées à chaque manche survécue
     * (wave), à chaque gardien vaincu (boss) et à la victoire (win), × le multiplicateur de la zone. Elles achètent des
     * améliorations permanentes (META), figées au début de chaque partie (G.meta) : la page et le rejeu du serveur les lisent
     * dans l'état de la partie. per : effet par niveau ; cost : [base, croissance] → base × croissance^niveau actuel. */
    RUNES: { name: 'Runes', icon: '🔷', wave: 1, boss: 5, win: 20, zone: { champ: 1, foret: 1.25, mine: 1.5 } },
    META_COST_MUL: 2, // tous les coûts de la Forge multipliés (coût affiché = MUL × arrondi(départ × mult^niveau))
    META: {
      castleHp: { name: 'Murailles', icon: '🏰', per: 0.08, max: 10, cost: [8, 1.25], desc: 'PV de la tour principale', fmt: 'pct' },
      castleDmg: { name: 'Baliste royale', icon: '🎯', per: 0.1, max: 10, cost: [8, 1.25], desc: 'Dégâts de la tour principale et de ses capacités', fmt: 'pct' },
      archers: { name: 'Flèches d’acier', icon: '🏹', per: 0.06, max: 10, cost: [6, 1.25], desc: 'Dégâts des tours d’archers', fmt: 'pct', dmg: 'archers' },
      catapulte: { name: 'Boulets de fonte', icon: '☄️', per: 0.06, max: 10, cost: [6, 1.25], desc: 'Dégâts des catapultes', fmt: 'pct', dmg: 'catapulte' },
      mage: { name: 'Grimoires anciens', icon: '🔮', per: 0.06, max: 10, cost: [6, 1.25], desc: 'Dégâts des tours de mage', fmt: 'pct', dmg: 'mage' },
      caserne: { name: 'Entraînement', icon: '🛡️', per: 0.06, max: 10, cost: [6, 1.25], desc: 'Dégâts et PV des soldats de la caserne', fmt: 'pct', dmg: 'caserne' },
      rate: { name: 'Cadence de tir', icon: '⚡', per: 0.03, max: 10, cost: [10, 1.25], desc: 'Vitesse d’attaque des bâtiments d’attaque', fmt: 'pct' },
      range: { name: 'Longue-vue', icon: '🔭', per: 0.1, max: 5, cost: [12, 1.35], desc: 'Portée des bâtiments d’attaque (en cases)', fmt: 'cell' },
      startGold: { name: 'Trésor de guerre', icon: '🪙', per: 25, max: 8, cost: [6, 1.3], desc: 'Or au début de la partie', fmt: 'num' },
      waveGold: { name: 'Butin de guerre', icon: '💰', per: 0.06, max: 10, cost: [8, 1.25], desc: 'Or de fin de manche', fmt: 'pct' },
      prod: { name: 'Corporations', icon: '🪚', per: 0.05, max: 10, cost: [8, 1.25], desc: 'Production des bâtiments (bois, pierre, or)', fmt: 'pct' },
      abil: { name: 'Maîtrise des capacités', icon: '✨', per: 0.06, max: 5, cost: [10, 1.35], desc: 'Recharge des capacités de la tour principale (plus courte)', fmt: 'pct', neg: true },
      calme: { name: 'Sceau d’apaisement', icon: '🕊️', per: 0.02, max: 5, cost: [20, 1.35], desc: 'Baisse un peu la difficulté : PV, vitesse et dégâts des monstres', fmt: 'pct', neg: true },
      // surcoût de chaque nouvel exemplaire d'un même bâtiment (EXTRA) : base − niveau × per
      ecoCost: { name: 'Urbanisme', icon: '🏘️', per: 0.02, max: 10, cost: [6, 1.25], base: 0.3, desc: 'Surcoût de chaque nouveau bâtiment de production ou de richesse d’un même type (30 % par exemplaire déjà construit, 10 % au maximum)', fmt: 'extra' },
      atkCost: { name: 'Ateliers d’armes', icon: '🛠️', per: 0.01, max: 10, cost: [6, 1.25], base: 0.1, desc: 'Surcoût de chaque nouvelle tour d’attaque d’un même type (10 % par exemplaire déjà construit, 0 % au maximum)', fmt: 'extra' },
      soin: { name: 'Infirmerie', icon: '💗', per: 0.02, max: 10, cost: [8, 1.25], desc: 'Débloque le soin d’urgence (pendant les vagues, contre de l’or) : PV de la tour principale rendus à chaque soin', fmt: 'heal' }
    }
  };
  // Méta-progression : coût du prochain niveau d'une amélioration (lvl = niveau actuel), valeur de son effet, Runes d'une manche
  const bastionMetaCost = (key, lvl) => { const M = BASTION.META[key]; return !M || lvl >= M.max ? null : BASTION.META_COST_MUL * Math.round(M.cost[0] * Math.pow(M.cost[1], lvl)); };
  const bastionMetaVal = (meta, key) => { const M = BASTION.META[key], l = Math.max(0, Math.min(M ? M.max : 0, Math.floor(Number((meta || {})[key]) || 0))); return M ? l * M.per : 0; };
  function bastionMetaText(key, lvl) {
    const M = BASTION.META[key], v = lvl * M.per;
    if (M.fmt === 'extra') return `+${Math.round((M.base - v) * 100)} % par exemplaire`;
    if (M.fmt === 'heal') return `soin de ${Math.round(v * 100)} %`;
    return M.fmt === 'pct' ? `${M.neg ? '−' : '+'}${Math.round(v * 100)} %` : M.fmt === 'cell' ? `+${String(Math.round(v * 10) / 10).replace('.', ',')} case` : `+${v}`;
  }
  // Runes gagnées en survivant à la manche w (gardien toutes les 10 manches, victoire à la manche WIN_WAVE), selon la zone
  // L'arrondi porte sur le total cumulé de la partie (pas sur chaque manche) : ×1,25 donne bien 1 ou 2 Runes selon la manche,
  // et le total d'une partie vaut exactement (Runes de la Clairière) × bonus de la zone, arrondi.
  function bastionRunes(zone, w, infinite) {
    const R = BASTION.RUNES, z = R.zone[zone] || 1, W = BASTION.WIN_WAVE;
    const cum = (n, win) => (n <= 0 ? 0 : n * R.wave + Math.floor(n / 10) * R.boss + (n >= W && win ? R.win : 0));
    return Math.round(z * cum(w, !(infinite && w === W))) - Math.round(z * cum(w - 1, true));
  }
  // prix d'une partie de Bastion dans une zone, et Grêlons rendus en atteignant la manche REFUND_WAVE (arrondi en faveur du joueur)
  const bastionPrice = (zone) => BASTION.PRICE[zone] || BASTION.PRICE.champ;
  const bastionRefund = (price) => Math.ceil(price * BASTION.REFUND_PART);
  // Coût d'un bâtiment au niveau lvl (1 à 3), de sa spécialisation (lvl 4), puis des niveaux 5 et 6 (coût de la spécialisation × HIGH.cost)
  // — sans le surcoût des exemplaires (Bastion.buildCost)
  function bastionCost(type, lvl) {
    const T = BASTION.BUILDINGS[type];
    if (!T || !(lvl >= 1)) return null;
    if (lvl <= 3) return T.cost[lvl - 1] ? { ...T.cost[lvl - 1] } : null;
    if (lvl === 4) return { ...T.specCost };
    const m = BASTION.HIGH.cost[lvl - 5];
    return m ? Object.fromEntries(Object.entries(T.specCost).map(([k, n]) => [k, Math.round(n * m)])) : null;
  }
  const bastionCostText = (cost) => Object.entries(cost || {}).filter(([, n]) => n > 0).map(([k, n]) => `${BASTION.RES[k].icon} ${n}`).join(' ');
  // XP d'une manche gagnée
  // Plafond de plans d'un gardien (index dans ZONES[zone].bosses) : 30 % / 30 % / le reste des plans de la zone
  function bastionBossCap(zone, idx) {
    const total = bastionPlanKeys(zone).length, sh = BASTION.PLANS.capShare;
    const firsts = sh.slice(0, -1).map((x) => Math.round(total * x));
    return idx < firsts.length ? firsts[idx] : Math.max(0, total - firsts.reduce((a, b) => a + b, 0));
  }
  // XP des modes solo (expéditions, Bastion, défis du jour) : ×0,5 (demande du propriétaire). Figé dans chaque partie au lancement
  // (run.xpMul) : une partie commencée avant garde l'ancien taux (pas de champ → ×1).
  const SOLO_XP = 0.5;
  const bastionXp = (zone, w) => Math.round((BASTION.XP.base + BASTION.XP.per * w) * ((BASTION.ZONES[zone] || {}).xp || 1));
  // Plans : bâtiments (« catapulte ») et spécialisations (« archers/elite ») ; chacun se trouve dans une seule zone
  const bastionPlanZone = (key) => { const T = BASTION.BUILDINGS[String(key).split('/')[0]]; return T ? T.zone : null; };
  function bastionPlanName(key) {
    const [t, s] = String(key).split('/');
    const T = BASTION.BUILDINGS[t];
    if (!T) return key;
    return s && T.specs[s] ? `${T.name} — ${T.specs[s].name}` : T.name;
  }
  const bastionPlanKeys = (zone) => Object.entries(BASTION.BUILDINGS).filter(([, T]) => !zone || T.zone === zone).flatMap(([t, T]) => [...(T.plan ? [t] : []), ...Object.keys(T.specs).map((s) => `${t}/${s}`)]);

  /* ------------------------------------------------------------------ */
  /* Garde-robe (sous-onglet de Héros) : cosmétiques, purement visuels (aucune statistique).            */
  /* Sources : boutique (Grêlons), succès, boss de la défense de tour, mode solo (expéditions, Bastion),  */
  /* saison d'hiver (boutique, de décembre à février), abonnés Twitch (selon le palier), glaçons (rare). */
  /* ------------------------------------------------------------------ */
  const WR_P = (style, tier, main, trim, rune) => ({ style, tier, main, trim, rune: !!rune });
  // tenue complète : casque (ou chapeau spécial « hat »), torse, pantalon, chaussures
  const WR_FIT = (head, body, legs, feet, hat) => ({ pieces: { head, body, legs, feet }, hat: hat || null });
  const WR_SAME = (p, hat) => WR_FIT(p, p, p, { ...p, tier: Math.min(p.tier, 3) }, hat);
  const WARDROBE = {
    SLOTS: {
      tenue: { name: 'Tenues', one: 'Tenue', icon: '🛡️', desc: 'L’apparence de toute ton armure (tes statistiques ne changent pas).' },
      arme: { name: 'Armes', one: 'Arme', icon: '⚔️', desc: 'Les couleurs de ton arme.' },
      cape: { name: 'Capes', one: 'Cape', icon: '🧣', desc: 'Un motif sur ta cape.' },
      visage: { name: 'Visage', one: 'Visage', icon: '🥸', desc: 'Barbe, lunettes, cicatrice…' },
      tete: { name: 'Tête', one: 'Tête', icon: '👑', desc: 'Cornes, auréole, oreilles…' },
      teinture: { name: 'Teintures', one: 'Teinture', icon: '🎨', desc: 'La couleur principale et celle des bordures de ton armure.' },
      trace: { name: 'Traces de pas', one: 'Traces de pas', icon: '👣', desc: 'Ce que laisse ton héros en marchant, sur le stream.' },
      aura: { name: 'Auras', one: 'Aura', icon: '✨', desc: 'Un halo autour de ton héros, sur le stream.' },
      ultime: { name: 'Effets d’ultime', one: 'Effet d’ultime', icon: '💥', desc: 'Une explosion de couleurs quand tu lances ton ultime.' },
      entree: { name: 'Entrées en scène', one: 'Entrée en scène', icon: '🎬', desc: 'Ton apparition quand tu rejoins une bataille.' },
      monture: { name: 'Montures', one: 'Monture', icon: '🐎', desc: 'L’allure de ton cheval (chevalier, une fois son ultime débloqué).' }
    },
    SOURCES: {
      boutique: { name: 'Boutique', icon: '🛒' }, succes: { name: 'Succès', icon: '🏅' }, boss: { name: 'Boss', icon: '👹' },
      solo: { name: 'Mode solo', icon: '🎲' }, saison: { name: 'Hiver', icon: '❄️' }, abonne: { name: 'Abonnés Twitch', icon: '💜' }, glacon: { name: 'Glaçons', icon: '🧊' }
    },
    PRESETS: 3,           // tenues enregistrées (apparence + cosmétiques)
    GLACON_CHANCE: 0.03,  // chance qu'un glaçon ouvert contienne aussi un cosmétique rare (pas encore possédé)
    ITEMS: {
      /* ---------- tenues ---------- */
      t_chevalier_noir: { slot: 'tenue', src: 'boutique', price: 1500, name: 'Chevalier noir', ...WR_SAME(WR_P('heavy', 3, '#2b2833', '#c0392b')) },
      t_pirate: { slot: 'tenue', src: 'boutique', price: 1200, name: 'Pirate', ...WR_FIT(null, WR_P('leather', 2, '#8a2a2a', '#f2c14e'), WR_P('leather', 2, '#3a2a1e', '#5e3a1f'), WR_P('leather', 2, '#1a1214', '#f2c14e'), 'tricorne') },
      t_samourai: { slot: 'tenue', src: 'boutique', price: 1500, name: 'Samouraï', ...WR_FIT(null, WR_P('heavy', 2, '#b23a3a', '#1a1214'), WR_P('heavy', 2, '#2a2630', '#b23a3a'), WR_P('leather', 1, '#2a2630', '#1a1214'), 'kabuto') },
      t_dore: { slot: 'tenue', src: 'boutique', price: 3000, name: 'Doré royal', ...WR_FIT(null, WR_P('heavy', 4, '#f2c14e', '#fff3a0'), WR_P('heavy', 4, '#f2c14e', '#fff3a0'), WR_P('heavy', 3, '#e0a83a', '#fff3a0'), 'couronne') },
      t_neon: { slot: 'tenue', src: 'boutique', price: 2000, name: 'Néon', ...WR_FIT(null, WR_P('leather', 3, '#1a1a2e', '#ff2bd6'), WR_P('leather', 2, '#1a1a2e', '#39ff14'), WR_P('leather', 2, '#1a1a2e', '#ff2bd6'), 'visiere'), glow: '#ff2bd6' },
      t_cristal: { slot: 'tenue', src: 'boutique', price: 2500, name: 'Cristal', ...WR_FIT(null, WR_P('heavy', 3, '#9fe8ff', '#ffffff', true), WR_P('heavy', 3, '#9fe8ff', '#ffffff', true), WR_P('heavy', 2, '#7fd0f0', '#ffffff'), 'cristal'), glow: '#9fe8ff' },
      t_explorateur: { slot: 'tenue', src: 'boutique', price: 800, name: 'Explorateur', ...WR_FIT(null, WR_P('leather', 2, '#c9b07a', '#5e3a1f'), WR_P('leather', 1, '#7a5a3a', '#5e3a1f'), WR_P('leather', 2, '#5e3a1f', '#3a2414'), 'chapeau_explo'), hatCol: '#b89b5a' },
      t_mage_etoile: { slot: 'tenue', src: 'boutique', price: 1000, name: 'Mage étoilé', ...WR_FIT(WR_P('cloth', 3, '#2b3a8a', '#ffd23a'), WR_P('cloth', 3, '#2b3a8a', '#ffd23a'), WR_P('cloth', 2, '#2b3a8a', '#ffd23a'), WR_P('cloth', 1, '#1a1a3a', '#ffd23a')) },
      t_pere_noel: { slot: 'tenue', src: 'saison', price: 1200, name: 'Habit du Père Noël', ...WR_FIT(null, WR_P('leather', 3, '#c0392b', '#ffffff'), WR_P('leather', 2, '#c0392b', '#ffffff'), WR_P('heavy', 1, '#1a1214', '#ffffff'), 'bonnet_noel') },
      t_bonhomme: { slot: 'tenue', src: 'saison', price: 1200, name: 'Bonhomme de neige', ...WR_FIT(null, WR_P('cloth', 2, '#f4f8ff', '#2a2a2a'), WR_P('cloth', 1, '#f4f8ff', '#2a2a2a'), WR_P('cloth', 1, '#f4f8ff', '#2a2a2a'), 'haut_forme') },
      t_lutin: { slot: 'tenue', src: 'saison', price: 900, name: 'Lutin d’hiver', ...WR_FIT(null, WR_P('leather', 2, '#2e9e57', '#c0392b'), WR_P('leather', 1, '#c0392b', '#2e9e57'), WR_P('leather', 2, '#2e9e57', '#ffd23a'), 'bonnet_lutin') },
      t_veteran: { slot: 'tenue', src: 'succes', ach: 'wins_10', name: 'Armure du vétéran', ...WR_SAME(WR_P('heavy', 3, '#7f8c8d', '#c0392b')) },
      t_legende: { slot: 'tenue', src: 'succes', ach: 'bestWave_90', name: 'Tenue de légende', ...WR_SAME(WR_P('heavy', 4, '#f3ead7', '#2fd6e0', true)), glow: '#2fd6e0' },
      t_dompteur: { slot: 'tenue', src: 'succes', ach: 'petRarity_4', name: 'Tenue du dompteur de légendes', ...WR_SAME(WR_P('leather', 3, '#8a4a2a', '#f2c14e')) },
      t_blitz: { slot: 'tenue', src: 'succes', ach: 'winsQuick_5', name: 'Tenue du blitz', ...WR_SAME(WR_P('leather', 3, '#2a6fd6', '#ffd23a')) },
      t_forgeron: { slot: 'tenue', src: 'succes', ach: 'forged5_10', name: 'Tablier du maître forgeron', ...WR_SAME(WR_P('worker', 3, '#4a4a56', '#ff8a2a')) },
      t_mineur: { slot: 'tenue', src: 'solo', ach: 'best_mine_20', name: 'Tenue du mineur de fond', ...WR_SAME(WR_P('worker', 3, '#8a6a4a', '#ffd76a')) },
      t_forestier: { slot: 'tenue', src: 'solo', ach: 'best_foret_20', name: 'Tenue du garde forestier', ...WR_FIT(null, WR_P('leather', 3, '#2f6b2a', '#8a5a30'), WR_P('leather', 2, '#4a3a22', '#8a5a30'), WR_P('leather', 2, '#3a2414', '#8a5a30'), 'chapeau_explo'), hatCol: '#3f7a32' },
      t_moissonneur: { slot: 'tenue', src: 'solo', ach: 'best_champ_20', name: 'Tenue du moissonneur', ...WR_FIT(WR_P('worker', 1, '#e2c56a', '#b23a48'), WR_P('worker', 2, '#d9b07a', '#5e7a3a'), WR_P('worker', 2, '#5e7a3a', '#3a2414'), WR_P('worker', 1, '#5e3a1f', '#3a2414')) },
      t_chatelain: { slot: 'tenue', src: 'solo', ach: 'bastionWins_1', name: 'Armure du châtelain', ...WR_SAME(WR_P('heavy', 3, '#5a6a8a', '#f2c14e')) },
      /* ---------- armes (couleurs de l'arme de ta classe) ---------- */
      a_or: { slot: 'arme', src: 'boutique', price: 900, name: 'Arme dorée', pal: { metal: '#ffd23a', wood: '#c99a3a', accent: '#fff3a0', gem: '#ffd23a' } },
      a_neon: { slot: 'arme', src: 'boutique', price: 1100, name: 'Arme néon', pal: { metal: '#ff2bd6', wood: '#1a1a2e', accent: '#39ff14', gem: '#39ff14', glow: '#ff2bd6' } },
      a_obsidienne: { slot: 'arme', src: 'boutique', price: 1000, name: 'Arme d’obsidienne', pal: { metal: '#2a2030', wood: '#1a1214', accent: '#ff5a1a', gem: '#ff5a1a', glow: '#ff5a1a' } },
      a_sucre_orge: { slot: 'arme', src: 'saison', price: 700, name: 'Sucre d’orge', pal: { metal: '#ffffff', wood: '#ffffff', accent: '#2e9e57', gem: '#e2504c', stripe: '#e2504c' } },
      a_cristal: { slot: 'arme', src: 'solo', ach: 'gems_50', name: 'Arme de cristal', pal: { metal: '#9fe8ff', wood: '#7fd0f0', accent: '#ffffff', gem: '#9fe8ff', glow: '#9fe8ff' } },
      a_givre: { slot: 'arme', src: 'boss', boss: 'sorciere_givre', name: 'Arme de givre', pal: { metal: '#d6f0ff', wood: '#7cb8e8', accent: '#ffffff', gem: '#bfe6ff', glow: '#bfe6ff' } },
      /* ---------- capes ---------- */
      c_bicolore: { slot: 'cape', src: 'boutique', price: 400, name: 'Cape bicolore', pattern: 'bicolore', c2: '#f3ead7' },
      c_rayee: { slot: 'cape', src: 'boutique', price: 500, name: 'Cape rayée', pattern: 'rayee', c2: '#f3ead7' },
      c_etoilee: { slot: 'cape', src: 'boutique', price: 600, name: 'Cape étoilée', pattern: 'etoilee', c1: '#1f2a5a', c2: '#ffd23a' },
      c_damier: { slot: 'cape', src: 'boutique', price: 500, name: 'Cape à damier', pattern: 'damier', c2: '#1a1214' },
      c_sapin: { slot: 'cape', src: 'saison', price: 500, name: 'Cape du sapin', pattern: 'sapin', c1: '#2e7d32', c2: '#e2504c' },
      c_blason: { slot: 'cape', src: 'solo', ach: 'bastionZones_3', name: 'Cape du seigneur des trois terres', pattern: 'blason', c2: '#f2c14e' },
      c_galaxie: { slot: 'cape', src: 'glacon', name: 'Cape galaxie', pattern: 'galaxie', c1: '#1a1440', c2: '#b48cff' },
      /* ---------- visage ---------- */
      v_barbe: { slot: 'visage', src: 'boutique', price: 300, name: 'Barbe', acc: 'barbe' },
      v_moustache: { slot: 'visage', src: 'boutique', price: 300, name: 'Moustache', acc: 'moustache' },
      v_lunettes: { slot: 'visage', src: 'boutique', price: 400, name: 'Lunettes', acc: 'lunettes' },
      v_cache_oeil: { slot: 'visage', src: 'boutique', price: 400, name: 'Cache-œil', acc: 'cache_oeil' },
      v_cicatrice: { slot: 'visage', src: 'succes', ach: 'deaths_100', name: 'Cicatrice de guerre', acc: 'cicatrice' },
      v_lunettes_soleil: { slot: 'visage', src: 'glacon', name: 'Lunettes de soleil', acc: 'lunettes_soleil' },
      /* ---------- tête ---------- */
      h_oreilles_elfe: { slot: 'tete', src: 'boutique', price: 500, name: 'Oreilles d’elfe', acc: 'oreilles_elfe' },
      h_bandeau: { slot: 'tete', src: 'boutique', price: 300, name: 'Bandeau', acc: 'bandeau' },
      h_bois_cerf: { slot: 'tete', src: 'saison', price: 600, name: 'Bois de renne', acc: 'bois_cerf' },
      h_cornes: { slot: 'tete', src: 'boss', boss: 'seigneur_diablotin', name: 'Cornes du seigneur diablotin', acc: 'cornes' },
      h_couronne_fleurs: { slot: 'tete', src: 'solo', ach: 'festivals_5', name: 'Couronne de fleurs', acc: 'couronne_fleurs' },
      h_aureole: { slot: 'tete', src: 'succes', ach: 'level_100', name: 'Auréole', acc: 'aureole' },
      /* ---------- teintures (armure : couleur principale ou bordures) ---------- */
      d_rubis: { slot: 'teinture', src: 'boutique', price: 250, name: 'Rubis', color: '#c0392b' },
      d_saphir: { slot: 'teinture', src: 'boutique', price: 250, name: 'Saphir', color: '#2f6fd1' },
      d_emeraude: { slot: 'teinture', src: 'boutique', price: 250, name: 'Émeraude', color: '#2e9e57' },
      d_amethyste: { slot: 'teinture', src: 'boutique', price: 250, name: 'Améthyste', color: '#8e44ad' },
      d_argent: { slot: 'teinture', src: 'boutique', price: 250, name: 'Argent', color: '#c4cbd4' },
      d_onyx: { slot: 'teinture', src: 'boutique', price: 250, name: 'Onyx', color: '#2a2633' },
      d_neige: { slot: 'teinture', src: 'boutique', price: 250, name: 'Neige', color: '#f4f8ff' },
      d_rose: { slot: 'teinture', src: 'boutique', price: 250, name: 'Rose', color: '#ff7ad9' },
      d_ambre: { slot: 'teinture', src: 'boutique', price: 250, name: 'Ambre', color: '#e67e22' },
      d_turquoise: { slot: 'teinture', src: 'boutique', price: 250, name: 'Turquoise', color: '#16a2a8' },
      d_or: { slot: 'teinture', src: 'succes', ach: 'legendary_10', name: 'Or pur', color: '#f2c14e' },
      /* ---------- traces de pas (stream) : caractère qui s'envole ou particules colorées ---------- */
      tr_flammes: { slot: 'trace', src: 'boutique', price: 800, name: 'Pas de feu', fx: { cols: ['#ff8a1a', '#ffd23a', '#e2504c'], up: true } },
      tr_bulles: { slot: 'trace', src: 'boutique', price: 700, name: 'Bulles', fx: { ch: '○', cols: ['#9fd8ff', '#ffffff'], up: true } },
      tr_flocons: { slot: 'trace', src: 'saison', price: 700, name: 'Flocons', fx: { ch: '❄', cols: ['#e8f6ff', '#bfe6ff'] } },
      tr_petales: { slot: 'trace', src: 'solo', ach: 'goldBerries_25', name: 'Pétales', fx: { ch: '✿', cols: ['#ff9fd0', '#ffd6ec', '#ffffff'] } },
      tr_etincelles: { slot: 'trace', src: 'succes', ach: 'kills_10000', name: 'Étincelles', fx: { cols: ['#fff3a0', '#ffd23a', '#ffffff'], up: true } },
      tr_eclair: { slot: 'trace', src: 'succes', ach: 'winsQuick_1', name: 'Traînée d’éclairs', fx: { ch: '⚡', cols: ['#ffe066', '#5ab4f0', '#ffffff'], up: true } },
      tr_notes: { slot: 'trace', src: 'succes', ach: 'chatMsgs_100', name: 'Notes de musique', fx: { ch: '♪', cols: ['#ffd34d', '#ff9fd0', '#9fd8ff'], up: true } },
      tr_etoiles: { slot: 'trace', src: 'abonne', sub: 1, name: 'Poussière d’étoiles', fx: { ch: '★', cols: ['#b48cff', '#e0c8ff', '#9146ff'], up: true } },
      tr_braises: { slot: 'trace', src: 'boss', boss: 'geant_magma', name: 'Braises du géant', fx: { cols: ['#ff5a1a', '#ffb03a', '#3a1510'], up: true } },
      tr_arc_en_ciel: { slot: 'trace', src: 'glacon', name: 'Arc-en-ciel', fx: { rainbow: true } },
      /* ---------- auras (stream) ---------- */
      au_braise: { slot: 'aura', src: 'boutique', price: 1200, name: 'Aura de braise', col: '#ff8a1a', col2: '#ffd23a' },
      au_givre: { slot: 'aura', src: 'saison', price: 1200, name: 'Aura de givre', col: '#9fe8ff', col2: '#ffffff' },
      au_nature: { slot: 'aura', src: 'solo', ach: 'felled_100', name: 'Aura de la forêt', col: '#5cb84a', col2: '#c8f0a8' },
      au_ombre: { slot: 'aura', src: 'boss', boss: 'liche_putride', name: 'Aura de la liche', col: '#3a1a4a', col2: '#a8ff5e' },
      au_abonne: { slot: 'aura', src: 'abonne', sub: 1, name: 'Aura des abonnés', col: '#9146ff', col2: '#e0c8ff' },
      au_foudre: { slot: 'aura', src: 'succes', ach: 'winsQuick_15', name: 'Aura de foudre', col: '#5ab4f0', col2: '#ffe066' },
      au_divine: { slot: 'aura', src: 'succes', ach: 'achCount_50', name: 'Aura divine', col: '#fff3a0', col2: '#ffffff' },
      au_prisme: { slot: 'aura', src: 'glacon', name: 'Aura prismatique', col: 'rainbow', col2: '#ffffff' },
      /* ---------- effets d'ultime (stream) ---------- */
      ul_feu_artifice: { slot: 'ultime', src: 'boutique', price: 1000, name: 'Feu d’artifice', fx: { cols: ['#ff4d4d', '#ffd23a', '#5ab4f0', '#7fe07a', '#ff7ad9'], n: 45, sky: 3 } },
      ul_coeurs: { slot: 'ultime', src: 'boutique', price: 900, name: 'Pluie de cœurs', fx: { ch: '❤', cols: ['#ff4d6d', '#ff9fd0'], n: 16 } },
      ul_neige: { slot: 'ultime', src: 'saison', price: 900, name: 'Tempête de neige', fx: { ch: '❄', cols: ['#ffffff', '#bfe6ff'], n: 20 } },
      ul_chrono: { slot: 'ultime', src: 'succes', ach: 'winsQuick_30', name: 'Orage du chrono', fx: { ch: '⚡', cols: ['#ffe066', '#5ab4f0', '#ffffff'], n: 30, ring: '#5ab4f0', sky: 2 } },
      ul_runes: { slot: 'ultime', src: 'succes', ach: 'bossKills_100', name: 'Runes anciennes', fx: { ch: 'ᚱ', cols: ['#2fd6e0', '#9fe8ff'], n: 14, ring: '#2fd6e0' } },
      ul_etoiles: { slot: 'ultime', src: 'glacon', name: 'Étoiles filantes', fx: { ch: '★', cols: ['#fff3a0', '#ffd23a', '#ffffff'], n: 18 } },
      ul_phenix: { slot: 'ultime', src: 'boss', boss: 'phenix_noir', name: 'Flammes du phénix', fx: { cols: ['#ff3d1a', '#ffb03a', '#2a1a1a'], n: 46, ring: '#ff3d1a' } },
      ul_eclairs: { slot: 'ultime', src: 'boss', boss: 'golem_obsidienne', name: 'Éclairs d’obsidienne', fx: { ch: '⚡', cols: ['#ffd23a', '#ff5a1a'], n: 12, ring: '#ff5a1a' } },
      /* ---------- entrées en scène (stream) ---------- */
      en_eclair: { slot: 'entree', src: 'boutique', price: 900, name: 'Coup de foudre', fx: { kind: 'eclair', col: '#ffe066' } },
      en_portail: { slot: 'entree', src: 'boutique', price: 1000, name: 'Portail', fx: { kind: 'portail', col: '#b14cff' } },
      en_flocons: { slot: 'entree', src: 'saison', price: 800, name: 'Bourrasque de neige', fx: { kind: 'flocons', col: '#e8f6ff' } },
      en_fumee: { slot: 'entree', src: 'solo', ach: 'rails_5', name: 'Nuage de suie', fx: { kind: 'fumee', col: '#8a8494' } },
      en_ciel: { slot: 'entree', src: 'succes', ach: 'games_200', name: 'Tombé du ciel', fx: { kind: 'ciel', col: '#9fd8ff' } },
      en_fanfare: { slot: 'entree', src: 'abonne', sub: 1, name: 'Fanfare des abonnés', fx: { kind: 'fanfare', col: '#9146ff' } },
      /* ---------- montures (chevalier monté) : couleurs du cheval ---------- */
      mo_noir: { slot: 'monture', src: 'boutique', price: 2000, name: 'Cheval noir', pal: { F: '#2a2430', f: '#17131c', L: '#3a3440', M: '#0e0a10', R: '#6a1f2c', r: '#4a1420', H: '#0e0a10' } },
      mo_givre: { slot: 'monture', src: 'saison', price: 1800, name: 'Destrier de givre', pal: { F: '#cfe8ff', f: '#9cc0e0', L: '#eaf6ff', M: '#5ab4f0', R: '#2f6fd1', r: '#1f4f9a', H: '#5a7a9a' } },
      mo_feu: { slot: 'monture', src: 'boss', boss: 'cerbere', name: 'Cheval de feu', pal: { F: '#b23a1a', f: '#7a2010', L: '#e8702a', M: '#ffd23a', R: '#2a1a1a', r: '#1a1010', H: '#3a1510' } },
      mo_dore: { slot: 'monture', src: 'solo', ach: 'bastionWins_10', name: 'Destrier doré', pal: { F: '#e8c25a', f: '#b08a2a', L: '#f6dc8a', M: '#fff3c0', R: '#7a1f2c', r: '#5a1420', H: '#8a6a2a' } },
      mo_licorne: { slot: 'monture', src: 'succes', allSlot: true, name: 'Licorne', pal: { F: '#f6f2ff', f: '#d6cfe6', L: '#ffffff', M: '#ff7ad9', R: '#7ad0ff', r: '#4aa0d0', H: '#c8b8e8' }, horn: '#ffd23a' }
    }
  };
  // Tenues des boss de la défense de tour (avoir participé à la mort du boss) : couleurs du boss
  for (const [type, of, style, tier, trim, hat] of [
    ['sanglier_geant', 'du Sanglier géant', 'leather', 2, '#c9a040', 'cornes'], ['yeti', 'du Yéti', 'leather', 3, '#7cb8e8', null], ['loup_alpha', 'du Loup alpha', 'leather', 3, '#c0392b', null],
    ['golem_ancien', 'du Golem de givre ancien', 'heavy', 3, '#e8f6ff', null], ['sorciere_givre', 'de la Sorcière du givre', 'cloth', 3, '#2f6fd1', null], ['treant_colossal', 'du Tréant colossal', 'leather', 3, '#8a5a30', null],
    ['crapaud_roi', 'du Crapaud-roi', 'cloth', 2, '#f2c14e', 'couronne'], ['araignee_reine', 'de l’Araignée reine', 'leather', 3, '#b14cff', 'couronne'], ['champignon_titan', 'du Champignon titan', 'cloth', 2, '#f3ead7', 'champignon'],
    ['abomination', 'de l’Abomination', 'heavy', 2, '#a8ff5e', 'cornes'], ['liche_putride', 'de la Liche putride', 'cloth', 4, '#a8ff5e', null], ['mere_spore', 'de la Mère-Spore', 'cloth', 3, '#c6ff5e', 'champignon'],
    ['seigneur_diablotin', 'du Seigneur diablotin', 'heavy', 3, '#1a1214', 'cornes'], ['salamandre_ancienne', 'de la Salamandre ancienne', 'leather', 3, '#ffd23a', null], ['cerbere', 'de Cerbère', 'heavy', 3, '#ff5a1a', 'cornes'],
    ['golem_obsidienne', 'du Golem d’obsidienne', 'heavy', 4, '#ff5a1a', null], ['phenix_noir', 'du Phénix noir', 'cloth', 3, '#ff3d1a', 'plumes'], ['geant_magma', 'du Géant de magma', 'heavy', 3, '#ff8a1a', null]
  ]) {
    const col = (MOBS[type] && MOBS[type].color) || '#888888';
    const main = { liche_putride: '#2a2433', mere_spore: '#6a8a2a', yeti: '#e8eef5', phenix_noir: '#2a1a1a', geant_magma: '#4a2a22' }[type] || col;
    WARDROBE.ITEMS['t_boss_' + type] = { slot: 'tenue', src: 'boss', boss: type, name: `Tenue ${of}`, ...WR_SAME(WR_P(style, tier, main, trim, tier >= 4), hat), hatCol: main };
  }
  const WR_IDS = Object.keys(WARDROBE.ITEMS);
  const wardrobeItem = (id) => WARDROBE.ITEMS[id] || null;
  // saison des cosmétiques d'hiver (boutique) : de décembre à février
  const wardrobeSeason = (date) => { const m = (date || new Date()).getMonth(); return m === 11 || m <= 1 ? 'hiver' : null; };
  // nombre de cosmétiques d'une source (succès de collection)
  const wardrobeCount = (src) => WR_IDS.filter((id) => WARDROBE.ITEMS[id].src === src).length;
  // Cosmétiques portés → objet compact pour le dessin (page, expéditions, stream) :
  // o tenue · w arme · c cape · v visage · h tête · dm / dt teintures (couleurs) · tr trace · au aura · ul ultime · en entrée · mo monture
  function wardrobeCos(eq) {
    const e = eq || {}, ok = (k) => (e[k] && WARDROBE.ITEMS[e[k]] && WARDROBE.ITEMS[e[k]].slot === k ? e[k] : undefined);
    const dye = (id) => (id && WARDROBE.ITEMS[id] && WARDROBE.ITEMS[id].slot === 'teinture' ? WARDROBE.ITEMS[id].color : undefined);
    const out = { o: ok('tenue'), w: ok('arme'), c: ok('cape'), v: ok('visage'), h: ok('tete'), dm: dye(e.dyeMain), dt: dye(e.dyeTrim), tr: ok('trace'), au: ok('aura'), ul: ok('ultime'), en: ok('entree'), mo: ok('monture') };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return Object.keys(out).length ? out : null;
  }

  /* ------------------------------------------------------------------ */
  /* Succès (onglet « Succès ») : chaque succès débloque un titre que le joueur peut équiper :      */
  /* il s'affiche au-dessus de son héros sur le stream, dans le classement et en haut de sa page.   */
  /* stat : statistique suivie (server/achievements.js) ; goal : objectif ; hidden : succès secret. */
  /* ------------------------------------------------------------------ */
  const ACH_CATS = {
    tour: { name: 'Défense de tour', icon: '🏰' },
    objets: { name: 'Glaçons et objets', icon: '🧊' },
    marche: { name: 'Place marchande', icon: '🏪' },
    mini: { name: 'Expéditions', icon: '🎲' },
    familiers: { name: 'Familiers', icon: '🐾' },
    bastion: { name: 'Bastion', icon: '🧱' },
    collection: { name: 'Collection', icon: '📚' },
    garderobe: { name: 'Garde-robe', icon: '👗' },
    divers: { name: 'Divers', icon: '🎉' }
  };
  const nfmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f'); // 10 000
  const plural = (n, one, many) => (n > 1 ? many : one);
  const ACHIEVEMENTS = [];
  // une série de paliers sur la même statistique : [objectif, nom du succès, titre débloqué]
  function achSeries(cat, stat, icon, desc, tiers, extra) {
    tiers.forEach(([goal, name, title], i) => ACHIEVEMENTS.push({ id: `${stat}_${goal}`, cat, stat, icon, goal, name, title, tier: i, desc: desc(goal), ...(extra || {}) }));
  }
  // défense de tour
  achSeries('tour', 'games', '⚔️', (n) => (n === 1 ? 'Termine une partie de défense de tour' : `Termine ${nfmt(n)} parties de défense de tour`),
    [[1, 'Première bataille', 'Recrue'], [10, 'Habitué des remparts', 'Défenseur'], [50, 'Vétéran de la tour', 'Vétéran'], [200, 'Pilier de la tour', 'Pilier de la tour']]);
  achSeries('tour', 'wins', '🏆', (n) => (n === 1 ? 'Gagne une partie' : `Gagne ${nfmt(n)} parties`),
    [[1, 'Première victoire', 'Vainqueur'], [10, 'Champion', 'Champion de la tour'], [50, 'Légende vivante', 'Légende vivante']]);
  achSeries('tour', 'winsHard', '🔴', () => 'Gagne une partie en difficulté Difficile', [[1, 'L’impossible', 'Héros de l’impossible']]);
  // parties rapides gagnées (chaque palier débloque aussi un cosmétique de la garde-robe : traînée, tenue, aura, ultime)
  achSeries('tour', 'winsQuick', '⚡', (n) => (n === 1 ? 'Gagne une partie rapide' : `Gagne ${n} parties rapides`),
    [[1, 'Course contre la montre', 'Pressé'], [5, 'Blitz', 'Foudroyant'], [15, 'Tempête express', 'Tempête express'], [30, 'Maître du chrono', 'Maître du chrono']]);
  achSeries('tour', 'bestWave', '🌊', (n) => `Atteins la manche ${n}`,
    [[30, 'L’hiver ne passera pas', 'Gardien de l’hiver'], [60, 'Purificateur', 'Purificateur'], [90, 'Traversée des cendres', 'Marcheur des cendres']]);
  achSeries('tour', 'kills', '💀', (n) => `Élimine ${nfmt(n)} monstres en bataille`,
    [[100, 'Premier sang', 'Chasseur'], [1000, 'Massacre', 'Massacreur'], [10000, 'Fléau des monstres', 'Fléau des monstres'], [50000, 'Apocalypse', 'Apocalypse ambulante']]);
  achSeries('tour', 'bossKills', '👹', (n) => (n === 1 ? 'Participe à la mort d’un boss' : `Participe à la mort de ${n} boss`),
    [[1, 'Tueur de boss', 'Tueur de boss'], [25, 'Briseur de titans', 'Briseur de titans'], [100, 'Terreur des boss', 'Terreur des boss']]);
  achSeries('tour', 'harvest', '🧺', (n) => `Récolte ${nfmt(n)} ressources en bataille`, [[500, 'Cueilleur', 'Cueilleur'], [5000, 'Récolteur infatigable', 'Récolteur infatigable']]);
  achSeries('tour', 'dodges', '🤸', (n) => `Esquive ${nfmt(n)} attaques annoncées de boss (sors de la zone avant l’impact)`,
    [[25, 'Pas de côté', 'Danseur de combat'], [250, 'Insaisissable', 'Insaisissable'], [1000, 'Fantôme du champ de bataille', 'Fantôme']]);
  achSeries('tour', 'combos', '🤝', (n) => `Déclenche ${nfmt(n)} combos avec un autre héros proche`,
    [[10, 'Duo de choc', 'Coéquipier'], [100, 'Esprit d’équipe', 'Esprit d’équipe'], [500, 'Synergie parfaite', 'Âme sœur du combat']]);
  achSeries('tour', 'comboKinds', '📖', (n) => `Déclenche ${n} combos différents`, [[8, 'Touche-à-tout', 'Touche-à-tout']]);
  achSeries('tour', 'winsTwist', '🎲', (n) => (n === 1 ? 'Gagne une partie avec un modificateur (brouillard, nuit…)' : `Gagne ${n} parties avec un modificateur`),
    [[1, 'Imprévu', 'Adaptable'], [10, 'Rien ne m’arrête', 'Inarrêtable']]);
  achSeries('tour', 'deaths', '🪦', (n) => `Tombe ${n} fois en bataille`, [[10, 'Habitué du cimetière', 'Habitué du cimetière'], [100, 'Immortel… presque', 'Presque immortel']]);
  achSeries('tour', 'level', '⭐', (n) => `Atteins le niveau ${n}`,
    [[7, 'Apprenti', 'Apprenti'], [30, 'Maître de sa classe', 'Maître'], [60, 'Grand maître', 'Grand maître'], [100, 'Sommet', 'Ascendant']]);
  // glaçons et objets
  achSeries('objets', 'glacons', '🧊', (n) => `Ouvre ${nfmt(n)} glaçons`,
    [[10, 'Fondeur de glace', 'Fondeur de glace'], [100, 'Amateur de glaçons', 'Amateur de glaçons'], [500, 'Mangeur de glaçons', 'Mangeur de glaçons'], [2000, 'Banquise vivante', 'Banquise vivante']]);
  achSeries('objets', 'epic', '🟣', (n) => `Trouve ${n} objets épiques (ou mieux) dans des glaçons`, [[10, 'Coup de chance', 'Chanceux'], [50, 'Main en or', 'Main en or']]);
  achSeries('objets', 'legendary', '🟠', (n) => (n === 1 ? 'Trouve un objet légendaire (ou mieux) dans un glaçon' : `Trouve ${n} objets légendaires (ou mieux) dans des glaçons`),
    [[1, 'Légende', 'Élu de la fortune'], [10, 'Collectionneur de légendes', 'Collectionneur de légendes']]);
  achSeries('objets', 'mystic', '🌌', () => 'Trouve quelque chose d’inconnu…', [[1, 'L’inconnu', 'Porteur de l’inconnu']], { hidden: true });
  achSeries('objets', 'recycled', '♻️', (n) => `Recycle ${n} objets`, [[50, 'Recycleur', 'Recycleur'], [500, 'Ferrailleur', 'Ferrailleur']]);
  achSeries('objets', 'fullSet', '👑', () => 'Porte toutes les pièces d’un même set', [[1, 'Tenue complète', 'Tiré à quatre épingles']]);
  achSeries('objets', 'fusions', '⚗️', (n) => (n === 1 ? 'Réussis une fusion d’objets' : `Réussis ${n} fusions d’objets`),
    [[1, 'Apprenti alchimiste', 'Alchimiste'], [25, 'Maître alchimiste', 'Maître alchimiste'], [100, 'Grand œuvre', 'Faiseur d’or']]);
  achSeries('objets', 'reenchants', '🔄', (n) => (n === 1 ? 'Réenchante un effet secondaire dans la forge' : `Réenchante ${n} effets secondaires dans la forge`), [[1, 'Nouvel enchantement', 'Enchanteur'], [25, 'Maître des runes', 'Maître enchanteur']]);
  achSeries('objets', 'forged5', '🔨', (n) => (n === 1 ? 'Forge un objet jusqu’à +5' : `Forge ${n} objets jusqu’à +5`), [[1, 'Chef-d’œuvre', 'Forgeron'], [10, 'Maître de forge', 'Maître forgeron']]);
  achSeries('objets', 'bossItems', '🎁', (n) => (n === 1 ? 'Obtiens une pièce d’un set de boss' : `Obtiens ${n} pièces de sets de boss`),
    [[1, 'Butin de géant', 'Pilleur de boss'], [10, 'Trophées de guerre', 'Chasseur de reliques'], [40, 'Trésor des titans', 'Seigneur du butin']]);
  // Collection : toutes les pièces d'un set trouvées au moins une fois (n'importe quelle rareté)
  const COL_ACH = {
    rempart: ['🛡️', 'Arsenal du Rempart', 'Garde du Rempart'], arcaniste: ['🔮', 'Grimoire complet', 'Grand arcaniste'],
    maitrebete: ['🐾', 'Ménagerie d’équipement', 'Seigneur des bêtes'], faucon: ['🦅', 'Panoplie du faucon', 'Œil perçant'],
    lamenuit: ['🗡️', 'Ombres réunies', 'Ombre de la nuit'], barde: ['🎻', 'Répertoire complet', 'Virtuose'],
    voyageur: ['🧭', 'Bagage complet', 'Grand voyageur'], givre: ['❄️', 'Glacier complet', 'Cœur de givre'], braise: ['🔥', 'Brasier complet', 'Porte-flamme'],
    bijou: ['💍', 'Écrin complet', 'Joaillier'],
    hiver: ['👑', 'Trésor de l’hiver', 'Roi de l’hiver'], fleau: ['☣️', 'Trésor du fléau', 'Porteur de peste'],
    magma: ['🌋', 'Trésor du magma', 'Enfant du magma'], chaos: ['🌀', 'Trésor du chaos', 'Avatar du chaos']
  };
  for (const [sid, [icon, name, title]] of Object.entries(COL_ACH)) {
    achSeries('collection', `col_${sid}`, icon, (n) => `Trouve les ${n} pièces du set ${SETS[sid].name}${SETS[sid].boss ? ' (butin de boss)' : ''}`, [[setSize(sid), name, title]]);
  }
  const COLLECTION_SIZE = Object.keys(TEMPLATES).filter((k) => !TEMPLATES[k].consumable).length;
  achSeries('collection', 'colTotal', '📚', (n) => `Trouve ${n} pièces d’équipement différentes`, [[30, 'Antiquaire', 'Antiquaire'], [COLLECTION_SIZE, 'Musée complet', 'Conservateur du musée']]);
  // place marchande
  achSeries('marche', 'sold', '💰', (n) => (n === 1 ? 'Vends un objet sur la place marchande' : `Vends ${n} objets sur la place marchande`), [[1, 'Première vente', 'Marchand'], [50, 'Négociant', 'Négociant']]);
  achSeries('marche', 'bought', '🛍️', (n) => `Achète ${n} objets sur la place marchande`, [[10, 'Client fidèle', 'Client fidèle']]);
  achSeries('marche', 'trades', '🔄', (n) => (n === 1 ? 'Conclus un échange' : `Conclus ${n} échanges`), [[1, 'Troc', 'Troqueur'], [25, 'Roi du troc', 'Roi du troc']]);
  achSeries('marche', 'gifts', '🎁', (n) => `Offre ${n} objets à d’autres joueurs`, [[5, 'Cœur sur la main', 'Généreux']]);
  achSeries('marche', 'goldMax', '🌨️', (n) => `Possède ${nfmt(n)} Grêlons en même temps`, [[10000, 'Bas de laine', 'Riche comme Crésus']]);
  // expéditions
  achSeries('mini', 'expeditions', '🧭', (n) => (n === 1 ? 'Termine une expédition' : `Termine ${n} expéditions`), [[1, 'Première expédition', 'Aventurier'], [25, 'Expéditionnaire', 'Expéditionnaire'], [100, 'Globe-trotteur', 'Globe-trotteur']]);
  achSeries('mini', 'bestRoom', '🕳️', (n) => `Atteins la salle ${n} d’une expédition`, [[10, 'Profondeurs', 'Explorateur'], [25, 'Abysses', 'Explorateur des abysses'], [50, 'Légende des profondeurs', 'Légende des profondeurs']]);
  achSeries('mini', 'best_mine', '⛏️', (n) => `Atteins la salle ${n} de la caverne`, [[20, 'Mineur de fond', 'Mineur de fond']]);
  achSeries('mini', 'best_foret', '🌲', (n) => `Atteins la salle ${n} de la forêt`, [[20, 'Garde forestier', 'Garde forestier']]);
  achSeries('mini', 'best_champ', '🫐', (n) => `Atteins la salle ${n} de la clairière`, [[20, 'Gardien des moissons', 'Gardien des moissons']]);
  achSeries('mini', 'guardians', '👑', (n) => (n === 1 ? 'Vaincs un gardien de zone' : `Vaincs ${n} gardiens de zone`), [[1, 'Tueur de gardiens', 'Tueur de gardiens'], [20, 'Fléau des gardiens', 'Fléau des gardiens']]);
  achSeries('mini', 'elites', '⚔️', (n) => `Vaincs ${n} élites`, [[10, 'Chasseur d’élites', 'Chasseur d’élites']]);
  achSeries('mini', 'miniKills', '🗡️', (n) => `Vaincs ${nfmt(n)} monstres en expédition`, [[500, 'Nettoyeur', 'Nettoyeur de salles'], [5000, 'Exterminateur', 'Exterminateur']]);
  achSeries('mini', 'banked', '🏠', (n) => `Mets ${nfmt(n)} ressources à l’abri`, [[1000, 'Prévoyant', 'Prévoyant'], [20000, 'Grenier plein', 'Grand récolteur']]);
  achSeries('mini', 'trophies', '🦴', (n) => `Rapporte ${n} butins de monstres`, [[50, 'Collectionneur de trophées', 'Collectionneur de trophées']]);
  achSeries('mini', 'parries', '🔰', (n) => `Réussis ${n} parades parfaites`, [[50, 'Parade parfaite', 'Maître de la parade'], [500, 'Mur vivant', 'Mur vivant']]);
  achSeries('mini', 'rolls', '🤸', (n) => `Fais ${n} roulades`, [[200, 'Acrobate', 'Acrobate']]);
  achSeries('mini', 'miniDeaths', '😵', (n) => `Tombe ${n} fois en expédition`, [[10, 'Imprudent', 'Imprudent']]);
  // zones des expéditions : récolte en mini-jeu et mécaniques propres à chaque zone
  achSeries('mini', 'perfectStrikes', '⛏️', (n) => `Réussis ${nfmt(n)} coups de pioche parfaits (caverne)`, [[50, 'Coup de maître', 'Pioche d’or'], [500, 'Frappe chirurgicale', 'Tailleur de pierre']]);
  achSeries('mini', 'gems', '💎', (n) => `Trouve ${n} gemmes (caverne)`, [[5, 'Éclat dans la roche', 'Chercheur de gemmes'], [50, 'Trésor des profondeurs', 'Joaillier des profondeurs']]);
  achSeries('mini', 'lanterns', '🏮', (n) => `Allume ${n} lanternes (caverne)`, [[50, 'Que la lumière soit', 'Porteur de lumière']]);
  achSeries('mini', 'rails', '🛤️', (n) => `Traverse ${n} salles de wagonnets fous (caverne)`, [[5, 'Sans dérailler', 'Cheminot des profondeurs']]);
  achSeries('mini', 'felled', '🪓', (n) => `Abats ${nfmt(n)} arbres (forêt)`, [[100, 'Timber !', 'Bûcheron'], [1000, 'Déforestation', 'Fléau des forêts']]);
  achSeries('mini', 'treeHits', '🌲', (n) => `Écrase ${n} monstres sous un arbre qui tombe (forêt)`, [[10, 'Attention à la chute', 'Bûcheron redoutable'], [100, 'Chute fatale', 'Faucheur sylvestre']]);
  achSeries('mini', 'saps', '💧', (n) => `Récolte ${n} gouttes de sève dorée (forêt)`, [[5, 'Sève précieuse', 'Alchimiste sylvestre']]);
  achSeries('mini', 'merchant', '🧙', (n) => `Fais ${n} échanges avec le marchand perdu (forêt)`, [[5, 'Bon client', 'Ami des marchands']]);
  achSeries('mini', 'rabbits', '🐰', (n) => `Rattrape ${n} lapins voleurs (clairière)`, [[10, 'Attrape-lapins', 'Attrape-lapins'], [100, 'Terreur des terriers', 'Terreur des terriers']]);
  achSeries('mini', 'honey', '🍯', (n) => `Pille ${n} ruches (clairière)`, [[10, 'Doux butin', 'Apiculteur intrépide']]);
  achSeries('mini', 'goldBerries', '🌟', (n) => `Cueille ${n} baies dorées (clairière)`, [[25, 'Baie dorée', 'Gourmet doré']]);
  achSeries('mini', 'festivals', '🎪', (n) => `Participe à ${n} festivals des récoltes (clairière)`, [[5, 'Jour de fête', 'Roi du festival']]);
  achSeries('mini', 'weapons', '⚔️', (n) => `Possède ${n} armes d’expédition`, [[4, 'Râtelier', 'Maître d’armes'], [12, 'Arsenal complet', 'Collectionneur d’armes']]);
  // familiers
  achSeries('familiers', 'pets', '🐾', (n) => `Possède ${n} ${plural(n, 'familier', 'familiers')}`, [[1, 'Premier compagnon', 'Ami des bêtes'], [6, 'Ménagerie', 'Maître de la ménagerie'], [15, 'Zoologiste', 'Zoologiste']]);
  achSeries('familiers', 'eggs', '🥚', (n) => (n === 1 ? 'Fais éclore un œuf' : `Fais éclore ${n} œufs`), [[1, 'Couvée', 'Couveur'], [10, 'Éleveur', 'Éleveur']]);
  achSeries('familiers', 'petLevel', '📈', (n) => `Monte un familier au niveau ${n}`, [[10, 'Compagnon fidèle', 'Compagnon fidèle'], [20, 'Dresseur émérite', 'Dresseur émérite']]);
  achSeries('familiers', 'petRarity', '✨', () => 'Obtiens un familier légendaire (ou mieux)', [[4, 'Bête légendaire', 'Dompteur de légendes']]);
  // garde-robe : cosmétiques possédés, et chaque collection complète
  achSeries('garderobe', 'cosmetics', '👗', (n) => `Possède ${n} cosmétiques dans la garde-robe`, [[10, 'Coquet', 'Coquet'], [40, 'Élégant', 'Élégant'], [100, 'Icône de mode', 'Icône de mode']]);
  for (const [src, name, title] of [['boutique', 'Client privilégié', 'Client privilégié'], ['succes', 'Tenue d’apparat', 'Tenue d’apparat'], ['boss', 'Trophées vestimentaires', 'Couturier des boss'],
    ['solo', 'Élégance aventurière', 'Aventurier élégant'], ['saison', 'Esprit de l’hiver', 'Esprit de l’hiver'], ['abonne', 'Fidèle parmi les fidèles', 'Abonné fidèle'], ['glacon', 'Trésors des glaçons', 'Chanceux des glaçons']]) {
    const n = wardrobeCount(src);
    achSeries('garderobe', 'wr_' + src, WARDROBE.SOURCES[src].icon, () => `Réunis tous les cosmétiques « ${WARDROBE.SOURCES[src].name} » de la garde-robe (${n})`, [[n, name, title]]);
  }
  // Bastion
  achSeries('bastion', 'bastionGames', '🧱', (n) => (n === 1 ? 'Termine une partie de Bastion' : `Termine ${n} parties de Bastion`),
    [[1, 'Premières pierres', 'Bâtisseur'], [10, 'Maître d’œuvre', 'Maître d’œuvre'], [50, 'Architecte', 'Architecte']]);
  achSeries('bastion', 'bastionBest', '🌊', (n) => `Survis à ${n} manches d’une partie de Bastion`,
    [[10, 'Premières défenses', 'Sentinelle'], [20, 'Murailles solides', 'Gardien des murailles'], [30, 'Inébranlable', 'Inébranlable'], [50, 'Forteresse éternelle', 'Forteresse vivante']]);
  achSeries('bastion', 'bastionWins', '🏰', (n) => (n === 1 ? 'Gagne une partie de Bastion (survis à la manche 30)' : `Gagne ${n} parties de Bastion`),
    [[1, 'Le bastion tient', 'Châtelain'], [10, 'Seigneur des remparts', 'Seigneur du bastion']]);
  achSeries('bastion', 'bastionZones', '🗺️', () => 'Gagne une partie de Bastion dans les trois zones', [[3, 'Trois terres', 'Seigneur des trois terres']]);
  achSeries('bastion', 'bastionBuilt', '🔨', (n) => `Construis ${nfmt(n)} bâtiments au Bastion`, [[100, 'Chantier', 'Maçon'], [1000, 'Grands travaux', 'Bâtisseur de cités']]);
  achSeries('bastion', 'bastionKills', '🏹', (n) => `Vaincs ${nfmt(n)} monstres au Bastion`, [[1000, 'Rempart', 'Briseur de vagues'], [10000, 'Muraille', 'Muraille vivante']]);
  achSeries('bastion', 'bastionPlans', '📜', (n) => `Gagne ${n} plans au Bastion`, [[10, 'Collection de plans', 'Ingénieur'], [40, 'Bibliothèque d’ingénieur', 'Grand ingénieur']]);
  achSeries('bastion', 'bastionRunes', '🔷', (n) => `Gagne ${nfmt(n)} Runes au Bastion`, [[200, 'Graveur de runes', 'Graveur de runes'], [1000, 'Runes anciennes', 'Gardien des runes'], [3000, 'Pierre de rune', 'Maître runique']]);
  const META_LEVELS = Object.values(BASTION.META).reduce((a, m) => a + m.max, 0); // tous les niveaux de toutes les améliorations
  achSeries('bastion', 'bastionMeta', '⚒️', (n) => (n >= META_LEVELS ? 'Achète tous les niveaux de toutes les améliorations du Bastion' : `Achète ${n} niveaux d’améliorations du Bastion`), [[10, 'Premières fortifications', 'Fortificateur'], [40, 'Bastion aguerri', 'Architecte militaire'], [META_LEVELS, 'Citadelle imprenable', 'Seigneur de la citadelle']]);
  achSeries('bastion', 'bastionSynergy', '🔗', (n) => `Fais fonctionner ${n} synergies en même temps au Bastion`, [[12, 'Tout est lié', 'Urbaniste']]);
  // divers
  achSeries('divers', 'chatMsgs', '💬', (n) => (n === 1 ? 'Envoie un message dans la salle du Conseil' : `Envoie ${nfmt(n)} messages dans la salle du Conseil`),
    [[1, 'Première parole', 'Conseiller'], [100, 'Orateur', 'Orateur du Conseil'], [1000, 'Voix du Conseil', 'Grand orateur']]);
  achSeries('divers', 'twitch', '📺', () => 'Lie ton compte Twitch', [[1, 'Connecté', 'Viewer fidèle']]);
  achSeries('divers', 'achCount', '🏅', (n) => `Débloque ${n} succès`, [[10, 'Chasseur de succès', 'Chasseur de succès'], [50, 'Complétionniste', 'Complétionniste']]);
  // MVP de la manche (défense de tour)
  achSeries('tour', 'mvp', '🌟', (n) => (n === 1 ? 'Sois MVP d’une manche (dégâts, soins ou récolte)' : `Sois MVP de ${n} manches (dégâts, soins ou récolte)`),
    [[1, 'Joueur de la manche', 'MVP'], [25, 'Habitué du podium', 'Habitué du podium'], [100, 'Superstar', 'Superstar de la tour']]);
  // paris en Grêlons, retirés du jeu : succès gardés (titre, récompense) par ceux qui les ont, plus obtenables,
  // affichés seulement s'ils sont débloqués et hors des totaux (legacy)
  achSeries('divers', 'betsWon', '🎲', (n) => (n === 1 ? 'Gagne un pari en Grêlons (les paris n’existent plus)' : `Gagne ${n} paris en Grêlons (les paris n’existent plus)`),
    [[1, 'Premier pari gagné', 'Parieur'], [10, 'Bon pronostic', 'Pronostiqueur'], [50, 'Oracle', 'Oracle des paris']], { legacy: true });
  // quêtes du jour / de la semaine et défis du jour
  achSeries('divers', 'quests', '📅', (n) => (n === 1 ? 'Termine une quête du jour' : `Termine ${nfmt(n)} quêtes du jour`),
    [[1, 'Première quête', 'Apprenti quêteur'], [50, 'Quêteur assidu', 'Quêteur assidu'], [300, 'Légende des quêtes', 'Légende des quêtes']]);
  achSeries('divers', 'questsWeek', '🗓️', (n) => (n === 1 ? 'Termine une quête de la semaine' : `Termine ${n} quêtes de la semaine`),
    [[1, 'Semaine bien remplie', 'Infatigable'], [10, 'Fidèle au poste', 'Fidèle au poste']]);
  achSeries('divers', 'dailyPlayed', '🏁', (n) => (n === 1 ? 'Joue un défi du jour' : `Joue ${n} défis du jour`),
    [[1, 'Défi relevé', 'Challenger'], [30, 'Habitué des défis', 'Habitué des défis'], [100, 'Maître des défis', 'Maître des défis']]);
  achSeries('divers', 'dailyTop', '🥉', (n) => (n === 1 ? 'Monte sur le podium d’un défi du jour' : `Monte ${n} fois sur le podium d’un défi du jour`),
    [[1, 'Sur le podium', 'Médaillé'], [10, 'Habitué des médailles', 'Collectionneur de médailles']]);
  achSeries('divers', 'dailyWins', '🥇', (n) => (n === 1 ? 'Finis premier d’un défi du jour' : `Finis premier de ${n} défis du jour`),
    [[1, 'Meilleur du jour', 'Numéro un'], [10, 'Intouchable', 'Intouchable']]);

  // bêta-testeurs : offert par l'admin (bouton « 🧪 Bêta-testeur » de la page d'administration, compteur betaTester)
  achSeries('divers', 'betaTester', '🧪', () => 'Offert par l’admin aux joueurs qui ont testé le jeu avant sa sortie', [[1, 'Bêta Testeur', 'Bêta Testeur']]);

  // Récompenses des succès (à récupérer dans l'onglet 🏅) : selon le palier de la série…
  // (egg : œuf mystère — un familier de n'importe quelle zone, Légendaire ou Mystique, voir PETS.MYSTERY_EGG)
  const ACH_REWARD_TIERS = [{ gold: 75 }, { gold: 300, glacons: 1 }, { gold: 600, glacons: 2 }, { gold: 2400, egg: 1 }];
  // … sauf les succès difficiles dès le premier palier (et ceux qu'on ne doit pas pouvoir « farmer »)
  const ACH_REWARD_OVERRIDE = {
    wins_1: 1, winsHard_1: 2, winsQuick_5: 1, bestWave_30: 1, mystic_1: 1, fullSet_1: 1, goldMax_10000: 1,
    best_mine_20: 1, best_foret_20: 1, best_champ_20: 1, petRarity_4: 1, bastionWins_1: 1, bastionZones_3: 2, bastionSynergy_12: 1,
    achCount_10: 1, achCount_50: 3,
    // egg : œuf mystère (comme les grands succès) ; petEgg : œuf de familier ordinaire (zone au hasard, prêt à éclore) ;
    // energy : énergie des expéditions, au-delà du maximum s'il le faut
    betaTester_1: { gold: 1000, glacons: 5, egg: 1, energy: 2 }
  };
  // collections des sets de boss : bien plus dures (le Chaos ne tombe qu'en toute fin de partie)
  for (const sid of Object.keys(SETS)) if (SETS[sid].boss) ACH_REWARD_OVERRIDE[`col_${sid}_${setSize(sid)}`] = sid === 'chaos' ? 3 : 2;
  // garde-robe : collections complètes (tous les boss jusqu'au géant de magma, toute la boutique, la chance des glaçons…)
  for (const [src, k] of [['boutique', 2], ['succes', 2], ['boss', 3], ['solo', 2], ['saison', 1], ['abonne', 1], ['glacon', 2]]) ACH_REWARD_OVERRIDE[`wr_${src}_${wardrobeCount(src)}`] = k;
  for (const a of ACHIEVEMENTS) {
    const o = ACH_REWARD_OVERRIDE[a.id];
    a.reward = typeof o === 'object' ? o : ACH_REWARD_TIERS[Math.min(ACH_REWARD_TIERS.length - 1, o !== undefined ? o : a.tier)];
  }
  const achRewardText = (r) => [r.gold ? `${r.gold} Grêlons` : '', r.glacons ? `${r.glacons} glaçon${r.glacons > 1 ? 's' : ''}` : '',
    r.egg ? `${r.egg} œuf${r.egg > 1 ? 's' : ''} mystère` : '', r.petEgg ? `${r.petEgg} œuf${r.petEgg > 1 ? 's' : ''} de familier` : '',
    r.energy ? `${r.energy} énergie ⚡` : ''].filter(Boolean).join(' + ');

  return { COMBO, COMBOS, COMBO_IDS, comboOf, combosFor, TWISTS, TWIST_IDS, isTwist, pickTwist, MVP, QUESTS, questDef, DAILY, dailyDef, dailyMod, dailyRule, dailyWave, dailyBastionRules, parisDay, parisWeek, dayNum, dayOfNum, msToParisMidnight, msToParisMonday, seededRand, BASTION, bastionPrice, bastionRefund, bastionMetaCost, bastionMetaVal, bastionMetaText, bastionRunes, bastionCost, bastionCostText, bastionXp, SOLO_XP, bastionPlanZone, bastionPlanName, bastionPlanKeys, ACH_CATS, ACHIEVEMENTS, COLLECTION_SIZE, achRewardText, bastionBossCap, miniCostText, isTrophyCost, miniGrelons, WARDROBE, wardrobeItem, wardrobeSeason, wardrobeCount, wardrobeCos, miniRoomInfo, miniToolLvl, miniHarvestCap, miniWeapon, miniSkill, miniSkillPeak, miniWeaponUnlocked, miniArmory, miniUnlockText, miniStockOf, miniCanPay, PETS, petPower, petMaxHp, petStage, petName, petSprite, petFxText, MINI, miniStats, miniUpgradeCost, miniUpgradeIds, miniJackpotMul, miniDecor, RESOURCES, RES_IDS, TOWER_RES, HARVEST, upgradeResCost, canPay, costText, TOWER_SPECS, WALLS, passiveLines, summonEffects, SUMMON_EVERY, SUMMON_RESPAWN, SUMMON_SECOND_RANK, POST_ULT, SUMMONS, SUMMON_CAP, SUMMON_CAP_MAX, SUMMON_OVER_MUL, SUMMON_RANK_POWER, requiredRank, summonRanks, summonText, ultUnlocked, SKILL_MODS, bonusText, isConsumable, setSize, BUILDING_VARIANTS, MODES, DIFFICULTIES, equivalentWave, eraFor, HOUSE_RESPEC_REFUND, houseSpent, HOUSE_UPGRADES, HOUSE_SPECIALS, houseCost, houseOf, houseHp, houseHeal, houseSpecial, placeBuilding, SKILLS, SKILL_TREE, INITIATION, startedBranch, SKILL_MAX_RANK, skillsOfFamily, skillPoints, skillBonus, BUILDINGS, buildingPos, BALANCE, NET, WORLD, PALETTE, CLASSES, BASE_CLASSES, CLASS_IDS, specsOf, PROGRESSION, ATTRIBUTES, ATTR_IDS, emptyAttrs, computeStats, familyOf, SLOTS, SLOT_NAMES, RARITIES, rarMark, rollRarity, GLACONS, recycleValue, SETS, TEMPLATES, STAT_NAMES, canUse, itemStats, itemName, gearFor, setBonuses, itemLook, WEAPON_METAL, SET_SLOTS, SET_JEWELS, SHARDS, TRASH, GUIDE, FORGE, forgeCost, forgeShardsSpent, recycleShards, FUSION, BOSS_LOOT, STAT_WEIGHT, SLOT_BUDGET, AFFIXES, AFFIX_COUNT, JEWEL_AFFIX_COUNT, JEWEL_AFFIX_MUL, rollAffixes, affixValue, affixQuality, affixUseless, REENCHANT, reenchantCost, reenchantChoices, itemAffixes, lineMul, forgeLines, itemPower, setTemplates, rollBossItem, BOSS_PHASE, AI_OPTIONS, DEFAULT_AI, CONTROL, harvestPrio, sectorOf, AUTO_PLAN, sanitizePlan, planSlots, nextPlanSlot, dueAutoSlot, hhmm, CHAT, LOOK_OPTIONS, DEFAULT_LOOK, randomLook, sanitizeLook, MOBS, MOB_IDS, BOSS_WAVES, UPGRADES, ERAS, eraOfWave };
});
