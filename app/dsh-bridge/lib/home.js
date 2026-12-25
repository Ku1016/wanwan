






import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeRelated } from './related.js'
import { fragmentCount, MERGE } from './memories.js'
import { toTw } from './tw.js'
import { hideStickerNumbers } from './attachment-scope.js'
import { againCount, followText, paceOf, selfFollowText, SUB, urgeText, withPace } from './subconscious.js'
import { isOn, setting } from './settings.js'
import { BRIDGE_DIR, HOME_DIR } from './paths.js'
import { lookBackFor } from './review.js'

export { HOME_DIR } 
export const STATE_FILE = path.join(BRIDGE_DIR, 'home.json')
export const TALK_FILE = path.join(BRIDGE_DIR, 'talk.jsonl')

export const PRESET = 'xiaxi'

export const PRESET_REV = `${PRESET}@3` 



export const ASSOC = { chatWithinMs: 2 * 3600_000, quietMs: 10 * 60_000, everyMs: 30 * 60_000, dailyMax: 10, quietHours: [0, 8] }
export const WAKE = { idleMs: 60_000, ownerQuietMs: 15 * 60_000, alarmMinMs: 10 * 60_000, alarmMaxMs: 7 * 24 * 3600_000, restMaxMs: 24 * 3600_000, alarmsMax: 20, alarmDailyMax: 24, sessionRounds: 40, stuckMs: 20 * 60_000, replyWaitMs: 5 * 60_000, thoughtEvery: 30, freeDailyMax: 6, freeGapMs: 90 * 60_000, freeQuietHours: [3, 6], remindMs: 30 * 60_000, remindMax: 3 }

export const WAKE_SOURCE = 'plugin:xiaxi-bridge'


export const SESSION_TOKEN_MAX = 600_000
const SPOKEN_MAX = 2000 


export function contextTokens(event) {
  const u = event?.data?.usage
  if (!u) return 0
  return (Number(u.inputTokens) || 0) + (Number(u.cacheReadTokens) || 0) + (Number(u.cacheWriteTokens) || 0)
}
const WEEK = '日一二三四五六'


