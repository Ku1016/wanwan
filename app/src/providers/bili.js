

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';

const API = 'https://api.bilibili.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const STREAM_HEADERS = `User-Agent: ${UA}\r\nReferer: https://www.bilibili.com/\r\n`;
const GAP_MS = 1000; 
const KEY_TTL_MS = 6 * 3600_000; 
const MIX = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];


export function signQuery(params, imgKey, subKey, wts = Math.floor(Date.now() / 1000)) {
  const mixin = MIX.map((i) => (imgKey + subKey)[i]).join('').slice(0, 32);
  const q = Object.entries({ ...params, wts }).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v).replace(/[!'()*]/g, ''))}`).join('&');
  return `${q}&w_rid=${createHash('md5').update(q + mixin).digest('hex')}`;
}


export const parseDanmaku = (xml) => [...String(xml).matchAll(/<d [^>]*>([^<]*)<\/d>/g)].map((m) => m[1].trim()).filter(Boolean);



export async function bvOf(text, { fetchImpl = fetch } = {}) {
  const s = String(text ?? '');
  const direct = /BV[0-9A-Za-z]{10}/.exec(s)?.[0];
  if (direct) return direct;
  const link = /https?:\/\/(?:b23\.tv|bili2233\.cn)\/[0-9A-Za-z]+/i.exec(s)?.[0];
  if (!link) return '';
  const res = await fetchImpl(link, { redirect: 'manual', headers: { 'user-agent': UA } });
  return /BV[0-9A-Za-z]{10}/.exec(String(res?.headers?.get?.('location') ?? ''))?.[0] ?? '';
}


export const BAND = { w: 320, h: 36, fps: 2 };

export function blueRatio(buf, w = BAND.w, h = BAND.h) {
  const px = (x, y) => [buf[(y * w + x) * 3], buf[(y * w + x) * 3 + 1], buf[(y * w + x) * 3 + 2]];
  let n = 0;
  let blue = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const [r, g, b] = px(x, y);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max < 150 || ![[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([a, c]) => Math.max(...px(a, c)) < 110)) continue;
      n++;
      if ((max - min) / max >= 0.2 && max === b && r < g) blue++; 
    }
  }
  return n >= 30 ? blue / n : 0; 
}

const FRAME_GAP_S = 5; 
const FRAMES_PER_PART = 12; 
const STREAM_TTL_MS = 30 * 60_000; 

export const frameEvery = (seconds) => Math.max(FRAME_GAP_S, seconds / FRAMES_PER_PART);

export function splitJpegs(buf) {
  const out = [];
  let from = 0;
  for (let i = 2; i < buf.length - 3; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd9 && buf[i + 2] === 0xff && buf[i + 3] === 0xd8) { out.push(buf.subarray(from, i + 2)); from = i + 2; }
  }
  if (from < buf.length) out.push(buf.subarray(from));
  return out;
}

const ffmpeg = (args, input = null, timeout = 60_000) => new Promise((resolve, reject) => {
  const p = execFile('ffmpeg', ['-loglevel', 'error', ...args], { encoding: 'buffer', maxBuffer: 128 * 1024 * 1024, timeout }, (e, stdout) => (e ? reject(new Error('ffmpeg 讀不到影片')) : resolve(stdout)));
  if (input) p.stdin.end(input);
});


export const QN_720P = 64;

const CLIP_VF = "fps=2,scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";

export function pickVideo(list, want = 0) {
  const fit = list.filter((v) => v.id <= want).sort((a, b) => b.id - a.id || a.bandwidth - b.bandwidth)[0];
  return fit ?? [...list].sort((a, b) => a.id - b.id || a.bandwidth - b.bandwidth)[0];
}



