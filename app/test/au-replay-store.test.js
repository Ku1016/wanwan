
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openArchive, syntheticSource, inherit } from '../src/au/replay-store.js';

const week = 7 * 86400000;
const uses = ['read', 'export', 'slice', 'feature', 'sample', 'training', 'blind', 'acceptance'];

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-synthetic-'));
  let now = 1000, handle, db, errors = 0;
  const opts = { dir, clock: () => now, onError: () => errors++, schedule(fn, delay) {
    handle = { fn, delay };
    return () => { handle = null; };
  } };
  t.after(() => { db?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return {
    dir, file: path.join(dir, 'synthetic.sqlite'), errors: () => errors, advance: ms => { now += ms; },
    timer: () => handle,
    open(enabled) { db?.close(); db = openArchive({ ...opts, enabled }); return db; },
  };
}

function counts(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return ['rounds','copies'].map(table => db.prepare('SELECT count(*) AS n FROM ' + table).get().n); }
  finally { db.close(); }
}

function save(db, name = 'kill') {
  const id = db.begin(syntheticSource(name));
  assert.ok(id);
  assert.equal(db.finish(id), true);
  return id;
}

test('FR-32：缺設定、關閉、未知開關、未知來源、偽造自主標籤不錄', t => {
  const h = setup(t);
  for (const enabled of [undefined, null, false, 1, 'true', {}]) {
    const db = h.open(enabled);
    assert.equal(db.begin(syntheticSource('kill')), null);
    assert.deepEqual(fs.readdirSync(h.dir), []);
  }
  const db = h.open(true);
  for (const origin of [undefined, null, 'game', { autonomous: true }, structuredClone(syntheticSource('kill')), syntheticSource('other')]) {
    assert.equal(db.begin(origin), null);
  }
  assert.equal(db.size(), 0);
});

test('FR-32、D-13：私訊、群聊、心裡話、轉交、直接呼叫、預約及衍生資料整局捨棄，兩種交代零還原', t => {
  const h = setup(t), db = h.open(true);
  for (const value of ['秘密甲-電力室-對象甲', '秘密乙-通風口-對象乙']) {
    for (const stage of ['plan','then','afterKill','warm','deferred','route','memory','shadow']) {
      for (const channel of ['dm','group','thought','forward','direct','unknown']) {
        const source = syntheticSource('kill'), id = db.begin(source);
        const derived = inherit(inherit(source, 'plan'), stage);
        assert.equal(db.observe(id, derived), true);
        const tainted = inherit(derived, stage, { channel, value, then: value, target: value });
        assert.equal(tainted, null);
        assert.equal(db.observe(id, tainted), false);
        assert.equal(db.finish(id), false);
        assert.equal(db.read(id), null);
        assert.equal(db.size(), 0);
      }
    }
  }
  const src = syntheticSource('door'), id = db.begin(src);
  assert.equal(db.observe(id, syntheticSource('door')), false, '不同局來源不可拼接');
  assert.equal(db.finish(id), false);
  const full = syntheticSource('task'), cap = db.begin(full);
  for (let i = 0; i < 300; i++) db.observe(cap, full);
  assert.equal(db.finish(cap), false);
  db.close();
  assert.deepEqual(counts(h.file), [0, 0]);
  assert.deepEqual(fs.readdirSync(h.dir), ['synthetic.sqlite']);
  const raw = fs.readFileSync(h.file);
  for (const s of ['秘密甲', '秘密乙', 'target', 'then', 'afterKill', 'warm', 'shadow']) assert.equal(raw.includes(s), false);
  assert.equal(h.errors(), 0);
});

