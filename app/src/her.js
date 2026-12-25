




import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { authorized, DSH_URL_FILE, ensureToken, GROUP_ROUTE, groupRunLog, isDoc, MEDIA_MAX, mediaNote, MIND_ROUTE, missedNote, MOOD_FEEL, moodLine, OUTBOX_FILE, PIC_DIR, gateRecent, lastToOwner, privateRecent, privateRows, queueSay, readBody, ROUTE, saidKeep, savePics, sayTool, send, TOKEN_FILE, URL_FILE, viaNote, voiceChannelTool, voiceSayTool, voiceTones } from '../dsh-bridge/lib/index.js';
import { privateWindowStart } from '../dsh-bridge/lib/index.js'; 
import { ownerDayDocs } from '../dsh-bridge/lib/daydigest.js'; 
import { tailRows } from '../dsh-bridge/lib/review.js';
import { createGroupSamples, rotationFromRounds } from '../dsh-bridge/lib/room-pairs.js';
import { qqUsed } from '../dsh-bridge/lib/qq-rsi.js';
import { MAI } from '../dsh-bridge/lib/mai.js'; 
import { alarmsFact, alarmTool, createHome, dayKey, groupThread, ownerSaid, createOwnerTalk, ownerThread, OWNER_THREAD, HOME_DIR, THREAD, lastRestText, qqAccount, readJson, restNow, restTool, spaced, splitSay, STATE_FILE, viaOf, writeJson } from '../dsh-bridge/lib/home.js';
import { dream } from '../dsh-bridge/lib/dream.js';
import { asksNotebooks, createNotebookFacts, wikiOpenTool } from '../dsh-bridge/lib/wiki.js';
import { WAKE_SOURCE } from '../dsh-bridge/lib/home.js';
import { personaFit } from '../dsh-bridge/lib/persona-fit.js';
import { sourceKey, validKey, withdrawnKeys } from '../dsh-bridge/lib/withdrawals.js';
import { authoredRanges, callsByName, otherAddress } from '../dsh-bridge/lib/group-focus.js';
import { mentionsSelfName, selfStatement } from '../dsh-bridge/lib/chatlog.js';
import { toTw } from '../dsh-bridge/lib/tw.js';
import { isRoom } from '../dsh-bridge/lib/paths.js';
import { createAcquaintances, exchanges } from '../dsh-bridge/lib/acquaintances.js';
import { createFriendChat, friendResting, noteUsage } from '../dsh-bridge/lib/friend-chat.js';
import { askModel, dropScript, MIND } from '../dsh-bridge/lib/mind.js';
import { createDailyDiary } from '../dsh-bridge/lib/diary.js';
import { privateSnapshot } from '../dsh-bridge/lib/index.js';
import { askJudge, followFacts, groupChat, judgePatience, judgeRecollect, judgeUrge, talkChat } from '../dsh-bridge/lib/subconscious.js';
import { STICKER_FACT, createGroup, freshChat, heardName, tagVoiced, GROUP_ACTS_FILE, GROUP_EVENTS_FILE, GROUP_LINE_MAX, GROUP_LOG_FILE, GROUP_OUTBOX_FILE, GROUP_STATE_FILE, SPACE_FACT, readGroupLog, samePlaces, GROUP_SPLIT, DM_SPLIT, groupLogTool, groupNewsLine, groupTalkFact, groupHere, heardBefore, withLeadAt, repeatedLines, repeatWords, spoken15, PRIVATE_FACT, privateTalkFact, groupWakeTool, heardLine as groupLastSaid, toldIn as groupTold, quietRooms, summarizeGroup } from '../dsh-bridge/lib/group.js';
import { chatLine, keepChat, peopleSaid, searchChat } from '../dsh-bridge/lib/chatlog.js';
import { publicQuotes } from '../dsh-bridge/lib/public-quotes.js';
import { boardDays, boardScope, recentRoomThread, topicBackground } from '../dsh-bridge/lib/chatlog.js';
import { chatRangeText, memoryHint, ownerDayFact } from '../dsh-bridge/lib/chatlog.js';
import { daysAgo, mergeOwnerRows, ownerRows, pastFacts, pastFactsSifted, whoIs } from '../dsh-bridge/lib/chatlog.js'; 
import { searchTalk } from '../dsh-bridge/lib/recall.js';
import { dropWrong, hideFileLabels, hitExcerpt, mention, queryDate } from '../dsh-bridge/lib/recall.js';
import { agoOf, cleanQuery, NIGHT_TAIL, queryTerms, recallTalk, windowOf } from '../dsh-bridge/lib/recall.js'; 
import { correctedAnswers, lookupGroup, recallChat } from '../dsh-bridge/lib/chatlog.js'; 
import { asksPast, cardsText, freshCards, groupSafeCards, createAutoRecall,createRecall, createWarm, dropPinned, ICLOUD_BACKUP, talkSearchTool, talkWith, episodesFact, episodesSince, talkDbFile, fadedNews, keepTalkTool, VOICE_POOL } from '../dsh-bridge/lib/recall.js';
import { rememberTool } from '../dsh-bridge/lib/memories.js';
import { admitWords, askSide, beforeTurns, claimCheck, createMind, cursedWords, dropThen, exitCheck, filesTool, GROUP_THINK, needsRewording, oneBeatRound, roastSaid, scoldSaid, speakMode, privateGuide, recordBalance, replySystem, seeImageTool, usedHints } from '../dsh-bridge/lib/mind.js';
import { MOUTH, mouthSay, MOUTH_FACT, samplePairs } from '../dsh-bridge/lib/mouth.js';
import { createHot } from '../dsh-bridge/lib/hotwords.js';
import { createLearner, EXPRESSIONS, learnedFact, LIVE, nearHabits, pickHabits, readExpressions, warmHabits } from '../dsh-bridge/lib/expressions.js';
import { FEEL, recordFeeling, updateFeel } from '../dsh-bridge/lib/feel.js';
import { glossed, HOOK_WAKE, lateFact, NET_SLANG, openingText, pickNet } from '../dsh-bridge/lib/hijack.js';
import { forLearning, noteRows, noteSpeech } from '../dsh-bridge/lib/ai-names.js';
import { isAiName, looksAi } from '../dsh-bridge/lib/ai-names.js';



import { FACE, FACES_DIR, QQ_RECENT_FILE, legacyStickerReceipts, qqTool, createPhotoRecall } from '../dsh-bridge/lib/qq.js';
import { isOn, setting } from '../dsh-bridge/lib/settings.js';
import { pastClaim } from '../dsh-bridge/lib/past-claim.js';
import { createConversationFacts, attachedFiles, asksForPrivateFile, SHARED_DOC } from '../dsh-bridge/lib/conversation-facts.js';
import { createResume, memoryRef } from '../dsh-bridge/lib/turn-notes.js';
import { elsewhereFacts, planFacts, planLine, planTool, todayLine } from '../dsh-bridge/lib/plan.js';
import { createTriggers } from '../dsh-bridge/lib/triggers.js';
import { inHelperResults, readStudy, studyTool } from '../dsh-bridge/lib/study.js';
import { forumTool } from '../dsh-bridge/lib/forum.js';
import { createMemeHint, heardFact, memeTool, noteHeard } from '../dsh-bridge/lib/meme.js';
import { createLexiconHint, lexiconTool } from '../dsh-bridge/lib/lexicon.js';
import { createCallback } from '../dsh-bridge/lib/callback.js'; 
import { restartOf } from '../dsh-bridge/lib/group.js'; 
import { webSearchTool as baseWebSearch, mwmblGate } from '../dsh-bridge/lib/web.js';
import { newsTool } from '../dsh-bridge/lib/news.js';
import { accountsReader, bybitTool, groupBybitTool, pnlNudge, snapshotKeeper, tradesToday, yesterdayLine } from '../dsh-bridge/lib/bybit.js';
import { holdingNow } from '../dsh-bridge/lib/bybit.js'; 
import { TRADE_LESSONS_FILE, noteEither } from '../dsh-bridge/lib/bybit-lessons.js';
import { PNL, recordPnlAll, syncHindsight } from './providers/bybit.js';
import { noLearn, ownerAccounts } from './providers/bridges.js';
import { createMc } from '../dsh-bridge/lib/mc.js';
import { gameTool } from '../dsh-bridge/lib/au-actions.js';
import { createAu, createAuMeeting, createAuThread, MEET_SPEAK, meetingHeard } from '../dsh-bridge/lib/au.js';
import { createDayDigest, DIGEST, TONE, toneFile, noPicPaths } from '../dsh-bridge/lib/daydigest.js';
import { createOwnerDays, ownerDayLines, OWNER_DAY } from '../dsh-bridge/lib/daydigest.js'; 
import { commonIn, lessonFacts, lessonLine, lessonsFor, mineIn, noteCorrection, PICK, pickLessons, sampleLines, withoutAvoid, withoutCorrected } from '../dsh-bridge/lib/lessons.js';
import { CONTEXT } from '../dsh-bridge/lib/context-log.js';

const groupCommon = () => { try { return commonIn(readGroupLog(GROUP_LOG_FILE).slice(-2000).map((r) => r.text)); } catch { return () => false; } };


const herCommon = () => { try { return mineIn([...readGroupLog(GROUP_LOG_FILE).filter((r) => r.mine).slice(-1000).map((r) => r.text), ...privateRows(0).flatMap((r) => r.her ?? []).slice(-1000)]); } catch { return () => false; } };

const TRADE_LEARN = { lessonsFile: TRADE_LESSONS_FILE, learnOn: () => isOn('mech:tradelearn') };
const mwmbl = mwmblGate();

const webSearchTool = () => baseWebSearch({ mwmbl });



export const noteHis = (said, herLast) => noteEither(said, herLast, { tradeOn: () => isOn('mech:tradelearn'), judge: askJudge, had: holdingNow(), speech: () => (isOn('mech:quiz') ? noteCorrection(said, herLast, { judge: askJudge, common: groupCommon(), mine: herCommon() }) : null) });
import { pendingLines, pendingTool } from '../dsh-bridge/lib/pending.js';
import { checkWatches } from '../dsh-bridge/lib/bybit-watch.js'; 
import { CAL, refreshCalendar } from './providers/calendar.js'; 
import { EVENTS_FILE } from '../dsh-bridge/lib/mind.js';
import { ACTS_FILE } from '../dsh-bridge/lib/mind.js';
import { photoFile } from '../dsh-bridge/lib/qq-photos.js';
import { mediaTurn, officialViews, senseTools, listeningTools } from '../dsh-bridge/lib/senses.js';
import { clockStamp, TALK_FILE } from '../dsh-bridge/lib/home.js';
import { BILI_SHOT_DIR, biliTool, createWatcher } from '../dsh-bridge/lib/bili.js';
import { readingTool } from '../dsh-bridge/lib/reading.js';
import { withViews } from '../dsh-bridge/lib/vision.js';
import { roomTools, roomViews, hideAttachments, sharedTalk, groupTaskError, withoutStickerNotes, hideStickerNotes, hideStickerNumbers } from '../dsh-bridge/lib/attachment-scope.js';
import { audioText, speakReady } from '../dsh-bridge/lib/hear.js';
import { hearDirect, musicTools } from '../dsh-bridge/lib/ears-direct.js';
import { shellTools } from '../dsh-bridge/lib/shell.js';
import { createDesktop } from '../dsh-bridge/lib/desktop.js';
import { BACKUP, snapshotIfChanged } from '../dsh-bridge/lib/home-backup.js';
import { BRIDGE_DIR, HER_WORK_DIR, isQQGroup, looksOwner } from '../dsh-bridge/lib/paths.js';
import { singAvailability, singLine, singTool, unsentSongs, watchSingJobs } from '../dsh-bridge/lib/sing.js';
import { createResultKeeper } from '../dsh-bridge/lib/result-keeper.js';
import { catchPhrases, COMPARE, compareFact, createCollector, LEARN, learnFiles, pairsOf, similarText, somePhrases, statsFact } from '../dsh-bridge/lib/learnfrom.js';
import { createPeople, peopleFact, peopleTool, uidOf } from '../dsh-bridge/lib/people.js';
import { personFact } from '../dsh-bridge/lib/people.js'; 
import { docTool } from '../dsh-bridge/lib/doc.js';
import { createScroller, SHOT_DIR, socialTool } from '../dsh-bridge/lib/social.js';

export const HER_PORT = Number(process.env.HER_PORT) || 3014;
const GROUP_WAKE_ROUTE = ROUTE.replace(/say$/, 'group-wake'); 
const GROUP_MODE_ROUTE = ROUTE.replace(/say$/, 'group-mode'); 
const FRIEND_ROUTE = ROUTE.replace(/say$/, 'qq-friend'); 
const REST_START_ROUTE = ROUTE.replace(/say$/, 'rest-start'); 
const REST_END_ROUTE = ROUTE.replace(/say$/, 'rest-end'); 
const GROUP_TURNS_ROUTE = ROUTE.replace(/say$/, 'group-turns'); 
const AU_ROUTE = ROUTE.replace(/say$/, 'au'); 
const MC_ROUTE = ROUTE.replace(/say$/, 'mc'); 
const KNOWLEDGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'knowledge'); 
const WARM_ROUTE = ROUTE.replace(/say$/, 'warm'); 
const REACT_ROUTE = ROUTE.replace(/say$/, 'react'); 
const TYPING_ROUTE = ROUTE.replace(/say$/, 'typing'); 
const HELPER_MS = 11 * 60_000; 




export function postLocal(url, { method = 'POST', headers = {}, body = '', signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...headers, 'content-length': Buffer.byteLength(body) }, signal }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(data) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}


export { privateRecent };



export const VOICE_NOTE_MS = 30 * 60_000;
let voiceNote = { text: '', at: 0 };
export function voiceNoteFor(full, short, now = Date.now()) {
  if (full !== voiceNote.text || now - voiceNote.at > VOICE_NOTE_MS) { voiceNote = { text: full, at: now }; return full; }
  return short;
}


