






import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { AudioPlayerStatus, createAudioPlayer, createAudioResource, EndBehaviorType, entersState, joinVoiceChannel, NoSubscriberBehavior, StreamType, VoiceConnectionStatus } from '@discordjs/voice';
import { ChannelType } from 'discord.js';
import prism from 'prism-media';
import { hearOnce, pcm48kStereoToWav16k, speakStream, voiceHealth } from './voice.js';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';
import { notOwner } from './fish-bridge.js'; 





const EARLY_MS = 100;
const SILENCE_MS = 350; 


const SILENCE_OTHERS_MS = 800;
const SILENCE_TALKING_MS = 500; 
const MIN_S = 0.4, MAX_S = 60; 


const PAUSE_MS = 1000; 


const OWNER_PAUSE_MS = 600;




const OWNER_FAST_MS = 200, OWNER_FAST_DB = -30;




export const LONG_PAUSE_MS = 2000;
const AFTER_CUT_MS = 30_000; 



const HEARD_MIN_MS = 400;



const CLAUSE_MAX_MS = 1500;



const KEEP_MS = 8000;

const RECHECK_MS = 3000;

export const JOIN_GAP_MS = 30 * 60_000;






export function asksToLeave(text) {
  const t = String(text ?? '').replace(/（[^）]*）/g, '').replace(/[\s，。！？!?、,.]/g, '');
  if (/(不要|不用|別|别|不准|沒有?|没有?)(你)?(先)?(退出|離開|离开|退掉|出去)/.test(t)) return false;
  
  return /(退出|離開|离开|退掉|出去).{0,8}(語音|语音|頻道|频道)/.test(t) || /^(汀晚|晚晚|婉婉|玩玩|王婉|晚)?(那)?(你|妳)?(就)?(先)?(退出|離開|离开|出去)(去|來|来|吧|啦|啊)*$/.test(t);
}


export const ownerLines = (text) => String(text ?? '').split('\n').filter((l) => l.startsWith('星夢：')).map((l) => l.slice(3));

export const PLAYER_BEHAVIORS = { noSubscriber: NoSubscriberBehavior.Pause, maxMissedFrames: 250 };
const UNLIKE_MAX = 3; 
const PART_S = 1.5; 
const CHECK_S = 1.1; 
const HOLD_MS = 1500; 

const GAP_MS = 300; 

export const GAP_MAX_MS = 2000; 



const QUIET_MS = 1000; 
export const COLLECT_MAX_MS = 8_000;
const DIGEST_MIN = 3;


const TOPIC_EVERY = 6, TOPIC_GAP_MS = 30_000, TOPIC_WINDOW_MS = 3 * 60_000, TOPIC_LINES = 30, TOPIC_KEEP_MS = 5 * 60_000;

const BACKLOG_MS = 10 * 60_000, BACKLOG_MAX = 40;
const CALLS_HER = /汀晚|晚晚|婉婉/; 
const SAID_CPS = 4; 


const BACK_CHARS = /^[嗯恩對对好喔哦噢啊阿哈欸诶嘿是真的耶呀]+$/u;

export const justCalls = (text) => { const t = clean(text); return t.length <= 2 || (CALLS_HER.test(text) && t.length <= 4); };

export const isBackchannel = (text) => { const t = clean(text); return (t.length <= 4 && BACK_CHARS.test(t)) || /^(ok|okay|k)[哦喔噢啊呀啦了吧嘛]?$/i.test(t); };
const UNFINISHED = /(然後|然后|就是|那個|那个|因為|因为|所以|可是|但是|如果|而且|還有|还有|嗯|呃|欸)$/; 

export const stillTalking = (text, prob = null, done = 0.5) => UNFINISHED.test(clean(text)) || (typeof prob === 'number' && prob < done);




const CORRECTS = /^(?:[嗯呃哦喔啊欸誒那]|你|妳)*(?:不是|不對|不对|等等|等一下|等會|等会|慢著|慢着|先停|停|錯了|错了|搞錯|搞错|理解錯|理解错|聽我說|听我说|我不是這個意思|(?:先)?(?:不要|別|别)(?:再)?(?:講|讲|說|说))/;
export const isCorrection = (text) => CORRECTS.test(clean(text));
export function classifyUtterance(text) {
  if (!meaningful(text)) return 'noise';
  if (isCorrection(text)) return 'correction';
  if (isBackchannel(text)) return 'backchannel';
  return justCalls(text) ? 'call' : 'speech';
}




export const INTERJECT = { quietMs: 2000, coolMs: 60_000, activeMs: 3 * 60_000, perTenMin: 4 };


export function gapDue({ now, lastAt = 0, lastOtherAt = 0, offers = [], idle = false }, cfg = INTERJECT) {
  if (!idle || !lastAt || !lastOtherAt) return false;
  if (now - lastAt < cfg.quietMs || now - lastOtherAt > cfg.activeMs) return false;
  const lastOffer = offers.at(-1) ?? 0;
  if (lastOffer >= lastAt || now - lastOffer < cfg.coolMs) return false;
  return offers.filter((t) => now - t < 600_000).length < cfg.perTenMin;
}



export const COLD = { steps: [30_000, 120_000, 300_000], everyMs: 600_000, max: 5 };


export function coldDue({ now, lastAt = 0, lastOtherAt = 0, colds = [], idle = false, others = 0 }, cfg = COLD) {
  if (!idle || !others || !lastAt) return false;
  const k = colds.filter((t) => t > lastOtherAt).length;
  if (k >= cfg.max) return false;
  return now - lastAt >= (k < cfg.steps.length ? cfg.steps[k] : cfg.steps.at(-1) + (k - cfg.steps.length + 1) * cfg.everyMs);
}

export const gapFact = (ms) => `（語音頻道已經安靜 ${ms >= 60_000 ? `${Math.round(ms / 60_000)} 分鐘` : `${Math.max(1, Math.round(ms / 1000))} 秒`}，沒有人在講話。這是程式看到空檔告訴你的；要不要開口、說什麼你決定，不想說就只寫（不說話）。）`;
const WAITING_MAX = 20, PENDING_MAX = 80; 







export const BG_DB = 30, BG_KEEP = 20, BG_MIN = 3;
export function backgroundOf(levels, db) {
  if (levels.length < BG_MIN) return { below: 0, bg: false };
  const s = [...levels].sort((a, b) => a - b);
  const below = s[Math.floor((s.length - 1) * 0.8)] - db;
  return { below, bg: below >= BG_DB };
}


export function peakDb(pcm) {
  let peak = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  return peak ? Math.round(20 * Math.log10(peak / 32768)) : -99;
}


export function rtpStats(s) {
  if (!s?.got) return { pct: 100, back: 0 };
  const expected = ((s.top - s.first + 65536) % 65536) + 1;
  return { pct: Math.min(100, Math.round((100 * s.got) / expected)), back: s.back };
}


export function rtpSeen(s, seq) {
  if (!s.got) { s.first = s.top = seq; } else { const d = (seq - s.top + 65536) % 65536; if (d > 0 && d < 32768) s.top = seq; else s.back += 1; }
  s.got += 1;
}

const clean = (text) => String(text ?? '').replace(/（[^）]*）/g, '').replace(/[\s\p{P}\p{S}]/gu, ''); 


export function splitSaid(text, sec, cps = SAID_CPS) {
  const [t, i] = spokenAt(text, sec, cps);
  return [t.slice(0, i).trim(), t.slice(i).trim()];
}


export function rewindSec(text, sec, cps = SAID_CPS) {
  const [t, i] = spokenAt(text, sec, cps);
  const edge = (ch) => /[\s\p{P}]/u.test(ch);
  if (i === 0 || i >= t.length || edge(t[i]) || edge(t[i - 1])) return null;
  let j = i;
  while (j > 0 && !edge(t[j - 1])) j -= 1;
  return Math.max(0, t.slice(0, j).replace(/[^\p{L}\p{N}]/gu, '').length / cps - 0.15);
}


