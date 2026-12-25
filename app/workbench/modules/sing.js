


import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBili } from '../../src/providers/bili.js';
import { RECIPE, runCmd, singPaths } from '../../scripts/sing-job.js';

const JOB_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'sing-job.js');







export const SING = { minFreeMb: 2500, minFreeMbSv: 4000, pics: 20, jobs: 30, search: 10, maxSec: 900, gpuTtlMs: 10_000, indexRate: 0.5, prefer: { pth: 'wanwan6_700e_54600s.pth', index: 'wanwan6.index' }, refIndex: 'wanwan4.index' };
const AUDIO = new Set(['.mp3', '.m4a', '.wav', '.flac', '.ogg', '.opus', '.webm', '.aac']);
const BV = /BV[0-9A-Za-z]{10}/;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const audioFiles = (dir) => { try { return fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((f) => AUDIO.has(path.extname(f).toLowerCase()) && fs.statSync(f).isFile()); } catch { return []; } };
const hm = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };




let sourcesMemo = { key: '', list: [] };
export function listSources(p, picsDir) {
  const key = [p.songs, picsDir, path.join(p.songs, 'songs.json')].map((f) => { try { return `${f}@${fs.statSync(f).mtimeMs}`; } catch { return `${f}@-`; } }).join('|');
  if (sourcesMemo.key === key) return sourcesMemo.list;
  const list = listSourcesNow(p, picsDir);
  sourcesMemo = { key, list };
  return list;
}

function listSourcesNow(p, picsDir) {
  const meta = readJson(path.join(p.songs, 'songs.json'), {});
  const one = (f) => ({ f, t: fs.statSync(f).mtimeMs });
  const songs = audioFiles(p.songs).map(one).sort((a, b) => b.t - a.t).map((x) => ({ value: x.f, label: meta[path.basename(x.f)]?.title ?? path.basename(x.f) }));
  const pics = audioFiles(picsDir).map(one).sort((a, b) => b.t - a.t).slice(0, SING.pics).map((x) => ({ value: x.f, label: `星夢私訊傳的 ${hm(x.t)}（${path.basename(x.f)}）` }));
  return [...songs, ...pics].map((x) => ({ ...x, label: x.label.slice(0, 70) }));
}

const dirNames = (d) => { try { return fs.readdirSync(d); } catch { return []; } };


