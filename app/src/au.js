





import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';
import { createHudTrend, createValues } from './au/values.js';
import { HEADS as LEARNED_HEADS, abilityText, afterKillText, habitText, killWaitText, learnedFeatures, learnedText, learnedValues, loadLearned, meetingText, reportText, roomsText, suspectText, taskText, toolText, suspectNowText, SCREEN, ventStayText, walkAwayText } from './au/learned.js';
import { ROOMS, roomKey, roomZh, taskZh, zh } from './au/names.js';
import { outcomes as resultStore } from './au/outcomes.js';
import { randomUUID } from 'node:crypto';
import { discussion, chatLine, speaker } from './au/discussion.js';

export const AU_PORT = Number(process.env.AU_BODY_PORT) || 3018;
export const AU_URL_FILE = path.join(BRIDGE_DIR, 'au-url'); 
export const AU_VALUES_FILE = path.join(BRIDGE_DIR, 'au-values.jsonl'); 
export const MOD_PORT = Number(process.env.WANWAN_AU_PORT) || 6970;
export const AU = { eventsMax: 40, pollMs: 1000, urgentGapMs: 20_000, togetherMs: 60_000, nearBody: 3, witnessDist: 5, waitMs: { go: 100_000, task: 150_000, flee: 90_000, report: 60_000, meeting: 90_000, vent: 30_000, sabotage: 15_000, fake_task: 100_000, fix: 150_000, ability: 60_000 }, trailMs: 60_000, lastWithSec: 8, lastWithDist: 4, followNear: 4, followSec: 30, followMoved: 12, followGapMs: 120_000, chatGapMs: 2500, meetingLookMs: 15_000, idleTellMs: 30_000, ventTellMs: 10_000, bodyTellMs: 10_000, bodyAgainMs: 60_000, valuesEveryMs: 5000, valuesKeep: 3000, spawnSec: 10, minRoundSec: 20, practiceMs: 5000, voteWaitMs: 30_000, voteLastSec: 20, voteGapMs: 15_000, sightGapMs: 15_000, sightTellMs: 10_000, arriveLookMs: 500 };











export const LIVE = { sight: true, decide: true, killFacts: true, talk: true, afterKill: true, ventFacts: true, bodyFacts: true, exposure: true };

export const TALK_HOW = '（你寫的話會打在遊戲聊天室，遊戲裡的人都看得到：一行一則，一則最多 100 字，兩則之間隔 3 秒；不想說就寫（不說話）。投票寫一行「做：au vote 名字」（skip 是跳過），只在嘴上說投了不算。聊天室裡的話是別人自己說的，不一定是真的。別人說的話會幾秒一批給你看）';
const STATUS = { done: '做完了', failed: '做不到', interrupted: '被打斷', partial: '做了一步、要等', lost: '跟丟了', skipped: '跳過一個' };
const FINAL = ['done', 'failed', 'interrupted', 'partial'];

const log = (msg) => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
const str = { type: 'string' }, num = { type: 'number' };


export const SKILLS = [
  { name: 'go', description: '走到一個房間，到了才回來。room 給房間名（看現況裡列的）。', input_schema: { type: 'object', properties: { room: str }, required: ['room'] } },
  { name: 'task', description: '去做一個任務，做完（或做不了）才回來。task 給任務編號或名字（中文英文都可以）；不給就做最近的那個。只做這一個，路過別的任務不會順手做。', input_schema: { type: 'object', properties: { task: num } } },
  { name: 'tasks', description: '一個接一個做任務，做到沒有為止；馬上回來，做完或做不了會告訴你。不碰破壞。', input_schema: { type: 'object', properties: {} } },
  { name: 'fix', description: '去修正在進行的破壞（電燈、通訊、氧氣、反應爐…），修好（或修不了）才回來。船員和內鬼都能修。', input_schema: { type: 'object', properties: {} } },
  { name: 'follow', description: '跟著一個人，走到他旁邊停下；看不到他就去最後看到他的地方。player 給名字，keep 是保持的距離（預設 1.5）。會一直跟到你 stop 或下別的目標。', input_schema: { type: 'object', properties: { player: str, keep: num }, required: ['player'] } },
  { name: 'group', description: '往人多的地方去：看得到人時跟著身邊人最多的那個人；看不到人時去最近看到活人的地方（看過屍體的人不算）。會一直跟到你 stop 或下別的目標。', input_schema: { type: 'object', properties: {} } },
  { name: 'flee', description: '離一個人遠一點，甩開了（看不到他、離得夠遠）才回來。player 給名字。', input_schema: { type: 'object', properties: { player: str }, required: ['player'] } },
  { name: 'stay', description: '站在原地。', input_schema: { type: 'object', properties: {} } },
  { name: 'idle', description: '站著，偶爾動一下。', input_schema: { type: 'object', properties: {} } },
  { name: 'wander', description: '隨便走走：挑一個房間走過去、停一下、再挑。會一直逛到你 stop 或下別的目標。', input_schema: { type: 'object', properties: {} } },
  { name: 'report', description: '報屍體：走到看過的屍體旁按報告，報了就開會。player 給死者的名字；不給就報最近的那具。', input_schema: { type: 'object', properties: { player: str } } },
  { name: 'meeting', description: '走去按緊急按鈕叫大家開會（每局次數有限、有冷卻、有緊急破壞時不能按）。', input_schema: { type: 'object', properties: {} } },
  { name: 'chat', description: '在遊戲聊天室說一句（只有開會時、或死了之後能用）。text 給要說的話；一句有字數上限，兩句之間要隔 3 秒。', input_schema: { type: 'object', properties: { text: str }, required: ['text'] } },
  { name: 'vote', description: '開會的投票時間投一個人。player 給名字，skip 是跳過；討論時間還不能投，一次會議只能投一次，沒投算棄票。', input_schema: { type: 'object', properties: { player: str }, required: ['player'] } },
  { name: 'kill', description: '（內鬼）殺一個人：跟著他，他在殺人範圍裡、冷卻好了就下手。player 給名字；when 給 alone 就再等到旁邊沒別人看得到才下手（不給就是範圍和冷卻到了就殺）；then 給 vent 就殺完鑽最近的通風口、給房間名就殺完走去那裡（沒指定下一步、也沒有其他交代時，確認殺成後會短暫走離現場）。會一直跟到殺成、你 stop 或下別的目標。', input_schema: { type: 'object', properties: { player: str, when: str, then: str }, required: ['player'] } },
  { name: 'vent', description: '（內鬼、工程師）鑽通風口：不在裡面就走去最近的通風口鑽進去；在裡面時 to 給房間名移到連著的那個通風口，to 給 out（或 out 給 true）出來。進去、移過去、出來都會告訴你連到哪。', input_schema: { type: 'object', properties: { to: str } } },
  { name: 'sabotage', description: '（內鬼）破壞：what 給 lights（電燈）、comms（通訊）、oxygen（氧氣）、reactor（反應爐）…看現況裡這張地圖能破壞的；doors 是關門，要再給 room。有冷卻，同時只能有一個破壞。', input_schema: { type: 'object', properties: { what: str, room: str }, required: ['what'] } },
  { name: 'fake_task', description: '（內鬼）假裝做任務：走到假任務旁站著，站滿真的做要的秒數。task 給任務編號或名字；不給就假裝最近的。有動畫的任務（掃描、射隕石…）假裝不會有動畫。', input_schema: { type: 'object', properties: { task: num } } },
  { name: 'ability', description: '用你這個職業的能力（現況裡會寫你的職業、遊戲對它的說明、能力現在能不能用）。科學家是看生命徵象；變形者 player 給名字變成他、不給是變回自己；幻影是隱形或現身；追蹤者 player 給名字，身體走到他旁邊開始追蹤。工程師的能力是鑽通風口，用 vent。有的職業能力是被動的、有的身體還不會，用了會告訴你。', input_schema: { type: 'object', properties: { player: str } } },
  { name: 'practice', description: '（只有自由練習）換職業來練：role 給 Crewmate、Impostor、Engineer、Scientist、Shapeshifter、Noisemaker、Phantom、Tracker…。換了之後現況會寫這個職業的說明和能力。', input_schema: { type: 'object', properties: { role: str }, required: ['role'] } },
  { name: 'plan', description: '本局預留一次 go（加 room）、body 報屍體 report、sabotage 修破壞 fix 或 cancel。trigger 是 body（有屍體）、sabotage（有破壞）、idle（閒置）。action 是 go（另給 room）、fix（限 sabotage）、report（限 body）或 cancel（取消該條）。換局清空。', input_schema: { type: 'object', properties: { trigger: { type: 'string', enum: ['body', 'sabotage', 'idle'] }, action: { type: 'string', enum: ['go', 'fix', 'report', 'cancel'] }, room: str }, required: ['trigger', 'action'] } },
  { name: 'suspect', description: '自己調對某個人的懷疑值（不是遊戲裡的動作，只是記在你的數值裡）。player 給名字，delta 給加減多少（例如 20、-30），why 可以寫原因。', input_schema: { type: 'object', properties: { player: str, delta: num, why: str }, required: ['player', 'delta'] } },
];



export function connectMod({ port = MOD_PORT, token = process.env.WANWAN_AU_TOKEN ?? '', onEvent = () => {}, connect = net.connect, retryMs = 3000 } = {}) {
  let sock = null, up = false, closed = false, nextId = 1, buf = '';
  const waiting = new Map();
  let onDisconnect;
  
  function disconnected() {
    const wasConnected = up;
    up = false;
    if (wasConnected) onDisconnect?.();
    for (const done of waiting.values()) done(null);
    waiting.clear();
  }
  const open = () => {
    if (closed) return;
    sock = connect(port, '127.0.0.1');
    sock.setEncoding?.('utf8');
    sock.on('connect', () => { up = true; buf = ''; });
    sock.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        let msg = null;
        try { msg = JSON.parse(buf.slice(0, i)); } catch { /* 公開版省略內部註記 */ }
        buf = buf.slice(i + 1);
        if (!msg) continue;
        if (msg.event) queueMicrotask(() => onEvent(msg)); 
        else { waiting.get(msg.id)?.(msg); waiting.delete(msg.id); }
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => { disconnected(); if (!closed) setTimeout(open, retryMs).unref?.(); });
  };
  open();
  const ask = (req, timeoutMs = 5000, onLate) => new Promise((resolve, reject) => {
    if (!up) return reject(new Error('遊戲裡的模組沒連上'));
    const id = nextId++;
    let sent = false;
    const timer = setTimeout(() => {
      
      if (onLate && sent) waiting.set(id, msg => { if (msg) queueMicrotask(() => onLate(msg)); });
      else waiting.delete(id);
      reject(Object.assign(new Error('模組沒回應'), { unsure: sent }));
    }, timeoutMs);
    waiting.set(id, (msg) => {
      clearTimeout(timer);
      if (msg) resolve(msg);
      else reject(Object.assign(new Error('模組斷線了'), { unsure: sent }));
    });
    const connection = sock;
    queueMicrotask(() => {
      if (!up || closed || connection !== sock) { waiting.get(id)?.(null); waiting.delete(id); return; }
      try { sent = true; connection.write(`${JSON.stringify({ id, ...(token ? { token } : {}), ...req })}\n`); }
      catch (err) { clearTimeout(timer); waiting.delete(id); reject(err); }
    });
  });
  return { ask, connected: () => up, onDisconnect: fn => { onDisconnect = fn; },
    close: () => { closed = true; disconnected(); sock?.destroy?.(); } };
}


const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);


export function snapOf(s, sinceDeathSec, sinceKillSec) {
  const team = new Set(s.impostor?.teammates ?? []);
  
  const imp = { impostor: s.me?.impostor === true, ...(s.me?.impostor ? { cooldownReady: (s.impostor?.killCooldown ?? 1) <= 0, sinceKillSec } : {}) };
  if (s.meetingInfo) {
    const others = (s.meetingInfo.players ?? []).filter((p) => !p.me && !p.dead && !team.has(p.name)).map((p) => p.name);
    return { nearby: others, lightsOff: false, sinceDeathSec, ...imp, meeting: true, witnesses: Object.fromEntries(others.map((n) => [n, others.length - 1])) };
  }
  
  const seen = (s.players ?? []).filter((p) => p.visible && !p.dead && !team.has(p.name));
  const located = seen.every(p => Number.isFinite(p.pos?.[0]) && Number.isFinite(p.pos?.[1]));
  return {
    nearby: seen.map((p) => p.name),
    lightsOff: (s.tasks ?? []).some((t) => t.emergency && !t.done && t.type === 'FixLights'),
    sinceDeathSec,
    ...imp,
    
    witnesses: !located ? {} : Object.fromEntries(seen.map((p) => [p.name, seen.filter((q) => q !== p && dist(p.pos, q.pos) < AU.witnessDist).length])),
  };
}