export function createBili({ cookie = '', fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), grab = ffmpeg } = {}) {
  let buvid = '';
  let keys = null;
  let last = 0;
  let stream = null;
  
  const raw = async (url) => {
    const at = Math.max(now(), last + GAP_MS);
    last = at;
    if (at > now()) await sleep(at - now());
    const res = await fetchImpl(url, { headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: [cookie, buvid].filter(Boolean).join('; ') } });
    if (!res.ok) throw new Error(`B 站回 HTTP ${res.status}`);
    return res;
  };
  const get = async (path) => {
    if (!buvid) {
      const b = await (await raw(`${API}/x/frontend/finger/spi`)).json();
      if (b?.data?.b_3) buvid = `buvid3=${b.data.b_3}`;
    }
    const j = await (await raw(`${API}${path}`)).json();
    if (j.code !== 0) throw new Error(`B 站回 ${j.code}：${j.message}`);
    return j.data;
  };
  
  const streamUrls = async (bvid, cid, want = 0) => {
    const d = await get(`/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=${want || 32}&fnval=16`);
    const video = pickVideo(d.dash?.video ?? [], want);
    if (!video?.baseUrl) throw new Error('拿不到影片串流');
    return [video.baseUrl, ...(video.backupUrl ?? [])];
  };
  const signed = async (path, params) => {
    if (!keys || now() - keys.at > KEY_TTL_MS) {
      const { wbi_img: w } = await (await raw(`${API}/x/web-interface/nav`)).json().then((j) => j.data);
      const key = (u) => u.split('/').pop().split('.')[0];
      keys = { img: key(w.img_url), sub: key(w.sub_url), at: now() };
    }
    return get(`${path}?${signQuery(params, keys.img, keys.sub, Math.floor(now() / 1000))}`);
  };
  return {
    
    bvOf: (text) => bvOf(text, { fetchImpl }),
    
    async whoami() {
      const j = await (await raw(`${API}/x/web-interface/nav`)).json();
      return j.data?.isLogin ? j.data.uname : null;
    },
    
    async view(bvid) {
      const d = await get(`/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`);
      const season = (d.ugc_season?.sections ?? []).flatMap((s) => s.episodes ?? []).map((e) => ({ bvid: e.bvid, title: e.title }));
      return { bvid: d.bvid, aid: d.aid, cid: d.cid, title: d.title, desc: d.desc, owner: d.owner?.name ?? '', duration: d.pages?.[0]?.duration ?? d.duration ?? 0, season, at: (Number(d.pubdate) || 0) * 1000 }; 
    },
    
    async popular(n = 10) {
      const d = await get(`/x/web-interface/popular?ps=${n}&pn=1`);
      return (d.list ?? []).map((v) => ({ bvid: v.bvid, title: v.title, owner: v.owner?.name ?? '' }));
    },
    
    async search(keyword, n = 10) {
      const d = await signed('/x/web-interface/wbi/search/type', { search_type: 'video', keyword, page: 1 });
      return (d.result ?? []).slice(0, n).map((v) => ({ bvid: v.bvid, title: String(v.title).replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, ' '), owner: v.author ?? '', at: (Number(v.pubdate) || 0) * 1000, desc: String(v.description ?? ''), duration: String(v.duration ?? '') }));
    },
    
    async subtitle(bvid, cid) {
      const d = await signed('/x/player/wbi/v2', { bvid, cid });
      const url = d.subtitle?.subtitles?.[0]?.subtitle_url;
      if (!url) return [];
      const j = await (await raw(url.startsWith('//') ? `https:${url}` : url)).json();
      return (j.body ?? []).map((l) => ({ t: Number(l.from) || 0, to: Number(l.to) || Number(l.from) || 0, text: String(l.content ?? '').trim() }));
    },
    
    async bands(bvid, cid) {
      const [url] = await streamUrls(bvid, cid);
      const { w, h, fps } = BAND;
      const out = await ffmpeg(['-headers', STREAM_HEADERS, '-i', url, '-an', '-vf', `fps=${fps},scale=${w}:180,crop=${w}:${h}:0:137`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], null, 240_000);
      const size = w * h * 3;
      return (sec) => { const i = Math.floor(sec * fps) * size; return i + size <= out.length ? out.subarray(i, i + size) : null; };
    },
    
    async audioClip(bvid, cid, from, len, file) {
      const d = await get(`/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=32&fnval=16`);
      const url = (d.dash?.audio ?? []).sort((a, b) => a.bandwidth - b.bandwidth)[0]?.baseUrl;
      if (!url) throw new Error('拿不到音訊串流');
      const grab = () => ffmpeg(['-headers', STREAM_HEADERS, '-ss', String(from), '-i', url, '-t', String(len), '-vn', '-ac', '1', '-ar', '16000', '-y', file], null, 600_000);
      try { await grab(); } catch { await sleep(1000); await grab(); }
      return file;
    },
    
    
    
    async clip(bvid, cid, from, len, file) {
      const d = await get(`/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=32&fnval=16`);
      const video = pickVideo(d.dash?.video ?? [], 32), sound = [...(d.dash?.audio ?? [])].sort((a, b) => a.bandwidth - b.bandwidth)[0]?.baseUrl ?? '';
      const urls = [video?.baseUrl, ...(video?.backupUrl ?? [])].filter(Boolean);
      if (!urls.length) throw new Error('拿不到影片串流');
      const audioIn = sound ? ['-headers', STREAM_HEADERS, '-ss', String(from), '-i', sound] : [], audioOut = sound ? ['-map', '1:a:0', '-c:a', 'aac', '-ac', '1', '-b:a', '48k'] : [];
      for (const url of urls) {
        
        try { await grab(['-abort_on', 'empty_output_stream', '-headers', STREAM_HEADERS, '-ss', String(from), '-i', url, ...audioIn, '-t', String(len), '-map', '0:v:0', ...audioOut, '-vf', CLIP_VF, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file], null, 300_000); return file; } catch { /* 公開版省略內部註記 */ }
      }
      throw new Error('影片剪不成');
    },
    
    
    async audio(bvid, cid, file) {
      const d = await get(`/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=32&fnval=16`);
      const best = [...(d.dash?.audio ?? [])].sort((a, b) => b.bandwidth - a.bandwidth)[0];
      const urls = [best?.baseUrl ?? best?.base_url, ...(best?.backupUrl ?? best?.backup_url ?? [])].filter(Boolean);
      if (!urls.length) throw new Error('拿不到音訊串流');
      for (const url of urls) {
        try { await grab(['-headers', STREAM_HEADERS, '-i', url, '-vn', '-c', 'copy', '-y', file], null, 600_000); return file; } catch { /* 公開版省略內部註記 */ }
      }
      throw new Error(`音訊 ${urls.length} 個網址都下載不了`);
    },
    
    async frames(bvid, cid, from, to) {
      const every = frameEvery(to - from);
      if (stream?.cid !== cid || now() - stream.at > STREAM_TTL_MS) stream = { cid, at: now(), urls: await streamUrls(bvid, cid, QN_720P) };
      let shots = null;
      for (const url of stream.urls) { 
        try { shots = splitJpegs(await ffmpeg(['-headers', STREAM_HEADERS, '-ss', String(from), '-i', url, '-t', String(to - from), '-an', '-vf', `fps=1/${every}`, '-q:v', '4', '-f', 'image2pipe', '-c:v', 'mjpeg', '-'], null, 120_000)); break; } catch { /* 公開版省略內部註記 */ }
      }
      if (!shots) { stream = null; throw new Error('ffmpeg 讀不到影片'); }
      if (!shots.length) throw new Error('抽不到畫面');
      return { shots, every };
    },
    
    async danmaku(cid) {
      const buf = Buffer.from(await (await raw(`${API}/x/v1/dm/list.so?oid=${cid}`)).arrayBuffer());
      try { return parseDanmaku(inflateRawSync(buf).toString('utf8')); } catch { return parseDanmaku(buf.toString('utf8')); } 
    },
    
    async replies(aid, n = 8) {
      const d = await get(`/x/v2/reply?type=1&oid=${aid}&sort=2&ps=${n}&pn=1`);
      return (d.replies ?? []).map((r) => String(r.content?.message ?? '').trim()).filter(Boolean);
    },
  };
}
