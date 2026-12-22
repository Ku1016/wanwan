

import { Vec3 } from 'vec3';
import { sleep } from '../util.js';


const WATERISH = new Set(['water', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);

export const isWaterBlock = (b) => !!b && (WATERISH.has(b.name) || b.getProperties?.().waterlogged === true);

const isAir = (b) => !!b && (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air');

const passable = (b) => !!b && b.boundingBox === 'empty' && !isWaterBlock(b) && b.name !== 'lava';
const DANGER = new Set(['lava', 'magma_block', 'fire', 'campfire', 'cactus', 'sweet_berry_bush', 'powder_snow']);


export function headInWater(bot) {
  return isWaterBlock(bot.blockAt(bot.entity.position.offset(0, 1.62, 0)));
}


export function inWater(bot) {
  return !!bot.entity?.isInWater || headInWater(bot) || isWaterBlock(bot.blockAt(bot.entity.position));
}


export function openWaterAbove(bot, maxUp = 14) {
  const p = bot.entity.position.floored();
  for (let dy = 2; dy <= maxUp; dy++) {
    const b = bot.blockAt(p.offset(0, dy, 0));
    if (!b) return false;
    if (isAir(b)) return true;
    if (!isWaterBlock(b)) return false;
  }
  return false;
}


export function airLevel(bot) {
  const p = bot.entity.position.floored();
  for (let dy = 0; dy <= 12; dy++) if (!isWaterBlock(bot.blockAt(p.offset(0, dy, 0)))) return p.y + dy;
  return p.y;
}



export function findShore(bot, radius = 24, { exclude = null } = {}) {
  const me = bot.entity.position;
  const o = me.floored();
  const top = airLevel(bot);
  let best = null;
  let bestScore = Infinity;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (Math.abs(dx) + Math.abs(dz) > radius * 1.5) continue;
      for (let dy = 4; dy >= -6; dy--) {
        const ground = bot.blockAt(o.offset(dx, dy, dz));
        if (!ground || ground.boundingBox !== 'block' || isWaterBlock(ground) || DANGER.has(ground.name) || ground.name.endsWith('_leaves')) continue;
        const a1 = bot.blockAt(o.offset(dx, dy + 1, dz));
        const a2 = bot.blockAt(o.offset(dx, dy + 2, dz));
        if (!passable(a1) || !passable(a2)) continue;
        const stand = ground.position.offset(0, 1, 0);
        if (exclude?.has(`${stand.x},${stand.y},${stand.z}`)) break;
        const climb = stand.y - top; 
        const score = me.distanceTo(stand.offset(0.5, 0, 0.5)) + (climb > 0 ? 30 * climb : 0);
        if (score < bestScore) { bestScore = score; best = stand; }
        break;
      }
    }
  }
  return best; 
}


export async function swimTo(bot, target, { signal, maxMs = 20_000, until } = {}) {
  const end = Date.now() + maxMs;
  const t0 = Date.now();
  let lastPos = bot.entity.position.clone();
  let stuckSince = Date.now();
  try {
    while (Date.now() < end && !signal?.aborted) {
      if (until?.()) return true;
      
      if (!inWater(bot) && bot.entity.onGround && Date.now() - t0 > 300) return true;
      const me = bot.entity.position;
      const flat = Math.hypot(target.x + 0.5 - me.x, target.z + 0.5 - me.z);
      if (flat < 0.8 && !inWater(bot)) return true;
      await bot.lookAt(new Vec3(target.x + 0.5, me.y + (headInWater(bot) ? 1.5 : 0.3), target.z + 0.5), true).catch(() => {});
      bot.setControlState('jump', true);
      bot.setControlState('forward', flat > 0.4);
      bot.setControlState('sprint', flat > 3 && !headInWater(bot));
      await sleep(150);
      
      if (me.distanceTo(lastPos) > 0.3) { lastPos = me.clone(); stuckSince = Date.now(); }
      else if (Date.now() - stuckSince > 2500) {
        bot.setControlState(Math.random() < 0.5 ? 'left' : 'right', true);
        await sleep(400);
        bot.setControlState('left', false);
        bot.setControlState('right', false);
        stuckSince = Date.now();
      }
    }
    return !inWater(bot);
  } finally {
    for (const c of ['forward', 'sprint', 'left', 'right']) bot.setControlState(c, false);
    if (!inWater(bot)) bot.setControlState('jump', false);
  }
}

