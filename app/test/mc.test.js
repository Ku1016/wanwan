
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Atlas, DROP_LIFETIME_MS } from '../src/world/atlas.js';
import { runSkill, skillList, validateInput } from '../src/control/play.js';
import { createBody, startApi } from '../src/mc.js';
import { createMc, MC, skillLine } from '../dsh-bridge/lib/mc.js';
import { procsOf, SERVICES, stopService } from '../workbench/procs.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const SKILLS = [
  { name: 'collect_block', description: '尋路到最近的指定方塊並挖掘。例如 log。', input_schema: { type: 'object', properties: { block: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 64 } }, required: ['block', 'count'] } },
  { name: 'chat', description: '在遊戲聊天室說話。', input_schema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } },
];

test('FR-29：小地圖記得地點、設施、箱子、上次死在哪；存檔重開還在；掉落物過 5 分鐘就不算來得及撿', () => {
  const file = path.join(tmp('atlas-'), 'mc-atlas.json');
  let t = 1_000_000;
  const a = new Atlas(file, { now: () => t });
  assert.equal(a.text(), '', '什麼都還沒記就沒有字');
  a.setPlace('家', { x: 10.7, y: 64, z: -3.2 });
  a.remember('world', 'crafting_table', { x: 12, y: 64, z: 0 });
  a.remember('world', 'crafting_table', { x: 13, y: 64, z: 0 }); 
  a.remember('world', 'crafting_table', { x: 40, y: 64, z: 0 });
  assert.deepEqual(a.nearest('world', 'crafting_table', { x: 41, y: 64, z: 0 }), [{ x: 40, y: 64, z: 0 }, { x: 12, y: 64, z: 0 }]);
  assert.deepEqual(a.nearest('world', 'crafting_table', { x: 41, y: 64, z: 0 }, 6), [{ x: 40, y: 64, z: 0 }]);
  a.forget('world', 'crafting_table', { x: 40, y: 64, z: 0 });
  assert.equal(a.nearest('world', 'crafting_table', { x: 0, y: 64, z: 0 }).length, 1);
  a.setChest({ x: 5, y: 63, z: 5 }, { iron_ingot: 3 });
  assert.equal(a.chestWith('iron_ingot', { x: 0, y: 0, z: 0 }).length, 1);
  assert.equal(a.chestWith('diamond').length, 0);
  a.setLastDeath({ x: 1, y: 2, z: 3 }, 'stone×4');
  assert.equal(a.recoverableDeath().secondsLeft, 300);
  assert.match(a.text({ x: 0, y: 64, z: 0 }), /剛死掉：東西（stone×4）掉在 \(1, 2, 3\)[\s\S]*家 \(10, 64, -4\)[\s\S]*工作台 \(12, 64, 0\)[\s\S]*iron_ingot×3/);
  t += DROP_LIFETIME_MS + 1;
  assert.equal(a.recoverableDeath(), null);
  const again = new Atlas(file);
  assert.deepEqual(again.data.places['家'], { x: 10, y: 64, z: -4 });
  assert.equal(again.chestWith('iron_ingot').length, 1);
  a.setChest({ x: 5, y: 63, z: 5 }, null);
  assert.equal(a.chestWith('iron_ingot').length, 0, '箱子不見了就拿掉');
});

test('FR-29：照她說的做一個動作：沒有這個動作、參數不對都回具體原因；說話這類不用排隊；其他交給動作排程器', async () => {
  assert.equal(validateInput(SKILLS[0].input_schema, { block: 'log', count: 3 }), null);
  assert.match(validateInput(SKILLS[0].input_schema, { block: 'log' }), /缺少參數 count/);
  assert.match(validateInput(SKILLS[0].input_schema, { block: 'log', count: 1.5 }), /count 要是整數/);
  assert.match(validateInput(SKILLS[0].input_schema, { block: 'log', count: 99 }), /不能大於 64/);
  assert.match(validateInput(SKILLS[0].input_schema, { block: 'log', count: 1, speed: 2 }), /沒有 speed 這個參數（有的是 block、count）/);
  const ran = [];
  const skills = {
    chat: { ...SKILLS[1], run: async (i) => { ran.push(['chat', i.message]); return '說了'; } },
    collect_block: { ...SKILLS[0], run: async () => '挖到 3 個', timeoutMs: 5000 },
  };
  const runner = { run: async (name, fn, ms) => { ran.push(['runner', name, ms]); return { ok: true, text: await fn(null) }; } };
  const bot = { inventory: { items: () => [] }, registry: {}, entities: {} };
  assert.deepEqual(await runSkill({ bot, runner, skills, name: 'fly', input: {} }), { ok: false, text: '沒有 fly 這個動作。' });
  assert.match((await runSkill({ bot, runner, skills, name: 'collect_block', input: { block: 'log' } })).text, /參數不對：缺少參數 count/);
  assert.deepEqual(await runSkill({ bot, runner, skills, name: 'chat', input: { message: '嗨' } }), { ok: true, text: '說了' });
  assert.deepEqual(await runSkill({ bot, runner, skills, name: 'collect_block', input: { block: 'log', count: 3 } }), { ok: true, text: '挖到 3 個' });
  assert.deepEqual(ran, [['chat', '嗨'], ['runner', 'collect_block', 5000]], '說話沒經過排程器；挖東西用技能自己的時間上限');
  assert.deepEqual(skillList(skills).map((s) => s.name), ['chat', 'collect_block']);
});

