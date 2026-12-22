

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { SWITCHES } from '../dsh-bridge/lib/settings.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const html = read('workbench', 'page.html'), memory = read('scripts', 'memory-view.html');
const css = (s) => [...s.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');

test('FR-28：每個模組都有頁面可以放：現在的模組都列在 12 頁裡、沒有重複；沒列到的（之後新加的檔）自己成一頁', async () => {
  const pages = [...html.match(/const PAGES = \[\n([\s\S]*?)\n\];/)[1].matchAll(/id: '(\w+)', name: '([^']+)'.*?mods: \[([^\]]*)\]/g)].map((m) => ({ id: m[1], name: m[2], mods: [...m[3].matchAll(/'([^']+)'/g)].map((x) => x[1]) }));
  assert.equal(pages.length, 12);
  const listed = pages.flatMap((p) => p.mods);
  assert.equal(new Set(listed).size, listed.length, '一個模組只放一頁');
  const { loadModules } = await import('../workbench/server.js');
  for (const m of await loadModules()) assert.ok(listed.includes(m.id), `${m.id} 沒有頁面`);
  assert.match(html, /for \(const m of mods\) if \(!pages\.some\(\(p\) => p\.mods\.includes\(m\.id\)\)\)/, '沒列到的模組自己成一頁');
  
  const said = [...`${read('dsh-bridge', 'lib', 'recall.js')}${read('dsh-bridge', 'lib', 'related.js')}${read('src', 'qq.js')}`.matchAll(/工作台「([^」]+)」頁/g)].map((m) => m[1]);
  assert.ok(said.length >= 3);
  for (const n of [...new Set(said), 'Bybit', '群組', '用量和花費']) assert.ok(pages.some((p) => p.name === n), `她說的「${n}」頁要找得到`);
});

test('FR-28：長名字拆成短名字和說明：括號、冒號、句號前面是名字；只是場合的開頭（QQ 群、真帳戶…）不拆；103 顆開關每一顆都拆得出名字、說明一個字都沒少', () => {
  const src = html.slice(html.indexOf('function splitName('), html.indexOf('// 一段字裡的網址變成可以點的'));
  const split = vm.runInNewContext(`${src}\nsplitName`);
  const eq = (a, b) => assert.deepEqual([...split(a)], b, a);
  eq('汀晚（她自己的程式）', ['汀晚', '她自己的程式']);
  eq('上網查（web_search）：看不懂的詞，她自己搜', ['上網查', 'web_search。看不懂的詞，她自己搜']);
  eq('用汀晚現在的架構（開著＝照舊）。關掉就改用 MaiBot 式：想的那層只帶人設', ['用汀晚現在的架構', '開著＝照舊。關掉就改用 MaiBot 式：想的那層只帶人設']);
  eq('外面（裡面（再裡面）還有）後面', ['外面', '裡面（再裡面）還有。後面']);
  eq('真帳戶：她能下單', ['真帳戶：她能下單', '']);
  eq('QQ 橋接', ['QQ 橋接', '']);
  const bare = (s) => s.replace(/[（）：。，\s]/g, '');
  const labels = Object.values(SWITCHES).map((s) => s.label);
  assert.ok(labels.length > 100);
  for (const l of labels) { const [name, more] = split(l); assert.ok(name.length >= 2, l.slice(0, 40)); assert.equal(bare(name + more), bare(l), `少了字：${l.slice(0, 40)}`); }
});

test('FR-28：持續動畫僅使用位移與透明度', () => {
  for (const [name, page] of [['工作台', html], ['記憶庫', memory]]) {
    const s = css(page), frames = new Map([...s.matchAll(/@keyframes ([\w-]+)\{((?:[^{}]*\{[^{}]*\})*)\}/g)].map((m) => [m[1], m[2]]));
    for (const m of s.matchAll(/animation:([^;}]*\binfinite\b[^;}]*)/g)) {
      const k = [...frames.keys()].find((x) => m[1].split(/\s+/).includes(x));
      assert.ok(k, `${name}：找不到 ${m[1]} 的影格`);
      for (const p of frames.get(k).matchAll(/([\w-]+):/g)) assert.ok(['transform', 'opacity', 'scale', 'rotate', 'translate'].includes(p[1]), `${name}：${k} 一直在動 ${p[1]}`);
    }
    assert.doesNotMatch(page, /prefers-reduced-motion/, `${name}不看減少動態`);
    assert.doesNotMatch(s, /backdrop-filter/, `${name}不用毛玻璃`);
    assert.doesNotMatch(page, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, `${name}不用表情符號當圖示`);
  }
});