export function meetingLines(m) {
  if (!m) return [];
  const why = m.body ? `${m.caller} 報了 ${m.body} 的屍體` : `${m.caller} 按了緊急按鈕`;
  const phase = {
    discussion: `現在是討論時間，還剩 ${m.left} 秒，之後才能投票（投票時間${m.voting > 0 ? ` ${m.voting} 秒` : '不限'}）。`,
    voting: `現在是投票時間，${m.left >= 0 ? `還剩 ${m.left} 秒` : '不限時'}；${m.iVoted ? '你已經投了' : '你還沒投（沒投算棄票）'}。`,
    results: '投票結束了，正在公布結果。',
  }[m.phase] ?? '會議剛開始。';
  const name = (p, voted = false) => `${p.name}${p.me || voted ? `（${[p.me ? '你' : '', voted ? '已投' : ''].filter(Boolean).join('，')}）` : ''}`;
  const alive = (m.players ?? []).filter((p) => !p.dead), dead = (m.players ?? []).filter((p) => p.dead);
  const chat = (m.chat ?? []).slice(-12);
  return [
    `正在開會：${why}。${phase}`,
    `還活著的：${alive.map((p) => name(p, p.voted)).join('、') || '沒有'}${dead.length ? `；死了的：${dead.map((p) => name(p)).join('、')}` : ''}。`,
    chat.length ? `聊天室（最近 ${chat.length} 句）：\n${chat.map((c) => `- ${speaker(c.who)}${c.dead ? '（死了）' : ''}：${chatLine(c.text)}`).join('\n')}` : '聊天室還沒有人說話。',
    `遊戲聊天一句最多 ${m.chatLimit ?? 100} 字，兩句之間要隔 3 秒。`,
  ];
}


