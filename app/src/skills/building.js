
import { checkAbort, Interrupted } from '../control/runner.js';
import { canHarvest } from '../body/mining.js';
import { isDark, lightLevel } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { countWhere, FACES, findItem, invCount, isEmpty, isSolid, normalizeName, obj, sleep } from './common.js';
import { goNear } from './movement.js';





export async function placeAt(bot, pos, itemName) {
  const target = bot.blockAt(pos);
  if (!isEmpty(target)) return false;
  for (const f of FACES) {
    const ref = bot.blockAt(pos.plus(f));
    if (!isSolid(ref)) continue;
    if (bot.heldItem?.name !== itemName) {
      const item = findItem(bot, (i) => i.name === itemName);
      if (!item) throw new Error(`背包裡沒有 ${itemName}`);
      await bot.equip(item, 'hand');
    }
    await bot.placeBlock(ref, f.scaled(-1));
    return true;
  }
  return false;
}



async function placeNearby(bot, itemName) {
  if (!findItem(bot, (i) => i.name === itemName)) throw new Error(`背包裡沒有 ${itemName}`);
  const base = bot.entity.position.floored();
  
  const isSelf = (p) => p.x === base.x && p.z === base.z && (p.y === base.y || p.y === base.y + 1);
  
  const placedOk = (pos) => {
    const b = bot.blockAt(pos);
    const ok = b && (b.name === itemName || (itemName.endsWith('_bed') && b.name.endsWith('_bed')));
    if (ok) {
      const kind = itemName.endsWith('_bed') ? 'bed' : itemName;
      if (['crafting_table', 'furnace', 'chest', 'bed'].includes(kind)) bot.memory?.remember('world', kind, pos);
    }
    return ok;
  };
  const candidates = [];
  for (let r = 1; r <= 2; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      for (const dy of [0, 1, -1]) candidates.push(base.offset(dx, dy, dz));
    }
  }
  
  const tryAt = async (pos) => {
    if (isSelf(pos) || !isEmpty(bot.blockAt(pos))) return false;
    const ok = await placeAt(bot, pos, itemName).catch(() => false);
    return ok && placedOk(pos);
  };
  
  for (const pos of candidates) {
    if (isSolid(bot.blockAt(pos.offset(0, -1, 0))) && await tryAt(pos)) return bot.blockAt(pos);
  }
  
  for (const pos of candidates) if (await tryAt(pos)) return bot.blockAt(pos);
  
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const pos = base.offset(dx, 0, dz);
    const b = bot.blockAt(pos);
    if (!isSolid(b) || !bot.canDigBlock(b) || !canHarvest(bot, b) || !isSolid(bot.blockAt(pos.offset(0, -1, 0)))) continue;
    await bot.tool.equipForBlock(b, {}).catch(() => {});
    await bot.dig(b).catch(() => {});
    if (await tryAt(pos)) return bot.blockAt(pos);
  }
  throw new Error(`身邊找不到可以放 ${itemName} 的空位`);
}



