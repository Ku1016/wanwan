
import pf from 'mineflayer-pathfinder';
import { checkAbort, haltPathfinder, Interrupted, setProgress } from '../control/runner.js';
import { defendWithShield, equipShield, lowerShield, raiseShield, safeToStepBack } from '../body/combat.js';
import { inventoryDelta, isUnderground, FOOD_ANIMALS, HOSTILE_MOBS } from '../world/perception.js';
import { hasWeapon, normalizeName, obj, skillHelpers, sleep, underCover } from './common.js';
import { equipBestWeapon } from './equipment.js';
import { onSurface, gotoGoal } from './movement.js';
import { collectDrops } from './storage.js';
import { PILLAR_BLOCKS, towerUp } from '../body/unstuck.js';
import { inWater } from '../body/water.js';

const { goals } = pf;




export async function fightEntity(bot, target, signal, maxMs = 20_000, minHealth = 6) {
  await equipBestWeapon(bot).catch(() => {});
  
  if (HOSTILE_MOBS.has(target.name) && await equipShield(bot)) raiseShield(bot);
  const done = new Promise((r) => bot.once('stoppedAttacking', r));
  bot.pvp.attack(target);
  const abortP = new Promise((r) => signal?.addEventListener('abort', r));
  
  let onHealth;
  const lowHp = new Promise((r) => { onHealth = () => { if (bot.health <= minHealth) r(); }; bot.on('health', onHealth); });
  await Promise.race([done, sleep(maxMs), abortP, lowHp]);
  bot.off('health', onHealth);
  bot.pvp.forceStop();
  lowerShield(bot);
  haltPathfinder(bot);
  return !bot.entities[target.id] || target.isValid === false;
}