export function listModels(p) {
  const names = dirNames(p.models);
  const idx = names.filter((n) => n.endsWith('.index'));
  
  const { pth, index } = SING.prefer;
  
  const own = pth.startsWith(path.basename(index, '.index'));
  const pref = names.includes(pth) && names.includes(index) ? [{ value: `${path.join(p.models, pth)}+${index}`, pth: path.join(p.models, pth), label: own ? path.basename(pth, '.pth') : `${path.basename(pth, '.pth')}＋參考 index（${index}）`, kind: 'rvc', index: path.join(p.models, index), prefer: true }] : [];
  
  
  const ref = names.includes(SING.refIndex) ? SING.refIndex : '';
  const rvc = names.filter((n) => n.endsWith('.pth')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((n) => {  
    const own = idx.filter((x) => n.startsWith(path.basename(x, '.index'))).sort((a, b) => b.length - a.length)[0];
    const i = own ?? ref;
    return { value: path.join(p.models, n), label: `${path.basename(n, '.pth')}${own ? '' : ref ? '（參考 index）' : '（沒有 index）'}`, kind: 'rvc', index: i ? path.join(p.models, i) : '' };
  }).filter((m) => !(pref.length && path.basename(m.value) === pth && path.basename(m.index) === index));
  const config = path.join(p.sovits ?? '', 'config.json');
  const sv = p.sovits && fs.existsSync(config) ? dirNames(p.sovits).filter((n) => /^G_\d+.*\.pth$/.test(n)).sort((a, b) => parseInt(a.slice(2)) - parseInt(b.slice(2)))
    .map((n) => ({ value: path.join(p.sovits, n), label: `so-vits 第 ${parseInt(n.slice(2))} 步`, kind: 'sovits', index: '', config })) : [];
  return [...pref, ...rvc, ...sv];
}



export const newestRvc = (p) => { const rvc = listModels(p).filter((m) => m.kind === 'rvc'); return rvc.find((m) => m.prefer) ?? rvc.map((m) => ({ ...m, t: (() => { try { return fs.statSync(m.value).mtimeMs; } catch { return 0; } })() })).sort((a, b) => b.t - a.t)[0]; };



export const herModelFile = (p) => path.join(p.root, 'her-model.json');
export const herModel = (p) => { const v = readJson(herModelFile(p), {}).value; return listModels(p).find((m) => m.value === v) ?? newestRvc(p); };


export function herParams(p) {
  const s = readJson(herModelFile(p), {});
  const ok = (v, lo, hi) => v != null && v !== '' && Number(v) >= lo && Number(v) <= hi;
  return {
    indexRate: ok(s.indexRate, 0, 1) ? Number(s.indexRate) : SING.indexRate,
    protect: ok(s.protect, 0, 0.5) ? Number(s.protect) : 0.5,
    diffSteps: ok(s.diffSteps, 0, 1000) && Number.isInteger(Number(s.diffSteps)) ? Number(s.diffSteps) : 0,
  };
}


export function saveHerModel(value, p, params = {}) {
  const m = listModels(p).find((x) => x.value === value);
  if (!m) return { ok: false, note: '選一個模型。' };
  const cur = herParams(p);
  const num = (v, d) => (v == null || v === '' ? d : Number(v));
  const indexRate = num(params.indexRate, cur.indexRate), protect = num(params.protect, cur.protect), diffSteps = num(params.diffSteps, cur.diffSteps);
  if (!(indexRate >= 0 && indexRate <= 1) || !(protect >= 0 && protect <= 0.5)) return { ok: false, note: 'index 要 0～1、protect 要 0～0.5。' };
  if (!(Number.isInteger(diffSteps) && diffSteps >= 0 && diffSteps <= 1000)) return { ok: false, note: '擴散步數要 0～1000 的整數（0＝不加）。' };
  if (diffSteps > 0 && !diffModel(p)) return { ok: false, note: `沒有擴散模型（放進 ${p.diff}：model_*.pt 和 config.yaml）；擴散步數填 0 就不加。` };
  fs.writeFileSync(herModelFile(p), JSON.stringify({ value, indexRate, protect, diffSteps, at: Date.now() }));
  return { ok: true, note: `她之後量音域、唱歌都用「${m.label}」（index ${indexRate}、protect ${protect}、${diffSteps > 0 ? `擴散 ${diffSteps} 步` : '不加擴散'}）；已經量好音域、還沒唱的那幾首照量的時候的模型和參數唱。` };
}


export function diffModel(p) {
  if (!p.diff || !fs.existsSync(path.join(p.diff, 'config.yaml'))) return '';
  const pts = dirNames(p.diff).filter((n) => /^model_\d+\.pt$/.test(n)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)));
  return pts.length ? path.join(p.diff, pts.at(-1)) : '';
}


export function listJobs(p, limit = SING.jobs, since = 0) {
  let dirs = [];
  try { dirs = fs.readdirSync(p.jobs); } catch { return []; }
  if (since) dirs = dirs.filter((d) => { try { return fs.statSync(path.join(p.jobs, d, 'job.json')).mtimeMs >= since; } catch { return false; } });
  return dirs.map((d) => readJson(path.join(p.jobs, d, 'job.json'), null)).filter(Boolean).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, limit);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export const runningJob = (jobs, isAlive = alive, now = Date.now()) => jobs.find((j) => (j.status === 'running' && isAlive(j.pid)) || (j.status === 'queued' && now - (j.createdAt ?? 0) < 60_000)) ?? null;


