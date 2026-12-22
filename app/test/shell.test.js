
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { blockedCommand, readable, shellTools, writable } from '../dsh-bridge/lib/shell.js';
import { createDesktop } from '../dsh-bridge/lib/desktop.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const byName = (tools) => Object.fromEntries(tools.map((t) => [t.name, t]));

test('FR-28：她的指令先看字面擋：刪改搬工作資料夾以外、導向寫到外面、cd 出去、find 刪檔、git 到別處、格式化、關機、改系統設定、停程式、編碼過的、碰金鑰；一般的照跑', () => {
  for (const c of ['ls -la', 'echo hi > note.txt', 'rm -rf old', 'python -c "print(1+1)"', 'cat D:/wanwan/app/README.md', 'grep -n foo notes/*.md', 'find /d/wanwan -name "*.md"', 'cd notes && ls', 'mkdir -p out/a']) assert.equal(blockedCommand(c), '', c);
  const cases = {
    'rm -rf /d/wanwan': '刪、改、搬工作資料夾以外的檔', 'rm -rf ~': '刪、改、搬工作資料夾以外的檔', [String.raw`del C:\Windows\x`]: '刪、改、搬工作資料夾以外的檔', 'rm -rf /': '刪、改、搬工作資料夾以外的檔',
    'echo x > /d/wanwan/app/a.txt': '寫到工作資料夾以外（> 導向）', 'cd /d/wanwan && rm -rf *': '離開工作資料夾（cd 到別處再動檔）', 'cd .. && rm x': '離開工作資料夾（cd 到別處再動檔）',
    'find . -delete': '用 find 刪檔或對每個檔跑指令', 'git -C /d/wanwan/app reset --hard': 'git 到別的資料夾', 'shutdown /s': '關機、重開機', 'taskkill /im node.exe': '停掉程式（她自己、DSH、其他服務）',
    [String.raw`reg add HKCU\x`]: '改系統設定（登錄檔、服務、防火牆、使用者、排程、環境變數）', [`powershell -enc ${'A'.repeat(20)}`]: '編碼過的指令（看不到在做什麼）',
    'cat D:/wanwan/app/.env': '碰到金鑰、登入資料', 'cat ~/.dsh/.credentials.yaml': '碰到金鑰、登入資料',
  };
  for (const [c, why] of Object.entries(cases)) assert.equal(blockedCommand(c), why, c);
});

test('FR-28：她讀檔哪裡都能讀（金鑰、登入資料不行）；寫只能在工作資料夾裡（.. 和絕對路徑出不去）', () => {
  const root = tmp('work-'), other = tmp('other-');
  fs.writeFileSync(path.join(other, 'a.txt'), 'x');
  fs.writeFileSync(path.join(other, '.env'), 'KEY=1');
  assert.equal(readable(path.join(other, 'a.txt')), fs.realpathSync(path.join(other, 'a.txt')));
  assert.equal(readable(path.join(other, '.env')), '');
  assert.equal(readable(path.join(other, '沒有.txt')), '');
  assert.equal(writable('notes/b.md', root), path.join(fs.realpathSync(root), 'notes', 'b.md'));
  assert.equal(writable('../x.txt', root), '');
  assert.equal(writable(path.join(other, 'a.txt'), root), '');
  assert.equal(writable('.env', root), '', '工作資料夾裡也不寫金鑰那類檔');
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true });
});

