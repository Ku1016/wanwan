
import { toTw } from './tw.js'

const WHEN = '昨天|昨晚|昨日|前天|今早|今天早上|剛才|剛剛'
const SUBJECT = new RegExp('(?:[你妳](' + WHEN + ')|(' + WHEN + ')[你妳])(?:明明|還|又|才|就|都|已經|也|剛|自己){0,3}(下單|買|訂|吃|喝|傳|發|寄|送|領|拿|私訊說|在私訊說)(?:過|了)?([\\p{L}\\d]{2,20})', 'u')
const UNCERTAIN = /[?？「」『』"“”]|如果|假[如設]|要是|可能|也許|肯定|八成|大概|一定|猜|好像|感覺|聽說|據說|說你|以為|開玩笑|哈哈|笑死|不是|沒有|難道|怎[麼樣]|什麼|哪[個裡]|為何|誰|還是|[嗎呢]?[吧嗎嘛呀啊欸齁][。！!～~]*$/
const ALIASES = [/玩具|手辦|公仔|玩偶/, /零食|點心|餅乾|糖果|薯片/, /車票|火車票|高鐵票/]

const clean = text => toTw(String(text ?? '')).replace(/（回覆 [^\n]*）/gu, '').replace(/\s+/gu, '')

const ownerMessages = chat => String(chat).split('\n').map(l => /^(?:\[[^\]]+\]\s*)?星夢(?:（也叫過 [^）]*）)?[：:](.*)/.exec(l)?.[1])


function readClaim(said, { chat, owner }) {
  if (!/已[讀读]/u.test(said)) return null
  
  const sentences = toTw(said).replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|'[^']*'/gu, '').split(/\r?\n|(?<=[。！？!?；;])/u)
  const hit = sentences.some(line => {
    if (/^\s*>|是不是|該不會|會不會|可能|也許|或許|假如|如果|要是|好像|大概|猜|以為|聽說|難道|嗎[\p{P}\s]*$|[我他她]\s*(?:明明|又|都|早就)?\s*已讀/u.test(line)) return false
    const claim = /(?:^|[\s，,。！？!?])([你妳])?\s*(?:明明|又|都|早就|竟然|居然|怎麼|還){0,3}已讀\s*(.*)$/u.exec(line.trim())
    if (!claim) return false
    const [, who, rest] = claim
    
    if (who && /^了?[啦啊喔]?[。！!]*$/u.test(rest)) return true
    return /^了?(?:這麼久|那麼久|很久|半天|好久|[一二三四五六七八九十幾兩\d]+(?:秒|分鐘|小時)|(?:卻|還|也|都)?不回(?!是什麼|這.{0,2}個字|的(?:人)?是[我他她]))/u.test(rest)
  })
  if (!hit || [...owner, ...ownerMessages(chat)].some(s => clean(s).includes('已讀'))) return null
  return { action: '已讀', source: '沒有已讀狀態' }
}

export function pastClaim(said, { now, room, chat = '', owner = [], evidence = [], photo = '', rows, privateRows, wake = false }) {
  if (!room) {
    const read = readClaim(said, { chat, owner })
    if (read || wake) return read
  }
  const line = clean(said)
  if (UNCERTAIN.test(line)) return null
  const match = SUBJECT.exec(line)
  if (!match) return null
  const [, before, after, verb, raw] = match
  const object = raw.replace(/[呢哦了啦喔的耶]+$/u, '')
  if (object.length < 2 || /^(?:給|過|了|不|沒|得|不起|不到)/.test(object)) return null
  const time = before || after, recent = time.startsWith('剛')
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - (time === '前天' ? 2 : time.startsWith('昨') ? 1 : 0))
  const start = recent ? now - 15 * 60000 : date.getTime()
  const from = recent ? start : start - 86400000, until = Math.min(now, start + 2 * 86400000)
  const tokens = Array.from({ length: object.length - 1 }, (_, i) => object.slice(i, i + 2))
  
  function supports(text) {
    const s = clean(text)
    return tokens.some(word => s.includes(word)) || ALIASES.some(re => re.test(object) && re.test(s))
  }
  const messages = ownerMessages(chat)
  if ([...messages, ...owner, photo].some(supports)) return null
  for (const h of evidence) {
    if (h.at && (h.at < from || h.at > until)) continue
    if (h.channel === 'dm' && supports(h.me)) return null
    if (h.channel === 'card' && supports(h.text)) return null
    if (h.channel === 'group' && h.speaker === '星夢' && (!room || h.room === room) && supports(h.text)) return null
  }
  try {
    const here = room ? rows().filter(r => r.room === room) : []
    const dm = privateRows()
    let covered = false
    for (const r of room ? here : dm) {
      if (Date.parse(r.at) <= (recent ? start : start + 86400000 - 1)) { covered = true; break }
    }
    if (!covered) return null
    for (const r of here) {
      const at = Date.parse(r.at)
      if (at >= from && at <= until && r.speaker === '星夢' && !r.mine && supports(r.text)) return null
    }
    for (const r of dm) {
      const at = Date.parse(r.at)
      if (at >= from && at <= until && supports(r.me)) return null
    }
  } catch { return null }
  return { time, action: verb, source: '未找到' }
}