test('FR-29：身體不在遊戲裡時照實說；記有名字的地點；這段時間發生的事跟著結果給她、給過就清掉；本機入口要帶密碼', async () => {
  const atlas = new Atlas(null);
  const me = createBody({ atlas });
  assert.match(me.look().text, /身體現在不在遊戲裡/);
  assert.equal((await me.act('chat', { message: '嗨' })).ok, false);
  assert.deepEqual(me.skills().skills, []);
  const said = [];
  me.state.body = { bot: { entity: { position: { x: 3.5, y: 70, z: -8.2 } }, inventory: { items: () => [] }, registry: {}, entities: {} }, runner: { current: null, interrupt: () => {} }, skills: { chat: { ...SKILLS[1], run: async (i) => { said.push(i.message); return '說了'; } } } };
  me.note('身體自己先保命了：被殭屍打');
  const r = await me.act('chat', { message: '嗨' });
  assert.deepEqual(said, ['嗨']);
  assert.match(r.text, /說了\n這段時間發生的：\n- 身體自己先保命了：被殭屍打/);
  assert.equal((await me.act('chat', { message: '再一次' })).text, '說了', '同一件事不重複給');
  assert.match((await me.act('mark_place', { name: '家' })).text, /記下地點「家」\(3, 70, -9\)/);
  assert.deepEqual(atlas.data.places['家'], { x: 3, y: 70, z: -9 });
  assert.equal((await me.act('mark_place', {})).ok, false);
  assert.ok(me.skills().skills.some((s) => s.name === 'mark_place'));
  assert.match(me.stop().text, /本來就沒有在做動作/);

  const server = startApi(me, { port: 0, token: 'secret', urlFile: null });
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body, token = 'secret') => fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body ?? {}) });
  assert.equal((await post('/mc/skills', {}, 'wrong')).status, 403);
  assert.equal((await fetch(`${base}/mc/skills`, { headers: { authorization: 'Bearer secret' } })).status, 405);
  assert.deepEqual((await (await post('/mc/skills')).json()).skills.map((s) => s.name), ['chat', 'mark_place']);
  assert.deepEqual(await (await post('/mc/do', { name: 'chat', input: { message: '從入口' } })).json(), { ok: true, text: '說了' });
  assert.equal((await post('/mc/nope')).status, 404);
  server.close();
});


function fakeBody(dir, { online = true } = {}) {
  const calls = [];
  const state = { online, look: '生命 20/20 飢餓 18/20' };
  fs.writeFileSync(path.join(dir, 'mc-url'), 'http://mc.test\n');
  fs.writeFileSync(path.join(dir, 'token'), 'secret\n');
  const fetchFn = async (url, init) => {
    if (!state.online) throw new Error('連不上');
    const route = url.replace('http://mc.test', '');
    const body = JSON.parse(init.body);
    calls.push([route, body]);
    assert.equal(init.headers.authorization, 'Bearer secret');
    const reply = route === '/mc/skills' ? { ok: true, skills: SKILLS } : route === '/mc/look' ? { ok: true, text: state.look } : route === '/mc/stop' ? { ok: true, text: '停下了正在做的 collect_block。' } : { ok: true, text: `做了 ${body.name}` };
    return { ok: true, json: async () => reply };
  };
  return { calls, state, fetchFn, urlFile: path.join(dir, 'mc-url'), tokenFile: path.join(dir, 'token') };
}

