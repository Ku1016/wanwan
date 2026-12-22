


import { createHash } from 'node:crypto';

const HOUR = 3600_000, DAY = 24 * HOUR, TPE = 8 * HOUR; 
export const dayOf = (at) => Math.floor((at + TPE) / DAY); 
const hourOf = (at) => Math.floor(((at + TPE) % DAY) / HOUR);



const INNER = new Set(['日記', '筆記', '她的想法', '記憶條目', '狀態', '偏好']);
export const SELF = '她自己的', DM = '和星夢的私訊', SEEN = '看的、讀的、滑的';
export function placeOf(n, directory) {
  if (INNER.has(n.cat)) return SELF;
  if (n.cat === '事件') return SEEN;
  if (n.cat === '私訊' || n.cat === '她說的') return DM;
  if (n.place && n.place !== 'QQ' && n.place !== 'DC') return directory ? directory.label(n.place, n.room) : n.place;
  return /群組$/.test(n.cat) ? `以前的${n.cat === '群組' ? '' : n.cat.replace(' 群組', ' ')}群組（沒記是哪個群）` : n.cat;
}
const kindOf = (name) => (name === SELF ? 'self' : name === DM ? 'dm' : name === SEEN ? 'seen' : name.startsWith('QQ') ? 'qq' : name.startsWith('DC') ? 'dc' : 'old');


export function buildLib({ data, full }, directory) {
  const rows = [], places = new Map(), pOf = new Int32Array(data.nodes.length).fill(-1), byId = new Map();
  data.nodes.forEach((n, i) => {
    if (n.cat === '人') return;
    const name = placeOf(n, directory), at = Number(n.at) || 0;
    if (name === null) return;
    if (!places.has(name)) places.set(name, { name, kind: kindOf(name), count: 0, last: 0, first: Infinity, cells: new Map(), who: new Map() });
    const entry = directory?.find(n.place, n.room);
    if (entry) places.get(name).room = entry.room;
    const p = places.get(name), r = { id: String(n.id), at, cat: n.cat, who: n.who ?? '', place: p, said: 0, day: dayOf(at), hour: hourOf(at), imp: n.imp ?? 50, text: full.get(n.id)?.text ?? n.text ?? '', scope: n.scope, stage: n.stage, pinned: Boolean(n.pinned), recent: Boolean(n.recent), mem: n.mem ?? null, i };
    p.count += 1; p.last = Math.max(p.last, at); p.first = Math.min(p.first, at);
    const c = r.day * 24 + r.hour; p.cells.set(c, (p.cells.get(c) ?? 0) + 1);
    if (r.who) p.who.set(r.who, (p.who.get(r.who) ?? 0) + 1);
    
    if (/^[mo]:/.test(r.id)) { const head = [`${r.who || '她'}（${n.place ?? ''}）：`, `${r.who || '她'}：`, '她（群組）：', '她（自己的時間）：', '她主動私訊：'].find((h) => r.text.startsWith(h)); if (head) { r.said = head.length; r.who ||= data.herName || '她'; } }
    rows.push(r); byId.set(r.id, r);
  });
  
  const list = [...places.values()].sort((a, b) => ({ self: 0, dm: 1 }[a.kind] ?? 2) - ({ self: 0, dm: 1 }[b.kind] ?? 2) || b.count - a.count);
  list.forEach((p, i) => { p.i = i; });
  for (const r of rows) { r.p = r.place.i; pOf[r.i] = r.p; delete r.place; }
  rows.sort((a, b) => b.at - a.at);
  
  const pair = new Map();
  for (let i = 0; i + 3 < (data.edges?.length ?? 0); i += 4) { const a = pOf[data.edges[i]], b = pOf[data.edges[i + 1]]; if (a < 0 || b < 0 || a === b) continue; const k = a < b ? `${a},${b}` : `${b},${a}`; pair.set(k, (pair.get(k) ?? 0) + 1); }
  const people = [];
  for (const n of data.nodes) if (n.cat === '人') {
    const from = [...new Set((n.from ?? []).map(name => directory ? directory.label(name) : name).filter(Boolean))];
    const name = String(n.id).replace(/^p:/, '');
    if (n.from?.length && !from.length) continue;
    people.push({ name, from, count: n.count ?? 0 });
  }
  people.sort((a, b) => b.count - a.count);
  const { nodes, edges, ...rest } = data; 
  return { data: rest, directory, full, rows, byId, places: list, tracts: [...pair].map(([k, n]) => [...k.split(',').map(Number), n]).sort((a, b) => b[2] - a[2]), people, index: null, low: null };
}


