





import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRIDGE_DIR } from './paths.js'
import { askReranker } from './recall.js'
import { askJudge } from './subconscious.js'






export const MEME = {
  db: path.join(os.homedir(), 'dsh-mcp', 'dsh-memewiki', 'data', 'memes.db'),
  extra: path.join(path.dirname(fileURLToPath(import.meta.url)), 'meme-extra.json'),
  minScore: 0, askScore: -4, askMax: 2, perLine: 3, most: 2, repeatMs: 10 * 60_000 /* 公開版省略內部註記 */, hintChars: 140, entryChars: 900, browseMax: 8, deadlineMs: 3000,
  
  heard: path.join(BRIDGE_DIR, 'meme-heard.jsonl'), heardMs: 24 * 3600_000, heardShow: 6,
}


let DatabaseSync = null
try { ({ DatabaseSync } = await import('node:sqlite')) } catch { /* 公開版省略內部註記 */ }

let conn = null

function db(file = MEME.db) {
  if (conn) return conn
  try { if (DatabaseSync && fs.existsSync(file)) conn = new DatabaseSync(file, { readOnly: true }) } catch { conn = null }
  return conn
}

const cut = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }


export function entryText(row, max = MEME.entryChars) {
  if (!row) return ''
  return [`「${row.title}」`, row.tags ? `標籤：${cut(row.tags, 80)}` : '', row.usage ? `怎麼用：${cut(row.usage, Math.floor(max * 0.55))}` : '', (row.summary || row.origin) ? `出處：${cut(row.summary || row.origin, Math.floor(max * 0.4))}` : ''].filter(Boolean).join('\n')
}

let extraRows = null

export function extraMemes(file = MEME.extra) {
  if (file === MEME.extra && extraRows) return extraRows
  let rows = []
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')).map((e) => ({ title: e.title, title_hans: e.hans || e.title, tags: e.tags || '本機補充詞條', usage: e.usage, summary: e.origin || '', aliases: e.aliases ?? [] })).filter((e) => e.title && e.usage) } catch { /* 公開版省略內部註記 */ }
  if (file === MEME.extra) extraRows = rows
  return rows
}


export function searchMeme(q, d = db(), extra = extraMemes()) {
  const s = String(q ?? '').trim()
  const mine = s && extra.find((e) => [e.title, e.title_hans, ...e.aliases].includes(s))
  if (mine) return mine
  if (!s || !d) return null
  const one = (sql, ...a) => d.prepare(sql).get(...a) ?? null
  return one('SELECT * FROM memes WHERE title = ? OR title_hans = ?', s, s)
    ?? one("SELECT * FROM memes WHERE aliases IS NOT NULL AND instr(',' || lower(aliases) || ',', ',' || lower(?) || ',') > 0 LIMIT 1", s)
    ?? one("SELECT * FROM memes WHERE lower(title) LIKE lower(?) || '%' OR lower(title_hans) LIKE lower(?) || '%' ORDER BY length(title) LIMIT 1", s, s)
    ?? one('SELECT * FROM memes WHERE length(title) >= 2 AND (instr(?, title) > 0 OR instr(?, title_hans) > 0) ORDER BY length(title) DESC LIMIT 1', s, s)
    ?? (s.length >= 2 ? one('SELECT * FROM memes WHERE instr(title, ?) > 0 OR instr(title_hans, ?) > 0 ORDER BY length(title) LIMIT 1', s, s) : null)
}


export function browseMemes(tag = '', n = 5, d = db()) {
  if (!d) return []
  const k = Math.max(1, Math.min(MEME.browseMax, Number(n) || 5))
  const t = String(tag ?? '').trim()
  return t ? d.prepare('SELECT * FROM memes WHERE instr(tags, ?) > 0 ORDER BY random() LIMIT ?').all(t, k) : d.prepare('SELECT * FROM memes ORDER BY random() LIMIT ?').all(k)
}


