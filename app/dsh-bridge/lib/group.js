



import fs from 'node:fs'
import path from 'node:path'
import { outsideWiki } from './wiki.js'
import { randomUUID } from 'node:crypto'
import { toTw } from './tw.js'
import { withLessonContext } from './lessons.js'
import { sourceKey } from './withdrawals.js'
import { createGroupSongs } from './group-song.js'
import { COMMON, addressNote, addressedText, addressedToHer, authoredRanges, callsByName, checkedTargets, mentionsHer, namedRequest, otherAddress, ownerQuestions, pictureOnly } from './group-focus.js'
import { queuedQQ } from './qq-delivery.js'
import { replyLinks as findLinks, repeatedRetorts } from './qq-rsi.js'
import { allSignal, digestQuoteFact, topicFacts } from './qq-topic.js'
import { QUOTE_HEAD } from './fix-focus.js'
import { clockStamp, contextTokens, dayKey, HOME_DIR, listenSpoken, liveAgent, readJson, sameLine, spaced, SPLIT_WHOLE, splitSay, WAKE, writeJson } from './home.js'
import { isOn, setting } from './settings.js'
import { herBurst, notePraise, PRAISE_FILE, praiseWord, repliedBody } from './praise.js'
import { askJudge } from './subconscious.js'
import { BRIDGE_DIR, cleanName, noPicPaths, isRoom, looksOwner, quoteBody, HAND_TYPED_QQ, UNCONFIRMED_QQ } from './paths.js'
import { stickyHistory } from './sticky.js'
import { forLearning } from './ai-names.js'
import { dropLate } from './hijack.js'
import { CHAT, chatLine, keepChat, searchChat } from './chatlog.js'
import { talkDbFile } from './recall.js'
import { chatRangeText, ownerDayFact, recallChat } from './chatlog.js' 
import { askReranker, cleanQuery, toYouOutside, windowOf } from './recall.js'
import { uidOf } from './people.js'

export const GROUP_STATE_FILE = path.join(BRIDGE_DIR, 'group.json')
export const GROUP_OUTBOX_FILE = path.join(BRIDGE_DIR, 'group-outbox.jsonl')


export const GROUP_QUIET_FILE = path.join(BRIDGE_DIR, 'group-quiet.json')



export const GROUP_RESTART_FILE = path.join(BRIDGE_DIR, 'group-restart.json')

const SELF_SAY = ['discord_say', 'voice_say']
const ACT_GOT = 160 

export function restartOf(place, file = GROUP_RESTART_FILE) {
  try { return Number(JSON.parse(fs.readFileSync(file, 'utf8'))[place]) || 0 } catch { return 0 }
}

export const quietRooms = (file = GROUP_QUIET_FILE) => new Set(Object.keys(readJson(file, {})?.rooms ?? {}))

export const GROUP_LOG_FILE = path.join(BRIDGE_DIR, 'group-log.jsonl')
const LOG_KEEP = 2000 


export function keepPerPlace(rows, keep = LOG_KEEP) {
  const left = new Map()
  for (const r of rows) left.set(r.place ?? '', (left.get(r.place ?? '') ?? 0) + 1)
  return rows.filter((r) => { const k = r.place ?? '', n = left.get(k); left.set(k, n - 1); return n <= keep })
}

export const GROUP_EVENTS_FILE = path.join(BRIDGE_DIR, 'group-events.jsonl')
export const GROUP_ACTS_FILE = path.join(BRIDGE_DIR, 'group-acts.jsonl')


export function readGroupLog(file) {
  if (!file) return []
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] }
}


export function samePlaces(place, places = {}) {
  const room = places?.[place]
  return [place, ...(room ? Object.keys(places).filter((n) => n !== place && places[n] === room) : [])]
}


export const inPlace = (place, places = {}) => { const names = new Set(samePlaces(place, places)); return (r) => names.has(r.place ?? '') }



const OWNER_HEAD = /^(.+?)\s*(?:[：:]|（(?:也叫過|QQ・|DC・|叫你))/u

export const heardName = (speaker) => {
  const name = cleanName(speaker)
  const fake = looksOwner(name) || looksOwner(OWNER_HEAD.exec(name)?.[1])
  return String(speaker ?? '').trim() !== '星夢' && fake ? '星夢（不是本人）' : name
}


export function clipReplyLine(text, max = 200, quote = 60) {
  const t = String(text ?? '').replace(/\s+/g, ' ')
  if (t.length <= max) return t
  const m = /^（回覆 ([\s\S]{1,80}?)那則「([\s\S]*?)」((?:，那則[^）]*)?)）/.exec(t)
  if (!m || m[2].length <= quote) return t.slice(0, max)
  return `（回覆 ${m[1]}那則「${m[2].slice(0, quote)}…」${m[3]}）${t.slice(m[0].length)}`.slice(0, max)
}

export function pastPictureText(text) {
  const s = String(text ?? '')
  if (!/[\\/]pics[\\/]/i.test(s)) return s
  return s.replace(/(?:[A-Za-z]:)?[\\/](?:[^\\/\s（）「」]+[\\/])*?pics[\\/][^\\/\s）」]*?\.(?:png|jpe?g|gif|webp|mp4|mov)(?![\w.])/gi, '')
    .replace(/（((?:他?傳了|轉發了) [^：）\n]*|他回覆的那則的圖|你們這一串在講的圖)：\s*）/g, '（$1）').trim() || '（傳了圖）'
}
export const GROUP_PRESET = 'xiaxi-group'

export const GROUP_REV = `${GROUP_PRESET}@3` 


export const GROUP_SOURCE = 'plugin:xiaxi-group'

export const GROUP_DAILY_MAX = 150
export const GROUP_CALLED_MAX = 400 
const ownerCalled = (l) => l.called && l.speaker === '星夢' 



const calledHere = l => l.called === true && (!l.to || (!l.to.re && !l.to.at) || addressedToHer(l, true))

const ownerAsks = l => l.owner === true && !l.quotedAccount && calledHere(l)
const QUEUE_MAX = 50 
const WHERE_MAX = 500 
export const CHAT_MS = 5 * 60_000 
export const GROUP_LINE_MAX = 1000 
const LINE_MAX = GROUP_LINE_MAX













export const GROUP_BATCH = { quietMs: 20_000, calledMs: 2_000, maxMs: 90_000, digestMs: 5 * 60_000, aiQuietMs: 5_000, aiMaxMs: 20_000, allQuietMs: 15_000, allMaxMs: 60_000, allFollowMs: 3000, allQuestionMs: 4000 }

export const QUIET_FACT_MS = 10 * 60_000 

export const calledWait = (batch, fast) => (fast ? Math.min(batch.calledMs, 1000) : batch.calledMs)







export const GROUP_MODEL = 'deepseek-flash'





export const GROUP_GUIDE = '下面是群裡的聊天，有文字、圖片和表情包。說話像在群裡打字的真人，回覆盡量簡短：一則只講一件事，想到什麼打什麼；不用把話講完整、不用解釋、不用交代自己做了什麼。一句話可以拆成兩三則連著發，想到什麼接著打；要看群友彼此在聊什麼，免得囉嗦或回得很亂。照聊天內容自由發揮，日常、不浮誇，不刻意找話題。不用特地回別人發的表情包。有人不喜歡你或不理你，就不要硬回，回之前先讀空氣。不用每個人的訊息都回，可以挑別的話題回，也可以回頭回之前的訊息。句尾不加句號。'






export const GROUP_EFFORT = 'low'
export const GATE_RECENT = 10 
export const GATE_OTHERS = 30 


export const GROUP_TOKEN_MAX = 60_000
export const HANDOFF_ROWS = 40 
export const DIGEST_MIN = 3 


export function readInterests(file) {
  let raw = ''
  try { raw = fs.readFileSync(file, 'utf8') } catch { return [] }
  return raw.split('\n').map((l) => l.trim().replace(/^[-*・]\s*/, '').toLowerCase()).filter((l) => l.length >= 2 && !l.startsWith('#'))
}
const IDS_MAX = 300 

export const GROUP_WAKE_LIMIT = { people: 20, words: 30, chars: 20, diveMaxMin: 24 * 60 }


export const GROUP_DICE = { chance: 0.05, maxChance: 0.1, gapMs: 60 * 60_000, watchMs: 5 * 60_000, perHour: 1, perHourMax: 12 }


export function wakeSettings(wake) {
  return { people: [...(wake?.people ?? [])], chance: Number(((wake?.chance ?? GROUP_DICE.chance) * 100).toFixed(10)), per_hour: wake?.perHour ?? GROUP_DICE.perHour }
}


export function wakeProblem(input) {
  const { people, chance, per_hour } = input ?? {}
  const { people: max, chars } = GROUP_WAKE_LIMIT
  if (!Array.isArray(people) || people.length > max || people.some(p => typeof p !== 'string' || !p.trim() || p.trim().length > chars || /[\r\n]/.test(p))) return `白名單最多 ${max} 人，每個名字 1～${chars} 字。`
  if (!Number.isFinite(chance) || chance < 0 || chance > GROUP_DICE.maxChance * 100) return `喚起機率要在 0～${GROUP_DICE.maxChance * 100}% 之間。`
  if (!Number.isInteger(per_hour) || per_hour < 1 || per_hour > GROUP_DICE.perHourMax) return `每小時上限要填 1～${GROUP_DICE.perHourMax} 的整數。`
  return ''
}


function wakeLabel(wake) {
  const { people, chance, per_hour } = wakeSettings(wake)
  return `白名單「${people.join('、') || '空'}」、抽選 ${chance}%、每小時最多 ${per_hour} 次`
}




export const GROUP_AIS = ['小雨', '雲偶', 'ExampleBot'] 


export const PONG = { tell: 4, logRows: 300, minOthers: 30, minMine: 10, gap: 1.5, burstMs: 40_000 }


const bodyLen = (r) => [...String(r.text ?? '').replace(/^（(?:引用|回覆)[^\n]*\n/, '').replace(/\n\n（傳了[\s\S]*$/, '').trim()].length
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0






export const STICKER_FACT = '要跟圖：qq 的 send_image（group_id、file 給那則後面的路徑，sticker: true 是表情包的樣子）。要收藏：qq 的 add_custom_face（file 給那則後面的路徑，note 寫它是什麼，when 寫什麼時候用）。' 


export const POKE_FACT = '要戳回去：qq 的 send_poke（user_id 寫他的名字；沒寫 group_id 就是戳在這個群）。'
const POKED = /^（[^（）我]{1,8}?你[^（）]{0,12}）$/ 





export function dropFact(d, now = Date.now()) {
  const day = (t) => clockStamp(new Date(t)).slice(0, 10), same = day(d.from) === day(now) && day(d.to) === day(now)
  const hm = (t) => clockStamp(new Date(t)).slice(same ? 11 : 5, 16), from = hm(d.from), to = hm(d.to)
  const part = [d.owner ? `星夢說的 ${d.owner} 則` : '', d.called ? `叫到你的 ${d.called} 則` : ''].filter(Boolean).join('、')
  return `這一批之前，這個群 ${from === to ? from : `${from}～${to}`} 還有 ${d.n} 則沒排進任何一批${part ? `（其中${part}）` : ''}；最近的聊天沒列到的，group_log 翻得到。`
}


export const VOICE_TAG = '（用聲音說的）'





export const groupHere = (group) => (exec) => { const id = exec?.agent?.session?.header?.id; return id && id === group?.state?.sessionId ? group.turnTo() : null }


export const QUOTE = { min: 3, people: 5 }
export function quoteFact(outRows, logRows, room, place, from, to) {
  const inside = (r) => { const t = Date.parse(r?.at); return t > from && t <= to }
  const mine = (outRows ?? []).filter((r) => inside(r) && r.room === room && String(r.text ?? '').trim())
  const bare = mine.filter((r) => !r.replyTo).length
  const people = new Set((logRows ?? []).filter((r) => inside(r) && !r.mine && (r.place || r.room) === place && !String(r.speaker ?? '').startsWith('（')).map((r) => r.speaker)).size
  return bare >= QUOTE.min && people >= QUOTE.people ? `上一批到這批之間，你在這個群說了 ${mine.length} 則，其中 ${bare} 則沒有引用；同一段時間群裡有 ${people} 個人在說話。` : ''
}

export function countFact(rows, place, now = Date.now()) {
  const recent = rows.filter((r) => (r.place ?? '') === place && !String(r.speaker).startsWith('（') && now - Date.parse(r.at) <= QUIET_FACT_MS && Date.parse(r.at) <= now)
  return `這 ${QUIET_FACT_MS / 60_000} 分鐘群裡別人說了 ${recent.filter((r) => !r.mine).length} 則、你說了 ${recent.filter((r) => r.mine).length} 則。`
}

export const quietFact = (rows, place, now = Date.now()) => `（這批沒有人叫你、也沒有人接你的話。${countFact(rows, place, now)}）`




export const BURST = { ms: 180_000, chars: 8, people: 3 }
export function burstFact(rows, place, now = Date.now()) {
  const by = new Map()
  for (const r of rows ?? []) {
    if ((r.place ?? '') !== place || r.mine || String(r.speaker).startsWith('（')) continue
    const at = Date.parse(r.at)
    if (!(at <= now && now - at <= BURST.ms)) continue
    const t = plainSaid(r.text).replace(/@\S+\s*/g, '').replace(/\[表情包[^\]]*\]|\[圖片\]|（戳了戳[^）]*）/g, '').replace(/\s+/g, '')
    if (!t || [...t].length > BURST.chars) continue
    if (!by.has(t)) by.set(t, new Set())
    by.get(t).add(r.speaker)
  }
  const top = [...by].filter(([, who]) => who.size >= BURST.people).sort((a, b) => b[1].size - a[1].size)[0]
  return top ? `群裡這幾分鐘有 ${top[1].size} 個人在刷「${top[0]}」。` : ''
}


export function echoFact(rows, room, now = Date.now(), include = () => true) {
  if (!isRoom(room)) return ''
  const groups = new Map()
  for (const r of rows) {
    const at = Date.parse(r.at)
    if (r.room !== room || !(at <= now && now - at <= 600_000) || r.bot || r.voice || r.elsewhere) continue
    if (!r.mine && (!r.speaker || /^(?:（|有人$|你$)/.test(r.speaker))) continue
    const words = plainSaid(r.text).replace(/@\S+\s*/gu, '').trim()
    if (!words || [...words].length > 40 || /\[(?:圖片|表情|影片)|（(?:戳了戳|轉發了)|[\\/]pics[\\/]/u.test(words)) continue
    const key = r.mine ? 'self' : r.uid || 'name:' + r.speaker
    const name = r.mine ? '你' : heardName(r.speaker)
    if (!groups.has(words)) groups.set(words, { name, key, at, others:new Map() })
    const first = groups.get(words)
    if (!r.mine && key !== first.key && !first.others.has(key)) first.others.set(key, name)
  }
  const latest = [...groups].filter(([, g]) => g.others.size >= 2).slice(-2)
  const facts = latest.filter(([words, g]) => include(words, g.at, g.others.size)).map(([words, g]) => {
    const names = [...g.others.values()]
    const more = names.length > 5 ? `等 ${names.length} 人` : ''
    return `${g.name} ${new Date(g.at).toTimeString().slice(0,5)} 先說「${words}」，後來${names.slice(0,5).join('、')}${more}也說了`
  })
  return facts.length ? `（最近十分鐘在本群，${facts.join('。')}。）` : ''
}







export const REPEAT = { turns: 6, min: 3, windowMs: 30 * 60_000, gapMs: 15_000, dayMs: 3 * 3600_000, dayMin: 4 }


export function spoken15(lines) {
  return String(lines).split('\n').filter(l => l.startsWith('你：') && !pictureOnly(l.slice(2))).slice(-15).join('\n')
}

export const repeatFact = (rows, place, now = Date.now()) => {
  const rs = repeatWords(rows, place, now), near = rs.filter((r) => !r.hours), far = rs.filter((r) => r.hours)
  const parts = [...near.map((r) => `最近 ${r.turns} 次開口，有 ${r.count} 次都說了「${r.word}」`), ...(far.length ? [`這 ${far[0].hours} 小時開口 ${far[0].turns} 次，${far.map((r) => `「${r.word}」說了 ${r.count} 次`).join('、')}`] : [])]
  return parts.length ? `你在這個群${parts.join('；')}。` : ''
}

export const repeatWord = (rows, place, now = Date.now()) => repeatWords(rows, place, now)[0] ?? null


const CURSE_PART = /他媽|他妈|媽的|妈的|傻逼|傻B|煞笔|你媽|你妈|尼玛|操|艹|屌|滾|滚|特麼|特么|狗東西|狗东西|賤人|贱人/



const PLAIN_ASK = /^(幹嘛|幹啥|干嘛|干啥)$/

function topRepeat(turns, names, min) {
  const count = new Map()
  for (const { text } of turns) {
    const grams = new Set()
    for (const run of text.match(/[㐀-鿿]+/g) ?? []) for (let n = 2; n <= 4; n += 1) for (let i = 0; i + n <= run.length; i += 1) grams.add(run.slice(i, i + n))
    for (const g of grams) count.set(g, (count.get(g) ?? 0) + 1)
  }
  const hits = [...count].filter(([g, k]) => k >= min && [...g].some((c) => !COMMON.has(c)) && !names.some((n) => n.includes(g)) && !CURSE_PART.test(g) && !PLAIN_ASK.test(g))
  
  return hits.filter(([g, k]) => !hits.some(([h, j]) => h !== g && h.includes(g) && j >= k)).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
}


export function repeatWords(rows, place, now = Date.now()) {
  const here = rows.filter((r) => (r.place ?? '') === place && Date.parse(r.at) <= now && now - Date.parse(r.at) <= Math.max(REPEAT.windowMs, REPEAT.dayMs))
  const names = [...new Set(here.filter((r) => !r.mine).map((r) => String(r.speaker ?? '')))].concat(['晚晚', '汀晚'])
  const turns = []
  for (const r of here.filter((x) => x.mine && !pictureOnly(x.text))) {
    const t = Date.parse(r.at), last = turns.at(-1)
    if (last && t - last.at <= REPEAT.gapMs) { last.text += ` ${r.text}`; last.at = t } else turns.push({ at: t, text: String(r.text ?? '') })
  }
  const recent = turns.filter((x) => now - x.at <= REPEAT.windowMs).slice(-REPEAT.turns)
  const near = recent.length >= REPEAT.min ? topRepeat(recent, names, REPEAT.min)[0] : undefined
  const day = turns.filter((x) => now - x.at <= REPEAT.dayMs)
  const out = near ? [{ word: near[0], count: near[1], turns: recent.length }] : []
  const overlaps = (w) => out.some((o) => o.word.includes(w) || w.includes(o.word))
  for (const [w, k] of day.length >= REPEAT.dayMin ? topRepeat(day, names, REPEAT.dayMin) : []) {
    if (out.filter((o) => o.hours).length >= 2) break
    if (!overlaps(w)) out.push({ word: w, count: k, turns: day.length, hours: REPEAT.dayMs / 3600_000 })
  }
  return out
}






export const SAME_LINE = { ms: 48 * 3600_000, min: 5, max: 2 }
export function repeatedLines(rows, place, draft, now = Date.now()) {
  const bare = (s) => [...String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '')].length
  const mine = String(draft ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^做[：:]/.test(l) && bare(l) >= SAME_LINE.min)
  const out = []
  if (!mine.length) return out
  for (let i = rows.length - 1; i >= 0 && out.length < SAME_LINE.max; i -= 1) {
    const r = rows[i], t = Date.parse(r.at)
    if (!r.mine || (r.place ?? '') !== place || !(t <= now) || now - t > SAME_LINE.ms || pictureOnly(r.text)) continue
    const said = String(r.text ?? '').replace(/\s+/g, ' ').trim()
    if (bare(said) >= SAME_LINE.min && !out.includes(said) && mine.some((l) => sameLine(l, said))) out.push(said)
  }
  return out
}

