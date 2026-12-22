



import http from 'node:http';
import { short } from '../util.js';


const ZH = {
  log: '木頭', oak_log: '橡木', birch_log: '樺木', spruce_log: '雲杉木', acacia_log: '金合歡木', jungle_log: '叢林木', dark_oak_log: '深色橡木',
  stone: '石頭', cobblestone: '圓石', dirt: '泥土', sand: '沙子', gravel: '礫石', coal_ore: '煤礦', iron_ore: '鐵礦', copper_ore: '銅礦',
  gold_ore: '金礦', diamond_ore: '鑽石礦', redstone_ore: '紅石礦', lapis_ore: '青金石礦', deepslate: '深板岩', obsidian: '黑曜石',
  crafting_table: '工作台', furnace: '熔爐', stick: '木棍', torch: '火把', chest: '箱子', white_bed: '床', shield: '盾牌',
  wooden_pickaxe: '木鎬', stone_pickaxe: '石鎬', iron_pickaxe: '鐵鎬', diamond_pickaxe: '鑽石鎬',
  wooden_sword: '木劍', stone_sword: '石劍', iron_sword: '鐵劍', diamond_sword: '鑽石劍', stone_axe: '石斧', iron_axe: '鐵斧',
  iron_helmet: '鐵頭盔', iron_chestplate: '鐵胸甲', iron_leggings: '鐵護腿', iron_boots: '鐵靴子',
  diamond_helmet: '鑽石頭盔', diamond_chestplate: '鑽石胸甲', diamond_leggings: '鑽石護腿', diamond_boots: '鑽石靴子',
  raw_iron: '生鐵', raw_gold: '生金', raw_copper: '生銅', iron_ingot: '鐵錠', copper_ingot: '銅錠', gold_ingot: '金錠', diamond: '鑽石', coal: '煤炭', beef: '生牛肉', porkchop: '生豬肉', chicken: '生雞肉', mutton: '生羊肉',
  cow: '牛', pig: '豬', sheep: '羊', zombie: '殭屍', skeleton: '骷髏', creeper: '苦力怕', spider: '蜘蛛', nearest_hostile: '附近的怪', nearest_animal: '附近的動物',
};
const DIR = { north: '北', south: '南', east: '東', west: '西', random: '附近' };
const zh = (id) => ZH[id] ?? (id?.endsWith('_planks') ? '木板' : id ?? '');

const SKILL_ZH = {
  go_to: '走過去', get_unstuck: '脫困', look_around: '看看四周', explore: '探索', eat: '吃東西', equip: '換裝備', wait: '等一下', mine_down: '往下挖',
  go_to_surface: '回地面', pickup_items: '撿東西', place_torch: '插火把', find_animals: '找動物', breed_animals: '餵動物繁殖', farm: '種田',
  barter_with_piglin: '跟豬布林交易', follow_player: '跟著玩家', stop_following: '不跟了', come_to_player: '走到玩家旁邊', give_item: '拿東西給玩家',
  recover_items: '回去撿掉的東西', chat: '說話', mark_place: '記地點', dig_block: '挖一格', get_recipe: '查配方', collect_smelted: '拿燒好的東西',
};


export function describeAction(name, input = {}) {
  switch (name) {
    case 'collect_block': return `挖${input.count ? ` ${input.count} 個` : ''}${zh(input.block)}`;
    case 'craft_item': return `做${zh(input.item)}`;
    case 'smelt': return `把${zh(input.item)}放進熔爐燒`;
    case 'attack': return `打${zh(input.target)}`;
    case 'hunt_monsters': return '清附近的怪';
    case 'hunt_enderman': return '墊高打末影人';
    case 'explore': return `往${DIR[input.direction] ?? input.direction ?? ''}探索`;
    case 'go_to': return input.x !== undefined ? `走去 (${input.x}, ${input.z})` : '走過去';
    case 'build_shelter': return '把自己圍起來躲';
    case 'build_house': return input.size === 'large' ? '蓋大房子' : '蓋小屋';
    case 'build_nether_portal': return '蓋地獄門';
    case 'store_items': return '把東西放進箱子';
    case 'take_items': return `從箱子拿${zh(input.item)}`;
    case 'drop_items': return `丟掉${zh(input.item)}`;
    case 'sleep_in_bed': return '睡覺';
    case 'place_block': return `放${zh(input.item)}`;
    case 'fill_bucket': return input.liquid === 'lava' ? '用水桶舀岩漿' : '用水桶舀水';
    case 'pour_bucket': return '倒水';
    default: return SKILL_ZH[name] ?? name;
  }
}


