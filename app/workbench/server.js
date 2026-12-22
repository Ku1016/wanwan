





import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAuth } from '../scripts/view-auth.js';
import { SETTINGS_FILE, SWITCHES_FILE } from '../dsh-bridge/lib/settings.js';
import { TRIGGERS_FILE } from '../dsh-bridge/lib/triggers.js';
import { BRIDGE_DIR, HOME_DIR } from '../dsh-bridge/lib/paths.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const BENCH_PORT = Number(process.env.BENCH_PORT) || 3015;
export { BRIDGE_DIR };
export const BENCH_LOG = path.join(BRIDGE_DIR, 'bench-log.jsonl'); 
const BODY_MAX = 100_000;


export const LIVE_MS = 1000;
export const LIVE_MAX_MS = 10 * 60_000;
const LIVE_BEAT_MS = 15_000;


const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };


const TAIL_CHUNK = 256 * 1024;
export const readTail = (file, n = 200) => {
  const parse = (lines) => lines.filter(Boolean).slice(-n).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  try {
    if (!Number.isFinite(n)) return parse(fs.readFileSync(file, 'utf8').split('\n'));
    const fd = fs.openSync(file, 'r');
    try {
      let pos = fs.fstatSync(fd).size, newlines = 0;
      const chunks = [];
      while (pos > 0 && newlines <= n) {
        const len = Math.min(TAIL_CHUNK, pos);
        pos -= len;
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, pos);
        chunks.unshift(buf);
        for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) newlines += 1;
      }
      const lines = Buffer.concat(chunks).toString('utf8').split('\n');
      if (pos > 0) lines.shift(); 
      return parse(lines);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));


export function makeCtx({ bridgeDir = BRIDGE_DIR, logFile = BENCH_LOG, settingsFile = SETTINGS_FILE, switchesFile = SWITCHES_FILE, triggersFile = TRIGGERS_FILE, now = () => Date.now() } = {}) {
  return {
    root: ROOT, bridgeDir, homeDir: HOME_DIR, now, readJson, readTail, esc,
    log: (what) => { try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date(now()).toISOString(), what })}\n`, { mode: 0o600 }); } catch { /* 公開版省略內部註記 */ } },
    logFile, settingsFile, switchesFile, triggersFile,
  };
}


export async function loadModules(dir = path.join(HERE, 'modules')) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort(); } catch { return out; }
  for (const f of names) {
    const id = f.replace(/\.js$/, '');
    try {
      const m = (await import(pathToFileURL(path.join(dir, f)).href)).default;
      if (!m?.id || !m?.title) throw new Error('模組要 export default { id, title }');
      if (!m.hidden) out.push(m); 
    } catch (err) {
      out.push({ id, title: `${id}（壞了）`, order: 999, error: String(err?.message ?? err).slice(0, 300) });
    }
  }
  return out.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}


export async function moduleData(mod, ctx) {
  if (mod.error) return { blocks: [{ type: 'text', title: '這個模組載不起來', text: mod.error }], actions: [] };
  const actions = (mod.actions ?? []).map(({ id, label, confirm, tone }) => ({ id, label, ...(confirm ? { confirm } : {}), ...(tone ? { tone } : {}) }));
  try { const d = await mod.data?.(ctx); return { blocks: d?.blocks ?? [], summary: d?.summary ?? [], ...(d?.doing ? { doing: d.doing } : {}), ...(d?.bars?.length ? { bars: d.bars } : {}), actions }; /* 公開版省略內部註記 */ } catch (err) { return { blocks: [{ type: 'text', title: '這一頁的資料拿不到', text: String(err?.message ?? err).slice(0, 300) }], actions }; }
}


export const moduleList = (mods) => mods.map((m) => ({ id: m.id, title: m.title, ...(m.wide ? { wide: true } : {}), ...(m.collapsed ? { collapsed: true } : {}) }));


export function assetFile(name) {
  const file = path.join(HERE, 'assets', String(name));
  return /^[\w-]+\.(webp|png)$/.test(String(name)) && fs.existsSync(file) ? file : null;
}


export const TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm', '.aac': 'audio/aac', '.webp': 'image/webp', '.png': 'image/png' };
export function sendFile(req, res, file) {
  const size = fs.statSync(file).size;
  const head = { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(file))}` };
  const r = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (r && (r[1] || r[2])) {
    const start = r[1] ? Number(r[1]) : Math.max(0, size - Number(r[2])), end = r[1] && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': size });
  fs.createReadStream(file).pipe(res);
}


export async function runAction(mod, ctx, actionId, args = {}) {
  const a = (mod?.actions ?? []).find((x) => x.id === actionId);
  if (!a) return { ok: false, note: '沒有這個按鈕。' };
  if (a.confirm && args.confirmed !== true) return { ok: false, note: '這個要先確認。', needConfirm: a.confirm };
  let r;
  try { r = await a.run(ctx, args); } catch (err) { r = { ok: false, note: String(err?.message ?? err).slice(0, 200) }; }
  ctx.log(`${mod.title}・${a.label}：${r?.ok === false ? '沒做到，' : ''}${String(r?.note ?? '').slice(0, 300)}`);
  return { ok: r?.ok !== false, note: String(r?.note ?? '') };
}




