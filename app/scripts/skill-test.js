





import fs from 'node:fs';
import mineflayer from 'mineflayer';
import pf from 'mineflayer-pathfinder';
import pvp from 'mineflayer-pvp';
import toolPlugin from 'mineflayer-tool';
import armorManager from 'mineflayer-armor-manager';
import { config } from '../src/config.js';
import { createSkills, enableAutoWeapon } from '../src/skills/index.js';
import { enableAutoJump } from '../src/body/unstuck.js';
import { forbidDigDown } from '../src/body/mining.js';
import { enableSlowClicks, enableTickEnd, enableWallGap, patchRegistry } from '../src/world/registry-fix.js';
import { ActionRunner } from '../src/control/runner.js';
import { startReflexes } from '../src/control/reflexes.js';
import { enableCrits } from '../src/body/combat.js';
import { observe, statusLine } from '../src/world/perception.js';
import { sleep } from '../src/util.js';

const consoleFile = process.env.SERVER_CONSOLE;
const only = process.argv.slice(2); 


async function detectNewerServer() {
  if (process.env.VIA_COMPAT === '1') return true;
  if (process.env.VIA_COMPAT === '0') return false;
  const mine = config.mc.version;
  if (!mine) return false; 
  try {
    const mp = await import('minecraft-protocol'); 
    const ping = mp.ping ?? mp.default?.ping;
    const res = await ping({ host: config.mc.host, port: config.mc.port, closeTimeout: 8000 });
    const ver = res?.version?.name?.match(/\d+(\.\d+)+/)?.[0];
    if (!ver || ver === mine) return false;
    const { default: mcData } = await import('minecraft-data');
    const theirs = mcData(ver);
    const newer = theirs ? theirs.version['>'](mine) : true; 
    if (newer) console.log(`伺服器是 ${res.version.name}，測試機器人用 ${mine} 連線（經 ViaVersion 翻譯）：打開相容修正`);
    return newer;
  } catch (e) {
    console.log(`查不到伺服器版本（${e.message}），不打開相容修正`);
    return false;
  }
}
const newerServer = await detectNewerServer();

const bot = mineflayer.createBot({ ...config.mc, username: process.env.MC_USERNAME ?? 'SkillTester' });
bot.loadPlugin(pf.pathfinder);
bot.loadPlugin(pvp.plugin);
bot.loadPlugin(toolPlugin.plugin);
bot.loadPlugin(armorManager);
bot.on('kicked', (r) => console.log('kicked', r));
bot.on('error', (e) => console.log('error', e.message));


function serverCmd(cmd) {
  if (!consoleFile) return false;
  fs.appendFileSync(consoleFile, `${cmd}\n`);
  return true;
}

