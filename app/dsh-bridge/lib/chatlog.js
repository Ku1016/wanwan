




import fs from 'node:fs'
import path from 'node:path'
import { clockStamp, ownerThread, OWNER_THREAD } from './home.js'
import { dayHours, joinTerms, NIGHT_TAIL, rankTalk, talkAbout, termScore, termsOf, timeRecall, timeSpan, timeText, topicScores, topicTerms, WHEN_WHERE } from './recall.js'
import { toTw } from './tw.js'
import { quoteText } from './paths.js'
import { isSelfAlias, nameKey, SELF_WHO } from './people.js'
import { askReranker, cardFixes, answerQuotes, attributionTerm, compactName, namedByMe, disputeCues, disputeDetails, GROUP_DOC, hitExcerpt, queryDate, queryTerms, sift, talkFlat, TIME_WORDS, windowOf } from './recall.js' 

let DatabaseSync = null
try { ({ DatabaseSync } = await import('node:sqlite')) } catch { /* 公開版省略內部註記 */ }



export const CHAT = { keepDays: 30, rows: 20, chars: 1200, lineChars: 200, search: 50, people: 2 }
const DAY_MS = 86400_000
const NOTE = /^[（(]/ 



function withChatDb(file, fn, write = false, timeout = 500) {
  if (!DatabaseSync || !file || (!write && !fs.existsSync(file))) return null
  let db = null
  try {
    if (write) fs.mkdirSync(path.dirname(file), { recursive: true })
    db = new DatabaseSync(file, write ? {} : { readOnly: true, timeout })
    if (write) db.exec('CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, place TEXT NOT NULL, speaker TEXT NOT NULL, text TEXT NOT NULL, mine INTEGER NOT NULL DEFAULT 0, speaker_tw TEXT NOT NULL, text_tw TEXT NOT NULL, UNIQUE(place, at, speaker)); CREATE INDEX IF NOT EXISTS chat_at ON chat(at)')
    return fn(db)
  } catch { return null } finally { try { db?.close() } catch { /* 公開版省略內部註記 */ } }
}


const roomColumn = db => db.prepare('PRAGMA table_info(chat)').all().some(c => c.name === 'room') ? 'room' : "'' AS room"




export function keepChat(dbFile, rows, now = Date.now(), { all = false } = {}) {
  return withChatDb(dbFile, (db) => {
    const since = all ? 0 : Number(db.prepare('SELECT max(at) AS m FROM chat').get()?.m ?? 0) - 10 * 60_000
    let n = 0
    db.exec('BEGIN')
    try {
      
      const migrate = roomColumn(db) !== 'room'
      if (migrate) {
        db.exec("ALTER TABLE chat ADD COLUMN room TEXT NOT NULL DEFAULT ''; CREATE INDEX IF NOT EXISTS chat_place_room ON chat(place,room)")
      }
      
      const columns = db.prepare('PRAGMA table_info(chat)').all().map(c => c.name)
      if (!columns.includes('owner')) {
        db.exec('ALTER TABLE chat ADD COLUMN owner INTEGER NOT NULL DEFAULT 0')
      }
      
      if (!columns.includes('bot')) db.exec('ALTER TABLE chat ADD COLUMN bot INTEGER NOT NULL DEFAULT 0')
      const markBot = db.prepare("UPDATE chat SET bot=1 WHERE place=? AND at=? AND speaker=? AND text=? AND (room=? OR room='') AND mine=0 AND bot=0")
      const fill = migrate && db.prepare("UPDATE chat SET room=? WHERE place=? AND at=? AND speaker=? AND room='' AND text=?")
      const put = db.prepare('INSERT OR IGNORE INTO chat (at, place, speaker, text, mine, speaker_tw, text_tw, room, owner, bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      for (const r of rows ?? []) {
        const at = typeof r.at === 'number' ? r.at : Date.parse(r.at), speaker = String(r.speaker ?? '').trim(), text = String(r.text ?? '').trim()
        if (!Number.isFinite(at) || now - at > CHAT.keepDays * DAY_MS || !speaker || !text || NOTE.test(speaker)) continue
        const place = String(r.place ?? ''), room = String(r.room ?? '')
        if (fill && room) fill.run(room,place,at,speaker,text)
        const bot = !r.mine && r.bot
        if (bot) markBot.run(place,at,speaker,text,room)
        if (at < since) continue
        const owner = r.owner === true && !r.mine && !r.quotedAccount
        n += Number(put.run(at, place, speaker, text, r.mine ? 1 : 0, toTw(speaker), toTw(text), room, owner ? 1 : 0, bot ? 1 : 0).changes ?? 0)
      }
      db.prepare('DELETE FROM chat WHERE at < ?').run(now - CHAT.keepDays * DAY_MS)
      db.exec('COMMIT')
    } catch (err) { try { db.exec('ROLLBACK') } catch { /* 公開版省略內部註記 */ } throw err }
    return n
  }, true)
}


function dayRange(date, now = Date.now()) {
  const m = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/.exec(String(date ?? '').trim())
  if (!m) return null
  const year = m[1] ? Number(m[1]) : new Date(now).getFullYear()
  let d = new Date(year, Number(m[2]) - 1, Number(m[3]))
  if (!m[1] && d.getTime() > now) d = new Date(year - 1, Number(m[2]) - 1, Number(m[3]))
  return [d.getTime(), d.getTime() + DAY_MS]
}







function isHer(original, member) {
  
  const w = nameKey(original)
  if (SELF_WHO.test(w)) return true
  if (!member) return w.includes('汀晚') && /^(?:汀晚|晚晚|自己|[你我\s()（）、,，/／])+$/u.test(w)
  return isSelfAlias(w) && !member(original)
}

export function whoWhere(who, member) {
  const w = toTw(String(who ?? '').trim())
  if (!w) return null
  if (isHer(w, member)) return { sql: 'mine = 1', args: [] }
  if (!member && nameKey(w) === '晚晚') return { sql: '(mine = 1 OR speaker_tw LIKE ?)', args: ['%晚晚%'] }
  return { sql: 'speaker_tw LIKE ?', args: [`%${w}%`] }
}


function chatRange(db, where, args, win) {
  const mask = win.hours?.map(() => '(at >= ? AND at < ?)').join(' OR ')
  const hours = win.hours?.flatMap(([a,b]) => [win.from+a*3600_000,win.from+b*3600_000]) ?? []
  const filter = where.join(' AND ') + (mask ? ' AND (' + mask + ')' : '')
  const params = [...args,...hours]
  const total = db.prepare('SELECT count(*) AS n FROM chat WHERE ' + filter).get(...params).n
  if (!total) return {total}
  
  const edge = order => db.prepare('SELECT at,place,speaker FROM chat WHERE ' + filter + ' ORDER BY at ' + order + ' LIMIT 1').get(...params)
  return {total,first:edge('ASC'),last:edge('DESC')}
}


export function chatRangeText(range) {
  if (!range?.total) return ''
  const stamp = r => clockStamp(new Date(r.at)).slice(5,16) + ' ' + r.place
  return '群組發言共 ' + range.total + ' 則，最早 ' + stamp(range.first) + '，最新 ' + stamp(range.last) + '。'
}


export function ownerDayFact(dbFile, {room, who, date, logs = [], keyword = '', now = Date.now(), place = '', win = windowOf(keyword,date,now)} = {}) {
  if (!room || !win || toTw(String(who ?? '').trim()) !== '星夢') return ''
  const from = win.from, end = from + DAY_MS
  if (win.to > end + NIGHT_TAIL * 3600_000) return ''
  if (place && !logs.some(r=>r.room===room && r.place?.includes(place)) &&
      !withChatDb(dbFile,db=>db.prepare('SELECT 1 FROM chat WHERE room=? AND instr(place,?)>0 LIMIT 1').get(room,place))) return ''
  const to = Math.min(win.hours ? win.to : end, now)
  const times = ownerRoomChat(dbFile,room,from,to).map(r => r.at)
  for (const r of logs) {
    if (r.room !== room || r.owner !== true || r.mine || r.quotedAccount || r.bot) continue
    const at = typeof r.at === 'number' ? r.at : Date.parse(r.at)
    if (at >= from && at < to) times.push(at)
  }
  const matches = times.filter(win.has).sort((a,b)=>a-b)
  if (!matches.length) return ''
  const morning = matches.find(t => t >= from + NIGHT_TAIL * 3600_000 && t < from + 12 * 3600_000)
  const stamp = t => clockStamp(new Date(t)).slice(5,16)
  const start = morning && morning !== matches[0] ? '，上午（7 點至中午）首則 ' + stamp(morning) : ''
  return '本群可核對的星夢發言，' + (win.hours ? '時段內' : '當日') + '最早 ' + stamp(matches[0]) + start + '。發言紀錄無法確定醒來時間。'
}


export function searchChat(dbFile, { who = '', date = '', keyword = '', place = '', limit = CHAT.search } = {}, now = Date.now()) {
  const where = ['1 = 1'], args = []
  if (String(date ?? '').trim()) { const r = dayRange(date, now); if (!r) return { bad: true, total: 0, rows: [] }; where.push('at >= ? AND at < ?'); args.push(...r) }
  const byWho = whoWhere(who)
  if (byWho) { where.push(byWho.sql); args.push(...byWho.args) }
  if (String(place ?? '').trim()) { where.push('place LIKE ?'); args.push(`%${String(place).trim()}%`) }
  for (const w of String(keyword ?? '').split(/\s+/).filter(Boolean)) { where.push('text_tw LIKE ?'); args.push(`%${toTw(w)}%`) }
  return withChatDb(dbFile, (db) => {
    const range = chatRange(db,where,args,{})
    const cap = Math.min(Math.max(1, Math.floor(Number(limit)) || CHAT.search), CHAT.search)
    const rows = db.prepare(`SELECT at, place, speaker, text, mine FROM chat WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ?`).all(...args,cap)
    return { ...range, rows }
  })
}




const placesMemo = new Map()
export function chatPlaces(dbFile) {
  return withChatDb(dbFile, db => {
    const top = Number(db.prepare('SELECT max(id) AS m FROM chat').get()?.m ?? 0)
    const first = Number(db.prepare('SELECT min(id) AS m FROM chat').get()?.m ?? 0)
    const col = roomColumn(db), hit = placesMemo.get(dbFile)
    if (hit?.top === top && hit.first === first && hit.col === col) return hit
    const parts = db.prepare(`SELECT place, ${col}, count(*) AS n FROM chat GROUP BY place${col==='room' ? ',room' : ''}`).all()
    const latest = chatStatement(db, col, false)
    const list = parts.map(p => {
      const r = latest.get(p.place, ...(col === 'room' ? [p.room] : []), 1)
      return { ...p, ...r, mine: Boolean(r.mine) }
    }).sort(newestChat)
    const out = { top, first, col, list }
    placesMemo.set(dbFile, out)
    return out
  })
}


const newestChat = (a,b) => b.at - a.at || b.id - a.id


function chatStatement(db, col, before) {
  return db.prepare(`SELECT id,at,place,speaker,text,mine FROM chat WHERE place=?${col==='room' ? ' AND +room=?' : ''}
    ${before ? 'AND (at,id)<(?,?)' : ''} ORDER BY at DESC,id DESC LIMIT ?`)
}


export function chatRows(dbFile, place, { before = 0, beforeId = 0, limit = 200 } = {}) {
  const cap = Math.min(Math.max(1, Math.floor(Number(limit)) || 200), 500)
  return withChatDb(dbFile, db => {
    const grouped = Array.isArray(place), col = grouped ? roomColumn(db) : ''
    const parts = grouped ? place : [{place:String(place ?? '')}]
    const query = chatStatement(db, col, before)
    const rows = parts.flatMap(p => query.all(p.place, ...(col === 'room' ? [p.room] : []),
      ...(before ? [Number(before), Number(beforeId) || 0] : []), cap + 1)).sort(newestChat)
    return { rows: rows.slice(0,cap).reverse().map(r => ({
      ...(grouped ? {id:r.id,place:r.place} : {}), at:r.at,speaker:r.speaker,text:r.text,mine:Boolean(r.mine)
    })), more:rows.length > cap }
  })
}



export function roomChat(dbFile, room, from, to) {
  return withChatDb(dbFile, (db) => (roomColumn(db) === 'room' ? db.prepare('SELECT at, speaker, text, text_tw, mine FROM chat WHERE room = ? AND at >= ? AND at < ? ORDER BY at, id').all(String(room), Number(from), Number(to)) : null))
}

export function ownerRoomChat(dbFile, room, from, before) {
  if (!room) return []
  return withChatDb(dbFile, db => db.prepare('SELECT at, text, owner FROM chat WHERE at >= ? AND at < ? AND room = ? AND owner = 1 AND mine = 0 ORDER BY at, id').all(from, before, room)) ?? []
}


export function chatCount(dbFile, room, places, word, cap) {
  return withChatDb(dbFile, (db) => {
    const names = (places ?? []).filter(Boolean), ph = names.map(() => '?').join(','), byRoom = roomColumn(db) === 'room'
    const where = byRoom ? (names.length ? `(room = ? OR (room = '' AND place IN (${ph})))` : 'room = ?') : names.length ? `place IN (${ph})` : ''
    if (!where) return 0
    const like = `%${String(word).replace(/[\\%_]/g, '\\$&')}%`
    return Number(db.prepare(`SELECT count(*) AS n FROM (SELECT 1 FROM chat WHERE ${where} AND text_tw LIKE ? ESCAPE '\\' LIMIT ?)`).get(...(byRoom ? [String(room)] : []), ...names, like, Number(cap))?.n ?? 0)
  })
}






export function rankChat(dbFile, { who = '', date = '', query = '', place = '', limit = 15, owner = false, before = 0 } = {}, now = Date.now()) {
  const name = toTw(String(who ?? '').trim()).toLowerCase()
  const cut = SELF_WHO.test(nameKey(name)) ? '' : name 
  const terms = termsOf(query).filter((t) => !cut || !(t.w.includes(cut) || cut.includes(t.w)))
  const latest = () => { const f = searchChat(dbFile, { who, date, place, limit }, now); return f ? { ...f, ranked: false } : f }
  if (!terms.length) return owner ? { total: 0, rows: [], ranked: true } : latest()
  const where = ['1 = 1'], args = []
  if (owner) { where.push('(mine = 1 OR speaker = ?)'); args.push(owner === true ? '星夢' : String(owner)) }
  if (before) { where.push('at < ?'); args.push(Number(before)) }
  if (String(date ?? '').trim()) { const r = dayRange(date, now); if (!r) return { bad: true, total: 0, rows: [] }; where.push('at >= ? AND at < ?'); args.push(...r) }
  if (name) { const byWho = whoWhere(who); where.push(byWho.sql); args.push(...byWho.args) }
  if (String(place ?? '').trim()) { where.push('place LIKE ?'); args.push(`%${String(place).trim()}%`) }
  where.push(`(${terms.map(() => 'text_tw LIKE ?').join(' OR ')})`); args.push(...terms.map((t) => `%${t.w}%`))
  const got = withChatDb(dbFile, (db) => db.prepare(`SELECT at, place, speaker, text, text_tw, mine FROM chat WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT 5000`).all(...args))
  if (!got) return got
  const hits = got.map((r, i) => ({ r, i, s: termScore(r.text_tw, terms) })).filter((x) => x.s >= 1).sort((a, b) => b.s - a.s || a.i - b.i)
  if (!hits.length) return name || String(date ?? '').trim() ? latest() : { total: 0, rows: [], ranked: true }
  const cap = Math.min(Math.max(1, Number(limit) || 15), CHAT.search)
  return { total: hits.length, rows: hits.slice(0, cap).map(({ r }) => ({ at: r.at, place: r.place, speaker: r.speaker, text: r.text, mine: r.mine })), ranked: true }
}









export const RECALL_CHAT = { scan: 20000 }


export function lookupGroup(dbFile, query, who, member) {
  const name = toTw(who).toLowerCase()
  const speaker = isHer(name, member) || (!member && nameKey(name) === '晚晚') ? '' : name
  const plain = { query, place: '', speaker }
  if (!/群|・/.test(query)) return plain
  const places = withChatDb(dbFile, db => db.prepare('SELECT DISTINCT place FROM chat').all()) ?? []
  const text = toTw(query).toLowerCase(), hits = []
  for (const { place } of places) {
    const full = toTw(place).toLowerCase(), short = full.split('・').at(-1).replace(/群$/, '')
    const key = full.includes('・') && text.includes(full) ? full : short.length >= 2 && text.includes(short + '群') ? short : ''
    if (key) hits.push({ place, key })
  }
  const exact = hits.filter(h => h.key.includes('・'))
  const found = exact.length ? exact : hits
  if (found.length !== 1) return plain
  const { place, key } = found[0], i = text.indexOf(key)
  const rest = query.slice(0, i) + ' ' + query.slice(i + key.length).replace(/^群(?:裡|里|組|组|聊)?/, '')
  return { query: '群裡 ' + rest.trim(), place, speaker }
}


function chatRooms(db, lookup) {
  const column = roomColumn(db), known = new Map()
  
  const add = (place,room) => {
    if (place && room) known.set(place,known.has(place) && known.get(place)!==room ? '' : room)
  }
  if (lookup) {
    if (column==='room') for (const r of db.prepare("SELECT DISTINCT place,room FROM chat WHERE room<>''").all()) add(r.place,r.room)
    for (const [place,room] of Object.entries(lookup.places ?? {})) add(place,room)
    for (const r of lookup.rows ?? []) add(r.place,r.room)
    add(lookup.here?.place,lookup.here?.room)
  }
  
  const identify = r => {
    if (!r.room) {
      r.room = known.get(r.place) || ''
      if (!r.room && (known.has(r.place) || lookup?.here?.room)) r.unknownRoom = true
    }
    return r
  }
  return {column,identify,known}
}


function recentPairs(db, lookup, { column, identify, known }) {
  const check = db.prepare('PRAGMA table_info(chat)').all().some(c => c.name === 'bot') &&
    db.prepare(`SELECT ${column},place FROM chat WHERE place=? AND at=? AND speaker=? AND text=? AND mine=0 AND bot=1`)
  return lookup.pairs.filter(p => {
    
    if (lookup.onlyRoom && (p.estimated || p.inferredPlaces?.length)) return false
    if (p.inferredPlaces?.some(place => known.get(place) !== p.room)) return false
    const saved = check && check.get(p.place ?? '', p.at, String(p.speaker ?? '').trim(), String(p.text ?? '').trim())
    return !saved || identify(saved).room !== p.room
  })
}


const sameHeard = (text, heard) => [talkFlat, flatChat].some(flat => flat(text).slice(0, GROUP_DOC.chars) === heard)


function groupMatches(db, near, where, args, inWin, rooms) {
  const group = near.filter((d) => d.src.startsWith('群裡 '))
  if (!group.length) return []
  const read = db.prepare(`SELECT at, place, speaker, text, text_tw, mine, ${rooms.column} FROM chat WHERE ${where.join(' AND ')} AND place = ? AND speaker = ? AND at BETWEEN ? AND ? ORDER BY at DESC`)
  const out = []
  for (const ref of group) {
    const { place, speaker, at, heard } = ref
    const r = read.all(...args, place, speaker, at - GROUP_DOC.gapMs, at).find((x) => inWin(x) && !x.mine &&
      sameHeard(x.text, heard))
    if (r) out.push({ r:rooms.identify(r), ref })
  }
  return out
}

function datedSpeaker(file, query, lookup) {
  const name = toTw(query).replace(WHEN_WHERE, ' ').replace(/(?:\d{4}-)?\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}[日號]?/g, ' ').trim()
  if (!name || /^(?:我|你|汀晚|晚晚|自己|有人)$/.test(name)) return ''
  const ids = new Set(lookup.rows?.filter(r => !r.mine && r.uid && toTw(r.speaker) === name && (!lookup.aliases || lookup.aliases.includes(r.place))).map(r => r.uid))
  if (ids.size > 1) return ''
  const found = withChatDb(file, db => db.prepare('SELECT DISTINCT speaker, place FROM chat WHERE mine=0 AND speaker_tw=?').all(name))
  return new Set(found?.filter(r => !lookup.aliases || lookup.aliases.includes(r.place)).map(r => r.speaker)).size === 1 ? name : ''
}


