
import { execFile, spawn as spawnChild } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './server.js';




export function launch(cmd, args, opts, cb) {
  let done = false;
  const end = (err) => { if (!done) { done = true; cb(err ?? null); } };
  const p = spawnChild(cmd, args, { ...opts, stdio: 'ignore' });
  p.once('error', end);
  p.once('exit', () => end());
}


export const starting = new Map();
export const STARTING_MS = 20_000;



const WSL_VOICE_CHECK = '$r = (wsl -l --running 2>$null | ForEach-Object { $_ -replace [string][char]0, "" }) -join " "; if ($r -match "Ubuntu-CosyVoice") { wsl -d Ubuntu-CosyVoice -- pgrep -f "voice/cosyvoice_server[.]py" 2>$null | Select-Object -First 1 }; exit 0'; 

const MC_SERVER_STOP = `Add-Content -Path '${path.join(ROOT, 'server', 'console.in')}' -Value 'stop' -Encoding ascii; for ($i = 0; $i -lt 15; $i++) { if (-not (Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*paper.jar*' })) { break }; Start-Sleep 1 }; exit 0`;
const WSL_VOICE_KILL = 'wsl -d Ubuntu-CosyVoice -u root -- pkill -f "voice/cosyvoice_server[.]py"; exit 0';


const AU_STOP = "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'python.exe' -and $_.CommandLine -like '*play_wanwan.py*') -or ($_.Name -eq 'Among Us.exe' -and $_.ExecutablePath -like '*\\wanwan\\amongus\\game\\*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; exit 0";


const SNOWLUMA_CHECK = "docker inspect -f '{{.State.Running}}' snowluma 2>$null; exit 0";
const SNOWLUMA_STOP = `Set-Location -LiteralPath '${path.join(ROOT, 'qq')}'; docker compose down 2>&1 | Out-Null; exit $LASTEXITCODE`;



export const SERVICES = {
  her: { name: '汀晚（她自己的程式）', match: 'src/her.js', bat: '啟動汀晚.bat', stopNote: '她會收不到訊息、也不會自己醒，直到再開起來。' },
  discord: { name: 'Discord 程序', match: 'src/discord.js', bat: '啟動Discord.bat', stopNote: 'Discord 的私訊、群組和語音頻道都會斷。' },
  qq: { name: 'QQ 橋接', match: 'src/qq.js', bat: '啟動QQ橋接.bat', stopNote: 'QQ 的私訊和群都會斷。' },
  
  snowluma: { name: 'SnowLuma（QQ 登入，在 Docker 裡）', exe: 'docker', match: 'snowluma', bat: '啟動SnowLuma.bat', stopCmd: SNOWLUMA_STOP, stopNote: 'QQ 會斷線，QQ 橋接會一直重連等它開回來；登入狀態會留著，再開不用重新掃碼。' },
  qqbot: { name: 'QQ 官方機器人', match: 'src/qqbot.js', bat: '啟動QQ官方機器人.bat', stopNote: '官方機器人那邊的私訊和群都會斷。' },
  
  mc: { name: '她的 Minecraft（伺服器和她的身體）', match: 'src/mc.js', bat: '啟動MC.bat', also: { exe: 'java.exe', match: 'paper.jar' }, alsoNote: '她的身體沒開，但 Minecraft 伺服器還開著；按「停掉」會讓它存檔後關掉', stopAlso: MC_SERVER_STOP,
    stopNote: '她會離開遊戲，看她玩的本機鏡像視窗也會一起關。Minecraft 伺服器會存檔後關掉，你如果正在裡面玩會被踢出來。' },
  
  au: { name: '她的 Among Us（遊戲、神經網路和她的身體）', match: 'src/au.js', bat: '啟動AmongUs.bat', also: { exe: 'python.exe', match: 'play_wanwan.py' }, alsoNote: '她的身體沒開，但走路的神經網路還開著；按「停掉」會把它和她那份遊戲一起關', stopAlso: AU_STOP,
    stopNote: '她會離開遊戲：她那份 Among Us 和走路的神經網路一起關（你自己那份遊戲不會被關）。' },
  
  
  voice: { name: '她的聲音', exe: 'python.exe', match: 'voice/server.py', bat: '啟動語音.bat', also: { exe: 'wsl', match: 'cosyvoice_server.py' }, alsoNote: '語音視窗關了，但 WSL 裡合成聲音的那一半還在跑，模型還佔著顯示卡記憶體；按「停掉」會一起關', stopAlso: WSL_VOICE_KILL,
    stopNote: '她用聲音說的話會改成傳文字。WSL 裡合成聲音的那一半會一起關，放出顯示卡記憶體；如果有人正在用語音，會被打斷。' },
  reranker: { name: '回憶用的重排模型', exe: 'llama-server.exe', match: 'bge-reranker', launch: ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'win', 'start-reranker.ps1')], stopNote: '自動回憶會翻不到舊記憶，記憶分數也算不了。' },
  
  memview: { name: '記憶庫網頁', match: 'memory-view.js', launch: [process.execPath, path.join(ROOT, 'scripts', 'memory-view.js'), '--serve', '--no-open'], stopNote: '記憶庫打不開；你如果是用手機從外網看，工作台也會跟著連不上（它是經過記憶庫轉的），要回電腦上才開得回來。' },
  dsh: { name: 'DSH（小弟）', exe: 'DeepSeek Harness.exe', launch: [process.env.DSH_EXE || 'D:\\Dsh\\DeepSeek Harness.exe'], noStop: '要在電腦右下角它的圖示按右鍵「退出」才算關（強制關可能弄壞對話紀錄）' },
};

