

import { Vec3 } from 'vec3';
import pf from 'mineflayer-pathfinder';
import { checkAbort, haltPathfinder, Interrupted, pathGoto } from '../control/runner.js';
import { tunnelTo } from './mining.js';
import { sleep } from '../util.js';

const { goals } = pf;

const DIRS = [[1, 0, '東'], [-1, 0, '西'], [0, 1, '南'], [0, -1, '北']];
export const PILLAR_BLOCKS = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff'];


const solid = (b) => b && b.boundingBox === 'block';

const WATERY = new Set(['water', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);
const passable = (b) => b && b.boundingBox === 'empty' && b.name !== 'lava' && !WATERY.has(b.name);


export function describeSurroundings(bot) {
  const o = bot.entity.position.floored();
  
  const at = (dx, dy, dz) => bot.blockAt(o.offset(dx, dy, dz));
  const sides = DIRS.map(([dx, dz, name]) => `${name}:${passable(at(dx, 0, dz)) && passable(at(dx, 1, dz)) ? '通' : at(dx, 0, dz)?.name ?? '?'}`);
  let skyGap = 0;
  for (let dy = 2; dy <= 12 && passable(at(0, dy, 0)); dy++) skyGap += 1;
  const sky = (at(0, 1, 0)?.skyLight ?? 0) > 0;
  return `腳下 ${at(0, -1, 0)?.name}，四周 ${sides.join(' ')}，頭上 ${skyGap >= 10 ? '是開闊的' : `${skyGap} 格後是 ${at(0, skyGap + 2, 0)?.name}`}，${sky ? '看得到天空' : '在地底（看不到天空）'}`;
}


async function digIfSolid(bot, pos, signal) {
  checkAbort(signal);
  const b = bot.blockAt(pos);
  if (!solid(b) || !bot.canDigBlock(b)) return solid(b) ? false : true;
  if (['lava', 'water'].includes(bot.blockAt(pos.offset(0, 1, 0))?.name)) return false; 
  await bot.tool.equipForBlock(b, {}).catch(() => {});
  await bot.dig(b);
  return true;
}


async function step(bot, dx, dz, jump = false) {
  const target = bot.entity.position.floored().offset(dx + 0.5, 0, dz + 0.5);
  await bot.lookAt(target.offset(0, 1.6, 0), true);
  bot.setControlState('forward', true);
  if (jump) bot.setControlState('jump', true);
  await sleep(jump ? 700 : 450);
  bot.clearControlStates();
  await sleep(150);
}


async function walkOut(bot, signal) {
  const o = bot.entity.position.floored();
  for (const [dx, dz, name] of DIRS) {
    checkAbort(signal);
    const feet = bot.blockAt(o.offset(dx, 0, dz));
    const head = bot.blockAt(o.offset(dx, 1, dz));
    const floor = bot.blockAt(o.offset(dx, -1, dz));
    if (passable(feet) && passable(head) && solid(floor)) {
      await step(bot, dx, dz);
      await step(bot, dx, dz);
      return `往${name}走出去`;
    }
    
    const up = bot.blockAt(o.offset(dx, 2, dz));
    if (solid(feet) && passable(head) && passable(up) && passable(bot.blockAt(o.offset(0, 2, 0)))) {
      await step(bot, dx, dz, true);
      if (bot.entity.position.y > o.y + 0.5) return `往${name}跳上去`;
    }
  }
  return null;
}


function waitUntil(bot, cond, ms) {
  if (cond()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => { bot.off('physicsTick', tick); resolve(false); }, ms);
    
    const tick = () => { if (cond()) { clearTimeout(t); bot.off('physicsTick', tick); resolve(true); } };
    bot.on('physicsTick', tick);
  });
}



export async function pillarStep(bot, signal) {
  const item = bot.inventory.items().find((i) => PILLAR_BLOCKS.includes(i.name));
  if (!item) return false;
  checkAbort(signal);
  if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand');
  const o = bot.entity.position.floored();
  if (!passable(bot.blockAt(o.offset(0, 2, 0)))) return false; 
  await bot.look(bot.entity.yaw, -Math.PI / 2, true);
  bot.clearControlStates();
  await waitUntil(bot, () => bot.entity.onGround, 1000);
  bot.setControlState('jump', true);
  const risen = await waitUntil(bot, () => bot.entity.position.y >= o.y + 1.02, 700);
  bot.setControlState('jump', false);
  if (!risen) return false;
  const ref = bot.blockAt(o.offset(0, -1, 0));
  if (!ref || ref.boundingBox !== 'block') return false;
  bot.placeBlock(ref, new Vec3(0, 1, 0)).catch(() => {});
  return waitUntil(bot, () => bot.entity.onGround && bot.entity.position.y >= o.y + 0.95, 1500);
}


