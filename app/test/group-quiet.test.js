
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGroup, quietRooms, readGroupLog } from '../dsh-bridge/lib/group.js';
import { quietItems, setQuiet } from '../workbench/modules/group.js';
import { makeCtx } from '../workbench/server.js';

const SLOW = process.platform === 'win32' ? 5 : 1;
const wait = (ms) => new Promise((r) => setTimeout(r, ms * SLOW));
const A = { room: 'dc:111', place: 'DC・可以說的群 #一般' }, B = { room: 'qq:222', place: 'QQ・關掉的群' };

function fakeCtx(given) {
  const handlers = new Set();
  const end = (id) => { for (const h of handlers) h({ header: { id } }, { type: 'turn/end' }); };
  const sc = { create: async () => ({ sessionId: 'g1' }), rename: async () => {}, resolveAgent: async (id) => ({ agent: { followup: (m) => { given.push(m.content[0].text); setTimeout(() => end(id), 0); } } }) };
  return { sessionController: sc, on: (_n, fn) => { handlers.add(fn); return () => handlers.delete(fn); } };
}

test('FR-28：關掉發言的群：訊息照樣記進群組紀錄但不叫她；她發不到那裡（直接說、私訊那邊指定群、發歌都不送，照實說）；其他群照舊', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gquiet-'));
  const quietFile = path.join(dir, 'group-quiet.json'), logFile = path.join(dir, 'log.jsonl'), outboxFile = path.join(dir, 'o.jsonl');
  fs.writeFileSync(quietFile, JSON.stringify({ rooms: { [B.room]: { place: B.place, at: '2026-11-21T00:00:00Z' } } }));
  assert.deepEqual([...quietRooms(quietFile)], [B.room]);
  assert.equal(quietRooms(path.join(dir, '沒有.json')).size, 0, '沒有檔就每個群都能說話');
  const given = [], logs = [];
  const g = createGroup(fakeCtx(given), { batch: { quietMs: 0, calledMs: 0, maxMs: 0 }, rand: () => 1, interestsFile: '/不存在/在意的事.md', stateFile: path.join(dir, 'g.json'), outboxFile, quietFile, logFile, log: (...a) => logs.push(a.join(' ')) });
  g.setWake({ mode: 'all' });
  assert.equal(g.hear({ speaker: '小明', text: '汀晚來不來', called: true, ...B }).quiet, true);
  await wait(50);
  assert.equal(given.length, 0, '關掉的群不叫她（叫她名字也一樣）');
  assert.deepEqual(readGroupLog(logFile).map((r) => [r.speaker, r.place]), [['小明', B.place]], '照樣記進群組紀錄');
  assert.equal(g.state.places[B.place], B.room, '群名照樣記著（工作台列得出來）');
  g.hear({ speaker: '阿華', text: '晚安', ...A });
  await wait(50);
  assert.equal(given.length, 1, '其他群照舊');
  assert.equal(g.postTo('唱好了', B), false, '發歌到關掉的群：不送');
  assert.equal(g.postTo('唱好了', A), true);
  const r = g.sayFromElsewhere('在嗎', '關掉的群');
  assert.equal(r.ok, false);
  assert.match(r.note, /星夢在工作台關了你在QQ・關掉的群的發言，這則沒送出/);
  const sent = fs.readFileSync(outboxFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(sent.map((x) => x.room), [A.room], '寄件匣裡只有可以說的群');
  g.tell('（小弟做完了）', B);
  await wait(30);
  assert.equal(given.length, 1, '小弟晚交回的結果也不因為關掉的群叫她');
  assert.ok(logs.some((l) => /qq:222 星夢關了她的發言/.test(l)));
  g.dispose();
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：工作台「她能在哪些群說話」：一個群一列（開著＝可以說話），按了寫 group-quiet.json；不是群的編號不寫', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gquiet-w-'));
  const ctx = makeCtx({ bridgeDir: dir, logFile: path.join(dir, 'log.jsonl'), now: () => Date.parse('2026-11-21T01:00:00Z') });
  const places = { [A.place]: A.room, [B.place]: B.room };
  const items = quietItems(places, {});
  assert.deepEqual(items.map((x) => [x.name, x.on, x.state, x.button.args.quiet]), [[A.place, true, '可以說話', true], [B.place, true, '可以說話', true]]);
  assert.match(setQuiet(ctx, { room: B.room, place: B.place, quiet: true }).note, /不讓她說話了/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'group-quiet.json'), 'utf8'));
  assert.deepEqual(saved, { rooms: { [B.room]: { place: B.place, at: '2026-11-21T01:00:00.000Z' } } });
  const after = quietItems(places, saved.rooms);
  assert.deepEqual([after[1].on, after[1].state, after[1].button.label, after[1].button.args.quiet], [false, '不能說話', '讓她說話', false]);
  assert.match(after[1].note, /那個群不叫她、她發不到那裡，訊息照樣記下來/);
  assert.match(setQuiet(ctx, { room: B.room, place: B.place, quiet: false }).note, /她可以說話了/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'group-quiet.json'), 'utf8')), { rooms: {} });
  assert.equal(setQuiet(ctx, { room: '../x', quiet: true }).ok, false);
  fs.rmSync(dir, { recursive: true });
});


test('FR-28：群組狀態存不成（檔案被佔著）也照常給她看、之後的批次不會卡住；寫檔遇到暫時被佔著會再試', async () => {
  const { writeJson } = await import('../dsh-bridge/lib/home.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glock-'));
  const stateFile = path.join(dir, 'g.json');
  const real = fs.renameSync;
  let fails = 0;
  try {
    
    fs.renameSync = (a, b) => { if (String(b) === stateFile && fails < 2) { fails += 1; throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); } return real(a, b); };
    writeJson(stateFile, { ok: 1 });
    assert.deepEqual([fails, JSON.parse(fs.readFileSync(stateFile, 'utf8'))], [2, { ok: 1 }]);
    
    fs.renameSync = (a, b) => { if (String(b) === stateFile) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); return real(a, b); };
    const given = [], logs = [];
    const g = createGroup(fakeCtx(given), { batch: { quietMs: 0, calledMs: 0, maxMs: 0 }, rand: () => 1, interestsFile: '/不存在/在意的事.md', stateFile, outboxFile: path.join(dir, 'o.jsonl'), quietFile: path.join(dir, 'q.json'), log: (...a) => logs.push(a.join(' ')) });
    g.hear({ speaker: '星夢', text: '晚晚 評價一下', called: true, ...A });
    await wait(400);
    g.hear({ speaker: '星夢', text: '晚晚?', called: true, ...A });
    await wait(400);
    g.dispose();
    assert.equal(given.length, 2, '兩批都給到她');
    assert.ok(logs.some((l) => /群組狀態沒存成（照常往下）： ?EPERM/.test(l)), logs.join('｜'));
    assert.ok(!logs.some((l) => /群組出錯|上一批還停在/.test(l)), logs.join('｜'));
  } finally { fs.renameSync = real; fs.rmSync(dir, { recursive: true, force: true }); }
});
