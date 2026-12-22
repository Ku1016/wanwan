

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { asideFact, createVoiceChannel } from '../src/providers/discord-voice.js';


function room() {
  const speaking = Object.assign(new EventEmitter(), { users: new Map() });
  const streams = {};
  const conn = { state: { status: 'ready' }, joinConfig: { channelId: 'v1', guildId: 'g' }, subscribe: () => {}, on: () => {}, destroy: () => {},
    receiver: { speaking, subscribe: (id) => { streams[id] = new PassThrough(); return streams[id]; } } };
  const channel = { id: 'v1', name: '聊天', guild: { id: 'g', name: '伺服器', voiceAdapterCreator: () => ({}) } };
  const voiceStates = new Map([['owner', { channel }], ['amy', { channel, member: { displayName: '阿米' } }]]);
  const client = { user: { id: 'bot' }, guilds: { cache: new Map([['g', { voiceStates: { cache: voiceStates } }]]) } };
  return { conn, client, speaking, streams };
}

function tts() {
  const made = [];
  const stream = (text) => { let finish; const done = new Promise((r) => { finish = r; }); const h = { text, stream: new PassThrough(), done, stop: () => finish({ ok: false, note: '停了' }), finish }; made.push(h); return h; };
  return { made, stream };
}
const pcmSeconds = (s) => Buffer.alloc(Math.round(s * 48000) * 4, 1);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('FR-28：多人對話那句事實：誰在星夢這句之前幾秒說過話、星夢這句沒叫她；只講事實', () => {
  assert.equal(asideFact('阿米', 4200), '（頻道裡還有別人在講話：阿米 在星夢這句之前 4 秒說過話；星夢這句沒有叫你的名字。）');
  assert.match(asideFact('阿米', 100), /之前 1 秒/);
  assert.doesNotMatch(asideFact('阿米', 4200), /不要|應該|別回/);
});

test('FR-28：別人剛說過話、星夢這句沒叫她：不馬上給，等大家安靜才給、附那句事實；他叫她名字、或別人很久沒說話了，照舊馬上給、不附', async (t) => {
  const { conn, client, speaking, streams } = room();
  const texts = ['今天吃什麼', '我覺得吃麵', '晚晚你覺得呢', '只剩我們了'];
  const heard = [];
  const vc = createVoiceChannel(client, 'owner', { log: () => {}, join: () => conn, stream: () => ({}), decoder: () => new PassThrough(), quietMs: 150, multiMs: 1000, asideMaxMs: 800,
    listen: async () => texts.shift(), onHeard: (text, info) => { heard.push({ text, ...info }); } });
  t.after(() => vc.leave()); 
  await vc.handle('join');
  const says = async (id) => { speaking.emit('start', id); streams[id].end(pcmSeconds(1)); await wait(40); };
  await says('amy');
  assert.equal(heard.length, 1);
  assert.equal(heard[0].who, '阿米');
  await says('owner');
  assert.equal(heard.length, 1, '星夢沒叫她：先收著，不馬上給');
  await wait(250);
  assert.equal(heard.length, 2, '大家安靜了才給');
  assert.equal(heard[1].text, '我覺得吃麵');
  assert.equal(heard[1].who, null);
  assert.match(heard[1].aside, /^（頻道裡還有別人在講話：阿米 在星夢這句之前 \d+ 秒說過話；星夢這句沒有叫你的名字。）$/);
  await says('owner');
  assert.equal(heard.length, 3, '叫了她名字：馬上給');
  assert.equal(heard[2].aside, undefined);
  await wait(1100);
  await says('owner');
  assert.equal(heard.length, 4, '別人很久沒說話：只有她和星夢，馬上給');
  assert.equal(heard[3].aside, undefined);
  vc.leave();
});

test('FR-28：別人剛說過話、星夢這句沒叫她：她正在講的不整句丟掉，他講完她從停住的地方接著講；他叫她名字照舊打斷', async (t) => {
  const { conn, client, speaking, streams } = room();
  const { stream } = tts();
  const texts = ['今天吃什麼', '我覺得吃麵', '晚晚等一下'];
  const heard = [], logs = [];
  const vc = createVoiceChannel(client, 'owner', { played: () => 1000, log: (m) => logs.push(m), join: () => conn, stream, decoder: () => new PassThrough(), quietMs: 150, multiMs: 60_000,
    listen: async () => texts.shift(), onHeard: (text, info) => { heard.push({ text, ...info }); } });
  t.after(() => vc.leave()); 
  await vc.handle('join');
  speaking.emit('start', 'amy'); streams.amy.end(pcmSeconds(1)); await wait(40);
  assert.equal(heard.length, 1);
  let result = null;
  vc.speak('第一句講很長的話').then((r) => { result = r; });
  await wait(400);
  
  speaking.users.set('owner', {}); speaking.emit('start', 'owner');
  await wait(1100); 
  assert.ok(logs.some((m) => m.includes('先停住')), '他開口她先暫停');
  speaking.users.delete('owner'); streams.owner.end(pcmSeconds(0.8));
  await wait(600);
  assert.ok(logs.some((m) => m.includes('星夢這句沒叫她')), '不打斷');
  assert.ok(logs.some((m) => m.includes('汀晚接著講')), '他講完她接著講');
  assert.equal(result, null, '她那句沒被丟掉');
  assert.equal(heard.at(-1).text, '我覺得吃麵');
  assert.equal(heard.at(-1).interrupted, null, '不算打斷');
  assert.match(heard.at(-1).aside, /阿米/);
  
  speaking.users.set('owner', {}); speaking.emit('start', 'owner');
  await wait(750);
  speaking.users.delete('owner'); streams.owner.end(pcmSeconds(0.8));
  await wait(100);
  assert.deepEqual(result, { ok: false, interrupted: true, note: '被星夢打斷了' });
  vc.leave();
});
