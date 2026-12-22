
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStickers, isSticker, lookTask, pickDesc, STICKER, stickerHash } from '../dsh-bridge/lib/stickers.js';
import { parseMessage, qqMediaOf, QQ_FACES, stickerName, stickerOf } from '../src/providers/onebot.js';

test('FR-28：QQ 小黃臉照編號寫名字（認不得的照舊「[表情]」）；表情包和一般圖分開寫，商城表情帶自己的名字；表情包的檔標成「表情包」', () => {
  assert.equal(QQ_FACES['178'], '斜眼笑');
  assert.equal(parseMessage([{ type: 'face', data: { id: '178' } }, { type: 'face', data: { id: '99999' } }]).text, '[表情：斜眼笑][表情]');
  const segs = [{ type: 'image', data: { sub_type: 1, summary: '[动画表情]', url: 'https://x/1' } }, { type: 'image', data: { emoji_id: 'ab12', summary: '[狗头]', url: 'https://x/2' } }, { type: 'image', data: { sub_type: 0, url: 'https://x/3' } }];
  assert.equal(parseMessage(segs).text, '[表情包][表情包：狗头][圖片]');
  assert.deepEqual(qqMediaOf(segs).map((m) => m.label), ['表情包', '表情包 狗头', '圖']);
  assert.equal(isSticker({ kind: 'image', label: '表情 [開心]', type: 'image/png' }), true, '舊的 mface 段標法也算');
  assert.match(lookTask('表情 [開心]'), /表情包（開心）/);
  assert.equal(stickerOf({ sub_type: '1' }), true);
  assert.equal(stickerOf({}), false);
  assert.equal(stickerName({ summary: '[动画表情]' }), '', '通用的不算名字');
});

test('FR-28：哪些算表情包：QQ 標成表情包的、任何 GIF；Discord 的自訂表情和貼圖有名字不算、一般 PNG 不算', () => {
  assert.equal(isSticker({ kind: 'image', label: '表情包', type: 'image/png' }), true);
  assert.equal(isSticker({ kind: 'image', label: '圖', type: 'image/gif' }), true);
  assert.equal(isSticker({ kind: 'image', label: 'tenor.gif', type: 'image/gif' }), true);
  assert.equal(isSticker({ kind: 'image', label: '表情 :Hifumi_Yes:', type: 'image/gif' }), false);
  assert.equal(isSticker({ kind: 'image', label: '貼圖 wave', type: 'image/gif' }), false);
  assert.equal(isSticker({ kind: 'image', label: '圖', type: 'image/png' }), false);
  assert.equal(isSticker({ kind: 'audio', label: '表情包', type: 'audio/mpeg' }), false);
});

test('FR-28：小弟交回來的字挑那一句：先找「描述：」，沒有就拿第一行像句子的（跳過標題、圖片連結、檔案說明），太長截短', () => {
  assert.equal(pickDesc('看完了。\n描述：一隻貓翻白眼，字「無語」，表達無言'), '一隻貓翻白眼，字「無語」，表達無言');
  assert.equal(pickDesc('看完了，這張圖裡看到的內容都在下面。\n## 檔案 `D:/wanwan/runtime/pics/1-1.gif`\n![圖](D:/wanwan/runtime/pics/1-1.gif)\n- **一隻柴犬歪頭**，上面寫「蛤？」'), '一隻柴犬歪頭，上面寫「蛤？」');
  assert.equal(pickDesc(`描述：${'很'.repeat(200)}`).length, STICKER.descChars);
  assert.equal(pickDesc(''), '');
  assert.match(lookTask('表情包 狗头'), /^這是群組裡有人發的表情包（狗头）/);
  assert.match(lookTask('表情包'), /表情包或動圖/);
  assert.match(lookTask('圖'), /表情包或動圖/);
});

