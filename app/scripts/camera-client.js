







import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CAMERA_NAME } from '../src/util.js';

const WIN = process.platform === 'win32';
const MC = WIN ? path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), '.minecraft') : path.join(os.homedir(), 'Library', 'Application Support', 'minecraft');
const MC_VERSION = '1.21.4';
const LOADER = '0.20.1';
const VERSION = `fabric-loader-${LOADER}-${MC_VERSION}`;
const GAME_DIR = path.join(MC, 'tingwan-camera');
const SPECTATE = process.argv.includes('--spectate') || process.env.CAMERA_MODE === 'spectate';
const SERVER = process.env.CAMERA_SERVER ?? (SPECTATE ? `${process.env.MC_HOST ?? '127.0.0.1'}:${process.env.MC_PORT ?? 25565}` : `127.0.0.1:${process.env.MIRROR_PORT ?? 25570}`);
const HER = process.env.MC_USERNAME ?? 'TingWan';
const NAME = SPECTATE ? CAMERA_NAME : HER; 
const [WIDTH, HEIGHT] = (process.env.CAMERA_SIZE ?? '1280x720').split('x').map(Number);
const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLED = path.join(PROJECT, 'fabric-mod-1.21.4', '安裝'); 
const SEP = WIN ? ';' : ':';

const fail = (msg) => { console.error(`❌ ${msg}`); process.exit(1); };
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));


const OS_NAME = WIN ? 'windows' : 'osx';
const ARCH = os.arch() === 'arm64' ? 'arm64' : os.arch() === 'ia32' ? 'x86' : 'x64';
const FEATURES = { has_custom_resolution: true, is_quick_play_multiplayer: true };
function allowed(rules) {
  if (!rules?.length) return true;
  let ok = false;
  for (const r of rules) {
    const osOk = !r.os || ((!r.os.name || r.os.name === OS_NAME) && (!r.os.arch || r.os.arch === ARCH));
    const featOk = !r.features || Object.entries(r.features).every(([k, v]) => (FEATURES[k] ?? false) === v);
    if (osOk && featOk) ok = r.action === 'allow';
  }
  return ok;
}


function libPath(lib) {
  if (lib.downloads?.artifact?.path) return lib.downloads.artifact.path;
  const [g, a, v, c] = lib.name.split(':');
  return `${g.replace(/\./g, '/')}/${a}/${v}/${a}-${v}${c ? `-${c}` : ''}.jar`;
}


function offlineUuid(name) {
  const h = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x30;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}


function findJava() {
  const exe = WIN ? 'javaw.exe' : 'java';
  const roots = WIN
    ? [path.join(MC, 'runtime', 'java-runtime-delta'), ...(() => { 
      const pk = path.join(process.env.LOCALAPPDATA ?? '', 'Packages');
      try { return fs.readdirSync(pk).filter((d) => d.startsWith('Microsoft.4297127D64EC6_')).map((d) => path.join(pk, d, 'LocalCache', 'Local', 'runtime', 'java-runtime-delta')); } catch { return []; }
    })()]
    : [path.join(MC, 'runtime', 'java-runtime-delta')];
  for (const runtime of roots) {
    if (!fs.existsSync(runtime)) continue;
    for (const plat of fs.readdirSync(runtime)) {
      const p = WIN ? path.join(runtime, plat, 'java-runtime-delta', 'bin', exe) : path.join(runtime, plat, 'java-runtime-delta', 'jre.bundle', 'Contents', 'Home', 'bin', exe);
      if (fs.existsSync(p)) return p;
    }
  }
  if (WIN) {
    const adoptium = 'C:\\Program Files\\Eclipse Adoptium';
    try { const d = fs.readdirSync(adoptium).filter((x) => x.startsWith('jdk-21')).sort().at(-1); if (d) return path.join(adoptium, d, 'bin', exe); } catch { /* 公開版省略內部註記 */ }
  } else if (fs.existsSync('/opt/homebrew/opt/openjdk@21/bin/java')) return '/opt/homebrew/opt/openjdk@21/bin/java';
  fail(`找不到 Java 21：先用官方啟動器開一次 ${MC_VERSION}，啟動器會把 Java 裝好`);
}