export async function findOrPlace(bot, blockName, itemName, signal, radius = 32) {
  
  const matchName = (n) => (blockName.startsWith('_') ? n.endsWith(blockName) : n === blockName);
  const ids = Object.values(bot.registry.blocksByName).filter((b) => matchName(b.name)).map((b) => b.id);
  const me = bot.entity.position;
  const kind = blockName.startsWith('_') ? blockName.slice(1) : blockName;
  
  
  const seen = bot.findBlocks({ matching: ids, maxDistance: 6, count: 4 });
  const remembered = (bot.memory?.nearest('world', kind, me, 6) ?? []).map((p) => new Vec3(p.x, p.y, p.z));
  const candidates = [...seen, ...remembered]
    .filter((p, i, arr) => arr.findIndex((q) => q.distanceTo(p) < 1) === i)
    .sort((a2, b2) => me.distanceTo(a2) - me.distanceTo(b2));
  for (const pos of candidates.slice(0, 2)) {
    const block = bot.blockAt(pos);
    if (!block || !matchName(block.name)) { bot.memory?.forget('world', kind, pos); continue; }
    
    if (me.offset(0, 1.62, 0).distanceTo(block.position.offset(0.5, 0.5, 0.5)) <= 4.5) return { block, placed: false };
    try {
      await goNear(bot, block.position, 3, signal, 5_000);
      return { block, placed: false };
    } catch (e) {
      if (e instanceof Interrupted) throw e; 
    }
  }
  
  const matchItem = (i) => (itemName.startsWith('_') ? i.name.endsWith(itemName) : i.name === itemName);
  if (!findItem(bot, matchItem) && blockName === 'crafting_table') {
    const reg = bot.registry.itemsByName;
    const planks = countWhere(bot, (n) => n.endsWith('_planks'));
    const log = findItem(bot, (i) => i.name.endsWith('_log'));
    if (planks < 4 && log) {
      const r = bot.recipesFor(reg[log.name.replace(/_log$/, '_planks')].id, null, 1, null)[0];
      if (r) await bot.craft(r, 1);
    }
    const r = bot.recipesFor(reg.crafting_table.id, null, 1, null)[0];
    if (r) await bot.craft(r, 1);
  }
  if (findItem(bot, matchItem)) {
    const block = await placeNearby(bot, findItem(bot, matchItem).name);
    
    if (block && bot.slowClicks) await sleep(600);
    return { block, placed: true };
  }
  
  for (const p of (bot.memory?.nearest('world', kind, me, radius) ?? []).slice(0, 1)) {
    const block = bot.blockAt(new Vec3(p.x, p.y, p.z));
    if (!block || !matchName(block.name)) continue;
    try {
      await goNear(bot, block.position, 3, signal, 15_000);
      return { block, placed: false };
    } catch (e) {
      if (e instanceof Interrupted) throw e;
    }
  }
  return { block: null, placed: false };
}




export async function ensureTorches(bot) {
  if (invCount(bot, 'torch')) return invCount(bot, 'torch');
  const reg = bot.registry.itemsByName;
  if (!invCount(bot, 'coal') && !invCount(bot, 'charcoal')) return 0;
  if (!invCount(bot, 'stick')) {
    const r = bot.recipesFor(reg.stick.id, null, 1, null)[0];
    if (!r) return 0;
    await bot.craft(r, 1);
  }
  const r = bot.recipesFor(reg.torch.id, null, 1, null)[0];
  if (r) await bot.craft(r, 1);
  return invCount(bot, 'torch');
}


const torchIds = (bot) => ['torch', 'wall_torch'].map((n) => bot.registry.blocksByName[n].id);


export function torchNearby(bot, radius = 12) {
  return !!bot.findBlock({ matching: torchIds(bot), maxDistance: radius });
}


export async function placeTorch(bot) {
  if (!(await ensureTorches(bot))) throw new Error('沒有火把，也沒有煤炭／木炭可以做（火把 = coal + stick）。先做木鎬挖 coal_ore，或用熔爐把原木燒成木炭；在那之前別再插火把了');
  const torch = findItem(bot, (i) => i.name === 'torch');
  await bot.equip(torch, 'hand');
  const o = bot.entity.position.floored();
  const spots = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  
  const tryPlace = async (ref, face) => {
    try {
      await bot.placeBlock(ref, face);
      return true;
    } catch {
      return false;
    }
  };
  for (const [dx, dz] of spots) { 
    const pos = o.offset(dx, 0, dz);
    const below = bot.blockAt(pos.offset(0, -1, 0));
    if (isEmpty(bot.blockAt(pos)) && isSolid(below) && await tryPlace(below, new Vec3(0, 1, 0))) return pos;
  }
  for (const [dx, dz] of spots.slice(1, 5)) { 
    const wall = bot.blockAt(o.offset(dx, 1, dz));
    if (isSolid(wall) && isEmpty(bot.blockAt(o.offset(0, 1, 0))) && await tryPlace(wall, new Vec3(-dx, 0, -dz))) return o.offset(0, 1, 0);
  }
  throw new Error('身邊找不到可以插火把的位置');
}


