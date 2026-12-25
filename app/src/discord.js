


import fs from 'node:fs';
import path from 'node:path';
import { sourceKey, withdraw } from '../dsh-bridge/lib/withdrawals.js';
import { ChannelType, Client, Events, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { takeTone, verifyOnce, voiceNote } from './providers/voice.js';
import { asksToLeave, createOpener, createVoiceChannel, createVoiceKeeper, createVoiceRecorder, INTERJECT, ownerLines, roomTail, staleVoiceChannels, toneFact, toneStreak, watchVoiceJoins, watchVoiceRequests } from './providers/discord-voice.js';
import { judgeVoice } from '../dsh-bridge/lib/subconscious.js'; 
import { isOn } from '../dsh-bridge/lib/settings.js'; 
import { HOME_DIR, readJson } from '../dsh-bridge/lib/home.js'; 
import { voiceTones } from '../dsh-bridge/lib/index.js'; 
import { createVoiceWake, GROUP_LOG_FILE, GROUP_STATE_FILE, readGroupLog, summarizeGroup } from '../dsh-bridge/lib/group.js'; 
import { config } from './config.js';
import { benchNotice } from '../scripts/view-auth.js';
import { askFish, burstGap, createGroupDelivery, callNames, callsHer, discordGroupSource, drainOutbox, failedNote, fishBody, fishParts, FISH_GROUP_OUTBOX_FILE, FISH_OUTBOX_FILE, notOwner, outboxStart, reactFish, tellGroup, warmFish } from './providers/fish-bridge.js';
import { discordAddress, docsOf, fetchMedia, forwardedOf, forwardLine, MEDIA_MAX, mediaOf, quoteLine, skippedOf } from './providers/discord-media.js';
import { picked, roomSnapshot, writeStatus } from './providers/bridges.js';

const log = (msg) => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
const { token, ownerId, channelIds } = config.discord;

const chans = () => picked('discord', 'channels', channelIds);
if (!token) {
  log('❌ .env 沒有 DISCORD_TOKEN，Discord 程序不啟動');
  process.exit(1);
}


const dmMark = outboxStart(FISH_OUTBOX_FILE);
const groupMark = outboxStart(FISH_GROUP_OUTBOX_FILE);
log('Discord 只送這次啟動後的新私訊和群訊，之前沒送出的不補發。');

const client = new Client({
  
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildVoiceStates],
  partials: [Partials.Channel, Partials.Message], 
});


const NOTES_FILE = path.join(config.dataDir, 'discord-notes.json');
function kv(key, value) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(NOTES_FILE, 'utf8')); } catch { /* 公開版省略內部註記 */ }
  if (value === undefined) return all[key];
  all[key] = value;
  try { fs.writeFileSync(NOTES_FILE, `${JSON.stringify(all)}\n`); } catch { /* 公開版省略內部註記 */ }
  return value;
}

client.once(Events.ClientReady, (c) => {
  log(`✅ Discord 已連線：${c.user.tag}（主人 ID ${ownerId}，群組頻道 ${chans().join('、') || '沒設'}）`);
  report();
  
  const stale = staleVoiceChannels(c)[0];
  if (stale) {
    log(`🔈 重開前汀晚在 ${stale.guild.name} 的「${stale.name}」，接回去`);
    voiceCh.handle('join', `dc:${stale.id}`, '程式重開後把你接回').then((r) => log(`🔈 ${r.note}`)).catch((e) => log(`🔈 接不回去：${e.message}`));
  }
});

const deliverGroup = createGroupDelivery({
  send: (msg, options) => tellGroup({ ...fishBody(msg, ownerId), quotedSelf: msg.quotedSelf === true, quotedRoom: msg.quotedRoom, sourceText: msg.sourceText, bot: msg.bot, ...(msg.missed ? { missed: msg.missed } : {}) }, options),
});


