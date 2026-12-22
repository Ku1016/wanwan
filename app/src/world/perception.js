
import { config } from '../config.js';
import { isBotName } from '../util.js';

export const HOSTILE_MOBS = new Set([
  'zombie', 'husk', 'drowned', 'zombie_villager', 'skeleton', 'stray', 'bogged',
  'spider', 'cave_spider', 'creeper', 'witch', 'enderman', 'slime', 'phantom',
  'pillager', 'vindicator', 'evoker', 'ravager', 'silverfish', 'blaze', 'ghast',
  'magma_cube', 'wither_skeleton', 'piglin_brute', 'hoglin', 'zoglin', 'breeze',
  'guardian', 'elder_guardian', 'vex', 'endermite', 'shulker', 'warden', 'creaking',
]);


export const FOOD_ANIMALS = new Set(['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom', 'cod', 'salmon']);


const INTERESTING_BLOCKS = [
  '_log', 'stone', 'cobblestone', 'deepslate', 'coal_ore', 'iron_ore', 'copper_ore', 'gold_ore',
  'diamond_ore', 'redstone_ore', 'lapis_ore', 'obsidian', 'sand', 'gravel', 'clay', 'water', 'lava',
  'crafting_table', 'furnace', 'chest', '_bed', 'sweet_berry_bush', 'wheat', 'hay_block',
  'pumpkin', 'melon', 'sugar_cane',
];
const SCAN_LIMIT = 64;


export function isNight(timeOfDay) {
  return timeOfDay >= 12542 && timeOfDay <= 23460;
}


export function countItems(items) {
  const counts = {};
  for (const it of items) counts[it.name] = (counts[it.name] ?? 0) + it.count;
  return counts;
}


export function inventoryDelta(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  const parts = [];
  for (const n of names) {
    const d = (after[n] ?? 0) - (before[n] ?? 0);
    if (d) parts.push(`${d > 0 ? '+' : ''}${d} ${n}`);
  }
  return parts.length ? parts.join(', ') : '背包沒有變化';
}


export function formatInventory(items) {
  const counts = countItems(items);
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return '（空）';
  return entries.map(([n, c]) => `${n}×${c}`).join(', ');
}


const fmtPos = (p) => `(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})`;


const matchesGroup = (frag, name) => (frag.startsWith('_') ? name.endsWith(frag) : name === frag || name.endsWith(`_${frag}`));


export function isInterestingBlock(name) {
  return INTERESTING_BLOCKS.some((frag) => matchesGroup(frag, name));
}


function blockGroups(bot) {
  bot._blockGroups ??= INTERESTING_BLOCKS.map((frag) => ({
    label: frag.replace(/^_/, ''),
    ids: Object.values(bot.registry.blocksByName).filter((b) => matchesGroup(frag, b.name)).map((b) => b.id),
  })).filter((g) => g.ids.length);
  return bot._blockGroups;
}


export function scanBlocks(bot, radius = config.scanRadius) {
  const me = bot.entity.position;
  const result = {};
  for (const { label, ids } of blockGroups(bot)) {
    const positions = bot.findBlocks({ matching: ids, maxDistance: radius, count: SCAN_LIMIT });
    if (!positions.length) continue;
    let nearest = null;
    for (const pos of positions) {
      const dist = me.distanceTo(pos);
      if (!nearest || dist < nearest.dist) nearest = { pos, dist };
    }
    nearest.name = bot.blockAt(nearest.pos)?.name ?? label;
    result[label] = { count: positions.length, nearest };
  }
  return result;
}


export function nearbyEntities(bot, radius = 24) {
  const me = bot.entity.position;
  const list = [];
  for (const e of Object.values(bot.entities)) {
    if (e === bot.entity || !e.position) continue;
    const dist = me.distanceTo(e.position);
    if (dist > radius) continue;
    const name = e.name ?? e.username ?? e.type;
    let kind = 'other';
    if (e.type === 'player') kind = 'player';
    else if (HOSTILE_MOBS.has(e.name)) kind = 'hostile';
    else if (FOOD_ANIMALS.has(e.name)) kind = 'food_animal';
    else if (e.name === 'item') kind = 'dropped_item';
    list.push({ entity: e, name: e.type === 'player' ? `player:${e.username}` : name, kind, dist });
  }
  return list.sort((a, b) => a.dist - b.dist);
}


export function nearestHostile(bot, radius) {
  return nearbyEntities(bot, radius).find((e) => e.kind === 'hostile') ?? null;
}