export function lengthFact(rows, place) {
  const recent = rows.filter((r) => (r.place ?? '') === place && !String(r.speaker).startsWith('（')).slice(-PONG.logRows)
  const others = recent.filter((r) => forLearning(r.speaker, { mine: r.mine })), mine = recent.filter((r) => r.mine) 
  if (others.length < PONG.minOthers || mine.length < PONG.minMine) return ''
  const a = median(others.map(bodyLen)), b = median(mine.map(bodyLen))
  if (!a || b < a * PONG.gap) return ''
  
  let bursts = 0, multi = 0, prev = null, n = 0
  for (const r of others) {
    const t = Date.parse(r.at)
    if (prev && prev.speaker === r.speaker && t - prev.t < PONG.burstMs) n += 1
    else { if (prev) { bursts += 1; if (n > 1) multi += 1 } n = 1 }
    prev = { speaker: r.speaker, t }
  }
  if (prev) { bursts += 1; if (n > 1) multi += 1 }
  return `這個群最近別人一則多半 ${a} 個字上下${multi / bursts >= 0.25 ? '，常常一句話拆成兩三則連著發' : ''}；你一則多半 ${b} 個字。`
}






export const HANDOVER_MS = 15 * 60_000


export const GROUP_SPLIT = { max: 5, baseMs: 400, perCharMs: 100, maxMs: 2500, whole: SPLIT_WHOLE }


export const DM_SPLIT = { ...GROUP_SPLIT, baseMs: 600, perCharMs: 200, maxMs: 5000 }

export const GROUP_STEER_MS = 1_500

export const GROUP_SELF_WAIT_MS = 15_000




export const SPACE_FACT = `一行超過 ${SPLIT_WHOLE} 個字時，會在中文和中文之間的空格那裡照長度平均分成幾則（每則 ${SPLIT_WHOLE} 個字左右，空格隔開的那幾段不會被拆開）；${SPLIT_WHOLE} 個字以內的整行發一則。`
export const SPLIT_FACT = '你直接寫的字一行就是一則，分幾行寫就連發幾則（最多 5 則，中間照字數隔一下）。一行開頭寫那則訊息行首的 [編號]，那一則就會引用它；沒寫就不引用，看起來是接在群裡最後一則後面。'




export const PRIVATE_FACT = { withinMs: 6 * 3600_000, rows: 3 }




const sentShort = (s) => String(s ?? '').replace(/\s*（他傳了\s*([^：:，）]*)[^）]*(?:）|$)/g, '（傳了 $1）')

export function privateTalkFact(rows, n = PRIVATE_FACT.rows) {
  const got = [...(rows ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-n)
  if (!got.length) return { text: '', last: 0 }
  const hhmm = (at) => new Date(at).toTimeString().slice(0, 5)
  const one = (r) => `${hhmm(r.at)} ${String(r.me ?? '').trim() ? `星夢「${clip(sentShort(r.me), 60)}」` : '你自己找他'}${r.her?.length ? `，你「${clip(r.her.join(' '), 80)}」` : ''}`
  return { text: `你在私訊那邊最近跟星夢說的（群組這邊沒有原話）：${got.map(one).join('；')}。`, last: Math.max(...got.map((r) => Date.parse(r.at))) }
}

function exchangeText(value, heard = false) {
  const raw = String(value ?? ''), clean = noPicPaths(raw)
  const text = heard ? clean.replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '').trim() : clean
  return text || (raw !== clean ? '（傳了圖）' : '')
}




export function groupTalkFact(rows) {
  const got = [...(rows ?? [])].sort((a, b) => a.at - b.at)
  if (!got.length) return { text: '', last: 0 }
  const hhmm = (at) => new Date(at).toTimeString().slice(0, 5)
  const places = [...new Set(got.map((r) => r.place || '群組'))]
  const one = (r) => `${hhmm(r.at)}${places.length > 1 ? `（${r.place || '群組'}）` : ''} 星夢「${clip(exchangeText(r.heard, true), 60)}」，你「${clip(exchangeText(r.reply), 80)}」`
  return { text: `（你在群裡${places.length === 1 ? `「${places[0]}」` : ''}最近跟星夢說的，私訊這邊沒有原話：${got.map(one).join('；')}。）`, last: got.at(-1).at }
}





export const PERSON_FACT = { olderMs: 60 * 60_000, withinMs: 7 * 86400_000, rows: 3, people: 2 }

