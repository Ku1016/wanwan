
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modLoadReport, readModLog } from '../src/au/modlog.js';
import panel, { modBlock } from '../workbench/modules/au.js';

const HEAD = [
  '[Message: Preloader] BepInEx 6.0.0-be.793 - Among Us (2000/1/1 上午 12:00:00)',
  '[Info   :   BepInEx] 2 plugins to load',
  '[Info   :   BepInEx] Loading [Reactor 2.5.1]',
  '[Info   :Il2CppInterop] Registered mono type Reactor.Utilities.Dispatcher in il2cpp domain',
  '[Info   :   BepInEx] Loading [Neuro 1.0.0-dev]',
  '[Warning:Il2CppInterop] Method System.Collections.IEnumerator CoVoteFor(MeetingHud, PlayerVoteArea) on type Neuro.Impostor.MeetingHandler has unsupported return type System.Collections.IEnumerator',
  '[Info   :Il2CppInterop] Registered mono type Neuro.Goals.GoalHandler in il2cpp domain',
  '[Info   :Il2CppInterop] Registered mono type Neuro.Goals.GoalServer in il2cpp domain',
];

const BROKEN = [...HEAD,
  '[Warning:   Reactor] Failed to register Neuro.Goals.Vitals: System.NullReferenceException: Object reference not set to an instance of an object.',
  '   at Il2CppInterop.Runtime.Injection.ClassInjector.ConvertMethodInfo(MethodInfo monoMethod, INativeClassStruct declaringClass) in /x/ClassInjector.cs:line 665',
  '[Info   :Il2CppInterop] Registered mono type Neuro.Cursor.InGameCursor in il2cpp domain',
  '[Info   :     Neuro] [目標] 入口開在 127.0.0.1:6970',
  '[Error  :   BepInEx] Error loading [Neuro 1.0.0-dev]: System.ArgumentException: Vitals does not have a corresponding IL2CPP class pointer',
  '   at Neuro.NeuroPlugin.AddFullComponents() in D:\\x\\Neuro\\NeuroPlugin.cs:line 43',
  '[Message:   BepInEx] Chainloader startup complete',
  '[Error  :     Unity] Exception in IL2CPP-to-Managed trampoline, not passing it to il2cpp: System.IndexOutOfRangeException: Index was outside the bounds of the array.',
  '   at Neuro.Communication.AmongUsAI.CommunicationHandler.FixedUpdate() in Neuro\\Communication\\AmongUsAI\\CommunicationHandler.cs:line 66',
  'Stack trace:',
  '[Error  :Il2CppInterop] Exception in IL2CPP-to-Managed trampoline, not passing it to il2cpp: System.Collections.Generic.KeyNotFoundException: The given key \'Cursor\' was not present in the dictionary.',
  '   at System.Collections.Generic.Dictionary`2.get_Item(TKey key)',
  '   at Neuro.Cursor.InGameCursor.Awake() in D:\\x\\Neuro\\Cursor\\InGameCursor.cs:line 56',
  '[Error  :     Unity] Exception in IL2CPP-to-Managed trampoline, not passing it to il2cpp: System.IndexOutOfRangeException: Index was outside the bounds of the array.',
  '   at Neuro.Communication.AmongUsAI.CommunicationHandler.FixedUpdate() in Neuro\\Communication\\AmongUsAI\\CommunicationHandler.cs:line 66',
  '[Error  :     Unity] Network > EOSManager > DeviceId access credentials not found on the local device.',
].join('\r\n');
const REGISTERED = [...HEAD,
  '[Info   :Il2CppInterop] Registered mono type Neuro.Goals.Vitals in il2cpp domain',
  '[Info   :     Neuro] [目標] 入口開在 127.0.0.1:6970',
];
const HEALTHY = [...REGISTERED, '[Info   :     Neuro] [面板] 遊戲面板掛上了', '[Message:   BepInEx] Chainloader startup complete'].join('\n');


function game(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wan-au-mod-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bep = path.join(dir, 'game', 'BepInEx');
  fs.mkdirSync(path.join(bep, 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'builds'));
  const dll = (file, text, at) => { fs.writeFileSync(file, text); fs.utimesSync(file, at, at); };
  return { log: path.join(bep, 'LogOutput.log'), plugin: (text, at) => dll(path.join(bep, 'plugins', 'Neuro.dll'), text, at), full: (text, at) => dll(path.join(dir, 'builds', 'Neuro.full.dll'), text, at) };
}
const cell = (block, label) => block.items.find(i => i.label === label);

