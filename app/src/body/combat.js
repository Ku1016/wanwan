import { HOSTILE_MOBS } from '../world/perception.js';
import { sleep } from '../util.js';

export const hasShield = (bot) => bot.inventory.slots[45]?.name === 'shield';

export function raiseShield(bot) {
  if (!hasShield(bot) || bot.shieldUp) return;
  bot.activateItem(true);
  bot.shieldUp = true;
}

export function lowerShield(bot) {
  if (!bot.shieldUp) return;
  bot.deactivateItem();
  bot.shieldUp = false;
}

export async function equipShield(bot) {
  if (hasShield(bot)) return true;
  const shield = bot.inventory.items().find((i) => i.name === 'shield');
  if (!shield) return false;
  await bot.equip(shield, 'off-hand').catch(() => {});
  return hasShield(bot);
}


export function safeToStepBack(bot) {
  const yaw = bot.entity.yaw;
  const back = bot.entity.position.offset(Math.sin(yaw) * 1.2, 0, Math.cos(yaw) * 1.2).floored();
  const feet = bot.blockAt(back);
  const head = bot.blockAt(back.offset(0, 1, 0));
  if (!feet || !head || feet.boundingBox === 'block' || head.boundingBox === 'block') return false;
  if (['water', 'lava'].includes(feet.name)) return false;
  for (let d = 1; d <= 2; d++) if (bot.blockAt(back.offset(0, -d, 0))?.boundingBox === 'block') return true;
  return false; 
}

const RANGED = new Set(['skeleton', 'stray', 'bogged', 'pillager', 'witch', 'blaze', 'piglin']);




async function shieldPush(bot, target, { maxMs = 15_000, signal } = {}) {
  const end = Date.now() + maxMs;
  let hits = 0;
  
  const onHit = () => { hits += 1; };
  bot.on('attackedTarget', onHit);
  let best = bot.entity.position.distanceTo(target.position);
  let bestAt = Date.now();
  try {
    raiseShield(bot);
    bot.pvp.attack(target); 
    while (Date.now() < end && !signal?.aborted && target.isValid !== false && bot.entities[target.id] && bot.health > 2) {
      await sleep(250);
      const d = bot.entity.position.distanceTo(target.position);
      if (d < best - 0.5 || d <= 3.5) { best = Math.min(best, d); bestAt = Date.now(); }
      else if (Date.now() - bestAt > 4000) break; 
      if (!bot.pvp.target) bot.pvp.attack(target);
    }
  } finally {
    bot.off('attackedTarget', onHit);
    bot.pvp.forceStop();
  }
  const killed = target.isValid === false || !bot.entities[target.id];
  return { killed, hits, stuck: !killed && Date.now() < end && bot.health > 2 };
}



export async function defendWithShield(bot, target, { maxMs = 10_000, signal, safeDist = 20 } = {}) {
  if (!hasShield(bot)) return { ok: false, hits: 0 };
  
  const nearby = Object.values(bot.entities).filter((e) => HOSTILE_MOBS.has(e.name) && e.position && e.isValid !== false && bot.entity.position.distanceTo(e.position) < 12);
  if (RANGED.has(target.name) && nearby.length <= 2 && bot.health > 2) {
    const r = await shieldPush(bot, target, { signal });
    if (r.killed) return { ok: true, hits: r.hits, pushed: true, killed: true };
    if (r.stuck) { lowerShield(bot); return { ok: true, hits: r.hits, pushed: true, ran: await runOutOfSight(bot, target, signal) }; }
    return { ok: true, hits: r.hits, pushed: true };
  }
  const end = Date.now() + maxMs;
  let hits = 0;
  let lastHit = 0;
  let farthest = bot.entity.position.distanceTo(target.position);
  let progressAt = Date.now();
  let cantStepSince = null;
  try {
    raiseShield(bot);
    while (Date.now() < end && !signal?.aborted && target.isValid !== false && bot.entities[target.id]) {
      const d = bot.entity.position.distanceTo(target.position);
      if (d >= safeDist) break;
      if (d > farthest + 0.5) { farthest = d; progressAt = Date.now(); }
      
      if ((cantStepSince && Date.now() - cantStepSince > 1500) || Date.now() - progressAt > 4000) {
        lowerShield(bot);
        return { ok: true, hits, ran: await runOutOfSight(bot, target, signal) };
      }
      await bot.lookAt(target.position.offset(0, (target.height ?? 1.8) * 0.85, 0), true).catch(() => {});
      if (d <= 3 && Date.now() - lastHit > 650) {
        lowerShield(bot);
        bot.attack(target);
        hits += 1;
        lastHit = Date.now();
        await sleep(60);
        raiseShield(bot);
      } else if (safeToStepBack(bot) && (RANGED.has(target.name) ? d < safeDist : d < 6)) {
        cantStepSince = null;
        bot.setControlState('back', true);
        await sleep(300);
        bot.setControlState('back', false);
      } else {
        if (d > 3) cantStepSince ??= Date.now();
        await sleep(200);
      }
    }
  } finally {
    bot.setControlState('back', false);
  }
  return { ok: true, hits };
}


