


import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { zstdDecompressSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fadeDays, inOpening, isForgotten, patienceNow, readMemories } from '../dsh-bridge/lib/memories.js';
import { BRIDGE_DIR, HOME_DIR, LEGACY_HOME_DIR } from '../dsh-bridge/lib/paths.js';
import { FEEL, feelNow } from '../dsh-bridge/lib/feel.js';

export const HER_HOME = HOME_DIR;


export function sessionsDirName(home) {
  return `--${String(home).replace(/^([A-Za-z]):/, '$1').replace(/^[\\/]+/, '').replace(/[\\/]+/g, '-')}--`;
}

export const HER_SESSIONS = path.join(os.homedir(), '.dsh', 'sessions', sessionsDirName(LEGACY_HOME_DIR));
export const VEC_CACHE = path.join(BRIDGE_DIR, 'view-vecs.json');
const OUTBOX = path.join(BRIDGE_DIR, 'outbox.jsonl');
const GROUP_LOG = path.join(BRIDGE_DIR, 'group-log.jsonl');

export const BILI_NOW = path.join(BRIDGE_DIR, 'bili-now.json');
export const HOME_STATE = path.join(BRIDGE_DIR, 'home.json');
export const READING = path.join(BRIDGE_DIR, 'reading.json');
export const EMO_STATE = path.join(os.homedir(), '.dsh', 'emotion', 'state.json');
const EMO_LIB = path.join(os.homedir(), 'dsh-mcp', 'dsh-emotion-state', 'lib', 'index.js');

const EMO = await import(pathToFileURL(EMO_LIB).href).catch(() => null);

const toTw = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'opencc-js', 'dist', 'esm', 'full.js')).href)
  .then((m) => { const c = m.Converter({ from: 'cn', to: 'tw' }); return (s) => c(String(s ?? '')); }).catch(() => (s) => String(s ?? ''));
const EMO_ZH = { curious: '好奇', happy: '開心', worry: '擔心', sad: '難過', bored: '悶', spent: '累', sour: '吃醋', angry: '生氣', surprise: '驚訝' };
const NOW_FRESH_MS = 10 * 60_000; 


export function biliNow(file = BILI_NOW, now = Date.now()) {
  let x = null;
  try { x = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!x?.bvid || now - (x.at ?? 0) > NOW_FRESH_MS) return null;
  const to = x.to ?? 0;
  const from = x.from ?? to;
  const elapsed = Math.min(to, from + (now - x.at) / 1000);
  if (x.duration && to >= x.duration && elapsed >= to) return null;
  return { title: x.title ?? x.bvid, bvid: x.bvid, owner: x.owner ?? '', keyword: null, duration: x.duration ?? 0, elapsed, when: ago(x.at, now) };
}


export function readingFrom(file = READING, now = Date.now()) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  return (s.items ?? []).map((r) => ({ title: r.title ?? r.url, url: r.url, total: r.total ?? 0, percent: r.total ? Math.min(100, Math.round(((r.ranges ?? []).reduce((n, [a, b]) => n + b - a, 0) / r.total) * 100)) : 0, when: ago(r.at, now), at: r.at })).sort((a, b) => b.at - a.at);
}


export function scheduleFrom(file = HOME_STATE, now = Date.now()) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { alarms: [], lastWake: '', afterChat: false }; }
  return { alarms: [...(s.alarms ?? [])].sort((a, b) => a.at - b.at).map((a) => ({ at: a.at, note: a.note ?? '', every: a.every ?? 0 })), lastWake: s.lastWake ? ago(s.lastWake, now) : '', afterChat: s.afterChat === true };
}
const SIM_MIN = 0.62; 
const NEIGHBORS = 3;
const CO_PER_NODE = 3;
const CHAIN_GAP_MS = 2 * 3600_000;
const SEG = new Intl.Segmenter('zh', { granularity: 'word' });
const STOP = new Set('一個 一下 什麼 怎麼 為什麼 因為 所以 但是 如果 然後 還是 已經 可以 就是 不是 沒有 這個 那個 這樣 那樣 你們 我們 他們 自己 現在 今天 昨天 真的 其實 而且 不過 應該 感覺 知道 覺得 時候 東西 一直 一起 不要 不會 星夢 汀晚 一个 什么 怎么 为什么 因为 但是 还是 已经 这个 这样 我们 他们 现在 真的 其实 不过 应该 觉得 时候 东西'.split(' '));


export function keywords(text) {
  const out = new Set();
  for (const p of SEG.segment(String(text))) if (p.isWordLike && p.segment.length >= 2 && /[一-鿿]/.test(p.segment) && !STOP.has(p.segment)) out.add(p.segment);
  return out;
}



