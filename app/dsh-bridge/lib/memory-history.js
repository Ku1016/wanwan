
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { clockStamp, writeJson } from './home.js'


function load(file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (err) {
    if (err.code === 'ENOENT') return new Map()
    throw err
  }
  const rows = JSON.parse(raw)
  if (!Array.isArray(rows)) throw Error('版本紀錄格式不符')
  const index = new Map()
  for (const row of rows) {
    if (!row?.vid || typeof row.vid !== 'string' || index.has(row.vid) || !Number.isFinite(row.at) ||
        !['add', 'update', 'merge'].includes(row.op) || !Array.isArray(row.from)) throw Error('版本紀錄不完整')
    const parents = new Set()
    for (const v of row.from) {
      if (!index.has(v?.vid) || parents.has(v.vid) || typeof v.text !== 'string' || !v.text.trim()) throw Error('前版缺失或重複')
      parents.add(v.vid)
    }
    if (row.op === 'add' && parents.size || row.op === 'update' && parents.size > 1) throw Error('前版數量不符')
    index.set(row.vid, row)
  }
  return index
}


export function recordVersion(file, op, from, at, items) {
  const rows = load(file)
  if (items.some(it => it.vid && !rows.has(it.vid))) throw Error('版本檔缺少現行條目的紀錄')
  if (!op) return null
  const vid = randomUUID()
  
  const previous = from.filter(it => it.vid).map(it => ({ vid: it.vid, text: it.text, source: it.source }))
  writeJson(file, [...rows.values(), { vid, at, op, from: previous }])
  return vid
}


export function versionHistory(file, item, asOf, now) {
  const unknown = '無法判定當時記錄了什麼。'
  if (asOf !== undefined && (!Number.isFinite(asOf) || asOf > now)) return { ok: false, note: unknown }
  try {
    const byVersion = load(file)
    const stack = [item], seen = new Set(), matches = []
    while (stack.length) {
      const it = stack.pop()
      if (!it.vid) continue 
      const row = byVersion.get(it.vid)
      if (!row || seen.has(it.vid)) throw Error('版本鏈不完整')
      seen.add(it.vid)
      if (asOf === undefined || row.at <= asOf) {
        matches.push({ at: row.at, text: it.text, source: it.source })
        if (asOf !== undefined) continue
      }
      stack.push(...row.from)
    }
    if (!matches.length) return { ok: true, note: unknown }
    const lines = matches.sort((a, b) => b.at - a.at).map(v =>
      `寫入於 ${clockStamp(new Date(v.at)).slice(0, 16)}　${v.text}（${v.source || '本版來源未記'}）`)
    return { ok: true, note: ['這是記憶的寫入時間，無法判定事情何時生效。', ...lines].join('\n') }
  } catch {
    return { ok: false, note: '版本紀錄讀取失敗，' + unknown }
  }
}
