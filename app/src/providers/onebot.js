



import { sourceKey } from '../../dsh-bridge/lib/withdrawals.js'
import { fetchMedia, MEDIA_MAX, MEDIA_MAX_BYTES, quoteLine, sniffImage } from './discord-media.js'
import { callsHer, fishParts, notOwner, trimAuthored } from './fish-bridge.js'
import { bracketEnds, HAND_TYPED_QQ, quoteBody, quoteText, UNCONFIRMED_QQ } from '../../dsh-bridge/lib/paths.js'
import { DOC_EXTS, extOf } from '../../dsh-bridge/lib/doc.js'
import { QQ_FACES } from '../../dsh-bridge/lib/stickers.js'
import { isOwner } from './bridges.js'
export { QQ_FACES, isOwner }
export { qqPhotoBook } from '../../dsh-bridge/lib/qq-photos.js'

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])
const AUDIO_EXTS = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac' }
const VIDEO_EXTS = { mp4: 'video/mp4', mov: 'video/quicktime' } 

const sniffVideo = (buf) => (buf?.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp' ? (buf.toString('latin1', 8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4') : '')
export const FORWARD_MAX = 40 


export const stickerOf = (d = {}) => Boolean(d.emoji_id) || Number(d.sub_type) === 1

export function stickerName(d = {}) {
  const raw = String(d.summary ?? '').trim()
  
  const name = raw.startsWith('[') && bracketEnds(raw).get(0) === raw.length ? raw.slice(1, -1).trim() : raw
  return /^(动画表情|動畫表情|图片|圖片)$/.test(name) ? '' : name
}


export function qqTypedText(message) {
  const segs = Array.isArray(message) ? message : cqToSegments(String(message ?? ''));
  return segs.map(s => s?.type === 'text' ? String(s.data?.text ?? '') : ' ').join('').trim();
}



export function parseMessage(message, names = null, authored = null) {
  const segs = Array.isArray(message) ? message : cqToSegments(String(message ?? ''));
  let text = '', replyId = '', images = 0, forwarded = false, forwardId = '';
  const at = [];
  for (const s of segs) {
    const d = s?.data ?? {};
    if (s?.type === 'text') {
      const start = text.length;
      text += String(d.text ?? '');
      if (authored && text.length > start) authored.push([start,text.length]);
    }
    else if (s?.type === 'at') { const qq = String(d.qq ?? ''), name = names?.[qq] || d.name; at.push(qq); if (name) text += `@${name} `; }
    else if (s?.type === 'reply') replyId = String(d.id ?? '');
    else if (s?.type === 'image' || s?.type === 'mface') {
      images += 1;
      const sticker = s.type === 'mface' || stickerOf(d);
      const name = sticker && stickerName(d);
      text += sticker ? (name ? '[表情包：' + name + ']' : '[表情包]') : '[圖片]';
    }
    else if (s?.type === 'face') text += QQ_FACES[d.id] ? `[表情：${QQ_FACES[d.id]}]` : '[表情]'; 
    else if (s?.type === 'record') text += '[語音]';
    else if (s?.type === 'video') text += '[影片]';
    else if (s?.type === 'file') text += `[檔案${d.name || d.file ? `：${d.name || d.file}` : ''}]`; 
    else if (s?.type === 'forward') { forwarded = true; forwardId = String(d.id ?? d.res_id ?? ''); text += '[聊天記錄]'; } 
  }
  return { text: trimAuthored(text, authored), at, replyId, images, ...(forwarded ? { forwarded } : {}), ...(forwardId ? { forwardId } : {}) }; 
}


function mentionCuts(raw, selfId) {
  const segments = Array.isArray(raw) ? raw : cqToSegments(String(raw))
  const offsets = []
  let text = ''
  for (const s of segments) {
    if (s?.type === 'at' && s.data?.qq && String(s.data.qq) !== String(selfId)) offsets.push(text.length)
    text += s?.type === 'text' ? String(s.data?.text ?? '') : ' '
  }
  const start = text.length - text.trimStart().length, end = text.trimEnd().length
  return offsets.filter(n => n > start && n < end).map(n => n - start)
}


export function qqTargets(at, selfId, owner, re, otherId, raw) {
  const others = new Set(re === 'other' && otherId ? [otherId] : [])
  const roles = new Set()
  for (const id of at.filter(Boolean)) {
    const role = id === 'all' ? 'all' : id === String(selfId) ? 'self' : isOwner(id, owner) ? 'owner' : 'other'
    if (role === 'other') others.add(id)
    roles.add(role)
  }
  const cuts = raw && at.length ? mentionCuts(raw,selfId) : []
  return { ...(re && { re }), ...(roles.size && { at:[...roles] }), ...(others.size > 1 && { manyOthers:true }),
    ...(cuts.length && {cuts}) }
}