test('FR-32：面板類別註冊失敗、外掛載入中斷的那種紀錄——載入流程有跑完也不算正常，堆疊併進同一筆，同一種錯併成一筆', () => {
  const r = modLoadReport(BROKEN);
  assert.equal(r.plugin, '1.0.0-dev');
  assert.equal(r.done, true, '「Chainloader startup complete」照樣出現');
  assert.deepEqual(r.failed, [{ type: 'Neuro.Goals.Vitals', why: 'System.NullReferenceException: Object reference not set to an instance of an object.' }]);
  assert.match(r.loadError, /^System\.ArgumentException: Vitals does not have a corresponding IL2CPP class pointer/);
  assert.equal(r.panel, 'failed');
  assert.deepEqual(r.registered, ['Neuro.Goals.GoalHandler', 'Neuro.Goals.GoalServer', 'Neuro.Cursor.InGameCursor'], '別人的元件（Reactor）不算');
  assert.deepEqual(r.errors, [
    { why: 'System.IndexOutOfRangeException: Index was outside the bounds of the array.', where: 'Neuro.Communication.AmongUsAI.CommunicationHandler.FixedUpdate', n: 2 },
    { why: 'System.Collections.Generic.KeyNotFoundException: The given key \'Cursor\' was not present in the dictionary.', where: 'Neuro.Cursor.InGameCursor.Awake', n: 1 },
  ], '遊戲自己的錯（EOSManager）不算；註冊器略過方法的警告也不算');
});

test('FR-32：面板要模組自己回報掛上了才算掛上；只有註冊成功（舊模組）另外標；沒掛上的回報算失敗', () => {
  assert.equal(modLoadReport(HEALTHY).panel, 'mounted');
  assert.deepEqual([modLoadReport(HEALTHY).failed, modLoadReport(HEALTHY).loadError, modLoadReport(HEALTHY).errors], [[], null, []]);
  assert.equal(modLoadReport(REGISTERED.join('\n')).panel, 'registered');
  assert.equal(modLoadReport(REGISTERED.join('\n')).done, false, '還沒看到載入流程跑完');
  assert.equal(modLoadReport(HEAD.join('\n')).panel, 'unknown');
  const caught = modLoadReport([...REGISTERED, '[Error  :     Neuro] [面板] 遊戲面板沒掛上，其他功能照常：System.Exception: x', '[Message:   BepInEx] Chainloader startup complete'].join('\n'));
  assert.equal(caught.panel, 'failed');
  assert.equal(caught.panelError, 'System.Exception: x');
  assert.equal(caught.loadError, null, '面板沒掛上不再讓外掛載入中斷');
  assert.deepEqual(caught.errors, [], '已經算在面板那一格，不重複列');
  assert.deepEqual(modLoadReport(''), { plugin: null, done: false, registered: [], failed: [], loadError: null, panel: 'unknown', panelError: null, errors: [] });
});

test('FR-32：同一個檔裡有兩次啟動時只看最後一次', () => {
  assert.equal(modLoadReport(BROKEN + '\n' + HEALTHY).panel, 'mounted');
  assert.equal(modLoadReport(BROKEN + '\n' + HEALTHY).loadError, null);
  assert.equal(modLoadReport(HEALTHY + '\n' + BROKEN).panel, 'failed');
});

test('FR-32：讀紀錄檔——沒有檔、讀得到；檔案變了會重讀', t => {
  const g = game(t);
  assert.deepEqual(readModLog(g.log), { state: 'none' });
  fs.writeFileSync(g.log, HEALTHY);
  const first = readModLog(g.log);
  assert.equal(first.state, 'read');
  assert.equal(first.panel, 'mounted');
  assert.equal(first.cut, false);
  assert.equal(first.at, fs.statSync(g.log).mtimeMs);
  fs.writeFileSync(g.log, BROKEN);
  assert.equal(readModLog(g.log).panel, 'failed');
});

test('FR-32：紀錄檔讀不到時講清楚原因，不丟錯、也不說成還沒有；讀完或讀到一半出錯都要關檔', t => {
  const g = game(t), odd = g.log + '\0', ctx = { auModLog: g.log };
  assert.equal(readModLog(odd).state, 'unreadable', '連檔案在不在都問不到');
  fs.writeFileSync(g.log, HEALTHY);
  const closed = t.mock.method(fs, 'closeSync');
  for (const step of ['openSync', 'readSync']) {
    const broken = t.mock.method(fs, step, () => { throw Object.assign(new Error('EBUSY: 檔案被鎖住'), { code: 'EBUSY' }); });
    assert.deepEqual(readModLog(g.log), { state: 'unreadable', why: 'EBUSY: 檔案被鎖住' }, step);
    const block = modBlock(ctx);
    assert.deepEqual([block.auMod.bad, block.items], [false, [{ label: '遊戲的載入紀錄', value: '讀不到', tone: 'warn', note: 'EBUSY: 檔案被鎖住' }]], step);
    broken.mock.restore();
  }
  assert.equal(closed.mock.callCount(), 2, '打得開、讀到一半出錯的那兩次要關檔');
  assert.equal(readModLog(g.log).panel, 'mounted', '讀不到的結果不能留著當成讀過了');
  assert.equal(closed.mock.callCount(), 3);
});

