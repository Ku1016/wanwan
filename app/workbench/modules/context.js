



import fs from 'node:fs';
import path from 'node:path';
import { batchRooms } from '../../dsh-bridge/lib/rooms.js';
import { readRooms } from '../../dsh-bridge/lib/room-index.js';
import { deliveryOf, outcome } from '../../dsh-bridge/lib/qq-delivery.js';
import { CONTEXT, marksOf, readRounds } from '../../dsh-bridge/lib/context-log.js';
import { LESSON_HEAD } from '../../dsh-bridge/lib/lessons.js';
import { REPLY } from '../../dsh-bridge/lib/mind.js';
import { toTw, twReady } from '../../dsh-bridge/lib/tw.js';

export const CTX = { page: 30 }; 

const HEADS = { board: LESSON_HEAD, reply: REPLY.lessons };

function observations(x) {
  const labels = { used: '用上', noise: '干擾', wrong: '有誤', neutral: '中性' };
  const alerts = { empty: '空白輸出', truncated: '截斷', repeat: '尾段重複', loop: '疑似工具循環' };
  const lines = [];
  
  const reason = f => f === 'unknown' ? '未知' : f;
  if (x.finishes?.length && (x.anomalies?.length || x.finishes.some(f => f !== 'unknown'))) {
    const reasons = x.finishes.map((f, i) => x.priorFinishes?.[i + 1] ? reason(x.priorFinishes[i + 1]) + ' → ' + reason(f) : reason(f));
    lines.push('每通結束原因　' + reasons.join('、'));
  }
  for (const a of x.anomalies ?? []) lines.push(`第 ${a.call} 通（${a.stage === 'plan' ? '規劃' : '寫稿'}）${a.prior ? '改問前' : ''}${alerts[a.kind] ?? '未知'}`);
  for (const item of x.memory ?? []) lines.push(`記憶 ${item.id}　${labels[item.mark] ?? '未評價'}　${item.ref}`);
  return lines.join('\n');
}