export function lightLevel(bot) {
  const pos = bot.entity.position.floored();
  const b = bot.blockAt(pos);
  if (!b || b.light === undefined) return 15;
  let skyLight = b.skyLight ?? 15;
  
  if (skyLight === 0 && (b.light ?? 0) === 0) {
    let open = true;
    for (let dy = 1; dy <= 40 && open; dy++) {
      const above = bot.blockAt(pos.offset(0, dy, 0));
      if (!above) { open = pos.y + dy > 319; break; } 
      if (above.boundingBox === 'block' || above.name === 'water') open = false;
    }
    if (open) skyLight = 15;
  }
  const sky = isNight(bot.time?.timeOfDay ?? 0) ? Math.max(0, skyLight - 11) : skyLight;
  
  let torchLight = 0;
  const torchIds = ['torch', 'wall_torch', 'lantern', 'glowstone', 'jack_o_lantern'].map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined);
  const torch = bot.findBlock({ matching: torchIds, maxDistance: 8 });
  if (torch) {
    const d = Math.abs(torch.position.x - pos.x) + Math.abs(torch.position.y - pos.y) + Math.abs(torch.position.z - pos.z);
    torchLight = Math.max(0, 14 - d);
  }
  return Math.max(b.light ?? 0, sky, torchLight);
}


export const isDark = (bot) => lightLevel(bot) < 7;


export function isEnclosed(bot) {
  const o = bot.entity.position.floored();
  const solid = (dx, dy, dz) => bot.blockAt(o.offset(dx, dy, dz))?.boundingBox === 'block';
  const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  return sides.every(([dx, dz]) => solid(dx, 0, dz) && solid(dx, 1, dz)) && solid(0, 2, 0);
}


export function playerLines(bot) {
  const me = bot?.entity?.position;
  const others = Object.values(bot?.players ?? {}).filter((p) => p.username !== bot.username && !isBotName(p.username)); 
  if (!others.length) return '  （沒有其他玩家在線上）';
  return others.map((p) => {
    const where = p.entity && me ? `距離 ${me.distanceTo(p.entity.position).toFixed(0)} 格，位置 ${fmtPos(p.entity.position)}` : '太遠看不到';
    return `  - ${p.username}${p.gamemode === 3 ? '（旁觀者模式，正在看你）' : ''}：${where}${bot.companion?.follow === p.username ? '，你正在跟著他' : ''}`;
  }).join('\n');
}



const skyColumns = new Map();
export function skyOpen(bot, pos) {
  const key = `${pos.x},${pos.z}`;
  let c = skyColumns.get(key);
  if (!c || Date.now() - c.at > 10_000) {
    let top = -Infinity;
    for (let y = 319; y > -64; y--) {
      const b = bot.blockAt(new pos.constructor(pos.x, y, pos.z));
      if (!b) { top = Infinity; break; } 
      if (b.boundingBox === 'block' || b.name === 'water' || b.name === 'lava') { top = y; break; }
    }
    if (skyColumns.size > 20_000) skyColumns.clear();
    skyColumns.set(key, c = { top, at: Date.now() });
  }
  return pos.y + 1 > c.top;
}


export function isUnderground(bot) {
  const pos = bot.entity.position.floored();
  const overworld = /overworld/.test(String(bot.game?.dimension ?? 'overworld'));
  
  if (overworld && pos.y < 40 && !bot.entity.isInWater) return true;
  
  
  const top = overworld ? 319 - pos.y : 24;
  let solid = 0;
  for (let dy = 2; dy <= top; dy++) {
    const b = bot.blockAt(pos.offset(0, dy, 0));
    if (!b) return solid >= 1 && pos.y + dy <= 319;
    if (b.boundingBox !== 'block') continue;
    if (/leaves|_log|_wood|_planks|glass/.test(b.name)) continue;
    solid += 1;
    if (solid >= 3) return true; 
  }
  return false;
}



const PERCH_IGNORE = new Set(['enderman', 'piglin_brute', 'warden']);
export function perchedInDanger(bot) {
  const perch = bot.perch;
  if (!perch || !bot.entity) return false;
  if (bot.entity.position.y < perch.y - 0.5) { bot.perch = null; return false; }
  const foe = Object.values(bot.entities).some((e) => HOSTILE_MOBS.has(e.name) && !PERCH_IGNORE.has(e.name) && e.position && e.isValid !== false
    && bot.entity.position.distanceTo(e.position) <= 16);
  if (foe) { perch.clearSince = null; return true; }
  perch.clearSince ??= Date.now();
  if (Date.now() - perch.clearSince > 8000) { bot.perch = null; return false; }
  return true;
}


export function hazards(bot) {
  const o = bot.entity.position.floored();
  const out = [];
  const lava = bot.findBlock({ matching: bot.registry.blocksByName.lava.id, maxDistance: 5 });
  if (lava) out.push(`旁邊有岩漿 (${lava.position.x}, ${lava.position.y}, ${lava.position.z})`);
  const cliff = [[1, 0, '東'], [-1, 0, '西'], [0, 1, '南'], [0, -1, '北']].filter(([dx, dz]) => {
    for (let dy = 1; dy <= 4; dy++) if (bot.blockAt(o.offset(dx, -dy, dz))?.boundingBox !== 'empty') return false;
    return true;
  }).map(([, , n]) => n);
  if (cliff.length) out.push(`${cliff.join('、')}邊是懸崖（掉下去會摔傷）`);
  return out;
}


const hasFood = (bot) => bot.inventory.items().some((i) => bot.registry.foodsByName?.[i.name] && !['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish'].includes(i.name));


const hp = (bot) => (Number.isFinite(bot.health) ? Math.round(bot.health) : '?');
const food = (bot) => bot.food ?? '?';


