
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeCtx, startBench } from '../workbench/server.js';

test('FR-28：工作台即時推送：連上 /api/live 先收到每一塊，資料一變不用重整就推過來，沒變的那幾輪不推', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-live-'));
  const val = path.join(dir, 'v.txt');
  fs.writeFileSync(val, '一');
  fs.writeFileSync(path.join(dir, 'm.js'), `import fs from 'node:fs'; export default { id: 'm', title: '測', data: async () => ({ blocks: [{ type: 'text', text: fs.readFileSync(${JSON.stringify(val)}, 'utf8') }] }) };`);
  const server = await startBench({ port: 0, modulesDir: dir, ctx: makeCtx({ bridgeDir: dir, logFile: path.join(dir, 'log.jsonl') }), passwordFile: path.join(dir, 'pw'), liveMs: 30 });
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/live`, { signal: ac.signal });
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  
  const next = async () => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) {
        const ev = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = ev.split('\n').find((l) => l.startsWith('data: '));
        if (ev.includes('event: data') && line) return JSON.parse(line.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('連線斷了');
      buf += value;
    }
  };
  const first = await next();
  assert.equal(first.m, 'm');
  assert.equal(first.d.blocks[0].text, '一', '一連上就先給現在的');
  fs.writeFileSync(val, '二');
  assert.equal((await next()).d.blocks[0].text, '二', '資料變了就推');
  await new Promise((res) => setTimeout(res, 150)); 
  fs.writeFileSync(val, '三');
  assert.equal((await next()).d.blocks[0].text, '三', '沒變的那幾輪沒推東西，下一則直接是新的');
  ac.abort();
  server.closeAllConnections();
  await new Promise((res) => server.close(res));
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：工作台即時推送的連線最多開 liveMaxMs 就由伺服器結束（頁面會自己重連；轉發時手機那頭已經斷掉的連線也會被清掉）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-live-'));
  fs.writeFileSync(path.join(dir, 'm.js'), "export default { id: 'm', title: '測', data: async () => ({ blocks: [] }) };");
  const server = await startBench({ port: 0, modulesDir: dir, ctx: makeCtx({ bridgeDir: dir, logFile: path.join(dir, 'log.jsonl') }), passwordFile: path.join(dir, 'pw'), liveMs: 20, liveMaxMs: 120 });
  const t0 = Date.now();
  const text = await (await fetch(`http://127.0.0.1:${server.address().port}/api/live`)).text(); 
  assert.ok(Date.now() - t0 < 3000, '時間到就結束，不會一直掛著');
  assert.match(text, /^retry: 2000/, '告訴頁面斷了多久後重連');
  assert.match(text, /event: data/);
  server.closeAllConnections();
  await new Promise((res) => server.close(res));
  fs.rmSync(dir, { recursive: true });
});
