

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';


export const pct = (xs, p) => { const a = xs.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)] : null; };



const count = (rows, kind) => rows.filter((r) => r.kind === kind).length;
const tally = (xs) => xs.reduce((o, x) => ({ ...o, [x]: (o[x] ?? 0) + 1 }), {});
export function summarize(rows) {
  const turns = rows.filter((r) => r.kind === 'turn');
  const stage = (k) => ({ p50: pct(turns.map((r) => r[k]), 50), p95: pct(turns.map((r) => r[k]), 95) });
  const stops = rows.filter((r) => r.kind === 'stop'), ms = stops.map((r) => r.ms);
  const resumes = rows.filter((r) => r.kind === 'resume').length;
  return {
    turns: turns.length,
    stages: Object.fromEntries(['total', 'silence', 'stt', 'wait', 'think', 'tts'].map((k) => [k, stage(k)])),
    stops: { n: stops.length, p50: pct(ms, 50), p95: pct(ms, 95) },
    resumes, interrupts: rows.filter((r) => r.kind === 'interrupt').length,
    yields: rows.filter((r) => r.kind === 'yield').length, 
    falseRate: stops.length ? resumes / stops.length : null,
    
    holds: { n: count(rows, 'hold'), merged: count(rows, 'hold-merged'), timeout: count(rows, 'hold-timeout') },
    classes: tally(rows.filter((r) => r.kind === 'class').map((r) => r.class)), 
    gaps: count(rows, 'gap'), 
    errors: tally(rows.filter((r) => r.kind === 'error').map((r) => r.what)),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = path.join(BRIDGE_DIR, 'voice-timing.jsonl');
  const since = process.argv[2] ? Date.parse(process.argv[2]) : 0;
  let rows = [];
  try { rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }).filter((r) => Date.parse(r.at) >= since); } catch { /* 公開版省略內部註記 */ }
  const s = summarize(rows);
  const sec = (v) => (v == null ? '—' : (v / 1000).toFixed(2));
  const names = { total: '講完到她出聲', silence: '判定講完', stt: '聽寫', wait: '等她有空、別人講完', think: '她想第一句', tts: '等空檔和合成第一聲' };
  console.log(`共 ${s.turns} 輪（秒，中位數／P95）`);
  for (const [k, v] of Object.entries(s.stages)) console.log(`  ${names[k]}：${sec(v.p50)}／${sec(v.p95)}`);
  console.log(`她先停住 ${s.stops.n} 次，開口到停住（毫秒，中位數／P95）：${s.stops.p50 ?? '—'}／${s.stops.p95 ?? '—'}`);
  console.log(`之後接著講（誤會）${s.resumes} 次、真的停掉 ${s.interrupts} 次${s.falseRate == null ? '' : `，先停住之後又接著講的佔 ${Math.round(s.falseRate * 100)}%`}`);
  const list = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join('、') || '沒有';
  console.log(`判斷模型說沒講完、多等 ${s.holds.n} 次：他接著講了 ${s.holds.merged} 次、白等 ${s.holds.timeout} 次`);
  console.log(`她在講或在想時他說的話：${list(s.classes)}`);
  console.log(`停太久、交給她自己接 ${s.yields} 次`);
  console.log(`告訴她有空檔 ${s.gaps} 次`);
  console.log(`出錯：${list(s.errors)}`);
}
