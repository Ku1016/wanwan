


import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'
import { askModel, replyLines, STOCK } from './mind.js'
import { toTw, twReady } from './tw.js'
import { forLearning } from './ai-names.js'
import { embedTexts } from './related.js'


export const EXPRESSIONS = { file: path.join(BRIDGE_DIR, 'expressions.json'), similar: 30, random: 10, max: 3, waitMs: 4000 }


export function readExpressions(file = EXPRESSIONS.file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).filter((e) => e?.situation && e?.style) } catch { return [] }
}


function grams(t) {
  const a = [...toTw(String(t)).replace(/[\s\p{P}\p{S}]/gu, '')], out = new Set(a)
  for (let i = 0; i < a.length - 1; i += 1) out.add(a[i] + a[i + 1])
  return out
}




export const BLANK = /x{2,}|某某|某人|某事|某物/i
export const withoutBlanks = (list) => (list ?? []).filter((e) => !BLANK.test(String(e?.style ?? '')))



const bareStyle = (s) => toTw(String(s ?? '')).replace(/^使用\s*/, '').replace(/[\s\p{P}\p{S}]/gu, '')
export const isQuote = (e) => { const st = bareStyle(e?.style); return [...st].length >= 4 && Boolean(e?.source) && bareStyle(e.source).includes(st) }



export const AT_STYLE = /[@＠]/
export const withoutAt = (list) => (list ?? []).filter((e) => !AT_STYLE.test(String(e?.style ?? '')))

export const usableHabits = (list) => withoutAt(withoutBlanks(list)).filter((e) => !isQuote(e))





export async function pickHabits(chat, { ask = askModel, file = EXPRESSIONS.file, rand = Math.random, own: own0 = [], now = Date.now(), allow } = {}) {
  await twReady 
  const compatible = r => !allow || allow(r.style)
  const own = usableHabits(own0).filter(compatible) 
  const list = own.length >= LIVE.own ? own : [...own, ...usableHabits(readExpressions(file)).filter(compatible)], lines = replyLines(chat)
  if (!list.length || !lines.length) return []
  const q = grams(String(chat).split('\n').slice(-3).map((l) => l.replace(/^[^：:]{1,40}[：:]/, '')).join(' '))
  const score = (e) => { const g = grams(e.situation + e.style); let n = 0; for (const x of g) if (q.has(x)) n += x.length; return n / Math.sqrt(g.size + 4) }
  const ranked = list.map((e, i) => ({ i, n: score(e) })).sort((a, b) => b.n - a.n)
  const fresh = freshOf(own, now).length 
  const cand = [...new Set([...ranked.slice(0, EXPRESSIONS.similar).map((x) => x.i), ...Array.from({ length: fresh ? Math.min(fresh, EXPRESSIONS.random) : EXPRESSIONS.random }, (_, k) => (fresh ? k : Math.floor(rand() * list.length)))])]
  const content = `依最近對話挑選至多三個適合的表達習慣。沒有合適項目時可留空。只回傳 JSON 物件，selected_ids 是候選編號陣列。\n最近對話\n${lines.slice(-10).join('\n')}\n候選\n${cand.map(i => `${i}. ${list[i].situation} → ${list[i].style}`).join('\n')}`
  try {
    const { message } = await ask({ messages: [{ role: 'user', content }], max_tokens: 200 })
    const ids = JSON.parse(/\{[\s\S]*\}/.exec(String(message?.content ?? ''))?.[0] ?? '{}').selected_ids ?? []
    return [...new Set(ids.map(Number))].filter((i) => cand.includes(i)).slice(0, EXPRESSIONS.max).map((i) => list[i])
  } catch { return [] }
}





export const NEAR = { n: 3, min: 0.55, batch: 48, waitMs: 1500, cache: 6000 }
const nearCache = new Map()
const unitF = (v) => { const n = Math.hypot(...v) || 1; return Float32Array.from(v, (x) => x / n) }
const remember = (cache, key, v, max) => { cache.set(key, v); if (cache.size > max) cache.delete(cache.keys().next().value) }

const within = async (p, ms) => { let t; try { return await Promise.race([Promise.resolve(p), new Promise((ok) => { t = setTimeout(() => ok(null), ms) })]) } catch { return null } finally { clearTimeout(t) } }

