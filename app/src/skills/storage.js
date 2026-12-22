
import pf from 'mineflayer-pathfinder';
import { checkAbort, Interrupted, setProgress } from '../control/runner.js';
import { faceForwardForToss, walkAwayFromDrops, worthPicking } from '../body/items.js';
import { inventoryDelta } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { findOrPlace } from './building.js';
import { countWhere, findItem, invCount, normalizeName, obj, skillHelpers, sleep, withTimeout } from './common.js';
import { gotoGoal, goNear } from './movement.js';

const { goals } = pf;




const CARRY = [
  [/_(pickaxe|axe|shovel|hoe|sword|helmet|chestplate|leggings|boots)$|_bed$|^(shield|bow|crossbow|flint_and_steel|bucket|water_bucket|lava_bucket|compass|clock|shears|fishing_rod)$/, Infinity],
  [/^(diamond|obsidian|ender_pearl|ender_eye|blaze_rod|blaze_powder)$/, Infinity],
  [/^torch$/, 64], [/^(cobblestone|cobbled_deepslate)$/, 64], [/^arrow$/, 64],
  [/_planks$/, 32], [/_log$/, 32], [/^dirt$/, 32], [/^(iron_ingot|gold_ingot|coal|charcoal|stick)$/, 32],
  [/^(crafting_table|furnace)$/, 1],
];


export function carryLimit(bot, name) {
  if (bot.registry.foodsByName?.[name] && !['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish'].includes(name)) return Infinity;
  for (const [re, n] of CARRY) if (re.test(name)) return n;
  return 0;
}


export function surplusItems(bot) {
  const have = {};
  for (const i of bot.inventory.items()) have[i.name] = (have[i.name] ?? 0) + i.count;
  const out = {};
  for (const [name, n] of Object.entries(have)) {
    const extra = n - carryLimit(bot, name);
    if (extra > 0) out[name] = extra;
  }
  return out;
}




const SHOW_MS = 600;


const chestSummary = (chest) => {
  const items = {};
  for (const i of chest.containerItems()) items[i.name] = (items[i.name] ?? 0) + i.count;
  return items;
};


async function nearbyChest(bot, skills, signal) {
  const hasChestItem = () => !!findItem(bot, (i) => i.name === 'chest');
  const seen = bot.findBlock({ matching: bot.registry.blocksByName.chest.id, maxDistance: 6 });
  if (!seen && !hasChestItem()) {
    const wood = countWhere(bot, (n) => n.endsWith('_planks'))
      + countWhere(bot, (n) => n.endsWith('_log')) * 4;
    if (wood < 8) {
      
      const freed = await dropCheapest(bot, 3);
      throw new Error(`附近 6 格內沒有箱子，也做不出新的（要 8 個木板，背包裡的木頭不夠）。${freed ? `已經丟掉 ${freed} 騰出空間，` : ''}現在去地面上砍 2 個原木（collect_block log）回來，再 store_items`);
    }
    const log = findItem(bot, (i) => i.name.endsWith('_log'));
    const planks = countWhere(bot, (n) => n.endsWith('_planks'));
    if (planks < 8 && log) await skills.craft_item.run({ item: log.name.replace(/_log$/, '_planks'), count: 8 - planks }, signal).catch(() => {});
    await skills.craft_item.run({ item: 'chest', count: 1 }, signal);
  }
  const { block } = await findOrPlace(bot, 'chest', 'chest', signal);
  if (!block || block.name !== 'chest') throw new Error('箱子放不下去（身邊沒有空位）');
  return block;
}


const CHEAP = ['rotten_flesh', 'poisonous_potato', 'spider_eye', 'wheat_seeds', 'beetroot_seeds', 'pumpkin_seeds', 'melon_seeds', 'gravel', 'granite', 'diorite', 'andesite', 'tuff', 'dirt', 'flint', 'bone', 'string', 'feather', 'leather', 'gunpowder', 'oak_button', 'white_banner'];

async function dropCheapest(bot, slots) {
  if (bot.inventory.emptySlotCount() >= slots) return '';
  const surplus = surplusItems(bot);
  const dropped = [];
  for (const name of CHEAP) {
    if (bot.inventory.emptySlotCount() >= slots) break;
    if (!surplus[name]) continue;
    await dropItems(bot, name, surplus[name], { walkAway: false }).catch(() => {});
    dropped.push(`${name}×${surplus[name]}`);
  }
  if (dropped.length) await walkAwayFromDrops(bot); 
  return dropped.join('、');
}


