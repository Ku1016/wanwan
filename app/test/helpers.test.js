import test from 'node:test';
import assert from 'node:assert/strict';
import minecraftData from 'minecraft-data';
import { resolveBlockNames, inventoryDelta, missingIngredients, normalizeName } from '../src/skills/index.js';
import { isInterestingBlock, isNight, formatInventory } from '../src/world/perception.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mc = minecraftData('1.21.4');
const blocks = Object.keys(mc.blocksByName);

test('normalizeName 處理大小寫、空白、minecraft: 前綴', () => {
  assert.equal(normalizeName(' Minecraft:Oak Log '), 'oak_log');
  assert.equal(normalizeName('iron-ore'), 'iron_ore');
});

test('resolveBlockNames 展開通用名稱', () => {
  const logs = resolveBlockNames(blocks, 'log');
  assert.ok(logs.includes('oak_log') && logs.includes('birch_log'));
  assert.ok(!logs.some((n) => n.startsWith('stripped_')));
  assert.deepEqual(resolveBlockNames(blocks, 'iron_ore'), ['iron_ore', 'deepslate_iron_ore']);
  assert.deepEqual(resolveBlockNames(blocks, 'cobblestone'), ['stone', 'cobblestone']);
  assert.deepEqual(resolveBlockNames(blocks, 'not_a_block'), []);
  
  assert.ok(resolveBlockNames(blocks, 'dirt').includes('grass_block'));
});

test('isInterestingBlock 只抓需要的方塊', () => {
  for (const n of ['oak_log', 'stone', 'deepslate_iron_ore', 'crafting_table', 'red_bed', 'red_sand']) assert.ok(isInterestingBlock(n), n);
  for (const n of ['air', 'grass_block', 'stone_bricks', 'oak_leaves']) assert.ok(!isInterestingBlock(n), n);
});

test('inventoryDelta 列出增減', () => {
  assert.equal(inventoryDelta({ oak_log: 2, stick: 1 }, { oak_log: 5 }), '+3 oak_log, -1 stick');
  assert.equal(inventoryDelta({ a: 1 }, { a: 1 }), '背包沒有變化');
});

test('missingIngredients 計算缺少的材料', () => {
  const recipe = { delta: [{ id: 1, count: -3 }, { id: 2, count: -2 }, { id: 3, count: 1 }] };
  const names = { 1: 'cobblestone', 2: 'stick' };
  assert.deepEqual(missingIngredients(recipe, { 1: 1, 2: 5 }, (id) => names[id]), ['cobblestone 缺 2']);
  assert.deepEqual(missingIngredients(recipe, { 1: 3, 2: 2 }, (id) => names[id]), []);
});

test('isNight 與 formatInventory', () => {
  assert.equal(isNight(1000), false);
  assert.equal(isNight(13000), true);
  assert.equal(isNight(23500), false);
  assert.equal(formatInventory([]), '（空）');
  assert.equal(formatInventory([{ name: 'dirt', count: 3 }, { name: 'oak_log', count: 5 }, { name: 'dirt', count: 4 }]), 'dirt×7, oak_log×5');
});

test('smeltResult 只接受可以熔煉的東西', async () => {
  const { smeltResult } = await import('../src/skills/index.js');
  assert.equal(smeltResult('raw_iron'), 'iron_ingot');
  assert.equal(smeltResult('beef'), 'cooked_beef');
  assert.equal(smeltResult('acacia_log'), 'charcoal');
  assert.equal(smeltResult('coal'), null);
  assert.equal(smeltResult('coal_ore'), null);
});

test('patchRegistry 修正鐵礦等方塊的挖掘時間', async () => {
  const { patchRegistry, toolTypeFor } = await import('../src/world/registry-fix.js');
  const registry = minecraftData('1.21.4');
  const Block = (await import('prismarine-block')).default(registry);
  const ore = Block.fromStateId(registry.blocksByName.iron_ore.defaultState, 0);
  const pick = registry.itemsByName.stone_pickaxe.id;
  patchRegistry({ registry });
  assert.ok(ore.digTime(pick, false, false, false, [], []) < 1500, '石鎬挖鐵礦應該約 1.1 秒');
  assert.equal(toolTypeFor('incorrect_for_wooden_tool'), 'pickaxe');
  assert.equal(toolTypeFor('mineable/axe'), 'axe');
});

test('wallTouch：身體橫跨兩格時，旁邊那格的牆也算貼著（比 1.21.4 新的伺服器會把貼牆當成卡進牆裡拉回）', async () => {
  const { wallTouch } = await import('../src/world/registry-fix.js');
  const full = { boundingBox: 'block', shapes: [[0, 0, 0, 1, 1, 1]] };
  const air = { boundingBox: 'empty', shapes: [] };
  
  const world = (x, y, z) => (x === 4 && y === 77 && z === 3 ? full : air);
  assert.deepEqual(wallTouch({ x: 5.3, y: 77, z: 4.06 }, world), { x: 1, y: 0, z: 0 });
  assert.deepEqual(wallTouch({ x: 5.3001, y: 77, z: 4.06 }, world), { x: 0, y: 0, z: 0 }, '已經退開就不用再退');
  assert.deepEqual(wallTouch({ x: 5.3, y: 77, z: 4.31 }, world), { x: 0, y: 0, z: 0 }, '已經離開那格就沒貼著');
  
  const slab = { boundingBox: 'block', shapes: [[0, 0.5, 0, 1, 1, 1]] };
  assert.equal(wallTouch({ x: 0.5, y: 77.7, z: 0.5 }, (x, y, z) => (x === 0 && y === 79 && z === 0 ? slab : air)).y, -1);
});

