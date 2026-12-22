
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import flow, { CHARTS, MAI_CHARTS, nodesFor, pathOf, runOfJob, runOfTurn, runOfVoice, tailRows, wakeOf } from '../workbench/modules/flow.js';
import { turnsOf } from '../workbench/modules/mind.js';
import { createMind, openingParts } from '../dsh-bridge/lib/mind.js';
import { logLeft } from '../dsh-bridge/lib/recall.js';
import { createGroup } from '../dsh-bridge/lib/group.js';
import { isOn, setSwitch } from '../dsh-bridge/lib/settings.js';

const T = Date.parse('2026-11-23T12:00:00Z');
const text = (s) => [{ type: 'text', text: s }];
const usage = { inputTokens: 100, cacheReadTokens: 900, outputTokens: 20 };
const chartOf = (id) => CHARTS.find((c) => c.id === id);

const dmEvents = (end = true) => [
  { type: 'user/message', time: T, data: { content: text('晚晚在嗎\n\n（這句話讓你想起的舊東西：上次聊到的歌）\n\n（這句是星夢從 Discord 私訊傳來的）'), source: { kind: 'user' } } },
  { type: 'mind/context', time: T + 100, data: { systemChars: 12000, recentChars: 5000, recentTurns: 40, model: 'deepseek-flash', tools: 18 } },
  { type: 'assistant/message', time: T + 2100, data: { message: { content: text('先查一下') }, inner: true, stage: 'plan', think: '他在找我', usage } },
  { type: 'tool/call', time: T + 2100, data: { name: 'helper', arguments: '{"task":"查歌"}', callId: 'c1' } },
  { type: 'tool/result', time: T + 9100, data: { message: { toolCallId: 'c1', content: text('查到了') } } },
  { type: 'assistant/message', time: T + 10100, data: { message: { content: text('可以回了') }, inner: true, stage: 'plan', usage } },
  { type: 'mind/stage', time: T + 10100, data: { stage: 'speak', tools: 1 } },
  { type: 'mind/gate', time: T + 11000, data: { before: '在啊，怎麼了呢', after: '在 怎麼了' } },
  { type: 'assistant/message', time: T + 11100, data: { message: { content: text('在 怎麼了') }, stage: 'speak', usage } },
  ...(end ? [{ type: 'turn/end', time: T + 11200, data: {} }] : []),
];
const dmRun = (opt = {}) => runOfTurn(turnsOf(dmEvents())[0], { logs: [{ at: new Date(T - 300).toISOString(), q: '晚晚在嗎', sent: ['日記 11-20'], left: [{ src: '筆記', score: 0.2, why: '分數太低', text: 'x' }] }], now: T + 60_000, ...opt });

test('FR-33：一張總覽加七張細圖，每張圖的線兩頭都有站', () => {
  assert.deepEqual(CHARTS.map((c) => c.name), ['總覽', '私訊一輪', '群組一批', '新腦一輪裡面', '她什麼時候醒', '記憶', '語音頻道', '小弟和工具']);
  for (const c of CHARTS) {
    const ids = new Set(c.nodes.map((n) => n.id));
    assert.equal(ids.size, c.nodes.length, `${c.name} 有重複的站`);
    for (const e of c.edges) assert.ok(ids.has(e.a) && ids.has(e.b), `${c.name} 的線 ${e.a}→${e.b}`);
    for (const n of c.nodes) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= c.w && n.y + n.h <= c.h, `${c.name} 的 ${n.id} 畫到圖外面`);
  }
});

test('FR-33：私訊一輪照事件排成一站一站，細到每一次問模型、每一個工具、上下文每一塊', () => {
  const run = dmRun();
  assert.equal(run.lane, 'dm');
  assert.deepEqual(run.hops.map((h) => h.s), ['in.dc', 'her', 'recall', 'facts', 'ctx.system', 'ctx.recent', 'ctx.now', 'plan', 'tool:helper', 'helper.back', 'plan', 'stage', 'speak', 'gate', 'out', 'send.dc', 'end']);
  const plan = run.hops.filter((h) => h.s === 'plan');
  assert.equal(plan[0].at, T + 100, '到「想」那一站的時間是開始問模型的時候，不是模型回來的時候');
  assert.match(plan[0].meta, /2\.0 秒.*進 1000 詞元.*出 20/);
  assert.match(plan[0].text, /他在找我/);
  assert.match(run.hops.find((h) => h.s === 'recall').meta, /給了 1 張、沒給 1 張/);
  assert.match(run.hops.find((h) => h.s === 'ctx.system').meta, /12000 字/);
  assert.match(run.hops.find((h) => h.s === 'gate').text, /原本：在啊，怎麼了呢\n改成：在 怎麼了/);
  assert.equal(run.hops.find((h) => h.s === 'helper.back').at, T + 9100);
  assert.equal(run.end, T + 11200);
  assert.ok(run.hops.every((h, i) => i === 0 || h.at >= run.hops[i - 1].at), '時間只往前走');
});