const HAND_OK = new Set(['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'mud', 'sand', 'red_sand', 'gravel', 'clay', 'moss_block', 'mycelium', 'farmland', 'dirt_path', 'snow_block', 'snow']);

const canDigNow = (bot, b) => !!b && b.boundingBox === 'block' && bot.canDigBlock(b)
  && (HAND_OK.has(b.name) || !b.harvestTools || bot.inventory.items().some((i) => b.harvestTools[i.type]));


async function digStepAndClimb(bot, shore, signal) {
  const me = bot.entity.position;
  const top = airLevel(bot);
  const dx = Math.sign(Math.round(shore.x + 0.5 - me.x));
  const dz = dx === 0 ? Math.sign(Math.round(shore.z + 0.5 - me.z)) : 0;
  if (!dx && !dz) return false;
  const front = me.floored().offset(dx, 0, dz);
  let dug = 0;
  
  for (const y of [top + 1, top]) {
    if (signal?.aborted) return false;
    const b = bot.blockAt(new Vec3(front.x, y, front.z));
    if (b && b.boundingBox === 'block') {
      if (!canDigNow(bot, b)) return false;
      await bot.tool?.equipForBlock(b).catch(() => {});
      if (await bot.dig(b).then(() => true, () => false)) dug += 1;
    }
  }
  if (!dug) return false;
  return swimTo(bot, new Vec3(front.x, top, front.z), { signal, maxMs: 6000 });
}

const PLATFORM_BLOCKS = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'sand', 'gravel', 'oak_planks', 'spruce_planks', 'birch_planks'];

const platformBlocks = (bot) => bot.inventory.items().filter((i) => PLATFORM_BLOCKS.includes(i.name) || i.name.endsWith('_planks'));


export async function buildPlatform(bot, signal) {
  const blocks = () => platformBlocks(bot);
  const have = blocks().reduce((n, i) => n + i.count, 0);
  const top = airLevel(bot);
  
  const o = bot.entity.position.floored();
  let floorY = null;
  for (let y = o.y; y >= o.y - 10; y--) {
    const b = bot.blockAt(new Vec3(o.x, y, o.z));
    if (b && b.boundingBox === 'block') { floorY = y; break; }
  }
  if (floorY === null || have < top - floorY) return null; 
  
  bot.setControlState('jump', false);
  bot.setControlState('sneak', true);
  for (let i = 0; i < 25 && !bot.entity.onGround && !signal?.aborted; i++) await sleep(200);
  bot.setControlState('sneak', false);
  const col = bot.entity.position.floored();
  const at = (y) => bot.blockAt(new Vec3(col.x, y, col.z));
  
  const pillarTop = () => { for (let y = top - 1; y >= floorY; y--) if (at(y)?.boundingBox === 'block') return y; return floorY; };
  
  const placeOn = async (baseY) => {
    const item = blocks()[0];
    if (!item) return false;
    await bot.equip(item, 'hand').catch(() => {});
    return bot.placeBlock(at(baseY), new Vec3(0, 1, 0)).then(() => true, () => false);
  };
  let placed = 0;
  
  const end = Date.now() + 25_000;
  while (Date.now() < end && !signal?.aborted && pillarTop() < top - 2 && blocks().length) {
    bot.setControlState('jump', true);
    await bot.look(bot.entity.yaw, -Math.PI / 2, true);
    await sleep(120);
    const baseY = pillarTop();
    if (bot.entity.position.y - (baseY + 1) >= 1.0 && at(baseY + 1)?.boundingBox !== 'block') {
      if (await placeOn(baseY)) placed += 1;
    }
  }
  
  if (pillarTop() === top - 2 && blocks().length) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const side = new Vec3(col.x + dx, top - 1, col.z + dz);
      if (!isWaterBlock(bot.blockAt(side))) continue;
      await swimTo(bot, side, { signal, maxMs: 3000, until: () => Math.hypot(bot.entity.position.x - (side.x + 0.5), bot.entity.position.z - (side.z + 0.5)) < 0.45 });
      await bot.lookAt(new Vec3(col.x + 0.5, top - 1, col.z + 0.5), true).catch(() => {});
      if (await placeOn(top - 2)) { placed += 1; break; }
    }
  }
  bot.setControlState('jump', false);
  
  if (at(top - 1)?.boundingBox === 'block') await swimTo(bot, new Vec3(col.x, top, col.z), { signal, maxMs: 5000 });
  const q = bot.entity.position.floored();
  return placed && !inWater(bot) ? `附近沒有岸，往下墊了 ${placed} 個方塊蓋了一個小平台站上去 (${q.x}, ${q.y}, ${q.z})` : placed ? `墊了 ${placed} 個方塊但還沒站上去` : null;
}


