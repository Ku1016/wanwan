

import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';

export const VOICE_URL = (process.env.VOICE_URL || 'http://127.0.0.1:7862').replace(/\/$/, '');
export const WAVEFORM_POINTS = 256; 


export function parseWav(buf) {
  const b = Buffer.from(buf);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('不是 wav');
  let pos = 12, fmt = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4), size = b.readUInt32LE(pos + 4), body = pos + 8;
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), sampleRate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error('wav 不是 16-bit PCM');
      const end = Math.min(b.length, body + size);
      const samples = new Int16Array(b.buffer.slice(b.byteOffset + body, b.byteOffset + end - ((end - body) % 2)));
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, samples };
    }
    pos = body + size + (size % 2);
  }
  throw new Error('wav 裡沒有聲音資料');
}


export function waveform(samples, points = WAVEFORM_POINTS) {
  const n = Math.max(1, Math.min(points, samples.length || 1));
  const out = Buffer.alloc(n);
  const step = samples.length / n;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (let j = Math.floor(i * step), end = Math.max(Math.floor((i + 1) * step), Math.floor(i * step) + 1); j < end && j < samples.length; j++) peak = Math.max(peak, Math.abs(samples[j]));
    out[i] = Math.min(255, Math.round((peak / 32768) * 255));
  }
  return out.toString('base64');
}


