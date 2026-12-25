
import fs from 'node:fs';
import { callsWan, withoutMediaNames } from '../../dsh-bridge/lib/group-focus.js';
import path from 'node:path';
import { BRIDGE_DIR, isRoom, looksOwner } from '../../dsh-bridge/lib/paths.js';


export const FISH_TOKEN_FILE = path.join(BRIDGE_DIR, 'token');

export const FISH_URL_FILE = path.join(BRIDGE_DIR, 'url');

export const FISH_OUTBOX_FILE = path.join(BRIDGE_DIR, 'outbox.jsonl');

export const FISH_GROUP_OUTBOX_FILE = path.join(BRIDGE_DIR, 'group-outbox.jsonl');
const PART_MAX = 1900; 



export const GIVE_UP = { tries: 5, ms: 60_000 };
const FAILS = new Map(); 




export const DM_TYPE = { baseMs: 600, perCharMs: 200, maxMs: 5000 };
export function burstGap(row, prevAt, rand = Math.random) {
  if (!row?.at || row.at !== prevAt) return 0;
  return Math.min(DM_TYPE.maxMs, DM_TYPE.baseMs + DM_TYPE.perCharMs * [...String(row.text ?? '')].length) + 700 + rand() * 1800;
}


export function outboxStart(file) {
  const mark = { at: 0 };
  try { mark.at = fs.readFileSync(file).lastIndexOf(10) + 1; }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  saveMark(`${file}.offset`, mark.at, mark);
  return mark;
}


function saveMark(offsetFile, at, mark) {
  if (!mark) return fs.writeFileSync(offsetFile, String(at));
  mark.at = at;
  try {
    fs.writeFileSync(offsetFile, String(at));
    delete mark.warned;
  } catch (err) {
    if (!mark.warned) console.warn(`Discord 寄件進度寫不進 ${path.basename(offsetFile)}（${err.code}），繼續用記憶體進度。`);
    mark.warned = true;
  }
}


export async function drainOutbox(send, { faces = false, file = FISH_OUTBOX_FILE, offsetFile = `${file}.offset`, mark, giveUp = GIVE_UP, onGiveUp = null, now = () => Date.now() } = {}) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return 0; }
  let offset = mark?.at ?? 0;
  if (!mark) {
    try { offset = Number(fs.readFileSync(offsetFile, 'utf8')) || 0; } catch { /* 公開版省略內部註記 */ }
  }
  if (offset > buf.length) { 
    offset = 0;
    if (mark) saveMark(offsetFile, offset, mark);
  }
  let n = 0;
  while (offset < buf.length) {
    let end = buf.indexOf(10, offset);
    if (end < 0) break; 
    const line = buf.subarray(offset, end).toString('utf8');
    let text = '', row = {};
    try { row = JSON.parse(line); text = String(row.text ?? '').trim(); } catch { /* 公開版省略內部註記 */ }
    if (row.face ? faces : text || row.audio) { 
      try {
        await send(text, row);
        n += 1;
        FAILS.delete(offsetFile);
      } catch (err) {
        const was = FAILS.get(offsetFile);
        const f = was?.offset === offset ? was : { offset, tries: 0, first: now() };
        f.tries += 1;
        FAILS.set(offsetFile, f);
        if (f.tries < giveUp.tries || now() - f.first < giveUp.ms) throw err; 
        FAILS.delete(offsetFile);
        
        if (faces && text && !row.face) {
          const next = buf.indexOf(10, end + 1);
          if (next !== -1) {
            let pic;
            try { pic = JSON.parse(buf.subarray(end + 1, next).toString('utf8')); } catch { /* 公開版省略內部註記 */ }
            if (pic?.face && pic.after === true && pic.room === row.room && pic.via === row.via && pic.account === row.account) {
              end = next;
              row.skippedFace = true;
              
              if (pic.replyPart) row.skippedPart = { room:pic.room, replyBatch:pic.replyBatch, replyPart:pic.replyPart };
            }
          }
        }
        try { await onGiveUp?.(text, row, err, f.tries); } catch { /* 公開版省略內部註記 */ }
      }
    }
    offset = end + 1;
    saveMark(offsetFile, offset, mark);
  }
  return n;
}


export function failedNote(text, row, err, tries) {
  const room = isRoom(row?.room) ? String(row.room) : '';
  return {
    scene: 'group', speaker: '（發送失敗）', title: '群組', channel: `failed:${room || 'discord'}`, ...(room ? { room } : {}), called: false,
    text: `你說的這句沒發出去，試了 ${tries} 次都失敗（${String(err?.message ?? err).slice(0, 80)}），已經不再試：「${row?.face ? '表情包 ' + row.face.no + ' 號' : String(text).slice(0, 100)}」${row?.skippedFace ? '。接在後面的表情包也沒發。' : ''}`,
  };
}