bot.once('spawn', async () => {
  patchRegistry(bot);
  enableTickEnd(bot); 
  if (newerServer && !process.env.NO_SLOW_CLICKS) enableSlowClicks(bot); 
  if (newerServer && !process.env.NO_WALL_GAP) enableWallGap(bot); 
  if (process.env.DEBUG_CLICKS) {
    bot._client.on('open_window', (d) => console.log(`  [收] open_window ${d.windowId} type${d.inventoryType}`));
    bot._client.on('set_slot', (d) => console.log(`  [收] set_slot w${d.windowId} s${d.slot} item${d.item?.itemId ?? '-'}×${d.item?.itemCount ?? 0}`));
    bot._client.on('window_items', (d) => console.log(`  [收] window_items w${d.windowId} 游標${d.carriedItem?.itemId ?? '-'}`));
    bot._client.on('close_window', (d) => console.log(`  [收] close_window ${d.windowId}`));
    const w0 = bot._client.write.bind(bot._client);
    bot._client.write = (n, p) => { if (/window|use_item|block_place|arm/.test(n)) console.log(`  [送] ${n} ${n === 'window_click' ? `w${p.windowId} s${p.slot} btn${p.mouseButton} mode${p.mode}` : JSON.stringify(p).slice(0, 80)}`); return w0(n, p); };
  }
  const movements = forbidDigDown(new pf.Movements(bot)); 
  movements.maxDropDown = 3;
  bot.pathfinder.setMovements(movements);
  bot.pathfinder.thinkTimeout = 10_000;
  const runner = new ActionRunner(bot);
  const events = [];
  bot.pathfinder.searchRadius = 96;
  bot.once('spawn', () => { const m = bot.pathfinder.movements; if (m) { m.allowFreeMotion = true; m.allowParkour = false; m.liquidCost = 6; m.maxDropDown = 3; } });
  bot.pvp.attackRange = 2.8;
  bot.pvp.followRange = 1.5;
  enableCrits(bot);
  if (!process.env.NO_AUTO_WEAPON) enableAutoWeapon(bot); 
  if (!process.env.NO_AUTO_JUMP) enableAutoJump(bot); 
  startReflexes(bot, runner, events);
  const skills = createSkills(bot);
  await sleep(2000);
  
  if (process.env.SPECTATOR) {
    const p = process.env.SPECTATOR;
    serverCmd(`gamemode spectator ${p}`);
    serverCmd(`effect give ${p} minecraft:night_vision infinite 0 true`);
    serverCmd(`tp ${p} ${bot.username}`);
    serverCmd(`spectate ${bot.username} ${p}`);
  }

  const results = [];
  
  const run = async (label, name, input = {}) => {
    const t0 = Date.now();
    const r = await runner.run(name, (signal) => skills[name].run(input, signal), config.skillTimeoutMs);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n=== ${label}: ${name}(${JSON.stringify(input)}) ${r.ok ? '✅' : '❌'} ${sec}s\n${r.text}\n[狀態] ${statusLine(bot)}`);
    if (events.length) console.log(events.splice(0).join('\n'));
    results.push([label, r.ok]);
    return r;
  };
  
  const logName = () => bot.inventory.items().find((i) => i.name.endsWith('_log'))?.name;

  const steps = {
    basics: async () => {
      console.log(observe(bot));
      await run('砍樹', 'collect_block', { block: 'log', count: 5 });
      const wood = logName()?.replace(/_log$/, '') ?? 'oak';
      await run('木板', 'craft_item', { item: `${wood}_planks`, count: 16 });
      await run('木棍', 'craft_item', { item: 'stick', count: 8 });
      await run('材料不足的錯誤訊息', 'craft_item', { item: 'iron_pickaxe', count: 1 });
      await run('查配方', 'get_recipe', { item: 'stone_pickaxe' });
      await run('工作台', 'craft_item', { item: 'crafting_table', count: 1 });
      await run('木鎬（自動放工作台）', 'craft_item', { item: 'wooden_pickaxe', count: 1 });
    },
    stone: async () => {
      await run('挖石頭', 'collect_block', { block: 'stone', count: 14 });
      await run('石鎬', 'craft_item', { item: 'stone_pickaxe', count: 1 });
      await run('石劍', 'craft_item', { item: 'stone_sword', count: 1 });
      await run('熔爐', 'craft_item', { item: 'furnace', count: 1 });
    },
    food: async () => {
      if (serverCmd(`execute at ${bot.username} run summon cow ~ ~ ~`)) await sleep(1500);
      await run('打牛', 'attack', { target: 'cow' });
      const raw = bot.inventory.items().find((i) => ['beef', 'porkchop', 'chicken', 'mutton'].includes(i.name));
      if (raw) await run('烤肉', 'smelt', { item: raw.name, count: raw.count });
      serverCmd(`effect give ${bot.username} minecraft:hunger 3 255`);
      await sleep(4000);
      await run('吃東西', 'eat', {});
    },
    shelter: async () => {
      await run('挖泥土', 'collect_block', { block: 'dirt', count: 12 });
      await run('蓋避難所', 'build_shelter', {});
      const p = bot.entity.position.floored();
      await run('挖開出口', 'dig_block', { x: p.x + 1, y: p.y, z: p.z });
      await run('挖開出口上面', 'dig_block', { x: p.x + 1, y: p.y + 1, z: p.z });
      await run('撿掉落物', 'pickup_items', {});
    },
    reflex: async () => {
      if (!consoleFile) return console.log('（略過反射測試：沒有設定 SERVER_CONSOLE）');
      serverCmd('difficulty easy');
      serverCmd(`execute at ${bot.username} run summon zombie ~4 ~ ~`);
      
      const r = await run('等待中遇到殭屍', 'wait', { seconds: 20 });
      await runner.reflexBusy; 
      const ev = events.splice(0);
      console.log(ev.join('\n') || '（沒有反射事件）');
      const ok = /被 zombie 接近/.test(r.text) && ev.some((e) => e.includes('zombie'));
      results[results.length - 1][1] = ok; 
    },
    drown: async () => {
      if (!consoleFile) return console.log('（略過溺水測試：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`spreadplayers 80 40 0 4 false ${u}`);
      await sleep(2000);
      serverCmd(`execute at ${u} run fill ~-1 ~-7 ~-1 ~1 ~-7 ~1 stone`);
      serverCmd(`execute at ${u} run fill ~-1 ~-6 ~-1 ~1 ~-1 ~1 water`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-6 ~`);
      await sleep(1500);
      serverCmd(`give ${u} cobblestone 16`);
      
      const { headInWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let died = false;
      let minAir = 20;
      bot.once('death', () => { died = true; });
      while (Date.now() - t0 < 20_000 && !died) {
        minAir = Math.min(minAir, bot.oxygenLevel ?? 20);
        await sleep(500);
      }
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const ok = !died && !headInWater(bot) && minAir >= 5;
      console.log(`20 秒內：${died ? '溺死了 ❌' : '活著'}，頭${headInWater(bot) ? '還在水裡 ❌' : '露出水面 ✅'}，最低氧氣 ${minAir}/20`);
      results.push(['掉進水井自己浮上來', ok]);
    },
    lake: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 300 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-6 ~-7 ~-6 ~6 ~-7 ~6 stone`);
      serverCmd(`execute at ${u} run fill ~-6 ~-6 ~-6 ~6 ~-1 ~6 water`);
      serverCmd(`execute at ${u} run fill ~-6 ~ ~-6 ~6 ~3 ~6 air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-6 ~`);
      await sleep(1500);
      const { inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let minHp = bot.health;
      let died = false;
      bot.once('death', () => { died = true; });
      while (Date.now() - t0 < 45_000 && !died) {
        minHp = Math.min(minHp, bot.health);
        if (!inWater(bot) && Date.now() - t0 > 3000) break;
        await sleep(500);
      }
      await runner.reflexBusy;
      const ev = events.splice(0);
      console.log(ev.join('\n') || '（沒有反射事件）');
      const ok = !died && !inWater(bot);
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${died ? '溺死了 ❌' : inWater(bot) ? '還在水裡 ❌' : '上岸了 ✅'}，最低生命 ${Math.round(minHp)}`);
      results.push(['空手沉在池底，自己浮上來游上岸', ok]);
    },
    bigLake: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 600 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-20 ~-6 ~-20 ~20 ~-6 ~20 stone`);
      serverCmd(`execute at ${u} run fill ~-20 ~-5 ~-20 ~20 ~-1 ~20 water`);
      serverCmd(`execute at ${u} run fill ~-20 ~ ~-20 ~20 ~4 ~20 air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-5 ~`);
      await sleep(1500);
      const { inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let died = false;
      bot.once('death', () => { died = true; });
      while (Date.now() - t0 < 60_000 && !died) {
        if (!inWater(bot) && Date.now() - t0 > 3000) break;
        await sleep(500);
      }
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const ok = !died && !inWater(bot);
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${died ? '溺死了 ❌' : inWater(bot) ? '還在水裡 ❌' : '上岸了 ✅'}`);
      results.push(['大湖中央，游 20 格上岸', ok]);
    },
    burrow: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 900 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-2 ~-5 ~-2 ~2 ~-1 ~2 dirt`); 
      await sleep(1000);
      const r = await run('空手躲地洞', 'build_shelter', {});
      const { isEnclosed } = await import('../src/world/perception.js');
      const inside = isEnclosed(bot);
      console.log(`封閉：${inside ? '✅' : '❌'}`);
      results[results.length - 1][1] = r.ok && inside;
      
      serverCmd('time set 1000');
      serverCmd(`effect give ${u} instant_health 1 3`);
      await sleep(1500);
      const r2 = await run('天亮了從地洞爬出來', 'get_unstuck', {});
      results[results.length - 1][1] = r2.ok && !isEnclosed(bot);
    },
    cave: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 1200 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-3 ~-9 ~-3 ~8 ~-1 ~3 stone`);
      serverCmd(`execute at ${u} run fill ~ ~-7 ~ ~5 ~-6 ~ water`); 
      serverCmd(`execute at ${u} run fill ~5 ~-5 ~ ~5 ~-1 ~ water`); 
      serverCmd(`execute at ${u} run fill ~-3 ~ ~-3 ~8 ~3 ~3 air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-7 ~`);
      await sleep(1500);
      const { inWater, headInWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let died = false;
      bot.once('death', () => { died = true; });
      while (Date.now() - t0 < 45_000 && !died) {
        if (!headInWater(bot) && Date.now() - t0 > 2000) break;
        await sleep(300);
      }
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const ok = !died && !headInWater(bot);
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${died ? '溺死了 ❌' : headInWater(bot) ? '還在水下 ❌' : '頭露出水面了 ✅'}，氧氣 ${bot.oxygenLevel}/20`);
      results.push(['水下洞穴：沿著水路游到出口', ok]);
    },
    sealed: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 1500 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-2 ~-7 ~-2 ~2 ~-1 ~2 stone`);
      serverCmd(`execute at ${u} run fill ~ ~-6 ~ ~ ~-5 ~ water`);
      serverCmd(`execute at ${u} run fill ~ ~-4 ~ ~ ~-3 ~ dirt`);
      serverCmd(`execute at ${u} run fill ~ ~-2 ~ ~ ~-1 ~ air`);
      serverCmd(`execute at ${u} run fill ~-2 ~ ~-2 ~2 ~3 ~2 air`);
      serverCmd(`give ${u} dirt 8`); 
      const groundY = Math.floor(bot.entity.position.y);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-6 ~`);
      await sleep(1500);
      const { headInWater, inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let died = false;
      let digAir = null;
      bot.once('death', () => { died = true; });
      const onDig = () => { if (digAir === null) digAir = bot.oxygenLevel; };
      bot.on('diggingCompleted', onDig);
      
      while (Date.now() - t0 < 60_000 && !died) {
        if (!inWater(bot) && bot.entity.position.y >= groundY - 1 && Date.now() - t0 > 2000) break;
        await sleep(300);
      }
      bot.off('diggingCompleted', onDig);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const out = !inWater(bot) && bot.entity.position.y >= groundY - 1;
      const ok = !died && out; 
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${died ? '溺死了 ❌' : out ? '爬回地面了 ✅' : `還在井裡（y=${Math.floor(bot.entity.position.y)}，地面 y=${groundY}）❌`}，開始挖的時候氧氣 ${digAir ?? '沒挖'}/20`);
      results.push(['封死的水洞：往上挖開、再往腳下墊方塊爬回地面', ok]);
    },
    sealedStairs: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 2700 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-2 ~-7 ~-2 ~2 ~-1 ~2 stone`);
      serverCmd(`execute at ${u} run fill ~ ~-6 ~ ~ ~-5 ~ water`);
      serverCmd(`execute at ${u} run fill ~ ~-4 ~ ~ ~-3 ~ dirt`);
      serverCmd(`execute at ${u} run fill ~ ~-2 ~ ~ ~-1 ~ air`);
      serverCmd(`execute at ${u} run fill ~-2 ~ ~-2 ~2 ~3 ~2 air`);
      serverCmd(`give ${u} wooden_pickaxe 1`); 
      const groundY = Math.floor(bot.entity.position.y);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-6 ~`);
      await sleep(1500);
      const { headInWater, inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      let died = false;
      let digAir = null;
      bot.once('death', () => { died = true; });
      const onDig = () => { if (digAir === null) digAir = bot.oxygenLevel; };
      bot.on('diggingCompleted', onDig);
      
      while (Date.now() - t0 < 60_000 && !died) {
        if (!inWater(bot) && bot.entity.position.y >= groundY - 1 && Date.now() - t0 > 2000) break;
        await sleep(300);
      }
      bot.off('diggingCompleted', onDig);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const out = !inWater(bot) && bot.entity.position.y >= groundY - 1;
      const ok = !died && out; 
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${died ? '溺死了 ❌' : out ? '爬回地面了 ✅' : `還在井裡（y=${Math.floor(bot.entity.position.y)}，地面 y=${groundY}）❌`}，開始挖的時候氧氣 ${digAir ?? '沒挖'}/20`);
      results.push(['封死的水洞（沒方塊）：挖開、墊高、再挖階梯爬回地面', ok]);
    },
    highBank: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 1800 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-5 ~-7 ~-5 ~5 ~-1 ~5 dirt`);
      serverCmd(`execute at ${u} run fill ~-4 ~-6 ~-4 ~4 ~-3 ~4 water`);
      serverCmd(`execute at ${u} run fill ~-4 ~-2 ~-4 ~4 ~3 ~4 air`);
      serverCmd(`execute at ${u} run fill ~-8 ~ ~-8 ~8 ~3 ~8 air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-4 ~`);
      await sleep(1500);
      const { inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      while (Date.now() - t0 < 50_000 && (inWater(bot) || Date.now() - t0 < 3000)) await sleep(400);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${inWater(bot) ? '還在水裡 ❌' : '上來了 ✅'}`);
      results.push(['岸太高：挖台階爬上去', !inWater(bot)]);
    },
    platform: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 2100 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-5 ~-7 ~-5 ~5 ~4 ~5 stone`);
      serverCmd(`execute at ${u} run fill ~-4 ~-6 ~-4 ~4 ~-3 ~4 water`);
      serverCmd(`execute at ${u} run fill ~-4 ~-2 ~-4 ~4 ~4 ~4 air`);
      serverCmd(`give ${u} dirt 16`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-4 ~`);
      await sleep(1500);
      const { inWater } = await import('../src/body/water.js');
      const t0 = Date.now();
      while (Date.now() - t0 < 70_000 && (inWater(bot) || Date.now() - t0 < 3000)) await sleep(400);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，${inWater(bot) ? '還在水裡 ❌' : '站上來了 ✅'}`);
      results.push(['沒有岸：墊方塊蓋小平台', !inWater(bot)]);
    },
    pillar: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 2400 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd(`execute at ${u} run fill ~-6 ~-6 ~-6 ~6 ~-1 ~6 stone`);
      serverCmd(`execute at ${u} run fill ~-5 ~-5 ~-5 ~5 ~-2 ~5 water`);
      serverCmd(`execute at ${u} run fill ~-6 ~-1 ~-6 ~6 ~3 ~6 air`);
      serverCmd(`give ${u} dirt 16`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-3 ~`);
      await sleep(2000);
      const { buildPlatform, inWater, airLevel } = await import('../src/body/water.js');
      const surface = airLevel(bot);
      const dirtBefore = bot.inventory.items().filter((i) => i.name === 'dirt').reduce((n, i) => n + i.count, 0);
      const t0 = Date.now();
      
      let msg = null;
      await runner.takeover('測試：墊高造平台', async () => { msg = await buildPlatform(bot).catch((e) => `錯誤：${e.message}`); });
      await sleep(800);
      const dirtUsed = dirtBefore - bot.inventory.items().filter((i) => i.name === 'dirt').reduce((n, i) => n + i.count, 0);
      const feetY = Math.floor(bot.entity.position.y);
      const ok = !inWater(bot) && feetY >= surface && dirtUsed > 0;
      console.log(msg ?? '（沒有回傳）');
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，用了 ${dirtUsed} 個泥土，腳在 y=${feetY}（水面 y=${surface}），${ok ? '站在平台上了 ✅' : inWater(bot) ? '還在水裡 ❌' : '沒有站在平台上 ❌'}`);
      results.push(['沒有岸：沉到底墊方塊，蓋平台站上去', ok]);
    },
    shield: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 3000 300 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 14000'); 
      serverCmd(`give ${u} iron_sword 1`);
      serverCmd(`give ${u} shield 1`);
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      await sleep(1500);
      const before = bot.critHits ?? 0;
      let blocks = 0;
      const onAct = () => { if (bot.shieldUp) blocks += 1; };
      const timer = setInterval(onAct, 500);
      for (const [x, z] of [[4, 0], [-4, 1], [0, 5]]) serverCmd(`execute at ${u} run summon zombie ~${x} ~ ~${z}`);
      for (const [x, z] of [[10, 6], [-9, -8]]) serverCmd(`execute at ${u} run summon skeleton ~${x} ~ ~${z}`);
      const t0 = Date.now();
      let died = false;
      bot.once('death', () => { died = true; });
      await sleep(3000);
      while (Date.now() - t0 < 60_000 && !died) {
        const left = Object.values(bot.entities).filter((e) => ['zombie', 'skeleton'].includes(e.name) && e.position.distanceTo(bot.entity.position) < 24).length;
        if (!left) break;
        await sleep(500);
      }
      clearInterval(timer);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const left = Object.values(bot.entities).filter((e) => ['zombie', 'skeleton'].includes(e.name) && e.position.distanceTo(bot.entity.position) < 24).length;
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，剩 ${left} 隻，生命 ${Math.round(bot.health)}，爆擊 ${(bot.critHits ?? 0) - before} 次，舉盾時間約 ${(blocks / 2).toFixed(0)} 秒，${died ? '死了 ❌' : '活著 ✅'}`);
      results.push(['盾牌＋爆擊打 5 隻怪', !died && left === 0]);
      
      await sleep(1500);
      serverCmd(`give ${u} cooked_beef 3`);
      serverCmd(`effect give ${u} minecraft:hunger 3 100`);
      await sleep(3500);
      const eat = await run('打完架吃東西', 'eat', {});
      results[results.length - 1][1] = eat.ok && !bot.shieldUp;
      console.log(`盾牌${bot.shieldUp ? '還舉著 ❌' : '已放下 ✅'}`);
    },
    minedown: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${7000 + Math.floor(Math.random() * 3000)} ${3000 + Math.floor(Math.random() * 3000)} 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd(`give ${u} iron_pickaxe[damage=245] 1`); 
      serverCmd(`give ${u} oak_log 4`);
      serverCmd(`give ${u} cobblestone 16`);
      serverCmd(`give ${u} torch 16`);
      serverCmd(`give ${u} cooked_beef 8`);
      await sleep(3000);
      const y0 = Math.floor(bot.entity.position.y);
      let died = false;
      bot.once('death', () => { died = true; });
      const r = await run('挖樓梯往下 20 格', 'mine_down', { y: y0 - 20 });
      const y1 = Math.floor(bot.entity.position.y);
      console.log(`從 y=${y0} 到 y=${y1}（下降 ${y0 - y1} 格），生命 ${Math.round(bot.health)}，${died ? '死了 ❌' : '活著'}`);
      const picks = bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe')).map((i) => i.name).join(', ') || '沒有';
      console.log(`身上的鎬子：${picks}`);
      results[results.length - 1][1] = r.ok && !died && y0 - y1 >= 18;
    },
    shieldLow: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 4200 600 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000'); 
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`give ${u} iron_sword 1`);
      serverCmd(`give ${u} shield 1`);
      await sleep(1500);
      const { equipShield } = await import('../src/body/combat.js');
      await equipShield(bot);
      serverCmd(`effect give ${u} minecraft:instant_damage 1 1`); 
      await sleep(800);
      const hp0 = bot.health;
      let up = 0;
      let samples = 0;
      const timer = setInterval(() => { samples += 1; if (bot.shieldUp) up += 1; }, 250);
      for (const [x, z] of [[9, 3], [-8, 5]]) serverCmd(`execute at ${u} run summon pillager ~${x} ~ ~${z}`);
      let died = false;
      bot.once('death', () => { died = true; });
      await sleep(20_000);
      clearInterval(timer);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      console.log(`20 秒：生命 ${Math.round(hp0)}→${died ? 0 : Math.round(bot.health)}，舉盾時間 ${Math.round((up / Math.max(1, samples)) * 100)}%，${died ? '死了 ❌' : '活著 ✅'}`);
      serverCmd('kill @e[type=pillager]');
      results.push(['血少時舉盾擋掠奪者', !died && up / Math.max(1, samples) > 0.4]);
    },
    shieldPush: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 4500 600 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`give ${u} iron_sword 1`);
      serverCmd(`give ${u} shield 1`);
      serverCmd(`effect give ${u} minecraft:hunger 20 255`); 
      await sleep(8000);
      const { equipShield } = await import('../src/body/combat.js');
      await equipShield(bot);
      serverCmd(`effect give ${u} minecraft:instant_damage 1 1`);
      await sleep(1000);
      const hp0 = bot.health;
      const crit0 = bot.critHits ?? 0;
      serverCmd(`execute at ${u} run summon pillager ~10 ~ ~0`);
      let died = false;
      bot.once('death', () => { died = true; });
      const t0 = Date.now();
      await sleep(2000);
      while (Date.now() - t0 < 30_000 && !died && Object.values(bot.entities).some((e) => e.name === 'pillager')) await sleep(500);
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n') || '（沒有反射事件）');
      const alive = Object.values(bot.entities).some((e) => e.name === 'pillager');
      console.log(`${((Date.now() - t0) / 1000).toFixed(1)} 秒，飢餓 ${bot.food}，${alive ? '掠奪者還在 ❌' : '打倒掠奪者 ✅'}，生命 ${Math.round(hp0)}→${died ? 0 : Math.round(bot.health)}，爆擊 ${(bot.critHits ?? 0) - crit0} 次`);
      serverCmd('kill @e[type=pillager]');
      results.push(['血少時舉盾推進打倒掠奪者', !alive && !died]);
    },
    minedownCave: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers 4800 600 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd('time set 1000');
      serverCmd(`execute at ${u} run fill ~-3 ~-11 ~-3 ~3 ~-6 ~3 air`);
      serverCmd(`give ${u} iron_pickaxe 1`);
      serverCmd(`give ${u} oak_log 2`);
      serverCmd(`give ${u} torch 16`);
      serverCmd(`give ${u} cobblestone 32`);
      await sleep(1500);
      const y0 = Math.floor(bot.entity.position.y);
      let died = false;
      bot.once('death', () => { died = true; });
      const r = await run('撞到洞穴也要繼續往下', 'mine_down', { y: y0 - 24 });
      const y1 = Math.floor(bot.entity.position.y);
      console.log(`從 y=${y0} 到 y=${y1}（下降 ${y0 - y1} 格），生命 ${Math.round(bot.health)}，${died ? '死了 ❌' : '活著'}`);
      results[results.length - 1][1] = r.ok && !died && y0 - y1 >= 20;
    },
    tablecraft: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      for (const [item, gives] of [['stone_hoe', ['cobblestone 2', 'stick 2']], ['wooden_pickaxe', ['oak_planks 3', 'stick 2']], ['stone_pickaxe', ['cobblestone 3', 'stick 2']]]) {
        serverCmd(`clear ${u}`);
        for (const g of gives) serverCmd(`give ${u} ${g}`);
        serverCmd(`give ${u} crafting_table 1`);
        serverCmd(`execute at ${u} run fill ~-3 ~-1 ~-3 ~3 ~-1 ~3 stone`);
        serverCmd(`execute at ${u} run fill ~-3 ~ ~-3 ~3 ~3 ~3 air`);
        await sleep(1500);
        const r = await run(`自己放工作台做 ${item}`, 'craft_item', { item, count: 1 });
        results[results.length - 1][1] = r.ok && bot.inventory.items().some((i) => i.name === item);
      }
    },
    autojump: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${16000 + Math.floor(Math.random() * 800)} 500 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('kill @e[type=!player,distance=..64]');
      const o = bot.entity.position.floored();
      serverCmd(`fill ${o.x - 4} ${o.y - 1} ${o.z - 4} ${o.x + 4} ${o.y - 1} ${o.z + 4} stone`);
      serverCmd(`fill ${o.x - 4} ${o.y} ${o.z - 4} ${o.x + 4} ${o.y + 4} ${o.z + 4} air`);
      serverCmd(`fill ${o.x - 4} ${o.y} ${o.z + 2} ${o.x + 4} ${o.y} ${o.z + 4} stone`); 
      serverCmd(`fill ${o.x - 4} ${o.y} ${o.z - 4} ${o.x + 4} ${o.y} ${o.z - 2} stone`); 
      serverCmd(`tp ${u} ${o.x + 0.5} ${o.y} ${o.z + 0.5} 0 0`); 
      await sleep(2000);
      const tryMove = async (ctrl, label) => {
        const y0 = bot.entity.position.y;
        await bot.look(0, 0, true); 
        let maxY = y0;
        let pulls = 0;
        const onPos = () => { pulls += 1; };
        bot._client.on('position', onPos);
        setTimeout(() => bot._client.off('position', onPos), 3600);
        setTimeout(() => console.log(`  （期間被伺服器拉回 ${pulls} 次）`), 3600);
        const track = () => { maxY = Math.max(maxY, bot.entity.onGround ? bot.entity.position.y : maxY); };
        bot.on('physicsTick', track);
        bot.setControlState(ctrl, true);
        await sleep(3000);
        bot.clearControlStates();
        await sleep(500);
        bot.off('physicsTick', track);
        const up = maxY >= y0 + 0.9; 
        console.log(`${label}：${up ? '跳上台階了 ✅' : '卡在原地 ❌'}`);
        results.push([label, up]);
        serverCmd(`tp ${u} ${o.x + 0.5} ${o.y} ${o.z + 0.5} 0 0`);
        await sleep(1500);
      };
      await tryMove('forward', '往前走遇到台階');
      await tryMove('back', '面向前、往後退遇到台階');
    },
    edge: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${15000 + Math.floor(Math.random() * 800)} 500 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`give ${u} iron_pickaxe 1`);
      const o = bot.entity.position.floored();
      serverCmd(`fill ${o.x - 2} ${o.y - 22} ${o.z - 2} ${o.x + 3} ${o.y + 3} ${o.z + 2} air`);
      serverCmd(`fill ${o.x - 2} ${o.y - 23} ${o.z - 2} ${o.x + 3} ${o.y - 23} ${o.z + 2} stone`);
      serverCmd(`setblock ${o.x + 1} ${o.y - 1} ${o.z} stone`);
      serverCmd(`tp ${u} ${o.x + 0.8} ${o.y} ${o.z + 0.5}`);
      await sleep(2000);
      const y0 = bot.entity.position.y;
      console.log(`站在 (${bot.entity.position.x.toFixed(2)}, ${y0.toFixed(2)})，正下方 ${bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))?.name}`);
      const { digInReach } = await import('../src/body/mining.js');
      const floor = bot.blockAt(o.offset(1, -1, 0));
      const dug = await digInReach(bot, floor);
      const r = await run('叫她挖腳下撐著的方塊', 'dig_block', { x: o.x + 1, y: o.y - 1, z: o.z });
      await sleep(1000);
      const fell = bot.entity.position.y < y0 - 1;
      console.log(`digInReach 回傳 ${dug}，${fell ? '掉下去了 ❌' : '沒掉下去 ✅'}`);
      results[results.length - 1][1] = !r.ok && !fell && !dug;
    },
    farm: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${12000 + Math.floor(Math.random() * 800)} 500 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`execute at ${u} run fill ~-6 ~-1 ~-6 ~6 ~-1 ~6 grass_block`);
      serverCmd(`execute at ${u} run fill ~-6 ~ ~-6 ~6 ~4 ~6 air`);
      serverCmd(`execute at ${u} run setblock ~3 ~-1 ~ water`);
      serverCmd(`give ${u} wheat_seeds 8`);
      serverCmd(`give ${u} cobblestone 4`);
      serverCmd(`give ${u} stick 2`);
      serverCmd(`give ${u} crafting_table 1`);
      await sleep(1500);
      const r1 = await run('水邊翻土種小麥', 'farm', { plots: 6 });
      const crops = () => bot.findBlocks({ matching: bot.registry.blocksByName.wheat.id, maxDistance: 10, count: 50 }).length;
      const n = crops();
      console.log(`田裡有 ${n} 格小麥`);
      results[results.length - 1][1] = r1.ok && n >= 5;
      serverCmd(`execute at ${u} run fill ~-8 ~-2 ~-8 ~8 ~2 ~8 wheat[age=7] replace wheat`);
      await sleep(1500);
      const r2 = await run('收成成熟的小麥並補種', 'farm', { plots: 1 });
      const wheat = bot.inventory.items().filter((i) => i.name === 'wheat').reduce((a, i) => a + i.count, 0);
      console.log(`收到 ${wheat} 個小麥，田裡還有 ${crops()} 格小麥（補種）`);
      results[results.length - 1][1] = r2.ok && wheat >= 5 && crops() >= 5;
    },
    breed: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${13000 + Math.floor(Math.random() * 800)} 500 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`give ${u} wheat 4`);
      serverCmd(`execute at ${u} run summon cow ~4 ~ ~`);
      serverCmd(`execute at ${u} run summon cow ~-4 ~ ~2`);
      await sleep(1500);
      const r = await run('餵兩隻牛生小牛', 'breed_animals', { animal: 'cow' });
      if (process.env.DEBUG_BREED) {
        await sleep(5000);
        const cows = Object.values(bot.entities).filter((e) => e.name === 'cow' && bot.entity.position.distanceTo(e.position) < 16);
        console.log(`附近的牛 ${cows.length} 隻：`, cows.map((c) => `高${c.height?.toFixed?.(2)} meta16=${c.metadata?.[16]} meta15=${c.metadata?.[15]} meta17=${c.metadata?.[17]}`).join('｜'));
        serverCmd(`execute at ${u} if entity @e[type=cow,distance=..16,nbt={Age:-24000}] run say 伺服器：有小牛`);
        serverCmd(`execute at ${u} store result score @p dummy run say 伺服器檢查完`);
      }
      results[results.length - 1][1] = r.ok && /生了/.test(r.text);
    },
    findAnimals: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${14000 + Math.floor(Math.random() * 800)} 500 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..80]');
      serverCmd(`give ${u} iron_pickaxe 1`);
      serverCmd(`give ${u} cobblestone 16`);
      
      serverCmd(`execute at ${u} run fill ~-6 ~-1 ~-6 ~46 ~-1 ~6 grass_block`);
      serverCmd(`execute at ${u} run fill ~-6 ~ ~-6 ~46 ~20 ~6 air`);
      serverCmd(`execute at ${u} run summon cow ~40 ~ ~ {PersistenceRequired:1b}`);
      serverCmd(`execute at ${u} run summon cow ~41 ~ ~2 {PersistenceRequired:1b}`);
      serverCmd(`execute at ${u} run fill ~-2 ~-14 ~-2 ~2 ~-10 ~2 air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-14 ~`);
      await sleep(2000);
      const { isUnderground } = await import('../src/world/perception.js');
      console.log(`起點在地底：${isUnderground(bot) ? '是' : '否'}`);
      const r = await run('從地底出發找牛', 'find_animals', { animal: 'cow' });
      const cow = Object.values(bot.entities).find((e) => e.name === 'cow' && bot.entity.position.distanceTo(e.position) <= 8);
      results[results.length - 1][1] = r.ok && !!cow && !isUnderground(bot);
    },
    tower: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${11000 + Math.floor(Math.random() * 800)} 200 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`execute at ${u} run fill ~-2 ~ ~-2 ~2 ~12 ~2 air`);
      serverCmd(`give ${u} dirt 32`);
      await sleep(1500);
      const { towerUp } = await import('../src/body/unstuck.js');
      const y0 = bot.entity.position.y;
      const t0 = Date.now();
      let placed = 0;
      await runner.takeover('測試：搭高', async () => { placed = await towerUp(bot, 8); });
      await sleep(500);
      const gained = Math.round(bot.entity.position.y - y0);
      const sec = (Date.now() - t0) / 1000;
      console.log(`空地搭高：放了 ${placed} 個，升高 ${gained} 格，${sec.toFixed(1)} 秒（每格 ${(sec / Math.max(1, gained)).toFixed(2)} 秒）`);
      results.push(['空地原地搭高 8 格', gained >= 8 && sec < 12]);
      
      
      serverCmd(`execute at ${u} run fill ~3 ~-15 ~-1 ~5 ~-9 ~1 stone`);
      serverCmd(`execute at ${u} run fill ~4 ~-14 ~ ~4 ~6 ~ air`);
      serverCmd(`execute at ${u} run tp ${u} ~4 ~-14 ~`);
      await sleep(2000);
      const y1 = Math.floor(bot.entity.position.y);
      const r = await run('6 格深的窄坑墊方塊爬出來', 'get_unstuck', {});
      results[results.length - 1][1] = r.ok && bot.entity.position.y >= y1 + 5;
    },
    highCave: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${9000 + Math.floor(Math.random() * 800)} -300 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`execute at ${u} run fill ~-15 ~28 ~-15 ~15 ~30 ~15 stone`);
      await sleep(1500);
      const { isUnderground, skyOpen } = await import('../src/world/perception.js');
      const under = isUnderground(bot);
      console.log(`洞頂在頭上 28 格：判斷${under ? '在地底 ✅' : '在地面 ❌'}`);
      const r = await run('高洞頂要走到露天的地方', 'go_to_surface', {});
      const p = bot.entity.position.floored();
      const sky = skyOpen(bot, p);
      console.log(`結束位置 (${p.x}, ${p.y}, ${p.z})：${sky ? '頭上是天空 ✅' : '頭上還有東西 ❌'}`);
      results[results.length - 1][1] = under && r.ok && sky && !isUnderground(bot);
    },
    weapon: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${7000 + Math.floor(Math.random() * 800)} 300 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('weather clear');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd(`give ${u} iron_pickaxe 1`);
      serverCmd(`give ${u} bread 8`);
      serverCmd(`give ${u} iron_sword 1`);
      await sleep(1500);
      await bot.equip(bot.inventory.items().find((i) => i.name === 'iron_pickaxe'), 'hand');
      serverCmd(`execute at ${u} run summon zombie ~4 ~ ~ {PersistenceRequired:1b}`);
      serverCmd(`execute at ${u} run summon zombie ~-4 ~ ~2 {PersistenceRequired:1b}`);
      await sleep(800);
      const held = [];
      
      const write = bot._client.write.bind(bot._client);
      bot._client.write = (name, data) => {
        if (name === 'use_entity' && (data.mouse === 1 || data.type === 1 || data.mouse?.type === 'attack')) held.push(bot.heldItem?.name ?? '空手');
        return write(name, data);
      };
      const swap = setTimeout(() => bot.equip(bot.inventory.items().find((i) => i.name === 'bread'), 'hand').catch(() => {}), 2500);
      const r = await run('每一下都用劍', 'hunt_monsters', { seconds: 20 });
      clearTimeout(swap);
      bot._client.write = write;
      const sword = held.filter((h) => h === 'iron_sword').length;
      console.log(`揮了 ${held.length} 下，用劍 ${sword} 下：${held.join(' ')}`);
      results[results.length - 1][1] = held.length > 0 && sword === held.length;
    },
    barter: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${-5600 - Math.floor(Math.random() * 800)} 900 0 40 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`give ${u} gold_ingot 12`);
      serverCmd(`give ${u} crafting_table 1`);
      
      if (process.env.BARTER_WORN) serverCmd(`item replace entity ${u} armor.feet with golden_boots`);
      const off = process.env.BARTER_WORN ? 4 : 20;
      serverCmd(`execute at ${u} run summon piglin ~${off} ~ ~ {IsImmuneToZombification:1b,PersistenceRequired:1b,CanPickUpLoot:1b}`);
      serverCmd(`execute at ${u} run summon piglin ~-${off} ~ ~ {IsImmuneToZombification:1b,PersistenceRequired:1b,CanPickUpLoot:1b}`);
      await sleep(2000);
      let hurt = false;
      const onHurt = (e) => { if (e === bot.entity) hurt = true; };
      bot.on('entityHurt', onHurt);
      const r = await run('跟豬布林交易', 'barter_with_piglin', { count: 8 });
      bot.off('entityHurt', onHurt);
      const boots = bot.inventory.slots[8]?.name;
      console.log(`靴子：${boots}，被打：${hurt ? '是 ❌' : '否'}`);
      results[results.length - 1][1] = r.ok && boots === 'golden_boots' && !hurt && bot.inventory.items().some((i) => !['gold_ingot', 'crafting_table', 'dirt', 'cobblestone'].includes(i.name));
      serverCmd('kill @e[type=piglin]');
    },
    minedownDrip: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`spreadplayers ${5600 + Math.floor(Math.random() * 800)} -900 0 4 false ${u}`);
      await sleep(2500);
      serverCmd('time set 1000');
      serverCmd('kill @e[type=!player,distance=..64]');
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd(`execute at ${u} run fill ~-6 ~-26 ~-6 ~6 ~-6 ~6 air`);
      serverCmd(`execute at ${u} run fill ~-6 ~-5 ~-6 ~6 ~-5 ~6 pointed_dripstone[vertical_direction=down]`);
      serverCmd(`give ${u} iron_pickaxe 1`);
      serverCmd(`give ${u} oak_log 2`);
      serverCmd(`give ${u} torch 16`);
      serverCmd(`give ${u} cobblestone 32`);
      await sleep(1500);
      const y0 = Math.floor(bot.entity.position.y);
      let died = false;
      let hurt = 0;
      const onHealth = () => { hurt = Math.max(hurt, 20 - bot.health); };
      bot.on('health', onHealth);
      bot.once('death', () => { died = true; });
      const r = await run('洞頂掛鐘乳石不能摔下去', 'mine_down', { y: y0 - 24 });
      bot.off('health', onHealth);
      const y1 = Math.floor(bot.entity.position.y);
      console.log(`從 y=${y0} 到 y=${y1}，最多掉了 ${hurt} 滴血，${died ? '死了 ❌' : '活著'}：${r.text}`.slice(0, 300));
      results[results.length - 1][1] = !died && hurt <= 4;
    },
    sleep: async () => {
      if (!consoleFile) return console.log('（略過睡覺測試：沒有設定 SERVER_CONSOLE）');
      serverCmd(`give ${bot.username} red_bed 1`);
      serverCmd('time set 13000');
      serverCmd('kill @e[type=!player,type=!item]'); 
      await sleep(1500);
      await run('睡覺', 'sleep_in_bed', {});
    },
    gear: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`clear ${u}`);
      serverCmd(`give ${u} oak_log 8`);
      serverCmd(`give ${u} cobblestone 20`);
      serverCmd(`give ${u} iron_ingot 30`);
      await sleep(3000);
      const { nextUpgrade, upgradeEquipment } = await import('../src/skills/index.js');
      console.log('背包：', bot.inventory.items().map((i) => `${i.name}×${i.count}`).join(', '), '→ 第一個升級：', nextUpgrade(bot));
      const made = [];
      for (let k = 0; k < 12 && nextUpgrade(bot); k++) {
        const r = await upgradeEquipment(bot, skills).catch((e) => `錯誤：${e.message}`);
        made.push(r);
      }
      const armor = [5, 6, 7, 8].map((i) => bot.inventory.slots[i]?.name ?? '-');
      console.log(`\n=== 自動升級裝備 ===\n做出：${made.join(', ')}\n穿著：${armor.join(', ')}，副手：${bot.inventory.slots[45]?.name ?? '-'}`);
      results.push(['自動升級裝備', made.includes('iron_pickaxe') && made.includes('iron_sword') && armor[1] === 'iron_chestplate']);
    },
    combat: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd(`execute at ${u} run summon zombie ~6 ~ ~`);
      serverCmd(`execute at ${u} run summon skeleton ~-7 ~ ~`);
      serverCmd(`execute at ${u} run summon creeper ~ ~ ~8`);
      await sleep(1000);
      const r = await run('主動打怪', 'hunt_monsters', { seconds: 60 });
      await runner.reflexBusy;
      console.log(events.splice(0).join('\n'));
      results[results.length - 1][1] = r.ok && /打倒 [1-9]/.test(r.text);
    },
    house: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`give ${u} cobblestone 64`);
      serverCmd(`give ${u} oak_planks 12`);
      serverCmd(`give ${u} torch 4`);
      serverCmd(`give ${u} red_bed 1`);
      serverCmd('time set day');
      await sleep(1500);
      serverCmd(`spreadplayers 40 10 0 4 false ${u}`); 
      await sleep(3000);
      await run('蓋家', 'build_house', {});
    },
    crowd: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`spreadplayers 140 40 0 4 false ${u}`);
      serverCmd(`give ${u} iron_sword 1`);
      serverCmd(`item replace entity ${u} armor.chest with iron_chestplate`);
      serverCmd(`item replace entity ${u} armor.legs with iron_leggings`);
      serverCmd(`effect give ${u} minecraft:instant_health 1 5`);
      serverCmd('time set night');
      await sleep(3000);
      for (const [x, z] of [[5, 0], [-5, 1], [0, 6]]) serverCmd(`execute at ${u} run summon zombie ~${x} ~ ~${z}`);
      serverCmd(`execute at ${u} run summon skeleton ~-3 ~ ~-7`);
      await sleep(500);
      const hp0 = bot.health;
      const r = await run('同時被 4 隻怪圍攻', 'wait', { seconds: 30 });
      await runner.reflexBusy;
      const ev = events.splice(0);
      console.log(ev.join('\n'));
      const left = Object.values(bot.entities).filter((e) => ['zombie', 'skeleton'].includes(e.name) && bot.entity.position.distanceTo(e.position) < 16).length;
      console.log(`生命 ${Math.round(hp0)} → ${Math.round(bot.health)}，附近還剩 ${left} 隻怪`);
      results[results.length - 1][1] = bot.health > 0 && left <= 1;
      serverCmd('time set day');
    },
    smelt: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`spreadplayers 60 30 0 4 false ${u}`);
      serverCmd(`give ${u} raw_iron 2`);
      serverCmd(`give ${u} coal 2`);
      serverCmd(`give ${u} furnace 1`);
      await sleep(3000);
      const t0 = Date.now();
      const r1 = await run('放進熔爐', 'smelt', { item: 'raw_iron', count: 2 });
      const putSec = (Date.now() - t0) / 1000;
      console.log(`放進熔爐花了 ${putSec.toFixed(1)} 秒（不用站著等）`);
      await sleep(22_000);
      const r2 = await run('回去拿成品', 'collect_smelted', {});
      results[results.length - 1][1] = r1.ok && putSec < 10 && /\+2 iron_ingot/.test(r2.text);
    },
    surface: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`spreadplayers ${5100 + Math.floor(Math.random() * 2000)} ${600 + Math.floor(Math.random() * 2000)} 0 4 false ${u}`);
      serverCmd(`give ${u} stone_pickaxe 1`);
      serverCmd(`give ${u} cobblestone 16`);
      await sleep(3000);
      serverCmd(`execute at ${u} run fill ~-2 ~-16 ~-2 ~2 ~-10 ~2 stone`);
      serverCmd(`execute at ${u} run fill ~ ~-13 ~ ~ ~-12 ~ air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-13 ~`);
      await sleep(2000);
      const y0 = bot.entity.position.y;
      const r = await run('從地底回到地面', 'go_to_surface', {});
      results[results.length - 1][1] = r.ok && bot.entity.position.y >= y0 + 10;
    },
    mine: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`spreadplayers 100 -60 0 4 false ${u}`);
      serverCmd(`give ${u} stone_pickaxe 1`);
      serverCmd('time set day');
      await sleep(3000);
      
      serverCmd(`execute at ${u} run fill ~-4 ~-9 ~-4 ~4 ~-1 ~4 stone`);
      for (const [x, y, z] of [[3, -5, 2], [3, -5, 3], [3, -6, 2], [2, -5, 3]]) serverCmd(`execute at ${u} run setblock ~${x} ~${y} ~${z} iron_ore`);
      await sleep(1500);
      const r = await run('連續挖鐵礦脈', 'collect_block', { block: 'iron_ore', count: 4, _maxDistance: 12 });
      results[results.length - 1][1] = r.ok && /挖了 4\/4/.test(r.text);
    },
    stuck: async () => {
      if (!consoleFile) return console.log('（略過：沒有設定 SERVER_CONSOLE）');
      const u = bot.username;
      serverCmd(`spreadplayers 60 30 0 4 false ${u}`);
      serverCmd(`give ${u} iron_pickaxe 1`);
      serverCmd(`give ${u} cobblestone 32`);
      serverCmd('time set day');
      await sleep(3000);
      
      serverCmd(`execute at ${u} run fill ~-1 ~-5 ~-1 ~1 ~-1 ~1 stone`);
      serverCmd(`execute at ${u} run fill ~ ~-4 ~ ~ ~-1 ~ air`);
      serverCmd(`execute at ${u} run tp ${u} ~ ~-4 ~`);
      await sleep(2000);
      const y0 = Math.floor(bot.entity.position.y);
      const r1 = await run('困在坑裡', 'get_unstuck', {});
      results[results.length - 1][1] = r1.ok && bot.entity.position.y >= y0 + 3;
      
      serverCmd(`execute at ${u} run fill ~-3 ~-1 ~-3 ~3 ~6 ~3 stone`);
      serverCmd(`execute at ${u} run fill ~ ~ ~ ~ ~1 ~ air`);
      await sleep(2000);
      const p0 = bot.entity.position.clone();
      const r2 = await run('被石頭包住', 'get_unstuck', {});
      results[results.length - 1][1] = r2.ok && bot.entity.position.distanceTo(p0) >= 3;
    },
    explore: async () => {
      await run('探索', 'explore', { direction: 'north', distance: 24 });
      await run('觀察', 'look_around', {});
    },
  };

  for (const [name, fn] of Object.entries(steps)) {
    if (only.length && !only.includes(name)) continue;
    console.log(`\n########## ${name} ##########`);
    await fn();
  }

  if (bot.critHits) console.log(`爆擊次數：${bot.critHits}`);
  console.log('\n===== 結果 =====');
  for (const [label, ok] of results) console.log(`${ok ? '✅' : '❌'} ${label}`);
  bot.quit();
  setTimeout(() => process.exit(0), 500);
});