async function pillarUp(bot, signal, maxBlocks = 10) {
  
  const blockItem = () => bot.inventory.items().find((i) => PILLAR_BLOCKS.includes(i.name));
  let placed = 0;
  let fails = 0;
  for (let k = 0; k < maxBlocks; k++) {
    checkAbort(signal);
    const o = bot.entity.position.floored();
    
    if (DIRS.some(([dx, dz]) => passable(bot.blockAt(o.offset(dx, 0, dz))) && passable(bot.blockAt(o.offset(dx, 1, dz))) && solid(bot.blockAt(o.offset(dx, -1, dz))))) break;
    if (!passable(bot.blockAt(o.offset(0, 2, 0)))) break; 
    if (!blockItem()) break;
    if (await pillarStep(bot, signal)) { placed += 1; fails = 0; } else if (++fails >= 3) break; 
  }
  bot.clearControlStates();
  return placed ? `墊了 ${placed} 個方塊往上爬` : null;
}


export async function towerUp(bot, n = 3, signal) {
  let placed = 0;
  for (let k = 0; k < n + 2 && placed < n; k++) {
    if (await pillarStep(bot, signal)) placed += 1;
    else if (!bot.inventory.items().some((i) => PILLAR_BLOCKS.includes(i.name)) || !passable(bot.blockAt(bot.entity.position.floored().offset(0, 2, 0)))) break;
  }
  bot.clearControlStates();
  return placed;
}


async function staircaseUp(bot, signal, maxSteps = 12) {
  
  const o0 = bot.entity.position.floored();
  
  const score = ([dx, dz]) => {
    let n = 0;
    for (let i = 1; i <= 6; i++) for (let dy = 0; dy <= 2; dy++) if (solid(bot.blockAt(o0.offset(dx * i, dy + Math.floor(i / 2), dz * i)))) n += 1;
    return n;
  };
  const [dx, dz, name] = [...DIRS].sort((a, b) => score(a) - score(b))[0];
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    checkAbort(signal);
    const o = bot.entity.position.floored();
    
    let open = 0;
    while (open < 6 && passable(bot.blockAt(o.offset(0, 2 + open, 0)))) open += 1;
    if (open >= 6 && (bot.blockAt(o.offset(0, 1, 0))?.skyLight ?? 0) >= 10) break;
    if (steps > 0 && DIRS.some(([ex, ez]) => passable(bot.blockAt(o.offset(ex, 0, ez))) && passable(bot.blockAt(o.offset(ex, 1, ez)))
      && open >= 2)) break; 
    
    const ok = await digIfSolid(bot, o.offset(0, 2, 0), signal)
      && await digIfSolid(bot, o.offset(dx, 1, dz), signal)
      && await digIfSolid(bot, o.offset(dx, 2, dz), signal);
    if (!ok) break; 
    const front = bot.blockAt(o.offset(dx, 0, dz));
    if (!solid(front)) {
      
      const item = bot.inventory.items().find((i) => PILLAR_BLOCKS.includes(i.name));
      if (item && solid(bot.blockAt(o.offset(dx, -1, dz)))) {
        await bot.equip(item, 'hand');
        await bot.placeBlock(bot.blockAt(o.offset(dx, -1, dz)), new Vec3(0, 1, 0)).catch(() => {});
      }
    }
    await step(bot, dx, dz, true);
    if (bot.entity.position.floored().y <= o.y) await step(bot, dx, dz, true);
  }
  return steps ? `往${name}挖了 ${steps} 階往上的階梯` : null;
}


const stuckHistory = new WeakMap();

function stuckCountHere(bot) {
  const here = bot.entity.position;
  const list = (stuckHistory.get(bot) ?? []).filter((x) => Date.now() - x.at < 180_000);
  stuckHistory.set(bot, list);
  return list.filter((x) => x.pos.distanceTo(here) < 4).length;
}


async function tunnelOut(bot, signal, dir) {
  const o = bot.entity.position.floored();
  const [dx, dz] = DIRS[dir % 4];
  const ok = await tunnelTo(bot, new Vec3(o.x + dx * 5, o.y, o.z + dz * 5), signal, 8).catch((e) => { if (e instanceof Interrupted) throw e; return false; });
  return ok ? `往${DIRS[dir % 4][2]}挖了一條通道出去` : null;
}


