







import fs from 'node:fs';
import http from 'node:http';
import { exec } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { createAuth, ensurePassword, loginLink } from './view-auth.js';
import { collectHer, embedMissing } from './her-view.js';
import { embedTexts } from '../dsh-bridge/lib/related.js';
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';
import { memoryRoutes } from '../desktop/routes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.MEMORY_VIEW_DATA ?? path.join(ROOT, 'data'); 
const PORT = Number(process.env.MEMORY_VIEW_PORT ?? 3011);


let embedding = null;
function fillVecs(nodes) {
  const own = (n) => Number(n.scope === 'self');
  embedding ??= embedMissing(nodes.filter((n) => n.cat !== '人').sort((a, b) => own(b) - own(a) || b.at - a.at).map((n) => n.text), { embed: embedTexts })
    .catch((err) => { console.error(`記憶的向量補不了（語意連線先沒有，其他照常）：${String(err?.message ?? err).slice(0, 120)}`); }) 
    .finally(() => { embedding = null; });
}
export const filling = () => embedding; 


export function collect() {
  const d = collectHer();
  fillVecs(d.nodes);
  return d;
}


const BENCH_PORT = Number(process.env.BENCH_PORT) || 3015;
function toBench(req, res) {
  const headers = { host: `127.0.0.1:${BENCH_PORT}` };
  for (const h of ['content-type', 'content-length', 'x-bench']) if (req.headers[h]) headers[h] = req.headers[h];
  const up = http.request({ host: '127.0.0.1', port: BENCH_PORT, method: req.method, path: req.url.slice('/bench'.length), headers }, (r) => { res.writeHead(r.statusCode, { 'content-type': r.headers['content-type'] ?? 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); r.pipe(res); });
  
  up.on('error', () => { if (res.headersSent) { res.destroy(); return; } res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('工作台沒開：在電腦上點「啟動工作台.bat」'); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}



export const TEXT_CLIP = 280;
export function slim(d) {
  const nb = new Map();
  for (const l of d.links ?? []) {
    for (const [a, b] of [[l.s, l.t], [l.t, l.s]]) (nb.get(a) ?? nb.set(a, []).get(a)).push({ id: b, type: l.type, w: l.w, why: l.why });
  }
  const full = new Map();
  const nodes = d.nodes.map((n) => {
    full.set(n.id, { text: n.text, links: nb.get(n.id) ?? [] });
    const { sid, body, kind, hasVec, mentions, ...keep } = n; 
    const t = String(n.text ?? '');
    return t.length > TEXT_CLIP ? { ...keep, text: t.slice(0, TEXT_CLIP), clipped: true } : keep;
  });
  const { links, ...rest } = d;
  return { data: { ...rest, nodes, linkCount: (links ?? []).length, edges: edgesOf(d.nodes, links ?? []) }, full };
}




export const EDGE = { per: 2, max: 9000, types: ['chain', 'cokey', 'sim'] };
export function edgesOf(nodes, links) {
  const at = new Map(nodes.map((n, i) => [n.id, i])), used = new Map(), out = [], pri = { sim: 0, cokey: 1, chain: 2 };
  const list = links.filter((l) => l.type in pri && at.has(l.s) && at.has(l.t)).sort((a, b) => pri[a.type] - pri[b.type] || b.w - a.w);
  for (const l of list) {
    if (out.length >= EDGE.max * 4) break;
    const a = used.get(l.s) ?? 0, b = used.get(l.t) ?? 0;
    if (a >= EDGE.per && b >= EDGE.per) continue;
    used.set(l.s, a + 1); used.set(l.t, b + 1);
    out.push(at.get(l.s), at.get(l.t), EDGE.types.indexOf(l.type), Math.round(l.w * 100));
  }
  return out;
}




export const RECALL_LOG = path.join(BRIDGE_DIR, 'recall-log.jsonl');
export function pulses(since = 0, { file = RECALL_LOG, max = 30, now = Date.now() } = {}) {
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size, n = Math.min(size, 300_000), buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      text = buf.toString('utf8');
      if (n < size) text = text.slice(text.indexOf('\n') + 1); 
    } finally { fs.closeSync(fd); }
  } catch { return { now, events: [] }; }
  const events = [];
  for (const line of text.split('\n')) {
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    const at = Date.parse(r?.at);
    if (!(at > since)) continue;
    events.push({
      at, q: String(r.q ?? '').slice(0, 140),
      sent: (Array.isArray(r.sent) ? r.sent : []).slice(0, 10).map((c) => String(typeof c === 'string' ? c : c?.src ?? '')),
      left: (Array.isArray(r.left) ? r.left : []).slice(0, 10).map((c) => ({ src: String(c?.src ?? ''), score: Number(c?.score) || 0, text: String(c?.text ?? '').slice(0, 60) })),
    });
  }
  return { now, events: events.slice(-max) };
}


export const pack = () => ({ json: '{"old":1}', hash: 'old', bili: '{}', full: new Map() });


export function page(json) {
  const face = (() => { try { return `data:image/webp;base64,${fs.readFileSync(path.join(ROOT, 'workbench', 'assets', 'avatar.webp')).toString('base64')}`; } catch { return ''; } })();
  return fs.readFileSync(path.join(ROOT, 'scripts', 'memory-view.html'), 'utf8').replaceAll('/*FACE*/', face).replace('/*DATA*/', () => json.replace(/</g, '\\u003c'));
}




export function openLibrary({ idleMs = 15 * 60_000 } = {}) {
  const wait = new Map();
  let w = null, n = 0, ok = false, idle = null;
  const drop = (err) => { w = null; ok = false; for (const x of wait.values()) x.reject(err); wait.clear(); };
  
  const rest = () => { clearTimeout(idle); if (!w || wait.size) return; idle = setTimeout(() => { const me = w; drop(new Error('收掉了')); me?.terminate(); }, idleMs); idle.unref?.(); };
  const ask = (what, q = {}) => new Promise((resolve, reject) => {
    if (!w) {
      const me = w = new Worker(new URL('./memory-worker.js', import.meta.url));
      me.on('message', ({ id, body, error }) => { const x = wait.get(id); wait.delete(id); if (error) x?.reject(new Error(error)); else { ok = true; x?.resolve(body); } rest(); });
      me.on('error', (err) => { if (w === me) drop(err); });
      me.on('exit', () => { if (w === me) drop(new Error('記憶庫的執行緒結束了')); });
    }
    clearTimeout(idle);
    wait.set(n += 1, { resolve, reject });
    w.postMessage({ id: n, path: what, q });
  });
  return { ready: () => ok, ask, fresh: async () => ({ ...(await ask('head')), full: { get: (id) => ask('node', { id }) }, ask }), close: () => { clearTimeout(idle); return w?.terminate(); } };
}


function serve({ openBrowser = true } = {}) {
  const url = `http://127.0.0.1:${PORT}/`;
  
  const openIt = () => openBrowser && exec(process.platform === 'win32' ? `start "" "${url}"` : `open ${url}`);
  const routes = memoryRoutes({ M: { page }, store: openLibrary() });
  const passwordFile = path.join(DATA, 'memory-view-password');
  const guard = createAuth({ passwordOf: () => { try { return fs.readFileSync(passwordFile, 'utf8').trim() || null; } catch { return null; } } });
  const server = http.createServer(async (req, res) => {
    const route = String(req.url).split('?')[0];
    try {
      if (!await guard(req, res)) return;
      
      if (route === '/bench') { res.writeHead(302, { location: 'bench/' }); res.end(); return; }
      if (route.startsWith('/bench/')) return toBench(req, res);
      const r = await routes(new Request(new URL(req.url, url))), body = Buffer.from(await r.arrayBuffer()), small = body.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')); 
      res.writeHead(r.status, { ...Object.fromEntries(r.headers), 'cache-control': 'no-store', ...(small ? { 'content-encoding': 'gzip' } : {}) });
      res.end(small ? gzipSync(body) : body);
    } catch (e) {
      console.error(`讀不到記憶庫：${e.message}`); 
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('讀不到記憶庫');
    }
  });
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log(`記憶庫已經開著了，直接打開 ${url}`);
    try { fs.writeFileSync(path.join(DATA, 'viewer-started'), String(Date.now())); } catch { /* 公開版省略內部註記 */ } 
    openIt();
    process.exit(0);
  });
  server.listen(PORT, '127.0.0.1', () => {
    try { fs.writeFileSync(path.join(DATA, 'viewer-started'), String(Date.now())); } catch { /* 公開版省略內部註記 */ }
    console.log(`✅ 記憶庫：${url}（第一次打開要整理幾秒；關掉這個視窗就停止）`);
    openIt();
  });
}

if (process.argv.includes('--link')) { let url = ''; try { url = fs.readFileSync(path.join(DATA, 'tunnel-url'), 'utf8').trim(); } catch { /* 公開版省略內部註記 */ } console.log(url ? loginLink(url, ensurePassword(path.join(DATA, 'memory-view-password'))) : '（外網通道沒開）'); process.exit(0); }
if (process.argv.includes('--password')) { fs.mkdirSync(DATA, { recursive: true }); console.log(ensurePassword(path.join(DATA, 'memory-view-password'))); process.exit(0); }
if (process.argv.includes('--serve')) serve({ openBrowser: !process.argv.includes('--no-open') });
else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log('要看記憶庫：npm run memory-view，或工作台左下角的「記憶庫」。');
