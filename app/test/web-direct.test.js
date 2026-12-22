
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withViews } from '../dsh-bridge/lib/vision.js';
import { browserLock, createScroller } from '../dsh-bridge/lib/social.js';

test('FR-28：她看 B 站、滑社群的截圖直接附給她看（畫面接在工具結果後面），說明改成「畫面接在下面」；沒有截圖就不附', async () => {
  const seen = [];
  const tool = { name: 'bili', description: '看 B 站', output: { schema: {}, render: () => [{ type: 'text', text: '用 see_image 打開' }] }, execute: async (a) => ({ ok: true, note: `看了 ${a.bvid}`, text: '字幕', images: ['D:/x/1.jpg', 'D:/x/2.jpg'] }) };
  const view = async (text, { dir }) => { seen.push([text, dir]); return [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA' } }]; };
  const wrapped = withViews(tool, 'D:/x', { view });
  const out = await wrapped.execute({ bvid: 'BV1' });
  assert.deepEqual(seen, [['D:/x/1.jpg D:/x/2.jpg', 'D:/x']]);
  assert.equal(out.pics.length, 1);
  assert.deepEqual(out.images, []);
  assert.equal(wrapped.output.render({}, out)[0].text, '看了 BV1\n\n字幕\n\n（畫面接在下面）');
  const none = await withViews({ ...tool, execute: async () => ({ ok: true, note: '首頁', text: '', images: [] }) }, 'D:/x', { view }).execute({});
  assert.deepEqual(none.pics, []);
  assert.equal(seen.length, 1, '沒有截圖不去做畫面');
});

test('FR-28：滑社群的瀏覽器同時只能一個程式開：別人拿著、那個程式還在、20 分鐘內動過就拿不到；程式不在了、太久沒動就能拿；只放得掉自己的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-'));
  const file = path.join(dir, 'social-browser.lock');
  let t = 1_000_000;
  const me = browserLock(file, { pid: 1, now: () => t, alive: () => true });
  const other = browserLock(file, { pid: 2, now: () => t, alive: () => true });
  assert.equal(me.take(), true);
  assert.equal(other.take(), false, '我拿著、我的程式還在');
  assert.equal(me.take(), true, '自己再拿一次（更新時間）');
  other.free();
  assert.ok(fs.existsSync(file), '別人的鎖放不掉');
  t += 21 * 60_000;
  assert.equal(other.take(), true, '20 分鐘沒動就當沒人用');
  assert.equal(browserLock(file, { pid: 3, now: () => t, alive: () => false }).take(), true, '拿著的程式已經不在');
  browserLock(file, { pid: 3 }).free();
  assert.ok(!fs.existsSync(file));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：滑社群拿不到瀏覽器時照實說（不開瀏覽器）；關掉時放掉', async () => {
  let opened = 0, freed = 0;
  const busy = createScroller({ loadFeeds: async () => { opened++; return { look: async () => ({ end: '滑完了', screens: 0 }) }; }, lock: { take: () => false, free: () => { freed++; } } });
  const r = await busy.step({ site: 'ig' });
  assert.equal(r.ok, false);
  assert.match(r.note, /^另一邊（小弟或你自己的另一段）正在用這個瀏覽器滑社群/);
  assert.equal(opened, 0);
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
  const fine = createScroller({ shotDir, loadFeeds: async () => ({ look: async (_site, { keepGoing }) => { await keepGoing({ screens: 3, text: '貼文', shots: [Buffer.from('a')] }); return { end: '滑完了', screens: 3 }; } }), lock: { take: () => true, free: () => { freed++; } } });
  const first = await fine.step({ site: 'ig' });
  assert.equal(first.ok, true);
  await fine.step({ stop: true });
  assert.ok(freed >= 1, '關掉時放掉鎖');
  fs.rmSync(shotDir, { recursive: true, force: true });
});

test('FR-28：她的程式私訊、群組都接上看 B 站和讀網頁（截圖直接給她看），滑社群只有私訊那段（Among Us 開會那份也沒有；照字面檢查接線）', () => {
  const src = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8');
  const group = src.slice(src.indexOf('export function groupToolsFor'), src.indexOf('export function privateToolsFor'));
  const dm = src.slice(src.indexOf('export function privateToolsFor'), src.indexOf('export function singFor'));
  for (const part of [group, dm]) assert.match(part, /withViews\(biliTool\(createWatcher\(\{official:true\}\)\), BILI_SHOT_DIR, \{view:officialViews\}\), readingTool\(\)/);
  for (const part of [group, dm]) assert.doesNotMatch(part, /socialTool/, '共用的那兩份沒有滑社群（私訊那份 Among Us 開會也在用）');
  assert.match(src, /dmOnly = \[withViews\(socialTool\(createScroller\(\)\), SHOT_DIR\), \.\.\.shellTools\(\)\];/);
});
