
import { countItems } from '../world/perception.js';
import { sleep, withTimeout } from '../util.js';

export { sleep, withTimeout }; 
import { Vec3 } from 'vec3';




export function normalizeName(name) {
  return String(name).trim().toLowerCase().replace(/^minecraft:/, '').replace(/[\s-]+/g, '_');
}


function similarNames(all, n, limit = 6) {
  const hits = all.filter((x) => x.includes(n) || n.includes(x));
  return hits.slice(0, limit);
}


export function resolveBlockNames(allBlockNames, raw) {
  const n = normalizeName(raw);
  if (['log', 'logs', 'wood', 'tree'].includes(n)) {
    return allBlockNames.filter((b) => b.endsWith('_log') && !b.startsWith('stripped_'));
  }
  if (n === 'cobblestone') return ['stone', 'cobblestone']; 
  
  if (n === 'dirt') return ['dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium'].filter((b) => allBlockNames.includes(b));
  if (allBlockNames.includes(n)) {
    const names = [n];
    if (n.endsWith('_ore') && allBlockNames.includes(`deepslate_${n}`)) names.push(`deepslate_${n}`);
    return names;
  }
  return allBlockNames.filter((b) => b.endsWith(`_${n}`));
}




export function invCount(bot, name) {
  return countWhere(bot, (n) => n === name);
}


export function countWhere(bot, match) {
  return bot.inventory.items().filter((i) => match(i.name)).reduce((s, i) => s + i.count, 0);
}


export function findItem(bot, predicate) {
  return bot.inventory.items().find(predicate) ?? null;
}


export const hasWeapon = (bot) => bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));




export const isSolid = (block) => block && block.boundingBox === 'block';

export const isEmpty = (block) => block && block.boundingBox === 'empty';


export const FACES = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];


export function underCover(bot, pos) {
  for (let dy = 1; dy <= 12; dy++) {
    const b = bot.blockAt(pos.floored().offset(0, dy, 0));
    if (b && b.boundingBox === 'block' && !/leaves|_log/.test(b.name)) return true;
  }
  return false;
}




const BUILD_BLOCKS = ['dirt', 'cobblestone', 'cobbled_deepslate', 'stone', 'netherrack', 'andesite', 'diorite', 'granite', 'tuff', '_planks'];

const isBuildingBlock = (name) => BUILD_BLOCKS.some((b) => (b.startsWith('_') ? name.endsWith(b) : name === b));


export const buildingBlockCount = (bot) => countWhere(bot, isBuildingBlock);

export const anyBuildingBlock = (bot) => (bot.heldItem && isBuildingBlock(bot.heldItem.name) ? bot.heldItem.name
  : bot.inventory.items().find((i) => isBuildingBlock(i.name))?.name ?? null);




export const obj = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
});


export function skillHelpers(bot) {
  const allBlockNames = () => Object.keys(bot.registry.blocksByName);
  const allItemNames = () => Object.keys(bot.registry.itemsByName);
  
  const snapshot = () => countItems(bot.inventory.items());
  const hasPickaxe = () => bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'));
  
  const itemByName = (raw) => {
    const n = normalizeName(raw);
    const item = bot.registry.itemsByName[n];
    if (!item) {
      const sim = similarNames(allItemNames(), n);
      throw new Error(`沒有叫「${n}」的物品${sim.length ? `，你是不是指：${sim.join(', ')}` : '。請用 Minecraft 英文 ID，例如 oak_planks、stick、stone_pickaxe'}`);
    }
    return item;
  };
  return { allBlockNames, allItemNames, snapshot, hasPickaxe, itemByName };
}
