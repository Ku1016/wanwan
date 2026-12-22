
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { BRIDGE_DIR } from './paths.js'
import { friendContact, recordFriend } from './acquaintances.js'
import { isAudio, savePics } from './index.js'
import { hideStickerNumbers } from './attachment-scope.js'
import { SILENT, splitSay, clockStamp, restNow } from './home.js'
import { askModel, replySystem, speechOnly } from './mind.js'
import { DAILY_CHAT, withoutStickerLines } from './mai.js'
import { isOn } from './settings.js'
import { heardName } from './group.js'
import { viewParts, withPics } from './vision.js'
import { hearDirect } from './ears-direct.js'
import { toTw } from './tw.js'
import { allowedFriend, friendKept, qqNumber, writeJsonFile } from '../../src/providers/bridges.js'
import { fishParts } from '../../src/providers/fish-bridge.js'

const WEEK = 7 * 86400_000
const FILE = /^\d+(?:-[a-f0-9]{16})?-\d+\.(?:jpg|png|gif|webp|mp3)$/

export function cleanFriendMedia(root, now) {
  let n = 0
  const subdirs = dir => fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && qqNumber(e.name))
  if (!fs.existsSync(root)) return n
  for (const login of subdirs(root)) {
    const base = path.join(root, login.name)
    for (const friend of subdirs(base)) {
      const dir = path.join(base, friend.name, 'media')
      try {
        if (!fs.lstatSync(dir).isDirectory()) continue
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isFile() || !FILE.test(entry.name.replace(/\.view\.jpg$/, ''))) continue
          const file = path.join(dir, entry.name)
          if (now - fs.statSync(file).mtimeMs > WEEK) { fs.unlinkSync(file); n++ }
        }
      } catch { /* 公開版省略內部註記 */ }
    }
  }
  return n
}


export function noteUsage(dir, time, u) {
  if (!u) return
  const usage = { inputTokens: Number(u.prompt_cache_miss_tokens ?? u.prompt_tokens) || 0,
    outputTokens: Number(u.completion_tokens) || 0, cacheReadTokens: Number(u.prompt_cache_hit_tokens) || 0,
    ...(u.model && { model: u.model }) }
  fs.appendFileSync(path.join(dir, 'friend-events.jsonl'), JSON.stringify({ type: 'assistant/message', time, data: { usage } }) + '\n')
}


function available(dir, name, now) {
  if (!FILE.test(name)) return ''
  const file = path.join(dir, name)
  try {
    const st = fs.lstatSync(file)
    return st.isFile() && now - st.mtimeMs <= WEEK ? file.split(path.sep).join('/') : ''
  } catch { return '' }
}


export function friendResting(state, at, now = Date.now()) {
  const { rest, lastRest } = state
  return Boolean(restNow(state, now) || (rest && at >= rest.from && at < rest.until) ||
    (lastRest && at >= lastRest.from && at < lastRest.to))
}


