




import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { followStep } from './skills/players.js';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mineflayer from 'mineflayer';
import pf from 'mineflayer-pathfinder';
import pvp from 'mineflayer-pvp';
import toolPlugin from 'mineflayer-tool';
import armorManager from 'mineflayer-armor-manager';
import { config } from './config.js';
import { formatInventory, observe, scanBlocks, statusLine } from './world/perception.js';
import { createSkills, enableAutoWeapon, surfaceModeOn } from './skills/index.js';
import { enableAutoJump } from './body/unstuck.js';
import { forbidDigDown } from './body/mining.js';
import { enableCrits } from './body/combat.js';
import { ActionRunner } from './control/runner.js';
import { startReflexes } from './control/reflexes.js';
import { runSkill, skillList } from './control/play.js';
import { enableSlowClicks, enableTickEnd, enableWallGap, patchRegistry } from './world/registry-fix.js';
import { Atlas } from './world/atlas.js';
import { openCamera } from './display/mc-camera.js';
import { startMirror } from './display/mirror.js';
import { createPanel, startPanelServer } from './display/panel.js';
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';

const { pathfinder, Movements } = pf;
export const MC_PORT = Number(process.env.MC_BODY_PORT) || 3017;
export const MC_URL_FILE = path.join(BRIDGE_DIR, 'mc-url'); 
const EVENTS_MAX = 40; 

const log = (msg) => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
if (config.mc.version === false) config.mc.version = '1.21.4'; 