export async function autoTorch(bot) {
  if (!isDark(bot) || torchNearby(bot)) return null;
  try {
    const pos = await placeTorch(bot);
    return `在 (${pos.x}, ${pos.y}, ${pos.z}) 插了火把`;
  } catch {
    return null;
  }
}




const FACE_DIRS = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(1, 0, 0)];


function rayTo(bot, point) {
  const eye = bot.entity.position.offset(0, bot.entity.eyeHeight, 0);
  return bot.world.raycast(eye, point.minus(eye).normalize(), 6);
}


async function useBucket(bot, bucketName, want) {
  const before = invCount(bot, want);
  const item = findItem(bot, (i) => i.name === bucketName);
  if (bot.heldItem?.name !== bucketName) await bot.equip(item, 'hand');
  bot.activateItem(); 
  for (let t = 0; t < 15; t++) {
    await sleep(100);
    if (invCount(bot, want) > before) return true;
  }
  return false;
}


export async function fillBucket(bot, liquid, signal) {
  const full = `${liquid}_bucket`;
  if (!invCount(bot, 'bucket')) throw new Error(`沒有空水桶 bucket：用 craft_item 做一個（3 個鐵錠）${invCount(bot, full) ? `；背包已經有 ${full} 了，要用就 pour_bucket` : ''}`);
  if (liquid === 'water' && /nether/.test(bot.game?.dimension ?? '')) throw new Error('地獄沒有水（水一倒就蒸發），要舀水回主世界');
  const id = bot.registry.blocksByName[liquid].id;
  
  const sources = bot.findBlocks({ matching: (b) => b.type === id && Number(b.getProperties?.().level ?? b.metadata) === 0, useExtraInfo: true, maxDistance: 32, count: 16 });
  if (!sources.length) throw new Error(`附近 32 格內找不到${liquid === 'water' ? '水' : '岩漿'}的源頭（流動的${liquid === 'water' ? '水' : '岩漿'}舀不起來）：先 explore 找${liquid === 'water' ? '河、湖、海' : '岩漿池（地底 y -54 附近常見）'}`);
  for (const pos of sources.slice(0, 6)) {
    checkAbort(signal);
    await goNear(bot, pos, 3, signal, 20_000).catch((e) => { if (e instanceof Interrupted) throw e; });
    const aim = pos.offset(0.5, 0.9, 0.5); 
    const hit = rayTo(bot, aim);
    if (hit && !hit.position.equals(pos) && hit.boundingBox === 'block') continue; 
    if (bot.entity.position.offset(0, bot.entity.eyeHeight, 0).distanceTo(aim) > 4.5) continue;
    await bot.lookAt(aim, true);
    if (await useBucket(bot, 'bucket', full)) return `在 (${pos.x}, ${pos.y}, ${pos.z}) 舀了一桶${liquid === 'water' ? '水' : '岩漿'}，背包有 ${invCount(bot, full)} 個 ${full}`;
  }
  throw new Error(`走到${liquid === 'water' ? '水' : '岩漿'}旁邊了但舀不起來（對不準或被方塊擋住）：換個位置再試，或先挖開擋在中間的方塊`);
}