const rowKey = r => JSON.stringify([r.room || '',r.place,r.at,r.speaker])

function byQuestions(pairs) {
  const out = new Map()
  for (const p of pairs) {
    const key = rowKey(p), first = out.get(key)
    out.set(key, first ? {...first, reply:first.reply+' / '+p.reply, timesAt:[...first.timesAt,...p.timesAt]} : p)
  }
  return out
}




function recentTalks({ friend, selfRoom, pairs = [] }, earlier = []) {
  const his = p => p.reply && p.room === selfRoom && friend.is(p.speaker,p.uid), all = byQuestions(pairs.filter(his))
  for (const p of earlier) if (his(p) && !all.has(rowKey(p))) all.set(rowKey(p),p)
  return [...all.values()].sort((a,b) => b.at-a.at)
}


function checkedPairs(db, lookup, who, win, inWin, near, { column, identify }) {
  const pairs = [], refs = new Map()
  for (const { r, ref } of near) {
    const reply = ref.doc?.split('\n我：')[1]
    if (reply) refs.set([r.place,ref.at].join('\n'), { ...ref, reply, question:r })
  }
  if (who && lookup.speaker && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='talk'").get()) {
    const old = db.prepare("SELECT at,place,heard,reply,who AS speaker FROM talk WHERE channel='group' AND who=? AND at>=? AND at<? ORDER BY at DESC LIMIT 500")
      .all(who, win?.from ?? 0, win?.to ?? Number.MAX_SAFE_INTEGER)
    for (const x of old) {
      const k = [x.place,x.at].join('\n')
      if (!refs.has(k) && (!lookup.aliases || lookup.aliases.includes(x.place) || lookup.place===x.place)) refs.set(k,x)
    }
  }
  
  const bot = db.prepare('PRAGMA table_info(chat)').all().some(c => c.name === 'bot') ? 'bot' : '0 AS bot'
  const bots = new Set((lookup.rows ?? []).filter(r => r.bot && !r.mine).map(r => rowKey(identify({
    ...r, at:typeof r.at === 'number' ? r.at : Date.parse(r.at), speaker:String(r.speaker ?? '').trim()
  }))))
  const read = db.prepare(`SELECT at,place,speaker,text,mine,${column},${bot} FROM chat WHERE place=? AND at BETWEEN ? AND ? ORDER BY at DESC`)
  const next = db.prepare(`SELECT at,place,mine,text,${column} FROM chat WHERE place=? AND at>? ORDER BY at LIMIT 10`)
  const direct = new Set(lookup.pairs?.flatMap(p => p.timesAt.map(at=>answerKey(p,at))))
  for (const x of refs.values()) {
    if (!inWin(x)) continue
    const list = read.all(x.place,x.at-GROUP_DOC.gapMs,x.at).map(identify)
    const a = list.find(r => r.mine && r.at===x.at)
    if (!a || a.unknownRoom || (lookup.targetRoom && a.room!==lookup.targetRoom) || direct.has(answerKey(a))) continue
    const timesAt = [a.at]
    
    let reply = talkFlat(a.text), old = flatChat(a.text)
    const incomplete = () => reply !== x.reply && old !== x.reply && (x.reply.startsWith(reply+' ') || x.reply.startsWith(old+' '))
    if (incomplete()) {
      for (const part of next.all(a.place,a.at).map(identify)) {
        
        
        
        if (!part.mine || part.room!==a.room || !inWin(part) || direct.has(answerKey(part))) break
        reply += ' '+talkFlat(part.text)
        old += ' '+flatChat(part.text)
        timesAt.push(part.at)
        if (!incomplete()) break
      }
    }
    if (reply !== x.reply && old !== x.reply) continue
    const matches = list.filter(r => !r.mine && r.room===a.room && r.at<a.at && inWin(r) && r.speaker===x.speaker && sameHeard(r.text,x.heard))
    const q = matches.length===1 && matches[0]
    if (q && (q.bot || bots.has(rowKey(q)))) continue
    if (!q || /^(?:有人|undefined|null)?$/.test(q.speaker) || q.text.startsWith('（語音頻道') ||
      list.some(r => r.room===a.room && r.at>q.at && !r.mine && /@你|^（回覆 你那則/.test(r.text)) ||
      lookup.rows?.some(r => r.mine && (!r.room || r.room===a.room) && r.place===a.place && Date.parse(r.at)===a.at && (r.replyNo || r.re?.no))) {
      pairs.push({ ...a, text:reply, timesAt, standalone:true })
    } else pairs.push({ ...q, reply, replyAt:a.at, timesAt, estimated:true })
  }
  return pairs
}