function ensureFabric(java) {
  const file = path.join(MC, 'versions', VERSION, `${VERSION}.json`);
  if (fs.existsSync(file)) return;
  const installer = fs.readdirSync(BUNDLED).find((f) => f.startsWith('fabric-installer-') && f.endsWith('.jar'));
  if (!installer) fail(`找不到 Fabric 的安裝程式（${BUNDLED}）`);
  console.log(`裝 Fabric 載入器 ${LOADER}（給 ${MC_VERSION} 用，只多一個版本）…`);
  const r = spawnSync(java.replace(/javaw\.exe$/, 'java.exe'), ['-jar', path.join(BUNDLED, installer), 'client', '-dir', MC, '-mcversion', MC_VERSION, '-loader', LOADER, '-noprofile'], { stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(file)) fail('Fabric 載入器沒裝成（要連得上 fabricmc.net）');
}


async function ensureLibs(libs) {
  for (const lib of libs) {
    const rel = libPath(lib);
    const p = path.join(MC, 'libraries', rel);
    if (fs.existsSync(p)) continue;
    const url = lib.downloads?.artifact?.url ?? (lib.url ? `${lib.url.replace(/\/$/, '')}/${rel}` : null);
    if (!url || !/^https:\/\/(maven\.fabricmc\.net|libraries\.minecraft\.net|repo1\.maven\.org)\//.test(url)) fail(`缺少函式庫 ${rel}：先用官方啟動器開一次 ${MC_VERSION} 讓它補齊`);
    console.log(`抓函式庫 ${path.basename(rel)}…`);
    const res = await fetch(url);
    if (!res.ok) fail(`函式庫 ${rel} 抓不到（${res.status}）`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
  }
}


function wantedLibs(fabric, vanilla) {
  const seen = new Set();
  const out = [];
  for (const lib of [...fabric.libraries, ...vanilla.libraries]) {
    if (!allowed(lib.rules)) continue;
    const [g, a, , c] = lib.name.split(':');
    const key = `${g}:${a}:${c ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lib);
  }
  return out;
}


function prepareGameDir() {
  const mods = path.join(GAME_DIR, 'mods');
  fs.mkdirSync(mods, { recursive: true });
  fs.mkdirSync(path.join(GAME_DIR, 'config'), { recursive: true });
  
  const api = fs.readdirSync(BUNDLED).find((f) => f.startsWith('fabric-api-'));
  if (!api) fail(`找不到 Fabric API（${BUNDLED}）`);
  fs.copyFileSync(path.join(BUNDLED, api), path.join(mods, api));
  const built = path.join(PROJECT, 'fabric-mod-1.21.4', 'build', 'libs', 'xiaxi-hud-1.21.4-1.0.0.jar');
  const hud = fs.existsSync(built) ? built : path.join(BUNDLED, 'xiaxi-hud-1.21.4-1.0.0.jar');
  fs.copyFileSync(hud, path.join(mods, path.basename(hud)));

  
  const options = path.join(GAME_DIR, 'options.txt');
  const base = path.join(MC, 'options.txt');
  let text = fs.existsSync(options) ? fs.readFileSync(options, 'utf8') : fs.existsSync(base) ? fs.readFileSync(base, 'utf8') : '';
  const set = (key, value) => {
    const re = new RegExp(`^${key}:.*$`, 'm');
    text = re.test(text) ? text.replace(re, `${key}:${value}`) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${key}:${value}\n`;
  };
  set('pauseOnLostFocus', 'false'); 
  set('inactivityFpsLimit', '"minimized"'); 
  set('maxFps', '120');
  set('enableVsync', 'false');
  set('lang', 'zh_tw');
  set('renderDistance', '8'); 
  set('skipMultiplayerWarning', 'true');
  set('joinedFirstServer', 'true');
  set('onboardAccessibility', 'false');
  set('tutorialStep', 'none');
  set('narrator', '0');
  fs.writeFileSync(options, text);
  
  const hudConfig = path.join(GAME_DIR, 'config', 'xiaxi_hud.properties');
  const conf = fs.existsSync(hudConfig) ? fs.readFileSync(hudConfig, 'utf8') : '';
  const keep = conf.split('\n').filter((l) => l && !/^(layout|camera|follow|mirror)=/.test(l));
  fs.writeFileSync(hudConfig, `${[...keep, 'layout=stream', `camera=${SPECTATE}`, `mirror=${!SPECTATE}`, `follow=${HER}`].join('\n')}\n`);
}


function buildCommand(fabric, vanilla, libs) {
  const clientJar = path.join(MC, 'versions', fabric.inheritsFrom, `${fabric.inheritsFrom}.jar`);
  if (!fs.existsSync(clientJar)) fail(`找不到 ${clientJar}：先用官方啟動器開一次 ${MC_VERSION}`);
  const classpath = [...libs.map((lib) => path.join(MC, 'libraries', libPath(lib))), clientJar];
  const natives = path.join(GAME_DIR, 'natives');
  fs.mkdirSync(natives, { recursive: true });
  const vars = {
    natives_directory: natives, launcher_name: 'tingwan-camera', launcher_version: '1.0', classpath: classpath.join(SEP),
    classpath_separator: SEP, library_directory: path.join(MC, 'libraries'),
    auth_player_name: NAME, version_name: VERSION, game_directory: GAME_DIR,
    assets_root: path.join(MC, 'assets'), assets_index_name: vanilla.assetIndex.id,
    auth_uuid: offlineUuid(NAME), auth_access_token: '0', clientid: '', auth_xuid: '',
    user_type: 'legacy', version_type: 'release',
    resolution_width: String(WIDTH), resolution_height: String(HEIGHT), quickPlayMultiplayer: SERVER,
  };
  const fill = (s) => s.replace(/\$\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  
  const expand = (list = []) => list.flatMap((a) => (typeof a === 'string' ? [a] : allowed(a.rules) ? [].concat(a.value) : []));
  const jvm = [...expand(vanilla.arguments.jvm), ...expand(fabric.arguments?.jvm)].map(fill);
  let game = [...expand(vanilla.arguments.game), ...expand(fabric.arguments?.game)].map(fill);
  
  game = game.filter((v, i, arr) => !(v === '' || (v.startsWith('--') && arr[i + 1] === '')));
  return ['-Xmx2G', ...jvm, fabric.mainClass, ...game];
}

if (!WIN && process.platform !== 'darwin') fail('只支援 Windows 和 macOS');
if (!fs.existsSync(path.join(MC, 'versions', MC_VERSION, `${MC_VERSION}.json`))) fail(`找不到 Minecraft ${MC_VERSION}：先用官方啟動器開一次 ${MC_VERSION}`);
const java = findJava();
const dry = process.argv.includes('--dry-run'); 
if (dry && !fs.existsSync(path.join(MC, 'versions', VERSION, `${VERSION}.json`))) { console.log(`Java：${java}\nFabric 載入器還沒裝（${VERSION}）：不帶 --dry-run 跑一次會自己裝`); process.exit(0); }
ensureFabric(java);
const fabric = readJson(path.join(MC, 'versions', VERSION, `${VERSION}.json`));
const vanilla = readJson(path.join(MC, 'versions', fabric.inheritsFrom, `${fabric.inheritsFrom}.json`));
const libs = wantedLibs(fabric, vanilla);
if (dry) {
  const missing = libs.filter((lib) => !fs.existsSync(path.join(MC, 'libraries', libPath(lib))));
  const args = buildCommand(fabric, vanilla, libs);
  console.log(`Java：${java}\n函式庫 ${libs.length} 個（缺 ${missing.length} 個${missing.length ? `：${missing.slice(0, 5).map((l) => l.name).join('、')}` : ''}），主程式 ${fabric.mainClass}`);
  console.log(`遊戲參數：${args.slice(args.indexOf(fabric.mainClass) + 1).join(' ').replace(/--accessToken \S+/, '--accessToken ***')}`);
  process.exit(0);
}
await ensureLibs(libs);
prepareGameDir();
const args = buildCommand(fabric, vanilla, libs);

if (process.argv.includes('--prepare')) { console.log(`準備好了：Java ${java}，函式庫 ${libs.length} 個，遊戲資料夾 ${GAME_DIR}`); process.exit(0); }
console.log(`🎥 看汀晚玩：${NAME} 連到 ${SERVER}（視窗 ${WIDTH}×${HEIGHT}）`);
console.log(SPECTATE ? '   要開著 npm run spectate，鏡頭才會自動固定在她眼睛上；F8 切換資訊版面'
  : '   要先開著她的 Minecraft（工作台的 MC 開關）；視窗連上時她會重新連線一次（幾秒），之後畫面就是她在玩。這個視窗只能看，不能操作');
const child = spawn(java, args, { cwd: GAME_DIR, stdio: ['ignore', 'pipe', 'pipe'] });

const show = (buf) => buf.toString().split('\n').filter((l) => /ERROR|Exception|Connecting to|Disconnected|disconnect/i.test(l)).forEach((l) => console.log(l.slice(0, 300)));
child.stdout.on('data', show);
child.stderr.on('data', show);
child.on('exit', (code) => console.log(`看她玩的視窗關閉了（代碼 ${code}）`));