export function ffmpegBuffer(args, input, { spawnFn = spawn, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnFn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true });
    const out = [], err = [];
    const timer = setTimeout(() => { p.kill(); reject(new Error('ffmpeg 太久沒做完')); }, timeoutMs);
    p.stdout.on('data', (c) => out.push(c));
    p.stderr.on('data', (c) => err.push(c));
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg 失敗：${Buffer.concat(err).toString().trim().slice(0, 200)}`)); });
    p.stdin.on('error', () => {}); 
    p.stdin.end(input);
  });
}



export const TONE_NAMES = ['平靜', '開心', '溫柔', '撒嬌', '低落', '疲倦', '生氣'];
export function takeTone(text) {
  const t = String(text ?? '');
  const lead = /^\s*(?:[（(][^（()）]*[）)]\s*)+/.exec(t)?.[0] ?? '';
  for (const m of lead.matchAll(/[（(]([^（()）]*)[）)]\s*/g)) {
    if (TONE_NAMES.includes(m[1].trim())) return { tone: m[1].trim(), text: t.slice(0, m.index) + t.slice(m.index + m[0].length) };
  }
  return { tone: '', text: t };
}



const CACHE_MS = 10 * 60_000, CACHE_MAX = 8;
const made = new Map();

export async function speakOnce(text, { url = VOICE_URL, fetchFn = fetch, timeoutMs = 5 * 60_000, cache = made, now = Date.now, tone = '' } = {}) {
  for (const [k, v] of cache) if (now() - v.at > CACHE_MS) cache.delete(k);
  const key = tone ? `${tone}｜${text}` : text; 
  const hit = cache.get(key);
  if (hit) return hit.result;
  const res = await fetchFn(`${url}/speak`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, ...(tone ? { tone } : {}) }), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) { const r = await res.json().catch(() => ({})); throw new Error(`語音服務：${r.error ?? `HTTP ${res.status}`}`); }
  const wav = Buffer.from(await res.arrayBuffer());
  const { sampleRate, channels, samples } = parseWav(wav);
  const result = { wav, seconds: samples.length / channels / sampleRate };
  cache.set(key, { at: now(), result });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return result;
}


export async function voiceNote(text, { speak = speakOnce, encode = ffmpegBuffer, tone = '' } = {}) {
  const { wav, seconds } = await speak(text, { tone });
  const { samples } = parseWav(wav);
  
  const ogg = await encode(['-i', 'pipe:0', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '128k', '-f', 'ogg', 'pipe:1'], wav);
  return { ogg, seconds, waveform: waveform(samples) };
}


export async function voiceMp3(text, { speak = speakOnce, encode = ffmpegBuffer, tone = '' } = {}) {
  const { wav } = await speak(text, { tone });
  return encode(['-i', 'pipe:0', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'], wav);
}


export function pcm48kStereoToWav16k(pcm) {
  const n = Math.floor(Math.floor(pcm.length / 4) / 3);
  const out = Buffer.alloc(44 + n * 2);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) { const f = (i * 3 + k) * 4; sum += pcm.readInt16LE(f) + pcm.readInt16LE(f + 2); }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / 6))), 44 + i * 2);
  }
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVE', 8); out.write('fmt ', 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(16000, 24);
  out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  return out;
}




export async function hearOnce(wav, { url = VOICE_URL, fetchFn = fetch, timeoutMs = 60_000, who = null } = {}) {
  const headers = { 'content-type': 'audio/wav', ...(who?.id ? { 'x-speaker-id': String(who.id), 'x-speaker-name': encodeURIComponent(who.name ?? ''), 'x-utterance': String(who.key ?? '') } : {}), ...(who?.names?.length ? { 'x-names': encodeURIComponent(who.names.slice(0, 30).join(',')) } : {}) };
  const res = await fetchFn(`${url}/listen`, { method: 'POST', headers, body: wav, signal: AbortSignal.timeout(timeoutMs) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok || r.ok === false) throw new Error(`語音服務：${r.error ?? `HTTP ${res.status}`}`);
  return { text: String(r.text ?? '').trim(), speaker: r.speaker ?? null, voice: r.voice ?? null };
}


export async function voiceHealth({ url = VOICE_URL, fetchFn = fetch, timeoutMs = 1500 } = {}) {
  try {
    const r = await (await fetchFn(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) })).json();
    return { listen: r.listen ?? r.ready === true, speak: r.speak ?? r.ready === true };
  } catch { return { listen: false, speak: false }; }
}


export async function listenOnce(wav, opts = {}) {
  return (await hearOnce(wav, opts)).text;
}


export async function verifyOnce(wav, { url = VOICE_URL, fetchFn = fetch, timeoutMs = 10_000 } = {}) {
  const res = await fetchFn(`${url}/verify`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(timeoutMs) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok || r.ok === false) throw new Error(`語音服務：${r.error ?? `HTTP ${res.status}`}`);
  return { sim: r.sim ?? null, owner: r.owner ?? null };
}





export function speakStream(text, { url = VOICE_URL, spawnFn = spawn, WebSocketImpl = globalThis.WebSocket, tone = '' } = {}) {
  
  const encoder = () => {
    
    const f = spawnFn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', '48000', '-ac', '1', '-i', 'pipe:0', '-ac', '2', '-c:a', 'libopus', '-b:a', '128k', '-page_duration', '20000', '-f', 'ogg', 'pipe:1'], { windowsHide: true });
    const o = new PassThrough();
    f.stdout.pipe(o);
    f.stdin.on('error', () => {});
    return [f, o];
  };
  let [ff, out] = encoder();
  const pcm = []; 
  let closed = false;
  const ws = new WebSocketImpl(`${url.replace(/^http/, 'ws')}/stream`);
  ws.binaryType = 'arraybuffer';
  let finish;
  const done = new Promise((r) => { finish = r; });
  const end = (result) => { closed = true; try { ff.stdin.end(); } catch { /* 公開版省略內部註記 */ } try { ws.close(); } catch { /* 公開版省略內部註記 */ } finish(result); };
  ws.onopen = () => ws.send(JSON.stringify({ text, ...(tone ? { tone } : {}) }));
  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') { const b = Buffer.from(ev.data); pcm.push(b); ff.stdin.write(b); return; }
    const m = JSON.parse(ev.data);
    if (m.type === 'error') end({ ok: false, note: `語音服務：${m.message}` });
    else if (m.type === 'done') { handle.audioS = Number(m.audio_s) || 0; end({ ok: true, note: `講了 ${m.audio_s ?? '?'} 秒` }); } 
  };
  ws.onerror = () => end({ ok: false, note: '連不上語音服務（沒開？）' });
  ws.onclose = () => end({ ok: true, note: '' });
  const replayFrom = (sec) => {
    const all = Buffer.concat(pcm);
    const at = Math.min(all.length, Math.max(0, Math.floor(sec * 48000)) * 4);
    try { ff.stdin.end(); } catch { /* 公開版省略內部註記 */ }
    [ff, out] = encoder();
    ff.stdin.write(all.subarray(at));
    if (closed) ff.stdin.end();
    return out;
  };
  const handle = { stream: out, done, stop: () => end({ ok: false, note: '停了' }), audioS: 0, replayFrom };
  return handle;
}
