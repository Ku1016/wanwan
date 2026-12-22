
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createTurn } from '../src/providers/turn.js';
import { stillTalking } from '../src/providers/discord-voice.js';


function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.stdin = new PassThrough();
  c.lines = [];
  c.stdin.on('data', (d) => c.lines.push(...String(d).split('\n').filter(Boolean)));
  c.reply = (line) => c.stdout.write(`${line}\n`);
  c.kill = () => c.emit('exit', 0);
  return c;
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('FR-28：星夢還沒講完：字的尾巴是「然後、因為…」，或判斷模型說講完的機率不到 0.5；模型沒判斷就只看字', () => {
  assert.equal(stillTalking('我今天去吃飯然後'), true);
  assert.equal(stillTalking('我今天去吃飯', 0.2), true, '模型說還沒講完');
  assert.equal(stillTalking('我今天去吃飯', 0.9), false);
  assert.equal(stillTalking('我今天去吃飯', null), false, '模型沒判斷就照舊');
  assert.equal(stillTalking('我今天去吃飯然後', 0.9), true, '字的尾巴沒講完照樣等');
});

test('FR-28：講完沒的判斷：模型檔不在就一直回 null、只講一次；第一句先在背景開小程序、這句不等（回 null），載好後送 WAV 拿機率；出錯、超時回 null', async () => {
  const logs = [];
  const none = createTurn({ exists: () => false, log: (m) => logs.push(m), spawnFn: () => { throw new Error('不該開'); } });
  assert.equal(await none.ask(Buffer.from('w')), null);
  assert.equal(await none.ask(Buffer.from('w')), null);
  assert.equal(logs.filter((m) => /模型不在/.test(m)).length, 1);
  const child = fakeChild();
  let spawned = 0;
  const t = createTurn({ exists: () => true, timeoutMs: 50, spawnFn: (py, args) => { spawned += 1; assert.match(args[0], /smart_turn\.py$/); return child; }, log: () => {} });
  assert.equal(await t.ask(Buffer.from('a')), null, '還沒載好不等');
  assert.equal(spawned, 1);
  child.reply('ready'); await tick();
  const p = t.ask(Buffer.from('wav!'));
  await tick();
  assert.equal(child.lines.at(-1), `1 ${Buffer.from('wav!').toString('base64')}`);
  child.reply('1 0.1234');
  assert.equal(await p, 0.1234);
  const bad = t.ask(Buffer.from('x')); await tick();
  child.reply('2 err ValueError: 要 16kHz');
  assert.equal(await bad, null);
  assert.equal(await t.ask(Buffer.from('y')), null, '超過 timeoutMs 不等');
  assert.equal(spawned, 1, '同一個小程序一直用');
});

test('FR-28：講完沒的判斷程序停了：等著的回 null，一分鐘內不重開（壞掉時不會每句開一次）', async () => {
  const kids = [];
  const t = createTurn({ exists: () => true, timeoutMs: 1000, spawnFn: () => { const c = fakeChild(); kids.push(c); return c; }, log: () => {} });
  await t.ask(Buffer.from('a'));
  kids[0].reply('ready'); await tick();
  const p = t.ask(Buffer.from('b')); await tick();
  kids[0].emit('exit', 1);
  assert.equal(await p, null);
  assert.equal(await t.ask(Buffer.from('c')), null);
  assert.equal(kids.length, 1, '剛停掉不馬上重開');
});
