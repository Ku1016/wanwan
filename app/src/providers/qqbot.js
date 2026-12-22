





import { DOC_EXTS, extOf } from '../../dsh-bridge/lib/doc.js';
import { MEDIA_MAX, MEDIA_MAX_BYTES } from './discord-media.js';
import { callsHer, notOwner } from './fish-bridge.js';

export const API = 'https://api.bot.qq.com'; 
export const TOKEN_URL = 'https://api.bot.qq.com/app/getAppAccessToken';
export const INTENTS = 1 << 25; 

export const REPLY = { ms: 60 * 60_000, group: 5, c2c: 4 };


export function tokenKeeper({ appId, secret, fetchFn = fetch, now = Date.now }) {
  let tok = '', until = 0, busy = null;
  const fetchToken = async () => {
    const r = await fetchFn(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appId, clientSecret: secret }), signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error(`拿不到 access token（HTTP ${r.status}${j.code != null ? `，code ${j.code}` : ''}${j.message ? `：${String(j.message).slice(0, 80)}` : ''}）`);
    tok = String(j.access_token);
    until = now() + (Number(j.expires_in) || 7200) * 1000; 
    return tok;
  };
  return () => (tok && now() < until - 60_000 ? Promise.resolve(tok) : (busy ??= fetchToken().finally(() => { busy = null; })));
}