test('FR-32：Fatal 等級的錯也算；只有載入中斷那一行提到面板類別時，面板算沒掛上', () => {
  assert.deepEqual(modLoadReport(HEALTHY + '\n[Fatal  :     Neuro] System.Exception: 很嚴重').errors, [{ why: 'System.Exception: 很嚴重', where: '', n: 1 }]);
  const stopped = modLoadReport([...HEAD, '[Error  :   BepInEx] Error loading [Neuro 1.0.0-dev]: System.ArgumentException: Vitals does not have a corresponding IL2CPP class pointer'].join('\n'));
  assert.deepEqual([stopped.failed, stopped.panel], [[], 'failed']);
  assert.equal(modLoadReport([...HEAD, '[Error  :   BepInEx] Error loading [Neuro 1.0.0-dev]: System.Exception: 別的原因'].join('\n')).panel, 'unknown', '跟面板無關的中斷不亂猜');
});

test('FR-32：很長的紀錄裡，啟動那一行剛好跨在分段讀取的交界也找得到', t => {
  const g = game(t), first = Buffer.from(BROKEN + '\n');
  for (const before of [1, 10, 30]) { 
    const pad = Buffer.alloc((5 << 20) - before - first.length, 'x');
    pad[pad.length - 1] = 10;
    fs.writeFileSync(g.log, Buffer.concat([first, pad, Buffer.from(HEALTHY + '\n')]));
    const r = readModLog(g.log);
    assert.deepEqual([r.panel, r.loadError, r.cut], ['mounted', null, false], `交界前 ${before} 個位元組`);
  }
});

test('FR-32：工作台的模組載入狀態——還沒有紀錄、載入有錯（標成要提到最上面）、正常', t => {
  const g = game(t), ctx = { auModLog: g.log };
  const none = modBlock(ctx);
  assert.equal(none.auMod.bad, false);
  assert.equal(cell(none, '遊戲的載入紀錄').value, '還沒有');
  fs.writeFileSync(g.log, BROKEN);
  const bad = modBlock(ctx);
  assert.equal(bad.type, 'cards');
  assert.equal(bad.auMod.bad, true);
  assert.deepEqual([cell(bad, '她的模組').value, cell(bad, '她的模組').tone], ['載入中斷', 'bad']);
  assert.match(cell(bad, '她的模組').note, /Vitals does not have a corresponding IL2CPP class pointer.*Neuro 1\.0\.0-dev，3 個元件註冊成功/);
  assert.deepEqual([cell(bad, '遊戲面板').value, cell(bad, '遊戲面板').tone], ['沒掛上', 'bad']);
  assert.match(cell(bad, '遊戲面板').note, /NullReferenceException/);
  assert.equal(cell(bad, '另外出的錯').value, '3 次');
  assert.match(cell(bad, '另外出的錯').note, /CommunicationHandler\.FixedUpdate（2 次）；Neuro\.Cursor\.InGameCursor\.Awake（1 次）/);
  fs.writeFileSync(g.log, HEALTHY + '\n');
  const ok = modBlock(ctx);
  assert.equal(ok.auMod.bad, false);
  assert.deepEqual([cell(ok, '她的模組').value, cell(ok, '她的模組').tone], ['載入正常', 'ok']);
  assert.deepEqual([cell(ok, '遊戲面板').value, cell(ok, '遊戲面板').tone], ['掛上了', 'ok']);
  assert.equal(cell(ok, '另外出的錯'), undefined);
  assert.equal(cell(ok, '下次啟動'), undefined, '沒有外掛檔可比時不提');
});

