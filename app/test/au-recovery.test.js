
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { setImmediate as flush } from 'node:timers/promises';
import { createAuBody, connectMod, SKILLS } from '../src/au.js';
import { createValues } from '../src/au/values.js';
import { createAu, watchBody } from '../dsh-bridge/lib/au.js';

const game = {
  ok: true, scene: 'game', round: 'r', mtg: '', freeplay: false, map: 'Skeld',
  me: { name: 'Wanwan', pos: [0,0], impostor: true, role: 'Impostor', dead: false },
  players: [], tasks: [], bodies: [],
};


function setup(t, delay = req => req.player === 'Blue', initial = game) {
  const socket = new EventEmitter(), sent = [], told = [];
  const receive = (...rows) => socket.emit('data', rows.map(r => JSON.stringify(r) + '\n').join(''));
  const reply = (q, ok = true) => ({ id: q.id, ok, round: q.round, mtg: q.mtg, goalId: 'g' + q.id, note: ok ? '已接到' : '不能做' });
  socket.write = line => {
    const req = JSON.parse(line);
    sent.push(req);
    if (!delay(req)) receive(reply(req));
  };
  const connection = connectMod({ token: '', connect: () => socket, onEvent: e => body.onModEvent(e) });
  t.after(() => connection.close());
  const values = createValues();
  
  async function timeout(request) {
    await flush();
    t.mock.timers.tick(5000);
    return request;
  }
  const body = createAuBody({ mod: connection, values, learned: null, later: () => {}, tell: async e => told.push(e) });
  socket.emit('connect');
  body.feed(initial);
  return { body, socket, sent, told, receive, reply, values, timeout };
}

test('FR-32：換目標的回覆逾時，在同一包收到核准、擊殺和完成時認回正確目標，只照交代接續一次', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { body, sent, told, receive, reply, timeout: wait } = setup(t);
  await body.act('kill', { player: 'Red', then: '餐廳' });
  const timeout = await wait(body.act('kill', { player: 'Blue', then: 'vent' }));
  assert.equal(timeout.ok, false);
  assert.match(timeout.text, /不確定/);
  assert.equal(body.state.killTarget, 'Red');
  const ack = reply(sent.at(-1));
  told.length = 0;
  receive(ack, { event: 'killed', round: 'r', victim: 'Blue' },
    { event: 'goal', round: 'r', goal: 'kill', goalId: ack.goalId, status: 'done', note: '完成' });
  await flush();
  assert.deepEqual(sent.map(x => x.goal), ['kill', 'kill', 'vent']);
  assert.deepEqual([...body.state.myKills], ['Blue']);
  assert.doesNotMatch(told.map(e => e.text).join('\n'), /直接在遊戲視窗裡按|不是你下的目標/);
  assert.equal(told.length, 1);
  receive(ack);
  await flush();
  assert.equal(body.state.goalId, 'g3');
});

test('FR-32：過期目標、已拒絕或重複的回執不會覆蓋後來的交代', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const mode of ['拒絕','另一個目標','已停止','新的一局','已開會','已散會','已斷線','結算','不同會議','不同局','沒有目標編號']) {
    const { body, sent, receive, reply, socket, timeout: wait } = setup(t);
    await body.act('kill', { player: 'Red', then: '餐廳' });
    await wait(body.act('kill', { player: 'Blue', then: 'vent' }));
    const ack = reply(sent.at(-1), mode !== '拒絕');
    if (mode === '另一個目標') await body.act('kill', { player: 'Pink' });
    if (mode === '已停止') await body.stop();
    if (mode === '新的一局') body.feed({ ...game, round: 'next' });
    if (mode === '不同會議') ack.mtg = 'wrong';
    if (mode === '不同局') ack.round = 'wrong';
    if (mode === '沒有目標編號') delete ack.goalId;
    if (mode === '結算') body.onModEvent({ event: 'gameover', round: 'r', winner: 'crew' });
    if (mode === '已開會' || mode === '已散會') body.onModEvent({ event: 'meeting', phase: 'start', mtg: 'new', round: 'r', caller: 'Red' });
    if (mode === '已散會') body.onModEvent({ event: 'meeting', phase: 'over', mtg: 'new', round: 'r' });
    if (mode === '已斷線') socket.emit('close');
    const { goalId, killTarget, afterKill } = body.state;
    receive(ack, { ...ack, ok: true });
    await flush();
    if (mode === '拒絕') {
      assert.match(body.state.events.join(''), /不能做/);
      body.onModEvent({ event: 'killed', victim: 'Blue' });
      assert.match(body.state.events.at(-1), /直接在遊戲視窗/);
    }
    assert.deepEqual([body.state.goalId, body.state.killTarget, body.state.afterKill], [goalId, killTarget, afterKill], mode);
  }
});

