import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createAuth, ensurePassword, isLocal, viewerNotice, loginLink, benchNotice } from '../scripts/view-auth.js';


async function serve(opts) {
  const guard = createAuth(opts);
  const server = http.createServer(async (req, res) => { if (await guard(req, res)) { res.writeHead(200); res.end('私訊內容'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const hit = (p, { method = 'GET', body, cookie, ip = '1.1.1.1', local = false } = {}) => new Promise((resolve, reject) => {
    const headers = { ...(local ? {} : { 'cf-connecting-ip': ip, host: 'x.trycloudflare.com' }), ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } : {}) };
    const r = http.request({ port, host: '127.0.0.1', path: p, method, headers }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: d, headers: res.headers })); });
    r.on('error', reject);
    r.end(body);
  });
  return { hit, close: () => server.close() };
}

test('FR-07：從外面連一定要密碼；沒登入看不到任何資料；本機直接開不用；沒有密碼檔就全部擋', async () => {
  const { hit, close } = await serve({ passwordOf: () => 'pw-正確' });
  for (const p of ['/', '/data.json', '/status.json', '/x']) assert.doesNotMatch((await hit(p)).body, /私訊內容/, p);
  assert.equal((await hit('/data.json')).status, 401);
  assert.match((await hit('/')).body, /type="password"/);
  assert.equal((await hit('/data.json', { local: true })).body, '私訊內容', '本機不用密碼');
  
  assert.equal((await hit('/data.json', { cookie: 'mv=abc' })).status, 401);
  
  const ok = await hit('/login', { method: 'POST', body: `password=${encodeURIComponent('pw-正確')}` });
  assert.equal(ok.status, 303);
  const set = ok.headers['set-cookie'][0];
  assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Strict/);
  const cookie = set.split(';')[0];
  assert.equal((await hit('/data.json', { cookie })).body, '私訊內容');
  assert.equal((await hit('/data.json', { cookie })).headers['x-robots-tag'], 'noindex, nofollow');
  close();
  const none = await serve({ passwordOf: () => null });
  assert.equal((await none.hit('/login', { method: 'POST', body: 'password=' })).status, 401, '沒有密碼檔不能用空密碼進');
  assert.equal((await none.hit('/data.json')).status, 401);
  none.close();
});

test('FR-07：連錯 5 次鎖 15 分鐘（鎖住時對的密碼也不行）；別的來源不受影響；換 IP 猜也有總上限；時間到解鎖', async () => {
  let t = 1_000_000;
  const { hit, close } = await serve({ passwordOf: () => 'secret', now: () => t });
  const bad = (ip) => hit('/login', { method: 'POST', body: 'password=wrong', ip });
  for (let i = 0; i < 5; i++) assert.equal((await bad('2.2.2.2')).status, 401);
  assert.equal((await bad('2.2.2.2')).status, 429);
  assert.equal((await hit('/login', { method: 'POST', body: 'password=secret', ip: '2.2.2.2' })).status, 429, '鎖住時對的也不行');
  assert.equal((await hit('/login', { method: 'POST', body: 'password=secret', ip: '3.3.3.3' })).status, 303, '別的來源可以');
  for (let i = 0; i < 25; i++) await bad(`9.9.9.${i}`);
  assert.equal((await hit('/login', { method: 'POST', body: 'password=secret', ip: '4.4.4.4' })).status, 429, '總上限');
  t += 15 * 60_000 + 1;
  assert.equal((await hit('/login', { method: 'POST', body: 'password=secret', ip: '2.2.2.2' })).status, 303, '時間到解鎖');
  close();
});

test('FR-07：密碼檔權限 0600、夠長、不會每次換；外面來的請求不算本機', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'view-')), 'pw');
  const a = ensurePassword(f);
  assert.ok(a.length >= 24);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600); 
  assert.equal(ensurePassword(f), a);
  assert.equal(isLocal({ headers: { host: '127.0.0.1:3011' } }), true);
  assert.equal(isLocal({ headers: { host: '127.0.0.1:3011', 'cf-connecting-ip': '1.1.1.1' } }), false);
  assert.equal(isLocal({ headers: { host: 'x.trycloudflare.com' } }), false);
});

test('FR-07：連結和密碼分開通知', () => {
  const [link, pass, ...more] = viewerNotice({ url: 'https://x.trycloudflare.com', password: 'abc' });
  assert.match(link, /https:\/\/x\.trycloudflare\.com/);
  assert.doesNotMatch(link, /abc/, '網址那則沒有密碼');
  assert.equal(pass, 'abc', '密碼那則只有密碼，複製不用再刪字');
  assert.equal(more.length, 0);
});


test('FR-07：驗證連結中的通行碼', async () => {
  let t = 1_000_000;
  const { hit, close } = await serve({ passwordOf: () => 'secret', now: () => t });
  
  const ok = await hit('/k/secret');
  assert.equal(ok.status, 200);
  assert.match(ok.body, /url=\/bench\//);
  assert.doesNotMatch(ok.body, /私訊內容/);
  const set = ok.headers['set-cookie'][0];
  assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Strict/);
  assert.equal((await hit('/bench/', { cookie: set.split(';')[0] })).body, '私訊內容', '登入後看得到');
  
  for (const p of ['/k/wrong', '/k/', '/k/secretx', '/k/secret/../x']) {
    const r = await hit(p, { ip: '5.5.5.5' });
    assert.equal(r.headers['set-cookie'], undefined, p);
    assert.doesNotMatch(r.body, /私訊內容/, p);
  }
  
  assert.equal((await hit('/k/nope', { ip: '5.5.5.5' })).status, 401);
  assert.equal((await hit('/k/secret', { ip: '5.5.5.5' })).status, 429);
  t += 15 * 60_000 + 1;
  assert.equal((await hit('/k/secret', { ip: '5.5.5.5' })).status, 200);
  close();
  
  const none = await serve({ passwordOf: () => null });
  assert.equal((await none.hit('/k/')).status, 401);
  none.close();
});

test('FR-07：私訊的連結是網址接 /k/密碼、用 <> 包起來（Discord 不抓預覽，它的機器人不會拿去登入），只有一則', async () => {
  assert.equal(loginLink('https://x.trycloudflare.com/', 'abc'), 'https://x.trycloudflare.com/k/abc');
  const msgs = benchNotice({ url: 'https://x.trycloudflare.com', password: 'abc' });
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /<https:\/\/x\.trycloudflare\.com\/k\/abc>/);
});