export async function nearHabits(analysis, list0, { embed = embedTexts, cache = nearCache, n = NEAR.n, min = NEAR.min, batch = NEAR.batch, waitMs = NEAR.waitMs, max = NEAR.cache } = {}) {
  await twReady 
  const list = usableHabits(list0), q = String(analysis ?? '').replace(/\s+/g, ' ').trim()
  if (!q || !list?.length) return []
  const todo = [...new Set(list.map((e) => String(e.situation ?? '')).filter((s) => s && !cache.has(s)))].slice(0, batch)
  const got = await within(embed([q.slice(0, 500), ...todo]), waitMs)
  if (!got || got.length !== 1 + todo.length) return []
  todo.forEach((s, i) => remember(cache, s, unitF(got[i + 1]), max))
  const u = unitF(got[0]), seen = new Set(), out = []
  const scored = list.filter((e) => cache.has(e.situation)).map((e) => { const v = cache.get(e.situation); let s = 0; for (let k = 0; k < u.length; k += 1) s += u[k] * v[k]; return { e, s } })
  for (const { e } of scored.filter((x) => x.s >= min).sort((a, b) => b.s - a.s)) {
    const style = String(e.style ?? '').replace(/^使用\s*/, '').trim()
    if (!style || seen.has(style)) continue
    seen.add(style); out.push({ situation: e.situation, style })
    if (out.length >= n) break
  }
  return out
}

export async function warmHabits(list, { embed = embedTexts, cache = nearCache, max = NEAR.cache } = {}) {
  const todo = [...new Set((list ?? []).map((e) => String(e.situation ?? '')).filter((s) => s && !cache.has(s)))]
  let done = 0
  for (let i = 0; i < todo.length; i += 128) {
    const part = todo.slice(i, i + 128), got = await embed(part)
    if (!got || got.length !== part.length) break
    part.forEach((s, k) => remember(cache, s, unitF(got[k]), max)); done += part.length
  }
  return done
}


export const LEARN_PROMPT = (chat) => `${chat}\n只整理這段訊息中一般成員的表達習慣。排除 SELF、姓名、個資與無法對回來源的片段。每項以 situation 概括情境，以 style 描述措辭，各限二十字。id 填對應訊息的編號字串。輸出 JSON 陣列，最多十項，沒有合適資料時回傳 []。`


export async function learnExpressions(rows, { ask = askModel, size = 30, par = 8, log = () => {} } = {}) {
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const chunks = []
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size))
  const out = [], seen = new Set()
  for (let i = 0; i < chunks.length; i += par) {
    const got = await Promise.all(chunks.slice(i, i + par).map(async (c) => {
      const chat = c.map((r, k) => `[id:${k}] 人${String(r.who ?? '').slice(0, 4)}：${one(r.text).slice(0, 120)}`).join('\n')
      try { const { message } = await ask({ messages: [{ role: 'user', content: LEARN_PROMPT(chat) }], max_tokens: 800 }); return JSON.parse(/\[[\s\S]*\]/.exec(String(message?.content ?? ''))?.[0] ?? '[]') } catch { return [] }
    }))
    got.forEach((arr, k) => {
      for (const e of Array.isArray(arr) ? arr : []) {
        const src = /^\d+$/.test(String(e?.id ?? '')) ? chunks[i + k][Number(e.id)] : null 
        const x = { situation: one(e?.situation), style: one(e?.style), ...(src ? { who: String(src.who ?? ''), source: one(src.text).slice(0, 120) } : {}) }
        if (x.situation && x.style && !seen.has(x.situation + x.style)) { seen.add(x.situation + x.style); out.push(x) }
      }
    })
    log(`學到第 ${Math.min(i + par, chunks.length)}／${chunks.length} 段，${out.length} 條`)
  }
  return out
}






export const LIVE = { db: path.join(BRIDGE_DIR, 'learned.db'), every: 30, show: 4, own: 30, minChars: 2, nowMs: 30 * 60_000 }

export const freshOf = (rows, now = Date.now()) => { const k = (rows ?? []).findIndex((r) => !(Number(r?.last_at) > now - LIVE.nowMs)); return k < 0 ? [...(rows ?? [])] : rows.slice(0, k) }
let DatabaseSync = null
try { ({ DatabaseSync } = await import('node:sqlite')) } catch { /* 公開版省略內部註記 */ }


export function openLearned(file = LIVE.db) {
  if (!DatabaseSync) return null
  try {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec(`CREATE TABLE IF NOT EXISTS expressions (
      id INTEGER PRIMARY KEY, place TEXT NOT NULL, situation TEXT NOT NULL, style TEXT NOT NULL,
      who TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', heard INTEGER NOT NULL DEFAULT 1,
      first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, UNIQUE(place, situation, style))`)
    db.exec('CREATE INDEX IF NOT EXISTS expressions_place ON expressions(place, last_at)')
    return db
  } catch { return null }
}


const REPLY_MARK = /^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, DIRTY_SOURCE = /那則「/


const usable = (r) => (!r.who || forLearning(r.who)) && !DIRTY_SOURCE.test(String(r.source ?? '')) && !STOCK.test(String(r.style ?? ''))