const lettersOf = (text) => spokenAt(text, 0, 1)[0].replace(/[^\p{L}\p{N}]/gu, '').length;

function spokenAt(text, sec, cps) {
  const t = String(text ?? '').replace(/（[^）]*）|\([^)]*\)|\*[^*]*\*/g, '').trim();
  let n = Math.round(sec * cps), i = 0;
  for (; i < t.length && n > 0; i++) if (/[\p{L}\p{N}]/u.test(t[i])) n -= 1;
  return [t, i];
}


export function clauseWaitMs(text, sec, cps = SAID_CPS, max = CLAUSE_MAX_MS) {
  const [t, i] = spokenAt(text, sec, cps);
  let left = 0; 
  for (let j = i; j < t.length && /[\p{L}\p{N}]/u.test(t[j]); j++) left += 1;
  const ms = Math.round((left / cps) * 1000) + 100;
  return ms > max ? 0 : ms;
}


export function meaningful(text) {
  const t = clean(text);
  if (!t) return false;
  const han = /\p{Script=Han}/u.test(t);
  if (!han && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) return false;
  return han || t.length >= 2;
}




export const VOICE_KEEP_DIR = path.join(BRIDGE_DIR, 'voice-samples');
export function createVoiceKeeper({ dir = VOICE_KEEP_DIR, max = 400, log = () => {} } = {}) {
  let n = -1; 
  return (wav, { text = '', speaker = null } = {}) => {
    try {
      if (n < 0) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); n = fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).length; }
      if (n >= max) return false;
      const file = `${Date.now()}.wav`;
      fs.writeFileSync(path.join(dir, file), wav, { mode: 0o600 });
      fs.appendFileSync(path.join(dir, 'index.jsonl'), `${JSON.stringify({ file, at: new Date().toISOString(), text, sim: speaker?.sim ?? null })}\n`, { mode: 0o600 });
      n += 1;
      if (n === max) log(`🎧 星夢的聲音存滿 ${max} 句了，不再存（${dir}）`);
      return true;
    } catch (e) { log(`🎧 這句聲音沒存成：${e.message}`); return false; }
  };
}



