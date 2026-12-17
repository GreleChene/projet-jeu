'use strict';
// IA : postures de récolte avec une ressource prioritaire (baies, bois, pierre)
const test = require('node:test');
const assert = require('node:assert');
const GD = require('../shared/constants');
const { makeGame } = require('../tools/sim/lib');

test('posture de récolte : la ressource choisie passe avant les autres', () => {
  assert.strictEqual(GD.harvestPrio('harvest'), 'auto');
  assert.strictEqual(GD.harvestPrio('harvest_baies'), 'baies');
  assert.strictEqual(GD.harvestPrio('balanced'), null);
  for (const k of GD.RES_IDS) assert.ok(GD.AI_OPTIONS.stance[`harvest_${k}`], `posture ${k}`);
  for (const prio of GD.RES_IDS) {
    const g = makeGame();
    const h = g.addBot({ cls: 'chevalier', level: 10 });
    g.startRun(1); g.phase = 'wave'; g.run.begun = true; g.mobs = [];
    h.ai = { ...h.ai, stance: `harvest_${prio}` };
    // un point de chaque ressource ; celui de la ressource prioritaire est le plus loin
    g.run.nodes = GD.RES_IDS.map((res, i) => ({ id: i, res, amt: 100, x: h.x + (res === prio ? 600 : 80 + i * 10), y: h.y }));
    h.hvT = 0; h.hvNode = -1;
    g.harvestMove(h, 0.05, 1);
    assert.strictEqual(g.run.nodes[h.hvNode].res, prio);
  }
});