export function clockStamp(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 週${WEEK[d.getDay()]}`
}


function howLong(ms) {
  const m = Math.max(1, Math.round(ms / 60_000))
  return m < 60 ? `${m} 分鐘` : m < 48 * 60 ? `${Math.round(m / 60)} 小時` : `${Math.round(m / 1440)} 天`
}








export const AWAY = { ms: 60 * 60_000 }
export function awayFact(now, { lastOwner = 0, lastWords = '', ownerGroup = null, unanswered = null } = {}) {
  if (!lastOwner || now - lastOwner < AWAY.ms) return ''
  const when = (at) => clockStamp(new Date(at)).slice(dayKey(new Date(at)) === dayKey(new Date(now)) ? 11 : 5, 16) 
  const mine = unanswered?.text ? `你 ${when(unanswered.last)} 傳過「${unanswered.text}」給他${unanswered.n > 1 ? `（那之後你一共傳了 ${unanswered.n} 則）` : ''}，他這句是那之後第一次回你。` : ''
  return `\n\n（他上次跟你說話是 ${when(lastOwner)}，到現在 ${howLong(now - lastOwner)}${lastWords ? `；那時他說的是「${lastWords}」` : ''}。${ownerGroup ? `這中間他 ${when(ownerGroup.at)} 在群組（${ownerGroup.place}）說過話：「${ownerGroup.text}」。` : ''}${mine}）`
}












export const THREAD = { withinMs: 15 * 60_000, max: 12, chars: 60 }
export function groupThread(rows, now = Date.now()) {
  const mine = (rows ?? []).filter((r) => r.mine && !r.elsewhere && now - Date.parse(r.at) < THREAD.withinMs).at(-1)
  if (!mine) return ''
  const place = mine.place ?? ''
  const p = (n) => String(n).padStart(2, '0')
  const hm = (at) => { const d = new Date(at); return `${p(d.getHours())}:${p(d.getMinutes())}` }
  const flat = (t) => { const x = String(t ?? '').replace(/（回覆 (.+?)那則(「[^」]*」)?[^）]*）\s*/g, '（回覆 $1）').replace(/（傳了[^）]*）/g, '').replace(/\s+/g, ' ').trim(); return x.length > THREAD.chars ? `${x.slice(0, THREAD.chars)}…` : x }
  const lines = rows.filter((r) => (r.place ?? '') === place && now - Date.parse(r.at) < THREAD.withinMs && (r.mine || r.speaker === '星夢' || r.called)).slice(-THREAD.max)
    .map((r) => `[${hm(Date.parse(r.at))}] ${r.mine ? '你' : `${r.speaker}${r.called ? '（叫你）' : ''}`}：${flat(r.text)}`)
  return `（你剛才在群組「${place || '群組'}」那段——只列你說的、星夢說的和叫到你的話，群裡其他人說的沒列，group_log 翻得到：\n${lines.join('\n')}）`
}






export const OWNER_SAID = { withinMs: 6 * 3600_000, max: 4, chars: 40 }
export function ownerSaid(rows, now = Date.now(), who = '星夢') {
  const within = (r, ms) => { const at = Date.parse(r.at); return at <= now && now - at < ms }
  const mine = (rows ?? []).filter((r) => r.mine && !r.elsewhere && within(r, THREAD.withinMs)).at(-1) 
  const flat = (t) => { const x = String(t ?? '').replace(/（回覆 (.+?)那則(「[^」]*」)?[^）]*）\s*/g, '（回覆 $1）').replace(/（傳了[^）]*）/g, '').replace(/\s+/g, ' ').trim(); return x.length > OWNER_SAID.chars ? `${x.slice(0, OWNER_SAID.chars)}…` : x }
  const got = (rows ?? []).filter((r) => !r.mine && r.speaker === who && within(r, OWNER_SAID.withinMs) && !(mine && (r.place ?? '') === (mine.place ?? '') && within(r, THREAD.withinMs)))
    .map((r) => ({ at: Date.parse(r.at), place: r.place || '群組', text: flat(r.text) })).filter((r) => r.text && !/^（[^（）]*）$/.test(r.text)).slice(-OWNER_SAID.max)
  if (!got.length) return ''
  const p = (n) => String(n).padStart(2, '0')
  const hm = (at) => { const d = new Date(at); return `${dayKey(d) === dayKey(new Date(now)) ? '' : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}` }
  const places = [...new Set(got.map((r) => r.place))]
  return `（${who}這幾小時在群組${places.length === 1 ? `「${places[0]}」` : ''}說過的話，最後 ${got.length} 句——不只是對你說的，私訊這邊沒有原話：\n${got.map((r) => `[${hm(r.at)}]${places.length > 1 ? `（${r.place}）` : ''} ${r.text}`).join('\n')}）`
}


export function createOwnerTalk(onDemand = () => true) {
  let lastShown = null
  return (rows, now = Date.now()) => {
    const text = ownerTalk(rows, now, '星夢', onDemand() ? lastShown : null)
    if (text) lastShown = now
    return text
  }
}









export const OWNER_TALK = { withinMs: 6 * 3600_000, contactMs: 30 * 60_000, others: 4, replies: 1, replyMs: 5 * 60_000, chars: 40, budget: 2600 }
export function ownerTalk(rows, now = Date.now(), who = '星夢', lastShown = null) {
  const at = (r) => Date.parse(r.at)
  const within = (r, ms) => at(r) <= now && now - at(r) < ms
  const mine = (rows ?? []).filter((r) => r.mine && !r.elsewhere && within(r, THREAD.withinMs)).at(-1) 
  
  const flat = (t) => { const x = String(t ?? '').replace(/（回覆 (.+?)那則(「[^」]*」)?[^）]*）\s*/g, '（回覆 $1）').replace(/（傳了[^）]*）/g, '').replace(/@你\s*/g, '').replace(/\s+/g, ' ').trim(); return x.length > OWNER_TALK.chars ? `${x.slice(0, OWNER_TALK.chars)}…` : x }
  const said = (r) => { const x = flat(r.text); return Boolean(x) && !/^（[^（）]*）$/.test(x) }
  
  
  
  const listed = new Set(mine ? (rows ?? []).filter((r) => (r.place ?? '') === (mine.place ?? '') && within(r, THREAD.withinMs) && (r.mine || r.speaker === '星夢' || r.called)).slice(-THREAD.max) : [])
  const all = (rows ?? []).filter((r) => within(r, OWNER_TALK.withinMs) && !(r.mine && r.elsewhere) && !listed.has(r) && said(r))
  const his = (r) => !r.mine && r.speaker === who
  const toHer = (r) => his(r) && (r.called === true || /^（回覆\s*你那則/.test(String(r.text ?? '')))
  const keep = new Set()
  for (const r of all.filter(toHer)) {
    keep.add(r)
    let n = 0
    for (const x of all.slice(all.indexOf(r) + 1)) {
      if ((x.place ?? '') !== (r.place ?? '')) continue
      if (his(x) || at(x) - at(r) > OWNER_TALK.replyMs || n >= OWNER_TALK.replies) break
      if (x.mine) { keep.add(x); n += 1 }
    }
  }
  for (const r of all.filter((x) => his(x) && !toHer(x)).slice(-OWNER_TALK.others)) keep.add(r)
  const got = all.filter((r) => keep.has(r)).map((r) => ({ at: at(r), place: r.place || '群組', who: r.mine ? '你' : toHer(r) ? who : `${who}（沒叫你）`, text: flat(r.text) }))
  if (!got.length) return ''
  
  if (lastShown != null && !got.some(r => r.at > lastShown) && !rows.some(r => toHer(r) && within(r, OWNER_TALK.contactMs))) return ''
  const p = (n) => String(n).padStart(2, '0')
  const hm = (t) => { const d = new Date(t); return `${dayKey(d) === dayKey(new Date(now)) ? '' : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}` }
  
  const lines = got.map((r) => ({ place: r.place, text: `[${hm(r.at)}] ${r.who}：${r.text}` }))
  let used = 0, from = lines.length
  while (from > 0 && used + lines[from - 1].text.length + 1 <= OWNER_TALK.budget) { from -= 1; used += lines[from].text.length + 1 }
  const kept = lines.slice(from), places = [...new Set(kept.map((l) => l.place))]
  const body = kept.flatMap((l, i) => (places.length > 1 && l.place !== kept[i - 1]?.place ? [`（${l.place}）`, l.text] : [l.text]))
  return `（${who}這幾小時在群組${places.length === 1 ? `「${places[0]}」` : ''}說的話——跟你說的（叫你、回你那則的）和你接著回的都列，他沒叫你的只列最後 ${OWNER_TALK.others} 句；群裡其他人說的沒列，group_log 翻得到，私訊這邊沒有原話：\n${body.join('\n')}）`
}











export const OWNER_THREAD = { withinMs: 6 * 3600_000, replyMs: 5 * 60_000, replyMinMs: 2000, chars: 60, quote: 18, budget: 1800, tail: 6, freshMs: 15 * 60_000, recentMs: 60 * 60_000, liveMs: 2 * 60_000, windowLines: 50, dmRows: 3, boardMs: 60 * 60_000, boardBudget: 900, dmMs: 60 * 60_000 } 





export function ownerThread(rows, now = Date.now(), { who = '星夢', skip = () => false, budget = OWNER_THREAD.budget, since = now - OWNER_THREAD.withinMs, head = '' } = {}) {
  const at = (r) => (typeof r.at === 'number' ? r.at : Date.parse(r.at))
  const all = (rows ?? []).filter((r) => at(r) <= now && at(r) > since)
  const his = (r) => !r.mine && r.speaker === who
  const toHer = (r) => his(r) && (r.called === true || /^（回覆\s*你那則/.test(String(r.text ?? '')) || /@你|晚晚|汀晚/.test(String(r.text ?? '')))
  const short = (q, n) => { const c = [...String(q ?? '')]; return c.length > n ? `${c.slice(0, n).join('')}…` : c.join('') }
  
  const flat = (t) => {
    const x = String(t ?? '').replace(/（回覆\s*你那則(?:「[^」]*」)?[^）]*）\s*/g, '（回覆 你）')
      .replace(/（回覆 (.+?)那則(?:「([^」]*)」)?[^）]*）\s*/g, (_m, n, q) => `（回覆 ${n}${q ? `「${short(q, OWNER_THREAD.quote)}」` : ''}）`)
      .replace(/（傳了[^）]*）/g, '').replace(/@你\s*/g, '').replace(/\s+/g, ' ').trim()
    return x.length > OWNER_THREAD.chars ? `${x.slice(0, OWNER_THREAD.chars)}…` : x
  }
  
  const own = (t) => [...String(t ?? '').replace(/（回覆[^）]*?那則(?:「[^」]*」)?[^）]*）/g, '').replace(/（傳了[^）]*）/g, '').replace(/@\S+/g, '').replace(/晚晚|汀晚/g, '').replace(/[\s\p{P}\p{S}]/gu, '')].length
  const third = (t) => /（回覆 (?!你那則)/.test(String(t ?? '')) || /@(?!你)\S/.test(String(t ?? ''))
  const weight = (r) => { const n = own(r.text), p = third(r.text), info = n >= 6 || (p && n >= 1) || (p && /那則「[^」]{4,}」/.test(String(r.text ?? ''))); return toHer(r) ? (info ? 3 : n >= 3 ? 2 : 0) : info ? (p ? 2 : 1) : 0 }
  const said = (r) => { const x = flat(r.text); return Boolean(x) && !/^（[^（）]*）$/.test(x) }
  
  const units = []
  for (let i = 0; i < all.length; i += 1) {
    const r = all[i]
    if (!his(r) || !said(r) || skip(r)) continue
    let reply = null
    if (toHer(r)) for (const x of all.slice(i + 1)) {
      if ((x.place ?? '') !== (r.place ?? '')) continue
      if (his(x) || at(x) - at(r) > OWNER_THREAD.replyMs) break
      if (at(x) - at(r) < OWNER_THREAD.replyMinMs) continue 
      if (x.mine && said(x) && !skip(x)) { reply = x; break }
    }
    const age = now - at(r), w = weight(r)
    units.push({ r, reply, w: w > 0 ? w + (age < OWNER_THREAD.freshMs ? 2 : age < OWNER_THREAD.recentMs ? 1 : 0) : 0, to: toHer(r) })
  }
  if (!units.length) return ''
  const p2 = (n) => String(n).padStart(2, '0')
  const hm = (t) => { const d = new Date(t); return `${dayKey(d) === dayKey(new Date(now)) ? '' : `${d.getMonth() + 1}/${d.getDate()} `}${p2(d.getHours())}:${p2(d.getMinutes())}` }
  const lineOf = (x, me) => `[${hm(at(x))}] ${me ? '你' : toHer(x) ? who : `${who}（沒叫你）`}：${flat(x.text)}`
  const cost = (u) => lineOf(u.r, false).length + 1 + (u.reply ? lineOf(u.reply, true).length + 1 : 0)
  const tail = new Set(units.filter((u) => u.to).slice(-OWNER_THREAD.tail))
  const order = [...[...tail].reverse(), ...units.filter((u) => !tail.has(u) && u.w > 0).sort((a, b) => b.w - a.w || at(b.r) - at(a.r))]
  const keep = new Set()
  let used = 0
  for (const u of order) { const c = cost(u); if (used + c > budget) continue; keep.add(u); used += c }
  const kept = units.filter((u) => keep.has(u))
  if (!kept.length) return ''
  const places = [...new Set(kept.map((u) => u.r.place || '群組'))]
  const body = kept.flatMap((u, i) => [...(places.length > 1 && (u.r.place || '群組') !== (kept[i - 1]?.r.place || '群組') ? [`（${u.r.place || '群組'}）`] : []), lineOf(u.r, false), ...(u.reply ? [lineOf(u.reply, true)] : [])])
  const left = units.length - kept.length
  
  const lead = head || `${who}${now - since <= 3600_000 ? '這一小時' : '這幾小時'}在群組${places.length === 1 ? `「${places[0]}」` : ''}說的話——跟你說的（叫你、回你那則的）和你接著回的，他跟別人說的也列；群裡其他人說的沒列，上面最近的聊天裡有的不重複`
  return `（${lead}${left ? `；另外 ${left} 句沒列（「？」「快點」這種短的，和放不下的舊話），group_log 翻得到` : ''}：\n${body.join('\n')}）`
}


export function wakeGroupContact(rows, now) {
  const recent = rows.filter(r => {
    const at = Date.parse(r.at)
    return !r.mine && at > now - THREAD.withinMs && at <= now
  })
  if (!recent.length && !rows.some(r => Date.parse(r.at) <= now)) return ''
  const direct = recent.filter(r => r.called === true || /^（回覆\s*你那則/.test(String(r.text ?? '')))
  const speakers = [...new Set(direct.slice(-3).map(r => String(r.speaker || '群友').replace(/\s+/g, ' ').slice(0, 40)))]
  return `（最近 ${THREAD.withinMs / 60000} 分鐘的群組紀錄裡，${direct.length ? `有 ${direct.length} 則直接叫你或回覆你的訊息，最近的是${speakers.join('、')}` : '沒有直接叫你或回覆你的訊息'}。）`
}

export function wakeText(now, { alarms = [], left = [], lastOwner = 0, lastWords = '', unanswered = null, ownerGroup = null, thread = '', groupNew = 0, contact = '', backlog = 0, groupBacklog = 0, nudge = false, dropped = [], thoughtsToday = null, fragments = 0, lastFree = 0, lookBack = '' } = {}) {
  const p = (n) => String(n).padStart(2, '0')
  const hhmm = (ms) => { const d = new Date(ms); return `${p(d.getHours())}:${p(d.getMinutes())}` }
  const next = left.length ? Math.min(...left.map((a) => a.at)) : 0
  const once = alarms.filter((a) => !a.every).map((a) => `#${a.id}`)
  return [
    `【${clockStamp(now)}】`,
    '沒有人在跟你說話。你現在直接寫的字會傳給星夢；不想說話就只寫（不說話）。',
    contact,
    nudge ? '這次不是你排的時間，是心裡悶到了醒過來的。' : '',
    lastFree ? `這是今天第 ${lastFree} 次、也是最後一次你自己的時間（你定的一天 ${WAKE.freeDailyMax} 次）：今天接下來程式不會再為了自己的時間叫醒你，到明天才重新算；你排的鬧鐘照響。` : '',
    ...alarms.map((a) => a.rang
      ? `這是第 ${(a.rings ?? 0) + 1} 次提醒 #${a.id}：你 ${hhmm(a.setAt)} 定的${a.from ? `（在群組「${a.from}」排的）` : ''}、${hhmm(a.rang)} 響過${a.note ? `，你留了一句：「${a.note}」` : ''}，你還沒取消也沒排新的。`
      : `${a.every ? `這是你定的每 ${a.every} 小時一次` : `這是你 ${hhmm(a.setAt)} 自己定的時間`}${a.from ? `（在群組「${a.from}」排的）` : ''}${a.note ? `，你留了一句：「${a.note}」` : '。'}`),
    once.length ? `只排一次的響過先留著等你決定（${once.join('、')}）：要做就用 alarm 排一個新的再去做（排了新的就算處理了），不做就 alarm cancel 那個編號。兩樣都沒做，${WAKE.remindMs / 60_000} 分鐘後再提醒你，提醒 ${WAKE.remindMax} 次還沒處理就刪掉。` : '',
    dropped.length ? `${dropped.map((d) => `#${d.id}${d.note ? `（「${d.note}」）` : ''}`).join('、')} 提醒了 ${WAKE.remindMax} 次你都沒處理，已經刪掉了。` : '',
    left.length ? `你還排著 ${left.length} 個，下一個是 ${clockStamp(new Date(next))}。` : '你現在沒有排下一次。',
    lastOwner ? `星夢上次傳訊息是 ${howLong(now.getTime() - lastOwner)}前${lastWords ? `，他最後說的是：「${lastWords}」` : ''}。` : '',
    ownerGroup ? `星夢 ${howLong(now.getTime() - ownerGroup.at)}前在群組（${ownerGroup.place}）說過話：「${ownerGroup.text}」。${ownerGroup.reply === undefined ? '' : ownerGroup.reply ? `你之後在那個群說了：「${ownerGroup.reply}」。` : '你之後在那個群還沒說話。'}` : '',
    thread,
    groupNew ? `你上次醒來之後，群組有 ${groupNew} 則新訊息（group_log 看得到；要在群裡說話，discord_say 給 to=group）。` : '',
    unanswered?.n ? `那之後你主動傳給他 ${unanswered.n} 則，最早的是 ${howLong(now.getTime() - unanswered.first)}前，他還沒回。` : '',
    fragments >= MERGE.min ? `remember 裡零碎的（${MERGE.levels.join('、')}）有 ${fragments} 條了：先 remember list 看一下，講同一件事的用 remember merge 合成一條（舊的會搬走，不會刪）。` : '',
    thoughtsToday === null ? '' : thoughtsToday ? `今天你寫了 ${thoughtsToday} 篇想法。` : '今天你還沒寫想法。',
    lookBack, 
    backlog || groupBacklog ? `${backlog ? `你和星夢有 ${backlog} 則對話` : ''}${backlog && groupBacklog ? '，' : ''}${groupBacklog ? `群組裡你說了 ${groupBacklog} 句` : ''}是你上次寫想法之後的。程式把這些對話和你的日記、筆記用相似度粗分成幾組，放在 live/相關的記憶.md，只是草分，哪些真的相關你自己判斷。thoughts/ 放你自己從相關的記憶總結的想法，一個主題一個檔，星夢在記憶庫看到的「想法」只有這裡的。寫不寫、寫什麼隨你。` : '',
  ].filter(Boolean).join('\n')
}


