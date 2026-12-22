


import path from 'node:path'
import { clockStamp, readJson, writeJson } from './home.js'
import { BRIDGE_DIR } from './paths.js'

export const PENDING_FILE = path.join(BRIDGE_DIR, 'pending.json')

export const PENDING = { open: 10, text: 120, staleMs: 24 * 3600_000 }


export function readPending(file = PENDING_FILE, now = Date.now()) {
  const d = readJson(file, {})
  return (Array.isArray(d.items) ? d.items : []).filter((it) => it && Number.isInteger(it.id) && it.text && now - Number(it.at) < PENDING.staleMs)
}


export function pendingLines(file = PENDING_FILE, now = Date.now()) {
  const items = readPending(file, now)
  return items.length ? `你記著、還沒了的（pending 可以改）：\n${items.map((it) => `- #${it.id} ${it.text}${it.wait ? `（在等：${it.wait}）` : ''}（${clockStamp(new Date(it.at)).slice(5, 16)} 記的）`).join('\n')}` : ''
}


const field = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, PENDING.text) : ''


export function pendingTool({ file = PENDING_FILE, now = () => Date.now() } = {}) {
  return {
    name: 'pending',
    description: `記著還沒了的事：答應了還沒做的、在等的、對方現在的狀態。action=add 記一件（text，最多 ${PENDING.text} 字，選填 wait 等待條件），update 改等待條件（id、wait），done 劃掉一件（id，選填 proof 完成依據）。記著的每一輪都擺給你看，劃掉或記了超過 ${PENDING.staleMs / 3600_000} 小時就不擺；最多記著 ${PENDING.open} 件。`,
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['add', 'update', 'done'] },
      text: { type: 'string', description: 'add 用：要記著的事。' },
      id: { type: 'integer', description: 'update、done 用：# 後面的數字。' },
      wait: { type: 'string', description: '在等什麼，空字串清除。' },
      proof: { type: 'string', description: '你提供的完成依據，只附在劃掉的結果裡。' },
    }, required: ['action'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }] },
    async execute(args = {}) {
      const t = now(), items = readPending(file, t), last = Math.max(Number(readJson(file, {}).last) || 0, 0, ...items.map((it) => it.id)) 
      if (args.action === 'add') {
        const text = String(args.text ?? '').replace(/\s+/g, ' ').trim()
        if (!text) return { ok: false, note: 'add 要寫 text：記著什麼。' }
        const row = { id: last + 1, text: text.slice(0, PENDING.text), at: t }
        const wait = field(args.wait)
        if (wait) row.wait = wait
        writeJson(file, { last: row.id, items: [...items, row].slice(-PENDING.open) })
        return { ok: true, note: `記著了（#${row.id}）。` }
      }
      if (args.action === 'done' || args.action === 'update') {
        const id = Number(args.id), row = items.find(it => it.id === id)
        if (!row) return { ok: false, note: `沒有 #${args.id} 這件（記著的：${items.map((it) => `#${it.id}`).join('、') || '沒有'}）。` }
        if (args.action === 'update') {
          if (typeof args.wait !== 'string') return { ok: false, note: 'update 要寫 wait，空字串可以清除等待條件。' }
          const wait = field(args.wait)
          if (wait) row.wait = wait
          else delete row.wait
          writeJson(file, { last, items })
          return { ok: true, note: `已更新 #${id} 的等待條件。` }
        }
        const proof = field(args.proof)
        writeJson(file, { last, items: items.filter((it) => it.id !== id) })
        return { ok: true, note: `劃掉了（#${id}）。` + (proof ? `你提供的完成依據（未核實）：${proof}` : '') }
      }
      return { ok: false, note: 'action 只有 add（記一件）、update（改等待條件）和 done（劃掉一件）。' }
    },
  }
}
