
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAuBody } from '../src/au.js';
import { outcomes } from '../src/au/outcomes.js';
import view from '../workbench/modules/au.js';


function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wan-au-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = outcomes(dir);
  return { dir, store, blocks: () => view.data({ bridgeDir: dir, readTail: () => [] }).blocks };
}

const game = { ok: true, scene: 'game', map: 'Skeld', freeplay: false, me: { impostor: false, dead: false, name: '私人名字', pos: [0, 0] }, players: [], tasks: [] };
const start = { event: 'meeting', phase: 'start', body: '私人名字', mine: true };
const result = { event: 'meeting', phase: 'exile', exiled: '私人名字', confirm: true, impostor: true, tie: false };
const finish = { event: 'gameover', winner: 'crew' };

test('FR-32：只收遊戲確認的結果，隱藏陣營不猜，出局和結算重送都只記一次', t => {
  const { store, dir, blocks } = setup(t);
  const body = createAuBody({ outcomes: store, learned: null, later: () => {} });
  body.feed(game);
  const send = body.onModEvent;
  send(start);
  send({ event: 'chat', meeting: true, who: '私人名字', text: '聊天原文' });
  send({ ...result, confirm: false });
  send(result);
  send(finish);
  send(finish);
  const rows = store.read();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].result, 'unknown');
  assert.equal(rows[1].result, 'win');
  assert.equal(rows[0].voted, false);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'au-games.jsonl'), 'utf8'), /私人名字|聊天原文/);
  assert.match(JSON.stringify(blocks()), /未公開/);
  assert.match(JSON.stringify(blocks()), /船員/);
});

test('FR-32：只回顧同腦同地圖同陣營同開會方式的最近三場，關閉後停收也停讀', t => {
  const { store, dir, blocks } = setup(t);
  const body = createAuBody({ outcomes: store, learned: null, later: () => {} });
  for (let i = 0; i < 5; i++) {
    body.feed({ ...game, round: 'r' + i });
    body.onModEvent(start);
    body.feed({ ...game, meeting: true, meetingInfo: { phase: 'voting', iVoted: true } });
    body.onModEvent(result);
    body.onModEvent({ event: 'meeting', phase: 'over' });
  }
  assert.equal(store.read().length, 5);
  assert.equal(store.read()[0].voted, true);
  assert.equal(store.recent(game, start).length, 3);
  assert.equal(store.recent(game, {}).length, 0);
  for (const patch of [{ freeplay: true }, { map: 'Airship' }, { me: { impostor: true } }]) assert.deepEqual(store.recent({ ...game, ...patch }, start), []);
  fs.writeFileSync(path.join(dir, 'switches.json'), JSON.stringify({ off: ['brain:deepseek'] }));
  assert.deepEqual(store.recent(game, start), []);
  fs.writeFileSync(path.join(dir, 'switches.json'), JSON.stringify({ off: ['mech:auRsi'] }));
  body.onModEvent(finish);
  assert.deepEqual(store.recent(game, start), []);
  assert.match(JSON.stringify(blocks()), /已關閉/);
  assert.equal(fs.readFileSync(path.join(dir, 'au-games.jsonl'), 'utf8').trim().split('\n').length, 5);
});

test('FR-32：自由練習、沒公布結果、離線和無法辨識的地圖不增加勝敗樣本', t => {
  const { store } = setup(t);
  const body = createAuBody({ outcomes: store, learned: null, later: () => {} });
  for (const patch of [{ freeplay: true }, { map: '私人名字' }, {}]) {
    body.feed({ ...game, ...patch });
    body.onModEvent(start);
    if (Object.keys(patch).length) {
      body.onModEvent(result);
      body.onModEvent(finish);
    }
    body.feed({ ok: true, scene: 'lobby' });
  }
  assert.deepEqual(store.read(), []);
});

test('FR-32：別人開會，回顧留給第一次真正接話或投票，同場不再附第二次', async t => {
  const {store}=setup(t);
  const told=[], timers=[];
  store.save(game,start,result,store.brain());
  let state={...game, meeting:true, meetingInfo:{phase:'discussion',left:20,players:[{name:'Red'},{name:'晚晚',me:true}]}};
  const body=createAuBody({outcomes:store,learned:null,talk:true,mod:{ask:async()=>state},later:fn=>timers.push(fn),tell:async e=>told.push(e)});
  body.feed(game);
  body.onModEvent({...start,mine:false});
  await timers.shift()();
  state={...state,meetingInfo:{...state.meetingInfo,phase:'voting'}};
  body.feed(state);
  const first=told.find(e=>e.meeting==='voting');
  assert.match(first.text,/內鬼出局/);
  assert.doesNotMatch(body.meetingStatus().text,/內鬼出局/);
});