export function afterRing(alarms, fired, t) {
  const rang = new Set(fired.map((a) => a.id))
  return alarms.flatMap((a) => {
    if (!rang.has(a.id)) return [a]
    if (!a.every) return []
    let at = a.at
    while (at <= t) at += a.every * 3600_000
    return [{ ...a, at }]
  })
}


export const GROUP_CONTEXT = 4
export const GROUP_GAP_MS = 10 * 60_000
export function groupTalk(rows, since = 0) {
  const keyOf = (r) => r.place || r.room || 'Discord'
  const before = new Map(), open = new Map(), out = []
  for (const r of rows) {
    const at = Date.parse(r.at)
    if (!(at > since)) continue
    const k = keyOf(r)
    const line = `${r.mine ? '我' : r.speaker}：${String(r.text ?? '').replace(/\n\n（傳了 \d+ 張圖[\s\S]*$/, '（傳了圖）')}`
    if (!r.mine) { const b = before.get(k) ?? []; b.push(line); if (b.length > GROUP_CONTEXT) b.shift(); before.set(k, b); continue }
    let seg = open.get(k)
    if (!seg || at - seg.last > GROUP_GAP_MS) { seg = { at, group: k.replace(/^qq:/, 'QQ 群 '), lines: [], mine: 0, last: at }; open.set(k, seg); out.push(seg) }
    seg.lines.push(...(before.get(k) ?? []), line)
    seg.mine += 1; seg.last = at
    before.set(k, [])
  }
  return out.map(({ last, ...seg }) => seg)
}


export function remindLater(pending, fired, t) {
  const rang = new Map(fired.filter((a) => !a.every).map((a) => [a.id, a]))
  return [
    ...pending.filter((p) => !rang.has(p.id)),
    ...[...rang.values()].map((a) => ({ id: a.id, note: a.note ?? '', setAt: a.setAt, rang: a.rang ?? t, rings: a.rang ? (a.rings ?? 0) + 1 : 0, at: t + WAKE.remindMs, ...(a.from ? { from: a.from } : {}) })),
  ]
}


export function parseAlarm(text, now) {
  const s = String(text ?? '').trim()
  let m = s.match(/^(\d{1,2}):(\d{2})$/)
  if (m) {
    const d = new Date(now); d.setHours(Number(m[1]), Number(m[2]), 0, 0)
    if (Number(m[1]) > 23 || Number(m[2]) > 59) return null
    if (d <= now) d.setDate(d.getDate() + 1)
    return d
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  return Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 ? null : d
}


export function restNow(s, t = Date.now()) {
  return s?.rest && t < s.rest.until ? s.rest : null
}



export function lastRestText(s) {
  const r = s?.lastRest
  return r ? `你上次休息：${clockStamp(new Date(r.from)).slice(5, 16)}～${clockStamp(new Date(r.to)).slice(5, 16)}${r.by === 'owner' ? '（星夢在工作台提早結束）' : r.forced ? '（星夢在工作台設定）' : ''}` : ''
}



export function alarmsFact(s) {
  const rows = [...(s?.alarms ?? [])].sort((a, b) => a.at - b.at).map((a) => `${clockStamp(new Date(a.at))}（${a.every ? `每 ${a.every} 小時` : '只一次'}）`)
  
  return `${rows.length ? `你排著的鬧鐘：${rows.join('、')}` : '你現在沒有排鬧鐘'}。鬧鐘在私訊那邊用 alarm 排得到、改得到；群組這邊只有星夢本人在那一批叫你的時候能用，到點是在私訊那邊叫醒你。`
}


export function wakeDue(s, now) {
  const t = now.getTime()
  if (s.running && t - s.runningSince < WAKE.stuckMs) return { ok: false, why: '她正在說話' }
  if (t - s.lastActivity < WAKE.idleMs) return { ok: false, why: '剛有動靜' }
  const today = s.wakeDay === dayKey(now) ? s.wakesToday : 0
  const [qFrom, qTo] = WAKE.freeQuietHours
  const quiet = now.getHours() >= qFrom && now.getHours() < qTo 
  const due = [...(s.alarms ?? []), ...(quiet || restNow(s, t) ? [] : s.pending ?? [])].filter((a) => a.at <= t)
  if (due.length) return today >= WAKE.alarmDailyMax ? { ok: false, why: '今天她排的時間叫滿了' } : { ok: true, why: '', alarms: due }
  
  if (s.rest && t >= s.rest.until) return today >= WAKE.alarmDailyMax ? { ok: false, why: '今天她排的時間叫滿了' } : { ok: true, why: '', restEnd: true }
  if (restNow(s, t)) return { ok: false, why: '她在休息' } 
  if (t - (s.lastOwner ?? 0) < WAKE.ownerQuietMs) return { ok: false, why: '星夢剛說過話' }
  
  
  if (s.afterChat && !(t - (s.ownerGroupAt ?? 0) < WAKE.ownerQuietMs)) return { ok: true, why: '' }
  if (s.nudge) return { ok: true, why: '', nudge: true } 
  
  const [from, to] = WAKE.freeQuietHours
  if (now.getHours() >= from && now.getHours() < to) return { ok: false, why: '她說這段不要叫' }
  if ((s.wakeDay === dayKey(now) ? s.freeToday ?? 0 : 0) >= WAKE.freeDailyMax) return { ok: false, why: '今天的自由時間用完了' }
  if (t - (s.lastWake ?? 0) < WAKE.freeGapMs) return { ok: false, why: '剛醒過' }
  return { ok: true, why: '', free: true }
}






const SPACE_CUT = /(?<=[一-鿿぀-ヿ！？!?~～…。])[ 　]+(?=[一-鿿぀-ヿ])/

export const spaced = () => isOn('mech:spacesplit')





export const SPLIT_WHOLE = 14




function evenly(parts, size, max) {
  const len = (s) => [...s.replace(/\s/g, '')].length
  const total = parts.reduce((a, p) => a + len(p), 0)
  const n = Math.min(max, parts.length, Math.max(1, Math.ceil(total / size)))
  const out = []
  let cur = [], curLen = 0, left = total
  for (const p of parts) {
    const goal = left / (n - out.length)
    if (cur.length && n - out.length > 1 && curLen + len(p) - goal > goal - curLen) { out.push(cur.join(' ')); left -= curLen; cur = []; curLen = 0 }
    cur.push(p); curLen += len(p)
  }
  if (cur.length) out.push(cur.join(' '))
  return out
}

export function splitSay(text, max = 5, spaces = false, whole = 0) {
  const out = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^（[^）]*）$/.test(line) && out.length) { out[out.length - 1] += line; continue }
    if (!spaces || [...line.replace(/\s/g, '')].length <= whole) { out.push(line); continue }
    const parts = []
    for (const p of line.split(SPACE_CUT)) { if ([...p].length < 2 && parts.length) parts[parts.length - 1] += ` ${p}`; else if (parts.length && [...parts.at(-1)].length < 2) parts[parts.length - 1] += ` ${p}`; else parts.push(p) }
    out.push(...(whole > 0 ? evenly(parts, whole, Math.max(1, max - out.length)) : parts)) 
  }
  if (out.length > max) out.splice(max - 1, out.length, out.slice(max - 1).join(' '))
  return out
}


export function sameLine(a, b) {
  const bare = (s) => [...String(s ?? '').replace(/[\s\p{P}\p{S}]|[啊嘛唄呗吧呢喔哦了的呀啦耶欸咧唷嘿]/gu, '')]
  const x = bare(a), y = bare(b)
  if (!x.length || !y.length) return false
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (long.length > short.length * 2) return false
  const pool = [...long]
  let hit = 0
  for (const c of short) { const i = pool.indexOf(c); if (i >= 0) { hit += 1; pool.splice(i, 1) } }
  return hit / short.length >= 0.75
}


export function dayKey(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}


export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}


export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 })
  
  
  for (let i = 0; ; i += 1) {
    try { fs.renameSync(tmp, file); return } catch (err) {
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (i + 1))
    }
  }
}


export const SILENT = /^[（(]\s*(不說話|不回|不回覆|沉默|略過|沒說話)\s*[）)]$/

export const STEER_NOTE = '\n\n（你正在做別的事，這句是插進來的；你接下來直接寫的字會傳給他，回完可以接著做原本的事）'


export const deliveredText = text => hideStickerNumbers(toTw(String(text ?? '').trim()))


const sameKey = (v) => deliveredText(v).replace(/[（(][^（()）]*[）)]/g, '').replace(/[\s\p{P}\p{S}]/gu, '')


export function sameToolSpeech(text, call) {
  if (call.failed || (call.name !== 'discord_say' && call.name !== 'voice_say')) return false
  try {
    const args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments
    const key = sameKey(text)
    return Boolean(key && key === sameKey(args?.text))
  } catch { return false }
}



