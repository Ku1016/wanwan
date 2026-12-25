



import { DOC_EXTS, extOf } from '../../dsh-bridge/lib/doc.js';
import { quoteBody } from '../../dsh-bridge/lib/paths.js';
import { callsWan, outsideQuotes, unquotedRanges } from '../../dsh-bridge/lib/group-focus.js';
import { notOwner, trimAuthored } from './fish-bridge.js';

export const MEDIA_MAX = 10; 
export const MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime']); 
const LOTTIE = 3; 


export function discordAddress(content) {
  const body = outsideQuotes(String(content ?? '')).replace(/<a?:\w+:\d+>/gu, ' ');
  return { tagged: /<@[!&]?\d+>/u.test(body), single: callsWan(body) };
}



export function mediaOf(message, who = null, authored = null) {
  const files = [];
  for (const f of message?.attachments?.values?.() ?? []) {
    const type = String(f.contentType ?? '');
    if (f.size > MEDIA_MAX_BYTES) continue;
    if (type.startsWith('image/')) files.push({ url: f.url, kind: 'image', label: f.name ?? '圖' });
    else if (type.startsWith('audio/')) files.push({ url: f.url, kind: 'audio', label: f.name ?? '語音' });
    else if (VIDEO_TYPES.has(type)) files.push({ url: f.url, kind: 'video', label: f.name ?? '影片' });
  }
  const notes = [];
  for (const s of message?.stickers?.values?.() ?? []) {
    if (s.format === LOTTIE) { notes.push(`[貼圖：${s.name}（動畫格式，看不到圖）]`); continue; }
    files.push({ url: s.url, kind: 'image', label: `貼圖 ${s.name}` });
    notes.push(`[貼圖：${s.name}]`);
  }
  let text = String(message?.content ?? '');
  for (const m of text.matchAll(/<(a?):(\w+):(\d+)>/g)) files.push({ url: `https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? 'gif' : 'png'}`, kind: 'image', label: `表情 :${m[2]}:` });
  
  const m = message?.mentions;
  const person = (id) => who?.(id) || notOwner(m?.members?.get?.(id)?.displayName || m?.users?.get?.(id)?.globalName || m?.users?.get?.(id)?.username || ''); 
  const at = (name) => (name ? `@${name} ` : '');
  
  let rendered = '', last = 0;
  const ranges = authored ? unquotedRanges(text) : [];
  let index = 0;
  
  function keepUntil(end) {
    while (index < ranges.length && ranges[index][0] < end) {
      const [from,to] = ranges[index], start = Math.max(from,last);
      const offset = rendered.length - last;
      if (start < Math.min(to,end)) authored.push([start+offset, Math.min(to,end)+offset]);
      if (to > end) break;
      index++;
    }
  }
  for (const token of text.matchAll(/<a?:(\w+):\d+>|<@!?(\d+)>\s?|<@&(\d+)>\s?/g)) {
    keepUntil(token.index);
    rendered += text.slice(last,token.index);
    rendered += token[1] ? ':' + token[1] + ':' : token[2] ? at(person(token[2])) : at(m?.roles?.get?.(token[3])?.name);
    last = token.index + token[0].length;
  }
  keepUntil(text.length);
  text = trimAuthored(rendered + text.slice(last), authored);
  return { files: files.slice(0, MEDIA_MAX), text: [text, ...notes].filter(Boolean).join(' ') };
}


export function docsOf(message) {
  return [...(message?.attachments?.values?.() ?? [])].filter((f) => f.size <= MEDIA_MAX_BYTES && !/^(image|audio)\//.test(String(f.contentType ?? '')) && !VIDEO_TYPES.has(String(f.contentType ?? '')) && DOC_EXTS.has(extOf(f.name))).map((f) => ({ url: f.url, kind: 'doc', label: f.name }));
}


export function skippedOf(message) {
  return [...(message?.attachments?.values?.() ?? [])].flatMap((f) => {
    const type = String(f.contentType ?? '');
    if (f.size > MEDIA_MAX_BYTES) return [{ label: f.name, why: `太大（${(f.size / 2 ** 20).toFixed(1)} MB，上限 ${MEDIA_MAX_BYTES / 2 ** 20} MB）` }];
    if (/^(image|audio)\//.test(type) || VIDEO_TYPES.has(type) || DOC_EXTS.has(extOf(f.name))) return [];
    return [{ label: f.name, why: `格式 ${type || extOf(f.name) || '不明'} 不收` }];
  });
}



export function quoteLine(name, text, nFiles = 0) {
  const body = quoteBody(text);
  if (!name && !body && !nFiles) return '';
  return `（回覆 ${name || '某人'}那則${body ? `「${body}」` : ''}${nFiles ? `，那則有 ${nFiles} 個圖或檔` : ''}）`;
}



export function forwardedOf(message) {
  return message?.messageSnapshots?.size ? message.messageSnapshots.first() : null;
}


export function forwardLine(name, text, nFiles = 0) {
  const body = quoteBody(text);
  return `（轉發了${name ? ` ${name} 的` : ''}一則${body ? `「${body}」` : ''}${nFiles ? `，帶 ${nFiles} 個圖或檔` : ''}）`;
}


export async function fetchMedia(files, fetchFn = fetch, onFail = () => {}) {
  const out = await Promise.all(files.map(async (f) => {
    try {
      const r = await fetchFn(f.url, { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) { onFail(f, `下載失敗（HTTP ${r.status}）`); return null; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > MEDIA_MAX_BYTES) { onFail(f, buf.length ? `太大（上限 ${MEDIA_MAX_BYTES / 2 ** 20} MB）` : '下載到的是空檔'); return null; }
      const type = String(r.headers?.get?.('content-type') ?? '').split(';')[0] || (f.kind === 'image' ? 'image/png' : f.kind === 'doc' ? 'application/octet-stream' : 'audio/ogg');
      return { type, data: buf.toString('base64'), kind: f.kind, label: f.label };
    } catch (err) { onFail(f, err?.name === 'TimeoutError' ? '下載逾時（20 秒）' : `下載失敗（${String(err?.message ?? err).slice(0, 60)}）`); return null; }
  }));
  return out.filter(Boolean);
}


export function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return '';
}