export async function atNames(at, { selfId = '', owner = '', nameOf = async (id) => id } = {}) {
  const ids = [...new Set(at)].filter(Boolean);
  if (!ids.length) return null;
  return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, id === String(selfId) ? '你' : isOwner(id, owner) ? '星夢' : id === 'all' ? '全體成員' : notOwner(await nameOf(id))])));
}


export function cqToSegments(str) {
  const unesc = (s) => s.replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&');
  const out = [];
  let last = 0;
  for (const m of str.matchAll(/\[CQ:([a-z]+)((?:,[^\]]*)?)\]/g)) {
    if (m.index > last) out.push({ type: 'text', data: { text: unesc(str.slice(last, m.index)) } });
    const data = {};
    for (const kv of m[2].split(',').filter(Boolean)) { const i = kv.indexOf('='); if (i > 0) data[kv.slice(0, i)] = unesc(kv.slice(i + 1)); }
    out.push({ type: m[1], data });
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push({ type: 'text', data: { text: unesc(str.slice(last)) } });
  return out;
}


export function outgoing(text, replyId = '') {
  return [...(replyId ? [{ type: 'reply', data: { id: String(replyId) } }] : []), { type: 'text', data: { text: String(text) } }];
}



export function connectOneBot({ url, token = '', onEvent = () => {}, onOpen = () => {}, log = () => {}, WebSocketImpl = globalThis.WebSocket, timeoutMs = 30_000 } = {}) {
  if (!WebSocketImpl) throw new Error('這個 Node 沒有內建 WebSocket（要 22 以上）');
  const full = token ? `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}` : url;
  const pending = new Map();
  let ws = null, closed = false, wait = 1000, seq = 0, timer = null;

  
  const open = () => {
    if (closed) return;
    const sock = new WebSocketImpl(full);
    ws = sock;
    let down = false;
    
    const gone = () => {
      if (down) return;
      down = true;
      for (const [, p] of pending) { clearTimeout(p.t); p.reject(new Error('OneBot 斷線了')); }
      pending.clear();
      if (closed || ws !== sock) return;
      log(`OneBot 連不上或斷線，${Math.round(wait / 1000)} 秒後重連`);
      timer = setTimeout(open, wait);
      timer.unref?.();
      wait = Math.min(wait * 2, 60_000);
    };
    sock.onopen = () => { wait = 1000; log('連上 OneBot'); onOpen(); };
    sock.onmessage = (e) => {
      let m;
      try { m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')); } catch { return; }
      if (m.echo !== undefined && pending.has(m.echo)) { const p = pending.get(m.echo); pending.delete(m.echo); clearTimeout(p.t); p.resolve(m); return; }
      if (m.post_type) { try { onEvent(m); } catch (err) { log('處理事件出錯：', String(err?.message ?? err).slice(0, 120)); } }
    };
    sock.onclose = gone;
    sock.onerror = gone; 
  };
  open();

  return {
    
    call(action, params = {}) {
      if (!ws || ws.readyState !== 1) return Promise.reject(new Error('OneBot 還沒連上'));
      const echo = `xiaxi-${++seq}`;
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { pending.delete(echo); reject(new Error(`${action} 沒有回應`)); }, timeoutMs);
        pending.set(echo, { resolve: (m) => (m.status === 'ok' || m.retcode === 0 ? resolve(m.data ?? {}) : reject(new Error(`${action} 失敗：${m.wording ?? m.msg ?? m.retcode}`))), reject, t });
        ws.send(JSON.stringify({ action, params, echo }));
      });
    },
    ready: () => ws?.readyState === 1,
    close() { closed = true; clearTimeout(timer); try { ws?.close(); } catch { /* 公開版省略內部註記 */ } },
  };
}


function ownerIdentity(uid, owner) {
  const ids = Array.isArray(owner) ? owner : [String(owner)]
  const index = uid ? ids.indexOf(uid) : -1
  return { known:index >= 0, uid:index >= 0 ? ids[0] : uid, dm:index > 0 ? { account:index } : {} }
}



export function privateEventKey(ev) {
  return ev.post_type==='message' && ev.message_type==='private' ? sourceKey('qq:dm',ev.message_id) : ''
}