export function createBody({ atlas = new Atlas(path.join(config.dataDir, 'mc-atlas.json')), tell = async () => {}, panel = null, session = randomUUID(), play = false } = {}) {
  const state = { body: null, events: [], atlas, panel };
  
  const note = (text) => { state.events.push(String(text)); if (state.events.length > EVENTS_MAX) state.events.shift(); panel?.note(text); };
  
  const drain = () => { const got = state.events.splice(0); return got.length ? `\n這段時間發生的：\n${got.map((e) => `- ${e}`).join('\n')}` : ''; };
  
  let epoch = 0, firstPlay = play, retryJoin, relinking = false, leftResult;
  
  async function announce(b) {
    if (state.body !== b) return;
    clearTimeout(retryJoin);
    relinking = false;
    try {
      
      const prev = leftResult;
      const missed = prev ? await prev : '';
      if (state.body !== b) return;
      await tell({ kind: 'joined', session, epoch, play: firstPlay, ...(missed && { missed }), text: `你在 Minecraft 裡的身體進到遊戲裡了（名字 ${b.bot.username}）。` });
      if (leftResult === prev) leftResult = null;
      firstPlay = false;
    } catch {
      if (state.body !== b) return;
      log('進服通知尚未送達，15 秒後再通知汀晚。');
      retryJoin = setTimeout(() => announce(b), 15_000);
      retryJoin.unref?.();
    }
  }

  
  function ended(bot, reason) {
    const b = state.body;
    if (b?.bot !== bot) return;
    clearTimeout(retryJoin);
    state.body = null;
    panel?.attach(null);
    relinking = Boolean(b.relink);
    const prev = epoch;
    if (!relinking) { firstPlay = false; epoch++; }
    const why = relinking ? '觀看視窗接上，正在重新連線' : `連線中斷（${reason}）`;
    b.runner.background?.ac.abort(why);
    b.runner.interrupt(why);
    const relink = relinking;
    leftResult = tell({ kind: 'left', session, epoch: prev, relink, text: `你在 Minecraft 裡的身體${why}，10 秒後會重連。` })
      .then(() => '', () => { log('離線通知未送達。'); return relink ? '' : why.slice(0, 160); });
  }
  const offline = { ok: false, get text() { return relinking ? '觀看視窗接上，正在重新連線，約 10 秒後回來。' : '身體現在不在遊戲裡（伺服器沒開、被踢出，或正在重新連線）。'; } };

  
  function look() {
    const b = state.body;
    if (!b) return offline;
    const doing = b.runner.reflexBusy ? '身體正在自己保命（反應層接手中）' : b.runner.current ? `正在做 ${b.runner.current.name}` : b.runner.background?.name === 'follow_player' ? `跟著 ${b.bot.companion.follow}` : '現在沒有在做動作';
    return { ok: true, session, epoch, text: [statusLine(b.bot), observe(b.bot), atlas.text(b.bot.entity.position), doing].filter(Boolean).join('\n') + drain() };
  }

  
  async function act(name, input) {
    const b = state.body;
    if (!b) return offline;
    
    if (name === 'mark_place') {
      const p = ['x', 'y', 'z'].every((k) => typeof input?.[k] === 'number') ? input : b.bot.entity.position;
      const label = String(input?.name ?? '').trim();
      if (!label) return { ok: false, text: '要給這個地點一個名字（name）。' };
      atlas.setPlace(label, p);
      return { ok: true, text: `記下地點「${label}」(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})。` };
    }
    panel?.action(name, input ?? {});
    const r = await runSkill({ bot: b.bot, runner: b.runner, skills: b.skills, name, input: input ?? {}, timeoutMs: config.skillTimeoutMs });
    panel?.result(name, r.ok, r.text);
    return { ok: r.ok, text: `${r.text}${drain()}` };
  }

  
  function stop({ followOnly = false, session: expected, epoch: expectedEpoch } = {}) {
    const b = state.body;
    if (!b) return offline;
    if (followOnly) {
      if (expected !== session || (expectedEpoch != null && expectedEpoch !== epoch)) return { ok:false, text:'身體已重新開啟或連線已更換。' };
      if (b.bot.companion) b.bot.companion.follow = null;
      if (b.runner.background?.name === 'follow_player') b.runner.background.ac.abort('休息');
      if (b.runner.current?.name === 'follow_player') b.runner.interrupt('休息');
      return { ok:true, text:'已取消背景跟隨。' };
    }
    const name = b.runner.current?.name ?? b.runner.background?.name;
    if (b.bot.companion) b.bot.companion.follow = null;
    b.runner.background?.ac.abort('她叫停');
    b.runner.interrupt('她叫停');
    return { ok: true, text: name ? `停下了正在做的 ${name}。` : '本來就沒有在做動作。' };
  }

  
  const skills = () => (state.body ? { ok: true, session, epoch, skills: [...skillList(state.body.skills), { name: 'mark_place', description: '把現在站的位置（或指定座標）記成一個有名字的地點，例如「家」「鐵礦坑」；之後看現況時會列出來。', input_schema: { type: 'object', properties: { name: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }, required: ['name'] } }] } : { ...offline, skills: [] });

  return { state, note, look, act, stop, skills, tell, announce, ended };
}


