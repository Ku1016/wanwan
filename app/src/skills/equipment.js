
import { Interrupted } from '../control/runner.js';
import { hasShield } from '../body/combat.js';
import { countWhere, findItem, invCount, normalizeName, obj } from './common.js';




const WEAPON_RANK = [
  'netherite_sword', 'diamond_sword', 'netherite_axe', 'diamond_axe', 'iron_sword', 'iron_axe',
  'stone_sword', 'stone_axe', 'golden_sword', 'wooden_sword', 'golden_axe', 'wooden_axe',
];


export async function equipBestWeapon(bot) {
  for (const name of WEAPON_RANK) {
    const item = findItem(bot, (i) => i.name === name);
    if (item) {
      if (bot.heldItem?.name !== name) await bot.equip(item, 'hand');
      return name;
    }
  }
  return null;
}



export function enableAutoWeapon(bot) {
  if (bot.autoWeapon) return;
  bot.autoWeapon = true;
  const attack = bot.attack.bind(bot);
  bot.attack = (target, ...rest) => {
    const isMob = target && target.type !== 'object' && target.name !== 'item' && target.name !== 'item_frame';
    const best = isMob && WEAPON_RANK.map((n) => findItem(bot, (i) => i.name === n)).find(Boolean);
    if (!best || bot.heldItem?.name === best.name) return attack(target, ...rest);
    if (best.slot >= 36 && best.slot <= 44) {
      bot.setQuickBarSlot(best.slot - 36);
      return attack(target, ...rest);
    }
    bot.equip(best, 'hand').catch(() => {}).then(() => attack(target, ...rest));
  };
}



const TIERS = ['wooden', 'stone', 'iron', 'diamond'];

const ARMOR = [['chestplate', 8], ['leggings', 7], ['helmet', 5], ['boots', 4]];

export const ARMOR_SLOTS = { helmet: 5, chestplate: 6, leggings: 7, boots: 8 };


const bestTier = (bot, type) => Math.max(-1, ...bot.inventory.items()
  .filter((i) => i.name.endsWith(`_${type}`)).map((i) => TIERS.indexOf(i.name.split('_')[0])));


function wearing(bot, piece) {
  return bot.inventory.slots[ARMOR_SLOTS[piece]]?.name ?? null;
}


const HEAD_COST = { pickaxe: 3, axe: 3, shovel: 1, sword: 2 };
const STICK_COST = { pickaxe: 2, axe: 2, shovel: 2, sword: 1 };



export function materials(bot) {
  const m = { wood: 0, stone: 0, iron: 0, diamond: 0, stick: 0 };
  for (const i of bot.inventory.items()) {
    if (i.name.endsWith('_planks')) m.wood += i.count;
    else if (i.name.endsWith('_log')) m.wood += i.count * 4;
    else if (['cobblestone', 'cobbled_deepslate', 'blackstone'].includes(i.name)) m.stone += i.count;
    else if (i.name === 'iron_ingot') m.iron += i.count;
    else if (i.name === 'diamond') m.diamond += i.count;
    else if (i.name === 'stick') m.stick += i.count;
  }
  return m;
}

const TIER_MATERIAL = { wooden: 'wood', stone: 'stone', iron: 'iron', diamond: 'diamond' };


export function affordable(m, tier, type) {
  const mat = TIER_MATERIAL[tier];
  const sticksShort = Math.max(0, STICK_COST[type] - m.stick);
  const woodForSticks = Math.ceil(sticksShort / 4) * 2; 
  const woodNeeded = (mat === 'wood' ? HEAD_COST[type] : 0) + woodForSticks;
  return m[mat] >= (mat === 'wood' ? 0 : HEAD_COST[type]) && m.wood >= woodNeeded;
}



export function nextUpgrade(bot) {
  const m = materials(bot);
  
  const hasShieldNow = invCount(bot, 'shield') || hasShield(bot);
  if (!hasShieldNow && bestTier(bot, 'pickaxe') >= 2 && m.iron >= 1 && m.wood >= 6) return 'shield';
  
  const tool = (type, maxTier) => {
    const owned = bestTier(bot, type);
    for (let t = Math.min(TIERS.length - 1, maxTier); t > owned; t--) {
      
      if (TIERS[t] === 'iron' && type !== 'pickaxe' && bestTier(bot, 'pickaxe') < 2) continue;
      if (affordable(m, TIERS[t], type)) return `${TIERS[t]}_${type}`;
    }
    return null;
  };
  
  for (const type of ['pickaxe', 'sword']) {
    const t = tool(type, TIERS.length - 1);
    if (t) return t;
  }
  if (bestTier(bot, 'pickaxe') >= 2) {
    
    for (const [piece, cost] of ARMOR) {
      const worn = wearing(bot, piece) ?? '';
      const hasDiamond = worn.startsWith('diamond') || bot.inventory.items().some((i) => i.name === `diamond_${piece}`);
      if (!hasDiamond && m.diamond >= cost) return `diamond_${piece}`;
    }
    for (const [piece, cost] of ARMOR) {
      const worn = wearing(bot, piece) ?? '';
      const has = bot.inventory.items().some((i) => i.name === `iron_${piece}` || i.name === `diamond_${piece}`);
      if (!has && !worn.startsWith('iron') && !worn.startsWith('diamond') && m.iron >= cost) return `iron_${piece}`;
    }
  }
  
  for (const type of ['axe', 'shovel']) {
    const t = tool(type, TIERS.indexOf('iron'));
    if (t) return t;
  }
  return null;
}