test('FR-28：看過的表情包記住（照內容雜湊）：下次同一張直接給描述；沒看過的請小弟看（一則最多 2 張）、記下來、照實回報；開關關掉、一天上限到了、小弟沒交回來都不記', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-'));
  const file = path.join(dir, 'stickers.json');
  const asked = [];
  let reply = '描述：一隻貓翻白眼';
  const helper = { ask: async (task, files) => { asked.push(files[0]); return reply; } };
  let on = true;
  const s = createStickers({ file, helper, on: () => on });
  const cat = { kind: 'image', label: '表情包', type: 'image/gif', data: 'Q0FU' };
  const pic = { kind: 'image', label: '圖', type: 'image/png', data: 'UElD' };
  const items = s.known([pic, cat], ['/p/1.png', '/p/2.gif']);
  assert.deepEqual(items, [{ hash: stickerHash(cat), label: '表情包', path: '/p/2.gif', desc: '' }], '一般的圖不算');
  const told = [];
  await s.look(items, (x, desc) => told.push([x.path, desc]));
  assert.deepEqual(asked, ['/p/2.gif']);
  assert.deepEqual(told, [['/p/2.gif', '一隻貓翻白眼']]);
  
  const again = createStickers({ file, helper }).known([cat], ['/p/9.gif']);
  assert.equal(again[0].desc, '一隻貓翻白眼');
  await createStickers({ file, helper }).look(again);
  assert.equal(asked.length, 1, '看過的不再看');
  
  reply = '小弟叫不到（DSH 沒開或出錯：x）';
  const dog = { kind: 'image', label: '表情包', type: 'image/png', data: 'RE9H' };
  const told2 = [];
  await s.look(s.known([dog], ['/p/3.png']), (x, d) => told2.push(d));
  assert.deepEqual(told2, []);
  assert.equal(s.known([dog], ['/p/3.png'])[0].desc, '');
  
  on = false;
  const n = asked.length;
  await s.look(s.known([dog], ['/p/3.png']));
  assert.equal(asked.length, n);
  
  on = true; reply = '描述：好';
  const three = [1, 2, 3].map((i) => ({ kind: 'image', label: '表情包', type: 'image/png', data: `X${i}` }));
  const m = asked.length;
  await s.look(s.known(three, ['/a', '/b', '/c']));
  assert.equal(asked.length - m, 2);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：一天最多請小弟看 dailyMax 張新的表情包，隔天重算', async () => {
  let t = new Date('2026-11-23T10:00:00').getTime();
  let asked = 0;
  const s = createStickers({ file: path.join(os.tmpdir(), `stk-${process.pid}-${Date.now()}.json`), helper: { ask: async () => { asked += 1; return '描述：x'; } }, now: () => t });
  for (let i = 0; i < STICKER.dailyMax + 5; i++) await s.look(s.known([{ kind: 'image', label: '表情包', type: 'image/png', data: `d${i}` }], ['/p']));
  assert.equal(asked, STICKER.dailyMax);
  t += 24 * 3600_000;
  await s.look(s.known([{ kind: 'image', label: '表情包', type: 'image/png', data: 'new' }], ['/p']));
  assert.equal(asked, STICKER.dailyMax + 1);
});

test('FR-28、FR-38：DSH 保留插件連結路徑時也能載入，收件與寫稿共用一份 QQ 表情表',async t=>{
  const {spawnSync}=await import('node:child_process')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-plugin-')),link=path.join(dir,'plugin')
  t.after(()=>{
    if(fs.existsSync(link))fs.unlinkSync(link)
    fs.rmdirSync(dir)
  })
  fs.symlinkSync(path.resolve('dsh-bridge'),link,process.platform==='win32'?'junction':'dir')
  const probe=spawnSync(process.execPath,['--preserve-symlinks','--input-type=module','-e',
    "import './plugin/lib/index.js'; import './plugin/lib/helper.js'; import './plugin/lib/mai.js'"],
    {cwd:dir,encoding:'utf8',timeout:20000})
  assert.equal(probe.status,0,probe.error?.message??probe.stderr)
  const local=await import('../dsh-bridge/lib/stickers.js')
  assert.equal(local.QQ_FACES,QQ_FACES)
})