test('FR-33：還在跑的那一輪標 running，十分鐘還沒結束的不算', () => {
  const t = turnsOf(dmEvents(false))[0];
  assert.equal(runOfTurn(t, { now: T + 20_000 }).running, true);
  assert.equal(runOfTurn(t, { now: T + 11 * 60_000 }).running, undefined);
  assert.equal(dmRun().running, undefined);
});

test('FR-33：光點在圖上走的路——線要經過、這一輪沒有紀錄的站只路過（-1）', () => {
  const run = dmRun(), p = pathOf(chartOf('dm'), run);
  assert.deepEqual(p.slice(0, 5).map(([n]) => n), ['tm', 'relay', 'her', 'look', 'recall']);
  assert.equal(p[3][1], -1, '這一輪沒有圖，「小弟先看圖」只路過');
  assert.equal(run.hops[p[4][1]].s, 'recall');
  assert.deepEqual(p.slice(-6).map(([n]) => n), ['send', 'tm', 'send', 'out', 'claim', 'end'], '發出去之後回到收尾');
  
  const all = pathOf(chartOf('all'), run).map(([n]) => n);
  assert.deepEqual(all.slice(0, 3), ['tm', 'djs', 'her']);
  for (const n of ['rec', 'mind', 'ds', 'tools', 'helper']) assert.ok(all.includes(n), `總覽要經過 ${n}`);
  assert.equal(all.at(-1), 'tm');
  for (const n of ['gmind', 'grp', 'subc']) assert.ok(!all.includes(n), '私訊的光點不繞到 ' + n);
  
  const inside = pathOf(chartOf('mind'), run).map(([n]) => n);
  assert.deepEqual(inside.slice(0, 5), ['start', 'sys', 'recent', 'now', 'plan']);
  assert.deepEqual(inside.slice(-4), ['out', 'claim', 'trig', 'end']);
  assert.deepEqual(pathOf(chartOf('mind'), run).slice(-3).map(([, i]) => i >= 0), [false, false, true], '這一輪沒有那兩個檢查的紀錄：只路過，不亮');
  
  const tools = pathOf(chartOf('tools'), run).map(([n]) => n);
  assert.deepEqual(tools.slice(tools.indexOf('t.helper'), tools.indexOf('t.helper') + 3), ['t.helper', 'dsh', 'work']);
  assert.ok(tools.includes('report'));
  assert.deepEqual(pathOf(chartOf('group'), run), [], '群組那張不畫私訊的輪次');
  assert.deepEqual(pathOf(chartOf('wake'), run), []);
});

test('FR-33：每一站都對得到圖——所有輪次的站在總覽或細圖上至少有一個節點', () => {
  const stations = { dm: dmRun().hops.map((h) => h.s), voice: runOfVoice({ at: new Date(T).toISOString(), kind: 'turn', who: '星夢', total: 4098, silence: 350, stt: 1495, wait: 2, think: 1292, tts: 959 }).hops.map((h) => h.s) };
  for (const [lane, list] of Object.entries(stations)) for (const s of list) assert.ok(CHARTS.some((c) => c.lanes.includes(lane) && nodesFor(c, lane, s).length), `${lane} 的 ${s} 沒有圖畫它`);
  assert.deepEqual(nodesFor(chartOf('all'), 'group', 'ctx.recent'), ['gmind'], '群組的輪次在總覽走第二個新腦');
  assert.deepEqual(nodesFor(chartOf('all'), 'dm', 'ctx.recent'), ['mind']);
  assert.deepEqual(nodesFor(chartOf('tools'), 'dm', 'tool:沒聽過的工具'), ['t.other']);
  assert.deepEqual(nodesFor(chartOf('dm'), 'dm', 'send.qq'), ['send', 'tm']);
});