test('FR-28：從 Lucian UX/UI Prompt 移植的每個元件都留著它的授權那一行（MIT 要的）', () => {
  const ids = ['007', '008', '015', '018', '031', '039', '046', '047', '076', '096', '098', '178', '219', '228', '238', '250', '256', '299', '328', '400', '416', '417', '424', '426', '433', '435', '436', '438', '439', '440', '449', '453', '454', '459', '471'];
  for (const id of ids) assert.ok(html.includes(`Lucian UX/UI Prompt #${id} · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#${id}`), `#${id} 的授權行`);
  for (const id of ['151', '399', '446']) assert.ok(html.includes(`Lucian UX/UI Prompt #${id} · MIT License (c) 2026 Seokwoooo`), `心情頁 #${id} 的授權行`);
  for (const id of ['039', '206', '273', '381', '416']) assert.ok(memory.includes(`Lucian UX/UI Prompt #${id} · MIT License (c) 2026 Seokwoooo`), `記憶庫 #${id} 的授權行`);
});

test('FR-28：不用瀏覽器自己的確認框；表單打到一半、正在選字時只擋那一塊、別的照樣更新；第一次就拿不到資料會寫出來、可以再試', () => {
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  assert.doesNotMatch(js, /(?<![.\w])(?:confirm|alert|prompt)\(/, '要問的都走自己的確認框');
  assert.ok(js.includes("if (stale && !el?.querySelector('form[data-dirty]') && !(composing && el?.contains(document.activeElement))) {"), '只有打到一半、正在選字的那一塊不換');
  assert.match(js, /addEventListener\('compositionend', find\)/, '搜尋框選完字才找：選字中重畫的話，注音會斷掉');
  assert.match(js, /工作台沒回應。', btnOf\('btn', '再試一次'/);
  assert.ok(html.includes('<link rel="icon" href="assets/avatar.webp">'), '分頁圖示（以前每次開都 404）');
});

test('FR-28：App 的視窗按鈕和底色跟著頁面切的深淺（頁面改 theme-color），不看 Windows 的', () => {
  const main = read('desktop', 'main.js');
  assert.match(main, /on\('did-change-theme-color'/);
  assert.doesNotMatch(main, /nativeTheme/);
  assert.match(html, /querySelector\('meta\[name=theme-color\]'\)\.content = v === 'light'/);
  assert.equal(Number(main.match(/const BAR = (\d+)/)[1]), Number(html.match(/--top:(\d+)px/)[1]), '上面那條兩邊一樣高，按鈕才對得齊');
  
  assert.match(html, /tingwan:\/\/memory\/\?app=1&theme=/);
  assert.match(memory, /e\.data\?\.bench === 'theme'/);
  
  assert.match(html, /postMessage\(\{ bench: 'memory', on \}/); assert.match(memory, /bench === 'memory'\) \{ awake = Boolean/); assert.match(memory, /e\.source !== parent/, '只聽外面那層工作台的');
});


test('FR-28：心情曲線畫的是那陣子的平均：一下 0 一下 1 變成穩穩的一半；久沒有新的回到「平常」；估計的、沒填刻度的不算；精神以「一般」當中間', () => {
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n'), a = js.indexOf('const MOOD = {'), b = js.indexOf('const moodWord'), H = 3600_000;
  const { line, n } = vm.runInNewContext(`${js.slice(a, b)}\n({ line: moodLine, n: MOOD.n })`, { Float64Array, Number, Math });
  const r = (h, p, more = {}) => ({ at: h * H, p, e: 1, src: 'self', ...more }), at = (v, h) => v[Math.round(((h - 76) / 24) * n)], go = (rows, key, base) => line(rows, 76 * H, 100 * H, key, base);
  const flip = go(Array.from({ length: 400 }, (_, i) => r(80 + i / 40, i % 2)));
  for (const h of [82, 85, 88]) assert.ok(Math.abs(at(flip, h) - 0.5) < 0.03, `${h}：${at(flip, h)}`);
  const one = go([r(88, 1), r(88.01, 1), r(88.02, 1), r(88.03, 1)]);
  assert.ok(at(one, 88) > 0.85); assert.equal(at(one, 92), 0, '兩小時以後回到平常'); assert.ok(at(one, 89) > 0.2 && at(one, 89) < at(one, 88), '慢慢回去，不是斷崖'); assert.ok(one.seen[Math.round(((88 - 76) / 24) * n)] > 3 && one.seen[0] === 0, '附近有多少紀錄');
  assert.equal(Math.max(...go([r(88, 2, { src: 'side' }), r(88, null), { at: 88 * H, src: 'self' }])), 0); assert.equal(Math.max(...go([])), 0);
  assert.ok(at(go([r(88, 0, { e: 2 }), r(88.1, 0, { e: 2 }), r(88.2, 0, { e: 2 })], 'e', 1), 88) > 0.7); assert.equal(Math.abs(at(go([r(88, 0)], 'e', 1), 88)), 0, '精神填 1 是一般');
});


test('FR-28：同一頁裡拆短之後同名的兩塊各佔一個位子（Among Us 的「真人會不會按」以前每更新一次就多留一塊舊的）；觸發器規則的關鍵字條件看得到', () => {
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  
  const mk = (name) => ({ name, dataset: {}, classList: { toggle() {} }, querySelector: () => null, querySelectorAll: () => [], contains: () => false, remove() { box.children.splice(box.children.indexOf(this), 1); }, get nextSibling() { return box.children[box.children.indexOf(this) + 1] ?? null; }, replaceWith(x) { box.children[box.children.indexOf(this)] = x; } });
  const box = { children: [], get firstChild() { return this.children[0] ?? null; }, insertBefore(el, at) { const i = this.children.indexOf(el); if (i >= 0) this.children.splice(i, 1); const j = at ? this.children.indexOf(at) : this.children.length; this.children.splice(j < 0 ? this.children.length : j, 0, el); }, querySelectorAll: () => [] };
  const a = js.indexOf('function place(box, items, forced) {'), b = js.indexOf('function keep(el) {'), ctx = { document: { activeElement: null }, composing: false, keep: () => ({}), restore() {} };
  const place = vm.runInNewContext(`${js.slice(a, b)}\nplace`, ctx), draw = (v) => place(box, ['a', 'b', 'a'].map((k, i) => ({ k, key: `${v}${i}`, make: () => mk(`${k}${i}`) })));
  for (const v of ['一', '一', '二', '三']) draw(v);
  assert.deepEqual(box.children.map((e) => e.name), ['a0', 'b1', 'a2']);
  const rule = new RegExp(js.match(/const rule = \/(\^她用.+?)\/\.exec\(s\.name\)/)[1]);
  assert.deepEqual([...rule.exec('她用「上網查（看不懂的詞）」，而且裡面有「天氣」 → 私訊通知你')].slice(1), ['上網查（看不懂的詞）', '，而且裡面有「天氣」', '私訊通知你']);
  assert.deepEqual([...rule.exec('她用「讀貼吧、知乎」 → 私訊通知你')].slice(1), ['讀貼吧、知乎', undefined, '私訊通知你']);
});

test('FR-28：「重開汀晚」在工作台那邊一次做完：停掉、等她真的不見了才開；一直停不掉就照實說、不開；同時按兩次只做一次', async () => {
  const { restartService } = await import('../workbench/procs.js'), status = (await import('../workbench/modules/status.js')).default;
  assert.ok(status.actions.some((x) => x.id === 'restart-her' && !x.confirm), '工作台有這個動作、不用確認');
  const world = (linger) => { let on = true, left = 0; const log = []; return { log, run: async (cmd) => { if (/Stop-Process/.test(cmd)) { log.push('停'); left = linger; on = false; return ''; } if (/Win32_Process/.test(cmd)) { const alive = on || left > 0; if (left) left -= 1; return alive ? JSON.stringify([{ ProcessId: 7, Name: 'node.exe', CommandLine: 'node src/her.js' }]) : '[]'; } return ''; }, spawn: (_c, _a, _o, done) => { log.push('開'); on = true; done(null); } }; };
  const w = world(2), opts = { run: w.run, spawn: w.spawn, sleep: async () => { w.log.push('等'); } };
  const [x, y] = await Promise.all([restartService('her', opts), restartService('her', opts)]);
  assert.equal(x.ok, true); assert.equal(x, y); assert.deepEqual(w.log, ['停', '等', '等', '開']);
  const stuck = world(1e9), no = await restartService('her', { run: stuck.run, spawn: stuck.spawn, waitMs: 0, sleep: () => new Promise((r) => setTimeout(r, 5)) });
  assert.equal(no.ok, false); assert.match(no.note, /還沒停乾淨/); assert.deepEqual(stuck.log, ['停']);
});
