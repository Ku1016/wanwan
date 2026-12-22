
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageNamed, readWiki, WIKI, wikiCatalog, wikiGaps, wikiOpenTool } from '../dsh-bridge/lib/wiki.js';
import { FILE_DIRS, filesTool, openingParts, systemText } from '../dsh-bridge/lib/mind.js';


function homeWith(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-'));
  fs.mkdirSync(path.join(dir, WIKI.folder));
  for (const [name, text] of Object.entries(pages)) fs.writeFileSync(path.join(dir, WIKI.folder, `${name}.md`), text);
  return dir;
}

test('FR-28 認識：讀她寫的每一頁——檔名是標題、[[標題]] 是連到別頁的線；沒有資料夾就是空的', () => {
  const dir = homeWith({ 小林: '小林愛去 [[唱片店]]，常約在 [[麵館]]。\n引用：對話 2026-11-20 10:00「下次去那家麵館」', 唱片店: '在車站旁，小林常去。見 [[小林]]', 目錄: '- [[小林]]：小林這個人\n- [[唱片店]]：車站旁那家' });
  const pages = readWiki(dir);
  assert.deepEqual(pages.map((p) => p.title).sort(), ['唱片店', '小林', '目錄']);
  assert.deepEqual(pageNamed(pages, '[[小林]]').links, ['唱片店', '麵館']);
  assert.equal(pageNamed(pages, '小林.md').title, '小林');
  assert.equal(pageNamed(pages, '沒有這頁'), undefined);
  assert.deepEqual(readWiki(path.join(dir, '不存在')), []);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28 認識：開場只放她寫的目錄（最多 2000 字，超過照實說）；還沒寫目錄就列頁名；一頁都沒有就不放；正文一個字都不放', () => {
  const dir = homeWith({ 小林: '正文：小林怕辣', 唱片店: '正文：只收現金', 目錄: '- [[小林]]：小林這個人\n- [[唱片店]]：車站旁那家' });
  const text = wikiCatalog(readWiki(dir));
  assert.match(text, /^### 你寫的認識（認識\/）\n這是你自己寫的、你現在對人和事的理解：一個主題一頁，頁和頁用 \[\[標題\]\] 連。這裡只放目錄，正文要看用 wiki_open 寫頁名打開。\n下面是你寫的目錄\.md：\n- \[\[小林\]\]：小林這個人\n- \[\[唱片店\]\]：車站旁那家$/);
  assert.doesNotMatch(text, /怕辣|只收現金/, '正文不放');
  fs.rmSync(path.join(dir, WIKI.folder, '目錄.md'));
  assert.match(wikiCatalog(readWiki(dir)), /你還沒寫目錄\.md，這些是你寫過的頁（最近改的在前）：\n- \[\[.+\]\]\n- \[\[.+\]\]$/);
  fs.writeFileSync(path.join(dir, WIKI.folder, '目錄.md'), '長'.repeat(WIKI.cap + 30));
  assert.match(wikiCatalog(readWiki(dir)), /（目錄後面還有 30 字沒放進來，要看全用 wiki_open 打開「目錄」。）$/);
  assert.equal(wikiCatalog([]), '');
  fs.rmSync(dir, { recursive: true });
});

test('FR-28 認識：接在每段對話的開場裡（她記的條目後面），算自己的一塊；記憶框架關著、一頁都沒有就不放', () => {
  const dir = homeWith({ 小林: '正文', 目錄: '- [[小林]]：小林這個人' });
  fs.mkdirSync(path.join(dir, 'persona'));
  fs.writeFileSync(path.join(dir, 'persona', '人設.md'), '我是測試用的');
  const on = systemText(dir, { memFile: path.join(dir, 'm.json'), wiki: true });
  assert.match(on, /### 你寫的認識（認識\/）[\s\S]*- \[\[小林\]\]：小林這個人/);
  assert.ok(openingParts(on).some(([name]) => name.startsWith('你寫的認識')), '工作台看得到這一塊帶了多少字');
  assert.doesNotMatch(systemText(dir, { memFile: path.join(dir, 'm.json'), wiki: false }), /你寫的認識/);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-none-'));
  assert.doesNotMatch(systemText(empty, { memFile: path.join(empty, 'm.json'), wiki: true }), /你寫的認識/, '她還沒寫任何一頁就不放');
  fs.rmSync(dir, { recursive: true }); fs.rmSync(empty, { recursive: true });
});

test('FR-28 認識：晚上那句只擺事實——一共幾頁、哪些連結指到還沒有的頁、哪些頁不在目錄裡；沒有頁就不說', () => {
  const dir = homeWith({ 小林: '見 [[唱片店]]、[[麵館]]', 唱片店: '見 [[小林]]', 天氣: '最近常下雨', 目錄: '- [[小林]]：小林這個人\n- 唱片店：車站旁那家' });
  const now = Date.now();
  fs.utimesSync(path.join(dir, WIKI.folder, '天氣.md'), new Date(now + 5000), new Date(now + 5000));
  assert.equal(wikiGaps(readWiki(dir)), '（你寫的認識（認識/）現在：一共 3 頁，最近改的是「天氣」；1 處 [[連結]] 指到還沒有的頁：小林 → 麵館；1 頁不在目錄.md 裡：天氣。）', '目錄裡只寫標題、沒加 [[ ]] 的也算列著');
  fs.rmSync(path.join(dir, WIKI.folder, '目錄.md'));
  assert.match(wikiGaps(readWiki(dir)), /；還沒有目錄\.md。）$/);
  assert.equal(wikiGaps([]), '');
  fs.rmSync(dir, { recursive: true });
});

test('FR-28 認識：wiki_open 打開一頁（只能讀）——附它連到哪些頁、被哪些頁連到、連到但還沒有的；找不到時說名字接近的有哪些', async () => {
  
  const dir = homeWith({ 小林: '小林怕辣。見 [[唱片店]]、[[麵館]]', 唱片店: '<!-- 公開 -->\n只收現金。見 [[小林]]', 目錄: '- [[小林]]：小林這個人' });
  const tool = wikiOpenTool({ state: { sessionId: 's1' } }, { state: { sessionId: 'g1' } }, { dir });
  const run = (title, sid = 's1') => tool.execute({ title }, { agent: { session: { header: { id: sid } } } });
  assert.equal((await run('小林')).note, '【小林】\n小林怕辣。見 [[唱片店]]、[[麵館]]\n\n（這頁連到：唱片店、麵館；連到這頁的：唱片店；連到但還沒有的頁：麵館）', '目錄連過來的不算');
  assert.equal((await run('[[唱片店]]', 'g1')).ok, true, '群組那段也能讀');
  assert.equal((await run('小')).note, '沒有叫「小」的頁。名字接近的有：小林。');
  assert.match((await run('完全不像')).note, /^沒有叫「完全不像」的頁。最近改過的有：/);
  assert.equal((await run('小林', '別的')).ok, false, '只能在私訊和群組那段用');
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-none-'));
  
  assert.equal((await wikiOpenTool({ state: { sessionId: 's1' } }, null, { dir: none }).execute({ title: '小林' }, { agent: { session: { header: { id: 's1' } } } })).note, '認識/ 裡現在一頁都沒有。人物檔案不在這裡，在 people（群組也能記）。');
  fs.rmSync(dir, { recursive: true }); fs.rmSync(none, { recursive: true });
});

test('FR-28 認識：她用 my_files 寫得到 認識/（資料夾沒有就自己建）；其他地方照舊寫不到', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-write-'));
  assert.ok(FILE_DIRS.write.includes('認識'));
  const files = filesTool(dir);
  assert.equal((await files.execute({ action: 'write', path: '認識/小林.md', text: '小林怕辣' })).ok, true);
  assert.equal(readWiki(dir)[0].content, '小林怕辣');
  assert.match(files.description, /認識\/ 你現在對某個人或某件事的理解（一個主題一個檔、檔名就是標題，頁和頁用 \[\[標題\]\] 連；認識\/目錄\.md 每頁一行寫這一頁講什麼/);
  assert.equal((await files.execute({ action: 'write', path: '別處/x.md', text: 'x' })).ok, false);
  fs.rmSync(dir, { recursive: true });
});