export function liveHub(mods, ctx, { liveMs = LIVE_MS } = {}) {
  const live = new Set(), last = new Map();
  let timer = null, busy = false, beat = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const m of mods) {
        const json = JSON.stringify(await moduleData(m, ctx));
        if (last.get(m.id) === json) continue;
        last.set(m.id, json);
        for (const write of live) write(`event: data\ndata: {"m":${JSON.stringify(m.id)},"d":${json}}\n\n`);
      }
      if (Date.now() - beat > LIVE_BEAT_MS) { beat = Date.now(); for (const write of live) write(': 心跳\n\n'); }
    } catch (err) { console.error('[工作台] 即時推送出錯：', String(err?.message ?? err)); } finally { busy = false; }
  };
  const stop = () => { clearInterval(timer); timer = null; last.clear(); };
  return {
    join(write) {
      for (const [id, json] of last) write(`event: data\ndata: {"m":${JSON.stringify(id)},"d":${json}}\n\n`); 
      live.add(write);
      if (!timer) { timer = setInterval(tick, liveMs); tick(); }
      return () => { live.delete(write); if (!live.size) stop(); };
    },
    stop,
  };
}


export async function startBench({ port = BENCH_PORT, modulesDir, ctx = makeCtx(), passwordFile = path.join(ROOT, 'data', 'memory-view-password'), liveMs = LIVE_MS, liveMaxMs = LIVE_MAX_MS, pageFile = path.join(HERE, 'page.html') } = {}) {
  const mods = await loadModules(modulesDir);
  const byId = new Map(mods.map((m) => [m.id, m]));
  const hub = liveHub(mods, ctx, { liveMs });
  
  const guard = createAuth({ passwordOf: () => { try { return fs.readFileSync(passwordFile, 'utf8').trim() || null; } catch { return null; } } });
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const server = http.createServer(async (req, res) => {
    try {
      if (!await guard(req, res)) return;
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(fs.readFileSync(pageFile)); return; }
      if (u.pathname === '/api/modules' && req.method === 'GET') return json(res, 200, moduleList(mods));
      if (u.pathname === '/api/live' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write('retry: 2000\n\n');
        const leave = hub.join((text) => { if (!res.writableEnded && !res.destroyed) res.write(text); });
        const cap = setTimeout(() => res.end(), liveMaxMs);
        res.on('close', () => { clearTimeout(cap); leave(); });
        return;
      }
      
      if (u.pathname === '/api/file' && req.method === 'GET') {
        const file = byId.get(u.searchParams.get('m') ?? '')?.file?.(ctx, u.searchParams.get('f') ?? '');
        return file ? sendFile(req, res, file) : json(res, 404, { error: '沒有這個檔' });
      }
      
      if (u.pathname.startsWith('/assets/') && req.method === 'GET') {
        const file = assetFile(decodeURIComponent(u.pathname.slice('/assets/'.length)));
        return file ? sendFile(req, res, file) : json(res, 404, { error: '沒有這張圖' });
      }
      if (u.pathname === '/api/data' && req.method === 'GET') {
        const mod = byId.get(u.searchParams.get('m') ?? '');
        return mod ? json(res, 200, await moduleData(mod, ctx)) : json(res, 404, { error: '沒有這個模組' });
      }
      
      if (u.pathname === '/api/detail' && req.method === 'GET') {
        const d = await byId.get(u.searchParams.get('m') ?? '')?.detail?.(ctx, Object.fromEntries(u.searchParams));
        return d ? json(res, 200, d) : json(res, 404, { error: '沒有這一筆' });
      }
      if (u.pathname === '/api/action' && req.method === 'POST') {
        
        if (req.headers['x-bench'] !== '1') return json(res, 403, { ok: false, note: '不是從工作台頁面按的。' });
        let body = '';
        for await (const c of req) { body += c; if (body.length > BODY_MAX) return json(res, 413, { ok: false, note: '太長了。' }); }
        let b = {};
        try { b = JSON.parse(body || '{}'); } catch { return json(res, 400, { ok: false, note: '格式不對。' }); }
        return json(res, 200, await runAction(byId.get(String(b.m ?? '')), ctx, String(b.action ?? ''), b.args ?? {}));
      }
      json(res, 404, { error: 'not found' });
    } catch (err) {
      console.error('[工作台] 出錯：', String(err?.message ?? err)); 
      if (!res.headersSent) json(res, 500, { error: '出錯了' });
    }
  });
  server.on('close', () => hub.stop());
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startBench().then(() => console.log(`✅ 汀晚工作台：http://127.0.0.1:${BENCH_PORT}（關掉這個視窗就停止）`))
    .catch((err) => { console.log(err.code === 'EADDRINUSE' ? `工作台已經開著了：http://127.0.0.1:${BENCH_PORT}` : `❌ 工作台開不起來：${err.message}`); process.exit(err.code === 'EADDRINUSE' ? 0 : 1); });
}