async function storeItems(bot, skills, items, signal) {
  
  
  await bot.armorManager?.equipAll().catch(() => {});
  let plan = {};
  const kept = [];
  if (items?.length) {
    for (const raw of items) {
      const name = normalizeName(raw);
      const n = invCount(bot, name);
      if (!n) continue;
      
      if (carryLimit(bot, name) === Infinity) { kept.push(name); continue; }
      plan[name] = n;
    }
    if (!Object.keys(plan).length) throw new Error(kept.length ? `${kept.join('、')} 是要隨身帶的東西（工具、盔甲、食物、通關材料），不放進箱子` : `背包裡沒有 ${items.join('、')}`);
  } else {
    plan = surplusItems(bot);
    if (!Object.keys(plan).length) return '背包裡都是要隨身帶的東西（工具、武器、盔甲、食物、火把、通關材料），沒有多的可以放。要騰空間可以指定 items，或 drop_items 丟掉不要的';
  }
  const emptyBefore = bot.inventory.emptySlotCount();
  const block = await nearbyChest(bot, skills, signal);
  if (bot.entity.position.offset(0, 1.62, 0).distanceTo(block.position.offset(0.5, 0.5, 0.5)) > 4.5) await goNear(bot, block.position, 3, signal, 8000);
  const chest = await withTimeout(bot.openContainer(block), 6000, '打不開箱子');
  const stored = [];
  let full = false;
  setProgress(bot, () => ({ done: stored.length, total: Object.keys(plan).length }));
  
  await sleep(SHOW_MS);
  try {
    for (const [name, count] of Object.entries(plan)) {
      checkAbort(signal);
      await sleep(SHOW_MS / 2);
      const type = bot.registry.itemsByName[name]?.id;
      if (type === undefined) continue;
      try {
        await chest.deposit(type, null, count);
        stored.push(`${name}×${count}`);
      } catch {
        full = true; 
        break;
      }
    }
    bot.memory?.setChest?.(block.position, chestSummary(chest));
    await sleep(SHOW_MS);
  } finally {
    chest.close();
  }
  bot.memory?.remember?.('world', 'chest', block.position);
  const p = block.position;
  if (!stored.length) throw new Error(`箱子 (${p.x}, ${p.y}, ${p.z}) 滿了，放不進去：再做一個箱子放旁邊（兩個並排會變大箱子）`);
  return `放進箱子 (${p.x}, ${p.y}, ${p.z})：${stored.join('、')}。背包空格 ${emptyBefore} → ${bot.inventory.emptySlotCount()}${full ? '。箱子滿了，還有東西沒放完' : ''}${kept.length ? `。${kept.join('、')} 要隨身帶，沒有放` : ''}`;
}


async function takeItems(bot, item, count, signal) {
  const name = normalizeName(item);
  const type = bot.registry.itemsByName[name]?.id;
  if (type === undefined) throw new Error(`沒有叫 ${name} 的物品`);
  const me = bot.entity.position;
  
  const known = bot.memory?.chestWith?.(name, me) ?? [];
  const targets = [...known.map((c) => new Vec3(c.x, c.y, c.z))];
  const seen = bot.findBlock({ matching: bot.registry.blocksByName.chest.id, maxDistance: 6 });
  if (seen) targets.push(seen.position);
  if (!targets.length) throw new Error(`不記得哪個箱子有 ${name}，身邊 6 格內也沒有箱子`);
  for (const pos of targets) {
    checkAbort(signal);
    const block = bot.blockAt(pos);
    if (!block || block.name !== 'chest') { bot.memory?.setChest?.(pos, null); continue; }
    if (me.distanceTo(pos) > 4) await goNear(bot, pos, 3, signal, 30_000).catch((e) => { if (e instanceof Interrupted) throw e; });
    const chest = await withTimeout(bot.openContainer(block), 6000, '打不開箱子');
    await sleep(SHOW_MS); 
    try {
      const inChest = chest.containerItems().filter((i) => i.name === name).reduce((n, i) => n + i.count, 0);
      const want = Math.min(count ?? inChest, inChest);
      if (want > 0) await chest.withdraw(type, null, want);
      bot.memory?.setChest?.(pos, chestSummary(chest));
      await sleep(SHOW_MS);
      if (want > 0) return `從箱子 (${pos.x}, ${pos.y}, ${pos.z}) 拿了 ${name}×${want}`;
    } finally {
      chest.close();
    }
  }
  throw new Error(`箱子裡沒有 ${name}`);
}