export async function fightCrowd(bot, signal, { radius = 10, maxMs = 25_000, minHealth = 6 } = {}) {
  await equipBestWeapon(bot).catch(() => {});
  const shield = await equipShield(bot);
  if (shield) raiseShield(bot); 
  let lastHit = 0;
  const end = Date.now() + maxMs;
  const IGNORE = new Set(['enderman', 'piglin_brute', 'warden']);
  const unreachable = new Set(); 
  let kills = 0;
  let current = null;
  let best = Infinity;
  let bestAt = 0;
  let reason = '附近沒有怪了';
  let hurtAt = 0;
  
  const onHurt = (e) => { if (e === bot.entity) hurtAt = Date.now(); };
  bot.on('entityHurt', onHurt);
  try {
    while (Date.now() < end) {
      if (signal?.aborted) { reason = '被中斷'; break; }
      if (bot.health <= minHealth) {
        
        const nearestFoe = Object.values(bot.entities)
          .filter((e) => HOSTILE_MOBS.has(e.name) && e.position && e.isValid !== false && e.name !== 'creeper')
          .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))[0];
        if (shield && nearestFoe && bot.entity.position.distanceTo(nearestFoe.position) < 16) {
          bot.pvp.forceStop();
          const r = await defendWithShield(bot, nearestFoe, { maxMs: 6000, signal });
          if (r.killed) kills += 1;
          reason = `生命剩 ${Math.round(bot.health)}，${r.pushed ? `舉盾衝過去打${r.killed ? '、打倒了' : ''}` : '舉盾防守後退'}${r.ran ? `、跑了 ${r.ran.toFixed(0)} 格離開它的視線` : ''}（砍了 ${r.hits} 下）`;
        } else reason = `生命剩 ${Math.round(bot.health)}，停手撤退`;
        break; 
      }
      const me = bot.entity.position;
      if (current && (!bot.entities[current.id] || current.isValid === false)) { kills += 1; current = null; }
      const foes = Object.values(bot.entities)
        .filter((e) => HOSTILE_MOBS.has(e.name) && !IGNORE.has(e.name) && !unreachable.has(e.id) && !((bot.unreachableMobs?.get(e.id) ?? 0) > Date.now()) && e.position && e.isValid !== false && me.distanceTo(e.position) <= radius)
        .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position));
      
      const creeper = foes.find((e) => e.name === 'creeper');
      if (creeper && me.distanceTo(creeper.position) < 3.5) {
        bot.pvp.forceStop();
        if (await fightCreeper(bot, creeper, signal, 4000, minHealth)) kills += 1;
        current = null;
        continue;
      }
      
      const close = foes.filter((e) => e.name !== 'creeper' && me.distanceTo(e.position) <= 6);
      if (shield && close.length >= 3) {
        bot.pvp.forceStop();
        const nearest = close[0];
        raiseShield(bot);
        await bot.lookAt(nearest.position.offset(0, (nearest.height ?? 1.8) * 0.8, 0), true).catch(() => {});
        if (me.distanceTo(nearest.position) <= 3 && Date.now() - lastHit > 650) {
          lowerShield(bot);
          bot.attack(nearest);
          lastHit = Date.now();
          await sleep(60);
          raiseShield(bot);
        } else if (safeToStepBack(bot)) {
          bot.setControlState('back', true);
          await sleep(350);
          bot.setControlState('back', false);
        } else await sleep(200);
        reason = '被圍攻，舉盾拉開距離';
        continue;
      }
      const target = foes.find((e) => e.name !== 'creeper');
      if (!target) {
        if (creeper) {
          const armed = hasWeapon(bot);
          if (armed && bot.health > 12) {
            
            bot.pvp.forceStop();
            if (await fightCreeper(bot, creeper, signal, 8000, minHealth)) { kills += 1; continue; }
          } else {
            
            const d0 = me.distanceTo(creeper.position);
            bot.pvp.forceStop();
            bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(creeper, 8)), true);
            await sleep(800);
            haltPathfinder(bot);
            if (me.distanceTo(creeper.position) > 7) { reason = '離苦力怕夠遠了'; break; }
            if (me.distanceTo(creeper.position) > d0 + 0.5) continue; 
          }
          
          if (creeper.isValid !== false && bot.entities[creeper.id]) {
            unreachable.add(creeper.id);
            (bot.unreachableMobs ??= new Map()).set(creeper.id, Date.now() + 20_000);
            reason = '苦力怕打不到也退不開（可能隔著牆），先不管它';
          }
          continue;
        }
        break;
      }
      
      if (target !== current || (Date.now() - hurtAt < 300 && target !== current) || !bot.pvp.target) {
        current = target;
        best = me.distanceTo(target.position);
        bestAt = Date.now();
        bot.pvp.attack(current);
      }
      
      const d = me.distanceTo(current.position);
      if (d < best - 0.5 || d <= 3.5) { best = Math.min(best, d); bestAt = Date.now(); }
      else if (Date.now() - bestAt > 3000) {
        unreachable.add(current.id);
        
        (bot.unreachableMobs ??= new Map()).set(current.id, Date.now() + 20_000);
        bot.pvp.forceStop();
        current = null;
        continue;
      }
      await sleep(300);
    }
  } finally {
    bot.off('entityHurt', onHurt);
    bot.pvp.forceStop();
    bot.setControlState('back', false);
    lowerShield(bot);
    haltPathfinder(bot);
  }
  if (current && (!bot.entities[current.id] || current.isValid === false)) kills += 1;
  if (unreachable.size && reason === '附近沒有怪了') reason = `有 ${unreachable.size} 隻追不到`;
  return { kills, reason };
}


export async function fightCreeper(bot, creeper, signal, maxMs = 20_000, minHealth = 6) {
  await equipBestWeapon(bot).catch(() => {});
  const end = Date.now() + maxMs;
  let closest = Infinity;
  let closestAt = Date.now();
  while (Date.now() < end && bot.entities[creeper.id] && creeper.isValid !== false && bot.health > minHealth) {
    checkAbort(signal);
    const d = bot.entity.position.distanceTo(creeper.position);
    if (d < closest - 0.5) { closest = d; closestAt = Date.now(); }
    if (d > 3.2 && Date.now() - closestAt > 3000) break; 
    if (d <= 3.2) {
      await bot.lookAt(creeper.position.offset(0, 1, 0), true);
      bot.attack(creeper);
      
      bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(creeper, 6)), true);
      await sleep(900);
      haltPathfinder(bot);
    } else {
      bot.pathfinder.setGoal(new goals.GoalFollow(creeper, 2.5), true);
      await sleep(300);
    }
  }
  haltPathfinder(bot);
  return !bot.entities[creeper.id] || creeper.isValid === false;
}




