





import { askFish, burstGap, callNames, drainOutbox, failedNote, fishParts, FISH_GROUP_OUTBOX_FILE, FISH_OUTBOX_FILE, tellGroup } from './providers/fish-bridge.js';
import { connectGateway, makeApi, REPLY, replyTickets, sendC2C, sendGroup, tokenKeeper, botToBridge } from './providers/qqbot.js';
import { fetchMedia } from './providers/discord-media.js';
import { autoPick, picked, readStatus, writeStatus } from './providers/bridges.js';

const env = process.env;
const appId = String(env.QQBOT_APP_ID ?? '').trim(), secret = String(env.QQBOT_APP_SECRET ?? '').trim();
const list = (v) => String(v ?? '').split(/[,，\s]+/).filter(Boolean);

const owners = () => picked('qqbot', 'owners', list(env.QQBOT_OWNER));
const groupsNow = () => picked('qqbot', 'groups', list(env.QQBOT_GROUPS));
const checked = new Set(); 
const lastRooms = (readStatus('qqbot')?.rooms ?? []).map((r) => String(r.id)); 
const names = callNames(env.QQ_NAMES);


const log = (...a) => console.log(`[${new Date().toLocaleTimeString('sv')}] [QQ官方]`, ...a);

if (!appId || !secret) { console.error('❌ .env 要有 QQBOT_APP_ID 和 QQBOT_APP_SECRET（在 QQ 開放平台 q.qq.com 建好機器人後，「開發設置」看得到）'); process.exit(1); }

const token = tokenKeeper({ appId, secret });
const api = makeApi({ token });
const tickets = replyTickets();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const placeName = (gid) => `QQ 官方・群 ${gid.slice(0, 6)}`; 



const saved = readStatus('qqbot') ?? {};
const rooms = new Map((saved.rooms ?? []).map((r) => [r.id, r]));
const people = new Map((saved.people ?? []).map((p) => [p.id, p]));
let ownerDm = String(saved.ownerDm ?? ''), me = '', selfId = '', reportTimer = null;
const report = () => {
  reportTimer ??= setTimeout(() => {
    reportTimer = null;
    writeStatus('qqbot', { connected: gw.ready(), me, ownerDm, rooms: [...rooms.values()].slice(-50), people: [...people.values()].slice(-20), picked: groupsNow(), owners: owners() });
  }, 2000);
};

function seeRoom(gid, last, extra = {}) { const was = rooms.get(gid); rooms.delete(gid); rooms.set(gid, { ...was, ...extra, id: gid, name: placeName(gid), last: String(last).slice(0, 60), at: Date.now() }); report(); }

function seePerson(id, where, text) { people.delete(id); people.set(id, { id, where, text: String(text).slice(0, 60), at: Date.now() }); report(); }


async function withFiles(body, files) {
  if (!files?.length) return body;
  const missed = [...(body.missed ?? [])]; 
  const images = await fetchMedia(files, fetch, (f, why) => missed.push({ label: f.label, why }));
  return { ...body, ...(images.length ? { images } : {}), ...(missed.length ? { missed } : {}) };
}


function toGroup(r) {
  tickets.note(`group:${r.gid}`, r.msgId);
  withFiles({ ...r.body, ...(r.owner ? { owner: true } : {}), place: placeName(r.gid) }, r.files).then((body) => tellGroup(body)).then((res) => { if (!res.ok) log(`群裡的話沒送到她那：${res.note ?? ''}`); }).catch((e) => log(`橋不通：${e.message}`));
}


const waiting = new Map(), given = new Set();

const once = (id) => { if (!id || given.has(id)) return false; given.add(id); if (given.size > 500) given.delete(given.values().next().value); return true; };

