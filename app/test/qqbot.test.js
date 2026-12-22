
import test from 'node:test';
import assert from 'node:assert/strict';
import { botFiles, botText, botToBridge, connectGateway, INTENTS, makeApi, REPLY, replyTickets, sendC2C, sendGroup, TOKEN_URL, tokenKeeper } from '../src/providers/qqbot.js';

const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const tick = () => new Promise((r) => setImmediate(r));

test('FR-28：官方機器人的 access token 照文件拿（appId、clientSecret），過期前重用、剩 60 秒內才重拿、同時只拿一次；expires_in 是字串也收；拿不到的錯誤照實寫官方的 code、不帶 AppSecret', async () => {
  let t = 0;
  const calls = [];
  const fetchFn = async (url, opt) => { calls.push([url, JSON.parse(opt.body)]); return res(200, { access_token: `tok${calls.length}`, expires_in: '7200' }); };
  const token = tokenKeeper({ appId: 'A1', secret: 'S3CRET', fetchFn, now: () => t });
  assert.deepEqual(await Promise.all([token(), token()]), ['tok1', 'tok1']);
  assert.deepEqual(calls, [[TOKEN_URL, { appId: 'A1', clientSecret: 'S3CRET' }]]);
  t = 7200_000 - 61_000;
  assert.equal(await token(), 'tok1');
  t = 7200_000 - 59_000;
  assert.equal(await token(), 'tok2', '剩 60 秒內重拿');
  const bad = tokenKeeper({ appId: 'A1', secret: 'S3CRET', fetchFn: async () => res(401, { code: 100016, message: 'invalid appid or secret' }) });
  await assert.rejects(bad(), (e) => /code 100016/.test(e.message) && !e.message.includes('S3CRET'));
});

test('FR-28：官方 OpenAPI 帶「QQBot token」、打 api.bot.qq.com；發群、發私訊的路徑和內容（純文字 msg_type 0，被動回覆帶 msg_id 和 msg_seq）；官方回錯照實丟出 code', async () => {
  const seen = [];
  const fetchFn = async (url, opt) => { seen.push({ url, opt }); return url.endsWith('/bad') ? res(400, { code: 40034128, message: '被动回复超时' }) : res(200, { id: 'M1', timestamp: 1 }); };
  const api = makeApi({ token: async () => 'tk', fetchFn });
  await sendGroup(api, 'G1', '你好', { msg_id: 'in1', msg_seq: 2 });
  await sendC2C(api, 'U1', '在', {});
  assert.equal(seen[0].url, 'https://api.bot.qq.com/v2/groups/G1/messages');
  assert.equal(seen[0].opt.headers.authorization, 'QQBot tk');
  assert.deepEqual(JSON.parse(seen[0].opt.body), { content: '你好', msg_type: 0, msg_id: 'in1', msg_seq: 2 });
  assert.equal(seen[1].url, 'https://api.bot.qq.com/v2/users/U1/messages');
  assert.deepEqual(JSON.parse(seen[1].opt.body), { content: '在', msg_type: 0 }, '沒有 msg_id＝主動訊息');
  await assert.rejects(api('GET', '/bad'), (e) => e.code === 40034128 && /40034128/.test(e.message));
});


function fakeWs() {
  const socks = [];
  class FakeWS {
    constructor(url) { this.url = url; this.sent = []; socks.push(this); }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.onclose?.({ code: 4009 }); }
    push(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  }
  return { FakeWS, socks };
}