test('FR-33：她為什麼醒從叫醒那段字的開頭看', () => {
  assert.deepEqual(wakeOf('（潛意識：他 45 秒沒再說話。汀晚最後說「好」）\n（你直接寫的字會傳給他）'), ['w.follow', '潛意識①接話']);
  assert.equal(wakeOf('（潛意識，現在 2026-11-23 12:00 週一：想到一件事）')[0], 'w.urge');
  assert.equal(wakeOf('（潛意識：聊到「歌」，你突然想起以前的事〔…〕）')[0], 'w.assoc');
  assert.equal(wakeOf('（翻唱）「歌」量好音域了（長 3:20）：原唱…')[0], 'w.sing.checked');
  assert.equal(wakeOf('（翻唱）「歌」唱好了（轉 +2，前後花了 80 秒）')[0], 'w.sing.done');
  assert.equal(wakeOf('（翻唱）「歌」沒唱成：顯示卡不夠')[0], 'w.sing.failed');
  assert.equal(wakeOf('（小弟做完你交代的「查歌」）')[0], 'w.helper');
  assert.equal(wakeOf('【2026-11-23 12:00 週一】\n沒有人在跟你說話。\n這是你 11:00 自己定的時間，你留了一句：「練歌」')[0], 'w.alarm');
  assert.equal(wakeOf('【2026-11-23 12:00 週一】\n沒有人在跟你說話。\n你現在沒有排下一次。')[0], 'w.self');
  assert.equal(wakeOf('（遊戲裡）有人對你說話')[0], 'w.other');
  
  const ev = [
    { type: 'user/message', time: T, data: { content: text('（潛意識：他 45 秒沒再說話。）'), source: { kind: 'plugin:xiaxi-bridge' } } },
    { type: 'assistant/message', time: T + 1000, data: { message: { content: text('排一下') }, inner: true, stage: 'plan', usage } },
    { type: 'tool/call', time: T + 1000, data: { name: 'alarm', arguments: '{}', callId: 'a' } },
    { type: 'tool/result', time: T + 1100, data: { message: { toolCallId: 'a', content: text('排好了') } } },
    { type: 'assistant/message', time: T + 2000, data: { message: { content: text('（不說話）') }, stage: 'speak', usage } },
    { type: 'turn/end', time: T + 2100, data: {} },
  ];
  const run = runOfTurn(turnsOf(ev)[0], { now: T + 60_000 });
  assert.equal(run.lane, 'wake');
  assert.ok(run.hops.some((h) => h.s === 'quiet'), '她決定不說話是一站，不算送出去');
  assert.ok(!run.hops.some((h) => h.s === 'out'));
  assert.deepEqual([...new Set(pathOf(chartOf('wake'), run).map(([n]) => n))], ['follow', 'tell', 'mind', 'next']);
});

test('FR-33：群組一批——哪個平台、等了多久從群組紀錄推估，發出去回到群友', () => {
  const ev = [
    { type: 'user/message', time: T, data: { content: text('【QQ 群組 · 2026-11-23 12:00】這個群一則多半 8 個字\n小白（測試群）：晚晚出來\n小黑（測試群）：她在睡吧'), source: { kind: 'plugin:xiaxi-group' } } },
    { type: 'mind/context', time: T + 50, data: { systemChars: 12000, recentChars: 9000, recentTurns: 90 } },
    { type: 'assistant/message', time: T + 3000, data: { message: { content: text('沒睡') }, stage: 'speak', usage } },
    { type: 'turn/end', time: T + 3100, data: {} },
  ];
  const rows = [
    { at: new Date(T - 20 * 60_000).toISOString(), speaker: '小白', text: '晚晚出來', room: 'qq:1' }, 
    { at: new Date(T - 8000).toISOString(), speaker: '小白', text: '晚晚出來', called: true, room: 'qq:1' },
    { at: new Date(T - 3000).toISOString(), speaker: '小黑', text: '她在睡吧', room: 'qq:1' },
    { at: new Date(T - 1000).toISOString(), speaker: '汀晚', text: '她在睡吧', mine: true },
  ];
  const run = runOfTurn(turnsOf(ev.map((e) => (e.type === 'user/message' ? { ...e, data: { ...e.data, source: { kind: 'group' } } } : e)))[0], { file: 'group', rows, now: T + 60_000 });
  assert.equal(run.lane, 'group');
  assert.deepEqual(run.hops.slice(0, 5).map((h) => h.s), ['g.in.qq', 'g.log', 'g.wake', 'g.batch', 'g.facts']);
  assert.equal(run.at, T - 8000, '這一輪從最早那則進來的時候算起');
  assert.match(run.hops[0].label, /2 則/);
  assert.match(run.hops[2].meta, /有人叫到她/);
  assert.match(run.hops[3].meta, /等了約 8\.0 秒.*推估/);
  assert.equal(run.hops.at(-2).s, 'send.qq');
  const p = pathOf(chartOf('group'), run).map(([n]) => n);
  assert.deepEqual(p.slice(0, 6), ['fr', 'relay', 'log', 'wake', 'batch', 'facts']);
  const all = pathOf(chartOf('all'), run).map(([n]) => n);
  assert.ok(all.includes('gmind'));
  for (const n of ['mind', 'home', 'subc']) assert.ok(!all.includes(n), '群組的光點不繞到 ' + n);
  assert.deepEqual(all.slice(-2), ['qjs', 'fr']);
  
  assert.match(runOfTurn(turnsOf(ev.map((e) => (e.type === 'user/message' ? { ...e, data: { ...e.data, source: { kind: 'group' } } } : e)))[0], { file: 'group', rows: [], now: T }).hops[3].meta, /看不出來/);
});