const gw = connectGateway({
  api, token, log,
  onReady: (d) => { me = String(d.user?.username ?? ''); selfId = String(d.user?.id ?? ''); log(`✅ 官方機器人連上了：${me || '（沒給名字）'}`); report(); },
  onEvent: (t, d) => {
    const r = botToBridge(t, d, { owners: owners(), groups: groupsNow(), names, selfId });
    if (!r) return;
    if (r.kind === 'dm') {
      if (!once(r.msgId)) return;
      if (ownerDm !== r.openid) { ownerDm = r.openid; report(); }
      tickets.note(`c2c:${r.openid}`, r.msgId);
      log(`主人私訊：${r.body.text.slice(0, 60)}`);
      withFiles(r.body, r.files).then((body) => askFish({ ...body, via: 'qqbot' }, { 
        onSay: async (text) => { for (const part of fishParts(text)) await sendC2C(api, r.openid, part, tickets.take(`c2c:${r.openid}`, REPLY.c2c)); },
      })).then((res) => { if (!res.ok) log(`她沒回成：${res.note ?? ''}`); }).catch((e) => log(`沒回成（她的程式沒開，或官方擋了）：${e.message}`));
    } else if (r.kind === 'stranger') {
      seePerson(r.openid, '私訊', r.text);
      log(`還沒選成主人的人私訊機器人（不給她；是你的話到工作台「橋接」頁按「這是我」）：${r.text.slice(0, 40)}`);
    } else if (r.kind === 'seen') {
      seeRoom(r.gid, `${r.who}：${r.text}`);
      if (r.at) seePerson(r.uid, placeName(r.gid), r.text);
      
      
      if (!checked.has(r.gid)) { checked.add(r.gid); const added = autoPick('qqbot', [r.gid], list(env.QQBOT_GROUPS), { before: lastRooms }); if (added.length) log(`機器人在的新群 ${r.gid.slice(0, 6)}：自動收了、先不學（不要收的話到工作台「橋接」頁關掉）`); }
    } else if (r.kind === 'group') {
      r.body.sourceText = String(d.content ?? '').replace(/<@!?\w+>/g, ' ');
      r.body.bot = d.author?.bot === true;
      seeRoom(r.gid, `${r.body.speaker}：${r.body.text}`);
      if (r.at) seePerson(r.uid, placeName(r.gid), r.body.text);
      if (r.at) { clearTimeout(waiting.get(r.msgId)); waiting.delete(r.msgId); if (once(r.msgId)) toGroup(r); } else if (!given.has(r.msgId) && !waiting.has(r.msgId)) {
        waiting.set(r.msgId, setTimeout(() => { waiting.delete(r.msgId); if (once(r.msgId)) toGroup(r); }, 1500));
      }
    } else if (r.kind === 'join' || r.kind === 'leave') {
      seeRoom(r.gid, r.kind === 'join' ? '（機器人被拉進這個群）' : '（機器人被移出這個群）', { left: r.kind === 'leave' });
      
      const added = r.kind === 'join' ? (checked.add(r.gid), autoPick('qqbot', [r.gid], list(env.QQBOT_GROUPS), { before: lastRooms })) : [];
      log(`機器人被${r.kind === 'join' ? '拉進' : '移出'}群 ${r.gid.slice(0, 6)}${added.length ? '：自動收了、先不學（不要收的話到工作台「橋接」頁關掉）' : ''}`);
    }
  },
});



const gaveUp = (where, tell) => async (text, row, err, tries) => {
  log(`${where}那句試了 ${tries} 次都發不出去，跳過：${err.message}｜${text.slice(0, 60)}`);
  if (tell) await tellGroup(failedNote(text, row, err, tries)).catch((e) => log(`沒告訴到她：${e.message}`));
};
const songNote = (text, row) => (row.audio ? [text, '（唱的歌官方機器人這邊還傳不了檔案）'].filter(Boolean).join('\n') : text);
let draining = false, prevOwnAt = ''; 
const drain = setInterval(async () => {
  if (draining || !gw.ready()) return;
  draining = true;
  try {
    await drainOutbox(async (text, row) => {
      const gid = /^qqbot:([0-9A-Za-z_-]+)$/.exec(String(row.room ?? ''))?.[1];
      if (!gid || !groupsNow().includes(gid)) return; 
      for (const part of fishParts(songNote(text, row))) {
        await pause(1500); 
        await sendGroup(api, gid, part, tickets.take(`group:${gid}`, REPLY.group));
      }
      log(`她在 ${placeName(gid)}：${text.slice(0, 60)}`);
    }, { file: FISH_GROUP_OUTBOX_FILE, offsetFile: `${FISH_GROUP_OUTBOX_FILE}.qqbot.offset`, onGiveUp: gaveUp('官方機器人的群', true) });
    await drainOutbox(async (text, row) => {
      if (row.via !== 'qqbot') return;
      if (!ownerDm) throw new Error('還不知道主人私訊機器人用的 openid（他私訊過機器人、在工作台選了「這是我」之後才知道）');
      const gap = burstGap(row, prevOwnAt); prevOwnAt = row.at ?? ''; 
      if (gap) await new Promise((r) => setTimeout(r, gap));
      for (const part of fishParts(songNote(text, row))) await sendC2C(api, ownerDm, part, tickets.take(`c2c:${ownerDm}`, REPLY.c2c));
      log(`她主動私訊（QQ 官方）：${text.slice(0, 60)}`);
    }, { file: FISH_OUTBOX_FILE, offsetFile: `${FISH_OUTBOX_FILE}.qqbot.offset`, onGiveUp: gaveUp('官方機器人的私訊', false) });
  } catch (e) {
    log(`沒發出去（下次再試）：${e.message}`);
  } finally { draining = false; }
}, 1000);
const reporter = setInterval(report, 60_000);

log(`開始：收的群 ${groupsNow().length} 個、主人 ${owners().length ? '選好了' : '還沒選（私訊機器人後到工作台「橋接」頁選「這是我」）'}，叫她的名字 ${names.join('、')}`);

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { clearInterval(drain); clearInterval(reporter); gw.close(); process.exit(0); });