export const VOICE_TIMING_FILE = path.join(BRIDGE_DIR, 'voice-timing.jsonl');
export function createVoiceRecorder({ file = VOICE_TIMING_FILE, maxBytes = 5 * 1024 * 1024 } = {}) {
  return (row) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      try { if (fs.statSync(file).size > maxBytes) fs.renameSync(file, `${file}.1`); } catch { /* 公開版省略內部註記 */ }
      fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`, { mode: 0o600 });
    } catch { /* 公開版省略內部註記 */ }
  };
}

export const VOICE_REQ_FILE = path.join(BRIDGE_DIR, 'voice-channel.json');
export const VOICE_STATE_FILE = path.join(BRIDGE_DIR, 'voice-state.json');



export const TONE_TELL = 5, TONE_GAP_MS = 30 * 60_000;




export const MULTI_MS = 15_000, ASIDE_MAX_MS = 4000; 

export function asideFact(who, ms) {
  return `（頻道裡還有別人在講話：${who} 在星夢這句之前 ${Math.max(1, Math.round(ms / 1000))} 秒說過話；星夢這句沒有叫你的名字。）`;
}

export function toneStreak(run, tone, now = Date.now()) {
  return run?.tone === tone && now - run.at <= TONE_GAP_MS ? { tone, n: run.n + 1, at: now } : { tone, n: 1, at: now };
}

export function toneFact(run, now = Date.now()) {
  return run?.tone && run.n >= TONE_TELL && now - run.at <= TONE_GAP_MS ? `（你在語音頻道已經連續 ${run.n} 句都用（${run.tone}）的語氣念出來。）` : '';
}



export function staleVoiceChannels(client) {
  return [...(client?.guilds?.cache?.values?.() ?? [])].map((g) => g.voiceStates?.cache?.get(client.user?.id)?.channel).filter(Boolean);
}


export function voiceRooms(client, ownerId = '') {
  const rooms = new Map();
  for (const g of client?.guilds?.cache?.values?.() ?? []) {
    for (const [id, vs] of g.voiceStates?.cache ?? []) {
      if (!vs?.channel || id === client.user?.id || vs.member?.user?.bot) continue;
      const k = `「${vs.channel.guild?.name ?? g.name ?? ''}」的「${vs.channel.name}」`;
      rooms.set(k, [...(rooms.get(k) ?? []), id === ownerId ? '星夢' : notOwner(vs.member?.displayName ?? '有人')]);
    }
  }
  return [...rooms].map(([k, names]) => `${k}：${names.join('、')}`);
}





export function watchVoiceJoins(client, { ownerId, tell, inChannel = () => false, people = () => [], now = () => Date.now(), gapMs = JOIN_GAP_MS, quietHours = [3, 6], log = console.log } = {}) {
  const told = new Map(); 
  const onState = (before, after) => {
    const ch = after?.channel;
    if (!ch || before?.channelId === after.channelId || after.id === client.user?.id || after.member?.user?.bot || inChannel()) return;
    const isOwner = after.id === ownerId;
    const name = isOwner ? '星夢' : notOwner(after.member?.displayName ?? '有人');
    if (!isOwner && !people().some((p) => p && name.toLowerCase().includes(String(p).toLowerCase()))) return;
    const t = now(), h = new Date(t).getHours();
    if ((h >= quietHours[0] && h < quietHours[1]) || t - (told.get(ch.id) ?? 0) < gapMs) return;
    told.set(ch.id, t);
    const inside = [...(ch.members?.values?.() ?? [])].filter((m) => !m.user?.bot && m.id !== client.user?.id).map((m) => (m.id === ownerId ? '星夢' : notOwner(m.displayName)));
    log(`🔈 ${name} 進了語音頻道「${ch.name}」，告訴她（她不在頻道裡）`);
    tell(`（Discord：${name}剛進了「${ch.guild?.name ?? ''}」的語音頻道「${ch.name}」，裡面現在有${inside.length ? ` ${inside.join('、')}（${inside.length} 個人）` : '人'}。你不在語音頻道裡；要不要進去你決定。）`);
  };
  client.on?.('voiceStateUpdate', onState);
  return onState;
}


export function ownerVoiceChannel(client, ownerId) {
  for (const g of client.guilds.cache.values()) {
    const ch = g.voiceStates.cache.get(ownerId)?.channel;
    if (ch) return ch;
  }
  return null;
}



export function groupVoiceChannel(guild, botId = '') {
  const people = (c) => [...(c.members?.values?.() ?? [])].filter((m) => !m.user?.bot && m.id !== botId).length;
  return [...(guild?.channels?.cache?.values?.() ?? [])]
    .filter((c) => c.type === ChannelType.GuildVoice && c.joinable !== false)
    .sort((a, b) => people(b) - people(a) || (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0))[0] ?? null;
}






let opusNative = null;
try {
  const req = createRequire(import.meta.url);
  const id = req.resolve('opusscript/build/opusscript_native_wasm.js');
  const factory = req(id);
  req.cache[id].exports = (...args) => (opusNative = factory(...args));
} catch { /* 公開版省略內部註記 */ }
const OPUS_OUT = 5760 * 2 * 2; 


function fixOpusOutput(o) {
  if (!opusNative || !o || typeof o.outPCMPointer !== 'number' || typeof o.delete !== 'function') return;
  const addr = opusNative._malloc(OPUS_OUT * 2);
  if (!addr) return;
  o.outPCM = opusNative.HEAPU16.subarray(addr >> 1, (addr >> 1) + OPUS_OUT);
  const del = o.delete.bind(o);
  o.delete = () => { opusNative._free(addr); del(); };
}



export function opusDecoder() {
  const d = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  fixOpusOutput(d.encoder); 
  const decode = d._decode.bind(d);
  d.skipped = 0;
  d._decode = (buf) => {
    
    
    if (buf.length > 2 && buf[buf.length - 1] === 0xfa && buf[buf.length - 2] === 0xfa) { d.skipped += 1; return Buffer.alloc(0); }
    
    try { return decode(buf); } catch (e) { if (!String(e?.message).startsWith('Decode error')) throw e; d.skipped += 1; return Buffer.alloc(0); }
  };
  return d;
}




const ASKS = /[?？]|[嗎呢]\s*[。.]?$|什麼|為什麼|怎麼|哪|誰|幾|多少|故事|講個|說個|講一個|說一個|講講|說說|想想/;
export function createOpener({ file, rand = Math.random } = {}) {
  return (text) => {
    if (!ASKS.test(String(text ?? '').replace(/（[^）]*）/g, '').trim())) return '';
    let lines = [];
    try { lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim().replace(/^[-*・]\s*/, '')).filter((l) => l && !l.startsWith('#')).slice(0, 8); } catch { return ''; }
    return lines.length ? lines[Math.floor(rand() * lines.length)].slice(0, 40) : '';
  };
}





export function roomTail(rows, room, now = Date.now(), { withinMs = 5 * 60_000, max = 6 } = {}) {
  const place = rows.findLast((r) => r.room === room)?.place;
  if (!place) return [];
  return rows.filter((r) => r.place === place && !String(r.speaker).startsWith('（') && Date.parse(r.at) <= now && now - Date.parse(r.at) <= withinMs)
    .slice(-max).map((r) => `${r.mine ? '你' : r.speaker}：${r.text}`);
}

export function createVoiceChannel(client, ownerId, { log = console.log, join = joinVoiceChannel, stream = speakStream, listen = hearOnce, verify = null, onHeard = () => {}, onPartial = () => {}, react = null, played = null, groupGuild = () => null, roomLines = () => [],
  decoder = opusDecoder, gapMaxMs = GAP_MAX_MS, collectMaxMs = COLLECT_MAX_MS, quietMs = QUIET_MS, keepMs = KEEP_MS, longPauseMs = LONG_PAUSE_MS, summarize = null, worth = null, opener = null, steer: steerOn = true, soloJudge = false, keep = null, record = null, health = voiceHealth, classify = classifyUtterance, interject = null, cold = COLD, gapTickMs = 1000, turn = null, multiMs = MULTI_MS, asideMaxMs = ASIDE_MAX_MS, judge = null, recheckMs = RECHECK_MS } = {}) {
  
  
  let conn = null, player = null, where = '';
  let queue = Promise.resolve();
  const levels = new Map(); 
  let joinNote = ''; 
  let joinRoom = ''; 
  
  const roomFact = (room) => { try { const l = room ? roomLines(room) : []; return l.length ? `（你進來前後那個群最後幾句：${l.join('／')}）` : ''; } catch { return ''; } };
  const ears = new Map(); 
  
  const rtp = new Map();
  let rtpUdp = null;
  
  function watchRtp() {
    const udp = conn?.state?.networking?.state?.udp;
    if (!udp?.on || udp === rtpUdp) return;
    rtpUdp = udp;
    udp.on('message', (msg) => {
      if (!Buffer.isBuffer(msg) || msg.length < 12) return;
      const s = rtp.get(conn?.receiver?.ssrcMap?.get(msg.readUInt32BE(8))?.userId);
      if (s) rtpSeen(s, msg.readUInt16BE(2));
    });
  }
  
  let gen = 0, current = null, cutOff = null;
  
  let roundGen = null, lastCut = null;
  let paused = false, curText = '', held = null; 
  const waiting = []; 
  const talking = () => Boolean(current) || player?.state?.status === AudioPlayerStatus.Playing;
  let burstHeard = false; 
  
  const playedMs = () => (played ? played() : (player?.state?.resource?.playbackDuration ?? 0) + (current?.base ?? 0) * 1000); 
  const audible = () => burstHeard || playedMs() >= HEARD_MIN_MS;
  
  const rec = (row) => { try { record?.(row); } catch { /* 公開版省略內部註記 */ } };
  
  
  const floor = () => {
    if (paused) return 'OVERLAP';
    if (player?.state?.status === AudioPlayerStatus.Playing) return ears.size ? 'OVERLAP' : 'AGENT_SPEAKING';
    return current || busy ? 'AGENT_THINKING' : held ? 'USER_PAUSED' : ears.size ? 'USER_SPEAKING' : 'IDLE';
  };
  let floorWas = 'IDLE';
  
  function mark(force = '') {
    const to = force || floor();
    if (to !== floorWas) { rec({ kind: 'state', from: floorWas, to }); floorWas = to; }
  }
  
  const pace = () => { const n = lettersOf(curText); return current?.audioS > 0 && n ? n / current.audioS : cps; };

  
  let pausedBy = '', pausedAt = 0, pauseTimer = null, halted = false, cutAt = 0; 
  let cps = SAID_CPS; 
  
  
  function pause(who = '星夢', by = '', from = 0, soft = false) {
    if (paused || !talking()) return;
    paused = true; pausedBy = by; pausedAt = Date.now();
    const stop = () => { halted = true; try { player?.pause(true); } catch { /* 公開版省略內部註記 */ } };
    const ms = by && by === ownerId && !soft ? 0 : clauseWaitMs(curText, playedMs() / 1000, pace()); 
    if (ms) pauseTimer = setTimeout(stop, ms); else stop();
    log(`🔈 ${who}開口，汀晚先停住${ms ? `（這一小句講完，約 ${ms} 毫秒後）` : ''}`);
    rec({ kind: 'stop', who, ...(from ? { ms: pausedAt - from + ms } : {}) });
    mark();
  }
  
  function learnPace(text, ms) {
    const n = clean(text).length, v = n / (ms / 1000);
    if (ms >= 1500 && n >= 6 && v > 2 && v < 9) cps = (cps + v) / 2;
  }

  
  function resume(why, by = '') {
    if (!paused || (by && pausedBy && by !== pausedBy)) return;
    if (halted && Date.now() - pausedAt > longPauseMs && talking()) { yieldTurn(why, by); return; } 
    paused = false;
    clearTimeout(pauseTimer); 
    
    const back = halted && current?.replayFrom ? rewindSec(curText, playedMs() / 1000, pace()) : null;
    halted = false;
    let replayed = false;
    if (back != null) {
      try {
        const out = current.replayFrom(back);
        current.base = back;
        player.play(createAudioResource(out, { inputType: StreamType.OggOpus }));
        replayed = true;
      } catch { /* 公開版省略內部註記 */ }
    }
    if (!replayed) { try { player?.unpause(); } catch { /* 公開版省略內部註記 */ } }
    log(`🔈 ${why}，汀晚接著講${replayed ? `（倒回這一小句的開頭，第 ${back.toFixed(1)} 秒）` : ''}`);
    rec({ kind: 'resume', why, heldMs: Date.now() - pausedAt, ...(replayed ? { rewind: back } : {}) });
    mark('RECOVERY'); mark();
  }

  
  function yieldTurn(why, by) {
    const heldMs = Date.now() - pausedAt;
    const [said, rest] = splitSaid(curText, playedMs() / 1000, pace());
    const unsaid = [rest, ...waiting].filter(Boolean).join(' ');
    lastCut = { said, unsaid }; 
    paused = false; halted = false;
    clearTimeout(pauseTimer);
    burstHeard = false;
    gen += 1;
    try { current?.stop(); } catch { /* 公開版省略內部註記 */ }
    current = null;
    try { player?.stop(true); } catch { /* 公開版省略內部註記 */ }
    const who = by ? (by === ownerId ? '星夢' : notOwner(nameOf(by))) : '他';
    log(`🔈 ${why}，但她已經停了 ${(heldMs / 1000).toFixed(1)} 秒：不倒回重講，交給她自己接`);
    rec({ kind: 'yield', why, heldMs, said: said.length, unsaid: unsaid.length });
    mark('INTERRUPTED'); mark();
    pending.push({ who: null, text: '', note: `（你剛講到「${said || '一開口'}」就停下來等${who}講完，停了 ${Math.max(1, Math.round(heldMs / 1000))} 秒${unsaid ? `；後面「${unsaid.slice(0, 80)}」沒講出來` : ''}。要接著講、從哪接、還是不講了，你決定。）`, called: false, wake: true, at: Date.now() });
    pumpLater();
  }

  
  
  function interrupt(who = '星夢') {
    const live = talking();
    if (!live && roundGen === null) return false;
    
    const [said, rest] = live ? splitSaid(curText, playedMs() / 1000, pace()) : ['', ''];
    cutOff = lastCut = { said, unsaid: [rest, ...waiting].filter(Boolean).join(' ') };
    paused = false; halted = false;
    clearTimeout(pauseTimer);
    burstHeard = false;
    gen += 1;
    try { current?.stop(); } catch { /* 公開版省略內部註記 */ }
    current = null;
    try { player?.stop(true); } catch { /* 公開版省略內部註記 */ }
    if (who === '星夢') cutAt = Date.now(); 
    log(`🔈 ${who}真的在講，汀晚停下來（講到「${cutOff.said.slice(-20)}」）`);
    rec({ kind: 'interrupt', who, said: said.length, unsaid: cutOff.unsaid.length });
    mark('INTERRUPTED'); mark();
    return true;
  }

  
  function isBot(userId) {
    const g = client.guilds.cache.get(conn?.joinConfig?.guildId);
    const m = g?.voiceStates?.cache?.get(userId)?.member ?? g?.members?.cache?.get(userId);
    return Boolean(m?.user?.bot ?? client.users?.cache?.get(userId)?.bot);
  }

  
  function nameOf(userId) {
    const g = client.guilds.cache.get(conn?.joinConfig?.guildId);
    const m = g?.voiceStates?.cache?.get(userId)?.member ?? g?.members?.cache?.get(userId);
    return m?.displayName ?? client.users?.cache?.get(userId)?.username ?? '頻道裡的人';
  }

  
  function memberNames() {
    const g = client.guilds.cache.get(conn?.joinConfig?.guildId);
    const out = [];
    for (const [id, vs] of g?.voiceStates?.cache ?? []) {
      if (id !== client.user?.id && (vs?.channelId ?? vs?.channel?.id) === conn?.joinConfig?.channelId && vs?.member?.displayName) out.push(vs.member.displayName);
    }
    return out;
  }

  
  async function checkVoice(pcm) {
    try {
      const v = await verify(pcm48kStereoToWav16k(pcm));
      if (v?.owner === false) resume(`有聲音但不像星夢（相似度 ${v.sim}）`);
    } catch (e) { log(`🔈 比聲紋失敗（${e.message}），等他講完再決定`); }
  }

  
  
  
  
  
  let busy = false, waitTimer = null;
  let other = { at: 0, who: '' }; 
  
  const asideOf = (text, now = Date.now()) => (multiMs > 0 && other.at && now - other.at <= multiMs && !CALLS_HER.test(text) ? { who: other.who, ms: now - other.at } : null);
  let timing = null; 
  const pending = [];
  const pumpLater = () => pump().catch((e) => { log(`🎧 沒送成：${e.message}`); rec({ kind: 'error', what: 'deliver', note: String(e?.message ?? e).slice(0, 80) }); });
  
  let failTold = 0;
  function listenFailed(who, err) {
    const now = Date.now();
    if (now - failTold < 60_000) return;
    failTold = now;
    const why = /fetch failed|ECONNREFUSED|abort/i.test(String(err?.message ?? err)) ? '語音服務連不上（沒開或剛重開還在載入）' : '語音服務出錯';
    pending.push({ who: null, text: '', note: `（語音頻道：${who}剛才講了話，但${why}，沒聽寫成字，你不知道他講了什麼。這一分鐘內再聽不成不會再說。）`, called: false, wake: true, at: now });
    pumpLater();
  }
  
  let gapTimer = null;
  const offers = []; 
  const colds = []; 
  let lastOtherAt = 0; 
  function checkGap() {
    const cfg = typeof interject === 'function' ? interject() : interject;
    if (!cfg || !conn) return;
    const now = Date.now();
    const lastAt = recent.at(-1)?.at ?? 0;
    const idle = !busy && !talking() && !paused && !ears.size && !held && !pending.some((l) => l.wake);
    if (gapDue({ now, lastAt, lastOtherAt: recent.findLast((l) => l.speaker !== '汀晚')?.at ?? 0, offers, idle }, cfg)) {
      offers.push(now); if (offers.length > 20) offers.shift();
      log(`🎧 頻道安靜了 ${Math.round((now - lastAt) / 1000)} 秒，告訴她有空檔（要不要開口她決定）`);
      rec({ kind: 'gap', quietMs: now - lastAt });
      pending.push({ who: null, text: '', gap: now - lastAt, offer: true, called: false, wake: true, at: now }); 
      pumpLater();
      return;
    }
    if (!coldDue({ now, lastAt, lastOtherAt, colds, idle, others: memberNames().length }, cold)) return;
    colds.push(now); if (colds.length > 20) colds.shift();
    log(`🎧 頻道冷場 ${Math.round((now - lastAt) / 1000)} 秒（別人上次講話之後第 ${colds.filter((t) => t > lastOtherAt).length} 次），告訴她（要不要開口、說什麼她決定）`);
    rec({ kind: 'cold', quietMs: now - lastAt });
    pending.push({ who: null, text: '', gap: now - lastAt, offer: true, cold: true, called: false, wake: true, at: now }); 
    pumpLater();
  }
  
  let recheckTimer = null;
  function recheckLater() {
    clearTimeout(recheckTimer);
    recheckTimer = setTimeout(() => {
      if (!conn || busy || talking() || paused || ears.size || held || pending.some((l) => l.wake) || !pending.some((l) => l.judged)) return;
      pending.push({ who: null, text: '', gap: Date.now() - (recent.at(-1)?.at ?? 0), called: false, wake: true, at: Date.now() });
      pumpLater();
    }, recheckMs);
    recheckTimer.unref?.();
  }
  const recent = []; 
  let topic = { text: '', at: 0 }, fresh = 0, topicBusy = false, topicGiven = 0; 
  
  function remember(speaker, text) {
    const now = Date.now();
    recent.push({ speaker, text: String(text ?? '').replace(/（[^）]*）/g, '').trim(), at: now });
    if (speaker !== '汀晚') lastOtherAt = now;
    while (recent.length > TOPIC_LINES || (recent.length && now - recent[0].at > TOPIC_WINDOW_MS)) recent.shift();
    fresh += 1;
    if (!summarize || topicBusy || fresh < TOPIC_EVERY || now - topic.at < TOPIC_GAP_MS) return;
    topicBusy = true; fresh = 0;
    Promise.resolve().then(() => summarize(recent.map((l) => ({ speaker: l.speaker, text: l.text })))).then((sum) => {
      if (sum) { topic = { text: String(sum).slice(0, 300), at: Date.now() }; log(`🎧 這幾分鐘在聊：${topic.text.slice(0, 80)}`); }
    }).catch(() => {}).finally(() => { topicBusy = false; });
  }

  
  
  function deliver(line) {
    const called = Boolean(line.who) && CALLS_HER.test(line.text);
    let wake = true;
    if (line.who && !called && worth) { try { wake = worth({ speaker: line.who, text: line.text }) !== false; } catch (e) { log(`🎧 叫不叫她判斷不了（${e.message}），照叫`); } }
    const now = Date.now();
    remember(line.who ?? '星夢', line.text);
    pending.push({ ...line, called, wake, at: now });
    while (pending.length > PENDING_MAX) pending.shift(); 
    while (!pending[0].wake && ((!wake && pending.length > BACKLOG_MAX) || now - pending[0].at > BACKLOG_MS)) pending.shift();
    if (!wake) log(`🎧 ${line.who} 這句沒碰到她設的條件，先收著不叫她：${line.text.slice(0, 40)}`);
    return pump();
  }
  
  function holdMs() {
    const wakes = pending.filter((l) => l.wake);
    if (!wakes.length) return Infinity;
    if (wakes.some((l) => !l.who && !l.aside)) return 0;
    const aside = wakes.some((l) => !l.who); 
    if (!aside && wakes.length === 1 && !ears.size) return 0;
    const now = Date.now();
    const most = wakes.some((l) => l.called) ? gapMaxMs : collectMaxMs;
    const cap = (aside ? Math.min(most, asideMaxMs) : most) - (now - wakes[0].at);
    const quiet = ears.size ? quietMs : quietMs - (now - pending.at(-1).at);
    return Math.max(0, Math.min(cap, quiet));
  }
  
  
  async function batchText(batch) {
    if (batch.length === 1) return { text: batch[0].text, many: false };
    
    const newest = batch.filter((l) => l.text).length > 1 ? batch.findLast((l) => l.wake && l.text) : null;
    const line = (l) => `${l === newest ? '（最新這句）' : ''}${l.who ?? '星夢'}：${l.text}`;
    const chatter = batch.filter((l) => l.who && !l.called);
    const sum = summarize && chatter.length >= DIGEST_MIN ? await Promise.resolve(summarize(chatter.map((l) => ({ speaker: l.who, text: l.text })))).catch(() => '') : '';
    if (!sum) return { text: batch.map(line).join('\n'), many: true };
    log(`🎧 ${chatter.length} 句整理成：${sum.slice(0, 80)}`);
    const hm = (at) => new Date(at).toTimeString().slice(0, 5);
    return { text: [`（整理）${hm(chatter[0].at)}～${hm(chatter.at(-1).at)} 頻道裡有 ${chatter.length} 句沒叫到你的話，整理成幾句（不是原話）：${sum}`, ...batch.filter((l) => !chatter.includes(l)).map(line)].join('\n'), many: true };
  }
  
  
  
  
  
  let roundSeq = 0, steering = false, curRound = null; const superseded = new Map(); 
  const steerable = () => steerOn && busy && !steering && curRound !== null && gen !== curRound.gen && pending.some((l) => l.wake && !l.who && l.text);
  
  const othersNear = (now = Date.now()) => recent.some((l) => l.speaker !== '星夢' && l.speaker !== '汀晚' && now - l.at < MULTI_MS);
  async function pump() {
    const steer = steerable();
    if ((busy && !steer) || !pending.length) return;
    clearTimeout(waitTimer);
    const wait = steer ? 0 : holdMs();
    if (wait === Infinity) return;
    if (wait > 0) { waitTimer = setTimeout(pumpLater, wait); return; }
    if (steer && curRound) superseded.set(curRound.id, curRound.gen);
    busy = true; steering = steer; const my = ++roundSeq; mark();
    if (steer) log('🎧 她這一輪被星夢打斷了：新的話不等這輪結束，直接插進去讓她重想');
    try { round: { 
      const batch = pending.splice(0);
      const gap = batch.find((l) => l.gap); 
      if (gap && batch.length > 1) batch.splice(batch.indexOf(gap), 1); 
      const note = batch.find((l) => l.note)?.note ?? ''; 
      if (note && batch.length > 1) batch.splice(batch.findIndex((l) => l.note), 1);
      
      
      
      let sense = '';
      const newLines = batch.filter((l) => l.text && !l.judged);
      
      
      const ownerOnly = !soloJudge && newLines.length > 0 && newLines.every((l) => !l.who) && !othersNear();
      if (judge && !steer && !ownerOnly && !note && !batch.some((l) => l.reacted) && !gap?.offer && !newLines.some((l) => CALLS_HER.test(l.text))) {
        const t0 = Date.now();
        const from = newLines[0]?.at ?? Infinity;
        const j = await Promise.resolve(judge({ recent: recent.filter((l) => l.at < from).map(({ speaker, text }) => ({ speaker, text })), heard: newLines.map((l) => ({ speaker: l.who ?? '星夢', text: l.text })), quietMs: gap?.gap ?? 0 })).catch(() => null);
        if (j) rec({ kind: 'judge', wake: j.wake, ms: Date.now() - t0 });
        if (j && !j.wake) {
          log(`🎧 潛意識聽了，不叫她（${Date.now() - t0} 毫秒）：${(newLines.map((l) => l.text).join('｜') || `安靜 ${Math.round((gap?.gap ?? 0) / 1000)} 秒`).slice(0, 60)}`);
          pending.unshift(...batch.filter((l) => l.text).map((l) => ({ ...l, wake: false, judged: true })));
          if (!gap && newLines.length) recheckLater();
          break round;
        }
        if (j?.facts) { sense = `（潛意識：${j.facts}）`; log(`🎧 潛意識叫她（${Date.now() - t0} 毫秒）：${j.facts.slice(0, 60)}`); }
      }
      const last = batch.at(-1);
      const interrupted = batch.find((l) => l.interrupted?.said || l.interrupted?.unsaid)?.interrupted ?? null; 
      const { text, many } = await batchText(batch);
      
      let opened = '';
      if (opener && !many && !batch[0].reacted && !batch[0].aside && !talking()) {
        try { opened = String(opener(batch[0].text) ?? '').trim(); } catch { opened = ''; }
        if (opened) { log(`🔈 汀晚先出一句：${opened}`); speak(opened, '', openerVoice(opened)).catch(() => {}); }
      }
      timing = last.t && !gap ? { ...last.t, ask: Date.now(), who: many ? '大家' : last.who ?? '星夢' } : null;
      if (!steer) roundGen = gen;
      curRound = { id: my, gen }; steering = false;
      const side = batch.find((l) => !l.who && l.aside)?.aside;
      
      const newTopic = topic.text && Date.now() - topic.at < TOPIC_KEEP_MS && topic.at > topicGiven;
      if (newTopic) topicGiven = topic.at;
      const joined = joinNote && joinNote + roomFact(joinRoom);
      const about = { ...(gap?.cold ? { cold: true } : {}), ...(newTopic ? { topic: topic.text } : {}), ...((sense || joined || note || gap || side) ? { aside: [joined, sense, note, gap ? gapFact(gap.gap) : side ? asideFact(side.who, side.ms) : ''].filter(Boolean).join('') } : {}) };
      joinNote = '';
      if (many) await onHeard(text, { interrupted, who: null, many: true, ...about });
      else await onHeard(text, { interrupted, who: batch[0].who, ...(batch[0].reacted ? { reacted: batch[0].reacted } : {}), ...(opened ? { opened } : {}), ...about });
    } } finally { superseded.delete(my); if (my === roundSeq) { busy = false; roundGen = null; curRound = null; steering = false; } mark(); }
    return pump(); 
  }
  
  const openers = new Map();
  function openerVoice(text) {
    const kept = openers.get(text);
    if (kept) return { stream: Readable.from([kept]), done: Promise.resolve({ ok: true }), stop() {} };
    const s = stream(text);
    if (!s?.stream) return s;
    const chunks = [], out = new PassThrough();
    let ok = false, ended = false;
    const keep = () => { if (ok && ended && openers.size < 16) openers.set(text, Buffer.concat(chunks)); };
    s.stream.on('data', (c) => chunks.push(c));
    s.stream.once('end', () => { ended = true; keep(); });
    s.stream.pipe(out);
    Promise.resolve(s.done).then((r) => { ok = r?.ok === true; keep(); }).catch(() => {});
    return { stream: out, done: s.done, stop: () => s.stop?.() };
  }

  
  const sec = (ms) => (Math.max(0, ms) / 1000).toFixed(2);
  function logTiming(tm) {
    const now = Date.now();
    log(`⏱ ${tm.who}講完到她出聲 ${sec(tm.silence + now - tm.end)} 秒：判定講完 ${sec(tm.silence)}｜聽寫 ${sec(tm.text - tm.end)}｜等她有空、別人講完 ${sec(tm.ask - tm.text)}｜她想第一句 ${sec(tm.say - tm.ask)}｜等空檔和合成第一聲 ${sec(now - tm.say)}`);
    rec({ kind: 'turn', who: tm.who, total: tm.silence + now - tm.end, silence: tm.silence, stt: tm.text - tm.end, wait: tm.ask - tm.text, think: tm.say - tm.ask, tts: now - tm.say });
  }

  
  async function send(text, first = null, t = null) {
    const interrupted = cutOff;
    cutOff = null;
    
    const aside = asideOf(text);
    const reacted = first && !busy && !aside ? first.text : '';
    if (reacted) { log(`🔈 汀晚邊聽邊先出聲：${reacted.slice(0, 40)}`); speak(first.text, '', first.s).catch(() => {}); } else { try { first?.s.stop(); } catch { /* 公開版省略內部註記 */ } }
    if (aside) log(`🎧 ${aside.who} 剛說過話、星夢這句沒叫她：先收著，等大家安靜再給她`);
    await deliver({ who: null, text, interrupted, t, ...(reacted ? { reacted } : {}), ...(aside ? { aside } : {}) });
  }

  
  
  async function ownerSaid(text, r, first = null, t = null) {
    const drop = () => { try { first?.s.stop(); } catch { /* 公開版省略內部註記 */ } };
    
    
    if (meaningful(text) && r?.speaker?.owner === false && !(paused || talking())) {
      unlike += 1;
      if (unlike >= UNLIKE_MAX) { if (unlike === UNLIKE_MAX) log(`🎧 星夢那邊連續 ${UNLIKE_MAX} 句都不像他，聲紋可能錄壞了：先照收（請重錄聲紋）`); r = { ...r, speaker: null }; }
    } else if (r?.speaker?.owner === true) unlike = 0;
    if (!meaningful(text) || r?.speaker?.owner === false) {
      if (text) log(r?.speaker?.owner === false ? `🎧 星夢那邊的聲音不像他（相似度 ${r.speaker.sim}），不送：${text.slice(0, 40)}` : `🎧 星夢那邊像雜音，不送：${text.slice(0, 40)}`);
      drop();
      resume('剛才不是星夢在講話');
      if (held) { clearTimeout(held.timer); const h = held; held = null; await send(h.text, null, h.t); }
      return;
    }
    const kind = classify(text); 
    if (paused || talking() || roundGen !== null) rec({ kind: 'class', class: kind });
    if ((paused || talking()) && kind === 'backchannel') { drop(); resume(`星夢只是附和「${text}」`); return; }
    
    
    
    if (paused || talking() || roundGen !== null) {
      drop(); first = null;
      
      if (asideOf(text) && !(paused && Date.now() - pausedAt > keepMs) && !(kind === 'correction' && audible())) { 
        log('🔈 星夢這句沒叫她（頻道裡別人剛說過話），不打斷她');
        if (audible()) resumeWhenQuiet('星夢講完了、沒有叫她', ownerId).catch(() => {}); else resume('她還沒出聲');
      } else if (audible() || kind !== 'call') interrupt();
      else { log('🔈 她還沒出聲，星夢這句不算打斷：她的話照講'); resume('她還沒出聲'); }
    }
    if (held) { clearTimeout(held.timer); text = `${held.text} ${text}`; held = null; rec({ kind: 'hold-merged' }); } 
    if (stillTalking(text, t?.turn)) {
      if (!UNFINISHED.test(clean(text))) log(`🎧 判斷模型說星夢還沒講完（講完的機率 ${t.turn}），多等一下`);
      drop();
      rec({ kind: 'hold', prob: t?.turn ?? null }); 
      held = { text, t, timer: setTimeout(() => { const h = held; held = null; rec({ kind: 'hold-timeout' }); send(h.text, null, h.t).catch((e) => log(`🎧 沒送成：${e.message}`)); }, HOLD_MS) };
      mark();
      return;
    }
    await send(text, first, t);
  }

  
  
  async function quietGap(whilePaused = false) {
    let start = Date.now(), quietAt = null;
    for (;;) {
      const waitHim = paused && !whilePaused;
      if (waitHim) start = Date.now();
      const busy = waitHim || [...(conn?.receiver.speaking.users.keys() ?? [])].some((id) => id !== client.user?.id);
      quietAt = busy ? null : (quietAt ?? Date.now());
      if (quietAt && Date.now() - quietAt >= GAP_MS) return;
      if (Date.now() - start >= gapMaxMs) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  
  async function resumeWhenQuiet(why, by) {
    if (!paused || (by && pausedBy && by !== pausedBy)) return;
    const mine = gen;
    await quietGap(true);
    if (mine === gen) resume(why, by);
  }

  let unlike = 0; 
  let primed = null; 
  
  async function partial(pcm, ear) {
    try {
      const r = await listen(pcm48kStereoToWav16k(pcm));
      const text = typeof r === 'string' ? r : String(r?.text ?? '');
      if (!meaningful(text)) return;
      await onPartial(text);
      
      if (!react || ear.over) return;
      const said = String(await react(text) ?? '').trim();
      if (said && !ear.over) primed = { text: said, s: stream(said) }; 
    } catch { /* 公開版省略內部註記 */ }
  }

  
  function hear(userId) {
    if (!conn) return null;
    if (ears.has(userId)) return ears.get(userId);
    let dec;
    try { dec = decoder(); } catch (e) { log(`🎧 解碼器開不起來，這句收不到：${e.message}`); return null; } 
    const ear = { check: false };
    const whoIs = { who: { id: userId, name: nameOf(userId), key: `${userId}-${Date.now()}`, names: memberNames() } }; 
    ears.set(userId, ear); mark();
    const isOwner = userId === ownerId;
    const silence = !isOwner ? SILENCE_OTHERS_MS : talking() ? SILENCE_TALKING_MS : SILENCE_MS;
    const opus = conn.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: silence } });
    const net0 = { got: 0, back: 0 }; rtp.set(userId, net0); watchRtp(); 
    const chunks = [];
    let bytes = 0, done = false;
    ear.sofar = () => Buffer.concat(chunks); 
    let early = null, pre = null; 
    
    const finish = async () => {
      if (done) return;
      done = true; ears.delete(userId);
      mark();
      try { await wrapUp(Date.now()); } finally { pumpLater(); mark(); }
    };
    const wrapUp = async (end) => {
      clearTimeout(pre);
      ear.over = true;
      const first = isOwner ? primed : null; 
      if (isOwner) primed = null;
      if (dec.skipped) log(`🎧 ${nameOf(userId)} 那句有 ${dec.skipped} 塊聲音壞掉，跳過那幾塊照收`);
      const pcm = Buffer.concat(chunks);
      if (pcm.length / 4 / 48000 < MIN_S) { if (isOwner) await ownerSaid('', null, first); else resume('剛才不是在講話', userId); return; }
      
      const turnP = isOwner && turn ? Promise.resolve().then(() => turn(pcm48kStereoToWav16k(pcm))).catch(() => null) : null;
      const net = rtpStats(net0); if (rtp.get(userId) === net0) rtp.delete(userId); 
      const db = peakDb(pcm);
      const vol = `${(pcm.length / 4 / 48000).toFixed(1)} 秒、最大音量 ${db} dB、封包收到 ${net.pct}%${net.back ? `、晚到 ${net.back} 個` : ''}`;
      if (isOwner && (net.pct < 97 || net.back)) log(`🎧 星夢這句網路不穩（${vol}）`);
      try {
        let r = early && early.n === chunks.length ? await early.p : null; 
        if (r == null) r = await listen(pcm48kStereoToWav16k(pcm), whoIs);
        const text = typeof r === 'string' ? r : String(r?.text ?? '');
        const t = { end, text: Date.now(), silence, ...(turnP ? { turn: await turnP } : {}) };
        if (isOwner) {
          
          if (keep && r?.speaker?.owner !== false) keep(pcm48kStereoToWav16k(pcm), { text, speaker: r?.speaker ?? null });
          return await ownerSaid(text, r, first, t);
        }
        
        const voice = typeof r === 'object' && r?.voice?.label ? `（${r.voice.label}）` : '';
        const who = `${notOwner(nameOf(userId))}${voice}`;
        log(`🎧 ${who} 這句（${vol}）：${text ? text.slice(0, 40) : '聽不出字'}`);
        if (!meaningful(text)) { log(`🎧 ${who} 那邊像雜音，不送：${text.slice(0, 40)}`); resume(`剛才 ${who} 不是在講話`, userId); return; }
        const lv = levels.get(userId) ?? [];
        lv.push(db); if (lv.length > BG_KEEP) lv.shift(); levels.set(userId, lv);
        const bg = backgroundOf(lv, db);
        if (bg.bg) { log(`🎧 ${who} 這句比他平常講話小 ${bg.below} dB，像背景聲，不送：${text.slice(0, 40)}`); rec({ kind: 'background', below: bg.below }); resume(`剛才 ${who} 那邊是背景聲`, userId); return; }
        if (isBackchannel(text)) { log(`🎧 ${who} 只是附和，不送：${text.slice(0, 40)}`); resume(`${who} 只是附和`, userId); return; } 
        
        
        
        let interrupted = null;
        if (!isBot(userId) && (paused || talking())) {
          if (!audible()) { log(`🔈 她還沒出聲，${who} 這句不算打斷：她的話照講`); resume('她還沒出聲', userId); }
          else if (CALLS_HER.test(text) || (paused && Date.now() - pausedAt > keepMs)) { if (interrupt(who)) { interrupted = cutOff; cutOff = null; } }
          else resumeWhenQuiet(`${who} 講完了、不是在叫她`, userId).catch(() => {});
        }
        other = { at: Date.now(), who };
        await deliver({ who, text, interrupted, t });
      } catch (e) { log(`🎧 沒聽成：${e.message}`); rec({ kind: 'error', what: 'listen', note: String(e?.message ?? e).slice(0, 80) }); listenFailed(isOwner ? '星夢' : notOwner(nameOf(userId)), e); try { first?.s.stop(); } catch { /* 公開版省略內部註記 */ } resume('沒聽成', isOwner ? '' : userId); }
    };
    dec.on('data', (c) => {
      if (bytes < MAX_S * 48000 * 4) { chunks.push(c); bytes += c.length; }
      clearTimeout(pre); 
      pre = setTimeout(() => {
        if (done || bytes / 4 / 48000 < MIN_S) return;
        early = { n: chunks.length, p: Promise.resolve().then(() => listen(pcm48kStereoToWav16k(Buffer.concat(chunks)), whoIs)).catch(() => null) };
        
        const mine = early;
        if (isOwner) mine.p.then((r) => {
          if (r == null || early !== mine || mine.n !== chunks.length || !paused || pausedBy !== userId) return;
          const said = typeof r === 'string' ? r : String(r?.text ?? '');
          if (['noise', 'backchannel'].includes(classify(said))) resume('星夢只是附和或雜音', userId);
        });
      }, EARLY_MS);
      if (ear.check && bytes >= CHECK_S * 48000 * 4) { ear.check = false; checkVoice(Buffer.concat(chunks)); }
      if (isOwner && !ear.part && bytes >= PART_S * 48000 * 4) { ear.part = true; partial(Buffer.concat(chunks), ear); }
    });
    dec.once('end', finish);
    dec.once('error', (e) => { log(`🎧 解碼出錯：${e.message}`); finish(); });
    opus.once('error', () => finish());
    opus.pipe(dec);
    return ear;
  }

  
  function leave() {
    if (!conn) {
      
      const stale = staleVoiceChannels(client);
      for (const ch of stale) { try { ch.guild.shard.send({ op: 4, d: { guild_id: ch.guild.id, channel_id: null, self_mute: false, self_deaf: false } }); } catch { /* 公開版省略內部註記 */ } }
      return stale.length ? { ok: true, note: `離開了（Discord 重開前的連線還掛在 ${stale.map((c) => `${c.guild.name} 的「${c.name}」`).join('、')}，清掉了）。` } : { ok: true, note: '你本來就不在語音頻道。' };
    }
    if (held) { clearTimeout(held.timer); held = null; }
    
    
    ears.clear();
    pumpLater(); 
    try { primed?.s.stop(); } catch { /* 公開版省略內部註記 */ }
    clearInterval(gapTimer); offers.length = 0; clearTimeout(recheckTimer);
    primed = null; unlike = 0; other = { at: 0, who: '' };
    recent.length = 0; topic = { text: '', at: 0 }; fresh = 0; 
    try { player?.stop(true); conn.destroy(); } catch { /* 公開版省略內部註記 */ }
    const was = where;
    conn = null; player = null; where = ''; joinNote = '';
    log(`🔈 汀晚離開語音頻道 ${was}`);
    return { ok: true, note: `離開 ${was} 了。` };
  }

  
  
  
  
  async function enter(room = '', how = room ? '群組那段的你用 voice_channel 進了' : '') {
    const owner = ownerVoiceChannel(client, ownerId);
    const g = owner ? null : (client.channels?.cache?.get(/^dc:(\d+)$/.exec(room)?.[1])?.guild ?? groupGuild());
    const ch = owner ?? groupVoiceChannel(g, client.user?.id);
    if (!ch) return { ok: false, note: g ? `星夢現在不在語音頻道，群組聊天那個伺服器（${g.name}）也沒有進得去的語音頻道。` : '星夢現在不在任何語音頻道，進不去。' };
    if (conn && ch.id === conn.joinConfig.channelId) return { ok: true, note: `你已經在 ${where} 了。` };
    if (conn) leave();
    const c = join({ channelId: ch.id, guildId: ch.guild.id, adapterCreator: ch.guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
    try {
      await entersState(c, VoiceConnectionStatus.Ready, 20_000);
    } catch (e) {
      try { c.destroy(); } catch { /* 公開版省略內部註記 */ }
      return { ok: false, note: `連不上語音頻道（${String(e?.message ?? e).slice(0, 80)}；機器人要有「連接」和「說話」權限）。` };
    }
    conn = c;
    where = `${ch.guild.name} 的「${ch.name}」`;
    joinNote = how ? `（${new Date().toTimeString().slice(0, 5)} ${how}這個語音頻道（${where}），你現在人在裡面。）` : '';
    joinRoom = how ? room : '';
    player = createAudioPlayer({ behaviors: PLAYER_BEHAVIORS });
    conn.subscribe(player);
    
    
    conn.receiver.speaking.on('start', (userId) => {
      if (userId === client.user?.id) return;
      const ear = hear(userId);
      const isOwner = userId === ownerId;
      if (isOwner && held) clearTimeout(held.timer); 
      if (!talking() || (!isOwner && isBot(userId))) return;
      if (isOwner && verify && ear) ear.check = true;
      const since = conn?.receiver.speaking.users.get(userId); 
      const who = isOwner ? '星夢' : notOwner(nameOf(userId));
      const startedAt = Date.now();
      const still = () => { const now = conn?.receiver.speaking.users; return Boolean(now?.has(userId) && now.get(userId) === since); };
      const crowd = isOwner && multiMs > 0 && other.at && startedAt - other.at <= multiMs; 
      
      if (isOwner && !crowd) setTimeout(() => {
        if (!still() || !audible() || paused) return;
        const pcm = ear?.sofar?.();
        if (pcm?.length && peakDb(pcm) >= OWNER_FAST_DB) pause(who, userId, startedAt);
      }, OWNER_FAST_MS);
      
      
      
      setTimeout(async () => {
        if (!still() || !audible()) return;
        try {
          const pcm = ear?.sofar?.();
          if (pcm && pcm.length / 4 / 48000 >= MIN_S) {
            const r = await listen(pcm48kStereoToWav16k(pcm));
            const said = typeof r === 'string' ? r : String(r?.text ?? '');
            if (['noise', 'backchannel'].includes(classify(said))) { log(`🔈 ${who}那邊是雜音或附和，汀晚不停`); resume(`${who}那邊是雜音或附和`, userId); return; } 
          }
        } catch { /* 公開版省略內部註記 */ }
        if (still() || ears.has(userId)) pause(who, userId, startedAt, crowd);
      }, isOwner && !crowd ? OWNER_PAUSE_MS : PAUSE_MS);
    });
    
    conn.on(VoiceConnectionStatus.Disconnected, async () => {
      try { await Promise.race([entersState(conn, VoiceConnectionStatus.Signalling, 5_000), entersState(conn, VoiceConnectionStatus.Connecting, 5_000)]); } catch { leave(); }
    });
    clearInterval(gapTimer); gapTimer = setInterval(checkGap, gapTickMs); gapTimer.unref?.();
    colds.length = 0; lastOtherAt = 0; 
    log(`🔈 汀晚進了語音頻道 ${where}`);
    
    const h = await Promise.resolve(health?.()).catch(() => null) ?? { listen: true, speak: true };
    const down = !h.listen ? '但語音服務現在連不上（沒開或剛重開還在載入，約 15 秒～2 分鐘）：他們講的話你現在聽不到，你寫的字會改成文字發出去。' : !h.speak ? '但語音服務的合成還在開（剛重開，約 1～2 分鐘）：他們講的話你聽得到，你寫的字暫時會改成文字發出去。' : '';
    if (down) log(`🔈 進頻道時語音服務${h.listen ? '合成還在開' : '連不上'}，照實告訴她`);
    return { ok: true, note: `進了 ${where}。${down || '這裡的人說的話你聽得到（會標「（語音頻道）」，不是星夢的會標名字）；你回他們的話會直接在這裡講出來。'}` };
  }

  
  async function handle(action, room = '', how) {
    if (action === 'join') return enter(room, how);
    if (action === 'leave') return leave();
    if (action === 'status') { 
      const rooms = voiceRooms(client, ownerId);
      return { ok: true, note: `${conn ? `你在 ${where}。` : '你不在語音頻道。'}${rooms.length ? `現在有人的語音頻道：${rooms.join('；')}。` : '現在每個語音頻道都沒有人。'}` };
    }
    return { ok: false, note: `不認得的動作：${action}` };
  }

  
  
  
  
  function speak(text, tone = '', made = null, round = null) {
    const mine = gen;
    const cut = { ok: false, interrupted: true, note: '被星夢打斷了' };
    
    
    const stale = round != null ? !curRound || round !== curRound.id || gen !== curRound.gen : (roundGen !== null && gen !== roundGen) || superseded.size > 0;
    if (!made && stale) {
      if (lastCut) lastCut.unsaid = [lastCut.unsaid, text].filter(Boolean).join(' ');
      log(`🔈 被星夢打斷之後才生成的，不念：${text.slice(0, 40)}`);
      return Promise.resolve(cut);
    }
    if (waiting.length >= WAITING_MAX) { 
      try { made?.stop(); } catch { /* 公開版省略內部註記 */ }
      log(`🔈 排隊要講的已經有 ${WAITING_MAX} 句，這句沒講：${text.slice(0, 40)}`);
      rec({ kind: 'error', what: 'queue-full' });
      return Promise.resolve({ ok: false, note: `排隊要講的已經有 ${WAITING_MAX} 句，這句沒講。` });
    }
    const tm = !made && timing && !timing.say && Date.now() - timing.ask < 60_000 ? timing : null; 
    if (tm) tm.say = Date.now();
    waiting.push(text);
    const run = async () => {
      waiting.splice(waiting.indexOf(text), 1);
      if (mine !== gen || !conn || !player) { try { made?.stop(); } catch { /* 公開版省略內部註記 */ } }
      if (mine !== gen) return cut;
      if (!conn || !player) return { ok: false, note: '不在語音頻道。' };
      const s = made ?? stream(text, tone ? { tone } : undefined); 
      current = s; curText = text;
      const afterCut = cutAt && Date.now() - cutAt < AFTER_CUT_MS; 
      cutAt = 0;
      if (!made && !afterCut) await quietGap();
      if (mine !== gen) return cut;
      
      if (!conn || !player) { try { s?.stop?.(); } catch { /* 公開版省略內部註記 */ } if (current === s) current = null; return { ok: false, note: '不在語音頻道。' }; }
      const res = createAudioResource(s.stream, { inputType: StreamType.OggOpus });
      player.play(res);
      mark();
      if (tm) s.stream.once('data', () => logTiming(tm)); 
      s.stream.once('data', () => setTimeout(mark, 50)); 
      const r = await s.done;
      if (mine === gen && r.ok) await entersState(player, AudioPlayerStatus.Idle, 10 * 60_000).catch(() => {});
      else if (mine === gen) player.stop(true);
      if (mine === gen && r.ok) { remember('汀晚', text); if (!s.base) learnPace(text, res.playbackDuration); } 
      burstHeard = mine === gen && r.ok && waiting.length > 0; 
      if (current === s) current = null;
      if (mine === gen && !r.ok) rec({ kind: 'error', what: 'tts', note: String(r.note ?? '').slice(0, 80) });
      mark();
      return mine !== gen ? cut : r;
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  
  return { handle, speak, leave, interrupt, pause, resume, floor, inChannel: () => Boolean(conn), currentRound: () => curRound?.id ?? null };
}


export function watchVoiceRequests(vc, { reqFile = VOICE_REQ_FILE, stateFile = VOICE_STATE_FILE, everyMs = 1000, log = console.log } = {}) {
  const read = () => { try { return JSON.parse(fs.readFileSync(reqFile, 'utf8')); } catch { return null; } };
  let last = read()?.id ?? '';
  let busy = false;
  const timer = setInterval(async () => {
    const req = read();
    if (busy || !req?.id || req.id === last) return;
    busy = true; last = req.id;
    let r;
    try { r = await vc.handle(req.action, typeof req.room === 'string' ? req.room : ''); } catch (e) { r = { ok: false, note: String(e?.message ?? e).slice(0, 120) }; }
    try { fs.writeFileSync(stateFile, JSON.stringify({ id: req.id, ...r, at: new Date().toISOString() }), { mode: 0o600 }); } catch (e) { log(`🔈 語音頻道狀態寫不了：${e.message}`); }
    busy = false;
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