test('FR-33：語音頻道一輪照每一段的毫秒數排時間', () => {
  const run = runOfVoice({ at: new Date(T).toISOString(), kind: 'turn', who: '星夢', total: 4098, silence: 350, stt: 1495, wait: 2, think: 1292, tts: 959 });
  assert.deepEqual(run.hops.map((h) => [h.s, h.at - (T - 4098)]), [['v.hear', 0], ['v.silence', 0], ['v.stt', 350], ['v.wait', 1845], ['v.think', 1847], ['v.tts', 3139], ['v.play', 4098]]);
  assert.deepEqual(pathOf(chartOf('voice'), run).map(([n]) => n), ['hear', 'cut', 'stt', 'wait', 'think', 'tts', 'play']);
});

test('FR-33：翻唱的工作照每一步的名字對到站', () => {
  const j = { id: 'j1', title: '測試歌', status: 'done', createdAt: T, startedAt: T + 1000, finishedAt: T + 90_000, steps: [{ name: '轉格式', sec: 0.1 }, { name: '拆人聲、去混響', sec: 27.5 }, { name: '轉聲', sec: 23.5 }, { name: '擴散', sec: 20.6 }, { name: '混音', sec: 5.8 }] };
  const run = runOfJob(j, T + 100_000);
  assert.deepEqual(run.hops.map((h) => h.s), ['s.new', 's.conv', 's.sep', 's.rvc', 's.diff', 's.mix', 's.done']);
  assert.equal(run.hops[2].at, T + 1100);
  assert.equal(run.running, undefined);
  assert.deepEqual(pathOf(chartOf('tools'), run).filter(([, i]) => i >= 0).map(([n]) => n), ['snew', 'sconv', 'ssep', 'srvc', 'sdiff', 'smix', 'sdone']);
  const going = runOfJob({ id: 'j2', title: '歌', status: 'running', createdAt: T, startedAt: T, steps: [{ name: '轉格式', sec: 1 }], step: '拆人聲、去混響' }, T + 5000);
  assert.equal(going.running, true);
  assert.equal(going.hops.at(-1).s, 's.sep');
  assert.equal(runOfJob({ id: 'j3', title: '歌', status: 'failed', createdAt: T, error: '顯示卡不夠', steps: [] }, T + 5000).hops.at(-1).s, 's.fail');
  assert.equal(runOfJob({ id: 'j4', title: '歌', status: 'checked', createdAt: T, finishedAt: T + 9000, steps: [{ name: '量原唱的音域', sec: 3 }] }, T + 9999).hops.at(-1).s, 's.ask');
});

