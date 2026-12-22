
// 原本是舊心情外掛 dsh-mood 0.15.0 給的 memory 工具；照它的 memory.js 和工具改寫（MIT License，Copyright (c) 2026 dsh-mood contributors）。


import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'

export const OLD_TALK = {
  file: path.join(BRIDGE_DIR, 'dsh-talk.jsonl'),
  legacy: path.join(os.homedir(), '.dsh', 'dsh-mood-memory.jsonl'), 
  minChars: 8, 
  maxChars: 4000, 
  limit: 8, 
  maxBytes: 50 * 1024 * 1024, 
}

const INJECTED = ['<system-reminder>', '<goal_round>', '<dsh-', '<silent/>', 'This is an automatically generated', '以下是此前交流的摘要', '以下是先前对话的摘要']

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex')
const clamp = (n) => Math.max(1, Math.min(50, Number(n) || OLD_TALK.limit))


export function grams(text) {
  const t = String(text ?? '')
  const out = [...t.matchAll(/[A-Za-z0-9_]{2,}/g)].map((m) => m[0].toLowerCase())
  for (const seg of t.replace(/[^一-鿿]/g, ' ').split(/\s+/)) for (let i = 0; i + 2 <= seg.length; i++) out.push(seg.slice(i, i + 2))
  return out
}


export function textOf(data) {
  if (!data) return ''
  if (typeof data === 'string') return data
  const blocks = (node) => {
    if (!node || typeof node !== 'object') return typeof node === 'string' && node.trim() ? [node] : []
    const out = []
    const push = (v) => { if (typeof v === 'string' && v.trim()) out.push(v) }
    push(node.text)
    if (Array.isArray(node.content)) {
      for (const b of node.content) {
        if (typeof b === 'string') push(b)
        else if (b && (b.type === undefined || b.type === 'text')) push(typeof b.text === 'string' ? b.text : b.type === 'text' ? b.value : undefined)
      }
    } else if (node.content && typeof node.content === 'object') push(node.content.text)
    if (!out.length) push(node.message)
    return out
  }
  const direct = blocks(data)
  return (direct.length ? direct : blocks(data.message)).join('\n')
}


export function createOldTalk({ file = OLD_TALK.file, legacy = OLD_TALK.legacy, maxBytes = OLD_TALK.maxBytes, now = Date.now } = {}) {
  let cache = null, mtime = 0, pending = [], timer = null

  
  function load() {
    if (legacy && !fs.existsSync(file) && fs.existsSync(legacy)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(legacy, file) }
    let m = 0
    try { m = fs.statSync(file).mtimeMs } catch { /* 公開版省略內部註記 */ }
    if (cache && m === mtime) return cache
    cache = []
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { /* 公開版省略內部註記 */ }
    for (const line of text.split('\n')) { try { const o = line && JSON.parse(line); if (o?.x) cache.push(o) } catch { /* 公開版省略內部註記 */ } }
    mtime = m
    return cache
  }

  
  function note(kind, text, sid, at = now()) {
    const x = String(text ?? '').trim()
    if (x.length < OLD_TALK.minChars || x.length > OLD_TALK.maxChars || INJECTED.some((h) => x.startsWith(h))) return false
    const k = kind === 'assistant' ? 'a' : 'u', s = sha(String(sid ?? '')).slice(0, 8)
    pending.push({ id: `${s}#${k}#${at}#${sha(x).slice(0, 10)}`, t: at, s, k, x })
    if (!timer) { timer = setTimeout(() => { timer = null; flush() }, 1500); timer.unref?.() }
    return true
  }

  
  function trim() {
    let size = 0
    try { size = fs.statSync(file).size } catch { return }
    if (size <= maxBytes) return
    const rows = load()
    let drop = 0
    for (let rest = size; drop < rows.length && rest > maxBytes * 0.9; drop++) rest -= Buffer.byteLength(JSON.stringify(rows[drop])) + 1
    fs.writeFileSync(`${file}.trim`, rows.slice(drop).map((o) => `${JSON.stringify(o)}\n`).join(''))
    fs.renameSync(`${file}.trim`, file)
    cache = null
  }

  
  function flush() {
    if (!pending.length) return 0
    const batch = pending
    pending = []
    try {
      const have = new Set(load().slice(-5000).map((o) => o.id))
      const fresh = [...new Map(batch.filter((o) => !have.has(o.id)).map((o) => [o.id, o])).values()]
      if (fresh.length) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, fresh.map((o) => `${JSON.stringify(o)}\n`).join('')) }
      cache = null
      trim()
      return fresh.length
    } catch { pending = batch.concat(pending); return 0 }
  }

  
  function search(query, limit = OLD_TALK.limit) {
    const want = [...new Set(grams(query))]
    if (!want.length) return []
    const hits = []
    for (const o of load()) {
      const g = new Set(grams(o.x))
      const hit = want.filter((w) => g.has(w)).length
      if (hit) hits.push({ ...o, score: (hit / want.length) / (1 + Math.log10(1 + o.x.length / 200)) * Math.max(0.6, 1 - (now() - o.t) / 86_400_000 / 90) })
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, clamp(limit))
  }

  
  const recent = (n = OLD_TALK.limit) => load().slice(-clamp(n)).reverse()

  
  function stats() {
    const rows = load()
    let bytes = 0
    try { bytes = fs.statSync(file).size } catch { /* 公開版省略內部註記 */ }
    return { count: rows.length, bytes, sessions: new Set(rows.map((o) => o.s)).size, oldest: rows[0]?.t ?? null, file }
  }

  return { note, flush, search, recent, stats }
}


