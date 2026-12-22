

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeCtx } from '../workbench/server.js';
import { serviceItem, SERVICES, starting } from '../workbench/procs.js';
import gamesMod, { GAMES } from '../workbench/modules/games.js';
import modelsMod, { MODELS, switchEmbed } from '../workbench/modules/models.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-11-28T12:00:00+08:00');
const ctx = { ...makeCtx(), now: () => NOW };

const procs = (...rows) => async () => rows.map(([exe, cmd], i) => ({ pid: 100 + i, exe, cmd }));
const VOICE = ['python.exe', 'python voice/server.py'], COSY = ['wsl', 'wsl -d Ubuntu-CosyVoice -- python voice/cosyvoice_server.py'];
const RERANK = ['llama-server.exe', 'llama-server.exe -m bge-reranker-v2-m3.gguf'], DSH = ['DeepSeek Harness.exe', ''];
const song = (name, extra = {}) => ({ value: `D:/sing/models/${name}.pth`, label: name, kind: 'rvc', index: `D:/sing/models/${name.split('_')[0]}.index`, ...extra });
const py = (_file, _re, fallback) => fallback;
const cards = async (deps) => (await modelsMod.data(ctx, { gpu: async () => null, lm: async () => null, rr: async () => ({ data: [] }) /* 公開版省略內部註記 */, health: async () => null, sing: () => ({ models: [], her: undefined }), py, ...deps })).blocks[0].items;

test('FR-28：一個服務在工作台上的那一列（狀態、模型、遊戲三頁共用）：開著給「停掉」、沒開給「開起來」、只剩另一半也算開著、剛按了開先亮著不給按、不能在這裡關的只寫原因', () => {
  const list = [{ pid: 1, exe: 'node.exe', cmd: 'node src/her.js' }, { pid: 2, exe: 'wsl', cmd: COSY[1] }, { pid: 3, exe: 'DeepSeek Harness.exe', cmd: '' }];
  assert.deepEqual(serviceItem('her', list, NOW), { name: SERVICES.her.name, on: true, switch: true, button: { label: '停掉', action: 'stop-her', tone: 'danger' } });
  assert.deepEqual(serviceItem('qq', list, NOW), { name: SERVICES.qq.name, on: false, switch: true, button: { label: '開起來', action: 'start-qq' } });
  const half = serviceItem('voice', list, NOW);
  assert.equal(half.on, true, '語音視窗關了、WSL 那一半還在：算開著，才有「停掉」可以一起關');
  assert.equal(half.note, SERVICES.voice.alsoNote);
  assert.equal(half.button.action, 'stop-voice');
  const dsh = serviceItem('dsh', list, NOW);
  assert.equal(dsh.button, undefined, 'DSH 不能在這裡關');
  assert.equal(dsh.note, SERVICES.dsh.noStop);
  starting.set('mc', NOW - 3000);
  assert.deepEqual(serviceItem('mc', list, NOW), { name: SERVICES.mc.name, on: true, switch: true, note: '正在開，要幾秒才會出現…' });
  starting.delete('mc');
});

