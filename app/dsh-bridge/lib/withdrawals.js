
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { writeJsonFile } from '../../src/providers/bridges.js'


export function sourceKey(room,id) {
  if (id==null || !room) return ''
  const value=String(id)
  const key=room.startsWith('dc:') && /^\d+$/.test(value) ? 'dc:'+value :
    room==='qq:dm' && /^-?\d+$/.test(value) ? room+':'+value :
    /^(?:qq|qqbot):/.test(room) && value.startsWith(room+':') && !/:(?:undefined|null)?$/.test(value) ? value : ''
  return key ? createHash('sha256').update(key).digest('hex') : ''
}


export function noticeKey(ev,groups,owner) {
  if (ev.post_type!=='notice') return ''
  if (ev.notice_type==='friend_recall' && owner) return sourceKey('qq:dm',ev.message_id)
  if (ev.notice_type!=='group_recall' || !groups.includes(String(ev.group_id))) return ''
  const room='qq:'+ev.group_id
  return sourceKey(room,room+':'+ev.message_id)
}


function ledger(dir,channel) {
  const file=path.join(dir,'withdrawals-'+channel+'.json')
  let data={}
  try { data=JSON.parse(fs.readFileSync(file,'utf8')) }
  catch (err) { if (err.code!=='ENOENT') throw err }
  if (!data || Array.isArray(data) || typeof data!=='object' ||
      Object.entries(data).some(([k,v])=>!validKey(k) || !Number.isFinite(v))) throw Error('撤回紀錄無法核對')
  return {file,data}
}


export const validKey = k => typeof k==='string' && /^[0-9a-f]{64}$/.test(k)


export function withdraw(dir,channel,keys,log,now=Date.now()) {
  const ids=keys.filter(validKey)
  if (!ids.length) return
  try {
    const {file,data}=ledger(dir,channel)
    for (const k of Object.keys(data)) if (now-data[k]>31*86400000) delete data[k]
    for (const k of ids) data[k]=now
    writeJsonFile(file,data)
  } catch { log('撤回通知未存成，相關記憶可能尚未失效') }
}


export function withdrawnKeys(dir) {
  return new Set(['qq','dc'].flatMap(channel=>Object.keys(ledger(dir,channel).data)))
}