function removed(messages) {
  const keys=[]
  for (const m of messages) {
    if (m.channel?.type===ChannelType.DM ? m.channel.recipientId!==ownerId : !chans().includes(m.channelId)) continue;
    keys.push(sourceKey('dc:'+m.channelId,m.id));
  }
  withdraw(path.dirname(GROUP_LOG_FILE),'dc',keys,log);
}
client.on(Events.MessageDelete, m => removed([m]));
client.on(Events.MessageBulkDelete, batch => removed(batch.values()));

client.on(Events.MessageCreate, (message) => {
  
  if (message.author.id === client.user.id) return;
  const chs = chans();
  if (message.author.bot && !chs.includes(message.channelId)) return;
  
  if (message.channel.type !== ChannelType.DM && !chs.includes(message.channelId)) return;
  const msg = {
    authorId: message.author.id,
    authorName: message.member?.displayName ?? message.author.globalName ?? message.author.username,
    channelId: message.channelId,
    messageId: message.id,
    isDM: message.channel.type === ChannelType.DM,
    place: message.guild ? `DC・${message.guild.name} #${message.channel?.name ?? ''}` : '', 
    mentionsMe: message.mentions.has(client.user, { ignoreEveryone: true, ignoreRoles: true }),
    replyToMe: message.mentions.repliedUser?.id === client.user.id,
    text: '',
  };
  if (msg.isDM) return prepareMessage(message, msg);
  Object.assign(msg, discordGroupSource(message.content, client.user.id, message.mentions.repliedUser?.id));
  msg.bot = Boolean(message.author.bot || message.webhookId);
  const original = messageParts(message);
  deliverGroup(msg.channelId, () => prepareMessage(message, { ...msg }, original), why => originalGroup(original, msg, why))
    .then((r) => { if (!r.ok) log(`🐟 群組的話沒送到她那：${r.note ?? ''}`); })
    .catch((e) => log(`🐟 橋不通（DSH 沒開或插件沒裝）：${e.message}`));
});


function originalGroup(original, msg, why) {
  log(`🐟 ${why}，只送這則原訊息`);
  const missed = [...original.missed, ...original.files.map(f => ({ label: f.label, why }))];
  const note = original.reply || original.fwd ? '（引用或轉發的內容沒收成）' : '';
  const text = [original.text, note].filter(Boolean).join('\n');
  if (!text && !missed.length) return null;
  return { ...msg, ...(note && {unconfirmed:true}), authored: original.authored, wanDirected: original.directed, wanSingle: original.single, text: text || '（傳了圖或檔）', missed,
    calledMe: msg.mentionsMe || msg.replyToMe || original.named };
}


const mentionName = id => id === client.user.id ? '你' : id === ownerId ? '星夢' : '';


function mediaParts(message) {
  const authored = [];
  const { text, files } = mediaOf(message, mentionName, authored);
  return { text, authored, ...discordAddress(message.content), files: [...files, ...docsOf(message)].slice(0, MEDIA_MAX), missed: skippedOf(message) };
}


function messageParts(message) {
  const base = mediaParts(message), fwd = forwardedOf(message);
  const tagged = base.tagged ?? /<@[!&]?\d+>/u.test(message.content);
  const directed = Boolean(message.reference?.messageId || fwd || tagged);
  const single = !directed && base.single;
  const named = single || callsHer(base.text, [client.user.username, ...callNames()], directed || base.single!==undefined);
  return { ...base, directed, single, named,
    reply: message.reference?.messageId, fwd: fwd && mediaParts(fwd) };
}