const ENDER_PILLAR = 3;
const CREEPY = 17; 


export function angryEnderman(bot, radius = 24) {
  const me = bot.entity.position;
  return Object.values(bot.entities)
    .filter((e) => e.name === 'enderman' && e.position && e.isValid !== false && e.metadata?.[CREEPY] === true && me.distanceTo(e.position) <= radius)
    .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position))[0] ?? null;
}



export async function fightEndermanFromPillar(bot, signal, { target = null, maxMs = 60_000, provoke = false } = {}) {
  let ender = target ?? angryEnderman(bot);
  if (!ender) return { killed: false, text: '附近沒有生氣的末影人' };
  const blocks = bot.inventory.items().filter((i) => PILLAR_BLOCKS.includes(i.name)).reduce((n, i) => n + i.count, 0);
  const startY = bot.entity.position.y;
  
  if (inWater(bot) || blocks < ENDER_PILLAR) {
    if (hasWeapon(bot) && bot.health > 10) {
      const killed = await fightEntity(bot, ender, signal, 25_000, 6);
      return { killed, text: `沒有方塊可以墊高（要 ${ENDER_PILLAR} 個泥土或圓石），只好直接打：${killed ? '打倒了' : '沒打倒'}` };
    }
    bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(ender, 24)), true);
    await sleep(6000);
    haltPathfinder(bot);
    return { killed: false, text: `沒有方塊可以墊高、也沒武器，先跑開（背包要留 ${ENDER_PILLAR} 個泥土或圓石，下次才能墊高打牠）` };
  }
  haltPathfinder(bot);
  const up = await towerUp(bot, ENDER_PILLAR, signal);
  if (bot.entity.position.y < startY + ENDER_PILLAR - 0.5) {
    const killed = hasWeapon(bot) && bot.health > 10 ? await fightEntity(bot, ender, signal, 25_000, 6) : false;
    return { killed, text: `頭上被擋住，只墊高了 ${up} 格${killed ? '，直接打倒了' : ''}` };
  }
  await equipBestWeapon(bot).catch(() => {});
  const end = Date.now() + maxMs;
  let hits = 0;
  let lastHit = 0;
  let calmSince = null;
  while (Date.now() < end) {
    checkAbort(signal);
    if (!bot.entities[ender.id] || ender.isValid === false) {
      const next = angryEnderman(bot, 16); 
      if (!next) break;
      ender = next;
    }
    const eye = bot.entity.position.offset(0, 1.62, 0);
    const head = ender.position.offset(0, 2.5, 0);
    
    if (provoke && ender.metadata?.[CREEPY] !== true) await bot.lookAt(head, true).catch(() => {});
    if (eye.distanceTo(head) <= 3.2 && Date.now() - lastHit > 650) {
      await bot.lookAt(head, true).catch(() => {});
      bot.attack(ender);
      hits += 1;
      lastHit = Date.now();
    }
    
    if (ender.metadata?.[CREEPY] !== true && bot.entity.position.distanceTo(ender.position) > 8) {
      calmSince ??= Date.now();
      if (Date.now() - calmSince > 5000) break;
    } else calmSince = null;
    await sleep(100);
  }
  const killed = !bot.entities[ender.id] || ender.isValid === false;
  
  await sleep(1200);
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const side = bot.entity.position.floored().offset(x, 0, z);
    if (bot.blockAt(side)?.boundingBox !== 'empty' || bot.blockAt(side.offset(0, 1, 0))?.boundingBox !== 'empty') continue;
    await bot.lookAt(side.offset(0.5, 1.6, 0.5), true).catch(() => {});
    bot.setControlState('forward', true);
    await sleep(500);
    bot.setControlState('forward', false);
    break;
  }
  await sleep(800);
  await collectDrops(bot, signal, 10).catch((e) => { if (e instanceof Interrupted) throw e; });
  return { killed, text: `墊高 ${ENDER_PILLAR} 格躲上去打末影人（牠打不到我）：${killed ? '打倒了' : '沒打倒'}，砍了 ${hits} 下` };
}




