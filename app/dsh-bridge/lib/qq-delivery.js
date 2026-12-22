
import fs from 'node:fs'
import path from 'node:path'
import { CONTEXT, keepRound, readRounds } from './context-log.js'

const QUEUE = 'group-queued.jsonl', RECEIPTS = 'qq-receipts.jsonl'
const valid = id => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
const positive = n => Number.isSafeInteger(n) && n > 0


function append(outbox, name, id, entry) {
  if (!valid(id)) return
  try {
    const dir = path.dirname(outbox)
    if (process.env.NODE_TEST_CONTEXT && path.relative(dir, path.dirname(CONTEXT.group)) === '') return
    keepRound(path.join(dir,name), {at:Date.now(), id, ...entry}, CONTEXT.keep.group * (name === QUEUE ? 2 : 8))
  } catch { /* 公開版省略內部註記 */ }
}


export function queuedQQ(outbox, {replyBatch, dispatch}) {
  if (dispatch) append(outbox, QUEUE, replyBatch, {queued:dispatch.n, total:dispatch.total})
}


let retrying = ''

function receipt(outbox, row, state) {
  if (!positive(row.replyPart) || !/^qq:\d+$/.test(row.room) || !valid(row.replyBatch)) return
  const key = outbox+'|'+row.replyBatch+'|'+row.replyPart
  if (state === 'retry' && retrying === key) return
  retrying = state === 'retry' ? key : ''
  append(outbox, RECEIPTS, row.replyBatch, {part:row.replyPart, state})
}


export function withReceipt(outbox, send) {
  return async (text,row) => {
    try {
      const result = await send(text,row)
      receipt(outbox,row,result === false ? 'skipped' : 'accepted')
      return result
    } catch (err) {
      receipt(outbox,row,'retry')
      throw err
    }
  }
}


export function gaveUpQQ(outbox,row) {
  receipt(outbox,row,'failed')
  if (row.skippedPart) receipt(outbox,row.skippedPart,'skipped')
}

let cache

export function deliveryOf(dir) {
  const files = [QUEUE, RECEIPTS].map(name => path.join(dir,name))
  const key = files.map(file => {
    try { const s = fs.statSync(file); return file + ':' + s.size + ':' + s.mtimeMs }
    catch { return file + ':-' }
  }).join('|')
  if (cache?.key === key) return cache
  const groups = new Map()
  for (const r of readRounds(files[0])) {
    if (valid(r?.id) && positive(r.total) && Number.isSafeInteger(r.queued) && r.queued>=0 && r.queued<=r.total)
      groups.set(r.id,{...r,parts:new Map()})
  }
  for (const r of readRounds(files[1])) {
    const g = groups.get(r?.id)
    if (g && positive(r.part) && r.part<=g.queued) g.parts.set(r.part,r.state)
  }
  
  function status(id) {
    const g = groups.get(id)
    if (!g) return '已交付，入列未確認'
    const counts = {accepted:0,failed:0,retry:0,skipped:0}
    for (const state of g.parts.values()) if (Object.hasOwn(counts,state)) counts[state]++
    const {accepted,failed,retry,skipped} = counts
    const waiting = g.queued-accepted-failed-retry-skipped
    return [accepted && 'QQ 已接受 '+accepted+'/'+g.total, failed && '發送失敗 '+failed,
      skipped && '略過 '+skipped, retry && '重試中 '+retry, waiting && '已入列，待 QQ 確認 '+waiting,
      g.total>g.queued && '未入列 '+(g.total-g.queued)].filter(Boolean).join('，')
  }
  return cache = {key,status}
}


export function outcome({batches, waited, writes=[]}, delivery) {
  const parts = (batches ?? []).map(id=>delivery?.status(id) ?? '已交付，入列未確認')
  if (writes.some(w=>w.unsent)) parts.push('草稿未交付')
  if (writes.some(w=>w.silent)) parts.push('寫稿時選擇不說話')
  if (writes.some(w=>w.empty)) parts.push('空稿，沒有交付')
  if (waited && !batches?.length) parts.push('規劃時選擇等待')
  const drafts = writes.filter(w=>w.rewrite).length
  if (drafts) parts.push('草稿重寫 '+drafts+' 次')
  return parts.join('・')
}
