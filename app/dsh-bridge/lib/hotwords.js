







import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'
import { askReranker } from './recall.js'
import { forLearning } from './ai-names.js'
import { toTw } from './tw.js'




export const HOT = { file: path.join(BRIDGE_DIR, 'hotwords.db'), windowMs: 30 * 60_000, minPeople: 2, minLines: 3, lift: 10, maxRate: 0.005, maxLen: 8, wholeMax: 24, top: 5, recallScore: -2, recallPool: 60, recallTop: 3, repeatMs: 2 * 3600_000, deadlineMs: 2000, bgMs: 3600_000 }
const SYSTEM = /請使用新版手機QQ|查收紅包|請使用最新版|戳了戳|拍了拍/

const FRAGMENT = /^(?:[的了是在我你他她它這那就也都還又很有和跟把被給讓要會能可].|.[的了是在我你他她它這那就也都嗎呢吧啊嘛喔哦])$|^[A-Za-z]{1,2}$/
let DatabaseSync = null
try { ({ DatabaseSync } = await import('node:sqlite')) } catch { /* 公開版省略內部註記 */ }


export const cleanLine = (t) => toTw(String(t ?? '').replace(/（回覆[\s\S]*?那則(?:「[\s\S]*?」)?[^）]*）/g, ' ').replace(/（[^）]*）/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/@\S+/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[A-Za-z]:[\\/]\S+/g, ' ')).replace(/\s+/g, ' ').trim()

export function phrases(text, { maxLen = HOT.maxLen, wholeMax = HOT.wholeMax, cut = null } = {}) {
  const t = cut ? cleanLine(text).replace(cut, ' ') : cleanLine(text), out = new Set()
  for (const run of t.split(/[^\p{Script=Han}A-Za-z0-9]+/u)) { const a = [...run]; for (let i = 0; i < a.length; i += 1) for (let n = 2; n <= maxLen && i + n <= a.length; n += 1) out.add(a.slice(i, i + n).join('')) }
  const whole = t.replace(/\s+/g, '')
  if ([...whole].length >= 2 && [...whole].length <= wholeMax) out.add(whole)
  return out
}


export function createBackground(texts, { now = Date.now, bgMs = HOT.bgMs } = {}) {
  let lines = null, at = 0, memo = new Map()
  const load = () => { if (!lines || now() - at > bgMs) { try { lines = (texts() ?? []).map(cleanLine).filter(Boolean) } catch { lines = [] } at = now(); memo = new Map() } return lines }
  return { rate(g) { const ls = load(); if (!ls.length) return 0; if (!memo.has(g)) { let n = 0; for (const l of ls) if (l.includes(g)) n += 1; memo.set(g, n / ls.length) } return memo.get(g) } }
}



