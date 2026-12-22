


import { Vec3 } from 'vec3';
import { checkAbort } from '../control/runner.js';
import { headInWater } from './water.js';
import { sleep } from '../util.js';

const EYE = 1.62;
export const REACH = 3.6; 


const solid = (b) => b && b.boundingBox === 'block';

const passable = (b) => b && b.boundingBox === 'empty' && b.name !== 'lava';

const UNSTABLE = new Set(['pointed_dripstone', 'scaffolding', 'powder_snow']);

const floorOk = (b) => solid(b) && !UNSTABLE.has(b.name);
const LIQUIDS = new Set(['lava', 'water', 'flowing_lava', 'flowing_water']);
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];


const eyePos = (bot) => bot.entity.position.offset(0, EYE, 0);

const center = (p) => p.offset(0.5, 0.5, 0.5);


function nextToLiquid(bot, pos) {
  return NEIGHBORS.some(([x, y, z]) => LIQUIDS.has(bot.blockAt(pos.offset(x, y, z))?.name));
}


export function safeLanding(bot, pos) {
  for (let dy = 1; dy <= 3; dy++) {
    const b = bot.blockAt(pos.offset(0, -dy, 0));
    if (!b) return false;
    if (b.name === 'lava' || b.name === 'pointed_dripstone') return false;
    if (solid(b)) return true;
  }
  return false; 
}


export async function equipToolFor(bot, block) {
  const held = bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe'));
  const needsDiamond = block.harvestTools && !Object.keys(block.harvestTools).some((id) => /^(wooden|stone|iron|golden)_pickaxe$/.test(bot.registry.items[id]?.name ?? ''));
  if (!needsDiamond && held.some((i) => /^(diamond|netherite)_pickaxe$/.test(i.name))) {
    const cheaper = held.filter((i) => /^(iron|stone)_pickaxe$/.test(i.name) && (!block.harvestTools || block.harvestTools[i.type]))
      .sort((a, b) => (a.name.startsWith('iron') ? -1 : 1) - (b.name.startsWith('iron') ? -1 : 1))[0];
    if (cheaper) { await bot.equip(cheaper, 'hand').catch(() => {}); return; }
  }
  await bot.tool.equipForBlock(block, { requireHarvest: false }).catch(() => {});
}


export function canHarvest(bot, block) {
  if (!block?.harvestTools) return true;
  return bot.inventory.items().some((i) => block.harvestTools[i.type]);
}



export function isMyFloor(bot, pos) {
  const p = bot.entity.position;
  if (pos.y !== Math.floor(p.y + 0.001) - 1) return false;
  return p.x + 0.3 > pos.x && p.x - 0.3 < pos.x + 1 && p.z + 0.3 > pos.z && p.z - 0.3 < pos.z + 1;
}


async function digBlock(bot, block, signal) {
  checkAbort(signal);
  if (!solid(block) || !bot.canDigBlock(block)) return false;
  if (nextToLiquid(bot, block.position)) return false;
  
  if (isMyFloor(bot, block.position) && !(safeLanding(bot, block.position) && safeLanding(bot, bot.entity.position.floored().offset(0, -1, 0)))) return false;
  if (headInWater(bot)) return false; 
  if (!canHarvest(bot, block)) return false; 
  await waitLanded(bot); 
  const t0 = Date.now();
  await equipToolFor(bot, block);
  const t1 = Date.now();
  let retried = false;
  await bot.dig(block, true, 'raycast').catch(() => { retried = true; return bot.dig(block); }); 
  if (process.env.DEBUG_MINING) console.log(`  [挖] ${block.name} 換工具 ${t1 - t0}ms 挖 ${Date.now() - t1}ms（預估 ${bot.digTime(block)}ms）${retried ? ' ⚠️重挖' : ''}`);
  return true;
}



function obstruction(bot, target) {
  const from = eyePos(bot);
  const c = center(target.position);
  
  const rayHit = (to) => bot.world.raycast(from, to.minus(from).normalize(), from.distanceTo(to) + 0.3);
  const faces = NEIGHBORS
    .filter(([x, y, z]) => passable(bot.blockAt(target.position.offset(x, y, z)))) 
    .map(([x, y, z]) => c.offset(x * 0.49, y * 0.49, z * 0.49))
    .sort((a, b) => from.distanceTo(a) - from.distanceTo(b));
  for (const f of faces) {
    const hit = rayHit(f);
    if (!hit || hit.position.equals(target.position)) return null; 
  }
  const hit = rayHit(faces[0] ?? c);
  if (!hit || hit.position.equals(target.position)) return null;
  return bot.blockAt(hit.position);
}