test('FR-28：官方 WebSocket 照文件：Hello 之後用「QQBot token」和群／單聊的 intents 登入、照 heartbeat_interval 帶最後的 s 心跳、READY 記 session；斷線後 1 秒重連用 Resume 接回；Invalid Session 就重新登入；close 之後不再連', async () => {
  const { FakeWS, socks } = fakeWs();
  const timers = [], repeats = [], events = [], ready = [];
  const api = async (_m, p) => { assert.equal(p, '/gateway'); return { url: 'wss://api.bot.qq.com/websocket/' }; };
  const gw = connectGateway({ api, token: async () => 'tk', onEvent: (t, d) => events.push([t, d]), onReady: (d) => ready.push(d), WebSocketImpl: FakeWS,
    setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {}, setRepeat: (fn, ms) => repeats.push({ fn, ms }), clearRepeat: () => {} });
  await tick();
  const s1 = socks[0];
  assert.equal(s1.url, 'wss://api.bot.qq.com/websocket/');
  s1.push({ op: 10, d: { heartbeat_interval: 41250 } });
  assert.deepEqual(s1.sent[0], { op: 2, d: { token: 'QQBot tk', intents: 1 << 25, shard: [0, 1], properties: {} } });
  assert.equal(repeats[0].ms, 41250);
  s1.push({ op: 0, s: 1, t: 'READY', d: { session_id: 'S-1', user: { id: 'B1', username: '晚晚' } } });
  assert.equal(gw.ready(), true);
  assert.equal(ready[0].user.username, '晚晚');
  s1.push({ op: 0, s: 7, t: 'C2C_MESSAGE_CREATE', d: { id: 'm1', content: '在嗎' } });
  assert.deepEqual(events, [['C2C_MESSAGE_CREATE', { id: 'm1', content: '在嗎' }]]);
  repeats[0].fn();
  assert.deepEqual(s1.sent.at(-1), { op: 1, d: 7 }, '心跳帶最後收到的 s');
  s1.close();
  assert.equal(gw.ready(), false);
  assert.equal(timers[0].ms, 1000);
  timers[0].fn();
  await tick();
  socks[1].push({ op: 10, d: { heartbeat_interval: 41250 } });
  assert.deepEqual(socks[1].sent[0], { op: 6, d: { token: 'QQBot tk', session_id: 'S-1', seq: 7 } }, '有 session 就 Resume');
  socks[1].push({ op: 9, d: false });
  assert.equal(timers.at(-1).ms, 2000, '越等越久');
  timers.at(-1).fn();
  await tick();
  socks[2].push({ op: 10, d: { heartbeat_interval: 41250 } });
  assert.equal(socks[2].sent[0].op, 2, 'session 不能用了就重新 Identify');
  gw.close();
  assert.equal(timers.length, 2, 'close 之後斷線不再排重連');
});

test('FR-28：官方事件轉給她：主人私訊進私訊那段；還沒選成主人的人私訊不給她；收的群裡 @ 機器人算叫她、房間寫 qqbot:群、主人寫「星夢」；全部的話那種叫名字也算；沒收的群只記下來；只 @ 沒打字寫「@你」；機器人被拉進、移出群', () => {
  const opts = { owners: ['OWNER1', 'OWNERG1'], groups: ['GROUP0001'], names: ['晚晚'], selfId: 'BOT1' };
  assert.deepEqual(botToBridge('C2C_MESSAGE_CREATE', { id: 'm1', content: ' 在嗎 ', author: { user_openid: 'OWNER1' } }, opts), { kind: 'dm', openid: 'OWNER1', msgId: 'm1', files: [], body: { text: '在嗎', scene: 'private' } });
  assert.deepEqual(botToBridge('C2C_MESSAGE_CREATE', { id: 'm2', content: '你好', author: { user_openid: 'STRANGER9' } }, opts), { kind: 'stranger', openid: 'STRANGER9', msgId: 'm2', text: '你好' });
  const g = botToBridge('GROUP_AT_MESSAGE_CREATE', { id: 'm3', content: ' 吃了嗎', group_openid: 'GROUP0001', author: { member_openid: 'OWNERG1' } }, opts);
  
  assert.deepEqual([g.kind, g.at, g.body], ['group', true, { text: '吃了嗎', scene: 'group', speaker: '星夢', messageId: 'qqbot:GROUP0001:m3', called: true, room: 'qqbot:GROUP0001', uid: 'qqbot:OWNERG1' }]);
  assert.equal(botToBridge('GROUP_AT_MESSAGE_CREATE', { id: 'm4', content: '', group_openid: 'GROUP0001', author: { member_openid: 'X1' } }, opts).body.text, '@你');
  const all = botToBridge('GROUP_MESSAGE_CREATE', { id: 'm5', content: '晚晚 <@MEMBER2> 看這個', group_openid: 'GROUP0001', author: { member_openid: 'P1', member_nickname: '小明' }, mentions: [{ member_openid: 'MEMBER2', nickname: '阿花' }] }, opts);
  assert.deepEqual([all.body.speaker, all.body.text, all.body.called, all.at], ['小明', '晚晚 @阿花 看這個', true, false]);
  assert.equal(botToBridge('GROUP_MESSAGE_CREATE', { id: 'm6', content: '今天好熱', group_openid: 'GROUP0001', author: { member_openid: 'P1' } }, opts).body.called, false, '沒叫她');
  assert.deepEqual(botToBridge('GROUP_AT_MESSAGE_CREATE', { id: 'm7', content: '嗨', group_openid: 'OTHERGRP1', author: { member_openid: 'P2', username: '路人' } }, opts), { kind: 'seen', gid: 'OTHERGRP1', uid: 'P2', at: true, who: '路人', text: '嗨' });
  assert.deepEqual(botToBridge('GROUP_ADD_ROBOT', { group_openid: 'NEWGROUP1', op_member_openid: 'OWNERG1' }, opts), { kind: 'join', gid: 'NEWGROUP1', by: 'OWNERG1' });
  assert.equal(botToBridge('GROUP_DEL_ROBOT', { group_openid: 'NEWGROUP1' }, opts).kind, 'leave');
  assert.equal(botToBridge('FRIEND_ADD', {}, opts), null);
});

