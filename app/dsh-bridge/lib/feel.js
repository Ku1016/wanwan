




import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'
import { toTw, twReady } from './tw.js'


export const FEEL = { file: path.join(BRIDGE_DIR, 'feel.json'), fadeMs: 3 * 3600_000, chars: 1500, max: 60, waitMs: 1500, word: 8 /* 公開版省略內部註記 */ }


export function feelNow({ file = FEEL.file, now = Date.now() } = {}) {
  try {
    const f = JSON.parse(fs.readFileSync(file, 'utf8'))
    return f?.text && now - Date.parse(f.at) < FEEL.fadeMs ? f : null
  } catch { return null }
}






export function feelWord(text) {
  const w = String(text ?? '').trim().split(/[，,。．.；;、！!？?\s]/)[0]
  return w.length <= FEEL.word ? w : ''
}









export async function updateFeel(happened, { ask, system = '', seen = false, file = FEEL.file, now = () => Date.now() } = {}) {
  const what = String(happened ?? '').trim().slice(-FEEL.chars)
  if (!what || typeof ask !== 'function') return ''
  
  
  const content = `${seen ? '你剛才看到的：' : '剛才的聊天（舊到新，「你」是你自己說的）：'}\n${what}\n\n${seen ? '看完這些，你現在的心情是怎樣？' : '看到最後那一句的當下，你的心情是怎樣？'}用幾個字寫你現在的心情，像「有點煩」「被逗到了」「想睡」，只寫心情那幾個字。`
  try {
    const { message } = await ask({ messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content }], max_tokens: 80 })
    await twReady
    
    const text = toTw(String(message?.content ?? '').replace(/[（(][^（）()]*[）)]/g, '').replace(/\s+/g, ' ').trim().replace(/^[「『"“]([^「『"“」』"”]*)[」』"”]$/, '$1')).slice(0, FEEL.max)
    if (!text) return ''
    if (!file) return text 
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify({ text, at: new Date(now()).toISOString() })}\n`)
    return text
  } catch { return '' }
}

const dayMs = 86400000
const historyFile = dir => path.join(dir, 'feel-log.jsonl')
const score = (x, low) => Number.isInteger(x) && x >= low && x <= 2 ? x : null


function shortFeeling(value, names = []) {
  if (typeof value !== 'string') return ''
  const text = toTw(value.trim()).replace(/\s+/g, ' ')
  if (/[\d@＠:：<>{}「」『』“”"\\/]|(?:https?|www)\b/iu.test(text)) return ''
  if (['星夢', ...names].some(n => n && (n.length > 1 ? text.includes(toTw(n)) : text === n))) return ''
  return [...text].slice(0, 12).join('')
}


export function feelSeries(dir, now = Date.now(), days = 7) {
  let data
  try { data = fs.readFileSync(historyFile(dir), 'utf8') } catch { return [] }
  const rows = []
  for (const line of data.split('\n')) {
    if (!line) continue
    try {
      const { at, channel, src, text, brain, p, e, scale } = JSON.parse(line)
      if (!Number.isFinite(at) || at > now || at < now - days * dayMs) continue
      if (!['group', 'dm'].includes(channel) || !['self', 'side'].includes(src)) continue
      const word = shortFeeling(text), current = src === 'self' && scale === 2
      const pleasure = src === 'self' ? score(p, -2) : null, energy = src === 'self' ? score(e, 0) : null
      if (word || (current && (pleasure !== null || energy !== null))) {
        rows.push({ at, channel, src, text: word, brain: String(brain || '').slice(0, 80),
          p: pleasure, e: energy, ...(current && { scale }) })
      }
    } catch { /* 公開版省略內部註記 */ }
  }
  return rows.sort((a, b) => a.at - b.at)
}


const trimmed = new Map()
function appendFeeling(dir, row, now) {
  const file = historyFile(dir), day = Math.floor(now / dayMs)
  fs.mkdirSync(dir, { recursive: true })
  if (trimmed.get(file) !== day) {
    if (fs.existsSync(file)) {
      const keep = feelSeries(dir, now, 14)
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, keep.map(r => JSON.stringify(r) + '\n').join(''))
      fs.renameSync(tmp, file)
    }
    trimmed.set(file, day)
  }
  fs.appendFileSync(file, JSON.stringify(row) + '\n')
}


function repeatsLine(text, happened) {
  const clean = s => toTw(s).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
  const word = clean(text)
  if (!word) return false
  return String(happened ?? '').split('\n').some(line => {
    const said = clean(line.replace(/^[^：]{1,60}：/, '').replace(/^（回覆 .*?）/, '').replace(/@你/g, ''))
    return said === word || (word.length >= 4 && said.includes(word)) || (said.length >= 4 && word.includes(said))
  })
}


export async function recordFeeling({ args, channel, brain, names, happened, canEstimate = true, ask, system, dir = BRIDGE_DIR, now = Date.now, enabled = () => true }) {
  const at = now()
  if (!enabled() || !['dm', 'group'].includes(channel)) return
  await twReady
  const p = score(args?.pleasure, -2), e = score(args?.energy, 0)
  let text = shortFeeling(args?.feel, names), src = 'self'
  if (text && repeatsLine(text, happened)) text = ''
  
  if (!text && p === null && e === null) {
    if (!canEstimate || String(args?.feel ?? '').trim() || !happened || !ask || !enabled()) return
    src = 'side'
    const estimate = await updateFeel(happened, { file: null, system: typeof system === 'function' ? system() : system, ask: async body => {
      const result = await ask(body)
      brain = result.usage?.model || ''
      return result
    } })
    text = shortFeeling(estimate, names)
  }
  if (!enabled() || (src === 'side' && (!text || repeatsLine(text, happened)))) return
  appendFeeling(dir, { at, channel, src, text, brain: String(brain || '').slice(0, 80),
    p, e, ...(src === 'self' && { scale: 2 }) }, now())
}