let gpuCache = { at: 0, mb: null };
export function gpuFreeMb(now = Date.now()) {
  if (now - gpuCache.at < SING.gpuTtlMs) return Promise.resolve(gpuCache.mb);
  return new Promise((resolve) => execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (err, out) => {
    gpuCache = { at: now, mb: err ? null : Number(String(out).trim().split('\n')[0]) || null };
    resolve(gpuCache.mb);
  }));
}


const biliClient = (ctx) => { let cookie = ''; try { cookie = JSON.parse(fs.readFileSync(path.join(ctx.root, 'data', 'bili.json'), 'utf8')).cookie ?? ''; } catch { /* 公開版省略內部註記 */ } return createBili({ cookie }); };


export async function fetchSong(bvid, options) {
  return downloadSong(await options.client.view(bvid), options);
}


export async function downloadSong(v, { client, p }) {
  if (v.duration > SING.maxSec) return { ok: false, note: `「${v.title}」有 ${Math.round(v.duration / 60)} 分鐘，太長了（最多 ${SING.maxSec / 60} 分鐘）。` };
  fs.mkdirSync(p.songs, { recursive: true });
  const file = path.join(p.songs, `${v.bvid}.m4a`);
  await client.audio(v.bvid, v.cid, file);
  const metaFile = path.join(p.songs, 'songs.json');
  fs.writeFileSync(metaFile, JSON.stringify({ ...readJson(metaFile, {}), [path.basename(file)]: { title: v.title, bvid: v.bvid, owner: v.owner, duration: v.duration, at: Date.now() } }, null, 1));
  return { ok: true, note: `下載好了：「${v.title}」（${Math.floor(v.duration / 60)}:${String(v.duration % 60).padStart(2, '0')}），在「唱一首」的來源裡選它。` };
}


