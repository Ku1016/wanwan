





import { askFish, burstGap, createGroupDelivery, callNames, drainOutbox, failedNote, fishParts, FISH_GROUP_OUTBOX_FILE, FISH_OUTBOX_FILE, notOwner, tellGroup, tellTyping } from './providers/fish-bridge.js';
import { atNames, connectOneBot, privateEventKey, createSelfSorter, fetchInOrder, qqAttachments, outgoing, parseMessage, qqForward, qqAccountReference, qqConfirmSend, qqGroupReference, qqPoke, qqQuote, qqReference, qqSaidByHer, qqSelfTyped, qqSelfPictures, qqTargets, qqPhotoBook, photoQuestion, confirmedPhoto, qqToBridge, qqTypedText, rateWait } from './providers/onebot.js';
import { MEDIA_MAX } from './providers/discord-media.js';
import { voiceMp3 } from './providers/voice.js';
import { createQQRooms } from './providers/qq-rooms.js';
import { createFriendBridge } from './providers/qq-friends.js';
import { autoPick, isOwner, ownerAccounts, picked, readStatus, writeStatus } from './providers/bridges.js';
import { withReceipt, gaveUpQQ } from '../dsh-bridge/lib/qq-delivery.js';
import { faceSegment, noteQQReply } from '../dsh-bridge/lib/qq.js';
import { noticeKey, withdraw } from '../dsh-bridge/lib/withdrawals.js';
import { GROUP_LOG_FILE, quietRooms, readGroupLog } from '../dsh-bridge/lib/group.js';
import { isOn } from '../dsh-bridge/lib/settings.js';
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;
const owner = String(env.QQ_OWNER ?? '').trim();

const ownersNow = () => ownerAccounts(owner);
const envGroups = String(env.QQ_GROUPS ?? '').split(/[,，\s]+/).filter(Boolean);

const groupsNow = () => picked('qq', 'groups', envGroups);
const checked = new Set(); 
const lastRooms = (readStatus('qq')?.rooms ?? []).map((r) => String(r.id)); 
const names = callNames(env.QQ_NAMES);
const MINE_MAX = 500; 


const log = (...a) => console.log(`[${new Date().toLocaleTimeString('sv')}] [QQ]`, ...a);

if (!ownersNow().length) { console.error('❌ .env 要有 QQ_OWNER=主人的 QQ 號'); process.exit(1); }

let selfId = '';
const mine = new Map();

const remember = (data, gid) => {
  if (data?.message_id == null) return;
  const id = String(data.message_id), room = gid ? `qq:${gid}` : '';
  mine.set(id, mine.has(id) && mine.get(id) !== room ? '' : room);
  if (mine.size > MINE_MAX) mine.delete(mine.keys().next().value);
};


const voiced = new Map();

const sorter = createSelfSorter();
const photos = qqPhotoBook(GROUP_LOG_FILE);


async function memberName(room, uid) {
  try {
    const m = await bot.call('get_group_member_info', { group_id: Number(String(room).slice(3)), user_id: Number(uid) });
    return String(m?.card || m?.nickname || uid);
  } catch { return uid; }
}

const groupNames = new Map();

async function placeOf(gid) {
  if (!groupNames.has(gid)) {
    try { const g = await bot.call('get_group_info', { group_id: Number(gid) }); if (g?.group_name) groupNames.set(gid, String(g.group_name)); } catch { /* 公開版省略內部註記 */ }
  }
  return `QQ・${groupNames.get(gid) ?? gid}`;
}