export async function digInReach(bot, target, signal) {
  for (let k = 0; k < 4; k++) {
    checkAbort(signal);
    const fresh = bot.blockAt(target.position);
    if (!fresh || fresh.type !== target.type) return true; 
    if (eyePos(bot).distanceTo(center(target.position)) > REACH) return false;
    const blocker = obstruction(bot, fresh);
    
    const dbg = (m, t) => process.env.DEBUG_MINING && console.log(`  [dig] ${m} ${((Date.now() - t) / 1000).toFixed(2)}s`);
    if (!blocker) {
      if (nextToLiquid(bot, fresh.position)) return false;
      
      
      if (isMyFloor(bot, fresh.position) && !(safeLanding(bot, fresh.position) && safeLanding(bot, bot.entity.position.floored().offset(0, -1, 0)))) return false;
      if (!canHarvest(bot, fresh) || headInWater(bot)) return false;
      await waitLanded(bot); 
      let t = Date.now();
      await equipToolFor(bot, fresh);
      dbg(`換工具（手上 ${bot.heldItem?.name}）`, t); t = Date.now();
      await bot.dig(fresh, true, 'raycast').catch((e) => { dbg(`raycast 挖失敗：${e.message}`, t); return bot.dig(fresh); });
      dbg(`挖 ${fresh.name}（預估 ${bot.digTime(fresh)}ms，onGround=${bot.entity.onGround}）`, t);
      return true;
    }
    if (process.env.DEBUG_MINING) console.log(`  [dig] 先挖擋路的 ${blocker.name}`);
    if (!(await digBlock(bot, blocker, signal))) return false;
  }
  return false;
}


async function stepToward(bot, pos, jump = false) {
  const p = center(pos);
  await bot.lookAt(new Vec3(p.x, bot.entity.position.y + EYE, p.z), true);
  bot.setControlState('forward', true);
  if (jump) bot.setControlState('jump', true);
  const start = bot.entity.position.clone();
  for (let i = 0; i < 12 && bot.entity.position.distanceTo(start) < 0.9; i++) await sleep(60);
  bot.clearControlStates();
  await sleep(80);
  await waitLanded(bot);
}


async function waitLanded(bot, maxMs = 600) {
  for (let t = 0; t < maxMs && !bot.entity.onGround && !bot.entity.isInWater; t += 50) await sleep(50);
}


export async function tunnelTo(bot, target, signal, maxSteps = 16) {
  
  const blockItem = () => bot.inventory.items().find((i) => ['cobblestone', 'dirt', 'cobbled_deepslate', 'netherrack'].includes(i.name));
  for (let step = 0; step < maxSteps; step++) {
    checkAbort(signal);
    if (eyePos(bot).distanceTo(center(target)) <= REACH) return true;
    const o = bot.entity.position.floored();
    const dx = target.x - o.x;
    const dz = target.z - o.z;
    const dy = target.y - o.y;
    const [sx, sz] = Math.abs(dx) >= Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)];
    if (sx === 0 && sz === 0) return false; 
    const front = o.offset(sx, 0, sz);
    if (dy <= -2) {
      
      if (!floorOk(bot.blockAt(front.offset(0, -2, 0))) || nextToLiquid(bot, front.offset(0, -1, 0))) return false;
      for (const p of [front.offset(0, 1, 0), front, front.offset(0, -1, 0)]) {
        const b = bot.blockAt(p);
        if (solid(b) && !(await digBlock(bot, b, signal))) return false;
      }
      
      if (!floorOk(bot.blockAt(front.offset(0, -2, 0)))) return false;
      const ts = Date.now();
      await stepToward(bot, front);
      if (process.env.DEBUG_MINING) console.log(`  [走] 往下一階 ${Date.now() - ts}ms`);
    } else if (dy >= 2) {
      
      for (const p of [o.offset(0, 2, 0), front.offset(0, 1, 0), front.offset(0, 2, 0)]) {
        const b = bot.blockAt(p);
        if (solid(b) && !(await digBlock(bot, b, signal))) return false;
      }
      if (!solid(bot.blockAt(front))) return false; 
      await stepToward(bot, front, true);
    } else {
      
      for (const p of [front.offset(0, 1, 0), front]) {
        const b = bot.blockAt(p);
        if (solid(b) && !(await digBlock(bot, b, signal))) return false;
      }
      const floor = bot.blockAt(front.offset(0, -1, 0));
      if (!floorOk(floor) && !safeLanding(bot, front)) return false; 
      if (!floorOk(floor)) {
        const item = blockItem();
        const under = bot.blockAt(front.offset(0, -2, 0));
        if (!item || !solid(under)) return false; 
        await bot.equip(item, 'hand');
        await bot.placeBlock(under, new Vec3(0, 1, 0)).catch(() => {});
      }
      if (!passable(bot.blockAt(front)) || !passable(bot.blockAt(front.offset(0, 1, 0)))) return false;
      await stepToward(bot, front);
    }
    if (bot.entity.position.floored().equals(o)) return false; 
  }
  return eyePos(bot).distanceTo(center(target)) <= REACH;
}



export function forbidDigDown(movements) {
  if (movements.__noDigDown) return movements;
  const original = movements.getMoveDown.bind(movements);
  movements.getMoveDown = (node, neighbors) => {
    const before = neighbors.length;
    original(node, neighbors);
    for (let i = neighbors.length - 1; i >= before; i--) if (neighbors[i].toBreak?.length) neighbors.splice(i, 1);
  };
  movements.__noDigDown = true;
  return movements;
}