export function callNames(v = process.env.QQ_NAMES) {
  return String(v ?? '汀晚,晚晚,小晚子,阿晚').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}



export const PAIR_NAMES = ['夜晚'];


export function callsHer(text, names = callNames(), directed = false) {
  const t = withoutMediaNames(text, '');
  if ([...names, ...PAIR_NAMES].some((n) => n && n !== '晚' && t.includes(n))) return true;
  return !directed && callsWan(text);
}





export const notOwner = (name) => (looksOwner(name) ? '星夢（不是本人）' : name);


export function trimAuthored(text, authored) {
  const trimmed = text.trim();
  if (authored) {
    const offset = text.length - text.trimStart().length;
    let n = 0;
    for (const [a,b] of authored) {
      const start = Math.max(0,a-offset), end = Math.min(trimmed.length,b-offset);
      if (start < end) authored[n++] = [start,end];
    }
    authored.length = n;
  }
  return trimmed;
}


export function discordGroupSource(content, selfId, repliedUserId) {
  const text = String(content ?? '');
  const body = text.replace(/^\s*>>>[\s\S]*/m, '').replace(/^\s*>.*$/gm, '')
    .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, '');
  const mentionedOther = Boolean(repliedUserId && repliedUserId !== selfId) ||
    [...body.matchAll(/<@!?(\d+)>/g)].some(m => m[1] !== selfId);
  return { sourceText: text.replace(/<@!?\d+>/g, ' '), mentionedOther };
}


export function fishBody(msg, ownerId) {
  if (msg.isDM && msg.authorId === ownerId) return { text: msg.text, ...(msg.unconfirmed && {unconfirmed:true}), scene: 'private', ...(msg.images?.length ? { images: msg.images } : {}) }; 
  if (msg.isDM) return { text: msg.text, scene: 'private', guest: true, room: 'channel', channel: `discord:${msg.authorId}`, speaker: notOwner(msg.authorName), title: `Discord ${msg.authorName}` };
  
  
  return { text: msg.text, scene: 'group', ...(msg.unconfirmed && {unconfirmed:true}), ...(Array.isArray(msg.authored) && { authored: msg.authored }), ...(msg.wanDirected && { wanDirected:true }), ...(msg.wanSingle && { wanSingle:true }), channel: `discord-group:${msg.channelId}`, speaker: msg.authorId === ownerId ? '星夢' : notOwner(msg.authorName), title: 'Discord 群組', ...(/^\d+$/.test(String(msg.channelId)) ? { room: `dc:${msg.channelId}` } : {}), ...(msg.place ? { place: msg.place } : {}), ...(msg.messageId ? { messageId: msg.messageId } : {}), called: Boolean(msg.calledMe), ...(msg.mentionedOther === true && { mentionedOther: true }), ...(msg.images?.length ? { images: msg.images } : {}), ...(ownerId && msg.authorId === ownerId ? { owner: true } : {}), ...(msg.authorId ? { uid: `dc:${msg.authorId}` } : {}) }; 
}


const GRAPHEMES = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function partEnd(s, from) {
  const max = from + PART_MAX;
  if (max >= s.length) return s.length;
  if (GRAPHEMES) {
    let cut = from;
    for (const g of GRAPHEMES.segment(s.slice(from, max + 64))) { const end = from + g.index + g.segment.length; if (end > max) break; cut = end; }
    if (cut > from) return cut;
  }
  const lo = s.charCodeAt(max), hi = s.charCodeAt(max - 1);
  return lo >= 0xDC00 && lo <= 0xDFFF && hi >= 0xD800 && hi <= 0xDBFF ? max - 1 : max;
}


export function fishParts(text) {
  const s = String(text ?? '').replace(/\[([^\]\n]+)\]\((?!https?:\/\/)[^)\s]+\)/g, '$1').trim();
  const out = [];
  for (let i = 0; i < s.length;) { const end = partEnd(s, i); out.push(s.slice(i, end)); i = end; }
  return out;
}



function spokenOf(r) {
  const spoken = (Array.isArray(r.said) ? r.said : []).filter((s) => s.uncommitted).map((s) => String(s.text ?? '').trim()).filter(Boolean);
  return spoken.length ? spoken : [String(r.herReply ?? '').trim()].filter(Boolean);
}




export const RETRY = { ms: 3000, max: 40 }