function startBot(me, { viaTranslated = false, mirror = null } = {}) {
  log(`連線到 ${config.mc.host}:${config.mc.port}（版本 ${config.mc.version}，名稱 ${config.mc.username}）…`);
  const bot = mineflayer.createBot({
    ...config.mc,
    
    onMsaCode: (data) => { log(`🔑 請用瀏覽器打開 ${data.verification_uri}，輸入代碼 ${data.user_code}，登入你的 Microsoft 帳號`); },
  });
  mirror?.attach(bot);
  bot.loadPlugin(pathfinder);
  bot.loadPlugin(pvp.plugin);
  bot.loadPlugin(toolPlugin.plugin);
  bot.loadPlugin(armorManager);

  
  const events = [];
  const push = events.push.bind(events);
  events.push = (...items) => {
    for (const e of items) { const text = String(e); if (text.startsWith('[反射]')) log(`🛡️ ${text.slice(4).trim()}`); me.note(text.replace(/^\[(反射|事件)\]\s*/, '')); }
    return push(...items);
  };
  let lastInventory = '（空）';

  bot.once('spawn', async () => {
    log('已進入世界');
    patchRegistry(bot); 
    enableTickEnd(bot); 
    if (viaTranslated) { enableSlowClicks(bot); enableWallGap(bot); } 
    
    if (bot.health === undefined || bot.food === undefined) await Promise.race([new Promise((r) => bot.once('health', r)), new Promise((r) => setTimeout(r, 5000))]);
    if (bot._client.ended) return;
    const movements = forbidDigDown(new Movements(bot)); 
    movements.allowSprinting = true;
    movements.maxDropDown = 3; 
    movements.liquidCost = 6; 
    
    movements.exclusionAreasStep.push((block) => (surfaceModeOn() && block.skyLight !== undefined && block.skyLight < 10 ? 12 : 0));
    movements.allowParkour = false; 
    movements.allowFreeMotion = true; 
    
    for (const n of ['cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'oak_planks', 'spruce_planks', 'birch_planks', 'acacia_planks']) {
      const it = bot.registry.itemsByName[n];
      if (it && !movements.scafoldingBlocks.includes(it.id)) movements.scafoldingBlocks.push(it.id);
    }
    
    for (const n of ['pointed_dripstone', 'magma_block', 'sweet_berry_bush', 'cactus', 'powder_snow']) {
      const b = bot.registry.blocksByName[n];
      if (b) movements.blocksToAvoid.add(b.id);
    }
    
    const baseCantBreak = new Set(movements.blocksCantBreak);
    const needTool = bot.registry.blocksArray.filter((b) => b.harvestTools);
    const updateDigRules = () => {
      const have = new Set(bot.inventory.items().map((i) => i.type));
      movements.blocksCantBreak = new Set([...baseCantBreak, ...needTool.filter((b) => !Object.keys(b.harvestTools).some((id) => have.has(Number(id)))).map((b) => b.id)]);
    };
    updateDigRules();
    bot.inventory.on('updateSlot', () => { clearTimeout(updateDigRules.t); updateDigRules.t = setTimeout(updateDigRules, 500); });
    bot.pathfinder.setMovements(movements);
    bot.pathfinder.thinkTimeout = 5_000; 
    bot.pathfinder.searchRadius = 96; 

    
    let stuckResets = [];
    const trail = []; 
    const trailTimer = setInterval(() => { trail.push({ t: Date.now(), p: bot.entity.position.clone() }); while (trail.length && Date.now() - trail[0].t > 5000) trail.shift(); }, 500);
    bot.once('end', () => clearInterval(trailTimer));
    bot.on('path_reset', (reason) => {
      if (reason !== 'stuck') return;
      const before = trail.find((s) => Date.now() - s.t <= 3600);
      if (before && before.p.distanceTo(bot.entity.position) > 1) return; 
      const now = Date.now();
      stuckResets = stuckResets.filter((t) => now - t < 15_000);
      stuckResets.push(now);
      const side = Math.random() < 0.5 ? 'left' : 'right';
      bot.setControlState('jump', true);
      bot.setControlState(side, true);
      setTimeout(() => { bot.setControlState('jump', false); bot.setControlState(side, false); }, 350);
      if (stuckResets.length >= 3) { stuckResets = []; log('🧭 尋路在同一段卡住 3 次，放棄這條路'); bot.pathfinder.setGoal(null); }
    });

    
    bot.pvp.movements = movements;
    bot.pvp.attackRange = 2.8; 
    bot.pvp.followRange = 1.5;
    enableCrits(bot); 
    enableAutoWeapon(bot); 
    enableAutoJump(bot); 

    const runner = new ActionRunner(bot);
    runner.onTakeover = (reason) => { if (!/吃東西|卡住/.test(reason)) me.note(`身體自己先保命了：${reason}`); };
    const skills = createSkills(bot);
    startReflexes(bot, runner, events, skills);
    bot.memory = me.state.atlas; 

    
    const gear = setInterval(() => { lastInventory = formatInventory(bot.inventory.items()); bot.armorManager.equipAll().catch(() => {}); }, 5000);
    
    const map = setInterval(() => { try { me.state.atlas.updateFromWorld(bot, scanBlocks(bot), config.scanRadius); } catch { /* 公開版省略內部註記 */ } }, 10_000);
    bot.once('end', () => { clearInterval(gear); clearInterval(map); });

    setDisplayName(bot);
    me.state.body = { bot, runner, skills };
    me.state.panel?.attach({ bot, runner });
    startViewer(bot).catch((e) => log(`（網頁檢視器沒有啟動：${e.message}）`));
    const follow = setInterval(() => followStep(bot, runner), 1000);
    bot.once('end', () => clearInterval(follow));
    void me.announce(me.state.body);
  });

  
  let lastDeathMessage = null;
  bot.on('messagestr', (msg, position) => {
    const mine = new RegExp(`(^|\\] )${bot.username} `).test(msg); 
    if (position !== 'chat' && mine && !msg.includes('advancement') && !msg.includes('joined') && !msg.includes('left')) lastDeathMessage = msg;
  });

  bot.on('death', () => {
    const p = bot.entity.position.clone();
    const before = statusLine(bot);
    const lost = lastInventory; 
    
    setTimeout(async () => {
      const cause = lastDeathMessage ?? '不明';
      lastDeathMessage = null;
      for (let i = 0; i < 20 && !(bot.health > 0); i++) await new Promise((r) => setTimeout(r, 500));
      await new Promise((r) => setTimeout(r, 1500));
      const kept = lost !== '（空）' && bot.inventory.items().length > 0; 
      if (kept) me.state.atlas.clearLastDeath(); else if (lost !== '（空）') me.state.atlas.setLastDeath(p, lost);
      const where = `(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})`;
      const text = `你在 Minecraft 裡的身體死了，已經重生。死因：${cause}。死在 ${where}，死前：${before}。${kept ? '伺服器開了死亡不掉落，東西都還在身上。' : lost !== '（空）' ? `身上的東西（${lost}）掉在那裡，5 分鐘後會消失。` : '身上本來就是空的。'}`;
      log(`💀 ${text}`);
      me.state.panel?.death(`死了：${cause}`);
      me.tell({ kind: 'death', text }).catch(() => {});
    }, 1000);
  });

  bot.on('chat', (username, message) => {
    if (!message.startsWith('!')) me.state.panel?.chat(username, message); 
    if (username === bot.username) return;
    if (message === '!status') { bot.chat(statusLine(bot).slice(0, 250)); return; }
    if (message.startsWith('!')) return; 
    me.tell({ kind: 'chat', who: username, owner: username === config.persona.owner, text: message }).catch(() => {});
  });

  bot.on('kicked', (reason) => log(`被踢出：${typeof reason === 'string' ? reason : JSON.stringify(reason)}`));
  bot.on('error', (e) => log(`連線錯誤：${e.message}`));
  bot.on('end', (reason) => {
    me.ended(bot, reason);
    log(`連線中斷（${reason}），10 秒後重連`);
    setTimeout(() => startBot(me, { viaTranslated, mirror }), 10_000);
  });
}


function setDisplayName(bot) {
  const file = config.serverConsole;
  if (!file || !fs.existsSync(file)) return;
  const prefix = JSON.stringify({ text: `[${config.persona.displayName}] `, color: 'light_purple' });
  fs.appendFileSync(file, ['team add companion', `team modify companion prefix ${prefix}`, `team join companion ${bot.username}`].map((c) => `${c}\n`).join(''));
}


const portFree = (port) => new Promise((resolve) => { const srv = net.createServer(); srv.once('error', () => resolve(false)); srv.once('listening', () => srv.close(() => resolve(true))); srv.listen(port); });


let viewerStarted = false;
async function startViewer(bot) {
  if (config.viewer.mode === 'off' || viewerStarted) return;
  viewerStarted = true;
  const viewer = (await import('prismarine-viewer')).default;
  if (!(await portFree(config.viewer.port))) { log(`（網頁檢視器沒有啟動：${config.viewer.port} 埠被佔用了）`); return; }
  viewer.mineflayer(bot, { port: config.viewer.port, firstPerson: config.viewer.mode === 'first', viewDistance: 6 });
  log(`👀 網頁檢視器：http://localhost:${config.viewer.port}`);
}


async function serverIsNewer() {
  try {
    
    const mp = await import('minecraft-protocol');
    const ping = mp.ping ?? mp.default?.ping;
    const res = await ping({ host: config.mc.host, port: config.mc.port, closeTimeout: 8000 });
    const ver = String(res?.version?.name ?? '').match(/\d+(\.\d+)+/)?.[0];
    if (ver && ver !== config.mc.version) log(`🔎 伺服器是 ${res.version.name}，用 ${config.mc.version} 連線（經 ViaVersion 翻譯，背包操作會放慢一點）`);
    return Boolean(ver) && ver !== config.mc.version;
  } catch { return false; }
}


export async function tellHer(event, { urlFile = path.join(BRIDGE_DIR, 'url'), tokenFile = path.join(BRIDGE_DIR, 'token'), fetchFn = fetch } = {}) {
  const base = fs.readFileSync(urlFile, 'utf8').trim().replace(/\/say$/, '/mc');
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const res = await fetchFn(base, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(event), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`MC 通知未送達（HTTP ${res.status}）`);
}


export function startApi(me, { port = MC_PORT, token = '', urlFile = MC_URL_FILE } = {}) {
  const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.authorization !== `Bearer ${token}`) return send(res, 403, { ok: false, text: 'forbidden' });
      if (req.method !== 'POST') return send(res, 405, { ok: false, text: 'method not allowed' });
      let raw = '';
      for await (const c of req) { raw += c; if (raw.length > 100_000) return send(res, 413, { ok: false, text: '太長了' }); }
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, { ok: false, text: '格式不對' }); }
      const u = String(req.url ?? '').split('?')[0];
      if (u === '/mc/look') return send(res, 200, me.look());
      if (u === '/mc/skills') return send(res, 200, me.skills());
      if (u === '/mc/stop') return send(res, 200, me.stop(body));
      if (u === '/mc/do') return send(res, 200, await me.act(String(body.name ?? ''), body.input ?? {}));
      send(res, 404, { ok: false, text: 'not found' });
    } catch (err) { if (!res.headersSent) send(res, 500, { ok: false, text: `身體這邊出錯：${String(err?.message ?? err).slice(0, 200)}` }); }
  });
  server.requestTimeout = 0; 
  server.listen(port, '127.0.0.1', () => {
    if (urlFile) { fs.mkdirSync(path.dirname(urlFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(urlFile, `http://127.0.0.1:${server.address().port}\n`, { mode: 0o600 }); }
    log(`身體的入口：http://127.0.0.1:${server.address().port}`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let token = '';
  try { token = fs.readFileSync(path.join(BRIDGE_DIR, 'token'), 'utf8').trim(); } catch { /* 公開版省略內部註記 */ }
  if (!token) { console.log('❌ 找不到 ~/.xiaxi-bridge/token：先開過一次汀晚（啟動汀晚.bat），她的程式會產生這組密碼。'); process.exit(1); }
  
  const atlas = new Atlas(path.join(config.dataDir, 'mc-atlas.json'));
  const panel = config.panel.enabled ? createPanel({ name: config.persona.displayName, atlas }) : null;
  const me = createBody({ atlas, tell: tellHer, panel, play: process.argv.includes('--play') });
  if (panel) startPanelServer({ panel, port: config.panel.port, log });
  const server = startApi(me, { token });
  server.on('error', (err) => { console.log(err.code === 'EADDRINUSE' ? `埠 ${MC_PORT} 已經有人在用：身體可能已經在跑了，這個不開。` : `❌ 入口開不起來：${err.message}`); process.exit(1); });
  const bye = () => { try { fs.unlinkSync(MC_URL_FILE); } catch { /* 公開版省略內部註記 */ } process.exit(0); };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
  
  const viaTranslated = await serverIsNewer();
  
  const mirror = config.mirror.enabled ? startMirror({ port: config.mirror.port, version: config.mc.version || '1.21.4', log, reconnect: bot => {
    
    if (me.state.body?.bot === bot) me.state.body.relink = true;
    bot.end('她的畫面要從頭接');
  } }) : null;
  
  if (process.platform === 'win32' && process.argv.includes('--play')) {
    await openCamera(mirror, { username: config.mc.username, port: config.mirror.port, log });
  }
  startBot(me, { viaTranslated, mirror });
}
