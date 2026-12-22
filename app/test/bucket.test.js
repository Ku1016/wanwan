import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { fillBucket, pourBucket, buildingSkills } from '../src/skills/building.js';

const registry = minecraftData('1.21.4');


function fakeBot({ items = [], blocks = {}, sources = [], hit = null, onUse = () => {}, dimension = 'minecraft:overworld' } = {}) {
  const inv = items.map((name) => ({ name, count: 1 }));
  const bot = {
    registry,
    game: { dimension },
    entity: { position: new Vec3(0.5, 64, 0.5), eyeHeight: 1.62 },
    inventory: { items: () => inv },
    heldItem: null,
    used: 0,
    findBlocks: () => sources,
    blockAt: (p) => {
      const name = blocks[`${p.x},${p.y},${p.z}`] ?? 'air';
      return { name, position: p, boundingBox: ['air', 'water', 'lava'].includes(name) ? 'empty' : 'block' };
    },
    world: { raycast: () => hit },
    equip: async (item) => { bot.heldItem = item; },
    lookAt: async () => {},
    activateItem: () => { bot.used += 1; onUse(inv); },
  };
  return bot;
}

const swap = (from, to) => (inv) => { const i = inv.findIndex((x) => x.name === from); if (i >= 0) inv[i] = { name: to, count: 1 }; };

test('FR-03：fill_bucket 找到水源就對準舀起來，背包多一個 water_bucket', async () => {
  const src = new Vec3(2, 63, 0);
  const bot = fakeBot({ items: ['bucket'], blocks: { '2,63,0': 'water' }, sources: [src], hit: null, onUse: swap('bucket', 'water_bucket') });
  const text = await fillBucket(bot, 'water');
  assert.match(text, /舀了一桶水/);
  assert.equal(bot.used, 1);
  assert.ok(bot.inventory.items().some((i) => i.name === 'water_bucket'));
});

test('FR-03：fill_bucket 失敗會說具體原因（沒空桶、地獄、附近沒有源頭、對不準）', async () => {
  await assert.rejects(fillBucket(fakeBot(), 'water'), /3 個鐵錠/);
  await assert.rejects(fillBucket(fakeBot({ items: ['bucket'], dimension: 'minecraft:the_nether' }), 'water'), /地獄沒有水/);
  await assert.rejects(fillBucket(fakeBot({ items: ['bucket'] }), 'water'), /找不到水的源頭[\s\S]*explore/);
  const blocked = fakeBot({ items: ['bucket'], sources: [new Vec3(2, 63, 0)], hit: { position: new Vec3(1, 64, 0), boundingBox: 'block' } });
  await assert.rejects(fillBucket(blocked, 'water'), /舀不起來/);
  assert.equal(blocked.used, 0, '被擋住就不亂用');
});

test('FR-03：pour_bucket 對準下面那格的上表面倒水，倒完變回空水桶', async () => {
  const bot = fakeBot({
    items: ['water_bucket'], blocks: { '2,63,0': 'stone' },
    hit: { position: new Vec3(2, 63, 0), face: 1, boundingBox: 'block' }, 
    onUse: swap('water_bucket', 'bucket'),
  });
  const text = await pourBucket(bot, { x: 2, y: 64, z: 0 });
  assert.match(text, /倒在 \(2, 64, 0\)/);
  assert.ok(bot.inventory.items().some((i) => i.name === 'bucket'));
});

test('FR-03：pour_bucket 失敗會說具體原因；place_block 拿水桶會改提示用水桶技能', async () => {
  await assert.rejects(pourBucket(fakeBot(), { x: 2, y: 64, z: 0 }), /fill_bucket/);
  await assert.rejects(pourBucket(fakeBot({ items: ['water_bucket'], blocks: { '2,64,0': 'stone' } }), { x: 2, y: 64, z: 0 }), /實心的 stone/);
  await assert.rejects(pourBucket(fakeBot({ items: ['water_bucket'] }), { x: 0, y: 64, z: 0 }), /自己就站在/);
  await assert.rejects(pourBucket(fakeBot({ items: ['water_bucket'], dimension: 'minecraft:the_nether' }), { x: 2, y: 64, z: 0 }), /蒸發/);
  const { place_block } = buildingSkills(fakeBot({ items: ['water_bucket'] }));
  await assert.rejects(place_block.run({ item: 'water_bucket' }), /fill_bucket[\s\S]*pour_bucket/);
});

test('FR-03：認得出水源——遊戲給的 level 是字串 "0"（不是數字），流動的水（"1"～）不算', async () => {
  const Block = (await import('prismarine-block')).default(registry);
  const water = registry.blocksByName.water;
  const blocks = [Block.fromStateId(water.minStateId + 3, 0), Block.fromStateId(water.minStateId, 0)]; 
  blocks[0].position = new Vec3(3, 63, 0);
  blocks[1].position = new Vec3(2, 63, 0);
  assert.equal(blocks[1].getProperties().level, '0', '先確認遊戲真的給字串');
  const bot = fakeBot({ items: ['bucket'], blocks: { '2,63,0': 'water', '3,63,0': 'water' }, onUse: swap('bucket', 'water_bucket') });
  bot.findBlocks = ({ matching }) => blocks.filter(matching).map((b) => b.position); 
  assert.match(await fillBucket(bot, 'water'), /在 \(2, 63, 0\) 舀了一桶水/);
});
