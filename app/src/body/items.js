
export const JUNK = new Set(['granite', 'diorite', 'andesite', 'tuff', 'calcite', 'gravel', 'wheat_seeds', 'beetroot_seeds', 'pumpkin_seeds', 'melon_seeds',
  'poisonous_potato', 'pointed_dripstone', 'dripstone_block', 'glow_ink_sac', 'ink_sac', 'feather', 'egg', 'bone_meal', 'kelp', 'seagrass', 'dead_bush', 'fern', 'short_grass', 'tall_grass',
  'raw_copper', 'copper_ingot', 'dandelion', 'poppy', 'acacia_sapling', 'oak_sapling', 'birch_sapling', 'spruce_sapling']);


export function worthPicking(bot, entity) {
  let name = null;
  try { name = entity.getDroppedItem?.()?.name ?? null; } catch {}
  if (name && JUNK.has(name)) return false;
  
  const tossed = bot.tossedNames?.get(name);
  if (name && tossed && Date.now() - tossed < 60_000) return false;
  if (!name && Date.now() - (bot.tossedAt ?? 0) < 5_000 && entity.position.distanceTo(bot.entity.position) < 4) return false; 
  return true;
}


const KEEP = { cobblestone: 64, cobbled_deepslate: 32, dirt: 32, netherrack: 32, rotten_flesh: 8, sand: 16, stone: 16, gravel: 0 };
const TIERS = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite'];
const TOOL_TYPES = ['pickaxe', 'axe', 'shovel', 'sword', 'hoe'];


function obsoleteTools(bot) {
  const out = [];
  for (const type of TOOL_TYPES) {
    const tools = bot.inventory.items().filter((i) => i.name.endsWith(`_${type}`))
      .sort((a, b) => TIERS.indexOf(b.name.split('_')[0]) - TIERS.indexOf(a.name.split('_')[0]));
    const keep = type === 'pickaxe' ? 2 : type === 'hoe' ? 0 : 1;
    out.push(...tools.slice(keep));
  }
  return out;
}



export async function faceForwardForToss(bot) {
  await bot.look(bot.entity.yaw, 0, true).catch(() => {});
}

export async function walkAwayFromDrops(bot) {
  await bot.look(bot.entity.yaw + Math.PI, 0, true).catch(() => {});
  bot.setControlState('sprint', true);
  bot.setControlState('forward', true);
  await new Promise((r) => setTimeout(r, 1000));
  bot.setControlState('forward', false);
  bot.setControlState('sprint', false);
}


export async function makeRoom(bot, need = 2) {
  if (bot.inventory.emptySlotCount() >= need) return 0;
  bot.tossedAt = Date.now(); 
  bot.tossedNames ??= new Map();
  const toss = bot.tossStack.bind(bot);
  
  const tossOne = (item) => { bot.tossedNames.set(item.name, Date.now()); return toss(item).catch(() => {}); };
  let tossed = 0;
  const enough = () => bot.inventory.emptySlotCount() >= need;
  await faceForwardForToss(bot);
  for (const item of bot.inventory.items()) {
    if (JUNK.has(item.name)) { await tossOne(item); tossed += 1; }
  }
  if (!enough()) {
    const have = {};
    for (const item of bot.inventory.items()) have[item.name] = (have[item.name] ?? 0) + item.count;
    for (const item of bot.inventory.items()) {
      const keep = KEEP[item.name];
      if (keep === undefined || have[item.name] <= keep) continue;
      const extra = Math.min(item.count, have[item.name] - keep);
      bot.tossedNames.set(item.name, Date.now());
      await bot.toss(item.type, null, extra).catch(() => {});
      have[item.name] -= extra;
      tossed += 1;
    }
  }
  if (!enough()) for (const item of obsoleteTools(bot)) { await tossOne(item); tossed += 1; if (enough()) break; }
  if (tossed) await walkAwayFromDrops(bot);
  return tossed;
}
