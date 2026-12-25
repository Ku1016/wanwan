






import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AU = 'D:\\wanwan\\amongus';
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');


export const ROOTS = [
  ...['models', 'train-cache', 'walk-human', 'walk-human-v1', 'videos', 'recordings-bad', 'maps', 'builds', 'build-staging', 'game\\BepInEx\\plugins', 'venv',
    'tools', 'tmp\\explore', 'tmp\\train-list.txt', 'tmp\\killwatch-rows.json', 'tmp\\train_values.before-killwatch.py'].map(d => path.join(AU, d)),
  ...['amongus-mod\\AI', 'src\\au', 'src\\au.js'].map(d => path.join(APP, d)),
];

export const NAMES = ['D:\\Anaconda\\Lib\\site-packages', 'D:\\Anaconda\\conda-meta'];
const VIDEO = /\.(mp4|webm|mkv)$/i;        
const SKIP_DIR = new Set(['__pycache__']); 


function sha256(file) {
  const hash = crypto.createHash('sha256'), buf = Buffer.allocUnsafe(1 << 20), fd = fs.openSync(file, 'r');
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}




export function snapshot(roots = ROOTS, names = NAMES, { full = true } = {}) {
  const files = {};
  for (const dir of names) {
    if (!fs.existsSync(dir)) continue;
    const list = fs.readdirSync(dir).filter(n => /\.(dist-info|egg-info|json)$/.test(n)).sort();
    files[dir.replaceAll('\\', '/') + '/（套件清單）'] = { size: list.length, mtime: 0, sha256: crypto.createHash('sha256').update(list.join('\n')).digest('hex') };
  }
  const visit = (p) => {
    const stat = fs.lstatSync(p);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(p).sort()) if (!SKIP_DIR.has(name)) visit(path.join(p, name));
    } else if (stat.isFile()) {
      const entry = { size: stat.size, mtime: Math.round(stat.mtimeMs), ...(full || !VIDEO.test(p) ? { sha256: sha256(p) } : {}) };
      const after = fs.lstatSync(p);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error(`掃到一半被改了：${p}`);
      files[p.replaceAll('\\', '/')] = entry;
    } else throw new Error(`不是一般的檔案或資料夾（連結之類），沒辦法比：${p}`);
  };
  for (const root of roots) if (fs.existsSync(root)) visit(root);
  return files;
}


export function compare(base, now) {
  const same = (a, b) => (a.sha256 && b.sha256 ? a.sha256 === b.sha256 : a.size === b.size && a.mtime === b.mtime);
  return {
    changed: Object.keys(base).filter(f => now[f] && !same(base[f], now[f])),
    removed: Object.keys(base).filter(f => !now[f]),
    added: Object.keys(now).filter(f => !base[f]),
  };
}


function main([mode, file, ...rest]) {
  if (mode === 'snapshot' && file) {
    if (fs.existsSync(file)) throw new Error(`${file} 已經有了，不覆蓋舊的基準`); 
    const files = snapshot();
    fs.writeFileSync(file, JSON.stringify({ made: new Date().toISOString(), roots: ROOTS, names: NAMES, files }, null, 1), { flag: 'wx' }); 
    console.log(`拍好 ${Object.keys(files).length} 個檔：${file}`);
    return 0;
  }
  if (mode === 'check' && file) {
    const full = rest.includes('--full'), opts = rest.filter(a => a !== '--full'), allow = opts.slice(1);
    
    if (opts.length && (opts[0] !== '--allow' || !allow.length || allow.some(a => !a.trim()))) return usage();
    const base = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!base.files || !Array.isArray(base.roots)) throw new Error('這不是基準清單');
    const now = snapshot(base.roots, base.names ?? [], { full });
    const { changed, removed, added } = compare(base.files, now);
    const declared = f => allow.some(a => f.includes(a));
    const mark = f => (changed.includes(f) && base.files[f].sha256 && now[f].sha256 ? `  ${f}（${base.files[f].sha256.slice(0, 12)} → ${now[f].sha256.slice(0, 12)}）` : '  ' + f);
    const list = (title, items) => { if (items.length) console.log(`${title} ${items.length} 個：\n` + items.slice(0, 80).map(mark).join('\n') + (items.length > 80 ? `\n  …另外 ${items.length - 80} 個` : '')); };
    const all = [...changed, ...removed, ...added], bad = all.filter(f => !declared(f));
    console.log(`基準 ${base.made}，${Object.keys(base.files).length} 個檔；現在 ${Object.keys(now).length} 個檔。${full ? '影片本體也重算了雜湊。' : '影片本體只比大小和時間。'}`);
    list('被改（沒申報）', changed.filter(f => !declared(f)));
    list('被刪（沒申報）', removed.filter(f => !declared(f)));
    list('新增（沒申報）', added.filter(f => !declared(f)));
    list('已申報的變動', all.filter(declared));
    console.log(bad.length ? `不一致：${bad.length} 個檔跟基準不同。` : '跟基準一致' + (allow.length ? '（已申報的除外）。' : '。'));
    return bad.length ? 1 : 0;
  }
  return usage();
}


function usage() {
  console.log('用法：node scripts/au-train-manifest.mjs snapshot <輸出.json> ｜ check <基準.json> [--full] [--allow 路徑片段 …]');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('沒有比完：' + e.message); process.exitCode = 2; }
}
