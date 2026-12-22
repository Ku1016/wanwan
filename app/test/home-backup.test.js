

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureState, list, prune, restore, snapshot, snapshotIfChanged, verify, findVersion } from '../dsh-bridge/lib/home-backup.js';
import { addToProfile, contradicts, PROFILE, profileBody, profileNames, profileSnippet, readProfile, slugPerson } from '../dsh-bridge/lib/profiles.js';
import { headTail } from '../dsh-bridge/lib/recall.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const fakeHome = () => {
  const home = tmp('home-');
  fs.mkdirSync(path.join(home, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, 'notes', '說話備忘.md'), '不要用句號');
  fs.writeFileSync(path.join(home, 'AGENTS.md'), '她的家');
  fs.writeFileSync(path.join(home, 'notes', '寫到一半.tmp'), 'x');
  return home;
};

test('FR-28：她的家自動快照：存一版（家外面、附每個檔的哈希）；沒變不存、變了才存；只留最近 keep 版（最新的不刪）；寫到一半的暫存檔不存', async () => {
  const home = fakeHome(), root = tmp('snaps-');
  let t = Date.parse('2026-12-02T18:00:00Z');
  const first = await snapshot({ home, root, keep: 2, now: t, reason: '開起來' });
  assert.equal(first.ok, true);
  assert.equal(first.files, 2, '寫到一半的 .tmp 不存');
  assert.ok(fs.existsSync(path.join(root, first.version, 'notes', '說話備忘.md')));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, first.version, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.files.map((f) => f.rel), ['AGENTS.md', 'notes/說話備忘.md']);
  assert.match(manifest.files[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal((await snapshot({ home, root, keep: 2, now: t += 60_000 })).skipped, true, '沒變不存');
  for (let i = 0; i < 3; i += 1) { fs.writeFileSync(path.join(home, 'notes', `第${i}.md`), String(i)); await snapshot({ home, root, keep: 2, now: t += 60_000 }); }
  const rows = await list({ root });
  assert.equal(rows.length, 2, '只留最近 2 版');
  assert.equal(rows[0].files, 5, '最新的在前');
  assert.deepEqual(await prune({ root, keep: 1, newest: rows[0].version }), [rows[1].version]);
  assert.equal((await snapshotIfChanged({ home: path.join(home, '沒有這個家'), root })).ok, true, '沒有家也不丟錯（存成 0 個檔）');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true });
});

test('FR-28：她的家快照：驗得出被改過的版本；還原前先驗、先替現在拍一版，再把家整個換成那一版（多出來的檔拿掉），換完核對一模一樣', async () => {
  const home = fakeHome(), root = tmp('snaps-');
  let t = Date.parse('2026-12-02T18:00:00Z');
  const good = await snapshot({ home, root, now: t });
  fs.writeFileSync(path.join(home, 'notes', '說話備忘.md'), '被改壞了');
  fs.writeFileSync(path.join(home, '多出來的.md'), '後來才有');
  const row = await findVersion(good.version, { root });
  assert.deepEqual(await verify(row), { ok: true, problems: [] });
  const r = await restore({ home, root, version: good.version, now: t += 60_000 });
  assert.equal(r.ok, true);
  assert.equal(r.exact, true);
  assert.equal(fs.readFileSync(path.join(home, 'notes', '說話備忘.md'), 'utf8'), '不要用句號');
  assert.ok(!fs.existsSync(path.join(home, '多出來的.md')), '多出來的拿掉了（在還原前那版裡）');
  assert.ok(fs.existsSync(path.join(root, r.rollback, '多出來的.md')), '還原前的樣子存了一版');
  assert.equal((await captureState(home)).digest, row.manifest.digest);
  fs.writeFileSync(path.join(root, good.version, 'AGENTS.md'), '快照被動過');
  const bad = await verify(await findVersion(good.version, { root }));
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(), /AGENTS\.md/);
  assert.match((await restore({ home, root, version: good.version })).error, /^那一版驗不過，家沒動/);
  assert.match((await restore({ home, root, version: 'v-沒有' })).error, /找不到版本/);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true });
});