const numeral=/[\d〇零一二三四五六七八九十百千萬億兆兩壹貳參肆伍陸柒捌玖拾佰仟]/u

function nameFragment(term) {
  if (numeral.test(term[0]) && /個|月|點|時|分|秒|週|星期|禮拜/u.test(term)) return false
  return !/^(?:這個|那個|什麼|你說|他說|她說|聽說|假設|第|某|星期|禮拜|週|今天|昨天|明天|前天|早上|上午|下午|晚上|凌晨|半夜)/u.test(term) &&
    !/(?:時候|時間|名字|名稱|東西|事情|問題)$/u.test(term) &&
    [...term].some(c=>!numeral.test(c) && !COMMON.has(c) && !'年月日號週天時分秒刻點幾'.includes(c))
}


function selfCues(query) {
  query=compactName(query)
  const topics=topicTerms(query,300).map(t=>t.w), known=new Set(topics), extra=new Set()
  for (const [,part] of toTw(query).toLowerCase().replace(WHEN_WHERE,' ').matchAll(/(?=([\p{Script=Han}a-z0-9]{3}))/gu)) {
    if (known.has(part) || known.has(part.slice(0,2)) || known.has(part.slice(1))) continue
    if (nameFragment(part) && numeral.test(part)) extra.add(part)
  }
  
  const ends=(words,head,tail)=>words.length>head+tail ? [...words.slice(0,head),...words.slice(-tail)] : words
  const add=ends([...extra],3,3)
  return [...add,...ends(topics,6,10-add.length)]
}


export function mentionsSelfName(words, term) {
  if (!term) return false
  words=compactName(words)
  for (let i=words.indexOf(term); i>=0; i=words.indexOf(term,i+term.length)) {
    const left=words.slice(0,i), right=words.slice(i+term.length)
    if (left && !/(?:[^\p{L}\p{N}]|[的個是叫問說講查找跟和與或及]|關於|記得|提到|想到|冒出|叫做|名為|取名|知道)$/u.test(left)) continue
    if (!right || /^(?:[^\p{L}\p{N}]|[是的叫有在會跟和與或及嗎呢呀啊吧誰哪怎]|什麼|為什麼|到底|究竟|這個|那個|以前|之前|何時|名字|當初|還記得)/u.test(right)) return true
  }
  return false
}


function selfTerm(text, query) {
  const term=namedByMe(text)
  if (!term || !nameFragment(term) || query!==undefined && !mentionsSelfName(query,term)) return ''
  return topicTerms(term).length || numeral.test(term) && queryTerms(term).some(t=>t.w===term) ? term : ''
}


const followingCard=` UNION ALL
  SELECT n.heard,1 FROM talk t JOIN talk n ON n.id=(
    SELECT id FROM talk WHERE channel='group' AND place=t.place AND who=t.who AND at>t.at AND at<? ORDER BY at LIMIT 1
  ) WHERE t.channel='group' AND t.place=? AND t.at=? AND t.who NOT IN ('','有人','undefined','null')
    AND t.reply=? AND length(n.heard)<${GROUP_DOC.chars}
    AND (n.heard NOT LIKE '（回覆 %' OR NOT EXISTS (
      SELECT 1 FROM nearby WHERE mine=0 AND speaker=t.who AND at<n.at AND text LIKE '（回覆 %'
    ))
    AND EXISTS (SELECT 1 FROM chat INDEXED BY chat_at WHERE at=n.at AND room=? AND place=t.place AND mine=1)`


const compactSql=field=>`replace(replace(replace(replace(${field},' ',''),char(9),''),char(160),''),char(12288),'')`


const notChallenged=(cards,details)=>` AND NOT EXISTS (
  WITH nearby AS MATERIALIZED (
    SELECT id,at,speaker,mine,bot,text FROM (
      SELECT id,at,room,speaker,mine,bot,text FROM chat INDEXED BY chat_at WHERE at>? AND at<? ORDER BY at,id LIMIT 96
    ) WHERE room=?
  ), replies(text,direct) AS (
    SELECT text,id=(SELECT id FROM nearby LIMIT 1) FROM nearby WHERE mine=0 AND bot=0
    ${cards ? followingCard : ''}
  ), bodies AS MATERIALIZED (
    SELECT CASE WHEN text LIKE '（回覆 %' THEN
      CASE WHEN substr(text,1,instr(text,'」）')+1) IN (?,?) THEN substr(text,instr(text,'」）')+2) END
      WHEN direct THEN text END AS body FROM replies
  ), normalized AS MATERIALIZED (
    SELECT replace(replace(replace(rtrim(lower(${compactSql('ltrim(body,char(10)||char(13))')}),'。！!'),'，',','),'：',','),':',',') AS words
    FROM bodies WHERE body IS NOT NULL
  ), addressed AS (
    SELECT CASE WHEN words GLOB '[@＠]你*' THEN substr(words,3) ELSE words END AS msg FROM normalized
  ), split AS MATERIALIZED (
    SELECT substr(msg,1,instr(msg||',',',')-1) AS cue,
      CASE WHEN instr(msg,',') THEN substr(msg,instr(msg,',')+1) END AS detail FROM addressed
  ) SELECT 1 FROM split WHERE (${disputeCues.map(()=>'cue GLOB ?').join(' OR ')})
    AND (detail IS NULL OR (detail NOT GLOB '*[^a-z0-9一-鿿]*' AND (${details.map(()=>'detail GLOB ?').join(' OR ')})))
)`


function stillStored(file,{id,room,mine,at,place,speaker,text},before,term) {
  return Boolean(withChatDb(file,db=>{
    const sql='SELECT 1 FROM chat WHERE id=? AND room=? AND mine=? AND at=? AND place=? AND speaker=? AND text=?'
    const args=[id,room,mine,at,place,speaker,text]
    if (before===undefined) return db.prepare(sql+' AND bot=0').get(...args)
    const end=Math.min(before,at+GROUP_DOC.gapMs+1)
    const cards=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='talk'").get()
    args.push(at,end,room)
    if (cards) args.push(end,place,at,talkFlat(text),room)
    const details=disputeDetails(term)
    return db.prepare(sql+notChallenged(cards,details)).get(...args,...answerQuotes(text),...disputeCues,...details)
  },false,0))
}


function statements(file, rows, room, query, from, before, inWin) {
  const words=toTw(query).toLowerCase()
  const found=[]
  for (const r of rows) {
    if (r.mine!==1 || !r.id || !room || r.room!==room || !r.place || !r.text.includes('我') || r.at<from || r.at>=before || !inWin(r)) continue
    const term=selfTerm(r.text,words)
    if (!term) continue
    const valid=()=>stillStored(file,r,before,term)
    found.push({r, term, valid})
  }
  return found
}


export function selfStatement(file,{room,query,before,since=0,deadline}) {
  if (!room || !query || !Number.isFinite(before) || performance.now()>=deadline) return
  const win=windowOf(query,'',before)
  if (!win && queryDate(query)) return
  const from=Math.max(since,before-3*DAY_MS,win?.from ?? 0), stop=Math.min(before,win?.to ?? before)
  const terms=selfCues(query)
  if (!terms.length || from>=stop) return
  const rows=withChatDb(file,db=>db.prepare(
    'WITH recent AS (SELECT id,CASE WHEN mine=1 AND room=? THEN text_tw END AS own FROM chat INDEXED BY chat_at '+
    'WHERE at>=? AND at<? ORDER BY at DESC,id DESC LIMIT 98304), '+
    `local AS (SELECT id,CASE WHEN instr(own,'我') AND length(own)<=200 THEN lower(${compactSql('own')}) END AS words `+
    'FROM recent WHERE own IS NOT NULL LIMIT 4096) '+
    'SELECT chat.id,at,place,speaker,text,room,mine FROM local CROSS JOIN chat ON chat.id=local.id WHERE '+
    terms.map(()=>'instr(words,?)').join(' OR ')+' LIMIT 96'
  ).all(room,from,stop,...terms),false,0)
  if (!rows?.length || performance.now()>=deadline) return
  
  const hits=statements(file,rows,room,query,from,before,r=>!win || win.has(r.at))
  if (new Set(hits.map(h=>h.term)).size===1) return hits.find(h=>performance.now()<deadline && h.valid() && performance.now()<deadline)
}