test('FR-28：「模型管理」頁：大腦、聲音、唱歌、記憶各一張卡，寫在雲端還是本機、每個模型做什麼、現在開著沒', async () => {
  const off = await cards({ procs: procs() });
  assert.deepEqual(off.map((p) => [p.name, p.kind]), [['大腦', '雲端'], ['聲音', '本機'], ['唱歌', '本機'], ['記憶', '本機']]);
  const [brain, voice, sing, memory] = off;
  assert.equal(brain.rows[0].name, 'deepseek-flash');
  assert.deepEqual(brain.link, { label: '用量和花費', page: 'usage' }, '花多少錢在別頁，卡片上給一顆跳過去的按鈕');
  assert.equal(brain.rows[1].state, '沒開', '小弟用的模型在 DSH 裡設定，這裡只看 DSH 開著沒');
  
  assert.equal(voice.state, '沒開');
  assert.deepEqual(voice.button, { label: '開起來', action: 'start-voice', m: 'status' });
  assert.equal(voice.switch, true);
  assert.deepEqual(voice.rows.map((r) => [r.tags[0], r.state]), [['說話', '沒開'], ['聽寫', '沒開'], ['切出有人講話的段', '沒開'], ['認是不是星夢', '沒開']]);
  assert.equal(sing.rows.length, 0);
  assert.match(sing.empty, /還沒有模型/);
  assert.deepEqual(memory.rows.map((r) => [r.name, r.state]), [['text-embedding-bge-m3', '沒開'], ['bge-reranker-v2-m3', '沒開']]);
  assert.match(memory.rows[0].note, /LM Studio 沒開/);
  assert.deepEqual(memory.rows[1].button, { label: '開起來', action: 'start-reranker', m: 'status' }, '重排模型那一列自己有開關');

  
  const on = await cards({ procs: procs(VOICE, COSY, RERANK, DSH), lm: async () => ({ data: [] }), health: async () => ({ tts: 'cosyvoice', speak: true, listen: false, voiceprint: false }) });
  assert.equal(on[0].rows[1].state, '開著');
  assert.equal(on[1].state, '開著');
  assert.equal(on[1].button.action, 'stop-voice');
  assert.deepEqual(on[1].rows.map((r) => r.state), ['好了', '還在載入', '還在載入', '還沒錄聲紋']);
  assert.match(on[1].rows[0].name, /^CosyVoice 3/);
  assert.deepEqual(on[3].rows.map((r) => r.state), ['開著', '開著']);
  assert.equal(on[3].rows[1].button.action, 'stop-reranker');
  
  const vox = await cards({ procs: procs(VOICE), health: async () => ({ tts: 'voxcpm', speak: true, listen: true, voiceprint: true }) });
  assert.equal(vox[1].rows[0].name, 'VoxCPM2 → samplevoice RVC');
  assert.equal(vox[1].rows[3].state, '聲紋錄好了');
  
  const half = await cards({ procs: procs(COSY) });
  assert.equal(half[1].note, SERVICES.voice.alsoNote);
  assert.equal(half[1].rows[0].state, '還在載入');
});

test('FR-28：「模型管理」頁的向量模型那一列有開關（v2.721）：沒開給「開起來」、開著給「停掉」，按的是這一頁的 embed；開＝lms server start（port 照 EMBED_URL），關＝lms server stop 再卸下向量模型；找不到 lms、lms 出錯照實寫', async () => {
  const off = (await cards({ procs: procs() }))[3].rows[0];
  assert.deepEqual([off.switch, off.on, off.button], [true, false, { label: '開起來', action: 'embed', args: { on: true } }]);
  const on = (await cards({ procs: procs(), lm: async () => ({ data: [] }) }))[3].rows[0];
  assert.deepEqual([on.on, on.button], [true, { label: '停掉', action: 'embed', args: { on: false }, tone: 'danger' }]);
  assert.ok(modelsMod.actions.some((a) => a.id === 'embed'), '按下去跑這一頁的 embed');
  const exe = process.execPath, calls = [];
  const run = async (file, args) => { calls.push([file, ...args]); if (args[0] === 'unload') throw new Error('Model Not Found'); return ''; };
  assert.equal((await switchEmbed(true, { exe, run })).ok, true);
  assert.equal((await switchEmbed(false, { exe, run })).ok, true, '向量模型沒載入、卸不下來也算關好了');
  assert.deepEqual(calls, [[exe, 'server', 'start', '--port', '1234'], [exe, 'server', 'stop'], [exe, 'unload', 'text-embedding-bge-m3']]);
  const missing = await switchEmbed(true, { exe: path.join(ROOT, 'no-such-lms.exe'), run });
  assert.equal(missing.ok, false);
  assert.match(missing.note, /找不到 LM Studio 的 lms 指令/);
  const failed = await switchEmbed(true, { exe, run: async () => { throw Object.assign(new Error('Command failed'), { stderr: '\x1b[31mError\x1b[0m\nLM Studio is not running\n' }); } });
  assert.deepEqual([failed.ok, failed.note], [false, 'LM Studio 的伺服器沒有開成：LM Studio is not running']);
});