async function enrich(body, ev) {
  const raw = ev.message ?? ev.raw_message;
  const gid = /^qq:(\d+)$/.exec(String(body.room ?? ''))?.[1];
  let { at, replyId, forwardId, forwarded } = parseMessage(raw);
  
  
  const personal = !gid || body.owner === true || body.viaSelf === true;
  const sent = qqAttachments(raw, { reportImages: personal, limit: MEDIA_MAX });
  
  const photoStamp = personal && qqPhotoBook(GROUP_LOG_FILE)?.arrive(
    (body.room || 'dm')+(body.viaSelf ? ':shared' : ':owner')+(body.account ? ':'+body.account : ''),sent.hasPhoto && !forwarded,ev.time);
  const missed = [...sent.skipped];
  
  const account = selfId;
  const ids = ev.ownerIds ?? [owner];
  const peer = ids[body.account ?? 0] ?? owner;
  
  function referenceFor(owner, voiced) {
    if (gid) return qqReference(replyId, bot.call, selfId, owner, voiced, mine);
    if (voiced.has(String(replyId))) return qqQuote(replyId, bot.call, selfId, owner, voiced).then(text=>({text}));
    return qqReference(replyId, bot.call, selfId, owner, voiced, null, true);
  }
  const voiceKey = `dm:${peer}:${replyId}`;
  const ref = gid ? referenceFor(ids, voiced)
    : referenceFor(peer, peer === owner ? voiced : new Map(voiced.has(voiceKey) ? [[String(replyId),voiced.get(voiceKey)]] : []));
  const replied = !!replyId;
  const [reference, place, names, fwd] = await Promise.all([ref, gid ? placeOf(gid) : '', gid ? atNames(at, { selfId, owner:ids, nameOf: (id) => memberName(body.room, id) }) : null, qqForward(forwardId, bot.call, gid && body.owner === true ? {selfId, owner:ids} : null)]);
  
  const origin = reference.origin || reference.quotedRoom;
  const conflict = reference.conflict || (origin && origin !== (body.room || 'dm'));
  const source = conflict ? {text:'（引用來源無法核對）',quotedSelf:false} : reference;
  if (conflict) replyId = '';
  
  const receipt = gid && !forwarded && (source.photoRoom || source.unplaced) && qqPhotoBook(GROUP_LOG_FILE)?.sent(body.room,replyId);
  if (receipt && source.unplaced && !mine.has(String(replyId)) && Math.abs(receipt.at-source.unplaced.at)<=60_000) {
    Object.assign(source,{photos:source.unplaced.photos,photoRoom:body.room,quotedRoom:body.room});
  }
  const marked = gid && !forwarded && source.media && source.origin === body.room && account === selfId &&
    qqPhotoBook(GROUP_LOG_FILE)?.marked(account,body.room,replyId,source.media);
  const programMedia = gid && !forwarded && source.quotedSelf && (marked || (source.photoRoom === body.room &&
    (mine.get(String(replyId)) === body.room || receipt)));
  const quotedAccount = gid && !programMedia && !body.called && !forwarded && source.quotedSelf && source.quotedRoom === body.room;
  if (gid && !body.called && !forwarded && source.quotedSelf && !source.quotedRoom) log('引用本帳號但沒有群號，未因此叫醒');
  const rows = source.checkText ? readGroupLog(GROUP_LOG_FILE) : [];
  const { text: quote, quotedSelf, quotedRoom } = quotedAccount
    ? qqAccountReference(source, body.room, place, rows)
    : qqGroupReference(source, body.room, place, rows);
  
  let re = replied ? 'unknown' : '';
  if (gid && !forwarded && source.origin === body.room && source.author) {
    re = source.author;
    if (re === 'self') {
      const known = programMedia || mine.get(String(replyId)) === body.room ||
        (source.checkText && qqAccountReference(source, body.room, place, rows).quotedSelf);
      if (!quotedSelf || !known) re = 'unconfirmed';
    }
  }
  const where = gid ? { group_id: Number(gid) } : { user_id: Number(peer) };
  const images = await fetchInOrder([...sent.files, ...fwd.media].slice(0, MEDIA_MAX), bot.call, fetch, {
    where, reportImages: personal, onFail: (f, why) => missed.push({ label: f.label, why })
  });
  
  let quotedPhotoMissing = personal && source.incomplete === true;
  if (!gid && quotedPhotoMissing) missed.push({label:'引用的圖',why:'平台沒有提供可用的圖片'});
  
  if (!forwarded && source.photos?.length && source.photoRoom === (body.room || 'dm') && images.length < MEDIA_MAX) {
    const extra = await fetchInOrder(source.photos.slice(0, MEDIA_MAX-images.length), bot.call, fetch, {
      where, reportImages: personal,
      onFail: (_f,why) => {
        if (gid) quotedPhotoMissing = true;
        else missed.push({label:'引用的圖',why});
      }
    });
    for (const {qqSticker,...photo} of extra) images.push({...photo,quoted:true});
  }
  
  if (forwardId) for (const m of images) delete m.qqSticker;
  if (missed.length) log(`傳的檔有 ${missed.length} 個沒收成：${missed.map((m) => `${m.label}（${m.why}）`).join('、').slice(0, 200)}`);
  const authored = [];
  const parsed = gid ? parseMessage(raw, names, authored).text : '';
  const text = names ? parsed : body.text; 
  const delivered = [quote, fwd.line, text].filter(Boolean).join('\n');
  const offset = delivered.length - (text?.length ?? 0);
  
  
  const noPicture = !conflict && !forwarded && !images.length && !missed.length && !sent.hasPhoto && !source.hasPhoto &&
    (!replyId || (quote && !/那則有|\[圖片|\[表情包|\[檔案/u.test(quote)));
  const query = noPicture && (!gid || body.called || programMedia || (quotedAccount && quotedSelf)) && photoQuestion(qqTypedText(raw));
  const recall = query && isOn('mech:photorecall');
  const sentPhoto = recall && query === 'self' && await confirmedPhoto(qqPhotoBook(GROUP_LOG_FILE),body.room || 'dm',bot.call,selfId,peer,body.account);
  
  const photoMissing = (sent.hasPhoto || source.hasPhoto) && !images.length && !missed.length;
  
  const unconfirmed=forwarded || forwardId || (replied && (!gid || re!=='self' || conflict));
  return { ...body, ...(unconfirmed && {unconfirmed:true}), ...(gid && quotedPhotoMissing && {quotedPhotoMissing}), ...(photoMissing && {photoMissing}), ...(photoStamp && {photoStamp}), ...(forwarded && {forwarded:true}), ...(fwd.entries && {publicEntries:fwd.entries}), ...(sentPhoto && {sentPhoto}), ...(recall && query === 'owner' && {askOwnPhoto:true}),
    ...(programMedia && {called:true}), ...(quotedAccount ? { called: true, quotedAccount: true } : {}), ...(gid ? { quotedSelf, quotedRoom, authored: parsed === text ? authored.map(([a,b]) => [a+offset,b+offset]) : [], sourceText: qqTypedText(raw), to:qqTargets(at,selfId,ids,re,source.otherId,raw) } : {}), ...(gid && replyId ? { quotedId: `qq:${gid}:${replyId}` } : {}), text: delivered, ...(images.length ? { images } : {}), ...(missed.length ? { missed } : {}), ...(place ? { place } : {}) };
}


const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const showTyping = (peer) => bot.call('set_input_status', { user_id: Number(peer), event_type: 1 }).catch(() => {});




async function sayVoice(action, target, text, voice = true, row = null) {
  const tone = typeof voice === 'string' ? voice : '';
  let mp3 = null;
  try { mp3 = await voiceMp3(text, { tone }); } catch (e) { log(`語音沒做成（${e.message}），改發文字`); }
  if (mp3) {
    const session = photos.session();
    const sent = await bot.call(action, { ...target, message: [{ type: 'record', data: { file: `base64://${mp3.toString('base64')}` } }] });
    if (sent?.message_id != null && photos.session() === session) {
      remember(sent, target.group_id);
      if (target.group_id != null) {
        voiced.set(`qq:${target.group_id}:${sent.message_id}`, text);
        photos.mark(selfId, 'qq:'+target.group_id, sent.message_id, 'record');
      } else if (String(target.user_id) === owner) voiced.set(String(sent.message_id), text);
      else voiced.set(`dm:${target.user_id}:${sent.message_id}`, text);
      if (voiced.size > MINE_MAX) voiced.delete(voiced.keys().next().value);
    }
    if (row) noteQQReply(row, {log});
    log(`她發了語音（QQ${tone ? `，${tone}` : ''}）：${text.slice(0, 60)}`);
    return;
  }
  for (const part of fishParts(text)) {
    remember(await bot.call(action, { ...target, message: outgoing(part) }), target.group_id);
    if (row) noteQQReply(row, {log});
  }
}


async function sendSong(action, target, text, file) {
  let mp3 = null;
  try { mp3 = fs.readFileSync(file); } catch { /* 公開版省略內部註記 */ }
  
  for (const part of fishParts(mp3 ? text : [text, '（歌的檔案不見了，沒附上）'].filter(Boolean).join('\n'))) remember(await bot.call(action, { ...target, message: outgoing(part) }), target.group_id);
  if (!mp3) return;
  
  const src = `base64://${mp3.toString('base64')}`;
  try {
    await bot.call(action === 'send_group_msg' ? 'upload_group_file' : 'upload_private_file', { ...target, file: src, name: path.basename(file) });
    log(`她發了唱的歌（QQ，mp3 檔）：${text.slice(0, 60) || path.basename(file)}`);
    return;
  } catch (e) { log(`歌當檔案傳不成（${e.message}），改發語音`); }
  remember(await bot.call(action, { ...target, message: [{ type: 'record', data: { file: src } }] }), target.group_id);
  log(`她發了唱的歌（QQ，語音）：${text.slice(0, 60) || '（沒附話）'}`);
}



let typingSent = 0;
function ownerTyping(ev) {
  if (String(ev.user_id) === selfId || !ev.ownerIds.some(owner =>
    ev?.post_type === 'notice' && ev.notice_type === 'notify' && ev.sub_type === 'input_status' && String(ev.user_id) === owner)) return false;
  const t = Date.now();
  if (t - typingSent < 1000) return true;
  if (t - typingSent > 30_000) log(`主人在打字（${ev.status_text || '對方正在輸入'}，event_type ${ev.event_type}）`);
  typingSent = t;
  tellTyping().catch(() => {});
  return true;
}

const deliverGroup = createGroupDelivery();

function originalGroup(body, ev, why) {
  log(`${why}，只送這則原訊息`);
  const raw = ev.message ?? ev.raw_message;
  const gid = body.room.slice(3);
  const reportImages = body.owner === true || body.viaSelf === true;
  const sent = qqAttachments(raw, { reportImages, limit: MEDIA_MAX });
  const missed = [...sent.skipped, ...sent.files.filter(f => reportImages || f.sent || f.kind !== 'image').map(f => ({ label: f.label, why }))];
  const { at, replyId, forwardId } = parseMessage(raw);
  const ids = ev.ownerIds ?? [owner];
  const names = Object.fromEntries(at.map(id => [id, id === selfId ? '你' : isOwner(id, ids) ? '星夢' : id === 'all' ? '全體成員' : '群友']));
  const authored = [];
  const parsed = parseMessage(raw, names, authored).text;
  const text = at.length ? parsed : body.text;
  const note = replyId || forwardId ? '（引用或轉發的內容沒收成）' : '';
  return { ...body, ...(note && {unconfirmed:true}), authored: parsed === text ? authored : [], to:qqTargets(at,selfId,ids,replyId ? 'unknown' : '',undefined,raw), ...(sent.hasPhoto && !missed.length && {photoMissing:true}), text: [text, note].filter(Boolean).join('\n'), sourceText: qqTypedText(raw),
    place: `QQ・${groupNames.get(gid) ?? gid}`, ...(missed.length ? { missed } : {}) };
}


function selfPhoto(ev) {
  const body = qqSelfPictures(ev,{groups:groupsNow(),selfId});
  if (!body) return false;
  const room = body.room, account = selfId, session = photos.session();
  const manual = () => session === photos.session() && account === selfId && isOn('mech:viaself') && groupsNow().map(String).includes(room.slice(3)) &&
    !mine.has(String(ev.message_id)) && photos.manual(room,ev.message_id);
  if (!manual()) { log('共用帳號純圖片未開啟或不能排除程式寄件，略過'); return true; }
  let typed = false;
  deliverGroup(room,async () => {
    if (await sorter.from(ev) !== 'typed' || !manual()) return null;
    typed = true;
    const ready = await enrich(body,ev);
    if (!manual() || !(ready.images?.length || ready.missed?.length)) return null;
    for (const m of ready.images ?? []) delete m.qqSticker;
    return ready;
  },why => typed && manual() ? originalGroup(body,ev,why) : null,manual).catch(()=>log('共用帳號純圖片沒有送到，略過'));
  return true;
}








let selfSeen = false;
function selfTyped(ev) {
  if (!selfSeen) { selfSeen = true; log('收到她帳號發出去的訊息（SnowLuma 的「上報自身訊息」開著）'); }
  if (sorter.known(ev)) return; 
  const r = qqSelfTyped(ev, { groups: groupsNow(), selfId, names, mine });
  if (!r) return;
  const text = qqTypedText(ev.message ?? ev.raw_message), room = r.body.room;
  
  
  
  const judge = async () => {
    let from = await sorter.from(ev);
    const rows = from === 'typed' ? readGroupLog(GROUP_LOG_FILE) : [];
    const said = rows.length > 0 && qqSaidByHer(text, room, rows, Number(ev.time) * 1000 || Date.now());
    if (said && sorter.fresh()) from = 'log';
    if (from !== 'typed' && from !== 'id') log(`她帳號發的一則不算星夢手打的：${{ text: '訊息號對不到，字是她的程式剛送的', log: '橋接剛重開，字是群組紀錄裡她剛說過的', doubt: '剛連上、剛有送出沒成或還在等回應，分不出來' }[from]}`);
    return { typed: from === 'typed', said, sure: rows.length > 0 };
  };
  if (!isOn('mech:viaself')) {
    judge().then((j) => { if (j.typed) log(`（開關關著，沒給她）星夢用她的帳號在 QQ 群 ${room.slice(3)} 打字：${text.slice(0, 60)}`); }).catch(() => {});
    return;
  }
  let typed = false, own = false; 
  
  const withOwner = (body) => (own ? { ...body, owner: true, uid: `qq:${owner}` } : body);
  deliverGroup(room, async () => {
    const j = await judge();
    if (!j.typed) return null;
    typed = true;
    own = isOn('mech:viaselfowner') && j.sure && !j.said;
    log(`星夢用她的帳號在 QQ 群 ${room.slice(3)} 打字${own ? '' : '（不帶主人權限）'}：${text.slice(0, 60)}`);
    const body = await enrich(r.body, ev);
    
    return withOwner(body.quotedAccount && !body.quotedSelf ? { ...body, called: false, quotedAccount: false } : body);
  }, (why) => (typed ? withOwner(originalGroup(r.body, ev, why)) : null)) 
    .then((res) => { if (!res.ok) log(`群組的話沒送到她那：${res.note ?? ''}`); })
    .catch((e) => log(`橋不通：${e.message}`));
}


function login(id) {
  selfId = id;
  checked.clear(); groupNames.clear(); mine.clear(); voiced.clear(); sorter.reset(); photos.reset();
  roster.login(id);
  friends.login(id);
  if (id) report().catch(() => {});
}

const bot = connectOneBot({
  url: env.QQ_ONEBOT_WS || 'ws://127.0.0.1:3001',
  token: env.QQ_ONEBOT_TOKEN ?? '',
  log,
  onOpen: () => {
    login('');
    bot.call('get_login_info').then(info => {
      if (!selfId && info?.user_id) login(String(info.user_id));
    }).catch(() => {}); 
  },
  onEvent: (ev) => {
    if (ev.self_id && String(ev.self_id) !== selfId) login(String(ev.self_id));
    if (ev.post_type === 'notice' && ['friend_recall','group_recall'].includes(ev.notice_type)) {
      withdraw(path.dirname(GROUP_LOG_FILE),'qq',[noticeKey(ev,groupsNow(),isOwner(ev.user_id,ownersNow()))],log);
    }
    if (roster.notice(ev)) return;
    if (ev.post_type === 'notice' && ['friend_add', 'friend_delete', 'friend_decrease'].includes(ev.notice_type)) {
      if (ev.notice_type !== 'friend_add') friends.remove(ev.user_id);
      friends.refresh();
      return;
    }
    
    ev = { ...ev, ownerIds:ownersNow() };
    if (ev.post_type === 'message' && ev.message_type === 'private' && !isOwner(ev.user_id, ev.ownerIds)) {
      friends.handle(ev).catch(() => log('好友私訊處理未完成'));
      return;
    }
    if (ev.post_type === 'message_sent' && selfPhoto(ev)) return;
    if (ownerTyping(ev)) return;
    if (ev.post_type === 'message_sent') { selfTyped(ev); return; } 
    
    
    const gid = ev?.post_type === 'message' && ev.message_type === 'group' && ev.group_id != null ? String(ev.group_id) : '';
    if (gid && !checked.has(gid)) {
      checked.add(gid);
      const added = autoPick('qq', [gid], envGroups, { before: lastRooms });
      if (added.length) { log(`她被拉進新的 QQ 群 ${added.join('、')}：自動收了、先不學（不要收的話到工作台「橋接」頁關掉）`); void roster.refresh(); }
    }
    const groups = groupsNow();
    const r = qqToBridge(ev, { owner:ev.ownerIds, groups, selfId, names, mine }) ?? qqPoke(ev, { owner:ev.ownerIds, groups, selfId }); 
    if (!r) return;
    if (r.kind === 'dm') {
      const peer = ev.ownerIds[r.body.account ?? 0];
      
      const typing = () => showTyping(peer);
      log(`主人私訊：${r.body.text.slice(0, 60)}`);
      typing(); 
      
      let beats = 0;
      const beat = setInterval(() => { if (++beats > 37) clearInterval(beat); else typing(); }, 8000);
      let first = true;
      enrich(r.body, ev).then((body) => askFish({ ...body, via: 'qq', eventKey: privateEventKey(ev) }, { 
        onSay: async (text, quote, voice, face) => {
          if (face) {
            if (!first) await pause(700 + Math.random() * 1800);
            try { await sendFace(face, null, peer, r.body.account); } catch (err) { log('QQ 私訊表情包沒送成：' + err.message); }
            first = false;
            return;
          }
          if (voice) { await sayVoice('send_private_msg', { user_id: Number(peer) }, text, voice); first = false; return; } 
          for (const part of fishParts(text)) {
            if (!first) { typing(); await pause(700 + Math.random() * 1800); } 
            remember(await bot.call('send_private_msg', { user_id: Number(peer), message: outgoing(part, quote && first ? r.replyTo : '') }));
            first = false;
          }
        },
      })).then((res) => { if (!res.ok) log(`她沒回成：${res.note ?? ''}`); }).catch((e) => log(`橋不通（DSH 沒開或插件沒裝）：${e.message}`)).finally(() => clearInterval(beat));
    } else {
      deliverGroup(r.body.room, async () => {
        const body = await enrich(r.body, ev);
        return r.poker && body.speaker === r.poker ? { ...body, speaker: notOwner(await memberName(body.room, r.poker)) } : body;
      }, why => originalGroup(r.body, ev, why))
        .then((res) => { if (!res.ok) log(`群組的話沒送到她那：${res.note ?? ''}`); })
        .catch((e) => log(`橋不通：${e.message}`));
    }
  },
});


bot.call = qqConfirmSend(bot.call, { selfId: () => selfId, known: (id) => mine.has(String(id)), log });

const sendAction = bot.call;
bot.call = (action, params) => sorter.watch(action, params, sendAction(action, params));


async function sendFace(face, row = null, peer = owner, account) {
  const gid = row?.room.slice(3) ?? '';
  if (!isOn('tool:sticker') || !isOn('tool:qq') || (gid && quietRooms().has('qq:' + gid))) return false;
  const part = faceSegment(face, gid ? 'qq:' + gid : 'dm');
  if (!part) { log('表情包 ' + face.no + ' 號已不能使用，略過這張。'); return false; }
  const target = gid ? {group_id:Number(gid)} : {user_id:Number(peer)};
  const room = gid ? 'qq:'+gid : 'dm';
  const session = photos.session();
  photos.note(room, undefined, undefined, account);
  const sent = await bot.call(gid ? 'send_group_msg' : 'send_private_msg', {...target, message:[part]});
  if (sent?.message_id != null && photos.session() === session) {
    remember(sent, gid);
    photos.note(room,sent.message_id,face.hash,account);
    if (gid) photos.mark(selfId, room, sent.message_id, 'image');
  }
  if (gid) {
    sentNow(gid);
    noteQQReply(row, {log});
  }
  log('QQ ' + (gid ? '群聊' : '私訊') + '已發表情包 ' + face.no + ' 號。');
}



const gaveUp = (where, tell) => async (text, row, err, tries) => {
  log(`${where}那句試了 ${tries} 次都發不出去，跳過：${err.message}｜${text.slice(0, 60)}${row.skippedFace ? '，跟圖也沒發' : ''}`);
  if (tell) gaveUpQQ(FISH_GROUP_OUTBOX_FILE,row);
  if (tell) await tellGroup(failedNote(text, row, err, tries)).catch((e) => log(`沒告訴到她：${e.message}`));
};
let draining = false, lastDrain = 0, prevOwnAt = ''; 


const sentAt = new Map();
const sentNow = (gid) => { const a = sentAt.get(gid) ?? []; a.push(Date.now()); if (a.length > 30) a.shift(); sentAt.set(gid, a); };
let groupHold = 0;

const drain = setInterval(async () => {
  if (draining || !bot.ready()) return;
  const fast = isOn('mech:fast');
  if (!fast && Date.now() - lastDrain < 1000) return;
  lastDrain = Date.now();
  draining = true;
  try {
    let gid = ''; 
    if (Date.now() >= groupHold) await drainOutbox(withReceipt(FISH_GROUP_OUTBOX_FILE, async (text, row) => {
      const m = /^qq:(\d+)$/.exec(String(row.room ?? ''));
      if (!m || !groupsNow().includes(m[1])) return false; 
      gid = m[1];
      if (row.face) return sendFace(row.face, row);
      if (row.audio) { await sendSong('send_group_msg', { group_id: Number(m[1]) }, text, row.audio); sentNow(m[1]); return; }
      if (row.voice) { await sayVoice('send_group_msg', { group_id: Number(m[1]) }, text, row.voice, row); sentNow(m[1]); return; }
      for (const [i, part] of fishParts(text).entries()) {
        if (i > 0 || !fast) await pause(1500); 
        remember(await bot.call('send_group_msg', { group_id: Number(m[1]), message: outgoing(part, i === 0 ? row.replyTo ?? '' : '') }), m[1]);
        sentNow(m[1]);
        noteQQReply(row, {log});
      }
      log(`她在 QQ 群 ${m[1]}${row.replyTo ? '（回覆）' : ''}：${text.slice(0, 60)}`);
    }), { faces: true, file: FISH_GROUP_OUTBOX_FILE, offsetFile: `${FISH_GROUP_OUTBOX_FILE}.qq.offset`, onGiveUp: gaveUp('QQ 群', true) }).catch((e) => {
      const wait = rateWait(e.message, sentAt.get(gid) ?? []);
      if (!wait) throw e; 
      groupHold = Date.now() + wait;
      log(`QQ 群 ${gid} 這一分鐘能發的則數滿了，${Math.round(wait / 1000)} 秒後再試：${e.message}`);
    });
    
    await drainOutbox(async (text, row) => {
      if (row.via !== 'qq') return;
      
      const peer = Number.isSafeInteger(row.account) && row.account > 0 ? ownersNow()[row.account] ?? owner : owner;
      if (row.face) return sendFace(row.face, null, peer, peer === owner ? 0 : row.account);
      if (row.audio) return sendSong('send_private_msg', { user_id: Number(peer) }, text, row.audio);
      if (row.voice) return sayVoice('send_private_msg', { user_id: Number(peer) }, text, row.voice);
      const gap = burstGap(row, prevOwnAt); prevOwnAt = row.at ?? ''; 
      if (gap) { showTyping(peer); await pause(gap); }
      for (const part of fishParts(text)) remember(await bot.call('send_private_msg', { user_id: Number(peer), message: outgoing(part) }));
      log(`她主動私訊（QQ）：${text.slice(0, 60)}`);
    }, { faces: true, file: FISH_OUTBOX_FILE, offsetFile: `${FISH_OUTBOX_FILE}.qq.offset`, onGiveUp: gaveUp('QQ 私訊', false) });
  } catch (e) {
    log(`QQ 群的話沒發出去（下次再試）：${e.message}`);
  } finally { draining = false; }
}, 200);


const roster = createQQRooms({ bot, updated(rooms) {
  groupNames.clear();
  for (const room of rooms) groupNames.set(room.id, room.name);
  const added = autoPick('qq', rooms.map((r) => r.id), envGroups, { before: lastRooms });
  if (added.length) log(`她在的 QQ 群多了 ${added.join('、')}：自動收了、先不學（不要收的話到工作台「橋接」頁關掉）`);
  publish();
} });
const friends = createFriendBridge({ bot, owner:ownersNow, publish, log, typing:showTyping });


function publish() {
  writeStatus('qq', { connected: bot.ready(), me: selfId, ...roster.status(), picked: groupsNow(), ...friends.status() });
}


async function report() {
  photos.sweep();
  void friends.refresh();
  if (!await roster.refresh()) publish();
}
const reporter = setInterval(() => { report().catch(() => {}); }, 60_000);

log(`開始：除原帳號外另認 ${ownersNow().length-1} 個主人帳號，QQ 群 ${groupsNow().length ? groupsNow().join('、') : '（沒設，不收群組）'}，叫她的名字 ${names.join('、')}`);

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { clearInterval(drain); clearInterval(reporter); bot.close(); process.exit(0); });