function ownCandidates(db, lookup, terms, now, inWin, { column, identify }) {
  const { minutes, recent, quote } = lookup.self
  const args = lookup.local
  const query = db.prepare(`SELECT at,place,text,speaker,mine,${column} FROM chat WHERE mine=1 AND place IN (${args.map(()=>'?').join(',')}) AND at<=? ORDER BY at DESC`)
  const rows = query.all(...args,now).filter(r=>!lookup.onlyRoom || r.room===lookup.onlyRoom).map(identify).filter(r=>!r.unknownRoom && (!lookup.selfRoom || r.room===lookup.selfRoom))
  let stop = now
  const ref = quote && rows.find(r => flatChat(r.text) === quote)
  if (ref) {
    stop = ref.at
    const same = db.prepare(`SELECT at,place,mine,${column} FROM chat WHERE place=? AND at<? ORDER BY at DESC LIMIT 5`).all(ref.place,ref.at).map(identify)
    for (const r of same) {
      if (!r.mine || r.room!==ref.room || stop - r.at > 3000) break
      stop = r.at
    }
  }
  const start = minutes ? stop - Math.max(10,2*minutes)*60000 : recent ? stop - 1800000 : 0
  
  if (lookup.onlyRoom) lookup.ownWindow = {start,stop}
  const pool = rows.filter(r => r.at<stop && r.at>=start && inWin(r) && (!quote || flatChat(r.text)!==quote))
  const scores = topicScores(pool.map(r=>toTw(saidBody(r.text)).toLowerCase()),terms)
  return pool.flatMap((r,i) => scores[i]>0 ? [{ ...r, selfMatch:true, standalone:true, lex:scores[i], doc:'我：'+saidBody(r.text),
    distance:minutes ? Math.abs(now-minutes*60000-r.at) : 0 }] : [])
    .sort((a,b)=>a.distance-b.distance || b.lex-a.lex).slice(0,12)
}


const answerKey = (r,at=r.at) => JSON.stringify([r.room || '',r.place,at])


function storedReply(file,room,times,answer) {
  return withChatDb(file,db=>{
    const read=db.prepare('SELECT text FROM chat WHERE room=? AND at=? AND mine=1')
    const parts=[]
    for (const at of times) {
      const rows=read.all(room,at)
      if (rows.length!==1) return false
      parts.push(rows[0].text)
    }
    return quoteText(parts.join(' '))===quoteText(answer.replaceAll(' / ',' '))
  },false,0)
}


function bindAnswers(file, found, origins, lookup, raw, before, query) {
  const room=lookup.originRoom, words=toTw(query).toLowerCase()
  const byTime=new Map(origins.map(o=>[o.r.at,{...o,positive:true}]))
  const selected=new Set(found.flatMap(r=>r.timesAt ?? [r.replyAt ?? r.at]))
  for (const r of raw) {
    if (!r.mine || !selected.has(r.at)) continue
    const term=attributionTerm(r.text)
    if (term && mentionsSelfName(words,term)) byTime.set(r.at,{r,term,valid:()=>stillStored(file,r,before,term)})
  }
  const needsSource=text=>attributionTerm(text) || selfTerm(text)
  return found.filter(row=>{
    if (row.origin) return row.origin.valid()
    if (row.room!==room) return true
    
    const quote=!row.mine && /^（回覆 你那則「([^」]+)」/u.exec(row.text)
    if (quote && needsSource(quote[1])) return false
    if (!row.reply && !row.mine) return true
    const answer=row.reply ?? row.text
    const times=row.timesAt ?? [row.replyAt ?? row.at]
    const refs=times.map(at=>byTime.get(at)).filter(Boolean)
    
    if (!refs.length) {
      if (needsSource(answer)) return false
      return !row.reply && !row.timesAt || !lookup.rows?.some(r=>r.mine && r.room===room &&
        times.includes(Date.parse(r.at)) && needsSource(r.text))
    }
    const valid=()=>refs.every(o=>o.valid()) && (times.length===1 ?
      quoteText(answer)===quoteText(refs[0].r.text) : storedReply(file,room,times,answer))
    if (!valid() || refs.some(o=>o.term!==refs[0].term)) return false
    const claim={term:refs[0].term,at:Math.min(...times),valid}
    if (refs.some(o=>o.positive)) row.origin=claim
    else row.attribution=claim
    return true
  })
}


const askWho=['','這個名字'].flatMap(subject=>['','到底','究竟'].flatMap(adverb=>
  ['誰','是誰'].map(who=>"'"+subject+adverb+who+"'"))).join(',')
const askVerb=['取','起','編','命名','想出來'].flatMap(verb=>
  ['','的','？','?','的？','的?'].map(end=>"'"+verb+end+"'")).join(',')

const originalQuestion=linked=>`WITH questions AS (
  SELECT id,at,room,place,speaker,text,mine,text_tw AS saved,
    lower(${compactSql("CASE WHEN text_tw GLOB '[@＠]你[ \t\u00a0\u3000]*' THEN substr(text_tw,3) ELSE text_tw END")}) AS text_tw
  FROM chat INDEXED BY chat_at WHERE at>=? AND at<? AND room=? AND mine=0 AND bot=0
    AND speaker NOT IN ('','你','有人','群友','undefined','null') AND speaker NOT GLOB '（*）'
    ${linked ? 'AND place=? AND speaker=? AND text=?' : ''}
), named AS (
  SELECT id,at,room,place,speaker,text,mine,saved,substr(text_tw,length(name)+1) AS tail
  FROM questions CROSS JOIN (SELECT ? AS name) WHERE instr(text_tw,name)=1
)
SELECT id,at,room,place,speaker,text,mine,saved FROM named
WHERE substr(tail,1,instr(tail,'誰')) IN (${askWho}) AND substr(tail,instr(tail,'誰')+1) IN (${askVerb}) LIMIT 2`


function correctionFor(file, row, current, pairs, inWin) {
  const at=row.replyAt ?? row.at
  const old=attributionTerm(row.reply ?? row.text)
  for (const later of current) {
    const {term,valid}=later.origin
    if (old!==term || later.at<=at || later.at-at>GROUP_DOC.gapMs ||
        !/更正|說錯|抱歉|對不起|你只(?:有)?(?:提到|發了)/u.test(toTw(later.text))) continue
    
    const direct=time=>pairs.find(p=>p.room===row.room && !p.estimated && !p.inferredPlaces?.length && p.timesAt.includes(time))
    const first=direct(at), next=direct(later.at)
    if (first && next && (rowKey(first)!==rowKey(next) || first.uid!==next.uid || first.text!==next.text)) continue
    
    const linked=first && next
    const args=linked ? [first.at,first.at+1,row.room,first.place,first.speaker,first.text.trim()] : [at+1,later.at,row.room]
    const questions=withChatDb(file,db=>db.prepare(originalQuestion(linked)).all(...args,term),false,0)
    if (questions?.length!==1) continue
    const q=questions[0]
    if (!inWin(q) || toTw(q.text)!==q.saved || next && (rowKey(q)!==rowKey(next) || q.text!==next.text.trim())) continue
    return ()=>!later.origin.corrected && valid() && stillStored(file,q)
  }
}


function selectChat(ranked, limit) {
  const kept = [], more = [], counts = new Map()
  
  const first=ranked.find(r=>r.origin && Number.isFinite(r.rr) && r.origin.valid())
  if (first) kept.push(first)
  for (const row of ranked) {
    if (row===first || first && row.reply && (row.timesAt ?? [row.replyAt]).some(t=>answerKey(row,t)===answerKey(first))) continue
    const key = row.questionKey
    if (key) {
      const n = counts.get(key) ?? 0
      if (n >= 2) { more.push(row); continue }
      counts.set(key, n + 1)
    }
    kept.push(row)
  }
  const ordered = kept.concat(more), answers = new Set(), selected = []
  for (const row of ordered) {
    if (row.mine && answers.has(answerKey(row))) continue
    if (row.reply) {
      for (const at of row.timesAt ?? [row.replyAt]) answers.add(answerKey(row, at))
      
      for (let i = selected.length - 1; i >= 0; i--) {
        if (selected[i].mine && answers.has(answerKey(selected[i]))) selected.splice(i, 1)
      }
    }
    selected.push(row)
    if (selected.length >= limit) break
  }
  return selected
}