test('FR-28：「模型管理」頁的唱歌那張卡：她現在用的排第一、標出來；太多只列前幾個，剩下的寫還有幾個；顯示卡讀得到才多一塊', async () => {
  const models = ['wanwan3_100e', 'wanwan4_500e', 'wanwan5_600e', 'wanwan6_50e', 'wanwan6_100e', 'wanwan6_150e', 'wanwan6_700e', 'wanwan6_750e'].map((n) => song(n));
  const d = await modelsMod.data(ctx, { procs: procs(), gpu: async () => ({ used: 2253, total: 12282 }), lm: async () => null, health: async () => null, sing: () => ({ models, her: models[6] }), py });
  const sing = d.blocks[0].items[2];
  assert.equal(sing.count, '8 個模型');
  assert.equal(sing.rows.length, MODELS.singRows + 1);
  assert.deepEqual([sing.rows[0].name, sing.rows[0].state], ['wanwan6_700e', '她現在用']);
  assert.deepEqual(sing.rows[0].tags, ['RVC', 'index：wanwan6.index']);
  assert.equal(sing.rows.filter((r) => r.state).length, 1, '只有她現在用的那個有標');
  assert.equal(sing.rows.at(-1).name, `還有 ${models.length - MODELS.singRows} 個`);
  assert.deepEqual(sing.link, { label: '到唱歌頁', page: 'sing' }, '要換模型到唱歌頁選');
  assert.equal(d.blocks[1].title, '顯示卡');
  assert.equal(d.blocks[1].items[0].value, '2.2／12.0 GB');
  
  const broken = await modelsMod.data(ctx, { procs: procs(), gpu: async () => null, lm: async () => null, health: async () => null, sing: () => { throw new Error('讀不到'); }, py });
  assert.equal(broken.blocks.length, 1);
  assert.equal(broken.blocks[0].items[2].rows.length, 0);
});

test('FR-28：「遊戲管理」頁：她會玩的遊戲一個一張卡（Minecraft、Among Us），每一半各自的狀態，卡上的開關按的是「狀態」頁的動作', async () => {
  assert.deepEqual(GAMES.map((g) => g.service), ['mc', 'au'], '之後多一個遊戲＝在 GAMES 加一筆');
  const page = async (list) => (await gamesMod.data(ctx, { procs: list })).blocks[0];
  const off = await page(procs());
  assert.equal(off.type, 'providers');
  assert.deepEqual(off.items.map((g) => [g.name, g.state, g.on]), [['Minecraft', '沒開', false], ['Among Us', '沒開', false]]);
  assert.deepEqual(off.items[0].button, { label: '開起來', action: 'start-mc', m: 'status' });
  assert.match(off.items[0].note, /^開起來會開：伺服器和她的身體/);
  assert.deepEqual(off.items[1].link, { label: '看數值', page: 'au' });
  assert.deepEqual(off.items[0].rows.map((r) => [r.name, r.state]), [['她的身體', '沒開'], ['Minecraft 伺服器', '沒開']]);
  
  const playing = (await page(procs(['node.exe', 'node src/mc.js'], ['java.exe', 'java -jar paper.jar nogui']))).items[0];
  assert.deepEqual([playing.state, playing.tone, playing.button.action], ['開著', 'ok', 'stop-mc']);
  assert.match(playing.note, /^停掉的話：她會離開遊戲/);
  assert.deepEqual(playing.rows.map((r) => r.state), ['開著', '開著']);
  
  const half = (await page(procs(['python.exe', 'python play_wanwan.py rules']))).items[1];
  assert.deepEqual([half.state, half.tone, half.on], ['只剩一半', 'warn', true]);
  assert.equal(half.note, SERVICES.au.alsoNote);
  assert.equal(half.button.action, 'stop-au');
  assert.deepEqual(half.rows.map((r) => r.state), ['沒開', '開著']);
});

test('FR-28：頁面檔：舊的幾種風格和選單拿掉了（v2.831 起 studio、構成也是，換成深淺兩套的新樣子）；模組分成汀晚／模型／遊戲／聊天／交易／系統六類，新的頁有放進去；頁面裡的程式語法沒壞', () => {
  const html = fs.readFileSync(path.join(ROOT, 'workbench', 'page.html'), 'utf8');
  
  
  
  
  assert.ok(!/data-style=/.test(html) && !html.includes("classList.add('studio')"), '舊的骨架和構成都拿掉了');
  for (const s of ['ant', 'enterprise', 'bento', 'claude', 'premium', 'liquid']) assert.ok(!html.includes(`data-style="${s}"`), `${s} 那段該拿掉了`);
  assert.ok(html.includes(':root[data-theme="light"]{') && html.includes("=== 'light' ? 'light' : 'dark'"), '深淺兩套顏色，沒選過是深色');
  assert.doesNotMatch(html, /localStorage\.getItem\('bench:look'\)|id="style"|rail-style/, '換風格的選單和按鈕拿掉了');
  assert.match(html, /draw\.chats = /, '聊天紀錄頁要有畫法');
  const cats = html.match(/const CATS = \[\r?\n([\s\S]*?)\r?\n\];/)[1].split(/\r?\n/).map((l) => ({ name: l.match(/name: '([^']+)'/)[1], mods: [...l.match(/mods: \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), soon: l.match(/soon: \['([^']+)'\]/)?.[1] }));
  assert.deepEqual(cats.map((c) => c.name), ['汀晚', '模型', '遊戲', '聊天', '交易', '系統']);
  assert.deepEqual(cats[1].mods, ['models', 'sing']);
  assert.deepEqual(cats[2].mods, ['games', 'au']);
  assert.deepEqual(cats[3].mods, ['chats', 'group', 'bridges'], '聊天底下第一頁是聊天紀錄（2026-12-09）');
  
  assert.deepEqual([cats[4].mods, cats[4].soon], [['bybit'], undefined], '交易底下是 Bybit 頁');
  assert.match(html, /draw\.providers = /, '「模型」「遊戲」頁那種一張一張的卡要有畫法');
  let n = 0;
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) { n += 1; assert.doesNotThrow(() => new vm.Script(m[1]), '頁面裡的程式有語法錯'); }
  assert.equal(n, 2);
});


