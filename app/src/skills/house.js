


import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { checkAbort, Interrupted, setProgress } from '../control/runner.js';
import { canHarvest } from '../body/mining.js';
import { findItem, invCount, isEmpty, isSolid, obj, sleep } from './common.js';
import { ensureTorches, findOrPlace, placeAt } from './building.js';
import { goNear, gotoGoal } from './movement.js';

const { goals } = pf;








const WOODS = ['spruce', 'dark_oak', 'cherry', 'oak', 'birch', 'jungle', 'acacia', 'mangrove', 'pale_oak', 'crimson', 'warped'];
const DARK = new Set(['spruce', 'dark_oak', 'mangrove', 'crimson']);

const STONES = ['stone_bricks', 'cobblestone', 'cobbled_deepslate', 'deepslate_bricks', 'polished_andesite', 'stone', 'mossy_cobblestone', 'andesite'];
const ZH = {
  spruce: '雲杉', dark_oak: '深色橡木', cherry: '櫻花木', oak: '橡木', birch: '白樺', jungle: '叢林木', acacia: '相思木', mangrove: '紅樹林木',
  pale_oak: '蒼白橡木', crimson: '緋紅木', warped: '扭曲木', stone_bricks: '石磚', cobblestone: '圓石', cobbled_deepslate: '深板岩圓石',
  deepslate_bricks: '深板岩磚', polished_andesite: '磨製安山岩', stone: '石頭', mossy_cobblestone: '青苔圓石', andesite: '安山岩',
};
const logOf = (w) => (['crimson', 'warped'].includes(w) ? `${w}_stem` : `${w}_log`);
const zhBlock = (name) => {
  const w = WOODS.find((x) => name === `${x}_planks` || name === logOf(x));
  if (w) return `${ZH[w]}${name.endsWith('_planks') ? '木板' : '原木'}`;
  return ZH[name] ?? name;
};




const SIZES = { small: { a: 2, wallH: 3 }, large: { a: 3, wallH: 4 } };



export function houseLayout(size = 'small') {
  const { a, wallH } = SIZES[size] ?? SIZES.small;
  const out = [];
  const isDoor = (dx, dy, dz) => dx === 0 && dz === a && dy < 2;
  const isWindow = (dx, dy, dz) => {
    if (size === 'large') {
      if (dy < 1 || dy > 2) return false;
      if (dz === a) return Math.abs(dx) === 2; 
      return (Math.abs(dx) === a && Math.abs(dz) <= 1) || (dz === -a && Math.abs(dx) <= 1); 
    }
    return dy === 1 && ((Math.abs(dx) === a && dz === 0) || (dz === -a && dx === 0)); 
  };
  for (let dx = -a; dx <= a; dx++) for (let dz = -a; dz <= a; dz++) out.push({ dx, dy: -1, dz, part: 'floor' });
  for (let dy = 0; dy < wallH; dy++) {
    for (let dx = -a; dx <= a; dx++) for (let dz = -a; dz <= a; dz++) {
      if (Math.abs(dx) !== a && Math.abs(dz) !== a) continue; 
      if (isDoor(dx, dy, dz)) continue;
      const part = Math.abs(dx) === a && Math.abs(dz) === a ? 'pillar' : isWindow(dx, dy, dz) ? 'window' : 'wall';
      out.push({ dx, dy, dz, part });
    }
  }
  
  
  for (let k = 0; k <= a; k++) {
    const y = wallH + k;
    for (let dz = -(a - k - 1); dz <= a - k - 1; dz++) for (const dx of [-a, a]) out.push({ dx, dy: y, dz, part: 'gable' });
    
    const rows = [...new Set(k === 0 ? [a, a + 1] : [a + 1 - k, a - k])].filter((d) => d >= 0);
    for (const d of rows) for (const sign of d === 0 ? [1] : [-1, 1]) for (let dx = -a; dx <= a; dx++) out.push({ dx, dy: y, dz: sign * d, part: 'roof' });
  }
  return { a, wallH, cells: out, door: { dx: 0, dz: a } };
}