test('FR-32：同局開會與散會之間能直接查說明、續玩、休息，實際動作和跨局交代仍不放行', async () => {
  let valid = true, requests = 0;
  const side = createAu({ timers: false, doLine: () => false, turnsPerHour: () => 3, validSession: () => valid,
    urlFile: new URL(import.meta.url), tokenFile: new URL(import.meta.url), fetchFn: async () => { requests++; throw Error('不應送出'); } });
  Object.assign(side.state, { online: true, round: 'r', mtg: '', skills: SKILLS });
  for (const where of ['遊戲','開會']) for (const mtg of ['m1', '', 'm2', 'm3']) {
    const [tool] = side.tools(where);
    side.state.mtg = mtg;
    valid = false;
    assert.equal((await tool.execute({ do: 'help', args: { name: 'vote' } })).ok, true);
    assert.equal((await tool.execute({ do: 'keep' })).ok, true);
    assert.equal(side.state.keep, true);
    assert.equal((await tool.execute({ do: 'rest' })).ok, true);
    assert.equal(side.state.keep, false);
    for (const action of ['stop', 'tasks', 'vote', 'chat', 'plan', 'suspect'])
      assert.match((await tool.execute({ do: action })).note, /開會|散會|前一場|這場會已經結束/);
  }
  assert.equal(requests, 0);
  const [old] = side.tools('遊戲');
  side.state.freeplay = true;
  const [group] = side.tools('群組');
  side.state.freeplay = false;
  for (const action of ['help','keep','rest'])
    assert.match((await group.execute({ do: action })).note, /真人對局/);
  side.state.round = 'r2';
  for (const action of ['help','keep','rest'])
    assert.match((await old.execute({ do: action })).note, /這一局已經結束/);
  assert.equal(side.state.keep, false);
});

test('FR-32：舊目標的擊殺和完成先於換目標回覆，照封包內順序記錄，舊模組也適用', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const legacy of [false, true]) {
    const { body, sent, told, receive, reply, timeout } = setup(t, undefined, legacy ? { ...game, round: undefined } : game);
    await body.act('kill', { player: 'Red' });
    await timeout(body.act('kill', { player: 'Blue' }));
    const ack = reply(sent.at(-1));
    told.length = 0;
    receive({ event: 'killed', victim: 'Red' }, { event: 'goal', goal: 'kill', status: 'done', note: '完成' },
      legacy ? { id: ack.id, ok: true, note: '收到' } : ack);
    await flush();
    assert.deepEqual([...body.state.myKills], ['Red']);
    assert.equal(body.state.killTarget, 'Blue');
    assert.equal(told.length, 1);
    assert.doesNotMatch(told[0].text, /遊戲視窗/);
  }
});

test('FR-32：要求送出後斷線只對那位未確認的玩家保留疑義，斷線後才下的指令沒有送出', async t => {
  const { body, socket, told } = setup(t);
  const pending = body.act('kill', { player: 'Blue', then: 'vent' });
  await flush();
  socket.emit('close');
  assert.match((await pending).text, /不確定/);
  assert.doesNotMatch((await body.act('kill', { player: 'Pink' })).text, /不確定/);
  body.onModEvent({ event: 'killed', victim: 'Blue' });
  assert.match(told.at(-1).text, /不確定/);
  assert.doesNotMatch(told.at(-1).text, /直接在遊戲視窗/);
  body.onModEvent({ event: 'killed', victim: 'Pink' });
  assert.match(told.at(-1).text, /直接在遊戲視窗/);
  body.feed({ ...game, round: 'r2' });
  body.onModEvent({ event: 'killed', victim: 'Blue' });
  assert.match(told.at(-1).text, /直接在遊戲視窗/);
});

