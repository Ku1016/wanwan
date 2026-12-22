import test from 'node:test';
import assert from 'node:assert/strict';
import { ActionRunner, checkAbort } from '../src/control/runner.js';

const fakeBot = () => ({ pathfinder: { setGoal() {} }, clearControlStates() {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('正常完成與例外', async () => {
  const r = new ActionRunner(fakeBot());
  assert.deepEqual(await r.run('a', async () => 'ok', 1000), { ok: true, text: 'ok' });
  const bad = await r.run('b', async () => { throw new Error('爆了'); }, 1000);
  assert.equal(bad.ok, false);
  assert.match(bad.text, /爆了/);
  assert.ok(r.idle);
});

test('逾時會中止並回報', async () => {
  const r = new ActionRunner(fakeBot());
  const res = await r.run('slow', async (signal) => { while (true) { checkAbort(signal); await sleep(10); } }, 100);
  assert.equal(res.ok, false);
  assert.match(res.text, /時間上限/);
});

test('反射層 takeover 會中斷目前技能，結束前不接受新技能', async () => {
  const r = new ActionRunner(fakeBot());
  const p = r.run('collect', async () => { await sleep(500); return 'done'; }, 5000);
  await sleep(20);
  let reflexDone = false;
  const t = r.takeover('殭屍來了', async () => { await sleep(100); reflexDone = true; });
  const res = await p;
  assert.equal(res.ok, false);
  assert.match(res.text, /殭屍來了/);
  const next = await r.run('next', async () => (reflexDone ? '反射結束後才執行' : '太早執行'), 1000);
  assert.equal(next.text, '反射結束後才執行');
  await t;
});

test('haltPathfinder 用 setGoal(null)，不留下殘留的 stop 旗標', async () => {
  const { haltPathfinder } = await import('../src/control/runner.js');
  const calls = [];
  haltPathfinder({ pathfinder: { stop: () => calls.push('stop'), setGoal: (g) => calls.push(['setGoal', g]) } });
  assert.deepEqual(calls, [['setGoal', null]]);
});

test('背景工作只在閒置時開始，前景技能一來就被取消', async () => {
  const r = new ActionRunner(fakeBot());
  let bgAborted = false;
  assert.equal(r.startBackground('撿東西', async (signal) => {
    while (!signal.aborted) await sleep(10);
    bgAborted = true;
  }), true);
  assert.equal(r.startBackground('第二個', async () => {}), false); 
  let reported = 0;
  r.onForeground = () => { reported += 1; };
  const res = await r.run('craft', async () => 'ok', 1000);
  assert.equal(res.text, 'ok');
  assert.equal(bgAborted, true);
  assert.equal(reported, 1);
  assert.equal(r.background, null);
});

test('停掉背景工作前，正在挖的方塊會先挖完（不讓進度歸零）', async () => {
  const { EventEmitter } = await import('node:events');
  const bot = Object.assign(new EventEmitter(), {
    pathfinder: { stop() {}, setGoal() {} },
    targetDigBlock: { name: 'stone' },
    digTime: () => 800,
    stopDigging() { this.stopped = true; },
    clearControlStates() {},
  });
  const runner = new ActionRunner(bot);
  runner.startBackground('挖石頭', (signal) => new Promise((r) => signal.addEventListener('abort', r)));
  setTimeout(() => { bot.targetDigBlock = null; bot.emit('diggingCompleted'); }, 300);
  const t0 = Date.now();
  await runner.stopBackground();
  const waited = Date.now() - t0;
  assert.ok(waited >= 250 && waited < 1000, `等挖完才停（等了 ${waited}ms）`);
  assert.equal(runner.background, null);
});