test('FR-28：她的人物檔案：五節、每條標日期加在那一節最後、只往後加；節名的別的叫法也認；只差一個否定的記進待確認／矛盾；太長、空的、節名不對照實說；寫滿了不寫', () => {
  const dir = tmp('profiles-');
  const now = Date.parse('2026-12-02T10:00:00+08:00');
  assert.deepEqual(PROFILE.sections, ['基本', '偏好與語氣', '關係與互動', '我的看法', '待確認／矛盾']);
  assert.equal(addToProfile(dir, '小明', { section: '基本', text: '週日跑半馬', now }).ok, true);
  assert.equal(addToProfile(dir, '小明', { section: '偏好', text: '吃素', now }).section, '偏好與語氣', '「偏好」認成偏好與語氣');
  const clash = addToProfile(dir, '小明', { section: '基本', text: '不吃素', now });
  assert.equal(clash.section, '待確認／矛盾');
  assert.equal(clash.clash, '[2026-12-02] 吃素');
  assert.equal(addToProfile(dir, '小明', { section: '看法', text: '很認真', now }).section, '我的看法');
  const text = readProfile(dir, '小明');
  assert.match(text, /^# 小明\n\n## 基本\n- \[2026-12-02\] 週日跑半馬\n\n## 偏好與語氣\n- \[2026-12-02\] 吃素\n/);
  assert.match(text, /## 待確認／矛盾\n- \[2026-12-02\] ⚠️ 對不上：不吃素\n/);
  assert.equal(addToProfile(dir, '小明', { text: '' }).ok, false);
  assert.match(addToProfile(dir, '小明', { text: '字'.repeat(PROFILE.lineChars + 1) }).note, /字以內/);
  assert.match(addToProfile(dir, '小明', { section: '亂寫', text: 'x' }).note, /^節名要是/);
  assert.equal(contradicts('喜歡貓', '不喜歡貓'), true);
  assert.equal(contradicts('喜歡貓', '喜歡狗'), false);
  assert.equal(contradicts('不來', '沒來'), false, '兩句都有否定不算');
  assert.equal(profileSnippet(text), '很認真', '一小段：她最近寫的看法');
  assert.equal(profileSnippet('# x\n\n## 基本\n- [2026-12-01] 甲。\n- [2026-12-01] 乙\n- [2026-12-01] 丙\n'), '甲。；乙', '沒寫看法就「基本」的前兩句');
  assert.match(profileBody(text), /^【基本】\n- \[2026-12-02\] 週日跑半馬\n【偏好與語氣】/);
  assert.deepEqual(profileNames(dir), ['小明']);
  assert.equal(slugPerson('葉青（測試用後綴）/:*'), '葉青(測試用後綴)', '檔名不能用的字換掉（HDM 的 slugPerson）');
  fs.writeFileSync(path.join(dir, '滿了.md'), `# 滿了\n\n## 基本\n${'- [2026-12-01] 字\n'.repeat(2400)}`);
  assert.match(addToProfile(dir, '滿了', { text: '再一句', now }).note, /寫滿了/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：翻到的卡超過 160 字時頭尾都留（前 6 成、後 4 成，跟原本一樣長）：對話卡的結尾常是她回的那句', () => {
  const card = `星夢：${'今天想去哪裡玩'.repeat(30)}\n我：那就去看海吧`;
  const out = headTail(card, 160);
  assert.equal(out.length, 161);
  assert.ok(out.startsWith('星夢：今天想去哪裡玩'));
  assert.ok(out.endsWith('我：那就去看海吧'), '她回的那句留著');
  assert.equal(headTail('短的', 160), '短的');
});

test('FR-28：她的程式開起來 1 分鐘後、之後每小時看一次她的家，有變才存快照（照字面檢查接線）', () => {
  const src = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8');
  assert.match(src, /setTimeout\(\(\) => backupHome\('開起來'\), 60_000\)/);
  assert.match(src, /setInterval\(\(\) => backupHome\('每小時'\), BACKUP\.everyMs\)/);
});
