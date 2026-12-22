


import pf from 'mineflayer-pathfinder';
import { HOSTILE_MOBS, isDark, isEnclosed, isNight, isUnderground, nearestHostile, nearbyEntities, perchedInDanger } from '../world/perception.js';
import { autoTorch, buildingBlockCount, canCook, fightCrowd, gotoGoal, humanPlayers, makeStonePickaxe, nextUpgrade, takeFromFurnace, upgradeEquipment, usesLeft } from '../skills/index.js';
import { tunnelTo } from '../body/mining.js';
import { makeRoom, worthPicking } from '../body/items.js';
import { escapeStuck } from '../body/unstuck.js';
import { inWater, swimToShore } from '../body/water.js';
import { Vec3 } from 'vec3';
import { sleep } from '../util.js';

const { goals } = pf;

const IDLE_DELAY_MS = 300; 
const MAX_EXTRA_GATHER = 8; 
const CHORE_RADIUS = 16; 



const CHORES = [
  { label: '砍樹', block: 'log', enough: (c) => (c.log ?? 0) + (c.planks ?? 0) / 4 >= 16 },
  { label: '挖石頭', block: 'stone', enough: (c) => (c.cobblestone ?? 0) >= 64, pickaxe: 0 },
  { label: '挖煤', block: 'coal_ore', enough: (c) => (c.coal ?? 0) >= 16, pickaxe: 0 },
  { label: '挖鐵', block: 'iron_ore', enough: (c) => (c.iron_ingot ?? 0) + (c.raw_iron ?? 0) >= 24, pickaxe: 1 },
  { label: '挖鑽石', block: 'diamond_ore', enough: (c) => (c.diamond ?? 0) >= 5, pickaxe: 2 },
];
const PICKAXE_TIER = { wooden_pickaxe: 0, golden_pickaxe: 0, stone_pickaxe: 1, iron_pickaxe: 2, diamond_pickaxe: 3, netherite_pickaxe: 4 };
const RAW_FOOD = ['beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'cod', 'salmon', 'potato'];
const RAW_ORE = ['raw_iron', 'raw_gold'];


function resourceCounts(bot) {
  const c = {};
  for (const i of bot.inventory.items()) {
    const key = i.name.endsWith('_log') ? 'log' : i.name.endsWith('_planks') ? 'planks' : i.name;
    c[key] = (c[key] ?? 0) + i.count;
  }
  return c;
}


async function breakOutOfShelter(bot, signal) {
  const o = bot.entity.position.floored();
  
  const solidAt = (dx, dy, dz) => bot.blockAt(o.offset(dx, dy, dz))?.boundingBox === 'block';
  const buried = [[2, 0], [-2, 0], [0, 2], [0, -2]].every(([dx, dz]) => solidAt(dx, 0, dz) && solidAt(dx, 1, dz)) && solidAt(0, 2, 0);
  if (buried) {
    const msg = await escapeStuck(bot, signal);
    if (/失敗|不行/.test(msg) && isEnclosed(bot)) throw new Error(msg);
    return;
  }
  const foes = Object.values(bot.entities).filter((e) => HOSTILE_MOBS.has(e.name) && e.position && e.position.distanceTo(o) < 16);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .filter(([dx, dz]) => ![0, 1, -1].some((dy) => ['lava', 'water'].includes(bot.blockAt(o.offset(dx * 2, dy, dz * 2))?.name)))
    .sort((a, b) => {
      
      const score = ([dx, dz]) => Math.min(99, ...foes.map((f) => f.position.distanceTo(o.offset(dx * 3, 0, dz * 3))));
      return score(b) - score(a);
    });
  if (!dirs.length) throw new Error('四周都是岩漿或水');
  const [dx, dz] = dirs[0];
  for (const dy of [1, 0]) {
    if (signal?.aborted) throw new Error('被中斷');
    const b = bot.blockAt(o.offset(dx, dy, dz));
    if (b && b.boundingBox === 'block') {
      await bot.tool?.equipForBlock(b).catch(() => {});
      await bot.dig(b);
    }
  }
  await gotoGoal(bot, new goals.GoalBlock(o.x + dx * 2, o.y, o.z + dz * 2), signal, 5000).catch(() => {});
}


 
export function startBackgroundWork(bot, runner, skills, events, log = () => {}) {
  let idleSince = null;
  let lastGather = null; 
  const tally = {}; 
  const unreachable = new Set();
  let torchBlocked = null;
  let lastTorchAt = 0;
  const choreFailedAt = {}; 

  
  runner.onForeground = () => {
    const parts = Object.entries(tally).map(([k, v]) => `${k}×${v}`);
    if (parts.length) events.push(`[背景] 你思考的時候順手做了：${parts.join('、')}`);
    for (const k of Object.keys(tally)) delete tally[k];
    idleSince = null;
  };
  
  const add = (key, n = 1) => { tally[key] = (tally[key] ?? 0) + n; };

  
  const noteSuccess = (name, input) => {
    if (name === 'collect_block') lastGather = { block: input.block, extra: 0 };
    else if (!['look_around', 'get_recipe', 'chat', 'remember', 'mark_place', 'equip', 'eat', 'pickup_items'].includes(name)) lastGather = null;
  };

  
  const NEUTRAL = new Set(['enderman', 'zombified_piglin', 'piglin']);
  
  const dangerNear = (r = 8) => Object.values(bot.entities).some((e) => HOSTILE_MOBS.has(e.name) && !NEUTRAL.has(e.name) && e.position && e.isValid !== false && bot.entity.position.distanceTo(e.position) <= r);
  
  const safeToMove = () => !isEnclosed(bot) && !dangerNear(8) && !bot.entity.isInWater;

  
  const nearestDrop = (radius) => {
    const me = bot.entity.position;
    return Object.values(bot.entities)
      .filter((e) => e.name === 'item' && e.position && !unreachable.has(e.id) && me.distanceTo(e.position) <= radius && worthPicking(bot, e))
      .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position))[0] ?? null;
  };

  
  const currentStep = () => {
    const plan = bot.memory?.data?.plan;
    return plan?.steps?.length && plan.done < plan.steps.length ? plan.steps[plan.done] : null;
  };
  
  const CHORE_FOR_STEP = { 砍樹: /木|樹|log|房|屋|蓋|建|工具|木板|箱|工作台|門/, 挖石頭: /石|cobble|房|屋|蓋|建|熔爐|工具/, 挖煤: /煤|火把|燒|熔|礦/, 挖鐵: /鐵|礦|盔甲|裝備/, 挖鑽石: /鑽石|礦|裝備/ };

  
  const pickTask = () => {
    const counts = resourceCounts(bot);
    
    const recent = (key, ms = 60_000) => Date.now() - (choreFailedAt[key] ?? 0) < ms;
    const daytime = !isNight(bot.time?.timeOfDay ?? 0);
    const strong = bot.health > 12 && bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
    const canRoam = safeToMove() && (daytime || strong); 
    const hasSpace = bot.inventory.emptySlotCount() > 2;
    
    const tryChore = (key, label, fn) => [label, async (signal) => {
      const ok = await fn(signal).then(() => true, () => false);
      if (ok) add(label);
      else choreFailedAt[key] = Date.now();
    }];
    
    if (inWater(bot) && !recent('swim', 3000)) {
      return tryChore('swim', '游上岸', (signal) => swimToShore(bot, { signal, maxMs: 20_000 }));
    }
    if (torchBlocked && Date.now() - torchBlocked > 30_000) torchBlocked = null;
    
    const torchDue = isDark(bot) && (!daytime || isUnderground(bot)) && !torchBlocked && Date.now() - lastTorchAt > 60_000
      && !nearSpawner(); 
    
    const death = bot.memory?.recoverableDeath();
    const armedNow = bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
    const deathNear = death && bot.entity.position.distanceTo(new Vec3(death.x, death.y, death.z)) <= 48 && death.y > bot.entity.position.y - 15;
    
    
    const evening = (bot.time?.timeOfDay ?? 0) >= 11500 && (bot.time?.timeOfDay ?? 0) <= 23000;
    if (evening && !armedNow && buildingBlockCount(bot) < 10 && !isUnderground(bot) && !dangerNear(6) && !recent('night_dirt', 30_000)) {
      return tryChore('night_dirt', '天黑了，先挖泥土備用（被追可以墊高、圍起來）', (signal) => skills.collect_block.run({ block: 'dirt', count: 10 - buildingBlockCount(bot), _maxDistance: 16 }, signal));
    }
    if (deathNear && bot.health > 10 && (!isNight(bot.time?.timeOfDay ?? 0) || armedNow) && !recent('recover', 20_000)) {
      return tryChore('recover', `回死亡地點撿東西（剩 ${death.secondsLeft} 秒）`, (signal) => skills.recover_items.run({}, signal));
    }
    
    const players = humanPlayers(bot).filter((p) => p.gamemode !== 3);
    const followed = bot.companion?.follow && players.find((p) => p.name === bot.companion.follow);
    const buddy = followed ?? players[0];
    if (buddy && (followed ? buddy.dist > 6 : buddy.dist > 32 && buddy.dist < 128)) {
      return [followed ? `跟著 ${buddy.name}` : `回到 ${buddy.name} 附近`, async (signal) => {
        await gotoGoal(bot, new goals.GoalFollow(buddy.entity, followed ? 3 : 10), signal, 15_000).catch(() => {});
      }];
    }
    
    const doneJob = (bot.furnaceJobs ?? []).find((j) => Date.now() >= j.readyAt && bot.entity.position.distanceTo(j.pos) <= 32);
    if (doneJob && !recent('furnace', 15_000)) {
      return tryChore('furnace', `去熔爐拿 ${doneJob.output}`, (signal) => takeFromFurnace(bot, doneJob, signal));
    }
    
    const rawMeat = bot.inventory.items().find((i) => RAW_FOOD.includes(i.name));
    const cookingFood = (bot.furnaceJobs ?? []).some((j) => j.output?.startsWith('cooked_') || j.output === 'baked_potato');
    if (rawMeat && !cookingFood && bot.food < 20 && canCook(bot) && !recent('cook', 15_000)) {
      const furnaceNear = (counts.furnace ?? 0) > 0 || bot.findBlock({ matching: bot.registry.blocksByName.furnace.id, maxDistance: 32 });
      if (!furnaceNear) return tryChore('cook', '做熔爐來烤肉', (signal) => skills.craft_item.run({ item: 'furnace', count: 1 }, signal));
      const total = bot.inventory.items().filter((i) => i.name === rawMeat.name).reduce((a, i) => a + i.count, 0);
      return tryChore('cook', `把 ${rawMeat.name} 烤熟`, (signal) => skills.smelt.run({ item: rawMeat.name, count: total }, signal));
    }
    
    const picks = bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe'));
    if (picks.length === 1 && usesLeft(bot, picks[0]) < 30 && !recent('spare_pick', 60_000)) {
      return tryChore('spare_pick', '鎬子快壞了，先做一把備用的', async (signal) => {
        if (!(await makeStonePickaxe(bot, skills, signal))) throw new Error('材料不夠');
      });
    }
    
    const upgrade = !(Date.now() - (choreFailedAt.upgrade ?? 0) < 60_000) && nextUpgrade(bot);
    if (upgrade) {
      return [`做 ${upgrade}`, async (signal) => {
        const made = await upgradeEquipment(bot, skills, signal).catch(() => null);
        if (made) add(`做出 ${made}`);
        else choreFailedAt.upgrade = Date.now();
      }];
    }

    
    if (isEnclosed(bot) && !bot.entity.isInWater) {
      const edibleNow = bot.inventory.items().some((i) => bot.registry.foodsByName?.[i.name] && !['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish'].includes(i.name));
      const starving = !edibleNow && bot.food < 18; 
      const leave = !dangerNear(10) && ((bot.health >= 14 && (daytime || strong)) || (daytime && (starving || bot.health >= 10)));
      if (leave && !recent('leave_shelter', 8_000)) {
        return tryChore('leave_shelter', `安全了（生命 ${Math.round(bot.health)}），挖開牆出去`, (signal) => breakOutOfShelter(bot, signal));
      }
      
      const pickaxe = bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'));
      if (pickaxe && !recent('shelter_mine', 12_000)) {
        return tryChore('shelter_mine', '躲著回血，順便往旁邊挖礦道', async (signal) => {
          const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          const [dx, dz] = dirs[Math.floor(Math.random() * 4)];
          const o = bot.entity.position.floored();
          if (!(await tunnelTo(bot, new Vec3(o.x + dx * 6, o.y, o.z + dz * 6), signal, 8))) throw new Error('挖不過去');
        });
      }
      
    }

    
    const foe = nearestHostile(bot, 16);
    if (foe && !['enderman', 'piglin_brute', 'warden'].includes(foe.entity.name)) {
      if (strong && foe.entity.name !== 'creeper' && !recent('fight', 5000)) {
        return [`主動去打 ${foe.entity.name}`, async (signal) => {
          const t0 = Date.now();
          const r = await fightCrowd(bot, signal, { radius: 16, maxMs: 15_000, minHealth: 8 });
          if (r.kills) { bot.killCount = (bot.killCount ?? 0) + r.kills; add(`打倒 ${r.kills} 隻怪`); }
          else if (Date.now() - t0 < 1000 && !signal.aborted) choreFailedAt.fight = Date.now(); 
        }];
      }
      
      if ((!strong || foe.entity.name === 'creeper') && foe.dist < 12) {
        return [`離 ${foe.entity.name} 遠一點`, async (signal) => {
          
          bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(foe.entity, 18)), true);
          const end = Date.now() + 6000;
          while (Date.now() < end && !signal.aborted && foe.entity.isValid !== false && bot.entity.position.distanceTo(foe.entity.position) < 18) await sleep(250);
          if (!signal.aborted) bot.pathfinder.setGoal(null);
        }];
      }
    }
    
    const edible = bot.inventory.items().some((i) => bot.registry.foodsByName?.[i.name] && !['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish'].includes(i.name));
    if (bot.food <= 10 && !edible && !recent('food', 20_000)) {
      choreFailedAt.food = Date.now(); 
      const animal = nearbyEntities(bot, 32).find((e) => e.kind === 'food_animal');
      if (animal) return tryChore('food', `餓了，去打 ${animal.entity.name}`, (signal) => skills.attack.run({ target: animal.entity.name }, signal));
      
      return tryChore('food', '餓了，去地面上找動物', async (signal) => {
        await skills.find_animals.run({}, signal);
        const found = nearbyEntities(bot, 16).find((e) => e.kind === 'food_animal');
        if (found) await skills.attack.run({ target: found.entity.name }, signal);
      });
    }
    
    if (bot.inventory.emptySlotCount() <= 1 && !recent('tidy', 30_000)) {
      return tryChore('tidy', '整理背包、丟掉沒用的', async (signal) => {
        const n = await makeRoom(bot, 3);
        
        if (!n) await skills.store_items.run({}, signal);
      });
    }
    
    if (safeToMove() && bot.inventory.emptySlotCount() > 0 && Date.now() >= (bot.companion?.noPickupUntil ?? 0)) {
      const drop = nearestDrop(8);
      if (drop) {
        return ['撿掉落物', async (signal) => {
          const p = drop.position;
          try {
            await gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 0.5), signal, 4000);
            await sleep(300);
          } catch {}
          if (bot.entities[drop.id]) unreachable.add(drop.id);
          else add('撿起掉落物');
        }];
      }
    }
    
    if (canRoam && hasSpace && lastGather && lastGather.extra < MAX_EXTRA_GATHER) {
      const g = lastGather;
      return [`繼續挖 ${g.block}`, async (signal) => {
        const r = await skills.collect_block.run({ block: g.block, count: 1 }, signal).catch(() => null);
        if (r) { g.extra += 1; add(`多挖 ${g.block}`); } else lastGather = null;
      }];
    }
    
    if (torchDue) {
      return ['插火把', async () => {
        lastTorchAt = Date.now();
        const msg = await autoTorch(bot);
        if (msg) add('插火把');
        else torchBlocked = Date.now();
      }];
    }
    
    if ((counts.torch ?? 0) < 16 && ((counts.coal ?? 0) + (counts.charcoal ?? 0)) > 0 && ((counts.stick ?? 0) > 0 || (counts.planks ?? 0) >= 2) && !recent('torch')) {
      return tryChore('torch', '做火把', (signal) => skills.craft_item.run({ item: 'torch', count: 8 }, signal));
    }
    const log = bot.inventory.items().find((i) => i.name.endsWith('_log'));
    if (log && (counts.planks ?? 0) < 8 && (counts.log ?? 0) >= 4 && !recent('planks')) {
      return tryChore('planks', '做木板', (signal) => skills.craft_item.run({ item: log.name.replace(/_log$/, '_planks'), count: 8 }, signal));
    }
    
    if (!canRoam && safeToMove() && hasSpace && !strong && ((counts.log ?? 0) + (counts.planks ?? 0) / 4) < 6 && !recent('night_wood')) {
      return tryChore('night_wood', '趁附近沒怪，砍旁邊的樹', (signal) => skills.collect_block.run({ block: 'log', count: 2, _maxDistance: 10 }, signal));
    }
    
    if (canRoam && hasSpace) {
      const tier = Math.max(-1, ...bot.inventory.items().map((i) => PICKAXE_TIER[i.name] ?? -1));
      const step = currentStep();
      const chore = CHORES.find((c) => !c.enough(counts) && (c.pickaxe === undefined || tier >= c.pickaxe) && !recent(c.label)
        && (!step || CHORE_FOR_STEP[c.label]?.test(step)));
      if (chore) {
        return tryChore(chore.label, chore.label, (signal) => skills.collect_block.run({ block: chore.block, count: 1, _maxDistance: CHORE_RADIUS }, signal));
      }
      
      const foodCount = bot.inventory.items().filter((i) => bot.registry.foodsByName?.[i.name]).reduce((n, i) => n + i.count, 0);
      const animal = nearbyEntities(bot, CHORE_RADIUS).find((e) => e.kind === 'food_animal');
      if (foodCount < 6 && animal && !recent('hunt')) {
        return tryChore('hunt', `打 ${animal.entity.name} 補食物`, (signal) => skills.attack.run({ target: animal.entity.name }, signal));
      }
    }
    
    const raw = bot.inventory.items().find((i) => RAW_FOOD.includes(i.name) || RAW_ORE.includes(i.name));
    const fuel = (counts.coal ?? 0) + (counts.charcoal ?? 0) + (counts.planks ?? 0) + (counts.log ?? 0);
    if (raw && fuel > 0 && !(bot.furnaceJobs ?? []).length && !recent('smelt')) {
      const hasFurnace = (counts.furnace ?? 0) > 0 || bot.findBlock({ matching: bot.registry.blocksByName.furnace.id, maxDistance: 6 });
      if (!hasFurnace && (counts.cobblestone ?? 0) >= 8) {
        return tryChore('smelt', '做熔爐', (signal) => skills.craft_item.run({ item: 'furnace', count: 1 }, signal));
      }
      if (hasFurnace) {
        return tryChore('smelt', `熔煉 ${raw.name}`, (signal) => skills.smelt.run({ item: raw.name, count: raw.count }, signal));
      }
    }
    
    const hasPick = bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'));
    const stepNow = currentStep();
    const stepIsMining = !stepNow || /挖|礦|鐵|煤|鑽石|金/.test(stepNow);
    if (hasPick && strong && stepIsMining && (!daytime || isEnclosed(bot)) && hasSpace && !nearestHostile(bot, 8)) {
      
      const me = bot.entity.position;
      for (const ore of ['diamond_ore', 'iron_ore', 'gold_ore', 'coal_ore']) {
        const known = bot.memory?.nearest('resources', ore, me, 24)?.[0];
        if (known && !recent(`mine_${ore}`, 30_000)) {
          return tryChore(`mine_${ore}`, `晚上去挖記得的 ${ore}`, (signal) => skills.collect_block.run({ block: ore, count: 3, _maxDistance: 26 }, signal));
        }
      }
      
      if (!recent('strip', 10_000)) {
        return tryChore('strip', '挖礦道', async (signal) => {
          const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          const [dx, dz] = dirs[Math.floor(Math.random() * 4)];
          const o = bot.entity.position.floored();
          const down = o.y > 40 ? -4 : 0; 
          const ok = await tunnelTo(bot, new Vec3(o.x + dx * 8, o.y + down, o.z + dz * 8), signal, 10);
          if (!ok) throw new Error('挖不過去');
        });
      }
    }
    
    
    if (canRoam && !bot.companion?.follow && !recent('explore', 8_000) && (!stepNow || /找|探索|尋/.test(stepNow))) {
      
      choreFailedAt.explore = Date.now();
      return tryChore('explore', '去附近探索', (signal) => skills.explore.run({ direction: 'random', distance: 12 }, signal));
    }
    
    if (safeToMove() && !stepNow) {
      return ['走動一下', async (signal) => {
        const a = Math.random() * Math.PI * 2;
        const p = bot.entity.position;
        await gotoGoal(bot, new goals.GoalNearXZ(p.x + Math.cos(a) * 4, p.z + Math.sin(a) * 4, 1), signal, 4000).catch(() => {});
      }];
    }
    
    const threat = !isEnclosed(bot) && Object.values(bot.entities)
      .filter((e) => HOSTILE_MOBS.has(e.name) && !NEUTRAL.has(e.name) && e.position && bot.entity.position.distanceTo(e.position) <= 10)
      .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0];
    if (threat) {
      return [`離 ${threat.name} 遠一點`, async (signal) => {
        bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(threat, 16)), true);
        const end = Date.now() + 5000;
        while (Date.now() < end && !signal.aborted && bot.entity.position.distanceTo(threat.position) < 16) await sleep(250);
        if (!signal.aborted) bot.pathfinder.setGoal(null);
      }];
    }
    
    const target = nearbyEntities(bot, 16).find((e) => e.kind !== 'dropped_item' && !NEUTRAL.has(e.entity.name));
    if (target) {
      return ['看看四周', async () => {
        await bot.lookAt(target.entity.position.offset(0, target.entity.height ?? 1.6, 0)).catch(() => {});
        await sleep(1500);
      }];
    }
    return ['看看四周', async () => {
      await bot.look(bot.entity.yaw + (Math.random() - 0.5) * 1.5, -0.3).catch(() => {});
      await sleep(1500);
    }];
  };

  
  function nearSpawner() {
    const id = bot.registry.blocksByName.spawner?.id;
    return id !== undefined && !!bot.findBlock({ matching: id, maxDistance: 16 });
  }

  const timer = setInterval(() => {
    if (!bot.entity || bot.isSleeping || !runner.idle || runner.background || perchedInDanger(bot)) {
      if (!runner.idle) idleSince = null;
      return;
    }
    idleSince ??= Date.now();
    if (Date.now() - idleSince < IDLE_DELAY_MS) return;
    const [name, fn] = pickTask();
    
    if (runner.startBackground(name, fn, { finishMs: name.startsWith('做 ') ? 8000 : 0 }) && !['看看四周', '走動一下'].includes(name)) log(`🔄 （思考中，順手）${name}`);
  }, 300);

  bot.on('end', () => clearInterval(timer));
  return { noteSuccess, stop: () => clearInterval(timer) };
}
