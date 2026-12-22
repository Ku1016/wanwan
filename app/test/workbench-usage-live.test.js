
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTail } from '../workbench/server.js';
import usageMod, { BALANCE, checkBalance, readNew, FX, fxOf, fxRead, fxRefresh, GEMINI_BALANCE, saveGeminiBalance } from '../workbench/modules/usage.js';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const t = (iso) => Date.parse(iso);
const line = (o) => `${JSON.stringify(o)}\n`;
const ask = (at, input) => ({ type: 'assistant/message', time: at, data: { usage: { inputTokens: input, cacheReadTokens: 0, outputTokens: 0 } } });
const cards = (d) => Object.fromEntries(d.blocks[0].items.map((x) => [x.label, x]));

test('FR-28：讀事件檔最後幾行從檔尾往回讀，結果跟整個讀進來再切一樣（有中文、有壞掉的行、最後一行沒換行、比一塊還長的檔）', () => {
  const dir = tmp('tail-');
  const file = path.join(dir, 'e.jsonl');
  const whole = (n) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-n).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  
  const rows = Array.from({ length: 600 }, (_, i) => ({ i, text: `第${i}句`.padEnd(700, '汀晚') }));
  fs.writeFileSync(file, rows.map(line).join('') + '{壞掉的行\n' + JSON.stringify({ i: 'last' }));
  for (const n of [1, 2, 3, 60, 199, 200, 201, 599, 600, 601, 5000, Infinity]) assert.deepEqual(readTail(file, n), whole(n), `最後 ${n} 行`);
  assert.deepEqual(readTail(path.join(dir, '沒有.jsonl'), 5), [], '沒有這個檔回空的');
  fs.writeFileSync(file, '');
  assert.deepEqual(readTail(file, 5), [], '空檔回空的');
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：用量頁只讀事件檔新加的那段：加了就算進去；最後一行還沒換行先算、之後不重算；檔被重寫就從頭算', async () => {
  const dir = tmp('usage-inc-');
  const ev = path.join(dir, 'mind-events.jsonl');
  const now = t('2026-11-28T08:00:00Z'); 
  const ctx = { bridgeDir: dir, now: () => now };
  const opts = { dshUsageFile: path.join(dir, '沒有.json'), live: false };
  const brain = async () => cards(await usageMod.data(ctx, opts))['新腦今天花費'];
  fs.writeFileSync(ev, line(ask(now - 60_000, 1_000_000)));
  assert.match((await brain()).note, /問了 1 次模型/);
  fs.appendFileSync(ev, line(ask(now - 30_000, 1_000_000)) + JSON.stringify(ask(now - 10_000, 1_000_000))); 
  const b2 = await brain();
  assert.match(b2.note, /問了 3 次模型/, '還沒換行但已經是完整的那筆先算進來');
  assert.equal(b2.value, '¥3.00 人民幣');
  fs.appendFileSync(ev, '\n');
  assert.match((await brain()).note, /問了 3 次模型/, '換行之後不會再算一次');
  assert.deepEqual(readNew(ev).rows, [], '沒有新加的就什麼都不讀');
  fs.writeFileSync(ev, line({ ...ask(now - 5_000, 500_000), sid: 'rewritten' })); 
  const b3 = await brain();
  assert.match(b3.note, /問了 1 次模型/);
  assert.equal(b3.value, '¥0.50 人民幣');
  fs.rmSync(ev);
  assert.match((await brain()).note, /問了 0 次模型/, '檔不見了就是沒有');
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：今天官方扣了多少用記到比較晚的那本帳：DSH 的帳停在凌晨就用她的程式（工作台）記的餘額，DSH 比較新才用 DSH 的', async () => {
  const dir = tmp('usage-fresh-');
  const now = t('2026-11-28T15:10:00Z'); 
  const rows = [
    { at: t('2026-11-27T15:54:00Z'), total: 46.0 }, 
    { at: t('2026-11-27T17:00:00Z'), total: 45.0 }, 
    { at: t('2026-11-28T15:07:00Z'), total: 37.5 }, 
  ];
  fs.writeFileSync(path.join(dir, 'balance.jsonl'), rows.map((r) => line({ ...r, granted: 0, topped: r.total, currency: 'CNY' })).join(''));
  const dshFile = path.join(dir, 'dshw.json');
  const dsh = (lastAt) => fs.writeFileSync(dshFile, JSON.stringify({ accounting: { active: 'a', books: { a: { days: { '2026-11-28': { day: '2026-11-28', lastAt, debitUnits: 105390000 } } } } } }));
  const ctx = { bridgeDir: dir, now: () => now };
  dsh(t('2026-11-27T17:26:00Z')); 
  const a = await usageMod.data(ctx, { dshUsageFile: dshFile, live: false });
  
  
  assert.deepEqual(a.summary, [{ label: '今天花費', value: '¥8.50 人民幣' }, { label: 'DeepSeek 餘額', value: '¥37.50 人民幣（約 NT$185）' }], '最上面那格不再是停在 01:26 的 ¥1.05');
  assert.equal(cards(a)['DeepSeek 帳戶減少額'].note, '昨天 23:54 到 23:07 餘額相減；整個帳號的（含群組），不只新腦');
  assert.equal(a.blocks[1].rows[0].at(-1), '¥8.50', '每天那張表今天那格也一樣');
  dsh(t('2026-11-28T15:09:00Z')); 
  const b = await usageMod.data(ctx, { dshUsageFile: dshFile, live: false });
  assert.deepEqual(b.summary, [{ label: '今天花費', value: '¥1.05 人民幣' }, { label: 'DeepSeek 餘額', value: '¥37.50 人民幣（約 NT$185）' }]); 
  assert.match(cards(b)['DeepSeek 帳戶減少額'].note, /^DSH 記的帳，今天 0 點到 23:09/);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：工作台每 15 秒更新餘額', async () => {
  const dir = tmp('usage-check-');
  const file = path.join(dir, 'balance.jsonl');
  let total = '40.00', asked = 0, clock = t('2026-11-28T15:00:00Z');
  const balanceOpts = { cfg: { url: 'https://api.deepseek.com', key: 'k' }, now: () => clock, fetchFn: async () => { asked += 1; return { ok: true, json: async () => ({ balance_infos: [{ currency: 'CNY', total_balance: total, granted_balance: '0', topped_up_balance: total }] }) }; } };
  const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  await checkBalance(file, null, balanceOpts, clock);
  assert.deepEqual(lines().map((r) => r.total), [40], '第一次一定寫');
  clock += BALANCE.everyMs / 2; 
  assert.equal(checkBalance(file, lines().at(-1), balanceOpts, clock), undefined, '間隔內不再查');
  clock += 40_000;
  await checkBalance(file, lines().at(-1), balanceOpts, clock);
  assert.equal(asked, 2);
  assert.equal(lines().length, 1, '查到一樣的不寫檔');
  total = '39.80';
  clock += BALANCE.everyMs;
  await checkBalance(file, lines().at(-1), balanceOpts, clock);
  assert.deepEqual(lines().map((r) => r.total), [40, 39.8], '變了才寫');
  clock += BALANCE.keepMs;
  await checkBalance(file, lines().at(-1), balanceOpts, clock);
  assert.equal(lines().length, 3, '一樣但隔了 15 分鐘，寫一筆');
  
  const ctx = { bridgeDir: dir, now: () => clock };
  total = '39.50';
  clock += BALANCE.everyMs;
  await usageMod.data(ctx, { dshUsageFile: path.join(dir, '沒有.json'), live: true, balanceOpts });
  await new Promise((r) => setImmediate(r));
  const d = await usageMod.data(ctx, { dshUsageFile: path.join(dir, '沒有.json'), live: true, balanceOpts });
  assert.equal(cards(d)['DeepSeek 官方餘額'].value, '¥39.50 人民幣');
  assert.match(cards(d)['DeepSeek 官方餘額'].note, /工作台開著時每 15 秒查一次/);
  const bad = { ...balanceOpts, fetchFn: async () => ({ ok: false, status: 401, text: async () => 'bad key' }) };
  clock += BALANCE.everyMs;
  await checkBalance(file, lines().at(-1), bad, clock);
  const e = await usageMod.data(ctx, { dshUsageFile: path.join(dir, '沒有.json'), live: false });
  assert.match(cards(e)['DeepSeek 官方餘額'].note, /剛剛沒查成：DeepSeek 回 401：bad key/);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：新腦算的佔官方扣的幾成，剩下的寫出來是這裡沒記到詞元的', async () => {
  const dir = tmp('usage-share-');
  const now = t('2026-11-28T08:00:00Z');
  fs.writeFileSync(path.join(dir, 'mind-events.jsonl'), line(ask(now - 60_000, 2_000_000)));
  fs.writeFileSync(path.join(dir, 'balance.jsonl'), [{ at: now - 3600_000, total: 50 }, { at: now - 60_000, total: 42 }].map((r) => line({ ...r, granted: 0, topped: r.total, currency: 'CNY' })).join(''));
  const d = await usageMod.data({ bridgeDir: dir, now: () => now }, { dshUsageFile: path.join(dir, '沒有.json'), live: false });
  assert.match(cards(d)['新腦今天花費'].note, /是帳戶減少額的 25%，比帳戶少 ¥6\.00/);
  fs.rmSync(dir, { recursive: true });
});


