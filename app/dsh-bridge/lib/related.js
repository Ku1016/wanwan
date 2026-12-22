

import fs from 'node:fs'
import path from 'node:path'
import { passages } from './recall.js'
import { clockStamp } from './home.js'


export const GROUP_SIM = 0.72
const TALK_SEG = 5 
export const EMBED_URL = 'http://127.0.0.1:1234/v1/embeddings'
export const EMBED_MODEL = 'text-embedding-bge-m3'
const BATCH = 64
const EMBED_CHARS = 600 


export function collectItems(home, fresh) {
  const items = []
  const dm = fresh.filter((r) => !r.group)
  for (const g of fresh.filter((r) => r.group)) items.push({ src: `群組 ${g.group} ${clockStamp(new Date(g.at))}`, text: g.lines.join('\n') })
  for (let i = 0; i < dm.length; i += TALK_SEG) {
    const seg = dm.slice(i, i + TALK_SEG)
    items.push({ src: `對話 ${clockStamp(new Date(seg[0].at))}`, text: seg.map((r) => [`星夢：${r.me}`, ...(r.her ?? []).map((x) => `我：${x}`)].join('\n')).join('\n') })
  }
  for (const [dir, label] of [['diary', '日記'], ['notes', '筆記']]) {
    let names = []
    try { names = fs.readdirSync(path.join(home, dir)).filter((n) => n.endsWith('.md')).sort() } catch { /* 公開版省略內部註記 */ }
    for (const n of names) for (const p of passages(fs.readFileSync(path.join(home, dir, n), 'utf8'))) items.push({ src: `${label} ${n.replace(/\.md$/, '')}`, text: p })
  }
  return items
}





export const DOWN = { everyMs: 3600_000 }
const downs = new Map() 
const hm = (ms) => clockStamp(new Date(ms)).slice(5, 16)
export function noteDown(what, why, { effect = '', open = '' } = {}, { now = Date.now(), log = (m) => console.warn(m) } = {}) {
  const d = downs.get(what) ?? { since: now, told: -Infinity, down: false }
  if (!d.down) { d.since = now; d.down = true }
  downs.set(what, d)
  if (now - d.told < DOWN.everyMs) return
  d.told = now
  const w = String(why ?? '').slice(0, 60), conn = w !== 'TimeoutError' && !/^HTTP \d/.test(w)
  const how = w === 'TimeoutError' ? '太慢、等到逾時都沒回' : conn ? `連不上（${w || '沒回應'}）` : `有回應、可是回的是錯誤（${w}）`
  log(`[xiaxi-bridge] 本機的${what}${how}${d.since < now ? `，從 ${hm(d.since)} 到現在都這樣` : ''}。${effect}${conn ? open : ''}`)
}

export function noteUp(what, { now = Date.now(), log = (m) => console.warn(m) } = {}) {
  const d = downs.get(what)
  if (!d?.down) return
  d.down = false
  if (d.told < d.since) return
  log(`[xiaxi-bridge] 本機的${what}又問得到了（${hm(d.since)} 起問不到，約 ${Math.max(1, Math.round((now - d.since) / 60_000))} 分鐘）。`)
}
const EMBED_DOWN = { effect: '這段時間回憶卡、表達習慣、突然想起都是空的，新的對話也不會補向量。', open: '到工作台「模型」頁把向量那一列打開。' }


export async function embedTexts(texts) {
  const out = []
  try {
    for (let i = 0; i < texts.length; i += BATCH) {
      const res = await fetch(EMBED_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: EMBED_MODEL, input: texts.slice(i, i + BATCH) }), signal: AbortSignal.timeout(30_000) })
      if (!res.ok) { noteDown('向量模型', `HTTP ${res.status}`, EMBED_DOWN); return null }
      out.push(...(await res.json()).data.map((d) => d.embedding))
    }
  } catch (err) { noteDown('向量模型', err?.cause?.code ?? err?.name ?? err?.message, EMBED_DOWN); return null }
  if (out.length) noteUp('向量模型')
  return out
}

const cosine = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i] } return d / (Math.sqrt(x * y) || 1) }


export function groupBySimilarity(vecs, sim = GROUP_SIM) {
  const groups = []
  vecs.forEach((v, i) => {
    let best = null, top = sim
    for (const g of groups) { const s = cosine(v, g.sum); if (s >= top) { top = s; best = g } }
    if (best) { best.members.push(i); best.sum = best.sum.map((x, k) => x + v[k]) } else groups.push({ members: [i], sum: [...v] })
  })
  return groups.map((g) => g.members).sort((a, b) => b.length - a.length)
}


export function relatedText(items, groups) {
  const block = (idx) => idx.map((i) => `[${items[i].src}]\n${items[i].text}`).join('\n\n')
  if (!groups) return `（向量模型沒開，這次沒有分組，照原本的順序列。）\n\n${block(items.map((_, i) => i))}\n`
  const many = groups.filter((g) => g.length > 1)
  const single = groups.filter((g) => g.length === 1).flat()
  return [...many.map((g, i) => `## 第 ${i + 1} 組（${g.length} 段）\n\n${block(g)}`), ...(single.length ? [`## 沒分到組的（${single.length} 段）\n\n${block(single)}`] : [])].join('\n\n') + '\n'
}


export async function writeRelated(home, fresh, embed = embedTexts) {
  const items = collectItems(home, fresh)
  const vecs = await embed(items.map((x) => x.text.slice(0, EMBED_CHARS)))
  const groups = Array.isArray(vecs) && vecs.length === items.length ? groupBySimilarity(vecs) : null
  fs.mkdirSync(path.join(home, 'live'), { recursive: true })
  fs.writeFileSync(path.join(home, 'live', '相關的記憶.md'), relatedText(items, groups), { mode: 0o600 })
}