test('FR-32：乾淨接續只交付一次、不可重啟接續，重開不延長最早收錄時間，未定案不落內容', t => {
  const h = setup(t);
  let db = h.open(true);
  const src = syntheticSource('kill'), id = db.begin(src);
  assert.equal(db.observe(id, inherit(inherit(src, 'plan'), 'then')), true);
  assert.equal(db.read(id), null);
  assert.equal(fs.readFileSync(h.file).includes('target'), false);
  h.advance(2000);
  assert.equal(db.finish(id), true);
  assert.equal(db.finish(id), false);
  assert.equal(db.begin(src), null);
  const unfinished = db.begin(syntheticSource('door'));
  assert.equal(db.size(), 2);
  db = h.open(true);
  assert.equal(db.size(), 1);
  assert.equal(db.finish(unfinished), false);
  assert.equal(db.read(id).stepMs, 60);
  assert.equal(h.timer().delay, week - 2000);
  h.advance(week - 2000);
  db = h.open(false);
  assert.equal(db.size(), 0);
  db.close();
  assert.deepEqual(counts(h.file), [0, 0]);
});

test('FR-32：第 31 局含未完成者先騰出名額，連副本一起清掉，同毫秒仍以收錄順序為準', t => {
  const h = setup(t), db = h.open(true);
  const keys = Array.from({ length: 30 }, () => save(db));
  for (const purpose of uses) assert.ok(db.read(keys[0], purpose));
  assert.ok(db.begin(syntheticSource('task')));
  assert.equal(db.size(), 30);
  assert.equal(db.read(keys[0]), null);
  assert.ok(db.read(keys[1]));
  db.close();
  assert.deepEqual(counts(h.file), [30, 0]);
});

test('FR-32：無新局仍主動清掉原件、暫存與所有副本，盲評提前結束即刪，關閉也不展延', t => {
  const h = setup(t);
  let db = h.open(true);
  const id = save(db);
  h.advance(week - 1);
  for (const purpose of uses) assert.ok(db.read(id, purpose));
  db.reviewed(id);
  db.close();
  assert.deepEqual(counts(h.file), [1, uses.length - 2]);
  db = h.open(false);
  assert.equal(db.read(id, 'blind'), null);
  assert.equal(h.timer().delay, 1);
  h.advance(1);
  h.timer().fn();
  assert.equal(h.timer(), null);
  db.close();
  assert.deepEqual(counts(h.file), [0, 0]);
  assert.equal(fs.readFileSync(h.file).includes('target'), false);
});

test('FR-32：讀取、匯出、衍生、訓練與驗收各自重查期限，局末到期即丟棄', t => {
  for (const purpose of uses) {
    const h = setup(t), db = h.open(true), id = save(db), open = db.begin(syntheticSource('task'));
    assert.ok(db.read(id, purpose));
    h.advance(week);
    assert.equal(db.read(id, purpose), null, purpose);
    assert.equal(db.finish(open), false);
    assert.equal(db.size(), 0);
  }
});

test('FR-32：時鐘回退、無效時間與實際清理失敗都封鎖後續讀寫並提示', t => {
  for (const bad of [-1, NaN, Infinity]) {
    const h = setup(t), db = h.open(true), id = save(db);
    h.advance(bad);
    assert.throws(() => db.read(id), /封鎖/);
    assert.throws(() => db.begin(syntheticSource('kill')), /封鎖/);
    assert.equal(h.errors(), 1);
  }
  const h = setup(t), db = h.open(true);
  save(db);
  db.close();
  h.advance(-1);
  assert.throws(() => h.open(true), /封鎖/);
  const b = setup(t);
  let broken = b.open(true);
  const key = save(broken);
  broken.close();
  const file = new DatabaseSync(b.file);
  file.exec("CREATE TRIGGER denied BEFORE DELETE ON rounds BEGIN SELECT RAISE(FAIL, 'synthetic'); END");
  file.close();
  broken = b.open(true);
  b.advance(week);
  b.timer().fn();
  assert.equal(b.errors(), 1);
  assert.throws(() => broken.read(key), /封鎖/);
  assert.throws(() => broken.begin(syntheticSource('door')), /封鎖/);
});

test('FR-32：只進入上下文也會污染原始來源，衍生前後與未申報來源均無法繞過', t => {
  const h = setup(t), db = h.open(true);
  for (const channel of ['私訊','群聊','直接呼叫','轉交','心裡話']) {
    for (const value of ['合成甲', '合成乙']) {
      const root = syntheticSource('kill'), id = db.begin(root);
      const then = inherit(root, 'then');
      assert.equal(db.observe(id, then), true);
      assert.equal(inherit(then, 'memory', { channel, value }), null);
      assert.equal(db.finish(id), false);
      assert.equal(db.begin(then), null);
    }
  }
  assert.equal(db.size(), 0);
  db.close();
  assert.deepEqual(counts(h.file), [0,0]);
});