export function createLearner({ ask = askModel, db = openLearned(), every = LIVE.every, now = () => Date.now(), log = () => {} } = {}) {
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const buf = new Map(), busy = new Set() 
  
  function save(place, got) {
    const put = db.prepare(`INSERT INTO expressions (place, situation, style, who, source, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(place, situation, style) DO UPDATE SET heard = heard + 1, last_at = excluded.last_at`)
    for (const e of got) put.run(place, e.situation, e.style, e.who ?? '', e.source ?? '', now(), now())
    return got.length
  }
  
  function hear(place, who, text) {
    
    
    
    
    const t = one(String(text ?? '').replace(REPLY_MARK, ' ').replace(/@[^\s（(]+(?:[（(][^）)]*[）)])?/g, ' ').replace(/（[^）]*）|\[[^\]]*\]/g, ' '))
    if (!db || !place || [...t].length < LIVE.minChars) return undefined
    const rows = buf.get(place) ?? []
    rows.push({ who: String(who ?? ''), text: t })
    buf.set(place, rows)
    if (rows.length < every || busy.has(place)) return undefined
    buf.set(place, []); busy.add(place)
    return learnExpressions(rows, { ask, size: rows.length, par: 1 })
      .then((got) => { const n = save(place, got); log(`${place} 學了 ${rows.length} 則，得到 ${n} 條`); return n })
      .catch((err) => { log(`${place} 沒學成：${String(err?.message ?? err).slice(0, 100)}`); return 0 })
      .finally(() => busy.delete(place))
  }
  
  
  
  
  const list = (place) => {
    try {
      const names = [place].flat().filter(Boolean), seen = new Set()
      if (!db || !names.length) return []
      return db.prepare(`SELECT situation, style, who, source, heard, last_at FROM expressions WHERE place IN (${names.map(() => '?').join(',')}) ORDER BY last_at DESC, id DESC`).all(...names)
        .map((r) => ({ ...r })).filter(usable).filter((r) => { const k = `${r.situation}\n${r.style}`; return !seen.has(k) && seen.add(k) })
    } catch { return [] }
  }
  return { hear, list, count: (place) => list(place).length }
}




export function allLearned(file = LIVE.db) {
  if (!DatabaseSync || !fs.existsSync(file)) return []
  const db = new DatabaseSync(file, { readOnly: true, timeout: 500 })
  try {
    return db.prepare('SELECT id, place, situation, style, who, source, heard, last_at FROM expressions ORDER BY last_at DESC, id DESC').all().map((r) => ({ ...r })).filter(usable)
  } finally { db.close() }
}


export function dropLearned(ids, file = LIVE.db) {
  const list = [ids].flat().map(Number).filter(Number.isInteger)
  if (!DatabaseSync || !list.length || !fs.existsSync(file)) return 0
  const db = new DatabaseSync(file, { timeout: 3000 })
  try {
    const del = db.prepare('DELETE FROM expressions WHERE id = ?')
    db.exec('BEGIN')
    try { const n = list.reduce((sum, id) => sum + Number(del.run(id).changes), 0); db.exec('COMMIT'); return n } catch (err) { db.exec('ROLLBACK'); throw err }
  } finally { db.close() }
}



export function dropExpression(pairs, file = EXPRESSIONS.file) {
  const key = (e) => `${e?.situation}\u0000${e?.style}`, gone = new Set([pairs].flat().map(key))
  let all
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return 0 }
  if (!Array.isArray(all)) return 0
  const rest = all.filter((e) => !gone.has(key(e)))
  if (rest.length !== all.length) fs.writeFileSync(file, `${JSON.stringify(rest, null, 1)}\n`)
  return all.length - rest.length
}





export function learnedFact(rows, { n = LIVE.show, rand = Math.random, now = Date.now() } = {}) {
  const pool = freshOf(rows, now).map((r) => ({ r, w: Math.sqrt(Number(r.heard) || 1) })), out = []
  while (out.length < n && pool.length) {
    let x = rand() * pool.reduce((s, p) => s + p.w, 0), i = 0
    while (i < pool.length - 1 && (x -= pool[i].w) > 0) i += 1
    out.push(pool.splice(i, 1)[0].r)
  }
  if (!out.length) return ''
  return `（這段是程式附的，不是群裡現在說的話：這個群正在聊的這一段（最近 ${LIVE.nowMs / 60_000} 分鐘）裡大家的說法，程式照他們剛說過的話整理的，這是其中 ${out.length} 條：\n${out.map((r) => `- ${r.situation}：${r.style}${r.source ? `（聽到的原話「${r.source.slice(0, 40)}」）` : ''}`).join('\n')}）`
}