const flatChat = text => text.replace(/（傳了[^）]*）/g, '').replace(/\s+/g,' ').trim()
const saidBody = (t) => String(t ?? '').replace(/（回覆[^\n]*?那則(?:「[^」]*」)?[^）\n]*）/g, ' ').replace(/（他?傳了[^）]*）/g, ' ').replace(/（他回覆的那則的圖[^）]*）/g, ' ').replace(/\[(?:圖片|表情包|動畫表情|語音|影片)\]/g, ' ').replace(/\s+/g, ' ').trim()
export async function recallChat(dbFile, { query = '', who = '', date = '', place = '', limit = 8, now = Date.now(), rank = askReranker, lookup } = {}) {
  const spot = String(place ?? '').trim()
  if (String(date ?? '').trim() && !windowOf('', date, now)) return { bad: true, total: 0, rows: [] }
  
  const win = windowOf(query.replace(/(?:\d{4}-)?\d{1,2}-\d{1,2}/g, ' '), date, now)
  const exact = !who && win && lookup && datedSpeaker(dbFile, query, lookup)
  const name = toTw(String(who || exact || '').trim()).toLowerCase()
  const cut = SELF_WHO.test(nameKey(name)) ? '' : name 
  let terms = exact ? [] : queryTerms(query).filter((t) => !cut || !(t.w.includes(cut) || cut.includes(t.w)))
  
  if (!terms.length && !exact && !cut && lookup?.originRoom && !lookup.self) {
    const joined=compactName(query)
    if (joined!==query && /^[\p{Script=Han}a-z0-9]{3,16}$/iu.test(joined)) terms=queryTerms(joined)
  }
  const rooms = withChatDb(dbFile, db => {
    const info = chatRooms(db, lookup)
    if (lookup?.pairs?.length) lookup.pairs = recentPairs(db, lookup, info)
    return info
  })
  if (!rooms) return null
  
  if (lookup?.onlyRoom && rooms.column !== 'room') return null
  const where = ['1 = 1'], args = []
  if (win) { where.push('at >= ? AND at < ?'); args.push(win.from, win.to) }
  if (exact) { where.push('speaker_tw = ? AND mine = 0'); args.push(exact) }
  else if (name) { const byWho = whoWhere(who, lookup?.member); where.push(byWho.sql); args.push(...byWho.args) }
  if (lookup?.onlyRoom) {
    where.push('room = ?')
    args.push(lookup.onlyRoom)
  } else if (lookup?.place) {
    const places = lookup.aliases ?? [lookup.place]
    const byName = 'place IN (' + places.map(() => '?').join(',') + ')'
    if (lookup.targetRoom && rooms.column==='room') {
      where.push(`(room = ? OR (room = '' AND ${byName}))`)
      args.push(lookup.targetRoom)
    } else where.push(byName)
    args.push(...places)
  }
  else if (spot) { where.push('place LIKE ?'); args.push(`%${spot}%`) }
  const range = win && !lookup?.onlyRoom ? withChatDb(dbFile, db => chatRange(db,where,args,win)) : null
  const cap = Math.min(Math.max(1, Number(limit) || 8), CHAT.search), inWin = (r) => !win || win.has(r.at)
  const pick = (r) => ({ at: r.at, place: r.place, speaker: r.speaker, text: r.text, mine: r.mine, times: r.times ?? 1,
    ...(r.origin && {origin:r.origin}),
    ...(r.room && {room:r.room}), ...(r.unknownRoom && {unknownRoom:true}),
    ...(r.timesAt && { timesAt:r.timesAt }), ...(r.reply && { reply:r.reply, replyAt:r.replyAt, estimated:r.estimated }), ...(r.standalone && { standalone:true }) })
  const pairs = (lookup?.pairs ?? []).filter(r => (!lookup.aliases || (lookup.targetRoom ? lookup.targetRoom === r.room : lookup.aliases.includes(r.place))) &&
    (!name || (!isHer(name, lookup?.member) && (exact ? toTw(r.speaker)===exact : toTw(r.speaker).toLowerCase().includes(name)))) &&
    inWin(r) && (!win || r.timesAt.every(at => win.has(at))))
  const byQuestion = byQuestions(pairs)
  if (!terms.length) {
    if (!win && !name && !spot) return { total: 0, rows: [], ranked: false, windowed: false }
    const rows = withChatDb(dbFile, (db) => {
      const {column,identify}=rooms
      return db.prepare(`SELECT at, place, speaker, text, mine, ${column} FROM chat WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ${RECALL_CHAT.scan}`).all(...args).map(identify)
    })
    if (!rows) return rows
    const hit = rows.filter(inWin)
    return { ...(range && {range}), total: range?.total ?? hit.length, rows: hit.slice(0, cap).map(r => pick(byQuestion.get(rowKey(r)) ?? r)), ranked: false, windowed: Boolean(win), ...(exact && {exact}), ...(lookup?.friend && {recent:recentTalks(lookup)}) }
  }
  
  const originRoom=rooms.column==='room' && !lookup?.self && lookup?.originRoom
  const patterns=[]
  const like=terms.map(({w})=>{
    const chars=[...w]
    if (!originRoom || chars.length<2 || chars.length>16) {
      patterns.push('%'+w+'%')
      return 'text_tw LIKE ?'
    }
    patterns.push('%'+chars[0]+'%',originRoom,'%'+w+'%')
    return `(text_tw LIKE ? AND CASE WHEN mine=1 AND room=? AND length(text_tw)<=200 THEN ${compactSql('text_tw')} ELSE text_tw END LIKE ?)`
  }).join(' OR ')
  const got = withChatDb(dbFile, db => {
    const near = groupMatches(db, lookup?.near ?? [], where, args, inWin, rooms)
    return { near, earlier: lookup && !lookup.onlyRoom && (near.length || lookup.speaker) ? checkedPairs(db,lookup,who,win,inWin,near,rooms) : [],
    own: lookup?.self ? ownCandidates(db,lookup,terms,now,inWin,rooms) : [],
    scope: Number(db.prepare(`SELECT count(*) AS n FROM chat WHERE ${where.join(' AND ')}`).get(...args)?.n ?? 0),
    rows: db.prepare(`SELECT id, at, place, speaker, text, text_tw, mine, ${rooms.column} FROM chat WHERE ${where.join(' AND ')} AND (${like}) ORDER BY at DESC LIMIT ${RECALL_CHAT.scan}`).all(...args, ...patterns),
    }
  })
  if (!got) return got
  
  const raw=lookup?.originRoom && !lookup.self ? got.rows.filter(r=>r.room===lookup.originRoom) : []
  const origins=raw.length ? statements(dbFile,raw,lookup.originRoom,query,
    Math.max(lookup.originSince ?? 0,now-CHAT.keepDays*DAY_MS),now,inWin) : []
  got.rows.forEach(rooms.identify)
  for (const p of got.earlier) if (!byQuestion.has(rowKey(p))) byQuestion.set(rowKey(p),p)
  const recent = lookup?.friend && recentTalks(lookup,got.earlier)
  if (lookup?.ownWindow) {
    const {start,stop}=lookup.ownWindow
    for (const [key,p] of byQuestion) {
      if (p.timesAt.some(t=>t<start || t>=stop) || flatChat(p.reply)===lookup.self.quote) byQuestion.delete(key)
    }
  }
  const all = new Map(got.rows.filter(inWin).map(r => [rowKey(r), r]))
  for (const [k,p] of byQuestion) all.set(k,p)
  const rows = [...all.values()].sort((a,b) => b.at-a.at)
  
  const bodyOf = r => saidBody(r.text_tw ?? toTw(r.text).toLowerCase()) + (r.reply ? '\n' + toTw(saidBody(r.reply)).toLowerCase() : '')
  const body = rows.map(bodyOf)
  const scores = topicScores(body.map((b,i) => {
    const r=rows[i]
    if (originRoom && r.mine && r.room===originRoom && r.text_tw?.length<=200 &&
        /[ \t\u00a0\u3000]/u.test(r.text_tw) && (namedByMe(r.text_tw) || attributionTerm(r.text_tw))) b=compactName(r.text_tw)
    return b.replace(/@\S+/g,' ')
  }), terms, got.scope)
  
  const same = new Map()
  
  const keyOf = (r, body) => JSON.stringify([r.room || '', r.room ? '' : r.place, r.speaker, Boolean(r.mine), body])
  
  const candidate = (r, lex) => ({ ...r, times: 1, lex,
    ...(r.reply && { questionKey: keyOf(r, saidBody(toTw(r.text).toLowerCase())) }),
    doc: `${r.mine ? '我' : r.speaker}：${saidBody(r.text)}` + (r.reply ? '\n我：' + saidBody(r.reply) : '') })
  rows.forEach((r, i) => {
    if (!(scores[i] > 0)) return
    const key = keyOf(r, body[i]), old = same.get(key)
    if (old) old.times += 1
    else same.set(key, candidate(r, scores[i]))
  })
  const matched = same.size
  for (const { r:raw, ref } of got.near) {
    const r = byQuestion.get(rowKey(raw)) ?? raw
    const body = bodyOf(r)
    if (!body) continue
    const key = keyOf(r, body)
    if (!same.has(key)) same.set(key, candidate(r, 0))
    if (same.get(key).at === r.at) same.get(key).source = ref
  }
  const reserved=[]
  for (const {r,term,valid} of origins) {
    const key=keyOf(r,bodyOf(r)), hit=same.get(key)
    if (!hit?.lex || hit.origin) continue
    
    const original={...candidate(r,hit.lex),origin:{term,at:r.at,valid}}
    same.set(key,original)
    if (reserved.length<2) reserved.push(original)
  }
  const s = await sift(query, [...same.values()], { rank, limit: cap, windowed: Boolean(win), own:got.own, select:selectChat, reserved })
  const answers = new Set(s.rows.flatMap(r => r.reply ? (r.timesAt ?? [r.replyAt]).map(at => answerKey(r,at)) : []))
  let found = s.rows.filter(c => !c.mine || !answers.has(answerKey(c))).map((c) => c.source ? { ...pick(c), source: c.source } : pick(c))
  if (lookup?.originRoom && !lookup.self) {
    found=bindAnswers(dbFile,found,origins,lookup,raw,now,query)
    const current=s.judged && !s.lexOnly ? found.filter(r=>r.origin && r.mine) : []
    for (const r of found) {
      if (!r.attribution || !current.length) continue
      const check=correctionFor(dbFile,r,current,lookup.pairs ?? [],inWin)
      if (check?.()) { r.superseded=true; r.correction=check }
    }
  }
  if (lookup?.onlyRoom) found = verifiedWords(dbFile, lookup.onlyRoom, found, lookup.self?.question)
  return { ...(range && {range}), total: s.judged && !s.lexOnly ? s.passed : matched, rows: found, ranked: s.rows.length > 0, judged: s.judged, lexOnly: Boolean(s.lexOnly), matched, scope: got.scope, windowed: Boolean(win), ...(recent && {recent}) }
}


function verifiedWords(file, room, hits, question) {
  return withChatDb(file, db => {
    const next = db.prepare('SELECT at,mine,text FROM chat WHERE room=? AND at BETWEEN ? AND ? ORDER BY at')
    
    const verified = at => {
      const [first,...rest] = next.all(room,at,at+GROUP_DOC.gapMs)
      if (!first?.mine || first.at!==at) return false
      let answer=first.text, last=at, adjacent=true
      for (const line of rest) {
        if (line.mine && adjacent && line.at-last<=3000) {
          answer+=' '+line.text
          last=line.at
          continue
        }
        if (!line.mine && (adjacent || /^（回覆 你那則「/u.test(line.text))) {
          
          const body = line.text===question ? line.text.replace(/你自己[說说講讲]/gu,'') : line.text
          if (cardFixes(`對方：\n我：${answer}（接著）對方：${body}`).length) return false
        }
        adjacent=false
      }
      return true
    }
    return hits.filter(r => r.room===room && (r.mine ? verified(r.at) : r.reply && !r.estimated && r.timesAt?.every(verified)))
  }) ?? []
}


export function correctedAnswers(file, cards, near) {
  const blocked = new Map()
  for (const c of cards) {
    const match = /^群裡 (\d{4}-\d\d-\d\d \d\d:\d\d)（(.+)）$/.exec(c.src)
    if (!match || !c.text.includes('（接著）')) continue
    if (!(c.correctedAt ?? cardFixes(c.text)).length) continue
    const [,stamp,place] = match
    if (!blocked.has(place)) blocked.set(place,new Set())
    const times = blocked.get(place)
    const at = near.find(x=>x.src===c.src && x.doc===c.doc)?.at
    if (c.correctedAt) {
      for (const time of c.correctedAt) times.add(time)
    } else if (at) times.add(at)
    else {
      
      const start = Date.parse(stamp.replace(' ','T')), answer = c.doc?.split('\n我：')[1]
      const rows = withChatDb(file, db=>db.prepare('SELECT at,text FROM chat WHERE place=? AND mine=1 AND at>=? AND at<?').all(place,start,start+60000))
      for (const r of rows ?? []) {
        const named=namedByMe(r.text) || attributionTerm(r.text)
        if (named ? quoteText(answer)===quoteText(r.text) : answer?.startsWith(flatChat(r.text))) times.add(r.at)
      }
    }
  }
  if (blocked.size) withChatDb(file, db=>{
    const next = db.prepare('SELECT at,mine FROM chat WHERE place=? AND at>? ORDER BY at')
    for (const [place,times] of blocked) for (const start of [...times]) {
      for (const row of next.iterate(place,start)) {
        if (!row.mine) break
        times.add(row.at)
      }
    }
  })
  return r => {
    const times = blocked.get(r.place)
    return Boolean(times && (r.mine && times.has(r.at) || r.timesAt?.some(at=>times.has(at))))
  }
}



export function ownerRows(dbFile, since, now = Date.now(), who = '星夢') {
  return withChatDb(dbFile, (db) => db.prepare('SELECT at, place, speaker, text, mine FROM chat WHERE at >= ? AND at <= ? AND (mine = 1 OR speaker = ?) ORDER BY at').all(Number(since) || 0, now, who).map((r) => ({ at: r.at, place: r.place, speaker: r.speaker, text: r.text, mine: Boolean(r.mine) }))) ?? []
}



















