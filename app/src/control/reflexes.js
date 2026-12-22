


import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { isEnclosed, nearestHostile, nearbyEntities } from '../world/perception.js';
import { angryEnderman, digBurrow, eatFood, equipBestWeapon, fightCreeper, fightCrowd, fightEndermanFromPillar, fightEntity, humanPlayers, pickFood, rawOk } from '../skills/index.js';
import { escapeStuck, towerUp } from '../body/unstuck.js';
import { defendWithShield, hasShield } from '../body/combat.js';
import { findAirPath, findShore, followSwimPath, headInWater, inWater, isWaterBlock, openWaterAbove, swimTo, swimToShore } from '../body/water.js';
import { haltPathfinder } from './runner.js';
import { sleep } from '../util.js';

const { goals } = pf;


const ENGAGE_RANGE = { skeleton: 12, stray: 12, bogged: 12, pillager: 12, witch: 8, creeper: 7, spider: 6, cave_spider: 6, zombie: 6, husk: 6, drowned: 6 };
const DEFAULT_RANGE = 6;
const RANGED = new Set(['skeleton', 'stray', 'bogged', 'pillager', 'witch', 'blaze']); 

const IGNORE = new Set(['enderman', 'piglin_brute', 'warden']);

const DONT_INTERRUPT_FOR_FOOD = new Set(['craft_item', 'smelt', 'attack', 'eat', 'sleep_in_bed', 'build_shelter', 'place_block', 'equip']);

const AIR = new Set(['air', 'cave_air']);


function findBreathableSpot(bot) {
  const ids = [...AIR].map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined);
  const me = bot.entity.position;
  return bot.findBlocks({ matching: ids, maxDistance: 16, count: 300 })
    .filter((p) => {
      const above = bot.blockAt(p.offset(0, 1, 0));
      const below = bot.blockAt(p.offset(0, -1, 0));
      return above && AIR.has(above.name) && below && (below.boundingBox === 'block' || isWaterBlock(below));
    })
    .sort((a, b) => me.distanceTo(a) - me.distanceTo(b))[0] ?? null;
}


async function dashTo(bot, target, maxMs = 5000) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    const me = bot.entity.position;
    if (Math.hypot(target.x + 0.5 - me.x, target.z + 0.5 - me.z) < 0.8) break;
    await bot.lookAt(new Vec3(target.x + 0.5, me.y + 0.5, target.z + 0.5), true).catch(() => {});
    bot.setControlState('forward', true);
    bot.setControlState('sprint', true);
    bot.setControlState('jump', true);
    await sleep(150);
  }
  bot.clearControlStates();
}

const PILLAR_BLOCKS = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'gravel', 'sand'];

const isSolidBlock = (b) => b && b.boundingBox === 'block';
const ZOMBIE_LIKE = ['zombie', 'husk', 'drowned', 'zombie_villager'];


async function pillarOutOfWater(bot, maxMs = 12_000) {
  const end = Date.now() + maxMs;
  let placed = 0;
  bot.setControlState('jump', true);
  try {
    while (Date.now() < end && headInWater(bot)) {
      const feet = bot.entity.position.floored();
      if (isSolidBlock(bot.blockAt(feet.offset(0, 2, 0)))) break; 
      
      let base = null;
      for (let dy = 1; dy <= 3; dy++) {
        const b = bot.blockAt(feet.offset(0, -dy, 0));
        if (isSolidBlock(b)) { base = b; break; }
      }
      const item = bot.inventory.items().find((i) => PILLAR_BLOCKS.includes(i.name));
      if (base && item && feet.y - base.position.y >= 2) {
        const target = bot.blockAt(base.position.offset(0, 1, 0));
        if (target && target.boundingBox === 'empty') {
          await bot.equip(item, 'hand').catch(() => {});
          const ok = await bot.placeBlock(base, new Vec3(0, 1, 0)).then(() => true, () => false);
          if (ok) placed += 1;
        }
      }
      await sleep(200);
    }
    
    await sleep(500);
  } finally {
    bot.setControlState('jump', false);
  }
  return placed;
}


const MOVE_SKILLS = new Set(['go_to', 'explore', 'collect_block', 'come_to_player', 'follow_player', 'give_item', 'go_to_surface', 'recover_items']); 
const STUCK_MS = 12_000;