test('FR-29：身體在遊戲裡她才有 mc 工具；說明裡列出每個動作；看現況、做動作、停下來都轉給身體；沒有的動作回有哪些', async () => {
  const dir = tmp('mc-');
  const f = fakeBody(dir, { online: false });
  const mc = createMc({ ...f, timers: false, knowledgeDir: dir });
  assert.deepEqual(mc.tools(), [], '身體沒開：沒有這個工具');
  await mc.refresh();
  assert.deepEqual(mc.tools(), []);
  f.state.online = true;
  assert.equal(await mc.refresh(), true);
  const [tool] = mc.tools();
  assert.equal(tool.name, 'mc');
  assert.equal(skillLine(SKILLS[0]), 'collect_block(block, count) 尋路到最近的指定方塊並挖掘');
  assert.match(tool.description, /collect_block\(block, count\) 尋路到最近的指定方塊並挖掘\nchat\(message\) 在遊戲聊天室說話/);
  assert.match(tool.description, /身體會自己先保命，其他的動作都等你說才做/);
  f.calls.length = 0;
  assert.deepEqual(await tool.execute({ do: 'look' }), { ok: true, note: '生命 20/20 飢餓 18/20' });
  assert.deepEqual(await tool.execute({ do: 'collect_block', args: { block: 'log', count: 3 } }), { ok: true, note: '做了 collect_block' });
  assert.match((await tool.execute({ do: 'stop' })).note, /停下了/);
  assert.deepEqual(f.calls, [['/mc/look', {}], ['/mc/do', { name: 'collect_block', input: { block: 'log', count: 3 } }], ['/mc/stop', {}]]);
  const none = await tool.execute({ do: 'fly' });
  assert.equal(none.ok, false);
  assert.match(none.note, /沒有「fly」這個動作。有的是：collect_block、chat/);
  assert.match((await tool.execute({ do: 'help', args: { name: 'collect_block' } })).note, /一定要給：block、count/);
  assert.equal((await tool.execute({})).ok, false);
  
  fs.writeFileSync(path.join(dir, '05-挖礦.md'), '# 挖礦\n鐵礦要石鎬以上。');
  assert.match((await tool.execute({ do: 'guide' })).note, /05-挖礦/);
  assert.match((await tool.execute({ do: 'guide', args: { name: '挖礦' } })).note, /鐵礦要石鎬以上/);
  assert.equal((await tool.execute({ do: 'guide', args: { name: '釣魚' } })).ok, false);
  
  f.state.online = false;
  const gone = await tool.execute({ do: 'look' });
  assert.equal(gone.ok, false);
  assert.match(gone.note, /身體的程式叫不到/);
  assert.deepEqual(mc.tools(), []);
});

test('FR-29：她說要繼續玩（keep）才會每一輪結束後再拿遊戲狀況給她看；她說停（rest）就不拿；她正在一輪裡不拿；一小時幾輪是主人設的，到了照實告訴她一次', async () => {
  const dir = tmp('mc-');
  const f = fakeBody(dir);
  const told = [];
  let t = 10_000_000, busy = false;
  const mc = createMc({ ...f, timers: false, tell: async (text) => { told.push(text); }, running: () => busy, turnsPerHour: () => 2, now: () => t });
  await mc.refresh();
  const [tool] = mc.tools();
  assert.equal((await mc.tick()).why, '她沒說要繼續玩', '她沒說要繼續玩：程式不替她決定');
  assert.match((await tool.execute({ do: 'keep' })).note, /一小時最多 2 輪/);
  mc.turnEnded();
  assert.equal((await mc.tick()).why, '上一輪才剛結束');
  t += MC.gapMs;
  busy = true;
  assert.equal((await mc.tick()).why, '她正在一輪裡');
  busy = false;
  assert.equal((await mc.tick()).woke, true);
  assert.match(told[0], /你說過要繼續玩，上一輪結束了。現在遊戲裡：\n生命 20\/20 飢餓 18\/20/);
  t += MC.gapMs; assert.equal((await mc.tick()).woke, true);
  t += MC.gapMs;
  const capped = await mc.tick();
  assert.equal(capped.why, '告訴她到上限了');
  assert.match(told[2], /這一小時已經自動拿遊戲狀況給你看 2 輪，到主人設的上限了/);
  t += MC.gapMs; assert.equal((await mc.tick()).woke, false, '到上限只說一次');
  assert.equal(told.length, 3);
  t += 3600_000; assert.equal((await mc.tick()).woke, true, '過了一小時又可以');
  await tool.execute({ do: 'rest' });
  t += MC.gapMs; assert.equal((await mc.tick()).woke, false);
});

