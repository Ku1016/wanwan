
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handFor, handTools, TOOLBOX, toolUses } from '../dsh-bridge/lib/toolbox.js';
import { MAI_COMMON } from '../dsh-bridge/lib/mai.js';
import { handBlock } from '../workbench/modules/flow.js';

const T = Date.parse('2026-12-02T12:00:00+08:00'), DAY = 86_400_000;
const acts = (rows) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbox-'));
  const file = path.join(dir, 'acts.jsonl');
  fs.writeFileSync(file, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  return { dir, file };
};

test('FR-38：工具箱：數工具紀錄裡最近 7 天每個工具叫了幾次（太舊的、壞掉的行不算）', () => {
  const { dir, file } = acts([{ at: T - 1000, name: 'bybit' }, { at: T - 2000, name: 'bybit' }, { at: T - 8 * DAY, name: 'sing' }, '壞掉的行', { at: T - 5, name: 'alarm' }]);
  assert.deepEqual([...toolUses(file, T - TOOLBOX.days * DAY)], [['bybit', 2], ['alarm', 1]]);
  assert.equal(toolUses(path.join(dir, '沒有這個檔.jsonl'), 0).size, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-38：工具箱：手邊那層先放一定要放的、再照用量多到少（一樣多照原本那份的順序）、不夠用原本那份補滿；她沒有的、不放手邊的（discord_say）不放、最多 take 個', () => {
  const names = ['au', 'bybit', 'alarm', 'sing', 'pending', 'group_wake', 'discord_say', 'web_search', 'remember'];
  const uses = new Map([['web_search', 3], ['discord_say', 50], ['bybit', 9], ['alarm', 3], ['gone', 99]]);
  const hand = handTools({ names, uses, take: 6, always: ['group_wake', 'pending'], fallback: ['au', 'alarm', 'bybit', 'sing', 'remember'] });
  assert.deepEqual(hand.map((t) => t.name), ['group_wake', 'pending', 'bybit', 'alarm', 'web_search', 'au'], 'alarm 跟 web_search 一樣 3 次，alarm 在原本那份裡排前面；最後一格用原本那份補');
  assert.deepEqual(hand.map((t) => t.uses), [0, 0, 9, 3, 3, 0]);
  assert.ok(!hand.some((t) => t.name === 'discord_say' || t.name === 'gone'));
  
  
  assert.deepEqual(TOOLBOX.always.private, ['group_wake', 'pending', 'see_image', 'discord_say'], '12-02 主人要私訊先接上的兩個、12-05 的看圖、12-07 的在群裡說話');
  assert.deepEqual(TOOLBOX.never, ['discord_say']);
});


test('FR-38：工具箱：私訊手邊固定有 see_image（一次都沒用過也放），照用量換的還是 7 格', () => {
  const names = [...MAI_COMMON.private, 'web_search', 'lexicon', 'read_doc'];
  const uses = new Map([['web_search', 40], ['lexicon', 30], ['read_doc', 20], ['au', 10], ['alarm', 9], ['bybit', 8], ['sing', 7], ['remember', 6]]);
  const hand = handTools({ names, uses, take: MAI_COMMON.private.length, always: TOOLBOX.always.private, fallback: MAI_COMMON.private }).map((t) => t.name);
  assert.deepEqual(hand.slice(0, 3), ['group_wake', 'pending', 'see_image']);
  
  assert.equal(hand[3], 'discord_say', '列在 always 的不看 never');
  assert.deepEqual(hand.slice(4), ['web_search', 'lexicon', 'read_doc', 'au', 'alarm', 'bybit', 'sing'], '照用量多到少，跟加 see_image 以前一樣是 7 格');
});

test('FR-38：工具箱：一天算一次（同一份紀錄、同一天、工具沒變就用上次的），隔天或工具變了重算', () => {
  const { dir, file } = acts([{ at: T - 1000, name: 'web_search' }]);
  const opts = { file, take: 2, fallback: ['alarm', 'sing'] };
  assert.deepEqual(handFor('private', ['alarm', 'sing', 'web_search'], { ...opts, now: T }), ['web_search', 'alarm']);
  fs.appendFileSync(file, `${JSON.stringify({ at: T, name: 'sing' })}\n${JSON.stringify({ at: T, name: 'sing' })}\n`);
  assert.deepEqual(handFor('private', ['alarm', 'sing', 'web_search'], { ...opts, now: T + 1000 }), ['web_search', 'alarm'], '同一天不重算');
  assert.deepEqual(handFor('private', ['alarm', 'sing', 'web_search'], { ...opts, now: T + DAY }), ['sing', 'web_search'], '隔天重算');
  assert.deepEqual(handFor('private', ['alarm', 'web_search'], { ...opts, now: T + DAY }), ['web_search', 'alarm'], '工具變了重算');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-38：MaiBot 式想的那層的手邊那層照 c.hand（mind.js 給 toolbox.js 的 handFor），沒給才照 MAI_COMMON（照字面檢查接線）', () => {
  const mai = fs.readFileSync(new URL('../dsh-bridge/lib/mai.js', import.meta.url), 'utf8');
  const mind = fs.readFileSync(new URL('../dsh-bridge/lib/mind.js', import.meta.url), 'utf8');
  assert.match(mai, /const common = c\.hand\?\.\(group, \[\.\.\.c\.tools\.keys\(\)\]\) \?\? MAI_COMMON\[group \? 'group' : 'private'\]/);
  assert.match(mind, /hand: \(group, names\) => \{ const kind = group \? 'group' : 'private'; return handFor\(kind, names, \{ file: actsFile, take: MAI_COMMON\[kind\]\.length, fallback: MAI_COMMON\[kind\], now: now\(\) \}\) \}/);
});

test('FR-38：工作台訊息流動頁（MaiBot 式）看得到她手邊現在是哪幾個、各叫了幾次', () => {
  const now = Date.now();
  const { dir } = acts([{ at: now - 1000, name: 'bybit' }, { at: now - 1000, name: 'bybit' }]);
  fs.writeFileSync(path.join(dir, 'group-acts.jsonl'), `${JSON.stringify({ at: now - 1000, name: 'sing' })}\n`);
  const b = handBlock(dir, now);
  assert.equal(b.type, 'cards');
  assert.deepEqual(b.items.map((i) => i.label), ['私訊', '群組']);
  
  
  assert.match(b.items[0].value, /^group_wake、pending、see_image、discord_say、bybit、/);
  assert.match(b.items[0].note, /bybit 2/);
  assert.match(b.items[1].value, /^sing、/);
  fs.rmSync(dir, { recursive: true, force: true });
});
