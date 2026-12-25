
import fs from 'node:fs';
import path from 'node:path';
import { chatPlaces } from './chatlog.js';
import { roomDirectory } from './rooms.js';


function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

const recent = new Map();

function logIndex(dir, now) {
  const last = recent.get(dir);
  if (last && now >= last.at && now - last.at < 60_000) return last;
  const names = new Map(), uid = new Map();
  try {
    for (const line of fs.readFileSync(path.join(dir, 'group-log.jsonl'), 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const { room, place, speaker, uid: account } = JSON.parse(line);
        if (room && place) names.set(room + '\n' + place, {room, place});
        const id = /^qq:(\d{5,12})$/.exec(account)?.[1];
        if (id && speaker) {
          uid.set(room + '\n' + speaker, id);
          if (speaker === '星夢') uid.set(speaker, id);
        }
      } catch { /* 公開版省略內部註記 */ }
    }
  } catch { /* 公開版省略內部註記 */ }
  const out = { at: now, logs: [...names.values()], uid };
  recent.set(dir, out);
  return out;
}


export function readRooms(dir, now = Date.now()) {
  const bridges = {}, config = readJsonFile(path.join(dir, 'bridges.json'));
  for (const name of ['qq','discord','qqbot']) {
    const st = readJsonFile(path.join(dir, 'bridge-' + name + '.json'));
    const ids = config?.[name]?.[name === 'discord' ? 'channels' : 'groups'];
    if (st) bridges[name] = { ...st, picked: Array.isArray(ids) ? ids : st.picked };
  }
  const places = readJsonFile(path.join(dir, 'group.json'))?.places;
  const db = path.join(dir, 'memory.db'), chat = chatPlaces(db);
  const history = chat?.list ?? [];
  const { logs, uid } = logIndex(dir, now);
  
  return { ...roomDirectory({ places, history, logs, bridges, now }), history, uid, bridges, chatFailed: !chat && fs.existsSync(db) };
}
