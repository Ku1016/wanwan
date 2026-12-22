


import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TURN = {
  python: 'C:/Users/User1/dsh-mcp/omni-venv/Scripts/python.exe',
  script: path.join(ROOT, 'scripts', 'smart_turn.py'),
  model: path.join(BRIDGE_DIR, 'models', 'smart-turn-v3.2-cpu.onnx'),
  timeoutMs: 400, 
  done: 0.5, 
};


export function createTurn({ python = TURN.python, script = TURN.script, model = TURN.model, timeoutMs = TURN.timeoutMs, spawnFn = spawn, exists = fs.existsSync, log = () => {} } = {}) {
  let child = null, ready = null, up = false, off = false, retryAt = 0, seq = 0, buf = ''; 
  const waiting = new Map(); 
  
  function start() {
    if (ready) return ready;
    if (Date.now() < retryAt) return Promise.resolve(false);
    if (!exists(model)) { if (!off) log(`🎧 講完沒的判斷模型不在（${model}），照舊只看字`); off = true; return Promise.resolve(false); }
    ready = new Promise((resolve) => {
      try { child = spawnFn(python, [script, model], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (err) { log(`🎧 講完沒的判斷開不起來：${err.message}`); ready = null; resolve(false); return; }
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line === 'ready') { up = true; resolve(true); continue; }
          const [id, val, ...rest] = line.split(' ');
          const done = waiting.get(id);
          if (!done) continue;
          waiting.delete(id);
          if (val === 'err') { log(`🎧 講完沒判斷不了：${rest.join(' ').slice(0, 120)}`); done(null); } else done(Number.isFinite(Number(val)) ? Number(val) : null);
        }
      });
      child.stderr.on('data', () => {}); 
      child.stdin.on('error', () => {}); 
      const gone = (why) => { log(`🎧 講完沒的判斷程序停了（${why}），下次問再開`); child = null; ready = null; up = false; buf = ''; retryAt = Date.now() + 60_000; for (const r of waiting.values()) r(null); waiting.clear(); resolve(false); };
      child.on('error', (err) => gone(err.message));
      child.on('exit', (code) => gone(`結束碼 ${code}`));
    });
    return ready;
  }
  
  async function ask(wav) {
    if (!up || !child) { start(); return null; }
    const id = String(++seq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, timeoutMs);
      waiting.set(id, (v) => { clearTimeout(timer); resolve(v); });
      try { child.stdin.write(`${id} ${Buffer.from(wav).toString('base64')}\n`); } catch { waiting.delete(id); clearTimeout(timer); resolve(null); }
    });
  }
  return { ask, warm: start, close: () => { try { child?.kill(); } catch { /* 公開版省略內部註記 */ } child = null; ready = null; up = false; } };
}