export function memeTool({ open = db, extra = extraMemes() } = {}) {
  return {
    name: 'meme_wiki',
    description: '梗百科（本機詞庫，6792 條網路梗）：action=search 查一個詞是什麼梗、怎麼用、出處；action=browse 隨手翻幾條（可以給 tag 只翻那一類，例如「遊戲梗」「諧音梗」「表情包」）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['search', 'browse'] },
        q: { type: 'string', description: 'search 用：要查的詞。' },
        tag: { type: 'string', description: 'browse 用：只翻這個標籤的（不給就隨便翻）。' },
        n: { type: 'integer', minimum: 1, maximum: MEME.browseMax, description: 'browse 用：翻幾條，預設 5。' },
      },
      required: ['action'],
    },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒查到：${out.note}]` }] },
    async execute(args = {}) {
      const d = open()
      if (!d) return { ok: false, note: '梗百科的詞庫不在這台電腦上。' }
      try {
        if (args.action === 'browse') {
          const rows = browseMemes(args.tag, args.n, d)
          return rows.length ? { ok: true, note: rows.map((r) => entryText(r, 300)).join('\n\n') } : { ok: false, note: `沒有標籤是「${args.tag}」的梗。` }
        }
        const q = String(args.q ?? '').trim()
        if (!q) return { ok: false, note: 'search 要給 q（要查的詞）。' }
        const row = searchMeme(q, d, extra)
        return row ? { ok: true, note: entryText(row) } : { ok: false, note: `梗百科裡沒有「${q}」。` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}




export const memeDoc = (row) => `${row.title}${row.via ? `（也寫作「${row.via}」）` : ''}：${cut(row.usage || row.summary || '', 200)}`



export const plainText = (t) => String(t ?? '').replace(/（[^）]*）/g, ' ').replace(/\[(?:圖片|表情包[^\]]*|表情[^\]]*|語音|影片|檔案[^\]]*|聊天記錄)\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[A-Za-z]:[\\/]\S+/g, ' ').trim()


export function noteHeard(row, line, { file = MEME.heard, now = Date.now() } = {}) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ at: now, title: row.title, line: cut(line, 60) })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
}




export function heardFact(known = '', { file = MEME.heard, now = Date.now(), n = MEME.heardShow } = {}) {
  let rows = []
  try { rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) } catch { return '' }
  const by = new Map()
  for (const r of rows) {
    if (!(r?.at > now - MEME.heardMs) || r.at > now || !r.title || String(known).includes(r.title)) continue
    const x = by.get(r.title) ?? { title: r.title, n: 0, line: '' }
    x.n += 1; x.line = r.line || x.line; by.set(r.title, x)
  }
  const top = [...by.values()].sort((a, b) => b.n - a.n).slice(0, n)
  if (!top.length) return ''
  return `（這一天你聽到別人用了這些梗，程式當下都附過梗百科的解釋；你的學梗筆記（notes/學梗.md）和學習筆記裡還沒有的有 ${by.size} 個${by.size > top.length ? `，這是聽到最多次的 ${top.length} 個` : ''}：${top.map((x) => `${x.title}（${x.n} 次，像「${x.line}」）`).join('、')}。想再看意思用 meme_wiki 查；要不要記進筆記、記成什麼，你決定。）`
}


export async function usesMeme(line, row, ask = (p) => askJudge(p, { effort: 'off' })) {
  const j = await ask(`下面是群聊裡的一句話，和梗百科的一條梗。判斷這句話裡的「${row.via || row.title}」是不是在用這條梗的意思（玩這個梗、用這個網路說法）；只是字面上剛好出現同樣的字、講的是平常的意思，就不算。\n\n這句話：${line.slice(0, 200)}\n梗：${memeDoc(row)}\n\n只輸出 JSON：{"use": true 或 false}`).catch(() => null)
  return j?.use === true
}








export function createMemeHint({ rank = askReranker, judge = usesMeme, open = db, extra = extraMemes(), now = () => Date.now(), log = () => {}, onHit = null, aliases = false } = {}) {
  let titles = null 
  const shown = new Map() 
  async function find(lines, learns = null) {
    const d = open()
    if (!d) return []
    titles ??= [
      
      ...extra.map((e) => ({ title: e.title, hans: e.title_hans, also: e.aliases.filter((a) => a.length >= 2), row: e })),
      
      
      ...d.prepare('SELECT title, title_hans, aliases FROM memes WHERE length(title) >= 2').all().filter((r) => !extra.some((e) => e.title === r.title)).map((r) => ({ title: r.title, hans: r.title_hans || '', alias: aliases ? String(r.aliases ?? '').split(',').map((a) => a.trim()).filter((a) => a.length >= 3 && a !== r.title) : [] })),
    ]
    const t = now(), out = [], said = [] 
    let asked = 0
    for (const [k, raw] of lines.entries()) {
      
      const line = plainText(raw), learn = !Array.isArray(learns) || learns[k] !== false
      if (line.length < 2 && !titles.some((m) => m.title === line)) continue
      const has = (m) => (m.title.length < 2 ? line === m.title : line.includes(m.title) || (m.hans && line.includes(m.hans)) || m.also?.some((a) => line.includes(a)) || m.alias?.some((a) => line.includes(a))) 
      const hits = titles.filter((m) => !(t - (shown.get(m.title) ?? -Infinity) < hint.repeatMs) && !out.some((o) => o.title === m.title) && has(m))
        .sort((a, b) => b.title.length - a.title.length).slice(0, MEME.perLine)
      if (!hits.length) continue
      
      const rows = hits.map((h) => {
        const row = h.row ?? d.prepare('SELECT * FROM memes WHERE title = ?').get(h.title)
        const via = line.includes(h.title) || (h.hans && line.includes(h.hans)) ? '' : h.alias?.find((a) => line.includes(a))
        return row && (via ? { ...row, via } : row)
      }).filter(Boolean)
      const scores = await rank(line.slice(0, 200), rows.map(memeDoc))
      if (!Array.isArray(scores)) continue
      rows.forEach((r, i) => log(`梗百科：「${line.slice(0, 30)}」→ ${r.title}（重排 ${Number(scores[i]).toFixed(2)}）`))
      const best = scores.reduce((b, s, i) => (s > scores[b] ? i : b), 0)
      let ok = scores[best] >= MEME.minScore
      if (!ok && scores[best] >= MEME.askScore && asked < MEME.askMax) {
        asked += 1
        ok = await judge(line, rows[best]).catch(() => false) === true
        log(`梗百科：「${line.slice(0, 30)}」→ ${rows[best].title} 重排沒過，問模型：${ok ? '是在用' : '不是'}`)
      }
      if (ok) { out.push(rows[best]); said.push({ line, learn }) }
      if (out.length >= MEME.most) break
    }
    for (const r of out) shown.set(r.title, t)
    return out.map((r, i) => ({ r, ...said[i] }))
  }
  async function hint(lines, learns = null) {
    let timer
    const late = new Promise((r) => { timer = setTimeout(() => r([]), MEME.deadlineMs) })
    try {
      const rows = await Promise.race([find(Array.isArray(lines) ? lines : [lines], learns).catch(() => []), late])
      for (const { r, line, learn } of rows) { if (!learn) continue; try { onHit?.(r, line) } catch { /* 公開版省略內部註記 */ } } 
      return rows.map(({ r }) => `\n\n（梗百科：「${r.title}」${r.via ? `（也寫作「${r.via}」）` : ''}——${cut(r.usage || r.summary || '', MEME.hintChars)}）`).join('')
    } finally { clearTimeout(timer) }
  }
  hint.repeatMs = MEME.repeatMs
  return hint
}