async function prepareMessage(message, msg, original = messageParts(message)) {
  
  msg.text = original.text;
  
  if (original.reply || original.fwd) msg.unconfirmed=true;
  let files = [...original.files];
  const missed = [...original.missed];
  
  const nameOf = (m) => (!m ? '' : m.author?.id === client.user.id ? '你' : m.author?.id === ownerId ? '星夢' : notOwner(m.member?.displayName ?? m.author?.globalName ?? m.author?.username ?? ''));
  if (original.fwd) { 
    const src = await message.fetchReference().catch(() => null);
    const p = original.fwd;
    missed.push(...p.missed);
    msg.text = [forwardLine(nameOf(src), p.text, p.files.length), msg.text].filter(Boolean).join('\n');
    files = [...files, ...p.files].slice(0, MEDIA_MAX);
  } else if (original.reply) {
    const ref = await message.fetchReference().catch(() => null);
    if (ref) {
      const inner = forwardedOf(ref); 
      msg.quotedSelf = !inner && ref.author?.id === client.user.id;
      if (msg.quotedSelf && ref.channelId) msg.quotedRoom = `dc:${ref.channelId}`;
      if (!msg.isDM && msg.quotedSelf && ref.id===original.reply && ref.channelId===msg.channelId) delete msg.unconfirmed;
      const p = mediaParts(inner ?? ref);
      missed.push(...p.missed);
      msg.text = [quoteLine(inner ? `${nameOf(ref)}轉發的` : nameOf(ref), p.text, p.files.length), msg.text].filter(Boolean).join('\n');
      files = [...files, ...p.files].slice(0, MEDIA_MAX);
    }
  }
  if (!msg.text && !files.length && !missed.length) return;
  if (!msg.text) msg.text = '（傳了圖或檔）';
  
  const getFiles = async () => {
    const images = await fetchMedia(files, fetch, (f, why) => missed.push({ label: f.label, why }));
    if (missed.length) log(`📎 ${msg.authorName} 傳的檔有 ${missed.length} 個沒收成：${missed.map((m) => `${m.label}（${m.why}）`).join('、').slice(0, 200)}`);
    return { images, ...(missed.length ? { missed } : {}) };
  };
  
  if (!msg.isDM) {
    if (message.guild) talkGuild = message.guild; 
    const offset = msg.text.length - original.text.length;
    msg.authored = msg.text.endsWith(original.text) ? original.authored.map(([a,b]) => [a+offset,b+offset]) : [];
    msg.wanDirected = original.directed;
    msg.wanSingle = original.single;
    msg.calledMe = msg.mentionsMe || msg.replyToMe || original.named; 
    if (msg.calledMe) message.channel.sendTyping().catch(() => {}); 
    log(`💬 群組 ${msg.authorName}：${msg.text.slice(0, 80)}`);
    const got = await getFiles(); 
    return { ...msg, ...got };
  }
  if (msg.authorId !== ownerId) return; 
  
  const typing = () => message.channel.sendTyping().catch(() => {});
  typing();
  let beats = 0;
  const beat = setInterval(() => { if (++beats > 37) clearInterval(beat); else typing(); }, 8000);
  const got = await getFiles(); 
  msg.images = got.images;
  log(`💬 私訊 ${msg.authorName}：${msg.text.slice(0, 80)}`);
  
  const reply = async (text, i = 0, quote = !i) => {
    if (i) { typing(); await new Promise((r) => setTimeout(r, 700 + Math.random() * 1800)); }
    const sent = !quote ? await message.channel.send(text) : await message.reply({ content: text, allowedMentions: { repliedUser: false } });
    
    await message.channel.messages.fetch(sent.id).catch((e) => log(`[Discord] 傳了卻查不到：${e.message}`));
    log(`💬 汀晚回覆 ${msg.authorName}：${text.slice(0, 80)}`);
  };
  
  let n = 0;
  
  
  askFish({ ...fishBody(msg, ownerId), eventKey: sourceKey('dc:dm',msg.messageId), ...(got.missed ? { missed: got.missed } : {}), ...(voiceCh?.inChannel() ? { inVoice: true } : {}) }, { onSay: async (text, quote, voice) => { 
    if (voice) { await sayVoice(message.channel, text, '回覆', voice); n++; return; }
    for (const [k, part] of fishParts(text).entries()) await reply(part, n++, quote && k === 0);
  } })
    .then((r) => {
      if (!r.ok) return log(`🐟 她沒收到：${r.note}`);
      if (!r.said) log(`🐟 她這次沒說話${r.note ? `（${r.note}）` : ''}`);
    })
    .catch((e) => log(`🐟 橋不通（DSH 沒開或插件沒裝）：${e.message}`))
    .finally(() => clearInterval(beat));
}