export function createGroupDelivery({ send = tellGroup, prepareMs = 30_000, retry = RETRY, now = Date.now } = {}) {
  const tails = new Map();
  
  async function ready(prepare, fallback) {
    let timer;
    const timeout = new Error('準備群組訊息逾時');
    try {
      const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), prepareMs); });
      const body = await Promise.race([Promise.resolve().then(prepare), limit]);
      return { body, at: now() };
    } catch (err) {
      if (!fallback) throw err;
      return { body: fallback(err === timeout ? timeout.message : '準備群組訊息失敗'), at: now() };
    } finally { clearTimeout(timer); }
  }
  
  return async function deliver(room, prepare, fallback, valid) {
    const turn = Promise.allSettled([tails.get(room), ready(prepare, fallback)]).then(([, prepared]) => {
      if (prepared.status === 'rejected') throw prepared.reason;
      const { body, at } = prepared.value;
      
      if (!body || (valid && !valid())) return { ok: true };
      const spent = Math.floor(Math.max(0, now() - at) / retry.ms);
      return send(body, { ...(valid && {valid}), retry: { ...retry, max: Math.max(0, retry.max - spent) } });
    });
    tails.set(room, turn);
    try { return await turn; }
    finally { if (tails.get(room) === turn) tails.delete(room); }
  };
}

const unreachable = (err) => /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EADDRNOTAVAIL/.test(`${err?.message ?? err} ${err?.cause?.code ?? ''}`)

export async function whenUp(send, { retry = RETRY, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; ; i += 1) {
    try { return await send() } catch (err) { if (i >= retry.max || !unreachable(err)) throw err; await sleep(retry.ms) }
  }
}



export async function askFish(body, { onSay = async () => {}, urlFile = FISH_URL_FILE, tokenFile = FISH_TOKEN_FILE, fetchFn = fetch, timeoutMs = 5 * 60_000, retry = RETRY, sleep } = {}) {
  const res = await whenUp(() => {
    const url = fs.readFileSync(urlFile, 'utf8').trim(); 
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    return fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ ...body, stream: true }), signal: AbortSignal.timeout(timeoutMs) });
  }, { retry, sleep });
  if (!res.ok) { const r = await res.json().catch(() => ({})); return { ok: false, said: 0, note: r.error ?? r.note ?? `HTTP ${res.status}` }; }
  let said = 0;
  if (!String(res.headers?.get?.('content-type') ?? '').includes('ndjson')) {
    const r = await res.json().catch(() => ({}));
    for (const t of r.ok === false ? [] : spokenOf(r)) { await onSay(t); said += 1; }
    return { ok: r.ok !== false, said, note: r.note ?? '' };
  }
  
  let done = {}, buf = '';
  const dec = new TextDecoder();
  const take = async (line) => {
    if (!line.trim()) return;
    const m = JSON.parse(line);
    if (m.type === 'sticker' && m.face && body.via === 'qq') { await onSay('', false, false, m.face); said += 1; }
    else if (m.type === 'say' && m.text?.trim()) { await onSay(m.text.trim(), m.quote === true, typeof m.voice === 'string' ? m.voice : m.voice === true); said += 1; } else if (m.type === 'done') done = m; 
  };
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) await take(l);
  }
  await take(buf);
  return { ok: done.ok !== false, said, note: done.note ?? '' };
}


export async function warmFish(body, { urlFile = FISH_URL_FILE, tokenFile = FISH_TOKEN_FILE, fetchFn = fetch } = {}) {
  const url = fs.readFileSync(urlFile, 'utf8').trim().replace(/\/say$/, '/warm');
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(5_000) });
  return { ok: res.ok };
}


export async function reactFish(body, { urlFile = FISH_URL_FILE, tokenFile = FISH_TOKEN_FILE, fetchFn = fetch } = {}) {
  try {
    const url = fs.readFileSync(urlFile, 'utf8').trim().replace(/\/say$/, '/react');
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000) });
    return res.ok ? String((await res.json()).text ?? '').trim() : '';
  } catch { return ''; }
}



export async function tellTyping({ urlFile = FISH_URL_FILE, tokenFile = FISH_TOKEN_FILE, fetchFn = fetch } = {}) {
  try {
    const url = fs.readFileSync(urlFile, 'utf8').trim().replace(/say$/, 'typing'); 
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{}', signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch { return false; }
}


export async function tellGroup(body, { urlFile = FISH_URL_FILE, tokenFile = FISH_TOKEN_FILE, fetchFn = fetch, retry = RETRY, sleep, valid } = {}) {
  const res = await whenUp(() => {
    if (valid && !valid()) return null;
    const url = fs.readFileSync(urlFile, 'utf8').trim().replace(/\/say$/, '/group'); 
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    return fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  }, { retry, sleep });
  if (valid && !res) return {ok:true};
  if (!res.ok) return { ok: false, note: `HTTP ${res.status}` };
  return { ok: (await res.json().catch(() => ({}))).ok !== false };
}