export async function pourBucket(bot, target, signal) {
  const bucket = findItem(bot, (i) => i.name === 'water_bucket' || i.name === 'lava_bucket');
  if (!bucket) throw new Error('背包沒有裝滿的水桶：先用 fill_bucket 去舀水');
  if (bucket.name === 'water_bucket' && /nether/.test(bot.game?.dimension ?? '')) throw new Error('地獄倒水會直接蒸發，沒用');
  const t = new Vec3(Math.floor(target.x), Math.floor(target.y), Math.floor(target.z));
  const at = bot.blockAt(t);
  if (at && at.boundingBox === 'block') throw new Error(`(${t.x}, ${t.y}, ${t.z}) 是實心的 ${at.name}，倒不進去：要倒在空氣、水或岩漿那一格`);
  await goNear(bot, t, 3, signal, 20_000).catch((e) => { if (e instanceof Interrupted) throw e; });
  checkAbort(signal);
  const feet = bot.entity.position.floored();
  if (feet.equals(t) || feet.offset(0, 1, 0).equals(t)) throw new Error('自己就站在要倒的那一格：退開一格再倒（不然會被淹到）');
  
  for (const f of [new Vec3(0, -1, 0), ...FACE_DIRS.filter((d) => d.y !== -1)]) {
    const ref = t.plus(f);
    const refBlock = bot.blockAt(ref);
    if (!isSolid(refBlock)) continue;
    const aim = ref.offset(0.5, 0.5, 0.5).plus(f.scaled(-0.5)); 
    if (bot.entity.position.offset(0, bot.entity.eyeHeight, 0).distanceTo(aim) > 4.5) continue;
    const hit = rayTo(bot, aim);
    if (!hit || !hit.position.equals(ref) || !hit.position.plus(FACE_DIRS[hit.face] ?? new Vec3(0, 0, 0)).equals(t)) continue;
    await bot.lookAt(aim, true);
    if (await useBucket(bot, bucket.name, 'bucket')) {
      await sleep(300);
      const now = bot.blockAt(t)?.name ?? '?';
      return `把 ${bucket.name} 倒在 (${t.x}, ${t.y}, ${t.z})，現在那裡是 ${now}${bucket.name === 'water_bucket' ? '（要收回來就對同一格 fill_bucket）' : ''}`;
    }
  }
  throw new Error(`對不準 (${t.x}, ${t.y}, ${t.z})：它旁邊沒有看得到的實心方塊可以當倒水的面，換一個旁邊有地面或牆的位置`);
}




export function buildingSkills(bot) {
  return {
    place_block: {
      description: '把背包裡的方塊（工作台、熔爐、箱子、火把、泥土…）放在自己身邊。',
      input_schema: obj({ item: { type: 'string' } }),
      run: async ({ item }) => {
        const n = normalizeName(item);
        if (/bucket$/.test(n)) throw new Error(`水桶不是方塊：舀水用 fill_bucket，倒水用 pour_bucket`);
        if (!invCount(bot, n)) throw new Error(`背包裡沒有 ${n}`);
        const placed = await placeNearby(bot, n);
        return `已在 (${placed.position.x}, ${placed.position.y}, ${placed.position.z}) 放下 ${placed.name}`;
      },
    },

    fill_bucket: {
      description: '用空水桶 bucket 舀起附近的水（liquid=water）或岩漿（lava）：自己找最近的源頭方塊、走過去對準舀起來，背包會多一個 water_bucket／lava_bucket。要先有空水桶（3 個鐵錠合成）。',
      input_schema: obj({ liquid: { type: 'string', enum: ['water', 'lava'] } }),
      run: async ({ liquid }, signal) => fillBucket(bot, liquid, signal),
      timeoutMs: 60_000,
    },

    pour_bucket: {
      description: '把背包裡的 water_bucket（或 lava_bucket）倒在指定座標那一格（要是空氣、水或岩漿），倒完變回空水桶。做黑曜石：站在離岩漿 2 格以上，把水倒在岩漿源頭旁邊（同高或高一格），水流到岩漿源頭上就會變黑曜石，再對倒水那格 fill_bucket 把水收回來。地獄裡水會蒸發。',
      input_schema: obj({ x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' } }),
      run: async (pos, signal) => pourBucket(bot, pos, signal),
      timeoutMs: 45_000,
    },

    place_torch: {
      description: '在身邊插一支火把照亮周圍（防止怪物在附近生成）。背包沒有火把會自動用 coal/charcoal + stick 做。在地底或晚上很暗時使用；挖礦時也會自動插。',
      input_schema: obj({}),
      run: async () => {
        const pos = await placeTorch(bot);
        await sleep(300);
        return `在 (${pos.x}, ${pos.y}, ${pos.z}) 插了火把，現在亮度 ${lightLevel(bot)}，剩 ${invCount(bot, 'torch')} 支火把`;
      },
    },
  };
}