const ARMOR_POINTS = { leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3] };
const PIECES = ['helmet', 'chestplate', 'leggings', 'boots'];

export function armorPoints(bot) {
  let total = 0;
  for (let i = 0; i < 4; i++) {
    const name = bot.inventory?.slots?.[5 + i]?.name ?? '';
    if (name === 'turtle_helmet') { total += 2; continue; }
    const [mat, piece] = name.split(/_(?=helmet|chestplate|leggings|boots)/);
    if (piece === PIECES[i] && ARMOR_POINTS[mat]) total += ARMOR_POINTS[mat][i];
  }
  return total;
}


const EXPECTED_SECONDS = { attack: 10, smelt: 6, collect_smelted: 15, sleep_in_bed: 10, build_shelter: 15, go_to_surface: 30, get_unstuck: 15, recover_items: 30, pickup_items: 10, find_animals: 60, breed_animals: 20, farm: 60, store_items: 8, take_items: 8, explore: 40, go_to: 30, build_house: 120 };
const INVENTORY_SKILLS = new Set(['craft_item', 'equip', 'drop_items', 'store_items']);



export function createPanel({ name, atlas = null, now = () => Date.now() } = {}) {
  const feed = []; 
  const chat = []; 
  const startedAt = now();
  let ctx = null; 
  let deaths = 0;
  let lastAction = null; 
  let lastResult = null; 
  let openWindow = null; 
  let closedWindow = null; 
  const watched = new WeakSet();

  const push = (kind, text) => { feed.push({ kind, text, at: now() }); if (feed.length > 30) feed.shift(); };

  
  function screenOf(w) {
    const type = String(w.type ?? '');
    const kind = /generic_9x(\d)/.test(type) ? 'chest' : /furnace|smoker/.test(type) ? 'furnace' : /crafting/.test(type) ? 'crafting' : null;
    if (!kind) return null;
    let title = '';
    try { title = typeof w.title === 'string' ? (JSON.parse(w.title).translate ?? JSON.parse(w.title).text ?? '') : ''; } catch { title = ''; }
    const titles = { 'container.chest': '箱子', 'container.chestDouble': '大箱子', 'container.furnace': '熔爐', 'container.crafting': '合成' };
    return { kind, rows: kind === 'chest' ? Number(type.match(/generic_9x(\d)/)[1]) : 0, title: titles[title] ?? (title || { chest: '箱子', furnace: '熔爐', crafting: '合成' }[kind]), slots: w.slots.map((it) => (it ? { name: it.name, count: it.count } : null)) };
  }
  
  function currentScreen(bot, runner) {
    if (openWindow) return screenOf(openWindow);
    if (closedWindow && now() < closedWindow.until) return closedWindow.screen;
    const tossing = now() - (bot.tossedAt ?? 0) < 1500;
    if ((INVENTORY_SKILLS.has(runner.current?.name) || tossing) && bot.inventory?.slots) return { kind: 'inventory', title: '物品欄', rows: 0, slots: bot.inventory.slots.slice(0, 46).map((it) => (it ? { name: it.name, count: it.count } : null)) };
    return null;
  }
  
  function actionPct(bot, runner) {
    const cur = runner.current;
    if (!cur) return runner.lastFinished && now() - runner.lastFinished.at < 1500 ? 100 : null;
    try { const p = bot.skillProgress?.(); if (p && p.total > 0) return Math.max(0, Math.min(99, Math.round((p.done / p.total) * 100))); } catch { /* 公開版省略內部註記 */ }
    return Math.round((1 - Math.exp(-((now() - cur.startedAt) / 1000) / (EXPECTED_SECONDS[cur.name] ?? 20))) * 90);
  }

  
  function state() {
    if (!ctx?.bot?.entity) return { online: false, name };
    const { bot, runner } = ctx;
    const p = bot.entity.position;
    const slot = (i) => { const it = bot.inventory.slots[i]; return it ? { name: it.name, count: it.count, label: it.displayName } : null; };
    const cur = runner.current;
    const doing = runner.reflexBusy ? { label: '身體自己在保命', since: null }
      : cur ? { label: describeAction(cur.name, lastAction?.name === cur.name ? lastAction.input : {}), skill: cur.name, since: cur.startedAt }
        : runner.background?.name === 'follow_player' && bot.companion?.follow
          ? { label: `跟著 ${bot.companion.follow}`, skill: 'follow_player', since: null }
          : { label: '等她說要做什麼', since: null, idle: true };
    const places = Object.entries(atlas?.data.places ?? {}).map(([k, v]) => ({ name: k, dist: Math.round(Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z)) })).sort((a, b) => a.dist - b.dist).slice(0, 8);
    const t = bot.time?.timeOfDay ?? 0;
    return {
      online: true, now: now(), name, self: bot.username,
      doing, lastResult,
      
      stage: lastResult ? `上一個動作${lastResult.ok ? '做成了' : '沒做成'}：${lastResult.text}` : '',
      pos: { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) },
      dimension: String(bot.game?.dimension ?? '').replace('minecraft:', ''),
      health: Math.round(bot.health ?? 0), armorPoints: armorPoints(bot), food: Math.round(bot.food ?? 0), xp: bot.experience?.level ?? 0,
      day: bot.time?.day ?? 0, night: t >= 12542 && t <= 23460,
      deaths, uptimeMin: Math.round((now() - startedAt) / 60000),
      armor: [5, 6, 7, 8].map(slot), offhand: slot(45), hotbar: Array.from({ length: 9 }, (_, i) => slot(36 + i)), held: bot.quickBarSlot ?? 0, main: Array.from({ length: 27 }, (_, i) => slot(9 + i)),
      places, feed: feed.slice(-10).reverse(), chat: chat.slice(-6),
      actionPct: runner.reflexBusy || (!cur && runner.background) ? null : actionPct(bot, runner),
      screen: currentScreen(bot, runner),
    };
  }

  return {
    
    attach(c) {
      ctx = c;
      const bot = c?.bot;
      if (!bot || watched.has(bot) || typeof bot.on !== 'function') return;
      watched.add(bot);
      bot.on('windowOpen', (w) => { openWindow = w; closedWindow = null; });
      bot.on('windowClose', (w) => { closedWindow = { screen: screenOf(w), until: now() + 1500 }; openWindow = null; });
    },
    
    action(skill, input = {}) { lastAction = { name: skill, input }; push('act', describeAction(skill, input)); },
    
    result(skill, ok, text) { lastResult = { ok, text: short(String(text).replace(/\s+/g, ' ').trim(), 40), at: now() }; push(ok ? 'ok' : 'fail', `${describeAction(skill, lastAction?.name === skill ? lastAction.input : {})}：${lastResult.text}`); },
    
    chat(who, text) { chat.push({ who, text: short(String(text).replace(/\s+/g, ' ').trim(), 80), at: now() }); if (chat.length > 12) chat.shift(); },
    
    note(text, kind = 'reflex') { push(kind, short(String(text), 50)); },
    death(text) { deaths += 1; push('death', short(String(text), 60)); },
    state,
  };
}


export function startPanelServer({ panel, port, log = () => {} }) {
  const server = http.createServer((req, res) => {
    if (String(req.url).split('?')[0] !== '/state') { res.writeHead(404); return res.end(); }
    try {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(panel.state()));
    } catch (e) { if (!res.headersSent) res.writeHead(500); res.end(String(e.message)); }
  });
  let warned = false;
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') return log(`（面板的資料沒有開起來：${e.message}）`);
    if (!warned) log(`（面板的資料：${port} 埠被佔用了，每 5 秒重試）`);
    warned = true;
    setTimeout(() => server.listen(port, '127.0.0.1'), 5000).unref?.();
  });
  server.listen(port, '127.0.0.1', () => log(`📺 「看她玩」的面板資料：http://127.0.0.1:${server.address().port}/state`));
  return server;
}
