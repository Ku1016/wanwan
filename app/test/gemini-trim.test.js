



import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askSide, createMind, MIND } from '../dsh-bridge/lib/mind.js';
import { SWITCHES, PER_BRAIN } from '../dsh-bridge/lib/settings.js';
import { groupBybitTool } from '../dsh-bridge/lib/bybit.js';
import { createHome } from '../dsh-bridge/lib/home.js';
import { addMemory, MERGE } from '../dsh-bridge/lib/memories.js';
import { handBlock } from '../workbench/modules/flow.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('FR-28：Gemini 當腦時心情、邊聽邊學、比對「說了沒做」改問 DeepSeek（askSide，開關 mech:sideds）；關掉、別的腦、DeepSeek 沒設定都照舊跟著大腦；DeepSeek 那一次問不成就照舊問大腦一次', async () => {
  const gemini = { name: 'Gemini', model: 'gemini-3.6-flash', cfg: { url: 'https://g.test/v1beta/openai', key: 'gk' } };
  const ds = { url: 'https://ds.test/v1', key: 'dk' };
  const seen = [];
  const spy = async (body, opts) => { seen.push(opts); return { message: { content: '好' }, usage: {} }; };
  const side = (o) => askSide({ messages: [{ role: 'user', content: '心情' }] }, { ask: spy, deepseek: () => ds, log: () => {}, ...o });

  await side({ use: gemini, on: () => true, timeoutMs: 10_000 });
  assert.deepEqual(seen.at(-1).cfg, ds, 'Gemini 當腦、開關開著：交給 askModel 的是 DeepSeek 那組設定');
  assert.equal(seen.at(-1).use, undefined, '不再帶 Gemini');
  assert.equal(seen.at(-1).timeoutMs, 10_000, '其他選項原樣交下去（比對那一通的 10 秒上限）');

  await side({ use: gemini, on: () => false });
  assert.equal(seen.at(-1).cfg, undefined, '開關關掉：照舊');
  assert.equal(seen.at(-1).use, gemini, '跟著大腦（Gemini）');

  for (const use of [{ name: 'DeepSeek', model: MIND.model, cfg: ds }, { name: 'Claude', model: 'claude-haiku-5-5', cfg: { key: 'ck' } }]) {
    await side({ use, on: () => true });
    assert.equal(seen.at(-1).cfg, undefined, `${use.name} 當腦：不改`);
    assert.equal(seen.at(-1).use, use, `${use.name} 當腦：照舊跟著大腦`);
  }

  await askSide({ messages: [] }, { ask: spy, use: gemini, on: () => true, deepseek: () => null, log: () => {} });
  assert.equal(seen.at(-1).cfg, undefined, 'DeepSeek 沒設定：照舊問大腦');
  assert.equal(seen.at(-1).use, gemini);

  await askSide({ messages: [] }, { ask: spy, cfg: ds, on: () => true, log: () => {} });
  assert.deepEqual(seen.at(-1).cfg, ds, '叫的人自己指定了那組 DeepSeek：原樣交下去');
  assert.equal(seen.at(-1).use, undefined, '指定了設定就不看大腦');

  
  const tried = [], logged = [];
  const flaky = async (body, opts) => { tried.push(opts); if (opts.cfg) throw new Error('DeepSeek 回 402：Insufficient Balance'); return { message: { content: '被逗到了' }, usage: {} }; };
  const back = await askSide({ messages: [] }, { ask: flaky, use: gemini, on: () => true, deepseek: () => ds, log: (s) => logged.push(s), timeoutMs: 10_000 });
  assert.equal(back.message.content, '被逗到了', '大腦那一次的回答交回去');
  assert.equal(tried.length, 2);
  assert.deepEqual([tried[0].cfg, tried[1].cfg, tried[1].use, tried[1].timeoutMs], [ds, undefined, gemini, 10_000], '先 DeepSeek、再照舊問 Gemini，選項照帶');
  assert.equal(tried[1].deepseek(), null, '退回去的那一次不再繞回 DeepSeek');
  assert.equal(logged.length, 1);
  assert.match(logged[0], /改問 DeepSeek 沒成，這一次照舊問 Gemini：DeepSeek 回 402/);
  await assert.rejects(askSide({ messages: [] }, { ask: async () => { throw new Error('都不通'); }, use: gemini, on: () => true, deepseek: () => ds, log: () => {} }), /都不通/, '兩邊都問不成才丟錯（叫的地方照舊各自吞掉）');

  
  const work = tmp('side-');
  const hits = [];
  const fetchFn = async (url, init) => { hits.push({ url: String(url), auth: init.headers.authorization, model: JSON.parse(init.body).model }); return { ok: true, json: async () => ({ choices: [{ message: { content: '被逗到了' } }], usage: { prompt_tokens: 900, completion_tokens: 4, total_tokens: 904 } }) }; };
  const body = { messages: [{ role: 'user', content: '你現在的心情是怎樣？' }], max_tokens: 80 };
  const on = await askSide(body, { use: gemini, deepseek: () => ds, on: () => true, fetchFn, ledger: path.join(work, 'g.jsonl'), log: () => {} });
  assert.equal(on.message.content, '被逗到了');
  assert.deepEqual(hits.at(-1), { url: 'https://ds.test/v1/chat/completions', auth: 'Bearer dk', model: MIND.model });
  assert.equal(fs.existsSync(path.join(work, 'g.jsonl')), false, '問的是 DeepSeek，Gemini 那本帳不記');
  await askSide(body, { use: gemini, deepseek: () => ds, on: () => false, fetchFn, ledger: path.join(work, 'g.jsonl'), log: () => {} });
  assert.equal(hits.at(-1).url, 'https://g.test/v1beta/openai/chat/completions');
  assert.equal(hits.at(-1).model, 'gemini-3.6-flash');
  assert.equal(fs.readFileSync(path.join(work, 'g.jsonl'), 'utf8').trim().split('\n').length, 1, '關掉時問 Gemini，照舊記進 Gemini 那本帳');
  fs.rmSync(work, { recursive: true, force: true });

  
  const her = read('../src/her.js'), mind = read('../dsh-bridge/lib/mind.js');
  assert.match(her, /export function feelFrom\(happened, seen = false, \{ on = \(\) => isOn\('mech:mood'\), ask = askSide /, '心情');
  assert.match(her, /createLearner\(\{ ask: askSide /, '邊聽邊學');
  assert.match(mind, /export async function claimCheck\(words, heard = '', used = \[\], \{ ask = askSide /, '比對說了沒做');
  assert.equal(SWITCHES['mech:sideds'].group, '她的機制');
  assert.ok(!PER_BRAIN.includes('mech:sideds'));
});

test('FR-35、FR-38：群組不是星夢叫她的那批，Bybit 不放手邊（tool.handy，開關 mech:bybitowner）——還在工具箱、找工具那句列得到、tool_search 搜得到；他叫她的那批照舊，別人叫的那批他中途插話叫她也補接上', async () => {
  const dir = tmp('hand-home-'), work = tmp('hand-');
  for (const sub of ['persona', 'notes', 'live']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.writeFileSync(path.join(dir, 'persona', '人設.md'), '我是汀晚。');
  let ownerTurn = false;
  const tool = (name, extra = {}) => ({ name, description: `${name}：測試用的工具。`, parameters: { type: 'object', properties: {} }, execute: async () => ({ ok: true, note: '' }), ...extra });
  const offered = [];
  let n = 0;
  
  const run = async (replies, midway) => {
    let sessionId = '', plans = 0;
    const mind = createMind({ dir, talkFile: path.join(work, `t${n += 1}.jsonl`), actsFile: '', eventsFile: '', openingFile: '', memFile: path.join(work, 'm.json'), log: () => {}, toolOn: () => true,
      tools: () => [tool('bybit', { handy: () => ownerTurn }), tool('sing'), tool('group_log')], fast: () => true, stock: () => false, arch: () => 'mai', audience: '群裡的人', chatLines: () => '',
      maiFrame: async () => ({ chat: '', samples: [] }), memory: async () => '',
      ask: async (body) => {
        if (!body.tools) return { message: { content: '' }, usage: {} };
        offered.push(body.tools.map((t) => t.function));
        plans += 1;
        if (plans === 1 && midway) await midway(mind, sessionId);
        return { message: { content: '', tool_calls: [replies.shift() ?? call('w', 'wait', {})] }, usage: {} };
      } });
    ({ sessionId } = await mind.sc.create());
    const ended = new Promise((r) => { const off = mind.on('session/event', (_s, e) => { if (e.type === 'turn/end') { off(); r(); } }); });
    await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '[1] 雲偶（QQ・群）（叫你）：在嗎' }] });
    await ended;
  };
  const names = (i) => offered[i].map((f) => f.name);
  const searchLine = (i) => offered[i].find((f) => f.name === 'tool_search').description;

  await run([]); 
  assert.ok(!names(0).includes('bybit'), '不是星夢叫的那批：bybit 不先接上');
  assert.ok(names(0).includes('sing') && names(0).includes('group_log'), '其他照用量的照舊');
  assert.match(searchLine(0), /工具箱裡還有：[^。]*bybit（/, '找工具那句列得到 bybit');

  ownerTurn = true; 
  await run([]);
  assert.ok(names(1).includes('bybit'), '星夢叫她的那批照舊放手邊');
  assert.doesNotMatch(searchLine(1), /bybit（/, '手上有了，工具箱那句不列');

  ownerTurn = false; 
  await run([call('s', 'tool_search', { query: 'bybit' })]);
  assert.ok(!names(2).includes('bybit') && names(3).includes('bybit'), 'tool_search 搜到之後下一通就接上');

  
  ownerTurn = false;
  await run([call('g', 'group_log', {})], async (mind, sessionId) => { await mind.sc.prompt({ sessionId, mode: 'steer', content: [{ type: 'text', text: '[2] 星夢（QQ・群）（叫你）：晚晚 看一下倉位' }] }); ownerTurn = true; });
  assert.ok(!names(4).includes('bybit'), '一開始是別人叫的：沒有');
  assert.ok(names(5).includes('bybit'), '他插話叫她之後的那一通：bybit 補接上');
  assert.ok(offered[5].length === offered[4].length + 1, '只補不拿：原本接上的都還在');

  
  const root = tmp('gb-');
  const base = { root, controlsFile: path.join(root, 'bybit.json'), logFile: path.join(root, 'l.jsonl'), journalFile: path.join(root, 'j.jsonl'), strategyFile: path.join(root, 's.json'), dir: root };
  assert.equal(groupBybitTool(() => false, { ...base, handy: () => false }).handy(), false);
  assert.equal('handy' in groupBybitTool(() => false, base), false, '沒給 handy：照舊');
  assert.match(read('../src/her.js'), /handy: \(\) => !isOn\('mech:bybitowner'\) \|\| group\.turnTo\?\.\(\)\?\.owner === true/, '群組那段接開關：關掉＝每批都放');
  assert.equal(SWITCHES['mech:bybitowner'].group, '她的機制');

  
  const bench = tmp('bench-');
  fs.writeFileSync(path.join(bench, 'group-acts.jsonl'), `${JSON.stringify({ at: Date.now() - 1000, name: 'bybit' })}\n`);
  const onFile = path.join(bench, 'on.json'), offFile = path.join(bench, 'off.json');
  fs.writeFileSync(onFile, JSON.stringify({ off: [] }));
  fs.writeFileSync(offFile, JSON.stringify({ off: ['mech:bybitowner'] }));
  const [dm, grp] = handBlock(bench, Date.now(), onFile).items;
  assert.match(grp.note, /bybit 只有你叫她的那批才先接上/);
  assert.doesNotMatch(dm.note, /只有你叫她的那批/, '私訊那格不補');
  assert.doesNotMatch(handBlock(bench, Date.now(), offFile).items[1].note, /只有你叫她的那批/, '開關關掉：每批都放，不補');
  for (const d of [dir, work, root, bench]) fs.rmSync(d, { recursive: true, force: true });
});

test('FR-28：她自己醒來時「remember 裡零碎的有 N 條了」那一句一天只提一次（照當地日期）——同一天再醒不提、重開也記得、隔天再提；條數不夠本來就不提', async () => {
  const dir = tmp('frag-');
  const file = path.join(dir, 'live', 'memories.json');
  const LINE = new RegExp(`remember 裡零碎的（絮、塵）有 ${MERGE.min} 條了：先 remember list 看一下`);
  let clock = new Date('2026-11-12T20:00:00');
  for (let i = 0; i < MERGE.min - 1; i += 1) addMemory({ text: `零碎的事 ${i}`, level: '絮', trust: '高' }, { file, now: clock.getTime() - 86400_000 });
  const handlers = new Set();
  const followups = [];
  const sc = { create: async () => ({ sessionId: 's1' }), rename: async () => {}, resolveAgent: async () => ({ agent: { followup: (m) => { followups.push(m.content[0].text); setTimeout(() => { for (const h of handlers) h({ header: { id: 's1' } }, { type: 'turn/end' }); }, 0); } } }) };
  const ctx = { sessionController: sc, get: (name) => (name === 'workspaceRegistry' ? { create: async () => ({ id: 'ws1' }) } : undefined), on: (_n, fn) => { handlers.add(fn); return () => handlers.delete(fn); } };
  const stateFile = path.join(dir, 'home.json');
  const open = () => createHome(ctx, { dir, stateFile, talkFile: path.join(dir, 't.jsonl'), now: () => clock, embed: async () => null, log: () => {} });
  
  const due = (home) => Object.assign(home.state, { lastOwner: clock.getTime() - 3600_000, afterChat: true, lastWake: clock.getTime() - 3600_000, lastActivity: clock.getTime() - 5 * 60_000 });
  const wake = async (home) => { due(home); assert.equal((await home.tick()).woke, true); return followups.at(-1); };

  let home = open();
  assert.doesNotMatch(await wake(home), /零碎的/, `零碎的只有 ${MERGE.min - 1} 條：不提`);
  addMemory({ text: '零碎的事 最後一條', level: '塵', trust: '高' }, { file, now: clock.getTime() });
  clock = new Date('2026-11-12T21:00:00');
  assert.match(await wake(home), LINE, '滿了以後第一次自己醒來：提');
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).mergeTold, '2026-11-12', '哪一天提過存進狀態檔');
  clock = new Date('2026-11-12T22:30:00');
  assert.doesNotMatch(await wake(home), /零碎的/, '同一天再醒：不提');
  home.dispose();

  home = open(); 
  clock = new Date('2026-11-12T23:40:00');
  assert.doesNotMatch(await wake(home), /零碎的/, '重開之後同一天：還是不提');
  clock = new Date('2026-11-13T20:00:00');
  assert.match(await wake(home), LINE, '隔天第一次自己醒來：再提');
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).mergeTold, '2026-11-13');
  home.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});