test('FR-28：她的 bash：擋下來的不跑；照跑的在工作資料夾、只給白名單的環境變數（沒有金鑰）、輸出截到 1 萬字、太久照實說', async () => {
  const root = tmp('work-');
  process.env.TINGWAN_TEST_API_KEY = 'sk-secret';
  const calls = [];
  const run = (file, args, opts, cb) => { calls.push({ file, args, opts }); cb(null, 'x'.repeat(12_000), ''); };
  const { bash } = byName(shellTools({ root, run, bash: 'bash.exe' }));
  assert.deepEqual(await bash.execute({ command: 'rm -rf /d/wanwan' }), { ok: false, text: '沒跑：這條指令會刪、改、搬工作資料夾以外的檔（你只能寫、刪工作資料夾裡的東西）。' });
  assert.equal(calls.length, 0);
  const out = await bash.execute({ command: 'ls' });
  assert.equal(calls[0].file, 'bash.exe');
  assert.deepEqual(calls[0].args, ['-c', 'ls']);
  assert.equal(calls[0].opts.cwd, root);
  assert.equal(calls[0].opts.env.TINGWAN_TEST_API_KEY, undefined, '金鑰不給指令');
  assert.equal(calls[0].opts.env.HOME, root);
  assert.match(out.text, /…（太長了，後面 2000 字沒給）$/);
  delete process.env.TINGWAN_TEST_API_KEY;
  const slow = byName(shellTools({ root, run: (f, a, o, cb) => { const e = new Error('timeout'); e.killed = true; cb(e, '', ''); } })).bash;
  assert.match((await slow.execute({ command: 'sleep 999' })).text, /^跑太久（超過 2 分鐘）被停掉了。/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('FR-28：她的 read_file、write_file：讀文字檔（接著讀、資料夾列出來、不是文字檔不讀）；寫在工作資料夾裡（接在後面、太大不寫、外面不寫）', async () => {
  const root = tmp('work-');
  const { read_file: read, write_file: write } = byName(shellTools({ root }));
  const w = await write.execute({ path: 'notes/a.md', content: '第一行' });
  assert.equal(w.ok, true);
  await write.execute({ path: 'notes/a.md', content: '\n第二行', append: true });
  const file = path.join(root, 'notes', 'a.md');
  assert.equal(fs.readFileSync(file, 'utf8'), '第一行\n第二行');
  assert.match((await read.execute({ path: file })).text, /（第 0 到 7 字，共 7 字）\n第一行\n第二行$/);
  assert.match((await read.execute({ path: file, from: 4 })).text, /第二行$/);
  assert.match((await read.execute({ path: path.join(root, 'notes') })).text, /是資料夾，裡面有：\na\.md/);
  fs.writeFileSync(path.join(root, 'b.bin'), Buffer.from([1, 0, 2]));
  assert.equal((await read.execute({ path: path.join(root, 'b.bin') })).ok, false);
  assert.equal((await write.execute({ path: '../out.txt', content: 'x' })).ok, false);
  assert.equal((await write.execute({ path: 'big.txt', content: 'x'.repeat(1_000_001) })).text, '太大了（最多 1 MB）。');
  fs.rmSync(root, { recursive: true, force: true });
});


const fakeServer = (log) => () => {
  const p = new EventEmitter();
  p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough();
  p.kill = () => p.emit('exit', 0);
  let buf = '';
  p.stdin.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); log.push(m.method);
      const reply = (result) => p.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n`);
      if (m.method === 'initialize') reply({ protocolVersion: '2025-06-18' });
      else if (m.method === 'tools/list') reply({ tools: [{ name: 'desktop_screenshot', description: '截圖', inputSchema: { type: 'object', properties: {} } }] });
      else if (m.method === 'tools/call') reply({ content: [{ type: 'text', text: '螢幕 1920x1080' }, { type: 'image', data: Buffer.from('png').toString('base64'), mimeType: 'image/png' }] });
    }
  });
  return p;
};

test('FR-28：她的桌面：第一次叫 tools() 在背景開那支程式（那一輪還沒有，之後就有）；截圖縮成 jpg 接給她看、用完刪掉；程式斷了下次用再開', async () => {
  const log = [], shots = tmp('shots-');
  const view = async (png) => { const jpg = `${png}.view.jpg`; fs.writeFileSync(jpg, 'jpg'); return { file: jpg }; };
  let spawned = 0;
  const spawnFn = (...a) => { spawned++; return fakeServer(log)(...a); };
  const desk = createDesktop({ spawnFn, view, shots });
  assert.deepEqual(desk.tools(), [], '第一次還沒開好');
  await new Promise((r) => setTimeout(r, 50));
  const [shot] = desk.tools();
  assert.equal(shot.name, 'desktop_screenshot');
  assert.deepEqual(log, ['initialize', 'notifications/initialized', 'tools/list']);
  const out = await shot.execute({});
  assert.equal(out.ok, true);
  assert.equal(out.text, '螢幕 1920x1080');
  assert.deepEqual(out.pics.map((p) => p.type), ['text', 'image_url']);
  assert.equal(out.pics[1].image_url.url, `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}`);
  assert.deepEqual(fs.readdirSync(shots), [], '截圖看完就刪');
  desk.close();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await shot.execute({})).ok, true, '斷了再叫就重開');
  assert.equal(spawned, 2);
  desk.close();
  fs.rmSync(shots, { recursive: true, force: true });
});

test('FR-28：跑指令、讀寫檔、桌面、滑社群只接在私訊那段（她自己醒來也是這段）；群組、Among Us 遊戲和開會那幾份沒有（照字面檢查接線）', () => {
  const src = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8');
  assert.match(src, /tools: \(\) => \[\.\.\.tools, \.\.\.dmOnly, \.\.\.desk\.tools\(\), \.\.\.mc\.tools\(\), \.\.\.au\.tools\(\)\]/);
  assert.match(src, /tools: \(\) => \[\.\.\.tools, \.\.\.mc\.tools\(\), \.\.\.au\.tools\('遊戲'\)\]/, 'Among Us 遊戲那份沒有');
  assert.match(src, /tools: \(\) => au\.tools\('開會'\)/, '開會那份沒有');
  const shared = src.slice(src.indexOf('export function groupToolsFor'), src.indexOf('export function singFor'));
  assert.doesNotMatch(shared, /shellTools|createDesktop|desk\.tools/);
});
