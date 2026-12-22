




import fs from 'node:fs';
import path from 'node:path';
import { friendsReady, qqNumber } from '../../src/providers/bridges.js';
import { friendFiles } from '../../dsh-bridge/lib/acquaintances.js';
import { readRooms } from '../../dsh-bridge/lib/room-index.js';
import { chatRows } from '../../dsh-bridge/lib/chatlog.js';


export const CHATS = { rows: 200, idsMs: 60_000, preview: 48 };
export const DM_ID = 'dm';
const OWNER = '星夢', HER = '汀晚';

const readRows = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; } };
const ms = (x) => (typeof x === 'number' ? x : Date.parse(x)) || 0;
const qqFace = (uin) => (/^\d{5,12}$/.test(String(uin ?? '')) ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100` : '');
const groupFace = (gid) => (/^\d{5,12}$/.test(String(gid ?? '')) ? `https://p.qlogo.cn/gh/${gid}/${gid}/100` : '');




const QUOTE = /^（回覆\s*([^「」\n]{1,40}?)那則(?:「([\s\S]*?)」)?(?:，那則有 (\d+) 個圖或檔)?）\s*/;
const NOTE = /（([^（）：:\n]{1,20})[：:]\s*[A-Za-z]:[\\/][^）]*）/g;
export function msgOf(raw) {
  let text = String(raw ?? ''), quote = null;
  const q = QUOTE.exec(text);
  if (q) {
    const files = q[3] ? `（那則有 ${q[3]} 個圖或檔）` : '';
    quote = { who: q[1] === '你' ? HER : q[1], text: [String(q[2] ?? '').replace(NOTE, '').trim(), files].filter(Boolean).join(' ') };
    text = text.slice(q[0].length);
  }
  const notes = [];
  text = text.replace(NOTE, (_, label) => { notes.push(label.trim()); return ''; }).replace(/\n{3,}/g, '\n\n').trim();
  return { text, quote, notes };
}

const previewOf = (raw) => { const m = msgOf(raw), s = (m.text || m.notes.join('、') || (m.quote ? '（回覆）' : '')).replace(/\s+/g, ' '); return s.length > CHATS.preview ? `${s.slice(0, CHATS.preview)}…` : s; };


const dms = new Map();
function dmOf(file) {
  let st;
  try { st = fs.statSync(file); } catch { return []; }
  const key = `${st.size}:${st.mtimeMs}`, hit = dms.get(file);
  if (hit?.key === key) return hit.list;
  const list = [];
  for (const r of readRows(file)) {
    const at = ms(r.at), me = String(r.me ?? '').trim();
    if (!at) continue;
    if (r.kind === 'say' && me) list.push({ at: ms(r.heardAt) || at, who: OWNER, raw: me, mine: false });
    for (const h of Array.isArray(r.her) ? r.her : [r.her]) {
      const t = String(h ?? '').trim();
      if (t && !/^（不說話）$/.test(t)) list.push({ at, who: HER, raw: t, mine: true, ...(r.kind === 'wake' ? { tag: '她自己開口' } : {}) });
    }
  }
  list.sort((a, b) => a.at - b.at);
  dms.set(file, { key, list });
  return list;
}


const placeName = (place) => { const m = /^(QQ|DC)・(.*)$/.exec(String(place ?? '')); return m ? { name: m[2], via: m[1] === 'DC' ? 'Discord' : 'QQ' } : { name: String(place ?? ''), via: '' }; };

const shape = (m, face) => ({ at: m.at, who: m.who, mine: m.mine, ...msgOf(m.raw), ...(m.tag ? { tag: m.tag } : {}), ...(m.mine ? {} : { face }) });

const files = (ctx) => ({ db: path.join(ctx.bridgeDir, 'memory.db'), talk: path.join(ctx.bridgeDir, 'talk.jsonl') });


function friendChats(dir, st, now) {
  if (!friendsReady(st, now)) return [];
  const files = new Map(friendFiles(dir).filter(f => f.me === st.me).map(f => [f.id,path.join(f.base,'chat.json')]));
  const current = new Map(st.friends.filter(f => qqNumber(f?.id) && f.id !== st.me).map(f => [f.id, f.name || 'QQ 好友']));
  const chats = [];
  for (const [id,name] of current) {
    let rows = [], revision = 0;
    const file = files.get(id);
    if (file) try {
      const stat = fs.lstatSync(file);
      if (stat.isFile()) {
        const saved = JSON.parse(fs.readFileSync(file,'utf8'));
        if (Array.isArray(saved)) rows = saved;
        revision = stat.mtimeMs;
      }
    } catch { /* 公開版省略內部註記 */ }
    const seen = rows.filter(r => r?.done).slice(-20);
    const parts = rows.flatMap((r,i) => {
      if (!r || !ms(r.at) || (r.done && !seen.includes(r))) return [];
      const attachments = Array.isArray(r.files) && r.files.length ? '（附件 ' + r.files.length + ' 個）' : '';
      return [{at:ms(r.at),rowId:i+1,who:r.mine ? HER : name,mine:Boolean(r.mine),raw:String(r.text ?? '') + attachments,
        ...(!r.done ? {tag:'待處理'} : {})}];
    }).sort((a,b) => a.at-b.at || a.rowId-b.rowId);
    const last = parts.at(-1);
    chats.push({ id:'f:' + st.me + ':' + id, name, kind:'private', via:'QQ 好友', face:qqFace(id), revision, parts, n:parts.length,
      last:{at:last?.at ?? 0,who:last?.who ?? '',text:previewOf(last?.raw),mine:last?.mine ?? false} });
  }
  return chats;
}


function conversations(ctx) {
  const f = files(ctx), directory = readRooms(ctx.bridgeDir, ctx.now());
  const { uid, history, rooms } = directory, groups = new Map();
  
  function group(place, entry) {
    const label = directory.label(place, entry?.room);
    if (!label) return;
    const key = entry?.room ?? 'old:' + place;
    if (!groups.has(key)) {
      const room = entry?.room, gid = /^qq:(\d+)$/.exec(room)?.[1];
      
      const id = room && (entry.listed || history.some(h => h.room === room)) ? 'r:' + room : !room && place !== label ? 'old:' + place : 'g:' + place;
      groups.set(key, { id, ...placeName(label), room, kind: 'group', face: groupFace(gid), n: 0,
        parts: [], last: { at: 0, who: '', text: '', mine: false } });
    }
    return groups.get(key);
  }
  for (const p of history) {
    const c = group(p.place, directory.find(p.place, p.room));
    if (!c) continue;
    c.parts.push({place:p.place, room:p.room});
    c.n += p.n;
    if (c.parts.length === 1) {
      c.last = { at: p.at, who: p.mine ? HER : p.speaker, text: previewOf(p.text), mine: p.mine };
      c.lastId = p.id;
    }
  }
  for (const entry of rooms.values()) if (entry.selected && !entry.left) group(entry.name, entry);
  const dm = dmOf(f.talk), l = dm.at(-1);
  const priv = l ? [{ id: DM_ID, name: OWNER, kind: 'private', via: '私訊', face: qqFace(uid.get(OWNER)), n: dm.length, last: { at: l.at, who: l.who, text: previewOf(l.raw), mine: l.mine } }] : [];
  const list = [...priv, ...friendChats(ctx.bridgeDir, directory.bridges.qq, ctx.now()), ...groups.values()].sort((a, b) => b.last.at - a.last.at);
  return { list, directory };
}


export function chatList(ctx) {
  return conversations(ctx).list.map(({parts, ...head}) => head);
}


export function chatMessages(ctx, { id = '', room: expected = '', before = 0, beforeId = 0, limit = CHATS.rows } = {}) {
  const f = files(ctx), cap = Math.min(Math.max(1, Math.floor(Number(limit)) || CHATS.rows), 500), b = Number(before) || 0;
  const { list, directory } = conversations(ctx);
  const room = id.startsWith('g:') && directory.find(id.slice(2))?.room;
  if (expected && id.startsWith('r:') && id !== 'r:' + expected) return null;
  const match = expected && id.startsWith('g:') ? list.find(c => c.room === expected)
    : list.find(c => c.id === id) ?? (room && list.find(c => c.room === room));
  if (!match) return null;
  const { parts, ...head } = match;
  if (id.startsWith('f:')) {
    const all = parts.filter(m => !b || m.at < b || (m.at === b && m.rowId < Number(beforeId)));
    return { ...head, messages: all.slice(-cap).map(m => ({...shape(m,head.face),rowId:m.rowId})), more:all.length > cap };
  }
  if (id === DM_ID) {
    const all = dmOf(f.talk).filter((m) => !b || m.at < b), rows = all.slice(-cap);
    return { ...head, messages: rows.map((m) => shape(m, head.face)), more: all.length > rows.length };
  }
  const got = parts.length && chatRows(f.db, parts, { before: b, beforeId, limit: cap });
  if (!got) return { ...head, messages: [], more: false };
  const messages = got.rows.map(r => {
    const face = qqFace(directory.uid.get(head.room + '\n' + r.speaker));
    const old = head.room && directory.rooms.get(head.room)?.name !== r.place;
    return { ...shape({at:r.at, who:r.mine ? HER : r.speaker, raw:r.text, mine:r.mine}, face),
      rowId:r.id, ...(old ? { originalPlace:r.place } : {}) };
  });
  return { ...head, messages, more: got.more };
}

export default {
  id: 'chats', title: '聊天紀錄：像 QQ 那樣切群和私訊看', order: 18,
  
  async data() {
    return { blocks: [{ type: 'chats', wide: true, empty: '還沒有聊天紀錄：她在群裡、私訊說過話之後，這裡會一則一則排出來。' }] };
  },
  
  detail: async (ctx, args = {}) => {
    if (args.k === 'list') return { chats: chatList(ctx) };
    if (args.k === 'msgs') return chatMessages(ctx, { id: String(args.id ?? ''), room: args.room, before: args.before, beforeId: args.beforeId, limit: args.limit });
    return null;
  },
};
