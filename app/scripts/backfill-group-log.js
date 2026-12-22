


import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest, HER_SESSIONS, readSessions } from './her-view.js';
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';

const LOG_FILE = path.join(BRIDGE_DIR, 'group-log.jsonl');
const KEEP = 2000; 


export function groupRowsFrom(events) {
  return digest(events).lines.filter((l) => l.group).map((l) => ({ at: new Date(l.at).toISOString(), speaker: l.who === '她' ? '你' : l.who, text: l.text, ...(l.who === '她' ? { mine: true } : {}) }));
}


export function mergeRows(old, add) {
  const seen = new Set();
  return [...old, ...add].filter((r) => { const k = `${r.at}|${r.speaker}|${r.text}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-KEEP);
}


function main() {
  const old = (() => { try { return fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } })();
  const add = groupRowsFrom(readSessions(HER_SESSIONS));
  const rows = mergeRows(old, add);
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true, mode: 0o700 });
  const tmp = `${LOG_FILE}.tmp`;
  fs.writeFileSync(tmp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, LOG_FILE);
  console.log(`原本 ${old.length} 則，從對話紀錄拆出 ${add.length} 則，合併後 ${rows.length} 則（最早 ${rows[0]?.at ?? '-'}）`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