const BRIEF = 150;
function rowOut(r, words = []) {
  const s = r.text.slice(r.said).replace(/\s+/g, ' ').trim(), at = words.length ? s.toLowerCase().indexOf(words.find((w) => s.toLowerCase().includes(w)) ?? '\0') : -1, from = at > BRIEF - 40 ? at - 40 : 0;
  return { id: r.id, at: r.at, who: r.who, cat: r.cat, p: r.p, t: `${from ? '…' : ''}${s.slice(from, from + BRIEF)}`, ...(from + BRIEF < s.length ? { cut: 1 } : {}), ...(r.mem ? { mem: r.mem } : {}) };
}


export function overview(lib) {
  const { data, rows, places, tracts, people } = lib, recent = rows.filter((r) => r.recent).sort((a, b) => b.imp - a.imp || b.at - a.at).slice(0, 14).sort((a, b) => b.at - a.at);
  const order = ['骨', '釘', '記', '絮', '塵'], mems = rows.filter((r) => r.cat === '記憶條目'), cats = {};
  for (const r of rows) cats[r.cat] = (cats[r.cat] ?? 0) + 1;
  return {
    herName: data.herName, total: rows.length, people: people.length, day0: rows.length ? Math.min(...places.map((p) => dayOf(p.first))) : 0,
    places: places.map((p) => ({ name: p.name, ...(p.room ? {room:p.room} : {}), kind: p.kind, count: p.count, first: p.first, last: p.last, cells: [...p.cells].sort((a, b) => a[0] - b[0]).flat() })), 
    tracts: tracts.filter((t) => t[2] >= 3).slice(0, 40),
    mems: mems.filter((r) => r.mem?.status === '在開場').sort((a, b) => order.indexOf(a.mem.level) - order.indexOf(b.mem.level) || b.at - a.at).map((r) => rowOut(r)), faded: mems.filter((r) => r.mem?.status === '淡了').length, gone: mems.filter((r) => r.mem?.status === '已遺忘').length,
    thoughts: rows.filter((r) => r.cat === '她的想法').slice(0, 8).map((r) => rowOut(r)), recent: recent.map((r) => rowOut(r)),
    cats, links: data.linkCount, feel: data.feel, opening: data.opening, schedule: data.schedule, stats: data.stats, bili: data.bili, books: data.books, reading: data.reading, social: data.social,
  };
}



export function list(lib, { q = '', p = '', cat = '', who = '', day = '', hour = '', skip = 0, n = 60 } = {}) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6), only = { p: p === '' ? -1 : Number(p), day: day === '' ? -1 : Number(day), hour: hour === '' ? -1 : Number(hour) };
  if (words.length) lib.low ??= lib.rows.map((r) => `${r.text}\n${r.who}`.toLowerCase());
  const want = Boolean(words.length || cat || who), hits = new Map(), out = [], from = Math.max(0, Number(skip) || 0), size = Math.min(200, Math.max(1, Number(n) || 60));
  let total = 0;
  for (let i = 0; i < lib.rows.length; i += 1) {
    const r = lib.rows[i];
    if ((who && r.who !== who) || (cat && r.cat !== cat) || (words.length && !words.every((w) => lib.low[i].includes(w)))) continue;
    if (want) { const k = `${r.p},${r.day * 24 + r.hour}`; hits.set(k, (hits.get(k) ?? 0) + 1); }
    if ((only.p >= 0 && r.p !== only.p) || (only.day >= 0 && r.day !== only.day) || (only.hour >= 0 && r.hour !== only.hour)) continue;
    total += 1;
    if (total > from && out.length < size) out.push(rowOut(r, words));
  }
  return { total, rows: out, ...(want ? { hits: [...hits].flatMap(([k, c]) => [...k.split(',').map(Number), c]) } : {}) };
}


export function node(lib, id) {
  const key = String(id ?? ''), r = lib.byId.get(key), f = lib.full.get(key);
  if (!r || !f) return null;
  return { ...rowOut(r), text: f.text.slice(r.said), day: r.day, hour: r.hour, scope: r.scope, stage: r.stage, pinned: r.pinned,
    links: f.links.map((l) => { const x = lib.byId.get(String(l.id)); return x && { ...rowOut(x), type: l.type, why: l.why, w: l.w, day: x.day, hour: x.hour }; }).filter(Boolean).slice(0, 40) };
}


export function place(lib, p) {
  const x = lib.places[Number(p)];
  if (!x) return null;
  const cats = new Map();
  for (const r of lib.rows) if (r.p === x.i) cats.set(r.cat, (cats.get(r.cat) ?? 0) + 1);
  return { who: [...x.who].sort((a, b) => b[1] - a[1]).slice(0, 12), cats: [...cats].sort((a, b) => b[1] - a[1]) };
}