export const PAST = { gapMs: 10 * 60_000, episodes: 6, quotes: 3, quoteChars: 40, chat: 5, talk: 4, wide: 20 /* 公開版省略內部註記 */, seenMs: 10 * 60_000, lineChars: 90, rare: 40, about: 3, follow: 3, followMs: 180_000, aboutChars: 1600, aboutDays: 7, chainMs: 3500 }
const PAST_WORD = /上次|上回|那天|那次|之前|以前|還記得|还记得|記不記得|记不记得|[說说講讲]過|[說说講讲]过|[剛刚][才剛刚]/g


const plainSaid = (t) => String(t ?? '').replace(/（回覆[^\n]*?那則(?:「[^」]*」)?[^）\n]*）/g, ' ').replace(/（傳了[^）]*）/g, ' ').replace(/@\S+/g, ' ').replace(/\s+/g, ' ').trim()
const atMs = (r) => (typeof r.at === 'number' ? r.at : Date.parse(r.at))

export function recentRoomThread(dbFile, log, room, now) {
  const since = now - OWNER_THREAD.boardMs
  const here = log.filter(r => r.room === room && !NOTE.test(String(r.speaker ?? '')))
  const before = Date.parse(here.at(-OWNER_THREAD.windowLines)?.at ?? here[0]?.at) || now
  const saved = withChatDb(dbFile, db => db.prepare(
    'SELECT at, place, speaker, text, mine FROM chat WHERE room = ? AND at >= ? AND at < ? AND (owner = 1 OR mine = 1) ORDER BY at, id'
  ).all(room, since, before)) ?? []
  const verified = here.filter(r => r.mine || (r.owner === true && !r.quotedAccount))
  const rows = mergeOwnerRows(saved, verified)
  return ownerThread(rows, now, { since, skip: r => r.at >= before, budget: OWNER_THREAD.boardBudget })
}


export function boardScope(text, now = Date.now(), recentRoom = '') {
  const said = toTw(plainSaid(text)).replace(/私信/g, '私訊')
  
  if (recentRoom) return { where: 'group', recent: 'group', recentRoom, now, since: now - OWNER_THREAD.boardMs, said }
  const date = /(?<!\d)(?:\d{4}[-/])?\d{1,2}[-/]\d{1,2}(?!\d)/.exec(said)?.[0]
  const win = windowOf(said, date?.replaceAll('/', '-') ?? '', now)
  if (date && !win) return { invalid: true }
  const span = date ? { from: win.from, to: win.from + DAY_MS, label: date, named: true } : timeSpan(said, now, true)
  const just = !span && /剛才|剛剛|剛[說講提]/.test(said)
  const where = SAID_WHERE(said) || (just ? 'group' : '')
  const subject = date ? said.replace(date, ' ') : said
  const topic = topicTerms(subject).length ? subject : ''
  const recent = !span && !topic && where
  const since = just ? now - (where === 'dm' ? OWNER_THREAD.dmMs : OWNER_THREAD.boardMs) : null
  return { where, now, span, win, topic, recent, since, said }
}


export function topicBackground(db, { topic, now, win, where, span, since }, talkRows = []) {
  if (!topic) return ''
  const from = win?.from ?? since ?? now - PAST.aboutDays * DAY_MS
  const to = Math.min(now, win?.hours ? win.to : span?.to || now)
  return aboutFacts(db, topic, { from, to, now, talkRows, who: '星夢', where, has: win?.has, label: '星夢這次提到的事', focused: true })
}


export function boardDays(text, { where, span, win, topic }) {
  if (!text || where || !span?.to || win?.hours || topic) return ''
  const [head, ...days] = text.replace(/）$/, '').split(/\n(?=(?:昨天|前天)（\d\d-\d\d）：\n)/)
  const picked = days.filter(s => {
    const date = s.match(/（(\d\d-\d\d)）/)?.[1]
    for (let at = span.from; at < span.to; at += DAY_MS) if (clockStamp(new Date(at)).slice(5, 10) === date) return true
    return false
  })
  return picked.length ? [head, ...picked].join('\n') + '）' : ''
}

const SAID_WHERE = (said) => (/私訊|私讯|私聊|私下/.test(said) ? 'dm' : /群[裡里組组]|群聊/.test(said) ? 'group' : '')


const TOLD_ASK = /交代|交待|吩咐|囑咐|叮囑|答應過|約好|(?:叫|讓|要)你(?:做|去|記)/
function toldTopic(text) {
  const said = toTw(plainSaid(text))
  if (/剛剛|剛才|剛[不是就都已經]*[說講提][過了]/.test(said)) return null
  const dm = SAID_WHERE(said) === 'dm', group = /群[裡里組组]|群聊/.test(said)
  const where = dm && group ? 'both' : SAID_WHERE(said)
  const past = /之前|以前|上次|上回|昨天|前天|記得|曾經|(?:[說講提]|交代|交待|吩咐|囑咐|叮囑|答應|約好)[了過]/.test(said)
  const asking = /什麼|哪[些個件]|記得|還記|[嗎呢？?]/.test(said)
  if (!asking || (!past && !/什麼|哪[些個件]|(?:交代|交待|吩咐|囑咐|叮囑|約好)你?的/.test(said))) return null
  if (!TOLD_ASK.test(said) && !(past && /[說講提]|告訴/.test(said))) return null
  const topic = said.replace(TOLD_ASK, ' ').replace(PAST_WORD, ' ').replace(/前幾天|這幾天|上週|上星期|上禮拜|[說講提][了過]|告訴|跟你|什麼|記得|分別|我在|你要|的事/g, ' ')
  return { said, where, topic }
}


export function memoryHint(text, { now = Date.now() } = {}) {
  const ask = toldTopic(text)
  if (!ask) return ''
  const span = timeSpan(ask.said, now, true)
  const date = span?.to && span.to - span.from === DAY_MS ? clockStamp(new Date(span.from)).slice(5, 10) : ''
  const channel = ask.where === 'both' ? '群裡 私訊' : ask.where === 'dm' ? '私訊' : ask.where === 'group' ? '群裡' : ''
  const words = queryTerms(ask.topic, { sentence: true }).map(t => t.w).filter(w => [...w].length >= 2).slice(0, 3)
  const query = [channel, ...words].filter(Boolean).join(' ')
  const fields = [query && `query「${query}」`, date && `date「${date}」`].filter(Boolean)
  return `（他這句提到的查詢條件（query_memory）：${fields.join('、') || '沒有指明來源、日期或關鍵字'}。）`
}



function topicOf(text, { now, recent = [], talkRows = [] }) {
  const own = [], thread = []
  const mine = (recent ?? []).filter((r) => r.mine)
  for (const seg of String(text ?? '').split(/(?=（回覆[^\n]*?那則)/)) {
    const plain = plainSaid(seg)
    
    if ((recent ?? []).length && !/（回覆\s*你那則|@你|晚晚|汀晚/.test(seg)) continue
    
    PAST_WORD.lastIndex = 0
    if (!timeSpan(plain, now) && !PAST_WORD.test(plain.replace(/[剛刚][才剛刚]/g, ' '))) continue
    own.push(plain)
    for (const m of seg.matchAll(/（回覆\s*([^\n「]*?)那則「([^」]*)」/g)) {
      const q = m[2].replace(/[….]+$/, '').trim()
      if (!q) continue
      thread.push(q)
      if (m[1].trim() !== '你') continue
      const key = q.slice(0, 20), i = mine.findLastIndex((r) => String(r.text ?? '').trim().startsWith(key))
      if (i >= 0) {
        const same = (x, y) => (x.place ?? '') === (y.place ?? '') && Math.abs(atMs(x) - atMs(y)) <= PAST.chainMs
        let lo = i, hi = i
        while (lo > 0 && same(mine[lo - 1], mine[lo])) lo -= 1
        while (hi + 1 < mine.length && same(mine[hi + 1], mine[hi])) hi += 1
        thread.push(...mine.slice(lo, hi + 1).filter((r) => r !== mine[i]).map((r) => String(r.text ?? '')))
      } else {
        const r = (talkRows ?? []).findLast((x) => (x.her ?? []).some((h) => String(h ?? '').trim().startsWith(key)))
        if (r) thread.push(String(r.me ?? ''), ...(r.her ?? []))
      }
    }
  }
  return { own: own.join('\n'), thread: thread.join('\n') }
}


function chatAbout(dbFile, terms, { from, to, who, limit = PAST.about, follow = PAST.follow, followMs = PAST.followMs, has = null }) {
  return withChatDb(dbFile, (db) => {
    const base = '(mine = 1 OR speaker = ?) AND at >= ? AND at < ?'
    const n = Number(db.prepare(`SELECT count(*) AS n FROM chat WHERE ${base}`).get(who, from, to)?.n ?? 0)
    if (!n) return { total: 0, hit: [], blocks: [] }
    const got = db.prepare(`SELECT at, place, speaker, text, text_tw, mine FROM chat WHERE ${base} AND (${terms.map(() => 'text_tw LIKE ?').join(' OR ')}) ORDER BY at LIMIT 5000`).all(who, from, to, ...terms.map((t) => `%${t.w}%`)).filter((r) => !has || has(r.at)) 
    const scores = topicScores(got.map((r) => r.text_tw), terms, n)
    const order = got.map((_, i) => i).filter((i) => scores[i] > 0).sort((x, y) => scores[y] - scores[x] || y - x)
    const after = db.prepare('SELECT at, place, speaker, text, mine FROM chat WHERE (mine = 1 OR speaker = ?) AND place = ? AND at > ? AND at <= ? ORDER BY at LIMIT ?')
    const used = new Set(), blocks = [], key = (r) => `${r.place}|${r.at}|${r.mine}`
    for (const i of order) {
      if (blocks.length >= limit) break
      const r = got[i]
      if (used.has(key(r))) continue
      const next = after.all(who, r.place, r.at, r.at + followMs, follow), stop = next.findIndex((x) => used.has(key(x))) 
      const rows = [r, ...(stop < 0 ? next : next.slice(0, stop))]
      rows.forEach((x) => used.add(key(x)))
      blocks.push({ at: r.at, rows: rows.map((x) => ({ at: x.at, place: x.place, speaker: x.speaker, text: x.text, mine: Boolean(x.mine) })) })
    }
    const heads = blocks.map((b) => toTw(String(b.rows[0].text ?? '')).toLowerCase())
    return { total: order.length, hit: terms.filter((t) => heads.some((h) => h.includes(t.w))).map((t) => t.w), blocks }
  })
}



