



import fs from 'node:fs';
import path from 'node:path';
import { CAMERA_NAME, isBotName } from '../src/util.js';

const serverDir = path.resolve('server');
const logFile = path.join(serverDir, 'logs', 'latest.log');
const consoleFile = path.join(serverDir, 'console.in');
const botName = process.env.MC_USERNAME ?? 'TingWan';
const ATTACH_COMMANDS = new Set(['watch', 'attach', '附身', '吸附']);
const REATTACH_MS = 15_000; 

const online = new Set(); 
const watchers = new Set(); 


const send = (cmds) => fs.appendFileSync(consoleFile, cmds.map((c) => `${c}\n`).join(''));


function attach(player, refresh = false) {
  if (refresh) { send([`spectate ${botName} ${player}`]); return; }
  send([
    `gamemode spectator ${player}`,
    `effect give ${player} minecraft:night_vision infinite 0 true`, 
    `tp ${player} ${botName}`,
  ]);
  
  
  setTimeout(() => send([`spectate ${botName} ${player}`]), 2000);
  console.log(`👀 ${player} 固定在 ${botName} 的視角`);
}


function play(player) {
  watchers.delete(player);
  send([`gamemode survival ${player}`, `tp ${player} ${botName}`]);
  console.log(`🎮 ${player} 切回生存模式，跟 ${botName} 一起玩`);
}


const viewers = () => [...online].filter((n) => n === CAMERA_NAME || watchers.has(n));


function handle(line) {
  const cmd = line.match(/INFO\]: (?:\[Not Secure\] )?<(?:\[[^\]]*\] )?(\w+)> !(\S+)\s*$/);
  if (cmd && !isBotName(cmd[1])) {
    if (cmd[2] === 'play') play(cmd[1]);
    else if (ATTACH_COMMANDS.has(cmd[2])) { watchers.add(cmd[1]); attach(cmd[1]); }
    return;
  }
  const join = line.match(/INFO\]: (?:\[[^\]]*\] )?(\w+) joined the game/);
  const left = line.match(/INFO\]: (?:\[[^\]]*\] )?(\w+) left the game/);
  if (join) {
    const name = join[1];
    online.add(name);
    
    if (name === CAMERA_NAME) setTimeout(() => attach(name), 2000);
    else if (name === botName) setTimeout(() => viewers().forEach((v) => attach(v)), 3000);
  } else if (left) {
    online.delete(left[1]);
    watchers.delete(left[1]);
  }
}


let pos = 0;
if (fs.existsSync(logFile)) {
  const text = fs.readFileSync(logFile, 'utf8');
  pos = Buffer.byteLength(text);
  for (const line of text.split('\n')) {
    const join = line.match(/INFO\]: (?:\[[^\]]*\] )?(\w+) joined the game/);
    const left = line.match(/INFO\]: (?:\[[^\]]*\] )?(\w+) left the game/);
    if (join) online.add(join[1]);
    if (left) online.delete(left[1]);
  }
  if (online.has(CAMERA_NAME)) attach(CAMERA_NAME);
}

setInterval(() => {
  if (!fs.existsSync(logFile)) return;
  const size = fs.statSync(logFile).size;
  if (size < pos) pos = 0; 
  if (size === pos) return;
  const fd = fs.openSync(logFile, 'r');
  const buf = Buffer.alloc(size - pos);
  fs.readSync(fd, buf, 0, buf.length, pos);
  fs.closeSync(fd);
  pos = size;
  buf.toString('utf8').split('\n').forEach(handle);
}, 500);

setInterval(() => { if (online.has(botName)) viewers().forEach((v) => attach(v, true)); }, REATTACH_MS);

console.log(`旁觀管理已啟動：鏡頭帳號 ${CAMERA_NAME} 一進伺服器就固定在 ${botName} 的視角（用 node scripts/camera-client.js --spectate 開鏡頭視窗）。真人玩家照常自己玩；遊戲裡打 !附身 才會附身、!play 切回。Ctrl+C 結束`);