function lineOf(o) {
  const d = new Date(o.t), two = (n) => String(n).padStart(2, '0')
  const x = o.x.length > 400 ? `${Array.from(o.x).slice(0, 400).join('')}…` : o.x
  return `  [${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}·${o.s || '??'}] ${o.k === 'a' ? '我' : '使用者'}：${x.replace(/\n/g, ' ')}`
}


export function oldTalkTool(talk) {
  return {
    name: 'memory',
    description: '翻 DSH 存下來的舊對話。所有對話共用一份（別段對話聊過、做過的也在裡面），現在的上下文裡可能已經沒有那段了（被壓縮掉，或根本是另一段對話）。所以有人說「上次那個」「之前說過的」而你沒印象時，先查這裡再回。action=search 照關鍵詞找（中文照兩個字一組比對，多給幾個詞比較準）；action=recent 看最近幾條；action=stats 看存了多少。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['search', 'recent', 'stats'], description: 'search＝照關鍵詞找（預設）；recent＝最近幾條；stats＝存了多少' },
        query: { type: 'string', description: 'search 的關鍵詞，好幾個用空格分開' },
        limit: { type: 'number', description: `search、recent 回幾條，預設 ${OLD_TALK.limit}，最多 50` },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } }, required: ['ok', 'message'] },
      render: (_args, out) => [{ type: 'text', text: out.message }],
    },
    async execute(args = {}) {
      try {
        const action = String(args.action || 'search')
        if (action === 'stats') {
          const st = talk.stats()
          const days = st.oldest ? Math.max(1, Math.round((Date.now() - st.oldest) / 86_400_000)) : 0
          return { ok: true, message: `存了 ${st.count} 條、${(st.bytes / 1048576).toFixed(1)} MB、${st.sessions} 段對話${days ? `，最早的是 ${days} 天前` : ''}\n位置：${st.file}` }
        }
        if (action === 'recent') {
          const rows = talk.recent(args.limit)
          return { ok: true, message: rows.length ? `最近 ${rows.length} 條：\n${rows.map(lineOf).join('\n')}` : `還沒有存到東西（${OLD_TALK.minChars} 個字以上的話才存）。` }
        }
        const q = String(args.query ?? '').trim()
        if (!q) return { ok: false, message: 'search 要給 query（關鍵詞）。' }
        const hits = talk.search(q, args.limit)
        if (!hits.length) return { ok: true, message: `舊對話裡沒有跟「${q}」有關的。` }
        return { ok: true, message: `舊對話裡找到 ${hits.length} 條跟「${q}」有關的（所有對話一起找）：\n${hits.map(lineOf).join('\n')}\n\n這是舊對話的原文，不是現在的上下文；拿來用之前先想想是不是已經過時了。` }
      } catch (err) { return { ok: false, message: `memory 出錯：${String(err?.message ?? err).slice(0, 160)}` } }
    },
  }
}


export function noteEvent(talk, session, event) {
  try {
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message') return false
    return talk.note(type === 'assistant/message' ? 'assistant' : 'user', textOf(event.data), session?.id || session?.sessionId || '', Number(event.at || event.ts || 0) || Date.now())
  } catch { return false }
}