test('FR-29：遊戲裡的事照實給她：星夢或叫到她名字的話馬上叫醒她，別人說的先留著下次一起給；身體死了叫醒她；重連進進出出十分鐘內只說一次', async () => {
  const dir = tmp('mc-');
  const f = fakeBody(dir);
  const told = [];
  let t = 50_000_000;
  const mc = createMc({ ...f, timers: false, tell: async (text) => { told.push(text); }, names: ['汀晚', 'TingWan'], now: () => t });
  assert.deepEqual(await mc.onEvent({ kind: 'joined', text: '你在 Minecraft 裡的身體進到遊戲裡了（名字 TingWan）。' }), { woke: true });
  assert.match(told[0], /進到遊戲裡了[\s\S]*要不要玩、做什麼你決定/);
  assert.equal(mc.tools().length, 1, '進遊戲時順便看有哪些動作');
  t += 60_000;
  assert.deepEqual(await mc.onEvent({ kind: 'joined', text: '又進來了' }), { woke: false });
  assert.deepEqual(await mc.onEvent({ kind: 'chat', who: 'Steve', owner: false, text: '有人要鐵嗎' }), { woke: false });
  assert.deepEqual(await mc.onEvent({ kind: 'chat', who: 'PlayerExample', owner: true, text: '來我這' }), { woke: true });
  assert.match(told[1], /星夢對你說：來我這\n遊戲聊天室裡別人說的：\n- Steve：有人要鐵嗎[\s\S]*要在遊戲裡回話用 mc 的 do=chat/);
  assert.deepEqual(await mc.onEvent({ kind: 'chat', who: 'Alex', owner: false, text: 'tingwan 你在幹嘛' }), { woke: true });
  assert.match(told[2], /Alex對你說：tingwan 你在幹嘛/);
  assert.doesNotMatch(told[2], /Steve/, '給過的不重複給');
  assert.deepEqual(await mc.onEvent({ kind: 'death', text: '你在 Minecraft 裡的身體死了，已經重生。死因：TingWan drowned。' }), { woke: true });
  
  assert.deepEqual(await mc.onEvent({ kind: 'left', text: '離開了' }), { woke: false });
  await mc.refresh();
  await mc.tools()[0].execute({ do: 'keep' });
  assert.deepEqual(await mc.onEvent({ kind: 'left', text: '你在 Minecraft 裡的身體離開遊戲了（socketClosed）。' }), { woke: true });
  assert.equal(mc.state.keep, false);
  assert.deepEqual(mc.tools(), []);
});

