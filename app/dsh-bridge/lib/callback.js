








import fs from 'node:fs'
import { cardFixes, queryTerms, talkFlat, topicTerms } from './recall.js'
import { chatCount, ownerRoomChat, roomChat } from './chatlog.js'
import { heardName } from './group.js'
import { newWords, otherWanwan } from './group-focus.js'
import { chooseEvent, conflictsWithEvent, eventCue, stripEventNotes } from './owner-event.js'
import { QUOTE_HEAD } from './fix-focus.js'
import { toTw } from './tw.js'






export const CALLBACK = { withinMs: 6 * 3600_000, skipMs: 120_000, run: 3, extra: 4, rare: 300, units: 2, chars: 200, line: 60, own: 5, reach: 300, gapMs: 180_000, key: 10, ask: 600, lookups: 4, cacheMs: 6 * 3600_000 }


const plain = (t) => String(t ?? '')
  .replace(/（回覆 [^\n]{0,200}?那則「[^\n]*?」[^（）\n]*）/g, ' ')
  .replace(/（他回覆的那則的圖[^）\n]*）?|（你們這一串在講的圖[^）\n]*）?|（傳了[^）\n]*）?/g, ' ')
  .replace(/\[(?:表情|圖片|图片|動畫表情|动画表情|語音|语音|影片|视频|檔案|文件)[^\]\n]*\]/g, ' ') 
  .replace(/\S*[\\/]pics[\\/]\S+/g, ' ')
  .replace(/@\S+/g, ' ')
  .replace(/\s+/g, ' ').trim()