export function qqToBridge(ev, { owner = '', groups = [], selfId = '', names = [], mine = new Set() } = {}) {
  if (ev?.post_type !== 'message') return null
  const uid = String(ev.user_id ?? '')
  if (selfId && uid === String(selfId)) return null 
  const person = ownerIdentity(uid, owner)
  if (person.known && ev.sender?.user_id != null && String(ev.sender.user_id) !== uid) return null
  const parsed = parseMessage(ev.message ?? ev.raw_message)
  const { at, replyId } = parsed
  
  
  const text = parsed.text || at.map((q) => `@${q}`).join(' ')
  if (!text) return null
  
  if (ev.message_type === 'private') return person.known && !/^#[a-z]\w*(\s|$)/i.test(text) ? { kind: 'dm', body: { text, scene: 'private', ...person.dm }, replyTo: String(ev.message_id ?? '') } : null
  const gid = String(ev.group_id ?? '')
  if (ev.message_type !== 'group' || !groups.map(String).includes(gid)) return null
  const speaker = person.known ? '星夢' : notOwner(String(ev.sender?.card || ev.sender?.nickname || uid))
  const called = (selfId && at.includes(String(selfId))) || (replyId && mine.has(replyId)) || callsHer(text, names, replyId || at.length)
  
  
  return { kind: 'group', body: { text, scene: 'group', speaker, messageId: `qq:${gid}:${ev.message_id}`, called: Boolean(called), room: `qq:${gid}`, ...(uid ? { uid: `qq:${person.uid}` } : {}), ...(person.known ? { owner: true } : {}) } }
}