test('FR-32：遊戲剛開、紀錄還在寫時不說沒載入；載入流程跑完還沒看到她的模組才算；模組自己回報面板沒掛上時帶原因、排到最上面', t => {
  const g = game(t), ctx = { auModLog: g.log };
  fs.writeFileSync(g.log, HEAD.slice(0, 3).join('\n'));
  const early = modBlock(ctx);
  assert.deepEqual([cell(early, '她的模組').value, cell(early, '她的模組').tone, early.auMod.bad], ['還在載入，或紀錄不完整', 'warn', false]);
  fs.writeFileSync(g.log, [...HEAD.slice(0, 4), '[Message:   BepInEx] Chainloader startup complete'].join('\n'));
  const absent = modBlock(ctx);
  assert.deepEqual([cell(absent, '她的模組').value, cell(absent, '她的模組').tone, absent.auMod.bad], ['這次沒有載入', 'bad', true]);
  fs.writeFileSync(g.log, [...REGISTERED, '[Error  :     Neuro] [面板] 遊戲面板沒掛上，其他功能照常：System.Exception: 壞了', '[Message:   BepInEx] Chainloader startup complete'].join('\n'));
  const caught = modBlock(ctx);
  assert.deepEqual([cell(caught, '她的模組').value, cell(caught, '遊戲面板').value, cell(caught, '遊戲面板').note, caught.auMod.bad], ['載入正常', '沒掛上', 'System.Exception: 壞了', true]);
});

test('FR-32：啟動來源跟遊戲裡的外掛不同時，提醒上面是舊模組的紀錄；一樣就不提', t => {
  const g = game(t), ctx = { auModLog: g.log }, at = new Date('2000-01-01T00:00:00Z');
  fs.writeFileSync(g.log, HEALTHY);
  g.plugin('舊的', at); g.full('舊的', new Date('2000-01-02T00:00:00Z'));
  assert.equal(cell(modBlock(ctx), '下次啟動'), undefined, '內容一樣，時間不同不算');
  g.full('新的', at);
  assert.equal(cell(modBlock(ctx), '下次啟動').value, '會換成新模組', '內容不同，大小和時間一樣也看得出來');
  g.full('舊的', at);
  assert.equal(cell(modBlock(ctx), '下次啟動'), undefined);
  g.plugin('換了', at);
  assert.equal(cell(modBlock(ctx), '下次啟動').value, '會換成新模組', '同一個檔原地換了內容、大小和時間都沒變，也看得出來');
});

test('FR-32：別的外掛載入出錯不算她的；很長的紀錄只看最後一次啟動那一段', t => {
  for (const name of ['NeuroOther 2', 'Neuro Tools 1.0']) {
    const other = modLoadReport(HEALTHY + `\n[Info   :   BepInEx] Loading [${name}]\n[Error  :   BepInEx] Error loading [${name}]: System.Exception: 別人的`);
    assert.deepEqual([other.plugin, other.loadError, other.panel], ['1.0.0-dev', null, 'mounted'], name);
  }
  const spaced = '[Message:  Preloader] BepInEx 6 - 別的寫法（多一個空白）\n';
  assert.equal(modLoadReport(BROKEN + '\n' + spaced + HEALTHY.split('\n').slice(1).join('\n')).panel, 'failed', '不是 BepInEx 固定寫法的那一行不算新的一次啟動');
  const g = game(t), filler = '[Message:     Unity] 一行不相干的紀錄\n'.repeat(120_000);
  assert.ok(Buffer.byteLength(filler) > 4 * 1024 * 1024);
  fs.writeFileSync(g.log, BROKEN + '\n' + filler + HEALTHY + '\n');
  const appended = readModLog(g.log);
  assert.deepEqual([appended.panel, appended.loadError, appended.cut], ['mounted', null, false], '第二次啟動在 4 MB 之後也找得到');
  fs.writeFileSync(g.log, HEALTHY + '\n' + filler + '[Error  :     Neuro] 很後面的錯\n');
  const long = readModLog(g.log);
  assert.deepEqual([long.panel, long.cut, long.errors], ['mounted', true, []], '只有一次啟動：看開頭 4 MB，後面的沒看到要標出來');
  fs.writeFileSync(g.log, BROKEN + '\n' + filler + spaced + HEALTHY.split('\n').slice(1).join('\n') + '\n');
  assert.equal(readModLog(g.log).panel, 'failed', '長的紀錄認啟動那一行的規則跟短的一樣');
});

test('FR-32：測試和不是真的工作台時不讀遊戲的紀錄，原本的區塊不變；給了紀錄檔才多最後一塊', t => {
  const g = game(t);
  assert.equal(modBlock({ bridgeDir: '' }), null);
  const base = { bridgeDir: path.dirname(g.log), readTail: () => [] };
  const plain = panel.data(base).blocks;
  assert.equal(plain.some(b => b.auMod), false);
  const withLog = panel.data({ ...base, auModLog: g.log }).blocks;
  assert.deepEqual(withLog.slice(0, -1), plain);
  assert.equal(withLog.at(-1).title, '模組載入狀態');
});
