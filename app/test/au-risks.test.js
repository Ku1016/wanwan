
import assert from 'node:assert/strict';
import test from 'node:test';
import { createValues } from '../src/au/values.js';
import { createAuBody } from '../src/au.js';
import { createAu } from '../dsh-bridge/lib/au.js';

const game = { ok: true, scene: 'game', map: 'Skeld', nn: true, freeplay: false, round: 'r', mtg: '',
  me: { name: 'Pink', pos: [0, 0], dead: false, impostor: false }, players: [], bodies: [], tasks: [] };


function replay(base = {}) {
  let t = 12_000_000;
  const told = [], sent = [], timers = [];
  const now = () => t;
  const mod = { state: { ...game, ...base }, connected: () => true, ask: async r => {
    if (r.do === 'state') return mod.state;
    sent.push(r);
    return { ok: true, note: '收到' };
  } };
  const values = createValues({ now });
  const body = createAuBody({ mod, values, now, learned: null, talk: true, later: fn => timers.push(fn), tell: async e => told.push(e) });
  const feed = (ms, update = {}) => {
    t += ms;
    mod.state = { ...mod.state, ...update };
    body.feed(mod.state);
  };
  feed(0);
  
  const vote = (ms, left, info = {}, patch = {}) => feed(ms, { mtg: 'm', meeting: true, meetingInfo: {
    phase: 'voting', left, iVoted: false, caller: 'Red', players: [{ me: true, name: 'Pink' }, { name: 'Red', voted: false }], ...info,
  }, ...patch });
  return { now, body, values, feed, vote, open: () => timers.shift()(), told, sent };
}

test('FR-32：剛發現死亡的分數不變，舊事件引起的落單懼意漸退，燈光與可疑者獨立計算', () => {
  const v = createValues();
  const fear = (sinceDeathSec, more) => v.values({ nearby: [], sinceDeathSec, ...more }).fear;
  assert.equal(fear(20).v, 50);
  assert.equal(fear(90).v, 25);
  assert.ok(fear(120).v > fear(150).v);
  assert.ok(fear(150).v > 0 && fear(150).v < 25);
  assert.deepEqual(fear(300), { v: 0, why: [] });
  assert.equal(fear(600, { lightsOff: true }).v, 55);
  v.onEvent({ kind: 'sawVent', who: 'Red' });
  assert.equal(fear(600).v, 25);
  assert.equal(fear(600, { nearby: ['Red'] }).v, 40);
  assert.equal(fear(600, { out: new Set(['Red']) }).v, 0);
});

test('FR-32：只有仍懷疑親眼目擊的兇手並與他獨處時多加 40，主動調低懷疑仍能撤回', () => {
  const v = createValues();
  const alone = { nearby: ['Red'] };
  v.suspect('Red', 100);
  assert.equal(v.values(alone).fear.v, 40);
  v.reset();
  v.onEvent({ kind: 'sawKill', who: 'Red' });
  assert.equal(v.values(alone).fear.v, 80);
  assert.equal(v.urgent(alone)?.from, 'Red');
  for (const more of [{ nearby: ['Red','Blue'] }, { meeting: true }, { impostor: true }, { dead: true },
    { nearby: ['Blue'] }, { out: new Set(['Red']) }]) {
    assert.equal(v.urgent({ ...alone, ...more }), null);
    assert.equal(v.values({ ...alone, ...more }).fear.v, 0);
  }
  v.suspect('Red', -41);
  assert.equal(v.values(alone).fear.v, 0);
  assert.equal(v.urgent({ ...alone, sinceDeathSec: 10 }), null);
  v.reset();
  assert.equal(v.values(alone).fear.v, 0);
});

test('FR-32：從目擊到避險沿用原本門檻和冷卻，沒看見兇手時不猜', async () => {
  for (const who of ['Red', undefined]) {
    const { body, feed, sent } = replay();
    body.onModEvent({ event: 'saw', what: 'kill', victim: 'Blue', who });
    const players = [{ name: 'Red', visible: true, dist: 1, pos: [1, 0] }];
    feed(1000, { players });
    feed(1000);
    await Promise.resolve();
    assert.deepEqual(sent.map(r => [r.goal, r.player]), who ? [['flee', 'Red']] : []);
  }
});

test('FR-32：真人局開場每局一次，同局重連不重複，自由練習與來源不明維持間隔', async t => {
  const { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'au-join-'));
  const file = join(dir, 'local');
  writeFileSync(file, 'http://mock.invalid');
  t.after(() => { unlinkSync(file); rmdirSync(dir); });
  let clock = 12_000_000, status;
  const au = createAu({ urlFile: file, tokenFile: file, timers: false, now: () => clock, doLine: () => false,
    fetchFn: async () => ({ ok: true, json: async () => status }) });
  const joined = async (round, freeplay) => {
    status = { ok: true, skills: [{ name: 'look' }], round, freeplay };
    return (await au.onEvent({ kind: 'joined', text: '進入對局', round, freeplay })).woke;
  };
  assert.equal(await joined('p1', true), true);
  assert.equal(await joined('p2', true), false);
  assert.equal(await joined('r1', false), true);
  assert.equal(await joined('r2', false), true);
  assert.equal(await joined('r2', false), false);
  assert.equal(await joined('unknown'), false);
  clock += 7_200_000;
  assert.equal(await joined('p3', true), true);
  au.close();
});