export async function askDsh(body, { timeoutMs = 15_000, urlFile = DSH_URL_FILE, tokenFile = TOKEN_FILE, fetchFn = postLocal } = {}) {
  const base = fs.readFileSync(urlFile, 'utf8').trim();
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const res = await fetchFn(`${base}${MIND_ROUTE}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`DSH 回 ${res.status}`);
  return res.json();
}






export function remoteHelper(ask = askDsh, { group = false, room = () => '', now = Date.now, file = '' } = {}) {
  const waiting = [];
  const keep = () => { if (file) try { fs.writeFileSync(file, JSON.stringify(waiting)); } catch { /* 公開版省略內部註記 */ } };
  return {
    ask: (task, files = []) => {
      const error = group && groupTaskError(task, files);
      if (error) return Promise.resolve(error);
      const target = group && room();
      const job = { task: String(task), at: now() };
      const waitMs = HELPER_MS * (waiting.length + 1);
      waiting.push(job); keep();
      return ask({ action: 'helper', task, files, ...(group ? { group: true } : {}), ...(target ? { room: target } : {}) }, { timeoutMs: waitMs })
        .then((r) => String(r?.report ?? '小弟什麼都沒交回來。'))
        .catch((err) => (/abort|timeout/i.test(String(err?.name ?? '')) ? `小弟 ${waitMs / 60_000} 分鐘還沒交回來，這件沒等到。` : `小弟叫不到（DSH 沒開或出錯：${String(err?.message ?? err).slice(0, 120)}），這件沒做。`))
        .finally(() => { waiting.splice(waiting.indexOf(job), 1); keep(); });
    },
    isHelper: () => false,
    pending: () => group ? waiting.map(({ at }) => ({ at })) : [...waiting],
  };
}


export function lostHelperJobs(file, actsFile, now = Date.now()) {
  let jobs = [];
  try { jobs = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 0; }
  if (!Array.isArray(jobs) || !jobs.length) return 0;
  try { fs.appendFileSync(actsFile, jobs.map((j) => `${JSON.stringify({ at: now, name: 'helper', what: String(j.task ?? '').slice(0, 120), got: `派出去的時候（${clockStamp(new Date(j.at)).slice(5, 16)}）還在等，你的程式重開了，這件小弟交回的結果沒收到（小弟那邊可能已經做完）；要的話再派一次。` })}\n`).join('')); } catch { /* 公開版省略內部註記 */ }
  try { fs.writeFileSync(file, '[]'); } catch { /* 公開版省略內部註記 */ }
  return jobs.length;
}


export async function listenFiles(files, transcribe = file => audioText(file, { direct: hearDirect })) {
  const results = [];
  for (const file of files) {
    try {
      const r = await transcribe(file);
      results.push([r.note, r.text].filter(Boolean).join('\n') || '沒有聽寫結果。');
    } catch (err) { results.push(`這個音檔轉不了字：${String(err?.message ?? err).slice(0, 120)}`); }
  }
  return results.join('\n');
}


export async function lookFirst(helper, pics, waitMs, onLate) {
  const local = typeof helper === 'function';
  const job = local ? helper(pics) : helper.ask('聽星夢傳來的這些語音或音檔（說話的語音轉成字，聽得出的語氣也寫；是歌就用新耳朵 dsh-better-ears 聽節奏和拍子、調性和和弦、段落、響度）', pics);
  const seen = await Promise.race([job, new Promise((r) => { setTimeout(() => r(''), waitMs).unref?.(); })]);
  if (local) {
    if (seen) return `\n\n（程式轉的字：\n${seen}\n）`;
    job.then(rep => onLate(`（程式轉字完成，交回來的是：\n${rep}\n）`)).catch(() => {});
    return '\n\n（程式正在轉字，完成後會叫你看）';
  }
  if (seen) return `\n\n（小弟先幫你看了、聽了他傳的：\n${seen}\n）`;
  job.then((rep) => onLate(`（小弟看完、聽完他剛才傳的圖或語音了，交回來的是：\n${rep}\n）`)).catch(() => {});
  return '\n\n（小弟還在看、聽他傳的圖或語音，做完會叫你看）';
}







export function feelSeen(name, text, { ask = askDsh, on = () => isOn('mech:mood') } = {}) {
  if (!on() || !MOOD_FEEL.tools.includes(name) || !String(text ?? '').trim()) return;
  ask({ action: 'feel', text: String(text).slice(0, MOOD_FEEL.chars), weight: MOOD_FEEL.weight }).catch(() => { /* 公開版省略內部註記 */ });
}



export function feelHeard(text, { ask = askDsh, on = () => isOn('mech:mood') } = {}) {
  if (!on() || !String(text ?? '').trim()) return;
  ask({ action: 'feel', text: String(text).slice(0, MOOD_FEEL.chars), weight: 1 }).catch(() => { /* 公開版省略內部註記 */ });
}



let feeling = null;
export function feelFrom(happened, seen = false, { on = () => isOn('mech:mood'), ask = askSide /* 公開版省略內部註記 */ } = {}) {
  if (!on() || !String(happened ?? '').trim()) return feeling;
  
  feeling = updateFeel(happened, { ask, seen, system: replySystem(undefined, !isOn('mech:script')) }).catch(() => '');
  return feeling;
}
const after = (ms, v) => new Promise((r) => { setTimeout(() => r(v), ms).unref?.(); });
const RECALL_WAIT = 1000; 




export const VOICE_ASSOC = { dailyMax: 10, withinMs: 30 * 60_000, rounds: 8 };
export function voiceAssoc({ loose, judge = judgeRecollect, rows = () => privateRows(Date.now() - VOICE_ASSOC.withinMs), on = () => isOn('mech:associate'), now = () => new Date() } = {}) {
  let day = '', n = 0; 
  return async () => {
    if (!on()) return '';
    if (day !== dayKey(now())) { day = dayKey(now()); n = 0; }
    if (n >= VOICE_ASSOC.dailyMax) return '';
    const chat = talkChat(rows().filter((r) => String(r.me ?? '').startsWith('（語音頻道')).slice(-VOICE_ASSOC.rounds));
    if (!chat.trim()) return '';
    const fact = await Promise.resolve(loose(chat.slice(-400))).then((cands) => judge(chat, cands)).catch(() => '');
    if (!fact) return '';
    n += 1;
    return `\n\n（潛意識：${fact}）`;
  };
}


export const FREE_WISH = '\n\n（星夢說過：想讓你去看脫口秀、相聲、串子影片，學別人怎麼講話；可以派小弟去 B 站搜、看，看到想學的說法記進 study。看不看、看什麼你決定。）'

export const PRACTICE_WISH = '\n（星夢說過：無聊的時候可以拿 Bybit 模擬帳戶練習交易，慢慢學、形成你自己的策略；練不練、怎麼練你決定。）'




export async function feelPatience(text, recent = '', { ask = askDsh, judge = judgePatience, on = () => isOn('mech:mood'), seen = () => {} } = {}) {
  if (!on() || !String(text ?? '').trim() || /^（語音頻道・/.test(String(text))) return 'none';
  const event = await judge(String(text), recent, undefined, seen).catch(() => 'none');
  if (event !== 'none') await ask({ action: 'patience', event }).catch(() => { /* 公開版省略內部註記 */ });
  return event;
}

export function mirrorToDsh(me, her, { ask = askDsh, on = () => isOn('mech:mood') } = {}) {
  if (!on() || /^（語音頻道・/.test(String(me))) return;
  ask({ action: 'mirror', me: String(me), her }).catch(() => { /* 公開版省略內部註記 */ });
}




let collector = null;
const learner = () => (collector ??= createCollector());
const studySource = (quote) => inHelperResults(quote, EVENTS_FILE) || learner().has(quote);


function noteSingDone(text) {
  try { fs.appendFileSync(GROUP_ACTS_FILE, `${JSON.stringify({ at: Date.now(), name: 'sing', what: '之前叫的，程式回報結果', got: String(text).replace(/\s+/g, ' ').trim().slice(0, 900) })}\n`, { mode: 0o600 }); } catch { /* 公開版省略內部註記 */ }
}




try { noteRows(readGroupLog(GROUP_LOG_FILE)); } catch (err) { groupRunLog('群組紀錄沒數成', String(err?.message ?? err).slice(0, 120)); }
let liveStore = null;
const liveLearned = () => (liveStore ??= createLearner({ ask: askSide /* 公開版省略內部註記 */, log: (s) => groupRunLog(s) }));

const learnedIn = (place) => (place && isOn('mech:learn') ? liveLearned().list(samePlaces(place, readJson(GROUP_STATE_FILE, {}).places)) : []);

let peopleStore = null, acquaintances = null;
const peopleOf = () => (peopleStore ??= createPeople({ seed: () => readGroupLog(GROUP_LOG_FILE), impression: (uid, room) => room ? acquaintances?.group(uid, room) ?? '' : '' }));



const EAR_DIRS = [PIC_DIR, BILI_SHOT_DIR, HER_WORK_DIR];

const probes = (await musicTools(EAR_DIRS, { log: (s) => console.warn('[her]', s) })).filter(t => t.name === 'audio_probe');
const MUSIC_TOOLS = [...listeningTools(), ...probes];


function fitLookup(parts, limit, duplicates) {
  const over = parts.join('\n\n').length > limit;
  const rest = parts.map(part => part.split('\n')), kept = rest.map(() => []);
  const note = over ? '\n…（還有未列的內容）' : '';
  let left = limit - note.length - (parts.length - 1) * 2;
  while (rest.some(lines => lines.length)) {
    for (const [i, lines] of rest.entries()) {
      if (!lines.length) continue;
      const next = lines.splice(0, kept[i].length ? 1 : 2).join('\n');
      const cost = next.length + (kept[i].length ? 1 : 0);
      if (cost > left) { lines.length = 0; continue; }
      kept[i].push(next);
      left -= cost;
    }
  }
  const sections = kept.map(lines => lines.join('\n'));
  
  if (duplicates.size) {
    const [head, ...cards] = sections.pop().split('\n');
    const visible = new Set(sections.join('\n').split('\n'));
    const extra = cards.filter(card => !visible.has(duplicates.get(card)));
    if (extra.length) sections.push([head, ...extra].join('\n'));
  }
  return sections.filter(Boolean).join('\n\n') + note;
}


function groupQuestion(row, line, shown, manual) {
  const ranges=authoredRanges(row.text,row.authored);
  if (row.authored!==undefined && !ranges.length) return '';
  
  const end=ranges.at(-1)?.[1] ?? row.text.length;
  const note=/^\n+（[^\r\n]*）$/u;
  const suffix=row.text.slice(end);
  
  const thread=/^\n\n（你們這一串在講的圖：(?:\n[A-Za-z]:[\\/][^\s（）]+\.(?:png|jpe?g|gif|webp|mp4|mov))+）$/iu.test(suffix);
  if (suffix && !thread && (!note.test(suffix) || /傳了|圖片|表情|檔案|附件|轉發|語音|字幕|影片|引用|這一串在講的圖/u.test(suffix))) return '';
  const original=row.text.slice(0,end);
  if (shown!==original && !(shown.startsWith(original) && note.test(shown.slice(end)))) return '';
  const quote=/^（回覆 你那則「[^\n]*」）\r?\n/u.exec(row.text)?.[0] ?? '';
  if (quote && (!line.quotedSelf || line.quotedRoom!==row.room || line.to?.re!=='self' || !ranges.length)) return '';
  if (!quote && (line.to?.re || row.text.startsWith('（回覆'))) return '';
  const body=original.slice(quote.length);
  const at=line.to?.at ?? [];
  if (at.some(x=>x!=='self') || (!quote && !at.includes('self') && !callsByName(line))) return '';
  const start=quote.length+(body.match(/^(?:[@＠]你\s+)+/u)?.[0].length ?? 0);
  if (start>quote.length && !at.includes('self')) return '';
  if (thread && (!quote || start===quote.length || shown!==original || ranges.length!==1 ||
      ranges[0][0]<quote.length+2 || ranges[0][0]>start)) return '';
  let query=original.slice(start);
  if (ranges.length) {
    
    const authored=ranges.map(([a,b])=>row.text.slice(Math.max(start,a),b)).filter(Boolean);
    if (authored.join('').trim()!==query.trim()) return '';
    query=authored.join('\n');
  }
  query=query.trim();
  if (!query || query.length>300 || /[「」『』“”"'《》\[\]【】@＠<>\\/\x60]|（(?:回覆|轉發|傳了)|私[訊讯聊下信]|[別别]群|其他群|隔壁群|(?:說|说|轉述|转述)[：:]/u.test(query)) return '';
  return manual || /[？?嗎吗]|為什麼|为什么|怎麼|怎么|誰|谁|哪[裡里來来]|什麼|什么|是不是|記不記得|记不记得/u.test(query) ? query : '';
}


export function createGroupSelfEvidence({getGroup,logFile,dir,enabled,restart,now=Date.now}) {
  return ({room,line,visible,deadline,manual=false,stage})=>{
    
    function source(pass={}) {
      const group=getGroup();
      if (!isRoom(room) || group.turnRoom()!==room || !enabled(room)) return;
      const batch=group.episodeBatch(), calls=batch.filter(l=>l.called);
      const l=calls.find(x=>String(x.no)===line.id), t=now(), before=Math.min(...batch.map(x=>x.at));
      if (!l || !manual && calls.length!==1 || !Number.isFinite(before) || batch.some(x=>x.room!==room || x.at>t) ||
          !Number.isSafeInteger(l.no) || l.no<=0 || String(l.no)!==line.id || batch.filter(x=>x.no===l.no).length!==1 ||
          !uidOf(l.uid) || l.uid.split(':')[0]!==room.split(':')[0] || !l.place || !l.speaker ||
          l.speaker!==line.speaker || l.text.length>=GROUP_LINE_MAX ||
          t-l.at>300000 || otherAddress(line) || otherAddress(l) || /^(?:有人|你|群友|（.*）)$/u.test(l.speaker) ||
          !l.owner && (isAiName(l.speaker) || looksAi(l.speaker))) return;
      const key=sourceKey(room,l.messageId);
      if (!key || (l.eventKey && l.eventKey!==key) || (pass.withdrawn??=withdrawnKeys(dir)).has(key)) return;
      const rows=(pass.rows??=readGroupLog(logFile)).filter(r=>r.eventKey===key || (r.room===room && r.no===l.no && !r.mine));
      const r=rows[0], at=Date.parse(r?.at);
      if (rows.length!==1 || r.room!==room || r.no!==l.no || r.eventKey!==key || r.place!==l.place ||
          r.uid!==l.uid || r.speaker!==l.speaker || r.text!==l.text || Boolean(r.owner)!==Boolean(l.owner) ||
          !Number.isFinite(at) || at<l.at || at>t || JSON.stringify(r.to)!==JSON.stringify(l.to) ||
          [r,l].some(x=>!x.called || x.mine || x.bot || x.voice || x.elsewhere || x.unconfirmed || x.inferred ||
            x.estimated || x.shared || x.quotedAccount || x.viaSelf || x.revoked || x.deleted || x.withdrawn ||
            x.hasFiles || x.files?.length || x.forwarded || x.wanDirected)) return;
      const query=groupQuestion(r,l,line.text,manual);
      if (!query || !visible.includes(line.text)) return;
      return {query,before,since:restart(room,l.place),stamp:JSON.stringify([before,l.at,at,key,l.uid,l.place,l.owner,l.to,r.authored])};
    }
    const src=source(stage);
    if (!src) return;
    
    const valid=(at,pass={})=>{
      try {
        
        const seen=pass.sources??=new Map();
        if (!seen.has(source)) seen.set(source,source(pass));
        const current=seen.get(source);
        return current?.stamp===src.stamp && current.query===src.query && current.since<=at && at<src.before;
      } catch { return false; } 
    };
    if (manual) {
      const words=toTw(src.query).toLowerCase();
      
      const generic=/^(?:[請你我幫先再就去來]|自己)*(?:查|找|翻|搜)(?:一?下|一?[查找翻搜]|看|記憶|紀錄|記錄|聊天|[啊呀吧啦嘛])*$/u.test(words.replace(/[\s，,。！!？?]/gu,''));
      return {valid,generic,mentions:term=>mentionsSelfName(words,term)};
    }
    if (performance.now()>=deadline) return;
    const hit=selfStatement(talkDbFile(logFile),{room,...src,deadline});
    if (!hit || visible.includes(hit.r.text)) return;
    const text='群組 '+chatLine(hit.r);
    if (text.length>100 || /[\r\n]/.test(text) || hideAttachments(text)!==text || hideStickerNotes(text)!==text) return;
    
    return {text,own:[hit.r.text],row:{room,place:hit.r.place,at:hit.r.at,mine:true},
      valid:pass=>valid(hit.r.at,pass) && hit.valid()};
  };
}


function rankLabel(result, unit) {
  if (!result.judged) return `重排未完成，僅按字面排序，共 ${result.total} ${unit}`;
  if (result.lexOnly) return `重排沒有通過的結果，僅列該時段字面符合的 ${result.rows.length} ${unit}`;
  if (result.rows[0]?.origin) return `重排通過 ${result.total} ${unit}，先列同群本人原話`;
  return `重排通過 ${result.total} ${unit}，最像的在前`;
}


export function createGroupOwnerBoard({ group, logFile, readPrivate, days, pastOf, enabled: isOn, now = Date.now }) {
  
  const groupOwnerBoard = async () => {
    const board = isOn('mech:ownerboard'), facts = isOn('mech:boardfacts');
    if (!board && !facts && !isOn('mech:ownerday')) return '';
    try {
      const t = now(), here = group.ownerQuestions().slice(-1);
      const live = here.filter((r) => !r.mine && r.speaker === '星夢' && t - Date.parse(r.at) < OWNER_THREAD.liveMs);
      if (!live.length) return '';
      
      const { text: said, recentRoom } = live.at(-1), scope = boardScope(said, t, recentRoom);
      if (scope.invalid || asksForPrivateFile(said)) return '';
      const db = talkDbFile(logFile), parts = [];
      const privateRows = since => scope.where === 'group' ? [] : sharedTalk(readPrivate(since));
      
      const recentGroup = () => {
        const place = group.turnTo()?.place ?? '';
        const log = readGroupLog(logFile).filter((r) => !String(r.speaker).startsWith('（'));
        const from = Date.parse(log.filter(r => (r.place ?? '') === place).slice(-OWNER_THREAD.windowLines)[0]?.at ?? '') || t;
        const since = t - OWNER_THREAD.boardMs;
        const rows = mergeOwnerRows(ownerRows(db, since, t), log);
        const thread = ownerThread(rows, t, { skip: (r) => (r.place ?? '') === place && r.at >= from, since, budget: OWNER_THREAD.boardBudget });
        return thread;
      };
      
      const recentDm = () => {
        const priv = privateRows(t - OWNER_THREAD.dmMs);
        const dm = privateTalkFact(priv, OWNER_THREAD.dmRows).text;
        const dmLeft = dm ? priv.length - OWNER_THREAD.dmRows : 0;
        return dm + (dmLeft > 0 ? `（私訊那邊上面只列了最後 ${OWNER_THREAD.dmRows} 輪；這 ${Math.round(OWNER_THREAD.dmMs / 3600_000)} 小時還有 ${dmLeft} 輪沒列、更早的也沒列，query_memory 翻得到。）` : '');
      };
      if (board) {
        if (scope.recentRoom) return recentRoomThread(db, readGroupLog(logFile), scope.recentRoom, t);
        if (scope.recent === 'group') return recentGroup();
        if (scope.recent === 'dm') return recentDm();
      }
      
      if (!scope.where && !scope.span?.to && /上次|上回|那天|那次|之前|以前|還記得|記不記得|[說講]過/.test(scope.said)) {
        if (facts) { const said = live.map((r) => r.text).join('\n'); parts.push(whoIs(db, said, { now: t }), await pastOf(db, said, { now: t, talkRows: privateRows(0), recent: here })); }
      } else if (scope.topic) {
        if (facts && scope.win && scope.where !== 'dm' && /最早|第一句|幾點|什麼時候|醒|起床/.test(scope.said)) {
          parts.push(ownerDayFact(db,{room:group.turnTo?.()?.room,who:'星夢',logs:readGroupLog(logFile),win:scope.win,now:t}));
        }
        if (facts) parts.push(topicBackground(db, scope, privateRows(scope.since ?? 0)));
      } else if (scope.span?.to) {
        if (facts) parts.push(await pastOf(db, scope.said, { now: t, talkRows: privateRows(scope.span.from), recent: here, boardSpan: scope.span, ...(scope.where !== 'dm' && {room:group.turnTo?.()?.room, logs:readGroupLog(logFile)}) }));
        if (!scope.where && !scope.win?.hours) {
          const ownerDays = { text: show => boardDays(days.text(show), scope) };
          if (isOn('mech:ownerday')) parts.push(ownerDays.text(OWNER_DAY.showGroup));
        }
      }
      return parts.filter(Boolean).join('\n');
    } catch { return ''; }
  };
  return groupOwnerBoard;
}


export function memoryPlaces(place, places, rows, room = places[place]) {
  if (!place) return [];
  const names = new Set(samePlaces(place, places));
  const rooms = new Set(rows.filter(r => r.place === place && r.room).map(r => r.room));
  if (!room && rooms.size === 1) room = [...rooms][0];
  if (places[place] && room !== places[place]) return [];
  for (const r of rows) if (r.room && r.room !== room) names.delete(r.place);
  return [...names];
}


function memoryPairs(rows, places) {
  const answers = new Map(), pairs = [];
  exchanges(rows, [], places, (q, a, room, guessed) => {
    const pair = { room, uid: q.uid, ...(guessed && { estimated: true }), inferredPlaces:[q,a].filter(r=>!r.room).map(r=>r.place),
      at: Date.parse(q.at), place: q.place, speaker: q.speaker, text: q.text, mine: 0,
      replyAt: Date.parse(a.at), reply: a.text, timesAt: [Date.parse(a.at)] };
    answers.set(a, pair);
    pairs.push(pair);
  });
  const last = new Map();
  for (const r of rows) {
    if (!r.mine || !r.room) continue;
    if (!r.part || r.replyNo) { last.set(r.room, answers.get(r)); continue; }
    const p = last.get(r.room);
    if (p && r.text && !r.elsewhere && !/^\[(?:圖片|表情包)/.test(r.text)) {
      p.reply += ' ' + r.text;
      p.timesAt.push(Date.parse(r.at));
    }
  }
  return pairs;
}


export function saveMessageMedia(body, dir, received) {
  const quoted = [], files = savePics(body.images, dir, Date.now(), MEDIA_MAX, (file, m) => {
    if (m.quoted) quoted.push(file);
    else if (!body.photoOnly) received?.(file,m);
  });
  return { files, quoted, fresh:files.filter(f => !quoted.includes(f)) };
}

const FRIEND_TALKS = 5; 

const replyLabel = (r) => (r.estimated ? `你 ${Math.round((r.replyAt - r.at) / 1000)} 秒後說（時間相鄰，沒確認是在回這句）` : '你回');

function hideLookupFiles(row) {
  return { ...row, me: hideFileLabels(row.me), her: (row.her ?? []).map(hideFileLabels) };
}

export function createMemoryFor(auto, { groupLog: GROUP_LOG_FILE, privateRows, peopleOf, now = Date.now, rank, freshChat:readFresh, here = () => null, getPlaces = () => ({}), prefetch = () => true, restart = () => 0 }) {
  
  async function render({ rec, recallTalk, recallChat }, { q, who, day, priv, only, t0, talkPart, lookup }) {
    const parts = [], terms = queryTerms(q);
    
    
    let friend = null;
    if (lookup.group && !priv && !lookup.onlyRoom && lookup.speaker && !looksOwner(who)) {
      try { friend = peopleOf().only(who); } catch { /* 公開版省略內部註記 */ }
      lookup.friend = friend;
      
      lookup.says = (says) => Boolean(friend) && mention(says, friend.find, Infinity) !== '';
      lookup.about = (text) => lookup.says([text]);
    }
    
    const told = (says, max) => (friend ? mention(says, friend.find, max, terms) : '');
    let memories = [];
    const ago = (src) => { const a = agoOf(src, t0); return a ? `，${a}` : ''; };
    const cq = cleanQuery(q);
    if (cq) { const cards = await rec.cards(cq, { terms: queryTerms(q), span: windowOf(q, day, t0), minChars: 2 }).catch(() => []);
      memories = cards;
    } else if (q) memories = await rec.cards('', { span: windowOf(q, day, t0) }).catch(() => []);
    const tagV = lookup.tagV;
    
    if ((q || day) && only !== 'group') {
      const t = await recallTalk(privateRows(0), { query: q, date: day, limit: 8 });
      const hm = (ms) => clockStamp(new Date(ms)).slice(5, 16);
      
      const line = (r) => {
        const raw = t.sourceFor(r);
        const at = Date.parse(r.at), mine = r.kind === 'say' ? told([r.me], 120) : '', hers = told(r.her ?? [], 120);
        if (lookup.about && !mine && !hers) return '';
        const me = r.kind === 'say' ? mine || hitExcerpt(r.me, terms, 120) : '', her = hers || hitExcerpt((r.her ?? []).join(' '), terms, 120);
        const line = `[${daysAgo(at, t0)} ${hm(at)}] ${r.kind === 'say' ? `星夢：${me} / ` : ''}我：${her}`;
        lookup.inspect?.({ channel: 'dm', at, me: r.kind === 'say' ? String(r.me ?? '') : '', her: (r.her ?? []).join(' ') });
        if (r.source) lookup.used.set(r.source, line);
        lookup.hits.push({ channel: 'dm', at, line, me, her, files: attachedFiles(raw.me), ref: memoryRef('dm', at, raw.me, raw.her), ranked: t.judged && !t.lexOnly && t.ranked });
        return line;
      };
      const range = t.windowed && t.pool ? `那段時間（${hm(t.first)}～${hm(t.last)}；一天算到隔天早上 ${NIGHT_TAIL} 點）私訊共 ${t.pool} 輪，` : '';
      if (lookup.about) {
        
        const about = (!t.terms || (t.ranked && !t.lexOnly) ? t.rows : []).map(line).filter(Boolean);
        if (about.length) talkPart.push(`私訊原話（只列提到${friend.name}的）：\n${about.join('\n')}`);
      } else if (t.ranked) talkPart.push(`私訊原話（${range}${rankLabel(t, '輪')}）：\n${t.rows.map(line).join('\n')}`);
      else if (t.windowed && t.pool && (priv || !t.terms)) talkPart.push(`私訊原話（${range}${t.terms ? '沒有一輪對上要找的字' : '沒寫要找什麼字'}。那段時間分成這幾段，括號裡是星夢在那段說的幾句；要看哪一段，把那段裡的字寫進 query 再查）：\n${t.segs.map((s) => `- ${hm(s.from)}～${hm(s.to).slice(6)}：${s.rounds} 輪${s.quotes.length ? `（「${s.quotes.join('」「')}」）` : ''}`).join('\n')}\n那段時間最後幾輪：\n${t.rows.map(line).join('\n')}`);
      else if (t.windowed && !t.pool && priv) talkPart.push(`私訊原話：那段時間（${hm(t.around.from)}～${hm(t.around.to)}）沒有私訊${t.around.before ? `；在那之前最後一輪是 ${hm(t.around.before)}` : ''}${t.around.after ? `，之後第一輪是 ${hm(t.around.after)}` : ''}。`);
      else if (!t.windowed && !t.terms && t.rows.length) talkPart.push(`私訊原話（新的在前）：\n${t.rows.map(line).join('\n')}`);
    }
    if (priv) parts.push(...talkPart);
    const f = (who || day || q) && only !== 'dm' ? await recallChat(talkDbFile(GROUP_LOG_FILE), { who, date: day, query: q, limit: 10 }) : null;
    const cards = rec.confirm(memories);
    const corrected = correctedAnswers(talkDbFile(GROUP_LOG_FILE), new Set([...memories, ...cards]), lookup.near);
    
    if (lookup.originRoom) {
      const room=lookup.originRoom;
      lookup.corrected=r=>r?.room===room && corrected(r);
      for (const r of f?.rows ?? []) if (r.origin && lookup.corrected(r)) r.origin.corrected=true;
    }
    const names = lookup.place || f?.windowed || f?.ranked || f?.bad ? '' : [who, q].filter(Boolean).join(' ');
    const shown = new Set(); 
    const said = only === 'dm' ? '' : String(peopleSaid(talkDbFile(GROUP_LOG_FILE), names, { now: t0 }) ?? '').trim();
    if (f?.range?.total) {
      const current = lookup.here?.room;
      const verified = current && (!lookup.place || current === lookup.targetRoom)
        ? ownerDayFact(talkDbFile(GROUP_LOG_FILE), {room:current,who,date:day,logs:lookup.rows,win:windowOf(q,day,t0),now:t0}) : '';
      const missing = !f.rows.length && terms.length ? '這個時段沒有可列出、對上要找的字的原話。' : '';
      parts.push(verified + (who ? '按顯示名搜尋，可能包含同名者或其他群。' : '') + chatRangeText(f.range) + missing);
    }
    if (f?.exact && !f.rows.length) parts.push(`那天沒有找到${f.exact}的發言。`);
    if (said && !f?.ranked) parts.push(said);
    else if (f?.rows?.length) { parts.push(`群組原話（${f.ranked ? rankLabel(f, '則') : '新的在前'}）：\n${f.rows.map(tagV).map((r) => {
      lookup.inspect?.({ channel: 'group', at: r.at, place: r.place, speaker: r.speaker, text: r.text });
      const ref = memoryRef('group', r.place, r.at, r.speaker, r.text);
      const reply = r.reply && hitExcerpt(r.reply, terms, 120);
      const label = replyLabel(r);
      shown.add(r.at);
      r = { ...r, text: hitExcerpt(r.text, terms, reply ? 80 : 200) };
      const head = (r.unknownRoom ? '（群號不明）' : '') + chatLine(r).replace(/^\[/, `[${daysAgo(r.at, t0)} `);
      const line = head + (reply ? ` / ${label}：${reply}` : r.standalone ? '（你說過，沒有確認是在回誰）' : '') +
        (r.times > 1 ? `（同樣的話說過 ${r.times} 次，這是最新的一次）` : '');
      
      const answer = r.source?.doc?.split('\n我：')[1];
      const card = answer && cards.find(c => c.src === r.source.src && c.doc === r.source.doc);
      const continued = card && card.text.includes('（接著）');
      if (!continued && answer && reply?.includes(answer)) lookup.used.set(r.source, line);
      const ranked=f.judged && !f.lexOnly && f.ranked && !r.unknownRoom && !corrected(r);
      const claim=r.origin ?? r.attribution;
      
      const valid=()=>!claim.corrected && here()?.room===r.room && restart(r.room,lookup.here.place)<=claim.at && claim.valid();
      
      const reconcile=check=>{ if (check(r)) claim.corrected=true; };
      lookup.hits.push({ channel: 'group', ref, at: r.at, place: r.place, room: r.room, speaker: r.speaker, mine: Boolean(r.mine), line, text: r.text,
        ...(claim && { claim:{term:claim.term,at:claim.at,valid,reconcile} }), ...(r.origin && {origin:valid}),
        reply, estimated:r.estimated, matched: !!card && !continued,
        get ranked() { return ranked && !claim?.corrected && !r.correction?.(); } });
      return line;
    }).join('\n')}`); }
    
    if (f?.recent && !f.windowed) {
      const last = f.recent.filter((r) => !shown.has(r.at)).slice(0, FRIEND_TALKS);
      if (last.length) parts.push(`你跟${friend.name}在群裡最近說過的（新的在前${last.every((r) => friend.uid && r.uid) ? '' : '；沒有帳號可核對的是按顯示名找的，可能是同名的別人'}）：\n${last.map(tagV).map((r) => `${chatLine({ ...r, text: hitExcerpt(r.text, [], 80) }).replace(/^\[/, `[${daysAgo(r.at, t0)} `)} / ${replyLabel(r)}：${hitExcerpt(r.reply, [], 120)}`).join('\n')}`);
    }
    if (!priv) parts.push(...talkPart);
    const extra = cards.map((c) => {
      
      if (lookup.publicOnly || lookup.group) c = { ...c, text: hideStickerNotes(c.text), ...(c.doc && {doc:hideStickerNotes(c.doc)}) };
      const about = lookup.about && /^(?:對話|前幾天的事) /.test(c.src);
      const text = about ? told([c.doc ?? c.text], 160) : hitExcerpt(c.text, terms, c.text.includes('（接著）') ? Math.max(300,c.text.length) : 300);
      if (about && !text) return '';
      lookup.inspect?.({ channel: 'card', src: c.src, at: c.recordedAt, text: c.doc ?? c.text });
      const recorded = c.revision ? `（${c.revision}）` : c.recordedAt ? `（最初記下於 ${clockStamp(new Date(c.recordedAt)).slice(0, 16)}，沒有改寫紀錄）` : '';
      const line = `- [${c.src}${ago(c.src)}] ${recorded}${text}`;
      for (const [ref, raw] of lookup.used) {
        if (ref.src !== c.src || ref.doc !== c.doc) continue;
        if (ref.place && (String(c.text).includes('（接著）') || !ref.doc?.includes('\n我：'))) continue;
        lookup.duplicates.set(line, raw);
      }
      lookup.hits.push({ channel: 'card', ref: memoryRef('card', c.src, c.recordedAt, c.text), src: c.src, at: c.recordedAt, text, line, ranked: !c.via && !c.exact });
      return line;
    }).filter(Boolean);
    if (extra.length) parts.push(`翻到的記憶：\n${extra.join('\n')}`);
    
    
    lookup.parts = parts;
    
    if (lookup.onlyRoom) return parts.join('\n\n');
    if (who && !priv && only !== 'dm') {
      try {
        const people = peopleOf(), names = people.find(who);
        if (names.length === 1) {
          const name = names[0], profile = Boolean(people.profile(name));
          if (profile || people.card(name)) lookup.person = { name, profile };
        }
      } catch { /* 公開版省略內部註記 */ }
    }
    let pf = '';
    if (who && only !== 'dm') { try { pf = personFact(peopleOf(), who); } catch { /* 公開版省略內部註記 */ } }
    return pf ? `${pf}\n\n${parts.length ? parts.join('\n\n') : '（翻到的記憶、私訊和群組的原話這次都沒查到。）'}` : parts.join('\n\n');
  }

  
  
  return (rec) => async ({ query = '', person = '', date = '' } = {}, report, inspect, publicOnly = false, hint) => {
    const who = String(person ?? '').trim(), input = String(query ?? '').trim();
    const current = rec !== auto && here(), onlyRoom = hint?.onlyRoom;
    if (onlyRoom && (!prefetch() || !current?.place || current.room !== onlyRoom || /私訊|私讯|私信|私聊|私下/.test(input))) return '';
    
    const member = (w) => { try { return peopleOf().named(w); } catch { return true; } };
    const { query: q, place: requested, speaker } = lookupGroup(talkDbFile(GROUP_LOG_FILE), input, who, member);
    const place = onlyRoom ? current.place : requested;
    const day = String(date ?? '').trim() || queryDate(q);
    const only = /私訊|私讯|私聊|私下/.test(q) ? (/群/.test(q) ? '' : 'dm') : /群[裡里組组]|群聊/.test(q) ? 'group' : '';
    const priv = /私訊|私讯|私聊|私下/.test(q) || rec === auto, talkPart = [];
    const t0 = now();
    if (day && !windowOf('', day, t0)) return '日期無法辨認，這次沒有查詢。';
    
    let rows = [];
    const freshChat = file => (rows = readFresh(file));
    const tagV = tagVoiced(only !== 'dm' ? freshChat(GROUP_LOG_FILE) : []);
    const places = getPlaces() ?? {};
    const aliases = place ? memoryPlaces(place, places, rows, onlyRoom || places[place]) : null;
    if (onlyRoom && (!speaker || (requested && !aliases.includes(requested)))) return '';
    const targetRoom = place && (place === current?.place ? current.room : places[place]);
    const local = aliases?.slice() ?? (current ? memoryPlaces(current.place, places, rows, current.room) : []);
    if (current?.room && (!place || current.room === targetRoom) && !local.includes(current.place)) local.push(current.place);
    const lookup = { group: rec !== auto, publicOnly, only: onlyRoom ? 'group' : only, onlyRoom, place, aliases, local, rows, places, here:current, targetRoom,
      selfRoom: place ? targetRoom : current?.room, tagV, speaker, member, inspect, near: [], used: new Map(), duplicates: new Map(), hits: [] };
    if (only !== 'dm') lookup.pairs = memoryPairs(rows, places);
    if (isRoom(current?.room) && !publicOnly && !priv && !onlyRoom && !speaker && !hint && !/私信|[別别]群|其他群|隔壁群/u.test(q) &&
        (!place || targetRoom===current.room)) {
      lookup.originRoom=current.room;
      lookup.originSince=restart(current.room,current.place);
    }
    const explicit = /(?:我|你|自己|汀晚)(?:說|说|講|讲|答|回|承認)/.test(q);
    if (lookup.group && speaker && !/私訊|私讯|私聊|私下/.test(q) && local.length &&
        (!place || local.includes(current?.place))) {
      if (explicit || hint) lookup.self = hint || {};
    }
    const full = await render({
      
      rec: onlyRoom ? { cards: async () => [], confirm: () => [] } : { cards: (text, opts) => rec.cards(text, { ...opts, lookup, wikiQuery: q }), confirm: cards => rec.confirm?.(cards, lookup) ?? cards },
      
      recallTalk: async (original, opts) => {
        const input = lookup.about ? original.map(hideLookupFiles) : original;
        let rows = lookup.group ? sharedTalk(input).map((r, i) => ({ ...r, sourceIndex: i })) : publicOnly ? withoutStickerNotes(original) : original;
        
        if (lookup.about) rows = dropWrong(rows).filter((r) => lookup.says([r.kind === 'say' ? r.me : '', ...(r.her ?? [])]));
        const found = await recallTalk(rows, { ...opts, now: t0, rank, lookup });
        return { ...found, sourceFor: r => lookup.group ? original[r.sourceIndex] : r };
      },
      recallChat: (db, opts) => recallChat(db, { ...opts, now: t0, rank, lookup }),
    }, { q, who, day, priv, only: lookup.only, t0, talkPart, lookup });
    if (lookup.originRoom && here()?.room!==lookup.originRoom) return '';
    
    const parts = lookup.parts;
    let result = full;
    if (parts.length && (full.length > MAI.memChars || lookup.duplicates.size)) {
      let prefix = full.slice(0, full.length - parts.join('\n\n').length);
      if (prefix.length > MAI.memChars / 2) prefix = prefix.slice(0, MAI.memChars / 2 - 3) + '…\n\n';
      result = prefix + fitLookup(parts, MAI.memChars - prefix.length, lookup.duplicates);
    }
    if (publicOnly && !lookup.group) {
      result = hideStickerNotes(result);
      for (const h of lookup.hits) {
        h.line = hideStickerNotes(h.line);
        if (h.text) h.text = hideStickerNotes(h.text);
      }
    }
    if (lookup.group) {
      result = hideAttachments(result);
      for (const h of lookup.hits) {
        h.line = hideAttachments(h.line);
        if (h.text) h.text = hideAttachments(h.text);
        if (h.reply) h.reply = hideAttachments(h.reply);
      }
    }
    if (result.length>MAI.memChars) {
      const cut=result.lastIndexOf('\n',MAI.memChars);
      result=cut>0 ? result.slice(0,cut) : result.slice(0,MAI.memChars);
    }
    const lost=new Set(lookup.hits.filter(h=>h.claim && !h.claim.valid()).map(h=>h.line));
    if (lost.size) result=result.split('\n').filter(line=>!lost.has(line)).join('\n');
    if (report) {
      const lines = new Set(result.slice(0, MAI.memChars).split('\n'));
      report(lookup.hits.filter(h => lines.has(h.line)).sort((a, b) => result.indexOf(a.line) - result.indexOf(b.line)), lookup.person ?? null,lookup.corrected);
    }
    return result;
  };
}

export function groupToolsFor({ home, group, qq, rest }) {
  return roomTools(senseTools([sayTool(home, group), voiceSayTool(home, group), voiceChannelTool({ room: (exec) => (exec?.agent?.session?.header?.id === group.state.sessionId ? group.turnRoom() : '') }), forumTool(), restTool(rest, { groupSession: () => group.state.sessionId }), alarmTool(home, { groupSession: () => group.state.sessionId, ownerAsked: (exec) => groupHere(group)(exec)?.owner === true, placeOf: (exec) => groupHere(group)(exec)?.place ?? '' }) /* 公開版省略內部註記 */, peopleTool(peopleOf()), talkSearchTool(null, { group }), rememberTool(null, group), keepTalkTool(null, group, { logFile: GROUP_LOG_FILE }), wikiOpenTool(null, group), docTool([PIC_DIR]), ...MUSIC_TOOLS, withViews(biliTool(createWatcher({official:true})), BILI_SHOT_DIR, {view:officialViews}), readingTool(), groupLogTool(GROUP_LOG_FILE, { room: () => group.turnRoom() }), groupWakeTool(group), qq.groupTool ?? qq.tool, memeTool(), lexiconTool({ place: () => group.turnTo?.()?.place ?? '' }) /* 公開版省略內部註記 */, webSearchTool() /* 公開版省略內部註記 */, newsTool() /* 公開版省略內部註記 */, singFor(home, group), seeImageTool({ see: roomViews(roomPolicy(() => group),officialViews) }), groupBybitTool((exec) => groupHere(group)(exec)?.owner === true, { handy: () => !isOn('mech:bybitowner') || group.turnTo?.()?.owner === true /* 公開版省略內部註記 */, where: (exec) => `群組（${groupHere(group)(exec)?.place ?? ''}）`, ...TRADE_LEARN }) /* 公開版省略內部註記 */], EAR_DIRS), roomPolicy(() => group));
}


function roomPolicy(current) {
  return { pics: PIC_DIR, bili: BILI_SHOT_DIR, home: HOME_DIR, files: () => current().roomFiles(current().turnRoom()) };
}



export function privateToolsFor({ home, group, qq, gameSession }) {
  return senseTools([sayTool(home, group), voiceSayTool(home, group), voiceChannelTool(), planTool(), pendingTool() /* 公開版省略內部註記 */, studyTool({ inSource: studySource }), forumTool(), filesTool(), docTool([PIC_DIR]) /* 公開版省略內部註記 */, rememberTool(home, group), keepTalkTool(home, group, { logFile: GROUP_LOG_FILE }), wikiOpenTool(home, group, { gameSession }), peopleTool(peopleOf()), talkSearchTool(home, { group }), alarmTool(home, { groupSession: () => '' }), groupLogTool(GROUP_LOG_FILE), groupWakeTool(group), qq.tool, ...MUSIC_TOOLS, withViews(biliTool(createWatcher({official:true})), BILI_SHOT_DIR, {view:officialViews}), readingTool(), memeTool(), lexiconTool() /* 公開版省略內部註記 */, webSearchTool(), newsTool() /* 公開版省略內部註記 */, singFor(home, group), seeImageTool({see:officialViews}), bybitTool(TRADE_LEARN) /* 公開版省略內部註記 */], EAR_DIRS);
}


function songHistory(group, room) {
  return group.songHistory?.(room, isOn('mech:memory') && isOn('mech:ownerrecent'));
}


export function singFor(home, group, p) {
  const atGroup = (exec) => exec?.agent?.session?.header?.id === group.state.sessionId;
  return singTool({
    history: room => songHistory(group, room),
    p, 
    dirs: [PIC_DIR],
    where: (exec) => (atGroup(exec) && group.turnTo() ? { kind: 'group', to: group.turnTo() } : { kind: 'dm' }),
    send: async (job, text, file) => {
      text = hideStickerNumbers(text);
      if (job.where?.kind !== 'group') return home?.out ? home.out(text, { audio: file }) : queueSay(text, OUTBOX_FILE, new Date(), home?.state.lastVia, { audio: file }); 
      if (group.postTo(text, job.where.to, { audio: file }) === false) return { ok: false, note: `星夢在工作台關了你在${job.where.to?.place ?? '那個群'}的發言，歌沒發出去。` };
      const place = job.where.to?.place ?? '這個群';
      return { ok: true, note: text ? `歌和那句話發到 ${place} 了。` : `歌發到 ${place} 了。` };
    },
  });
}



export function lastUsed(name, actsFile = ACTS_FILE) {
  try { return fs.readFileSync(actsFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }).filter((a) => a.name === name).at(-1)?.at ?? 0; } catch { return 0; }
}


export function ownTimeFacts(since = 0, { publicOnly = false, actsFile = ACTS_FILE, plan = planFacts, quiz = () => '' } = {}) {
  let acts = [];
  try { acts = fs.readFileSync(actsFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }).filter((a) => a.at > since).slice(-5); } catch { /* 公開版省略內部註記 */ }
  return ['', '這段時間是你自己的，可以用工具做你想做的事；做事不用說話：用工具時順便寫的字、整句用括號包起來的字只有你自己看得到，其他不用工具時寫的字才會傳給星夢。', plan(), acts.length ? `你上次醒來（${clockStamp(new Date(since)).slice(11, 16)}）之後用過：${acts.map((a) => `${a.name}${!publicOnly && a.what ? `「${String(a.what).slice(0, 40)}」` : ''}`).join('、')}。` : '', quiz(since)].filter((x, i) => i === 0 || x).join('\n');
}



export function recallQuery(text) {
  const t = String(text ?? '');
  if (t.startsWith('（語音頻道・')) return '';
  const tone = (s) => s.replace(/^（[^）]{1,4}）/, '').trim();
  if (t.startsWith('（語音頻道，')) return t.split('\n').filter((l) => l.startsWith('星夢：')).map((l) => tone(l.slice(3))).join(' ').trim();
  
  return tone(t.replace(/^（語音頻道[^）]*）/, '').replace(/^（你[^）]*）/, '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '')).trim();
}



export function sayLines(line, whole = false, split = GROUP_SPLIT, spaces = spaced /* 公開版省略內部註記 */) {
  let posting = Promise.resolve();
  return {
    post(t, quote, extra) {
      if (extra?.face) {
        posting = posting.then(() => line({type:'sticker', face:extra.face}));
        return;
      }
      const parts = extra?.voice || whole ? [t] : splitSay(t, split.max, spaces(), split.whole); 
      posting = posting.then(async () => {
        for (const [i, part] of (parts.length ? parts : [t]).entries()) {
          if (i) await new Promise((ok) => setTimeout(ok, Math.min(split.maxMs, split.baseMs + split.perCharMs * part.length)));
          line({ type: 'say', text: part, ...(quote && !i ? { quote: true } : {}), ...(extra?.voice ? { voice: extra.voice } : {}) });
        }
      });
    },
    done: () => posting,
  };
}


export function seedGroupSamples(room, context = CONTEXT.group, outbox = GROUP_OUTBOX_FILE) {
  if (!isQQGroup(room)) return [];
  return rotationFromRounds(room, tailRows(context, 2 * 1024 * 1024), tailRows(outbox, 512 * 1024));
}


export function startHer({ port = HER_PORT, log = (...a) => console.log('[汀晚]', ...a) } = {}) {
  const token = ensureToken();
  
  if (isOn('mech:habits')) warmHabits(readExpressions()).catch(() => {});
  const HELPER_WAIT_FILE = path.join(path.dirname(ACTS_FILE), 'helper-waiting.json'), GROUP_HELPER_WAIT_FILE = path.join(path.dirname(GROUP_ACTS_FILE), 'helper-group-waiting.json');
  for (const [f, acts] of [[HELPER_WAIT_FILE, ACTS_FILE], [GROUP_HELPER_WAIT_FILE, GROUP_ACTS_FILE]]) { const n = lostHelperJobs(f, acts); if (n) log(`上次關掉時還在等小弟 ${n} 件，記進她用過的工具`); }
  const helper = remoteHelper(askDsh, { file: HELPER_WAIT_FILE });
  const recall = createRecall({ backupDir: ICLOUD_BACKUP });
  const seenFiles = [ACTS_FILE, GROUP_ACTS_FILE]; 
  
  
  let groupTalkShown = 0;
  const groupTalkLine = () => { try { if (!isOn('mech:memory')) return ''; const t = Date.now(), f = groupTalkFact(talkWith(GROUP_LOG_FILE, '星夢', { since: Math.max(groupTalkShown, t - PRIVATE_FACT.withinMs), before: t - THREAD.withinMs, n: PRIVATE_FACT.rows })); if (f.text) groupTalkShown = f.last; return f.text; } catch { return ''; } };
  const frame = () => isOn('mech:memory'); 
  const notebookFacts = createNotebookFacts({ on: isOn });
  
  function wakeFacts(since, publicOnly) {
    
    const wikiLine = () => publicOnly || archNow() ? '' : notebookFacts();
    return [ownTimeFacts(since, { publicOnly, quiz: () => '' /* 公開版省略內部註記 */ }), digestLine(), episodesLine(since), fadedLine(), wikiLine(), au.notes() /* 公開版省略內部註記 */, memeLine() /* 公開版省略內部註記 */, yesterdayLine({ since: Number(since) || 0 }) /* 公開版省略內部註記 */].filter(Boolean).join('\n');
  }
  
  const notebookTools = (group, kind, said) => !group && frame() && (kind === WAKE_SOURCE || asksNotebooks(said)) ? ['my_files', 'wiki_open', 'people'] : [];
  
  const fadedLine = () => { try { return frame() ? fadedNews(talkDbFile(GROUP_LOG_FILE)) : ''; } catch { return ''; } };
  
  const episodesLine = (since) => { try { if (!frame()) return ''; const t = Date.now(); return episodesFact(episodesSince(GROUP_LOG_FILE, privateRows(0), { since: Math.max(Number(since) || 0, t - 86400_000), before: t }), t); } catch { return ''; } };
  const vecDb = talkDbFile(GROUP_LOG_FILE); 
  const auto = createAutoRecall({ seenFiles, groupLog: GROUP_LOG_FILE, frame, vecDb }); 
  const warm = createWarm((q) => auto.cards(q, { pool: VOICE_POOL, publicOnly: true })); 
  const lexHint = createLexiconHint(), groupLexHint = createLexiconHint(); 
  
  
  
  
  
  const BOARD_MEME = { aliases: true, judge: async () => false };
  const boardLex = createLexiconHint(), groupBoardMeme = createMemeHint(BOARD_MEME), dmBoardMeme = createMemeHint(BOARD_MEME);
  
  
  
  boardLex.repeatMs = 0;
  
  
  groupBoardMeme.repeatMs = 0; dmBoardMeme.repeatMs = 0;
  
  const earlierTalk = createCallback({ dbFile: talkDbFile(GROUP_LOG_FILE), places: () => readJson(GROUP_STATE_FILE, {}).places ?? {}, restart: (names) => Math.max(0, ...names.map((p) => restartOf(p))), logFile: GROUP_LOG_FILE });
  const memeHint = createMemeHint({ onHit: noteHeard }); 
  
  
  const jsonRows = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; } };
  let mineCache = { at: 0, lines: [] };
  const mineLines = () => { if (Date.now() - mineCache.at > 10 * 60_000) { const since = Date.now() - 7 * 86400_000; mineCache = { at: Date.now(), lines: [...readGroupLog(GROUP_LOG_FILE).filter((r) => r.mine && Date.parse(r.at) > since).map((r) => r.text), ...jsonRows(TALK_FILE).filter((r) => Date.parse(r.at) > since).flatMap((r) => r.her ?? [])].map((t) => String(t)) }; } return mineCache.lines; };
  const hot = createHot({
    background: () => [...readGroupLog(GROUP_LOG_FILE).filter((r) => forLearning(r.speaker, { mine: r.mine })).map((r) => r.text), ...jsonRows(MOUTH.corpus).map((p) => p.reply), ...jsonRows(learnFiles(LEARN.who).store).map((p) => p.reply), ...jsonRows(TALK_FILE).flatMap((r) => [r.me, ...(r.her ?? [])])].filter(Boolean),
    mine: (p) => mineLines().filter((t) => t.includes(p)).length, log,
  });
  
  
  let memeDay = '';
  const memeLine = () => { try { const t = new Date(); if (!isOn('mech:meme') || memeDay === dayKey(t)) return ''; let known = ''; try { known = fs.readFileSync(path.join(HOME_DIR, 'notes', '學梗.md'), 'utf8'); } catch { /* 公開版省略內部註記 */ } const f = heardFact(`${known}\n${readStudy().map((x) => x.phrase).join('\n')}`); if (f) memeDay = dayKey(t); return f; } catch { return ''; } };
  
  
  const ownerDays = createOwnerDays({ log, lines: (day) => { const from = new Date(`${day}T00:00:00`).getTime(), to = from + 86400_000; return ownerDayLines(ownerRows(talkDbFile(GROUP_LOG_FILE), from, to - 1), privateRows(from).filter((r) => Date.parse(r.at) < to)); },
    
    dmLines: (day) => { const from = new Date(`${day}T00:00:00`).getTime(), to = from + 86400_000; return ownerDayLines([], privateRows(from).filter((r) => Date.parse(r.at) < to)); },
    todayOn: () => isOn('mech:ownertoday') }); 
  
  const diary = createDailyDiary({
    log, ask: askModel, enabled: () => isOn('mech:diary') && isOn('tool:my_files'),
    resting: () => Boolean(restNow(home?.state)), trim: (text) => isOn('mech:script') ? text : dropScript(text),
    lines: (from, to) => ownerDayLines(ownerRows(talkDbFile(GROUP_LOG_FILE), from, to),
      privateRows(from - 1).filter((r) => Date.parse(r.heardAt ?? r.at) <= to)),
  });
  const digest = createDayDigest({ log, skipTone: noLearn /* 公開版省略內部註記 */ }); 
  const digestLine = () => (isOn('mech:digest') ? digest.line() : '');
  
  
  let groupTools = [];
  const assoc = createAutoRecall({ touch: false, reload: true, seenFiles, groupLog: GROUP_LOG_FILE, frame, vecDb, groupOnly: true }); 
  for (const r of [auto, assoc]) r.more(() => (isOn('mech:ownerday') ? ownerDayDocs() : [])); 
  const voiceRecollect = voiceAssoc({ loose: (q) => assoc.loose(q) }); 
  const groupHelper = remoteHelper(askDsh, { group: true, room: () => group.turnRoom(), file: GROUP_HELPER_WAIT_FILE });
  
  
  
  let dmRecall = null, groupFeeling = false;
  
  
  let dmPick = null;
  
  const styleForTurn = () => personaFit(replySystem(undefined, !isOn('mech:script')).split('\n').slice(1).join('\n'));
  const selectStyle = frame => styleForTurn()(frame);
  
  const compatibleIn = place => {
    const fit=styleForTurn();
    return learnedIn(place).filter(r=>fit.allow(r.style));
  };
  const habitsFor = (chat, place = '') => Promise.race([pickHabits(chat, { own: learnedIn(place), allow:styleForTurn().allow }), after(EXPRESSIONS.waitMs, [])]).catch(() => []); 
  
  
  const usedOf = (lines) => usedHints(spoken15(lines), [...NET_SLANG, ...catchPhrases(), '是吧']); 
  
  
  const realSamples = (chat, explicitFirst = false) => {
    if (!isOn('mech:voice')) return [];
    const lines = sampleLines(chat, 3);
    return samplePairs(lines.join(' '), { top: lines.length ? 8 : 0, random: lines.length ? 2 : 10, explicitFirst, avoid: chat, allow:styleForTurn().allow });
  };
  
  const groupRealSamples = chat => realSamples(chat, true);
  
  
  const sampleBotSamples = chat => collectSampleBot(chat);
  
  const collectSampleBot = async (chat, source) => {
    if (!isOn('mech:voice')) return [];
    const bare = (t) => String(t ?? '').replace(/（回覆[\s\S]*?」）|（[^）]*）|\[[^\]]*\]|@\S+/g, ' ').replace(/\s+/g, ' ').trim();
    
    
    
    try {
      const lines = sampleLines(chat, 4);
      const fit=styleForTurn(), allow=text=>fit.allow(bare(text));
      const got = lines.length ? [...await learner().similar(lines, { n: 6, allow }), ...learner().sample(8, Math.random, allow)] : learner().sample(14, Math.random, allow);
      const items = [...new Set(got.filter((p) => p.before?.length && bare(p.before.at(-1).text) && bare(p.reply)).map((p) => `「${bare(p.before.at(-1).text).slice(0, 40)}」→「${bare(p.reply)}」`))];
      if (source) for (const item of items) source.add(item);
      return items;
    } catch { return []; }
  };
  
  
  
  const habitsNear = async (analysis, rows = null) => {
    if (!analysis || !isOn('mech:habits')) return [];
    const fit=styleForTurn(), compatible=r=>fit.allow(r.style);
    if (rows) rows=rows.filter(compatible);
    let pool = rows || readExpressions().filter(compatible);
    if (rows) { const since = Date.now() - LIVE.nowMs; pool = rows.filter((r) => Number(r.heard) >= 2 || Number(r.last_at) > since); if (pool.length < 20) pool = [...new Set([...pool, ...rows.slice(0, 50)])]; }
    return nearHabits(analysis, withoutCorrected(pool)).catch(() => []); 
  };
  
  
  const dmFrame = async ({ heard, note = '' }) => {
    const said = String(heard ?? '').replace(/\s+/g, ' ').trim();
    const chat = [privateRecent(privateRows(0), 15), said ? `星夢：${said}` : ''].filter(Boolean).join('\n'); 
    const used = usedOf(privateRecent(privateRows(0), 60));
    const p = dmRecall; dmRecall = null; 
    
    
    const asIs = isOn('mech:asis') && !needsRewording(note, used);
    if (asIs && isOn('mech:draft')) return { chat, who: '星夢', target: said, asIs: true };
    const [recall, habits] = await Promise.all([p ? Promise.race([p, after(3000, '')]) : '', habitsFor(chat)]);
    
    
    return { chat, recall: [recall, isOn('mech:memory') ? peopleSaid(talkDbFile(GROUP_LOG_FILE), said) : ''].filter(Boolean).join('\n'), known: tradesToday(), habits, who: '星夢', target: said, phrases: somePhrases(undefined,{allow:styleForTurn().allow}), used, samples: [...await sampleBotSamples(chat), ...realSamples(chat)], ...(asIs ? { asIs: true } : {}) }; 
  };
  
  
  const groupFrame = async ({ heard = '', note = '' } = {}) => {
    const realSamples = groupRealSamples;
    const chat = group.chatLines(20);
    const said = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(String(heard).replace(/\s+/g, ' ').trim());
    const last = said ? [said[0], said[1], said[2].replace(/@你\s*/g, '').trim()] : chat.split('\n').reverse().map((l) => /^([^：:]{1,40})[：:]\s*(.*)$/.exec(l.trim())).find((m) => m && m[1] !== '你'); 
    const place = group.turnTo()?.place ?? '';
    
    
    
    
    
    const room = group.turnRoom(), local = isQQGroup(room);
    let reps = [], again = [], rows = [];
    try { rows = readGroupLog(GROUP_LOG_FILE); reps = repeatWords(rows, place).map((r) => r.word); again = repeatedLines(rows, place, note); } catch { /* 公開版省略內部註記 */ }
    
    
    const lines80 = group.chatLines(80);
    const mine15 = spoken15(lines80);
    
    
    
    const cursed = scoldSaid(last?.[2]) || roastSaid(last?.[2]) ? [...admitWords(mine15)] : [...cursedWords(mine15), ...admitWords(mine15)];
    
    
    
    
    
    const mode = isOn('mech:asis') ? speakMode(note, [...cursed, ...reps, ...usedOf(lines80)], again) : 'reword';
    const send = mode === 'pick' ? { pick: true } : mode === 'asIs' ? { asIs: true } : {};
    if (mode !== 'reword' && isOn('mech:draft') && isOn('mech:dodge')) return { chat, group: true, who: last?.[1] ?? '', target: last?.[2] ?? '', ...send };
    const [recall, habits] = await Promise.all([group.takeRecall(), local ? [] : habitsFor(chat, place)]);
    
    
    const base = { chat, recall, known: tradesToday(), habits, group: true, who: last?.[1] ?? '', target: last?.[2] ?? '', used: [...again, ...cursed, ...reps, ...usedOf(lines80)] };
    if (local) {
      const samples = await pickSamples(room, base.target, [], chat, { rows, words: base.target, legacy: true });
      return { ...base, samples, sampleSource: () => 'room', ...send };
    }
    return { ...base, phrases: compatibleIn(place).length >= LIVE.own ? [] : somePhrases(undefined,{allow:styleForTurn().allow}), samples: [...await sampleBotSamples(chat), ...realSamples(chat)], ...send };
  };
  
  const archNow = () => (isOn('arch:classic') ? '' : 'mai');
  
  
  
  
  
  
  
  
  const dmMaiFrame = async ({ heard, earlier = [], analysis = '' }) => {
    const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(), said = one(heard);
    const pk = dmPick; dmPick = null;
    
    if (pk && one(pk.said) !== said) dmPick = pk;
    const picked = pk && !dmPick && said && one(pk.said).startsWith(said) && Date.now() - pk.at < 120_000 ? await Promise.race([pk.p, after(PICK.waitMs, [])]) : [];
    const privateRows = privateSnapshot();
    const chat = [privateRecent(privateRows(0), 15), ...earlier.map(one).filter(Boolean).map((x) => `星夢：${x}`), said ? `星夢：${said}` : ''].filter(Boolean).join('\n');
    
    const timed = [privateRecent(privateRows(0), 15, { times: true, gaps: true }), ...earlier.map(one).filter(Boolean).map((x) => `星夢：${x}`), said ? `星夢：${said}` : ''].filter(Boolean).join('\n');
    return { chat: timed, who: '星夢', target: said, known: tradesToday(), phrases: somePhrases(undefined,{allow:styleForTurn().allow}), used: usedOf(privateRecent(privateRows(0), 60)), lessons: lessonsFor(chat, said, { picked }).map(lessonLine) /* 公開版省略內部註記 */, habits: await habitsNear(analysis) /* 公開版省略內部註記 */, samples: withoutAvoid([...await sampleBotSamples(chat), ...realSamples(chat)]) };
  };
  
  
  const groupMaiFrame = async ({ heard, analysis = '' }) => {
    const sampleBot = new Set();
    
    const sampleBotSamples = text => collectSampleBot(text,sampleBot);
    const realSamples = groupRealSamples;
    const chat = group.chatLines(20, { noPaths: true }), place = group.turnTo()?.place ?? '';
    const m = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(String(heard ?? '').replace(/\s+/g, ' ').trim());
    const target = String(m?.[2] ?? '').replace(/@你\s*/g, '').trim();
    const lines80 = group.chatLines(80), mine15 = spoken15(lines80);
    let reps = [], spokeAt = {}, rows = [];
    try { rows = readGroupLog(GROUP_LOG_FILE); reps = repeatWords(rows, place).map((r) => r.word); } catch { /* 公開版省略內部註記 */ }
    
    for (const r of rows.filter((x) => (x.place ?? '') === place && !x.mine).slice(-80)) spokeAt[r.speaker] = Date.parse(r.at);
    const cursed = scoldSaid(target) || roastSaid(target) ? [...admitWords(mine15)] : [...cursedWords(mine15), ...admitWords(mine15)];
    const base = { chat, who: m?.[1] ?? '', target, known: tradesToday(), used: [...cursed, ...reps, ...usedOf(lines80)], lessons: lessonsFor(`${chat}\n${target}`, m?.[1] === '星夢' ? target : '').map(lessonLine) /* 公開版省略內部註記 */, place, places: memoryPlaces(place, readJson(GROUP_STATE_FILE, {}).places ?? {}, rows, group.turnTo()?.room), spokeAt, roomRows: rows, mine: group.recentMine(rows), sampleBot };
    
    const room = group.turnRoom();
    if (isQQGroup(room) && !noLearn(room) && isOn('mech:learn') && isOn('mech:qqrsi')) {
      base.used = qqUsed(rows, room, base.used);
      base.retorts = group.retorts(rows);
    }
    if (isQQGroup(group.turnRoom())) return { ...base, samples: [] };
    const learned = compatibleIn(place); 
    return { ...base, phrases: learned.length >= LIVE.own ? [] : somePhrases(undefined,{allow:styleForTurn().allow}), habits: await habitsNear(analysis, learned) /* 公開版省略內部註記 */, samples: withoutAvoid([...await sampleBotSamples(chat), ...realSamples(chat)]) };
  };
  
  const groupSince=(room,place)=>Math.max(0,...memoryPlaces(place,group.state.places ?? {},[],room).map(p=>restartOf(p)));
  const memoryFor = createMemoryFor(auto, { groupLog: GROUP_LOG_FILE, privateRows, peopleOf, freshChat, restart:groupSince,
    getPlaces: () => readJson(GROUP_STATE_FILE, {}).places, here: () => group.turnTo(), prefetch: frame });
  
  const pastOf = (...a) => (isOn('mech:boardsift') ? pastFactsSifted(...a) : pastFacts(...a));
  
  const dmFacts = async (said) => {
    if (!isOn('mech:boardfacts') || !String(said ?? '').trim()) return '';
    try {
      const t = Date.now(), db = talkDbFile(GROUP_LOG_FILE), hint = memoryHint(said, { now: t });
      if (hint) return [whoIs(db, said, { now: t }), await pastOf(db, said, { now: t, talkRows: privateRows(0), told: true }), hint].filter(Boolean).join('\n');
      return [whoIs(db, said, { now: t }), await pastOf(db, said, { now: t, talkRows: privateRows(0) })].filter(Boolean).join('\n');
    } catch { return ''; }
  };
  
  const moodOn = () => isOn('mech:mood');
  const moodObserver = () => !moodOn() ? null : row => recordFeeling({
    ...row, enabled: moodOn, ask: askSide,
    canEstimate: row.channel === 'dm' || row.called || group.feelDue(row.ids),
    system: () => replySystem(undefined, !isOn('mech:script')),
  });
  
  const pastCheck = (said, opts) => isOn('mech:pastcheck') && pastClaim(said, {
    ...opts, rows: () => readGroupLog(GROUP_LOG_FILE), privateRows: () => privateRows(0),
  });
  const sharedDoc = docTool([PIC_DIR]);
  const conversations = createConversationFacts({ rows: () => readGroupLog(GROUP_LOG_FILE), enabled: at => isOn('mech:ownerboard', undefined, at),
    readDoc: args => sharedDoc.execute(args, { resultChars: MIND.resultChars, displayName: SHARED_DOC }) });
  const pickSamples = createGroupSamples({ isOn, noLearn, log, onlyRoom: isQQGroup, seed: seedGroupSamples, styleForTurn });
  
  
  
  function groupEpisode({visible}) {
    const room=group.turnRoom()
    if (!room || !knowing() || !isOn('mech:associate') || noLearn(room)) return ''
    return acquaintances.remember({room,lines:group.episodeBatch(),rows:readGroupLog(GROUP_LOG_FILE),visible})
  }
  
  function privateEpisode({said,visible,eventKey}) {
    if (!knowing() || !isOn('mech:associate')) return ''
    return acquaintances.remember({eventKey,dm:privateRows(Date.now()-30*86400000),said,visible})
  }
  const snap = snapshotKeeper({ read: accountsReader(), trades: () => tradesToday() });
  const gmind = createMind({ tidy: dropThen /* 公開版省略內部註記 */, wordOnce: () => true, dailyChat: true, moodObserver, turnAsk:mediaTurn, quoteCheck:()=>group.quoteCheck(), see: roomViews(roomPolicy(() => group),officialViews),
    conversations, pastCheck, ownerLine: (room, id, details) => group.ownerLine(room, id, details),
    originLine: (room, line, relation) => group.originLine(room, line, relation),
    episode: groupEpisode, selectStyle,
    selfEvidence:createGroupSelfEvidence({getGroup:()=>group,logFile:GROUP_LOG_FILE,dir:BRIDGE_DIR,
      enabled:room=>knowing() && isOn('mech:associate') && !noLearn(room) && !restNow(home?.state ?? {}),
      restart:groupSince}),
    groupAudience: (room, checkName) => group.groupAudience(room, checkName),
    echoes: (room, lines) => group.echoes(room, lines),
    replyLinks: (room, lines) => isQQGroup(room) && !noLearn(room) && isOn('mech:learn') && isOn('mech:qqrsi') ? group.replyLinks(room, lines) : [],
    callback: (room, asked, visible) => (isOn('mech:callback') ? earlierTalk(room, asked, visible) : ''), 
    
    ownerRecent: (room, visible, before, opts) => isOn('mech:memory') && isOn('mech:ownerrecent') ? earlierTalk.ownerRecent(room, visible, before, opts?.event) : '',
    ownerEvent: (room, before, current) => isOn('mech:memory') && isOn('mech:ownerrecent') && room === group.turnRoom() ? earlierTalk.ownerEvent(room, before, current) : null,
    eventStats: room => isQQGroup(room) && room === group.turnRoom() && !noLearn(room) && isOn('mech:learn') && isOn('mech:qqrsi'),
    resume: createResume(), groupSongs: () => group.songs, songState: (room, proof) => room ? singLine({ room, proof, history: r => songHistory(group, r) }) : '',
    unsentSong: room => unsentSongs({ room, history: r => group.songHistory?.(r, false) }), 
    
    mediaStatus: async kind => kind === 'song' ? singAvailability() : await speakReady({ timeoutMs: 500 }) ? '合成就緒' : '未確認合成就緒',
    selectSamples: pickSamples,
    handExtra: () => (isOn('mech:handnews') ? ['news', 'web_search'] : []) /* 公開版省略內部註記 */, spoke: (t) => Boolean(groupLastSaid(t, 'any')) /* 公開版省略內部註記 */ /* 公開版省略內部註記 */, layered: () => isOn('mech:layers'), draftSay: () => isOn('mech:draft') /* 公開版省略內部註記 */, dodgeSay: () => isOn('mech:dodge') /* 公開版省略內部註記 */, speakFrame: groupFrame, oneBeat: () => oneBeatRound() /* 公開版省略內部註記 */, acting: () => isOn('mech:hijack'), script: () => isOn('mech:script') /* 公開版省略內部註記 */, net: () => glossed(pickNet(3)) /* 公開版省略內部註記 */, opening: (o) => openingText(!o.heard && groupTold(o.text) ? { event: groupTold(o.text).replace(/^（([^）]+)）/, '$1：') /* 公開版省略內部註記 */ } : { heard: withLeadAt(readGroupLog(GROUP_LOG_FILE).filter((r) => r.place === group.turnTo()?.place), o.heard || groupLastSaid(o.text)) /* 公開版省略內部註記 */, event: HOOK_WAKE.test(o.text) || lateFact(o.text) ? o.text : '' /* 公開版省略內部註記 */ /* 公開版省略內部註記 */, before: HOOK_WAKE.test(o.text) ? '' : heardBefore(readGroupLog(GROUP_LOG_FILE).filter((r) => r.place === group.turnTo()?.place), o.heard || groupLastSaid(o.text), beforeTurns(o.text)) /* 公開版省略內部註記 */ }) /* 公開版省略內部註記 */, eventsFile: GROUP_EVENTS_FILE, clock: () => lastRestText(readJson(STATE_FILE, {})), actsFile: GROUP_ACTS_FILE, openingFile: '', tools: () => [...groupTools, ...au.tools('群組')] /* 公開版省略內部註記 */, helper: groupHelper, arch: archNow, chatLines: (n) => group.chatLines(n, { beforeBatch: true, ids: true }) /* 公開版省略內部註記 */, maiFrame: groupMaiFrame, memory: memoryFor(assoc) /* 公開版省略內部註記 */, pending: async (_kind, said = '') => [isOn('mech:prebybit') && group.turnTo()?.owner ? await snap.text() : '', isOn('mech:quiz') ? lessonFacts(said) : '' /* 公開版省略內部註記 */, await groupOwnerBoard() /* 公開版省略內部註記 */, isOn('mech:lexicon') ? boardLex({ place: group.turnTo()?.place ?? '', lines: [said] }) : '' /* 公開版省略內部註記 */, group.viaSelfFact(OWNER_THREAD.windowLines) /* 公開版省略內部註記 */, group.wakeNotice()].filter(Boolean).join('\n\n')/* 公開版省略內部註記 */, memeBoard: async (voices) => (isOn('mech:meme') ? (await groupBoardMeme(voices)).trim() : '') /* 公開版省略內部註記 */, history: () => group.history(setting('groupRecentChars')), chatKind: () => true, planner: () => isOn('mech:planner'), think: GROUP_THINK, audience: '群裡的人', heardOf: (t, kind) => groupLastSaid(t, true) || (kind === 'user' ? '' : groupLastSaid(t)) /* 公開版省略內部註記 */, onAct: (name, _args, text) => { if (MOOD_FEEL.tools.includes(name)) feelFrom(String(text ?? '').slice(0, 600), true); }, onLate: (text, to) => group.tell(text, to), lateTo: () => group.turnTo(), log, contextFile: CONTEXT.group /* 公開版省略內部註記 */ });
  const shownPeople = new Map(); 
  const groupCardsSeen = new Map(); 
  const group = createGroup({ sessionController: gmind.sc, on: gmind.on }, {
    quotes:publicQuotes(privateRows),
    stickerFact: () => archNow() === 'mai' ? '' : STICKER_FACT,
    onCalled: body => { if (body.owner === true && !body.quotedAccount) conversations.called(body.room, body.text); },
    canLearn: room => !isQQGroup(room) || !noLearn(room),
    topicEnabled: room => isQQGroup(room) && !noLearn(room) && isOn('mech:learn') && isOn('mech:qqrsi'),
    fresh: true, actsFile: GROUP_ACTS_FILE, logFile: GROUP_LOG_FILE, log: groupRunLog, summarize: summarizeGroup, speakReady /* 公開版省略內部註記 */,
    
    
    
    learnFor: async ({ place = '', lines = [] } = {}) => {
      const local = isQQGroup(group.turnRoom());
      const c = local ? null : learner(), n = c?.count() ?? 0, file = path.join(path.dirname(GROUP_ACTS_FILE), 'learn-told.json');
      const told = readJson(file, {});
      const out = [];
      const toward = lines.some((l) => l.called);
      
      
      if (n && !toward && (!told.count || n - told.count >= LEARN.step)) {
        told.count = n;
        out.push(`（這段是程式附的，不是群裡現在說的話、也不是對你說的：程式從群組紀錄收集了${LEARN.who}怎麼接話，現在 ${n} 組（前面別人說了什麼 → ${LEARN.who}回了什麼，原話照抄，不是規矩），之後${LEARN.who}說的會一直累積進去（live/學習素材/${LEARN.who}怎麼接話.md）。最近 30 組：
${c.recent(30)}
想學的說法，私訊那邊可以用 study 記（這裡${LEARN.who}的原話也算出處；群組這邊沒有 study）。要不要學、學哪句，你自己決定。）`);
      }
      
      
      
      
      if (!local && place) {
        let rows = [];
        try { rows = readGroupLog(GROUP_LOG_FILE); } catch { /* 公開版省略內部註記 */ }
        const first = Number(lines[0]?.at) || Date.now();
        out.push(compareFact(rows, place, Math.max(told.compared?.[place] ?? 0, first - COMPARE.withinMs), first));
        told.compared = { ...told.compared, [place]: first };
        const day = dayKey(new Date());
        if (told.stats?.[place] !== day) { const st = statsFact(rows, place); if (st) { out.push(st); told.stats = { ...told.stats, [place]: day }; } }
      }
      if (!local) writeJson(file, told);
      
      
      if (place && isOn('mech:hotwords')) { try { out.push(await hot.forGroup(place, readGroupLog(GROUP_LOG_FILE), String((lines.filter((l) => l.called).at(-1) ?? lines.at(-1))?.text ?? ''))); } catch (err) { groupRunLog('常用詞沒擺成', String(err?.message ?? err).slice(0, 120)); } }
      
      try { if (place && isOn('mech:lexicon')) out.push(groupLexHint({ place, lines: lines.filter((l) => !l.idle && !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（')).map((l) => l.text) })); } catch (err) { groupRunLog('詞表附註沒擺成', String(err?.message ?? err).slice(0, 120)); }
      try { if (!local) out.push(learnedFact(learnedIn(place))); } catch (err) { groupRunLog('學到的說法沒擺成', String(err?.message ?? err).slice(0, 120)); }
      return out.filter(Boolean).join('\n\n');
    },
    
    peopleFor: (lines) => peopleFact(peopleOf(), lines, shownPeople),
    
    aka: (name, uid) => peopleOf().aka(name, uid),
    
    toneFor: (place) => { const f = toneFile(DIGEST.dir, place); try { return { text: noPicPaths(fs.readFileSync(f, 'utf8')).trim().slice(0, TONE.tellChars), at: fs.statSync(f).mtimeMs }; } catch { return null; } }, 
    recall: async (text, { owner = false } = {}) => { 
      if (!isOn('mech:associate')) return '';
      const past = asksPast(text), cards = groupSafeCards(dropPinned(await assoc.cards(text, { pool: VOICE_POOL, sure: 0 })), owner);
      
      return cardsText(past ? cards : freshCards(cards, groupCardsSeen), undefined, { mask: !past });
    },
    recollect: async (rows) => (isOn('mech:associate') ? judgeRecollect(groupChat(rows), await assoc.loose(groupChat(rows).slice(-400))) : ''), 
    
    
    
    
    
    
    
    
    mood: () => '',
    
    feel: (text) => { /* 公開版省略內部註記 */ if (!archNow() && !groupFeeling) { groupFeeling = true; queueMicrotask(() => { groupFeeling = false; feelFrom(group.chatLines(20)); }); } },
    
    privateTalk: (since) => archNow() ? [] : sharedTalk(privateRows(since)), 
    talkWith: (who, since, before) => (isOn('mech:memory') ? talkWith(GROUP_LOG_FILE, who, { since, before, n: 3 }) : []), 
    peopleSaid: (t) => (isOn('mech:memory') ? peopleSaid(talkDbFile(GROUP_LOG_FILE), t, { lead: '這批有人' }) : ''), 
    lean: () => isOn('mech:fast') && archNow() === 'mai', 
    missedAsLine: () => archNow() === 'mai' && isOn('mech:missed'), 
    meme: ((h) => (lines, learns) => (isOn('mech:meme') ? h(lines, learns) : ''))(createMemeHint({ onHit: noteHeard })), 
    hook: () => (isOn('mech:follow') ? { open: true, facts: '' } : null), 
    rest: () => restNow(readJson(STATE_FILE, {})),
    endRest: () => home?.stopRest() ?? null, 
    claim: (words, heard, used, _think, o) => (isOn('mech:claim') ? claimCheck(words, heard, used, { ...o, group: true, resting: Boolean(restNow(readJson(STATE_FILE, {}))) }) : ''), 
    correct: (said, herLast) => noteHis(said, herLast), 
    
    
    
    
    alarms: () => alarmsFact(readJson(STATE_FILE, {})) + '要休息用 rest，給休息到幾點或休息幾分鐘（跟鬧鐘無關），時間到程式會再拿群裡的話給你看。' + elsewhereFacts({ actsFile: ACTS_FILE }) + tradesToday() /* 公開版省略內部註記 */ + au.line('群組'),
    
    gate: async (draft, shown, recent, own, others, room) => (!isQQGroup(room) && isOn('mech:mouth') && await mouthSay(draft, recent, { group: true, selectStyle:styleForTurn() })) || (isOn('mech:gate') && isOn('mech:script') ? exitCheck(draft, shown, { group: true, room, recent, own, others }) : draft) /* 公開版省略內部註記 */,
    guideNote: () => (!isQQGroup(group.turnRoom()) && isOn('mech:mouth') ? MOUTH_FACT : ''), 
    layered: () => isOn('mech:layers') && isOn('mech:planner'), 
  });
  const groupOwnerBoard = createGroupOwnerBoard({ group, logFile: GROUP_LOG_FILE, readPrivate: privateRows, days: ownerDays, pastOf, enabled: isOn });
  let home = null;
  
  const knowing = () => frame() && isOn('mech:acquaintances');
  acquaintances = createAcquaintances({ dir: BRIDGE_DIR, paced: true, requireKey: true, enabled: knowing,
    reload: () => ({ rows:readGroupLog(GROUP_LOG_FILE), dm:jsonRows(TALK_FILE), places:group.state.places }), resting: () => Boolean(restNow(home?.state ?? {})),
    ask: askModel, persona: () => replySystem(undefined, !isOn('mech:script')), usage: u => noteUsage(BRIDGE_DIR, Date.now(), u), log });
  let tools = [];
  
  
  let dmOnly = [];
  const desk = createDesktop({ log: (s) => console.warn('[her]', s) });
  process.once('exit', () => desk.close());
  
  const backupHome = (reason) => snapshotIfChanged({ reason }).then((r) => { if (!r.ok) console.warn('[汀晚] 她的家快照沒存成：', r.error); else if (!r.skipped) console.log(`[汀晚] 她的家存了一版快照：${r.version}（${r.files} 個檔）`); });
  setTimeout(() => backupHome('開起來'), 60_000).unref?.();
  setInterval(() => backupHome('每小時'), BACKUP.everyMs).unref?.();
  const resultKeeper = createResultKeeper({ log, enabled: () => isOn('mech:learn') && isOn('mech:qqrsi') }); 
  
  
  
  
  let auThread = null, meeting = null;
  
  const au = createAu({ validSession: (id) => meeting?.accepts(id), tell: (text) => (restNow(home.state) ? home.tell(text, 'au') : auThread.tell(text)), running: () => Boolean(auThread?.running()), talk: true, meet: { onEvent: (ev) => (restNow(home.state) ? home.tell(ev.text, 'au') : meeting.onEvent(ev)), over: () => meeting?.over() ?? '' }, forward: (text) => (restNow(home.state) ? false : (auThread.tell(text).catch(() => {}), true)), log });
  const mc = createMc({ enabled: () => isOn('tool:mc'), resting: () => Boolean(home && restNow(home.state)), tell: (text) => home.tell(text, 'mc'), running: () => Boolean(home?.state.running), names: ['汀晚', '汀晚晚', 'TingWan'], knowledgeDir: KNOWLEDGE_DIR, log });
  
  const triggers = createTriggers({ recall: (q) => auto.cards(q), notify: (text) => queueSay(text, OUTBOX_FILE, new Date(), home?.state.lastVia) });
  
  
  
  const dmHeard = (heard) => { const t = String(heard ?? '').trim(), mine = t && [...t].length <= 3 && !t.startsWith('（回覆') ? lastToOwner() : ''; return mine ? `（回覆 你那則「${mine.replace(/[\s」]+/g, ' ').trim().slice(0, 40)}」）${t}` : heard; };
  const ownerTalk = createOwnerTalk(() => isOn('mech:ownertalk'));
  
  const dmGroupBoard = () => { try { const rows = readGroupLog(GROUP_LOG_FILE), t = Date.now(); return [ownerTalk(rows, t), groupThread(rows, t)].filter(Boolean).join('\n'); } catch { return ''; } };
  const dmOpts = { layered: () => isOn('mech:layers'), draftSay: () => isOn('mech:draft') /* 公開版省略內部註記 */, speakFrame: dmFrame, turnAsk:mediaTurn, see:officialViews, wordOnce: () => true, arch: archNow, chatLines: (n) => privateRecent(privateRows(0), n, { times: true, gaps: true }) /* 公開版省略內部註記 */, maiFrame: dmMaiFrame, memory: memoryFor(auto), pending: async (kind, said = '') => [String(home?.restNote?.() ?? '').trim(), pendingLines(), kind === 'user' && isOn('mech:prebybit') ? await snap.text() : '' /* 公開版省略內部註記 */, dmGroupBoard() /* 公開版省略內部註記 */, isOn('mech:quiz') ? lessonFacts(said) : '' /* 公開版省略內部註記 */, kind === 'user' ? await dmFacts(said) : '' /* 公開版省略內部註記 */, kind === 'user' && isOn('mech:lexicon') ? boardLex({ lines: [said] }) : '' /* 公開版省略內部註記 */, kind === 'user' && isOn('mech:meme') ? (await dmBoardMeme(said.split('\n'))).trim() : '' /* 公開版省略內部註記 */, isOn('mech:ownerday') ? ownerDays.text() : '' /* 公開版省略內部註記 */, notebookFacts(kind, said)].filter(Boolean).join('\n\n') /* 公開版省略內部註記 */, handExtra: notebookTools, acting: () => isOn('mech:hijack'), script: () => isOn('mech:script') /* 公開版省略內部註記 */, net: () => glossed(pickNet(3)) /* 公開版省略內部註記 */, opening: (o) => openingText({ heard: dmHeard(o.heard), who: '星夢', event: o.kind === 'user' ? '' : o.text }), onAct: (name, _args, text) => { if (MOOD_FEEL.tools.includes(name)) feelFrom(String(text ?? '').slice(0, 600), true); }, tools: () => [...tools, ...dmOnly, ...desk.tools(), ...mc.tools(), ...au.tools()], helper, mood: () => (isOn('mech:mood') ? moodLine() : '') /* 公開版省略內部註記 */, clock: () => lastRestText(home?.state), chatNote: () => [planLine(), pendingLines() /* 公開版省略內部註記 */, singLine(), au.line() /* 公開版省略內部註記 */, au.notes() /* 公開版省略內部註記 */, groupNewsLine(GROUP_LOG_FILE, lastUsed('group_log')), ownerSaid(readGroupLog(GROUP_LOG_FILE)) /* 公開版省略內部註記 */, groupThread(readGroupLog(GROUP_LOG_FILE)), groupTalkLine(), todayLine(ACTS_FILE), tradesToday() /* 公開版省略內部註記 */, digestLine(), spaced() ? `（${SPACE_FACT}）` : '' /* 公開版省略內部註記 */].filter(Boolean).join('\n'), afterTool: triggers.afterTool, beforeEnd: triggers.beforeEnd, claim: (words, heard, used, think, o) => (isOn('mech:claim') ? claimCheck(words, heard, used, { think, ...o, resting: Boolean(restNow(readJson(STATE_FILE, {}))) }) : ''), planner: () => isOn('mech:planner'), guide: (t) => [privateGuide(t), privateGuide(t) && isOn('mech:mouth') ? MOUTH_FACT : ''].filter(Boolean).join('\n\n'), gate: async (draft, heard) => (isOn('mech:mouth') && await mouthSay(draft, gateRecent(heard), { selectStyle:styleForTurn() })) || (isOn('mech:gate') && isOn('mech:script') ? exitCheck(draft, heard, { recent: gateRecent(heard), looseTalk: true }) : draft) /* 公開版省略內部註記 */, onLate: (text) => home?.tell(text).catch((err) => log('小弟回報沒叫醒她', String(err?.message ?? err).slice(0, 120))), log, contextFile: CONTEXT.dm /* 公開版省略內部註記 */ };
  
  const mind = createMind({ ...dmOpts, episode: privateEpisode, selectStyle, ownerImpression: acquaintances.owner, dailyChat: true, lastVia: () => home?.state.lastVia, moodObserver, conversations, pastCheck, songState: () => singLine({ dmOnly: true }), resume: createResume(planLine),
    restState: () => {
      const active = restNow(home?.state);
      return { until: active?.until, forced: active?.forced, last: lastRestText(home?.state) };
    } });
  
  
  const auFrame = (o) => { const keep = dmRecall; dmRecall = null; const got = dmFrame(o); dmRecall = keep; return got; };
  const amind = createMind({ ...dmOpts, draftSay: () => true /* 公開版省略內部註記 */, arch: () => '' /* 公開版省略內部註記 */, tools: () => [...tools, ...mc.tools(), ...au.tools('遊戲')] /* 公開版省略內部註記 */, allowedTool: name => au.state.freeplay || gameTool(name), gamePlanMs: 30_000, think: { thinking: { type: 'disabled' } }, publicOnly: true, speakFrame: auFrame, openingFile: '' });
  auThread = createAuThread({ mind: amind, scope: () => au.state.round, out: (t) => home.out(t, undefined, true), groupLogFile: GROUP_LOG_FILE });
  
  amind.on('session/event', (_s, event) => { if (home) home.state.lastActivity = Date.now(); if (event?.type === 'turn/end') au.turnEnded(); });
  
  
  
  const meetingFrame = async ({ heard = '', note = '' } = {}) => {
    const chat = meeting.chatLines(20);
    const said = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(String(heard).replace(/\s+/g, ' ').trim());
    const mine15 = chat.split('\n').filter((l) => l.startsWith('你：')).slice(-15).join('\n');
    const used = [...cursedWords(mine15), ...admitWords(mine15), ...usedOf(chat)];
    const base = { chat, group: true, who: said?.[1] ?? '', target: said?.[2] ?? '' };
    const mode = isOn('mech:asis') && isOn('mech:draft') && isOn('mech:dodge') ? speakMode(note, used, []) : 'reword';
    if (mode !== 'reword') return { ...base, ...(mode === 'pick' ? { pick: true } : { asIs: true }) };
    return { ...base, recall: '', habits: await habitsFor(chat), phrases: somePhrases(undefined,{allow:styleForTurn().allow}), used, samples: [...await sampleBotSamples(chat), ...realSamples(chat)] };
  };
  const mmind = createMind({ allowedTool: name => name === 'au', ...MEET_SPEAK /* 公開版省略內部註記 */, spoke: (t) => Boolean(meetingHeard(t)), layered: () => isOn('mech:layers'), speakFrame: meetingFrame, oneBeat: () => oneBeatRound(), acting: () => isOn('mech:hijack'), script: () => isOn('mech:script'), net: () => glossed(pickNet(3)), opening: (o) => openingText(o.heard ? { heard: o.heard, before: heardBefore(meeting.rows(), o.heard, 3) } : { event: o.text }), eventsFile: path.join(path.dirname(EVENTS_FILE), 'au-meeting-events.jsonl'), clock: () => lastRestText(readJson(STATE_FILE, {})), openingFile: '', tools: () => au.tools('開會'), history: () => meeting.history(setting('groupRecentChars')), chatKind: () => true, planner: () => isOn('mech:planner'), think: GROUP_THINK, audience: '遊戲裡的人', heardOf: (t) => meetingHeard(t), onAct: (name, _args, text) => { if (MOOD_FEEL.tools.includes(name)) feelFrom(String(text ?? '').slice(0, 600), true); }, log });
  meeting = createAuMeeting({ mind: mmind, say: (t) => au.say(t), currentFacts: () => au.meetingStatus(), log });
  mmind.on('session/event', () => { if (home) home.state.lastActivity = Date.now(); });
  
  home = createHome({ sessionController: mind.sc, on: mind.on, get: () => undefined }, { outboxFile: OUTBOX_FILE, groupLogFile: GROUP_LOG_FILE, send: (t, extra) => queueSay(t, OUTBOX_FILE, new Date(), extra?.via ?? home.state.lastVia, extra), sub: { follow: followFacts /* 公開版省略內部註記 */, urge: judgeUrge, recall: async (rows) => (isOn('mech:associate') ? judgeRecollect(talkChat(rows), await auto.loose(talkChat(rows).slice(-400))) : '') /* 公開版省略內部註記 */ }, wakeFacts, dream: (t) => dream({ t: t.getTime() }), freeNote: () => FREE_WISH + PRACTICE_WISH + (isOn('mech:digest') ? digest.tone() : '') /* 公開版省略內部註記 */, groupInBoard: () => archNow() === 'mai' /* 公開版省略內部註記 */, log }); 
  
  
  const photoRecall = createPhotoRecall({picDir:PIC_DIR, facesDir:FACES_DIR, files:room=>group.roomFiles(room), enabled:()=>isOn('mech:photorecall')});
  const qq = qqTool({ ownerAccounts, picDir: PIC_DIR, imageDirs: [PIC_DIR, BILI_SHOT_DIR, SHOT_DIR, HOME_DIR], muted: (gid) => quietRooms().has(`qq:${gid}`), here: groupHere(group), facesDir: FACES_DIR, onSent: (to, text) => { if (to.place) group.noteMine(text, to); },
    photoLog: photoFile(GROUP_LOG_FILE), rememberPhoto: photoRecall.sent,
    faceLimit: FACE.capacity,
    receiptFile: path.join(BRIDGE_DIR, 'qq-sticker-receipts.json'), recentFile: QQ_RECENT_FILE, log,
    legacyReceipts: () => legacyStickerReceipts(readGroupLog(GROUP_LOG_FILE), PIC_DIR, mediaNote) });
  tools = privateToolsFor({ home, group, qq, gameSession: () => auThread?.sessionId() });
  dmOnly = [withViews(socialTool(createScroller()), SHOT_DIR), ...shellTools()];
  
  mind.on('session/event', (_s, event) => {
    if (event?.type === 'turn/end') mc.turnEnded(); 
    if (event?.type !== 'tool/call' || event.data?.name !== 'my_files') return;
    let args = {};
    try { args = JSON.parse(event.data.arguments || '{}'); } catch { /* 公開版省略內部註記 */ }
    if (args.action === 'read') recall.noteTool('read', args);
  });

  groupTools = groupToolsFor({ home, group, qq, rest: restAction });
  
  
  watchSingJobs({ tell: (job, text) => (job.where?.kind === 'group' ? (noteSingDone(text), group.tell(text, job.where.to)) : home.tell(text, 'helper', Infinity)), log }); 
  let saidBefore = ''; 
  
  async function onSay(req, res) {
    const ticket = home.reserveSay();
    try { return await receiveSay(req, res, ticket); } finally { ticket.release(); }
  }

  
  async function receiveSay(req, res, ticket) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    const text = String(body.text ?? '').trim();
    if (!text) return send(res, 400, { error: 'text 不能為空' });
    
    if (body.scene === 'group' || body.guest === true || body.channel) return send(res, 200, { ok: false, said: 0, note: '只收星夢本人的私訊。' });
    if (archNow() !== 'mai' || body.inVoice || text.startsWith('（語音頻道')) { ticket.release(); ticket = null; }
    
    
    const lastSaid = lastToOwner() || saidBefore;
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    const line = (obj) => { if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`); };
    let pics = [], quoted = [];
    try { ({ fresh:pics, quoted } = saveMessageMedia(body, PIC_DIR, body.via === 'qq' && !body.inVoice ? qq.received('dm') : undefined)); } catch (err) { log('圖存不下來', String(err?.message ?? err).slice(0, 120)); }
    const recentPhoto = photoRecall.receive(body,pics);
    
    const said = `${text}${mediaNote(pics.filter((p) => !isDoc(p)), '他', true)}${mediaNote(pics.filter(isDoc), '他')}${quoted.length ? `\n\n（他回覆的那則的圖：\n${quoted.join('\n')}）` : ''}`;
    let hint = '';
    const missed = missedNote(body.images, body.missed, MEDIA_MAX);
    
    const received = Math.max(pics.length, Array.isArray(body.images) ? body.images.length : 0);
    if (received || missed) conversations.receive(pics.filter(isDoc), received + Number(Boolean(missed)));
    conversations.arrive(text); 
    if (missed) log(`他傳的檔有沒收成的：${missed.trim().slice(0, 160)}`);
    
    
    
    
    
    
    
    const lean = isOn('mech:fast') && archNow() === 'mai' && !text.startsWith('（語音頻道');
    
    
    if (archNow() === 'mai' && !isOn('mech:lessonkey') && !text.startsWith('（語音頻道')) dmPick = { said: text, at: Date.now(), p: pickLessons(privateRecent(privateRows(0), PICK.chat), text, { judge: (q) => askJudge(q, { effort: 'off', timeoutMs: PICK.timeoutMs }) }).catch(() => []) };
    const feltFrom = () => archNow() ? null : feelFrom([privateRecent(privateRows(0), 15), `星夢：${text.replace(/\s+/g, ' ')}`].join('\n'));
    const felt = lean || /^（語音頻道・/.test(text) ? null : feltFrom(); 
    
    if (lean) feltFrom();
    if (!lean) {
    const asked = recallQuery(text);
    try {
      if (isOn('mech:recall') && asked) {
        const found = Promise.resolve(warm.take(text) ?? auto.cards(asked, text.startsWith('（語音頻道') ? { pool: VOICE_POOL, publicOnly: true } : undefined)).then((cards) => cardsText(dropPinned(cards))).catch(() => ''); 
        
        
        
        
        if (isOn('mech:layers') && isOn('mech:planner') && !text.startsWith('（語音頻道')) { dmRecall = found; hint = await Promise.race([found, after(RECALL_WAIT, '')]); } else hint = await found;
      }
    } catch { /* 公開版省略內部註記 */ }
    try { if (isOn('mech:times')) hint += auto.times(text, mind.windowStart()); } catch { /* 公開版省略內部註記 */ } 
    try { if (isOn('mech:memory')) hint += peopleSaid(talkDbFile(GROUP_LOG_FILE), text); } catch { /* 公開版省略內部註記 */ } 
    try { if (isOn('mech:meme')) hint += await memeHint(text.split('\n')); } catch { /* 公開版省略內部註記 */ }
    try { if (isOn('mech:lexicon')) { const f = lexHint({ lines: text.split('\n') }); if (f) hint += `\n\n${f}`; } } catch { /* 公開版省略內部註記 */ } 
    try { if (isOn('mech:hotwords') && !text.startsWith('（語音頻道')) { const f = await hot.forDm(text); if (f) hint += `\n\n${f}`; } } catch { /* 公開版省略內部註記 */ } 
    } 
    if (typeof body.topic === 'string' && body.topic.trim()) hint += `\n\n（程式整理的，不是原話：語音頻道這幾分鐘在聊——${body.topic.trim().slice(0, 300)}）`; 
    if (typeof body.tones === 'string' && body.tones.trim()) hint += `\n\n${body.tones.trim().slice(0, 100)}`; 
    if (body.cold === true) { try { const f = await voiceRecollect(); if (f) { hint += f; log('潛意識：語音頻道冷場，她突然想起以前的事'); } } catch { /* 公開版省略內部註記 */ } } 
    if (typeof body.aside === 'string' && body.aside.trim()) hint += `\n\n${body.aside.trim().slice(0, 400)}`; 
    if (typeof body.opened === 'string' && body.opened.trim()) hint += `\n\n（他一講完，程式就先用你的聲音放了你自己寫在 notes/語音先出聲.md 裡的一句：「${body.opened.trim().slice(0, 40)}」，他已經聽到了。）`; 
    if (typeof body.reacted === 'string' && body.reacted.trim()) hint += `\n\n（他還在講的時候，你只聽到前半句就先出了一聲：「${body.reacted.trim().slice(0, 60)}」，他停下來時已經聽到了。）`; 
    
    if (body.inVoice === true) hint += '\n\n（你現在人在 Discord 的語音頻道裡，還沒離開。）';
    
    
    
    if (text.startsWith('（語音頻道')) {
      const { ready, none } = voiceTones();
      hint += voiceNoteFor(`\n\n（這是語音頻道：他們的話是語音聽寫成字給你的，可能有同音錯字，字後面標「（音同：某某）」的是那幾個字跟那個名字讀音一樣；名字後面括號裡的「聲音甲、聲音乙」或人名，是程式照聲音聽出來的同一個帳號裡不同的人，大概的、不一定準；星夢講話停頓約 0.35 秒（別人約 0.8 秒），程式就把到那裡為止的話切成一段給你（聽起來還沒講完的會多等 1.5 秒），所以一段不一定是講完的話，也不一定是對你說的；你這一輪直接寫的字會用你的聲音在頻道裡念出來，他們是用耳朵聽的，括號裡的字不會念，只寫（不說話）的話頻道裡就不會有你的聲音；念的語氣有${ready.join('、')}，開頭的括號寫其中一個就用那個語氣念${none.length ? `，${none.join('、')}現在沒有你自己的參考聲音，寫了也是用平靜念` : ''}；沒寫的話程式看句子裡的線索、沒線索就是平靜。）`, `\n\n（語音頻道：他們的話是聽寫來的，可能有同音錯字；你直接寫的字會用你的聲音念出來，括號裡的不念，只寫（不說話）就不出聲；念的語氣有${ready.join('、')}。）`);
    }
    hint += saidKeep(text); 
    
    
    
    
    if (!lean && !text.startsWith('（語音頻道')) { try { const like = similarText(await learner().similar([text], { toward: true, place: LEARN.dmPlace, must: true, allow:styleForTurn().allow }), true, LEARN.who, `以下是程式從 ${LEARN.who} 的歷史範例選出的參考資料，與這一輪的來訊分開。`); if (like) hint += `\n\n${like}`; } catch (err) { log('小雨的接話沒附成', String(err?.message ?? err).slice(0, 120)); } }
    const via = viaOf(body.via);
    hint += missed;
    if (!text.startsWith('（語音頻道')) hint += viaNote(via); 
    hint += home.restNote();
    if (text.startsWith('（語音頻道')) hint = hideStickerNotes(hint); 
    let r;
    const spoke = []; 
    
    const out = sayLines(line, body.inVoice === true || text.startsWith('（語音頻道'), DM_SPLIT); 
    
    
    if (felt) await Promise.race([felt, after(FEEL.waitMs)]);
    try { r = await home.say(said, { hint, via, ticket, recentPhoto, ...(validKey(body.eventKey) && {eventKey:body.eventKey}), ...qqAccount(via, body.account), plain: !body.inVoice && !received && !missed && !body.unconfirmed && !body.forwarded && !body.photoMissing, inVoice: Boolean(body.inVoice), onSay: (t, quote, extra) => { if (!extra?.face) spoke.push(t); out.post(t, quote, extra); } }); } catch (err) { r = { ok: false, said: 0, note: String(err?.message ?? err).slice(0, 200) }; }
    await out.done();
    line({ type: 'done', ...r });
    res.end();
    
    
    
    
    
    
    if (!text.startsWith('（語音頻道')) noteHis(text, lastSaid).then((row) => { if (row) log(row.trade ? `記下一條星夢糾正交易的：${row.also?.at(-1)?.said ?? row.said}` : `記下一條星夢糾正的：${row.lesson}`); }).catch(() => {});
    if (spoke.length) saidBefore = spoke.at(-1);
  }

  
  async function onWarm(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    if (isOn('mech:recall')) warm.start(String(body.text ?? ''));
    send(res, 200, { ok: true });
  }

  
  function restAction(body = {}) {
    const r = body.action === 'rest' ? home.restFor({ until: body.until, minutes: body.minutes }) : body.action === 'end_rest' ? home.stopRest() : { ok: false, note: 'action 要是 rest 或 end_rest。' };
    if (r.ok) log(`群組那段的她：${body.action === 'rest' ? `休息到 ${clockStamp(new Date(home.state.rest?.until ?? 0))}` : '提早結束休息'}`);
    return r;
  }

  
  async function onGroup(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    let pics = [], quoted = [];
    try { ({ fresh:pics, quoted } = saveMessageMedia(body, PIC_DIR, qq.received(body.room, heardName(body.speaker)))); } catch (err) { log('群組的圖存不下來', String(err?.message ?? err).slice(0, 120)); }
    
    const note = `${mediaNote(pics, '', true)}${missedNote(body.images, body.missed, MEDIA_MAX, '')}`;
    const text = note ? `${String(body.text ?? '').slice(0, Math.max(0, GROUP_LINE_MAX - note.length))}${note}` : body.text;
    const uid = uidOf(body.uid); 
    body.speaker = heardName(body.speaker); 
    
    const authored = body.authored === undefined ? undefined :
      (!note || String(body.text ?? '').length + note.length <= GROUP_LINE_MAX) ? body.authored : [];
    send(res, 200, group.hear({ authored, unconfirmed: body.unconfirmed === true || body.forwarded === true, wanSingle: body.wanSingle === true, wanDirected: body.wanDirected === true, speaker: body.speaker, publicEntries:body.publicEntries, mentionedOther: body.mentionedOther === true, to: body.to, files: pics, quotedFiles: quoted, quotedPhotoMissing: body.quotedPhotoMissing === true, photoMissing: body.photoMissing === true, recentPhoto:photoRecall.receive(body,pics), text, messageId: body.messageId, called: body.called === true, owner: body.owner === true /* 公開版省略內部註記 */, quotedSelf: body.quotedSelf === true, quotedRoom: body.quotedRoom, quotedAccount: body.quotedAccount === true, quotedId: body.quotedId /* 公開版省略內部註記 */, hasFiles: Boolean(body.images?.length || body.missed?.length || note), room: body.room, place: body.place, uid, bot: body.bot === true, sourceText: String(body.sourceText ?? ''), viaSelf: body.viaSelf === true /* 公開版省略內部註記 */ }));
    try { peopleOf().hear({ name: String(body.speaker ?? ''), uid, place: body.place ?? '', called: body.called === true, text: body.text }); } catch (err) { groupRunLog('人沒記成', String(err?.message ?? err).slice(0, 120)); }
    
    try { noteSpeech(body.speaker, text); } catch (err) { groupRunLog('說話的樣子沒記成', String(err?.message ?? err).slice(0, 120)); }
    
    
    const learnOff = noLearn(body.room);
    
    try { if (isOn('mech:learn') && !learnOff && forLearning(body.speaker)) liveLearned().hear(body.place ?? '', body.speaker, body.text); } catch (err) { groupRunLog('說法沒學成', String(err?.message ?? err).slice(0, 120)); }
    
    if (!learnOff && String(body.speaker ?? '').startsWith(LEARN.who)) {
      try {
        const where = body.place || body.room || '';
        const rows = readGroupLog(GROUP_LOG_FILE).filter((r) => (r.place || r.room || '') === where && forLearning(r.speaker, { mine: r.mine })).slice(-(LEARN.ctx + 1)); 
        learner().add(pairsOf(rows.map((r) => ({ name: r.mine ? '汀晚' : String(r.speaker ?? ''), place: where, text: r.text }))));
      } catch (err) { groupRunLog('小雨的話沒收成', String(err?.message ?? err).slice(0, 120)); }
    }
  }

  
  async function onReact(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    let text = '';
    try { if (isOn('mech:react')) text = await mind.react(String(body.text ?? '')); } catch (err) { log('先反應沒問成', String(err?.message ?? err).slice(0, 120)); }
    send(res, 200, { ok: true, text });
  }

  
  async function onMc(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    
    if (body?.kind !== 'joined') send(res, 200, { ok: true });
    await mc.onEvent(body, ok => send(res, ok ? 200 : 503, { ok }));
  }

  
  async function onAu(req, res) {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { error: 'body 不是 JSON' }); }
    send(res, 200, { ok: true });
    au.onEvent(body).catch((err) => log('Among Us 的事沒叫醒她', String(err?.message ?? err).slice(0, 160)));
  }

  
  const friendChat = createFriendChat({ log, knowing, views:officialViews, hear:null, hearLater:hearDirect,
    ask:(body,opts)=>mediaTurn(askModel,{log})(body,opts), resting: at => friendResting(home.state, at) });
  const server = http.createServer((req, res) => {
    if (!authorized(req, token)) return send(res, 403, { error: 'forbidden' });
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
    const u = String(req.url ?? '').split('?')[0];
    if (u === FRIEND_ROUTE) return readBody(req).then(async body => {
      let input;
      try { input = JSON.parse(body); } catch { return send(res, 400, { ok: false }); }
      const result = await friendChat(input);
      send(res, 200, result);
    }).catch(() => send(res, 500, { ok: false }));
    if (u === ROUTE) return onSay(req, res).catch((err) => { log('私訊處理出錯', String(err?.message ?? err).slice(0, 160)); send(res, 500, { error: 'internal' }); });
    if (u === GROUP_ROUTE) return onGroup(req, res).catch((err) => { log('群組訊息處理出錯', String(err?.message ?? err).slice(0, 160)); send(res, 500, { error: 'internal' }); });
    if (u === WARM_ROUTE) return onWarm(req, res).catch(() => send(res, 500, { error: 'internal' }));
    if (u === REACT_ROUTE) return onReact(req, res).catch(() => send(res, 500, { error: 'internal' }));
    if (u === TYPING_ROUTE) return readBody(req).then(() => { home.typing(); send(res, 200, { ok: true }); }).catch(() => send(res, 500, { error: 'internal' }));
    if (u === GROUP_WAKE_ROUTE) return readBody(req).then((body) => {
      let input;
      try { input = JSON.parse(body); } catch { return send(res, 400, { ok: false, note: '叫醒設定格式不正確。' }); }
      const r = group.ownerSetWake(input);
      send(res, r.ok ? 200 : 400, r);
    }).catch(() => send(res, 500, { error: 'internal' }));
    if (u === GROUP_MODE_ROUTE) return readBody(req).then((b) => { let mode = ''; try { mode = String(JSON.parse(b || '{}').mode ?? ''); } catch { /* 公開版省略內部註記 */ } const r = group.ownerSetMode(mode); send(res, r.ok ? 200 : 400, r); }).catch(() => send(res, 500, { error: 'internal' }));
    if (u === REST_START_ROUTE || u === REST_END_ROUTE) return readBody(req).then(body => {
      let input;
      try { input = JSON.parse(body); } catch { return send(res, 400, { ok: false, note: '休息時間格式不正確。' }); }
      const result = u === REST_START_ROUTE ? home.ownerStartRest(input) : home.ownerEndRest(input);
      send(res, result.ok ? 200 : result.invalid ? 400 : 409, result);
    }).catch(() => send(res, 500, { ok: false, note: '無法變更休息狀態。' }));
    if (u === GROUP_TURNS_ROUTE) return readBody(req).then(() => send(res, 200, group.ownerResetTurns())).catch(() => send(res, 500, { error: 'internal' }));
    if (u === AU_ROUTE) return onAu(req, res).catch((err) => { log('Among Us 的事沒處理成', String(err?.message ?? err).slice(0, 160)); if (!res.headersSent) send(res, 500, { error: 'internal' }); });
    if (u === MC_ROUTE) return onMc(req, res).catch((err) => { log('MC 的事沒處理成', String(err?.message ?? err).slice(0, 160)); if (!res.headersSent) send(res, 500, { error: 'internal' }); });
    send(res, 404, { error: 'not found' });
  });
  server.requestTimeout = 0; 
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') { log(`埠 ${port} 已經有人在用：她可能已經在跑了，這個不開（同時只能有一個她）`); process.exitCode = 1; return; }
    log('入口出錯', String(err?.message ?? err));
  });
  let waker = null;
  server.listen(port, '127.0.0.1', () => {
    fs.mkdirSync(path.dirname(URL_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(URL_FILE, `http://127.0.0.1:${port}${ROUTE}\n`, { mode: 0o600 });
    log(`醒著：POST http://127.0.0.1:${port}${ROUTE}`);
    
    const sync = () => { try { recall.sync(); } catch (err) { log('記憶分數同步失敗', String(err?.message ?? err).slice(0, 120)); } };
    sync();
    
    const syncContacts = registerOnly => acquaintances.tick(readGroupLog(GROUP_LOG_FILE), jsonRows(TALK_FILE), group.state.places, { registerOnly });
    void syncContacts(true);
    
    let balanceAt = 0;
    const balance = () => { if (Date.now() - balanceAt < 3600_000) return; balanceAt = Date.now(); recordBalance().catch((err) => log('官方餘額沒查成', String(err?.message ?? err).slice(0, 120))); };
    balance();
    
    let pnlAt = 0;
    
    const pnl = () => { if (Date.now() - pnlAt < PNL.everyMs) return; pnlAt = Date.now(); recordPnlAll().then((r) => { snap.keep(r); /* 公開版省略內部註記 */ for (const x of r) if (x.error) log(`Bybit ${x.id} 盈虧沒記成`, x.error); const told = pnlNudge(r); if (told) home?.tell(told, 'bybit').catch((err) => log('倉位盈虧沒叫醒她', String(err?.message ?? err).slice(0, 120))); }).catch((err) => log('Bybit 盈虧沒記成', String(err?.message ?? err).slice(0, 120))); syncHindsight().catch((err) => log('Bybit 事後驗證沒算成', String(err?.message ?? err).slice(0, 120))); }; 
    pnl();
    
    
    let watching = false;
    const watch = () => {
      if (watching || !isOn('mech:watch')) return;
      watching = true;
      checkWatches().then(({ told, errors }) => { for (const e of errors) log('盯盤沒查成', e); if (told) home?.tell(told, 'bybit').catch((err) => log('盯盤碰到了沒叫醒她', String(err?.message ?? err).slice(0, 120))); })
        .catch((err) => log('盯盤沒看成', String(err?.message ?? err).slice(0, 120))).finally(() => { watching = false; });
    };
    
    let calAt = 0;
    const calendar = () => { if (Date.now() - calAt < CAL.everyMs || !isOn('mech:calendar')) return; calAt = Date.now(); refreshCalendar().then((r) => { if (!r.ok) log('經濟日曆沒抓成', r.note); }); };
    watch();
    calendar();
    waker = setInterval(() => {
      watch();
      calendar();
      sync();
      balance();
      pnl();
      recall.daily().catch((err) => log('記憶分數沒算成', String(err?.message ?? err).slice(0, 120)));
      auto.warm().catch((err) => log('記憶向量沒補成', String(err?.message ?? err).slice(0, 120)));
      try { if (isOn('mech:memory')) keepChat(talkDbFile(GROUP_LOG_FILE), readGroupLog(GROUP_LOG_FILE)); } catch (err) { log('群組原話沒存成', String(err?.message ?? err).slice(0, 120)); } 
      void syncContacts(false);
      diary.tick().catch(() => log('日記排程這次沒跑完'));
      home.tick().catch((err) => log('叫醒失敗', String(err?.message ?? err).slice(0, 160)));
      if (isOn('mech:digest')) digest.tick().catch((err) => log('群組整理沒做成', String(err?.message ?? err).slice(0, 160))); 
      if (isOn('mech:ownertoday') && isOn('mech:ownerday')) ownerDays.todayTick(privateWindowStart(privateRows(0), MAI.privateLines, { gaps: true })).catch((err) => log('今天稍早的私訊沒整理成', String(err?.message ?? err).slice(0, 160))); 
      if (isOn('mech:ownerday')) ownerDays.tick().catch((err) => log('星夢跟她之間的事沒整理成', String(err?.message ?? err).slice(0, 160))); 
      resultKeeper.tick();
      if (isOn('mech:digest')) digest.toneTick().catch((err) => log('群組語氣沒整理成', String(err?.message ?? err).slice(0, 160))); 
      
    }, 60_000);
  });
  const close = () => { clearInterval(waker); mc.close(); au.close(); home.dispose(); group.dispose(); qq.close(); server.close(); };
  return { server, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const her = startHer();
  const bye = () => { her.close(); process.exit(0); };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}