function pickaxeLine(bot) {
  const picks = bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe'));
  if (!picks.length) return ['⛏️ 沒有鎬子'];
  const info = picks.map((i) => {
    const max = bot.registry.items[i.type]?.maxDurability ?? 0;
    const left = max ? max - (i.durabilityUsed ?? 0) : null;
    return { name: i.name, left, max };
  }).sort((a, b) => (b.left ?? 0) - (a.left ?? 0));
  const text = info.map((p) => (p.left == null ? p.name : `${p.name} ${p.left}/${p.max}`)).join('、');
  const low = info.every((p) => p.left != null && p.left < 30);
  return [`⛏️ ${text}${low ? '（快壞了！先做備用的）' : ''}`];
}


export function statusLine(bot) {
  const t = bot.time?.timeOfDay ?? 0;
  const hostile = nearestHostile(bot, 16);
  return [
    `HP ${hp(bot)}/20`,
    `飢餓 ${food(bot)}/20`,
    `位置 ${fmtPos(bot.entity.position)}`,
    `${isNight(t) ? '夜晚' : '白天'}(${t})`,
    hostile ? `⚠️ ${hostile.name} 距離 ${hostile.dist.toFixed(1)}` : '附近無敵怪',
    ...(isEnclosed(bot) ? ['🏠 在封閉的避難所裡'] : []),
    ...(isDark(bot) ? [`🌑 暗（亮度 ${lightLevel(bot)}）`] : []),
    ...hazards(bot).map((h) => `⚠️ ${h}`),
    ...(bot.food <= 8 && !hasFood(bot) ? ['🍖 很餓而且沒有食物，先去打動物（cow、pig、sheep、chicken）！'] : []),
    ...pickaxeLine(bot),
    ...(bot.entity.isInWater ? [`💧 在水中，氧氣 ${bot.oxygenLevel ?? '?'}/20`] : []),
    ...(bot.furnaceJobs ?? []).map((j) => (Date.now() >= j.readyAt ? `🔥 ${j.count} 個 ${j.output} 燒好了` : `🔥 熔爐燒 ${j.output} 中（${Math.round((j.readyAt - Date.now()) / 1000)} 秒）`)),
  ].join(' | ') + `\n[背包] ${formatInventory(bot.inventory.items())}`;
}


export function observe(bot) {
  const t = bot.time?.timeOfDay ?? 0;
  const pos = bot.entity.position;
  const blocks = scanBlocks(bot);
  const ents = nearbyEntities(bot);
  const below = bot.blockAt(pos.offset(0, -1, 0));
  const held = bot.heldItem ? bot.heldItem.name : '空手';
  const armor = [5, 6, 7, 8].map((s) => bot.inventory.slots[s]?.name).filter(Boolean);

  const blockLines = Object.entries(blocks)
    .sort((a, b) => a[1].nearest.dist - b[1].nearest.dist)
    .slice(0, 12)
    .map(([label, r]) => {
      const count = r.count >= SCAN_LIMIT ? `${SCAN_LIMIT}+` : r.count;
      const which = r.nearest.name !== label ? `（最近的是 ${r.nearest.name}）` : '';
      return `  - ${label}: ${count} 個${which}，最近 ${fmtPos(r.nearest.pos)} 距離 ${r.nearest.dist.toFixed(0)}`;
    });

  const entLines = ents.slice(0, 8).map(
    (e) => `  - ${e.name} [${e.kind}] 距離 ${e.dist.toFixed(1)} 位置 ${fmtPos(e.entity.position)}`,
  );

  return [
    '## 目前狀態',
    `- 生命 ${hp(bot)}/20，飢餓 ${food(bot)}/20，飽和 ${(bot.foodSaturation ?? 0).toFixed(1)}${bot.entity.isInWater ? `，在水中（氧氣 ${bot.oxygenLevel}/20）` : ''}`,
    `- 位置 ${fmtPos(pos)}，維度 ${bot.game?.dimension ?? '?'}，腳下 ${below?.name ?? '?'}`,
    `- 遊戲第 ${bot.time?.day ?? '?'} 天，時間 ${t}（${isNight(t) ? '夜晚，怪物出沒' : '白天'}）${bot.isRaining ? '，下雨中' : ''}`,
    `- 手持 ${held}，盔甲 ${armor.length ? armor.join(', ') : '無'}`,
    `- 亮度 ${lightLevel(bot)}/15${isDark(bot) ? '（暗，怪物可能會生成；挖礦時會自動插火把）' : ''}`,
    ...hazards(bot).map((h) => `- ⚠️ ${h}`),
    ...(isEnclosed(bot) ? ['- 🏠 你在封閉的避難所裡（四面和頭頂都有方塊），怪物進不來'] : []),
    `- 背包：${formatInventory(bot.inventory.items())}`,
    `## 周圍 ${config.scanRadius} 格內的方塊`,
    blockLines.length ? blockLines.join('\n') : '  （沒有特別的方塊）',
    '## 玩家',
    playerLines(bot),
    '## 周圍生物',
    entLines.length ? entLines.join('\n') : '  （沒有）',
  ].join('\n');
}
