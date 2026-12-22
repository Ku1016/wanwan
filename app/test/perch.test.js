import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec3 } from 'vec3';
import { perchedInDanger } from '../src/world/perception.js';

const mockBot = (y, mobs) => ({
  entity: { position: new Vec3(0.5, y, 0.5) },
  entities: Object.fromEntries(mobs.map((m, i) => [i, { name: m.name, position: new Vec3(m.x, 64, 0), isValid: true }])),
});

test('站在柱子上、下面有殭屍：不能下去', () => {
  const bot = mockBot(67, [{ name: 'zombie', x: 2 }]);
  bot.perch = { y: 67 };
  assert.equal(perchedInDanger(bot), true);
});

test('人已經下來了：解除', () => {
  const bot = mockBot(64, [{ name: 'zombie', x: 2 }]);
  bot.perch = { y: 67 };
  assert.equal(perchedInDanger(bot), false);
  assert.equal(bot.perch, null);
});

test('怪走光超過 8 秒：解除；末影人不算', () => {
  const bot = mockBot(67, [{ name: 'enderman', x: 3 }, { name: 'zombie', x: 30 }]);
  bot.perch = { y: 67 };
  assert.equal(perchedInDanger(bot), true); 
  bot.perch.clearSince = Date.now() - 9000;
  assert.equal(perchedInDanger(bot), false);
});