export function votesText(v) {
  if (!v) return '';
  const out = v.exiled ? `${v.exiled} 被投出去` : v.tie ? '平手，沒人被投出去' : '沒人被投出去';
  const counts = Object.entries(v.counts ?? {}).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c} 票`);
  if (v.skipped) counts.push(`跳過 ${v.skipped} 票`);
  if (v.missed) counts.push(`沒投 ${v.missed} 人`);
  const who = v.anonymous ? '（匿名投票，看不到誰投誰）' : (v.votes ?? []).length ? `誰投誰：${v.votes.map((x) => `${x.voter}→${x.target === 'skip' ? '跳過' : x.target}`).join('、')}` : '';
  return `投票結果：${out}。票數：${counts.join('、') || '沒有人投'}。${who}`;
}


export function exileText(e) {
  if (!e) return '';
  if (!e.exiled) return e.tie ? '這次平手，沒人被趕出去。' : '這次沒人被趕出去。';
  const role = e.confirm ? (e.impostor ? '，他是內鬼' : '，他不是內鬼') : '（房間沒設定公布身分，不知道他是不是內鬼）';
  return `${e.exiled} 被趕出去了${role}${e.remaining != null ? `，還剩 ${e.remaining} 個內鬼` : ''}。`;
}


export function factsText(s, valuesText = '') {
  const me = s.me ?? {};
  const where = (room, pos) => `${roomZh(room) || '房間外面'}${pos ? ` (${pos[0]}, ${pos[1]})` : ''}`;
  const todo = (s.tasks ?? []).filter((t) => !t.done && !t.emergency);
  const doneCount = (s.tasks ?? []).filter((t) => t.done && !t.emergency).length;
  const taskLine = (t) => `${t.id} ${taskZh(t.type)}（${roomZh(t.room)}${t.steps ? `，第 ${t.step + 1}／${t.steps} 步` : ''}${t.wait ? `，在等，還要 ${t.wait} 秒才能接著做` : ''}）`;
  const sabotage = (s.tasks ?? []).filter((t) => t.emergency && !t.done);
  const players = s.players ?? [];
  
  const seen = players.filter((p) => p.visible), before = players.filter((p) => !p.visible && p.pos && !p.bodySeen), never = players.filter((p) => !p.visible && !p.pos && !p.bodySeen);
  const dead = players.filter((p) => !p.visible && p.bodySeen);
  const team = new Set(s.impostor?.teammates ?? []);
  const who = (p) => `${p.name}${p.color ? p.color.replace(/^（|^\(/, '（').replace(/\)$/, '）') : ''}${team.has(p.name) ? '［內鬼隊友］' : ''}`;
  const imp = s.impostor;
  return [
    `地圖 ${s.map}${s.freeplay ? '（自由練習）' : ''}。你是${me.impostor ? '內鬼' : '船員'}（${me.role}），${me.dead ? '已經死了' : '活著'}，在${where(me.room, me.pos)}。`,
    ...(s.meetingInfo ? meetingLines(s.meetingInfo) : [s.meeting ? '正在開會。' : '']),
    !s.meeting && s.lastMeeting ? `上一次開會：${[votesText(s.lastMeeting.votes), exileText(s.lastMeeting)].filter(Boolean).join('')}` : '',
    s.minigame ? '正在做任務的小遊戲。' : '',
    me.impostor ? `清單上的假任務（${todo.length} 個，做不了，只能假裝）：${todo.map(taskLine).join('；') || '沒有'}` : `任務做完 ${doneCount}／${doneCount + todo.length}。還沒做的：${todo.map(taskLine).join('；') || '沒有'}`,
    imp && !s.meeting ? `殺人：${imp.killCooldown > 0 ? `冷卻還要 ${imp.killCooldown} 秒` : '冷卻好了'}。${imp.teammates?.length ? `內鬼隊友：${imp.teammates.join('、')}。` : '沒有別的內鬼隊友。'}破壞：${imp.sabotageActive ? '正在進行' : imp.sabotageCooldown > 0 ? `冷卻還要 ${imp.sabotageCooldown} 秒` : '可以'}（這張地圖能破壞：${imp.canSabotage}）。` : '',
    ventLine(s),
    imp?.inVent ? `你在 ${zh(imp.ventRoom)} 的通風口裡，連到：${String(imp.ventLinks ?? '').split('、').map(zh).join('、')}（vent 的 to 給房間名移過去，out 出來）。` : '',
    s.role?.ability ? `你的職業是${s.role.nice}。遊戲對它的說明：${String(s.role.blurb ?? '').replace(/\s+/g, ' ').trim()}　${zh(s.role.ability)}。` : '',
    sabotage.length ? `正在發生的破壞：${sabotage.map((t) => `${t.id} ${taskZh(t.type)}（${roomZh(t.room)}）`).join('；')}（要修用 fix）` : '',
    seenLine(s),
    s.meeting ? '' : aloneLine(seen, team),
    s.meeting ? '' : crowdLine(players),
    !s.meeting && before.length ? `現在看不到、之前看過的：${before.map((p) => `${who(p)} ${p.ago} 秒前在${where(p.room)}`).join('；')}` : '',
    !s.meeting && never.length ? `這一局還沒看過的：${never.map(who).join('、')}` : '',
    !s.meeting && dead.length ? `看過屍體的（死了）：${dead.map(who).join('、')}` : '',
    camLine(s),
    !s.meeting && !me.dead && me.emergencies != null ? `緊急按鈕：這一局你還能按 ${me.emergencies} 次${me.emergencyCooldown > 0 ? `（還要冷卻 ${me.emergencyCooldown} 秒）` : ''}。` : '',
    (s.bodies ?? []).length ? `看得到的屍體：${s.bodies.map((b) => `${b.name || '不知道是誰'}，在${where(b.room)}，離你 ${b.dist}`).join('；')}` : '',
    s.meeting ? '' : s.goal ? `現在的目標：${s.goal.goal}——${zh(s.goal.note)}` : '現在沒有目標，站著。',
    s.last ? `上一個目標：${s.last.goal} ${STATUS[s.last.status] ?? s.last.status}——${zh(s.last.note)}` : '',
    valuesText,
    s.nn ? '' : '走路的神經網路沒連上：現在只能 stay、idle，其他要走路的都做不了。',
    `這張地圖的房間：${(s.rooms ?? []).map(roomZh).join('、')}`,
  ].filter(Boolean).join('\n');
}


export function ventLine(s, how = true) {
  const imp = s?.impostor;
  if (!imp || imp.inVent || !imp.nearestVent || s.meeting) return '';
  return `最近的通風口在${zh(imp.nearestVent)}，直線離你 ${imp.nearestVentDist}，連到：${String(imp.nearestVentLinks ?? '').split('、').map(zh).join('、')}${how ? '（vent 不給 to 就走過去鑽進去）' : ''}。`;
}



export const VENT_CD = '待在通風口裡殺人冷卻不會減少，出來才會接著倒數';



export function ventCdLine(s, since = null) {
  const imp = s?.impostor;
  if (!imp?.inVent || s.meeting) return '';
  if (since && imp.killCooldown > 0 && since.cd === imp.killCooldown && since.sec >= 3) return `${VENT_CD}：你 ${since.sec} 秒前鑽進來時冷卻還要 ${since.cd} 秒，現在還是 ${imp.killCooldown} 秒。`;
  return `${VENT_CD}（現在${imp.killCooldown > 0 ? `還要 ${imp.killCooldown} 秒` : '冷卻好了'}）。`;
}


export function bodyNearOf(s) {
  if (!s || s.meeting || s.impostor?.inVent) return null;
  return (s.bodies ?? []).filter((b) => Number(b.dist) <= AU.nearBody).sort((a, b) => a.dist - b.dist)[0] ?? null;
}




export function impToolsLine(s) {
  const imp = s?.impostor;
  if (!s?.me?.impostor || s.me.dead || !imp || s.meeting) return '';
  const sab = imp.sabotageActive ? '破壞正在進行' : imp.sabotageCooldown > 0 ? `破壞冷卻還要 ${imp.sabotageCooldown} 秒` : imp.canSabotage ? `破壞現在可以用（這張地圖能破壞：${imp.canSabotage}）` : '';
  return `${sab}${s.role?.ability ? `；你的職業能力（${s.role.nice}）：${zh(s.role.ability)}` : ''}。`;
}



export function camLine(s) {
  const c = s?.cams;
  if (!c?.inView || s.meeting) return '';
  return `看得到的監視器 ${c.inView} 個：${c.inUse ? '紅燈在閃（有人正在看監視器）' : '紅燈沒在閃（現在沒人在看監視器）'}`;
}


export function seenLine(s) {
  if (!s || s.meeting) return '';
  const team = new Set(s.impostor?.teammates ?? []);
  const who = (p) => `${p.name}${p.color ? p.color.replace(/^（|^\(/, '（').replace(/\)$/, '）') : ''}${team.has(p.name) ? '［內鬼隊友］' : ''}`;
  const seen = (s.players ?? []).filter((p) => p.visible);
  return `看得到的人：${seen.map((p) => `${who(p)}在${roomZh(p.room) || '房間外面'}，離你 ${p.dist}`).join('；') || '沒有'}`;
}


function aloneLine(seen, team) {
  const others = seen.filter((p) => !team.has(p.name) && p.pos);
  const alone = others.filter((p) => !seen.some((o) => o !== p && o.pos && dist(o.pos, p.pos) <= AU.witnessDist));
  return alone.length ? `落單的（旁邊沒有別人）：${alone.map((p) => `${p.name}在${roomZh(p.room) || '走廊'}`).join('；')}` : '';
}


function crowdLine(players) {
  const by = new Map();
  for (const p of players) if (p.room && (p.visible || (p.ago != null && p.ago <= 60))) by.set(p.room, [...(by.get(p.room) ?? []), p.name]);
  const crowds = [...by].filter(([, ns]) => ns.length >= 2).sort((a, b) => b[1].length - a[1].length);
  return crowds.length ? `人多的地方（一分鐘內看到的）：${crowds.map(([r, ns]) => `${roomZh(r)} ${ns.length} 人（${ns.join('、')}）`).join('；')}` : '';
}




export function createAuBody({ mod, outcomes = null, values, learned = loadLearned(), tell = async () => {}, now = () => Date.now(), later = (fn, ms) => setTimeout(fn, ms).unref?.(), valuesFile = '', sight = false, decide = false, killFacts = false, talk = false, afterKill = false, ventFacts = false, bodyFacts = false, exposure = false } = {}) {
  values ??= createValues({ now });
  const hudTrend = createHudTrend();
  const out = new Set(), revived = new Set(), deaths = new Set();
  let meeting = false, dispersedAt = null;
  const state = { last: null, inGame: false, events: [], waiting: null, bodies: new Set(), together: new Map(), deathAt: 0, urgentAt: 0, chat: [], chatAt: 0, trail: new Map(), myTrail: [], near: new Map(), followTold: new Map(), lastKillAt: 0, gameAt: 0, valuesAt: 0, sight: new Map(), afterKill: null, myKills: new Set(), killTarget: '', onSince: {}, meetingEndAt: 0, roundSeen: new Set(), walkAt: 0, role: null, practiceAt: 0, sightToldAt: 0, goalAt: 0, walked: 0, lastPos: null, goalTarget: '', killGoalOn: false, lastKill: null, impostorAt: 0, accusedSeen: new Set(), chatSeen: 0, kills: [], bodyRooms: new Map(), meetingCall: null, ventIn: null };
  let pollNo = 0, applied = 0, failures = 0;
  const ended = { ok: false, text: '這一局已經結束了。' };
  
  function stale(round, mtg) {
    if (state.final || round !== state.round) return ended;
    return { ok: false, text: mtg !== state.mtg ? '會議已經切換，先前的要求已失效。' : '局面已經改變，先前的要求已失效。' };
  }
  
  const scope = () => state.last?.round ? { round: state.round, mtg: state.mtg || '' } : {};
  let issued = 0, accepted = 0;
  const maybeKill = new Map(), pending = new Set();
  let lost = null, deferred = null, killNotice = '', confirmedGoal = '', completedKill = '', ignoreOldGoals = false;

  
  function reportKill(result = '') {
    const text = [killNotice, result].filter(Boolean).join('。');
    killNotice = '';
    if (text) news(text);
  }

  
  function playerName(who) {
    const players = state.last?.players ?? [];
    const named = players.find(p => p.name?.toLowerCase() === who.toLowerCase());
    if (named) return named.name;
    const id = /^\+?\d+$/.test(who) ? Number(who) : NaN;
    return (id <= 255 && players.find(p => p.id === id)?.name) || who;
  }

  
  function supersede(id, { keepUnknown = false, followUp = false } = {}) {
    
    if (killNotice && state.killGoalOn) ignoreOldGoals = true;
    if (!followUp) reportKill();
    accepted = id;
    confirmedGoal = '';
    deferred = null;
    for (const n of pending) if (n <= id) pending.delete(n);
    if (!keepUnknown) {
      lost = null;
      for (const n of maybeKill.keys()) if (n <= id) maybeKill.delete(n);
    }
  }

  let task = null, disconnectedRound = '', disconnectedMeeting = '', interruptedCall = null;
  
  function observeTask(s) {
    if (!task) return;
    if (meeting || s.me.dead || s.me.impostor || !['task', 'tasks'].includes(s.goal?.goal)) { task = null; return; }
    const at = now(), rows = (s.tasks ?? []).filter(t => t.id != null && !t.emergency);
    const pending = rows.filter(t => !t.done);
    const waiting = !pending.length || pending.every(t => t.wait > 0);
    const elapsed = at - task.at;
    if (!task.waiting && !waiting && elapsed > 0 && elapsed <= 5000 && task.progress != null) {
      task.ms += Math.max(0, Math.min(at, task.progress + 60_000) - task.at);
    }
    if (rows.some(t => {
      const prev = task.rows.get(t.id);
      return prev && !prev.done && (!prev.type || prev.type === t.type) && (t.done || t.step > prev.step);
    })) task.progress = at;
    task.rows = new Map(rows.map(t => [t.id, t]));
    task.waiting = waiting;
    task.at = at;
  }

  
  function canDepart(goalId) {
    const s = state.last;
    return Boolean(goalId && goalId === state.goalId && s?.round && s.round === state.round && !meeting && !state.mtg
      && !state.final && !state.meetingStarted && s.me?.impostor && !s.me.dead && !s.impostor?.inVent
      && !pending.size && !state.plans.has('idle') && !state.plans.has('body') && !state.planning);
  }

  
  function resumeNext() {
    if (!deferred || pending.size) return;
    const send = deferred;
    deferred = null;
    send();
  }

  
  function order(req, take, { followUp = false } = {}) {
    const id = ++issued, { round, mtg } = state;
    const target = req.goal === 'kill' ? playerName(req.player) : '';
    pending.add(id);
    const current = () => id > accepted && state.round === round && state.mtg === mtg && !state.final;
    
    function apply(r, late = false) {
      if (!current()) return false;
      if (late && req.round && (r.round !== round || r.mtg !== mtg || (r.ok && req.do === 'goal' && !r.goalId))) return false;
      if (r.ok === true) {
        supersede(id, { followUp });
        state.goalId = r.goalId;
        if (req.do === 'goal' && ['task', 'tasks'].includes(req.goal) && !meeting) {
          task ??= { ms: 0, at: now(), rows: new Map(), waiting: true };
        } else task = null;
        if (req.do === 'goal') ignoreOldGoals = false;
      } else {
        pending.delete(id);
        maybeKill.delete(id);
      }
      take(r, late);
      if (deferred) queueMicrotask(resumeNext);
      return true;
    }
    
    function failed(err) {
      
      if (!current() && !(err?.unsure && lost?.pending.has(id))) return stale(round, mtg);
      if (followUp && current()) reportKill();
      if (!err?.unsure) { pending.delete(id); if (deferred) queueMicrotask(resumeNext); }
      else if (target) maybeKill.set(id, target);
      return { ok: false, text: err?.unsure ? '遊戲沒回應，不確定接了沒，先照原本的目標算。' : `叫不到遊戲裡的模組：${String(err?.message ?? err)}` };
    }
    return { apply, late: r => apply(r, true), failed, stale: () => stale(round, mtg) };
  }

  
  function clearMeeting(keepUnknown = false) {
    
    supersede(issued, { keepUnknown });
    state.afterKill = null;
    state.chat.length = 0;
    state.meetingStarted = state.meetingTold = false;
    state.meetingCall = null;
    state.mtg = '';
    state.chatSeen = '';
    state.claims = [];
  }
  const sinceKill = () => (state.lastKillAt ? (now() - state.lastKillAt) / 1000 : undefined);
  
  const secOf = (at) => (at ? (now() - at) / 1000 : 0);
  const learnedNow = (s) => learnedValues(learned, s, { ...Object.fromEntries(LEARNED_HEADS.map((h) => [`${h}OnSec`, secOf(state.onSince[h])])), sinceKill: sinceKill(), sinceMeeting: state.meetingEndAt ? secOf(state.meetingEndAt) : undefined, sinceSabotage: state.lastSabotageAt ? secOf(state.lastSabotageAt) : undefined, ...motionNow(s) });
  
  
  function motionNow(s) {
    const back = (trail) => (trail ?? []).filter((x) => now() - x.at >= 500 && now() - x.at <= 2000).sort((a, b) => Math.abs(now() - a.at - 1000) - Math.abs(now() - b.at - 1000))[0];
    const me = s?.me?.pos, was = back(state.myTrail);
    if (!me || !was) return {};
    const dt = (now() - was.at) / 1000, v = [(me[0] - was.pos[0]) / dt, (me[1] - was.pos[1]) / dt];
    const out = { mySpeed: Math.hypot(...v) };
    const p = (s.players ?? []).filter((x) => x.visible && x.pos).sort((a, b) => (a.dist ?? 99) - (b.dist ?? 99))[0];
    const pWas = p && back(state.trail.get(p.name));
    if (!pWas) return out;
    const dt2 = (now() - pWas.at) / 1000, u = [(p.pos[0] - pWas.pos[0]) / dt2, (p.pos[1] - pWas.pos[1]) / dt2];
    out.otherSpeed = Math.hypot(...u);
    if (out.mySpeed > 0.5 && out.otherSpeed > 0.5) out.sameWay = (v[0] * u[0] + v[1] * u[1]) / (out.mySpeed * out.otherSpeed);
    out.closing = dist(p.pos, me) - dist(pWas.pos, was.pos);
    return out;
  }
  
  const learnedNums = (l, pct) => Object.fromEntries(LEARNED_HEADS.filter((h) => ['kill', 'report', 'vent'].includes(h) || learned?.heads?.[h]).map((h) => [h, pct(l[h])]));
  
  const told = tell;
  tell = (e) => { state.lastTold = { at: now(), text: String(e?.text ?? '') }; return told(e); };
  const teammates = () => new Set(state.last?.impostor?.teammates ?? []);
  
  function evidence(kind, who) {
    const me = state.last?.me;
    if (!me || me.impostor || me.dead || !who || who === me.name || out.has(who) || teammates().has(who)) return false;
    values.onEvent({ kind, who });
    return true;
  }

  
  function setMeeting(active, force = false) {
    if (!force && active === meeting) return;
    task = null;
    meeting = active;
    state.near.clear(); state.together.clear(); state.trail.clear(); state.myTrail.length = 0;
    state.lastPos = null; state.idleSince = 0; state.idleTold = false;
    if (!active) dispersedAt = state.meetingEndAt = now();
    values.onEvent({ kind: active ? 'meetingStart' : 'meetingEnd' });
  }

  
  function exclude(who) {
    if (!who) return;
    revived.delete(who);
    out.add(who);
    state.near.delete(who); state.together.delete(who);
  }

  
  function markDeath(who) {
    exclude(who);
    if (who && (deaths.has(who) || state.myKills.has(who))) return;
    if (who) deaths.add(who);
    state.deathAt = now();
  }

  const note = (text) => { state.events.push(String(text)); if (state.events.length > AU.eventsMax) state.events.shift(); };
  
  const drain = () => { const got = state.events.splice(0); return got.length ? `\n這段時間發生的：\n${got.map((e) => `- ${e}`).join('\n')}` : ''; };
  
  function noteKill(victim) {
    if (!victim) return false;
    if (state.kills.some(k => k.victim === victim && now() - k.at < 10_000)) return true;
    state.kills.push({ at: now(), victim, room: state.last?.me?.room ?? '', left: false, told: false });
    return false;
  }
  
  
  
  const ventSince = () => (afterKill && state.ventIn ? { cd: state.ventIn.cd, sec: Math.round((now() - state.ventIn.at) / 1000) } : null);
  
  const killHere = (room) => { const k = afterKill && room ? state.kills.filter((x) => x.room === room && x.at > state.meetingEndAt).at(-1) : null; return k ? `這裡是你 ${Math.round((now() - k.at) / 1000)} 秒前殺了 ${k.victim} 的房間（之後還沒開過會）。` : ''; };
  const corpseOf = (s) => (bodyFacts && s?.me?.impostor && !s.me.dead ? bodyNearOf(s) : null); 
  const killsLine = () => (state.kills.length ? `你這一局殺過人的地方：${state.kills.map((k) => `${roomZh(k.room) || '走廊'}（${Math.round((now() - k.at) / 1000)} 秒前殺了 ${k.victim}，${k.at > state.meetingEndAt ? '之後還沒開過會' : '之後開過會'}）`).join('；')}。` : '');
  const offline = (s) => ({ ok: false, text: !mod.connected() ? '身體不在遊戲裡：遊戲沒開，或遊戲裡的模組沒連上。' : s?.scene === 'lobby' ? '身體在大廳等開局，還不能動（進大廳之後的事身體還不會）。' : '遊戲開著，但停在主選單，還沒進到一局裡。' });
  const sinceDeath = () => (state.deathAt ? (now() - state.deathAt) / 1000 : undefined);
  
  const snap = (s) => ({
    ...snapOf(s, sinceDeath(), sinceKill()), out, dead: Boolean(s.me?.dead), meeting: Boolean(meeting || s.meeting || s.meetingInfo),
    taskSec: (task?.ms ?? 0) / 1000, ventBlocked: Boolean(s.impostor?.inVent), idleSec: state.idleSince ? (now() - state.idleSince) / 1000 : 0,
    
    pressureSec: (now() - (Math.max(state.lastKillAt, state.meetingEndAt, state.impostorAt, state.gameAt))) / 1000,
    near: Object.fromEntries((s?.players ?? []).filter((p) => p.visible).map((p) => [p.name, p.dist])),
    
    ...(exposure ? { inVent: s?.impostor?.inVent === true, ...(bodyNearOf(s) ? { bodyNear: bodyNearOf(s).dist } : {}) } : {}),
  });

  
  function news(text) {
    note(text);
    if (state.waiting) state.waiting({ status: 'news' });
    else tell({ kind: 'event', text }).catch(() => {});
  }

  
  function activity(s) {
    const phase = s.me.dead ? '已死亡' : meeting ? ({ voting: '投票', discussion: '討論', results: '開票' }[s.meetingInfo?.phase] ?? '開會')
      : s.impostor?.inVent ? '通風口內' : s.minigame ? '操作中' : s.goal ? '行動中' : '待命';
    const names = { task: '單項任務', tasks: '連續任務', fix: '修破壞', go: '前往房間', group: '找人會合', follow: '跟隨', flee: '拉開距離', kill: '接近目標', depart: '離開現場', wander: '走動', stay: '停留', idle: '休息', report: '報告', meeting: '緊急會議', vent: '通風口', sabotage: '破壞', ability: '使用能力', fake_task: '假裝做任務' };
    const kind = s.goal?.goal === 'task' && s.goal.fix === true ? 'fix' : s.goal?.goal;
    return { phase, goal: meeting || s.me.dead ? '' : names[kind] ?? '', taskSec: Math.floor((task?.ms ?? 0) / 1000) };
  }

  
  function estimates(s, hud = false) {
    if (!learned) return {};
    const l = learnedNow(s);
    const learnedOn = Object.fromEntries(LEARNED_HEADS.map(h => [h, Boolean(!meeting && !s.me.dead && l.on[h] && Number.isFinite(l[h]))]));
    return { learned: learnedNums(l, x => x == null && !hud ? null : Math.round((x ?? 0) * 100)), learnedOn };
  }

  
  function writeValues(s, v) {
    const num = (m) => Object.fromEntries(Object.entries(m ?? {}).map(([n, x]) => [n, x.v]));
    const why = (m) => Object.fromEntries(Object.entries(m ?? {}).filter(([, x]) => x.v).map(([n, x]) => [n, x.why]));
    const row = { at: now(), game: state.gameAt, impostor: Boolean(s.me?.impostor), fear: v.fear.v, impulse: v.impulse.v, bored: v.bored.v, sus: num(v.suspect), ...(v.kill ? { kill: num(v.kill), killNone: v.killPressure?.v ?? 0 } : {}),
      ...activity(s), parts: v.parts, ...estimates(s),
      ...(s.freeplay ? { practice: true } : {}),
      why: { fear: v.fear.why, impulse: v.impulse.why, bored: v.bored.why, sus: why(v.suspect), ...(v.kill ? { kill: why(v.kill), killNone: v.killPressure?.why ?? [] } : {}) } };
    try { fs.appendFileSync(valuesFile, `${JSON.stringify(row)}\n`); } catch { /* 公開版省略內部註記 */ }
  }

  
  function trimValues() {
    if (!valuesFile) return;
    try { const rows = fs.readFileSync(valuesFile, 'utf8').split('\n').filter(Boolean); if (rows.length > AU.valuesKeep) fs.writeFileSync(valuesFile, `${rows.slice(-AU.valuesKeep).join('\n')}\n`); } catch { /* 公開版省略內部註記 */ }
  }

  
  
  
  function roleChanged(s) {
    if (s.me.dead) return; 
    const was = state.role, role = { impostor: s.me.impostor === true, name: String(s.me.role ?? '') };
    state.role = role;
    if (!was || (was.impostor === role.impostor && was.name === role.name)) return; 
    const flipped = was.impostor !== role.impostor;
    if (flipped && role.impostor) state.impostorAt = now(); 
    const side = (r) => `${r.impostor ? '內鬼' : '船員'}${r.name ? `（${r.name}）` : ''}`;
    
    const cant = !flipped ? [] : role.impostor ? ['task', 'tasks'] : ['kill', 'depart', 'sabotage', 'fake_task'];
    const stopped = Boolean(s.goal && cant.includes(s.goal.goal));
    if (stopped) { supersede(issued); mod.ask({ do: 'stop' }).catch(() => {}); }
    if (!stopped && now() - state.practiceAt < AU.practiceMs) return; 
    const tasks = !flipped ? '' : role.impostor ? '內鬼清單上的任務是假的、做不了，只能假裝（fake_task）。' : '清單上的任務現在是真的。';
    const text = `你的身分換了：原本是${side(was)}，現在是${side(role)}。${tasks}${stopped ? `你原本下的目標「${zh(s.goal.note)}」停了。現在沒有目標，站著。` : ''}`;
    
    if (stopped && state.waiting) state.waiting({ status: 'interrupted', note: text });
    else news(text);
  }

  
  
  
  function weighLine(s) {
    const cd = s.impostor ? (s.impostor.killCooldown > 0 ? `殺人冷卻還要 ${s.impostor.killCooldown} 秒。` : '殺人冷卻好了。') : '';
    const k = state.lastKill;
    const last = k && k.at > state.meetingEndAt ? `你上一次殺人是 ${Math.round((now() - k.at) / 1000)} 秒前（${k.victim}，在${roomZh(k.room) || '走廊'}），之後還沒開過會。` : '';
    const cam = camLine(s);
    return `${cd}${last}${cam ? `${cam}。` : ''}${killWaitText(learned)}`;
  }

  
  function dropGoals() {
    if (!state.inGame) return;
    lost = state.last?.round ? { round: state.round, pending: new Set(pending) } : null;
    if (lost && !killNotice && state.killGoalOn && state.killTarget && !state.final && !state.meetingStarted) maybeKill.set(accepted, state.killTarget);
    state.waiting?.({ status: 'interrupted', note: '模組連線中斷，無法確認動作結果。' });
    supersede(issued, { keepUnknown: Boolean(lost) });
    state.killTarget = state.goalTarget = '';
    state.killGoalOn = false;
    state.afterKill = null;
    ignoreOldGoals = true;
  }
  mod?.onDisconnect?.(dropGoals);

  
  function votePending(s, call) {
    return s.freeplay === false && call?.clickAt != null && now() - call.clickAt < AU.voteGapMs;
  }

  
  function feed(s) {
    const inGame = s?.ok === true && s.scene === 'game';
    if (inGame && state.inGame && s.round && s.round !== state.round) feed({ ok: true, scene: 'menu' });
    if (s?.ok && !inGame) { lost = null; maybeKill.clear(); }
    if (inGame && !state.inGame) {
      ignoreOldGoals = Boolean(lost && lost.round === s.round);
      clearMeeting(ignoreOldGoals);
      Object.assign(state, { round: s.round || randomUUID(), goalId: null, killTarget: '', idleSince: 0, idleTold: false, idleToldAt: 0, goalAt: 0, lastTold: null, ventIn: null });
      state.closedMeetings = new Set();
      state.planning = false;
      completedKill = '';
      state.plans = new Map();
      state.final = false;
      state.initialBrain = outcomes?.enabled() ? outcomes.brain() : null;
      const resumed = Boolean(s.round && s.round === disconnectedRound);
      disconnectedRound = '';
      if (!resumed || disconnectedMeeting !== s.mtg) interruptedCall = null;
      if (!resumed) {
        state.gameAt = now(); state.urgentAt = -Infinity; trimValues();
        out.clear(); revived.clear(); values.reset(); state.accusedSeen.clear(); state.deathAt = 0;
        state.bodies.clear(); state.myKills.clear(); state.bodyRooms.clear();
        state.sight.clear(); state.roundSeen.clear(); state.followTold.clear();
        dispersedAt = null; deaths.clear(); state.trail.clear();
        state.lastKillAt = 0; state.impostorAt = 0; state.lastKill = null; state.kills = [];
        state.meetingEndAt = now(); state.lastSabotageAt = 0; state.role = null;
      } else if (disconnectedMeeting && disconnectedMeeting !== s.mtg) {
        values.onEvent({ kind: 'meetingEnd' });
        state.roundSeen.clear();
        dispersedAt = state.meetingEndAt = now();
        state.trail.clear();
      } else if (s.mtg && !s.meetingInfo) {
        
        state.mtg = s.mtg;
      }
      state.valuesAt = 0; task = null; meeting = Boolean(resumed && s.mtg && disconnectedMeeting === s.mtg);
      state.afterKill = null; state.together.clear(); state.events.length = 0;
      state.myTrail.length = 0; state.near.clear(); state.walked = 0; state.lastPos = null;
      state.goalTarget = ''; state.chatSeen = 0; state.killGoalOn = false; state.onSince = {};
      tell({ kind: 'joined', ...(s.round && typeof s.freeplay === 'boolean' ? { freeplay: s.freeplay } : {}), text: `你在 Among Us 裡的身體進到一局裡了（地圖 ${s.map}${s.freeplay ? '，自由練習' : ''}，你是${s.me.impostor ? '內鬼' : '船員'}）。${outcomes?.recall(s) ?? ''}` }).catch(() => {});
    }
    if (!inGame && s?.ok) disconnectedRound = '';
    if (!inGame && state.inGame) {
      disconnectedRound = !s && !state.final ? state.last?.round : '';
      disconnectedMeeting = state.mtg;
      interruptedCall = disconnectedRound && state.mtg ? state.meetingCall : null;
      task = null;
      state.waiting?.({ status: 'left' });
      if (!s && mod?.connected?.() === false && !lost) dropGoals();
      clearMeeting(Boolean(lost));
      tell({ kind: 'left', freeplay: Boolean(state.last?.freeplay), text: '你在 Among Us 裡的身體離開這一局了（一局結束、回到主選單，或遊戲關了）。' }).catch(() => {}); 
      state.plans.clear();
      state.round = '';
    }
    if (inGame) lost = null;
    state.inGame = inGame;
    state.last = s ?? null;
    if (inGame) state.lastAt = now();
    if (!inGame || state.final) return;
    
    if (s.mtg && s.mtg === state.mtg && s.meetingInfo && !state.meetingStarted) state.mtg = '';
    if (s.round && s.mtg && state.mtg !== s.mtg && s.meetingInfo) {
      const { caller, body, players } = s.meetingInfo;
      onModEvent({ event: 'meeting', phase: 'start', round: s.round, mtg: s.mtg, caller, body, mine: players?.some(p => p.me && p.reported) });
    } else if (s.round && s.mtg === '' && state.mtg && !s.meeting) {
      onModEvent({ event: 'meeting', phase: 'over', round: s.round, mtg: state.mtg });
    }
    roleChanged(s);
    setMeeting(Boolean(s.meeting || s.meetingInfo || s.mtg || state.meetingStarted));
    observeTask(s);
    for (const p of s.meetingInfo?.players ?? []) if (p.dead) exclude(p.name);
    for (const p of s.players) {
      
      if (!p.bodySeen) revived.delete(p.name);
      if (s.freeplay && p.visible && !p.dead) {
        if (p.bodySeen) revived.add(p.name);
        if (out.delete(p.name)) {
          deaths.delete(p.name);
          state.bodies.delete(p.id);
          state.myKills.delete(p.name);
          state.bodyRooms.delete(p.name);
          state.trail.delete(p.name);
        }
      } else if (p.bodySeen && !revived.has(p.name)) markDeath(p.name);
    }
    if (s.impostor?.inVent && !state.ventIn) state.ventIn = { at: now(), cd: Number(s.impostor.killCooldown) || 0 }; else if (!s.impostor?.inVent) state.ventIn = null;
    const on = learnedFeatures(s, {}, LEARNED_HEADS).on; 
    for (const h of LEARNED_HEADS) state.onSince[h] = on[h] ? state.onSince[h] || now() : 0;

    const field = !meeting && !s.me.dead;
    const seen = field ? s.players.filter(p => p.visible && !p.dead && !out.has(p.name)) : [];
    const team = teammates();
    
    const fresh = sight && !s.meeting ? seen.filter((p) => !team.has(p.name) && now() - (state.sight.get(p.name)?.at ?? 0) > AU.sightGapMs) : [];
    
    if (!s.meeting) for (const p of seen) state.sight.set(p.name, { at: now(), room: p.room, with: seen.filter((o) => o !== p && o.pos && p.pos && dist(o.pos, p.pos) <= AU.witnessDist).map((o) => o.name) });
    
    
    
    if (fresh.length && s.me.impostor && !s.me.dead && now() - state.meetingEndAt >= AU.spawnSec * 1000 && now() - state.sightToldAt >= AU.sightTellMs) {
      state.sightToldAt = now();
      const alone = aloneLine(seen, team);
      news(`你看到人了。${seenLine(s)}。${alone ? `${alone}。` : ''}${decide ? weighLine(s) : ''}${afterKill ? impToolsLine(s) : ''}`);
    }
    
    if (!s.meeting) {
      state.walkAt = now();
      if (s.me?.pos && now() - state.meetingEndAt >= AU.spawnSec * 1000) {
        for (const p of seen) if (p.pos && Math.abs(p.pos[0] - s.me.pos[0]) <= SCREEN.x && Math.abs(p.pos[1] - s.me.pos[1]) <= SCREEN.y) state.roundSeen.add(p.name);
      }
    }
    
    
    const at = state.lastAt;
    const dispersed = dispersedAt == null || at - dispersedAt >= AU.spawnSec * 1000;
    for (const [name, trail] of state.trail) {
      while (trail.length && at - trail[0].at > AU.trailMs) trail.shift();
      if (!trail.length) state.trail.delete(name);
    }
    if (dispersed) for (const p of seen) {
      if (!p.pos) continue;
      const t = state.trail.get(p.name) ?? [];
      t.push({ at, pos: p.pos });
      state.trail.set(p.name, t);
    }
    if (field && s.me.pos) { state.myTrail.push({ at, pos: s.me.pos }); while (state.myTrail.length && at - state.myTrail[0].at > AU.trailMs) state.myTrail.shift(); }
    
    if (s.me?.pos && field) { if (state.lastPos) state.walked += dist(state.lastPos, s.me.pos); state.lastPos = s.me.pos; } else state.lastPos = null;
    if (field) for (const b of s.bodies ?? []) {
      if (state.bodies.has(b.id) || (s.freeplay && b.id != null && seen.some(p => p.id === b.id))) continue;
      markDeath(b.name);
      state.bodies.add(b.id);
      if (b.name && b.room) state.bodyRooms.set(b.name, b.room); 
      if (state.myKills.has(b.name)) continue; 
      const near = seen.filter((p) => p.pos && b.pos && p.name !== b.name && dist(p.pos, b.pos) <= AU.nearBody && !team.has(p.name));
      for (const p of near) evidence('nearBody', p.name);
      
      const last = (state.trail.get(b.name) ?? []).at(-1);
      const withVictim = last ? [...state.trail].filter(([n]) => n !== b.name && !team.has(n)).filter(([, t]) => t.some((x) => x.at <= last.at && last.at - x.at <= AU.lastWithSec * 1000 && dist(x.pos, last.pos) <= AU.lastWithDist)).map(([n]) => n) : [];
      for (const n of withVictim) evidence('lastWithVictim', n);
      news(`你看到${b.name ? ` ${b.name} 的` : ''}屍體，在${roomZh(b.room) || '走廊'}，離你 ${b.dist}${near.length ? `；${near.map((p) => p.name).join('、')} 在屍體旁邊` : '；旁邊沒有別人'}。${last ? `你最後看到 ${b.name} 是 ${Math.round((now() - last.at) / 1000)} 秒前${withVictim.length ? `，那時 ${withVictim.join('、')} 在他旁邊` : ''}。` : ''}報不報你決定（要報用 report）。`);
    }
    
    if (killFacts && !s.meeting && !s.me.dead) {
      for (const k of state.kills) {
        if (!k.room || k.told || k.at <= state.meetingEndAt) continue;
        if (s.me.room !== k.room) { k.left = true; continue; }
        if (!k.left) continue;
        k.told = true;
        const text = `你回到殺過人的地方了：${roomZh(k.room)}（${Math.round((now() - k.at) / 1000)} 秒前在這裡殺了 ${k.victim}，之後還沒開過會）。`;
        note(text);
        tell({ kind: 'note', text }).catch(() => {});
      }
    }
    
    
    
    
    const moved = state.walked;
    const stuck = [];
    const closeBy = new Set();
    for (const p of seen) {
      const selfDirected = s.goal?.goal === 'group' || (['follow', 'kill'].includes(s.goal?.goal) && p.name === state.goalTarget);
      if (selfDirected) values.onEvent({ kind: 'notNearMe', who: p.name });
      if (team.has(p.name) || out.has(p.name) || !p.pos || !s.me.pos || dist(p.pos, s.me.pos) > AU.followNear) continue;
      closeBy.add(p.name);
      const n = state.near.get(p.name);
      if (!n || n.selfDirected !== selfDirected) {
        state.near.set(p.name, { since: now(), moved, selfDirected });
        state.together.delete(p.name);
        continue;
      }
      if (selfDirected) continue;
      if (now() - n.since < AU.followSec * 1000 || now() - (state.followTold.get(p.name) ?? -Infinity) <= AU.followGapMs) continue;
      const walked = moved - n.moved;
      if (walked >= AU.followMoved) {
        evidence('followsMe', p.name);
        state.together.delete(p.name);
        n.following = true;
      } else if (!sight) continue; 
      values.onEvent({ kind: 'nearMe', who: p.name }); 
      stuck.push({ name: p.name, sec: Math.round((now() - n.since) / 1000), walked });
      state.followTold.set(p.name, now());
      state.near.set(p.name, { since: now(), moved, selfDirected, following: n.following });
    }
    
    const told = sight ? stuck.filter(x => s.goal?.goal !== 'flee' || x.name !== state.goalTarget) : [];
    if (told.length) {
      const names = new Set(told.map((x) => x.name));
      const others = seen.filter((p) => !names.has(p.name) && !team.has(p.name)).map((p) => p.name);
      const one = (x) => (x.walked >= AU.followMoved ? `${x.name} 一直跟著你：這 ${x.sec} 秒都在你 ${AU.followNear} 格內，你走了 ${Math.round(x.walked)} 格他都在` : `${x.name} 一直在你旁邊：這 ${x.sec} 秒都在你 ${AU.followNear} 格內`);
      news(`${told.map(one).join('；')}。${others.length ? `附近還有 ${others.join('、')}。` : '附近沒有別人。'}${!s.me.impostor && state.deathAt ? '這一局已經有人死了。' : ''}`);
    }
    for (const name of state.near.keys()) if (!closeBy.has(name)) state.near.delete(name);
    for (const name of state.together.keys()) if (!closeBy.has(name)) state.together.delete(name);
    for (const who of closeBy) {
      if (state.near.get(who)?.following) continue;
      const since = state.together.get(who) ?? now();
      if (now() - since >= AU.togetherMs) { evidence('withMeMinute', who); state.together.set(who, now()); }
      else state.together.set(who, since);
    }

    
    if (s.goal || meeting || s.me.dead || state.waiting) { state.idleSince = 0; state.idleTold = false; }
    else if (!state.idleSince) { state.idleSince = now(); values.onEvent({ kind: 'idle' }); } 
    
    
    else if ((!state.idleTold && now() - state.idleSince >= (ventFacts && s.impostor?.inVent ? AU.ventTellMs : corpseOf(s) ? AU.bodyTellMs : AU.idleTellMs))
      || (state.idleTold && corpseOf(s) && now() - (state.idleToldAt ?? 0) >= AU.bodyAgainMs)) {
      const again = state.idleTold;
      state.idleTold = true;
      state.idleToldAt = now();
      const was = s.last ? `上一個目標：${s.last.goal} ${STATUS[s.last.status] ?? s.last.status}——${zh(s.last.note)}` : '這一局還沒下過目標';
      
      
      const where = `你的身體在${zh(s.impostor?.ventRoom ?? '') || '某個'}的通風口裡`;
      const stay = ventFacts && state.ventIn ? `${where} ${Math.round((now() - state.ventIn.at) / 1000)} 秒了，沒有目標（${was}）` : `${where}，沒有目標 ${Math.round((now() - state.idleSince) / 1000)} 秒了（${was}）`;
      const vent = s.impostor?.inVent ? `${stay}。不下目標就一直待在通風口裡（vent 的 to 給 out 出來，給房間名移到連著的通風口：${String(s.impostor.ventLinks ?? '').split('、').map(zh).join('、')}）。${ventFacts ? ventStayText(learned) : ''}${killFacts ? ventCdLine(s, ventSince()) : ''}` : '';
      const after = afterKill ? `${killHere(s.me.room)}${impToolsLine(s)}` : ''; 
      const corpse = corpseOf(s); 
      const body = corpse ? `${corpse.name ? `${corpse.name} 的屍體` : '一具屍體'}就在你旁邊（離你 ${corpse.dist}）。${walkAwayText(learned)}` : '';
      
      tell({ kind: 'idle', ...(again ? { again: true } : {}), text: `${vent || `你的身體${again ? '還' : ''}站著沒有目標 ${Math.round((now() - state.idleSince) / 1000)} 秒了（${was}）。沒有目標時身體不會自己動。`}${body}${sight ? `${seenLine(s)}。${camLine(s) ? `${camLine(s)}。` : ''}` : ''}${after}` }).catch(() => {});
    }

    
    
    
    
    
    if (state.meetingCall && s.meetingInfo?.iVoted === true) state.meetingCall.voted = true;
    if (s.meeting && s.meetingInfo?.chat?.length) {
      const snapshot = JSON.stringify(s.meetingInfo.chat);
      if (snapshot !== state.chatSeen) {
        state.chatSeen = snapshot;
        const claims = discussion(s, s.meetingInfo.chat).filter(x => x.kind);
        state.claims = claims.slice(-5).map(({ by, kind, target }) => speaker(by.name) + ' ' + kind + ' ' + speaker(target.name));
        for (const { by, target, kind } of claims) {
          const key = JSON.stringify([state.mtg || s.mtg, by.id ?? by.name, target.id ?? target.name]);
          if (kind !== '指控' || state.accusedSeen.has(key)) continue;
          state.accusedSeen.add(key);
          if (s.me.dead || target.dead || by.dead) continue;
          if (target.me) values.onEvent({ kind: 'accusedMe', by: by.name });
          else evidence('accused', target.name);
        }
      }
    }

    const call = state.meetingCall;
    if (s.meetingInfo?.phase === 'voting' && state.meetingTold && call && !call.closed && !call.final) {
      const m = s.meetingInfo, clicking = votePending(s, call);
      const mine = !s.me.dead && !call.voted && !m.iVoted && !clicking;
      const others = (m.players ?? []).filter((p) => !p.dead && !p.me), allVoted = others.length > 0 && others.every((p) => p.voted);
      const left = m.left >= 0 ? `還剩 ${m.left} 秒` : '不限時';
      const only = `其他 ${others.length} 個人都投了，只剩你還沒投：你一投會議就進到結果，不投要等到時間到。跳過是 vote skip。`;
      const how = '\n（要說話用 chat，投票用 vote）';
      
      const vote = (lead) => {
        call.voteAt = now();
        tell(talk ? { kind: 'event', meeting: 'voting', text: `${lead}\n${meetFacts(s, { voting: true })}` } : { kind: 'event', text: `${lead}${how}` }).catch(() => {});
      };
      if (!call.votingTold) {
        call.votingTold = true;
        if (mine) { if (allVoted) call.onlyMeAt = now(); vote(`（開會中）投票時間開始了，${left}；你還沒投（沒投算棄票）。${allVoted ? only : ''}`); }
      } else if (mine && !call.deadline && allVoted && !call.onlyMeAt) {
        call.onlyMeAt = now();
        vote(`（開會中）${only}${left}。`);
      } else if (mine && !call.deadline && call.onlyMeAt && !call.waitTold && now() - call.onlyMeAt >= AU.voteWaitMs) {
        call.waitTold = true;
        vote(`（開會中）其他人等你 ${Math.round((now() - call.onlyMeAt) / 1000)} 秒了，只剩你還沒投；${left}，時間到沒投算棄票。跳過是 vote skip。`);
      } else if (mine && talk && s.freeplay === false && !call.deadline && m.iVoted === false
          && Number.isFinite(m.left) && m.left > 0 && m.left <= AU.voteLastSec && now() - call.voteAt >= AU.voteGapMs) {
        call.deadline = true;
        vote(`（開會中）投票${left}，你還沒投。`);
      }
    }

    const scores = values.values(snap(s));
    hudTrend.sample(state.lastAt, state.round, Boolean(s.me.impostor), scores);
    if (valuesFile && now() - state.valuesAt >= AU.valuesEveryMs) { state.valuesAt = now(); writeValues(s, scores); }

    
    if (followPlan(s)) return;
    if (s.me.dead || s.me.impostor || meeting || !s.nn || now() - state.urgentAt < AU.urgentGapMs) return;
    const u = values.urgent(snap(s));
    if (!u) return;
    state.urgentAt = now();
    const req = { ...scope(), do: 'goal', ...(u.do === 'flee' ? { goal: 'flee', player: u.from } : { goal: 'group' }) };
    const ticket = order(req, r => {
      news(r.ok ? `身體自己先動了：${u.do === 'flee' ? `離 ${u.from} 遠一點` : '往人多的地方去'}——${u.why}。接下來怎麼辦你決定。` : `身體想先${u.do === 'flee' ? `離 ${u.from} 遠一點` : '去人多的地方'}（${u.why}），但做不到：${zh(r.note)}`);
    });
    mod.ask(req, undefined, ticket.late).then(ticket.apply, ticket.failed).catch(() => {});
  }

  
  function hudOf() {
    if (!state.inGame || state.final || !state.last?.me) return undefined;
    const s = state.last, v = values.values(snap(s));
    const top = (m) => {
      const [name, x] = Object.entries(m ?? {}).sort((a, b) => b[1].v - a[1].v)[0] ?? [];
      return name && x.v ? { name, v: x.v } : null;
    };
    const targets = Object.keys(v.kill ?? {}).length;
    const kill = v.kill ? top(v.kill) ?? { name: '', v: targets ? 0 : v.killPressure?.v ?? 0 } : null;
    const { trend, reasons } = hudTrend.read(v);
    return { ...activity(s), round: s.round, mtg: s.mtg, age: Math.max(0, now() - state.lastAt) / 1000, trend, reasons, targets, fear: v.fear.v, impulse: v.impulse.v, bored: v.bored.v,
      sus: top(v.suspect), kill, impostor: Boolean(s.me.impostor), ...estimates(s, true) };
  }

  
  async function poll() {
    const no = ++pollNo, round = state.round, mtg = state.mtg;
    let s = null;
    const hud = hudOf();
    try { s = await mod.ask({ do: 'state', ...(hud ? { hud } : {}) }, 3000); } catch { /* 公開版省略內部註記 */ }
    if (no < applied || state.round !== round || state.mtg !== mtg) return null;
    applied = no;
    if (!s?.ok) {
      if (++failures >= 3 && !mod.connected()) feed(null);
      return null;
    }
    failures = 0;
    feed(s);
    return s;
  }

  
  async function look() {
    const round = state.round;
    const s = await poll();
    if (round && state.round !== round) return ended;
    if (!state.inGame) return offline(s);
    if (!s) return { ok: false, text: '暫時拿不到這一局的最新狀況。' };
    
    const began = `