export async function swimToShore(bot, { signal, maxMs = 40_000 } = {}) {
  const end = Date.now() + maxMs;
  const tried = new Set();
  const notes = [];
  
  if (inShaft(bot)) {
    const climbed = await climbShaft(bot, { signal });
    if (climbed) notes.push(climbed);
    if (!inWater(bot)) return notes.join('，') || '爬出來了';
  }
  while (Date.now() < end && inWater(bot) && !signal?.aborted) {
    const shore = findShore(bot, 24, { exclude: tried }) ?? findShore(bot, 40, { exclude: tried });
    if (!shore) break;
    tried.add(`${shore.x},${shore.y},${shore.z}`);
    if (await swimTo(bot, shore, { signal, maxMs: 10_000 })) {
      const q = bot.entity.position;
      return `${notes.length ? `${notes.join('，')}，` : ''}游上岸了 (${Math.floor(q.x)}, ${Math.floor(q.y)}, ${Math.floor(q.z)})`;
    }
    
    if (await digStepAndClimb(bot, shore, signal)) {
      const q = bot.entity.position;
      return `岸太高，挖了一個台階爬上岸 (${Math.floor(q.x)}, ${Math.floor(q.y)}, ${Math.floor(q.z)})`;
    }
    notes.push(`(${shore.x}, ${shore.z}) 那邊上不去，換一段岸`);
    if (tried.size >= 3) break;
  }
  if (!inWater(bot)) return '上岸了';
  const plat = await buildPlatform(bot, signal);
  if (plat) return plat;
  
  const a = Math.random() * Math.PI * 2;
  const p = bot.entity.position;
  await swimTo(bot, new Vec3(Math.floor(p.x + Math.cos(a) * 20), p.y, Math.floor(p.z + Math.sin(a) * 20)), { signal, maxMs: 8000 });
  return `${notes.join('，') || '附近看不到能上去的岸'}，也沒有方塊可以墊，先往一個方向游一段`;
}



export function findAirPath(bot, maxDist = 20, maxNodes = 6000) {
  const start = bot.entity.position.offset(0, 1.2, 0).floored(); 
  
  const key = (p) => `${p.x},${p.y},${p.z}`;
  
  const swimmable = (b) => !!b && (isWaterBlock(b) || b.boundingBox === 'empty') && b.name !== 'lava';
  const prev = new Map([[key(start), null]]);
  const queue = [start];
  const dirs = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]; 
  while (queue.length && prev.size < maxNodes) {
    const cur = queue.shift();
    const b = bot.blockAt(cur);
    
    if (cur !== start && b && b.boundingBox === 'empty' && !isWaterBlock(b)) {
      const path = [];
      for (let p = cur; p; p = prev.get(key(p))) path.unshift(p);
      path.shift();
      return path;
    }
    for (const [dx, dy, dz] of dirs) {
      const n = cur.offset(dx, dy, dz);
      if (prev.has(key(n)) || n.distanceTo(start) > maxDist) continue;
      if (!swimmable(bot.blockAt(n))) continue;
      prev.set(key(n), cur);
      queue.push(n);
    }
  }
  return null;
}


export async function followSwimPath(bot, path, { maxMs = 15_000, signal, abortIf } = {}) {
  const end = Date.now() + maxMs;
  let i = 0;
  try {
    while (Date.now() < end && i < path.length && !signal?.aborted) {
      if (!headInWater(bot)) return true;
      if (abortIf?.(path.length - i)) return false; 
      const head = bot.entity.position.offset(0, 1.2, 0);
      const node = path[i];
      const target = node.offset(0.5, 0.5, 0.5);
      
      if (head.distanceTo(target) < 0.7) { i += 1; continue; }
      const dy = target.y - head.y;
      await bot.lookAt(new Vec3(target.x, bot.entity.position.y + 1.2 + dy * 0.5, target.z), true).catch(() => {});
      const flat = Math.hypot(target.x - head.x, target.z - head.z);
      bot.setControlState('forward', flat > 0.3);
      bot.setControlState('jump', dy > 0.25);
      bot.setControlState('sneak', dy < -0.4);
      await sleep(120);
    }
    return !headInWater(bot);
  } finally {
    for (const c of ['forward', 'sneak']) bot.setControlState(c, false);
    bot.setControlState('jump', headInWater(bot) ? false : inWater(bot));
  }
}


export function inShaft(bot) {
  const p = bot.entity.position.floored();
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => bot.blockAt(p.offset(dx, 1, dz))?.boundingBox === 'block');
}