const bare = (t) => String(t ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

const nameWords = (name) => (toTw(String(name ?? '')).toLowerCase().match(/\p{Script=Han}+|[a-z0-9]+/gu) ?? []).flatMap((run) => { const c = [...run]; return /^[a-z0-9]/.test(run) ? [run] : c.slice(1).map((x, i) => c[i] + x) })

function sharedRun(a, b) {
  const x = [...a], y = [...b]
  let best = 0, end = 0, prev = new Uint16Array(y.length + 1)
  for (let i = 1; i <= x.length; i += 1) {
    const cur = new Uint16Array(y.length + 1)
    for (let j = 1; j <= y.length; j += 1) if (x[i - 1] === y[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) { best = cur[j]; end = i } }
    prev = cur
  }
  return x.slice(end - best, end).join('')
}




const HEAD = /^（回覆\s*(.+?)那則(?:「([^\n]*?)」)?(?:，[^）\n]*)?）\s*/u
const MAYBE = /[@＠]你|^（回覆\s*你那則|晚晚|汀晚/u 
function toHer(t) {
  if (!MAYBE.test(t)) return false
  const head = HEAD.exec(t), body = t.slice(head?.[0].length ?? 0)
  if (head?.[1] === '你' || /[@＠]你(?=$|[\s，。！？、：,!?;；])/u.test(body)) return true
  return /晚晚|汀晚/.test(newWords(t)) && !otherWanwan({ text: t })
}

const targetNo = (r) => Number(r.replyNo || (!r.inferred && r.re?.no)) || 0

const isPart = (r) => Boolean(r.mine && r.part && !r.replyNo)

const repliesTo = (r, q) => targetNo(r) === Number(q.no) && (Boolean(r.replyNo) || !r.re?.who || r.re.who === q.speaker)

function answerOf(rows, i) {
  let s = i
  while (isPart(rows[s])) { let k = s - 1; while (k >= 0 && !rows[k].mine) k -= 1; if (k < 0) break; s = k }
  while (s > 0 && rows[s - 1].mine && !targetNo(rows[s]) && !isPart(rows[s])) s -= 1
  const seg = [s]
  for (let k = s + 1; k < rows.length && seg.length < CALLBACK.own && rows[k].at - rows[seg.at(-1)].at <= CALLBACK.gapMs; k += 1) {
    if (!rows[k].mine) continue
    if (isPart(rows[k]) || (rows[k - 1].mine && !targetNo(rows[k]))) seg.push(k)
    else break
  }
  return seg
}


function corrected(rows, seg) {
  if (!seg.length) return false
  const answer = seg.map((k) => rows[k].text).join(' '), mine = new Set(seg), end = seg.at(-1)
  for (let k = seg[0] + 1; k < rows.length && rows[k].at - rows[end].at <= CALLBACK.gapMs; k += 1) {
    if (rows[k].mine) continue
    if ((mine.has(k - 1) || /^（回覆 你那則「/u.test(rows[k].text)) && cardFixes(`對方：\n我：${answer}（接著）對方：${rows[k].text}`).length) return true
  }
  return false
}

const shown = (t) => {
  const x = talkFlat(t).replace(/（回覆\s*你那則(?:「[^」]*」)?[^）]*）\s*/g, '（回覆 你）').replace(/（回覆 (.+?)那則(?:「[^」]*」)?[^）]*）\s*/g, '（回覆 $1）').replace(/@你\s*/g, '').trim(), c = [...x]
  return c.length > CALLBACK.line ? `${c.slice(0, CALLBACK.line).join('')}…` : x
}

const lineOf = (l, now) => {
  const d = new Date(l.at), p = (n) => String(n).padStart(2, '0'), min = Math.max(1, Math.round((now - l.at) / 60_000))
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.getMonth() + 1}/${d.getDate()} `
  return `[${day}${p(d.getHours())}:${p(d.getMinutes())}，${min < 60 ? `${min} 分鐘前` : `${Math.round(min / 60)} 小時前`}] ${l.mine ? '你' : l.who}：${l.text}`
}


const RECENT = { chars: 600, usual: 400, tail: 6, line: 52, quote: 18, gapMs: 20 * 60_000, mentionMs: 5 * 60_000 }

const excerpt = (s, n) => s.length <= n ? s : s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…'


const recentText = text => talkFlat(stripEventNotes(text))

const recentKey = words => [...bare(toTw(words).replace(/晚晚|汀晚/g, ''))].slice(0, 32).join('')

function visibleOwnerWords(visible) {
  const seen = new Set(), lines = String(visible ?? '').split(/\r?\n/u)
  for (const [i, line] of lines.entries()) {
    const m = /^(?:\[[^\]]+\]\s*)?星夢(?:（也叫過 [^）]*）)?(?:（叫你）)?：(.*)$/u.exec(line)
    if (!m) continue
    
    const text = HEAD.exec(m[1])?.[0] === m[1] ? lines[i + 1] : m[1]
    seen.add(recentKey(plain(newWords(recentText(text)))))
  }
  return seen
}


function missedProgress(history, candidates) {
  const topics = new Map(), indexed = new Map(candidates.map(c => [c.index, c]))
  for (const [i, r] of history.entries()) {
    const body = bare(toTw(r.words))
    for (const w of r.terms) {
      let topic = topics.get(w)
      if (!topic) topics.set(w, topic = { count: 0, seen: new Set(), last: -Infinity })
      if (r.at - topic.last >= RECENT.mentionMs && !topic.seen.has(body)) topic.count++
      topic.seen.add(body)
      topic.last = r.at
      if (r.direct) {
        
        if (topic.candidate) topic.candidate.superseded = true
        topic.candidate = topic.count >= 3 ? indexed.get(i) : null
      }
    }
  }
  let latest
  for (const { candidate } of topics.values()) {
    if (candidate?.skip && !candidate.superseded && (!latest || candidate.index > latest.index)) latest = candidate
  }
  return latest
}


function *ownerHistory(rows, now) {
  for (const r of rows ?? []) {
    if (r.mine || !(r.owner === 1 || r.owner === true) || !Number.isFinite(r.at) || r.at >= now || r.at < now - CALLBACK.withinMs) continue
    
    const text = String(r.text ?? '').trim(), full = QUOTE_HEAD.exec(text), quote = full ?? HEAD.exec(text)
    const body = recentText(text.slice(quote?.[0].length ?? 0))
    if (/^（(?:轉發|回覆)/.test(body) || text.startsWith('（回覆') && !quote) continue
    const words = plain(newWords(body))
    
    const addressed = quote ? '（回覆 ' + quote[1] + '那則）' + body : body
    const direct = toHer(toTw(addressed))
    const blocked = Boolean(quote && quote[1] !== '你') || /轉發|[@＠](?!你(?:\s|$))/u.test(body)
    yield { r, text, quote, quotedText:full?.[2], words, at:r.at, direct, blocked }
  }
}


export function ownerEvent(rows, current, now = Date.now()) {
  const cue = eventCue(current)
  if (!cue) return
  const hit = chooseEvent(ownerHistory(rows, now), cue)
  if (!hit?.row) return hit
  const {topic,row:{at,words,quote}} = hit
  const text = (quote ? '（回覆你）' : '') + words
  if (text.length > RECENT.line) return {topic, words}
  return {topic, words, line:lineOf({at,who:'星夢',text},now)}
}


export function ownerRecentFact(rows, { now = Date.now(), visible = '', listed = null, event } = {}) {
  const seen = visibleOwnerWords(visible), unique = new Map(), history = []
  let lastAt
  let others = 0
  for (const entry of ownerHistory(rows, now)) {
    const {r,text,quote,words,direct} = entry
    history.push(entry)
    const key = recentKey(words)
    if ([...key].length < 3 || seen.has(key)) continue
    if (!direct) { others++; continue }
    const reply = quote?.[1] === '你'
    const quoted = reply && entry.quotedText && plain(recentText(entry.quotedText))
    const head = quoted ? '（回覆你「' + excerpt(quoted, RECENT.quote) + '」）' : reply ? '（回覆你）' : ''
    
    const copies = unique.get(text)?.copies ?? []
    copies.push(r)
    unique.delete(text)
    unique.set(text, { copies, head, words, reply, gap: r.at - lastAt >= RECENT.gapMs, at: r.at, index: history.length - 1 })
    lastAt = r.at
  }
  if (!unique.size) return ''
  const candidates = [...unique.values()]
  for (const c of candidates) {
    const first = new Date(c.copies[0].at)
    const stamp = first.toTimeString().slice(0, 5)
    const times = c.copies.length > 1 ? '（同一句說過 ' + c.copies.length + ' 次，最早 ' + stamp + '）' : ''
    const limit = RECENT.line - c.head.length - times.length
    c.full = c.words.length <= limit
    c.line = lineOf({ at: c.at, who: '星夢', text: c.head + excerpt(c.words, limit) + times }, now)
  }
  const note = others ? '另有 ' + others + ' 句沒叫你的沒列，group_log 翻得到。' : ''
  const head = '（星夢稍早在本群對你說過的話，舊的在前。' + note + '\n'
  
  let used = head.length + 1
  if (candidates.reduce((n, c) => n + c.line.length + 1, used) > RECENT.usual) {
    for (const r of history) r.terms = queryTerms(r.words, { sentence:true }).map(t => t.w).filter(w => [...w].length >= 2)
    const newest = candidates.slice(-RECENT.tail), older = candidates.slice(0, -RECENT.tail)
    const latest = candidates.findLast(c => c.gap), prior = new Set()
    let i = 0
    for (const c of older) {
      c.priority = c === latest
      if (!c.gap || c.priority) continue
      
      while (i < c.index) {
        for (const w of history[i++].terms) prior.add(w)
      }
      c.priority = history[c.index].terms.some(w => prior.has(w))
    }
    older.sort((a, b) => b.priority - a.priority || b.reply - a.reply || b.index - a.index)
    for (const c of [...newest, ...older]) {
      const limit = newest.includes(c) ? RECENT.chars : RECENT.usual
      if (used + c.line.length + 1 > limit) { c.skip = true; continue }
      used += c.line.length + 1
    }
    const extra = missedProgress(history, candidates)
    if (extra && used + extra.line.length + 1 <= RECENT.chars) { extra.skip = false; extra.priority = true }
  }
  const kept = candidates.filter(c => !c.skip)
  
  if (event?.cue) {
    const hit = chooseEvent(history, event.cue)
    const add = hit?.row && candidates.find(c => c.skip && c.full && history[c.index] === hit.row)
    if (add && !conflictsWithEvent(event.chat, event.cue, add.words)) {
      
      const terms = (event.asked ?? []).flatMap(s=>topicTerms(s,40).map(t=>t.w))
      const drop = kept.slice(0,-RECENT.tail).find(c => {
        if (c.priority || c.reply || c.line.length < add.line.length) return false
        const body = toTw(c.words).toLowerCase()
        return !terms.some(w=>body.includes(w))
      })
      if (drop) {
        event.words = add.words
        event.replacement = head + candidates.filter(c=>c === add || !c.skip && c !== drop).map(c=>c.line).join('\n') + '）'
      }
    }
  }
  if (listed) for (const c of kept) if (c.full) for (const r of c.copies) listed.set(r.at, r.text)
  return head + kept.map(c => c.line).join('\n') + '）'
}





export function callbackPick(rows, asked, { now = Date.now(), visible = '', rare = () => true, mark = null, listed = null } = {}) {
  if (!rows?.length) return []
  const speakers = [...new Set(rows.filter((r) => !r.mine).map((r) => r.speaker))]
  const names = new Set(speakers.flatMap(nameWords))
  
  const whole = [...new Set(speakers.map((n) => bare(toTw(String(n ?? '')))))].filter((n) => [...n].length >= 2).sort((a, b) => b.length - a.length)
  const noNames = (s, sign) => whole.reduce((t, n) => t.split(n).join(sign), s)
  const asks = (asked ?? []).map((t) => plain(toTw(String(t ?? '')))).filter(Boolean)
    .map((q) => ({ raw: [...bare(q)].slice(0, CALLBACK.ask).join(''), clean: null, terms: topicTerms(q, 40).filter((t) => !names.has(t.w)) })).filter((a) => a.terms.length)
  if (!asks.length) return []
  const tw = rows.map((r) => r.text_tw ?? toTw(String(r.text ?? '')))
  const seen = bare(toTw(String(visible ?? ''))), stop = now - CALLBACK.skipMs, found = []
  const body = (i) => bare(plain(tw[i]).toLowerCase())
  
  const inRecent = i => !rows[i].mine && listed?.has(rows[i].at) && listed.get(rows[i].at) === rows[i].text
  
  const inView = (i) => inRecent(i) || rows[i].at >= stop || seen.includes([...body(i)].slice(0, CALLBACK.key).join(''))
  for (let i = 0; i < rows.length && rows[i].at < stop; i += 1) {
    if (!rows[i].mine && !toHer(tw[i])) continue 
    const low = plain(tw[i]).toLowerCase(), b = bare(low), words = new Set(low.match(/[a-z0-9]+/g) ?? [])
    if (seen.includes([...b].slice(0, CALLBACK.key).join(''))) continue
    
    
    let run = '', clean = null
    for (const a of asks) {
      if (!a.terms.some((t) => (/^[a-z0-9]/.test(t.w) ? words.has(t.w) : low.includes(t.w)))) continue
      if ([...sharedRun(a.raw, b)].length < CALLBACK.run) continue
      const got = sharedRun(a.clean ??= noNames(a.raw, '\u0001'), clean ??= noNames(b, '\u0002'))
      if ([...got].length > [...run].length) run = got
    }
    const n = [...run].length
    if (n >= CALLBACK.run && [...b].length - n >= CALLBACK.extra) found.push({ i, n, run })
  }
  if (!found.length) return []
  mark?.(rows)
  
  const byNo = new Map()
  rows.forEach((r, i) => { if (!r.mine && r.no) byNo.set(Number(r.no), byNo.has(Number(r.no)) ? -1 : i) })
  const rowOf = (no) => (byNo.get(no) >= 0 ? byNo.get(no) : -1)
  const out = [], used = new Set()
  let left = CALLBACK.chars
  for (const f of found.sort((x, y) => y.n - x.n || rows[y.i].at - rows[x.i].at)) { 
    if (out.length >= CALLBACK.units) break
    if (used.has(f.i)) continue
    
    let idx
    if (rows[f.i].mine) {
      const seg = answerOf(rows, f.i)
      if (corrected(rows, seg)) continue 
      const said = rowOf(targetNo(rows[seg[0]]))
      idx = [...(said >= 0 && said < seg[0] && repliesTo(rows[seg[0]], rows[said]) && !inView(said) ? [said] : []), f.i]
    } else {
      let seg = []
      if (rowOf(Number(rows[f.i].no) || 0) === f.i) {
        for (let k = f.i + 1; k < rows.length && k <= f.i + CALLBACK.reach; k += 1) if (rows[k].mine && !isPart(rows[k]) && repliesTo(rows[k], rows[f.i])) { seg = answerOf(rows, k); break }
      }
      idx = inRecent(f.i) ? [] : [f.i]
      if (!corrected(rows, seg)) idx.push(...seg.slice(0, 2).filter((k) => !inView(k)))
    }
    const lines = idx.filter((k) => !used.has(k)).map((k) => ({ k, at: rows[k].at, who: [...heardName(rows[k].speaker).replace(/\s+/g, ' ')].slice(0, 20).join(''), text: shown(rows[k].text), mine: Boolean(rows[k].mine) })).filter((l) => l.text)
    const size = () => lines.reduce((sum, l) => sum + lineOf(l, now).length + 1, 0)
    if (lines.length > 2 && size() > left) lines.pop() 
    const cost = size()
    if (!lines.length || cost > left || !rare(f.run)) continue
    for (const l of lines) used.add(l.k)
    used.add(f.i); left -= cost
    out.push({ at: lines[0].at, hit: rows[f.i], run: f.run, lines: lines.map(({ k, ...l }) => l) })
  }
  return out.sort((x, y) => x.at - y.at)
}

export function callbackFact(picked, now = Date.now()) {
  if (!picked?.length) return ''
  return `（這一批叫你的話，跟這個群稍早的幾則用到一樣的字；那幾則已經不在下面最近的聊天裡。程式照字面找的原話，每行開頭是那一則的時間：\n${picked.flatMap((u) => u.lines.map((l) => lineOf(l, now))).join('\n')}）`
}



function logMarks(file, room, from) {
  const marks = new Map(), tag = `"room":${JSON.stringify(room)}`
  let lines = []
  try { lines = fs.readFileSync(file, 'utf8').split('\n') } catch { return marks }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].includes(tag)) continue
    let r = null
    try { r = JSON.parse(lines[i]) } catch { continue }
    if (r?.room !== room) continue
    const at = Date.parse(r.at)
    if (at < from) break
    if (r.no || r.re || r.replyNo || r.part) marks.set(`${at}｜${r.mine ? '' : String(r.speaker ?? '').trim()}`, r)
  }
  return marks
}




export function createCallback({ dbFile, places = () => ({}), restart = () => 0, logFile = '', now = () => Date.now() } = {}) {
  const counted = new Map() 
  const recent = new Map() 
  const firstRead = new WeakMap() 
  
  const scope = (room, t) => {
    const names = Object.entries(places() ?? {}).filter(([, r]) => r === room).map(([n]) => n)
    const from = Math.max(t - CALLBACK.withinMs, Number(restart(names)) || 0)
    return { names, from }
  }
  
  const pick = (room, asked, visible = '', t = now()) => {
    if (!room || !asked?.length) return []
    const added = recent.get(room)
    recent.delete(room)
    
    const shown = added && visible?.includes(added.fact)
    const first = firstRead.get(asked)
    if (shown) firstRead.set(asked, { room, at: t })
    else if (first?.room === room) {
      t = first.at
      firstRead.delete(asked)
    }
    const { names, from } = scope(room, t)
    const rows = roomChat(dbFile, room, from, t)
    if (!rows?.length) return []
    let left = CALLBACK.lookups
    const rare = (w) => {
      const k = `${room}｜${w}`, hit = counted.get(k)
      if (hit && t - hit.at < CALLBACK.cacheMs) return hit.n < CALLBACK.rare
      if (left <= 0) return false 
      left -= 1
      const n = chatCount(dbFile, room, names, w, CALLBACK.rare)
      if (n == null) return false
      if (counted.size >= 2000) counted.delete(counted.keys().next().value)
      counted.set(k, { n, at: t })
      return n < CALLBACK.rare
    }
    
    const mark = (list) => {
      const marks = logFile ? logMarks(logFile, room, from) : new Map()
      for (const r of list) { const m = marks.get(`${r.at}｜${r.mine ? '' : String(r.speaker ?? '').trim()}`); if (m) Object.assign(r, { no: m.no, re: m.re, replyNo: m.replyNo, part: m.part, inferred: m.inferred }) }
    }
    
    return callbackPick(rows, asked, { now: t, visible: shown ? visible.replace(added.fact, '') : visible,
      listed: shown ? added.listed : null, rare, mark })
  }
  const callback = (room, asked, visible = '') => { const t = now(); return callbackFact(pick(room, asked, visible, t), t) }
  callback.pick = pick
  
  callback.ownerEvent = (room, before, current) => {
    if (!room || !Number.isFinite(before) || !eventCue(current)) return
    const t = now(), { from } = scope(room, t)
    return ownerEvent(ownerRoomChat(dbFile, room, from, Math.min(t,before)), current, t)
  }
  
  callback.ownerRecent = (room, visible, before, event) => {
    recent.delete(room)
    if (!room || !Number.isFinite(before)) return ''
    const t = now(), { from } = scope(room, t), listed = new Map()
    const fact = ownerRecentFact(ownerRoomChat(dbFile, room, from, Math.min(t, before)), { now: t, visible, listed, event })
    if (fact) recent.set(room, { fact, listed })
    return fact
  }
  return callback
}
