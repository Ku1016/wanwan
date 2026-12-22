
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { keepRound } from './context-log.js'
import { qqAccount, writeJson } from './home.js'

const windowMs = 600_000
const books = new Map()

export const photoFile = log => log && path.join(path.dirname(log),'qq-tool-photos.jsonl')


function photoRow(room, id, hash, at, account) {
  return {at, room, ...(room === 'dm' && qqAccount('qq', account)), ...(id != null && {id:String(id),hash})}
}


export function noteToolPhoto(file, room, id, hash, at = Date.now(), account) {
  if (!file || room !== 'dm' && !/^qq:\d+$/.test(room)) return false
  try {
    keepRound(file, photoRow(room, id, hash, at, account), 100)
    return true
  } catch { return false }
}


function toolPhotos(file) {
  if (!file) return []
  try {
    return fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l))
  } catch (e) { return e.code === 'ENOENT' ? [] : null }
}


function markKey(account, room, id, kind) {
  if (!/^[1-9]\d*$/.test(String(account)) || !/^qq:[1-9]\d*$/.test(room) || !/^-?[1-9]\d*$/.test(String(id)) ||
      !Number.isSafeInteger(Number(id)) || !['image','record'].includes(kind)) return ''
  return createHash('sha256').update(JSON.stringify([String(account),room,String(id),kind])).digest('hex')
}


export function createPhotoBook(log, now = Date.now) {
  const file = photoFile(log), bridge = [], latest = new Map()
  let session = randomUUID(), sequence = 0
  
  function arrive(source,hasPhoto,time) {
    const at = Number(time)*1000, order = ++sequence
    if (hasPhoto) {
      latest.delete(source)
      latest.set(source,order)
      if (latest.size>100) latest.delete(latest.keys().next().value)
    }
    return {session,order,at:Number.isFinite(at)?at:0,latest:latest.get(source) ?? 0}
  }
  
  function reset() {
    session=randomUUID()
    sequence=0
    bridge.length=0
    latest.clear()
  }
  
  function note(room, id, hash, account) {
    bridge.push(photoRow(room, id, hash, now(), account))
    if (bridge.length > 100) bridge.shift()
  }
  
  function recent(room, account = 0) {
    const rows = toolPhotos(file), t = now()
    if (!rows || rows.some(r=>!r || !Number.isFinite(r.at) || typeof r.room!=='string')) return null
    return [...rows,...bridge].filter(r=>r.room===room && t>=r.at && t-r.at<=windowMs &&
      (room!=='dm' || (r.account ?? 0)===account)).sort((a,b)=>a.at-b.at)
  }
  
  function sent(room, id) {
    return id && recent(room)?.findLast(r=>r.id===String(id))
  }
  
  function manual(room, id) {
    const rows=recent(room)
    return Boolean(id && rows && !rows.some(r=>r.id===String(id) || now()-r.at<60_000))
  }
  
  const markFile = log && path.join(path.dirname(log),'qq-sent-marks.json')
  
  function marks(t) {
    let rows
    try { rows = JSON.parse(fs.readFileSync(markFile,'utf8')) }
    catch (e) { return e.code === 'ENOENT' || e instanceof SyntaxError ? [] : null }
    if (!Array.isArray(rows)) return []
    return rows.filter(r => r && Object.keys(r).length === 2 && typeof r.key === 'string' && /^[a-f0-9]{64}$/.test(r.key) &&
      Number.isSafeInteger(r.at) && r.at > 0 && r.at <= t && t - r.at <= windowMs)
  }
  
  function mark(account, room, id, kind) {
    try {
      const key = markKey(account, room, id, kind)
      if (!markFile || !key) return false
      const at = now(), rows = marks(at)
      if (!rows) return false
      writeJson(markFile, [...rows.filter(r => r.key !== key), {at,key}])
      return true
    } catch { return false }
  }
  
  function marked(account, room, id, {kind,at} = {}) {
    const t = now(), key = markKey(account, room, id, kind)
    if (!markFile || !key || !Number.isSafeInteger(at) || at <= 0 || at > t || t - at > windowMs) return false
    return marks(t)?.some(r => r.key === key && Math.abs(r.at - at) <= 60_000) ?? false
  }
  
  function sweep() {
    if (!markFile) return
    try {
      if (fs.existsSync(markFile + '.tmp')) fs.unlinkSync(markFile + '.tmp')
      if (!fs.existsSync(markFile)) return
      const rows = marks(now())
      if (!rows) return
      if (rows.length) writeJson(markFile,rows)
      else fs.unlinkSync(markFile)
    } catch { /* 公開版省略內部註記 */ }
  }
  return { note, sent, manual, recent, reset, arrive, mark, marked, sweep, session:()=>session }
}


export function qqPhotoBook(log) {
  if (!log) return null
  if (!books.has(log)) books.set(log,createPhotoBook(log))
  return books.get(log)
}