export function hotWords(lines, rate, { names = [], minPeople = HOT.minPeople, minLines = HOT.minLines, lift = HOT.lift, maxRate = HOT.maxRate, top = HOT.top } = {}) {
  const seen = new Map(), who = [...names, ...lines.map((l) => l.who)].map((n) => toTw(String(n ?? ''))).filter(Boolean)
  const isName = (g) => /晚晚|汀晚|小雨/.test(g) || who.some((n) => n.includes(g))
  const cut = new RegExp(['晚晚', '汀晚', '小雨', ...new Set(who.map((n) => n.replace(/[（(].*$/, '').trim()).filter((n) => [...n].length >= 2))].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  const used = lines.filter((l) => !SYSTEM.test(cleanLine(l.text)))
  for (const { who: w, text } of used) for (const g of phrases(text, { cut })) { const x = seen.get(g) ?? { phrase: g, lines: 0, people: new Set(), example: '' }; x.lines += 1; x.people.add(w); if (!x.example) x.example = cleanLine(text); seen.set(g, x) }
  let cand = [...seen.values()].filter((x) => x.people.size >= minPeople && (x.lines >= minLines || x.people.size >= 3) && !isName(x.phrase) && !FRAGMENT.test(x.phrase))
  cand = cand.filter((x) => !cand.some((y) => y !== x && y.phrase.length > x.phrase.length && y.phrase.includes(x.phrase) && y.lines >= x.lines * 0.7)) 
  cand = cand.filter((x) => { const r = rate(x.phrase); return r < maxRate && x.lines / Math.max(1, used.length) >= lift * r })
  return cand.sort((a, b) => b.people.size - a.people.size || b.lines - a.lines).slice(0, top).map((x) => ({ phrase: x.phrase, people: x.people.size, lines: x.lines, example: x.example.slice(0, 40) }))
}


function withDb(file, fn) {
  if (!DatabaseSync) return null
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS hotwords (id INTEGER PRIMARY KEY, place TEXT NOT NULL, phrase TEXT NOT NULL, people INTEGER NOT NULL, lines INTEGER NOT NULL,
      example TEXT NOT NULL DEFAULT '', times INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, UNIQUE(place, phrase))`)
    return fn(db)
  } finally { db.close() }
}


export function rememberHot(file, place, list, { now = Date.now() } = {}) {
  return withDb(file, (db) => {
    const put = db.prepare(`INSERT INTO hotwords (place, phrase, people, lines, example, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(place, phrase) DO UPDATE SET people = max(people, excluded.people), lines = max(lines, excluded.lines),
      times = times + (CASE WHEN excluded.last_at - last_at > ${HOT.windowMs} THEN 1 ELSE 0 END), last_at = excluded.last_at`)
    for (const x of list) put.run(place, x.phrase, x.people, x.lines, x.example ?? '', now, now)
    return list.length
  }) ?? 0
}



export async function recallHot(file, query, { rank = askReranker, exclude = new Set(), minScore = HOT.recallScore, top = HOT.recallTop } = {}) {
  const q = cleanLine(query)
  if ([...q].length < 2) return []
  const rows = (withDb(file, (db) => db.prepare('SELECT place, phrase, people, times, last_at, example FROM hotwords ORDER BY last_at DESC LIMIT ?').all(HOT.recallPool)) ?? []).filter((r) => !exclude.has(r.phrase))
  if (!rows.length) return []
  const scores = await rank(q.slice(0, 200), rows.map((r) => `${r.phrase}（${r.example}）`))
  if (!Array.isArray(scores)) return []
  return rows.map((r, i) => ({ ...r, score: Number(scores[i]) })).filter((r) => r.score >= minScore).sort((a, b) => b.score - a.score).slice(0, top)
}


export function hotFact(list) {
  return list.length ? `（這個群這半小時好幾個人都在用的詞，程式數的：${list.map((x) => `「${x.phrase}」（${x.people} 個人說過）`).join('、')}。用不用你決定。）` : ''
}
export function recallFact(list, mine = () => 0) {
  const md = (t) => new Date(t).toLocaleDateString('sv-SE').slice(5)
  return list.length ? `（之前聊到差不多的事時，大家用過的詞，程式從記下來的翻的：${list.map((x) => { const n = mine(x.phrase); return `「${x.phrase}」（${md(x.last_at)} 在${String(x.place).replace(/^(QQ|DC)・/, '')}，${x.people} 個人說過${n ? `；你自己也用過 ${n} 次` : ''}）` }).join('、')}。用不用你決定。）` : ''
}


export function createHot({ file = HOT.file, background = () => [], rank = askReranker, mine = () => 0, now = Date.now, log = () => {} } = {}) {
  const bg = createBackground(background, { now })
  const shown = new Map() 
  const recent = (place) => new Set([...(shown.get(place) ?? new Map())].filter(([, t]) => now() - t < HOT.repeatMs).map(([p]) => p))
  const mark = (place, list) => { const m = shown.get(place) ?? new Map(); for (const x of list) m.set(x.phrase, now()); shown.set(place, m) }
  
  const back = async (query, exclude) => { let timer; try { return await Promise.race([recallHot(file, query, { rank, exclude }).catch(() => []), new Promise((r) => { timer = setTimeout(() => r([]), HOT.deadlineMs) })]) } finally { clearTimeout(timer) } }
  return {
    
    async forGroup(place, rows, query = '') {
      const here = (rows ?? []).filter((r) => (r.place ?? '') === place)
      
      const win = here.filter((r) => forLearning(r.speaker, { mine: r.mine }) && now() - Date.parse(r.at) < HOT.windowMs).map((r) => ({ who: r.speaker, text: r.text }))
      const hot = hotWords(win, (g) => bg.rate(g), { names: here.map((r) => r.speaker) })
      if (hot.length) { try { rememberHot(file, place, hot, { now: now() }) } catch (err) { log('常用詞沒記成：', String(err?.message ?? err).slice(0, 100)) } }
      const seen = recent(place)
      const nowHot = hot.filter((x) => !seen.has(x.phrase))
      const old = query ? await back(query, new Set([...hot.map((x) => x.phrase), ...seen])) : []
      mark(place, [...nowHot, ...old])
      return [hotFact(nowHot), recallFact(old, mine)].filter(Boolean).join('\n\n')
    },
    
    async forDm(text) {
      const old = await back(text, recent(''))
      mark('', old)
      return recallFact(old, mine)
    },
  }
}