export function startReflexes(bot, runner, events, skills = null) {
  let track = null; 
  let bgTrack = null; 
  let lastHurtAt = 0;
  let lastEnderAt = 0; 
  let lastEatFailAt = 0; 
  let hardTrack = null;
  let submergedSince = null;
  let waterSince = null; 
  let waterPos = null; 
  let floating = false; 
  let ceilingSince = null; 
  let lastShoreAt = 0;
  let lastTime = null;
  let lastShelterAt = 0;

  let lastBreathAt = 0; 
  let rescuing = false;
  
  const emergencyAir = () => headInWater(bot) && Date.now() - lastBreathAt < 3000 && (bot.oxygenLevel ?? 20) <= 6;
  bot.on('breath', () => { lastBreathAt = Date.now(); });

  bot.on('entityHurt', (e) => {
    if (e === bot.entity) lastHurtAt = Date.now();
  });

  
  const fight = (target) => runner.takeover(`被 ${target.name} 接近，反射層自動迎戰`, async () => {
    const weapon = await equipBestWeapon(bot).catch(() => null);
    const hpBefore = Math.round(bot.health);
    const hasSword = bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
    const radius = Math.max(10, Math.ceil(bot.entity.position.distanceTo(target.position)) + 2); 
    const r = await fightCrowd(bot, null, { radius, maxMs: 25_000, minHealth: hasSword ? 8 : 12 });
    bot.killCount = (bot.killCount ?? 0) + r.kills;
    events.push(`[反射] 迎戰 ${target.name} 等怪物：打倒 ${r.kills} 隻（${r.reason}，武器 ${weapon ?? '空手'}，生命 ${hpBefore}→${Math.round(bot.health)}）`);
  });

  
  const flee = (target) => runner.takeover(`${target.name} 太危險，反射層自動${hasShield(bot) && target.name !== 'creeper' ? '舉盾防守' : '逃跑'}`, async () => {
    const hpStart = Math.round(bot.health);
    
    if (hasShield(bot) && target.name !== 'creeper') {
      const r = await defendWithShield(bot, target, { maxMs: 10_000 });
      events.push(`[反射] 生命 ${hpStart} 遇到 ${target.name}：${r.pushed ? `舉盾衝過去打${r.killed ? '，打倒了' : ''}` : '舉盾面向它往後退'}${r.ran ? `，走不過去就跑了 ${r.ran.toFixed(0)} 格離開它的視線` : ''}，砍了 ${r.hits} 下（現在生命 ${Math.round(bot.health)}）`);
      return;
    }
    const fleeStart = Date.now();
    const safeDist = RANGED.has(target.name) ? 28 : 16; 
    
    const unarmedVsZombie = ZOMBIE_LIKE.includes(target.name) && !bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
    bot.setControlState('sprint', true);
    bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(target, safeDist)), true);
    let cornered = false;
    let stillSince = null;
    for (let i = 0; i < 20 && !emergencyAir(); i++) {
      await sleep(300);
      if (target.isValid === false) break;
      const d = bot.entity.position.distanceTo(target.position);
      if (d >= safeDist) break; 
      if (d < 3.5 && lastHurtAt > fleeStart + 300 && target.name !== 'creeper' && !RANGED.has(target.name) && !unarmedVsZombie) { cornered = true; break; }
      
      const moving = bot.pathfinder.isMoving?.() || Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z) > 0.05;
      if (moving) stillSince = null;
      else {
        stillSince ??= Date.now();
        if (Date.now() - stillSince > 900) { cornered = target.name !== 'creeper'; break; }
      }
    }
    haltPathfinder(bot);
    bot.setControlState('sprint', false);
    
    if (cornered && unarmedVsZombie) {
      const hid = await digBurrow(bot).catch((e) => `挖不了：${e.message}`);
      if (/^躲進/.test(hid)) {
        events.push(`[反射] 空手被 ${target.name} 堵住，${hid}`);
        return;
      }
    }
    if (cornered) {
      const r = await fightCrowd(bot, null, { radius: 8, maxMs: 15_000, minHealth: 2 });
      events.push(`[反射] 生命 ${hpStart} 想逃但逃不掉（${target.name}），只好回頭拼：打倒 ${r.kills} 隻（${r.reason}，現在生命 ${Math.round(bot.health)}）`);
      return;
    }
    events.push(`[反射] 生命 ${hpStart} 時遇到 ${target.name}，先逃開（現在生命 ${Math.round(bot.health)}）`);
  });

  
  const towerDefense = (target) => runner.takeover(`空手被 ${target.name} 追，反射層墊高躲避`, async () => {
    const hpStart = Math.round(bot.health);
    const placed = await towerUp(bot, 3).catch(() => 0);
    if (placed < 2) {
      bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(target, 16)), true);
      for (let i = 0; i < 10 && !emergencyAir(); i++) await sleep(500);
      haltPathfinder(bot);
      events.push(`[反射] 空手遇到 ${target.name}，想墊高但方塊不夠，先逃開（生命 ${hpStart}→${Math.round(bot.health)}）`);
      return;
    }
    bot.perch = { y: Math.floor(bot.entity.position.y), at: Date.now() };
    let hits = 0;
    const end = Date.now() + 120_000;
    while (Date.now() < end) {
      if (bot.entity.position.y < bot.perch.y - 0.5) break; 
      const foe = nearestHostile(bot, 16);
      if (!foe) break;
      if (foe.dist <= 3.5 && foe.entity.name !== 'creeper') {
        await bot.lookAt(foe.entity.position.offset(0, foe.entity.height * 0.8, 0), true).catch(() => {});
        bot.attack(foe.entity);
        hits += 1;
      }
      await sleep(650);
    }
    events.push(`[反射] 空手遇到 ${target.name}，墊高 ${placed} 格躲在上面打了 ${hits} 下（生命 ${hpStart}→${Math.round(bot.health)}）。${nearestHostile(bot, 16) ? '下面還有怪，先待在柱子上別下去。' : ''}趕快做木劍或石劍`);
  });

  
  
  
  
  
  
  
  const airLeft = () => (Date.now() - lastBreathAt < 3000 ? (bot.oxygenLevel ?? 20) : Math.max(0, 20 - Math.floor((Date.now() - (submergedSince ?? Date.now())) / 750)));

  
  const airLevelHere = () => {
    const p = bot.entity.position.floored();
    for (let dy = 1; dy <= 16; dy++) { const b = bot.blockAt(p.offset(0, dy, 0)); if (b && b.boundingBox === 'empty' && !isWaterBlock(b)) return p.y + dy; }
    return p.y + 16;
  };
  
  const blocksToAir = () => {
    const p = bot.entity.position.floored();
    const blocks = [];
    let swim = 0;
    for (let dy = 2; dy <= 8; dy++) {
      const b = bot.blockAt(p.offset(0, dy, 0));
      if (!b) return null;
      if (b.boundingBox === 'empty' && !isWaterBlock(b)) return { blocks, swim };
      if (b.boundingBox === 'block') {
        if (!bot.canDigBlock(b) || ['bedrock', 'obsidian'].includes(b.name)) return null;
        blocks.push(b);
      } else swim += 1;
    }
    return null;
  };

  
  const escapeWater = () => runner.takeover('快沒氣了，反射層自動浮出水面', async () => {
    rescuing = true;
    const start = bot.entity.position.clone();
    const ways = [];
    try { bot.pvp.forceStop(); } catch {}
    haltPathfinder(bot);
    bot.setControlState('jump', true);
    
    const failed = new Set();
    for (let round = 0; round < 4 && headInWater(bot); round++) {
      const top = airLevelHere();
      const headY = bot.entity.position.y + 1.62;
      const options = [];
      if (openWaterAbove(bot)) options.push({ name: 'up', ms: Math.max(1, top - headY) * 300 });
      const path = findAirPath(bot);
      if (path) options.push({ name: 'path', ms: path.length * 350, path });
      const column = blocksToAir(); 
      if (column && column.blocks.length) {
        const digMs = column.blocks.reduce((t, b) => t + (() => { try { return bot.digTime(b); } catch { return 8000; } })(), 0);
        
        const best = Math.min(...options.map((o) => o.ms), Infinity);
        if (airLeft() <= 6 || (digMs < 3000 && digMs < best * 0.5) || !options.length) options.push({ name: 'dig', ms: digMs + column.swim * 300, column });
      }
      const pick = options.filter((o) => !failed.has(o.name)).sort((a, b) => a.ms - b.ms)[0];
      if (!pick) break;
      if (pick.name === 'up') {
        ways.push('直接往上游');
        const shore = findShore(bot, 20); 
        if (shore) await swimTo(bot, shore, { maxMs: 10_000, until: () => !headInWater(bot) });
        else { bot.setControlState('jump', true); for (let i = 0; i < 40 && headInWater(bot); i++) await sleep(250); }
      } else if (pick.name === 'path') {
        const last = pick.path.at(-1);
        ways.push(`沿著 ${pick.path.length} 格的水路游到 (${last.x}, ${last.y}, ${last.z})`);
        
        await followSwimPath(bot, pick.path, { maxMs: 10_000, abortIf: (left) => airLeft() <= 6 && left > airLeft() * 3 });
      } else if (pick.name === 'dig') {
        
        bot.setControlState('jump', false);
        for (let i = 0; i < 8 && !bot.entity.onGround; i++) { bot.setControlState('sneak', true); await sleep(200); }
        bot.setControlState('sneak', false);
        let dug = 0;
        for (const b of blocksToAir()?.blocks ?? []) {
          if (!headInWater(bot)) break;
          const fresh = bot.blockAt(b.position);
          if (!fresh || fresh.boundingBox !== 'block' || !bot.canDigBlock(fresh)) continue;
          await bot.tool?.equipForBlock(fresh).catch(() => {});
          if (await bot.dig(fresh).then(() => true, () => false)) dug += 1;
        }
        ways.push(`氣剩 ${airLeft()}/20，往上挖開 ${dug} 格`);
        bot.setControlState('jump', true);
        for (let i = 0; i < 20 && headInWater(bot); i++) await sleep(250);
      }
      if (headInWater(bot)) failed.add(pick.name);
    }
    if (headInWater(bot) && bot.inventory.items().some((i) => PILLAR_BLOCKS.includes(i.name))) {
      const placed = await pillarOutOfWater(bot, 8000);
      if (placed) ways.push(`墊了 ${placed} 個方塊往上`);
    }
    if (headInWater(bot)) {
      ways.push('拼命往上游');
      bot.setControlState('jump', true);
      for (let i = 0; i < 24 && headInWater(bot); i++) await sleep(250);
    }
    
    if (!headInWater(bot)) {
      bot.setControlState('jump', true);
      for (let i = 0; i < 20 && (bot.oxygenLevel ?? 20) < 16 && !headInWater(bot); i++) await sleep(300);
      if (inWater(bot)) ways.push(await swimToShore(bot, { maxMs: 20_000 }));
    }
    if (!inWater(bot)) bot.setControlState('jump', false);
    submergedSince = null;
    rescuing = false;
    const ok = !headInWater(bot);
    events.push(`[反射] 在 (${Math.floor(start.x)}, ${Math.floor(start.y)}, ${Math.floor(start.z)}) 快沒氣了：${ways.join('，') || '往上游'}，${ok ? `已經脫困（氧氣 ${bot.oxygenLevel}/20${inWater(bot) ? '，還在水面' : '，在岸上'}）。短時間內別再潛下去` : '還沒脫困！'}`);
  });

  
  const escapeHeat = () => runner.takeover('碰到岩漿或火，反射層自動逃開', async () => {
    const hp = Math.round(bot.health);
    const me = bot.entity.position.floored();
    const water = bot.findBlock({ matching: bot.registry.blocksByName.water.id, maxDistance: 8 });
    const target = water?.position ?? findShore(bot, 10);
    if (target) await dashTo(bot, target, 5000);
    else { bot.setControlState('jump', true); bot.setControlState('back', true); await sleep(1500); }
    bot.clearControlStates();
    events.push(`[反射] 在 (${me.x}, ${me.y}, ${me.z}) 碰到岩漿或火，${water ? '跳進水裡滅火' : target ? '衝到安全的地面' : '往後跳開'}（生命 ${hp}→${Math.round(bot.health)}）。不要再靠近那裡`);
  });

  
  const escapeSuffocation = () => runner.takeover('頭被方塊埋住，反射層自動挖開', async () => {
    const head = bot.blockAt(bot.entity.position.offset(0, 1.62, 0));
    if (head && head.boundingBox === 'block' && bot.canDigBlock(head)) {
      await bot.tool?.equipForBlock(head).catch(() => {});
      await bot.dig(head).catch(() => {});
    }
    if (bot.blockAt(bot.entity.position.offset(0, 1.62, 0))?.boundingBox === 'block') await escapeStuck(bot).catch(() => {});
    events.push(`[反射] 頭被 ${head?.name ?? '方塊'} 埋住快窒息了，已經挖開`);
  });

  
  const getOutOfWater = () => runner.takeover('泡在水裡太久，反射層自動游上岸', async () => {
    const msg = await swimToShore(bot, { maxMs: 45_000 });
    waterSince = null;
    events.push(`[反射] 在水裡漂太久：${msg}`);
  });

  
  const timeReminders = () => {
    const t = bot.time?.timeOfDay;
    if (t == null) return;
    if (lastTime != null) {
      const crossed = (mark) => lastTime < mark && t >= mark;
      if (crossed(11000)) events.push(`[提醒] 快天黑了（時間 ${t}）。晚上不一定要睡：有劍、盔甲、生命高就照常工作（插好火把），怪物來了反射層會打，也可以 hunt_monsters 主動打怪拿戰利品。裝備差或生命低才回家／build_shelter 躲起來。`);
      if (crossed(12542)) events.push(`[警告] 入夜了（時間 ${t}），怪物開始出現。裝備不夠就先躲好。`);
      if (lastTime > 20000 && t < 1000) events.push(`[提醒] 天亮了（時間 ${t}），可以出去活動了。`);
    }
    lastTime = t;
  };

  
  const tick = async () => {
    if (!bot.entity || bot.isSleeping) return;
    timeReminders();

    
    
    
    const underwater = headInWater(bot);
    if (underwater) submergedSince ??= Date.now();
    else submergedSince = null;
    
    if (runner.reflexBusy && !rescuing && emergencyAir()) {
      try { bot.pvp.forceStop(); } catch {}
      haltPathfinder(bot);
      bot.setControlState('jump', true);
      return;
    }
    if (runner.reflexBusy) return;

    
    {
      const p = bot.entity.position;
      const near = [bot.blockAt(p), bot.blockAt(p.offset(0, 1, 0))];
      const hot = near.some((b) => b && ['lava', 'fire', 'soul_fire'].includes(b.name));
      const burning = (bot.entity.metadata?.[0] ?? 0) & 0x01; 
      if (hot || (burning && Date.now() - lastHurtAt < 1500 && bot.findBlock({ matching: bot.registry.blocksByName.water.id, maxDistance: 6 }))) {
        escapeHeat();
        return;
      }
      const head = bot.blockAt(p.offset(0, 1.62, 0));
      if (head && head.boundingBox === 'block' && Date.now() - lastHurtAt < 1500) {
        escapeSuffocation();
        return;
      }
    }

    
    const wet = inWater(bot);
    const steering = bot.pathfinder?.isMoving?.() || bot.targetDigBlock || runner.current?.name === 'attack' || runner.current?.name === 'hunt_monsters';
    const ceiling = underwater && !openWaterAbove(bot);
    if (!ceiling) ceilingSince = null;
    if (wet && !steering && !ceiling) {
      bot.setControlState('jump', true); 
      floating = true;
    } else if (wet && !steering && ceiling) {
      
      if (floating) { bot.setControlState('jump', false); floating = false; }
      ceilingSince ??= Date.now();
      if (Date.now() - ceilingSince > 1000) { ceilingSince = null; escapeWater(); return; }
    } else if (floating) {
      floating = false;
      if (!wet) bot.setControlState('jump', false);
    }
    
    if (wet) {
      if (!waterSince) { waterSince = Date.now(); waterPos = { pos: bot.entity.position.clone(), at: Date.now() }; }
      if (bot.entity.position.distanceTo(waterPos.pos) > 2) waterPos = { pos: bot.entity.position.clone(), at: Date.now() };
      const drifting = Date.now() - waterPos.at > 4000;
      const busyDigging = bot.targetDigBlock && (bot.oxygenLevel ?? 20) > 10; 
      if (Date.now() - waterSince > 5000 && drifting && !busyDigging && Date.now() - lastShoreAt > 8000) {
        lastShoreAt = Date.now();
        getOutOfWater();
        return;
      }
    } else waterSince = null;

    if (underwater) {
      const trustOxygen = Date.now() - lastBreathAt < 3000;
      const lowAir = trustOxygen && (bot.oxygenLevel ?? 20) <= 8;
      const tooLong = !trustOxygen && Date.now() - submergedSince > 12_000; 
      const drowningHurt = Date.now() - lastHurtAt < 1500 && (bot.oxygenLevel ?? 20) <= 2;
      if (lowAir || tooLong || drowningHurt) {
        escapeWater();
        return;
      }
    }

    
    const notWorking = !bot.targetDigBlock && !bot.pathfinder?.isMining?.() && !bot.pathfinder?.isBuilding?.();
    const moving = MOVE_SKILLS.has(runner.current?.name) && notWorking;
    const pos = bot.entity.position;
    
    if (runner.background && !runner.current && !bot.targetDigBlock) {
      bgTrack ??= { pos: pos.clone(), since: Date.now(), name: runner.background.name };
      if (bgTrack.name !== runner.background.name || pos.distanceTo(bgTrack.pos) > 1.5) bgTrack = { pos: pos.clone(), since: Date.now(), name: runner.background.name };
      else if (Date.now() - bgTrack.since > (notWorking ? 10_000 : 25_000) && !['看看四周', '插火把'].includes(bgTrack.name)) {
        runner.background.ac.abort('卡住了');
        haltPathfinder(bot);
        bgTrack = null;
      }
    } else bgTrack = null;
    
    const inMoveSkill = MOVE_SKILLS.has(runner.current?.name) && !bot.targetDigBlock;
    if (!inMoveSkill || !hardTrack || pos.distanceTo(hardTrack.pos) > 1.5) hardTrack = inMoveSkill ? { pos: pos.clone(), since: Date.now() } : null;
    const hardStuck = hardTrack && runner.current?.name !== 'collect_block' && Date.now() - hardTrack.since > 25_000;
    if (!moving || !track || pos.distanceTo(track.pos) > 1.5) track = moving ? { pos: pos.clone(), since: Date.now() } : null;
    if (hardStuck || (track && Date.now() - track.since > STUCK_MS)) {
      hardTrack = null;
      track = null;
      runner.takeover(`在 ${runner.current?.name} 途中卡住了，反射層自動脫困`, async () => {
        const msg = await escapeStuck(bot).catch((e) => `脫困失敗：${e.message}`);
        events.push(`[反射] 偵測到卡住：${msg}`);
      });
      return;
    }

    
    const ender = angryEnderman(bot, 16);
    if (ender && runner.current?.name !== 'hunt_enderman' && Date.now() - lastEnderAt > 15_000) {
      lastEnderAt = Date.now();
      runner.takeover('末影人生氣了，反射層墊高 3 格打牠', async () => {
        const r = await fightEndermanFromPillar(bot, null, { target: ender }).catch((e) => ({ text: `失敗：${e.message}` }));
        lastEnderAt = Date.now();
        events.push(`[反射] 不小心看到末影人、牠生氣追過來：${r.text}`);
      });
      return;
    }

    
    const recentlyHurt = Date.now() - lastHurtAt < 2000;
    
    const shooter = recentlyHurt && !nearestHostile(bot, 12)
      ? nearbyEntities(bot, 24).find((e) => e.kind === 'hostile' && RANGED.has(e.entity.name)) : null;
    const threat = shooter ?? nearestHostile(bot, 14);
    const alreadyFighting = ['hunt_monsters', 'attack'].includes(runner.current?.name);
    
    const ignoreThreat = threat && (bot.unreachableMobs?.get(threat.entity.id) ?? 0) > Date.now() && !recentlyHurt;
    if (threat && !IGNORE.has(threat.entity.name) && !alreadyFighting && !ignoreThreat) {
      const range = ENGAGE_RANGE[threat.entity.name] ?? DEFAULT_RANGE;
      if (threat.dist <= range || (recentlyHurt && (threat.dist <= 12 || threat === shooter))) { 
        const hasSword = bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
        
        const fast = ['spider', 'cave_spider'].includes(threat.entity.name);
        const shielded = bot.inventory.slots[45]?.name === 'shield';
        
        const lowHp = fast ? bot.health <= 5
          : (shielded && RANGED.has(threat.entity.name)) ? bot.health <= 6
          : bot.health <= 8 || (!hasSword && bot.health <= 12);
        
        const avoidCreeper = threat.entity.name === 'creeper' && (!hasSword || bot.health <= 12);
        
        const unreachable = (bot.unreachableMobs?.get(threat.entity.id) ?? 0) > Date.now();
        
        if (unreachable && recentlyHurt) { flee(threat.entity); return; }
        const zombieLike = ZOMBIE_LIKE.includes(threat.entity.name);
        const blocks = bot.inventory.items().filter((i) => PILLAR_BLOCKS.includes(i.name)).reduce((n, i) => n + i.count, 0);
        if (!hasSword && zombieLike && blocks >= 3 && !bot.entity.isInWater && bot.health > 4) towerDefense(threat.entity);
        
        else if (!hasSword && zombieLike) flee(threat.entity);
        else if (lowHp || avoidCreeper) flee(threat.entity);
        else fight(threat.entity);
        return;
      }
    }

    
    const night = (bot.time?.timeOfDay ?? 0) >= 12542 && (bot.time?.timeOfDay ?? 0) <= 23460;
    const danger = nearestHostile(bot, 12);
    if (skills && bot.health <= 6 && (danger || night) && !isEnclosed(bot) && !bot.entity.isInWater && Date.now() - lastShelterAt > 30_000) {
      lastShelterAt = Date.now();
      runner.takeover(`生命只剩 ${Math.round(bot.health)}，反射層蓋避難所保命`, async () => {
        const msg = await skills.build_shelter.run({}).catch((e) => `蓋不起來：${e.message}`);
        events.push(`[反射] 生命只剩 ${Math.round(bot.health)}，先把自己圍起來保命：${msg}。在裡面吃東西、等血回來再出去`);
      });
      return;
    }

    
    const armed = bot.inventory.items().some((i) => i.name.endsWith('_sword') || i.name.endsWith('_axe'));
    if (!alreadyFighting && armed && bot.health > 10) {
      const hostiles = nearbyEntities(bot, 24).filter((e) => e.kind === 'hostile' && !IGNORE.has(e.entity.name));
      for (const h of humanPlayers(bot).filter((p) => p.dist <= 16 && p.gamemode !== 3)) {
        const threat = hostiles.find((m) => m.entity.position.distanceTo(h.entity.position) <= 6);
        if (threat) {
          runner.takeover(`${threat.entity.name} 靠近 ${h.name}，過去保護`, async () => {
            const won = threat.entity.name === 'creeper' ? await fightCreeper(bot, threat.entity) : await fightEntity(bot, threat.entity);
            if (won) bot.killCount = (bot.killCount ?? 0) + 1;
            events.push(`[反射] ${won ? '幫' : '想幫'} ${h.name} 打${won ? '倒' : ''} ${threat.entity.name}`);
          });
          return;
        }
      }
    }

    
    const urgent = bot.food <= 6 || (bot.health <= 10 && bot.food < 18);
    const current = runner.current?.name;
    const canInterrupt = !current || (urgent && !DONT_INTERRUPT_FOR_FOOD.has(current));
    
    const food = pickFood(bot, urgent, false) ?? (rawOk(bot) ? pickFood(bot, urgent) : null);
    if ((urgent || bot.food <= 14) && canInterrupt && food && Date.now() - lastEatFailAt > 20_000) {
      runner.takeover('肚子餓，反射層自動吃東西', async () => {
        const msg = await eatFood(bot).catch((e) => { lastEatFailAt = Date.now(); return `吃東西失敗：${e.message}（20 秒後再試）`; });
        events.push(`[反射] ${msg}`);
      });
    }
  };

  const timer = setInterval(() => { tick().catch((e) => console.error('[reflex]', e.message)); }, 250); 

  bot.on('death', () => {
    runner.interrupt('角色死亡');
    submergedSince = null;
  });
  bot.on('end', () => clearInterval(timer));
  return () => clearInterval(timer);
}