test('FR-28：台幣匯率一天讀一次——讀到合理的才存 fx.json、一天內不再讀、讀不成一小時後再試（這中間用上一次的）、從來沒讀到過用程式裡寫的；狀態列照存的匯率換；測試的暫存資料夾不連網；頁面標出處', async () => {
  const dir = tmp('usage-fx-');
  const now = t('2026-12-06T07:00:00Z'); 
  let asked = 0, reply = { result: 'success', time_last_update_unix: 1796515351, rates: { USD: 1, TWD: 32, CNY: 6.4 } };
  const fetchFn = async (url) => { asked += 1; assert.equal(url, FX.url); return { ok: true, json: async () => reply }; };
  assert.deepEqual(fxRead(dir), { ...FX.fallback, fallback: true }, '從來沒讀到過：用程式裡寫的');
  assert.deepEqual([FX.fallback.usd, FX.fallback.cny, FX.everyMs, FX.retryMs], [33.01, 4.94, 24 * 3600_000, 3600_000]);
  await fxRefresh(dir, { fetchFn, now });
  assert.deepEqual(fxRead(dir), { usd: 32, cny: 5, at: 1796515351000, got: now }, '1 美元 32 台幣、1 人民幣 = 32 ÷ 6.4 = 5 台幣');
  assert.equal(fxRefresh(dir, { fetchFn, now: now + FX.everyMs - 1 }), undefined, '一天內不再讀（官方一天也只更新一次）');
  reply = { result: 'success', rates: { TWD: 0.5, CNY: 6.4 } };
  await fxRefresh(dir, { fetchFn, now: now + FX.everyMs });
  assert.equal(fxRead(dir).usd, 32, '數字不合理的不存，照用上一次的');
  assert.equal(fxRefresh(dir, { fetchFn, now: now + FX.everyMs + FX.retryMs - 1 }), undefined, '沒讀成：一小時內不再試');
  reply = { result: 'error', 'error-type': 'unknown-code' };
  await fxRefresh(dir, { fetchFn: async () => ({ ok: false, status: 429 }), now: now + FX.everyMs + FX.retryMs });
  assert.equal(asked, 2);
  assert.equal(fxOf({ result: 'error' }), null);
  assert.equal(fxOf({ result: 'success', rates: { TWD: 31.5 } }), null, '少了人民幣：不收');
  
  fs.writeFileSync(path.join(dir, 'balance.jsonl'), line({ at: now - 60_000, total: 40, granted: 0, topped: 40, currency: 'CNY' }));
  fs.writeFileSync(path.join(dir, 'group-events.jsonl'), line({ type: 'assistant/message', time: now - 30_000, data: { usage: { inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, model: 'gemini-3.6-flash' } } }));
  const never = async () => { throw new Error('測試的暫存資料夾不該連網'); };
  const d = await usageMod.data({ bridgeDir: dir, now: () => now }, { dshUsageFile: path.join(dir, '沒有.json'), live: true, balanceOpts: { fetchFn: never, cfg: { url: 'https://api.deepseek.com', key: 'k' } }, fxOpts: { fetchFn: never } });
  assert.deepEqual(d.summary.slice(1), [{ label: 'DeepSeek 餘額', value: '¥40.00 人民幣（約 NT$200）' }, { label: 'Gemini 今天花費', value: 'NT$24.00 台幣' }], '40 人民幣 × 5、0.75 美元 × 32');
  assert.match(cards(d)['DeepSeek 官方餘額'].note, /約 NT\$200，照 12-06 的匯率（1 美元 = 32\.00、1 人民幣 = 5\.00 台幣）；剛剛沒讀成：匯率那邊回 429/);
  assert.match(d.blocks.at(-1).html, /<a href="https:\/\/www\.exchangerate-api\.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API<\/a>/, '免金鑰那個端點的條件：用到匯率的頁面標出處');
  fs.rmSync(dir, { recursive: true });
});


test('FR-28：Gemini 花費照那本帳算（她說話、邊聽邊學、心情、離線重跑都在）——帳開始以前照事件檔、以後照帳，同一次不算兩遍；填一次 AI Studio 上的預付餘額，之後照帳往下扣，最上面那條多「Gemini 餘額」；填的不對不存', async () => {
  const dir = tmp('usage-gledger-');
  const now = t('2026-12-06T07:00:00Z'); 
  const ctx = { bridgeDir: dir, now: () => now };
  const opts = { dshUsageFile: path.join(dir, '沒有.json'), live: false };
  const gem = (time, inputTokens) => line({ type: 'assistant/message', time, data: { usage: { inputTokens, outputTokens: 0, cacheReadTokens: 0, model: 'gemini-3.6-flash' } } });
  const led = (at, ins) => line({ at, model: 'gemini-3.6-flash', in: ins, cached: 0, out: 0 });
  
  fs.writeFileSync(path.join(dir, 'group-events.jsonl'), gem(now - 3 * 3600_000, 1e6) + gem(now - 3600_000, 1e6));
  
  fs.writeFileSync(path.join(dir, 'gemini-usage.jsonl'), led(now - 2 * 3600_000, 2e5) + led(now - 3600_000, 1e6) + led(now - 1800_000, 2e6));
  let d = await usageMod.data(ctx, opts);
  
  assert.deepEqual(d.summary.find((x) => x.label === 'Gemini 今天花費'), { label: 'Gemini 今天花費', value: 'NT$103.98 台幣' }, '事件檔 12:00 那次＋帳裡三次＝420 萬詞元 × $0.75 × 33.01；14:00 那次不算兩遍');
  assert.match(cards(d)['Gemini 今天花費'].note, /^\$3\.15 美元，照 12-06 的匯率.*今天問了 gemini-3\.6-flash 4 次.*邊聽邊學、心情、送出前的檢查和離線重跑都算（13:00 起記的帳）/);
  
  assert.deepEqual([cards(d)['Gemini 預付餘額'].value, d.summary.find((s) => s.label === 'Gemini 餘額')?.value], ['還沒填', '還沒填（用量頁總覽填一次）'], '沒填過：卡片寫還沒填、最上面那條也寫還沒填');
  
  for (const bad of ['', 'abc', '-5', '2000000']) assert.equal(saveGeminiBalance(ctx, { twd: bad }).ok, false, `「${bad}」不存`);
  assert.equal(fs.existsSync(path.join(dir, GEMINI_BALANCE.file)), false);
  
  const r = saveGeminiBalance({ bridgeDir: dir, now: () => now - 1_700_000 }, { twd: 'NT$1,000' });
  assert.deepEqual(r, { ok: true, note: '記下了：NT$1000.00，從現在起照記到的 Gemini 花費往下扣。' });
  fs.appendFileSync(path.join(dir, 'gemini-usage.jsonl'), led(now - 600_000, 4e6));
  d = await usageMod.data(ctx, opts);
  assert.deepEqual(d.summary.at(-1), { label: 'Gemini 餘額', value: '約 NT$901' }, '填的之前花的不扣，之後的扣掉');
  assert.match(cards(d)['Gemini 預付餘額'].note, /^你 今天 14:31 填的 NT\$1000\.00，扣掉之後問 Gemini 1 次約 NT\$99\.03（\$3\.00 美元，照 12-06 的匯率.*Google 沒有給查預付餘額的介面，這是估的/);
  
  fs.writeFileSync(path.join(dir, GEMINI_BALANCE.file), JSON.stringify({ twd: 50, at: now - 700_000 }));
  assert.equal((await usageMod.data(ctx, opts)).summary.at(-1).value, '可能用完了');
  
  const form = d.blocks.find((b) => b.type === 'form');
  assert.deepEqual([form.tab, form.action, form.fields.map((f) => [f.key, f.type])], ['總覽', 'gemini-balance', [['twd', 'text']]]);
  assert.ok(usageMod.actions.some((a) => a.id === 'gemini-balance'), '按鈕接上 saveGeminiBalance');
  assert.match(d.blocks.at(-1).html, /<a href="https:\/\/aistudio\.google\.com\/billing" target="_blank" rel="noopener noreferrer">AI Studio 帳單頁<\/a>/);
  fs.rmSync(dir, { recursive: true });
});