export function emotionFrom(lib = EMO, stateFile = EMO_STATE, now = Date.now()) {
  if (!lib || !fs.existsSync(stateFile)) return null;
  try {
    const cfg = lib.loadConfig();
    const st = lib.loadState(cfg);
    lib.decay(st, now, cfg);
    lib.idleTick(st, now, cfg); 
    const keys = Object.keys(EMO_ZH);
    const timeline = (st.timeline ?? []).filter((r) => r && Number.isFinite(r.at));
    return {
      mood: Math.round(st.mood),
      axis: { value: Math.round(lib.axisInfo(st, cfg).value), label: toTw(lib.axisInfo(st, cfg).label) },
      trust: Math.round(lib.trustInfo(st, cfg).value),
      dims: keys.map((k) => ({ key: k, label: EMO_ZH[k], value: Math.round(st.dims?.[k] ?? 0), base: Number(cfg[`base_${k}`] ?? 0) })),
      reason: toTw(st.lastReason ?? ''),
      when: st.updatedAt ? ago(st.updatedAt, now) : '',
      history: timeline.slice(-200).map((r) => ({ at: r.at, mood: Math.round(r.mood), dims: Object.fromEntries(keys.map((k) => [k, Math.round(r.dims?.[k] ?? 0)])) })),
      changes: timeline.filter((r) => r.reason).slice(-15).reverse().map((r) => ({ when: ago(r.at, now), date: dateOf(r.at), reason: toTw(r.reason), delta: Math.round(r.delta ?? 0) })),
      promises: (lib.pendingPromises?.(st) ?? []).map((p) => toTw(p.text)),
    };
  } catch { return null; }
}


