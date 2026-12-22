


import { HOSTILE_MOBS } from '../world/perception.js';
import { findItem, normalizeName } from './common.js';
import { inventoryById, missingIngredients } from './crafting.js';
import { findPlayer } from './players.js';
import { pickFood } from './survival.js';
import { miningSkills } from './mining.js';
import { craftingSkills } from './crafting.js';
import { buildingSkills } from './building.js';
import { houseSkills } from './house.js';
import { movementSkills } from './movement.js';
import { fightingSkills } from './fighting.js';
import { survivalSkills } from './survival.js';
import { equipmentSkills } from './equipment.js';
import { storageSkills } from './storage.js';
import { playerSkills } from './players.js';
import { farmingSkills } from './farming.js';
import { netherSkills } from './nether.js';
import { generalSkills } from './general.js';

export { inventoryDelta } from '../world/perception.js';
export * from './common.js';
export * from './movement.js';
export * from './building.js';
export * from './house.js';
export * from './equipment.js';
export * from './crafting.js';
export * from './mining.js';
export * from './survival.js';
export * from './fighting.js';
export * from './players.js';
export * from './storage.js';
export * from './farming.js';
export * from './nether.js';
export * from './general.js';


const GROUPS = [
  miningSkills, craftingSkills, buildingSkills, houseSkills, movementSkills, fightingSkills, survivalSkills,
  equipmentSkills, storageSkills, playerSkills, farmingSkills, netherSkills, generalSkills,
];



export function createSkills(bot) {
  bot.companion ??= { follow: null };
  const skills = {};
  for (const group of GROUPS) {
    for (const [name, skill] of Object.entries(group(bot, skills))) {
      if (skills[name]) throw new Error(`技能名稱重複：${name}`);
      skills[name] = skill;
    }
  }
  return skills;
}



export function failsWithoutMoving(bot, name, input = {}) {
  
  const has = (n) => !!findItem(bot, (i) => i.name === normalizeName(n));
  switch (name) {
    case 'eat': {
      if (input.food) return !has(input.food) || !bot.registry.foodsByName?.[normalizeName(input.food)];
      return !pickFood(bot, true);
    }
    case 'equip': case 'place_block': case 'give_item': case 'smelt':
      return !!input.item && !has(input.item);
    case 'hunt_monsters':
      return !Object.values(bot.entities).some((e) => HOSTILE_MOBS.has(e.name) && e.name !== 'enderman' && e.position && bot.entity.position.distanceTo(e.position) <= 24);
    case 'place_torch':
      return !has('torch') && !has('coal') && !has('charcoal');
    case 'recover_items':
      return !bot.memory?.recoverableDeath();
    case 'follow_player': case 'come_to_player':
      return !findPlayer(bot, input.player);
    case 'craft_item': {
      const info = bot.registry.itemsByName[normalizeName(input.item ?? '')];
      if (!info) return true;
      const all = bot.recipesAll(info.id, null, true);
      if (!all.length) return true;
      const invById = inventoryById(bot);
      const idToName = (id) => bot.registry.items[id]?.name ?? id;
      return all.every((r) => missingIngredients(r, invById, idToName).length > 0);
    }
    default:
      return false;
  }
}