function aboutFacts(dbFile, topic, { from, to, now, talkRows, who, where, label, has = null, range = '', focused = false }) {
  const terms = topicTerms(topic)
  if (!terms.length || !(to > from)) return ''
  const one = (t) => hitExcerpt(t, terms, PAST.lineChars)
  const stamp = (at) => `${daysAgo(at, now)} ${clockStamp(new Date(at)).slice(5, 16)}`
  const blocks = [], hit = []
  if (where !== 'group') {
    const f = talkAbout(talkRows ?? [], terms, { from, to, limit: PAST.about, follow: PAST.follow, followMs: PAST.followMs, has })
    hit.push(...f.hit)
    f.blocks.forEach((b, k) => blocks.push({ at: b.at, end: Date.parse(b.rows.at(-1).at), src: '私訊', rank: k, lines: b.rows.map((r) => `[${stamp(Date.parse(r.at))}] 私訊 ${r.kind === 'say' ? `${who}：${one(r.me)} ／ ` : ''}你：${one((r.her ?? []).join(' '))}`) }))
  }
  if (where !== 'dm') {
    const f = chatAbout(dbFile, terms, { from, to, who, has })
    hit.push(...(f?.hit ?? []))
    for (const [k, b] of (f?.blocks ?? []).entries()) blocks.push({ at: b.at, end: b.rows.at(-1).at, src: b.rows[0].place, rank: k + 0.5, lines: b.rows.map((r) => `[${stamp(r.at)}] ${r.mine ? '你' : r.speaker}（${r.place}）：${one(r.text)}`) })
  }
  if (!blocks.length) return ''
  const kept = []
  let used = 0
  for (const b of blocks.sort((x, y) => x.rank - y.rank)) { const size = b.lines.join('\n').length; if (kept.length && used + size > PAST.aboutChars) continue; kept.push(b); used += size }
  const words = joinTerms(terms.filter((t) => hit.includes(t.w)).map((t) => t.w)).slice(0, 5)
  const place = where === 'dm' ? '私訊紀錄' : where === 'group' ? '群組原話' : '私訊紀錄和群組原話'
  const what = focused ? '他這句裡的詞' : '他那句、他回的那一則和你接著說的那幾則裡的詞'
  return `（${label}。程式拿${what}（「${words.join('」「')}」）照字面去${place}找，${range || `${clockStamp(new Date(from)).slice(5, 16)}～${clockStamp(new Date(to)).slice(5, 16)}`} 之間最像的幾段（原話一字不改，舊的在前；一段是對上的那句和接著的幾句）——不一定是他指的那件，其他的 query_memory 翻得到：\n${kept.sort((x, y) => x.at - y.at).map((b, k, all) => `${k ? (all[k - 1].src === b.src && b.at - all[k - 1].end <= PAST.followMs ? '\n' : '\n—\n') : ''}${b.lines.join('\n')}`).join('')}）` 
}

const isTalkRow = (r) => r?.kind === 'say' || (r?.kind === 'wake' && (r.her ?? []).some((x) => String(x ?? '').trim()))


function talkInHours(rows, win) {
  const pick = (rows ?? []).filter((r) => isTalkRow(r) && win.has(Date.parse(r.at))), out = []
  let used = 0
  for (const r of [...pick].reverse()) {
    
    const line = [r.kind === 'say' ? `星夢：${plainSaid(r.me).slice(0, TIME_WORDS.lineChars)}` : '（我自己傳給星夢）', ...(r.her ?? []).map((x) => `我：${String(x).slice(0, TIME_WORDS.lineChars)}`)].join(' / ')
    if (used + line.length > TIME_WORDS.maxChars) break
    used += line.length
    out.unshift({ at: r.at, line })
  }
  return { rows: out, more: pick.length - out.length, total: pick.length }
}
export function pastFacts(dbFile, text, opts = {}) { return pastWork(dbFile, text, { ...opts, wide: false }) }



export function pastWork(dbFile, text, { now = Date.now(), talkRows = [], who = '星夢', recent = [], wide = false, told = false, boardSpan = null, room = '', logs = [] } = {}) {
  const strip = plainSaid
  const said = strip(text)
  if (!said) return ''
  const hm = (at) => clockStamp(new Date(at)).slice(11, 16)
  const asksTime = /最早|第一|幾點|何時|什麼時候|醒|起床/.test(toTw(said))
  const span = boardSpan ?? timeSpan(said, now, asksTime && /發言|說話|講話|幾點說|幾點講|第一句|醒|起床/.test(toTw(said)))
  const ask = told && toldTopic(said)
  const where = ask?.where === 'both' ? '' : SAID_WHERE(said), topic = topicOf(text, { now, recent, talkRows })
  const tag = where === 'dm' ? '、是私訊說的' : where === 'group' ? '、是群裡說的' : ''
  if (span?.to) {
    const hours = span.to - span.from <= DAY_MS ? dayHours(said) : null
    const until = Math.min(hours ? span.to + NIGHT_TAIL * 3600_000 : span.to, now)
    const rows = where === 'dm' ? [] : ownerRows(dbFile, span.from, until, who).filter((r) => r.at < until && (!hours || hours.some(([a, b]) => r.at >= span.from + a * 3600_000 && r.at < span.from + b * 3600_000)))
    
    const first = asksTime ? [rows.find(r=>!r.mine),rows.find(r=>r.mine)].filter(Boolean) : []
    const verified = room && asksTime && where !== 'dm' ? ownerDayFact(dbFile,{room,who,logs,now,win:windowOf(said,clockStamp(new Date(span.from)).slice(0,10),now)}) : ''
    const starts = room ? verified : first.length ? '（所有群組原話只按顯示名查到的時段首則發言，' + first.map(r => (r.mine ? '你' : r.speaker) + ' ' + clockStamp(new Date(r.at)).slice(5,16) + ' ' + r.place).join('，') + '。）' : ''
    const toHer = (r) => !r.mine && /^（回覆\s*你那則|@你|晚晚|汀晚/.test(String(r.text ?? ''))
    const eps = []
    for (const r of rows) { const e = eps.at(-1); if (e && e.place === r.place && r.at - e.to <= PAST.gapMs) { e.to = r.at; e.rows.push(r) } else eps.push({ place: r.place, from: r.at, to: r.at, rows: [r] }) }
    const kept = eps.map((e) => ({ ...e, his: e.rows.filter(toHer), mine: e.rows.filter((r) => r.mine).length })).filter((e) => e.his.length && e.mine)
      .sort((a, b) => b.his.length - a.his.length).slice(0, PAST.episodes).sort((a, b) => a.from - b.from)
    const quote = (e) => e.his.map((r) => ({ at: r.at, t: strip(r.text).replace(/^(?:晚晚|汀晚)[\s，,！!]*/, '').trim() })).filter((x) => [...x.t].length >= 4).sort((a, b) => [...b.t].length - [...a.t].length).slice(0, PAST.quotes).sort((a, b) => a.at - b.at)
      .map((x) => `「${[...x.t].slice(0, PAST.quoteChars).join('')}」`).join('')
    const day = (at) => (span.to - span.from > DAY_MS || at >= span.to ? `${clockStamp(new Date(at)).slice(5, 10)} ` : '') 
    const group = kept.length ? `（他說到「${span.label}」。那時候你和${who}在群組聊的幾段（程式照群和時間分的，只列是哪幾段；原話用 group_log 照時間翻）：\n${kept.map((e) => `- ${day(e.from)}${hm(e.from)}～${hm(e.to)} ${e.place}：他對你說了 ${e.his.length} 句、你說了 ${e.mine} 句${quote(e) ? `。他說的幾句：${quote(e)}` : ''}`).join('\n')}）` : ''
    
    
    
    const win = hours ? windowOf(said, '', now) : null
    const hmd = (at) => clockStamp(new Date(at)).slice(5, 16)
    const edge = win ? { from: win.from + win.hours[0][0] * 3600_000, to: Math.min(win.to, win.from + win.hours.at(-1)[1] * 3600_000) } : null
    const about = aboutFacts(dbFile, [topic.own, topic.thread].join('\n'), { from: span.from, to: Math.min(span.to + NIGHT_TAIL * 3600_000, now - PAST.seenMs), now, talkRows, who, where, label: `他說到「${span.label}」${tag}`, ...(win ? { has: win.has, range: `${hmd(edge.from)}～${hmd(edge.to)}（他說的那個時段）` } : {}) })
    const inWin = win ? talkInHours(talkRows, win) : null
    
    const timed = inWin ?? (boardSpan ? talkInHours(talkRows, { has: at => at >= span.from && at < span.to }) : null)
    const dm = about || (where === 'group' && (!group || boardSpan)) ? '' : timeText(timed ? (timed.rows.length ? { label: span.label, rows: timed.rows, more: timed.more } : null) : timeRecall(said, talkRows, now)).trim()
    let none = ''
    if (win && !group && !about && !dm) {
      const noDm = where !== 'group' && !inWin.total, noChat = where !== 'dm' && !rows.length
      const at = (talkRows ?? []).filter(isTalkRow).map((r) => Date.parse(r.at)), before = at.filter((a) => a < edge.from).at(-1), after = at.find((a) => a >= edge.to)
      if (noDm || noChat) none = `（他說到「${span.label}」的那個時段：${hmd(edge.from)}～${hmd(edge.to)}。${[noDm ? '私訊紀錄' : '', noChat ? '群組原話存檔' : ''].filter(Boolean).join('和')}裡，那段時間沒有你和${who}說的話${noDm && (before || after) ? `；私訊${before ? `在那之前最後一輪是 ${hmd(before)}` : ''}${before && after ? '，' : ''}${after ? `之後第一輪是 ${hmd(after)}` : ''}` : ''}。）`
    }
    return [starts, group, about, dm && where === 'group' ? `另列同時段的私訊（不是群組發言）：\n${dm}` : dm, none].filter(Boolean).join('\n')
  }
  
  
  const byThread = () => aboutFacts(dbFile, ask ? ask.topic + '\n' + topic.thread : topic.thread, { from: now - PAST.aboutDays * DAY_MS, to: now - PAST.seenMs, now, talkRows, who, where, label: `他這句提到以前${tag}` })
  
  
  PAST_WORD.lastIndex = 0
  if (/[剛刚][才剛刚]|[剛刚][不是就都已經]*[說说講讲提][過过了]/.test(said) || (!ask && !PAST_WORD.test(said))) return '' 
  const before = now - PAST.seenMs
  
  const search = ask ? ask.topic : said
  const terms = (wide ? queryTerms(search, { sentence: true }) : termsOf(search.replace(PAST_WORD, ' ').replace(WHEN_WHERE, ' ').replace(/晚晚|汀晚/g, ' '))).filter((t) => [...t.w].length >= 2) 
  const rare = withChatDb(dbFile, (db) => { const n = db.prepare('SELECT count(*) AS n FROM chat WHERE (mine = 1 OR speaker = ?) AND at < ? AND text_tw LIKE ?'); return terms.filter((t) => { const c = Number(n.get(who, before, `%${t.w}%`)?.n ?? 0); return c >= 1 && c <= PAST.rare }) }) ?? []
  if (!rare.length) return byThread()
  const query = rare.map((t) => t.w).join(' ')
  const chat = where === 'dm' ? [] : rankChat(dbFile, { query, owner: who, before, limit: wide ? PAST.wide : PAST.chat }, now)?.rows ?? []
  const talk = where === 'group' ? [] : rankTalk((talkRows ?? []).filter((r) => Date.parse(r.at) < before), { query, limit: wide ? PAST.wide : PAST.talk }).rows
  if (!chat.length && !talk.length) return byThread()
  const one = (s) => hitExcerpt(s, rare, PAST.lineChars)
  
  const longest = Math.max(...rare.map((t) => [...t.w].length)), bare = (t) => [...saidBody(t).replace(/\s+/g, '')].length <= longest + 2
  const lines = [
    ...chat.map((r) => ({ at: r.at, bare: bare(r.text), line: `[${daysAgo(r.at, now)} ${clockStamp(new Date(r.at)).slice(5, 16)}] ${r.mine ? '你' : r.speaker}（${r.place}）：${one(r.text)}`, doc: `${r.mine ? '我' : r.speaker}：${saidBody(r.text)}` })),
    ...talk.map((r) => ({ at: Date.parse(r.at), line: `[${daysAgo(Date.parse(r.at), now)} ${clockStamp(new Date(r.at)).slice(5, 16)}] 私訊 ${r.kind === 'say' ? `${who}：${one(r.me)} ／ ` : ''}你：${one((r.her ?? []).join(' '))}`, doc: `${r.kind === 'say' ? `${who}：${plainSaid(r.me)}\n` : ''}我：${(r.her ?? []).join(' ')}` })),
  ].sort((a, b) => a.at - b.at)
  if (wide) return { rare: rare.map((t) => t.w), lines, said }
  return keywordFacts(rare.map((t) => t.w), lines)
}