export function personTalkFact(who, rows) {
  const got = [...(rows ?? [])].sort((a, b) => a.at - b.at)
  if (!got.length) return { text: '', last: 0 }
  const p = (n) => String(n).padStart(2, '0')
  const when = (at) => { const d = new Date(at); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
  const places = [...new Set(got.map((r) => r.place || '群組'))]
  const one = (r) => `${when(r.at)}${places.length > 1 ? `（${r.place || '群組'}）` : ''} ${who}「${clip(exchangeText(r.heard, true), 60)}」，你「${clip(exchangeText(r.reply), 80)}」`
  return { text: `你之前跟${who}說的（一小時以前的，程式從存下來的往來翻的）：${got.map(one).join('；')}。`, last: got.at(-1).at }
}


export const GROUP_ASSOC = { recallChars: 400, activeMs: 10 * 60_000, quietMs: 10 * 60_000, gapMs: 20 * 60_000, dailyMax: 10, lines: 12, waitMs: 1000 } 
export const GROUP_HOOK = { afterMs: 60_000, maxMs: 30 * 60_000, dailyMax: 20, lines: 12, turnMax: 120, beforeMax: 40, gapMs: 5 * 60_000 /* 公開版省略內部註記 */ }

const hookStart = (rows) => { let k = rows.length; while (k > 0 && rows[k - 1]?.mine) k -= 1; return k }


export function hookTurn(rows) {
  const said = rows.slice(hookStart(rows)).map((r) => String(r.text ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ／ ')
  return said.length > GROUP_HOOK.turnMax ? `…${said.slice(-GROUP_HOOK.turnMax)}` : said
}



export function hookBefore(rows) {
  const r = rows[hookStart(rows) - 1]
  const said = r ? plainSaid(r.text) : ''
  return said ? `接著${r.speaker}那句「${clip(said, GROUP_HOOK.beforeMax)}」` : ''
}



const plainSaid = (t) => String(t ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '').replace(/（傳了[^）]*）/g, '').replace(/（(?:他回覆的那則|你們這一串在講)的圖：[^）]*）/g, '').replace(/\s+/g, ' ').trim()



export const recallText = (lines) => lines.filter((l) => !l.idle && !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（')).map((l) => plainSaid(l.text)).filter(Boolean).join('\n').slice(-GROUP_ASSOC.recallChars)

const saidTo = (t) => {
  const s = String(t ?? ''), replied = /^（回覆\s*(.+?)那則/.exec(s)?.[1]?.trim() ?? ''
  const at = /^@(\S+)/.exec(s.replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '').trim())?.[1] ?? ''
  if (replied === HAND_TYPED_QQ) return '星夢'
  if (replied === '你' || replied === UNCONFIRMED_QQ) return ''
  return (replied || at).slice(0, 12)
}




export const LEAD_AT_MS = 60_000
export function withLeadAt(rows, heard) {
  const m = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(String(heard ?? '').trim())
  if (!m || /^（回覆|^@/.test(m[2].trim())) return heard
  const who = m[1].trim(), chat = (rows ?? []).filter((r) => !String(r.speaker).startsWith('（')), said = plainSaid(m[2]), byHim = (r) => !r.mine && (r.speaker === who || String(r.speaker).startsWith(`${who}（`))
  const i = chat.findLastIndex((r) => byHim(r) && plainSaid(r.text) && said.includes(plainSaid(r.text))), prev = i > 0 ? chat[i - 1] : null
  if (!prev || !byHim(prev) || Date.parse(chat[i].at) - Date.parse(prev.at) > LEAD_AT_MS) return heard
  const lead = plainSaid(prev.text)
  return /^(?:@\S+\s*)+$/.test(lead) ? `${m[1]}：${lead} ${m[2].trim()}` : heard
}





export function heardBefore(rows, heard, n = 3) {
  const m = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(String(heard ?? '').trim())
  if (!m) return ''
  
  
  const who = m[1].trim(), chat = rows.filter((r) => !String(r.speaker).startsWith('（')), said = plainSaid(m[2]), byHim = (r) => !r.mine && (r.speaker === who || String(r.speaker).startsWith(`${who}（`))
  
  let i = chat.findLastIndex((r) => byHim(r) && plainSaid(r.text) && plainSaid(r.text) === said)
  if (i < 0) i = chat.findLastIndex((r) => byHim(r) && plainSaid(r.text) && said.includes(plainSaid(r.text)))
  if (i < 0) i = chat.findLastIndex(byHim)
  if (i <= 0) return ''
  const at = Date.parse(chat[i].at), turns = []
  
  
  
  
  
  
  
  
  
  
  for (const r of [...chat.slice(0, i).filter((x) => x.mine || byHim(x) || x.called || !strangerAi(x.speaker)), ...chat.slice(i + 1).filter((x) => x.mine)]) {
    
    
    const to0 = r.mine ? '' : saidTo(r.text), to = to0 && !String(r.speaker).startsWith(to0) ? to0 : '' 
    const t = clip(to ? plainSaid(r.text).replace(/^@\S+\s*/, '') : plainSaid(r.text), GROUP_HOOK.beforeMax), k = r.mine ? '我' : `${r.speaker}${to ? `對${to}` : ''}`
    
    const picTo = !t && /（他回覆的那則的圖：/.test(String(r.text)) ? /^（回覆\s*(.+?)那則/.exec(String(r.text))?.[1]?.trim() : ''
    if (picTo && at - Date.parse(r.at) <= GROUP_HOOK.maxMs) { turns.push({ k, act: `${r.speaker}回了${picTo === '你' ? '我' : picTo}那張圖${r.called ? '叫我' : ''}`, at: Date.parse(r.at) }); continue }
    if (!t || at - Date.parse(r.at) > GROUP_HOOK.maxMs) continue
    
    const p = /^（([^（）我]{1,8}?)你([^（）]{0,12})）$/.exec(t), last = turns.at(-1), when = Date.parse(r.at)
    if (p) turns.push({ k, poke: `${k}${p[1]}我${p[2]}`, at: when })
    else if (last?.k === k && !last.poke && !last.act) { last.t += ` ${t}`; last.at = when }
    else turns.push({ k, t, at: when })
  }
  if (!turns.length) return ''
  
  
  
  const gap = at - turns.at(-1).at
  return `前面${turns.slice(-n).map((x) => x.poke ?? x.act ?? `${x.k}說「${x.t}」`).join('，')}。${gap >= GROUP_HOOK.gapMs ? `最後這句是 ${Math.round(gap / 60_000)} 分鐘前。` : ''}`
}

export const SPEAKERS_MAX = 60


export function callsOther(text, names = []) {
  const t = String(text ?? '').trim()
  const replied = /^（回覆\s*(.+?)那則/.exec(t)?.[1]?.trim()
  if (replied) return replied !== '你' && replied !== UNCONFIRMED_QQ
  const at = /^@(\S+)/.exec(t)?.[1]
  if (at) return at !== '你'
  const bare = t.replace(/[\s？?！!~～。.，,…]/g, '')
  return bare.length >= 2 && bare.length <= 12 && !/晚晚|汀晚/.test(bare) && names.some((n) => n !== '你' && String(n).includes(bare))
}


export const GROUP_IDLE = { allMinutes: 10, allGapMs: 10 * 60_000, allWithinMs: 2 * 3600_000, minMinutes: 10, maxMinutes: 24 * 60, perDay: 3, perDayMax: 6, gapMs: 3 * 60 * 60_000, quietHours: [3, 6], ackMs: 30 * 60_000, streakMax: 2, graceMs: 5 * 60_000, tickMs: 60_000, wokeMs: 10 * 60_000 }



export function isQuestion(text) {
  const t = String(text ?? '').trim()
  return /[?？]\s*$|[嗎吗呢][\s~～。…!！]*$|(誰|谁|什麼|什么|啥|哪|哪裡|哪里|幾|几|多少|怎樣|怎样|怎麼了|怎么了|如何|為何|为何|幹嘛|干嘛|咋)[\s~～。…!！]*$|有沒有|有没有|是不是|要不要|能不能|可不可以/.test(t)
}



export const hitsWords = (text, wake, interests) => { const t = String(text ?? '').toLowerCase(); return [...interests, ...(wake?.words ?? [])].some((w) => t.includes(w)) }
export function worthWaking(line, wake, interests, t) {
  if (line.called) return true
  if (wake?.diveFrom > t) return true
  if (wake?.until > t) return false
  if (wake?.mode === 'all') return true
  
  if (wake?.mode !== 'some' && wake?.questions !== false && isQuestion(line.text)) return true
  const text = line.text.toLowerCase()
  const words = [...interests, ...(wake?.words ?? [])]
  
  
  const people = wake?.people ?? []
  if (wake?.mode !== 'some' && !words.length) return true
  return hitsWords(text, wake, interests) || people.some((p) => line.speaker.toLowerCase().includes(p))
}




export function createVoiceWake({ stateFile = GROUP_STATE_FILE, interestsFile = path.join(HOME_DIR, 'notes', '在意的事.md'), now = () => Date.now(), rand = Math.random } = {}) {
  let hits = [] 
  return ({ speaker, text, called = false } = {}) => {
    const wake = readJson(stateFile, {}).wake ?? null
    const t = now()
    if (worthWaking({ speaker: String(speaker ?? ''), text: String(text ?? ''), called: called === true }, wake, readInterests(interestsFile), t)) return true
    hits = hits.filter((x) => t - x < GROUP_DICE.gapMs)
    if (wake?.until > t || hits.length >= (wake?.perHour ?? GROUP_DICE.perHour) || rand() >= (wake?.chance ?? GROUP_DICE.chance)) return false
    hits.push(t)
    return true
  }
}


export function wakeSummary(wake, interests, t) {
  const mode = wake?.mode === 'all' ? `每批都叫你（有訊息就給你看，通常安靜 ${GROUP_BATCH.allQuietMs / 1000} 秒就把收齊的一起給，QQ 群接話學習開著時，同帳號續話和同題公開提問可能提早給）；群裡安靜 ${GROUP_IDLE.allMinutes} 分鐘給你看一眼，之後每 ${GROUP_IDLE.allGapMs / 60_000} 分鐘一次（最後有人說話超過 ${GROUP_IDLE.allWithinMs / 3_600_000} 小時的群不叫）` : wake?.mode === 'some' ? '文字群只在有人叫你（叫名字、@你、回覆你）或名單裡的人說話時直接叫你。其他訊息含提問、在意的事和你設的字都照機率抽選。語音仍看關鍵字' : interests.length ? '還沒設，照在意的事.md：碰到裡面的字或有人叫你才叫' : '還沒設，每批都叫你'
  return [
    `模式：${mode}`,
    
    wake?.mode !== 'some' ? '星夢說的話另外算（他自己的帳號說的、用你的 QQ 帳號打的都一樣）：叫到你、提到你名字、碰到在意的事或你設的字、他在你的名單裡才另外叫你；其他的當成沒碰到條件的訊息，沒擲中就先排著，下次叫你時一起給你看' : '',
    wake?.diveFrom > t ? `${clockStamp(new Date(wake.diveFrom))} 開始潛水（先看 5 分鐘，這段誰說話都給你看，你開口了就取消），潛到 ${clockStamp(new Date(wake.until))}` : wake?.until > t ? `潛水到 ${clockStamp(new Date(wake.until))}，這之前只有叫到你才醒` : '',
    `沒碰到條件的訊息，每則有 ${wakeSettings(wake).chance}% 機率叫你看一眼（一小時最多 ${wake?.perHour ?? GROUP_DICE.perHour} 次）`,
    `有人提問：${wake?.mode === 'all' ? '每批都叫你，不用另外算' : wake?.mode === 'some' ? '不叫你（some 不看提問）' : wake?.questions === false ? '不叫你' : '叫你'}`,
    wake?.mode !== 'all' && wake?.idleMinutes > 0 ? `群裡安靜 ${wake.idleMinutes} 分鐘叫你看一眼（每個群一天最多 ${wake.idlePerDay ?? GROUP_IDLE.perDay} 次、兩次至少隔 ${GROUP_IDLE.gapMs / 3_600_000} 小時、${GROUP_IDLE.quietHours[0]} 點到 ${GROUP_IDLE.quietHours[1]} 點不叫；連續 ${GROUP_IDLE.streakMax} 次你說了 ${GROUP_IDLE.ackMs / 60_000} 分鐘內沒人接，那個群當天不再叫）` : '群裡安靜多久都不會叫你（idle_minutes 沒設）',
    wake?.people?.length ? `名單：${wake.people.join('、')}` : '',
    wake?.words?.length ? `你設的字：${wake.words.join('、')}` : '',
    interests.length ? `在意的事.md：${interests.join('、')}` : '',
  ].filter(Boolean).join('\n')
}


const clip = (v, n) => String(v ?? '').trim().slice(0, n)






export const DIGEST_WAIT = { ms: 10_000, restMs: 3 * 60_000 }
export async function summarizeGroup(lines, ask = (p) => askJudge(p, { timeoutMs: DIGEST_WAIT.ms })) {
  const text = lines.map((l) => `${l.speaker}：${l.text}`).join('\n')
  const j = await ask(`下面是群組聊天裡一段沒有叫到汀晚（AI）的對話。用 1～3 句繁體中文整理：誰在聊什麼、有沒有人提到汀晚，關鍵的地方引用原話。只講事實，不評論，不建議汀晚說什麼。
只輸出 JSON：{"summary": "整理的句子"}
這份整理是給汀晚本人看的：寫到汀晚的地方一律寫「你」，不要寫「汀晚」「她」；誰在回誰的話也寫出來。

${text}`)
  
  
  
  return typeof j?.summary === 'string' ? toYouOutside(j.summary.trim()).slice(0, 400) : ''
}


export async function handoffGroup(rows, ask = askJudge) {
  const text = rows.map((r) => `[${new Date(r.at).toTimeString().slice(0, 5)}]${r.place ? `（${r.place}）` : ''}${r.mine ? '你' : r.speaker}：${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')
  const j = await ask(`下面是汀晚（AI）在群組裡上一段對話最後的聊天紀錄，「你」是汀晚。她換到新的一段，看不到這些了。用 3～6 句繁體中文整理成交接：各個群在聊什麼、誰跟她說了什麼、她說了什麼、有沒有她答應了還沒做的事或還沒回的問題，關鍵的地方引用原話。只講事實，不評論，不建議汀晚說什麼。
只輸出 JSON：{"summary": "整理的句子"}

${text}`)
  return typeof j?.summary === 'string' ? j.summary.trim().slice(0, 800) : ''
}





export function akaLabels(rows, aka) {
  const seen = new Set()
  return rows.map((r) => {
    const name = String(r.speaker ?? '')
    if (!aka || r.mine || r.idle || seen.has(name)) return ''
    seen.add(name)
    return String(aka(name, r.uid ?? '') ?? '')
  })
}







const FAKE_LINE = /^\s*(?:[[［]\d+[\]］]\s*[^\n：:]{1,40}[：:]|（整理）|【[^】\n]*群組 ·|(?:你|星夢)(?:[（(][^）)\n]*[）)])*\s*[：:])/
export function plainLines(text) {
  return String(text ?? '').replace(/（(QQ|DC)・/g, '($1・').replace(/（叫你）/g, '(叫你)').split('\n').map((l, i) => (i && FAKE_LINE.test(l) ? `> ${l}` : l)).join('\n')
}


export function groupText(lines, now, facts = [], aka = null) {
  const marks = akaLabels(lines, aka)
  const peek = lines.some((l) => l.dice) && !lines.some((l) => l.worth && !l.dice && !l.idle) 
  const qq = (l) => String(l.room ?? '').startsWith('qq:')
  const where = [...new Set(lines.map((l) => (qq(l) ? 'QQ' : 'Discord')))]
  const mixed = where.length > 1 
  
  const tag = (l) => (l.place ? `（${l.place}）` : mixed && qq(l) ? '（QQ）' : '')
  const many = new Set(lines.map((l) => l.place || l.room || 'Discord')).size > 1 
  return [`【${where.join('／')} 群組 · ${clockStamp(now)}】${peek ? '這批沒碰到你設的條件，是偶爾看一眼。' : ''}${lines.some((l) => l.place) ? '每行名字後面括號裡是哪邊哪個群說的（DC 是 Discord）。' : mixed ? '這批有 Discord 和 QQ 兩個群，標（QQ）的是 QQ 群說的。' : ''}${many ? '這批有好幾個群的話，不用每個群都回，只回你覺得重要的。' : ''}${facts.filter(Boolean).join('')}`, ...lines.map((l, i) => (l.idle ? `${tag(l)}${l.text}` : `${l.no ? `[${l.no}] ` : ''}${l.speaker}${marks[i]}${tag(l)}${l.called ? '（叫你）' : ''}：${l.text}`))].join('\n')
}

















const STICKER_ONLY = /^(?:\s*\[(?:表情包|圖片|图片|動畫表情|动画表情|表情：[^\]]*)\])+\s*$/



export function toldIn(text) {
  const m = /^（(?:QQ|DC)・[^）\n]*）(（(?!潛意識)[^）\n]{1,12}）[^\n]*(?:\n(?!\n|\[\d+\] )[^\n]*)*)/m.exec(String(text ?? ''))
  return m ? m[1].trim() : ''
}



const BATCH_SPEAKER = /^(?:\[\d+\] )?(.+?)（(?:QQ|DC)・[^）\n]*）(（叫你）)?：/

export const strangerAi = (name) => !forLearning(name) && !GROUP_AIS.some((a) => String(name ?? '').includes(a))
export function dropFishLines(text) {
  const out = []
  let skip = false
  for (const l of String(text ?? '').split('\n')) {
    const t = l.trim(), m = BATCH_SPEAKER.exec(t)
    if (m) skip = !m[2] && strangerAi(m[1].trim())
    else if (!t || /^[（【]/.test(t)) skip = false
    if (!skip) out.push(l)
  }
  return out.join('\n')
}


export const heardLine = (text, called = false) => (called === true || called === 'any' ? lastSaid(text, called === true) : lastSaid(dropFishLines(text)))
export function lastSaid(text, called = false) {
  
  
  
  
  const head = (l) => {
    if (/^\[\d{1,2}-\d{1,2} \d{1,2}:\d{2}\]/.test(l)) return null
    const b = /^(\[\d+\] )(（[^（）\n]{1,40}）)((?:（(?:（[^（）\n]*）|[^）\n])*）)+)：(.+)$/.exec(l); if (b) return b
    const m = /^(\[\d+\] )?([^：（【\n]{1,40}?)((?:（(?:（[^（）\n]*）|[^）\n])*）)*)：(.+)$/.exec(l); return m && (m[1] || m[3]) ? m : null
  }
  
  const paras = dropLate(text).split('\n\n').map((p) => p.split('\n').map((l) => l.trim()))
  
  
  const others = (ls, numbered) => ls.some((l) => { const m = head(l); return m && m[2].trim() !== '你' && (!numbered || m[1] || m[3].includes('（叫你）')) })
  const first = paras.findIndex((ls) => others(ls, false)), end = paras.findLastIndex((ls) => others(ls, true))
  const lines = first < 0 ? [] : paras.slice(first, Math.max(first, end) + 1).flatMap((ls, n) => (n ? ['', ...ls] : ls))
  
  const body = (i, m) => { const more = []; for (let k = i + 1; k < lines.length && lines[k] && !/^[（【]/.test(lines[k]) && !head(lines[k]); k += 1) more.push(lines[k]); return [m[4].trim(), ...more].join(' ') }
  for (const skip of [true, false]) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const m = head(lines[i])
      if (!m || m[2].trim() === '你' || (called === true && !m[3].includes('（叫你）'))) continue 
      const said = body(i, m)
      if (skip && STICKER_ONLY.test(said)) continue
      
      
      
      if (!said.replace(/@\S+|晚晚|汀晚|[\s？?！!~～。.，,…]/g, '')) {
        for (let k = i - 1; k >= 0; k -= 1) {
          const p = head(lines[k])
          if (!p) continue
          if (p[2].trim() === m[2].trim()) { const before = body(k, p).replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/^@\S+\s*/, '').trim(); if (before && !STICKER_ONLY.test(before)) return `${m[2].trim()}：${before} ${said}` }
          break
        }
      }
      return `${m[2].trim()}：${said}`
    }
  }
  return ''
}








const QUOTED_FILE = /（回覆\s*(.+?)那則(?:(?:「([\s\S]*?)」)?，那則有 \d+ 個圖或檔|「(\[檔案：[^\n]*?\.(?:ogg|oga|opus|mp3|m4a|wav|webm|aac|flac)\])」)）/i
export function quotedPics(text, rows = [], sure = null) {
  const m = QUOTED_FILE.exec(String(text ?? ''))
  if (!m) return []
  
  const picsOf = (r, at = String(r?.text ?? '').indexOf('（傳了')) => (at < 0 ? [] : r.text.slice(at).split('\n').map((l) => l.trim().replace(/）$/, '')).filter((l) => /^[A-Za-z]:[\\/]/.test(l)))
  if (sure) return picsOf(sure)
  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  
  const name = m[1].trim(), audio = m[3] && flat(m[3]), body = audio || flat(m[2]).replace(/…$/, '').slice(0, 30)
  const found = []
  for (let i = rows.length - 1; i >= 0 && found.length < (audio ? 2 : 1); i -= 1) {
    const r = rows[i], at = String(r?.text ?? '').indexOf('（傳了')
    if (at < 0 || (name === '你' ? !r.mine : r.speaker !== name)) continue
    if (body && !flat(r.text.slice(0, at)).startsWith(body)) continue
    found.push(picsOf(r, at))
  }
  return found.length === 1 ? found[0] : []
}


function indirectQuote(row, text = row.text) {
  return row.hasFiles || row.files?.length || row.voice || /（(?:傳了|轉發|回覆|他回覆|你們這一串)|沒交到你手上|\[[^\]]+\]|[a-z]:[\\/]/i.test(text)
}


export function quotedOrigin(line, rows, places, from, { relation = false } = {}) {
  
  if (line.quotedAccount || !line.quotedSelf || !line.room || line.quotedRoom !== line.room) return null
  const head = QUOTE_HEAD.exec(line.text)
  if (head?.[1] !== '你' || !head[2] || head[0].includes('，那則有 ') || indirectQuote(line, line.text.slice(head[0].length))) return null
  const here = inPlace(line.place, places)
  const flat = t => String(t ?? '').replace(/\s+/g, ' ').trim()
  const mine = rows.filter(r => r.mine && (r.room ? r.room === line.room : line.place && here(r))
    && Date.parse(r.at) < line.at && quoteBody(r.text) === head[2])
  if (mine.length !== 1 || mine[0].elsewhere || indirectQuote(mine[0]) || Date.parse(mine[0].at) < from) return null
  
  const oldName = mine[0].place
  if (!mine[0].room && ((places?.[oldName] && places[oldName] !== line.room)
    || rows.some(r => r.place === oldName && r.room && r.room !== line.room))) return null
  const re = mine[0].re
  if (!re?.no || !re.who || !re.text || re.saw || re.who.startsWith('（')) return null
  const originals = rows.filter(r => !r.mine && r.room === line.room && r.no === re.no && r.speaker === re.who
    && Date.parse(r.at) < Date.parse(mine[0].at))
  if (originals.length !== 1) return null
  const original = originals[0]
  if (Date.parse(original.at) < from) return null
  
  const prior = relation && QUOTE_HEAD.exec(original.text)
  if (prior && (!prior[2] || prior[0].includes('，那則有 ') || indirectQuote(original, prior[2]))) return null
  const words = prior ? original.text.slice(prior[0].length) : original.text
  if (indirectQuote(original, words)) return null
  
  const body = flat(words.replace(/@\S+|[（）]/g, ' '))
  if ([...body].slice(0, 30).join('') !== re.text) return null
  const person = { no: re.no, speaker: re.who, who: /^\d+$/.test(re.who) ? '群友' : re.who }
  return prior ? person : { ...person, text: re.text, original: clipReplyLine(original.text), clipped: body !== re.text }
}






export const THREAD_PICS = { hops: 3, replyMs: 90_000, maxMs: 10 * 60_000 }
export function threadPics(text, rows = [], now = Date.now()) {
  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  let t = String(text ?? '')
  for (let hop = 0; hop < THREAD_PICS.hops; hop += 1) {
    const m = /^（回覆\s*你那則「([\s\S]*?)」）/.exec(t)
    const body = flat(m?.[1]).replace(/…$/, '').slice(0, 30)
    if (!body) return []
    const i = rows.findLastIndex((r) => r.mine && flat(r.text).startsWith(body))
    if (i < 0 || now - Date.parse(rows[i].at) > THREAD_PICS.maxMs) return []
    const mineAt = Date.parse(rows[i].at)
    const j = rows.findLastIndex((r, k) => k < i && !r.mine && r.called && mineAt - Date.parse(r.at) <= THREAD_PICS.replyMs)
    if (j < 0) return []
    const pics = String(rows[j].text).split('\n').map((l) => l.trim().replace(/）$/, '')).filter((l) => /^[A-Za-z]:[\\/]\S+\.(?:png|jpe?g|gif|webp|mp4|mov)$/i.test(l))
    if (pics.length) return pics
    if (rows[j].quotedAccount || (rows[j].to && rows[j].to.re !== 'self')) return [] 
    t = rows[j].text
  }
  return []
}





export function createGroup(ctx, { quotes, stickerFact = () => STICKER_FACT, fresh = false, onCalled, canLearn = () => true, topicEnabled = () => false, actsFile = '', wsId = () => '', dir = HOME_DIR, stateFile = GROUP_STATE_FILE, outboxFile = GROUP_OUTBOX_FILE, quietFile = GROUP_QUIET_FILE, restartFile = GROUP_RESTART_FILE, logFile = '', praiseFile = logFile === GROUP_LOG_FILE ? PRAISE_FILE : '' /* 公開版省略內部註記 */, interestsFile = path.join(dir, 'notes', '在意的事.md'), now = () => new Date(), batch = GROUP_BATCH, rand = Math.random, gate = null, summarize = null, digestRestMs = DIGEST_WAIT.restMs /* 公開版省略內部註記 */, handoff = null, meme = null, hook = null, model = '', rest = () => null, speakReady = null /* 公開版省略內部註記 */, endRest = null, alarms = () => '', correct = null, claim = null, mood = () => '', recall = null, recollect = null, feel = null, patience = null, privateTalk = null, talkWith = null /* 公開版省略內部註記 */, peopleSaid = null /* 公開版省略內部註記 */, lean = () => false /* 公開版省略內部註記 */, quick = () => isOn('mech:fast') /* 公開版省略內部註記 */, split = GROUP_SPLIT,spaces = spaced /* 公開版省略內部註記 */, steerMs = GROUP_STEER_MS, toneFor = () => null, learnFor = () => '', peopleFor = () => '', aka = null /* 公開版省略內部註記 */, guideNote = () => '', layered = () => false, log = (...a) => console.log('[xiaxi-bridge 群組]', ...a) } = {}) {
  const sc = ctx.sessionController ?? ctx.get?.('sessionController')
  const saved = readJson(stateFile, {})
  const s = { sessionId: saved.sessionId ?? '', rev: saved.rev ?? '', day: saved.day ?? '', turns: saved.turns ?? 0, seq: saved.seq ?? 0, ids: saved.ids ?? {}, where: saved.where ?? {}, wake: saved.wake ?? null, wakeChange: saved.wakeChange, toneShown: saved.toneShown ?? null, diceAt: saved.diceAt ?? 0, diceHits: saved.diceHits ?? (saved.diceAt ? [saved.diceAt] : []), ctxTokens: saved.ctxTokens ?? 0, places: saved.places ?? {}, lastRoom: saved.lastRoom ?? '', lastPlace: saved.lastPlace ?? '', heard: saved.heard ?? {}, idle: saved.idle ?? {}, restMissed: saved.restMissed ?? null, handoffAt: saved.handoffAt ?? 0, calls: saved.calls ?? null, assoc: saved.assoc ?? null, running: false, runningSince: 0 } 
  
  const talkState = () => {
    const t = now().getTime()
    return {
      chats: Object.fromEntries([...chats].filter(([, c]) => c.until > t).map(([k, c]) => [k, { people: [...c.people], until: c.until }])),
      callers: Object.fromEntries([...callers].filter(([, until]) => until > t)),
    }
  }
  
  const save = () => { try { saveNow() } catch (err) { log('群組狀態沒存成（照常往下）：', String(err?.message ?? err).slice(0, 160)) } }
  const saveNow = () => writeJson(stateFile, { sessionId: s.sessionId, rev: s.rev, day: s.day, turns: s.turns, seq: s.seq, ids: s.ids, where: s.where, someUpdated: true, ...(s.wakeChange ? { wakeChange: s.wakeChange } : {}), ...(s.wake ? { wake: s.wake } : {}), ...(s.toneShown ? { toneShown: s.toneShown } : {}) /* 公開版省略內部註記 */, ...(s.diceAt ? { diceAt: s.diceAt } : {}), ...(s.diceHits.length ? { diceHits: s.diceHits } : {}), ctxTokens: s.ctxTokens, places: s.places, lastRoom: s.lastRoom, lastPlace: s.lastPlace, heard: s.heard, idle: s.idle, ...(s.restMissed ? { restMissed: s.restMissed } : {}), ...(s.dropped ? { dropped: s.dropped } : {}) /* 公開版省略內部註記 */, ...(s.handoffAt ? { handoffAt: s.handoffAt } : {}), ...(s.calls ? { calls: s.calls } : {}), ...(s.assoc ? { assoc: s.assoc } : {}), ...(s.collecting && { collecting: s.collecting }), ...talkState() })
  const queue = []
  const quiet = (room) => Boolean(room) && quietRooms(quietFile).has(room) 
  let lastRoom = s.lastRoom 
  
  
  const songs = createGroupSongs(() => now().getTime())
  
  const ownerLines = new Map(), targets = new Map()
  
  const deliveredIds = new Set()
  const digestedIds = new Set()
  
  const newFiles = new WeakMap()
  const photoQuestions = new WeakMap()
  const missingPhotos = new WeakSet()
  const quotedPhotos = new WeakMap()
  const origins = new Map(), verified = new Set()
  
  function recallBatch(q, lines) {
    lines = lines.filter((l) => !l.viaSelf || l.owner) 
    const who = { owner: lines.some((l) => !l.idle && l.speaker === '星夢') }
    return recall(q, who)
  }
  
  function rememberOwner(batch) {
    let rows
    for (const l of batch) {
      if (!l.no || !l.room || l.room !== turnTo?.room) continue
      if (l.to || l.wanDirected || l.wanSingle) targets.set(String(l.no), targets.has(String(l.no)) ? null :
        { speaker:l.speaker, text:l.text, to:l.to, named:l.named, ...(l.wanDirected && {wanDirected:true}), ...(l.wanSingle && {wanSingle:true}) })
      if (ownerAsks(l)) ownerLines.set(String(l.no), { at: l.at, text: l.text, quotedSelf: l.quotedSelf === true, quotedRoom: l.quotedRoom, hasFiles: l.hasFiles })
      if (!l.quotedSelf) continue
      if (!l.quotedAccount && l.quotedRoom === l.room) verified.add(String(l.no))
      const origin = quotedOrigin(l, rows ??= readGroupLog(logFile), s.places, restartHere(l.place), { relation: true })
      if (origin) origins.set(String(l.no), { line: l, origin })
    }
  }
  
  function originLine(room, line, relation = false) {
    const hit = origins.get(line.id)
    if (!relation && !hit?.origin.text) return
    if (hit && room === turnTo?.room && hit.line.room === room && hit.line.speaker === line.speaker && hit.line.text === line.text) return hit.origin
  }
  let quoteCheck = '', questions = [], wakeNotice = '' 
  let songTurnOpen = false 
  let turnTo = null, episodeBatch = []
  const feelIds = new Set() 
  let lastWhere = { place: s.lastPlace, key: s.lastPlace || s.lastRoom || 'discord' } 
  const whereOf = new Map() 
  
  if (!saved.where && s.seq && logFile) {
    const rows = readGroupLog(logFile)
    let before = s.seq + IDS_MAX + 1
    for (let i = rows.length - 1; i >= 0; i--) {
      const { no, mine, room, place } = rows[i]
      if (mine || !no) continue
      if (no >= before || no <= s.seq - IDS_MAX) break
      before = no
      if (no <= s.seq && s.ids[no] && room) s.where[no] = { room, place }
    }
  }
  for (const [no, id] of Object.entries(s.ids)) {
    const w = s.where[no]
    if (w?.room) whereOf.set(id, { ...w, key: w.place || w.room })
  }
  const lastGiven = new Map() 
  const chats = new Map() 
  const callers = new Map() 
  const speakers = new Map() 
  { 
    const t0 = now().getTime()
    for (const [k, c] of Object.entries(saved.chats ?? {})) if (c?.until > t0 && Array.isArray(c.people)) chats.set(k, { people: new Set(c.people), until: c.until })
    for (const [k, until] of Object.entries(saved.callers ?? {})) if (until > t0) callers.set(k, until)
  }
  let waiting = null, firstAt = 0 
  let modelBad = '' 
  let skipped = 0 
  let resetAt = 0 
  
  
  
  
  s.dropped = saved.dropped ?? null
  
  const receivedLine = l => !l.idle && (Boolean(l.uid) || !/^(?:你)?（/.test(String(l.speaker)))
  
  function missDuringRest(r, line) {
    if (!receivedLine(line)) return false
    const m = s.restMissed ??= { from: r.from, n: 0, called: 0, ...(r.forced && { forced: true }) }
    if (!m.mixed && Boolean(m.forced) !== Boolean(r.forced)) {
      m.mixed = true
      delete m.forced
    }
    m.n++
    if (line.called) m.called++
    return true
  }
  
  function trimQueue() {
    if (queue.length <= QUEUE_MAX) return
    const out = queue.splice(0, queue.length - QUEUE_MAX).filter((l) => l.key && receivedLine(l))
    if (!out.length) return
    const resting = rest()
    for (const l of out) {
      if (resting) { missDuringRest(resting, l); continue }
      
      if (l.called || l.carryCall) {
        const next = queue.findLast(x => x.key === l.key && x.room === l.room && !x.idle)
        if (next) next.carryCall = next.worth = true
      }
      const k = l.room || l.key, at = l.at ?? Date.now(), d = s.dropped?.[k] ?? { n: 0, called: 0, owner: 0, from: at, to: at }
      s.dropped = { ...s.dropped, [k]: { n: d.n + 1, called: d.called + (l.called ? 1 : 0), owner: d.owner + (l.owner === true ? 1 : 0), from: Math.min(d.from, at), to: Math.max(d.to, at) } }
    }
  }
  
  
  
  
  const missedAsLine = arguments[1]?.missedAsLine ?? (() => false)
  
  const pong = new Map()
  const isAi = (name) => GROUP_AIS.some((a) => String(name).includes(a))
  const turns = (key) => { const p = pong.get(key); return p?.n ? p.n + 1 : 0 } 
  const pongStep = (key, side, who = '') => {
    const p = pong.get(key) ?? { n: 0, last: '', who: '' }
    if (side === 'human') { pong.set(key, { n: 0, last: 'human', who: '' }); return }
    if (p.last && p.last !== 'human' && p.last !== side) p.n += 1
    pong.set(key, { n: p.n, last: side, who: side === 'ai' ? who : p.who })
  }

  
  const offTokens = ctx.on?.('session/event', (session, event) => {
    if ((session?.header?.id ?? session?.id) !== s.sessionId) return
    const n = contextTokens(event)
    if (n) { s.ctxTokens = n; save() }
  })

  
  async function handoffFact(at, before) {
    s.handoffAt = 0; save()
    let rows = []
    try { rows = readGroupLog(logFile).filter((r) => Date.parse(r.at) < Math.min(at, before) && !String(r.speaker).startsWith('（')).slice(-HANDOFF_ROWS) } catch { /* 公開版省略內部註記 */ }
    const sum = handoff && rows.length ? await handoff(rows).catch(() => '') : ''
    return `這是新的一段對話（上一段太長，換了一段），上一段裡的對話你這裡看不到了。${sum ? `上一段最後 ${rows.length} 則的整理（不是原話）：${sum}` : ''}原文 group_log 翻得到。`
  }

  
  async function session(prepare, timeout) {
    const long = !fresh && s.ctxTokens >= GROUP_TOKEN_MAX
    if (s.sessionId && long) log(`群組那段送給模型的到了 ${s.ctxTokens} token，換新的一段`)
    if (s.sessionId && s.rev === GROUP_REV && !long) {
      try { await prepare(liveAgent(sc, s.sessionId)); return s.sessionId } catch (err) { if (err === timeout) throw err; log('群組那段叫不起來，開新的：', String(err?.message ?? err).slice(0, 120)) }
    }
    const old = fresh ? '' : s.sessionId 
    const id = wsId()
    const created = await prepare(sc.create({ ...(id ? { workspaceId: id } : { cwd: dir }), agentPreset: GROUP_PRESET }))
    const sid = String(created?.sessionId ?? created?.id ?? '')
    if (!sid) throw new Error('宿主建了對話但沒給 id')
    await prepare(sc.rename?.({ sessionId: sid, title: `她在群組 · ${clockStamp(now())}` }).catch?.(() => {}))
    Object.assign(s, { sessionId: sid, rev: GROUP_REV, ctxTokens: 0, ...(old ? { handoffAt: now().getTime() } : {}) })
    save()
    log('開了群組那一段', sid)
    return sid
  }

  
  function unvoice(at) {
    if (!logFile) return
    try {
      const rows = readGroupLog(logFile), i = rows.findLastIndex((r) => r.mine && r.voice && r.at === at)
      if (i < 0) return
      delete rows[i].voice
      fs.writeFileSync(logFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 })
    } catch { /* 公開版省略內部註記 */ }
  }

  
  function record(row) {
    if (!logFile) return
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 })
      fs.appendFileSync(logFile, `${JSON.stringify({ at: now().toISOString(), ...row })}\n`, { mode: 0o600 })
      const rows = readGroupLog(logFile), kept = keepPerPlace(rows)
      if (rows.length - kept.length >= LOG_KEEP * 0.2) fs.writeFileSync(logFile, kept.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 }) 
      return rows
    } catch { /* 公開版省略內部註記 */ }
  }

  
  
  
  function post(text, replyTo = '', to = null, extra = {}) {
    text = toTw(text) 
    if (!String(text ?? '').trim() && !extra?.audio) return false 
    const q = /^qq:(\d+):(.+)$/.exec(String(replyTo))
    const room = to ? to.room : q ? `qq:${q[1]}` : replyTo ? (whereOf.get(replyTo)?.room ?? '') : lastRoom
    if (extra.face && (room !== extra.scope || !/^qq:\d+$/.test(room))) return false
    if (extra.allow && !extra.allow(room)) return false
    if (quiet(room)) { log(`${room} 星夢關了她的發言，這則沒發` + (extra.allow ? '' : '：' + String(text).slice(0, 40))); return false } 
    fs.mkdirSync(path.dirname(outboxFile), { recursive: true, mode: 0o700 })
    const replyBatch = room?.startsWith('qq:') ? extra.replyBatch : undefined
    fs.appendFileSync(outboxFile, `${JSON.stringify({ at: now().toISOString(), replyBatch, replyPart: replyBatch && extra.dispatch ? extra.dispatch.n + 1 : undefined, text: extra.face ? '' : String(text).trim(), ...(extra.face ? {face:extra.face, ...(extra.after && {after:true})} : {}), ...(q ? { replyTo: q[2] } : replyTo ? { replyTo } : {}), ...(room ? { room } : {}), ...(extra?.voice ? { voice: extra.voice } : {}), ...(extra?.audio ? { audio: extra.audio } : {}) })}\n`, { mode: 0o600 }) 
    if (replyBatch && extra.dispatch) extra.dispatch.n++
    const w = to ? { place: to.place, key: to.place || to.room || 'discord' } : (replyTo && whereOf.get(replyTo)) || lastWhere 
    lastPost = { room, place: w.place ?? '' } 
    if (String(text).trim()) { 
      lastMine.set(w.key, { text: String(text).trim(), at: now().getTime(), room, place: w.place ?? '', stickerOnly: !!extra.face && !extra.after }) 
      const at = now().toISOString()
      record({ at, speaker: '你', text: String(text).trim(), mine: true, ...(room ? { room } : {}), ...(w.place ? { place: w.place } : {}), ...(extra?.before ? { before: extra.before } : {}), ...(extra?.elsewhere ? { elsewhere: true } : {}), ...(extra?.re ? { re: extra.re } : {}), ...(extra?.inferred ? { inferred: true } : {}), ...(extra?.replyNo ? { replyNo: extra.replyNo } : {}), ...(extra?.part || extra?.after ? { part: true } : {}), ...(extra?.voice ? { voice: true } : {}) }) 
      
      
      
      if (extra?.voice && speakReady) Promise.resolve().then(speakReady).then((ok) => { if (!ok) unvoice(at) }).catch(() => {})
      
      const people = new Set(lastGiven.get(w.key) ?? [])
      if (w.speaker) people.add(w.speaker)
      chats.set(w.key, { people, until: now().getTime() + CHAT_MS })
      pongStep(w.key, 'her')
    }
    
    const t = now().getTime()
    if (!extra?.elsewhere) selfAt.set(w.key, t) 
    if (s.heard[w.key]) s.heard[w.key].mineAt = t
    const st = s.idle[w.key]
    if (st?.wokeAt && t - st.wokeAt < GROUP_IDLE.wokeMs && !st.spokeAt) st.spokeAt = t
    save()
    return true
  }

  
  function send(text, no, extra, to = turnTo) {
    const replyTo = no == null ? '' : s.ids[Number(no)]
    if (replyTo === undefined) return false
    
    if (replyTo && !replyRoom(replyTo) && Object.values(s.places).some(room => room?.startsWith('dc:'))) return false
    if (post(text, replyTo, replyTo ? null : to, replyTo ? { ...extra, replyNo: Number(no) } : extra) === false) return false 
    if (s.wake?.diveFrom > now().getTime()) { s.wake = { ...s.wake, diveFrom: 0, until: 0 }; save() } 
    wakeFromRest()
    return true
  }
  
  
  
  function wakeFromRest() {
    const r = rest()
    if (!r || r.forced || now().getTime() - r.from < 5 * 60_000) return
    const ended = endRest?.()
    if (!ended?.ok) return
    log(`她休息中在群裡回話，結束休息（原本到 ${clockStamp(new Date(r.until))}）`)
    s.wokeInGroup = { at: now().getTime(), until: r.until, note: ended.note }
    save()
  }

  
  
  
  let shown = '' 
  let gateChain = Promise.resolve()
  let recalled = null 
  
  const restartHere = (place) => Math.max(0, ...samePlaces(place, s.places).map((p) => restartOf(p, restartFile)))
  
  
  
  const recentText = (n = GATE_RECENT, before = Infinity, ids = false, noPaths = false) => {
    if (!logFile) return ''
    try {
      const place = turnTo?.place ?? lastWhere?.place ?? ''
      const selfFrom = restartHere(place) 
      const room = turnTo?.room ?? lastWhere?.room
      const named = inPlace(place, s.places)
      const here = r => room && r.room ? r.room === room : named(r)
      const rows = readGroupLog(logFile).filter((r) => here(r) && !String(r.speaker).startsWith('（') && !(r.mine && Date.parse(r.at) < selfFrom) && (r.mine || Date.parse(r.at) < before)).slice(-n)
      const marks = akaLabels(rows, aka) 
      
      let prevNo = null
      const reTag = r => {
        if (!r.mine) { prevNo = r.no ?? null; return '' }
        const re = r.re
        if (!ids || !re?.who || (!re.saw && re.no != null && re.no === prevNo)) return ''
        const quote = noPaths ? pastPictureText(re.text) : re.text
        const saw = noPaths ? pastPictureText(re.saw) : re.saw
        return `（回覆 ${re.who}那則${quote ? `「${quote}」` : ''}${saw ? `，你那時看到：${saw}` : ''}）`
      }
      
      const lineText = r => noPaths && !deliveredIds.has(r.no) && Date.parse(r.at) < cut ? pastPictureText(addressedText(r)) : addressedText(r)
      return rows.map((r, i) => `${ids && r.no && s.ids[r.no] !== undefined ? `[${r.no}] ` : ''}${r.mine ? '你' : `${heardName(r.speaker)}${marks[i]}`}：${reTag(r)}${ids && r.mine && r.voice ? VOICE_TAG : ''}${clipReplyLine(lineText(r))}`).join('\n')
    } catch { return '' }
  }
  
  
  
  
  
  
  const viaSelfLine = (nos) => {
    if (!nos.length) return ''
    const these = nos.length > 1 ? '這幾則' : '這一則'
    return `（下面 ${nos.map((n) => `[${n}]`).join('、')} ${these}「星夢」的話是從你的 QQ 帳號發出去的：星夢有時登入你的帳號在群裡打字，你的帳號發出去、又不是你的程式送的話，程式記成他說的。群友那邊看到${these}的發話人是你的帳號。）`
  }
  let viaSelfRooms = null
  const viaSelfFact = (n = 50) => {
    if (!logFile) return ''
    try {
      const place = turnTo?.place ?? lastWhere?.place ?? '', room = turnTo?.room ?? lastWhere?.room
      if (!room) return ''
      viaSelfRooms ??= new Set(readGroupLog(logFile).filter((r) => r.viaSelf).map((r) => r.room))
      if (!viaSelfRooms.has(room)) return ''
      const named = inPlace(place, s.places), selfFrom = restartHere(place)
      const rows = readGroupLog(logFile).filter((r) => (r.room ? r.room === room : named(r)) && !String(r.speaker).startsWith('（') && !(r.mine && Date.parse(r.at) < selfFrom))
      const seen = [...rows.filter((r) => r.mine || Date.parse(r.at) < cut).slice(-n), ...rows.filter((r) => !r.mine && Date.parse(r.at) >= cut && deliveredIds.has(r.no))]
      return viaSelfLine(seen.filter((r) => r.viaSelf && r.no && s.ids[r.no] !== undefined).map((r) => r.no))
    } catch { return '' }
  }
  
  function recentMine(rows) {
    const room = turnTo?.room
    if (!room) return []
    const from = restartHere(turnTo.place)
    return rows.filter(r => r.room === room && !String(r.speaker).startsWith('（') && Date.parse(r.at) >= from)
      .slice(-80).filter(r => r.mine).map(r => r.text)
  }
  
  function retorts(rows) {
    return turnTo?.room ? repeatedRetorts(rows,turnTo.room,now().getTime(),restartHere(turnTo.place),deliveredIds) : []
  }
  
  const ownRecent = () => {
    if (!logFile) return []
    try {
      const place = turnTo?.place ?? lastWhere?.place ?? '', selfFrom = restartHere(place), here = inPlace(place, s.places)
      return readGroupLog(logFile).filter((r) => r.mine && here(r) && Date.parse(r.at) >= selfFrom).slice(-GATE_RECENT).map((r) => String(r.text))
    } catch { return [] }
  }
  
  const othersRecent = () => {
    if (!logFile) return []
    try {
      const place = turnTo?.place ?? lastWhere?.place ?? '', here = inPlace(place, s.places)
      return readGroupLog(logFile).filter((r) => !r.mine && here(r) && !String(r.speaker).startsWith('（')).slice(-GATE_OTHERS).map((r) => String(r.text))
    } catch { return [] }
  }
  
  function replyRoom(id) {
    return /^(qq:\d+):/.exec(id)?.[1] ?? whereOf.get(id)?.room ?? ''
  }

  
  function sendChecked(text, no, extra) {
    
    
    const to = turnTo, seen = shown, recent = recentText(), own = ownRecent(), others = othersRecent()
    const autoRe = no == null && extra?.re
    
    
    const going = extra?.face || extra?.voice || extra?.allow ? null : { room: to?.room ?? lastWhere?.room, place: to?.place ?? lastWhere?.place ?? '', lines: String(text ?? '').split('\n').map((l) => l.replace(/^[[［]\d+[\]］]\s*/, '').trim()).filter(Boolean) }
    if (going) stillSending.add(going)
    const run = async () => {
      try {
        if (extra?.face) return send(text, undefined, extra, to)
        if (extra?.allow && !extra.allow(to?.room)) return false
        if (no != null && s.ids[Number(no)] === undefined) return false
        
        
        const lines = extra?.voice ? [] : splitSay(text, split.max)
        const picks = lines.map((l) => /^[[［](\d+)[\]］]\s*/.exec(l))
        const bare = picks.some(Boolean) ? lines.map((l, i) => (picks[i] ? l.slice(picks[i][0].length) : l)).join('\n') : text
        let out = bare
        if (!extra?.voice) {
          try { out = String((await gate(bare, seen, recent, own, others, to?.room || '')) ?? '').trim() || bare } catch (err) { log('出口檢查沒做成，照原樣發：', extra?.allow ? '限時分享' : String(err?.message ?? err).slice(0, 120)) }
        }
        if (!extra?.allow && out !== bare) log(`出口改了一則：「${clip(bare, 60)}」→「${clip(out, 60)}」`)
        
        const parts = extra?.voice ? [out] : splitSay(out, split.max, spaces() && !picks.slice(1).some(Boolean), split.whole) 
        if (extra?.dispatch) extra.dispatch.total = Math.max(1,parts.length) + Number(Boolean(extra.afterFace))
        const baseRoom = no == null ? to?.room : replyRoom(s.ids[Number(no)])
        
        function noAt(i) {
          if (!picks[i] || (i && parts.length !== lines.length)) return
          const n = Number(picks[i][1]), id = s.ids[n]
          if (id === undefined) return
          if (autoRe && i === 0 && n !== autoRe.no) return
          if ((baseRoom || no != null) && replyRoom(id) !== baseRoom) return
          return n
        }
        const rest = extra?.re ? (({ re, ...x }) => x)(extra) : extra
        const firstNo = no ?? noAt(0)
        
        const meta = autoRe && picks[0] && firstNo == null ? rest : extra
        const first = send(parts[0] ?? out, firstNo, out !== bare && !extra?.allow ? { ...meta, before: clip(text, LINE_MAX) } : meta, to)
        if (!first) return false
        const same = lastPost
        
        
        let asked = { no: firstNo ?? meta?.re?.no, text: '' }
        const heardBy = (part, no = asked.no) => {
          asked = { no, text: no === asked.no ? `${asked.text}\n${part}` : part }
          songs.said(same.room, whereOf.get(s.ids[no])?.uid, part, asked.text)
        }
        heardBy(parts[0] ?? out)
        if (going) going.lines = parts.slice(1).map((p) => String(p)) 
        for (const [i, part] of parts.slice(1).entries()) {
          await new Promise((r) => setTimeout(r, Math.min(split.maxMs, split.baseMs + split.perCharMs * part.length)))
          going?.lines.shift() 
          const next = noAt(i + 1)
          
          const ok = next != null ? send(part, next, rest, to) : post(part, '', same, { ...rest, part: true })
          if (ok !== false) heardBy(part, next)
          if (rest?.allow && ok === false) break
        }
        const pic = extra?.afterFace
        if (pic && same.room === pic.scope) post(pic.text, '', same, {face:pic.face, scope:pic.scope, after:true, replyBatch:extra.replyBatch, dispatch:extra.dispatch})
        return first
      } catch (err) { log('這則沒發出去：', extra?.allow ? '限時分享' : String(err?.message ?? err).slice(0, 120)); return false } finally { if (going) stillSending.delete(going) }
    }
    return (gateChain = gateChain.then(run))
  }
  
  
  
  
  
  const stillSending = new Set()
  
  const sendingLines = () => {
    const room = turnTo?.room ?? lastWhere?.room
    const here = inPlace(turnTo?.place ?? lastWhere?.place ?? '', s.places)
    return [...stillSending].filter(g => room && g.room ? g.room === room : here(g)).flatMap(g => g.lines)
  }
  
  const sendOut = (text, no, extra) => {
    
    if (extra?.replyBatch) extra = {...extra, dispatch:{n:0,total:extra.afterFace ? 2 : 1}}
    else if (gate || extra) extra = {...extra, replyBatch:randomUUID()}
    if (gate) {
      const sent = sendChecked(text, no, extra)
      return extra.dispatch ? sent.finally(() => queuedQQ(outboxFile,extra)) : sent
    }
    try {
      const ok = send(text, no, extra)
      const pic = extra?.afterFace
      if (ok && pic && lastPost.room === pic.scope) post(pic.text, '', lastPost, {face:pic.face, scope:pic.scope, after:true, replyBatch:extra.replyBatch, dispatch:extra.dispatch})
      return ok
    } finally { if (extra?.dispatch) queuedQQ(outboxFile,extra) }
  }

  
  
  
  
  
  function sayFromElsewhere(text, name = '', extra) {
    const { owner = false, ...say } = extra ?? {}
    const want = String(name ?? '').replace(/^(QQ|DC)・/, '').trim()
    let to = null
    if (want) {
      const hit = Object.keys(s.places).find((p) => p.replace(/^(QQ|DC)・/, '') === want) ?? Object.keys(s.places).find((p) => p.includes(want))
      if (!hit) return { ok: false, note: `不知道「${want}」是哪個群。知道的群：${Object.keys(s.places).join('、') || '（還沒有群說過話）'}。這則沒送出。` }
      to = { room: s.places[hit], place: hit }
    }
    const key = to ? (to.place || to.room || 'discord') : lastWhere.key
    if (quiet(to?.room ?? lastRoom)) return { ok: false, note: `星夢在工作台關了你在${to?.place ?? lastWhere.place ?? '那個群'}的發言，這則沒送出。` }
    const ago = now().getTime() - (selfAt.get(key) ?? -Infinity)
    if (!say.allow && ago < HANDOVER_MS && !rest() && !owner) { 
      const place = to?.place ?? lastWhere.place ?? ''
      queue.push({ worth: true, follow: true, key, room: to?.room ?? lastWhere.room ?? '', place, speaker: '（私訊那邊的你）', text: clip(`想在這裡說「${String(text).trim()}」${say.voice ? '（原本要用聲音說）' : ''}，還沒發出去`, LINE_MAX), at: Date.now() })
      trimQueue()
      schedule()
      return { ok: true, note: `群組那邊的你 ${Math.max(1, Math.round(ago / 60_000))} 分鐘前還在${place ? ` ${place} ` : '那個群'}說話，這句交給她了：要不要說、怎麼說，她看當時的對話決定。不用再傳一次。` }
    }
    if (post(text, '', to, { ...say, elsewhere: true, replyBatch:randomUUID() }) === false) return { ok: false, note: say.allow ? '這個群沒有有效的文件分享授權，這則沒送出。' : '這則沒有送出。' }
    if (s.wake?.diveFrom > now().getTime()) { s.wake = { ...s.wake, diveFrom: 0, until: 0 }; save() }
    if (!say.allow) {
      queue.push({ speaker: '你（在私訊那段時說的）', text: clip(text, LINE_MAX), worth: false })
      trimQueue()
    }
    const went = to?.place || lastWhere.place
    const sent = went ? `傳到 ${went} 了。` : '傳到群裡了。'
    const r = rest()
    if (!r) return { ok: true, note: sent }
    
    
    if (r.forced) return { ok: true, note: `${sent}星夢在工作台讓你休息到 ${clockStamp(new Date(r.until))}，群裡回你的話暫時不會給你看。` }
    const ended = now().getTime() - r.from >= 5 * 60_000 ? endRest?.() : null
    if (ended?.ok) { log(`她休息中在群裡開口，結束休息（原本到 ${clockStamp(new Date(r.until))}）`); return { ok: true, note: `${sent}你在群裡開口了，算醒了，群裡接下來的話照常給你看；${ended.note}` } }
    return { ok: true, note: `${sent}你還在休息（到 ${clockStamp(new Date(r.until))}），群裡回你的話不會給你看；要接著聊用 alarm 的 end_rest。` }
  }

  
  function number(messageId, room, place) {
    s.seq += 1
    s.ids[s.seq] = messageId
    if (room) s.where[s.seq] = { room, place }
    delete s.ids[s.seq - IDS_MAX]
    delete s.where[s.seq - IDS_MAX]
    return s.seq
  }

  
  
  
  const batchFile = logFile ? path.join(path.dirname(logFile), 'group-batch.jsonl') : ''
  
  function nextBatch() {
    const topic = s.wake?.mode === 'all' && queue.filter(l => l.earlyAt).sort((a,b) => a.earlyAt-b.earlyAt)[0]
    const first = queue.find(ownerCalled) ?? (topic ? queue.find(l => l.called) ?? topic : queue.find(l => l.called || l.follow)) ?? queue.find(l => l.worth) ?? queue.find(l => l.key)
    const inBatch = l => !l.key || (l.key === first?.key && (l.room || '') === (first?.room || ''))
    const lines = queue.filter(inBatch)
    const firstAt = lines.find(l => l.key && receivedLine(l) && Number.isFinite(l.at))?.at
    return { pick: first?.key, inBatch, lines, firstAt }
  }
  
  function collecting(since) {
    if (!batchFile || s.collecting?.since === since) return
    s.collecting = since === undefined ? undefined : { pid: process.pid, since }
    save()
  }
  
  function noteBatch(lines, firstAt) {
    const batchAt = Date.now()
    const real = lines.filter((l) => l.key), n = (f) => real.filter(f).length
    
    const early = real.some(l => l.earlyAt) ? { earlyFollow: n(l => l.topic === '接話'), earlyQuestion: n(l => l.topic === '提問') } : {}
    if (batchFile) try { fs.appendFileSync(batchFile, `${JSON.stringify({ at: new Date(batchAt).toISOString(), n: real.length, firstAt: firstAt ?? null, mode: s.wake?.mode ?? '', owner: n(ownerCalled), called: n((l) => l.called), follow: n((l) => l.follow), listed: n((l) => l.listed), dice: n((l) => l.dice), worth: n((l) => l.worth), idle: n((l) => l.idle), ...early })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
    return firstAt === undefined ? {} : { firstAt, batchAt }
  }
  async function flush() {
    
    if (!queue.some(l => l.worth)) return
    
    if (s.running) {
      if (Date.now()-stageWarnAt>60_000) {
        stageWarnAt=Date.now()
        log(`上一批還停在「${stage}」（${Math.round((Date.now()-s.runningSince)/1000)} 秒），${queue.length} 則排著等`)
      }
      return
    }
    
    
    const resting = rest()
    
    
    if (resting) {
      for (const l of queue) missDuringRest(resting, l)
      log(`她在休息，這 ${queue.length} 則不給她`); queue.length = 0; save(); return
    }
    const t = now()
    if (s.day !== dayKey(t)) { s.day = dayKey(t); s.turns = 0; skipped = 0; resetAt = 0 }
    
    
    const dailyMax = setting('groupDailyMax')
    const calledMax = Math.max(GROUP_CALLED_MAX, dailyMax + 250) 
    if (s.turns >= dailyMax && !queue.some(ownerCalled) && !(s.turns < calledMax && queue.some((l) => l.called))) { log(`今天群組已經 ${dailyMax} 輪，這 ${queue.length} 則不給她`); skipped += queue.filter((l) => !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（')).length; queue.length = 0; return }
    
    
    
    const {pick, inBatch, lines, firstAt: receivedAt} = nextBatch()
    const timing = noteBatch(lines, receivedAt)
    if (lines.some(l=>l.earlyAt) && !lines.some(l=>l.called)) {
      const room = lines.find(l=>l.earlyAt).room
      earlyTurns.set(room, Date.now())
    }
    feelIds.clear()
    
    
    if (feel) { for (const l of lines) { if (!l.idle && (l.called || l.follow) && !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（')) { if (l.no) feelIds.add(String(l.no)); try { feel(l.text) } catch { /* 公開版省略內部註記 */ } } } }
    judgeBatch(lines)
    queue.splice(0, queue.length, ...queue.filter(l => !inBatch(l)))
    const tail = lines.findLast((l) => l.key)
    
    turnTo = tail ? { room: tail.room, place: tail.place, ...(lines.some(ownerAsks) ? { owner: true } : {}) } : null
    
    const contextLines = lines.filter(l => !l.quotedAccount && !(l.owner && l.called && l.to && !ownerAsks(l)))
    episodeBatch = contextLines.length===lines.length && !lines.some(l=>l.idle) ? lines.slice() : []
    questions = ownerQuestions(contextLines, turnTo?.room)
    quoteCheck = quotes?.fact(lines,turnTo?.room,now().getTime()) || ''
    for (const k of new Set(lines.map((l) => l.key).filter(Boolean))) lastGiven.set(k, new Set(lines.filter((l) => l.key === k).map((l) => l.speaker)))
    s.running = true; s.runningSince = Date.now(); s.turns += 1; save(); stage = '開對話'
    let offSay = () => {}, offEnd = null, offTool = null, timer = null, endReason = null, ended = false, late = false
    const deadline = s.runningSince + WAKE.stuckMs
    const remaining = () => Math.max(0,deadline - Date.now())
    
    const cutoff = Math.min(s.runningSince + WAKE.replyWaitMs, deadline)
    const timeout = new Error('群組準備前文逾時')
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => reject(timeout), Math.max(0,cutoff - Date.now()))
      timer.unref?.()
    })
    const prepare = result => Promise.race([result, expired])
    let startWait, step = '準備前文'
    try {
      const sid = await session(prepare, timeout)
      if (fresh) { splitTold = ''; shownFacts = { sid: '', text: '' }; privShown = 0; withShown.clear() } 
      
      
      stage = '等上一批的話發完'
      await prepare(Promise.race([gateChain.catch(() => {}), new Promise((r) => { const t = setTimeout(r, GROUP_SELF_WAIT_MS); t.unref?.() })])).catch(() => {})
      stage = '叫起群組那段'
      const agent = await prepare(liveAgent(sc, sid))
      stage = '準備這批（梗、翻記憶、心情）'
      
      
      try {
        const cur = agent.model?.current?.()
        const want = model && modelBad !== sid ? model : cur?.model
        if (cur?.provider && (cur.reasoningEffort !== GROUP_EFFORT || cur.model !== want)) {
          try { agent.model.select({ provider: cur.provider, model: want, reasoningEffort: GROUP_EFFORT }) } catch (err) {
            if (want === cur.model) throw err
            modelBad = sid
            log(`群組那段換不成 ${want}（${String(err?.message ?? err).slice(0, 80)}），照原本的 ${cur.model}`)
            if (cur.reasoningEffort !== GROUP_EFFORT) agent.model.select({ provider: cur.provider, model: cur.model, reasoningEffort: GROUP_EFFORT })
          }
        }
      } catch (err) { log('思考強度沒換成：', String(err?.message ?? err).slice(0, 120)) }
      
      const done = new Promise((r) => {
        offEnd = ctx.on?.('session/event', (session, event) => {
          if ((session?.header?.id ?? session?.id) !== sid) return
          
          if (event?.type === 'user/message') for (const b of event.data?.content ?? []) {
            const part = steerFrom.get(b?.text)
            if (part) {
              cut = part.at
              for (const id of part.ids) deliveredIds.add(id)
              steerFrom.delete(b.text)
            }
            pendingSteer.delete(b?.text)
          }
          if (event?.type === 'turn/start') { ended = false; songTurnOpen = true }
          if (event?.type === 'turn/end') { ended = true; songTurnOpen = false; deliveredIds.clear(); digestedIds.clear() }
          if (event?.type === 'turn/end' && !pendingSteer.size) { endReason = event.data?.reason ?? null; r() }
        })
        
        const giveUp = () => {
          const remain = remaining() - WAKE.replyWaitMs
          if (ended || remain <= 0) { late = !ended; r(); return }
          timer = setTimeout(giveUp, Math.min(WAKE.replyWaitMs, remain))
          timer.unref?.()
        }
        
        startWait = () => { timer = setTimeout(giveUp, Math.min(WAKE.replyWaitMs,remaining())); timer.unref?.() }
      })
      
      let spoke = 0
      const chatBefore = new Map([...new Set(lines.map((l) => l.key).filter(Boolean))].map((k) => [k, chats.get(k)?.until]))
      
      const wrote = [], used = []
      let voiceCalled = false
      offSay = listenSpoken(ctx, sid, (...a) => { spoke += 1; if (!a[2]?.allow && !a[2]?.face) wrote.push(String(a[0] ?? '')); return sendOut(...a) })
      offTool = ctx.on?.('session/event', (session, event) => {
        if ((session?.header?.id ?? session?.id) !== sid) return
        
        if (event?.type === 'mind/progress' || event?.type === 'mind/stage') {
          const phase = event.data?.phase ?? event.data?.stage
          step = ({plan:'規劃',speak:'寫稿',rewrite:'改稿',tool:'工具'})[phase] ?? '模型'
        }
        
        if (event?.type === 'tool/result') { const m = event.data?.message, u = used.find((x) => x.id && x.id === m?.toolCallId); if (u) u.text = (m.content ?? []).map((b) => b?.text ?? '').join('\n'); return }
        if (event?.type !== 'tool/call') return
        let args = {}
        try { args = typeof event.data?.arguments === 'string' ? JSON.parse(event.data.arguments) : (event.data?.arguments ?? {}) } catch { /* 公開版省略內部註記 */ }
        const name = String(event.data?.name ?? '')
        step = /^[a-z_]{1,40}$/.test(name) ? '工具 ' + name : '工具'
        if (name === 'voice_say') voiceCalled = true
        if (name === 'discord_say' || name === 'voice_say') { if (args.text) wrote.push(String(args.text)) } else used.push({ name, args, id: event.data?.callId })
      })
      
      const keys = [...new Set(lines.map((l) => l.key).filter(Boolean))]
      const facts = []
      
      const here = lines.find((l) => l.place), lead = [], missed = here && missedAsLine() ? lead : facts
      
      
      const still = rest()
      if (still?.forced) facts.push(`星夢在工作台讓你休息到 ${clockStamp(new Date(still.until))}，新的群組訊息暫時不會給你看。`)
      else if (still) facts.push(`你說要休息到 ${clockStamp(new Date(still.until))}，現在還沒到：休息時群組的話都先不給你看。要提早結束用 rest 的 end_rest。`)
      if (s.wokeInGroup && !still) { const w = s.wokeInGroup; facts.push(`你 ${clockStamp(new Date(w.at))} 在群裡回了話，算醒了（原本說要休息到 ${clockStamp(new Date(w.until))}），群裡的話照常給你看；${w.note}`); s.wokeInGroup = null; save() }
      if (s.restMissed && !still) {
        const m = s.restMissed
        const when = m.mixed ? '你休息的這幾段時間，群裡共有'
          : m.forced ? '星夢在工作台讓你休息，你休息的那段時間群裡有'
          : `你 ${clockStamp(new Date(m.from))} 在私訊那邊排鬧鐘說要休息到它響，休息的那段時間群裡有`
        missed.push(`${when} ${m.n} 則沒給你看${m.called ? `（其中 ${m.called} 則叫到你）` : ''}，group_log 翻得到。`)
        s.restMissed = null
        save()
      }
      
      { const dk = lines.find((l) => l.room)?.room || pick, d = s.dropped?.[dk]; if (d) { missed.push(dropFact(d, t.getTime())); delete s.dropped[dk]; if (!Object.keys(s.dropped).length) s.dropped = null; save() } }
      if (s.handoffAt) facts.push(await prepare(handoffFact(s.handoffAt, lines[0]?.at ?? now().getTime())).catch(() => '')) 
      
      
      const placeOf = keys.length === 1 ? lines.find((l) => l.place)?.place ?? '' : ''
      
      
      const learnNote = await prepare(learnFor({ place: placeOf, lines })).catch(() => '')
      if (quoteCheck && !fresh) facts.push(quoteCheck)
      if (learnNote) facts.push(learnNote)
      try { const who = peopleFor(lines); if (who) facts.push(who) } catch { /* 公開版省略內部註記 */ } 
      const tone = placeOf ? toneFor(placeOf) : null
      if (tone?.text && (s.toneShown?.[placeOf] ?? 0) < tone.at) {
        facts.push(`（程式整理了「${placeOf}」這個群的人怎麼講話，全文在下面，只描述、引的是原話，不是規矩：
${tone.text}
要不要拿來變成自己的說法、要不要記下來，你自己決定。）`)
        s.toneShown = { ...(s.toneShown ?? {}), [placeOf]: tone.at }; save()
      }
      
      
      
      try { const a = alarms(); if (a && !(shownFacts.sid === sid && shownFacts.text === a)) { facts.push(a); shownFacts = { sid, text: a } } } catch { /* 公開版省略內部註記 */ }
      
      if (splitTold !== sid) { facts.push(SPLIT_FACT); if (spaces()) facts.push(SPACE_FACT); splitTold = sid }
      const picRoom = lines.find((l) => /^qq:/.test(l.room ?? '') && /\/pics\/[^\s）]+\.(png|jpe?g|gif|webp)/i.test(String(l.text ?? '')))?.room 
      if (picRoom && now().getTime() - (stickerTold.get(picRoom) ?? 0) > 15 * 60_000) { const fact = stickerFact(); if (fact) facts.push(fact); stickerTold.set(picRoom, now().getTime()) }
      const pokeRoom = lines.find((l) => /^qq:/.test(l.room ?? '') && l.called && POKED.test(String(l.text ?? '').trim()))?.room 
      if (pokeRoom && now().getTime() - (pokeTold.get(pokeRoom) ?? 0) > 15 * 60_000) { facts.push(POKE_FACT); pokeTold.set(pokeRoom, now().getTime()) }
      
      if (keys.length === 1 && logFile) {
        const first = lines[0]?.at ?? now().getTime(), room = lines.find((l) => l.room)?.room ?? '', place = lines.find((l) => l.place)?.place ?? ''
        try { if (room) { const f = quoteFact(readGroupLog(outboxFile), readGroupLog(logFile), room, place, quoteFrom.get(keys[0]) ?? first - 10 * 60_000, first); if (f) facts.push(f) } } catch { /* 公開版省略內部註記 */ }
        quoteFrom.set(keys[0], first)
      }
      
      if (privateTalk && contextLines.some((l) => l.speaker === '星夢' && (!l.viaSelf || l.owner))) { 
        try { const f = privateTalkFact(privateTalk(Math.max(privShown, now().getTime() - PRIVATE_FACT.withinMs))); if (f.text) { facts.push(f.text); privShown = f.last } } catch { /* 公開版省略內部註記 */ }
      }
      
      if (talkWith) {
        const callers = [...new Set(lines.filter((l) => l.called && l.key && l.speaker !== '星夢' && !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（')).map((l) => l.speaker))].slice(0, PERSON_FACT.people)
        for (const who of callers) {
          try { const t = now().getTime(), f = personTalkFact(who, talkWith(who, Math.max(withShown.get(who) ?? 0, t - PERSON_FACT.withinMs), t - PERSON_FACT.olderMs)); if (f.text) { facts.push(f.text); withShown.set(who, f.last) } } catch { /* 公開版省略內部註記 */ }
        }
      } 
      
      if (peopleSaid) {
        const asked = lines.filter((l) => l.called).map((l) => String(l.text ?? '')).join('\n')
        if (asked) { try { const f = String(peopleSaid(asked) ?? '').trim(); if (f) facts.push(f) } catch { /* 公開版省略內部註記 */ } }
      }
      
      
      if (skipped) { missed.push(s.turns - 1 >= dailyMax ? `今天群組已經給你看了 ${dailyMax} 輪，到一天的上限了：之後只有叫到你的才給你看，中間別人說的 ${skipped} 則沒給你看（group_log 翻得到）。` : `之前到了一天的上限，那時只有叫到你的才給你看，中間別人說的 ${skipped} 則沒給你看（group_log 翻得到）；${resetAt ? `星夢 ${new Date(resetAt).toTimeString().slice(0, 5)} 在工作台把今天的輪數歸零，這是歸零後第 ${s.turns} 輪。` : `現在上限調成 ${dailyMax} 輪，這是今天第 ${s.turns} 輪。`}`); skipped = 0; resetAt = 0 }
      if (keys.length === 1) {
        const p = pong.get(keys[0])
        if (turns(keys[0]) >= PONG.tell && p?.who) facts.push(`你和${p.who}已經連續你一句他一句 ${turns(keys[0])} 輪，中間沒有別人說話。`)
        if (logFile) { try { facts.push(lengthFact(readGroupLog(logFile), lines.find((l) => l.key === keys[0])?.place ?? '')) } catch { /* 公開版省略內部註記 */ } }
      }
      
      const recentCallers = [...new Set(lines.filter((l) => l.recentCaller).map((l) => l.speaker))]
      
      
      if (recentCallers.length) facts.push(`${recentCallers.join('、')} ${Math.round(CHAT_MS / 60_000)} 分鐘內叫過你，這批他說的話是在那之後說的。`)
      
      let given = lines
      
      
      const callers = new Set(lines.filter((l) => l.called).map((l) => l.speaker))
      const raw = (l) => l.called || callers.has(l.speaker) || l.follow || l.listed || l.idle || !l.key || l.speaker === '星夢' || String(l.speaker).startsWith('（') || String(l.speaker).startsWith('你（') 
      const chatter = lines.filter((l) => !raw(l))
      if (summarize && digesting() && chatter.length >= DIGEST_MIN && Date.now() >= digestRestUntil) { 
        const sum = await prepare(summarize(chatter)).catch(() => '')
        
        if (!sum) { digestRestUntil = Date.now() + digestRestMs; log(`整理沒成（等不到或回的不能用），這批給原話；接下來 ${Math.round(digestRestMs / 60_000)} 分鐘的批先不整理`) }
        if (sum) {
          const worth = chatter.some((l) => l.worth && !l.dice), last = chatter.at(-1)
          given = [{ key: last.key, room: last.room, place: last.place, worth, dice: !worth && chatter.some((l) => l.dice), speaker: '（整理）', text: `${new Date(chatter[0].at).toTimeString().slice(0, 5)}～${new Date(last.at).toTimeString().slice(0, 5)} 這裡有 ${chatter.length} 則沒叫到你的話，整理成幾句（不是原話，原文 group_log 翻得到）：${sum}` }, ...lines.filter(raw)]
          
          
          
          
          
          
          
          const lastAt = lines.indexOf(last)
          const early = new Set(lines.filter((l, i) => i < lastAt && l.speaker === '星夢' && !l.called && !l.follow && !l.listed && !l.worth && !l.recentCaller && !callers.has(l.speaker)))
          if (early.size) given = [...early, given[0], ...given.slice(1).filter((l) => !early.has(l))]
        }
      }
      
      if (s.wakeBy || s.wakeChange) {
        const by = s.wakeBy
        wakeNotice = [by && `星夢 ${new Date(by.at).toTimeString().slice(0, 5)} 在工作台把群組叫醒的模式從 ${by.from} 改成 ${by.to}（group_wake 看得到、也改得到）。`, s.wakeChange].filter(Boolean).join('')
        facts.push(wakeNotice)
        delete s.wakeBy
        delete s.wakeChange
        save()
      }
      
      if (given.some((l) => !l.idle)) facts.unshift(...(layered() ? [] : [GROUP_GUIDE]), ...[guideNote()].filter(Boolean))
      
      if (lead.length) given = [{ idle: true, key: here.key, room: here.room, place: here.place, speaker: '', text: lead.join('') }, ...given]
      rememberOwner(given)
      shown = groupText(given, t, facts, aka)
      
      if (s.wake?.mode === 'all' && !lines.some((l) => l.called) && lines.some((l) => !l.idle && l.key && !String(l.speaker).startsWith('（')) && logFile) {
        try { shown += `\n${quietFact(readGroupLog(logFile), lines.find((l) => l.key)?.place ?? '', t.getTime())}` } catch { /* 公開版省略內部註記 */ }
      }
      
      
      if (s.wake?.mode === 'some' && lines.some((l) => l.called) && logFile) {
        try { shown += `\n（${countFact(readGroupLog(logFile), lines.find((l) => l.called)?.place ?? '', t.getTime())}）` } catch { /* 公開版省略內部註記 */ }
      }
      
      if (logFile && lines.some((l) => !l.idle && l.place)) {
        try { const f = burstFact(readGroupLog(logFile), lines.find((l) => l.place)?.place ?? '', t.getTime()); if (f) shown += `\n（${f}）` } catch { /* 公開版省略內部註記 */ }
      }
      
      if (logFile && lines.some((l) => !l.idle && l.place)) {
        try { const f = repeatFact(readGroupLog(logFile), lines.find((l) => l.place)?.place ?? '', t.getTime()); if (f) shown += `\n（${f}）` } catch { /* 公開版省略內部註記 */ }
      }
      
      
      
      
      if (meme && !lean()) { try { const said = given.filter((l) => !l.idle && !String(l.speaker).startsWith('（')); shown += await prepare(meme(said.map((l) => l.text), said.map((l) => forLearning(l.speaker)))) } catch { /* 公開版省略內部註記 */ } }
      
      if (recall && !lean()) {
        const q = recallText(lines)
        
        
        
        try {
          if (q.trim()) {
            const result = recallBatch(q, contextLines)
            if (layered()) {
              recalled = Promise.resolve(result).catch(() => '')
              shown += await prepare(Promise.race([recalled, new Promise((r) => { setTimeout(() => r(''), GROUP_ASSOC.waitMs).unref?.() })]))
            } else shown += await prepare(result)
          }
        } catch { /* 公開版省略內部註記 */ }
      }
      try { const m = String(mood() ?? '').trim(); if (m) shown += `\n\n${m}` } catch { /* 公開版省略內部註記 */ } 
      deliveredIds.clear()
      digestedIds.clear()
      for (const l of chatter) if (l.no && !given.includes(l)) digestedIds.add(l.no) 
      for (const l of lines) if (l.no) deliveredIds.add(l.no)
      cut = Math.min(...lines.map((l) => l.at ?? Infinity), Date.now()) 
      
      const question = given.findLast(l=>l.called && l.room===turnTo?.room)
      const recentPhoto = !lines.some(l=>l.hasFiles || missingPhotos.has(l) || /那則有 \d+ 個圖或檔|回覆的那則的圖：|你們這一串在講的圖：/.test(l.text)) && photoQuestions.get(question)
      
      const quoteBatch = given.flatMap(l => l.room===turnTo?.room ? (quotedPhotos.get(l) ?? []).map(file=>
        ({file,room:l.room,id:String(l.no),name:l.speaker})) : [])
      const stickerBatch = lines.flatMap(l => (newFiles.get(l) ?? []).map(file =>
        ({ file, room:l.room, id:String(l.no), name:l.speaker, summarized:!given.includes(l) })))
      clearTimeout(timer)
      step = '開始回合'
      startWait()
      songTurnOpen = true
      agent.followup({ id: `xiaxi-group-${randomUUID()}`, role: 'user', content: [{ type: 'text', text: shown }], source: { kind: GROUP_SOURCE, ...timing },
        ...(stickerBatch.length && { stickerBatch }), ...(quoteBatch.length && {quoteBatch}), ...(recentPhoto && {recentPhoto}) })
      turnSid = sid; turnKey = pick ?? ''
      stage = '等她這一輪講完'
      await done
      clearTimeout(timer)
      if (late) return
      
      if (endReason?.kind === 'error') log('這一輪出錯，她沒看到這批：', String(endReason.error?.code ?? ''), String(endReason.error?.message ?? '').slice(0, 160))
      stage = step = '比對說了沒做'
      
      if (claim && wrote.length && remaining()>0) {
        
        
        const timeout = new Promise(resolve => {
          timer = setTimeout(()=>resolve(''),remaining())
          timer.unref?.()
        })
        const check = Promise.resolve(claim(wrote.join('\n'), given.at(-1)?.text ?? '', used, '', { sent: true, voiceCalled })).catch(() => '')
        const fact = await Promise.race([check,timeout])
        clearTimeout(timer)
        if (fact && remaining()>0) {
          offEnd?.()
          const again = new Promise((r) => {
            offEnd = ctx.on?.('session/event', (session, event) => {
              if ((session?.header?.id ?? session?.id) === sid && event?.type === 'turn/end') { songTurnOpen = false; r() }
            })
            timer = setTimeout(() => { late = true; r() }, Math.min(WAKE.replyWaitMs,remaining())); timer.unref?.()
          })
          log('說了沒做，照實告訴她：', fact.slice(0, 80))
          songTurnOpen = true 
          cut = Infinity 
          agent.followup({ id: `xiaxi-group-${randomUUID()}`, role: 'user', content: [{ type: 'text', text: fact }], source: { kind: GROUP_SOURCE } })
          stage = step = '等她看完說了沒做'
          await again
        }
      }
      
      
      
      if (!spoke) {
        for (const [k, until] of chatBefore) {
          const c = chats.get(k)
          if (!c || c.until !== until) continue
          for (const l of lines) if (l.key === k && l.follow && !l.called) c.people.delete(l.speaker)
        }
        save()
      }
    } catch (err) {
      log('這批沒給到她：', String(err?.message ?? err).slice(0, 160))
    } finally {
      clearTimeout(timer); clearTimeout(steerTimer); offSay(); try { offEnd?.(); offTool?.() } catch { /* 公開版省略內部註記 */ }
      questions = []
      quoteCheck = ''
      wakeNotice = ''
      songTurnOpen = false
      ownerLines.clear()
      targets.clear()
      deliveredIds.clear()
      digestedIds.clear()
      origins.clear()
      verified.clear()
      turnSid = ''; turnKey = ''; pendingSteer.clear(); steerFrom.clear()
      
      if (late) {
        log(`群組這批等了 ${Math.round((Date.now()-s.runningSince)/1000)} 秒，停在${step}，遲到的回覆不再發出`)
        sc.retireGroup?.(s.sessionId)
        s.sessionId = ''
        save()
      }
      s.running = false; stage = '結束'
      schedule()
    }
  }

  
  const digesting = () => Boolean(batch.digestMs) && s.wake?.mode !== 'all'

  
  const earlyTurns = new Map()
  
  function schedule() {
    clearTimeout(waiting)
    if (!queue.some(l => l.worth)) { firstAt = 0; collecting(); return }
    firstAt ||= Date.now()
    
    
    
    
    
    const slowAi = (l) => isAi(l.speaker) && (batch.aiQuietMs ?? 0) > 0
    const all = s.wake?.mode === 'all' && batch.allQuietMs > 0 
    const follows = (l) => l.follow && !all 
    
    
    const listed = (l) => l.listed && !all 
    const fast = (l) => (l.called || follows(l) || listed(l) || (l.speaker === '星夢' && l.worth)) && !slowAi(l)
    const calledAt = Math.min(...queue.filter(fast).map((l) => l.at ?? Date.now()))
    const aiAt = Math.max(...queue.filter((l) => (l.called || follows(l) || listed(l)) && slowAi(l)).map((l) => l.at ?? Date.now()))
    const digestMs = digesting() ? batch.digestMs : 0
    const early = Math.min(...queue.map(l=>l.earlyAt ?? Infinity))
    const wait = queue.some(ownerCalled) ? 0 : Number.isFinite(calledAt) ? Math.max(0, calledAt + calledWait(batch, quick()) - Date.now())
      : Number.isFinite(aiAt) ? Math.max(0, Math.min(aiAt + batch.aiQuietMs, firstAt + (batch.aiMaxMs ?? batch.maxMs)) - Date.now())
        : digestMs ? Math.max(0, firstAt + digestMs - Date.now()) : all ? Math.min(batch.allQuietMs, Math.max(0,early-Date.now())) : batch.quietMs
    waiting = setTimeout(() => {
      firstAt = 0
      collecting()
      flush().catch((err) => log('群組出錯：', String(err?.message ?? err).slice(0, 160)))
    }, digestMs ? wait : Math.min(wait, Math.max(0, firstAt + (all ? batch.allMaxMs : batch.maxMs) - Date.now())))
    waiting.unref?.()
    if (!s.running) collecting(nextBatch().firstAt)
  }

  
  
  
  
  const lastMine = new Map()
  let splitTold = '' 
  const quoteFrom = new Map() 
  const stickerTold = new Map() 
  const pokeTold = new Map() 
  let cut = Infinity 
  let shownFacts = { sid: '', text: '' } 
  let stage = '' 
  let digestRestUntil = 0 
  let turnSid = '', turnKey = '', steerTimer = null 
  const pendingSteer = new Set() 
  let stageWarnAt = 0
  
  
  
  
  const steerFrom = new Map()
  let lastPost = null 
  let privShown = 0 
  const withShown = new Map() 
  const selfAt = new Map() 
  const CORRECT_MS = 10 * 60_000
  
  function registerPlace({ place, room }) {
    if (!place || !room) return false
    if (s.places[place] === room && Object.keys(s.places).findLast(p => s.places[p] === room) === place) return false
    delete s.places[place]
    s.places[place] = room
    return true
  }
  
  
  
  
  
  function handTypedQuote(room, id) {
    if (!logFile || typeof id !== 'string' || !/^qq:\d+$/.test(room) || !id.startsWith(room + ':') || id.length > 120) return false
    const nos = Object.keys(s.ids).filter(no => s.ids[no] === id && s.where[no]?.room === room)
    if (nos.length !== 1) return false
    const rows = readGroupLog(logFile).filter(r => r.room === room && String(r.no) === nos[0])
    return rows.length === 1 && rows[0].viaSelf === true && !rows[0].mine
  }
  
  function hear({ speaker, text: heardText, authored, unconfirmed, publicEntries, mentionedOther, wanDirected, wanSingle, messageId, called, owner, to, room, place, uid, bot, sourceText, quotedSelf, quotedRoom, quotedAccount, quotedId, hasFiles, viaSelf, files = [], quotedFiles = [], quotedPhotoMissing, photoMissing, recentPhoto } = {}) {
    
    let text = plainLines(heardText) 
    let fromQuote = []
    if (logFile && QUOTED_FILE.test(String(text ?? ''))) {
      try {
        const here = readGroupLog(logFile).filter((r) => (r.room ?? '') === String(room ?? ''))
        
        
        const id = typeof quotedId === 'string' ? clip(quotedId, 120) : '', knows = (r) => Boolean(id && r.no && s.ids[r.no])
        const sure = id ? here.findLast((r) => r.no && s.ids[r.no] === id) : null
        
        const selfQuote = text.startsWith('（回覆 你那則') || text.startsWith('（回覆 ' + UNCONFIRMED_QQ + '那則')
        const candidates = quotedFiles.length || (id && selfQuote) ? [] : here.slice(-300).filter(r => !knows(r))
        const originals = quotedPics(text,candidates,sure).filter(p => (!photoMissing || fs.existsSync(p)) &&
          (!quotedFiles.length || (sure?.files?.includes(p) && fs.existsSync(p))))
        if (originals.length || quotedFiles.length) quotedPhotoMissing = false
        if (!originals.length && id && (!quotedRoom || quotedRoom===room)) fromQuote = quotedFiles
        const pics = originals.filter(p=>!text.includes(p))
        if (pics.length) text = `${text}\n\n（他回覆的那則的圖：\n${pics.join('\n')}）`
      } catch { /* 公開版省略內部註記 */ }
    }
    if (quotedPhotoMissing) text += '\n\n（引用的圖片沒收到）'
    
    
    if (text.startsWith('（回覆 ' + HAND_TYPED_QQ + '那則')) {
      text = '（回覆 群友' + text.slice(text.indexOf('那則'))
    }
    const typed = quotedId && (!quotedRoom || quotedRoom === room) && (text.startsWith('（回覆 你那則') || text.startsWith('（回覆 ' + UNCONFIRMED_QQ + '那則')) && handTypedQuote(room, quotedId)
    if (typed) {
      text = '（回覆 ' + HAND_TYPED_QQ + text.slice(text.indexOf('那則'))
      quotedAccount = true
      quotedSelf = false
    }
    const target = checkedTargets(to, { room, quotedRoom, quotedSelf, typed })
    
    if (logFile && (!target || target.re === 'self') && quotedAccount !== true && /^（回覆\s*你那則「[\s\S]*?」）/.test(String(text ?? ''))) {
      try {
        const pics = threadPics(text, readGroupLog(logFile).filter((r) => room && r.room ? r.room === room : place ? r.place === place : !r.room).slice(-300), now().getTime()).filter((p) => !String(text).includes(p))
        if (pics.length) text = `${text}\n\n（你們這一串在講的圖：\n${pics.join('\n')}）`
      } catch { /* 公開版省略內部註記 */ }
    }
    const line = { at: Date.now(), speaker: clip(heardName(speaker), 40) || '有人', text: clip(text, LINE_MAX), called: called === true, messageId: clip(messageId, 120), room: isRoom(room) ? String(room) : '', place: clip(place, 80), ...(owner === true ? { owner: true } : {}), ...(uidOf(uid) ? { uid: uidOf(uid) } : {}) }
    if (!line.text) return { ok: false }
    
    const ranges = line.text.startsWith(heardText) ? authoredRanges(heardText,authored) : []
    const whole = ranges.length===1 && ranges[0][0]===0 && ranges[0][1]===line.text.length
    const origin = authored===undefined || whole ? {} : {authored:ranges}
    if (line.room.startsWith('dc:') && line.called && wanSingle === true && !wanDirected) {
      line.wanSingle = true
      if (line.owner && authored!==undefined) line.wanRanges = ranges
    } else if (!target && (mentionedOther === true || wanDirected === true)) line.wanDirected = true
    if (target) {
      line.to = target
      
      if (typeof sourceText === 'string' && line.called && (target.re || target.at)) {
        const { named, recent } = namedRequest(sourceText)
        line.recentSpeech = recent
        if (named !== callsByName(line)) target.named = named
        line.named = named
      }
      if (target.re !== 'self') quotedSelf = false
    }
    if (unconfirmed === true) line.unconfirmed = true
    if (quotedAccount === true) line.quotedAccount = true
    if (quotedSelf === true) { line.quotedSelf = true; line.quotedRoom = quotedRoom }
    const received = files
    if (hasFiles || received.length || fromQuote.length || photoMissing || quotedPhotoMissing) line.hasFiles = true
    if (photoMissing) missingPhotos.add(line)
    if (viaSelf === true) line.viaSelf = true
    
    if (calledHere(line)) onCalled?.(line)
    const renamed = registerPlace(line)
    if (quiet(line.room)) {
      if (renamed) save()
      record({ speaker: line.speaker, text: line.text, ...origin, ...(target && { to:target }), ...(bot === true ? { bot: true } : {}), ...(received.length ? { files:received } : {}), ...(line.called ? { called: true } : {}), ...(line.quotedAccount ? { quotedAccount: true } : {}), room: line.room, ...(line.place ? { place: line.place } : {}), ...(line.uid ? { uid: line.uid } : {}), ...(line.viaSelf ? { viaSelf: true } : {}) })
      return { ok: true, quiet: true }
    }
    lastRoom = line.room
    const key = line.place || line.room || 'discord'
    if (renamed || s.lastRoom !== line.room || s.lastPlace !== line.place) { s.lastRoom = line.room; s.lastPlace = line.place; save() } 
    lastWhere = { place: line.place, key, speaker: line.speaker, uid: line.uid, room: line.room }
    if (line.messageId) { whereOf.set(line.messageId, lastWhere); if (whereOf.size > WHERE_MAX) whereOf.delete(whereOf.keys().next().value) }
    if (line.messageId) line.no = number(line.messageId, line.room, line.place)
    try { quotes?.receive(line,publicEntries,sourceText) } catch { /* 公開版省略內部註記 */ }
    if (fresh && line.no && /^qq:\d+$/.test(line.room) && files.length) newFiles.set(line, files)
    if (line.no && /^qq:\d+$/.test(line.room) && fromQuote.length) quotedPhotos.set(line,fromQuote)
    if (line.called && !line.quotedAccount && !otherAddress(line) && recentPhoto && /^qq:\d+$/.test(line.room)) photoQuestions.set(line,recentPhoto)
    songs.hear({ ...line, bot, sourceText, quotedSelf, mentionedOther, cuts:to?.cuts })
    const eventKey=sourceKey(line.room,line.messageId)
    const logged = record({ speaker: line.speaker, text: line.text, ...(eventKey && {eventKey}), ...(line.unconfirmed && {unconfirmed:true}), ...(line.hasFiles && {hasFiles:true}), ...origin, ...(target && { to:target }), ...(bot === true ? { bot: true } : {}), ...(received.length ? { files:received } : {}), ...(line.called ? { called: true } : {}), ...(line.quotedAccount ? { quotedAccount: true } : {}), ...(line.room ? { room: line.room } : {}), ...(line.place ? { place: line.place } : {}), ...(line.uid ? { uid: line.uid } : {}), ...(line.owner || line.speaker === '星夢' ? { owner: line.owner === true } : {}), ...(line.viaSelf ? { viaSelf: true } : {}), ...(line.no ? { no: line.no } : {}) }) 
    if (line.viaSelf) viaSelfRooms?.add(line.room)
    const t = now().getTime()
    const previous = lastMine.get(key)
    const mine = previous?.room === line.room ? previous : null 
    
    
    const ref = QUOTE_HEAD.exec(line.text)
    const source = target ? target.re : ref?.[1] === '你' ? 'self' : ref ? 'other' : ''
    
    const comment = line.speaker === '星夢' && calledHere(line) && !line.quotedAccount && !otherAddress(line)
      && !line.text.startsWith('（回覆 ' + UNCONFIRMED_QQ + '那則') && !['typed','unknown','unconfirmed'].includes(source)
      && (!target || line.owner || line.viaSelf) && canLearn(line.room)
    
    const subject = source === 'self' ? (ref?.[1] === '你' ? ref[2] ?? '' : '') : source ? '' : mine?.text
    const said = target && ref && source !== 'self' ? line.text.slice(ref[0].length) : line.text
    if (correct && comment && mine && t - mine.at < CORRECT_MS) {
      const place = line.room || ''
      Promise.resolve().then(() => withLessonContext({ place }, () => correct(said, subject, place))).catch(() => {})
    }
    
    
    if (comment && (!source || (source === 'self' && subject)) && logFile && praiseFile && isOn('mech:praise')) {
      try {
        const word = praiseWord(line.text)
        if (word) {
          const here = readGroupLog(logFile).filter(r => target ? r.room === line.room : line.place ? r.place === line.place : (r.room ?? '') === String(line.room ?? ''))
          
          const rows = target && source === 'self' ? here : here.slice(-600)
          
          const remember = got => { if (got) notePraise({ said: word, ...got, where: line.place, file: praiseFile, now: t }) }
          if (target) {
            const body = source === 'self' ? subject : mine && t - mine.at < CORRECT_MS ? mine.text : ''
            remember(herBurst(rows, body, source === 'self'))
          } else {
            const got = herBurst(rows, repliedBody(line.text) || (mine && t - mine.at < CORRECT_MS ? mine.text : ''))
            remember(got)
          }
        }
      } catch { /* 公開版省略內部註記 */ }
    }
    
    if (!line.speaker.startsWith('（')) { 
      
      
      
      if (line.room && line.place) for (const [k, h] of Object.entries(s.heard)) if (k !== key && h?.room === line.room && h.place && h.place !== line.place) { delete s.heard[k]; lastMine.delete(k) }
      s.heard[key] = { at: t, mineAt: s.heard[key]?.mineAt ?? 0, room: line.room, place: line.place, speaker: line.speaker, text: clip(line.text, 60) }
      if (s.idle[key]?.spokeAt || s.idle[key]?.streak) Object.assign(s.idle[key], { spokeAt: 0, streak: 0 })
      if (s.wake?.idleMinutes > 0) save()
    }
    const chat = chats.get(key)
    const who = `${key}\n${line.speaker}`
    
    
    
    
    const heardHere = speakers.get(key) ?? new Map()
    const elsewhere = target && otherAddress(line)
    if (elsewhere || (!line.called && callsOther(line.text, [...heardHere.keys()].filter((n) => n !== line.speaker)))) callers.delete(who)
    if (!line.speaker.startsWith('（')) { heardHere.delete(line.speaker); heardHere.set(line.speaker, t); if (heardHere.size > SPEAKERS_MAX) heardHere.delete(heardHere.keys().next().value); speakers.set(key, heardHere) }
    line.recentCaller = !line.called && t < (callers.get(who) ?? 0)
    
    if (line.called) {
      if (s.calls?.day !== dayKey(now())) s.calls = { day: dayKey(now()), who: {} }
      const c = s.calls.who[who] ?? { n: 0, last: 0 }
      s.calls.who[who] = { n: c.n + 1, last: t }
    }
    if (line.called && !elsewhere) { callers.delete(who); callers.set(who, t + CHAT_MS); if (callers.size > WHERE_MAX) callers.delete(callers.keys().next().value); save() }
    
    
    
    
    if (!line.speaker.startsWith('（')) pongStep(key, isAi(line.speaker) ? 'ai' : 'human', line.speaker)
    
    
    line.follow = s.wake?.mode !== 'some' && ((chat && t < chat.until && chat.people.has(line.speaker) && !(s.wake?.until > t && !(s.wake?.diveFrom > t))) || t < (callers.get(who) ?? 0))
    
    
    line.listed = !(s.wake?.until > t && !(s.wake?.diveFrom > t)) && (s.wake?.people ?? []).some((p) => line.speaker.toLowerCase().includes(p))
    
    line.worth = fresh && s.wake?.mode === 'some'
      ? line.called || line.listed || s.wake.diveFrom > t
      : line.follow || worthWaking(line, s.wake, readInterests(interestsFile), t)
    
    
    
    
    
    
    
    
    
    if ((line.owner === true || line.viaSelf === true) && !(fresh && s.wake?.mode === 'some')) {
      line.follow = false
      line.worth = line.called || line.listed || s.wake?.diveFrom > t || mentionsHer(line) || (!(s.wake?.until > t) && hitsWords(line.text, s.wake, readInterests(interestsFile)))
    }
    line.key = key
    
    const resting = rest()
    if (resting?.forced && missDuringRest(resting, line)) { save(); return { ok: true } }
    
    s.diceHits = s.diceHits.filter((x) => t - x < GROUP_DICE.gapMs) 
    if (!line.worth && !(s.wake?.until > t) && s.diceHits.length < (s.wake?.perHour ?? GROUP_DICE.perHour) && rand() < (s.wake?.chance ?? GROUP_DICE.chance)) {
      line.worth = line.dice = true
      s.diceAt = t; s.diceHits.push(t); save()
    }
    
    if (logged && line.worth && !line.called && line.no && line.uid && !bot && !resting &&
        s.wake?.mode === 'all' && !(s.wake.until > t) && topicEnabled(line.room)) {
      const kind = allSignal(logged, line.room, t, restartHere(line.place))
      const delay = kind === '接話' ? batch.allFollowMs : kind === '提問' ? batch.allQuestionMs : 0
      if (delay > 0) {
        for (const [room,at] of earlyTurns) if (at+batch.allQuietMs <= line.at) earlyTurns.delete(room)
        line.topic = kind
        line.earlyAt = Math.max(line.at+delay, (earlyTurns.get(line.room) ?? 0)+batch.allQuietMs)
      }
    }
    queue.push(line)
    trimQueue()
    
    if (fresh && s.running && stage === '等她這一輪講完' && key === turnKey && line.room === turnTo?.room) { clearTimeout(steerTimer); steerTimer = setTimeout(() => steerIn().catch(() => {}), steerMs); steerTimer.unref?.() }
    schedule()
    return { ok: true }
  }

  
  
  async function steerIn() {
    if (!fresh || !s.running || stage !== '等她這一輪講完' || !turnSid) return
    
    
    const resting = rest()
    const more = queue.filter((l) => l.key === turnKey && l.room === turnTo?.room && !l.idle && !resting)
    if (!more.length) return
    
    const check = quotes?.fact(more,turnTo?.room,now().getTime())
    const text = groupText(more, now(), ['你還在看上一批的時候，群裡接著說了這些。', viaSelfLine(more.filter((l) => l.viaSelf && l.no).map((l) => l.no))].filter(Boolean), aka)
    rememberOwner(more)
    pendingSteer.add(text)
    steerFrom.set(text, {at: Math.min(...more.map(l => l.at ?? Date.now())), ids: more.map(l => l.no).filter(Boolean)}) 
    try { await sc.prompt({ sessionId: turnSid, mode: 'steer', content: [{ type: 'text', text }] }) } catch { pendingSteer.delete(text); steerFrom.delete(text); return }
    if (check) quoteCheck = check
    for (const l of more) {
      const index = queue.indexOf(l)
      if (index >= 0) queue.splice(index, 1)
    }
    if (!queue.some(l => l.worth)) { clearTimeout(waiting); firstAt = 0 }
    if (turnTo && more.some(ownerAsks)) turnTo = { ...turnTo, owner: true } 
    shown += `\n\n${text}` 
    if (feel) { for (const l of more) { if ((l.called || l.follow) && !String(l.speaker).startsWith('（')) { if (l.no) feelIds.add(String(l.no)); try { feel(l.text) } catch { /* 公開版省略內部註記 */ } } } }
    judgeBatch(more)
  }

  
  
  function judgeBatch(ls) {
    if (!patience) return
    const said = ls.filter((l) => !l.idle && (l.called || l.follow) && !String(l.speaker).startsWith('（') && !String(l.speaker).startsWith('你（'))
    if (!said.length) return
    const before = Math.min(...said.map((l) => l.at ?? Date.now())), place = said[0].place ?? '', here = inPlace(place, s.places)
    const recent = (logFile ? readGroupLog(logFile) : []).filter((r) => here(r) && Date.parse(r.at) < before).slice(-20).map((r) => `${r.mine ? '汀晚' : heardName(r.speaker)}：${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 150)}`).join('\n')
    try { patience(said.map((l) => `${l.speaker}：${l.text}`).join('\n'), recent) } catch { /* 公開版省略內部註記 */ }
  }

  
  function setWake({ mode, people, words, dive_minutes: dive, chance, questions, per_hour: perHour, idle_minutes: idleMin, idle_per_day: idlePerDay } = {}, persist = true) {
    const L = GROUP_WAKE_LIMIT
    const list = (v, max) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,，、\n]/)).map((x) => clip(x, L.chars).toLowerCase()).filter(Boolean))].slice(0, max)
    const next = { ...(s.wake ?? {}) }
    if (mode !== undefined) {
      if (!['all', 'some'].includes(mode)) return { ok: false, note: 'mode 只有 all（每批都叫）和 some（只在特定情況叫）。' }
      next.mode = mode
    }
    if (perHour !== undefined) {
      const n = Number(perHour)
      if (!Number.isInteger(n) || n < 1 || n > GROUP_DICE.perHourMax) return { ok: false, note: `per_hour 是 1～${GROUP_DICE.perHourMax} 的整數。` }
      next.perHour = n
    }
    if (questions !== undefined) next.questions = questions === true || questions === 'true'
    if (people !== undefined) next.people = list(people, L.people)
    if (words !== undefined) next.words = list(words, L.words)
    if (dive !== undefined) {
      const m = Number(dive)
      if (!Number.isFinite(m) || m < 0 || m > L.diveMaxMin) return { ok: false, note: `dive_minutes 是 0～${L.diveMaxMin} 分鐘。` }
      const t = now().getTime()
      next.diveFrom = m ? t + GROUP_DICE.watchMs : 0 
      next.until = m ? next.diveFrom + m * 60_000 : 0
    }
    if (chance !== undefined) {
      const c = Number(chance)
      if (!Number.isFinite(c) || c < 0 || c > GROUP_DICE.maxChance * 100) return { ok: false, note: `chance 是 0～${GROUP_DICE.maxChance * 100}（百分比）。` }
      next.chance = c / 100
    }
    if (idleMin !== undefined) {
      const m = Number(idleMin)
      if (!Number.isInteger(m) || (m !== 0 && (m < GROUP_IDLE.minMinutes || m > GROUP_IDLE.maxMinutes))) return { ok: false, note: `idle_minutes 是 0（不叫）或 ${GROUP_IDLE.minMinutes}～${GROUP_IDLE.maxMinutes} 的整數。` }
      next.idleMinutes = m
    }
    if (idlePerDay !== undefined) {
      const n = Number(idlePerDay)
      if (!Number.isInteger(n) || n < 1 || n > GROUP_IDLE.perDayMax) return { ok: false, note: `idle_per_day 是 1～${GROUP_IDLE.perDayMax} 的整數。` }
      next.idlePerDay = n
    }
    s.wake = next
    if (persist) save()
    return { ok: true, note: dive > 0 ? '改好了。潛水前先看 5 分鐘：這段群裡誰說話都會給你看，你開口了潛水就取消，想潛再設一次。' : '改好了。' }
  }
  
  function ownerSetWake(input) {
    const note = wakeProblem(input)
    if (note) return { ok: false, note }
    const previous = s.wake, pending = s.wakeChange
    const { people, chance, per_hour } = input
    const result = setWake({ people, chance, per_hour }, false)
    if (!result.ok) return result
    
    if (JSON.stringify(wakeSettings(previous)) !== JSON.stringify(wakeSettings(s.wake))) {
      s.wakeChange = `星夢在工作台把群組叫醒設定從${wakeLabel(previous)}改成${wakeLabel(s.wake)}（group_wake 看得到、也改得到）。`
    }
    try { saveNow() } catch (err) {
      s.wake = previous
      s.wakeChange = pending
      return { ok: false, note: `群組狀態檔寫入失敗（${err.code ?? '無法寫入'}），已保留原設定。` }
    }
    return { ok: true, note: '已儲存。新訊息會用新的叫醒設定。' }
  }

  const showWake = () => wakeSummary(s.wake, readInterests(interestsFile), now().getTime())

  
  
  function ownerSetMode(mode) {
    const from = s.wake?.mode ?? '沒設'
    if (from === mode) return { ok: true, note: `本來就是 ${mode}，沒有改。` }
    const r = setWake({ mode })
    if (!r.ok) return r
    s.wakeBy = { at: now().getTime(), from, to: mode }
    save()
    return { ok: true, note: `改成 ${mode} 了，她下一批群組訊息會看到是你在工作台改的。` }
  }

  
  
  function ownerResetTurns() {
    const from = s.day === dayKey(now()) ? s.turns : 0
    s.turns = 0
    if (skipped) resetAt = now().getTime()
    save()
    return { ok: true, note: from ? `群組今天的輪數從 ${from} 歸零了，從 0 重算。` : '群組今天還沒給她看過，本來就是 0。' }
  }

  
  const startedAt = now().getTime()
  function idleTick() {
    const all = s.wake?.mode === 'all' 
    const want = all ? GROUP_IDLE.allMinutes : s.wake?.idleMinutes
    if (!(want > 0)) return ''
    const d = now(), t = d.getTime()
    const [qFrom, qTo] = GROUP_IDLE.quietHours
    if (d.getHours() >= qFrom && d.getHours() < qTo) return ''
    if (t - startedAt < GROUP_IDLE.graceMs || s.wake?.until > t || s.running || rest() || queue.some((l) => l.worth)) return '' 
    const day = dayKey(d)
    for (const [key, h] of Object.entries(s.heard)) {
      if (quiet(h.room)) continue 
      const st = s.idle[key] =s.idle[key]?.day === day ? s.idle[key] : { day, count: 0, lastAt: s.idle[key]?.lastAt ?? 0, wokeAt: 0, spokeAt: 0, streak: 0 }
      
      if (st.spokeAt && t - st.spokeAt >= GROUP_IDLE.ackMs) { if (h.at < st.spokeAt) st.streak += 1; st.spokeAt = 0; save() }
      const quietMs = t - Math.max(h.at, h.mineAt ?? 0)
      if (all && t - h.at > GROUP_IDLE.allWithinMs) continue 
      if (quietMs < want * 60_000 || (!all && st.count >= (s.wake.idlePerDay ?? GROUP_IDLE.perDay)) || t - st.lastAt < (all ? GROUP_IDLE.allGapMs : GROUP_IDLE.gapMs) || st.streak >= GROUP_IDLE.streakMax) continue
      Object.assign(st, { count: st.count + 1, lastAt: t, wokeAt: t, spokeAt: 0 })
      lastRoom = h.room 
      turnTo = null
      lastWhere = { place: h.place, key, room: h.room }
      const mine = h.mineAt ? `你上次在這裡說話是 ${clockStamp(new Date(h.mineAt))}。` : ''
      queue.push({ idle: true, worth: true, follow: true, key, room: h.room, place: h.place, speaker: '', text: `這個群安靜了 ${Math.round(quietMs / 60_000)} 分鐘。最後一則是 ${h.speaker} 說的：「${String(h.text ?? '').replace(/\s+/g, ' ')}」。${mine}`, at: t }) 
      save()
      schedule()
      return key
    }
    return ''
  }
  
  
  const hookSeen = new Map() 
  const hookGiven = new Map() 
  let hookDay = '', hookCount = 0, hookBusy = false
  async function hookTick() {
    if (!hook || hookBusy) return ''
    const d = now(), t = d.getTime()
    const [qFrom, qTo] = GROUP_IDLE.quietHours
    if (d.getHours() >= qFrom && d.getHours() < qTo) return ''
    if (s.wake?.until > t || s.running || rest() || queue.length) return ''
    if (hookDay !== dayKey(d)) { hookDay = dayKey(d); hookCount = 0 }
    for (const [key, mine] of lastMine) {
      if (mine.stickerOnly || quiet(mine.room)) continue 
      if (hookCount >= GROUP_HOOK.dailyMax) return ''
      if (hookSeen.get(key) === mine.at || t - mine.at < GROUP_HOOK.afterMs || t - mine.at > GROUP_HOOK.maxMs) continue
      if ((s.heard[key]?.at ?? 0) > mine.at) continue 
      
      if ((hookGiven.get(key) ?? 0) > (s.heard[key]?.at ?? 0)) continue
      hookSeen.set(key, mine.at); hookCount += 1; hookBusy = true
      try {
        const rows = logFile ? readGroupLog(logFile).filter((r) => (r.place || r.room || 'discord') === key && !String(r.speaker).startsWith('（')).slice(-GROUP_HOOK.lines) : []
        const j = rows.length ? await hook(rows, t - mine.at) : null
        if (j && !j.open) log(`潛意識看了她在群裡說的「${clip(mine.text, 30)}」：${j ? '沒有話口' : '判斷不了'}，不叫她`) 
        if (!j?.open || (s.heard[key]?.at ?? 0) > mine.at || lastMine.get(key)?.at !== mine.at || s.running) continue 
        log('潛意識：她在群裡自己的話口，給她看一眼')
        lastRoom = mine.room ?? ''
        turnTo = null
        lastWhere = { place: mine.place, key, room: mine.room ?? '' }
        hookGiven.set(key, t)
        const turn = hookTurn(rows) 
        queue.push({ idle: true, worth: true, follow: true, key, room: mine.room ?? '', place: mine.place, speaker: '', text: `（潛意識：你 ${Math.max(1, Math.round((t - mine.at) / 60_000))} 分鐘前在這裡${turn ? hookBefore(rows) : ''}說「${turn || clip(mine.text, 60)}」之後沒人說話。${j.facts}）`, at: t })
        schedule()
        return key
      } catch (err) { log('潛意識看群組話口沒看成：', String(err?.message ?? err).slice(0, 120)) } finally { hookBusy = false }
    }
    return ''
  }
  
  
  
  const assocAt = new Map() 
  let assocBusy = false
  async function assocTick() {
    if (!recollect || assocBusy) return ''
    const d = now(), t = d.getTime()
    const [qFrom, qTo] = GROUP_IDLE.quietHours
    if (d.getHours() >= qFrom && d.getHours() < qTo) return ''
    if (s.wake?.until > t || s.running || rest() || queue.length) return ''
    if (s.assoc?.day !== dayKey(d)) s.assoc = { day: dayKey(d), n: 0 }
    for (const [key, h] of Object.entries(s.heard)) {
      if (quiet(h.room)) continue 
      if (s.assoc.n >= GROUP_ASSOC.dailyMax) return ''
      if (t - (h.at ?? 0) > GROUP_ASSOC.activeMs || t - (assocAt.get(key) ?? 0) < GROUP_ASSOC.gapMs) continue 
      if (t - Math.max(h.mineAt ?? 0, selfAt.get(key) ?? 0) < GROUP_ASSOC.quietMs) continue 
      assocAt.set(key, t); assocBusy = true
      try {
        const rows = logFile ? readGroupLog(logFile).filter((r) => (r.place || r.room || 'discord') === key && !String(r.speaker).startsWith('（')).slice(-GROUP_ASSOC.lines) : []
        const fact = rows.length ? await recollect(rows) : ''
        
        
        if (!fact || s.running || queue.length || now().getTime() - Math.max(s.heard[key]?.mineAt ?? 0, selfAt.get(key) ?? 0) < GROUP_ASSOC.quietMs) continue
        s.assoc.n += 1; save()
        log('潛意識：她突然想起以前的事，給她看一眼')
        lastRoom = h.room ?? ''
        turnTo = null
        lastWhere = { place: h.place, key, room: h.room ?? '' }
        queue.push({ idle: true, worth: true, follow: true, key, room: h.room ?? '', place: h.place, speaker: '', text: `（潛意識：${fact}）`, at: t })
        schedule()
        return key
      } catch (err) { log('潛意識聯想沒看成：', String(err?.message ?? err).slice(0, 120)) } finally { assocBusy = false }
    }
    return ''
  }
  const idleTimer = setInterval(() => { idleTick(); hookTick().catch(() => {}); assocTick().catch(() => {}) }, GROUP_IDLE.tickMs)
  idleTimer.unref?.()

  
  
  const histFrom = new Map()
  const history = (budget) => {
    const place = turnTo?.place ?? lastWhere?.place ?? '', rows = readGroupLog(logFile), acts = readGroupLog(actsFile)
    const state = { from: histFrom.get(place) ?? 0 }
    const h = stickyHistory((o) => groupHistory(rows, acts, place, { before: cut, selfFrom: restartOf(place, restartFile), aka, ...o }), state, budget)
    histFrom.set(place, state.from)
    return h
  }
  
  function tell(text, to = null) { 
    const w = to ?? turnTo ?? lastWhere
    if (quiet(w.room)) { log(`${w.place || w.room} 星夢關了她的發言，這則不叫她：${String(text).slice(0, 60)}`); return }
    queue.push({ idle: true, worth: true, follow: true, key: w.place || w.room || lastWhere.key, room: w.room ?? '', place: w.place ?? '', speaker: '', text: String(text), at: Date.now() })
    trimQueue()
    schedule()
  }

  
  
  
  
  
  
  const chatLines = (n = 20, { beforeBatch = false, ids = false, noPaths = beforeBatch && ids } = {}) => [recentText(n, beforeBatch ? cut : Infinity, ids, noPaths), ...sendingLines().map((t) => `你：${clipReplyLine(t)}`)].filter(Boolean).join('\n')
  const takeRecall = async (waitMs = 3000) => { const p = recalled; recalled = null; return p ? Promise.race([p, new Promise((r) => { setTimeout(() => r(''), waitMs).unref?.() })]) : '' }
  
  function replyLinks(room, lines) {
    if (!logFile || !room || room !== turnTo?.room) return []
    const batch = lines.filter(l => verified.has(l.id))
    const topics = s.wake?.mode === 'all' && topicEnabled(room)
    const digest = digestedIds.size && s.wake?.mode !== 'all' && lines.some(l => l.speaker === '（整理）') && topicEnabled(room)
    if (!batch.length && !topics && !digest) return []
    const from = restartHere(turnTo.place), at = now().getTime()
    const seen = readGroupLog(logFile).filter(r => r.room === room && Date.parse(r.at) >= from &&
      (r.mine || Date.parse(r.at)<cut || deliveredIds.has(r.no)))
    const links = findLinks(seen, room, batch, at)
    if (topics) links.push(...topicFacts(seen,room,lines,at))
    if (digest) {
      const fact = digestQuoteFact(seen,room,digestedIds,at)
      if (fact) links.push({fact})
    }
    return links
  }
  
  function groupAudience(room, checkName = true) {
    if (!room || room !== turnTo?.room) return
    let namesake = false, singleNamesake = false
    const cards = new Map()
    if (checkName) for (const r of readGroupLog(logFile)) {
      const at = Date.parse(r.at), uid = uidOf(r.uid)
      if (r.room !== room || r.mine || r.voice || r.bot || r.viaSelf || r.shared || r.unconfirmed || r.estimated ||
          !Number.isFinite(at) || !(at < cut || deliveredIds.has(r.no)) || !uid || uid.split(':')[0] !== room.split(':')[0]) continue
      if (!cards.has(uid) || cards.get(uid).at <= at) cards.set(uid,{at,name:r.speaker?.trim()})
    }
    for (const {name} of cards.values()) {
      if (/^(?:晚晚|汀晚)(?:$|[（(【])/u.test(name)) { namesake = true; break }
      if (/^晚(?:$|[（(【])/u.test(name)) singleNamesake = true
    }
    const visible = new Map([...targets].filter(([id, value]) => value && deliveredIds.has(Number(id))))
    return { all: s.wake?.mode === 'all', namesake, ...(singleNamesake && !namesake && { singleNamesake }), ...(visible.size && { targets:visible, mention:isOn('mech:qqmention') }) }
  }
  const shownEchoes = new Map()
  
  function echoes(room, lines) {
    if (!logFile || !room || room !== turnTo?.room) return ''
    const from = restartHere(turnTo.place)
    const batch = new Set(lines.map(l => l.id).filter(Boolean))
    const rows = readGroupLog(logFile).filter(r => r.room === room &&
      (r.mine ? Date.parse(r.at) >= from : Date.parse(r.at) < cut || deliveredIds.has(r.no) || batch.has(String(r.no))))
    const previous = shownEchoes.get(room), current = new Map()
    const asked = lines.some(l => /複讀|复读|跟讀|跟读|[+＋]1(?!\d)/u.test(plainSaid(l.text)))
    const fact = echoFact(rows, room, now().getTime(), (words, at, count) => {
      const last = previous?.get(words)
      current.set(words, {at, count})
      return !last || last.at !== at || count > last.count || asked ||
        lines.some(l => l.text?.startsWith('（回覆 ') && l.text.includes('那則「' + words + '」'))
    })
    if (current.size) shownEchoes.set(room, current)
    else shownEchoes.delete(room)
    return fact
  }
  
  function ownerLine(room, id, details = false) {
    const entry = room && room === turnTo?.room ? ownerLines.get(id) : undefined
    if (details === 'timed') return entry
    return details && entry ? { text: entry.text, quotedSelf: entry.quotedSelf } : entry?.text
  }
  
  if (fresh && !saved.someUpdated && s.wake?.people?.includes('星夢')) {
    s.wake = { ...s.wake, people: s.wake.people.filter(p => p !== '星夢') }
    s.wakeChange = '星夢把自己從群組白名單移除了。文字群 some 的一般閒聊和關鍵字共用抽選機率，點名和白名單直接叫你。'
    save()
  }
  
  function songHistory(room, recall = true) {
    if (!songTurnOpen || !/^qq:\d+$/.test(room) || room!==turnTo?.room) return null
    const outbox = () => readGroupLog(outboxFile).filter(r=>r.room===room)
    if (!recall || !deliveredIds.size || !logFile) return {rows:[],current:new Set(),outbox}
    const from = Math.max(restartHere(turnTo.place), now().getTime()-6*3600000)
    const current = new Set([...deliveredIds].filter(id=>!digestedIds.has(id)))
    const rows = readGroupLog(logFile).filter(r=>r.room===room && Date.parse(r.at)>=from &&
      (Date.parse(r.at)<cut || current.has(r.no)))
    return {rows,current,outbox}
  }
  return { songs, songHistory, ownerLine, originLine, groupAudience, echoes, replyLinks, recentMine, retorts, ownerSetWake, wakeNotice: () => wakeNotice, viaSelfFact,
    
    roomFiles: (room) => isRoom(room) ? readGroupLog(logFile).filter(r => r.room === room && Array.isArray(r.files)).flatMap(r => r.files) : [],
    hear, send: sendOut, sayFromElsewhere, setWake, ownerSetMode, ownerResetTurns, showWake, idleTick, hookTick, assocTick, history, tell, chatLines, takeRecall, feelDue: ids => ids.some(id => feelIds.has(id)), ownerQuestions: () => questions, quoteCheck: () => quoteCheck, episodeBatch: () => turnTo && s.running ? episodeBatch.slice() : [], turnRoom: () => turnTo?.room ?? '', turnTo: () => (turnTo ? { ...turnTo } : null), postTo: (text, to, extra) => post(text, '', to, extra), noteMine: (text, to) => record({ speaker: '你', text: String(text ?? '').trim(), mine: true, ...(to?.room ? {room:to.room} : {}), ...(to?.place ? { place: to.place } : {}) }), state: s, dispose: () => { clearTimeout(waiting); clearInterval(idleTimer); queue.length = 0; collecting(); try { offTokens?.() } catch { /* 公開版省略內部註記 */ } } }
}





export function groupNewsLine(logFile, lastRead = 0) {
  const fresh = readGroupLog(logFile).filter((r) => !r.mine && Date.parse(r.at) > lastRead)
  if (!fresh.length) return ''
  const hm = (t) => clockStamp(new Date(t)).slice(11, 16)
  return `（群組：${lastRead ? `你上次用 group_log 看是 ${hm(lastRead)}，之後群裡多了` : '你還沒用 group_log 看過，群裡有'} ${fresh.length} 則，最新一則 ${hm(Date.parse(fresh.at(-1).at))}）`
}








export function groupHistory(rows, acts, place, { before = Infinity, budget = 8000, from = 0, selfFrom = 0, aka = null } = {}) {
  const chat = rows.filter((r) => (r.place ?? '') === place && (r.mine || Date.parse(r.at) < before) && !String(r.speaker).startsWith('（') && !(r.mine && Date.parse(r.at) < selfFrom))
  
  const marks = akaLabels(chat.map((r) => (from && Date.parse(r.at) < from ? { mine: true } : r)), aka)
  
  
  const chatFrom = chat.reduce((m, r) => Math.min(m, Date.parse(r.at)), Infinity)
  const got = (t) => { const s = String(t ?? ''); return s.length > ACT_GOT ? `${s.slice(0, ACT_GOT)}…` : s }
  const mention = isOn('mech:qqmention')
  const items = [
    ...chat.map((r, i) => ({ at: Date.parse(r.at), her: Boolean(r.mine && !r.elsewhere), text: r.mine ? (r.elsewhere ? `你（在私訊那段時說的）：${r.text}` : String(r.text)) : `${heardName(r.speaker)}${marks[i]}${addressNote(r, mention) || (r.called ? otherAddress(r) || '（叫你）' : '')}：${addressedText(r)}` })),
    ...acts.filter((a) => outsideWiki(a) && a.at >= chatFrom && !(a.at < selfFrom && SELF_SAY.includes(a.name))).map((a) => ({ at: a.at, her: false, text: `（你用了 ${a.name}${a.what ? `：${a.what}` : ''} → ${got(a.got)}）` })),
  ].filter((it) => !from || it.at >= from).sort((a, b) => a.at - b.at)
  const messages = [] 
  let used = 0, cut = false
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i]
    const line = it.her ? it.text : `[${clockStamp(new Date(it.at)).slice(11, 16)}] ${it.text}`
    if (messages.length && used + line.length > budget) { cut = true; break }
    used += line.length
    const role = it.her ? 'assistant' : 'user'
    if (messages[0]?.role === role) Object.assign(messages[0], { content: `${line}\n${messages[0].content}`, at: it.at })
    else messages.unshift({ role, content: line, at: it.at })
  }
  if (messages[0]?.role === 'assistant') messages.shift()
  if (messages.at(-1)?.role === 'user') messages.push({ role: 'assistant', content: '（不說話）' })
  if (selfFrom && messages.length && messages[0].at < selfFrom) messages[0].content = `（你在這個群 ${clockStamp(new Date(selfFrom)).slice(5, 16)} 之前說的話沒列在這裡，group_log 翻得到。）
${messages[0].content}`
  return { messages: messages.map(({ role, content }) => ({ role, content })), start: messages[0]?.at ?? 0, cut }
}







export function freshChat(logFile) {
  if (!logFile) return []
  let rows = []
  try { rows = readGroupLog(logFile) } catch { return [] }
  try { if (isOn('mech:memory')) keepChat(talkDbFile(logFile), rows) } catch { /* 公開版省略內部註記 */ }
  return rows
}




export function tagVoiced(rows = []) {
  const at = new Set(rows.filter((r) => r?.mine && r.voice).map((r) => Date.parse(r.at)))
  return (r) => (r?.mine && at.has(Number(r.at)) ? { ...r, text: `${VOICE_TAG}${r.text}` } : r)
}

export function groupLogTool(logFile, { rank = askReranker, room = () => '' } = {}) {
  return {
    name: 'group_log',
    
    
    description: `翻群組（Discord 和 QQ 群）說了什麼（含你自己說的），每行名字後面括號裡是哪個群。不給 who、date、keyword：列最近幾則，新的在最後，好幾個群的話混在一起，limit 是幾則（預設 30，最多 100）。給了 who、date、keyword 其中一個：從群組的原話存檔（最近 ${CHAT.keepDays} 天）找，新的在前，最多 ${CHAT.search} 則；keyword 沒有每個字都有的，就改給只對上一部分的（少見的字對上的、跟要找的像的在前）；keyword 只寫早上、下午、晚上、半夜（配 date）是看那天的那一段。在私訊那段想知道群裡發生什麼、要跟星夢講群裡的事、想找誰哪天說過什麼時用。`,
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100, description: '要看幾則。' }, group: { type: 'string', description: '只看哪個群：寫群名的一部分。不寫就全部的群。' }, who: { type: 'string', description: '誰說的：寫名字的一部分。' }, date: { type: 'string', description: '哪一天：2026-11-30 或 11-30。' }, keyword: { type: 'string', description: '要找的字，空白分開，每個都要有。' } } },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' }, text: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: [out.note, out.text].filter(Boolean).join('\n\n') }],
    },
    async execute(args = {}) {
      const want = String(args.group ?? '').replace(/^(QQ|DC)・/, '').trim()
      if (['who', 'date', 'keyword'].some((k) => String(args[k] ?? '').trim())) {
        const kw = String(args.keyword ?? '').trim(), day = String(args.date ?? '').trim()
        const timeOnly = Boolean(kw) && Boolean(day) && !cleanQuery(kw) && Boolean(windowOf(kw, day)?.hours) 
        const recent = freshChat(logFile), tagV = tagVoiced(recent)
        const found = logFile ? searchChat(talkDbFile(logFile), { who: args.who, date: args.date, keyword: timeOnly ? '' : args.keyword, place: want, limit: args.limit }) : null
        const ownerTime = day && (!kw || timeOnly) ? ownerDayFact(talkDbFile(logFile), { room: room(), who: args.who, date: day, logs: recent, place: want, keyword: kw }) : ''
        if (!found && ownerTime) return {ok:true,note:ownerTime+'原話存檔尚未建立或讀不到。',text:''}
        if (!found) return { ok: false, note: '群組的原話存檔還沒有或打不開；不給 who、date、keyword 可以看紀錄檔最近幾則。', text: '' }
        if (found.bad) return { ok: false, note: 'date 要寫 2026-11-30 或 11-30。', text: '' }
        const showRange = day && String(args.who ?? '').trim()
        
        const scopeNote = range => !showRange ? '' : ownerTime ? ownerTime + '下列為顯示名搜尋結果，可能包含其他人或其他群。' : '僅按顯示名搜尋，' + chatRangeText(range)
        if (kw && (timeOnly || !found.total)) {
          const f = await recallChat(talkDbFile(logFile), { who: args.who, date: day, query: kw, place: want, limit: args.limit ?? 30, rank })
          const lines = (f?.rows ?? []).map((r) => `${chatLine(tagV(r), 300)}${r.times > 1 ? `（同樣的話說過 ${r.times} 次，這是最新的一次）` : ''}`).join('\n')
          if (timeOnly && f?.rows?.length) return { ok: true, note: scopeNote(f.range) + `keyword 只有講時間的字，當成時段看（晚上、半夜算到隔天早上 7 點）：那段時間共 ${f.total} 則${f.total > f.rows.length ? `，這裡列最新的 ${f.rows.length} 則` : ''}，新的在前：`, text: lines }
          if (f?.ranked) return { ok: true, note: `原話存檔（最近 ${CHAT.keepDays} 天）裡沒有每個字都有的。照詞找：只對上一部分的有 ${f.matched} 則，這裡列${f.lexOnly ? '照字面最像的' : '跟要找的像的'} ${f.rows.length} 則（最像的在前）：`, text: lines }
        }
        if (!found.total || timeOnly) return { ok: true, note: ownerTime + `原話存檔（最近 ${CHAT.keepDays} 天）裡沒有找到。`, text: '' }
        return { ok: true, note: scopeNote(found) + `原話存檔（最近 ${CHAT.keepDays} 天）找到 ${found.total} 則${found.total > found.rows.length ? `，這裡列最新的 ${found.rows.length} 則` : ''}，新的在前：`, text: found.rows.map((r) => chatLine(tagV(r), 300)).join('\n') }
      }
      const all = readGroupLog(logFile)
      const places = [...new Set(all.map((r) => r.place).filter(Boolean))]
      if (want && !places.some((p) => p.includes(want))) return { ok: false, note: `沒有群名裡有「${want}」的群。有記錄的群：${places.join('、') || '（還沒有）'}。`, text: '' }
      const pool = want ? all.filter((r) => String(r.place ?? '').includes(want)) : all
      const rows = pool.slice(-Math.min(Math.max(1, Number(args.limit) || 30), 100))
      if (!rows.length) return { ok: true, note: '群組還沒有記錄。', text: '' }
      const seen = [...new Set(rows.map((r) => r.place).filter(Boolean))]
      
      
      const mention = isOn('mech:qqmention')
      const stamp = (r) => clockStamp(new Date(r.at)).slice(5, 16), first = stamp(rows[0]), last = stamp(rows.at(-1)), older = pool.length - rows.length
      return { ok: true, note: `群組最近 ${rows.length} 則（${first === last ? first : `${first}～${last}`}，舊的在前；${older ? `更早的還有 ${older} 則沒列在這裡，紀錄最早到 ${stamp(pool[0])}` : '紀錄裡更早的沒有了'}${seen.length ? `；這裡面有 ${seen.join('、')}` : ''}）：`, text: rows.map((r) => `[${stamp(r)}] ${r.speaker}${r.place ? `（${r.place}）` : ''}${addressNote(r, mention) || (r.called ? otherAddress(r) || '（叫你）' : '')}：${r.mine && r.voice ? VOICE_TAG : ''}${String(addressedText(r)).slice(0, 300)}`).join('\n') }
    },
  }
}