export const ytId = (text) => String(text ?? '').match(/(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/)?.[1] ?? '';

const ytdlp = (p, args) => runCmd(p.py, ['-m', 'yt_dlp', '--js-runtimes', 'node', '--no-playlist', '--no-progress', ...args], { env: { PYTHONPATH: p.ytdlp } });


export async function fetchYt(url, { p, run = ytdlp, maxSec = SING.maxSec }) {
  const id = ytId(url);
  if (!id) return { ok: false, note: '這不是 YouTube 影片的網址。' };
  const link = `https://www.youtube.com/watch?v=${id}`;
  let v;
  try { v = JSON.parse(await run(p, ['-J', '--skip-download', link])); } catch (err) { return { ok: false, note: `YouTube 抓不到這部（${String(err?.message ?? err).slice(-160)}）。` }; }
  const sec = Math.round(Number(v.duration) || 0), mmss = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  if (sec > maxSec) return { ok: false, note: `「${v.title}」有 ${mmss}，太長了（最多 ${Math.round(maxSec / 60)} 分鐘）。` };
  fs.mkdirSync(p.songs, { recursive: true });
  let file = '';
  try { file = String(await run(p, ['-f', 'bestaudio[ext=m4a]/bestaudio', '-o', path.join(p.songs, `yt_${id}.%(ext)s`), '--print', 'after_move:filepath', link])).trim().split('\n').at(-1); } catch (err) { return { ok: false, note: `YouTube 那部的音訊沒下載成（${String(err?.message ?? err).slice(-160)}）。` }; }
  if (!file || !fs.existsSync(file)) return { ok: false, note: 'YouTube 那部的音訊沒下載成。' };
  const metaFile = path.join(p.songs, 'songs.json');
  fs.writeFileSync(metaFile, JSON.stringify({ ...readJson(metaFile, {}), [path.basename(file)]: { title: v.title, yt: id, owner: v.uploader, duration: sec, at: Date.now() } }, null, 1));
  return { ok: true, note: `下載好了：「${v.title}」（${mmss}），在「唱一首」的來源裡選它。`, file, title: v.title, sec };
}


export async function searchSongs(q, { client, p, yt }) {
  const text = String(q ?? '').trim();
  if (!text) return { ok: false, note: '要給關鍵字，或貼 BV 號、網址、YouTube 網址。' };
  if (ytId(text)) return fetchYt(text, { p, ...(yt ? { run: yt } : {}) });
  const bv = text.match(BV)?.[0];
  if (bv) return fetchSong(bv, { client, p });
  const items = await client.search(text, SING.search);
  fs.mkdirSync(p.root, { recursive: true });
  fs.writeFileSync(path.join(p.root, 'search.json'), JSON.stringify({ q: text, at: Date.now(), items }, null, 1));
  return items.length ? { ok: true, note: `搜到 ${items.length} 部，在「搜尋結果」選一部按下載。` } : { ok: false, note: 'B 站沒給結果（沒登入時 B 站會擋搜尋：跑「登入B站.bat」；也可以直接貼 BV 號或網址）。' };
}




export async function startSong(values, { p, picsDir, gpu = gpuFreeMb, launch, isAlive = alive, now = Date.now, wait = false, queue = false }) {
  const v = values ?? {};
  const src = listSources(p, picsDir).find((x) => x.value === v.source);
  if (!src) return { ok: false, note: '選一首來源（先到「找歌」下載，或星夢私訊傳音檔給她）。' };
  const model = listModels(p).find((x) => x.value === v.model);
  if (!model) return { ok: false, note: `選一個模型（她的模型放在 ${p.models}，等另一個對話拿回來）。` };
  const key = String(v.key ?? 'auto').trim();
  if (key !== 'auto' && !(/^[+-]?\d+$/.test(key) && Math.abs(Number(key)) <= 12)) return { ok: false, note: '轉調填 auto（自動：RVC 照她模型的啞音表挑最不沙、離原調最近的調；so-vits 照原調、男生的歌 +9）或 -12～12 的半音數。' };
  const indexRate = Number(v.indexRate ?? SING.indexRate), protect = Number(v.protect ?? 0.5);  
  if (!(indexRate >= 0 && indexRate <= 1) || !(protect >= 0 && protect <= 0.5)) return { ok: false, note: 'index 要 0～1、protect 要 0～0.5。' };
  const diffSteps = Number(v.diffSteps ?? 0);  
  if (!(Number.isInteger(diffSteps) && diffSteps >= 0 && diffSteps <= 1000)) return { ok: false, note: '擴散步數要 0～1000 的整數（0＝不加）。' };
  const diff = diffSteps > 0 ? diffModel(p) : '';
  if (diffSteps > 0 && !diff) return { ok: false, note: `沒有擴散模型（放進 ${p.diff}：model_*.pt 和 config.yaml）；擴散步數填 0 就不加。` };
  if (!fs.existsSync(p.py) || !fs.existsSync(p.pySep)) return { ok: false, note: `本機渲染環境不完整（${p.root} 的 venv、venv_sep）。` };
  const sv = model.kind === 'sovits' || diffSteps > 0;
  if (sv && !fs.existsSync(p.pySv)) return { ok: false, note: `so-vits、擴散的環境還沒裝（${p.root} 的 venv_sv：跑 install_sv.sh）。` };
  const jobs = listJobs(p), busy = runningJob(jobs, isAlive, now());
  
  const ahead = jobs.filter((j) => j.status === 'waiting').length;
  if ((busy || ahead) && !wait) return { ok: false, note: busy ? `正在唱「${busy.title}」，唱完再開下一首。` : `她有 ${ahead} 首在排隊，下一首馬上開始；排完再開。` };
  const hold = Boolean(busy || ahead || (wait && queue));
  const free = hold ? null : await gpu(), need = sv ? SING.minFreeMbSv : SING.minFreeMb;
  if (free != null && free < need) return { ok: false, note: `顯示卡只剩 ${(free / 1024).toFixed(1)} GB（要 ${(need / 1024).toFixed(1)} GB）：語音服務開著會佔掉，關掉語音服務再唱。` };
  const d = new Date(now()), z = (n) => String(n).padStart(2, '0');
  const id = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}-${randomBytes(2).toString('hex')}`;
  const dir = path.join(p.jobs, id);
  fs.mkdirSync(dir, { recursive: true });
  
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id, title: src.label, source: src.value, model: model.pth ?? model.value, modelName: model.label, kind: model.kind, index: model.index, config: model.config ?? '', key, indexRate, protect, diffSteps, diffModel: diff, ...(model.kind === 'rvc' ? { recipe: RECIPE } : {}), status: hold ? 'waiting' : 'queued', createdAt: now() }, null, 1));
  if (hold) return { ok: true, waiting: true, busy, dir, note: '排隊中。' };
  launch(dir);
  return { ok: true, note: `開始唱「${src.label}」：30 秒的歌約 1 分鐘，整首大約是歌長的 2 倍。` };
}

const launchJob = (dir) => spawn(process.execPath, [JOB_SCRIPT, dir], { detached: true, stdio: 'ignore', windowsHide: true }).unref();



export const killJobProcs = (id) => new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${id}*' } | ForEach-Object { taskkill.exe /PID $_.ProcessId /T /F | Out-Null }`],
  { windowsHide: true, timeout: 30_000 }, () => resolve()));