export async function upgradeEquipment(bot, skills, signal) {
  const target = nextUpgrade(bot);
  const planks = countWhere(bot, (n) => n.endsWith('_planks'));
  if (invCount(bot, 'stick') < 2 || (target === 'shield' && planks < 6)) {
    if (planks < (target === 'shield' ? 8 : 2)) {
      const log = findItem(bot, (i) => i.name.endsWith('_log'));
      if (log) await skills.craft_item.run({ item: log.name.replace(/_log$/, '_planks'), count: 4 }, signal).catch(() => {});
    }
    await skills.craft_item.run({ item: 'stick', count: 4 }, signal).catch(() => {});
  }
  const name = nextUpgrade(bot);
  if (!name) return null;
  await skills.craft_item.run({ item: name, count: 1 }, signal);
  if (name === 'shield') await bot.equip(findItem(bot, (i) => i.name === 'shield'), 'off-hand').catch(() => {});
  else if (/_(helmet|chestplate|leggings|boots)$/.test(name)) await bot.armorManager?.equipAll().catch(() => {});
  return name;
}




export function usesLeft(bot, item) {
  const max = bot.registry.items[item.type]?.maxDurability ?? 0;
  return max ? max - (item.durabilityUsed ?? 0) : Infinity;
}

const PICK_TIER = ['wooden_pickaxe', 'golden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];


export function bestPickaxe(bot, minUses = 0) {
  return bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe') && usesLeft(bot, i) >= minUses)
    .sort((a, b) => PICK_TIER.indexOf(b.name) - PICK_TIER.indexOf(a.name))[0] ?? null;
}


export function hasSparePickaxe(bot) {
  const picks = countWhere(bot, (n) => n.endsWith('_pickaxe'));
  if (picks >= 2) return true;
  const m = materials(bot);
  const woodNeeded = (invCount(bot, 'crafting_table') ? 0 : 4) + (m.stick >= 2 ? 0 : 2);
  return m.stone >= 3 && m.wood >= woodNeeded;
}



export async function makeStonePickaxe(bot, skills, signal) {
  
  const tryCraft = (item, count) => skills.craft_item.run({ item, count }, signal).then(() => true, (e) => { if (e instanceof Interrupted) throw e; return false; });
  const planks = () => countWhere(bot, (n) => n.endsWith('_planks'));
  const needPlanks = (invCount(bot, 'stick') >= 2 ? 0 : 2) + (invCount(bot, 'crafting_table') || bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 6 }) ? 0 : 4);
  while (planks() < needPlanks) {
    const log = findItem(bot, (i) => i.name.endsWith('_log'));
    if (!log || !(await tryCraft(log.name.replace(/_log$/, '_planks'), 4))) break;
  }
  if (invCount(bot, 'stick') < 2) await tryCraft('stick', 4);
  if (invCount(bot, 'iron_ingot') >= 3 && await tryCraft('iron_pickaxe', 1)) return true;
  return tryCraft('stone_pickaxe', 1);
}




export function equipmentSkills(bot) {
  return {
    equip: {
      description: '裝備物品：工具／武器拿在手上，盔甲穿到對應位置，盾牌放副手。',
      input_schema: obj({ item: { type: 'string' } }),
      run: async ({ item }) => {
        const n = normalizeName(item);
        const it = findItem(bot, (i) => i.name === n);
        if (!it) throw new Error(`背包裡沒有 ${n}`);
        let dest = 'hand';
        if (n.endsWith('_helmet') || n === 'turtle_helmet') dest = 'head';
        else if (n.endsWith('_chestplate') || n === 'elytra') dest = 'torso';
        else if (n.endsWith('_leggings')) dest = 'legs';
        else if (n.endsWith('_boots')) dest = 'feet';
        else if (n === 'shield') dest = 'off-hand';
        await bot.equip(it, dest);
        return `已裝備 ${n} 到 ${dest}`;
      },
    },
  };
}