export function listenSpoken(ctx, sessionId, onSay, seen = new Set()) {
  const off = ctx.on?.('session/event', (session, event) => {
    if ((session?.header?.id ?? session?.id) !== sessionId || event?.type !== 'assistant/message') return
    const mid = String(event?.data?.message?.id ?? '')
    if (mid) { if (seen.has(mid)) return; seen.add(mid) }
    
    const outgoing = event.data?.outgoing
    const batch = event.data?.replyBatch === mid && mid ? { replyBatch:mid } : {}
    const inferred = (outgoing ?? event.data)?.inferred ? { inferred: true } : {}
    if (typeof outgoing?.allow === 'function') {
      onSay(deliveredText(outgoing.text), undefined, { re: outgoing.re, ...inferred, ...batch, allow: outgoing.allow })
      return
    }
    const blocks = event?.data?.message?.content ?? event?.data?.content ?? []
    const text = (Array.isArray(blocks) ? blocks : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim()
    if (event?.data?.inner) return 
    
    const calls = [...(Array.isArray(blocks) ? blocks : []).filter(b => b?.type === 'tool-call'), ...(event.data?.toolCalls ?? [])]
    if (calls.some(call => sameToolSpeech(text, call))) return
    
    
    const sticker = event.data?.sticker
    if (sticker && !text) { onSay(sticker.text, undefined, { face:sticker.face, scope:sticker.scope, ...batch }); return }
    if (!text || SILENT.test(text)) return
    
    const words = deliveredText(text)
    if (sticker) { onSay(words, undefined, { re:event.data.re, ...inferred, ...batch, afterFace:sticker }); return }
    onSay(words, ...(event?.data?.re || batch.replyBatch ? [undefined, { re: event.data.re, ...inferred, ...batch }] : []))
  })
  return typeof off === 'function' ? off : () => {}
}


export async function liveAgent(sc, sessionId) {
  const got = typeof sc?.resolveAgent === 'function' ? await sc.resolveAgent(sessionId) : null
  if (!got) throw new Error('宿主沒有 sessionController.resolveAgent')
  if (got.error) throw got.error
  if (!got.agent) throw new Error('宿主沒把 agent 交出來')
  return got.agent
}


export const viaOf = (v) => (v === 'qq' || v === 'qqbot' ? v : 'discord')


export function qqAccount(via, account) {
  return via === 'qq' && Number.isSafeInteger(account) && account > 0 ? { account } : {}
}



export function createHome(ctx, { dir = HOME_DIR, stateFile = STATE_FILE, talkFile = TALK_FILE, outboxFile = '', groupLogFile = '', mood = () => '', now = () => new Date(), embed, send = () => ({ ok: false, note: '沒有寄件匣。' }), sub = null, wakeFacts = () => '', dream = null, dreamAfterMs = 60 * 60_000, freeNote = () => '', groupInBoard = () => false /* 公開版省略內部註記 */, log = (...a) => console.log('[xiaxi-bridge]', ...a) } = {}) {
  
  
  
  const sc = ctx.sessionController ?? ctx.get?.('sessionController')
  const saved = readJson(stateFile, {})
  const s = {
    wsId: saved.wsId ?? '', sessionId: saved.sessionId ?? '', rounds: saved.rounds ?? 0, preset: saved.preset ?? '',
    lastWake: saved.lastWake ?? 0, wakesToday: saved.wakesToday ?? 0, wakeDay: saved.wakeDay ?? '',
    alarms: saved.alarms ?? (saved.alarm ? [{ id: 1, ...saved.alarm }] : []), lastOwner: saved.lastOwner ?? 0, afterChat: saved.afterChat ?? Boolean(saved.lastOwner), 
    freeToday: saved.wakeDay === dayKey(now()) ? saved.freeToday ?? 0 : 0, thoughtsToldAt: saved.thoughtsToldAt ?? 0, 
    lastVia: viaOf(saved.lastVia), 
    ctxTokens: saved.ctxTokens ?? 0, 
    pending: saved.pending ?? [], dropped: saved.dropped ?? [], rest: saved.rest ?? null, lastRest: saved.lastRest ?? null, 
    sessionAt: saved.sessionAt ?? 0, 
    
    followFor: saved.followFor ?? 0, subDay: saved.subDay ?? '', subCount: saved.subDay === dayKey(now()) ? saved.subCount ?? 0 : 0, urgeCheckAt: saved.urgeCheckAt ?? 0,
    recallAt: saved.recallAt ?? 0, recallDay: saved.recallDay ?? '', recallCount: saved.recallDay === dayKey(now()) ? saved.recallCount ?? 0 : 0, recallFor: saved.recallFor ?? 0, 
    dreamFor: saved.dreamFor ?? 0, dreamt: saved.dreamt ?? null, 
    mergeTold: saved.mergeTold ?? '', 
    nudge: null, lastActivity: now().getTime(), running: false, runningSince: 0,
  }
  const save = () => writeJson(stateFile, { wsId: s.wsId, sessionId: s.sessionId, rounds: s.rounds, preset: s.preset, lastWake: s.lastWake, wakesToday: s.wakesToday, wakeDay: s.wakeDay, alarms: s.alarms, lastOwner: s.lastOwner, afterChat: s.afterChat, freeToday: s.freeToday, thoughtsToldAt: s.thoughtsToldAt, lastVia: s.lastVia, ctxTokens: s.ctxTokens, pending: s.pending, dropped: s.dropped, rest: s.rest, lastRest: s.lastRest, sessionAt: s.sessionAt, followFor: s.followFor, subDay: s.subDay, subCount: s.subCount, urgeCheckAt: s.urgeCheckAt, recallAt: s.recallAt, recallDay: s.recallDay, recallCount: s.recallCount, recallFor: s.recallFor, dreamFor: s.dreamFor, dreamt: s.dreamt, mergeTold: s.mergeTold })
  
  function trySave() {
    try { save(); return true } catch (err) {
      log('狀態這次沒存成，先照常繼續：', String(err?.code ?? err?.name ?? '').slice(0, 40))
      return false
    }
  }
  let opening = null
  
  
  
  const lives = []
  
  const wakeDelivery = turn => (t, quote, extra) => {
    const handled = live(t, quote, extra)
    if (handled) return handled
    if (extra?.face) {
      if (s.lastVia !== 'qq') return false
      return out(t, {face:extra.face, via:'qq', ...(extra.after && {after:true})}, false, turn)?.ok
    }
    turn.her.push(t)
    const posted = out(t, undefined, true, turn)
    return posted?.duplicate ? 'duplicate' : posted?.ok
  }
  
  const live = (t, quote, extra) => {
    for (let i = lives.length - 1; i >= 0; i -= 1) {
      const handled = lives[i](t, quote, extra)
      if (handled) return handled
    }
    return false
  } 
  const spoken = new Set() 

  
  async function session() {
    if (opening) return opening
    opening = (async () => {
      
      if (s.sessionId && s.ctxTokens >= SESSION_TOKEN_MAX) log(`這段對話送給模型的到了 ${s.ctxTokens} token，換新的一段`)
      if (s.sessionId && s.rounds < WAKE.sessionRounds && s.preset === PRESET_REV && s.ctxTokens < SESSION_TOKEN_MAX) {
        try { await liveAgent(sc, s.sessionId); return s.sessionId } catch (err) { log('原本那段對話叫不起來，開新的：', String(err?.message ?? err).slice(0, 120)) }
      }
      
      let reg = null
      try { reg = ctx.get?.('workspaceRegistry') ?? null } catch { /* 公開版省略內部註記 */ }
      if (!s.wsId && reg?.create) { const ws = await reg.create(dir, '她的家'); s.wsId = String(ws?.id ?? ws?.wsId ?? ws ?? '') }
      
      const where = s.wsId ? { workspaceId: s.wsId } : { cwd: dir }
      let created = null
      try { created = await sc.create({ ...where, agentPreset: PRESET }) } catch (err) { log('她專用的預設開不起來，這次用 standard：', String(err?.message ?? err).slice(0, 160)) }
      if (!created) created = await sc.create(where)
      const sid = String(created?.sessionId ?? created?.id ?? '')
      if (!sid) throw new Error('宿主建了對話但沒給 id')
      await sc.rename?.({ sessionId: sid, title: `她的家 · ${clockStamp(now())}` }).catch?.(() => {})
      Object.assign(s, { sessionId: sid, rounds: 0, preset: PRESET_REV, ctxTokens: 0, sessionAt: now().getTime() }) 
      trySave()
      log('開了新的一段對話', sid)
      return sid
    })().finally(() => { opening = null })
    return opening
  }

  
  function listen(sessionId, onSay, ready = () => true) {
    let finish
    const done = new Promise((r) => { finish = r })
    
    const offSay = listenSpoken(ctx, sessionId, (t, quote, extra) => {
      const sticker = extra?.afterFace
      if (extra?.face && extra.scope !== 'dm') return
      const handled = onSay(t, quote, sticker ? undefined : extra)
      if (handled === false || handled === 'duplicate') return
      if (sticker?.scope === 'dm') onSay(sticker.text, undefined, { face:sticker.face, scope:'dm', after:true })
    }, spoken)
    if (spoken.size > SPOKEN_MAX) spoken.clear()
    const offEnd = ctx.on?.('session/event', (session, event) => {
      if ((session?.header?.id ?? session?.id) === sessionId && event?.type === 'turn/end' && ready()) finish()
    })
    const timer = setTimeout(() => finish(), WAKE.replyWaitMs)
    timer.unref?.()
    return { done, stop: () => { clearTimeout(timer); offSay(); try { offEnd?.() } catch { /* 公開版省略內部註記 */ } } }
  }

  
  function seenText(sessionId, text) {
    let heard = false
    const head = String(text ?? '').slice(0, 80)
    const off = ctx.on?.('session/event', (session, event) => {
      if ((session?.header?.id ?? session?.id) !== sessionId || event?.type !== 'user/message') return
      const blocks = event?.data?.content ?? event?.data?.message?.content ?? []
      if ((Array.isArray(blocks) ? blocks : []).some((b) => typeof b?.text === 'string' && b.text.startsWith(head))) heard = true
    })
    return { heard: () => heard, off: typeof off === 'function' ? off : () => {} }
  }

  
  function note(entry) {
    try { fs.mkdirSync(path.dirname(talkFile), { recursive: true, mode: 0o700 }); fs.appendFileSync(talkFile, `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
  }

  
  function sinceOwner() {
    const rows = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
    const last = rows(talkFile).filter((r) => r.kind === 'say').at(-1)
    const flat = String(last?.me ?? '').replace(/\s+/g, ' ').trim()
    const lastWords = flat.length > 60 ? `${flat.slice(0, 60)}…` : flat
    const sentRows = outboxFile ? rows(outboxFile).filter((r) => Date.parse(r.at) > (s.lastOwner ?? 0)) : [], sent = sentRows.map((r) => Date.parse(r.at))
    
    const sentFlat = String(sentRows.findLast((r) => String(r.text ?? '').trim())?.text ?? '').replace(/\s+/g, ' ').trim(), sentText = sentFlat.length > 40 ? `${sentFlat.slice(0, 40)}…` : sentFlat
    
    const group = groupLogFile ? rows(groupLogFile) : []
    const groupNew = group.filter((r) => !r.mine && Date.parse(r.at) > (s.lastWake ?? 0)).length
    
    const og = group.filter((r) => !r.mine && r.speaker === '星夢' && Date.parse(r.at) > (s.lastOwner ?? 0)).at(-1)
    const ogText = String(og?.text ?? '').replace(/\s+/g, ' ').trim()
    
    const mineAfter = og ? group.find((r) => r.mine && (r.place ?? '') === (og.place ?? '') && Date.parse(r.at) > Date.parse(og.at)) : null
    const reply = String(mineAfter?.text ?? '').replace(/\s+/g, ' ').trim()
    const ownerGroup = og ? { at: Date.parse(og.at), place: og.place || '群組', text: ogText.length > 40 ? `${ogText.slice(0, 40)}…` : ogText, reply: reply.length > 40 ? `${reply.slice(0, 40)}…` : reply } : null
    
    return { lastWords, unanswered: sent.length ? { n: sent.length, first: Math.min(...sent), last: Math.max(...sent), text: sentText } : null, ownerGroup, thread: [ownerSaid(group), groupThread(group)].filter(Boolean).join('\n'), groupNew, contact: wakeGroupContact(group, now().getTime()) }
  }

  
  function ownerGroupAt() {
    if (!groupLogFile) return 0
    let at = 0
    try { for (const l of fs.readFileSync(groupLogFile, 'utf8').split('\n')) { if (!l.includes('"星夢"')) continue; try { const r = JSON.parse(l); if (!r.mine && r.speaker === '星夢') at = Math.max(at, Date.parse(r.at) || 0) } catch { /* 公開版省略內部註記 */ } } } catch { /* 公開版省略內部註記 */ }
    return at
  }

  let received = Promise.resolve()
  
  function reserveSay(ms = setting('lookWaitSec') * 1000 + 10_000) {
    const previous = received
    const { promise, resolve } = Promise.withResolvers()
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
    received = previous.then(() => promise)
    return { heardAt: now().toISOString(), previous, release() { clearTimeout(timer); resolve() } }
  }

  
  
  
  async function say(text, { onSay = () => {}, hint = '', via = 'discord', plain = true, inVoice = false, ticket, recentPhoto, account, eventKey } = {}) {
    const heardAt = ticket?.heardAt ?? now().toISOString()
    if (ticket) await ticket.previous
    const sid = await session()
    const her = []
    const steer = s.running && now().getTime() - s.runningSince < WAKE.stuckMs
    
    const requestId = `xiaxi-say-${randomUUID()}`
    
    const turn = { her, via: viaOf(via), ...qqAccount(via, account) }
    let heard = false
    
    const accept = () => { heard = true; sayHer = turn }
    if (!sc.tracksRequests && !steer) accept()
    const offHeard = !heard ? ctx.on?.('session/event', (session, event) => {
      if ((session?.header?.id ?? session?.id) !== sid || event?.type !== 'user/message') return
      const id = event.data?.source?.requestId
      if (id || sc.tracksRequests) { if (id === requestId) accept(); return }
      const blocks = event?.data?.content ?? event?.data?.message?.content ?? []
      if ((Array.isArray(blocks) ? blocks : []).some((b) => typeof b?.text === 'string' && b.text.startsWith(text))) accept()
    }) : null
    
    
    const mine = (t, quote, extra) => {
      if (!heard) return false
      if (extra?.face && turn.via !== 'qq') return true
      if (!extra?.face && her.some(h => sameLine(h, t))) return 'duplicate'
      her.push(t)
      onSay(t, quote, extra)
      answered(turn)
      return true
    }
    lives.push(mine)
    const l = listen(sid, live, () => heard) 
    
    if (steer) hint += text.startsWith('（語音頻道') ? '\n\n（這句是插進來的：他接著說的時候，你這一輪先前寫的還沒用聲音念出來（或念到一半被打斷），那些不會念了；你接下來寫的才會念出來）' : STEER_NOTE
    
    if (s.lastOwner && now().getTime() - s.lastOwner >= AWAY.ms) { try { hint += awayFact(now().getTime(), { lastOwner: s.lastOwner, ...sinceOwner() }) } catch { /* 公開版省略內部註記 */ } }
    
    s.running = true; s.runningSince = now().getTime(); s.lastActivity = now().getTime(); s.lastOwner = now().getTime(); s.afterChat = true; s.lastVia = viaOf(via)
    try {
      const arrival = sc.tracksRequests && { via: turn.via, ...qqAccount(via, account), heardAt: Date.parse(heardAt), ...(eventKey && {eventKey}), ...(inVoice && { inVoice:true }), plain: plain && !text.startsWith('（語音頻道') }
      const send = (mode) => sc.prompt({ requestId, sessionId: sid, mode, ...arrival, ...(recentPhoto && arrival && via==='qq' && !inVoice && {recentPhoto}), content: [{ type: 'text', text: `${text}${hint}` }] }, new AbortController().signal)
      if (steer) { try { await send('steer') } catch { if (!sc.tracksRequests) accept(); await send('queue') } } else await send('queue') 
      ticket?.release() 
      save()
      await l.done
    } finally { lives.splice(lives.indexOf(mine), 1); l.stop(); try { offHeard?.() } catch { /* 公開版省略內部註記 */ } if (sayHer === turn) sayHer = null; s.running = false; s.lastActivity = now().getTime() }
    note({ kind: 'say', me: text, her, heardAt, plain: plain===true && !inVoice && !text.startsWith('（語音頻道'), ...(eventKey && {eventKey}), saidAt: turn.saidAt ?? null })
    
    if (sub?.follow && her.length) { const ownerAt = s.lastOwner; setTimeout(() => follow(ownerAt).catch((err) => log('潛意識接話沒看成：', String(err?.message ?? err).slice(0, 120))), SUB.followMs).unref?.() }
    return { ok: true, said: her.length, note: her.length ? '' : '她這次沒說話。' }
  }

  
  function subQuota() {
    const today = dayKey(now())
    if (s.subDay !== today) { s.subDay = today; s.subCount = 0 }
    if (s.subCount >= setting('subDailyMax')) return false 
    s.subCount += 1
    return true
  }

  
  
  function talkRows(withWake = false) {
    try { return fs.readFileSync(talkFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((r) => r?.kind === 'say' || (withWake && r?.kind === 'wake' && r.her?.length)) } catch { return [] }
  }

  
  function ownerElsewhere(since) {
    if (!groupLogFile) return ''
    const rows = []
    try { for (const l of fs.readFileSync(groupLogFile, 'utf8').split('\n')) { if (!l.includes('"星夢"')) continue; try { const r = JSON.parse(l); if (!r.mine && r.speaker === '星夢' && Date.parse(r.at) > since) rows.push(r) } catch { /* 公開版省略內部註記 */ } } } catch { return '' }
    return rows.slice(-3).map((r) => `[${new Date(r.at).toTimeString().slice(0, 5)}]（${r.place || '群組'}）星夢：${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 60)}`).join('\n')
  }

  
  
  
  let typedAt = 0
  let typingTold = 0 
  
  function typing() { typedAt = now().getTime() }
  
  const typingWait = (since, t) => (typedAt > since ? Math.max(0, typedAt + SUB.followMs - t) : 0)

  
  async function follow(ownerAt) {
    const t = now()
    if (!isOn('mech:follow')) return { woke: false, why: '主人關掉了' }
    
    
    if (s.lastOwner !== ownerAt) return { woke: false, why: '星夢又說話了' }
    const typed = typingWait(ownerAt, t.getTime())
    if (typed > 0) { 
      if (typingTold !== ownerAt) { typingTold = ownerAt; log('潛意識：他還在打字，話口等他停了再看') }
      setTimeout(() => follow(ownerAt).catch((err) => log('潛意識接話沒看成：', String(err?.message ?? err).slice(0, 120))), typed).unref?.()
      return { woke: false, why: '他在打字' }
    }
    if (s.running && t.getTime() - s.runningSince < WAKE.stuckMs) return { woke: false, why: '她正在說話' }
    const [qFrom, qTo] = WAKE.freeQuietHours
    if (t.getHours() >= qFrom && t.getHours() < qTo) return { woke: false, why: '她說這段不要叫' }
    if (s.followFor === ownerAt) return { woke: false, why: '這則看過了' }
    
    
    if (String(talkRows().at(-1)?.me ?? '').startsWith('（語音頻道')) return { woke: false, why: '語音頻道那輪' }
    if (!subQuota()) return { woke: false, why: '今天問滿了' }
    s.followFor = ownerAt; save()
    const j = await sub.follow(talkRows(true).slice(-SUB.rounds), undefined, { elsewhere: ownerElsewhere(ownerAt), quietMs: t.getTime() - ownerAt })
    if (!j?.open || s.lastOwner !== ownerAt) { log(`潛意識：${j ? '沒有話口' : '判斷不了'}，不叫她`); return { woke: false, why: j ? '沒有話口' : '判斷不了' } } 
    log('潛意識：有話口，叫她看一眼')
    
    const told = followText(j.facts, t.getTime() - ownerAt, isOn('mech:followcount') ? againCount(talkRows(true), t.getTime()) : null) + restNote()
    
    await wakeWith(isOn('mech:followpace') ? withPace(told, paceOf(talkRows(), t.getTime())) : told, { sub: 'follow' })
    return { woke: true, why: '' }
  }

  
  
  async function selfFollow(sentAt) {
    const t = now()
    if (!isOn('mech:follow')) return { woke: false, why: '主人關掉了' }
    if (restNow(s, t.getTime())) return { woke: false, why: '她在休息' }
    if ((s.lastOwner ?? 0) > sentAt) return { woke: false, why: '星夢說話了' }
    const typed = typingWait(sentAt, t.getTime())
    if (typed > 0) { setTimeout(() => selfFollow(sentAt).catch((err) => log('潛意識看她自己的話口沒看成：', String(err?.message ?? err).slice(0, 120))), typed).unref?.(); return { woke: false, why: '他在打字' } } 
    if ((s.lastWake ?? 0) > sentAt || s.running) return { woke: false, why: '她又醒過了' }
    const [qFrom, qTo] = WAKE.freeQuietHours
    if (t.getHours() >= qFrom && t.getHours() < qTo) return { woke: false, why: '她說這段不要叫' }
    if (s.selfFollowFor === sentAt) return { woke: false, why: '看過了' }
    if (!subQuota()) return { woke: false, why: '今天問滿了' }
    s.selfFollowFor = sentAt
    const j = await sub.follow(talkRows(true).slice(-SUB.rounds), undefined, { self: true, elsewhere: ownerElsewhere(sentAt), quietMs: t.getTime() - sentAt })
    if (!j?.open || (s.lastOwner ?? 0) > sentAt || (s.lastWake ?? 0) > sentAt) return { woke: false, why: j ? '沒有話口' : '判斷不了' }
    log('潛意識：她自己傳的話有話口，叫她看一眼')
    await wakeWith(selfFollowText(j.facts, t.getTime() - sentAt), { sub: 'follow' })
    return { woke: true, why: '' }
  }
  
  function laterSelfFollow(her) {
    if (!sub?.follow || !her?.length) return
    const sentAt = now().getTime()
    setTimeout(() => selfFollow(sentAt).catch((err) => log('潛意識看她自己的話口沒看成：', String(err?.message ?? err).slice(0, 120))), SUB.selfFollowMs).unref?.()
  }

  
  
  function lookedBack(t) {
    try { return lookBackFor(t, { dir: path.dirname(stateFile), home: dir }) } catch { return '' }
  }

  
  function thoughtsToday(t) {
    if (t.getHours() < 21 && t.getHours() >= WAKE.freeQuietHours[0]) return null
    const start = new Date(t); if (t.getHours() < WAKE.freeQuietHours[0]) start.setDate(start.getDate() - 1); start.setHours(0, 0, 0, 0)
    try { return fs.readdirSync(path.join(dir, 'thoughts')).filter((f) => f.endsWith('.md') && fs.statSync(path.join(dir, 'thoughts', f)).mtimeMs >= start.getTime()).length } catch { return 0 }
  }

  
  
  
  function fragmentsToTell(t) {
    const n = fragmentCount(path.join(dir, 'live', 'memories.json'))
    if (n < MERGE.min || s.mergeTold === dayKey(t)) return 0
    s.mergeTold = dayKey(t) 
    return n
  }

  
  function unsummarized() {
    let newest = 0
    try { for (const f of fs.readdirSync(path.join(dir, 'thoughts'))) newest = Math.max(newest, fs.statSync(path.join(dir, 'thoughts', f)).mtimeMs) } catch { /* 公開版省略內部註記 */ }
    let rows = []
    try { rows = fs.readFileSync(talkFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { /* 公開版省略內部註記 */ }
    let groupRows = []
    if (groupLogFile) try { groupRows = fs.readFileSync(groupLogFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { /* 公開版省略內部註記 */ }
    return { fresh: rows.filter((r) => r.kind === 'say' && Date.parse(r.at) > newest), group: groupTalk(groupRows, newest), newest }
  }

  
  async function backlogCount() {
    try {
      const { fresh, group, newest } = unsummarized()
      const since = Math.max(newest, s.thoughtsToldAt) 
      const mineAfter = group.reduce((n, g) => n + (Date.parse(g.at) > since ? g.mine : 0), 0)
      if (fresh.filter((r) => Date.parse(r.at) > since).length + mineAfter < WAKE.thoughtEvery) return { backlog: 0, groupBacklog: 0 }
      await writeRelated(dir, [...fresh, ...group], embed)
      s.thoughtsToldAt = Math.max(...[...fresh, ...group].map((r) => Date.parse(r.at)))
      return { backlog: fresh.length, groupBacklog: group.reduce((n, g) => n + g.mine, 0) }
    } catch (err) { log('對話紀錄沒整理成：', String(err?.message ?? err).slice(0, 120)); return { backlog: 0, groupBacklog: 0 } } 
  }

  
  
  let dreaming = false
  function startDream(t) {
    const r = restNow(s, t.getTime())
    if (!dream || dreaming || !r || s.dreamFor === r.from || t.getTime() - r.from < dreamAfterMs) return
    dreaming = true; s.dreamFor = r.from; save()
    Promise.resolve().then(() => dream(t)).then((d) => { if (d?.rel) { s.dreamt = d; save(); log('她做了一個夢：', d.rel) } }).catch((err) => log('夢沒做成：', String(err?.message ?? err).slice(0, 120))).finally(() => { dreaming = false })
  }
  
  function dreamNote() {
    const d = s.dreamt
    if (!d) return ''
    s.dreamt = null; trySave()
    return `\n你 ${clockStamp(new Date(d.at))} 休息的時候做了一個夢（潛意識把這兩天的片段拼起來的，不是真的發生過），寫在 ${d.rel}，用 my_files 讀得到。`
  }

  async function tick() {
    const t = now()
    if (s.wakeDay !== dayKey(t)) { s.wakeDay = dayKey(t); s.wakesToday = 0; s.freeToday = 0 }
    const gone = s.pending.filter((p) => p.at <= t.getTime() && p.rings >= WAKE.remindMax) 
    if (gone.length) { s.pending = s.pending.filter((p) => !gone.includes(p)); s.dropped.push(...gone.map(({ id, note }) => ({ id, note }))); save() }
    if (s.afterChat && t.getTime() - (s.lastOwner ?? 0) >= WAKE.ownerQuietMs) s.ownerGroupAt = ownerGroupAt() 
    const due = wakeDue(s, t)
    startDream(t)
    
    if (due.ok && due.free && !isOn('mech:free')) return { woke: false, why: '主人暫時關掉自己玩' }
    if (due.ok && !due.alarms && !due.free && !due.nudge && !due.restEnd && !isOn('mech:afterChat')) { s.afterChat = false; save(); return { woke: false, why: '主人關掉聊完醒一次' } }
    
    if (!due.ok && due.why === '剛醒過' && sub?.urge) { const u = await urge(t); if (u.woke) return u }
    
    if (!due.ok && sub?.recall && ['星夢剛說過話', '剛醒過', '今天的自由時間用完了'].includes(due.why)) { const r = await recollect(t); if (r.woke) return r }
    if (!due.ok) return { woke: false, why: due.why }
    const sid = await session()
    const agent = await liveAgent(sc, sid)
    const fired = due.alarms ?? []
    
    const rested = s.rest && t.getTime() >= s.rest.until ? endRest() : null
    s.running = true; s.runningSince = now().getTime() 
    s.alarms = afterRing(s.alarms, fired, t.getTime()) 
    s.pending = remindLater(s.pending, fired, t.getTime()) 
    const text = wakeText(t, { alarms: fired, left: s.alarms, lastOwner: s.lastOwner, ...sinceOwner(), ...(groupInBoard() ? { thread: '' } : {}) /* 公開版省略內部註記 */, ...(await backlogCount()), nudge: Boolean(due.nudge), dropped: s.dropped, thoughtsToday: thoughtsToday(t), lookBack: lookedBack(t), fragments: fragmentsToTell(t) /* 公開版省略內部註記 */, lastFree: due.free && s.freeToday + 1 >= WAKE.freeDailyMax ? s.freeToday + 1 : 0 }) + (rested ? `\n${rested.forced ? '星夢在工作台讓你休息到' : `你 ${clockStamp(new Date(rested.from))} 說要休息到`} ${clockStamp(new Date(rested.until))}，時間到了，休息結束。${rested.held}` : restNote(t.getTime())) + dreamNote() + wakeFacts(s.lastWake, Boolean(rested?.publicOnly)) + (due.free ? freeNote() : '') + mood()
    s.dropped = [] 
    const her = []
    const turn = { her }
    wakeHer = turn
    
    const l = listen(sid, wakeDelivery(turn))
    Object.assign(s, { lastWake: t.getTime(), wakesToday: s.wakesToday + 1, afterChat: due.alarms || due.restEnd ? s.afterChat : false })
    if (due.free) s.freeToday += 1
    if (due.nudge) s.nudge = null
    s.rounds += 1; trySave()
    try {
      agent.followup({ id: `xiaxi-wake-${randomUUID()}`, role: 'user', content: [{ type: 'text', text }], source: { kind: WAKE_SOURCE, ...(rested?.publicOnly && { publicOnly: true }) } })
      await l.done
    } finally { l.stop(); if (wakeHer === turn) wakeHer = null; s.running = false; s.lastActivity = now().getTime() }
    note({ kind: 'wake', ...(fired.length ? { alarm: fired.map((a) => a.note).filter(Boolean).join('／') } : {}), her, saidAt: turn.saidAt ?? null })
    laterSelfFollow(her)
    return { woke: true, why: '' }
  }

  
  
  async function wakeWith(text, { sub: kind, count = false, why = '', publicOnly = false } = {}) {
    
    
    
    
    if (!groupInBoard()) try {
      const rows = groupLogFile ? fs.readFileSync(groupLogFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
      for (const th of [ownerSaid(rows, now().getTime()), groupThread(rows, now().getTime())]) if (th && !String(text).includes(th)) text = `${text}\n${th}`
    } catch { /* 公開版省略內部註記 */ }
    const sid = await session()
    const agent = await liveAgent(sc, sid)
    
    
    const busy = s.running
    s.running = true; s.runningSince = now().getTime()
    const her = []
    const turn = { her }
    wakeHer = turn
    const mine = seenText(sid, text)
    const l = listen(sid, wakeDelivery(turn), () => !busy || mine.heard())
    if (count) { s.lastWake = now().getTime(); s.wakesToday += 1; s.rounds += 1 }
    trySave()
    try {
      agent.followup({ id: `xiaxi-sub-${randomUUID()}`, role: 'user', content: [{ type: 'text', text }], source: { kind: WAKE_SOURCE, ...(['follow', 'urge', 'recall'].includes(kind) && { casual: true }), ...((publicOnly || kind === 'mc' || kind === 'au') && { publicOnly: true }) } })
      await l.done
    } finally { l.stop(); mine.off(); if (wakeHer === turn) wakeHer = null; s.running = false; s.lastActivity = now().getTime() }
    note({ kind: 'wake', sub: kind, ...(why ? { why: String(why).slice(0, 400) } : {}), her, saidAt: turn.saidAt ?? null })
    return her
  }

  
  async function urge(t) {
    if (!isOn('mech:urge')) return { woke: false, why: '主人關掉了' }
    if (t.getTime() - (s.lastWake ?? 0) < SUB.urgeGapMs) return { woke: false, why: '剛醒過' }
    if (t.getTime() - s.urgeCheckAt < SUB.urgeEveryMs) return { woke: false, why: '剛看過' }
    if (!subQuota()) return { woke: false, why: '今天問滿了' }
    s.urgeCheckAt = t.getTime(); save()
    
    
    const waiting = sinceOwner().unanswered
    if (waiting && t.getTime() - waiting.last < SUB.urgeWaitMs) return { woke: false, why: '她主動傳的他還沒回' }
    const start = new Date(t); start.setHours(0, 0, 0, 0)
    const ownerBefore = s.lastOwner
    
    
    const j = await sub.urge({ rows: talkRows(true).filter((r) => Date.parse(r.at) >= start.getTime()).slice(-SUB.urgeRounds), mood: mood(), now: t, lastOwner: s.lastOwner })
    if (!j?.wake || s.lastOwner !== ownerBefore) return { woke: false, why: j ? '沒有理由' : '判斷不了' }
    log(`潛意識：有理由開口（${String(j.facts).slice(0, 80)}），叫她看一眼`)
    s.freeToday += 1 
    
    
    
    const { lastWords } = sinceOwner()
    const fact = s.lastOwner ? `星夢上次傳訊息是 ${howLong(t.getTime() - s.lastOwner)}前${lastWords ? `，他最後說的是：「${lastWords}」` : ''}。` : '星夢還沒傳過訊息。'
    laterSelfFollow(await wakeWith(urgeText(fact, t) + mood(), { sub: 'urge', count: true }))
    return { woke: true, why: '' }
  }

  
  
  
  async function recollect(t) {
    if (!isOn('mech:associate')) return { woke: false, why: '主人關掉了' }
    if (t.getHours() >= ASSOC.quietHours[0] && t.getHours() < ASSOC.quietHours[1]) return { woke: false, why: '半夜不叫' }
    const at = t.getTime()
    if (at - (s.lastOwner ?? 0) > ASSOC.chatWithinMs) return { woke: false, why: '星夢一陣子沒來' }
    if (at - s.lastActivity < ASSOC.quietMs) return { woke: false, why: '剛有動靜' }
    if (at - (s.recallAt ?? 0) < ASSOC.everyMs) return { woke: false, why: '剛看過' }
    
    if (s.recallFor === s.lastOwner) return { woke: false, why: '這段想起過了' }
    if (s.recallDay !== dayKey(t)) { s.recallDay = dayKey(t); s.recallCount = 0 }
    if (s.recallCount >= ASSOC.dailyMax) return { woke: false, why: '今天想起夠多次了' }
    if (!subQuota()) return { woke: false, why: '今天問滿了' }
    s.recallAt = at; save()
    const ownerBefore = s.lastOwner
    
    
    const fact = await sub.recall(talkRows(true).filter((r) => at - (Date.parse(r.at) || Number(r.at) || 0) <= ASSOC.chatWithinMs).slice(-SUB.urgeRounds))
    if (!fact || s.lastOwner !== ownerBefore) return { woke: false, why: fact ? '星夢又說話了' : '沒想起什麼' }
    s.recallCount += 1; s.recallFor = ownerBefore; save()
    log('潛意識：她突然想起以前的事，叫她看一眼')
    laterSelfFollow(await wakeWith(`（潛意識：${fact}）\n（你直接寫的字會傳給他；不想說就不用說話。）${mood()}`, { sub: 'recall', why: fact }))
    return { woke: true, why: '' }
  }

  
  
  
  const HELD_MAX = 20 
  
  
  const heldText = (held = []) => {
    const groups = []
    for (const h of held) { const g = groups.find((x) => x.sub === h.sub && x.text === h.text); if (g) { g.n++; g.last = h.at } else groups.push({ ...h, n: 1, last: h.at }) }
    const hm = (t) => new Date(t).toTimeString().slice(0, 5)
    return groups.length ? `\n休息時留著沒給你看的 ${groups.length} 件：\n${groups.map((h) => `【${clockStamp(new Date(h.at))}・${h.sub === 'mc' ? 'Minecraft' : h.sub === 'au' ? 'Among Us' : '小弟'}】${h.text}${h.n > 1 ? `（${hm(h.at)}～${hm(h.last)} 同一件來了 ${h.n} 次）` : ''}`).join('\n')}` : ''
  }
  
  function saveRest(rest, lastRest = s.lastRest) {
    const before = s.rest, previous = s.lastRest
    s.rest = rest
    s.lastRest = lastRest
    try { save() } catch (err) {
      s.rest = before
      s.lastRest = previous
      throw err
    }
  }
  
  function endRest(by) {
    if (!s.rest) return null
    const { id, from, until, held, forced } = s.rest
    saveRest(null, { from, to: Math.min(now().getTime(), until), ...(forced && { forced }), ...(by && { by }) })
    
    return { id, from, until, ...(forced && { forced }), held: heldText(held), publicOnly: held?.some(h => h.sub === 'mc' || h.sub === 'au') }
  }
  
  
  
  function restNote(t = now().getTime()) {
    const r = restNow(s, t)
    return r ? `\n\n（${r.forced ? '星夢在工作台讓你' : '你說要'}休息到 ${clockStamp(new Date(r.until))}，現在還沒到：這段時間程式不會自己叫醒你，群組的話都先不給你看（星夢在群裡叫你也一樣，私訊照常），小弟回報和 Minecraft 的事留到你醒來（你自己叫的翻唱量好、唱好照樣告訴你）${r.held?.length ? `（現在留著 ${r.held.length} 件）` : ''}。${r.forced ? '只有星夢能提早結束這次休息。' : '要提早結束用 alarm 的 end_rest。'}）` : ''
  }
  
  
  function restFor({ until, minutes } = {}) {
    if (s.rest?.forced) return forcedRestReason()
    const t = now()
    const m = minutes === undefined || minutes === null || minutes === '' ? null : Number(minutes)
    if (m !== null && !Number.isFinite(m)) return { ok: false, note: 'minutes 要是數字（休息幾分鐘）。' }
    const d = m !== null ? new Date(t.getTime() + m * 60_000) : parseAlarm(until, t)
    if (!d) return { ok: false, note: '要給 until（休息到幾點，「15:30」或「2026-11-18 15:30」）或 minutes（休息幾分鐘）。' }
    const gap = d.getTime() - t.getTime()
    if (gap < WAKE.alarmMinMs) return { ok: false, note: '最少休息 10 分鐘。' }
    if (gap > WAKE.restMaxMs) return { ok: false, note: '最多休息 24 小時。' }
    saveRest({ from: t.getTime(), until: d.getTime(), held: s.rest?.held ?? [] }) 
    return { ok: true, note: `從現在休息到 ${clockStamp(d)}：程式不會自己叫醒你，群組的話都先不給你看（記在群組紀錄裡；星夢在群裡叫你也一樣，私訊照常），小弟回報和 Minecraft 的事留到你醒來（你自己叫的翻唱量好、唱好照樣告訴你）；時間到程式叫醒你一次；星夢找你照樣給你看，你排的鬧鐘照樣響。要提早結束用 end_rest。` }
  }

  
  function forcedRestReason() {
    return { ok: false, note: restNow(s, now().getTime()) ? '這次休息由星夢在工作台設定，只有他能提早結束。' : '休息時間已到，程式還在整理留著的事。' }
  }

  
  function ownerStartRest(input) {
    const minutes = input?.minutes
    if (!Number.isInteger(minutes) || minutes < WAKE.alarmMinMs / 60_000 || minutes > WAKE.restMaxMs / 60_000)
      return { ok: false, invalid: true, note: '休息時間請填 10 到 1440 之間的整數分鐘。' }
    if (s.rest) return { ok: false, note: '已有一段休息尚未結束或結算，請查看工作台目前的狀態。' }
    const from = now().getTime(), until = from + minutes * 60_000
    saveRest({ from, until, held: [], forced: true })
    return { ok: true, note: `已開始強制休息，休息到 ${clockStamp(new Date(until))}。原有鬧鐘照常。` }
  }

  
  function ownerEndRest(input) {
    const active = restNow(s, now().getTime())
    if (!active) return { ok: false, note: '目前沒有尚未到期的休息。' }
    if (active.from !== input?.from || active.until !== input?.until) return { ok: false, note: '休息時間已經變更，請查看新的時間。' }
    const r = endRest('owner')
    if (r.held) {
      const text = '星夢在工作台提早結束了你的休息。下面留著的事寫的是那時候的情況，現在可能已經變了。' + r.held
      wakeWith(text, { sub: 'rest', publicOnly: r.publicOnly }).catch(() => log('休息已結束，留著的事沒交給她。'))
    }
    return { ok: true, note: '已結束這次休息，原有鬧鐘照常。' }
  }

  
  function stopRest() {
    if (s.rest?.forced) return forcedRestReason()
    const r = endRest()
    
    return r ? { ok: true, note: `休息結束了（你排的鬧鐘照樣響）。${r.held ? '下面留著的事寫的是那時候的情況（看前面的時間），現在可能已經變了。' : ''}${r.held}` } : { ok: false, note: '你現在沒有在休息。' }
  }

  
  function addAlarm(at, noteText = '', every = 0, from = '') {
    const t = now()
    const d = parseAlarm(at, t)
    if (!d) return { ok: false, note: '時間看不懂，寫成「16:00」或「2026-11-09 08:30」。' }
    const gap = d.getTime() - t.getTime()
    if (gap < WAKE.alarmMinMs) return { ok: false, note: '最近只能排在 10 分鐘以後。' }
    if (gap > WAKE.alarmMaxMs) return { ok: false, note: '最遠只能排在 7 天內。' }
    const h = every === undefined || every === null || every === '' ? 0 : Number(every)
    if (h && (!Number.isInteger(h) || h < 1 || h > 168)) return { ok: false, note: 'every_hours 要是 1 到 168 的整數。' }
    if (s.alarms.length >= WAKE.alarmsMax) return { ok: false, note: `最多排 ${WAKE.alarmsMax} 個，先取消幾個。` }
    const id = Math.max(0, ...s.alarms.map((a) => a.id), ...s.pending.map((a) => a.id)) + 1
    s.alarms.push({ id, at: d.getTime(), note: String(noteText ?? '').trim().slice(0, 300), setAt: t.getTime(), ...(h ? { every: h } : {}), ...(from ? { from: String(from).slice(0, 60) } : {}) })
    const handled = s.pending.map((p) => `#${p.id}`) 
    s.pending = []
    save()
    return { ok: true, note: `排好了（#${id}）：${clockStamp(d)}${h ? `，之後每 ${h} 小時一次` : ''}。現在排著 ${s.alarms.length} 個。${handled.length ? `響過還沒處理的 ${handled.join('、')} 算處理了，不再提醒。` : ''}` }
  }

  
  function listAlarms() {
    const rows = [...s.alarms].sort((a, b) => a.at - b.at).map((a) => `#${a.id} ${clockStamp(new Date(a.at))}${a.every ? `（每 ${a.every} 小時）` : ''}${a.note ? `：${a.note}` : ''}`)
    rows.push(...s.pending.map((p) => `#${p.id} ${clockStamp(new Date(p.rang))} 響過，等你決定；${clockStamp(new Date(p.at))} 再提醒你${p.note ? `：${p.note}` : ''}`))
    
    const r = restNow(s, now().getTime())
    return { ok: true, note: [r?.forced ? `星夢在工作台讓你休息到 ${clockStamp(new Date(r.until))}，只有他能提早結束。` : r ? `你在休息，到 ${clockStamp(new Date(r.until))}（end_rest 可以提早結束）。` : '', rows.length ? rows.join('\n') : r ? '鬧鐘一個都沒排。' : '現在什麼都沒排。'].filter(Boolean).join('\n') }
  }

  
  function cancelAlarm(id) {
    const n = s.alarms.length + s.pending.length
    s.alarms = s.alarms.filter((a) => a.id !== Number(id))
    s.pending = s.pending.filter((a) => a.id !== Number(id)) 
    if (s.alarms.length + s.pending.length === n) return { ok: false, note: `沒有 #${id}。` }
    save()
    return { ok: true, note: `#${id} 取消了。現在排著 ${s.alarms.length} 個。` }
  }

  
  const offActivity = ctx.on?.('session/event', (session, event) => {
    if ((session?.header?.id ?? session?.id) !== s.sessionId) return
    s.lastActivity = now().getTime()
    if (!s.sessionAt && Number(session?.header?.createdAt) > 0) { s.sessionAt = Number(session.header.createdAt); save() } 
    const n = contextTokens(event)
    if (n) { s.ctxTokens = n; save() }
    if (event?.type === 'turn/start') { s.running = true; s.runningSince = now().getTime() }
    if (event?.type === 'turn/end') s.running = false
  })

  
  const nudge = (idleMin = 0) => { s.nudge = { at: now().getTime(), idleMin }; return true }

  
  const speak = (text, quote, extra) => live(text, quote, extra)
  
  const recent = new Map()
  
  
  
  
  
  let wakeHer = null, sayHer = null
  
  function answered(turn) {
    const at = now()
    turn.saidAt = at.toISOString()
    sc.answered?.(at.getTime())
  }
  
  function out(text, extra, noted = false, turn = noted ? null : extra?.audio ? sayHer ?? wakeHer : wakeHer) {
    const t = String(text ?? '').trim()
    const at = now().getTime()
    for (const [k, v] of recent) if (at - v > 120_000) recent.delete(k)
    
    if ((extra?.audio || extra?.face) && turn?.via) extra = { ...extra, via: turn.via, ...qqAccount(turn.via, turn.account) }
    const key = `${extra?.account ? 'qq:' + extra.account + ':' : ''}${extra?.face ? 'face:' + extra.face.no + ':' : ''}${extra?.voice ? 'voice:' : ''}${extra?.audio ? `audio:${extra.audio}:` : ''}${t}`
    if (recent.has(key)) return { ok: true, duplicate:true, note: '這句剛剛傳過了。' }
    const result = send(t, extra)
    if (!result?.ok) return result
    recent.set(key, at)
    
    if (!noted) turn?.her.push(extra?.audio ? `（用 sing 發了歌檔「${path.basename(extra.audio)}」${t ? `，附的話：${t}` : ''}）` : t) 
    if (turn) answered(turn)
    return result
  }

  
  
  
  
  
  const tell = (text, sub = 'helper', since = 0) => {
    const r = restNow(s, now().getTime())
    if (!r || since >= r.from) return wakeWith(text, { sub })
    r.held = [...(r.held ?? []), { at: now().getTime(), sub, text: String(text ?? '').slice(0, 2000) }].slice(-HELD_MAX); save()
    return Promise.resolve([])
  }

  return { reserveSay, say, speak, out, nudge, tick, follow, selfFollow, typing, tell, addAlarm, listAlarms, cancelAlarm, restNote, stopRest, ownerStartRest, ownerEndRest, restFor, state: s, dispose: () => { try { offActivity?.() } catch { /* 公開版省略內部註記 */ } } }
}






export function restTool(call, { groupSession = () => '' } = {}) {
  return {
    name: 'rest',
    description: '休息：從現在休息到你給的時間（until 寫休息到幾點，或 minutes 寫休息幾分鐘；最少 10 分鐘、最多 24 小時），跟鬧鐘無關。休息時程式不會自己叫醒你，群組的話都先不給你看（記在群組紀錄裡，誰叫到你都一樣，星夢在群裡叫你也是；私訊照常），小弟回報和 Minecraft 的事留到你醒來（你自己叫的翻唱量好、唱好照樣告訴你）；時間到程式叫醒你一次；星夢私訊找你照樣叫醒你。action=rest 開始休息；action=end_rest 提早結束。要不要休息、休息多久你決定。',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['rest', 'end_rest'] }, until: { type: 'string', description: 'rest 用：休息到幾點，「15:30」（今天，過了就是明天）或「2026-11-18 15:30」。' }, minutes: { type: 'integer', minimum: 10, maximum: 1440, description: 'rest 用：休息幾分鐘（跟 until 給一個就好）。' } }, required: ['action'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[沒做成：${out.note}]` }],
    },
    async execute(args = {}, exec) {
      const sid = exec?.agent?.session?.header?.id
      if (!sid || sid !== groupSession()) return { ok: false, note: '這個工具只給群組那段用；私訊那段用 alarm。' }
      if (!['rest', 'end_rest'].includes(args.action)) return { ok: false, note: 'action 要是 rest 或 end_rest。' }
      try { return await call({ action: args.action, ...(args.until !== undefined ? { until: args.until } : {}), ...(args.minutes !== undefined ? { minutes: args.minutes } : {}) }) } catch (err) { return { ok: false, note: `私訊那邊（你的程式）叫不到，這次沒做成：${String(err?.message ?? err).slice(0, 80)}` } }
    },
  }
}




export function alarmTool(home, { groupSession = () => '', ownerAsked = null, placeOf = () => '' } = {}) {
  return {
    name: 'alarm',
    ownerAsked, 
    description: (ownerAsked ? (s) => `${s}群組這邊：只有星夢本人在這一批叫你的時候能用；到點是在私訊那邊叫醒你、把那句話拿給你看，不是在群裡說。` : (s) => s)('替自己排時間：到點、你閒著的時候，會把你留的那句話拿給你看。可以排好幾個，也可以設成每隔幾小時一次，只排一次的響過會先留著等你決定：要做就排一個新的再去做（排了新的就算處理了），不做就 cancel 那個編號；兩樣都沒做，30 分鐘後再提醒你，提醒 3 次還沒處理就刪掉。action=add 加一個（at、note，要重複就加 every_hours）；action=list 看排了哪些；action=cancel 加 id 取消。action=rest 是休息，跟鬧鐘分開：until 寫休息到幾點或 minutes 寫休息幾分鐘（最少 10 分鐘、最多 24 小時），這段時間程式不會自己叫醒你、群組的話都先不給你看（記在群組紀錄裡；星夢在群裡叫你也一樣，私訊照常）、小弟回報和 Minecraft 的事留到你醒來（你自己叫的翻唱量好、唱好照樣告訴你），星夢找你和你排的鬧鐘照舊，時間到程式叫醒你一次；action=end_rest 提早結束休息。除了有人找你、星夢聊完走開時醒那一次，你只會在自己排的時間醒；沒排就一直停著，要不要排、排幾點你決定。'),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'list', 'cancel', 'rest', 'end_rest'] },
        at: { type: 'string', description: 'add 用：「16:00」（今天，過了就是明天）或「2026-11-09 08:30」。最近 10 分鐘後，最遠 7 天內。' },
        note: { type: 'string', maxLength: 300, description: 'add 用：到時候想讓自己看到的一句話。' },
        every_hours: { type: 'integer', minimum: 1, maximum: 168, description: 'add 用：每隔幾小時再響一次（24 就是每天）。不給就只響一次。' },
        id: { type: 'integer', description: 'cancel 用：要取消的編號。' },
        until: { type: 'string', description: 'rest 用：休息到幾點，「15:30」（今天，過了就是明天）或「2026-11-18 15:30」。' },
        minutes: { type: 'integer', minimum: 10, maximum: 1440, description: 'rest 用：休息幾分鐘（跟 until 給一個就好）。' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[沒排成：${out.note}]` }],
    },
    async execute(args = {}, exec) {
      try {
        const sid = exec?.agent?.session?.header?.id
        const inGroup = Boolean(sid) && sid === groupSession()
        if (!sid || (inGroup && !ownerAsked?.(exec))) return { ok: false, note: inGroup && ownerAsked ? '群組這邊只有星夢本人在這一批叫你的時候才能排時間；這一批不是他叫你的，沒排。' : '群組那段不能排時間，要在私訊那段排。' }
        if (args.action === 'list') return home.listAlarms()
        if (args.action === 'cancel') return home.cancelAlarm(args.id)
        if (args.action === 'add') return home.addAlarm(args.at, args.note, args.every_hours, inGroup ? placeOf(exec) : '')
        if (args.action === 'rest') return home.restFor({ until: args.until, minutes: args.minutes })
        if (args.action === 'end_rest') return home.stopRest()
        return { ok: false, note: 'action 要是 add、list、cancel、rest 或 end_rest。' }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 120) } }
    },
  }
}