export async function stopJob(id, { p, by, extra = {}, kill = killJobProcs, now = Date.now } = {}) {
  const file = path.join(p.jobs, path.basename(String(id ?? '')), 'job.json');
  const job = readJson(file, null);
  if (!job || !/^[\w-]+$/.test(String(job.id ?? ''))) return { ok: false, note: '找不到這首。' };
  if (!['running', 'queued', 'waiting'].includes(job.status)) return { ok: false, note: `「${job.title}」沒在跑（${jobState(job)}）。` };
  const where = job.status === 'waiting' ? '還在排隊' : job.step ? `做到「${job.step}」` : '剛要開始';
  const mark = () => {
    const j = readJson(file, job);
    if (['done', 'checked'].includes(j.status)) return j;
    const s = { ...j, ...extra, status: 'stopped', step: '', error: `${by}停掉了（${where}）`, finishedAt: now() };
    fs.writeFileSync(file, JSON.stringify(s, null, 1));
    return s;
  };
  mark(); 
  await kill(job.id); 
  const end = mark(); 
  return end.status === 'stopped' ? { ok: true, note: `停掉了「${job.title}」（${where}）。` } : { ok: false, note: `「${job.title}」剛好做完了（${jobState(end)}），沒停。` };
}
const secs = (steps) => Math.round((steps ?? []).reduce((n, s) => n + (Number(s.sec) || 0), 0));

export function jobState(j, isAlive = alive) {
  const pm = (k) => `${k > 0 ? '+' : ''}${k}`;
  
  if (j.status === 'done') return `唱好了（${secs(j.steps)} 秒，${j.key === 'auto' && j.keyInfo?.duet?.duet ? `女生的句子轉 ${pm(j.keyInfo.duet.k)}、男生的 ${pm(j.keyInfo.duet.kMale)}` : `轉 ${pm(j.semitones)} 個半音`}）`;
  if (j.status === 'failed') return '沒唱成';
  if (j.status === 'stopped') return '停掉了';
  if (j.status === 'running' && !isAlive(j.pid)) return '中斷了（電腦或程式重開）';
  
  if (j.status === 'checked') return '量好音域，等她決定唱不唱';
  if (j.status === 'waiting') return '排隊中（前一首做完就開始）';
  return j.status === 'queued' || !j.step ? '準備中' : `正在「${j.step}」`;
}