async function stairStep(bot, signal) {
  const p = bot.entity.position.floored();
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (signal?.aborted) return false;
    const step = bot.blockAt(p.offset(dx, 0, dz)); 
    if (!step || step.boundingBox !== 'block') continue;
    const need = [p.offset(0, 2, 0), p.offset(dx, 1, dz), p.offset(dx, 2, dz)].map((v) => bot.blockAt(v));
    if (need.some((b) => b && b.boundingBox === 'block' && !canDigNow(bot, b))) continue; 
    if (need.some((b) => b && (b.name === 'lava' || isWaterBlock(b)))) continue;
    for (const b of need) {
      if (b && b.boundingBox === 'block') {
        await bot.tool?.equipForBlock(b).catch(() => {});
        await bot.dig(bot.blockAt(b.position)).catch(() => {});
      }
    }
    const y0 = bot.entity.position.y;
    await bot.lookAt(p.offset(dx + 0.5, 1.5, dz + 0.5), true).catch(() => {});
    bot.setControlState('forward', true);
    bot.setControlState('jump', true);
    await sleep(500);
    bot.setControlState('forward', false);
    bot.setControlState('jump', false);
    await sleep(200);
    if (bot.entity.position.y > y0 + 0.5) return true;
  }
  return false;
}


export async function climbShaft(bot, { signal, maxMs = 30_000 } = {}) {
  const blocks = () => platformBlocks(bot);
  const start = bot.entity.position.y;
  const end = Date.now() + maxMs;
  const col = bot.entity.position.floored();
  const at = (y) => bot.blockAt(new Vec3(col.x, y, col.z));
  
  const highestBelow = () => { for (let y = Math.floor(bot.entity.position.y) - 1; y > col.y - 12; y--) if (at(y)?.boundingBox === 'block') return y; return null; };
  
  const sideExit = () => {
    const p = bot.entity.position.floored();
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
      const f = bot.blockAt(p.offset(dx, 0, dz));
      const h = bot.blockAt(p.offset(dx, 1, dz));
      const g = bot.blockAt(p.offset(dx, -1, dz));
      return f?.boundingBox === 'empty' && !isWaterBlock(f) && h?.boundingBox === 'empty' && !isWaterBlock(h) && g?.boundingBox === 'block';
    });
  };
  let placed = 0;
  let stairs = 0;
  let stuckRounds = 0;
  try {
    while (Date.now() < end && !signal?.aborted && stuckRounds < 4) {
      if (!inWater(bot) && sideExit()) break; 
      const y0 = bot.entity.position.y;
      const ceiling = bot.blockAt(bot.entity.position.floored().offset(0, 2, 0));
      const blockedAbove = ceiling?.boundingBox === 'block';
      if (blocks().length && !blockedAbove) {
        
        const item = blocks()[0];
        await bot.equip(item, 'hand').catch(() => {});
        const canPlace = () => {
          const base = highestBelow();
          return base !== null && bot.entity.position.y - (base + 1) >= 0.9 && at(base + 1)?.boundingBox !== 'block' ? base : null;
        };
        if (inWater(bot)) {
          
          
          const p = bot.entity.position.floored();
          const wall = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => bot.blockAt(p.offset(dx, 1, dz))?.boundingBox === 'block');
          if (wall) await bot.lookAt(p.offset(wall[0] + 0.5, 1.6, wall[1] + 0.5), true).catch(() => {});
          bot.setControlState('forward', !!wall);
          bot.setControlState('jump', true);
          for (let t = 0; t < 8; t++) {
            await sleep(80);
            const base = canPlace();
            if (base !== null) {
              if (await bot.placeBlock(at(base), new Vec3(0, 1, 0)).then(() => true, () => false)) placed += 1;
              break;
            }
          }
          bot.setControlState('forward', false);
        } else {
          await bot.look(bot.entity.yaw, -Math.PI / 2, true);
          bot.setControlState('jump', true);
          await sleep(330); 
          const base = canPlace(); 
          if (base !== null && await bot.placeBlock(at(base), new Vec3(0, 1, 0)).then(() => true, () => false)) placed += 1;
          bot.setControlState('jump', false);
          await sleep(120);
        }
      } else if (bot.entity.onGround && !inWater(bot)) {
        
        if (await stairStep(bot, signal)) stairs += 1;
      } else if (blockedAbove && canDigNow(bot, ceiling)) {
        await bot.tool?.equipForBlock(ceiling).catch(() => {});
        await bot.dig(ceiling).catch(() => {});
      } else {
        bot.setControlState('jump', true);
        await sleep(250);
      }
      stuckRounds = bot.entity.position.y > y0 + 0.3 ? 0 : stuckRounds + 1;
    }
  } finally {
    bot.setControlState('jump', false);
  }
  const rose = bot.entity.position.y - start;
  const how = [placed ? `墊了 ${placed} 個方塊` : '', stairs ? `挖了 ${stairs} 階階梯` : ''].filter(Boolean).join('、');
  return how ? `在窄井裡${how}，往上爬了 ${rose.toFixed(0)} 格` : null;
}
