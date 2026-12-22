
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHudTrend, createValues } from '../src/au/values.js';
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

test('FR-32：身體的進場通知帶局種，真人局每局叫醒不靠另外查詢', () => {
  for (const freeplay of [true, false]) assert.equal(replay({ freeplay }).told[0].freeplay, freeplay);
});

test('FR-32：剛接受點票，其他人都投完也先不催', async () => {
  const { vote, open, body, told } = replay();
  vote(0, 60);
  await open();
  await body.act('vote', { player: 'skip' });
  vote(1000, 59, { players: [{ me: true, name: 'Pink' }, { name: 'Red', voted: true }] });
  assert.equal(told.filter(e => e.meeting === 'voting').length, 0);
});

test('FR-32：面板主因只取同方向的變化，隔五秒以上的舊樣本不拿來比', () => {
  const v = createValues(), h = createHudTrend();
  v.onEvent({ kind: 'sawVent', who: 'Red' });
  const dark = v.values({ nearby: [], lightsOff: true }), alone = v.values({ nearby: ['Red'] });
  h.sample(0, 'r', false, dark);
  h.sample(1000, 'r', false, alone);
  assert.equal(h.read(alone).reasons.fear, '−15 燈被關了 已結束');
  const gap = createHudTrend();
  gap.sample(0, 'r', false, alone);
  gap.sample(6000, 'r', false, dark);
  assert.equal(gap.read(dark).reasons.fear, '燈被關了');
});


test('FR-32：看得到她的人換了名單，不算成新的加分', () => {
  const v = createValues(), h = createHudTrend();
  const one = v.values({ impostor: true, sinceKillSec: 3, nearby: ['Red'] });
  const two = v.values({ impostor: true, sinceKillSec: 5, nearby: ['Red', 'Blue'], bodyNear: 1.2 });
  h.sample(0, 'r', true, one);
  h.sample(2000, 'r', true, two);
  assert.match(h.read(two).reasons.fear, /^\+30 屍體就在你旁邊/);
});

test('FR-32：可疑者名單變化時，衝動上升一分來自閒置時間', () => {
  let at = 123000;
  const v = createValues({ now: () => at }), h = createHudTrend();
  for (const who of ['Red', 'Blue']) v.onEvent({ kind: 'sawVent', who });
  at += 61000;
  h.sample(at, 'r', false, v.values({ nearby: ['Red'], idleSec: 61 }));
  at += 2000;
  h.sample(at, 'r', false, v.values({ nearby: ['Red', 'Blue'], idleSec: 63 }));
  assert.equal(h.read().reasons.impulse, '+1 站著沒事做 1 分鐘');
});