const CHECK_STEPS = ['轉格式', '拆人聲、去混響', '修音高', '算轉調'], SING_STEPS = ['轉聲', '擴散', '混音'];
export function jobProgress(j, history = [], isAlive = alive) {
  if (j.status !== 'running' || !isAlive(j.pid) || !j.step) return null;
  const checking = CHECK_STEPS.includes(j.step);
  const sl = j.recipe === RECIPE;
  const plan = (checking ? CHECK_STEPS : SING_STEPS).filter((n) => (n !== '修音高' || sl) && (n !== '算轉調' || j.key === 'auto' || sl) && (n !== '擴散' || j.diffSteps > 0));
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const len = Number(j.sec) > 0 ? Number(j.sec) : 180;
  const guess = (name) => { const r = median(history.filter((h) => h.id !== j.id && Number(h.sec) > 0).flatMap((h) => (h.steps ?? []).filter((s) => s.name === name && Number(s.sec) > 0).map((s) => s.sec / h.sec))); return Math.round((r == null ? 10 : r * len) * 1000); };
  const finished = new Set((j.steps ?? []).map((s) => s.name));
  const total = plan.reduce((n, s) => n + guess(s), 0);
  const done = plan.filter((s) => finished.has(s)).reduce((n, s) => n + guess(s), 0);
  const start = j.stepAt ?? (j.startedAt ?? Date.now()) + (j.steps ?? []).reduce((n, s) => n + (Number(s.sec) || 0) * 1000, 0); 
  return { label: `${checking ? '量音域' : '唱'}・${j.step}`, note: String(j.title ?? '').slice(0, 40), start, done, cur: guess(j.step), total: Math.max(total, 1) };
}


function jobText(j) {
  const k = j.keyInfo;
  const sl = j.recipe === RECIPE;
  const pct = (x) => (x == null ? '-' : `${Math.round(Number(x) * 100)}%`);
  return [
    `來源：${j.title}`, `模型：${j.modelName ?? path.basename(String(j.model ?? ''))}${j.kind === 'sovits' ? '' : `；index ${j.indexRate}、protect ${j.protect}${sl ? '、音量包絡 0.25' : ''}`}`,
    sl ? '配方：dsh-singinglab（PolarFormer 拆人聲、becruily 拆主唱、Mel 去混響一次、併回主唱、修音高、照啞音表定調、它的混音但跟著原唱大小聲）' : '',
    sl && j.pitchFix ? (j.pitchFix.error ? `修音高：沒做成，照測到的音高唱（${j.pitchFix.error}）` : `修音高：升了 ${j.pitchFix.raisedSec ?? 0} 秒（被和聲拉低一個八度的地方）`) : '',
    
    sl && k?.table ? `轉調（${j.key === 'auto' ? '自動' : `手動 ${j.key}`}）：原唱 ${k.p5}～${k.p95} Hz，照 ${k.table} 的啞音表，${j.key === 'auto' ? `轉 ${k.k} 平均沙 ${pct(k.scores?.[String(k.k)])}` : `轉 ${j.key} 平均沙 ${pct(k.scores?.[String(Number(j.key))])}`}（原調 ${pct(k.scores?.['0'])}）${k.tableNote ? `；${k.tableNote}` : ''}` : '',
    sl && k?.quality ? `學歌檢查：人聲在唱 ${k.quality.singingSec} 秒、主唱被當成和聲 ${pct(k.quality.leadLost)}、乾聲測得到音高 ${pct(k.quality.pitchCover)}${k.broken ? `（學不成：${k.broken}）` : ''}` : '',
    j.diffSteps > 0 ? `擴散：${j.diffSteps} 步（${path.basename(String(j.diffModel ?? ''))}）` : '',
    
    
    sl && k?.table ? '' : j.key === 'auto' ? (k ? (k.kMed != null
      ? `轉調（自動）：原唱中位數 ${k.med ?? '-'} Hz、高音 95% ${k.hi ?? '-'} Hz → 對齊她的中位數要 ${k.kMed ?? '-'}、高音不超過她的最多 ${k.kMax ?? '-'} → 轉 ${k.k}${k.male ? '（低於 255 Hz 當成男生的歌，固定 +10、伴奏 -2）' : ''}`
      : k.duet?.duet
        
        ? `轉調（自動）：男女對唱（高低兩群句子的聲紋相似 ${k.duet.sim}，低於 0.56 算兩個人）→ 女生的句子 ${k.duet.k}、男生的句子 ${k.duet.kMale}（佔 ${k.duet.maleShare}%）、伴奏 ${k.duet.k}`
        : `轉調（自動）：原唱中位數 ${k.med ?? '-'} Hz → 轉 ${k.k}${k.male ? `（低於 255 Hz 當成男生的歌，固定 +${k.k}、伴奏 ${k.k - 12}）` : k.capped ? `（${k.alto ? '255～300 Hz 當成女低音的歌 +1，' : ''}轉完高過她唱過的超過 ${k.cap ?? 11}%，往下降）` : k.alto ? '（255～300 Hz 當成女低音的歌，+1）' : '（照原調）'}${k.duet?.note ? `（${k.duet.note}）` : ''}`) + (k.note ? `（${k.note}）` : '') : '轉調：自動（還沒算）') : `轉調：手動 ${j.key}`,
    
    k?.clean != null ? `原唱人聲乾淨度：${k.clean}${k.clean < 0.8 ? '（大多加了效果，轉出來容易有電音；一般的歌 0.95 以上）' : ''}` : '',
    (j.steps ?? []).length ? `每一步：${j.steps.map((s) => `${s.name} ${s.sec} 秒`).join('、')}` : '',
    j.error ? `原因：${j.error}` : '', j.createdAt ? `開始：${hm(j.createdAt)}` : '',
  ].filter(Boolean).join('\n');
}