export function designHouse(bot, size = 'small') {
  const { cells } = houseLayout(size);
  const n = (part) => cells.filter((c) => c.part === part).length;
  const need = { floor: n('floor'), pillar: n('pillar'), wall: n('wall') + n('gable'), window: n('window'), roof: n('roof') };
  const DOOR_PLANKS = 6;
  
  const panes = invCount(bot, 'glass_pane') + Math.floor(invCount(bot, 'glass') / 6) * 16;
  const window = panes >= need.window ? 'glass_pane' : invCount(bot, 'glass') >= need.window ? 'glass' : null;
  if (!window) need.wall += need.window;

  const woods = WOODS.filter((w) => invCount(bot, logOf(w)) || invCount(bot, `${w}_planks`));
  const stones = STONES.filter((st) => invCount(bot, st));
  const mats = [...woods.map((w) => ({ wood: w })), ...stones.map((st) => ({ stone: st }))];
  
  const feasible = ({ pillar, wall, roof, floor }) => {
    for (const w of woods) {
      const planks = (wall.wood === w ? need.wall + (invCount(bot, `${w}_door`) ? 0 : DOOR_PLANKS) : 0)
        + (roof.wood === w ? need.roof : 0) + (floor.wood === w ? need.floor : 0);
      const logs = (pillar === w ? need.pillar : 0) + Math.ceil(Math.max(0, planks - invCount(bot, `${w}_planks`)) / 4);
      if (logs > invCount(bot, logOf(w))) return false;
    }
    for (const st of stones) {
      const k = (wall.stone === st ? need.wall : 0) + (roof.stone === st ? need.roof : 0) + (floor.stone === st ? need.floor : 0);
      if (k > invCount(bot, st)) return false;
    }
    return true;
  };
  
  const pref = (m) => (m.wood ? (WOODS.length - WOODS.indexOf(m.wood)) * 0.05 : (STONES.length - STONES.indexOf(m.stone)) * 0.03);
  const score = ({ pillar, wall, roof, floor }) => (wall.wood ? 3 : 0) + (floor.stone ? 2 : 0)
    + ((roof.wood ?? roof.stone) !== (wall.wood ?? wall.stone) ? 3 : 0) + (roof.stone || DARK.has(roof.wood) ? 1 : 0)
    + (pillar !== wall.wood ? 0.5 : 0) + pref(wall) + pref(roof) * 0.5;
  let best = null;
  for (const pillar of woods.filter((w) => invCount(bot, logOf(w)) >= need.pillar)) {
    for (const wall of mats) for (const roof of mats) for (const floor of mats) {
      const combo = { pillar, wall, roof, floor };
      if (!feasible(combo)) continue;
      const sc = score(combo);
      if (!best || sc > best.sc) best = { ...combo, sc };
    }
  }
  const name = (m) => (m ? (m.wood ? `${m.wood}_planks` : m.stone) : null);
  const missing = [];
  if (!best) {
    missing.push(`柱子要同一種原木 ${need.pillar} 個`);
    missing.push(`牆要同一種木頭 ${Math.ceil((need.wall + DOOR_PLANKS) / 4)} 個原木（${need.wall + DOOR_PLANKS} 個木板，含門），或同一種石頭 ${need.wall} 個`);
    missing.push(`屋頂要 ${need.roof} 個木板（約 ${Math.ceil(need.roof / 4)} 個原木，跟牆不同種的深色木頭最好看）或 ${need.roof} 個圓石`);
    missing.push(`地板要 ${need.floor} 個圓石（或石磚）`);
  }
  const wallWood = best?.wall.wood ?? null;
  const anyDoor = WOODS.find((w) => invCount(bot, `${w}_door`));
  return {
    size, need, missing,
    parts: { floor: name(best?.floor), pillar: best ? logOf(best.pillar) : null, wall: name(best?.wall), window, roof: name(best?.roof), gable: name(best?.wall) },
    door: wallWood ? `${wallWood}_door` : anyDoor ? `${anyDoor}_door` : null,
    wallWood, roofWood: best?.roof.wood ?? null, floorWood: best?.floor.wood ?? null,
  };
}