async function conversation(rows, name, dir, { views, hear, now }) {
  const history = [], keys = new Set()
  let budget = 12000, left = 4
  for (const row of rows.slice().reverse()) {
    if (budget <= 0) break
    let text = row.mine ? hideStickerNumbers(row.text) : row.text
    const pics = []
    if (!row.done) for (const file of row.files) {
      const real = available(dir, file, now())
      if (!real) { text += '（附件已過期或不在了）'; continue }
      if (!hear || !isAudio(real)) { pics.push(real); continue }
      try {
        const said = (await hear(real)).text?.trim()
        if (said) (row.heard ??= {})[file] = said
      } catch { /* 公開版省略內部註記 */ }
      text += row.heard?.[file] ? '\n語音轉字：' + row.heard[file] : '（這段語音沒能轉成文字）'
    }
    const cut = text.length > budget ? '（這則前面太長，沒附上）' : ''
    let content = '【' + clockStamp(new Date(row.at)) + '】' + cut + text.slice(-budget)
    budget -= text.length
    
    const selected = left ? pics.slice(-left) : []
    left -= selected.length
    if (pics.length > selected.length) content += '（有 ' + (pics.length - selected.length) + (hear?' 張較早的圖':' 個較早的附件') + '沒附上）'
    let images
    if (selected.length) {
      const parts = await views(selected.join('\n'), { dir, allow: p => selected.includes(p) })
      
      images = parts.filter(p => p.type === 'image_url' || (!hear && ['media','frames'].includes(p.type))).map(p=>{
        if (p.type==='media') return {type:'media',media:{kind:p.media.kind,mime:p.media.mime,data:p.media.data,label:'（好友這則語音）'}}
        if (p.type==='frames') return {type:'frames',frames:{parts:p.frames.parts}}
        return p
      })
      if (images.length < selected.length) content += '（有 ' + (selected.length - images.length) +
        (hear ? ' 張圖沒能附上）' : ' 個附件沒能附上，這些附件的畫面沒有看到，也沒有聽到聲音。）')
    }
    if (!row.done) keys.add(row.key)
    history.unshift({ role: row.mine ? 'assistant' : 'user', content, ...(images?.length && {pics:images}) })
  }
  const omitted = rows.length - history.length
  const caption = '這次的 QQ 好友暱稱是「' + name + '」。' + (omitted ? '前面還有 ' + omitted + ' 則沒附上。' : '')
  const first = history[0]
  if (first.role !== 'user') history.unshift({ role: 'user', content: caption })
  else first.content = caption + '\n' + first.content
  return { history:withPics(history), keys }
}


async function waitForVoice(job) {
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, 10_000) })
  try { await Promise.race([job, timeout]) } finally { clearTimeout(timer) }
}