test('FR-32：停止、保命和先前交代的接續動作也能補認，現況逾時不補套', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { body, sent, receive, reply, timeout, told, values } = setup(t, req => req.goal !== 'kill');
  await body.act('kill', { player: 'Red', then: 'vent' });
  const stop = await timeout(body.stop());
  assert.match(stop.text, /不確定/);
  assert.equal(body.state.killTarget, 'Red');
  receive(reply(sent.at(-1)));
  await flush();
  assert.equal(body.state.killTarget, '');
  assert.equal(body.state.afterKill, null);
  await body.act('kill', { player: 'Red', then: 'vent' });
  body.onModEvent({ event: 'goal', goal: 'kill', status: 'done', note: '完成' });
  await timeout();
  assert.equal(sent.at(-1).goal, 'vent');
  const vent = reply(sent.at(-1));
  receive(vent, { event: 'goal', goalId: vent.goalId, goal: 'vent', status: 'done', note: '鑽進去了' });
  await flush();
  assert.equal(body.state.goalId, vent.goalId);
  assert.match(told.at(-1).text, /鑽進去了/);
  values.urgent = () => ({ do: 'flee', from: 'Red', why: '害怕' });
  body.feed({ ...game, round: 'r2', nn: true, me: { ...game.me, impostor: false, role: 'Crewmate' } });
  await timeout();
  assert.equal(sent.at(-1).goal, 'flee');
  const flee = reply(sent.at(-1));
  receive(flee, { event: 'goal', round: 'r2', goalId: flee.goalId, goal: 'flee', status: 'done', note: '已離開' });
  await flush();
  assert.equal(body.state.goalId, flee.goalId);
  assert.match(told.at(-1).text, /已離開/);
  assert.equal(await timeout(body.poll()), null);
  receive({ id: sent.at(-1).id, ...game });
  await flush();
  assert.equal(body.state.round, 'r2');
});