const ps = (script) => new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ${script}`], { windowsHide: true, timeout: 20_000, maxBuffer: 8_000_000 }, (err, out) => (err ? reject(err) : resolve(out))));

let cache = { at: 0, list: [] };

export async function listProcs({ run = ps, now = Date.now(), fresh = false } = {}) {
  if (process.platform !== 'win32' && run === ps) return [];
  if (!fresh && now - cache.at < 5000) return cache.list;
  const out = await run(`Get-CimInstance Win32_Process -Filter "Name='node.exe' or Name='DeepSeek Harness.exe' or Name='python.exe' or Name='llama-server.exe' or Name='java.exe' or Name='com.docker.backend.exe'" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`);
  let rows = [];
  try { rows = [].concat(JSON.parse(out || '[]')); } catch { /* 公開版省略內部註記 */ }
  const list = rows.map((r) => ({ pid: Number(r.ProcessId), exe: String(r.Name ?? ''), cmd: String(r.CommandLine ?? '').replace(/\\/g, '/') }));
  
  let wsl = '';
  try { wsl = String(await run(WSL_VOICE_CHECK) ?? '').trim(); } catch { /* 公開版省略內部註記 */ }
  if (/^\d+/.test(wsl)) list.push({ pid: Number(wsl.split(/\s+/)[0]), exe: 'wsl', cmd: 'voice/cosyvoice_server.py' });
  
  if (list.some((p) => p.exe.toLowerCase() === 'com.docker.backend.exe')) {
    let st = '';
    try { st = String(await run(SNOWLUMA_CHECK) ?? '').trim(); } catch { /* 公開版省略內部註記 */ }
    if (st === 'true') list.push({ pid: 0, exe: 'docker', cmd: 'snowluma' });
  }
  cache = { at: now, list };
  return cache.list;
}


let gpuCache = { at: 0, value: null };
export async function gpuMemory({ run = ps, now = Date.now() } = {}) {
  if (process.platform !== 'win32' && run === ps) return null;
  if (now - gpuCache.at < 10_000) return gpuCache.value;
  let value = null;
  try { const m = /(\d+)\s*,\s*(\d+)/.exec(String(await run('nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits'))); if (m) value = { used: Number(m[1]), total: Number(m[2]) }; } catch { /* 公開版省略內部註記 */ }
  gpuCache = { at: now, value };
  return value;
}


export const procsOf = (list, { exe = 'node.exe', match = '' }) => list.filter((p) => p.exe.toLowerCase() === exe.toLowerCase() && (!match || p.cmd.includes(match)));




export function serviceItem(id, list, now = Date.now()) {
  const s = SERVICES[id], main = procsOf(list, s).length > 0, half = Boolean(s.also) && procsOf(list, s.also).length > 0, alive = main || half;
  if (!alive && now - (starting.get(id) ?? 0) < STARTING_MS) return { name: s.name, on: true, switch: true, note: '正在開，要幾秒才會出現…' };
  return { name: s.name, on: alive, switch: true, ...(!main && half ? { note: s.alsoNote } : {}), ...(alive ? (s.noStop ? { note: s.noStop } : { button: { label: '停掉', action: `stop-${id}`, tone: 'danger' } }) : { button: { label: '開起來', action: `start-${id}` } }) };
}


export async function startService(id, { run = ps, spawn = launch } = {}) {
  const s = SERVICES[id];
  if (!s) return { ok: false, note: '沒有這個程式。' };
  if (procsOf(await listProcs({ run, fresh: true }), s).length) return { ok: true, note: `${s.name}已經在跑了，沒有再開一個。` };
  
  await new Promise((resolve, reject) => spawn('cmd.exe', ['/c', 'start', '', ...(s.launch ?? [path.join(ROOT, s.bat)])], { cwd: ROOT, windowsHide: false }, (err) => (err ? reject(err) : resolve())));
  cache.at = 0;
  starting.set(id, Date.now());
  return { ok: true, note: `開了${s.name}（要幾秒才會跑起來）。` };
}


export async function stopService(id, { run = ps } = {}) {
  const s = SERVICES[id];
  if (!s) return { ok: false, note: '沒有這個程式。' };
  if (s.noStop) return { ok: false, note: `${s.name}不能在這裡關：${s.noStop}。` };
  const list = await listProcs({ run, fresh: true });
  if (s.stopCmd) { 
    if (!procsOf(list, s).length) return { ok: true, note: `${s.name}本來就沒在跑。` };
    await run(s.stopCmd);
    starting.delete(id);
    cache.at = 0;
    return { ok: true, note: `${s.name}停了。` };
  }
  const pids = procsOf(list, s).map((p) => p.pid).filter(Number.isInteger);
  const other = s.also ? procsOf(list, s.also).length > 0 : false; 
  if (!pids.length && !other) return { ok: true, note: `${s.name}本來就沒在跑。` };
  if (pids.length) await run(`Stop-Process -Id ${pids.join(',')} -Force`);
  if (other) await run(s.stopAlso);
  if (pids.length) starting.delete(id); 
  cache.at = 0;
  gpuCache.at = 0;
  return { ok: true, note: `${s.name}停了${other ? (id === 'voice' ? '，WSL 裡的那一半也關了（顯示卡記憶體要幾秒才會放出來）' : '，另一半也關了') : ''}。它的視窗如果還留著，可以直接關掉。` };
}


const again = new Map(); 
export function restartService(id, { run = ps, spawn = launch, waitMs = 12_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const work = async () => {
    const off = await stopService(id, { run });
    if (!off.ok) return off;
    for (const end = Date.now() + waitMs; procsOf(await listProcs({ run, fresh: true }), SERVICES[id]).length; await sleep(400)) if (Date.now() > end) return { ok: false, note: `${SERVICES[id].name}還沒停乾淨，等一下再開。` };
    const on = await startService(id, { run, spawn });
    return on.ok ? { ok: true, note: `${SERVICES[id].name}重開了（要幾秒才會跑起來）。` } : on;
  };
  if (!again.has(id)) again.set(id, work().finally(() => again.delete(id)));
  return again.get(id);
}



export async function stopAll({ spawn = launch } = {}) {
  await new Promise((resolve, reject) => spawn('cmd.exe', ['/c', 'start', '', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, '停止汀晚.ps1')], { cwd: ROOT, windowsHide: false, env: { ...process.env, XIAXI_STOP_ALL: '1' } }, (err) => (err ? reject(err) : resolve())));
  return { ok: true, note: '正在全部停止，幾秒後工作台也會關掉。DSH 只會縮到右下角，要完全關請在它的圖示上按右鍵「退出」。' };
}
