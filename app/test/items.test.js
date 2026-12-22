import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec3 } from 'vec3';
import { worthPicking } from '../src/body/items.js';

const drop = (name, pos = new Vec3(3, 64, 0)) => ({ position: pos, getDroppedItem: () => ({ name }) });

test('垃圾不撿、有用的東西撿；剛丟完東西 30 秒內附近的掉落物先別撿（不然會丟了又撿）', () => {
  const bot = { entity: { position: new Vec3(0, 64, 0) } };
  assert.equal(worthPicking(bot, drop('granite')), false);
  assert.equal(worthPicking(bot, drop('raw_copper')), false);
  assert.equal(worthPicking(bot, drop('diamond')), true);
  bot.tossedAt = Date.now();
  bot.tossedNames = new Map([['cobblestone', Date.now()]]);
  assert.equal(worthPicking(bot, drop('cobblestone')), false, '剛丟出去的圓石不撿回來');
  assert.equal(worthPicking(bot, drop('chicken')), true, '剛整理完背包，打到的雞肉還是要撿');
});