export function createFriendChat({ dir = BRIDGE_DIR, now = Date.now, resting = () => false, ask = askModel,
  knowing = () => isOn('mech:acquaintances'),
  persona = () => replySystem(undefined, !isOn('mech:script')), views = viewParts, hear = hearDirect, hearLater = null, log = () => {} } = {}) {
  const root = path.join(dir, 'qq-friends'), busy = new Map(), drafts = new Map(), voices = new Map()
  try { cleanFriendMedia(root, now()) } catch { log('好友附件未能清理') }
  return async input => {
    const { me, id, action } = input ?? {}
    const denied = { ok: false }
    if (!qqNumber(me) || !qqNumber(id) || me === id) return denied
    const base = path.join(root, me, id), file = path.join(base, 'chat.json'), media = path.join(base, 'media')
    
    const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []
    const save = rows => {
      const kept = [...rows.filter(r => r.done).slice(-20), ...rows.filter(r => !r.done)]
      writeJsonFile(file, kept)
      return kept
    }
    
    const transcribe = async batch => {
      for (const { key, at, files } of batch) for (const name of files.filter(isAudio)) {
        
        const original = rows => rows.find(r => r.done && !r.mine && r.key === key && r.at === at && r.files?.includes(name))
        try {
          
          if (!friendKept(me, id, dir, now())) return
          if (!original(read())) continue
          let said = ''
          try {
            const real = available(media, name, now())
            const result = real && await hearLater(real)
            if (result && result.ok !== false) said = result.text?.trim() ?? ''
          } catch { /* 公開版省略內部註記 */ }
          if (!friendKept(me, id, dir, now())) return
          const rows = read(), row = original(rows)
          if (!row) continue
          row.text += said ? '\n語音轉字：' + said : '（這段語音沒能轉成文字）'
          save(rows)
        } catch { log('好友語音的轉字沒存成') }
      }
    }
    const check = () => allowedFriend(me, id, dir, now())
    
    if (action === 'sent') {
      const draft = drafts.get(base)
      if (!draft || draft.ticket !== input.ticket || !Number.isInteger(input.count) || input.count < 0 || input.count > draft.lines.length) return denied
      drafts.delete(base)
      
      if (input.count || input.uncertain || (!draft.lines.length && !draft.stale)) {
        const rows = read()
        
        const acked = rows.filter(r => !r.done && draft.keys.has(r.key))
        for (const row of acked) {
          row.done = true
          if (input.count) row.exchange = draft.ticket
        }
        for (const text of draft.lines.slice(0, input.count)) rows.push({ mine: true, text, at: now(), done: true, exchange: draft.ticket })
        if (input.uncertain) rows.push({ mine: true, text: '（上一則傳送結果不確定）', at: now(), done: true })
        const kept = save(rows)
        if (input.count) {
          try { recordFriend(base, draft.name, now()) } catch { log('好友往來次數沒記成') }
        }
        
        if (hearLater && !hear) {
          const batch = acked.filter(r => kept.includes(r) && r.files?.some(isAudio))
          if (batch.length) {
            const job = transcribe(batch).catch(() => log('好友語音轉字未完成'))
            voices.set(base, job)
            job.then(() => { if (voices.get(base) === job) voices.delete(base) })
          }
        }
      }
      return { ok: true }
    }
    const friend = check()
    if (!friend) return denied
    
    if (action === 'canSend') {
      const draft = drafts.get(base)
      return { ok: Boolean(draft && !draft.stale && draft.ticket === input.ticket && !resting()) }
    }
    if (action === 'receive') {
      const rows = read()
      const key = String(input.messageId || randomUUID())
      if (rows.some(r => r.key === key)) return { ok: true, ready: false }
      const at = Number.isFinite(input.at) ? input.at : now()
      const attachments = Array.isArray(input.images) ? input.images : []
      const valid = attachments.filter(m => /^(?:image\/(?:png|jpeg|gif|webp)|audio\/mpeg)$/.test(m?.type) && m.kind !== 'doc')
      const files = savePics(valid, media, now(), 10).map(p => path.basename(p))
      const missed = attachments.length - files.length + (Number(input.missed) || 0)
      const text = String(input.text ?? '') + (missed ? '（有 ' + missed + ' 個附件沒收成）' : '')
      const held = resting(at)
      rows.push({ key, at, text, files, done: false, held })
      save(rows)
      
      if (held) {
        for (const turn of [busy.get(base), drafts.get(base)]) if (turn) turn.stale = true
      }
      
      const turn = busy.get(base), joined = turn?.waiting && !turn.stale
      return { ok: true, ready: !held && !joined, ...(held && input.reportHold === true && { held: true }) }
    }
    if (action !== 'reply' || busy.has(base) || resting()) return denied
    const turn = { stale: false }
    busy.set(base, turn)
    try {
      
      const job = voices.get(base)
      if (job) {
        voices.delete(base)
        turn.waiting = true
        await waitForVoice(job)
        turn.waiting = false
        if (turn.stale || !check() || resting()) return denied
      }
      const rows = read(), pending = rows.filter(r => !r.done)
      
      if (!pending.length || pending.at(-1).held) return { ok: true }
      const { history, keys } = await conversation(rows, heardName(friend.name), media, { views, hear, now })
      if (turn.stale || !check() || resting()) return denied
      const system = persona() + '\n' + DAILY_CHAT + '\n你在 QQ 和一位好友單獨聊天，對方不是星夢。這裡可收到圖片和語音' + (hear?'轉字':'') + '，能回文字，沒有工具。也可以選擇（不說話）。'
      let known
      try { if (knowing()) known = friendContact(base)?.impression } catch { /* 公開版省略內部註記 */ }
      if (known) history.unshift({ role: 'user', content: '（你先前對這位好友的認識）' + known })
      const { message, usage } = await ask({ messages: [{ role: 'system', content: system }, ...history] }, { log: () => {} })
      try { noteUsage(dir, now(), usage) } catch { log('好友用量沒記成') }
      if (turn.stale || !check() || resting()) return denied
      const latest = read()
      const batch = new Map(pending.map(r => [r.key, r]))
      for (const row of latest) {
        const item = batch.get(row.key)
        if (item?.heard) row.text += '\n語音轉字：' + Object.values(item.heard).join('\n')
        if (item?.heard) row.files = row.files.filter(f => !item.heard[f])
      }
      const said = toTw(String(message?.content ?? '').trim())
      const lines = SILENT.test(said) ? [] : splitSay(speechOnly(withoutStickerLines(said))).flatMap(fishParts)
      save(latest)
      const ticket = randomUUID()
      drafts.set(base, Object.assign(turn, { ticket, lines, keys, name: heardName(friend.name) }))
      return { ok: true, ticket, lines }
    } finally { busy.delete(base) }
  }
}