async function dropItems(bot, item, count, { walkAway = true } = {}) {
  const name = normalizeName(item);
  const have = invCount(bot, name);
  if (!have) throw new Error(`背包裡沒有 ${name}`);
  if (carryLimit(bot, name) === Infinity) throw new Error(`${name} 是重要的東西（工具、盔甲、食物、通關材料），不要丟。要騰空間就用 store_items 放進箱子`);
  const n = Math.min(count ?? have, have);
  bot.tossedAt = Date.now(); 
  bot.tossedNames ??= new Map();
  bot.tossedNames.set(name, Date.now());
  await faceForwardForToss(bot);
  await bot.toss(bot.registry.itemsByName[name].id, null, n);
  if (walkAway) await walkAwayFromDrops(bot);
  return `丟掉 ${name}×${n}。背包空格 ${bot.inventory.emptySlotCount()}`;
}




export async function collectDrops(bot, signal, radius, center = null) {
  let picked = 0;
  const skipped = new Set();
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    checkAbort(signal);
    const me = bot.entity.position;
    const c = center ?? me;
    const drop = Object.values(bot.entities)
      .filter((e) => e.name === 'item' && e.position && !skipped.has(e.id) && c.distanceTo(e.position) <= radius && worthPicking(bot, e))
      .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position))[0];
    if (!drop) break;
    const p = drop.position;
    try {
      await gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 0.5), signal, 5000);
      await sleep(300);
    } catch (e) {
      if (e instanceof Interrupted) throw e;
    }
    if (bot.entities[drop.id]) skipped.add(drop.id); 
    else picked += 1;
  }
  return { picked, unreachable: skipped.size };
}




export function storageSkills(bot, skills) {
  const { snapshot } = skillHelpers(bot);
  return {
    store_items: {
      timeoutMs: 90_000,
      description: '把背包裡的東西放進箱子騰出空間。不指定 items：自動把「不用隨身帶的」放進去（工具、武器、盔甲、食物、火把、鑽石、黑曜石、通關材料會留著，圓石、木頭等只留常用的量）。指定 items（例如 ["lapis_lazuli","bone"]）就把那幾種全部放進去。附近沒有箱子會自己做一個放下來（要 8 個木板）。背包快滿時用。',
      input_schema: obj({ items: { type: 'array', items: { type: 'string' }, description: '要放進箱子的物品（不填＝自動放多的）' } }, []),
      run: async ({ items } = {}, signal) => storeItems(bot, skills, items, signal),
    },

    take_items: {
      timeoutMs: 90_000,
      description: '從箱子拿東西出來（會去記得有這個東西的箱子拿）。count 不填就全部拿。',
      input_schema: obj({ item: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 2304 } }, ['item']),
      run: async ({ item, count }, signal) => takeItems(bot, item, count, signal),
    },

    drop_items: {
      description: '把背包裡沒用的東西丟在地上騰出空間（例如 bone、rotten_flesh、多的泥土）。重要的東西（工具、盔甲、食物、通關材料）不能丟，要用 store_items。count 不填就全部丟。',
      input_schema: obj({ item: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 2304 } }, ['item']),
      run: async ({ item, count }) => dropItems(bot, item, count),
    },

    pickup_items: {
      description: '撿起附近地上的掉落物。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const before = snapshot();
        
        const { picked, unreachable } = await collectDrops(bot, signal, 32);
        const miss = unreachable ? `另外有 ${unreachable} 堆走不到（可能在樹上或牆後），不用管它們` : '';
        
        const junk = Object.values(bot.entities).filter((e) => e.name === 'item' && e.position && bot.entity.position.distanceTo(e.position) <= 32 && !worthPicking(bot, e)).length;
        const skip = junk ? `${miss ? '；' : ''}附近還有 ${junk} 堆是沒用的東西，故意不撿，不用再 pickup_items` : '';
        if (!picked) return unreachable || junk ? `沒撿到東西。${miss}${skip}` : '附近 32 格內沒有掉落物，不用再 pickup_items';
        return `撿了 ${picked} 堆掉落物。背包變化：${inventoryDelta(before, snapshot())}。${miss}${skip}`;
      },
    },
  };
}
