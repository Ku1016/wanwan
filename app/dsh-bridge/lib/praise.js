





import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR, quoteBody, quoteText } from './paths.js'

export const PRAISE_FILE = path.join(BRIDGE_DIR, 'praises.json')

export const PRAISE = { max: 200, show: 3, her: 120, heard: 60, burstMs: 5000, replyMs: 90_000 }

const short = (s) => createHash('sha1').update(String(s)).digest('hex').slice(0, 10)
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const REPLY_MARK = /^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/

const noPics = (s) => String(s ?? '').replace(/\n*（(?:傳了|他傳了|他回覆的那則的圖|你們這一串在講的圖)[^）]*）/g, '')




const PRAISE_WORD = /^(?:讚+|赞+|👍+|好活|有活|好梗|這句(?:好|可以|不錯|讚|有東西)|这句(?:好|可以|不错|赞)|這個(?:好|可以)|可以啊?|可以的|不錯|不错|神了|絕了|绝了|笑死(?:我了?)?|哈哈哈+|好笑|太好笑了?|6{2,}|有活人感了?|像人了?|像真人了?|有那味了?|對味了?|就是這個味|就是這樣)[！!～~。.]*$/
export function praiseWord(text) {
  const t = flat(String(text ?? '').replace(REPLY_MARK, '').replace(/@你\s*/g, '')).replace(/^(?:晚晚|汀晚)[\s，,]*/, '')
  return PRAISE_WORD.test(t) ? t : ''
}

export const repliedBody = (text) => flat(/^（回覆\s*你那則「([\s\S]*?)」/.exec(String(text ?? ''))?.[1]).replace(/…$/, '')


export function readPraises(file = PRAISE_FILE) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j?.items) ? j.items : [] } catch { return [] }
}
const writePraises = (items, file) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, `${JSON.stringify({ items }, null, 1)}\n`, { mode: 0o600 }) }

export function dropPraise(id, file = PRAISE_FILE) {
  const items = readPraises(file), rest = items.filter((x) => x.id !== id)
  if (rest.length === items.length) return false
  writePraises(rest, file)
  return true
}


export function notePraise({ said = '', her = '', heard = '', where = '', file = PRAISE_FILE, now = Date.now() } = {}) {
  const mine = flat(her).slice(0, PRAISE.her)
  if (!mine) return null
  const items = readPraises(file), row = { id: `praise:${short(mine)}`, at: now, said: flat(said).slice(0, 40), her: mine, heard: flat(heard).slice(0, PRAISE.heard), where: flat(where).slice(0, 40) }
  if (items.some((x) => x.id === row.id)) return null
  writePraises([...items, row].slice(-PRAISE.max), file)
  return row
}




export function herBurst(rows = [], body = '', quoted = false) {
  const want = quoted ? quoteText(body) : flat(body)
  if (!want) return null
  const matches = r => r.mine && (quoted ? quoteBody(r.text) === want : flat(r.text).startsWith(want.slice(0, 30)))
  const i = rows.findLastIndex(matches)
  if (quoted && rows.findIndex(matches) !== i) return null
  if (i < 0) return null
  const at = (r) => Date.parse(r.at)
  const burst = [rows[i]]
  for (let k = i - 1, last = at(rows[i]); k >= 0 && last - at(rows[k]) <= PRAISE.burstMs * 6; k -= 1) if (rows[k].mine) { if (last - at(rows[k]) > PRAISE.burstMs) break; burst.unshift(rows[k]); last = at(rows[k]) }
  for (let k = i + 1, last = at(rows[i]); k < rows.length && at(rows[k]) - last <= PRAISE.burstMs * 6; k += 1) if (rows[k].mine) { if (at(rows[k]) - last > PRAISE.burstMs) break; burst.push(rows[k]); last = at(rows[k]) }
  const first = at(burst[0]), j = rows.findLastIndex((r) => !r.mine && r.called && at(r) <= first && first - at(r) <= PRAISE.replyMs)
  const heard = j < 0 ? '' : flat(noPics(rows[j].text).replace(REPLY_MARK, '').replace(/@你\s*/g, ''))
  return { her: burst.map((r) => flat(r.text)).join(' '), heard }
}


export function herTurn(talkRows = [], herLast = '') {
  const want = flat(herLast)
  if (!want) return null
  const herOf = (r) => flat(Array.isArray(r?.her) ? r.her.join(' ') : typeof r?.her === 'string' ? r.her : '')
  const row = talkRows.findLast((r) => herOf(r).includes(want))
  return row ? { her: herOf(row), heard: flat(String(row.me ?? '').replace(REPLY_MARK, '')) } : null
}


export function praisedLines(n = PRAISE.show, { file = PRAISE_FILE, rand = Math.random } = {}) {
  const a = readPraises(file).filter((x) => flat(x.her))
  for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a.slice(0, n).map((x) => (flat(x.heard) ? `「${flat(x.heard)}」→「${flat(x.her)}」` : `「${flat(x.her)}」`))
}