test('FR-32：投票倒數 20 秒只補一次，有期限且還能投、未投才提醒', async () => {
  const { vote, open, told } = replay();
  vote(0, 60);
  await open();
  vote(39_000, 21);
  assert.equal(told.filter(e => e.meeting === 'voting').length, 0);
  vote(1_000, 20);
  vote(16_000, 4);
  const reminders = told.filter(e => e.meeting === 'voting');
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].text, /20 秒/);
  assert.match(reminders[0].text, /還沒投/);
});

test('FR-32：投票通知相隔至少 15 秒，已投、死亡、無限時、開票與自由練習不補提醒', async () => {
  for (const mode of ['已投', '已投後快照退回', '死亡', '開票', '無限時', '到時', '練習', '未滿間隔']) {
    const { vote, open, told, body } = replay({ freeplay: mode === '練習' });
    vote(0, 34);
    await open();
    if (mode === '已投後快照退回') vote(1000, 33, { iVoted: true });
    if (mode === '開票') body.onModEvent({ event: 'meeting', phase: 'votes', round: 'r', mtg: 'm', counts: {} });
    vote(mode === '未滿間隔' ? 14_000 : 16_000, mode === '無限時' ? -1 : mode === '到時' ? 0 : 18,
      { iVoted: mode === '已投' }, mode === '死亡' ? { me: { ...game.me, dead: true } } : {});
    assert.equal(told.filter(e => e.meeting === 'voting').length, 0, mode);
    if (mode === '未滿間隔') {
      vote(1000, 17);
      assert.equal(told.filter(e => e.meeting === 'voting').length, 1);
    }
  }
});

test('FR-32：斷線重接同一場不重發開場和倒數，新一場可正常提醒', async () => {
  const { vote, open, told, body } = replay();
  vote(0, 60);
  await open();
  vote(40_000, 20);
  body.feed(null);
  vote(1_000, 19);
  await open();
  vote(16_000, 3);
  const count = () => told.filter(e => e.meeting === 'voting' || e.meeting === 'start' && e.voting).length;
  assert.equal(count(), 2);
  body.onModEvent({ event: 'meeting', phase: 'over', round: 'r', mtg: 'm' });
  vote(5000, 80, {}, { mtg: 'm2' });
  await open();
  vote(60_000, 20, {}, { mtg: 'm2' });
  assert.equal(count(), 4);
});

test('FR-32：只剩她未投的既有提醒也計入 15 秒間隔，截止提醒不代投', async () => {
  const { vote, open, told, sent } = replay();
  vote(0, 60);
  await open();
  const info = { players: [{ name: 'Red', voted: true }, { name: 'Pink', me: true, voted: false }] };
  vote(35_000, 25, info);
  vote(5000, 20, info);
  assert.equal(told.filter(e => e.meeting === 'voting').length, 1);
  vote(10_000, 10, info);
  assert.equal(told.filter(e => e.meeting === 'voting').length, 2);
  assert.ok(sent.every(e => e.do !== 'vote'));
});

test('FR-32：要求投票後暫停催促，但只有遊戲確認才算投票，排隊前再核對', async () => {
  const { body, vote, open, told } = replay();
  vote(0, 60);
  await open();
  vote(39_000, 21);
  await body.act('vote', { player: 'skip' });
  vote(1000, 20);
  assert.equal(told.filter(e => e.meeting === 'voting').length, 0);
  assert.equal(body.meetingStatus().skipVoteWake, true);
  assert.ok(!body.state.meetingCall.voted);
  vote(14_000, 6);
  assert.equal(body.meetingStatus().skipVoteWake, false);
  assert.equal(told.filter(e => e.meeting === 'voting').length, 1);
  vote(1000, 5, { iVoted: true });
  assert.equal(body.meetingStatus().skipVoteWake, true);
});

test('FR-32：開場不仰賴查詢成功，同局重連留訊息但不重複叫醒', async () => {
  const au = createAu({ timers: false, urlFile: '', tokenFile: '', now: () => 12_000_000, doLine: () => false });
  const joined = (round, freeplay, text) => au.onEvent({ kind: 'joined', round, freeplay, text });
  assert.equal((await joined('r1', false, '第一局')).woke, true);
  assert.equal((await joined('r2', false, '第二局')).woke, true);
  assert.equal((await joined('r2', false, '重連')).woke, false);
  assert.ok(JSON.stringify(au.state.notes).includes('重連'));
  assert.equal((await joined('p1', true, '練習')).woke, false);
  assert.equal((await joined('unknown', undefined, '未知')).woke, false);
  au.close();
});

