



import fs from 'node:fs';
import path from 'node:path';
import { listProcs, procsOf, serviceItem, SERVICES, startService, stopService } from '../procs.js';
import { leftRoom } from '../../dsh-bridge/lib/rooms.js';
import { friendKey, friendsReady, picked, qqNumber, readStatus, setPicked } from '../../src/providers/bridges.js';


export const BRIDGES = [
  { id: 'discord', name: 'Discord', service: 'discord', key: 'channels', what: '頻道', log: 'discord.log' },
  { id: 'qq', name: 'QQ', service: 'qq', key: 'groups', what: '群', log: 'qq.log', note: 'SnowLuma 登入的那個 QQ' },
  { id: 'qqbot', name: 'QQ 官方機器人', service: 'qqbot', key: 'groups', what: '群', log: 'qqbot.log' },
];
const SWITCHES = ['discord', 'qq', 'snowluma', 'qqbot']; 
const FRESH_MS = 3 * 60_000; 
const SECRET = /token|secret|password|passwd|authorization|密碼|金鑰/i;


const sp = (s) => (/[A-Za-z0-9]$/.test(s) ? `${s} ` : s);

const ago = (at, now) => { const m = Math.round((now - at) / 60_000); return m < 1 ? '剛剛' : m < 60 ? `${m} 分鐘前` : m < 24 * 60 ? `${Math.round(m / 60)} 小時前` : `${Math.round(m / 1440)} 天前`; };


export function logTail(file, n = 12) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, len = Math.min(size, 16 * 1024), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split(/\r?\n/);
    return (size > len ? lines.slice(1) : lines).filter((l) => l.trim() && !SECRET.test(l)).slice(-n).join('\n');
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}


export function bridgeView(b, dir) {
  const st = readStatus(b.id, dir);
  if (!st) return null;
  const file = path.join(dir, 'bridges.json');
  st.picked = picked(b.id, b.key, st.picked ?? [], file);
  if (b.id === 'qqbot') st.owners = picked(b.id, 'owners', st.owners ?? [], file);
  return st;
}


export function roomBlock(b, st, now, running = false) {
  const title = `${sp(b.name)}收哪些${b.what}`;
  if (!st) return { type: 'text', title, text: running ? `${sp(b.name)}開著，但還沒回報它在哪些${b.what}（2026-11-30 改版前開的，要重開一次才會回報）。` : `${sp(b.name)}還沒開過：開了才列得出它在哪些${b.what}、現在收哪些。` };
  const on = new Set((st.picked ?? []).map(String));
  const rows = new Map((st.rooms ?? []).map((r) => [String(r.id), r]));
  for (const id of on) if (!rows.has(id)) rows.set(id, { id, name: `${b.what} ${id}（現在看不到）` });
  for (const id of rows.keys()) if (leftRoom(b.id, st, id, now)) rows.delete(id);
  if (!rows.size) return { type: 'text', title, text: b.id === 'qqbot' ? '機器人還沒在任何群裡說過話、也還沒被拉進群：拉進群或有人在群裡 @ 它，這裡就會出現。' : `${sp(b.name)}還沒回報看得到哪些${b.what}（剛開的話等一分鐘）。` };
  return { type: 'services', title: `${title}（${b.note ? `${b.note}；` : ''}關掉的不轉給她、她也發不到那裡；改了下一則就照新的，不用重開）`, items: [...rows.values()].map((r) => {
    const id = String(r.id), yes = on.has(id);
    return { name: r.name || id, on: yes, switch: true, state: yes ? '收' : '不收', note: [r.left ? '機器人已經被移出這個群' : '', r.last ?? '', r.at ? ago(r.at, now) : '', b.id === 'qqbot' ? '' : `編號 ${id}`].filter(Boolean).join('　'),
      button: { label: yes ? '不收' : '收', action: 'bridge-room', args: { bridge: b.id, id, on: !yes } } };
  }) };
}


export function friendBlock(st, ctx) {
  const tab = '好友私訊', title = 'QQ 好友私訊白名單';
  if (!qqNumber(st?.me)) return { tab, title, type: 'text', text: 'QQ 橋接登入後會自動列出好友。' };
  const ready = friendsReady(st, ctx.now());
  const on = new Set(picked('qq', friendKey(st.me), [], path.join(ctx.bridgeDir, 'bridges.json')));
  const people = new Map((st.friends ?? []).map(f => [f.id, f.name]));
  if (!ready) for (const id of on) if (!people.has(id)) people.set(id, '');
  const info = ready ? '名單每分鐘自動更新。開啟後可聊文字、傳圖片和語音，各自獨立對話。休息期間先記下，下次好友傳話再接續。'
    : '好友名單未連線或尚未更新，暫停收發。可先關閉原有權限。';
  if (!people.size) return { tab, title, type: 'text', text: ready ? '目前沒有其他好友。加好友後會自動出現，預設關閉。' : info };
  return { tab, title: title + '（' + st.me + '）　' + info, type: 'services', items: [...people].map(([id,name]) => {
    const yes = on.has(id), active = ready && Boolean(name);
    return { name: name || '已移除的好友', note: 'QQ ' + id + (!ready ? ' · 名單未連線' : !name ? ' · 已不在好友名單' : ''),
      on: yes, switch: true, state: !yes ? '不接收' : active ? '可私訊' : '已暫停',
      button: yes || active ? { label: yes ? '關閉私訊' : '允許私訊', action: 'qq-friend', args: { me: st.me, id, on: !yes } } : undefined };
  }) };
}