export function groupWakeTool(group) {
  const L = GROUP_WAKE_LIMIT
  return {
    name: 'group_wake',
    description: `群組的叫醒條件和回覆率：決定群組（Discord 和 QQ 群一起算）裡什麼時候叫醒你，也就是你多常回群裡的話會受這份設定影響。機率只管隨機叫醒，醒來後說不說話由你決定（星夢說的「回覆率」「回覆機率幾趴」就是下面的 chance）。Discord 語音頻道裡別人講的話也照這一套（星夢講的、叫到你名字的一定給你；沒碰到條件的先收著，下次叫你時連同整理一起給）。什麼都不給就是看目前的設定。mode=all 每批都叫你（有訊息就給你看，安靜一兩秒就把收齊的一起給；群裡安靜 10 分鐘給你看一眼，之後每 10 分鐘一次，聊完兩小時還沒人說話的群不叫）；文字群 mode=some 只在有人叫你（@ 你、回你的訊息、提到你名字、在 QQ 戳你）或 people 名單裡的人說話時直接叫你，其他訊息含提問、在意的事和 words 都照 chance 抽選。沒設 mode 時有人提問也叫你（questions，預設開，false 就關）。dive_minutes 是潛水幾分鐘（最多 ${L.diveMaxMin}），設了之後先看 5 分鐘（這段誰說話都給你看，你開口了就取消），之後只有叫到你才醒，0 是不潛了。沒碰到條件的訊息每則有一點機率叫你看一眼（chance，百分比 0～${GROUP_DICE.maxChance * 100}，預設 ${GROUP_DICE.chance * 100}，潛水時不擲），一小時最多擲中 per_hour 次（1～${GROUP_DICE.perHourMax}，預設 ${GROUP_DICE.perHour}）。沒叫你的訊息會先存著（最多 50 則），下次醒來一起給你看。idle_minutes 是一個群安靜幾分鐘就叫你看一眼（${GROUP_IDLE.minMinutes}～${GROUP_IDLE.maxMinutes}，0 或沒設就不叫），叫你時只告訴你安靜了多久、最後一則是誰說什麼，說不說你決定；每個群一天最多 idle_per_day 次（1～${GROUP_IDLE.perDayMax}，預設 ${GROUP_IDLE.perDay}），兩次至少隔 ${GROUP_IDLE.gapMs / 3_600_000} 小時，${GROUP_IDLE.quietHours[0]} 點到 ${GROUP_IDLE.quietHours[1]} 點不叫，連續 ${GROUP_IDLE.streakMax} 次你說了 ${GROUP_IDLE.ackMs / 60_000} 分鐘內沒人接，那個群當天不再叫。people、words 給了就整個換掉。`,
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['all', 'some'], description: 'all 每批都叫；some 只在特定情況叫。' },
        people: { type: 'array', items: { type: 'string' }, description: `誰說話就直接叫你（名字的一部分就行，最多 ${L.people} 個，some 不抽選）。給的是整份名單，會取代原本的；給空的清單就是清空。` },
        words: { type: 'array', items: { type: 'string' }, description: `關鍵字（最多 ${L.words} 個，跟在意的事.md 一起算）。文字群 some 照機率抽，語音仍直接叫你。給的是整份，會取代原本的；給空的清單就是清空。` },
        dive_minutes: { type: 'number', description: '潛水幾分鐘，0 是不潛了。' },
        questions: { type: 'boolean', description: '群裡有人提問（問號、嗎、呢、有沒有、是不是…）要不要叫你，預設要；只在沒設 mode 時算（some 不看提問）。' },
        per_hour: { type: 'integer', minimum: 1, maximum: GROUP_DICE.perHourMax, description: `偶爾看一眼一小時最多幾次（1～${GROUP_DICE.perHourMax}，預設 ${GROUP_DICE.perHour}）。` },
        chance: { type: 'number', description: `偶爾看一眼的機率（百分比 0～${GROUP_DICE.maxChance * 100}），0 是不擲。` },
        idle_minutes: { type: 'integer', minimum: 0, maximum: GROUP_IDLE.maxMinutes, description: `一個群安靜幾分鐘叫你看一眼（${GROUP_IDLE.minMinutes}～${GROUP_IDLE.maxMinutes}），0 是不叫；mode=all 時不看這個，固定 ${GROUP_IDLE.allMinutes} 分鐘。` },
        idle_per_day: { type: 'integer', minimum: 1, maximum: GROUP_IDLE.perDayMax, description: `安靜叫你每個群一天最多幾次（1～${GROUP_IDLE.perDayMax}，預設 ${GROUP_IDLE.perDay}）。` },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' }, text: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: [out.note, out.text].filter(Boolean).join('\n') }],
    },
    async execute(args = {}) {
      const touched = ['mode', 'people', 'words', 'dive_minutes', 'chance', 'questions', 'per_hour', 'idle_minutes', 'idle_per_day'].some((k) => args[k] !== undefined)
      const r = touched ? group.setWake(args) : { ok: true, note: '目前的設定：' }
      return { ...r, text: r.ok ? group.showWake() : '' }
    },
  }
}