function describeDesign(d) {
  const p = d.parts;
  const bits = [`${zhBlock(p.wall)}牆`, `${zhBlock(p.pillar)}柱子`, `${zhBlock(p.floor)}地板`, `${zhBlock(p.roof)}人字屋頂`];
  if (p.window) bits.push(`${d.need.window} 扇玻璃窗`);
  return bits.join('、');
}




function groundAt(bot, x, z, fromY) {
  for (let y = fromY + 4; y >= fromY - 8; y--) {
    const b = bot.blockAt(new Vec3(x, y, z));
    if (b && b.boundingBox === 'block' && !/_log$|_leaves$|_stem$/.test(b.name)) return y;
  }
  return null;
}


function findSite(bot, a) {
  const me = bot.entity.position.floored();
  let best = null;
  for (let ox = -8; ox <= 8; ox += 2) for (let oz = -8; oz <= 8; oz += 2) {
    const g0 = groundAt(bot, me.x + ox, me.z + oz, me.y);
    if (g0 === null) continue;
    let cost = Math.hypot(ox, oz) * 0.3; 
    for (let dx = -a - 1; dx <= a + 1; dx++) for (let dz = -a - 1; dz <= a + 1; dz++) {
      const x = me.x + ox + dx, z = me.z + oz + dz;
      const g = groundAt(bot, x, z, g0);
      if (g === null) { cost += 6; continue; }
      cost += Math.abs(g - g0) * 2;
      const top = bot.blockAt(new Vec3(x, g + 1, z));
      if (top && /water|lava/.test(top.name)) cost += 20;
      for (let dy = 1; dy <= 4; dy++) if (/_log$|_leaves$/.test(bot.blockAt(new Vec3(x, g + dy, z))?.name ?? '')) cost += 0.5; 
    }
    if (!best || cost < best.cost) best = { cost, pos: new Vec3(me.x + ox, g0 + 1, me.z + oz) };
  }
  return best;
}




async function prepareMaterials(bot, skills, d, signal) {
  const craft = (item, count) => skills.craft_item.run({ item, count }, signal).catch((e) => { if (e instanceof Interrupted) throw e; });
  const want = {};
  const add = (name, k) => { if (name) want[name] = (want[name] ?? 0) + k; };
  add(d.parts.wall, d.need.wall);
  add(d.parts.roof, d.need.roof);
  add(d.parts.floor, d.need.floor);
  for (const [name, k] of Object.entries(want)) {
    if (!name.endsWith('_planks')) continue;
    const short = k + (d.wallWood && name === `${d.wallWood}_planks` && !invCount(bot, d.door) ? 6 : 0) - invCount(bot, name);
    if (short > 0) await craft(name, short);
  }
  if (d.door && !invCount(bot, d.door)) await craft(d.door, 1);
  if (d.parts.window === 'glass_pane' && invCount(bot, 'glass_pane') < d.need.window) await craft('glass_pane', d.need.window - invCount(bot, 'glass_pane'));
  await ensureTorches(bot).catch(() => 0);
}


async function wallTorch(bot, refPos, face, signal) {
  const ref = bot.blockAt(refPos);
  const spot = bot.blockAt(refPos.plus(face));
  if (!isSolid(ref) || !isEmpty(spot)) return false;
  if (!(await ensureTorches(bot).catch(() => 0))) return false;
  await goNear(bot, refPos.plus(face), 3, signal, 6000).catch((e) => { if (e instanceof Interrupted) throw e; });
  await bot.equip(findItem(bot, (i) => i.name === 'torch'), 'hand').catch(() => {});
  return bot.placeBlock(ref, face).then(() => true, () => false);
}