export function setFriend(ctx, { me, id, on } = {}) {
  if (!qqNumber(me) || !qqNumber(id) || me === id || typeof on !== 'boolean') return { ok: false, note: '好友資料有誤。' };
  const st = readStatus('qq', ctx.bridgeDir);
  if (on && (st?.me !== me || !friendsReady(st, ctx.now()) || !st.friends.some(f => f.id === id))) {
    return { ok: false, note: '登入帳號或好友名單已變更，請等名單更新。' };
  }
  setPicked('qq', friendKey(me), id, on, [], path.join(ctx.bridgeDir, 'bridges.json'));
  return { ok: true, note: on ? '已允許這位好友私訊，下一則生效。' : '已關閉這位好友的私訊。' };
}


export function ownerBlock(st, now) {
  const title = '哪個是你（QQ 官方機器人只給 openid，看不到 QQ 號；選了之後你私訊它的話才會給她，群裡你說的寫成「星夢」）';
  const owners = new Set((st?.owners ?? []).map(String));
  const people = [...(st?.people ?? [])].reverse();
  if (!people.length) return { type: 'text', title, text: st ? '還沒有人私訊或 @ 過機器人：你私訊它一句（或在群裡 @ 它），這裡就會出現，按「這是我」。' : 'QQ 官方機器人還沒開過。' };
  return { type: 'services', title, items: people.map((p) => {
    const yes = owners.has(String(p.id));
    return { name: `${p.where}：「${p.text}」`, on: yes, state: yes ? '是你' : '', note: `${p.at ? ago(p.at, now) : ''}　openid ${String(p.id).slice(0, 8)}…`,
      button: { label: yes ? '不是我' : '這是我', action: 'qqbot-owner', args: { id: String(p.id), on: !yes } } };
  }) };
}


function bridgeState(b, list, st, now) {
  const running = procsOf(list, SERVICES[b.service]).length > 0;
  const linked = running && st?.connected && now - (st.at ?? 0) < FRESH_MS;
  return { label: b.name, value: !running ? '沒開' : !st ? '開著，還沒回報' : linked ? `連著${st.me ? `（${st.me}）` : ''}` : '開著，還沒連上', tone: !running ? '' : linked ? 'ok' : 'warn' };
}


export function setRoom(ctx, { bridge, id, on } = {}) {
  const b = BRIDGES.find((x) => x.id === bridge);
  if (!b || !/^[0-9A-Za-z_-]{1,80}$/.test(String(id ?? ''))) return { ok: false, note: '不是這頁的群或頻道。' };
  const st = readStatus(b.id, ctx.bridgeDir);
  if (!st) return { ok: false, note: `${sp(b.name)}還沒開過，不知道 .env 裡原本收哪些：先開一次再改。` };
  setPicked(b.id, b.key, String(id), Boolean(on), st.picked ?? [], path.join(ctx.bridgeDir, 'bridges.json'), st.rooms ?? []);
  return { ok: true, note: `${sp(b.name)}之後${on ? '收' : '不收'}這個${b.what}（下一則就照新的）。` };
}


export function setOwner(ctx, { id, on } = {}) {
  if (!/^[0-9A-Za-z_-]{6,80}$/.test(String(id ?? ''))) return { ok: false, note: '不是官方機器人給的 openid。' };
  const st = readStatus('qqbot', ctx.bridgeDir);
  setPicked('qqbot', 'owners', String(id), Boolean(on), st?.owners ?? [], path.join(ctx.bridgeDir, 'bridges.json'));
  return { ok: true, note: on ? '記住了：這個是你。之後你從這裡私訊機器人的話會給她，群裡你說的寫成「星夢」。' : '拿掉了：這個不算你了。' };
}

export default {
  id: 'bridges', title: '橋接：Discord、QQ、QQ 官方機器人的開關，收哪些群和頻道', order: 26,
  actions: [
    
    ...SWITCHES.flatMap((id) => [
      { id: `start-${id}`, label: `開${SERVICES[id].name}`, run: () => startService(id) },
      { id: `stop-${id}`, label: `停${SERVICES[id].name}`, tone: 'danger', run: () => stopService(id) },
    ]),
    { id: 'bridge-room', label: '收不收這個群、頻道', run: (ctx, args) => setRoom(ctx, args) },
    { id: 'qq-friend', label: 'QQ 好友私訊', run: setFriend },
    { id: 'qqbot-owner', label: '官方機器人：這是不是我', run: (ctx, args) => setOwner(ctx, args) },
  ],
  
  async data(ctx, { procs = listProcs, logDir = path.join(ctx.root, 'logs') } = {}) {
    const now = ctx.now();
    const list = await procs().catch(() => []);
    const st = Object.fromEntries(BRIDGES.map((b) => [b.id, bridgeView(b, ctx.bridgeDir)]));
    
    return {
      blocks: [
        { type: 'cards', tab: '連線', title: '連線', items: BRIDGES.map((b) => bridgeState(b, list, st[b.id], now)) },
        { type: 'services', tab: '連線', title: '程式（跟「狀態」頁同一顆開關；SnowLuma 是 QQ 登入的那支，管理頁 http://127.0.0.1:5099、掃碼的遠端桌面 http://127.0.0.1:6081）', items: SWITCHES.map((id) => serviceItem(id, list, now)) },
        ...BRIDGES.map((b) => ({ ...roomBlock(b, st[b.id], now, procsOf(list, SERVICES[b.service]).length > 0), tab: '收哪些群和頻道' })),
        { ...ownerBlock(st.qqbot, now), tab: '哪個是你' },
        ...(!st.qq || 'friends' in st.qq ? [friendBlock(st.qq, ctx)] : []),
        ...BRIDGES.map((b) => ({ type: 'text', tab: '紀錄', title: `${sp(b.name)}最近的紀錄（logs\\${b.log}）`, text: logTail(path.join(logDir, b.log)) || '（還沒有紀錄）' })),
      ],
    };
  },
};