// 記憶庫重開
async function noticeViewer() {
  const read = (f) => { try { return fs.readFileSync(path.join(config.dataDir, f), 'utf8').trim(); } catch { return ''; } };
  const url = read('tunnel-url');
  const password = read('memory-view-password');
  const mark = `${url}|${read('viewer-started')}`;
  if (!url || !password || mark === kv('viewerNoticed')) return;
  kv('viewerNoticed', mark); 
  try {
    const owner = await client.users.fetch(ownerId);
    const dm = await owner.createDM();
    for (const last of [kv('viewerNoticeMsg') ?? []].flat()) { try { await (await dm.messages.fetch(last)).delete(); } catch { /* 公開版省略內部註記 */ } }
    const ids = [];
    for (const text of benchNotice({ url, password })) ids.push((await owner.send(text)).id);
    kv('viewerNoticeMsg', ids);
    log('🔗 已私訊主人手機看工作台的連結');
  } catch (e) { log(`[記憶庫通知] 私訊失敗：${e.message}`); }
}


setInterval(() => { noticeViewer().catch((e) => log(`[記憶庫通知] 失敗：${e.message}`)); }, 30_000);




let talkGuild = null;

const voiceCh = createVoiceChannel(client, ownerId, { groupGuild: () => talkGuild ?? client.channels.cache.get(chans()[0])?.guild ?? null, roomLines: (room) => roomTail(readGroupLog(GROUP_LOG_FILE), room) /* 公開版省略內部註記 */, log, keep: createVoiceKeeper({ log }), record: createVoiceRecorder(), interject: () => (isOn('mech:interject') ? INTERJECT : null), judge: (x) => (isOn('mech:voicejudge') ? judgeVoice(x) : null), onHeard: heardInVoice, worth: createVoiceWake(), opener: createOpener({ file: path.join(HOME_DIR, 'notes', '語音先出聲.md') }), summarize: (lines) => Promise.race([summarizeGroup(lines), new Promise((r) => setTimeout(() => r(''), 4000))]) /* 公開版省略內部註記 */, verify: verifyOnce, onPartial: (text) => warmFish({ text }).catch(() => {}), react: (text) => reactFish({ text }) }); 
watchVoiceRequests(voiceCh, { log });

watchVoiceJoins(client, { ownerId, log, inChannel: () => voiceCh.inChannel(), people: () => readJson(GROUP_STATE_FILE, {}).wake?.people ?? [],
  tell: (text) => askFish({ text, scene: 'private' }, { onSay: async (t, _quote, voice) => { const owner = await client.users.fetch(ownerId); if (voice || voiceCh.inChannel()) return sayVoice(owner, t, '回覆', voice || true); for (const part of fishParts(t)) await owner.send(part); } }).catch((e) => log(`🐟 沒告訴到她：${e.message}`)) });