export default {
  id: 'sing', title: '唱歌', order: 40,
  actions: [
    { id: 'search', label: '找', run: (ctx, args) => searchSongs(args?.values?.q, { client: biliClient(ctx), p: singPaths() }).catch((err) => ({ ok: false, note: `B 站：${String(err?.message ?? err).slice(0, 160)}` })) },
    { id: 'fetch', label: '下載這首', run: (ctx, args) => (BV.test(String(args?.bvid ?? '')) ? fetchSong(String(args.bvid).match(BV)[0], { client: biliClient(ctx), p: singPaths() }) : Promise.resolve({ ok: false, note: '不是 BV 號。' })).catch((err) => ({ ok: false, note: `B 站：${String(err?.message ?? err).slice(0, 160)}` })) },
    { id: 'render', label: '開始唱', run: (ctx, args) => startSong(args?.values, { p: singPaths(), picsDir: path.join(ctx.bridgeDir, 'pics'), launch: launchJob }) },
    { id: 'herModel', label: '存', run: async (_ctx, args) => saveHerModel(args?.values?.model, singPaths(), args?.values ?? {}) },
    
    { id: 'stop', label: '停止', run: (_ctx, args) => stopJob(args?.id, { p: singPaths(), by: '星夢在工作台' }) },
  ],
  
  file(ctx, name, p = singPaths()) {
    const f = path.resolve(p.root, String(name ?? ''));
    return f.startsWith(p.root + path.sep) && AUDIO.has(path.extname(f).toLowerCase()) && fs.existsSync(f) ? f : null;
  },
  async data(ctx, { p = singPaths(), picsDir = path.join(ctx.bridgeDir, 'pics'), gpu = gpuFreeMb, isAlive = alive } = {}) {
    const sources = listSources(p, picsDir), models = listModels(p), jobs = listJobs(p), free = await gpu(), her = herModel(p), hp = herParams(p);
    const busy = runningJob(jobs, isAlive), found = readJson(path.join(p.root, 'search.json'), { items: [] });
    const env = fs.existsSync(p.py) && fs.existsSync(p.pySep);
    const bar = busy ? jobProgress(busy, jobs, isAlive) : null;
    return {
      ...(bar ? { bars: [bar] } : {}), 
      blocks: [
        { type: 'text', title: '本機', ...(bar ? { bars: [bar] } : {}), text: [
          env ? `渲染環境：${p.root}${fs.existsSync(p.pySv ?? '') ? '' : '（so-vits、擴散還沒裝：跑 install_sv.sh）'}` : `渲染環境不完整：${p.root} 要有 venv 和 venv_sep`,
          models.length ? `她的模型 ${models.length} 個` : `還沒有她的模型：放進 ${p.models}（.pth 和 .index）`,
          free == null ? '顯示卡：讀不到' : `顯示卡剩 ${(free / 1024).toFixed(1)} GB${free < SING.minFreeMb ? `（不到 ${(SING.minFreeMb / 1024).toFixed(1)} GB，唱不了；語音服務開著會佔掉）` : ''}`,
          busy ? `正在唱「${busy.title}」：${jobState(busy, isAlive)}` : '現在沒在唱',
        ].join('\n') },
        { type: 'form', title: 'B 站找歌', action: 'search', submit: '找', fields: [{ key: 'q', label: '關鍵字，或貼 BV 號／網址、YouTube 網址', type: 'text', value: '' }] },
        { type: 'picker', title: '搜尋結果', empty: '還沒搜（B 站搜尋要登入：跑「登入B站.bat」；也可以直接貼 BV 號）', items: (found.items ?? []).map((x) => ({ key: x.bvid, title: x.title, meta: x.owner, text: `${x.bvid}　https://www.bilibili.com/video/${x.bvid}`, button: { label: '下載這首', action: 'fetch', args: { bvid: x.bvid } } })) },
        { type: 'form', title: '唱一首', action: 'render', submit: '開始唱', fields: [
          { key: 'source', label: '來源', type: 'select', value: sources[0]?.value ?? '', options: sources.length ? sources : [{ value: '', label: '（還沒有：先到「找歌」下載）' }] },
          { key: 'model', label: '模型', type: 'select', value: (her ?? models[0])?.value ?? '', options: models.length ? models.map(({ value, label }) => ({ value, label })) : [{ value: '', label: '（還沒有她的模型）' }] },
          { key: 'key', label: '轉調（auto＝照原調，男生的歌 +9〔原唱低於 255 Hz〕、女低音 +1〔255～300 Hz〕，女生的歌不降；或填 -12～12）', type: 'text', value: 'auto' },
          
          { key: 'indexRate', label: 'index（0～1，RVC 才用）', value: hp.indexRate, min: 0, max: 1, step: 0.05 },
          { key: 'protect', label: 'protect（0～0.5，RVC 才用）', value: hp.protect, min: 0, max: 0.5, step: 0.01 },
          { key: 'diffSteps', label: `擴散步數（0＝不加；評估32 用 100，評估37 選的 G 不加）${diffModel(p) ? '' : '：還沒有擴散模型'}`, value: hp.diffSteps, min: 0, max: 1000, step: 10 },
        ] },
        { type: 'picker', title: '唱的歌', empty: '還沒唱過。', items: jobs.map((j) => ({ key: j.id, title: j.title, meta: jobState(j, isAlive), text: jobText(j), ...(j.status === 'done' && j.out ? { audio: `api/file?m=sing&f=${encodeURIComponent(`jobs/${j.id}/${j.out}`)}` } : {}),
          ...((j.status === 'running' && isAlive(j.pid)) || ['queued', 'waiting'].includes(j.status) ? { button: { label: '停止', action: 'stop', args: { id: j.id }, tone: 'danger' } } : {}) })) },
        { type: 'form', title: '她唱歌用的模型', action: 'herModel', submit: '存', fields: [
          { key: 'model', label: `模型（她自己唱歌和「唱一首」預設用這個；現在是「${her?.label ?? '（還沒有她的模型）'}」）`, type: 'select', value: her?.value ?? '', options: models.length ? models.map(({ value, label }) => ({ value, label })) : [{ value: '', label: '（還沒有她的模型）' }] },
          
          { key: 'indexRate', label: 'index（0～1，越高越像她、咬字可能變糊；RVC 才用）', value: hp.indexRate, min: 0, max: 1, step: 0.05 },
          { key: 'protect', label: 'protect（0～0.5，越小越保護子音和氣音、0.5＝不保護；RVC 才用）', value: hp.protect, min: 0, max: 0.5, step: 0.01 },
          { key: 'diffSteps', label: `擴散步數（0＝不加；顯示卡要多剩 1.5 GB）${diffModel(p) ? '' : '：還沒有擴散模型'}`, value: hp.diffSteps, min: 0, max: 1000, step: 10 },
        ] },
      ],
    };
  },
};