test('FR-29：工作台的「MC」開關：開的是 啟動MC.bat；停的時候她的身體和 Minecraft 伺服器一起關（伺服器是送 stop 讓它存檔）', async () => {
  assert.equal(SERVICES.mc.bat, '啟動MC.bat');
  assert.equal(procsOf([{ pid: 7, exe: 'java.exe', cmd: 'java -Xmx2G -jar paper.jar nogui' }], SERVICES.mc.also).length, 1);
  const ran = [];
  const run = async (script) => { ran.push(script); return script.startsWith('Get-CimInstance') ? JSON.stringify([{ ProcessId: 11, Name: 'node.exe', CommandLine: 'node src/mc.js' }, { ProcessId: 12, Name: 'java.exe', CommandLine: 'java -Xmx2G -jar paper.jar nogui' }]) : ''; };
  const r = await stopService('mc', { run });
  assert.equal(r.ok, true);
  assert.ok(ran.some((s) => s === 'Stop-Process -Id 11 -Force'), '只強制關她的身體');
  assert.ok(ran.some((s) => /console\.in' -Value 'stop'/.test(s)), '伺服器是請它自己存檔關');
  assert.ok(!ran.some((s) => /Stop-Process -Id 1[12],|Stop-Process -Id 12/.test(s)), '不強制關伺服器');
});

test('FR-12：「看她玩」的面板資料：身體不在遊戲裡是離線；在的時候給正在做什麼、上一個動作的結果、血量飢餓盔甲、背包、記得的地點、聊天；沒有她的想法和心情', async () => {
  const { createPanel, describeAction, startPanelServer } = await import('../src/display/panel.js');
  assert.equal(describeAction('collect_block', { block: 'log', count: 5 }), '挖 5 個木頭');
  assert.equal(describeAction('craft_item', { item: 'stone_pickaxe' }), '做石鎬');
  assert.equal(describeAction('get_unstuck'), '脫困');
  assert.equal(describeAction('some_new_skill'), 'some_new_skill');
  let t = 1_000_000;
  const atlas = new Atlas(null);
  atlas.setPlace('家', { x: 10, y: 64, z: 0 });
  const panel = createPanel({ name: '汀晚', atlas, now: () => t });
  assert.deepEqual(panel.state(), { online: false, name: '汀晚' });
  const slots = Array(46).fill(null);
  slots[5] = { name: 'iron_helmet', count: 1, displayName: 'Iron Helmet' };
  slots[6] = { name: 'diamond_chestplate', count: 1, displayName: 'Diamond Chestplate' };
  slots[36] = { name: 'stone_pickaxe', count: 1, displayName: 'Stone Pickaxe' };
  const handlers = {};
  const bot = { username: 'TingWan', entity: { position: { x: 13.7, y: 64, z: 4.2 } }, inventory: { slots }, health: 17.4, food: 12, time: { day: 3, timeOfDay: 14000 }, game: { dimension: 'minecraft:overworld' }, quickBarSlot: 0, on: (ev, fn) => { handlers[ev] = fn; } };
  const runner = { current: null, reflexBusy: null, lastFinished: null };
  panel.attach({ bot, runner });
  let s = panel.state();
  assert.equal(s.online, true);
  assert.deepEqual([s.name, s.self, s.health, s.food, s.armorPoints, s.day, s.night, s.dimension], ['汀晚', 'TingWan', 17, 12, 10, 3, true, 'overworld']);
  assert.deepEqual(s.pos, { x: 13, y: 64, z: 4 });
  assert.equal(s.doing.label, '等她說要做什麼');
  assert.equal(s.hotbar[0].name, 'stone_pickaxe');
  assert.deepEqual(s.places, [{ name: '家', dist: 6 }]);
  assert.equal(s.stage, '');
  for (const key of ['thought', 'mood', 'goal', 'plan', 'tokens', 'model']) assert.equal(key in s, false, `面板不放 ${key}`);
  
  panel.action('collect_block', { block: 'log', count: 5 });
  runner.current = { name: 'collect_block', startedAt: t };
  bot.skillProgress = () => ({ done: 2, total: 5 });
  s = panel.state();
  assert.deepEqual([s.doing.label, s.doing.skill, s.actionPct], ['挖 5 個木頭', 'collect_block', 40]);
  runner.current = null;
  runner.lastFinished = { name: 'collect_block', ok: true, at: t };
  panel.result('collect_block', true, '挖到 5 個 oak_log');
  panel.chat('TingWan', '挖好了');
  panel.chat('Steve', '厲害');
  panel.note('身體自己先保命了：被殭屍打');
  panel.death('死了：TingWan drowned');
  t += 500;
  s = panel.state();
  assert.equal(s.actionPct, 100, '剛做完的那一下顯示 100%');
  assert.deepEqual([s.lastResult.ok, s.lastResult.text], [true, '挖到 5 個 oak_log']);
  assert.equal(s.stage, '上一個動作做成了：挖到 5 個 oak_log');
  assert.deepEqual(s.chat.map((c) => [c.who, c.text]), [['TingWan', '挖好了'], ['Steve', '厲害']]);
  assert.equal(s.deaths, 1);
  assert.deepEqual(s.feed.map((f) => f.kind), ['death', 'reflex', 'ok', 'act'], '最近發生的事，新的在前面');
  
  handlers.windowOpen({ type: 'minecraft:generic_9x3', title: '{"translate":"container.chest"}', slots: [{ name: 'coal', count: 3 }, null] });
  assert.deepEqual(panel.state().screen, { kind: 'chest', rows: 3, title: '箱子', slots: [{ name: 'coal', count: 3 }, null] });
  
  const server = startPanelServer({ panel, port: 0 });
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(`${base}/state`)).json()).self, 'TingWan');
  assert.equal((await fetch(`${base}/`)).status, 404);
  server.close();
  panel.attach(null);
  assert.equal(panel.state().online, false, '身體離開遊戲就是離線');
});