async function heardInVoice(text, { interrupted = null, who = null, many = false, reacted = '', opened = '', topic = '', aside = '', cold = false } = {}) {
  const round = voiceCh?.currentRound?.() ?? null; 
  log(`🎧 語音頻道 ${many ? '（好幾句一起）' : who ?? '星夢'}${interrupted ? '（打斷她）' : ''}：${text.replace(/\n/g, '｜').slice(0, 120)}`);
  
  const unsaid = interrupted?.unsaid ? `「${interrupted.unsaid.slice(0, 80)}」沒講出來` : '';
  const cut = !interrupted ? '' : interrupted.said ? `（你剛講到「${interrupted.said}」就被打斷${unsaid ? `，${unsaid}` : ''}）` : `（你還沒出聲他就接著說了${unsaid ? `，你準備好的${unsaid}` : ''}）`;
  const owner = await client.users.fetch(ownerId);
  try {
    let roundTone = ''; 
    const head = many ? `（語音頻道，大家剛才說的）${cut}\n` : `（語音頻道${who ? `・${who} 說的，不是星夢` : ''}）${cut}`;
    const tones = toneFact(toneRun); 
    const r = await askFish({ text: `${head}${text}`, scene: 'private', ...(reacted ? { reacted } : {}), ...(opened ? { opened } : {}), ...(topic ? { topic } : {}), ...(tones ? { tones } : {}), ...(aside ? { aside } : {}), ...(cold ? { cold: true } : {}) }, { onSay: async (t, _quote, voice) => { 
      
      const said = takeTone(t).tone;
      if (said) roundTone = said;
      if (voice || voiceCh?.inChannel()) return sayVoice(owner, t, '回覆', typeof voice === 'string' ? voice : roundTone || voice, { round });
      for (const part of fishParts(t)) await owner.send(part);
      log(`💬 汀晚回覆 星夢（語音頻道那句）：${t.slice(0, 80)}`);
    } });
    if (!r.ok) log(`🐟 她沒收到：${r.note}`);
    
    
    if (!who && (many ? ownerLines(text).some(asksToLeave) : asksToLeave(text)) && voiceCh?.inChannel()) {
      voiceCh.leave();
      log('🔈 星夢叫她退出語音頻道，她這一輪沒離開：程式幫她離開了');
      askFish({ text: '（星夢剛才在語音頻道叫你退出，你那一輪結束時人還在頻道裡，所以程式已經讓你離開語音頻道了。）', scene: 'private' }, { onSay: async (t) => { for (const part of fishParts(t)) await owner.send(part); } }).catch(() => {});
    }
  } catch (e) { log(`🐟 橋不通（DSH 沒開或插件沒裝）：${e.message}`); }
}

let toneRun = null; 



async function sayVoice(target, text, label, voice = true, { channel = true, round = null } = {}) {
  let tone = typeof voice === 'string' ? voice : '';
  
  
  const tagged = takeTone(text);
  text = tagged.text;
  if (!tone) tone = tagged.tone;
  if (tone && !voiceTones().ready.includes(tone)) tone = '平靜'; 
  if (channel && voiceCh?.inChannel()) {
    const r = await voiceCh.speak(text, tone, null, round);
    if (r.ok) { toneRun = toneStreak(toneRun, tone); return log(`🔈 汀晚在語音頻道說${tone ? `（${tone}）` : ''}：${text.slice(0, 80)}`); }
    if (r.interrupted) return log(`🔈 被星夢打斷，這句沒講完／沒講：${text.slice(0, 80)}`); 
    log(`🔈 語音頻道沒講出來（${r.note}），改發語音訊息`);
  }
  try {
    const v = await voiceNote(text, { tone });
    await target.send({ files: [{ attachment: v.ogg, name: 'voice-message.ogg', duration: v.seconds, waveform: v.waveform }], flags: MessageFlags.IsVoiceMessage });
    log(`🎙️ 汀晚${label}發語音（${v.seconds.toFixed(1)} 秒${tone ? `，${tone}` : ''}）：${text.slice(0, 80)}`);
  } catch (e) {
    log(`🎙️ 語音沒發成（${e.message}），改發文字`);
    for (const part of fishParts(text)) await target.send(part);
  }
}




let draining = false, lastDrain = 0, prevOwnAt = ''; 
const gaveUp = (where, tell) => async (text, row, err, tries) => {
  log(`🐟 ${where}那句試了 ${tries} 次都發不出去，跳過：${err.message}｜${text.slice(0, 60)}`);
  if (tell) await tellGroup(failedNote(text, row, err, tries)).catch((e) => log(`🐟 沒告訴到她：${e.message}`));
};

const SONG_MAX = 10 * 1024 * 1024;
async function sendSong(target, text, file) {
  const size = (() => { try { return fs.statSync(file).size; } catch { return -1; } })();
  if (size < 0 || size > SONG_MAX) { await target.send([text, `（${size < 0 ? '歌的檔案不見了' : `歌有 ${(size / 1048576).toFixed(1)} MB，超過 Discord 的 10 MB`}，沒附上）`].filter(Boolean).join('\n')); return; }
  
  await target.send({ ...(text ? { content: text } : {}), files: [{ attachment: file, name: path.basename(file) }] });
  log(`🎤 她發了唱的歌：${text.slice(0, 60) || path.basename(file)}`);
}