async function walkAway(bot, signal, dir) {
  const a = (dir * Math.PI) / 2 + Math.random() * 0.8;
  const p = bot.entity.position;
  const goal = new goals.GoalNearXZ(p.x + Math.cos(a) * 12, p.z + Math.sin(a) * 12, 2);
  let timer;
  try {
    await Promise.race([pathGoto(bot, goal), new Promise((_, r) => { timer = setTimeout(() => r(new Error('timeout')), 10_000); })]);
  } catch { haltPathfinder(bot); } finally { clearTimeout(timer); }
  checkAbort(signal);
  return p.distanceTo(bot.entity.position) >= 4 ? `換個地方，走到 ${p.distanceTo(bot.entity.position).toFixed(0)} 格外` : null;
}



export async function escapeStuck(bot, signal) {
  haltPathfinder(bot);
  bot.clearControlStates();
  const start = bot.entity.position.clone();
  const look = describeSurroundings(bot);
  const tries = stuckCountHere(bot); 
  (stuckHistory.get(bot) ?? []).push({ pos: start.clone(), at: Date.now() });
  const dir = tries; 
  
  const plans = tries < 2
    ? [['走出去', (b, s) => walkOut(b, s)], ['墊方塊往上', (b, s) => pillarUp(b, s)], ['挖階梯往上', (b, s) => staircaseUp(b, s)]]
    : [['挖通道出去', (b, s) => tunnelOut(b, s, dir)], ['換個地方', (b, s) => walkAway(b, s, dir)], ['挖階梯往上', (b, s) => staircaseUp(b, s)], ['往另一邊挖通道', (b, s) => tunnelOut(b, s, dir + 2)]];
  const tried = [];
  for (const [label, fn] of plans) {
    const r = await fn(bot, signal).catch((e) => { if (e instanceof Interrupted) throw e; return null; });
    if (r) {
      tried.push(r);
      if (bot.entity.position.distanceTo(start) >= 2) break;
    } else {
      tried.push(`${label}不行`);
    }
  }
  const moved = bot.entity.position.distanceTo(start);
  const p = bot.entity.position.floored();
  const note = tries >= 2 ? `這裡已經卡住 ${tries + 1} 次，所以換了方法。` : '';
  return `觀察：${look}。${note}處理：${tried.join('，')}。${moved >= 2 ? `已經移動 ${moved.toFixed(0)} 格到 (${p.x}, ${p.y}, ${p.z})` : '還是沒脫困：別再用同樣的方法，改往別的方向 go_to，或換個目標'}`;
}




export function enableAutoJump(bot) {
  if (bot.autoJump) return;
  bot.autoJump = true;
  let blockedSince = 0;
  let cooldownUntil = 0;
  
  const hop = (ms) => {
    bot.setControlState('jump', true);
    setTimeout(() => bot.setControlState('jump', false), 250);
    cooldownUntil = Date.now() + ms;
  };
  bot.on('physicsTick', () => {
    const c = bot.controlState;
    const e = bot.entity;
    if (!e || !(c.forward || c.back || c.left || c.right) || c.jump || c.sneak || !e.onGround || e.isInWater || bot.targetDigBlock) { blockedSince = 0; return; }
    if (Math.hypot(e.velocity.x, e.velocity.z) > 0.03) { blockedSince = 0; return; }
    const now = Date.now();
    if (now < cooldownUntil) return;
    blockedSince ||= now;
    
    const f = (c.forward ? 1 : 0) - (c.back ? 1 : 0);
    const s = (c.right ? 1 : 0) - (c.left ? 1 : 0);
    const yaw = e.yaw;
    const dx = -Math.sin(yaw) * f + Math.cos(yaw) * s; 
    const dz = -Math.cos(yaw) * f - Math.sin(yaw) * s;
    const len = Math.hypot(dx, dz) || 1;
    const front = e.position.offset((dx / len) * 0.8, 0, (dz / len) * 0.8).floored();
    const o = e.position.floored();
    const roomAbove = passable(bot.blockAt(o.offset(0, 2, 0)));
    const step = solid(bot.blockAt(front)) && passable(bot.blockAt(front.offset(0, 1, 0))) && passable(bot.blockAt(front.offset(0, 2, 0)));
    if (step && roomAbove && now - blockedSince >= 350) { hop(500); blockedSince = 0; return; }
    const ground = solid(bot.blockAt(front)) || solid(bot.blockAt(front.offset(0, -1, 0)));
    if (roomAbove && ground && now - blockedSince >= 1500) { hop(1500); blockedSince = 0; }
  });
}