const keywordFacts = (rare, lines, judged = false) => `（他這句提到以前。程式照字面從你們說過的話裡找到有「${rare.join('」「')}」的${judged ? '，再由本機的重排模型挑出跟他這句像的幾則' : ''}，舊的在前——不一定是他指的那件，要確定再用 group_log、search_talk 翻：\n${lines.map((x) => x.line).join('\n')}）`









export const PAST_SIFT = { min: 1, lines: 5 }
export async function pastFactsSifted(dbFile, text, { rank = askReranker, ...opts } = {}) {
  const w = pastWork(dbFile, text, { ...opts, wide: true })
  if (typeof w === 'string') return w
  const cands = w.lines.filter((l) => !l.bare).map((l) => ({ ...l, lex: 1 }))
  if (!cands.length) return ''
  const s = await sift(w.said, cands, { rank, limit: PAST_SIFT.lines, min: PAST_SIFT.min })
  if (!s.judged) return pastFacts(dbFile, text, opts)
  return s.rows.length ? keywordFacts(w.rare, [...s.rows].sort((a, b) => a.at - b.at), true) : ''
}





export const WHO = { days: 7, lines: 3, replies: 2, chars: 50, cacheMs: 5 * 60_000 }
let whoCache = { key: '', at: 0, speakers: [] }
export function whoIs(dbFile, text, { now = Date.now(), who = '星夢' } = {}) {
  const plain = String(text ?? '').replace(/（回覆[^）]*?那則(?:「[^」]*」)?[^）]*）/g, ' ').replace(/（傳了[^）]*）/g, ' ').replace(/@\S+/g, ' ').trim()
  if ([...plain].length < 2) return ''
  return withChatDb(dbFile, (db) => {
    const since = now - WHO.days * DAY_MS
    
    const key = `${dbFile}|${who}`
    if (whoCache.key !== key || now < whoCache.at || now - whoCache.at > WHO.cacheMs) whoCache = { key, at: now, speakers: db.prepare('SELECT DISTINCT speaker FROM chat WHERE mine = 0 AND at > ? AND speaker <> ?').all(since, who).map((r) => r.speaker) }
    const speakers = whoCache.speakers
    const one = (s) => { const t = String(s ?? '').replace(/（回覆[^）]*?那則(?:「[^」]*」)?[^）]*）\s*/g, '').replace(/（傳了[^）]*）/g, '').replace(/\s+/g, ' ').trim(); return t.length > WHO.chars ? `${t.slice(0, WHO.chars)}…` : t }
    const stamp = (at) => `${daysAgo(at, now)} ${clockStamp(new Date(at)).slice(11, 16)}`
    const out = []
    for (const p of namesIn(plain, speakers)) {
      const marks = p.speakers.map(() => '?').join(', ')
      const last = db.prepare(`SELECT at, place, speaker, text FROM chat WHERE at > ? AND at <= ? AND speaker IN (${marks}) ORDER BY at DESC LIMIT ${WHO.lines}`).all(since, now, ...p.speakers).reverse().filter((r) => one(r.text))
      if (!last.length) continue
      const back = db.prepare(`SELECT at, text FROM chat WHERE at > ? AND at <= ? AND speaker = ? AND (${p.speakers.map(() => 'text_tw LIKE ?').join(' OR ')}) ORDER BY at DESC LIMIT ${WHO.replies}`).all(since, now, who, ...p.speakers.map((x) => `%回覆 ${toTw(x)}那則%`)).reverse().filter((r) => one(r.text))
      out.push(`（群裡有人叫「${last.at(-1).speaker}」，最近在「${last.at(-1).place}」說話。他最後說的：${last.map((r) => `[${stamp(r.at)}] ${one(r.text)}`).join('／')}${back.length ? `；${who}最近回他的：${back.map((r) => `[${stamp(r.at)}] ${one(r.text)}`).join('／')}` : ''}）`)
    }
    return out.join('\n')
  }) ?? ''
}



export function chatBetween(dbFile, from, to) {
  return withChatDb(dbFile, (db) => db.prepare('SELECT at, place, speaker, text, mine FROM chat WHERE at >= ? AND at < ? ORDER BY at').all(Number(from) || 0, Number(to) || 0).map((r) => ({ at: new Date(r.at).toISOString(), place: r.place, speaker: r.speaker, text: r.text, mine: Boolean(r.mine) }))) ?? []
}



export function mergeOwnerRows(dbRows, logRows, who = '星夢') {
  const ms = (r) => (typeof r.at === 'number' ? r.at : Date.parse(r.at))
  const key = (r) => `${r.place ?? ''}|${ms(r)}|${r.mine ? '' : r.speaker}`
  const fresh = (logRows ?? []).filter((r) => (r.mine || r.speaker === who) && !NOTE.test(String(r.speaker ?? '')) && Number.isFinite(ms(r)))
    .map((r) => ({ at: ms(r), place: r.place ?? '', speaker: r.speaker, text: r.text, mine: Boolean(r.mine), ...(r.called ? { called: true } : {}), ...(r.elsewhere ? { elsewhere: true } : {}) }))
  const have = new Set(fresh.map(key))
  return [...(dbRows ?? []).filter((r) => !have.has(key(r))), ...fresh].sort((a, b) => a.at - b.at)
}


export const daysAgo = (at, now = Date.now()) => {
  const d0 = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
  const n = Math.round((d0(now) - d0(at)) / DAY_MS)
  return n <= 0 ? '今天' : n === 1 ? '昨天' : n === 2 ? '前天' : `${n} 天前`
}


export const chatLine = (r, max = CHAT.lineChars) => `[${clockStamp(new Date(r.at)).slice(5, 16)}] ${r.speaker}${r.place ? `（${r.place}）` : ''}：${String(r.text).replace(/\s+/g, ' ').trim().slice(0, max)}`






const NAME_SEG = new Intl.Segmenter('zh', { granularity: 'word' })
const oneWord = (x) => [...x].length >= 2 && [...NAME_SEG.segment(x)].filter((y) => y.isWordLike).length === 1
export function namesIn(text, speakers) {
  const t = toTw(String(text ?? ''))
  const by = new Map()
  for (const s of speakers) {
    const base = String(s).replace(/[（(][^）)]*[）)]/g, '').trim()
    const parts = base.split(/[/／]/).map((x) => x.trim())
    for (const n of new Set([base, base.split(/[_\-·・\s]+/)[0], ...(parts.length > 1 ? parts.filter((x) => !oneWord(x) && !oneWord(toTw(x))) : [])])) {
      const key = toTw(n)
      if ([...key].length < 2 || (/^[\x20-\x7e]+$/.test(key) && key.length < 3) || /星夢|晚晚|汀晚/.test(key) || !t.includes(key)) continue
      if (!by.has(key)) by.set(key, new Set())
      by.get(key).add(s)
    }
  }
  const out = []
  for (const k of [...by.keys()].sort((a, b) => b.length - a.length)) if (!out.some((o) => o.name.includes(k))) out.push({ name: k, speakers: [...by.get(k)] })
  return out.slice(0, CHAT.people)
}


const COMMON = new Set([...'的了是我你他她它們在有就也都和與這那嗎呢吧啊喔哦嗯還要說得個一不沒很太會能好去來到上下天昨今明前後過看想知道再又把被讓給跟對晚'])
function pickLines(rows, text, name) {
  const want = new Set([...toTw(String(text ?? '')).replace(name, '')].filter((c) => /\p{Script=Han}/u.test(c) && !COMMON.has(c)))
  const order = rows.map((r, i) => ({ r, i, s: [...new Set(r.text_tw)].filter((c) => want.has(c)).length })).sort((a, b) => b.s - a.s || b.i - a.i)
  const keep = []
  let used = 0
  for (const x of order) { const l = chatLine(x.r); if (keep.length >= CHAT.rows || used + l.length > CHAT.chars) continue; keep.push({ ...x, l }); used += l.length }
  return { lines: keep.sort((a, b) => a.i - b.i).map((x) => x.l), more: rows.length - keep.length }
}




export function peopleSaid(dbFile, text, { now = Date.now(), lead = '他' } = {}) {
  if (!String(text ?? '').trim()) return ''
  return withChatDb(dbFile, (db) => {
    const speakers = db.prepare('SELECT DISTINCT speaker FROM chat WHERE mine = 0 AND at > ?').all(now - CHAT.keepDays * DAY_MS).map((r) => r.speaker)
    const people = namesIn(text, speakers)
    if (!people.length) return ''
    const span = timeSpan(text, now)
    const out = []
    for (const p of people) {
      const marks = p.speakers.map(() => '?').join(', ')
      let [from, to] = span?.to ? [span.from, span.to] : [0, 0]
      if (!to) {
        const last = db.prepare(`SELECT max(at) AS m FROM chat WHERE speaker IN (${marks})`).get(...p.speakers)?.m
        if (!last) continue
        const d = new Date(last); d.setHours(0, 0, 0, 0); from = d.getTime(); to = from + DAY_MS
      }
      const rows = db.prepare(`SELECT at, place, speaker, text, text_tw FROM chat WHERE at >= ? AND at < ? AND (speaker IN (${marks}) OR ${p.speakers.map(() => 'text_tw LIKE ?').join(' OR ')}) ORDER BY at`).all(from, to, ...p.speakers, ...p.speakers.map((x) => `%回覆 ${toTw(x)}那則%`))
      const when = span?.to ? `「${span.label}」` : ''
      if (!rows.length) { out.push(`（${lead}說到「${p.name}」${when}，群組的原話存檔裡那天沒有${p.name}說的話。）`); continue }
      const pick = pickLines(rows, text, p.name)
      out.push(`（${lead}說到「${p.name}」${when}，程式從群組的原話存檔翻出${p.name}${span?.to ? '那天' : `最近一次（${clockStamp(new Date(from)).slice(5, 10)}）`}在群裡說的、和別人回覆他時引用的（一字不改，照時間排${pick.more ? `；那天還有 ${pick.more} 則沒放，group_log 翻得到` : ''}）：\n${pick.lines.join('\n')}\n）`)
    }
    return out.length ? `\n\n${out.join('\n\n')}` : ''
  }) ?? ''
}