test('nextUpgrade：有鑽石先做鑽石盔甲，不拿鑽石做鏟子', async () => {
  const { nextUpgrade } = await import('../src/skills/index.js');
  const fakeBot = (items, worn = {}) => {
    const slots = [];
    for (const [slot, name] of Object.entries(worn)) slots[slot] = { name, count: 1 };
    return { inventory: { items: () => items.map(([name, count]) => ({ name, count })), slots } };
  };
  const rich = [['diamond_pickaxe', 1], ['diamond_sword', 1], ['iron_shovel', 1], ['iron_axe', 1], ['shield', 1], ['diamond', 24], ['iron_ingot', 30], ['stick', 8], ['oak_planks', 16]];
  assert.equal(nextUpgrade(fakeBot(rich)), 'diamond_chestplate');
  
  assert.equal(nextUpgrade(fakeBot(rich, { 6: 'diamond_chestplate' })), 'diamond_leggings');
  
  const full = { 5: 'diamond_helmet', 6: 'diamond_chestplate', 7: 'diamond_leggings', 8: 'diamond_boots' };
  assert.equal(nextUpgrade(fakeBot(rich, full)), null);
});

test('箱子：哪些東西隨身帶、哪些是多的可以放進箱子；重要的東西不能丟', async () => {
  const { surplusItems, carryLimit, createSkills } = await import('../src/skills/index.js');
  const items = [['diamond_pickaxe', 1], ['diamond', 22], ['lapis_lazuli', 64], ['lapis_lazuli', 33], ['bone', 46], ['cobblestone', 100],
    ['bread', 5], ['torch', 20], ['white_banner', 1], ['iron_ingot', 40]];
  const bot = { registry: mc, inventory: { items: () => items.map(([name, count]) => ({ name, count, type: mc.itemsByName[name].id })) } };
  assert.equal(carryLimit(bot, 'bread'), Infinity);
  assert.equal(carryLimit(bot, 'lapis_lazuli'), 0);
  assert.deepEqual(surplusItems(bot), { lapis_lazuli: 97, bone: 46, cobblestone: 36, white_banner: 1, iron_ingot: 8 });
  const skills = createSkills({ ...bot, inventory: { ...bot.inventory, emptySlotCount: () => 0, slots: [] }, on() {}, once() {}, toss: async () => {}, entity: { yaw: 0 }, look: async () => {}, setControlState() {} });
  await assert.rejects(skills.drop_items.run({ item: 'diamond' }), /重要的東西/);
  await assert.rejects(skills.store_items.run({ items: ['diamond_pickaxe', 'bread'] }), /要隨身帶/);
  assert.match(await skills.drop_items.run({ item: 'bone', count: 10 }), /丟掉 bone×10/);
});

test('FR-21：鏡頭帳號、測試機器人不算真人玩家', async () => {
  const { isBotName, CAMERA_NAME } = await import('../src/util.js');
  assert.equal(isBotName(CAMERA_NAME), true);
  assert.equal(isBotName('TingWan'), true);
  assert.equal(isBotName('NightTester'), true);
  assert.equal(isBotName('PlayerExample'), false);
});

test('FR-03：房子的設計照固定的審美挑材料，只有泥土就不蓋', async () => {
  const { designHouse, houseLayout } = await import('../src/skills/index.js');
  const botWith = (items) => ({ inventory: { items: () => Object.entries(items).map(([name, count]) => ({ name, count })) } });
  
  const { cells, a } = houseLayout('small');
  assert.equal(cells.filter((c) => c.part === 'pillar').length, 4 * 3);
  assert.ok(!cells.some((c) => c.dx === 0 && c.dz === a && c.dy >= 0 && c.dy < 2));
  
  const d = designHouse(botWith({ spruce_log: 40, cobblestone: 100 }), 'small');
  assert.deepEqual(d.missing, []);
  assert.equal(d.parts.wall, 'spruce_planks');
  assert.equal(d.parts.pillar, 'spruce_log');
  assert.equal(d.parts.roof, 'cobblestone');
  assert.equal(d.parts.floor, 'cobblestone');
  
  const two = designHouse(botWith({ oak_log: 30, dark_oak_log: 20, cobblestone: 30 }), 'small');
  assert.notEqual(two.parts.roof, two.parts.wall);
  
  const dirt = designHouse(botWith({ dirt: 300 }), 'small');
  assert.ok(dirt.missing.length > 0);
});

test('FR-04：只有生氣（尖叫）的末影人才觸發墊高反擊', async () => {
  const { angryEnderman } = await import('../src/skills/index.js');
  const { Vec3 } = await import('vec3');
  const ender = (id, x, angry) => ({ id, name: 'enderman', position: new Vec3(x, 64, 0), metadata: Object.assign([], { 17: angry }) });
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: { 1: ender(1, 5, false), 2: ender(2, 10, true), 3: ender(3, 40, true) } };
  assert.equal(angryEnderman(bot)?.id, 2); 
  bot.entities[2].metadata[17] = false;
  assert.equal(angryEnderman(bot), null);
});
