
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scenarios, replay } from './replay.js';

const lifetime = 7 * 86400000;
const origins = new WeakMap();
const stages = new Set(['plan', 'then', 'afterKill', 'warm', 'deferred', 'route', 'memory', 'shadow']);
const purposes = new Set(['read', 'export', 'slice', 'feature', 'sample', 'training', 'blind', 'acceptance']);


export function syntheticSource(name) {
  if (typeof name !== 'string' || !Object.hasOwn(scenarios, name)) return null;
  const ticket = Object.freeze({});
  origins.set(ticket, { rows: scenarios[name], used: false, clean: true });
  return ticket;
}


export function inherit(ticket, stage, ...context) {
  const root = origins.get(ticket);
  if (!root?.clean) return null;
  if (!stages.has(stage) || context.some(item => origins.get(item) !== root)) {
    root.clean = false;
    return null;
  }
  const child = Object.freeze({});
  origins.set(child, root);
  return child;
}


function scheduleExpiry(fn, delay) {
  const timer = setTimeout(fn, delay);
  timer.unref();
  return () => clearTimeout(timer);
}


export function openArchive({ dir, enabled, clock = Date.now, schedule = scheduleExpiry, onError = console.error }) {
  const base = path.resolve(dir);
  if (path.dirname(base) !== path.resolve(os.tmpdir()) || !/^au-synthetic-[a-z0-9]{6}$/i.test(path.basename(base))
      || !fs.lstatSync(base).isDirectory()) throw new Error('需使用隔離合成暫存目錄');
  const file = path.join(base, 'synthetic.sqlite');
  const active = new Map();
  let db, cancel, closed = false, failed = false, last = 0;
  const message = '回放時鐘、資料或清理異常，已封鎖讀寫';
  
  function close() {
    if (closed) return;
    closed = true;
    cancel?.();
    active.clear();
    db?.close();
  }
  
  function block() {
    if (!failed) {
      failed = true;
      close();
      onError(message);
    }
    throw new Error(message);
  }
  
  function removeRounds(rows) {
    for (const { id } of rows) {
      const removed = db.prepare('DELETE FROM rounds WHERE id = ?').run(id);
      if (removed.changes !== 1 || db.prepare('SELECT 1 FROM rounds WHERE id = ?').get(id)
          || db.prepare('SELECT 1 FROM copies WHERE id = ?').get(id)) throw new Error(message);
      active.delete(id);
    }
  }
  
  function verify(now, limit = 30) {
    const { n, first } = db.prepare('SELECT count(*) AS n, min(started) AS first FROM rounds').get();
    if (n > limit || first !== null && first <= now - lifetime
        || db.prepare('SELECT 1 FROM rounds WHERE typeof(started) <> ? OR started > ?').get('integer', now)
        || db.prepare('SELECT 1 FROM copies c LEFT JOIN rounds r ON r.id = c.id WHERE r.body IS NULL').get()
        || db.prepare('SELECT at FROM watermark').get()?.at !== now) throw new Error(message);
    return first;
  }
  
  function run(operation) {
    if (failed || closed) throw new Error(message);
    if (!db) return operation(null);
    try {
      const now = clock();
      if (!Number.isSafeInteger(now) || now < last || now > Number.MAX_SAFE_INTEGER - lifetime) throw new Error(message);
      db.exec('BEGIN IMMEDIATE');
      removeRounds(db.prepare('SELECT id FROM rounds WHERE started <= ?').all(now - lifetime));
      if (last !== now) db.prepare('UPDATE watermark SET at = ?').run(now);
      last = now;
      verify(now);
      const result = operation(now);
      const first = verify(now);
      db.exec('COMMIT');
      cancel?.();
      cancel = null;
      if (first !== null) {
        cancel = schedule(() => {
          try { run(() => {}); } catch { /* 公開版省略內部註記 */ }
        }, first + lifetime - now);
      }
      return result;
    } catch {
      
      return block();
    }
  }
  
  function discard(id) {
    removeRounds([{ id }]);
    return false;
  }
  try {
    const exists = fs.existsSync(file);
    if (enabled === true || exists) {
      for (const name of fs.readdirSync(base)) {
        const stat = fs.lstatSync(path.join(base, name));
        if (!['synthetic.sqlite', 'synthetic.sqlite-journal'].includes(name) || !stat.isFile() || stat.nlink !== 1) return block();
      }
      db = new DatabaseSync(file);
      db.exec(`PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;
        PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_size_limit = 0;
        PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF;`);
      if (!exists) db.exec(`
        CREATE TABLE watermark(at INTEGER NOT NULL);
        INSERT INTO watermark VALUES(0);
        CREATE TABLE rounds(id TEXT UNIQUE NOT NULL, started INTEGER NOT NULL, body TEXT);
        CREATE TABLE copies(id TEXT REFERENCES rounds(id) ON DELETE CASCADE, purpose TEXT, body TEXT, PRIMARY KEY(id,purpose));`);
      last = db.prepare('SELECT at FROM watermark').get().at;
      if (!Number.isSafeInteger(last) || last < 0 || db.prepare('PRAGMA quick_check').get().quick_check !== 'ok'
          || db.prepare('PRAGMA foreign_key_check').get()
          || db.prepare('SELECT 1 FROM rounds WHERE started < 0 OR started > ?').get(last)) return block();
      run(() => {
        removeRounds(db.prepare('SELECT id FROM rounds WHERE body IS NULL').all());
        if (db.prepare('SELECT 1 FROM rounds WHERE body IS NULL').get()) throw new Error(message);
      });
    }
  } catch { return block(); }

  return {
    close,
    
    begin(ticket) {
      return run(now => {
        const root = origins.get(ticket);
        if (enabled !== true || !root?.clean || root.used) return null;
        root.used = true;
        removeRounds(db.prepare('SELECT id FROM rounds ORDER BY rowid DESC LIMIT -1 OFFSET 29').all());
        verify(now, 29);
        const id = randomUUID();
        active.set(id, { root, started: now, count: 0 });
        if (db.prepare('INSERT INTO rounds(id,started) VALUES(?,?)').run(id, now).changes !== 1) throw new Error(message);
        return id;
      });
    },
    
    observe(id, ticket) {
      return run(() => {
        const record = active.get(id);
        if (!record) return false;
        if (!record.root.clean || origins.get(ticket) !== record.root || ++record.count > 256) return discard(id);
        return true;
      });
    },
    
    finish(id) {
      return run(() => {
        const record = active.get(id);
        if (!record) return false;
        const { root } = record;
        if (!root.clean || root.rows.length > 256) return discard(id);
        replay(root.rows);
        active.delete(id);
        if (db.prepare('UPDATE rounds SET body = ? WHERE id = ? AND body IS NULL').run(JSON.stringify(root.rows), id).changes !== 1)
          throw new Error(message);
        return true;
      });
    },
    
    read(id, purpose = 'read') {
      return run(now => {
        if (enabled !== true || !purposes.has(purpose) || typeof id !== 'string') return null;
        const row = db.prepare('SELECT body FROM rounds WHERE id = ? AND started > ? AND started <= ?').get(id, now - lifetime, now);
        if (!row?.body) return null;
        if (!Object.values(scenarios).some(rows => JSON.stringify(rows) === row.body)) throw new Error(message);
        const result = replay(JSON.parse(row.body));
        if (purpose !== 'read') db.prepare('INSERT OR IGNORE INTO copies VALUES(?,?,?)').run(id, purpose, row.body);
        return result;
      });
    },
    
    reviewed(id) {
      run(() => {
        db?.prepare("DELETE FROM copies WHERE id = ? AND purpose = 'blind'").run(id);
        if (db?.prepare("SELECT 1 FROM copies WHERE id = ? AND purpose = 'blind'").get(id)) throw new Error(message);
      });
    },
    
    size() {
      return run(() => db?.prepare('SELECT count(*) AS n FROM rounds').get().n ?? 0);
    },
  };
}