const stamp = (at) => { if (!at) return '—'; const d = new Date(at), p = (n) => String(n).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const short = (s, n) => { const a = [...String(s ?? '')]; return a.length > n ? `${a.slice(0, n - 1).join('')}…` : a.join(''); }; 
const NOTE = '她每一輪真的收到的字（新版另記人設等分項字數，不儲存系統提示正文）。QQ 群的交付稿按寄件匣分段核對，含跟圖。QQ 接受不代表群友已讀，沒有回執的舊稿無法判定送達。糾正系統塞的那幾段換底色：想的那層的告示板（這次的話裡有你糾正過的詞）、寫回覆那層（跟這次聊天有關的糾正）、換說法重寫（寫出你嫌的詞）。沒問成的那輪不記（模型沒收到）。';
const VIEWS = {
  dm: { label: '私訊', noun: '輪', file: (dir) => path.join(dir, path.basename(CONTEXT.dm)), noScope: true, cols: [['時間', 'time'], ['誰說了什麼', 'grow'], ['糾正', 'tag'], ['她說的', 'grow']],
    empty: `還沒有記到。重開她以後，私訊每一輪送給她的字會記在這裡（留最近 ${CONTEXT.keep.dm} 輪）。` },
  group: { label: '群組', noun: '批', file: (dir) => path.join(dir, path.basename(CONTEXT.group)), cols: [['時間', 'time'], ['哪個群', 'who'], ['誰說了什麼', 'grow'], ['糾正', 'tag'], ['她說的', 'grow']],
    empty: `還沒有記到。重開她以後，群組每一批送給她的字會記在這裡（留最近 ${CONTEXT.keep.group} 批）。` },
};


const memo = new Map();
let verN = 0;
function table(view, dir, directory = view === 'group' ? readRooms(dir) : null) {
  const file = VIEWS[view].file(dir);
  let k = '-';
  try { const s = fs.statSync(file); k = `${file}:${s.size}:${s.mtimeMs}`; } catch { /* 公開版省略內部註記 */ }
  const outbox = path.join(dir, 'group-outbox.jsonl');
  if (directory) {
    const stat = fs.statSync(outbox, { throwIfNoEntry: false });
    k += directory.version + '|' + stat?.size + '|' + stat?.mtimeMs;
  }
  const c = memo.get(view);
  const delivery = view === 'group' ? deliveryOf(dir) : null;
  if (c?.k === k) {
    
    if (delivery !== c.v.delivery) Object.assign(c.v, { delivery, ver: ++verN });
    return c.v;
  }
  const items = [];
  const batches = directory ? batchRooms(readRounds(outbox)) : null;
  for (const r of readRounds(file)) {
    const ids = new Set(directory && Array.isArray(r.batches) ? r.batches.filter(id => batches.has(id)).map(id => batches.get(id)) : []);
    if (r.room) ids.add(r.room);
    const room = ids.size === 1 && !ids.has(null) ? [...ids][0] : '';
    const scope = !directory ? '' : ids.size && !room ? '群號不明' : directory.label(r.place || '群組', room);
    if (scope === null) continue;
    const m = marksOf(r, HEADS);
    items.push({ ...r, ...(room && { room }), m, id: String(r.at), scope, f: m.board || m.reply || m.rewrite ? 'lesson' : 'none', t: Number(r.at) || 0 });
  }
  const scopes = new Map(), filters = new Map();
  for (const x of items) { scopes.set(x.scope, (scopes.get(x.scope) ?? 0) + 1); filters.set(x.f, (filters.get(x.f) ?? 0) + 1); }
  verN += 1;
  const v = { items, scopes, filters, delivery, ver: verN };
  memo.set(view, { k, v });
  return v;
}


export const groupRounds = (dir, directory) => table('group', dir, directory).items;


function head(view, dir) {
  const V = VIEWS[view], t = table(view, dir), scopes = V.noScope ? [] : [...t.scopes].sort((a, b) => b[1] - a[1]);
  return {
    id: view, label: V.label, noun: V.noun, total: t.items.length, search: '搜尋送給她的字、誰說的、她說的', note: NOTE, empty: V.empty, ver: t.ver, cols: V.cols,
    sorts: [{ id: 'new', label: '新的在前' }, { id: 'old', label: '舊的在前' }],
    scopes: scopes.length ? [{ id: '', label: '全部', n: t.items.length }, ...scopes.map(([id, n]) => ({ id, label: id, n }))] : [],
    filters: [{ id: '', label: '全部', n: t.items.length }, { id: 'lesson', label: '有糾正的', n: t.filters.get('lesson') ?? 0 }, { id: 'none', label: '沒有糾正的', n: t.filters.get('none') ?? 0 }],
  };
}


const hayOf = (x) => (x.hay ??= `${[observations(x), x.heard, x.said, x.analysis, x.place, x.think, ...(x.writes ?? []).map((w) => w.text)].join('\n')}\n${toTw(`${x.heard}\n${x.said}`)}`.toLowerCase());



const modelLine = (x) => { const w = (x.writes ?? []).map((y) => y.model).filter(Boolean).at(-1) ?? '', p = x.model ?? ''; return !p && !w ? '' : !w || !p || p === w ? `這一輪回話的模型：${p || w}` : `這一輪回話的模型：想的那層 ${p}、寫回覆那層 ${w}`; };

const attached = (x) => { const s = [x.pics && `${x.pics} 張圖`, x.videos && `${x.videos} 段影片`, x.sounds && `${x.sounds} 段聲音`].filter(Boolean); return s.length ? `（另外附了 ${s.join('、')}）` : ''; };

export function personaUsage(x) {
  const parts = new Map(x.parts ?? []);
  const source = x.parts ? ['人設', '名字', '約定'].map(name => {
    const n = parts.get('persona/' + name + '.md');
    return name + (n ? ' ' + n + ' 字' : '未載入');
  }).join('、') : '未記錄';
  const drafts = (x.writes ?? []).map(({personaChars:n}, i) =>
    '第 ' + (i + 1) + ' 稿 ' + (n === null ? '僅身分短句' : n === 0 ? '人設正文未載入' : Number.isFinite(n) ? '人設正文 ' + n + ' 字' : '未記錄'));
  return ['規劃人設（含標頭）　' + source, drafts.length && '寫回覆　' + drafts.join('、')].filter(Boolean).join('\n');
}


function rowOf(view, x, delivery) {
  const status = delivery ? outcome(x, delivery) : '';
  const result = x.silent ? '（這輪沒說話）' : x.said;
  const m = x.m, has = Boolean(m.board || m.reply || m.rewrite);
  
  const tag = { text: m.board || m.reply ? [m.board ? `告示板 ${m.board}` : '', m.reply ? `回覆 ${m.reply}` : ''].filter(Boolean).join('・') : has ? '重寫' : '沒有糾正', tone: has ? 'ok' : '',
    ...(m.rewrite ? { sub: m.words.length ? short(`重寫：${m.words.join('、')}`, 9) : `重寫 ${m.rewrite} 次` } : {}) }; 
  return {
    id: x.id,
    cells: [stamp(x.t), ...(view === 'group' ? [x.scope || '—'] : []), x.heard || '—', tag, status ? [status, !x.silent && x.said].filter(Boolean).join('　') : result],
    texts: [
      { label: `想的那層收到的${attached(x)}`, text: x.think, marks: m.marks.think },
      ...(x.writes ?? []).map((w, i) => ({ label: !i ? '寫回覆那層收到的' : w.why === 'echo' ? `照原樣再寫第 ${i} 次收到的（上一次寫的是拿對方的字反問、評那句話：${(w.words ?? []).join('、') || '—'}）` : w.why === 'copy' ? `拿掉照搬的再寫第 ${i} 次收到的（上一次整條照搬：${(w.words ?? []).join('、') || '—'}）` : `換說法重寫第 ${i} 次收到的（因為寫出：${(w.words ?? []).join('、') || '—'}）`, text: w.text, marks: m.marks.writes[i] ?? [] })),
    ],
    persona: personaUsage(x),
    more: [status, modelLine(x), observations(x), x.analysis ? `她這輪寫的分析：${x.analysis}` : ''].filter(Boolean).join('\n'),
  };
}


export async function rowsOf(ctx, a = {}) {
  if (!VIEWS[a.view]) return null;
  const t = table(a.view, ctx.bridgeDir), words = String(a.q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) await twReady;
  const hit = t.items.filter((x) => (!a.scope || x.scope === a.scope) && (!a.f || x.f === a.f) && words.every((w) => hayOf(x).includes(w)))
    .sort(a.sort === 'old' ? (p, q) => p.t - q.t : (p, q) => q.t - p.t);
  const pages = Math.max(1, Math.ceil(hit.length / CTX.page)), page = Math.min(pages, Math.max(1, Number.parseInt(a.page, 10) || 1));
  return { total: hit.length, page, pages, ver: t.ver, rows: hit.slice((page - 1) * CTX.page, page * CTX.page).map((x) => rowOf(a.view, x, t.delivery)) };
}

export default {
  id: 'context', title: '她看到的上下文：每輪送給她的字，糾正那幾段標出來', order: 8, wide: true,
  async data(ctx) {
    return { summary: [], blocks: [{ type: 'library', tabs: [{ id: 'dm', label: '私訊', views: [head('dm', ctx.bridgeDir)] }, { id: 'group', label: '群組', views: [head('group', ctx.bridgeDir)] }] }] };
  },
  
  detail: async (ctx, args = {}) => (args.k === 'rows' ? rowsOf(ctx, args) : null),
  actions: [], 
};