test('FR-33：這一頁的資料——只讀現有的紀錄檔，每一輪帶它在每張圖上走的路', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-'));
  const jsonl = (name, rows) => fs.writeFileSync(path.join(dir, name), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  jsonl('mind-events.jsonl', dmEvents());
  jsonl('voice-timing.jsonl', [{ at: new Date(T - 60_000).toISOString(), kind: 'state', from: 'a', to: 'b' }, { at: new Date(T - 50_000).toISOString(), kind: 'turn', who: '星夢', total: 4000, silence: 400, stt: 1000, wait: 0, think: 1600, tts: 1000 }]);
  fs.writeFileSync(path.join(dir, 'group-events.jsonl'), '壞掉的一行\n');
  const d = await flow.data({ bridgeDir: dir, now: () => T + 60_000 }, { jobs: [] });
  const b = d.blocks[0];
  assert.equal(b.type, 'flow');
  assert.equal(b.charts.length, 8);
  assert.ok(b.charts.every((c) => !('map' in c) && !('adj' in c)), '對照表不用送到頁面');
  assert.deepEqual(b.runs.map((r) => r.lane), ['dm', 'voice'], '新的在前');
  assert.deepEqual(Object.keys(b.runs[0].paths).sort(), ['all', 'dm', 'mem', 'mind', 'tools']);
  assert.deepEqual(Object.keys(b.runs[1].paths).sort(), ['all', 'voice']);
  assert.ok(JSON.stringify(d).length < 60_000);
  
  const big = path.join(dir, 'big.jsonl');
  fs.writeFileSync(big, Array.from({ length: 200 }, (_, i) => JSON.stringify({ i, pad: 'x'.repeat(80) })).join('\n') + '\n');
  const rows = tailRows(big, 1000);
  assert.ok(rows.length > 5 && rows.length < 15);
  assert.equal(rows.at(-1).i, 199);
  assert.deepEqual(tailRows(path.join(dir, '沒有這個檔.jsonl')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});



const maiEvents = (wait = false) => [
  { type: 'user/message', time: T, data: { content: text('晚晚在嗎'), source: { kind: 'user' } } },
  { type: 'mind/context', time: T + 100, data: { arch: 'mai', systemChars: 1500, recentChars: 2000, recentTurns: 40, model: 'deepseek-flash', tools: 4, planner: true } },
  { type: 'assistant/message', time: T + 1100, data: { message: { content: [] }, inner: true, stage: 'plan', toolCalls: [{ name: wait ? 'wait' : 'reply', arguments: '{}' }], usage } },
  ...(wait ? [
    { type: 'tool/call', time: T + 1100, data: { name: 'wait', arguments: '{}', callId: 'w1' } },
    { type: 'tool/result', time: T + 1100, data: { message: { toolCallId: 'w1', content: text('好，這一輪不說話。') } } },
  ] : [
    { type: 'assistant/message', time: T + 2100, data: { message: { content: text('在啊') }, stage: 'speak', usage } },
    { type: 'mind/stage', time: T + 2100, data: { stage: 'speak', arch: 'mai', style: '簡短表達' } },
    { type: 'tool/call', time: T + 2100, data: { name: 'reply', arguments: '{"chat_anlyze":"他叫我"}', callId: 'r1' } },
    { type: 'tool/result', time: T + 2100, data: { message: { toolCallId: 'r1', content: text('送出去了：在啊') } } },
  ]),
  { type: 'turn/end', time: T + 2200, data: {} },
];

test('FR-33、FR-38：訊息流動照架構換圖——MaiBot 式時總覽、私訊一輪、群組一批、一輪裡面換成 MaiBot 式的（代號一樣、一樣 8 張）；現在的架構照舊', async () => {
  assert.deepEqual(MAI_CHARTS.map((c) => c.id), CHARTS.map((c) => c.id), '代號一樣，頁面照代號換分頁');
  assert.deepEqual(MAI_CHARTS.map((c) => c.name), ['總覽（MaiBot 式）', '私訊一輪（MaiBot 式）', '群組一批（MaiBot 式）', 'MaiBot 式一輪裡面', '她什麼時候醒', '記憶', '語音頻道', '小弟和工具']);
  for (const c of MAI_CHARTS) {
    const ids = new Set(c.nodes.map((n) => n.id));
    assert.equal(ids.size, c.nodes.length, `${c.name} 有重複的站`);
    for (const e of c.edges) assert.ok(ids.has(e.a) && ids.has(e.b), `${c.name} 的線 ${e.a}→${e.b}`);
    for (const n of c.nodes) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= c.w && n.y + n.h <= c.h, `${c.name} 的 ${n.id} 畫到圖外面`);
  }
  for (const id of ['dm', 'group', 'mind']) assert.ok(!MAI_CHARTS.find((c) => c.id === id).nodes.some((n) => /出口檢查|說了沒做|想完了/.test(`${n.label}${n.sub ?? ''}`)), `${id}：MaiBot 式沒有出口檢查、說了沒做、換開口`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-arch-')), sw = path.join(dir, 'switches.json');
  fs.writeFileSync(path.join(dir, 'mind-events.jsonl'), maiEvents().map((r) => JSON.stringify(r)).join('\n') + '\n');
  setSwitch('arch:classic', false, sw);
  const mai = (await flow.data({ bridgeDir: dir, now: () => T + 60_000, switchesFile: sw }, { jobs: [] })).blocks[0];
  assert.equal(mai.arch, 'mai');
  assert.deepEqual(mai.charts.map((c) => c.name), MAI_CHARTS.map((c) => c.name));
  assert.ok(mai.charts.every((c) => !('map' in c) && !('adj' in c)), '對照表不用送到頁面');
  assert.ok(mai.runs[0].paths.mind.some(([n]) => n === 'speak'), '那一輪在 MaiBot 式那張上走到寫回覆的那層');
  setSwitch('arch:classic', true, sw);
  const classic = (await flow.data({ bridgeDir: dir, now: () => T + 60_000, switchesFile: sw }, { jobs: [] })).blocks[0];
  assert.equal(classic.arch, 'classic');
  assert.deepEqual(classic.charts.map((c) => c.name), CHARTS.map((c) => c.name));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-33、FR-38：MaiBot 式的一輪——想的那層、寫回覆的那層、送出去；叫 reply 和 mind/stage 不另外畫成站（光點不倒退）；叫 wait 是這次不說話；標題標 MaiBot 式', () => {
  const run = runOfTurn(turnsOf(maiEvents())[0], { now: T + 60_000 });
  assert.equal(run.arch, 'mai');
  assert.equal(run.title, 'MaiBot 式・星夢：晚晚在嗎');
  assert.deepEqual(run.hops.map((h) => h.s), ['in', 'her', 'ctx.system', 'ctx.recent', 'ctx.now', 'plan', 'speak', 'out', 'send', 'end']);
  assert.match(run.hops.find((h) => h.s === 'plan').label, /^想的那層（第 1 次問模型）/);
  assert.match(run.hops.find((h) => h.s === 'speak').label, /^寫回覆的那層（第 2 次問模型）/);
  assert.match(run.hops.find((h) => h.s === 'ctx.system').label, /系統提示/);
  const seen = (chart) => pathOf(MAI_CHARTS.find((c) => c.id === chart), run).filter(([, i]) => i >= 0).map(([n]) => n);
  assert.deepEqual([...new Set(seen('mind'))], ['start', 'sys', 'recent', 'now', 'plan', 'speak', 'out', 'end']);
  const dm = seen('dm');
  assert.ok(dm.lastIndexOf('speak') < dm.indexOf('out'), '寫回覆的那層 → 送出去，不倒退');
  const quiet = runOfTurn(turnsOf(maiEvents(true))[0], { now: T + 60_000 });
  assert.deepEqual(quiet.hops.map((h) => h.s), ['in', 'her', 'ctx.system', 'ctx.recent', 'ctx.now', 'plan', 'quiet', 'end']);
  assert.equal(quiet.hops.find((h) => h.s === 'quiet').label, '叫 wait：這次不說話');
  assert.equal(dmRun().arch, undefined, '現在的架構那一輪照舊');
  assert.doesNotMatch(dmRun().title, /MaiBot/);
});



test('FR-33：開頭切成一塊一塊各幾字，她筆記裡自己寫的小標題不算新的一塊', () => {
  const system = ['你是汀晚。', '### notes/說話備忘.md\n句尾不加句點\n\n### 我自己的小標題\n這還是說話備忘', '### persona/約定.md\n約定', '### persona/人設.md\n人設', '### notes/在意的事.md\n貓', '### 你記的條目（remember）\n- 他喜歡貓', '### 你學到的說法（study）\n- 「笑死」'].join('\n\n');
  const parts = openingParts(system);
  assert.deepEqual(parts.map((p) => p[0]), ['起點那句', 'notes/說話備忘.md', 'persona/約定.md', 'persona/人設.md', 'notes/在意的事.md', '你記的條目（remember）', '你學到的說法（study）']);
  assert.equal(parts.reduce((n, p) => n + p[1], 0), system.length - 6 * 6, '每一塊的字數加起來＝全文扣掉六個塊與塊之間的分隔');
});

test('FR-33：新腦把開頭每一塊幾字記進事件；檢查做了沒事的那幾次只寫進事件檔，不發給聽事件的', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowmind-'));
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'persona'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', '說話備忘.md'), '句尾不加句點');
  fs.writeFileSync(path.join(dir, 'persona', '人設.md'), '汀晚');
  const eventsFile = path.join(dir, 'ev.jsonl'), heard = [];
  const mind = createMind({ dir, talkFile: path.join(dir, 'talk.jsonl'), actsFile: path.join(dir, 'acts.jsonl'), eventsFile, openingFile: path.join(dir, 'op.json'), memFile: path.join(dir, 'memories.json'), planner: () => false,
    ask: async () => ({ message: { content: '在' }, usage: {} }), gate: async (draft) => draft, claim: async () => '', beforeEnd: () => '', log: () => {} });
  mind.on('session/event', (_s, e) => heard.push(e.type));
  const { sessionId } = await mind.sc.create();
  const ended = new Promise((r) => mind.on('session/event', (_s, e) => { if (e.type === 'turn/end') r(); }));
  await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '晚晚' }] });
  await ended;
  const ev = fs.readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const ctx = ev.find((e) => e.type === 'mind/context').data;
  assert.deepEqual(ctx.parts.map((p) => p[0]), ['起點那句', 'notes/說話備忘.md', 'persona/人設.md']);
  assert.equal(ctx.parts[1][1], '### notes/說話備忘.md\n句尾不加句點'.length - 4);
  const checks = ev.filter((e) => e.type === 'mind/check').map((e) => e.data.check);
  assert.deepEqual(checks, [...(isOn('mech:gate') ? ['gate'] : []), ...(isOn('mech:claim') ? ['claim'] : []), 'trigger'], '出口檢查沒改、說了沒做沒事、沒有要提醒的，各記一筆（主人關掉的那個機制不記）');
  assert.ok(ev.filter((e) => e.type === 'mind/check').every((e) => e.sid === sessionId && Number.isFinite(e.time) && Number.isFinite(e.data.ms)));
  assert.ok(!heard.includes('mind/check'), '聽事件的（她的家、群組）收不到這種，只給工作台看');
  assert.ok(!ev.some((e) => e.type === 'mind/gate'), '出口檢查沒改就不記「改過」');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-33：新腦沒給出口檢查的（群組那段的出口檢查在 group.js）不記出口檢查', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowmind2-'));
  const eventsFile = path.join(dir, 'ev.jsonl');
  const mind = createMind({ dir, talkFile: path.join(dir, 'talk.jsonl'), actsFile: path.join(dir, 'acts.jsonl'), eventsFile, openingFile: '', memFile: path.join(dir, 'memories.json'), ask: async () => ({ message: { content: '在' }, usage: {} }), log: () => {} });
  const { sessionId } = await mind.sc.create();
  const ended = new Promise((r) => mind.on('session/event', (_s, e) => { if (e.type === 'turn/end') r(); }));
  await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '晚晚' }] });
  await ended;
  const checks = fs.readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'mind/check').map((e) => e.data.check);
  assert.ok(!checks.includes('gate'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-33：回憶日誌多記向量和重排各花多久；沒給就跟以前一樣沒有這一欄', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowrecall-')), file = path.join(dir, 'recall-log.jsonl');
  const pool = [{ text: '上次聊到的歌', src: '日記 11-20' }, { text: '別的事', src: '筆記' }];
  logLeft(file, '晚晚在嗎', pool, [5, 1], [{ doc: '上次聊到的歌', src: '日記 11-20' }], { at: new Date(T), window: '最近 7 天', ms: { embed: 40, rank: 300 } });
  logLeft(file, '晚晚在嗎', pool, [5, 1], [{ doc: '上次聊到的歌', src: '日記 11-20' }], { at: new Date(T) });
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(rows[0].ms, { embed: 40, rank: 300 });
  assert.deepEqual(rows[0].sent, ['日記 11-20']);
  assert.ok(!('ms' in rows[1]));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-33：群組每給她一批就記一行：幾則、第一則幾點進來、為什麼給她', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowbatch-')), given = [], handlers = new Set();
  const end = (id) => { for (const h of handlers) h({ header: { id } }, { type: 'turn/end' }); };
  const sc = { create: async () => ({ sessionId: 'g1' }), rename: async () => {}, resolveAgent: async (id) => ({ agent: { followup: (m) => { given.push(m.content[0].text); setTimeout(() => end(id), 0); } } }) };
  const g = createGroup({ sessionController: sc, on: (_n, fn) => { handlers.add(fn); return () => handlers.delete(fn); } }, { batch: { quietMs: 0, calledMs: 0, maxMs: 0 }, rand: () => 1, interestsFile: '/不存在/在意的事.md', stateFile: path.join(dir, 'g.json'), outboxFile: path.join(dir, 'o.jsonl'), logFile: path.join(dir, 'log.jsonl'), log: () => {} });
  const before = Date.now();
  g.hear({ speaker: '小白', text: '晚晚出來', place: 'DC・測試 #一般', called: true });
  for (let i = 0; i < 100 && !given.length; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(given.length, 1, '這一批有給她');
  const rows = fs.readFileSync(path.join(dir, 'group-batch.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].n, 1);
  assert.equal(rows[0].called, 1);
  assert.equal(rows[0].owner, 0);
  assert.ok(rows[0].firstAt >= before && rows[0].firstAt <= Date.parse(rows[0].at));
  assert.ok(!given[0].includes('group-batch'), '這一行她看不到');
  g.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-33：有新紀錄的輪次——開頭五塊、三個檢查、翻記憶兩段都是有紀錄的站', () => {
  const ev = dmEvents();
  ev[1] = { ...ev[1], data: { ...ev[1].data, parts: [['起點那句', 20], ['notes/說話備忘.md', 800], ['persona/約定.md', 300], ['persona/人設.md', 2000], ['persona/名字.md', 100], ['notes/在意的事.md', 500], ['你記的條目（remember）', 900]] } };
  const checks = [{ type: 'mind/check', time: T + 11_150, data: { check: 'claim', ms: 40 } }, { type: 'mind/check', time: T + 11_150, data: { check: 'trigger', ms: 0 } }, { type: 'mind/check', time: T + 99_000, data: { check: 'claim', ms: 1 } }];
  const run = runOfTurn(turnsOf(ev)[0], { logs: [{ at: new Date(T - 300).toISOString(), q: '晚晚在嗎', ms: { embed: 40, rank: 300 }, sent: ['日記 11-20'], left: [] }], checks, now: T + 60_000 });
  const ss = run.hops.map((h) => h.s);
  assert.deepEqual(ss.slice(0, 5), ['in.dc', 'her', 'recall.embed', 'recall.rank', 'recall']);
  assert.equal(run.at, T - 300 - 340, '這一輪從開始算向量的時候算起');
  assert.deepEqual(ss.filter((s) => s.startsWith('ctx.')), ['ctx.p1', 'ctx.p2', 'ctx.p3', 'ctx.p4', 'ctx.p5', 'ctx.system', 'ctx.recent', 'ctx.now']);
  const p3 = run.hops.find((h) => h.s === 'ctx.p3');
  assert.match(p3.meta, /2120 字（3 塊）/, '起點那句、人設、名字合成一站');
  assert.match(p3.text, /persona\/人設\.md　2000 字/);
  assert.doesNotMatch(run.hops.find((h) => h.s === 'ctx.system').meta, /沒有紀錄/);
  assert.deepEqual(ss.slice(-5), ['out', 'send.dc', 'check.claim', 'check.trigger', 'end'], '只收這一輪時間裡的檢查，照時間排');
  assert.ok(!ss.includes('check.gate'), '這一輪出口檢查改過（有 mind/gate），沒有「看過沒改」那一站');
  
  const inside = pathOf(chartOf('mind'), run);
  assert.deepEqual(inside.slice(0, 7).map(([n]) => n), ['start', 'p1', 'p2', 'p3', 'p4', 'p5', 'sys']);
  assert.ok(inside.slice(1, 6).every(([, i]) => i >= 0));
  assert.deepEqual(inside.slice(-4).map(([n, i]) => [n, i >= 0]), [['out', true], ['claim', true], ['trig', true], ['end', true]]);
  const mem = pathOf(chartOf('mem'), run);
  assert.deepEqual(mem.slice(0, 4).map(([n, i]) => [n, i >= 0]), [['q', true], ['emb', true], ['rr', true], ['card', true]]);
  for (const id of ['p1', 'claim', 'trig']) assert.ok(!chartOf('mind').nodes.find((n) => n.id === id).ghost, `${id} 現在是實線`);
  for (const id of ['emb', 'rr']) assert.ok(!chartOf('mem').nodes.find((n) => n.id === id).ghost);
  
  const calm = dmEvents().filter((e) => e.type !== 'mind/gate');
  const run2 = runOfTurn(turnsOf(calm)[0], { checks: [{ type: 'mind/check', time: T + 11_100, data: { check: 'gate', ms: 700 } }], now: T + 60_000 });
  const s2 = run2.hops.map((h) => h.s);
  assert.equal(s2.indexOf('check.gate') + 1, s2.indexOf('out'));
  assert.equal(pathOf(chartOf('dm'), run2).find(([n]) => n === 'gate')[1] >= 0, true, '私訊那張的出口檢查站有紀錄');
});

test('FR-33：群組那一批有她的程式記的那一行就照它寫，不用推估', () => {
  const ev = [
    { type: 'user/message', time: T, data: { content: text('【QQ 群組 · 2026-11-23 12:00】\n小白（測試群）：晚晚出來'), source: { kind: 'group' } } },
    { type: 'assistant/message', time: T + 3000, data: { message: { content: text('幹嘛') }, stage: 'speak', usage } },
    { type: 'turn/end', time: T + 3100, data: {} },
  ];
  const batches = [{ at: new Date(T - 10 * 60_000).toISOString(), n: 9, firstAt: T - 11 * 60_000, mode: 'some', called: 0 }, { at: new Date(T - 800).toISOString(), n: 3, firstAt: T - 15_800, mode: 'all', owner: 0, called: 1, follow: 2, listed: 0, worth: 0, idle: 0 }];
  const run = runOfTurn(turnsOf(ev)[0], { file: 'group', batches, now: T + 60_000 });
  assert.equal(run.at, T - 15_800);
  assert.match(run.hops.find((h) => h.s === 'g.wake').meta, /^有人叫到她（1 則）、接她的話 2 則、模式 all$/);
  assert.match(run.hops.find((h) => h.s === 'g.batch').meta, /^3 則，從第一則進來等了 15\.0 秒$/);
  assert.ok(!run.hops.some((h) => h.s === 'g.idle'));
  
  const idle = runOfTurn(turnsOf(ev)[0], { file: 'group', batches: [{ at: new Date(T - 500).toISOString(), n: 1, firstAt: T - 500, mode: 'all', follow: 1, worth: 1, idle: 1 }], now: T + 60_000 });
  assert.ok(pathOf(chartOf('group'), idle).some(([n, i]) => n === 'bg' && i >= 0));
});

test('FR-33：語音頻道那一輪前後的分辨、潛意識先聽、被打斷也排進去（現有的紀錄）', () => {
  const turn = { at: new Date(T).toISOString(), kind: 'turn', who: '星夢', total: 4000, silence: 400, stt: 1000, wait: 0, think: 1600, tts: 1000 };
  const rows = [
    { at: new Date(T - 4200).toISOString(), kind: 'class', class: 'speech' },
    { at: new Date(T - 2000).toISOString(), kind: 'judge', wake: true, ms: 900 },
    turn,
    { at: new Date(T + 3000).toISOString(), kind: 'interrupt', who: '星夢', said: 13, unsaid: 16 },
    { at: new Date(T + 90_000).toISOString(), kind: 'interrupt', who: '星夢', said: 1, unsaid: 2 },
  ];
  const run = runOfVoice(turn, rows);
  assert.deepEqual(run.hops.map((h) => h.s), ['v.hear', 'v.class', 'v.silence', 'v.stt', 'v.judge', 'v.wait', 'v.think', 'v.tts', 'v.play', 'v.interrupt']);
  assert.match(run.hops.at(-1).meta, /說了 13 個字、還有 16 個字沒說/);
  assert.deepEqual(pathOf(chartOf('voice'), run).map(([n]) => n), ['hear', 'filter', 'cut', 'stt', 'judge', 'wait', 'think', 'tts', 'play', 'intr']);
  assert.deepEqual(runOfVoice(turn).hops.map((h) => h.s), ['v.hear', 'v.silence', 'v.stt', 'v.wait', 'v.think', 'v.tts', 'v.play'], '沒有那些紀錄就跟以前一樣');
});
