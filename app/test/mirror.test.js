import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mc from 'minecraft-protocol';
import minecraftData from 'minecraft-data';
import { startMirror } from '../src/display/mirror.js';

const VERSION = '1.21.4';
const mcData = minecraftData(VERSION);
const listen = (server) => new Promise((r) => server.on('listening', () => r(server.socketServer.address().port)));
const until = (fn, ms = 5000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const tick = () => (fn() ? resolve() : Date.now() - t0 > ms ? reject(new Error('等太久')) : setTimeout(tick, 20));
  tick();
});


class FakeBot extends EventEmitter {
  constructor(client) {
    super();
    this._client = client;
    this.entity = { id: 7, position: { x: 10.5, y: 64, z: -3.5 }, velocity: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 };
    this.inventory = undefined; 
    client.once('login', () => { this.inventory = new EventEmitter(); this.emit('spawn'); });
  }
  blockAt() { return null; }
  digTime() { return 500; }
}

test('FR-21：她的畫面是真的遊戲視窗接上她自己的連線——從登入開始原樣轉（設定、登入、聊天），視窗連上時她重連一次，她自己的位置和揮手也會補給視窗', async () => {
  
  const upstream = mc.createServer({ host: '127.0.0.1', port: 0, version: VERSION, 'online-mode': false, keepAlive: false, hideErrors: true });
  const upPort = await listen(upstream);
  let joins = 0;
  upstream.on('playerJoin', (client) => {
    joins++;
    client.write('login', { ...mcData.loginPacket, entityId: 7, enforcesSecureChat: false });
    setTimeout(() => client.write('system_chat', { content: { type: 'compound', name: '', value: { text: { type: 'string', value: `第 ${joins} 次連線` } } }, isActionBar: false }), 50);
  });

  const logs = [];
  let bot = null;
  const connect = () => {
    const client = mc.createClient({ host: '127.0.0.1', port: upPort, username: 'TingWan', version: VERSION, auth: 'offline' });
    bot = new FakeBot(client);
    mirror.attach(bot);
    return client;
  };
  const mirror = startMirror({ port: 0, version: VERSION, log: (m) => logs.push(m), reconnect: () => { bot._client.end('重連'); connect(); } });
  
  await new Promise((r) => setTimeout(r, 100));
  const first = connect();
  await until(() => joins === 1 && first.state === 'play');

  
  const port = mirror.server.socketServer.address().port;
  const viewer = mc.createClient({ host: '127.0.0.1', port, username: 'TingWan', version: VERSION, auth: 'offline' });
  const got = { login: null, chats: [], positions: [], swings: [], registry: 0 };
  viewer.on('registry_data', () => got.registry++);
  viewer.on('login', (p) => { got.login = p; });
  viewer.on('system_chat', (p) => got.chats.push(JSON.stringify(p.content)));
  viewer.on('position', (p) => got.positions.push(p));
  viewer.on('animation', (p) => got.swings.push(p));
  await until(() => got.login && got.chats.length);
  assert.equal(joins, 2, '視窗連上時她重連一次');
  assert.ok(logs.some((l) => /讓她重新連線一次/.test(l)));
  assert.ok(got.registry > 0, '設定階段的登錄表是從她的連線轉過來的');
  assert.equal(got.login.entityId, 7);
  assert.match(got.chats[0], /第 2 次連線/, '轉的是新的那條連線，不是舊的');

  
  bot.emit('physicsTick');
  bot._client.write('arm_animation', { hand: 0 });
  await until(() => got.positions.length && got.swings.length);
  assert.equal(got.positions.at(-1).x, 10.5);
  assert.equal(got.positions.at(-1).z, -3.5);
  assert.deepEqual(got.swings[0], { entityId: 7, animation: 0 });

  
  bot._client.end('斷線');
  connect();
  await until(() => got.chats.length >= 2);
  assert.match(got.chats.at(-1), /第 3 次連線/);

  viewer.end();
  bot._client.end();
  mirror.close();
  upstream.close();
});
