
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupDocs, pickCards, sameSaid } from '../dsh-bridge/lib/recall.js';
import { addMemory, memoryId, memoryLine, readMemories, rememberTool, touchMemories, updateMemory } from '../dsh-bridge/lib/memories.js';


const at = (day, hour = 10) => new Date(2026, 11, day, hour).getTime();

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'live', 'memories.json') };
}

test('FR-28：相似原話只在同人同場合去重，私訊、其他群、未知身分和缺群名不互蓋', async () => {
  
  const card = (who, place, day) => ({
    src: (place === null ? '對話 ' : '群裡 ') + '12-' + day + (place ? '（' + place + '）' : ''),
    at: at(day), text: who + '：我想學彈烏克麗麗\n我：好呀',
  });
  for (const [a, b, merge] of [
    [['小明', '花園'], ['小美', '花園'], false],
    [['小明', '花園'], ['小明', '湖邊'], false],
    [['星夢', null], ['星夢', '花園'], false],
    [['小明', ''], ['小明', ''], false],
    [['小明', '  '], ['小明', '  '], false],
    [[' ', '花園'], [' ', '花園'], false],
    [['小明', 'QQ・花園'], ['小明', 'DC・花園'], false],
    [['小明', '花園'], ['小明', '花園'], true],
    [['星夢', null], ['星夢', null], true],
  ]) {
    const pool = [card(...a, 1), card(...b, 2)], scores = [4, 3];
    const shadow = await sameSaid(pool, scores, async ss => ss.map(() => [1, 0]));
    assert.deepEqual([...shadow], merge ? [pool[0]] : [], JSON.stringify([a, b]));
    if (a[1] && a[1].trim()) assert.equal(pickCards(pool, scores, { sure: 2, shadow }).length, merge ? 1 : 2);
  }
});

test('FR-28：缺少名片的群聊紀錄在檔案和 SQLite 兩條路都不會被當成同一人', async t => {
  const { dir } = fixture(t), log = path.join(dir, 'group.jsonl');
  const rows = [1, 2].flatMap(day => [
    { at: new Date(at(day)), place: '花園', text: '我想學彈烏克麗麗' },
    { at: new Date(at(day) + 500), place: '花園', mine: true, text: '好呀' },
  ]);
  fs.writeFileSync(log, rows.map(r => JSON.stringify(r)).join('\n'));
  for (const opts of [{ dbFile: '' }, {}]) {
    const pool = groupDocs(log, at(3), opts);
    assert.equal(pool.length, 2);
    assert.equal((await sameSaid(pool, [4, 3], async ss => ss.map(() => [1, 0]))).size, 0);
  }
});

test('FR-28：改內容保留初記日並換出處，改等級、信度、同文或想起不改本版時間', async t => {
  const { file } = fixture(t);
  const home = { state: { sessionId: 'h' } };
  const tool = rememberTool(home, null, { file, now: () => at(11) });
  const first = addMemory({ text: '讀書會在一館', level: '記', trust: '中', source: '一日公告' }, { file, now: at(1) }).item;
  const out = await tool.execute({ action: 'update', id: first.id, text: '讀書會在二館', source: '十一日通知' }, { agent: { session: { header: { id: 'h' } } } });
  assert.ok(out.ok);
  assert.match(out.note, /十一日通知/);
  assert.doesNotMatch(out.note, /一日公告/);
  const id = memoryId('讀書會在二館');
  for (const args of [{ level: '釘' }, { trust: '高' }, { text: ' 讀書會在二館 ', source: '不屬於本版' }]) {
    assert.ok(updateMemory(id, args, { file, now: at(12) }).ok);
  }
  touchMemories([id], { file, now: at(13) });
  const [it] = readMemories(file);
  assert.deepEqual([it.at, it.editedAt, it.touchedAt, it.source], [at(1), at(11), at(13), '十一日通知']);
  assert.match(memoryLine(it), /最初記下.*12-01.*改寫.*12-11/);
  assert.ok(updateMemory(id, { text: '讀書會在三館' }, { file, now: at(14) }).ok);
  const [next] = readMemories(file);
  assert.equal(next.editedAt, at(14));
  assert.match(memoryLine(next), /本版來源未記/);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /一館|二館|一日公告|十一日通知/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['memories.json']);
});