export async function buildHouse(bot, skills, signal, size = 'small') {
  if (!SIZES[size]) size = 'small';
  const d = designHouse(bot, size);
  if (d.missing.length) {
    const tip = size === 'large' ? '，或先蓋 size=small' : '';
    throw new Error(`材料不夠蓋一間好看的房子（不蓋泥土屋）：${d.missing.join('；')}。先 collect_block 砍同一種樹的原木（例如 spruce_log）、挖 stone 拿圓石${tip}。緊急躲避用 build_shelter`);
  }
  const { a, wallH, cells } = houseLayout(size);
  
  const site = findSite(bot, a);
  if (!site) throw new Error('附近 8 格內找不到能蓋房子的平地（都是水或懸崖）：走到平坦的草地再試');
  if (bot.entity.position.floored().distanceTo(site.pos) > 1) {
    await gotoGoal(bot, new goals.GoalBlock(site.pos.x, site.pos.y, site.pos.z), signal, 20_000).catch((e) => { if (e instanceof Interrupted) throw e; });
  }
  const o = bot.entity.position.floored();
  const at = (c) => o.offset(c.dx, c.dy, c.dz);
  await prepareMaterials(bot, skills, d, signal);
  setProgress(bot, () => ({ done: 0, total: 1 })); 

  let placed = 0;
  let failed = 0;
  
  
  const stepOff = async (pos) => {
    const feet = bot.entity.position.floored();
    if (!(pos.x === feet.x && pos.z === feet.z && pos.y >= feet.y - 1 && pos.y <= feet.y + 1)) return;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const p = feet.offset(dx, 0, dz);
      if (isSolid(bot.blockAt(p.offset(0, -1, 0))) && isEmpty(bot.blockAt(p)) && isEmpty(bot.blockAt(p.offset(0, 1, 0)))) {
        await gotoGoal(bot, new goals.GoalBlock(p.x, p.y, p.z), signal, 4000).catch((e) => { if (e instanceof Interrupted) throw e; });
        return;
      }
    }
  };
  const put = async (pos, name) => {
    checkAbort(signal);
    const cur = bot.blockAt(pos);
    if (cur?.name === name) return;
    await stepOff(pos);
    if (bot.entity.position.offset(0, 1.62, 0).distanceTo(pos.offset(0.5, 0.5, 0.5)) > 4.2) {
      await goNear(bot, pos, 3, signal, 6000).catch((e) => { if (e instanceof Interrupted) throw e; });
    }
    if (cur && !isEmpty(cur)) {
      if (!bot.canDigBlock(cur) || !canHarvest(bot, cur)) { failed += 1; return; }
      await bot.tool?.equipForBlock(cur, {}).catch(() => {});
      await bot.dig(cur).catch(() => {});
    }
    if (!invCount(bot, name)) throw new Error(`${zhBlock(name)} 用完了（已經放了 ${placed} 個）：補材料後再 build_house 一次，會從缺的地方接著蓋`);
    if (await placeAt(bot, pos, name).catch(() => false)) placed += 1;
    else failed += 1;
  };

  
  for (let dy = 0; dy <= wallH + a + 1; dy++) {
    for (let dx = -a; dx <= a; dx++) for (let dz = -a - 1; dz <= a + 1; dz++) {
      checkAbort(signal);
      const b = bot.blockAt(o.offset(dx, dy, dz));
      if (!b || isEmpty(b) || !bot.canDigBlock(b) || !canHarvest(bot, b)) continue;
      if (bot.entity.position.offset(0, 1.62, 0).distanceTo(b.position.offset(0.5, 0.5, 0.5)) > 4.2) {
        await goNear(bot, b.position, 3, signal, 6000).catch((e) => { if (e instanceof Interrupted) throw e; });
      }
      await bot.tool?.equipForBlock(b, {}).catch(() => {});
      await bot.dig(b).catch(() => {});
    }
  }
  await gotoGoal(bot, new goals.GoalBlock(o.x, o.y, o.z), signal, 8000).catch((e) => { if (e instanceof Interrupted) throw e; });

  
  const material = (c) => (c.part === 'window' ? d.parts.window ?? d.parts.wall : d.parts[c.part]);
  setProgress(bot, () => ({ done: cells.filter((c) => bot.blockAt(at(c))?.name === material(c)).length, total: cells.length })); 
  for (const c of cells) {
    if (c.part === 'floor' && !isSolid(bot.blockAt(at(c).offset(0, -1, 0)))) await put(at(c).offset(0, -1, 0), d.parts.floor).catch((e) => { if (e instanceof Interrupted) throw e; });
    await put(at(c), material(c));
  }
  
  for (const c of cells.filter((x) => bot.blockAt(at(x))?.name !== material(x))) await put(at(c), material(c)).catch((e) => { if (e instanceof Interrupted) throw e; });

  
  let torches = 0;
  for (const dx of [-1, 1]) if (await wallTorch(bot, o.offset(dx, 2, a), new Vec3(0, 0, 1), signal)) torches += 1; 
  for (const dx of [-(a - 1), a - 1]) if (await wallTorch(bot, o.offset(dx, 2, -a), new Vec3(0, 0, 1), signal)) torches += 1; 
  let door = '沒有門';
  if (d.door && invCount(bot, d.door)) {
    await gotoGoal(bot, new goals.GoalBlock(o.x, o.y, o.z), signal, 8000).catch(() => {});
    await bot.equip(findItem(bot, (i) => i.name === d.door), 'hand');
    if (await bot.placeBlock(bot.blockAt(o.offset(0, -1, a)), new Vec3(0, 1, 0)).then(() => true, () => false)) door = `${ZH[d.door.replace(/_door$/, '')] ?? ''}木門`;
  }
  let bed = '';
  const bedItem = bot.inventory.items().find((i) => i.name.endsWith('_bed'));
  if (bedItem) {
    await gotoGoal(bot, new goals.GoalBlock(o.x, o.y, o.z), signal, 8000).catch(() => {});
    bed = await findOrPlace(bot, '_bed', bedItem.name, signal, 0).then((r) => (r.block ? '，床放好了' : ''), () => '');
  }
  await sleep(200);
  const holes = cells.filter((c) => bot.blockAt(at(c))?.name !== material(c)).length;
  const why = [d.wallWood && DARK.has(d.wallWood) ? '深色木頭配石頭地基最溫暖' : null, d.roofWood && d.roofWood !== d.wallWood ? '屋頂換一種顏色比較有層次' : null,
    !d.parts.window ? '還沒有玻璃，窗戶先用牆補起來（燒沙子做玻璃後可以再開窗）' : null].filter(Boolean).join('；');
  return `在 (${o.x}, ${o.y}, ${o.z}) 蓋好${size === 'large' ? '大' : '小'}房子：${describeDesign(d)}（${why || '材料統一、看起來整齊'}）。`
    + `放了 ${placed} 個方塊${holes ? `，還有 ${holes} 格沒蓋好` : '，整間完整'}。門：${door}，火把 ${torches} 支${bed}。記得用 mark_place 記成「家」`;
}




export function houseSkills(bot, skills) {
  return {
    build_house: {
      timeoutMs: 900_000, 
      description: '蓋一間好看的房子：會先在附近找最平的地、照背包材料設計——同一種木板當牆、原木當四角柱子、石頭地板、跟牆不同顏色的人字屋頂、對稱的玻璃窗、同木種的門、門口兩支火把。木頭不夠就蓋石頭小屋；材料不夠會告訴你還缺多少（不會用泥土湊）。size=small：5×5（牆高 3，約 24 個原木＋80 個圓石；屋頂也用木頭的話約 38 個原木＋25 個圓石）；size=large：7×7（牆高 4，3 格寬大窗，約 36 個原木＋155 個圓石）。蓋好用 mark_place 記成「家」。',
      input_schema: obj({ size: { type: 'string', enum: ['small', 'large'], description: 'small＝5×5 小屋，large＝7×7 大房子（預設 small）' } }, []),
      run: async ({ size } = {}, signal) => buildHouse(bot, skills, signal, size),
    },
  };
}