function fixture(t, base) {
  const dir = mkdtempSync(join(tmpdir(), 'au-recovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const urlFile = join(dir, 'url'), tokenFile = join(dir, 'token');
  writeFileSync(urlFile, base);
  writeFileSync(tokenFile, 'simulation');
  return { timers: false, urlFile, tokenFile, valuesFile: '', doLine: () => false };
}

test('FR-32：本機模擬身體強制退出，不到一秒取消群聊現況及工具，不等定時查詢', { timeout: 12000 }, async t => {
  const apiPath = new URL('../src/au.js', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { startApi, SKILLS } from ${JSON.stringify(apiPath)};
    const api = startApi({ state: { inGame: true, round: 'r', mtg: '', last: {} },
      skills: () => ({ ok: true, skills: SKILLS }), statusLine: () => '內鬼跟著 Red' },
      { port: 0, urlFile: '', token: 'simulation' });
    api.on('listening', () => process.send('http://127.0.0.1:' + api.address().port));
    api.on('request', (req, res) => {
      if (req.url === '/au/alive' && req.headers.authorization === 'Bearer simulation')
        req.on('end', () => process.send('已連上'));
    });
  `], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  t.after(() => { if (child.exitCode === null && !child.killed) child.kill(); });
  const [base] = await once(child, 'message');
  const unauth = await fetch(base + '/au/alive', { method: 'POST', signal: AbortSignal.timeout(2000) });
  assert.equal(unauth.status, 403);
  const connected = once(child, 'message');
  const side = createAu({ ...fixture(t, base), watch: watchBody });
  t.after(side.close);
  assert.equal(await side.refresh(), true);
  await connected;
  await side.pullStatus();
  assert.match(side.line('私訊'), /內鬼/);
  assert.match(side.line('群組'), /正在玩/);
  assert.doesNotMatch(side.line('群組'), /內鬼|Red/);
  const [old] = side.tools('遊戲');
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
  const start = performance.now();
  while (side.state.online && performance.now() - start < 1000)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.doesNotMatch(side.line('群組'), /正在玩|內鬼|Red/);
  assert.equal(side.state.status, '');
  assert.deepEqual(side.tools('遊戲'), []);
  assert.equal((await old.execute({ do: 'keep' })).ok, false);
});

test('FR-32：監聽誤斷只補查一次，重連後舊通知無效，主動關閉不誤判離線', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closed = [], lost = [];
  let checks = 0;
  const side = createAu({
    ...fixture(t, 'http://127.0.0.1:1'),
    fetchFn: async () => {
      checks++;
      return { ok: true, json: async () => ({ ok: true, round: 'r', mtg: '', skills: SKILLS }) };
    },
    watch: (base, token, offline) => {
      const i = lost.push(offline) - 1;
      return () => { closed.push(i); offline(); };
    },
  });
  await side.refresh();
  await side.refresh();
  assert.equal(lost.length, 1);
  lost[0]();
  lost[0]();
  assert.equal(side.state.online, false);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(checks, 3);
  assert.equal(lost.length, 2);
  lost[0]();
  assert.equal(side.state.online, true);
  side.close();
  assert.ok(closed.includes(1));
  assert.equal(side.state.online, true);
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(checks, 3);
});

test('FR-32：舊版身體沒有監聽入口，404 後維持原本的定時查詢', async t => {
  const { createServer } = await import('node:http');
  const requests = [];
  const replySent = new EventEmitter();
  const api = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/au/skills') res.end(JSON.stringify({ ok: true, round: 'r', mtg: '', skills: SKILLS }));
    else { res.writeHead(404); res.end(() => replySent.emit('done')); }
  });
  api.listen(0, '127.0.0.1');
  t.after(() => { api.close(); api.closeAllConnections(); });
  await once(api, 'listening');
  const side = createAu({ ...fixture(t, 'http://127.0.0.1:' + api.address().port), watch: watchBody });
  t.after(side.close);
  const response = once(replySent, 'done', { signal: AbortSignal.timeout(3000) });
  await side.refresh();
  await response;
  await flush();
  assert.deepEqual(requests, ['/au/skills', '/au/alive']);
  assert.equal(side.state.online, true);
  assert.match(side.line('群組'), /正在玩/);
});

test('FR-32：先完成舊擊殺再回覆停止或換人，即使分兩包也不能讓舊接續蓋掉新決定', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stopping of [true, false]) for (const split of [false, true]) for (const ok of [true, false]) {
    const { body, sent, receive, reply, timeout } = setup(t, req => req.do === 'stop' || req.player === 'Blue');
    await body.act('kill', { player: 'Red', then: 'vent' });
    await timeout(stopping ? body.stop() : body.act('kill', { player: 'Blue', then: '餐廳' }));
    const ack = reply(sent.at(-1), ok);
    const first = [{ event: 'killed', round: 'r', victim: 'Red' },
      { event: 'goal', round: 'r', goal: 'kill', goalId: 'g1', status: 'done', note: '完成' }];
    if (split) {
      receive(...first);
      await flush();
      assert.equal(sent.length, 2);
      receive(ack);
    } else receive(...first, ack);
    await flush();
    assert.deepEqual([...body.state.myKills], ['Red']);
    assert.deepEqual(sent.slice(2).map(x => x.goal), ok ? [] : ['vent']);
    if (ok && !stopping) {
      assert.equal(body.state.killTarget, 'Blue');
      assert.equal(body.state.afterKill.room, 'Cafeteria');
    }
  }
});

test('FR-32：斷線後輪詢三次再重連，只有能核對為同局時才保留未確認的對象，不恢復舊動作', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const next of ['r', 'other', undefined]) {
    const sockets = [], told = [], sent = [];
    const mod = connectMod({ token: '', onEvent: ev => body.onModEvent(ev), connect: () => {
      const socket = new EventEmitter();
      sockets.push(socket);
      socket.write = line => {
        const req = JSON.parse(line);
        sent.push(req);
        if (req.do === 'state') socket.emit('data', JSON.stringify({ ...game, round: next, id: req.id }) + '\n');
      };
      return socket;
    } });
    t.after(mod.close);
    const body = createAuBody({ mod, learned: null, tell: async ev => told.push(ev) });
    sockets[0].emit('connect');
    body.feed(game);
    const pending = body.act('kill', { player: 'Blue', then: 'vent' });
    await flush();
    sockets[0].emit('close');
    assert.match((await pending).text, /不確定/);
    for (const ms of [500, 1000, 1000, 300]) {
      t.mock.timers.tick(ms);
      await body.poll();
    }
    assert.equal(body.state.inGame, false);
    t.mock.timers.tick(200);
    sockets[1].emit('connect');
    await body.poll();
    assert.equal(body.state.inGame, true);
    body.onModEvent({ event: 'killed', victim: 'Blue', round: next });
    assert.match(told.at(-1).text, next === 'r' ? /不確定/ : /直接在遊戲視窗/);
    assert.equal(body.state.afterKill, null);
    assert.equal(sent.filter(x => x.do === 'goal').length, 1);
  }
});

test('FR-32：核准和未確認的對象都照模組先找不分大小寫的名字，再對玩家編號，擊殺只記一次', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const players = [{ name: 'Blue', id: 7 }, { name: '7', id: 8 }];
  for (const [player, victim] of [['blue','Blue'], ['07','Blue'], ['7','7']]) {
    const { body, sent, receive, reply, timeout, told } = setup(t, () => true, { ...game, players });
    await timeout(body.act('kill', { player }));
    const ack = reply(sent[0]);
    receive(ack, { event: 'killed', victim }, { event: 'goal', goal: 'kill', goalId: ack.goalId, status: 'done', note: '完成' });
    await flush();
    assert.doesNotMatch(told.map(e => e.text).join('\n'), /直接在遊戲視窗/);
    assert.deepEqual([...body.state.myKills], [victim]);
    assert.equal(body.state.killTarget, victim);
    const uncertain = setup(t, () => true, { ...game, players });
    await uncertain.timeout(uncertain.body.act('kill', { player }));
    uncertain.body.onModEvent({ event: 'killed', victim });
    assert.match(uncertain.told.at(-1).text, /不確定/);
  }
});

test('FR-32：斷線一次退回三次查詢和一項擊殺，查詢先結束仍保留同局疑義', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const next of ['r', 'different']) {
    const sockets = [], told = [];
    const mod = connectMod({ token: '', connect: () => {
      const socket = new EventEmitter();
      sockets.push(socket);
      socket.write = line => {
        if (sockets.length > 1) socket.emit('data', JSON.stringify({ ...game, round: next, id: JSON.parse(line).id }) + '\n');
      };
      return socket;
    } });
    t.after(mod.close);
    const body = createAuBody({ mod, learned: null, tell: async e => told.push(e) });
    sockets[0].emit('connect');
    body.feed({ ...game, players: [{ name: 'Blue', id: 7 }] });
    const checks = [body.poll(), body.poll(), body.poll()];
    const action = body.act('kill', { player: '7', then: 'vent' });
    await flush();
    sockets[0].emit('close');
    await Promise.all(checks);
    assert.equal(body.state.inGame, false);
    assert.match((await action).text, /不確定/);
    t.mock.timers.tick(3000);
    sockets[1].emit('connect');
    await body.poll();
    body.onModEvent({ event: 'killed', round: next, victim: 'Blue' });
    assert.match(told.at(-1).text, next === 'r' ? /不確定/ : /直接在遊戲視窗/);
    assert.equal(body.state.afterKill, null);
  }
});

test('FR-32：停止或換人只取消未送出的接續，擊殺事實仍通知一次，受害者事件晚到也不誤報手動', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stop of [true, false]) for (const lateVictim of [true, false]) for (const accepted of [true, false]) {
    const { body, sent, told, receive, reply, timeout } = setup(t, req => req.do === 'stop' || req.player === 'Blue');
    await body.act('kill', { player: 'Red', then: 'vent' });
    await timeout(stop ? body.stop() : body.act('kill', { player: 'Blue' }));
    told.length = 0;
    const victim = { event: 'killed', round: 'r', victim: 'Red' };
    const done = { event: 'goal', round: 'r', goalId: 'g1', goal: 'kill', status: 'done', note: '殺了 Red' };
    const ack = reply(sent[1], accepted);
    if (lateVictim) receive(done, ack, victim);
    else receive(victim, done, ack);
    await flush();
    assert.deepEqual(sent.slice(2).map(q => q.goal), accepted ? [] : ['vent']);
    assert.equal(told.filter(e => e.text.includes('殺了 Red')).length, 1);
    assert.doesNotMatch(told.map(e => e.text).join('\n'), /直接在遊戲視窗/);
    assert.deepEqual([...body.state.myKills], ['Red']);
    assert.equal(body.state.kills.length, 1);
  }
});

test('FR-32：擊殺完成後同包開會、接續逾時、斷線或換局都交回一次完成事實，正常時仍合併回報', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const mode of ['開會','斷線','逾時後停止','逾時後補認','離局','結算','正常','拒絕','已送才開會']) {
    const { body, socket, sent, told, receive, reply, timeout } = setup(t, q => q.goal === 'vent');
    await body.act('kill', { player: 'Red', then: 'vent' });
    told.length = 0;
    const meeting = { event: 'meeting', phase: 'start', round: 'r', mtg: 'm', caller: 'Blue' };
    receive({ event: 'killed', victim: 'Red', round: 'r' },
      { event: 'goal', goal: 'kill', goalId: 'g1', status: 'done', round: 'r', note: '殺了 Red' },
      ...(mode === '開會' ? [meeting] : []));
    await flush();
    assert.equal(sent.length, mode === '開會' ? 1 : 2, mode);
    if (mode === '斷線') socket.emit('close');
    if (mode === '離局') body.feed({ ok: true, scene: 'menu' });
    if (mode === '結算') receive({ event: 'gameover', round: 'r', winner: 'imp' });
    if (mode === '已送才開會') receive(meeting);
    if (mode.startsWith('逾時')) {
      await timeout();
      await flush();
      assert.equal(told.filter(e => e.text.includes('殺了 Red')).length, 1, mode);
      if (mode === '逾時後停止') await body.stop();
    }
    if (sent[1]) receive(reply(sent[1], mode !== '拒絕'));
    await flush();
    const completed = told.filter(e => e.text.includes('殺了 Red'));
    assert.equal(completed.length, 1, mode);
    if (mode === '正常' || mode === '拒絕') {
      assert.equal(told.length, 1);
      assert.match(completed[0].text, /接著照你說的/);
    } else assert.doesNotMatch(completed[0].text, /接著照你說的/);
    if (mode === '逾時後補認') assert.equal(body.state.goalId, 'g2');
    if (mode === '逾時後停止') assert.equal(body.state.goalId, 'g3');
  }
});

test('FR-32：交代在傳送途中遇到開會、散會或換場，要分清會議切換和對局結束', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const start = { event: 'meeting', phase: 'start', round: 'r', mtg: 'm1', caller: 'Blue' };
  for (const action of ['go', 'stop', 'chat', 'vote']) for (const mode of ['拒絕', '逾時', '斷線', '換場', '結算', '換局']) {
    const { body, sent, socket, receive, reply, timeout } = setup(t, () => true);
    const inMeeting = ['chat', 'vote'].includes(action) || mode === '換場';
    if (inMeeting) body.onModEvent(start);
    const answer = action === 'stop' ? body.stop() : body.act(action, { text: '收到', player: 'skip', room: '餐廳' }, { nowait: true });
    await flush();
    const ack = reply(sent.at(-1), false);
    if (mode === '換局') body.feed({ ...game, round: 'other' });
    else if (mode === '結算') body.onModEvent({ event: 'gameover', round: 'r', winner: 'crew' });
    else receive(mode === '換場' ? { ...start, mtg: 'm2' } : inMeeting ? { ...start, phase: 'over' } : start);
    if (mode === '斷線') socket.emit('close');
    else if (mode === '逾時') await timeout();
    else receive(ack);
    const result = await answer;
    assert.equal(result.ok, false);
    assert.match(result.text, ['結算','換局'].includes(mode) ? /這一局已經結束/ : /會議.*切換/, action + mode);
    assert.equal(sent.length, 1);
  }
  const { body, sent, told, receive, reply } = setup(t, () => true);
  await body.act('plan', { trigger: 'body', action: 'report' });
  body.feed({ ...game, bodies: [{ name: 'Red', room: 'Admin', pos: [0,0], dist: 1 }] });
  await flush();
  assert.equal(sent.at(-1).goal, 'report');
  receive(start, reply(sent.at(-1), false));
  await flush();
  assert.match(told.at(-1).text, /先前交代.*會議.*切換/);
});

test('FR-32：模組已接受擊殺但尚未完成就斷線，重連同局不斷言是手動，換局或已停下則不沿用', async t => {
  for (const mode of ['同局','換局','已停下']) {
    const { body, socket, told } = setup(t, () => false);
    await body.act('kill', { player: 'Red', then: 'vent' });
    if (mode === '已停下') await body.stop();
    socket.emit('close');
    await body.poll();
    await body.poll();
    await body.poll();
    assert.equal(body.state.inGame, false);
    const round = mode === '換局' ? 'new' : 'r';
    socket.emit('connect');
    body.feed({ ...game, round });
    body.onModEvent({ event: 'killed', victim: 'Red', round });
    assert.match(told.at(-1).text, mode === '同局' ? /不確定/ : /直接在遊戲視窗/);
    assert.equal(body.state.afterKill, null);
  }
});

test('FR-32：等監聽端實際讀完回應再判定，404 相容舊身體，403 必須撤下現況一次', { timeout: 5000 }, async t => {
  const { default: http } = await import('node:http');
  const server = http.createServer((req, res) => { res.writeHead(Number(req.url.split('/')[1])); res.end(); });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const original = http.request;
  let reading;
  t.mock.method(http, 'request', (...args) => {
    const req = original(...args);
    req.once('response', res => res.once('close', () => reading.resolve(res.statusCode)));
    return req;
  });
  for (const status of [404, 403]) {
    let lost = 0;
    reading = Promise.withResolvers();
    const cancel = watchBody('http://127.0.0.1:' + server.address().port + '/' + status, 'simulation', () => lost++);
    t.after(cancel);
    assert.equal(await reading.promise, status);
    assert.equal(lost, status === 404 ? 0 : 1);
  }
});

test('FR-32：模組短斷線未達三次輪詢也取消舊接續，同局保留疑義，新目標仍能接續', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const polls of [0, 1, 2]) {
    const sent = [], sockets = [], told = [];
    const mod = connectMod({ token: '', onEvent: e => body.onModEvent(e), connect: () => {
      const socket = new EventEmitter();
      sockets.push(socket);
      socket.write = line => {
        const q = JSON.parse(line);
        sent.push(q);
        socket.emit('data', JSON.stringify(q.do === 'state' ? { ...game, id: q.id } :
          { id: q.id, ok: true, round: 'r', mtg: '', goalId: 'g' + q.id, note: '已收到' }) + '\n');
      };
      return socket;
    } });
    t.after(mod.close);
    const body = createAuBody({ mod, learned: null, tell: async e => told.push(e) });
    sockets[0].emit('connect');
    body.feed(game);
    await body.act('kill', { player: 'Blue', then: 'vent' });
    told.length = 0;
    sockets[0].emit('close');
    for (let i = 0; i < polls; i++) {
      t.mock.timers.tick(1000);
      await body.poll();
    }
    assert.equal(body.state.inGame, true);
    assert.equal(body.state.killGoalOn, false);
    assert.equal(body.state.afterKill, null);
    t.mock.timers.tick(3000 - polls * 1000);
    sockets[1].emit('connect');
    await body.poll();
    const killed = (victim, id) => sockets[1].emit('data', [
      { event: 'killed', victim, round: 'r' },
      { event: 'goal', round: 'r', goal: 'kill', goalId: id, status: 'done', note: '殺了 ' + victim },
    ].map(e => JSON.stringify(e) + '\n').join(''));
    killed('Blue', 'g1');
    await flush();
    assert.equal(told.length, 1);
    assert.match(told[0].text, /不確定/);
    assert.equal(sent.filter(q => q.goal === 'vent').length, 0);
    await body.act('kill', { player: 'Red', then: 'vent' });
    killed('Red', body.state.goalId);
    await flush();
    assert.equal(sent.filter(q => q.goal === 'vent').length, 1);
    assert.equal(told.filter(e => e.text.includes('殺了 Red')).length, 1);
  }
});

test('FR-32：擊殺事實先到、完成通知前斷線，只回報一次並取消舊接續', async t => {
  for (const then of ['', 'vent']) for (const disconnect of [false, true]) {
    const { body, socket, sent, receive, told } = setup(t, () => false);
    await body.act('kill', { player: 'Blue', then });
    told.length = 0;
    receive({ event: 'killed', round: 'r', victim: 'Blue' });
    await flush();
    assert.equal(told.length, 0);
    if (disconnect) {
      socket.emit('close');
      assert.equal(told.length, 1);
      socket.emit('connect');
      body.feed(game);
    }
    receive({ event: 'goal', round: 'r', goalId: 'g1', goal: 'kill', status: 'done', note: '殺了 Blue' });
    await flush();
    assert.equal(told.length, 1);
    assert.match(told[0].text, /殺了 Blue/);
    assert.doesNotMatch(told[0].text, /遊戲視窗|不確定/);
    assert.equal(sent.filter(q => q.goal === 'vent').length, then && !disconnect ? 1 : 0);
    assert.equal(body.state.kills.length, 1);
    if (!disconnect && then) assert.match(told[0].text, /接著照你說的/);
  }
});