test('FR-28：合併保留最早日期和既有封存，標明本版日期，未提供出處不借用舊公告', async t => {
  const { file } = fixture(t);
  const tool = rememberTool({ state: { sessionId: 'h' } }, null, { file, now: () => at(11) });
  for (const source of ['', '十一日合併通知']) {
    const ids = [1, 3].map(day => addMemory({ text: '甲乙' + day + source, level: '記', trust: '中', source: '舊公告' }, { file, now: at(day) }).item.id);
    const out = await tool.execute({ action: 'merge', text: '二館' + source, level: '記', trust: '高', ids, source }, { agent: { session: { header: { id: 'h' } } } });
    assert.ok(out.ok);
    const merged = readMemories(file).at(-1);
    assert.deepEqual([merged.at, merged.editedAt], [at(1), at(11)]);
    assert.match(out.note, /最初記下.*12-01.*(?:改寫|合併).*12-11/);
    assert.doesNotMatch(out.note, /舊公告/);
    if (source) assert.equal(merged.source, source);
    else {
      assert.match(merged.source, /合併自 #/);
      assert.match(out.note, /本版來源未記/);
    }
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['memories-merged.jsonl', 'memories.json']);
});

test('FR-28：退回原文會重新標時，碰撞或不合法的改寫不會動到新出處', t => {
  const { file } = fixture(t);
  const put = text => addMemory({ text, level: '記', trust: '中', source: '最早' }, { file, now: at(1) }).item.id;
  const id = put('舊的時間');
  put('別的條目');
  assert.ok(updateMemory(id, { text: '新的時間', source: '新'.repeat(90) }, { file, now: at(2) }).ok);
  const [before] = readMemories(file);
  assert.equal(before.source, '新'.repeat(80));
  for (const text of ['別的條目', ' ', '長'.repeat(301)]) {
    assert.equal(updateMemory(before.id, { text, source: '無效' }, { file, now: at(3) }).ok, false);
    assert.deepEqual(readMemories(file)[0], before);
  }
  assert.ok(updateMemory(before.id, { text: '舊的時間', source: ' 再確認 ' }, { file, now: at(4) }).ok);
  const [it] = readMemories(file);
  assert.deepEqual([it.id, it.at, it.editedAt, it.source], [id, at(1), at(4), '再確認']);
});

test('FR-28：正式 remember 不提供歷史查詢，星夢和群組都不能靠參數開啟', async t => {
  const { file } = fixture(t);
  const home = { state: { sessionId: 'h' } }, group = { state: { sessionId: 'g' } };
  for (const sid of ['h', 'g']) {
    const tool = rememberTool(sid === 'h' ? home : null, group, { file });
    assert.ok(!tool.parameters.properties.action.enum.includes('history'));
    const out = await tool.execute({ action: 'history', id: 'aa', owner: true }, { owner: true, agent: { session: { header: { id: sid } } } });
    assert.equal(out.ok, false);
  }
  assert.equal(fs.existsSync(file), false);
});

test('FR-28：語音頻道裡的話不拿去蓋私訊或另一個人，缺群名不歸到私訊那段事', async () => {
  const { sameEpisode } = await import('../dsh-bridge/lib/recall.js');
  const dm = { src: '對話 12-01', text: '星夢：我想學彈烏克麗麗', at: at(1) };
  const one = { ...dm, text: '星夢：（語音頻道・小明 說的，不是星夢）我想學彈烏克麗麗', at: at(2) };
  const other = { ...one, text: one.text.replace('小明', '小美'), at: at(3) };
  assert.equal((await sameSaid([dm, one, other], [4, 3, 2], async ss => ss.map(() => [1, 0]))).size, 0);
  const unknown = { ...dm, src: '群裡 12-01' };
  assert.equal(sameEpisode(dm, unknown), false);
  assert.equal(sameEpisode(unknown, { ...unknown, at: dm.at + 1 }), false);
});

test('FR-28：合併沿用其中一條原文保留它的出處及本版時間，不能寫成今天改的或引用自己', async t => {
  const { mergeMemories } = await import('../dsh-bridge/lib/memories.js');
  const { dir, file } = fixture(t);
  const opts = { file, mergedFile: path.join(dir, 'moved.jsonl'), now: at(11) };
  const put = (text, day) => addMemory({ text, level: '記', trust: '高', source: text + '公告' }, { file, now: at(day) }).item.id;
  const a = put('舊地點', 1), b = put('一館', 3);
  const result = updateMemory(b, { text: '一館', source: '別人的說法' }, opts);
  assert.match(result.note, /內容沒變，出處沒改/);
  const combine = ids => mergeMemories(ids, { text: '一館', level: '記', trust: '中' }, opts);
  assert.ok(combine([a, b]).ok);
  const [one] = readMemories(file);
  assert.deepEqual([one.at, one.editedAt, one.source], [at(1), at(3), '一館公告']);
  assert.ok(combine([b, put('二館', 4)]).ok);
  assert.equal(readMemories(file)[0].editedAt, at(3));
  assert.ok(mergeMemories([b, put('初稿', 1)], { text: '初稿', level: '釘', trust: '高' }, opts).ok);
  assert.equal(readMemories(file)[0].editedAt, undefined);
  assert.equal(readMemories(file)[0].source, '初稿公告');
});

test('FR-28：群卡名片含冒號時看完整名字，代稱「有人」不作為身分', async t => {
  for (const [a, b, expected] of [['有人', '有人', 0], ['隊員：甲', '隊員：乙', 0], ['隊員：甲', '隊員：甲', 1]]) {
    const { dir } = fixture(t), log = path.join(dir, 'group.jsonl');
    const rows = [a, b].flatMap((speaker, i) => [
      { at: new Date(at(i + 1)), speaker, place: '花園', text: '我想學彈烏克麗麗' },
      { at: new Date(at(i + 1) + 500), place: '花園', mine: true, text: '好呀' },
    ]);
    fs.writeFileSync(log, rows.map(r => JSON.stringify(r)).join('\n'));
    for (const opts of [{ dbFile: '' }, {}]) {
      const pool = groupDocs(log, at(3), opts);
      assert.equal(pool.length, 2);
      const shadow = await sameSaid(pool, [5, 4], async ss => ss.map(() => [1, 0]));
      assert.equal(shadow.size, expected, a + '、' + b);
    }
  }
});

test('FR-28：完整翻卡時，星圖延伸不帶回被同人新話蓋過的舊卡，另一人保留', async t => {
  const { createAutoRecall } = await import('../dsh-bridge/lib/recall.js');
  const { dir } = fixture(t);
  const groupLog = path.join(dir, 'group.jsonl');
  const rows = ['隊員：甲', '隊員：甲', '隊員：乙'].flatMap((speaker, i) => [
    { at: new Date(at(14 + i)), speaker, place: '花園', text: '我想學彈烏克麗麗' },
    { at: new Date(at(14 + i) + 500), place: '花園', mine: true, text: '回答第' + (i + 1) + '次' },
  ]);
  fs.writeFileSync(groupLog, rows.map(r => JSON.stringify(r)).join('\n'));
  const rec = createAutoRecall({ home: dir, groupLog, talkFile: path.join(dir, 'talk'), vecFile: path.join(dir, 'vec'), now: () => at(17),
    embed: async ss => ss.map(() => [1, 0]), rank: async (_, ss) => ss.map(() => 8) });
  await rec.warm();
  const cards = await rec.cards('我想學彈烏克麗麗');
  assert.doesNotMatch(JSON.stringify(cards), /回答第1次/);
  for (const text of ['回答第2次', '回答第3次']) assert.ok(cards.some(c => c.text.includes(text)));
});

test('FR-28：新增當下改寫過的文字，同文合併仍保留已有的改寫時間與出處', async t => {
  const { mergeMemories } = await import('../dsh-bridge/lib/memories.js');
  for (const isolated of [true, false]) {
    const { dir, file } = fixture(t);
    const opts = { file, now: at(1), history: isolated ? path.join(dir, 'versions') : null };
    const add = text => addMemory({ text, level: '記', trust: '高' }, opts).item.id;
    const a = add('甲案'), b = add('乙案');
    assert.ok(updateMemory(a, { text: '甲案更新', source: '新通知' }, opts).ok);
    assert.ok(mergeMemories([memoryId('甲案更新'), b], { text: '甲案更新', level: '記', trust: '高' }, { ...opts, now: at(3) }).ok);
    const [it] = readMemories(file);
    assert.equal(it.editedAt, at(1));
    assert.match(memoryLine(it), /改寫於.*新通知/);
    assert.doesNotMatch(memoryLine(it, false), /新通知/);
  }
});

test('FR-28：重排途中剛被改寫的舊卡，不跟著查詢或星圖送回', async t => {
  const { createAutoRecall } = await import('../dsh-bridge/lib/recall.js');
  for (const groupOnly of [true, false]) {
    const { dir, file } = fixture(t);
    const id = addMemory({ text: '讀書會在二館', level: '記', trust: '高' }, { file, now: at(14) }).item.id;
    const rec = createAutoRecall({ home: dir, memFile: file, groupOnly, talkFile: path.join(dir, 'talk'), vecFile: path.join(dir, 'vec'), now: () => at(17),
      embed: async ss => ss.map(() => [1, 0]), rank: async (_, ss) => {
        assert.ok(updateMemory(id, { text: '讀書會移到三館' }, { file, now: at(17) }).ok);
        return ss.map(s => s.includes('二館') ? 8 : 5);
      } });
    rec.more(() => [{ src: '筆記 活動', text: '還有讀書會' }]);
    await rec.warm();
    const cards = await rec.cards('讀書會在哪裡', { lookup: { group: groupOnly }, sure: 2 });
    assert.equal(readMemories(file)[0].text, '讀書會移到三館');
    assert.doesNotMatch(JSON.stringify(cards), /二館/);
    assert.ok(cards.some(c => c.src === '筆記 活動'));
  }
});

test('FR-28 隔離：同一檔案和 Windows 正式路徑的大小寫變體都不能當試驗檔', async t => {
  const { MEMORIES_FILE } = await import('../dsh-bridge/lib/memories.js');
  const { file } = fixture(t), home = { state: { sessionId: 'h' } };
  const files = [{ file, history: file }, { file, history: MEMORIES_FILE }];
  if (process.platform === 'win32') files.push({ file: MEMORIES_FILE.toUpperCase(), history: file }, { file, history: file.toUpperCase() });
  for (const opts of files) {
    const tool = rememberTool(home, null, opts);
    assert.ok(!tool.parameters.properties.action.enum.includes('history'));
  }
});

test('FR-28：指名查全形括號名片時保留完整名片、原句及同人的接續內容', async t => {
  const { createAutoRecall } = await import('../dsh-bridge/lib/recall.js');
  const { dir } = fixture(t);
  const groupLog = path.join(dir, 'group.jsonl'), place = '花園';
  const rows = ['小明（忙）', '小明（忙）', '小明（假日）'].flatMap((speaker, i) => [
    { at: new Date(at(15) + i * 60000), speaker, place, text: ['紅色單車在哪裡', '好，我去東門找', '別人說的話'][i] },
    { at: new Date(at(15) + i * 60000 + 1000), place, mine: true, text: '回了第' + (i + 1) + '次' },
  ]);
  fs.writeFileSync(groupLog, rows.map(r => JSON.stringify(r)).join('\n'));
  const rec = createAutoRecall({ home: dir, groupLog, talkFile: path.join(dir, 'talk'), vecFile: path.join(dir, 'vec'), now: () => at(17),
    embed: async ss => ss.map(s => s.includes('單車') ? [1, 0] : [0, 1]),
    rank: async (_, ss) => ss.map(s => s.includes('單車') ? 8 : -9) });
  await rec.warm();
  const lookup = { speaker: '小明' };
  const cards = await rec.cards('小明的紅色單車', { lookup, terms: [{ w: '單車' }], sure: 1 });
  assert.equal(cards.length, 1);
  assert.equal(lookup.near[0].speaker, '小明（忙）');
  assert.equal(lookup.near[0].heard, '紅色單車在哪裡');
  assert.match(cards[0].text, /（接著）小明（忙）：好，我去東門找/);
  assert.doesNotMatch(cards[0].text, /別人說的話/);
});