export function ago(ms, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} 小時前` : `${Math.round(h / 24)} 天前`;
}


const DATE_FMT = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
const dateOf = (ms) => DATE_FMT.format(new Date(ms));
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };


export const MOOD_STATE = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-mood.json');
const MOOD_SRC = path.join(os.homedir(), 'dsh-mcp', 'dsh-mood', 'index.js');
export const OPENING_FILE = path.join(os.homedir(), '.dsh', 'ming-memory-opening.json');

export const MIND_EVENTS = path.join(BRIDGE_DIR, 'mind-events.jsonl');
export const MIND_OPENING = path.join(BRIDGE_DIR, 'mind-opening.json');

export const GROUP_EVENTS = path.join(BRIDGE_DIR, 'group-events.jsonl');


export function moodLabels(src = MOOD_SRC) {
  const out = {};
  for (const m of read(src).matchAll(/^ {2}(\w+): \{\s*\n\s+label: '([^']+)'/gm)) out[m[1]] = m[2];
  return out;
}


export function moodFrom(file = MOOD_STATE, labels = moodLabels(), now = Date.now()) {
  if (!fs.existsSync(file)) return null;
  let s;
  try { s = JSON.parse(read(file)); } catch { return null; }
  const name = (id) => toTw(labels[id] ?? String(id ?? ''));
  const values = Object.entries(s.values ?? {}).map(([id, v]) => ({ id, label: name(id), value: Math.round(Number(v) || 0) })).sort((a, b) => b.value - a.value);
  const dims = s.dims ?? {};
  return {
    current: name(s.current), feel: Math.round(Number(s.feel) || 0), feelBand: toTw(String(s.feelBand ?? '')), patience: Math.round(patienceNow(s, now)), 
    dims: [['affection', '好感（對你）'], ['disappointment', '失望（對事）'], ['selfEsteem', '自我肯定（對自己）']].map(([key, label]) => ({ key, label, value: Math.round(Number(dims[key]) || 0) })),
    top: values.slice(0, 12),
    when: s.updatedAt ? ago(s.updatedAt, now) : '',
    switches: (s.history ?? []).filter((h) => h && Number.isFinite(h.at)).slice(-15).reverse().map((h) => ({ when: ago(h.at, now), date: dateOf(h.at), from: name(h.from), to: name(h.to), reason: toTw(String(h.reason ?? '')), around: toTw(typeof h.around === 'string' ? h.around : String(h.around?.text ?? h.around?.what ?? '')) })),
  };
}



export function openingFrom(file = OPENING_FILE, stateFile = HOME_STATE, now = Date.now(), mindFile = file === OPENING_FILE ? MIND_OPENING : '') {
  try { const m = JSON.parse(read(mindFile) || '{}'); if (m.text) return { sid: '新腦', when: ago(m.at, now), date: dateOf(m.at), chars: m.text.length, text: m.text }; } catch { /* 公開版省略內部註記 */ }
  let all = {}, sid = '';
  try { all = JSON.parse(read(file) || '{}'); } catch { return null; }
  try { sid = JSON.parse(read(stateFile) || '{}').sessionId ?? ''; } catch { /* 公開版省略內部註記 */ }
  const it = all[sid];
  return it?.text ? { sid, when: ago(it.at, now), date: dateOf(it.at), chars: it.text.length, text: it.text } : null;
}


const MEM_IMP = { 骨: 100, 釘: 90, 記: 75, 絮: 60, 塵: 45 };
const MEM_STAGE = { 在開場: 'detail', 淡了: 'summary', 已遺忘: 'cold' };
const textOf = (content) => (Array.isArray(content) ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : String(content ?? '')).trim();
const hash = (t) => createHash('sha1').update(t).digest('hex');



const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
export function unzstdAll(buf) {
  const starts = [];
  for (let i = buf.indexOf(MAGIC); i >= 0; i = buf.indexOf(MAGIC, i + 4)) starts.push(i);
  const out = [];
  let from = starts[0] ?? 0;
  for (let k = 1; k <= starts.length; k++) {
    const to = k < starts.length ? starts[k] : buf.length;
    try { out.push(zstdDecompressSync(buf.subarray(from, to))); from = to; } catch { if (k === starts.length) break; } 
  }
  return Buffer.concat(out);
}


const sessionCache = new Map(); 
export function readSessions(dir = HER_SESSIONS) {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(dir).filter((d) => d.startsWith('session-')); } catch { return out; }
  for (const d of dirs) {
    const file = path.join(dir, d, 'session.v4.jsonl.zstd');
    
    let st = null;
    try { st = fs.statSync(file); } catch { continue; }
    const hit = sessionCache.get(file);
    if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) { out.push(...hit.events); continue; }
    let raw = '';
    try { raw = unzstdAll(fs.readFileSync(file)).toString('utf8'); } catch { continue; }
    const events = [];
    for (const line of raw.split('\n')) { if (!line) continue; try { events.push({ sid: d, ...JSON.parse(line) }); } catch { /* 公開版省略內部註記 */ } }
    sessionCache.set(file, { mtime: st.mtimeMs, size: st.size, events });
    out.push(...events);
  }
  return out.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
}


export function readMindEvents(file = MIND_EVENTS) {
  let b;
  try { b = fs.readFileSync(file); } catch { return []; }
  const out = [];
  
  for (let i = 0; i < b.length;) { let j = b.indexOf(10, i); if (j < 0) j = b.length; if (j > i) try { out.push(JSON.parse(b.toString('utf8', i, j))); } catch { /* 公開版省略內部註記 */ } i = j + 1; }
  return out;
}







const GROUP_NOTE = /^（(?:這 \d+ 分鐘群裡|你在這個群|群裡這幾分鐘|這批沒有人叫你|整理）|私訊那邊的你|(?:QQ|DC)・[^）]*）)/;
export function groupLines(batch) {
  const out = [];
  let note = false, blank = false;
  for (const line of String(batch ?? '').split('\n').slice(1)) {
    const m = line.match(/^(?:\[\d+\] )?(?:\[((?:\d\d-\d\d )?\d\d:\d\d)\] )?(?:\[\d+\] )?(?![（(]|- )([^：]{1,60}?)(?:（也叫過 (?:[^（）]|（[^（）]*）)*）)?(?:（((?:DC|QQ)(?:・[^）]*)?)）)?(?:（叫你）)?：(.*)$/); 
    if (m) { out.push({ who: m[2], text: m[4], ...(m[3] ? { place: m[3] } : {}), ...(m[1] ? { t: m[1] } : {}) }); note = false; }
    else if (note || !out.length) { /* 公開版省略內部註記 */ }
    else if (blank ? /^[（(]/.test(line) : GROUP_NOTE.test(line)) { note = true; out.at(-1).text = out.at(-1).text.replace(/\n+$/, ''); }
    else out.at(-1).text += `\n${line}`;
    blank = !line.trim();
  }
  return out;
}


function saidAt(t, now) {
  const [day, hm] = t.includes(' ') ? t.split(' ') : ['', t], d = new Date(now + 8 * 3600_000).toISOString(), at = Date.parse(`${day ? `${d.slice(0, 4)}-${day}` : d.slice(0, 10)}T${hm}:00+08:00`);
  if (!at) return now;
  return at <= now + 60_000 ? at : day ? now : at - 86400_000;
}


const DM_NOTE = /\n\n（(?:這句話讓你想起|你此刻心裡|這句是星夢從|他說到「|他這句裡說了|這是語音頻道|語音頻道|你在語音頻道|你現在人在|頻道裡還有別人|他還在講的時候|你剛講到「|之前聊到差不多的事|這段是程式附的|程式整理的|星夢 \d+-\d+ 在私訊|梗百科：|潛意識：|你正在做別的事|小弟還在|\d+:\d+ 群組那段的你)/;


export function digest(events) {
  const lines = []; 
  const tools = []; 
  const usage = []; 
  const calls = new Map();
  const wakeTurn = new Set();
  const groupSid = new Set(); 
  let lastTool = new Map(); 
  const told = new Map(); 
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === 'user/message') {
      const text = textOf(d.content);
      
      if (d.source?.kind === 'plugin:xiaxi-group' || /^【[^】]{0,40}群組 · /.test(text)) { 
        groupSid.add(e.sid);
        for (const g of groupLines(text)) {
          const at = g.t ? saidAt(g.t, e.time) : e.time, key = `${g.place ?? ''}|${g.who}|${g.text}`, was = told.get(key);
          if (was && was.e !== e && Math.abs(was.at - at) < (g.text.length >= 6 ? 600_000 : 60_000)) continue;
          told.set(key, { at, e });
          lines.push({ sid: e.sid, at, who: g.who, text: g.text, group: true, ...(g.place ? { place: g.place } : {}) });
        }
        continue;
      }
      if (String(d.source?.kind ?? '').startsWith('plugin')) { wakeTurn.add(`${e.sid}`); continue; } 
      
      if (!text || d.source?.kind !== 'user') continue;
      wakeTurn.delete(e.sid);
      lastTool.delete(e.sid);
      
      const via = /\n\n（這句是星夢從 (QQ|Discord) 私訊傳來的）/.exec(text)?.[1];
      const said = text.split(DM_NOTE)[0]; 
      lines.push({ sid: e.sid, at: e.time, who: '星夢', text: said.replace(/\n\n（他傳了 \d+ 張圖[\s\S]*$/, '（傳了圖）').replace(/\n\n（他傳了 \d+ 個(語音或音檔|文件)[\s\S]*$/, '（傳了$1）'), ...(via ? { place: via === 'QQ' ? 'QQ' : 'DC' } : {}) });
    } else if (e.type === 'assistant/message') {
      const u = d.usage;
      if (u) usage.push({ at: e.time, input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cache: u.cacheReadTokens ?? 0 });
      if (d.inner) continue; 
      const text = textOf(d.message?.content);
      if (!text || /^[（(]\s*(不說話|不回|不回覆|沉默|略過|沒說話)\s*[）)]$/.test(text)) continue; 
      lines.push({ sid: e.sid, at: e.time, who: '她', text, wake: wakeTurn.has(e.sid), group: groupSid.has(e.sid) });
      const t = lastTool.get(e.sid);
      if (t && t.after.length < 3) t.after.push(text);
    } else if (e.type === 'tool/call') {
      let args = {};
      try { args = JSON.parse(d.arguments || '{}'); } catch { /* 公開版省略內部註記 */ }
      
      if (d.name === 'discord_say' && args.text && !wakeTurn.has(e.sid)) lines.push({ sid: e.sid, at: e.time, who: '她', text: String(args.text), wake: false, group: groupSid.has(e.sid) });
      const t = { sid: e.sid, at: e.time, name: d.name, args, result: '', after: [] };
      calls.set(d.callId, t);
      tools.push(t);
    } else if (e.type === 'tool/result') {
      const t = calls.get(d.message?.toolCallId);
      if (!t) continue;
      t.result = textOf(d.message?.content);
      t.error = Boolean(d.message?.isError) || /^Error:/.test(t.result);
      lastTool.set(e.sid, t);
    } else if (e.type === 'turn/end') {
      lastTool.delete(e.sid);
    }
  }
  return { lines, tools, usage };
}


export function biliFrom(tools, now = Date.now()) {
  const byBv = new Map();
  const searched = [];
  for (const t of tools.filter((x) => x.name === 'bili' && !x.error)) {
    if (t.args.action === 'search' && t.args.keyword) searched.push(String(t.args.keyword));
    if (t.args.action !== 'watch' || !t.args.bvid) continue;
    const head = /^《(.+?)》(\d+:\d+)～(\d+:\d+) \/ (\d+:\d+)/.exec(t.result);
    const owner = /UP 主：(.+?)　長度/.exec(t.result)?.[1] ?? '';
    const sec = (s) => s.split(':').reduce((a, b) => a * 60 + Number(b), 0);
    const w = byBv.get(t.args.bvid) ?? { bvid: t.args.bvid, title: head?.[1] ?? t.args.bvid, owner: '', at: t.at, words: [], hadSubs: false, sawFrames: false, watchedSec: 0, duration: null, quit: null, labeled: false, keyword: null, heard: false };
    if (owner) w.owner = owner;
    if (head) { w.watchedSec = Math.max(w.watchedSec, sec(head[3])); w.duration = sec(head[4]); }
    if (/這一段的字幕：|這一段聽到的/.test(t.result)) w.hadSubs = true; 
    if (/這一段的畫面/.test(t.result)) w.sawFrames = true;
    for (const x of t.after) if (w.words.length < 4) w.words.push(x.replace(/\s+/g, ' ').slice(0, 220));
    w.at = t.at;
    byBv.set(t.args.bvid, w);
  }
  
  for (const t of tools.filter((x) => /desktop_/.test(x.name) && !x.error)) {
    const title = /「(.+?)_哔哩哔哩_bilibili」/.exec(t.result)?.[1];
    if (!title) continue;
    const key = `screen:${title}`;
    const w = byBv.get(key) ?? { bvid: '', title, owner: '', at: t.at, words: [], hadSubs: null, sawFrames: true, watchedSec: 0, duration: null, quit: null, labeled: false, keyword: null, heard: false, screen: true };
    for (const x of t.after) if (w.words.length < 4) w.words.push(x.replace(/\s+/g, ' ').slice(0, 220));
    w.at = t.at;
    byBv.set(key, w);
  }
  const watched = [...byBv.values()].sort((a, b) => b.at - a.at).map((w) => ({ ...w, when: ago(w.at, now) }));
  const day = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
  return { watched, searched: [...new Set(searched)].slice(-12).reverse(), today: watched.filter((w) => new Date(w.at + 8 * 3600_000).toISOString().slice(0, 10) === day).length };
}


export function socialFrom(tools, now = Date.now()) {
  return tools.filter((t) => t.name === 'social_scroll' && !t.error && t.args.site && !t.args.stop && /素材/.test(t.result)).map((t) => {
    const body = t.result.split('\n').filter((l) => l && !/^【|^畫面截圖|^\/|滑到第|熱門動態/.test(l)).join(' ').replace(/\s+/g, ' ');
    return { at: t.at, when: ago(t.at, now), site: { ig: 'IG', fb: 'FB', threads: 'Threads', bluesky: 'Bluesky' }[t.args.site] ?? t.args.site, author: '', text: body.slice(0, 200), url: '', words: t.after.map((x) => x.replace(/\s+/g, ' ').slice(0, 220)) };
  }).reverse();
}


export function booksFrom(tools, now = Date.now()) {
  const names = new Map(); 
  for (const t of tools.filter((x) => /^mcp__fanqie__(search_books|get_book_detail)$/.test(x.name))) {
    for (const m of t.result.matchAll(/"book_id":\s*"(\d+)"[\s\S]{0,400}?"book_name":\s*"([^"]+)"/g)) names.set(m[1], m[2]);
    for (const m of t.result.matchAll(/"book_name":\s*"([^"]+)"[\s\S]{0,400}?"book_id":\s*"(\d+)"/g)) if (!names.has(m[2])) names.set(m[2], m[1]);
  }
  const chapterBook = new Map(); 
  for (const t of tools.filter((x) => x.name === 'mcp__fanqie__get_simple_directory' || x.name === 'mcp__fanqie__get_book_directory')) {
    for (const m of t.result.matchAll(/"item_id":\s*"(\d+)"/g)) chapterBook.set(m[1], String(t.args.book_id ?? ''));
  }
  const books = new Map();
  for (const t of tools.filter((x) => /^mcp__fanqie__(get_chapter_content|get_content|get_raw_content)$/.test(x.name))) {
    const bid = String(t.args.book_id ?? chapterBook.get(String(t.args.item_id ?? '')) ?? '');
    const b = books.get(bid) ?? { bvid: null, title: names.get(bid) ?? (bid ? `番茄小說 ${bid}` : '番茄小說'), owner: '', at: t.at, words: [], read: 0, failed: 0, heard: false, duration: null, quit: null };
    if (t.error) b.failed++; else b.read++;
    for (const x of t.after) if (b.words.length < 4) b.words.push(x.replace(/\s+/g, ' ').slice(0, 220));
    b.at = t.at;
    books.set(bid, b);
  }
  return [...books.values()].sort((a, b) => b.at - a.at).map((b) => ({ ...b, when: ago(b.at, now) }));
}




const binOf = (file) => `${file.replace(/\.json$/, '')}.bin`;
const int8 = (raw) => { let m = 0; for (const x of raw) m = Math.max(m, Math.abs(x)); const v = new Int8Array(raw.length); for (let i = 0; i < v.length; i++) v[i] = m ? Math.round((raw[i] * 127) / m) : 0; return v; };
const record = (h, v) => { const b = Buffer.alloc(22 + v.length); b.write(h, 0, 20, 'hex'); b.writeUInt16LE(v.length, 20); b.set(Buffer.from(v.buffer, v.byteOffset, v.length), 22); return b; };

function convertVecs(file, bin) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return; }
  const tmp = `${bin}.tmp`, out = fs.openSync(tmp, 'w', 0o600), buf = Buffer.alloc(8 << 20), re = /"([0-9a-f]{40})":\[([^\]]*)\]/g;
  try {
    for (let rest = '', n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
      rest += buf.latin1Slice(0, n);
      const recs = [];
      let end = 0;
      for (let m; (m = re.exec(rest));) { recs.push(record(m[1], int8(m[2].split(',').map(Number)))); end = re.lastIndex; }
      if (recs.length) fs.writeSync(out, Buffer.concat(recs));
      rest = rest.slice(end);
    }
  } finally { fs.closeSync(fd); fs.closeSync(out); }
  fs.renameSync(tmp, bin);
}

let vecCache = { bin: '', mtime: 0, size: 0, good: 0, map: new Map() }; 
export function loadVecs(file = VEC_CACHE) {
  const bin = binOf(file);
  try {
    if (!fs.existsSync(bin)) convertVecs(file, bin);
    const st = fs.statSync(bin);
    if (vecCache.bin === bin && vecCache.mtime === st.mtimeMs && vecCache.size === st.size) return vecCache.map;
    const b = fs.readFileSync(bin), map = new Map();
    let i = 0;
    while (i + 22 <= b.length) { const n = b.readUInt16LE(i + 20); if (i + 22 + n > b.length) break; map.set(b.toString('hex', i, i + 20), new Int8Array(b.buffer, b.byteOffset + i + 22, n)); i += 22 + n; }
    vecCache = { bin, mtime: st.mtimeMs, size: st.size, good: i, map };
    return map;
  } catch { return new Map(); }
}


export async function embedMissing(texts, { file = VEC_CACHE, embed }) {
  const vecs = loadVecs(file);
  const todo = [...new Set(texts.map((t) => t.slice(0, 600)).filter((t) => t && !vecs.has(hash(t))))].slice(0, 64);
  if (!todo.length) return 0;
  const got = await embed(todo), recs = [];
  todo.forEach((t, i) => { if (!Array.isArray(got?.[i])) return; const h = hash(t), v = int8(got[i]); vecs.set(h, v); recs.push(record(h, v)); });
  if (!recs.length) return 0;
  const bin = binOf(file);
  fs.mkdirSync(path.dirname(bin), { recursive: true, mode: 0o700 });
  if (vecCache.bin === bin && vecCache.size !== vecCache.good) fs.truncateSync(bin, vecCache.good); 
  fs.appendFileSync(bin, Buffer.concat(recs), { mode: 0o600 });
  const st = fs.statSync(bin);
  vecCache = { bin, mtime: st.mtimeMs, size: st.size, good: st.size, map: vecs };
  return recs.length;
}




const simCache = new Map(); 
const lenOf = (v) => { let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i]; return Math.sqrt(n) || 1; };
export function simNeighbors(hashes, vecs, key = '') {
  let c = simCache.get(key);
  if (!c) {
    c = { len: new Map(), best: new Map() };
    simCache.set(key, c);
    
    if (key) try { for (const [h, list] of Object.entries(JSON.parse(fs.readFileSync(`${key}.sim.json`, 'utf8')))) if (vecs.has(h) && Array.isArray(list)) c.best.set(h, list); } catch { /* 公開版省略內部註記 */ }
  }
  const put = (h, g, sim) => { const b = c.best.get(h); let i = b.length; while (i > 0 && b[i - 1][1] < sim) i -= 1; if (i < NEIGHBORS) { b.splice(i, 0, [g, sim]); if (b.length > NEIGHBORS) b.pop(); } };
  const fresh = [...new Set(hashes)].filter((h) => !c.best.has(h) && vecs.has(h)), added = fresh.length;
  if (added) for (const h of c.best.keys()) if (!c.len.has(h) && vecs.has(h)) c.len.set(h, lenOf(vecs.get(h))); 
  for (const h of fresh) {
    const u = vecs.get(h), lu = lenOf(u);
    c.best.set(h, []);
    for (const [g, lg] of c.len) {
      const v = vecs.get(g);
      if (v?.length !== u.length) continue;
      let dot = 0;
      for (let i = 0; i < u.length; i++) dot += u[i] * v[i];
      const sim = dot / (lu * lg);
      if (sim >= SIM_MIN) { put(h, g, sim); put(g, h, sim); }
    }
    c.len.set(h, lu);
  }
  if (added && key) try { fs.writeFileSync(`${key}.sim.json`, JSON.stringify(Object.fromEntries(c.best)), { mode: 0o600 }); } catch { /* 公開版省略內部註記 */ }
  return c.best;
}


export function collectHer({ home = HER_HOME, sessionsDir = HER_SESSIONS, vecFile = VEC_CACHE, outbox = OUTBOX, nowFile = BILI_NOW, stateFile = HOME_STATE, readingFile = READING, groupLog = GROUP_LOG, moodFile = '', feelFile = FEEL.file, openingFile = OPENING_FILE, now = Date.now(), mindEvents = sessionsDir === HER_SESSIONS ? MIND_EVENTS : '', groupEvents = sessionsDir === HER_SESSIONS ? GROUP_EVENTS : '' } = {}) { 
  const { lines, tools, usage } = digest([...readSessions(sessionsDir), ...readMindEvents(mindEvents), ...readMindEvents(groupEvents)].sort((a, b) => (a.time ?? 0) - (b.time ?? 0)));
  
  const minePlace = new Map();
  for (const l of read(groupLog).split('\n')) { try { const r = JSON.parse(l); if (r.mine && r.place) minePlace.set(String(r.text).trim(), r.place); } catch { /* 公開版省略內部註記 */ } }
  for (const l of lines) if (l.group && l.who === '她' && !l.place) { const p = minePlace.get(String(l.text).trim()); if (p) l.place = p; }
  const nodes = [];
  const node = (n) => { const body = n.text.replace(/\s+/g, ' '); nodes.push({ scope: 'dm:星夢', stage: 'detail', pinned: false, who: null, mentions: 0, imp: 50, ...n, when: ago(n.at, now), date: dateOf(n.at), recent: now - n.at < 72 * 3600_000, hasVec: false, text: n.text.slice(0, 600), body: body.slice(0, 300), short: body.slice(0, 42) + (body.length > 42 ? '…' : '') }); };
  
  const ls = (d) => { try { return fs.readdirSync(path.join(home, d)).filter((f) => f.endsWith('.md')); } catch { return []; } };
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return now; } };
  for (const f of ls('persona')) node({ id: `f:persona/${f}`, cat: '狀態', kind: 'state', pinned: true, imp: 90, scope: 'self', at: mtime(path.join(home, 'persona', f)), text: read(path.join(home, 'persona', f)).trim() || f });
  
  for (const f of [...ls('diary'), ...ls('diary/archive').map((a) => `archive/${a}`)]) node({ id: `f:diary/${f}`, cat: '日記', kind: 'diary', imp: 75, scope: 'self', at: Date.parse(`${path.basename(f).slice(0, 10)}T23:00:00+08:00`) || mtime(path.join(home, 'diary', f)), text: read(path.join(home, 'diary', f)).trim() });
  
  for (const f of ls('thoughts')) node({ id: `f:thoughts/${f}`, cat: '她的想法', kind: 'note', imp: 70, scope: 'self', at: mtime(path.join(home, 'thoughts', f)), text: read(path.join(home, 'thoughts', f)).trim() || f });
  for (const f of ls('notes')) node({ id: `f:notes/${f}`, cat: '筆記', kind: 'note', imp: 70, scope: 'self', at: mtime(path.join(home, 'notes', f)), text: `${f.replace(/\.md$/, '')}\n${read(path.join(home, 'notes', f)).trim()}` });
  
  for (const it of readMemories(path.join(home, 'live', 'memories.json'))) {
    const status = inOpening(it, now) ? '在開場' : isForgotten(it, now) ? '已遺忘' : '淡了';
    const fade = fadeDays(it);
    node({ id: `r:${it.id}`, cat: '記憶條目', kind: 'mem', imp: MEM_IMP[it.level] ?? 60, stage: MEM_STAGE[status], pinned: fade === Infinity, scope: 'self', at: it.touchedAt ?? it.at ?? now, text: it.text,
      mem: { level: it.level, trust: it.trust, source: it.source ?? '', hits: it.hits ?? 0, status, fadeDays: fade === Infinity ? null : Math.round(fade), wrote: dateOf(it.at ?? now), mood: it.mood ?? null, recallMood: it.recallMood ?? null } });
  }
  
  
  const groupCat = (place) => (String(place ?? '').startsWith('QQ') ? 'QQ 群組' : String(place ?? '').startsWith('DC') ? 'DC 群組' : '群組');
  lines.forEach((l, i) => { const me = l.who === '她'; node({ id: `m:${i}`, cat: l.group ? groupCat(l.place) : me ? '她說的' : '私訊', kind: 'event', who: me ? null : l.who, ...(l.place ? { place: l.place } : {}), imp: me ? 55 : 45, scope: l.group ? (groupCat(l.place) === 'QQ 群組' ? 'channel:qq' : 'channel:discord') : l.wake ? 'self' : 'dm:星夢', at: l.at, sid: l.sid, text: `${!me ? `${l.who}${l.place ? `（${l.place}）` : ''}` : l.group ? `她（${l.place ? l.place : '群組'}）` : l.wake ? '她（自己的時間）' : '她'}：${l.text}` }); });
  
  read(outbox).split('\n').filter(Boolean).forEach((l, i) => { try { const x = JSON.parse(l); node({ id: `o:${i}`, cat: '她說的', kind: 'event', imp: 65, scope: 'dm:星夢', at: Date.parse(x.at) || now, text: `她主動私訊：${x.text}` }); } catch { /* 公開版省略內部註記 */ } });
  const bili = biliFrom(tools, now);
  const social = socialFrom(tools, now);
  const books = booksFrom(tools, now);
  for (const w of bili.watched) node({ id: `b:${w.bvid}`, cat: '事件', kind: 'event', imp: 60, scope: 'self', at: w.at, text: `在 B 站看了《${w.title}》（${w.owner}）${w.words.length ? `：${w.words.join(' ')}` : ''}` });
  for (const [i, b] of books.entries()) node({ id: `k:${i}`, cat: '事件', kind: 'event', imp: 60, scope: 'self', at: b.at, text: `讀了《${b.title}》${b.read} 章${b.failed ? `（${b.failed} 章讀不到）` : ''}${b.words.length ? `：${b.words.join(' ')}` : ''}` });
  for (const [i, s] of social.entries()) node({ id: `s:${i}`, cat: '事件', kind: 'event', imp: 50, scope: 'self', at: s.at, text: `滑 ${s.site}${s.words.length ? `：${s.words.join(' ')}` : `：${s.text}`}` });

  
  const links = [];
  const seen = new Set();
  const add = (a, b, type, w, why) => { const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (a === b || seen.has(k)) return; seen.add(k); links.push({ s: a, t: b, type, w: Math.round(w * 100) / 100, why }); };
  const vecs = loadVecs(vecFile);
  
  const hs = nodes.map((n) => hash(n.text.slice(0, 600)));
  const best = simNeighbors(hs, vecs, vecFile);
  const firstOf = new Map(); 
  hs.forEach((h, i) => { if (!vecs.has(h)) return; nodes[i].hasVec = true; if (!firstOf.has(h)) firstOf.set(h, i); });
  hs.forEach((h, i) => {
    for (const [g, sim] of best.get(h) ?? []) { const k = firstOf.get(g); if (k !== undefined) add(nodes[i].id, nodes[k].id, 'sim', Math.min(1, (sim - 0.5) / 0.4), `語意相近（向量相似度 ${sim.toFixed(2)}）`); }
  });
  const talk = nodes.filter((n) => n.id.startsWith('m:'));
  for (let i = 1; i < talk.length; i++) if (talk[i].sid === talk[i - 1].sid && talk[i].at - talk[i - 1].at < CHAIN_GAP_MS) add(talk[i - 1].id, talk[i].id, 'chain', 0.8, `同一段對話，隔 ${Math.max(1, Math.round((talk[i].at - talk[i - 1].at) / 60_000))} 分鐘`);
  const words = nodes.map((n) => keywords(n.text));
  const owners = new Map();
  words.forEach((set, i) => { for (const w of set) (owners.get(w) ?? owners.set(w, []).get(w)).push(i); });
  const sharedWords = new Map();
  for (const [w, list] of owners) { if (list.length > 24) continue; for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) { const k = `${list[x]}|${list[y]}`; (sharedWords.get(k) ?? sharedWords.set(k, []).get(k)).push(w); } }
  const used = nodes.map(() => 0);
  for (const [k, ws] of [...sharedWords.entries()].filter(([, v]) => v.length >= 3).sort((a, b) => b[1].length - a[1].length)) { 
    const [i, j] = k.split('|').map(Number);
    if (used[i] >= CO_PER_NODE || used[j] >= CO_PER_NODE) continue;
    used[i]++; used[j]++;
    add(nodes[i].id, nodes[j].id, 'cokey', Math.min(1, ws.length / 5), `共有 ${ws.length} 個關鍵詞：${ws.slice(0, 5).join('、')}`);
  }
  
  const people = new Map();
  for (const n of nodes) if (n.who) (people.get(n.who) ?? people.set(n.who, []).get(n.who)).push(n);
  for (const [who, said] of people) {
    if (said.length < 2) continue;
    const id = `p:${who}`;
    
    const from = who === '星夢' ? [] : [...new Set(said.map((n) => n.place).filter((p) => p && p !== 'QQ' && p !== 'DC'))];
    nodes.push({ id, cat: '人', label: from.length ? `${who}（${from.slice(0, 2).join('、')}${from.length > 2 ? '…' : ''}）` : who, ...(from.length ? { from } : {}), count: said.length, imp: who === '星夢' ? 100 : 70, stage: 'detail', scope: '', at: 0, body: '', short: who, when: '' });
    for (const n of said) add(id, n.id, 'who', 0.3, `${who}說的`);
  }

  
  const days = {};
  for (const u of usage) { const d = new Date(u.at + 8 * 3600_000).toISOString().slice(5, 10); const x = (days[d] ??= { input: 0, output: 0, cache: 0, calls: 0 }); x.input += u.input; x.output += u.output; x.cache += u.cache; x.calls++; }
  const count = (key) => nodes.filter((n) => n.cat !== '人').reduce((o, n) => ({ ...o, [key(n)]: (o[key(n)] ?? 0) + 1 }), {});
  
  const herName = /我叫([^。，\s]{1,8})/.exec(read(path.join(home, 'persona', '名字.md')))?.[1] ?? '';
  return {
    her: true,
    herName,
    
    
    generatedAt: dateOf(now), ops: null, heart: null, emotion: null, growth: null, self: null,
    mood: moodFile ? moodFrom(moodFile, moodLabels(), now) : null, opening: openingFrom(openingFile, stateFile, now),
    feel: (({ text, at } = {}) => (text ? { text, when: ago(Date.parse(at), now), at } : null))(feelNow({ file: feelFile, now }) ?? undefined),
    game: { task: null, plan: null, progress: [], places: {}, remarks: [] },
    nodes, links,
    bili: { now: biliNow(nowFile, now), rest: null, left: 0, backlog: false, today: bili.today, next: null, searched: bili.searched, watched: bili.watched },
    books,
    reading: readingFrom(readingFile, now),
    social,
    schedule: scheduleFrom(stateFile, now),
    stats: {
      stage: count(() => '清晰'),
      scope: count((n) => (n.scope === 'self' ? '她自己的' : '跟星夢')),
      vec: nodes.filter((n) => n.hasVec).length, archive: 0, inbox: 0, simMin: SIM_MIN,
      tokens: Object.entries(days).map(([day, x]) => ({ day, ...x })).sort((a, b) => b.day.localeCompare(a.day)),
      sessions: new Set(lines.map((l) => l.sid)).size,
    },
  };
}