這一局 ${new Date(state.gameAt).toTimeString().slice(0, 5)} 開始（任務、看過的人、數值都是這一局的）。`;
    const mine = s.meeting ? ownSight() : '';
    const plans = [...state.plans].map(([k, v]) => k + ' → ' + v.action + ' ' + v.room).join('、');
    const walkingNow = !s.meeting && !s.me?.dead;
    const valuesText = [values.text(snap(s)), learned ? learnedText(learnedNow(s)) : '', walkingNow ? roomsText(learned, s, roomZh) : '',
      walkingNow ? habitText(learned, s, { sinceKill: sinceKill(), sinceMeeting: state.meetingEndAt ? secOf(state.meetingEndAt) : undefined }) : '',
      walkingNow ? abilityText(learned, s) : '', walkingNow ? toolText(learned, s) : '', walkingNow ? taskText(learned, s) : '',
      walkingNow && s.hud?.report === true ? reportText(learned, s) : '',
      s.meeting && !s.me?.dead ? meetingText(learned, s) : '', s.meeting && !s.me?.dead ? suspectText(learned, s) : '',
      
      s.meeting && !s.me?.dead ? suspectNowText(learned, s, state.walkAt - state.meetingEndAt >= AU.minRoundSec * 1000 ? state.roundSeen : new Set(), teammates()) : ''].filter(Boolean).join('\n');
    const kills = killFacts ? [killsLine(), ventCdLine(s, ventSince())].filter(Boolean).join('\n') : '';
    return { ok: true, text: `${factsText(s, valuesText)}${kills ? `\n${kills}` : ''}${began}${plans ? '\n本局還沒觸發的交代／' + plans : ''}${mine ? `\n${mine}` : ''}${drain()}` };
  }

  
  const skills = () => (state.inGame ? { ok: true, skills: SKILLS } : { ...offline(state.last), skills: [] });

  
  function taskIdOf(said) {
    const w = String(said).trim().replace(/[（(].*$/, '').trim();
    if (typeof said === 'number' || /^\d+$/.test(w)) return said;
    const hit = (state.last?.tasks ?? []).find((t) => !t.done && (t.type === w || taskZh(t.type) === w));
    return hit ? hit.id : said;
  }

  
  
  
  
  async function sightAfter(skip = '', waitArrival = true) {
    if (!sight) return '';
    try { await poll(); } catch { /* 公開版省略內部註記 */ }
    const shown = () => (state.last ? { ...state.last, players: (state.last.players ?? []).map((x) => (skip && x.name === skip ? { ...x, visible: false } : x)) } : null);
    
    
    if (waitArrival && state.inGame && !state.last?.meeting && !(shown()?.players ?? []).some((x) => x.visible)) {
      await new Promise((done) => setTimeout(done, AU.arriveLookMs));
      try { await poll(); } catch { /* 公開版省略內部註記 */ }
    }
    const now1 = shown();
    const line = state.inGame ? seenLine(now1) : '';
    if (!line) return '';
    
    const here = new Set((now1.players ?? []).filter((p) => p.visible).map((p) => p.name)), team = teammates();
    const passed = state.goalAt ? [...state.sight].filter(([name, x]) => x.at > state.goalAt && !here.has(name) && !team.has(name) && name !== skip).map(([name, x]) => `${name}（${Math.round((now() - x.at) / 1000)} 秒前在${roomZh(x.room) || '房間外面'}）`) : [];
    const cam = camLine(state.last);
    return `。${line}${passed.length ? `；這一路看到過：${passed.join('、')}` : ''}${cam ? `。${cam}` : ''}`;
  }

  
  
  function plan({ trigger, action, room }) {
    if (!['body', 'sabotage', 'idle'].includes(trigger)) return { ok: false, text: '條件只能是 body、sabotage 或 idle。' };
    if (action === 'cancel') {
      state.plans.delete(trigger);
      return { ok: true, text: '已取消 ' + trigger + ' 的交代。' };
    }
    const target = action === 'go' ? roomKey(room, state.last?.rooms) : '';
    if (!target && !(action === 'fix' && trigger === 'sabotage') && !(action === 'report' && trigger === 'body'))
      return { ok: false, text: '只能交代 go 加有效房間，或有破壞時 fix、有屍體時 report。' };
    state.plans.set(trigger, { action, room: target });
    return { ok: true, text: `本局 ${trigger} 時做一次 ${action} ${target}，可用 plan 取消。` };
  }

  
  function followPlan(s) {
    if (!state.plans.size || state.final || state.meetingStarted || s.meeting || s.me.dead || s.impostor?.inVent || state.planning) return false;
    for (const [trigger, command] of state.plans) {
      if (trigger === 'body' && !s.bodies?.length) continue;
      if (trigger === 'sabotage' && !s.tasks?.some(t => t.emergency && !t.done)) continue;
      if (trigger === 'idle' && (s.goal || state.waiting)) continue;
      state.plans.delete(trigger);
      const round = state.round;
      state.planning = true;
      act(command.action, { room: command.room }, { nowait: true }).then(r => {
        if (state.round === round) news(`先前交代的 ${trigger} → ${command.action}，${r.ok ? '' : '沒做到，'}${r.text}`);
      }).finally(() => { if (state.round === round) state.planning = false; });
      return true;
    }
    return false;
  }

  async function act(name, input = {}, { nowait = false } = {}) {
    if (!state.inGame) return offline(state.last);
    
    
    const round = state.round, mtg = state.mtg;
    if (afterKill) { state.idleSince = 0; state.idleTold = false; }
    if (!SKILLS.some((k) => k.name === name)) return { ok: false, text: `沒有「${name}」這個動作。有的是：${SKILLS.map((k) => k.name).join('、')}` };
    if (state.final) return ended;
    if (name === 'plan') return plan(input);
    if (name === 'suspect') { const r = values.suspect(String(input.player ?? '').trim(), input.delta, input.why); return { ok: r.ok, text: r.note }; }

    const req = { do: 'goal', goal: name, ...scope() };
    if (name === 'go') {
      req.room = roomKey(input.room, state.last?.rooms);
      if (!req.room) return { ok: false, text: `沒有叫「${input.room ?? ''}」的房間。這張地圖有：${(state.last?.rooms ?? Object.keys(ROOMS)).map(roomZh).join('、')}` };
    }
    if (name === 'task' && input.task !== undefined && input.task !== '') req.task = taskIdOf(input.task);
    if (name === 'follow' || name === 'flee') { req.player = String(input.player ?? '').trim(); if (!req.player) return { ok: false, text: '要給 player（那個人的名字）。' }; }
    if (name === 'follow' && Number.isFinite(Number(input.keep))) req.keep = Number(input.keep);
    if ((name === 'report' || name === 'ability') && String(input.player ?? '').trim()) req.player = String(input.player).trim();
    let nextAfterKill = null;
    if (name === 'kill') {
      req.player = String(input.player ?? '').trim(); if (!req.player) return { ok: false, text: '要給 player（殺誰）。' }; if (input.when === 'alone') req.when = 'alone';
      
      const then = String(input.then ?? '').trim();
      const room = then && then !== 'vent' && then !== '通風口' ? roomKey(then, state.last?.rooms) : '';
      if (then && then !== 'vent' && then !== '通風口' && !room) return { ok: false, text: `then 只能給 vent 或房間名；沒有叫「${then}」的房間。這張地圖有：${(state.last?.rooms ?? Object.keys(ROOMS)).map(roomZh).join('、')}` };
      nextAfterKill = then ? (room ? { do: 'goal', goal: 'go', room } : { do: 'goal', goal: 'vent' }) : null;
    }
    
    const ventTo = input.out === true || String(input.out) === 'true' ? 'out' : String(input.to ?? '').trim();
    if (name === 'vent' && ventTo) { const to = ventTo; req.to = ['out', '出來', '出去'].includes(to) ? 'out' : roomKey(to, state.last?.rooms) || to.replace(/[\u4e00-\u9fff]+/g, (w) => roomKey(w) || w); }
    if (name === 'sabotage') { req.what = String(input.what ?? '').trim().toLowerCase(); if (!req.what) return { ok: false, text: '要給 what（破壞什麼）。' }; if (input.room) req.room = roomKey(input.room, state.last?.rooms) || String(input.room); }
    if (name === 'fake_task' && input.task !== undefined && input.task !== '') req.task = taskIdOf(input.task);
    if (name === 'practice') {
      const role = String(input.role ?? '').trim();
      if (!role) return { ok: false, text: '要給 role（練哪個職業）。' };
      try { const r = await mod.ask({ do: 'practice', role, ...scope() }); if (round !== state.round) return ended; if (r.ok === true) state.practiceAt = now(); return { ok: r.ok === true, text: `${zh(r.note)}${drain()}` }; } catch (err) { return { ok: false, text: `叫不到遊戲裡的模組：${String(err?.message ?? err)}` }; }
    }
    
    if (name === 'chat' || name === 'vote') {
      if (state.meetingCall?.closed) return { ok: false, text: '已經在公布投票結果。' };
      const text = String(input.text ?? '').trim(), player = String(input.player ?? '').trim();
      if (name === 'chat' && !text) return { ok: false, text: '要給 text（要說的話）。' };
      if (name === 'vote' && !player) return { ok: false, text: '要給 player（投誰的名字），或 skip 跳過。' };
      try {
        const r = await mod.ask({ ...scope(), do: name, ...(name === 'chat' ? { text } : { player }) });
        if (state.final || round !== state.round || mtg !== state.mtg) return stale(round, mtg);
        if (r.ok) values.onEvent({ kind: 'otherThing' });
        
        if (r.ok && name === 'vote' && state.meetingCall) state.meetingCall.voteAt = state.meetingCall.clickAt = now();
        return { ok: r.ok === true, text: `${zh(r.note)}${drain()}` };
      } catch (err) {
        if (state.final || round !== state.round || mtg !== state.mtg) return stale(round, mtg);
        return { ok: false, text: `叫不到遊戲裡的模組：${String(err?.message ?? err)}` };
      }
    }

    const ticket = order(req, (r, late) => {
      if (late) note(`遊戲稍後回覆了 ${name}${req.player ? ' ' + req.player : ''}，${r.ok ? '已接到' : '沒接到'}：${zh(r.note)}`);
      if (!r.ok) return;
      state.waiting?.({ status: 'interrupted', note: '換了另一個目標' });
      values.onEvent({ kind: name === 'task' || name === 'tasks' ? 'taskStart' : 'otherThing' });
      
      if (state.killGoalOn && name !== 'kill') note(`原本要殺 ${state.killTarget || '那個人'} 的目標換成 ${name} 了（一次只有一個目標）。`);
      state.killGoalOn = name === 'kill';
      
      state.killTarget = state.killGoalOn ? playerName(req.player) : '';
      state.afterKill = nextAfterKill;
      state.goalAt = now(); 
      state.goalTarget = ['follow', 'kill', 'flee'].includes(name) ? playerName(req.player) : ''; 
    });
    let r;
    try { r = await mod.ask(req, undefined, ticket.late); } catch (err) { return ticket.failed(err); }
    if (!ticket.apply(r)) return ticket.stale();
    if (!r.ok) return { ok: false, text: `${zh(r.note)}${drain()}` };

    const waitMs = AU.waitMs[name];
    if (!waitMs || nowait) return { ok: true, text: `${zh(r.note)}。${name === 'stay' || name === 'idle' ? '' : '會一直這樣到你 stop 或下別的目標；做完、做不了、跟丟了會告訴你。'}${drain()}` };
    
    state.waitingFor = name;
    const end = await new Promise((resolve) => {
      const timer = setTimeout(() => finish({ status: 'slow' }), waitMs);
      
      function finish(event) {
        clearTimeout(timer);
        state.waiting = null;
        state.waitingFor = '';
        resolve(event);
      }
      state.waiting = finish;
    });
    if (round !== state.round || end.status === 'left') return ended;
    if (end.status === 'news') return { ok: true, text: `${zh(r.note)}——還沒做完，中途有事先回來告訴你（目標還在，要停用 stop）。${drain()}` };
    if (end.status === 'slow') return { ok: true, text: `${zh(r.note)}——${Math.round(waitMs / 1000)} 秒了還沒結束（目標還在）。要繼續等就再看現況，要換就下別的目標。${drain()}` };
    
    const ok = end.status === 'done' || end.status === 'partial';
    const seen = ok ? await sightAfter() : '';
    if (round !== state.round) return ended;
    const cd = killFacts && name === 'vent' && ok ? ventCdLine(state.last, ventSince()) : ''; 
    const here = name === 'vent' && ok ? killHere(state.last?.me?.room) : ''; 
    const stay = ventFacts && name === 'vent' && ok && state.last?.impostor?.inVent ? ventStayText(learned) : ''; 
    return { ok, text: `${end.status === 'done' ? '' : `${STATUS[end.status]}：`}${zh(end.note)}${seen}${stay ? `。${stay.replace(/。$/, '')}` : ''}${cd ? `。${cd.replace(/。$/, '')}` : ''}${here ? `。${here.replace(/。$/, '')}` : ''}${drain()}` };
  }

  
  async function stop() {
    if (!state.inGame) return offline(state.last);
    const req = { do: 'stop', ...scope() };
    const ticket = order(req, (r, late) => {
      if (late) note(`遊戲稍後回覆了停止要求，${r.ok ? '已停止' : '沒停下'}：${zh(r.note)}`);
      if (!r.ok) return;
      state.waiting?.({ status: 'interrupted', note: '已停止' });
      state.killTarget = state.goalTarget = '';
      state.killGoalOn = false;
      state.afterKill = null;
    });
    let r;
    try { r = await mod.ask(req, undefined, ticket.late); } catch (err) { return ticket.failed(err); }
    if (!ticket.apply(r)) return ticket.stale();
    return { ok: r.ok === true, text: `${zh(r.note)}${drain()}` };
  }

  
  function flushChat() {
    const got = state.chat.splice(0);
    if (!got.length) return;
    const inMeeting = got.some((c) => c.meeting);
    
    if (talk && inMeeting) {
      const called = new Set(discussion(state.last, got).filter(x => x.called).map(x => x.i));
      tell({ kind: 'event', meeting: 'chat', chat: got.map((c, i) => ({ who: speaker(c.who), text: chatLine(c.text), dead: Boolean(c.dead), called: called.has(i) })), text: meetFacts(state.last) }).catch(() => {});
      return;
    }
    tell({ kind: inMeeting ? 'event' : 'note', text: `${inMeeting ? '（開會中）' : ''}聊天室有人說話：\n${got.map((c) => `- ${speaker(c.who)}${c.dead ? '（死了）' : ''}：${chatLine(c.text)}`).join('\n')}${inMeeting ? '\n（要說話用 chat，投票用 vote）' : ''}` }).catch(() => {});
  }

  
  function onModEvent(ev = {}) {
    const round = state.round;
    if (ev.event === 'meeting' && (!round || (ev.mtg && state.closedMeetings.has(ev.mtg)))) return;
    if (ev.round && ev.round !== round && ev.event !== 'dialog') return;
    if (ev.mtg && ev.mtg !== state.mtg && ev.phase !== 'start' && ev.event !== 'gameover') return;
    if (state.final && ['meeting','goal','chat'].includes(ev.event)) return;
    if (ev.event === 'gameover') {
      if (!state.inGame || state.final || !['crew', 'imp'].includes(ev.winner)) return;
      state.final = true;
      supersede(issued);
      state.waiting?.({ status: 'left' });
      state.plans.clear();
      outcomes?.save(state.last, null, ev, state.initialBrain);
      tell({ kind: 'event', result: true, text: '遊戲結算，' + (ev.winner === 'crew' ? '船員' : '內鬼') + '獲勝。' }).catch(() => {});
      return;
    }
    if (ev.event === 'goal') {
      if (ignoreOldGoals || (ev.goalId && state.goalId && ev.goalId !== state.goalId)) return;
      if ((ev.goal === 'report' || ev.goal === 'meeting') && ev.status === 'done' && state.meetingStarted) return; 
      if (ev.goal === 'depart') {
        if (FINAL.includes(ev.status)) {
          const text = `短暫離開現場：${zh(ev.note)}`;
          note(text);
          tell({ kind: 'note', text }).catch(() => {});
        }
        return;
      }
      if (ev.goal === 'kill' && FINAL.includes(ev.status)) {
        if (ev.goalId && completedKill === ev.goalId) return;
        if (ev.goalId && ev.goalId === state.goalId) completedKill = ev.goalId;
        
        if (ev.status === 'done' && ev.round === round && ev.mtg === '' && state.killGoalOn && !state.afterKill
          && confirmedGoal === ev.goalId && canDepart(ev.goalId)) {
          state.afterKill = { do: 'goal', goal: 'depart', after: ev.goalId };
        }
        confirmedGoal = '';
        state.killGoalOn = false;
        
        if (ev.status === 'done') killNotice = '';
        else reportKill();
      }
      if (ev.goal === 'kill' && ev.status === 'done') { state.lastKillAt = now(); if (state.killTarget) state.myKills.add(state.killTarget); noteKill(state.killTarget); state.lastKill ??= { at: now(), victim: state.killTarget, room: state.last?.me?.room }; }
      else if (ev.goal === 'kill' && ['failed', 'interrupted'].includes(ev.status)) state.killTarget = ''; 
      if (ev.goal === 'sabotage' && ev.status === 'done') state.lastSabotageAt = now(); 
      
      if (ev.goal === 'vent' && ev.status === 'done' && (exposure ? /進到|出來/ : /進到/).test(String(ev.note)) && (state.last?.players ?? []).some((p) => p.visible && !teammates().has(p.name))) values.onEvent({ kind: 'seenVenting' });
      
      if (ev.goal === 'kill' && FINAL.includes(ev.status) && state.afterKill) {
        const next = state.afterKill;
        state.afterKill = null;
        if (ev.status === 'done') {
          
          killNotice = zh(ev.note) || `目標 kill 做完了，殺了 ${state.killTarget}。`;
          if (pending.size) reportKill();
          const automatic = next.goal === 'depart';
          const prior = issued, victim = state.killTarget;
          const extra = automatic ? [ventLine(state.last, false), afterKillText(learned), walkAwayText(learned), impToolsLine(state.last)].filter(Boolean).join('。') : '';
          deferred = () => {
            if (automatic && (prior !== issued || !canDepart(next.after))) return reportKill();
            const req = { ...next, ...scope() };
            const ticket = order(req, r => {
              if (automatic) {
                const fact = killNotice, target = state.goalId;
                const result = r.ok ? '身體已接下短暫走離現場的目標' : '無法走離現場：' + zh(r.note);
                
                if (!fact) { note(result); return; }
                
                sightAfter(victim, false).catch(() => '').then(seen => {
                  if (round !== state.round || state.final || state.mtg || target !== state.goalId || killNotice !== fact) return;
                  killNotice = '';
                  news([fact + (seen || ''), result, extra].filter(Boolean).join('。'));
                });
                return;
              }
              reportKill(`接著照你說的${next.goal === 'vent' ? '鑽最近的通風口' : `走去${roomZh(next.room)}`}：${r.ok ? zh(r.note) : `沒辦法——${zh(r.note)}`}`);
            }, { followUp: true });
            mod.ask(req, undefined, ticket.late).then(ticket.apply, ticket.failed).catch(() => {});
          };
          
          queueMicrotask(resumeNext);
          return;
        }
      }
      if (state.waiting && (state.waitingFor === ev.goal || (state.waitingFor === 'fix' && ev.goal === 'task')) && (ev.status === 'lost' || FINAL.includes(ev.status))) return state.waiting(ev);
      
      
      
      
      
      const killedVent = () => { const vent = ventLine(state.last, false); return `。你站在屍體旁邊${vent ? `；${vent}` : '。'}${afterKill ? `${afterKillText(learned)}${bodyFacts ? walkAwayText(learned) : ''}${impToolsLine(state.last)}` : ''}`; }; 
      const killed = (seen) => { if (!seen || ev.goal !== 'kill' || ev.status !== 'done') return ''; if (ventFacts) return killedVent(); const vent = ventLine(state.last); return `${vent ? `。你站在屍體旁邊；${vent}${killFacts ? `${VENT_CD}。` : ''}` : '。你站在屍體旁邊。'}${afterKill ? `${impToolsLine(state.last)}${afterKillText(learned)}` : ''}`; }; 
      const finish = (seen) => {
        if (round !== state.round) return;
        const text = `目標 ${ev.goal} ${STATUS[ev.status] ?? ev.status}：${zh(ev.note)}${seen}${killed(seen)}`;
        note(text);
        tell({ kind: ['done', 'failed', 'lost', 'partial'].includes(ev.status) ? 'event' : 'note', text }).catch(() => {});
      };
      if (sight && ['done', 'partial'].includes(ev.status)) sightAfter(ev.goal === 'kill' ? state.killTarget : '').then(finish, () => finish(''));
      else finish('');
      return;
    }
    if (ev.event === 'chat') {
      if (talk && ev.meeting && (!state.meetingStarted || state.meetingCall?.closed)) return;
      const mtg = state.mtg;
      if (!state.chat.length) state.chatFirst = now();
      state.chat.push(ev);
      state.chatAt = now();
      
      later(() => {
        if (round !== state.round || mtg !== state.mtg || (talk && mtg && !state.meetingTold)) return;
        if (now() - state.chatAt >= AU.chatGapMs - 50 || now() - state.chatFirst >= 2 * AU.chatGapMs) flushChat();
      }, AU.chatGapMs);
      return;
    }
    if (ev.event === 'saw') {
      if (meeting || state.last?.me?.dead || state.final) return;
      const team = teammates();
      if (ev.what === 'vent') {
        evidence('sawVent', ev.who);
        news(`你看到 ${ev.who}${team.has(ev.who) ? '（內鬼隊友）' : ''}${ev.how === 'exit' ? '從通風口爬出來' : '鑽進通風口'}，在${roomZh(ev.room) || '走廊'}。`);
      } else if (ev.what === 'kill') {
        markDeath(ev.victim);
        evidence('sawKill', ev.who);
        news(ev.who ? `你看到 ${ev.who}${team.has(ev.who) ? '（內鬼隊友）' : ''} 殺了 ${ev.victim}。` : `${ev.victim} 在你看得到的地方被殺了，你沒看到是誰下手的。`);
      }
      return;
    }
    
    
    if (ev.event === 'killed') {
      if (ev.sourceGoal && ev.sourceGoal === completedKill) return;
      const victim = String(ev.victim ?? '');
      
      
      const hers = Boolean(victim) && victim.toLowerCase() === state.killTarget.toLowerCase()
        && (!ev.sourceGoal || !state.goalId || ev.sourceGoal === state.goalId);
      if (hers) {
        state.killTarget = victim;
        if (ev.byGoal === true && ev.round === round && ev.mtg === '' && ev.sourceGoal === state.goalId && state.killGoalOn)
          confirmedGoal = state.goalId;
      }
      exclude(victim);
      state.myKills.add(victim); 
      state.lastKill = { at: now(), victim, room: state.last?.me?.room }; 
      
      if (noteKill(victim)) return;
      if (hers) {
        
        killNotice = `你的角色殺了 ${victim}（在${roomZh(state.last?.me?.room) || '走廊'}）。`;
        return;
      }
      state.lastKillAt = now();
      const why = ev.byGoal ? '是你先前交代的擊殺，確認結果時已換了目標或停止。' : [...maybeKill.values()].some(player => player.toLowerCase() === victim.toLowerCase()) ? '不確定是不是先前交代的目標做的。' : '這不是你下的目標做的：殺人鍵是直接在遊戲視窗裡按的。';
      news(`你的角色殺了 ${victim}（在${roomZh(state.last?.me?.room) || '走廊'}）。${why}`);
      return;
    }
    if (ev.event === 'died') {
      task = null;
      if (state.last?.me) state.last = { ...state.last, me: { ...state.last.me, dead: true } };
      if (state.waiting) state.waiting({ status: 'news' });
      tell({ kind: 'event', text: `你被 ${ev.killer} 殺了。現在你是鬼魂（鬼魂能做的事身體還不會）。` }).catch(() => {});
      return;
    }
    if (ev.event === 'dialog') {
      
      const text = `遊戲跳出提示（身體按掉了）：${String(ev.text ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() || '（沒有字）'}`;
      note(text);
      tell({ kind: 'note', text }).catch(() => {}); 
      return;
    }
    if (ev.event !== 'meeting') return;
    if (ev.phase === 'start') {
      if (ev.mtg && state.mtg === ev.mtg) return;
      if (state.mtg) state.closedMeetings.add(state.mtg);
      clearMeeting();
      const mtg = state.mtg = ev.mtg || randomUUID();
      state.meetingStarted = true;
      setMeeting(true);
      if (ev.body) markDeath(ev.body);
      const why = ev.body ? `${ev.mine ? '你' : ev.caller} 報了 ${ev.body} 的屍體` : `${ev.mine ? '你' : ev.caller} 按了緊急按鈕`;
      
      const call = state.meetingCall = interruptedCall?.mtg === mtg ? interruptedCall
        : { mtg, mine: ev.mine === true, body: String(ev.body ?? ''), caller: String(ev.caller ?? '') };
      interruptedCall = null;
      if (state.waiting) state.waiting(state.waitingFor === 'report' || state.waitingFor === 'meeting' ? { status: 'done', note: `${why}，開會了` } : { status: 'news' });
      
      const started = now();
      const check = async () => {
        if (state.mtg !== mtg || state.final || state.meetingCall?.closed) return;
        const s = await poll();
        if (state.mtg !== mtg || state.final || state.meetingCall?.closed) return;
        if ((!s || s.meetingInfo?.phase === 'starting') && now() - started < AU.meetingLookMs) return later(check, 1000);
        const lines = s?.meetingInfo ? meetingLines(s.meetingInfo).join('\n') : '';
        const mine = ownSight();
        
        const voting = s?.meetingInfo?.phase === 'voting' && !s.me.dead && !s.meetingInfo.iVoted && !call.voted && !call.votingTold && !votePending(s, call);
        if (voting) call.voteAt = now();
        if (talk) tell({ kind: 'event', meeting: 'start', mine: call.mine && !call.opened, ...(voting ? { voting } : {}), text: meetFacts(s, { start: true, why, voting }) }).catch(() => {});
        else tell({ kind: 'event', text: `${lines || `開會了：${why}。`}${mine ? `\n${mine}` : ''}\n（要說話用 chat，投票用 vote；別人說的話會幾秒一批告訴你）` }).catch(() => {});
        state.meetingTold = call.opened = true;
        if (state.chat.length && now() - state.chatAt >= AU.chatGapMs - 50) flushChat();
        if (talk && voting) {
          const others = (s.meetingInfo.players ?? []).filter(p => !p.dead && !p.me);
          if (others.length && others.every(p => p.voted)) call.onlyMeAt = now();
        }
        call.votingTold ||= s?.meetingInfo?.phase === 'voting'; 
      };
      later(check, 1000);
      return;
    }
    if (ev.phase === 'votes') {
      if (state.meetingCall?.closed) return;
      if (state.meetingCall) {
        state.meetingCall.closed = true;
        if (ev.iVoted === true) state.meetingCall.voted = true;
      }
      state.chat.length = 0;
      tell({ kind: 'event', text: votesText(ev) }).catch(() => {});
      return;
    }
    if (ev.phase === 'exile') {
      if (state.meetingCall?.final) return;
      exclude(ev.exiled);
      if (state.meetingCall) {
        state.meetingCall.final = true;
        outcomes?.save(state.last, state.meetingCall, ev, state.initialBrain);
      }
      tell({ kind: 'event', text: exileText(ev) }).catch(() => {});
      return;
    }
    if (ev.phase === 'over') {
      const mtg = state.mtg;
      if (mtg) state.closedMeetings.add(mtg);
      clearMeeting();
      setMeeting(false, true);
      state.roundSeen.clear();
      tell({ kind: 'event', ...(talk ? { meeting: 'over', ...(ev.mtg ? { mtg } : {}) } : {}), text: '會議結束，回到遊戲裡了。現在沒有目標，站著。' }).catch(() => {});
    }
  }

  
  
  
  function meetFacts(s, o = {}) {
    const m = s?.meetingInfo, c = state.meetingCall;
    const who = c?.mine ? '你' : c?.caller || m?.caller || '有人';
    const why = o.why || (c?.body || m?.body ? `${who} 報了 ${c?.body || m?.body} 的屍體` : `${who} 按了緊急按鈕`);
    const [first = `開會了：${why}。`, alive = ''] = m ? meetingLines(m) : [];
    const room = c?.body ? state.bodyRooms.get(c.body) : '';
    const known = o.start && c?.mine ? (c.body ? `大家看得到是你報的、死的是 ${c.body}，還不知道屍體在哪${room ? `（屍體在${roomZh(room) || room}）` : ''}。` : '大家看得到是你按的緊急按鈕，還不知道你為什麼按。') : '';
    
    let recall = '';
    if (c && !c.reviewed && (!o.start || c.mine || o.voting) && !o.refresh) {
      c.reviewed = true;
      recall = outcomes?.recall(s, c) ?? '';
    }
    return [first.replace(/^正在開會：[^。]*。/, `正在開會：${why}。`), alive, known, ownSight(), recall, killFacts && s?.me?.impostor ? killsLine() : '', state.claims?.length ? '玩家說法（未核實）／' + state.claims.join('、') : '', o.voting ? susLine(s) : '', TALK_HOW].filter(Boolean).join('\n');
  }
  
  function susLine(s) {
    const alive = (s?.meetingInfo?.players ?? []).filter((p) => !p.dead && !p.me);
    if (!alive.length) return '';
    const sus = values.values(snap(s)).suspect ?? {};
    return `你現在對每個人的懷疑值（0～100，程式照你看到、聽到的事算的；要調寫一行「做：au suspect 名字 加減多少 原因」）：${alive.map((p) => `${p.name} ${sus[p.name]?.v ?? 0}${sus[p.name]?.why?.length ? `（${sus[p.name].why.join('、')}）` : ''}`).join('；')}。`;
  }
  
  function ownSight() {
    const names = (state.last?.meetingInfo?.players ?? state.last?.players ?? []).filter((p) => !p.me).map((p) => p.name);
    if (!names.length) return '';
    const lines = names.map((n) => {
      const x = state.sight.get(n);
      return x ? `- ${n}：最後 ${Math.round((now() - x.at) / 1000)} 秒前在${roomZh(x.room) || '走廊'}，${x.with.length ? `旁邊有 ${x.with.join('、')}` : '旁邊沒有別人'}` : `- ${n}：這一局你沒親眼看到過`;
    });
    return `你這一局親眼看到的（不是別人說的）：\n${lines.join('\n')}`;
  }

  
  function statusLine() {
    const s = state.last;
    if (!state.inGame || !s) return '';
    const hm = (t) => new Date(t).toTimeString().slice(0, 5);
    const me = s.me ?? {};
    const tasks = (s.tasks ?? []).filter((t) => !t.emergency);
    const phase = { discussion: '討論', voting: '投票', results: '公布結果' }[s.meetingInfo?.phase] ?? '剛開始';
    const parts = [
      s.freeplay ? '自由練習' : '對局',
      `${me.impostor ? '內鬼' : '船員'}${me.dead ? '（死了）' : ''}`,
      s.meeting ? `正在開會（${phase}）` : `在${roomZh(me.room) || '走廊'}`,
      me.impostor ? '' : `任務 ${tasks.filter((t) => t.done).length}/${tasks.length}`,
      s.meeting ? '' : s.goal ? `正在：${zh(s.goal.note)}` : '沒有目標、站著',
      
      !sight || s.meeting ? '' : (s.players ?? []).some((p) => p.visible) ? `看得到：${s.players.filter((p) => p.visible).map((p) => `${p.name}（離你 ${p.dist}）`).join('、')}` : '看不到人',
    ].filter(Boolean);
    const told = String(state.lastTold?.text ?? '').replace(/\s+/g, ' '); 
    const last = state.lastTold ? `；最後一件事 ${hm(state.lastTold.at)}：${told.length > 60 ? `${told.slice(0, 60)}…` : told}` : '';
    
    
    const m = s.meeting && !me.dead ? s.meetingInfo : null;
    const alive = (m?.players ?? []).filter((p) => !p.dead).map((p) => `${p.name}${p.me ? '（你）' : ''}`);
    const vote = m?.phase === 'discussion' ? '；還在討論、還不能投票' : m?.phase !== 'voting' ? '' : m.iVoted ? '；你已經投了票' : `；你還沒投票${alive.length ? `（還活著的：${alive.join('、')}；skip 是跳過）` : ''}`;
    return `（你在 Among Us 裡：${parts.join('，')}${vote}；這是 ${hm(state.lastAt ?? now())} 的狀況${last}）`;
  }

  
  function meetingStatus() {
    const s = state.last;
    if (!state.meetingStarted || !s?.meetingInfo || state.final || state.meetingCall?.closed) return { ok: false };
    const call = state.meetingCall, m = s.meetingInfo;
    const skipVoteWake = s.freeplay === false && Boolean(call?.voted || m.iVoted || s.me.dead || m.phase !== 'voting'
      || m.left === 0 || votePending(s, call));
    return { ok: true, skipVoteWake, text: meetFacts(s, { refresh: true, voting: m.phase === 'voting' }) };
  }
  return { state, note, look, act, stop, skills, onModEvent, feed, poll, statusLine, hudOf, meetingStatus };
}


export async function tellHer(event, { urlFile = path.join(BRIDGE_DIR, 'url'), tokenFile = path.join(BRIDGE_DIR, 'token'), fetchFn = fetch } = {}) {
  const base = fs.readFileSync(urlFile, 'utf8').trim().replace(/\/say$/, '/au');
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  await fetchFn(base, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(event), signal: AbortSignal.timeout(10_000) });
}


export function startApi(me, { port = AU_PORT, token = '', urlFile = AU_URL_FILE } = {}) {
  const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.authorization !== `Bearer ${token}`) return send(res, 403, { ok: false, text: 'forbidden' });
      if (req.method !== 'POST') return send(res, 405, { ok: false, text: 'method not allowed' });
      let raw = '';
      for await (const c of req) { raw += c; if (raw.length > 100_000) return send(res, 413, { ok: false, text: '太長了' }); }
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, { ok: false, text: '格式不對' }); }
      const u = String(req.url ?? '').split('?')[0];
      const current = me.state;
      if (body.round && body.round !== current?.round) return send(res, 200, { ok: false, text: '這一局已經結束。' });
      
      if (u !== '/au/look' && body.mtg != null && body.mtg !== current?.mtg) {
        const text = !current?.mtg ? '已經散會，這場會已經結束。' : body.mtg ? '前一場會已經結束，現在是另一場會。' : '剛開始開會，原動作沒有送出。';
        return send(res, 200, { ok: false, text });
      }
      const session = current?.inGame ? { round: current.round, mtg: current.mtg, freeplay: current.last?.freeplay === true } : {};
      
      if (u === '/au/alive') {
        res.writeHead(200, { 'cache-control': 'no-store' });
        res.flushHeaders();
        return;
      }
      if (u === '/au/meeting') return send(res, 200, me.meetingStatus());
      if (u === '/au/look') return send(res, 200, await me.look());
      if (u === '/au/skills') return send(res, 200, { ...me.skills(), ...session, ...(session.round ? { rooms: (current.last?.rooms ?? Object.keys(ROOMS)).map(roomZh) } : {}) });
      if (u === '/au/status') return send(res, 200, { ok: true, ...session, text: me.statusLine?.() ?? '' });
      if (u === '/au/stop') return send(res, 200, await me.stop());
      if (u === '/au/do') return send(res, 200, await me.act(String(body.name ?? ''), body.input ?? {}, { nowait: body.nowait === true }));
      send(res, 404, { ok: false, text: 'not found' });
    } catch (err) { if (!res.headersSent) send(res, 500, { ok: false, text: `身體這邊出錯：${String(err?.message ?? err).slice(0, 200)}` }); }
  });
  server.requestTimeout = 0; 
  server.listen(port, '127.0.0.1', () => {
    if (urlFile) { fs.mkdirSync(path.dirname(urlFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(urlFile, `http://127.0.0.1:${server.address().port}\n`, { mode: 0o600 }); }
    log(`身體的入口：http://127.0.0.1:${server.address().port}`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let token = '';
  try { token = fs.readFileSync(path.join(BRIDGE_DIR, 'token'), 'utf8').trim(); } catch { /* 公開版省略內部註記 */ }
  if (!token) { console.log('❌ 找不到 runtime 的 token：先開過一次汀晚（啟動汀晚.bat），她的程式會產生這組密碼。'); process.exit(1); }
  let me = null;
  const mod = connectMod({ onEvent: (ev) => me?.onModEvent(ev) });
  const run = randomUUID();
  let sequence = 0, delivery = Promise.resolve();
  
  function notify(event) {
    const item = { run, round: me.state.round, mtg: me.state.mtg, ...event, seq: ++sequence, at: Date.now() };
    delivery = delivery.then(() => tellHer(item)).catch(() => log('遊戲通知暫時沒送到'));
    return delivery;
  }
  me = createAuBody({ mod, outcomes: resultStore(BRIDGE_DIR, log), valuesFile: AU_VALUES_FILE, ...LIVE, tell: notify });
  const server = startApi(me, { token });
  server.on('error', (err) => { console.log(err.code === 'EADDRINUSE' ? `埠 ${AU_PORT} 已經有人在用：身體可能已經在跑了，這個不開。` : `❌ 入口開不起來：${err.message}`); process.exit(1); });
  let was = false;
  setInterval(() => { me.poll().catch(() => {}); if (mod.connected() !== was) { was = mod.connected(); log(was ? '連上遊戲裡的模組了' : '遊戲裡的模組斷線（遊戲沒開？），每 3 秒重連'); } }, AU.pollMs);
  const bye = () => { try { fs.unlinkSync(AU_URL_FILE); } catch { /* 公開版省略內部註記 */ } process.exit(0); };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}