export function fightingSkills(bot, skills) {
  const { snapshot } = skillHelpers(bot);
  return {
    attack: {
      description: '攻擊附近的生物並撿起掉落物。target 填生物名稱（cow、pig、sheep、chicken、zombie…），或 nearest_hostile（最近的怪）、nearest_animal（最近可以吃的動物）。末影人 enderman 不要用 attack 打（牠會一直傳送、打人很痛）：要終界珍珠用 hunt_enderman（會先墊高 3 格，牠打不到）；不小心讓牠生氣時反射層會自動墊高打牠。殭屍化豬布林 zombified_piglin 絕對不要打（整群會圍攻）。會自動拿最好的武器。打動物可以取得食物。',
      input_schema: obj({ target: { type: 'string' } }),
      run: async ({ target }, signal) => {
        const t = normalizeName(target);
        
        const wantAnimal = FOOD_ANIMALS.has(t) || /animal|food|動物/.test(t);
        if (wantAnimal && isUnderground(bot) && !Object.values(bot.entities).some((e) => FOOD_ANIMALS.has(e.name) && bot.entity.position.distanceTo(e.position) <= 16)) {
          await onSurface(() => skills.go_to_surface.run({}, signal));
        }
        const me = bot.entity.position;
        
        const inCave = (e) => FOOD_ANIMALS.has(e.name) && !isUnderground(bot) && underCover(bot, e.position);
        const candidates = Object.values(bot.entities)
          .filter((e) => e !== bot.entity && e.position && me.distanceTo(e.position) <= 32 && !inCave(e))
          .filter((e) => (t === 'nearest_hostile' ? HOSTILE_MOBS.has(e.name) && e.name !== 'enderman'
            : /animal|food|動物/.test(t) ? FOOD_ANIMALS.has(e.name) : e.name === t))
          .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position));
        const entity = candidates[0];
        if (!entity) {
          const animals = Object.values(bot.entities).filter((e) => FOOD_ANIMALS.has(e.name) && me.distanceTo(e.position) <= 32).map((e) => e.name);
          const hint = FOOD_ANIMALS.has(t) && isUnderground(bot) ? '。你在地底，動物都在地面上：先 go_to_surface' : '';
          throw new Error(`32 格內沒有 ${t}${animals.length ? `。附近的動物：${[...new Set(animals)].join(', ')}` : ''}${hint}${wantAnimal || FOOD_ANIMALS.has(t) ? '。用 find_animals 去地面上找' : ''}`);
        }
        const before = snapshot();
        if (isUnderground(bot) && entity.position.y - bot.entity.position.y > 5) {
          throw new Error(`${entity.name} 在上面的地面（高 ${Math.round(entity.position.y - bot.entity.position.y)} 格），你在地底追不到：先 go_to_surface`);
        }
        const weapon = await equipBestWeapon(bot);
        const finished = new Promise((resolve) => bot.once('stoppedAttacking', resolve));
        bot.pvp.attack(entity);
        const timer = sleep(30_000).then(() => 'timeout');
        const abortP = new Promise((resolve) => signal?.addEventListener('abort', () => resolve('abort')));
        
        const noProgress = (async () => {
          let best = bot.entity.position.distanceTo(entity.position);
          let since = Date.now();
          while (bot.entities[entity.id]) {
            await sleep(500);
            const d = bot.entity.position.distanceTo(entity.position);
            if (d < best - 0.5 || d < 3.5) { best = Math.min(best, d); since = Date.now(); }
            if (Date.now() - since > 6000) return 'unreachable';
          }
          return 'gone';
        })();
        const r = await Promise.race([finished, timer, abortP, noProgress]);
        bot.pvp.forceStop();
        if (r === 'unreachable') { haltPathfinder(bot); throw new Error(`追不到 ${entity.name}（走不過去），換一隻或換個地方找`); }
        haltPathfinder(bot); 
        if (r === 'abort') throw new Interrupted(String(signal.reason));
        await sleep(600);
        await collectDrops(bot, signal, 8);
        const killed = !bot.entities[entity.id] || entity.isValid === false;
        return `${killed ? '擊殺' : '沒能擊殺'} ${entity.name}（武器：${weapon ?? '空手'}）。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },

    hunt_enderman: {
      timeoutMs: 150_000,
      description: '打末影人（小黑）拿終界珍珠 ender_pearl（做終界之眼要用）：先墊高 3 格站上去（末影人打不到），再看牠的頭讓牠生氣，牠走過來就往下砍牠的頭，打完跳下來撿珍珠。要 3 個以上泥土或圓石。末影人晚上在地面上比較多；不要在水邊打（牠怕水會一直傳走）。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const me = bot.entity.position;
        const target = angryEnderman(bot, 32) ?? Object.values(bot.entities)
          .filter((e) => e.name === 'enderman' && e.position && me.distanceTo(e.position) <= 32)
          .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position))[0];
        if (!target) throw new Error('32 格內沒有末影人。晚上在地面上（平原、沙漠）比較常見，到開闊的地方找');
        const before = snapshot();
        const r = await fightEndermanFromPillar(bot, signal, { target, provoke: true, maxMs: 120_000 });
        return `${r.text}。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },

    hunt_monsters: {
      timeoutMs: 150_000,
      description: '主動清理附近（24 格內）的怪物一段時間，打完撿戰利品（骨頭、線、火藥…）。有劍、生命高時用來保護據點或晚上打怪；生命低於 8 會自動收手。',
      input_schema: obj({ seconds: { type: 'integer', minimum: 10, maximum: 120 } }),
      run: async ({ seconds }, signal) => {
        if (!Object.values(bot.entities).some((e) => HOSTILE_MOBS.has(e.name) && e.name !== 'enderman' && e.position && bot.entity.position.distanceTo(e.position) <= 24)) {
          throw new Error('附近 24 格內沒有怪物，不用清怪。去做你的任務（例如挖礦、找食物）');
        }
        const end = Date.now() + seconds * 1000;
        setProgress(bot, () => ({ done: seconds - (end - Date.now()) / 1000, total: seconds }));
        const before = snapshot();
        let kills = 0;
        let reason = '時間到';
        let emptySince = null;
        const misses = new Map(); 
        while (Date.now() < end) {
          checkAbort(signal);
          if (bot.health <= 8) { reason = `生命剩 ${Math.round(bot.health)}，先收手`; break; }
          const me = bot.entity.position;
          const target = Object.values(bot.entities)
            .filter((e) => HOSTILE_MOBS.has(e.name) && e.name !== 'enderman' && e.position && me.distanceTo(e.position) <= 24 && (misses.get(e.id) ?? 0) < 2)
            .sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position))[0];
          
          if (!target) {
            emptySince ??= Date.now();
            if (Date.now() - emptySince > 3000) { reason = misses.size ? '剩下的怪都追不到' : '附近沒有怪了'; break; }
            await sleep(500);
            continue;
          }
          emptySince = null;
          if (bot.entity.position.distanceTo(target.position) > 10) {
            await gotoGoal(bot, new goals.GoalNear(target.position.x, target.position.y, target.position.z, 3), signal, 8000).catch((e) => { if (e instanceof Interrupted) throw e; });
          }
          const r = await fightCrowd(bot, signal, { radius: 12, maxMs: 20_000, minHealth: 8 });
          kills += r.kills;
          if (!r.kills && target.isValid !== false) misses.set(target.id, (misses.get(target.id) ?? 0) + 1); 
        }
        await collectDrops(bot, signal, 12);
        bot.killCount = (bot.killCount ?? 0) + kills;
        return `打倒 ${kills} 隻怪物（${reason}），生命 ${Math.round(bot.health)}/20。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },
  };
}