test('FR-32：相同目錄不接受第二個寫入者干預未完成局，毀損時封鎖不交出內容', t => {
  const h = setup(t), db = h.open(true), id = db.begin(syntheticSource('kill'));
  assert.throws(() => openArchive({ dir: h.dir, enabled: true, clock: () => 1000, onError() {} }).close(), /封鎖/);
  assert.equal(db.finish(id), true);
  db.close();
  const file = new DatabaseSync(h.file);
  file.prepare("UPDATE rounds SET body = '[]'").run();
  file.close();
  const damaged = h.open(true);
  assert.throws(() => damaged.read(id), /封鎖/);
  assert.throws(() => damaged.read(id, 'export'), /封鎖/);
});


function inject(h, sql) {
  const file = new DatabaseSync(h.file);
  try { file.exec(sql); } finally { file.close(); }
}

test('FR-32：滿七天刪除靜默失敗，所有取用通道、背景清理和重啟都封鎖', t => {
  for (const purpose of [...uses, 'timer', 'restart']) {
    const h = setup(t);
    let db = h.open(true);
    const id = save(db);
    db.read(id, 'blind');
    db.close();
    inject(h, "CREATE TRIGGER ignore_expiry BEFORE DELETE ON rounds BEGIN SELECT RAISE(IGNORE); END");
    if (purpose !== 'restart') db = h.open(true);
    h.advance(week);
    if (purpose === 'restart') assert.throws(() => h.open(false), /封鎖/);
    else if (purpose === 'timer') h.timer().fn();
    else assert.throws(() => db.read(id, purpose), /封鎖/);
    assert.equal(h.errors(), 1, purpose);
    assert.equal(h.timer(), null);
    assert.throws(() => db.read(id), /封鎖/);
    assert.throws(() => db.begin(syntheticSource('door')), /封鎖/);
    assert.deepEqual(counts(h.file), [1,1], '交易回滾，沒有任何新副本');
  }
});

test('FR-32：第 31 局前確認指定舊局與副本真的消失，不接受靜默略過或刪完補回', t => {
  for (const trigger of [
    'BEFORE DELETE ON rounds BEGIN SELECT RAISE(IGNORE); END',
    'AFTER DELETE ON rounds BEGIN INSERT INTO rounds VALUES(OLD.id,OLD.started,OLD.body); END',
    'BEFORE DELETE ON copies BEGIN SELECT RAISE(IGNORE); END',
  ]) {
    const h = setup(t);
    let db = h.open(true);
    const oldest = save(db);
    db.read(oldest, 'export');
    for (let n = 1; n < 30; n++) save(db);
    db.close();
    inject(h, 'CREATE TRIGGER interfere ' + trigger);
    db = h.open(true);
    assert.throws(() => db.begin(syntheticSource('task')), /封鎖/);
    assert.equal(h.errors(), 1);
    assert.deepEqual(counts(h.file), [30,1]);
  }
});

test('FR-32：盲評、污染捨棄及未完成局清理未生效也立即封鎖', t => {
  for (const action of ['blind', 'discard', 'restart']) {
    const h = setup(t);
    let db = h.open(true);
    const id = save(db);
    db.read(id, 'blind');
    if (action === 'restart') db.begin(syntheticSource('door'));
    db.close();
    const table = action === 'blind' ? 'copies' : 'rounds';
    inject(h, 'CREATE TRIGGER ignored BEFORE DELETE ON ' + table + ' BEGIN SELECT RAISE(IGNORE); END');
    if (action === 'restart') assert.throws(() => h.open(true), /封鎖/);
    else {
      db = h.open(true);
      if (action === 'blind') assert.throws(() => db.reviewed(id), /封鎖/);
      else assert.throws(() => db.observe(db.begin(syntheticSource('task')), null), /封鎖/);
    }
    assert.equal(h.errors(), 1);
    assert.equal(h.timer(), null);
  }
});