export function people(lib, { q = '', skip = 0, n = 60 } = {}) {
  const w = String(q).trim().toLowerCase(), all = w ? lib.people.filter((x) => `${x.name} ${x.from.join(' ')}`.toLowerCase().includes(w)) : lib.people, from = Math.max(0, Number(skip) || 0);
  return { total: all.length, rows: all.slice(from, from + Math.min(200, Number(n) || 60)), most: lib.people[0]?.count ?? 0 };
}


const minuteOf = (at) => new Date(at + TPE).toISOString().slice(0, 16).replace('T', ' '); 

const norm = (s) => String(s ?? '').replace(/^[^：:\n]{0,40}[：:]/, '').replace(/[\s「」『』（）()【】，。！？、…～~,.!?:：;；"'“”@]/g, '').slice(0, 12);
function indexOf(lib) {
  if (lib.index) return lib.index;
  const minute = new Map(), text = new Map(), file = new Map(), put = (m, k, r) => (m.get(k) ?? m.set(k, []).get(k)).push(r);
  for (const r of lib.rows) {
    if (/^[mo]:/.test(r.id) && r.at) put(minute, minuteOf(r.at), r);
    const t = norm(r.text);
    if (t.length >= 4) put(text, t.slice(0, 6), r);
    const f = /^f:(diary|thoughts|notes)\/(?:archive\/)?(.+)\.md$/.exec(r.id);
    if (f) { file.set(`${f[1]}:${f[2]}`, r); if (f[1] === 'diary') file.set(`diary:${f[2].slice(0, 10)}`, r); }
  }
  return (lib.index = { minute, text, file });
}

export function targetOf(lib, src, text = '') {
  const m = /^(\S+)\s*(.*)$/s.exec(String(src ?? '').trim());
  if (!m) return null;
  const [, kind, rest] = m, t = norm(text), ix = indexOf(lib), hit = (r) => ({ p: r.p, day: r.day, hour: r.hour, id: r.id }), where = (name) => { const p = lib.places.find((x) => x.name === name); return p ? { p: p.i } : null; };
  if (kind === '想法' || kind === '筆記') { const r = ix.file.get(`${kind === '想法' ? 'thoughts' : 'notes'}:${rest.trim()}`); if (r) return hit(r); }
  if (kind === '日記') { const r = ix.file.get(`diary:${rest.slice(0, 10)}`); if (r) return hit(r); }
  if (kind === '群裡' || kind === '對話') {
    const dt = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.exec(rest)?.[0], source = /（(.+)）/.exec(rest)?.[1];
    const name = source && lib.directory ? lib.directory.label(source) : source;
    if (name === null) return null;
    const at = name ? lib.places.find((x) => x.name === name)?.i ?? -1 : kind === '對話' ? lib.places.find((x) => x.name === DM)?.i ?? -1 : null;
    const same = ((dt && ix.minute.get(dt)) || []).filter((r) => at === null || r.p === at), r = (t && same.find((x) => norm(x.text).startsWith(t.slice(0, 6)))) || same[0];
    return r ? hit(r) : where(name ?? (kind === '對話' ? DM : ''));
  }
  if (t.length >= 4) { const same = ix.text.get(t.slice(0, 6)) ?? [], r = same.find((x) => (kind === '記憶' ? x.cat === '記憶條目' : kind === '看過' ? x.cat === '事件' : true)) ?? same[0]; if (r) return hit(r); }
  return where(kind === '看過' ? SEEN : SELF);
}

export function signals(lib, { now, events = [] }) {
  
  const visible = src => {
    const place = /^(?:群裡|對話)\s+.*?（(.+)）/.exec(src)?.[1];
    return !place || lib.directory?.label(place) !== null;
  };
  return { now, events: events.map(e => ({
    at: e.at, q: e.q, sent: e.sent.filter(visible).map(src => ({src, to:targetOf(lib,src)})),
    left: e.left.filter(x => visible(x.src)).map(x => ({...x,to:targetOf(lib,x.src,x.text)}))
  })) };
}


export const hashOf = (o) => createHash('sha1').update(JSON.stringify({ ...o, bili: null, total: o.total })).digest('hex');


export function answer(lib, path, q = {}) {
  if (path === 'list') return list(lib, q);
  if (path === 'node') return node(lib, q.id);
  if (path === 'place') return place(lib, q.p);
  if (path === 'people') return people(lib, q);
  return null;
}