test('FR-28：本機的向量、重排連不上時，最下面那條重點多一格紅的；連得上就不多一格', async () => {
  const { downChips } = await import('../workbench/modules/models.js');
  const strip = async (deps) => (await modelsMod.data(ctx, { gpu: async () => null, health: async () => null, sing: () => ({ models: [], her: undefined }), py, ...deps })).summary;
  const up = async () => ({ data: [] });
  assert.deepEqual(await strip({ procs: procs(RERANK), lm: up, rr: up }), [], '兩個都問得到：不放');
  assert.deepEqual(await strip({ procs: procs(RERANK), lm: async () => null, rr: up }), [{ label: '記憶向量', value: '沒開', tone: 'bad' }], 'LM Studio 的伺服器問不到');
  assert.deepEqual(await strip({ procs: procs(RERANK), lm: up, rr: async () => null }), [{ label: '記憶重排', value: '沒回應', tone: 'bad' }], '重排的程序在跑、卻問不到');
  assert.deepEqual(await strip({ procs: procs(), lm: up, rr: async () => null }), [{ label: '記憶重排', value: '沒開', tone: 'bad' }], '重排的程序沒在跑、也問不到');
  assert.deepEqual(await strip({ procs: procs(), lm: up, rr: up }), [], '程序認不出來（換了檔名、程序清單這次沒抓到），可是問得到：不亮');
  assert.deepEqual(await strip({ procs: procs(), lm: async () => { throw new Error('問不成'); }, rr: async () => { throw new Error('問不成'); } }), [{ label: '記憶向量', value: '沒開', tone: 'bad' }, { label: '記憶重排', value: '沒開', tone: 'bad' }], '兩個都連不上：兩格都放，向量在前');
  assert.deepEqual(downChips({ lmOn: true, rerankOn: true, rrOn: true }), []);
  
  const row = async (rr) => (await cards({ procs: procs(RERANK), lm: up, rr }))[3].rows[1];
  assert.deepEqual([(await row(async () => null)).state, (await row(async () => null)).tone, (await row(up)).state], ['沒回應', 'warn', '開著']);
  
  const html = fs.readFileSync(path.join(ROOT, 'workbench', 'page.html'), 'utf8');
  assert.match(html, /\.bad \{ color:var\(--bad\); \}/);
  assert.match(html, /mods\.flatMap\(\(m\) => state\[m\.id\]\?\.summary \?\? \[\]\)/);
});

test('FR-28：合成退出時聲音卡和說話列都報失敗，聽寫仍可用，保留停止按鈕', async () => {
  const deps = { procs: procs(VOICE), gemini: () => null, claude: () => null };
  const health = async () => ({ tts: 'cosyvoice', listen: true, speak: false, speakError: '合成的顯存快取不足' });
  const [, v] = await cards({ ...deps, health });
  assert.deepEqual([v.state, v.tone, v.on, v.button.action], ['合成失敗', 'bad', true, 'stop-voice']);
  assert.deepEqual([v.rows[0].state, v.rows[0].tone], ['合成失敗', 'bad']);
  assert.match(v.note, /顯存快取不足/);
  assert.equal(v.rows[1].state, '好了');
  const [, loading] = await cards({ ...deps, health: async () => ({ ...await health(), speakError: '' }) });
  assert.equal(loading.rows[0].state, '還在載入');
});