test('FR-28：官方訊息的字：QQ 表情寫成「[表情：名字]」、@全體、@她自己寫「@你」；帶的圖、語音（官方轉好的 wav 和它聽寫的字）、影片、文件要下載，太大、認不得的照實寫一句；網址沒寫 https 的補上', () => {
  const ext = Buffer.from(JSON.stringify({ text: '[呲牙]' })).toString('base64');
  assert.equal(botText(`<faceType=1,faceId="13",ext="${ext}"> 好 <@all> <@BOT1>`, {}, 'BOT1'), '[表情：呲牙] 好 @全體成員 @你');
  assert.equal(botText('<faceType=2,faceId="5">'), '[表情]');
  const f = botFiles([
    { content_type: 'image/png', url: 'gchat.qpic.cn/a.png', filename: 'a.png', size: 100 },
    { content_type: 'voice', url: 'x.silk', voice_wav_url: 'https://v/x.wav', asr_refer_text: '晚安' },
    { content_type: 'video/mp4', url: 'https://v/m.mp4', filename: 'm.mp4', size: 10 },
    { content_type: 'file', url: 'https://f/n.pdf', filename: 'n.pdf', size: 10 },
    { content_type: 'file', url: 'https://f/x.exe', filename: 'x.exe', size: 10 },
    { content_type: 'image/jpeg', url: 'https://big', filename: 'big.jpg', size: 99 * 2 ** 20 },
  ]);
  assert.deepEqual(f.files.map((x) => [x.kind, x.url]), [['image', 'https://gchat.qpic.cn/a.png'], ['audio', 'https://v/x.wav'], ['video', 'https://v/m.mp4'], ['doc', 'https://f/n.pdf']]);
  assert.deepEqual(f.notes, ['[語音：晚安]', '[檔案：n.pdf]', '[檔案：x.exe（格式不收）]', '[big.jpg：太大，沒收]']);
});

test('FR-28：官方的回覆額度：60 分鐘內帶收到那則的 msg_id（msg_seq 1、2、3…），群 5 次、私訊 4 次用完或過了 60 分鐘就改發主動訊息', () => {
  let t = 0;
  const tk = replyTickets({ now: () => t });
  assert.deepEqual(tk.take('group:G', REPLY.group), {}, '沒收過就是主動訊息');
  tk.note('group:G', 'in1');
  assert.deepEqual(Array.from({ length: 6 }, () => tk.take('group:G', REPLY.group)), [1, 2, 3, 4, 5].map((n) => ({ msg_id: 'in1', msg_seq: n })).concat([{}]));
  tk.note('c2c:U', 'd1');
  assert.equal(Array.from({ length: 5 }, () => tk.take('c2c:U', REPLY.c2c)).filter((x) => x.msg_id).length, 4);
  tk.note('group:G', 'in2');
  t = 60 * 60_000;
  assert.deepEqual(tk.take('group:G', REPLY.group), {}, '過了 60 分鐘');
  assert.equal(INTENTS, 1 << 25);
});