export function makeApi({ token, fetchFn = fetch, base = API }) {
  return async (method, p, body) => {
    const r = await fetchFn(`${base}${p}`, { method, headers: { authorization: `QQBot ${await token()}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000) });
    const text = await r.text();
    let j = {};
    try { j = text ? JSON.parse(text) : {}; } catch { /* 公開版省略內部註記 */ }
    if (!r.ok || (typeof j.code === 'number' && j.code !== 0 && j.id == null)) throw Object.assign(new Error(`官方回 ${j.code ?? `HTTP ${r.status}`}：${String(j.message ?? text).slice(0, 120)}`), { code: j.code ?? r.status });
    return j;
  };
}




export function connectGateway({ api, token, intents = INTENTS, onEvent = () => {}, onReady = () => {}, log = () => {}, WebSocketImpl = WebSocket, setTimer = setTimeout, clearTimer = clearTimeout, setRepeat = setInterval, clearRepeat = clearInterval }) {
  let ws = null, beat = null, retry = null, seq = null, session = '', live = false, closed = false, wait = 1000;
  const send = (op, d) => { try { ws?.send(JSON.stringify({ op, d })); } catch { /* 公開版省略內部註記 */ } };
  const stopBeat = () => { if (beat) { clearRepeat(beat); beat = null; } };
  
  const again = () => {
    live = false;
    stopBeat();
    if (closed || retry) return;
    retry = setTimer(() => { retry = null; open().catch((e) => { log(`連不上官方：${e.message}`); again(); }); }, wait);
    wait = Math.min(wait * 2, 60_000);
  };
  async function open() {
    const { url } = await api('GET', '/gateway');
    const tok = await token();
    if (closed) return;
    const sock = new WebSocketImpl(String(url));
    ws = sock;
    sock.onmessage = (e) => {
      let m;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.s != null) seq = m.s;
      if (m.op === 10) {
        stopBeat();
        beat = setRepeat(() => send(1, seq), Number(m.d?.heartbeat_interval) || 45_000);
        if (session) send(6, { token: `QQBot ${tok}`, session_id: session, seq });
        else send(2, { token: `QQBot ${tok}`, intents, shard: [0, 1], properties: {} });
      } else if (m.op === 0) {
        if (m.t === 'READY') { session = String(m.d?.session_id ?? ''); live = true; wait = 1000; onReady(m.d ?? {}); } else if (m.t === 'RESUMED') { live = true; wait = 1000; log('接回官方的連線（斷線時的事件會補給）'); } else onEvent(m.t, m.d ?? {});
      } else if (m.op === 7) { try { sock.close(); } catch { /* 公開版省略內部註記 */ } } else if (m.op === 9) { session = ''; seq = null; log('官方說 session 不能用了，重新登入'); try { sock.close(); } catch { /* 公開版省略內部註記 */ } }
    };
    sock.onclose = (e) => { if (ws !== sock) return; log(`官方的連線斷了${e?.code ? `（${e.code}${e.reason ? ` ${e.reason}` : ''}）` : ''}，等一下重連`); again(); };
    sock.onerror = () => { /* 公開版省略內部註記 */ };
  }
  open().catch((e) => { log(`連不上官方：${e.message}`); again(); });
  return { ready: () => live, close: () => { closed = true; live = false; stopBeat(); if (retry) clearTimer(retry); try { ws?.close(); } catch { /* 公開版省略內部註記 */ } } };
}



export function botText(content, d = {}, selfId = '') {
  const face = (ext) => { try { return String(JSON.parse(Buffer.from(ext, 'base64').toString('utf8')).text ?? '').replace(/^\[|\]$/g, ''); } catch { return ''; } };
  const who = (id) => {
    const x = (d.mentions ?? []).find((y) => [y.member_openid, y.user_openid, y.id].includes(id));
    return x?.is_you || (selfId && id === selfId) ? '你' : String(x?.nickname || x?.username || x?.member_nickname || '某人');
  };
  return String(content ?? '')
    .replace(/<faceType=[^>]*?ext="([^"]*)"[^>]*>/g, (_, ext) => `[表情${face(ext) ? `：${face(ext)}` : ''}]`)
    .replace(/<faceType=[^>]*>/g, '[表情]')
    .replace(/<@all>/g, '@全體成員')
    .replace(/<@!?([0-9A-Za-z_-]+)>/g, (_, id) => `@${who(id)}`)
    .trim();
}


export function botFiles(atts = []) {
  const files = [], notes = [], missed = [];
  const url = (u) => (/^https?:\/\//.test(String(u)) ? String(u) : `https://${String(u ?? '').replace(/^\/\//, '')}`); 
  for (const a of [].concat(atts ?? [])) {
    const type = String(a?.content_type ?? ''), name = String(a?.filename ?? '');
    if (Number(a?.size) > MEDIA_MAX_BYTES) { notes.push(`[${name || '檔案'}：太大，沒收]`); missed.push({ label: name, why: '檔案太大' }); continue; }
    if (type === 'voice') { if (a.voice_wav_url) files.push({ url: url(a.voice_wav_url), kind: 'audio', label: '語音' }); else missed.push({ label: '語音', why: '沒有收到音檔' }); notes.push(a.asr_refer_text ? `[語音：${a.asr_refer_text}]` : '[語音]'); } else if (type.startsWith('image/')) files.push({ url: url(a.url), kind: 'image', label: name || '圖' });
    else if (type.startsWith('video/')) files.push({ url: url(a.url), kind: 'video', label: name || '影片' });
    else if (DOC_EXTS.has(extOf(name))) { files.push({ url: url(a.url), kind: 'doc', label: name }); notes.push(`[檔案：${name}]`); } else {
      notes.push(`[檔案：${name || '不明'}（格式不收）]`);
      missed.push({ label: name, why: '格式不收' });
    }
  }
  for (const f of files.slice(MEDIA_MAX)) missed.push({ label: f.label, why: '超過一次可收的數量' });
  return { files: files.slice(0, MEDIA_MAX), notes, missed };
}







export function botToBridge(t, d = {}, { owners = [], groups = [], names = [], selfId = '' } = {}) {
  if (t === 'C2C_MESSAGE_CREATE') {
    const openid = String(d.author?.user_openid ?? d.author?.id ?? '');
    const { files, notes, missed } = botFiles(d.attachments);
    const text = [botText(d.content, d, selfId), ...notes].filter(Boolean).join(' ');
    if (!openid || (!text && !files.length)) return null;
    return owners.includes(openid) ? { kind: 'dm', openid, msgId: String(d.id ?? ''), files, body: { text: text || '[圖]', scene: 'private', ...(missed.length ? { missed } : {}) } } : { kind: 'stranger', openid, msgId: String(d.id ?? ''), text: text || '[圖]' };
  }
  if (t === 'GROUP_AT_MESSAGE_CREATE' || t === 'GROUP_MESSAGE_CREATE') {
    const gid = String(d.group_openid ?? ''), uid = String(d.author?.member_openid ?? d.author?.id ?? ''), at = t === 'GROUP_AT_MESSAGE_CREATE';
    if (!gid) return null;
    const { files, notes } = botFiles(d.attachments);
    
    const text = [botText(d.content, d, selfId), ...notes].filter(Boolean).join(' ') || (at ? '@你' : files.length ? '[圖]' : '');
    if (!text) return null;
    const who = owners.includes(uid) ? '星夢' : notOwner(String(d.author?.member_nickname || d.author?.username || `群友${uid.slice(0, 4)}`));
    if (!groups.includes(gid)) return { kind: 'seen', gid, uid, at, who, text };
    
    
    return { kind: 'group', gid, uid, msgId: String(d.id ?? ''), at, files, ...(owners.includes(uid) ? { owner: true } : {}), body: { text, scene: 'group', speaker: who, messageId: `qqbot:${gid}:${d.id}`, called: at || callsHer(text, names), room: `qqbot:${gid}`, ...(uid ? { uid: `qqbot:${uid}` } : {}) } };
  }
  if (t === 'GROUP_ADD_ROBOT' || t === 'GROUP_DEL_ROBOT') return d.group_openid ? { kind: t === 'GROUP_ADD_ROBOT' ? 'join' : 'leave', gid: String(d.group_openid), by: String(d.op_member_openid ?? '') } : null;
  return null;
}



export function replyTickets({ now = Date.now, ms = REPLY.ms } = {}) {
  const last = new Map();
  return {
    note: (key, msgId) => { if (msgId) last.set(key, { id: msgId, at: now(), used: 0 }); },
    take: (key, limit) => {
      const x = last.get(key);
      if (!x || now() - x.at >= ms || x.used >= limit) return {};
      x.used += 1;
      return { msg_id: x.id, msg_seq: x.used };
    },
  };
}


export const sendGroup = (api, gid, content, ticket = {}) => api('POST', `/v2/groups/${encodeURIComponent(gid)}/messages`, { content, msg_type: 0, ...ticket });
export const sendC2C = (api, openid, content, ticket = {}) => api('POST', `/v2/users/${encodeURIComponent(openid)}/messages`, { content, msg_type: 0, ...ticket });