let roster;
function report(removed = []) {
  const me = client.user?.id ?? '';
  const ready = client.isReady() && !client.guilds.cache.some(g => !g.available);
  if (ready) {
    const rooms = [...client.channels.cache.values()].filter(c => c.type === ChannelType.GuildText)
      .map(c => ({ id: c.id, name: `${c.guild?.name ?? ''}・#${c.name}` }));
    roster = roomSnapshot(roster, me, rooms, Date.now(), removed);
  }
  writeStatus('discord', { connected: client.isReady(), me: client.user?.tag ?? '', account: me,
    ...(roster ?? { rooms: [], roomsAt: 0 }), picked: chans() });
}
for (const event of [Events.ChannelCreate, Events.ChannelUpdate, Events.GuildCreate, Events.GuildUpdate, Events.GuildUnavailable]) {
  client.on(event, () => report());
}
client.on(Events.ChannelDelete, channel => report([channel.id]));
client.on(Events.GuildDelete, guild => report([...guild.channels.cache.keys()]));
setInterval(report, 60_000);

setInterval(async () => {
  if (draining || !client.isReady()) return;
  const fast = isOn('mech:fast');
  if (!fast && Date.now() - lastDrain < 1000) return;
  lastDrain = Date.now();
  draining = true;
  try {
    await drainOutbox(async (text, row) => {
      if (row.via) return; 
      const owner = await client.users.fetch(ownerId);
      if (row.audio) return sendSong(owner, text, row.audio);
      if (row.voice) return sayVoice(owner, text, '主動私訊', row.voice);
      const gap = burstGap(row, prevOwnAt); prevOwnAt = row.at ?? ''; 
      if (gap) { (owner.dmChannel ?? await owner.createDM()).sendTyping().catch(() => {}); await new Promise((r) => setTimeout(r, gap)); }
      for (const part of fishParts(text)) await owner.send(part);
      log(`🐟 她主動私訊：${text.slice(0, 80)}`);
    }, { mark: dmMark, onGiveUp: gaveUp('私訊', false) });
    
    
    if (chans()[0]) await drainOutbox(async (text, row) => {
      if (row.room && !String(row.room).startsWith('dc:')) return; 
      const dc = /^dc:(\d+)$/.exec(String(row.room ?? ''))?.[1], chs = chans();
      if (dc && !chs.includes(dc)) return; 
      const ch = await client.channels.fetch(dc ?? chs[0]);
      if (row.audio) return sendSong(ch, text, row.audio);
      if (row.voice) return sayVoice(ch, text, '在群組', row.voice, { channel: false }); 
      const target = row.replyTo ? await ch.messages.fetch(row.replyTo).catch(() => null) : null;
      for (const [i, part] of fishParts(text).entries()) {
        
        if (i > 0 || !fast) { await ch.sendTyping().catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); }
        if (i === 0 && target) await target.reply({ content: part, allowedMentions: { repliedUser: false } });
        else await ch.send(part);
      }
      log(`🐟 汀晚在群組${target ? '（回覆）' : ''}：${text.slice(0, 80)}`);
    }, { file: FISH_GROUP_OUTBOX_FILE, mark: groupMark, onGiveUp: gaveUp('群組', true) });
  } catch (e) {
    log(`🐟 她的主動私訊沒送出（下次再試）：${e.message}`);
  } finally { draining = false; }
}, 200);



const noteExit = (why) => { try { fs.appendFileSync(path.join('logs', 'discord-exit.log'), `${new Date().toISOString()} ${why}\n`); } catch { /* 公開版省略內部註記 */ } };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { noteExit(`收到 ${sig}`); client.destroy().finally(() => process.exit(0)); });
process.on('uncaughtException', (e) => { noteExit(`未處理的錯誤：${e.message}`); process.exit(1); });

client.login(token).catch((e) => {
  log(`❌ Discord 登入失敗：${e.message}（Token 錯了或被重設過：到 Developer Portal 重新產生，放進 .env 的 DISCORD_TOKEN）`);
  process.exit(1);
});