export function qqSelfTyped(ev, { groups = [], selfId = '', names = [], mine = new Set() } = {}) {
  if (ev?.post_type !== 'message_sent' || ev.message_type !== 'group') return null
  const gid = String(ev.group_id ?? '')
  if (!selfId || String(ev.user_id ?? '') !== String(selfId) || !groups.map(String).includes(gid)) return null
  const raw = ev.message ?? ev.raw_message, typed = qqTypedText(raw)
  if (!typed || /^#[a-z]\w*(\s|$)/i.test(typed) || /^SnowLuma 状态\s*[\r\n]/.test(typed)) return null
  const { text, replyId, at } = parseMessage(raw)
  const called = (replyId && mine.has(replyId)) || callsHer(text, names, replyId || at.length) 
  return { kind: 'group', body: { text, scene: 'group', speaker: '星夢', messageId: `qq:${gid}:${ev.message_id}`, called: Boolean(called), room: `qq:${gid}`, viaSelf: true } }
}


const imageFile = part => part?.type === 'file' && IMAGE_EXTS.has(extOf(String(part.data?.name || part.data?.file || '')))


export function qqSelfPictures(ev, {groups = [], selfId = ''} = {}) {
  const gid = String(ev?.group_id ?? '')
  if (ev?.post_type !== 'message_sent' || ev.message_type !== 'group' || !selfId || String(ev.user_id)!==String(selfId) ||
      (ev.self_id!=null && String(ev.self_id)!==String(selfId)) || (ev.sender?.user_id!=null && String(ev.sender.user_id)!==String(selfId)) ||
      !groups.map(String).includes(gid) || !/^-?[1-9]\d*$/.test(String(ev.message_id ?? ''))) return null
  const raw = ev.message ?? ev.raw_message
  const parts = Array.isArray(raw) ? raw : cqToSegments(String(raw ?? ''))
  const photos = parts.filter(s=>s?.type!=='text' || String(s.data?.text ?? '').trim())
  if (!photos.length || !photos.every(s=>s?.type==='image' ? !stickerOf(s.data) :
      imageFile(s))) return null
  return {scene:'group',room:'qq:'+gid,messageId:'qq:'+gid+':'+ev.message_id,speaker:'星夢',called:false,viaSelf:true,
    photoOnly:true,text:photos.map(s=>s.type==='file'?'[檔案：照片]':'[圖片]').join('')}
}


export function photoQuestion(text) {
  const clauses = String(text ?? '').split(/(?<=[?？])|[，,。！!；;、\r\n]/u)
  let answer = ''
  for (const clause of clauses) {
    const words = clause.replace(/\s+/g,'')
    
    if (cancelPhoto.test(words) || (answer && /算了|算啦|取消|當我沒問|当我没问|不用了|先不要/u.test(words))) return ''
    if (!answer) answer = photoClause(words)
  }
  return answer
}

const cancelPhoto = /(?:別|别|不要|不必|不用|免得|停止|禁止|不想|不准|不需要)(?:再|去|繼續|继续|幫我|帮我|給我|给我)*(?:看|翻|找|讀|读|傳|传|回顧|回顾)|不看|刪掉|删掉|刪除|删除|撤回/u

function photoClause(words) {
  if (/怎[麼么]看(?:都|也)/u.test(words)) return ''
  if (/昨天|昨日|前天|上週|上周|上個月|上个月|小時前|小时前|以前/u.test(words)) return ''
  if (!/[?？]|嗎|吗|呢|什[麼么]|哪[張张個个裡里]|怎[麼么樣样]|能不能|有沒有|有没有|看(?:一下|看|不到|得到|不清|得見|得见)|[認认]得|[講讲說说]一下|幫我看|帮我看|再看/u.test(words)) return ''
  const m = /([你妳我])(?:自己|用(?:檔案|文件|档案)|剛才?|刚才?|剛剛|刚刚|方才|先前|之前|上面|前面|早點|才|又|已經|已经){0,4}[發发傳传貼贴](?:給你|给你|過|过|了|出來|出来|上來|上来|到群裡|到群里|的|這|这|那|一|張|张|個|个|份|兩|两|幾|几){0,10}(?:表情包|貼圖|贴图|照片|相片|圖片?|图片?|截圖|截图)/u.exec(words)
  if (!m || !/(?:的|剛|刚|才|了|過|过|先前|之前|上面|前面)/u.test(m[0])) return ''
  return m[1] === '我' ? 'owner' : 'self'
}


export async function confirmedPhoto(book, room, call, selfId, owner, account) {
  const rows = book?.recent(room, account), last = rows?.at(-1)
  if (!selfId || !last?.id || !/^-?[1-9]\d*$/.test(last.id) || !/^[a-f0-9]{16}$/.test(last.hash)) return null
  try {
    const r = await call('get_msg',{message_id:Number(last.id)})
    const who = String(r?.sender?.user_id ?? r?.user_id ?? '')
    if (String(r?.message_id) !== last.id || who !== String(selfId) ||
        (r?.self_id!=null && String(r.self_id)!==String(selfId))) return null
    if (room === 'dm' ? r.message_type !== 'private' || !owner || privateSource(r, who, String(selfId), String(owner)) !== 'confirmed'
      : r.message_type === 'private' || (r.group_id != null && 'qq:'+r.group_id !== room)) return null
    const at = Number(r.time)*1000
    const {images,forwarded} = parseMessage(r.message ?? r.raw_message)
    if (!images || forwarded || !at || Math.abs(at-last.at)>60_000 || at>Date.now() || Date.now()-at>600_000) return null
    return {room,hash:last.hash,at,count:new Set(rows.map(r=>r.id).filter(Boolean)).size}
  } catch { return null }
}











export const SELF_SORT = { doubtMs: 60_000, keepMs: 2 * 60_000, holdMs: 10_000, logMs: 10 * 60_000, ids: 500, texts: 200 }
export function createSelfSorter({ now = Date.now } = {}) {
  const ids = new Set(), texts = [], waiting = []
  let flying = 0, doubtUntil = 0, resetAt = now()
  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const landed = () => { flying -= 1; if (!flying) for (const go of waiting.splice(0)) go() }
  return {
    watch(action, params, sending) {
      if (!/^send_/.test(String(action)) || params?.group_id == null) return sending
      const gid = String(params.group_id), text = flat(qqTypedText(params.message ?? ''))
      if (!text) return sending
      flying += 1
      texts.push({ gid, text, at: now() })
      if (texts.length > SELF_SORT.texts) texts.shift()
      sending.then((data) => {
        if (data?.message_id != null) { ids.add(String(data.message_id)); if (ids.size > SELF_SORT.ids) ids.delete(ids.values().next().value) }
        landed()
      }, (err) => {
        if (!rateWait(String(err?.message ?? err))) doubtUntil = now() + SELF_SORT.doubtMs 
        landed()
      })
      return sending
    },
    known: (ev) => ids.has(String(ev?.message_id ?? '')),
    async from(ev) {
      
      
      let late = false
      if (flying) await new Promise((go) => { const timer = setTimeout(() => { late = true; go() }, SELF_SORT.holdMs); timer.unref?.(); waiting.push(() => { clearTimeout(timer); go() }) })
      const id = String(ev?.message_id ?? '')
      if (id && ids.has(id)) return 'id'
      const gid = String(ev?.group_id ?? ''), text = flat(qqTypedText(ev?.message ?? ev?.raw_message)), t = now()
      if (texts.some((x) => x.gid === gid && x.text === text && t - x.at < SELF_SORT.keepMs)) return 'text'
      return !id || late || t < doubtUntil ? 'doubt' : 'typed'
    },
    fresh: () => now() - resetAt < SELF_SORT.logMs,
    reset() { ids.clear(); texts.length = 0; resetAt = now(); doubtUntil = resetAt + SELF_SORT.doubtMs },
  }
}




export function qqSaidByHer(text, room, rows, at) {
  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(), body = flat(text)
  return rows.some((r) => {
    if (!r?.mine || r.room !== room) return false
    const diff = Date.parse(r.at) - at
    return diff >= -600_000 && diff <= 60_000 && fishParts(r.text).some((part) => flat(part) === body)
  })
}







export const CONFIRM = { waits: [1500, 2500], count: 20, slackMs: 10_000 }
export async function qqDelivered(call, { gid, selfId, text, since, known = () => false } = {}) {
  if (!selfId) return null
  try {
    const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim(), want = flat(text)
    const r = await call('get_group_msg_history', { group_id: Number(gid), count: CONFIRM.count })
    const hit = (Array.isArray(r?.messages) ? r.messages : []).findLast((m) => String(m?.user_id ?? m?.sender?.user_id ?? '') === String(selfId)
      && Number(m.time) * 1000 >= since - CONFIRM.slackMs && m.message_id != null && !known(m.message_id) && flat(qqTypedText(m.message ?? m.raw_message)) === want)
    return hit?.message_id ?? null
  } catch { return null }
}



export function qqConfirmSend(call, { selfId = () => '', known = () => false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = () => {} } = {}) {
  return (action, params = {}) => {
    const began = now()
    return call(action, params).catch(async (err) => {
      const text = action === 'send_group_msg' && params.group_id != null ? qqTypedText(params.message ?? '') : ''
      if (!text || !/delivery was not confirmed/.test(String(err?.message ?? err))) throw err
      for (const ms of CONFIRM.waits) {
        await sleep(ms)
        const id = await qqDelivered(call, { gid: params.group_id, selfId: selfId(), text, since: began, known })
        if (id != null) { log(`QQ 群 ${params.group_id} 有一則 SnowLuma 說沒確認送達，翻群裡確實送出去了，不重送`); return { message_id: id } }
      }
      throw err
    })
  }
}



export function qqPoke(ev, { owner = '', groups = [], selfId = '' } = {}) {
  if (ev?.post_type !== 'notice' || ev.notice_type !== 'notify' || ev.sub_type !== 'poke') return null
  if (!selfId || String(ev.target_id ?? '') !== String(selfId)) return null
  const text = `（${String(ev.action ?? '').trim() || '戳了戳'}你${String(ev.suffix ?? '').trim()}）`
  const uid = String(ev.user_id ?? ev.sender_id ?? '')
  if (!uid || uid === String(selfId) || (ev.sender_id != null && String(ev.sender_id) !== uid)) return null
  const person = ownerIdentity(uid, owner)
  if (ev.group_id == null) return person.known ? { kind: 'dm', body: { text, scene: 'private', ...person.dm }, replyTo: '' } : null
  const gid = String(ev.group_id)
  if (!groups.map(String).includes(gid)) return null
  return { kind: 'group', poker: person.uid, body: { text, scene: 'group', speaker: person.known ? '星夢' : uid, called: true, room: `qq:${gid}`, uid: `qq:${person.uid}`, ...(person.known && { owner: true }) } }
}


export function qqMediaOf(message) {
  const segs = Array.isArray(message) ? message : cqToSegments(String(message ?? ''))
  const out = []
  for (const s of segs) {
    const d = s?.data ?? {}
    
    
    if ((s?.type === 'image' || s?.type === 'mface') && /^https?:\/\//.test(String(d.url ?? ''))) out.push({ kind: 'image', url: String(d.url), label: s.type === 'mface' ? `表情 ${d.summary ?? ''}`.trim() : stickerOf(d) ? `表情包 ${stickerName(d)}`.trim() : '圖' })
    else if (s?.type === 'record' && (d.file || d.file_id)) out.push({ kind: 'audio', file: String(d.file || d.file_id), label: '語音' })
    else if (s?.type === 'video' && /^https?:\/\//.test(String(d.url ?? ''))) out.push({ kind: 'video', url: String(d.url), label: '影片' })
  }
  return out.slice(0, MEDIA_MAX)
}




export function qqFilesOf(message) {
  const segs = Array.isArray(message) ? message : cqToSegments(String(message ?? ''))
  const files = [], skipped = []
  for (const s of segs) {
    if (s?.type !== 'file') continue
    const d = s.data ?? {}
    const label = String(d.name || d.file || '檔案'), ext = extOf(label), size = Number(d.file_size ?? d.size) || 0
    if (size > MEDIA_MAX_BYTES) { skipped.push({ label, why: `太大（${(size / 2 ** 20).toFixed(1)} MB，上限 ${MEDIA_MAX_BYTES / 2 ** 20} MB）` }); continue }
    const kind = IMAGE_EXTS.has(ext) ? 'image' : AUDIO_EXTS[ext] ? 'audio' : VIDEO_EXTS[ext] ? 'video' : DOC_EXTS.has(ext) ? 'doc' : ''
    if (!kind) { skipped.push({ label, why: `格式 ${ext || '不明'} 不收` }); continue }
    files.push({ kind, label, url: /^https?:\/\//.test(String(d.url ?? '')) ? String(d.url) : '', fileId: String(d.file_id ?? d.id ?? ''), fileHash: String(d.file_hash ?? ''), sent: true })
  }
  return { files: files.slice(0, MEDIA_MAX), skipped }
}


export function qqAttachments(message, { reportImages = true, limit = MEDIA_MAX } = {}) {
  const parts = Array.isArray(message) ? message : cqToSegments(String(message ?? ''))
  const files = [], skipped = []
  let photoCount = 0
  for (const part of parts) {
    const {files:uploads,skipped:misses} = qqFilesOf([part])
    const items = [...qqMediaOf([part]),...uploads]
    if (['image','mface'].includes(part?.type)) {
      photoCount++
      if (reportImages && !items.length) skipped.push({label:'圖片',why:'拿不到圖片網址'})
    }
    if (imageFile(part)) photoCount++
    files.push(...items)
    skipped.push(...misses)
  }
  if (files.slice(limit).some(f=>f.kind==='image' && (reportImages || f.sent))) skipped.push({label:'圖片',why:'超過這次收件上限'})
  return {files:files.slice(0,limit),skipped,photoCount,hasPhoto:photoCount>0}
}


export async function fetchInOrder(files,call,fetchFn,options) {
  return (await Promise.all(files.map(f=>fetchQQMedia([f],call,fetchFn,options)))).flat()
}



export async function qqFileUrl(f, call, where = {}) {
  if (f.url) return f.url
  if (!f.fileId) return ''
  try {
    const r = where.group_id != null ? await call('get_group_file_url', { group_id: where.group_id, file_id: f.fileId }) : await call('get_private_file_url', { ...(where.user_id != null ? { user_id: where.user_id } : {}), file_id: f.fileId, file_hash: f.fileHash ?? '' })
    return /^https?:\/\//.test(String(r?.url ?? '')) ? String(r.url) : ''
  } catch { return '' }
}



export async function fetchQQMedia(media, call, fetchFn = fetch, { onFail = () => {}, where = {}, reportImages = true } = {}) {
  const imageFail = reportImages ? onFail : () => {}
  const pics = (await fetchMedia(media.filter((m) => m.kind === 'image' && !m.sent), fetchFn, imageFail))
    .map((m) => ({ ...m, type: IMAGE_TYPES[sniffImage(Buffer.from(m.data.slice(0, 24), 'base64'))] ?? '' }))
    .filter((m) => { if (!m.type) imageFail(m, '不是認得的圖片格式'); return Boolean(m.type) })
  
  for (const pic of pics) if (/^表情包?(?: |$)/u.test(pic.label)) pic.qqSticker = true
  const voices = await Promise.all(media.filter((m) => m.kind === 'audio' && !m.sent).map(async (m) => {
    try {
      const r = await call('get_record', { file: m.file, out_format: 'mp3' })
      return r?.base64 ? { type: 'audio/mpeg', data: r.base64, kind: 'audio', label: m.label } : null
    } catch { return null }
  }))
  
  const videos = (await fetchMedia(media.filter((m) => m.kind === 'video' && !m.sent), fetchFn, onFail))
    .map((m) => ({ ...m, type: sniffVideo(Buffer.from(m.data.slice(0, 24), 'base64')) }))
    .filter((m) => { if (!m.type) onFail(m, '不是認得的影片格式'); return Boolean(m.type) })
  const sent = await Promise.all(media.filter((m) => m.sent).map(async (f) => { const url = await qqFileUrl(f, call, where); if (!url) onFail(f, '拿不到下載網址'); return { ...f, url } }))
  const files = (await fetchMedia(sent.filter((f) => f.url), fetchFn, onFail)).flatMap((m) => {
    const type = m.kind === 'image' ? IMAGE_TYPES[sniffImage(Buffer.from(m.data.slice(0, 24), 'base64'))] ?? '' : m.kind === 'audio' ? AUDIO_EXTS[extOf(m.label)] : m.kind === 'video' ? VIDEO_EXTS[extOf(m.label)] : 'application/octet-stream'
    if (!type) { onFail(m, '不是認得的圖片格式'); return [] }
    return [{ ...m, type }]
  })
  return [...pics, ...voices.filter(Boolean), ...videos, ...files]
}



export async function qqForward(id, call, identity) {
  if (!id) return { line: '', media: [] }
  try {
    const r = await call('get_forward_msg', { id: String(id) })
    const nodes = Array.isArray(r?.messages) ? r.messages : []
    if (!nodes.length) return { line: '', media: [] }
    const media = [], rows = [], entries = []
    const heading = n => `（轉發了一段聊天記錄，共 ${nodes.length} 則${nodes.length > n ? `，下面是前 ${n} 則` : ''}：\n`
    for (const n of nodes.slice(0, FORWARD_MAX)) {
      const msg = n?.message ?? n?.content ?? n?.raw_message
      const t = quoteText(parseMessage(msg).text)
      const name = quoteText(String(n?.sender?.card || n?.sender?.nickname || n?.user_id || '某人').replaceAll('：',' ')).slice(0,40)
      const cut = t.length > 200
      const line = name + '：' + (cut ? t.slice(0,200) + '…' : t)
      if (heading(rows.length+1).length + [...rows,line].join('\n').length + 1 > 900) break
      rows.push(line)
      media.push(...qqMediaOf(msg))
      if (!identity) continue
      
      const ids = [n?.sender?.user_id,n?.user_id].filter(id=>id!=null && id!=='').map(String)
      const uid = ids[0]
      const role = !uid ? '' : uid === String(identity.selfId) ? 'her' : isOwner(uid,identity.owner) ? 'me' : 'other'
      const time = Number(n?.time), at = time > 1e12 ? time : time*1000
      const invalid = ids.some(id=>id!==uid) || (Object.hasOwn(n ?? {},'time') &&
        (!/^\d+$/.test(String(n.time)) || !Number.isSafeInteger(at) || at<=0))
      entries.push({line, text:cut || invalid ? '' : t, cut, role, at:invalid ? 0 : at || 0})
    }
    return { line: heading(rows.length)+rows.join('\n')+'）', media:media.slice(0,MEDIA_MAX), ...(identity && {entries}) }
  } catch { return { line: '', media: [] } }
}






export const RATE_LIMIT = { windowMs: 60_000, marginMs: 1000, fallbackMs: 10_000 }
export function rateWait(message, sent = [], now = Date.now()) {
  const n = Number(/每分[钟鐘]只能[发發]\s*(\d+)\s*[条條]/.exec(String(message ?? ''))?.[1] ?? 0)
  if (!n) return 0
  const wait = sent.length >= n ? sent.at(-n) + RATE_LIMIT.windowMs + RATE_LIMIT.marginMs - now : 0
  return wait > 0 ? Math.min(wait, RATE_LIMIT.windowMs + RATE_LIMIT.marginMs) : RATE_LIMIT.fallbackMs
}



export async function qqQuote(replyId, call, selfId = '', owner = '', voiced = null) {
  
  const privateVoice = Boolean(owner && voiced?.has?.(String(replyId)))
  const ref = await qqReference(replyId, call, selfId, owner, voiced, null, privateVoice)
  return ref.conflict ? '' : ref.text
}


function privateSource(r, who, self, owner) {
  if (!self || !owner || r.group_id != null || (who !== owner && who !== self)) return 'conflict'
  if (r.peer_id != null && String(r.peer_id) !== owner) return 'conflict'
  
  if (r.user_id != null && ![self,owner].includes(String(r.user_id))) return 'conflict'
  const incoming = who === owner
  const target = incoming ? self : owner
  if (r.target_id != null) return String(r.target_id) === target ? 'confirmed' : 'conflict'
  const other = incoming ? r.self_id : r.peer_id ?? r.user_id
  return String(other) === target ? 'confirmed' : 'missing'
}


export async function qqReference(replyId, call, selfId = '', owner = '', voiced = null, mine = null, privateOnly = false) {
  const none = { text: '', quotedSelf: false }
  if (!replyId) return none
  try {
    const r = await call('get_msg', { message_id: Number(replyId) })
    const who = String(r?.sender?.user_id ?? r?.user_id ?? '')
    const card = String(r?.sender?.card || r?.sender?.nickname || who || '某人')
    const quotedSelf = Boolean(selfId && who === String(selfId))
    const name = quotedSelf ? '你' : card.trim() === HAND_TYPED_QQ ? '群友' : !owner ? card /* 公開版省略內部註記 */ : isOwner(who, owner) ? '星夢' : notOwner(card)
    const msg = r?.message ?? r?.raw_message
    const segments = Array.isArray(msg) ? msg : cqToSegments(String(msg ?? ''))
    const { text, forwarded } = parseMessage(segments)
    
    const quotedRoom = r?.message_type === 'private' ? '' : r?.group_id != null ? `qq:${r.group_id}` : mine?.get(String(replyId))
    
    const at = Number(r?.time) * 1000
    const check = quotedSelf && mine && !mine.has(String(replyId)) && text && at > 0 && at <= Date.now()
      && r?.message_type !== 'private' && segments.every(s => s?.type === 'text' || s?.type === 'reply')
    
    const {files, photoCount} = qqAttachments(segments)
    const pictures = files.filter(f=>f.kind==='image')
    const count = photoCount + files.filter(f=>!f.sent && f.kind!=='image').length
    const sameId = /^-?[1-9]\d*$/.test(String(replyId)) && String(r?.message_id) === String(replyId)
    const sameLogin = r?.self_id == null || String(r.self_id) === String(selfId)
    const origin = r?.message_type === 'private' ? 'dm' : r?.group_id!=null ? 'qq:'+r.group_id : ''
    const pair = origin === 'dm' || privateOnly ? privateSource(r, who, String(selfId), String(owner)) : ''
    const privatePair = origin === 'dm' && pair === 'confirmed'
    const conflict = !sameLogin || (r?.message_id!=null && !sameId) || pair === 'conflict' ||
      (privateOnly && r.message_type != null && r.message_type !== 'private')
    
    const voiceKey = quotedRoom ? quotedRoom+':'+replyId : !mine && r.message_type !== 'group' ? String(replyId) : ''
    const said = voiceKey && !conflict && quotedSelf && segments.length === 1 && segments[0]?.type === 'record'
      ? voiced?.get?.(voiceKey) : ''
    const verified = !forwarded && !conflict && sameId
    
    const author = verified && origin.startsWith('qq:') && /^[1-9]\d*$/.test(who) &&
      (r.sender?.user_id == null || r.user_id == null || String(r.user_id) === who)
      ? quotedSelf ? 'self' : isOwner(who, owner) ? 'owner' : 'other' : ''
    
    const type = segments.length === 1 && segments[0]?.type
    const kind = type === 'record' ? 'record' : type === 'image' || type === 'mface' ? 'image' : ''
    const media = author === 'self' && kind && /^[1-9]\d*$/.test(String(r.time)) && Number.isSafeInteger(at) && at <= Date.now()
    const photos = verified && (privatePair || (quotedSelf && r.message_type !== 'private')) ? pictures : []
    const incomplete = verified && (privatePair || quotedRoom) && pictures.length < photoCount
    
    const unplaced = !quotedRoom && r.message_type==='group' && r.message_id!=null && photos.length && at>0
    return { text: said ? quoteLine(name, '[語音：' + said + ']') : quoteLine(name, text, count), quotedSelf: quotedSelf && !forwarded,
      ...(photoCount && {hasPhoto:true}), ...(incomplete && {incomplete:true}),
      ...(photos.length && (privatePair || quotedRoom) && { photos, photoRoom:privatePair ? 'dm' : quotedRoom }),
      ...(unplaced && {unplaced:{photos,at}}), ...(media && {media:{kind,at}}),
      ...(origin && {origin}), ...(author && {author}), ...(conflict && {conflict:true}),
      ...(author === 'other' && {otherId:who}), 
      ...(check ? { checkText: { text, at } } : {}),
      ...(quotedSelf && !forwarded && quotedRoom ? { quotedRoom } : {}) }
  } catch { return none }
}


export function qqGroupReference(ref, room, place, rows) {
  if (!ref.quotedSelf || !ref.checkText || !place || (ref.quotedRoom && ref.quotedRoom !== room)) return ref
  const { text, at } = ref.checkText
  if (!rows.some(r => r?.room === room && r.place === place && Date.parse(r.at) <= at)) return ref
  const body = quoteBody(text)
  
  if (rows.some(r => r?.mine && (!r.room || r.room === room) && fishParts(r.text).some(part => quoteBody(part) === body))) return ref
  return { text: quoteLine(UNCONFIRMED_QQ, text), quotedSelf: false }
}


export function qqAccountReference(ref, room, place, rows) {
  if (ref.checkText) {
    const { text, at } = ref.checkText
    
    const full = part => part.replace(/\s+/g, ' ').trim()
    const body = full(text)
    const unique = place && !rows.some(r => r?.place === place && r.room && r.room !== room)
    const found = rows.some(r => {
      if (!r?.mine || r.voice || (r.room ? r.room !== room : !unique || r.place !== place)) return false
      const diff = Date.parse(r.at) - at
      return diff >= -600000 && diff <= 60000 && fishParts(r.text).some(part => full(part) === body)
    })
    if (found) return ref
  }
  
  return { text: ref.text.replace(/^（回覆 你那則/u, '（回覆 ' + UNCONFIRMED_QQ + '那則'), quotedSelf: false }
}
