

import fs from 'node:fs';

export const MOD_LOG = 'D:\\wanwan\\amongus\\game\\BepInEx\\LogOutput.log';
const HEAD_BYTES = 4 * 1024 * 1024; 
const BOOT = '[Message: Preloader] BepInEx '; 
const TRAMPOLINE = 'Exception in IL2CPP-to-Managed trampoline, not passing it to il2cpp: ';
const PANEL = 'Neuro.Goals.Vitals';





export function modLoadReport(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const boot = lines.findLastIndex(l => l.startsWith(BOOT));
  const entries = [];
  for (const line of lines.slice(Math.max(0, boot))) {
    const m = /^\[(\w+)\s*:\s*([^\]]+)\] ?(.*)$/.exec(line);
    if (m) entries.push({ level: m[1], from: m[2].trim(), text: m[3], more: [] });
    else if (entries.length) entries.at(-1).more.push(line);
  }
  const out = { plugin: null, done: false, registered: [], failed: [], loadError: null, panel: 'unknown', panelError: null, errors: [] };
  const seen = new Map();
  let mounted = false;
  for (const e of entries) {
    let m;
    if ((m = /^Loading \[Neuro (\S+)\]/.exec(e.text))) out.plugin = m[1]; 
    else if (e.text === 'Chainloader startup complete') out.done = true;
    else if ((m = /^Registered mono type (Neuro\.\S+) in il2cpp domain/.exec(e.text))) out.registered.push(m[1]);
    else if ((m = /^Failed to register (Neuro\.[^:\s]+): ?(.*)/.exec(e.text))) out.failed.push({ type: m[1], why: m[2] });
    else if ((m = /^Error loading \[Neuro \S+\]: ?(.*)/.exec(e.text))) out.loadError = m[1];
    else if (e.from === 'Neuro' && e.text.startsWith('[面板] 遊戲面板掛上了')) mounted = true;
    else if (e.from === 'Neuro' && e.text.startsWith('[面板] 遊戲面板沒掛上')) out.panelError = e.text.slice(e.text.indexOf('：') + 1);
    else if (['Error', 'Fatal'].includes(e.level) && (e.from === 'Neuro' || [e.text, ...e.more].some(l => l.includes('Neuro.')))) {
      const why = e.text.replace(TRAMPOLINE, '');
      const where = /at (Neuro\.[\w.+<>|]+)\(/.exec(e.more.find(l => /^\s+at Neuro\./.test(l)) ?? '')?.[1] ?? '';
      const key = why + '|' + where;
      if (!seen.has(key)) { seen.set(key, { why, where, n: 0 }); out.errors.push(seen.get(key)); }
      seen.get(key).n++;
    }
  }
  out.panel = out.panelError != null || out.failed.some(f => f.type === PANEL) || /Vitals/.test(out.loadError ?? '') ? 'failed'
    : mounted ? 'mounted' : out.registered.includes(PANEL) ? 'registered' : 'unknown';
  return out;
}


function lastBoot(fd, size) {
  const mark = Buffer.from('\n' + BOOT), step = 1 << 20, buf = Buffer.allocUnsafe(step + mark.length);
  let at = 0;
  for (let pos = 0; pos < size; pos += step) {
    const part = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, pos));
    for (let i = part.indexOf(mark); i !== -1; i = part.indexOf(mark, i + 1)) at = pos + i + 1;
  }
  return at;
}

let last = { key: '', value: null };


export function readModLog(file = MOD_LOG) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { return e.code === 'ENOENT' ? { state: 'none' } : { state: 'unreadable', why: e.message }; }
  const key = `${file}|${stat.mtimeMs}|${stat.size}`;
  if (last.key === key) return last.value;
  let text, from = 0;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      if (stat.size > HEAD_BYTES) from = lastBoot(fd, stat.size); 
      const buf = Buffer.allocUnsafe(Math.min(stat.size - from, HEAD_BYTES));
      text = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from)).toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) { return { state: 'unreadable', why: e.message }; }
  last = { key, value: { state: 'read', at: stat.mtimeMs, cut: stat.size - from > HEAD_BYTES, ...modLoadReport(text) } };
  return last.value;
}