test('FR-32：遊戲趨勢每兩秒一格，缺值不畫成零，燈熄滅與恢復要分得出來', () => {
  const { feed, body } = replay();
  const lights = [{ type: 'FixLights', emergency: true, done: false }];
  const first = body.hudOf();
  assert.equal(first.trend.fear.length, 60);
  assert.deepEqual(first.trend.fear.slice(-2), [-1, 0]);
  feed(2000, { tasks: lights });
  assert.match(body.hudOf().reasons.fear, /\+55.*燈被關/);
  feed(19_000);
  feed(2000, { tasks: [] });
  const hud = body.hudOf();
  assert.deepEqual(hud.trend.fear.slice(-3), [-1, 55, 0]);
  assert.match(hud.reasons.fear, /[−-]55.*燈被關.*結束/);
  feed(2000, { me: { ...game.me, impostor: true } });
  assert.equal(body.hudOf().trend.fear.filter(n => n !== -1).length, 1);
  feed(2000, { round: 'new' });
  assert.equal(body.hudOf().trend.fear.filter(n => n !== -1).length, 1);
});

test('FR-32：投票提示等到上輪結束時已投，只取消純提醒，保留這時進來的聊天', async () => {
  const { createAuMeeting } = await import('../dsh-bridge/lib/au.js');
  for (const chat of [false, true]) {
    const prompts = [], listeners = new Set();
    const mind = {
      on: (_, fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      sc: { create: async () => ({ sessionId: 'm' }), prompt: async ({ content }) => {
        prompts.push(content[0].text);
        for (const fn of listeners) fn({ header: { id: 'm' } }, { type: 'user/message', data: { content } });
        if (prompts.length === 1) {
          await meet.onEvent({ meeting: 'voting', text: '剩 20 秒' });
          if (chat) await meet.onEvent({ meeting: 'chat', chat: [{ who: 'Red', text: '餐廳有人嗎' }] });
        }
        for (const fn of listeners) fn({ header: { id: 'm' } }, { type: 'turn/end' });
      } },
    };
    const meet = createAuMeeting({ mind, currentFacts: async () => ({ skipVoteWake: true, text: '已投完' }) });
    await meet.onEvent({ meeting: 'start', mine: true, text: '開會' });
    assert.equal(prompts.length, chat ? 2 : 1);
    if (chat) {
      assert.match(prompts[1], /餐廳有人嗎/);
      assert.match(prompts[1], /已投完/);
      assert.doesNotMatch(prompts[1], /剩 20 秒/);
    }
  }
});

test('FR-32：工作台保留每個時間點當時的依據，角色切換與缺資料不套用最新原因', async () => {
  const { default: panel } = await import('../workbench/modules/au.js');
  const rows = [1, 2, 3, 4].map(at => ({ game: 1, at, impostor: at === 1, fear: 25, bored: 0, impulse: 0, sus: {} }));
  rows[1].why = { fear: ['你落單'] };
  rows[3].parts = { fear: [[25, '剛有人死']] };
  const data = panel.data({ bridgeDir: '', readTail: () => rows, now: () => 5, esc: String });
  const reasons = data.blocks.find(b => b.au?.id === 'self').au.reasons;
  assert.equal(reasons[0], null);
  assert.deepEqual(reasons[1][0], [[null, '你落單']]);
  assert.equal(reasons[2][0], null);
  assert.deepEqual(reasons[3][0], [[25, '剛有人死']]);
});

test('FR-32：輪詢之間才目擊的擊殺，在下一份面板的分數、走勢末格和原因同步', () => {
  const { body } = replay({ players: [{ name: 'Red', visible: true, dist: 1, pos: [1,0] }] });
  assert.equal(body.hudOf().fear, 0);
  body.onModEvent({ event: 'saw', what: 'kill', victim: 'Blue', who: 'Red' });
  const hud = body.hudOf();
  assert.equal(hud.fear, 100);
  assert.equal(hud.trend.fear.at(-1), hud.fear);
  assert.match(hud.reasons.fear, /Red/);
  assert.deepEqual(body.hudOf().trend, hud.trend);
});

test('FR-32：同局重連沿用避險冷卻，滿二十秒才能再動', () => {
  const { body, feed, sent } = replay({ players: [{ name: 'Red', visible: true, dist: 1, pos: [1,0] }] });
  body.onModEvent({ event: 'saw', what: 'kill', victim: 'Blue', who: 'Red' });
  feed(1000);
  body.feed(null);
  feed(4000);
  feed(15_999);
  assert.equal(sent.filter(r => r.goal === 'flee').length, 1);
  feed(1);
  assert.equal(sent.filter(r => r.goal === 'flee').length, 2);
});

test('FR-32：討論中斷線，重連剛下投票命令時開場補發也不催票', async () => {
  const { vote, open, body, told } = replay();
  vote(0, 5, { phase: 'discussion' });
  await open();
  body.feed(null);
  vote(6000, 18);
  await body.act('vote', { player: 'skip' });
  vote(150, 18);
  await open();
  assert.equal(body.meetingStatus().skipVoteWake, true);
  assert.equal(told.filter(e => e.meeting === 'voting' || e.meeting === 'start' && e.voting).length, 0);
});