async function runOutOfSight(bot, target, signal) {
  const { goals } = (await import('mineflayer-pathfinder')).default;
  const start = bot.entity.position.clone();
  bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(target, 24)), true);
  const end = Date.now() + 6000;
  while (Date.now() < end && !signal?.aborted && target.isValid !== false) {
    await sleep(250);
    const d = bot.entity.position.distanceTo(target.position);
    const eye = bot.entity.position.offset(0, 1.6, 0);
    const blocked = bot.world?.raycast?.(eye, target.position.offset(0, 1.5, 0).minus(eye).normalize(), d);
    if (d > 20 || (blocked && blocked.position && eye.distanceTo(blocked.position) < d - 1)) break; 
  }
  try { bot.pathfinder.setGoal(null); } catch {}
  return bot.entity.position.distanceTo(start);
}



export function enableCrits(bot) {
  const pvp = bot.pvp;
  if (!pvp || pvp.critsEnabled) return;
  pvp.critsEnabled = true;
  const original = pvp.attemptAttack.bind(pvp);
  let pending = false;
  pvp.attemptAttack = function attemptAttack() {
    const target = this.target;
    if (!target || !this.wasInRange || pending) return original();
    const e = bot.entity;
    const head = bot.blockAt(e.position.offset(0, 2.3, 0));
    
    const canCrit = e.onGround && !e.isInWater && !e.isInLava && (!head || head.boundingBox === 'empty') && target.name !== 'creeper';
    if (!canCrit) return original();
    pending = true;
    this.timeToNextAttack = 1000; 
    lowerShield(bot); 
    const started = Date.now();
    bot.lookAt(target.position.offset(0, target.height * 0.8, 0), true).catch(() => {});
    bot.setControlState('sprint', false); 
    bot.setControlState('jump', true);
    setTimeout(() => bot.setControlState('jump', false), 150);
    
    const tick = () => {
      const falling = !bot.entity.onGround && bot.entity.velocity.y < -0.05;
      const gaveUp = Date.now() - started > 700 || this.target !== target || target.isValid === false;
      if (!falling && !gaveUp) return;
      bot.off('physicsTick', tick);
      pending = false;
      if (this.target !== target || target.isValid === false) return;
      
      if (bot.entity.position.distanceTo(target.position) > 3.0) {
        setTimeout(() => { if (this.target) raiseShield(bot); }, 50);
        this.timeToNextAttack = 2;
        return;
      }
      bot.attack(target);
      bot.emit('attackedTarget');
      if (falling) bot.critHits = (bot.critHits ?? 0) + 1;
      setTimeout(() => { if (this.target) raiseShield(bot); }, 80); 
      this.timeToNextAttack = this.meleeAttackRate.getTicks(bot);
    };
    bot.on('physicsTick', tick);
  };
}
