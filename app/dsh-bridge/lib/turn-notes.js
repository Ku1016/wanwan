
import { createHash, randomUUID } from 'node:crypto'
import { TOOLBOX } from './toolbox.js'


export function memoryRef(...parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16)
}


export function createReviews(rec) {
  const prefix = 'm' + randomUUID().slice(0, 6)
  const offered = new Map(), pending = [], indexes = []
  let seq = 0, query = 0
  return {
    get active() { return offered.size > 0 || pending.length > 0 },
    get guide() { return indexes.join('') },
    clear() { offered.clear(); pending.length = 0; indexes.length = 0 },
    
    delivered() {
      if (!pending.length) return
      rec.memory ??= []
      for (const entry of pending.splice(0)) {
        offered.set(entry.id, entry)
        rec.memory.push(entry)
      }
    },
    
    label(text, hits, max) {
      query++
      if (!hits.length) return text
      const lines = new Map(hits.map(h => [h.line, h])), index = []
      
      let room = max - text.length, end = -1
      const result = text.split('\n').map((line, i) => {
        end += line.length + 1
        const h = lines.get(line)
        if (!h || end > max) return line
        lines.delete(line)
        const id = prefix + '-' + (seq + 1)
        const tag = '[' + id + '] '
        seq++
        const ref = h.ref ?? memoryRef(h.channel, h.at, h.place, h.src, h.speaker, h.me, h.her, h.text ?? (h.me == null && h.her == null ? line : undefined))
        pending.push({ id, ref, channel: h.channel })
        if (tag.length > room) { index.push((i + 1) + '=' + id); return line }
        room -= tag.length
        return tag + line
      }).join('\n')
      if (index.length) indexes.push('第' + query + '次 query_memory 結果行號（含空行）與代號：' + index.join('、') + '。')
      return result
    },
    
    mark(value) {
      if (typeof value !== 'string') return
      for (const pair of value.split(/[\s,，]+/)) {
        const [id, mark, extra] = pair.split(':')
        const entry = offered.get(id)
        if (entry && extra == null && ['used', 'noise', 'wrong', 'neutral'].includes(mark)) entry.mark = mark
      }
    },
  }
}


export function observeCall(rec, stage, res) {
  const reason = res.finish || 'unknown'
  const call = (rec.finishes ??= []).push(reason)
  const flag = kind => (rec.anomalies ??= []).push({ stage, call, kind })
  const msg = res.message ?? {}
  if (res.prior) {
    rec.priorFinishes ??= {}
    rec.priorFinishes[call] = res.prior.finish || 'unknown'
    for (const kind of res.prior.kinds) (rec.anomalies ??= []).push({ stage, call, kind, prior: true })
  }
  if (/^(length|max_tokens)$/i.test(reason)) flag('truncated')
  if (!String(msg.content ?? '').trim() && !msg.tool_calls?.length) flag('empty')
  
  const tail = String(msg.content || msg.reasoning_content || '').slice(-600).trim()
  const part = /(.{2,80}?)\1{5,}$/su.exec(tail)?.[1]
  if (part && new Set(part).size > 1) flag('repeat')
}


export function toolObserver(rec) {
  let last, count = 0
  return (key, repeated = false) => {
    count = key && key === last && repeated ? count + 1 : 1
    last = key
    if (count === 3) (rec.anomalies ??= []).push({ stage: 'plan', call: rec.finishes.length, kind: 'loop' })
  }
}


export function abilityFact(analysis, { tools, sid, group }, used, searchTools) {
  const denial = /(?:做不到|沒辦法|沒法|無法|不能|打不開|看不了|發不了|傳不了|沒(?:有)?[^，。！？\n]{0,10}(?:工具|權限|辦法|功能|能力)|不支援)/u
  const clause = analysis.split(/[，,。！？；\n]/).find(s => denial.test(s) && !/^(?:他|她|對方|群友|星夢)/.test(s.trim()))
  if (!clause) return ''
  const query = clause.replace(/^(?:我|自己|目前|現在|這裡|手上|並|真的|還是|也)+/, '')
    .replace(/(?:做不到|沒辦法|沒法|沒(?:有)?|無法|不能|打不開|看不了|發不了|傳不了|不支援|的?(?:工具|權限|辦法|功能|能力))/g, '').trim()
  const exec = { agent: { session: { header: { id: sid } } } }
  const allowed = [...tools.values()].filter(t => !TOOLBOX.never.includes(t.name) && !t.pauseNote?.() && t.handy?.() !== false &&
    (!group || !['alarm', 'bybit'].includes(t.name) || t.ownerAsked?.(exec) === true))
  const last = used.at(-1)
  const candidates = query ? searchTools(query, allowed, 2).map(t => t.name)
    : (last?.failed || last?.isError) && allowed.some(t => t.name === last.name) ? [last.name] : []
  const facts = []
  for (const name of candidates) {
    const result = used.findLast(u => u.name === name)
    const state = !result ? '本輪未執行' : result.failed || result.isError ? '本輪執行失敗' : '本輪執行過'
    facts.push(name + ' ' + state)
  }
  return facts.length ? '（這裡有的工具：' + facts.join('；') + '。）' : ''
}


export function createResume(plan) {
  const seen = new Set()
  return (c, board = '', afterReceipt = commit => commit()) => {
    const key = c.group ? c.lessonPlace && 'group:' + c.lessonPlace : c.kind === 'user' && 'dm'
    if (!key || seen.has(key)) return ''
    const parts = []
    if (!c.group && c.tools.has('plan')) parts.push(plan?.())
    if (c.tools.has('sing')) parts.push(c.songState?.(c.lessonPlace))
    const line = parts.filter(x => x && !board.includes(x)).join(' ').slice(0, 240)
    afterReceipt(() => seen.add(key))
    return line ? '重開後仍在進行或等你決定的事：' + line : ''
  }
}
