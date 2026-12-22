






import fs from 'node:fs'
import { withoutStickerNotes } from './attachment-scope.js'
import path from 'node:path'
import { askJudge } from './subconscious.js'
import { forLearning } from './ai-names.js'
import { dayKey, HOME_DIR, readJson, writeJson } from './home.js'
import { GROUP_LOG_FILE, readGroupLog } from './group.js'
import { BRIDGE_DIR, noPicPaths } from './paths.js'
import { chatBetween } from './chatlog.js'
import { talkDbFile } from './recall.js'
import { toYouOutside } from './recall.js' 

export const DIGEST = {
  dir: path.join(HOME_DIR, 'live', '群組整理'),
  stateFile: path.join(BRIDGE_DIR, 'day-digest.json'),
  hour: 2, 
  minLines: 5, 
  lineChars: 120, 
  chunkChars: 20_000, 
  maxChunks: 6, 
  timeoutMs: 120_000,
}

export const TONE = { chars: 12_000, keys: ['常用的詞和口頭禪', '句子長短和標點', '表情和貼圖', '怎麼開玩笑', '怎麼稱呼人'], itemChars: 400, tellChars: 3000, everyMs: 3 * 3600_000 } 

export const TONE_MARK = '只看真人和小雨說的'
export { noPicPaths } from './paths.js'

export const toneFile = (dir, place) => path.join(path.dirname(dir), '群組語氣', `${String(place).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60)}.md`)

const hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
const clip = (v, n) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s }

const roomOf = (lines) => lines.find((l) => l.room)?.room ?? ''


export const dayGroups = (rows, day) => groupsWhere(rows, (at) => dayKey(new Date(at)) === day)

export function groupsWhere(rows, keep) {
  const out = new Map()
  for (const r of rows) {
    const at = Date.parse(r?.at)
    if (!Number.isFinite(at) || !keep(at) || !r.text) continue
    const place = String(r.place || r.room || '群組')
    if (!out.has(place)) out.set(place, [])
    out.get(place).push({ at, who: r.mine ? '汀晚' : String(r.speaker ?? '有人'), text: clip(r.text, DIGEST.lineChars), mine: Boolean(r.mine), room: String(r.room ?? '') })
  }
  return out
}


const ABOUT_HER = /晚晚|汀晚|@你|回覆\s*你那則/
function nearHer(lines, pad) {
  const keep = new Set()
  lines.forEach((l, i) => { if (l.mine || l.who === '星夢' || ABOUT_HER.test(String(l.text ?? ''))) for (let k = Math.max(0, i - pad); k <= Math.min(lines.length - 1, i + pad); k += 1) keep.add(k) })
  return lines.filter((_, i) => keep.has(i))
}




export function chunksOf(lines, { chunkChars = DIGEST.chunkChars, maxChunks = DIGEST.maxChunks } = {}) {
  const cut = (list) => {
    const out = []
    let cur = []
    let size = 0
    for (const l of list) {
      const s = `${hm(l.at)} ${l.who}：${l.text}`
      if (cur.length && size + s.length > chunkChars) { out.push(cur); cur = []; size = 0 }
      cur.push({ ...l, s }); size += s.length + 1
    }
    if (cur.length) out.push(cur)
    return out
  }
  let all = cut(lines), filtered = false
  if (all.length > maxChunks) for (const pad of [2, 0]) {
    const near = nearHer(lines, pad)
    if (!near.length || near.length === lines.length) break
    all = cut(near); filtered = true
    if (all.length <= maxChunks) break
  }
  
  const picked = all.length <= maxChunks ? all : Array.from({ length: maxChunks }, (_, i) => all[Math.round((i * (all.length - 1)) / (maxChunks - 1))])
  const parts = picked.map((c) => ({ from: c[0].at, to: c.at(-1).at, text: c.map((x) => x.s).join('\n') }))
  if (filtered) parts.filtered = true
  return parts
}


export async function digestChunk(place, chunk, ask = (p) => askJudge(p, { timeoutMs: DIGEST.timeoutMs })) {
  const j = await ask(`下面是群組「${place}」${hm(chunk.from)}～${hm(chunk.to)} 的聊天記錄，「汀晚」是 AI 自己。用繁體中文整理成事實，給汀晚自己之後回頭看。
分四項，每項一到三句，關鍵的地方引用原話：
1. 話題：這段大家在聊什麼、誰在聊
2. 汀晚說了什麼：她回了誰、講了哪些事
3. 別人怎麼回應汀晚：有人誇她、糾正她、說她哪裡怪、或沒理她，照原話寫；沒有就寫「沒有特別回應」
4. 語氣：群裡的氣氛，和汀晚說話的樣子（長短、口氣），只描述不評分
只講事實，不評論，不建議汀晚該怎麼做。
只輸出 JSON：{"話題": "…", "汀晚說了什麼": "…", "別人怎麼回應汀晚": "…", "語氣": "…"}

${chunk.text}`).catch(() => null)
  const keys = ['話題', '汀晚說了什麼', '別人怎麼回應汀晚', '語氣']
  if (!j || !keys.some((k) => typeof j[k] === 'string' && j[k].trim())) return ''
  return keys.filter((k) => typeof j[k] === 'string' && j[k].trim()).map((k) => `- ${k}：${j[k].trim().slice(0, 500)}`).join('\n')
}





export async function toneOf(place, lines, prev = '', ask = (p) => askJudge(p, { timeoutMs: DIGEST.timeoutMs })) {
  const others = lines.filter((l) => !l.mine && forLearning(l.who))
  if (others.length < DIGEST.minLines) return ''
  const text = others.map((l) => `${l.who}：${noPicPaths(l.text)}`).join('\n').slice(-TONE.chars)
  prev = noPicPaths(prev)
  const j = await ask(`下面是群組「${place}」一天裡大家說的話（汀晚自己說的、別的 AI 說的都已經拿掉，只剩真人和小雨說的）${prev ? '，和以前整理過這個群的人怎麼講話' : ''}。用繁體中文整理「這個群的人怎麼講話」，給汀晚自己之後回頭看。
分五項，每項一到三句，一定要引用原話當例子：
1. 常用的詞和口頭禪：大家反覆用的詞、語助詞、梗
2. 句子長短和標點：一則多長、連發還是一大段、用不用標點
3. 表情和貼圖：常用哪些表情符號、顏文字、貼圖
4. 怎麼開玩笑：互損、自嘲、接梗的方式
5. 怎麼稱呼人：彼此怎麼叫、怎麼叫汀晚
只描述看到的，不評分，不建議汀晚該怎麼講。${prev ? '以前整理的跟今天看到的合起來寫：今天沒看到的照留，被今天推翻的改掉。' : ''}
只輸出 JSON：{${TONE.keys.map((k) => `"${k}": "…"`).join(', ')}}
${prev ? `\n以前整理的：\n${prev}\n` : ''}
今天大家說的：
${text}`).catch(() => null)
  if (!j || !TONE.keys.some((k) => typeof j[k] === 'string' && j[k].trim())) return ''
  return TONE.keys.filter((k) => typeof j[k] === 'string' && j[k].trim()).map((k) => `- ${k}：${noPicPaths(j[k]).trim().slice(0, TONE.itemChars)}`).join('\n')
}


async function updateTone(dir, place, lines, day, ask) {
  const file = toneFile(dir, place)
  let old = ''
  try { old = fs.readFileSync(file, 'utf8') } catch { /* 公開版省略內部註記 */ }
  
  if (!old.includes(TONE_MARK)) old = ''
  const prev = old.split('\n').filter((l) => l.startsWith('- ')).join('\n')
  const body = await toneOf(place, lines, prev, ask) || await toneOf(place, lines, prev, ask) 
  if (!body) return ''
  
  const days = (Number(old.match(/看過 (\d+) 天/)?.[1]) || 0) + (old.match(/最後更新 (\d{4}-\d{2}-\d{2})/)?.[1] === day ? 0 : 1)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `# 「${place}」的人怎麼講話\n\n程式整理群聊時更新的（${TONE_MARK}；每天凌晨整理前一天、白天每 3 小時看一次新的話；最後更新 ${day}，看過 ${days} 天），只描述別人怎麼講、引的是原話，不是規矩。\n\n${body}\n`)
  return file
}






export async function digestDay(day, { logFile = GROUP_LOG_FILE, dir = DIGEST.dir, ask, skipTone = () => false, chat = (from, to) => chatBetween(talkDbFile(logFile), from, to) } = {}) {
  const logRows = readGroupLog(logFile)
  const start = new Date(`${day}T00:00:00`).getTime()
  let saved = []
  try { saved = chat(start, start + 86400_000) ?? [] } catch { /* 公開版省略內部註記 */ }
  const byLog = dayGroups(logRows, day), byDb = dayGroups(saved, day)
  const roomIn = (place) => String(logRows.find((r) => String(r.place || r.room || '群組') === place && r.room)?.room ?? '')
  const groups = [...new Set([...byLog.keys(), ...byDb.keys()])].map((place) => [place, (byDb.get(place)?.length ?? 0) > (byLog.get(place)?.length ?? 0) ? byDb.get(place) : byLog.get(place)]).filter(([, lines]) => lines.length >= DIGEST.minLines)
  if (!groups.length) return null
  const done = []
  const tones = []
  const parts = [`# ${day} 的群組整理`, '', `程式在隔天凌晨整理的，不是原話，只有事實（原文用 group_log 翻得到）。要記住什麼、學到什麼，由你自己決定。`]
  for (const [place, lines] of groups) {
    const secs = []
    const chunks = chunksOf(lines)
    for (const c of chunks) {
      const sum = await digestChunk(place, c, ask)
      if (sum) secs.push(`### ${hm(c.from)}～${hm(c.to)}\n${sum}`)
    }
    const mine = lines.filter((l) => l.mine).length
    done.push({ place, lines: lines.length, mine, parts: secs.length })
    const tone = skipTone(roomOf(lines) || roomIn(place)) ? '' : await updateTone(dir, place, lines, day, ask).catch(() => '') 
    if (tone) tones.push(tone)
    parts.push('', `## ${place}`, `一整天 ${lines.length} 則，你說了 ${mine} 則。${chunks.filtered ? '話太多，下面只整理跟你有關的（你說的、星夢說的、叫到你的和前後幾則）。' : ''}`, ...(secs.length ? secs : ['（這個群沒整理成：模型沒回或回的不對，原文用 group_log 翻得到）']))
  }
  if (!done.some((g) => g.parts)) return null 
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${day}.md`)
  fs.writeFileSync(file, `${parts.join('\n')}\n`)
  return { file, groups: done, tones }
}






export const OWNER_DAY = { file: path.join(BRIDGE_DIR, 'owner-days.json'), keepDays: 7, items: 8, itemChars: 80, quoteChars: 40, lineChars: 100, chunkChars: 20_000, maxChunks: 3, minLines: 6, show: [8, 4, 2], showGroup: [4, 2], backDays: 3, replyMs: 60_000 } 



export function ownerDayLines(rows, talk = [], who = '星夢') {
  const short = (p) => String(p ?? '').replace(/^(QQ|DC)・/, '').slice(0, 8)
  const flat = (t) => clip(String(t ?? '').replace(/（回覆\s*你那則(?:「[^」]*」)?[^）]*）\s*/g, '（回覆 汀晚）').replace(/（傳了[^）]*）/g, '').replace(/@你/g, '@汀晚'), OWNER_DAY.lineChars)
  const out = []
  const own = (t) => [...String(t ?? '').replace(/（回覆[^）]*?那則(?:「[^」]*」)?[^）]*）/g, '').replace(/（傳了[^）]*）/g, '').replace(/@\S+/g, '').replace(/晚晚|汀晚/g, '').replace(/[\s\p{P}\p{S}]/gu, '')].length
  const third = (t) => /（回覆 (?!你那則)/.test(String(t ?? '')) || /@(?!你)\S/.test(String(t ?? ''))
  let wait = null 
  for (const r of [...(rows ?? [])].map((x) => ({ ...x, at: typeof x.at === 'number' ? x.at : Date.parse(x.at) })).filter((x) => Number.isFinite(x.at)).sort((a, b) => a.at - b.at)) {
    const text = flat(r.text)
    if (!text) continue
    if (!r.mine) { if (own(r.text) < 3 && !third(r.text)) continue; wait = /^（回覆\s*你那則|@你|晚晚|汀晚/.test(String(r.text ?? '')) ? r : null } 
    else { if (!wait || (r.place ?? '') !== (wait.place ?? '') || r.at - wait.at > OWNER_DAY.replyMs) continue; wait = null }
    out.push({ at: r.at, who: `[${short(r.place)}] ${r.mine ? '汀晚' : who}`, text, mine: Boolean(r.mine) })
  }
  for (const r of withoutStickerNotes(talk ?? [])) {
    const at = Date.parse(r?.at)
    if (!Number.isFinite(at)) continue
    const me = flat(String(r.me ?? '').split('\n\n（')[0])
    if (r.kind === 'say' && me) out.push({ at: Date.parse(r.heardAt ?? r.at) || at, who: `[私訊] ${who}`, text: me, mine: false })
    for (const h of r.her ?? []) if (flat(h)) out.push({ at, who: '[私訊] 汀晚', text: flat(h), mine: true })
  }
  return out.sort((a, b) => a.at - b.at)
}

export function fitDay(lines, cap = OWNER_DAY.chunkChars * OWNER_DAY.maxChunks - 3000) {
  const size = (l) => hm(l.at).length + String(l.who).length + String(l.text).length + 3
  let total = (lines ?? []).reduce((n, l) => n + size(l), 0)
  if (total <= cap) return lines ?? []
  const units = []
  for (const l of lines) { if (!l.mine || !units.length) units.push([l]); else units.at(-1).push(l) } 
  const drop = new Set()
  for (const o of units.map((u, i) => ({ i, n: [...String(u[0].text)].length, size: u.reduce((n, l) => n + size(l), 0) })).sort((a, b) => a.n - b.n || a.i - b.i)) { if (total <= cap) break; drop.add(o.i); total -= o.size }
  return units.filter((_, i) => !drop.has(i)).flat()
}

export async function ownerDay(day, lines, ask = (p) => askJudge(p, { timeoutMs: DIGEST.timeoutMs })) {
  if ((lines ?? []).length < OWNER_DAY.minLines) return null
  const chunks = chunksOf(fitDay(lines), { chunkChars: OWNER_DAY.chunkChars, maxChunks: OWNER_DAY.maxChunks })
  const per = Math.ceil(OWNER_DAY.items / chunks.length)
  const items = []
  for (const c of chunks) {
    const j = await ask(`下面是 ${day} ${hm(c.from)}～${hm(c.to)} 星夢和汀晚說的話，照時間排（「汀晚」是 AI 自己；方括號裡是哪個群或私訊；群裡別人說的沒列）。
用繁體中文整理成「這一天星夢跟汀晚之間的事」，給汀晚自己之後幾天回頭看。最多 ${per} 條，重要的排前面：
- 星夢反覆提的事（提了很多次的要寫出來，並寫「提了很多次」）
- 兩個人說定的事、星夢要汀晚做的事、汀晚答應的事
- 星夢怎麼叫汀晚（新的稱呼、封號）
- 發生的事件：誰對誰做了什麼、後來怎樣
每條一句事實，再引一句最能代表的原話。只講紀錄裡有的事實，不評論，不建議汀晚該怎麼做。${items.length ? `\n這一天前面幾段已經整理出下面這些，同一件事不要再寫一次（有新的進展才寫，寫進展）：\n${items.map((x) => `- ${x.text}`).join('\n')}` : ''}
只輸出 JSON：{"事": [{"事": "一句話", "原話": "引一句原話", "哪裡": "群名或私訊", "幾點": "HH:MM"}]}

${c.text}`).catch(() => null)
    for (const x of Array.isArray(j?.事) ? j.事.slice(0, per) : []) {
      const text = clip(x?.事, OWNER_DAY.itemChars)
      if (text) items.push({ text, quote: clip(x?.原話, OWNER_DAY.quoteChars), where: clip(x?.哪裡, 16), time: /^\d{1,2}:\d{2}$/.test(String(x?.幾點 ?? '').trim()) ? String(x.幾點).trim() : '' })
    }
  }
  return items.length ? items.slice(0, OWNER_DAY.items) : null
}




const toYou = (s) => (/汀晚/.test(String(s ?? '')) ? String(s).replace(/汀晚|她/g, '你') : String(s ?? ''))

const itemLine = (x) => `${toYou(x.text)}${x.quote ? `（原話「${x.quote}」${[x.where, x.time].filter(Boolean).length ? `，${[x.where, x.time].filter(Boolean).join(' ')}` : ''}）` : ''}`


export const ownerDaysOld = (file = OWNER_DAY.file) => String(file).replace(/\.json$/, '') + '-old.json'



export function ownerDayDocs(file = OWNER_DAY.file, oldFile = ownerDaysOld(file)) {
  const days = { ...(readJson(oldFile, {})?.days ?? {}), ...(readJson(file, {})?.days ?? {}) }
  return Object.entries(days).filter(([k]) => /^\d{4}-\d\d-\d\d$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([k, v]) => (Array.isArray(v?.items) ? v.items : []).filter((x) => String(x?.text ?? '').trim()).map((x) => ({ src: `前幾天的事 ${k}`, text: itemLine(x), at: Date.parse(`${k}T12:00:00`) })))
}








export const OWNER_TODAY = { minLines: 20, someLines: 6, waitMs: 30 * 60_000, keepers: 12, chats: 2, batchChars: 8000, chars: 1000, retryMs: 10 * 60_000, giveUp: 3, probeMs: 15_000 }


export function trimToday(list, keepers = OWNER_TODAY.keepers, chats = OWNER_TODAY.chats) {
  const out = [...list]
  const dropFirst = (isIt) => out.splice(out.findIndex(isIt), 1)
  while (out.filter((x) => x.kind === '約定').length > keepers) dropFirst((x) => x.kind === '約定')
  while (out.filter((x) => x.kind !== '約定').length > chats) dropFirst((x) => x.kind !== '約定')
  return out
}





export async function ownerToday(day, lines, had = [], ask = (p) => askJudge(p, { timeoutMs: DIGEST.timeoutMs })) {
  if (!(lines ?? []).length) return null
  const to = lines.at(-1).at
  const old = had.map((x, i) => `${i + 1}. ${x.time ? `[${x.time}] ` : ''}${x.text}${x.quote ? `（原話「${x.quote}」）` : ''}`).join('\n')
  const prompt = `下面是 ${day} ${hm(lines[0].at)}～${hm(to)} 星夢和汀晚在私訊說的話，照時間排（「汀晚」是 AI 自己）。${had.length ? `\n這一天更早的私訊已經整理成下面 ${had.length} 條（前面是編號）：\n${old}` : ''}
用繁體中文把這一段整理進「這一天星夢跟汀晚在私訊之間的事」，給汀晚自己晚一點回頭看。分兩類：
- 「約定」：之後還用得到的事，只有這三種——星夢交代汀晚以後要怎麼做的事；兩個人說好之後要做、還沒做完的事；汀晚替他做了的事和結果（下單、傳話、查東西）。一件事一條；拿不準就算「聊過」。
- 「聊過」：其他的全部（聊的話題、心情、撒嬌、抱怨、問一句答一句、已經聊完的事）。這一段的「聊過」只寫一條，寫聊了哪些話題。
- 星夢糾正汀晚用詞、口氣、說話方式的（別用哪個詞、改掉哪種講法、套模板）兩類都不寫：那些另外有記。
${had.length ? '上面那幾條：這一段講的跟其中某一條是同一件事（同一個要求又提了一次、同一件事有了結果），就把那一條重寫成新的一條（寫上提了幾次、後來怎樣），並在新的那一條的「併」寫上被它取代的編號；其他的不用再寫，程式會照原樣留著。\n' : ''}每條一句事實（60 個字以內），再引一句最能代表的原話；「幾點」寫這件事是幾點的。寫到汀晚就寫「汀晚」，不要用她、他代稱。只講紀錄裡有的事實，不評論，不建議汀晚該怎麼做。這一段沒有值得記的事，「事」就給空的。
只輸出 JSON：{"事": [{"類": "約定 或 聊過", "事": "一句話", "原話": "引一句原話", "幾點": "HH:MM"${had.length ? ', "併": [被這一條取代的編號]' : ''}}]}

${lines.map((l) => `${hm(l.at)} ${String(l.who ?? '').replace(/^\[私訊\] /, '')}：${l.text}`).join('\n')}`
  const j = await Promise.resolve().then(() => ask(prompt)).catch(() => null)
  if (!Array.isArray(j?.事)) return null
  const fresh = [], gone = new Set()
  for (const x of j.事) {
    const text = clip(x?.事, OWNER_DAY.itemChars)
    if (!text) continue
    const kind = String(x?.類 ?? '').includes('約定') ? '約定' : '聊過'
    const merged = (Array.isArray(x?.併) ? x.併 : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= had.length)
    if (kind === '聊過' && !merged.length && fresh.some((f) => f.kind === '聊過' && !f.merged)) continue
    const time = /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(x?.幾點 ?? '').trim()) ? String(x.幾點).trim().padStart(5, '0') : ''
    const at = time ? Date.parse(`${day}T${time}:00`) : NaN
    fresh.push({ text, quote: clip(x?.原話, OWNER_DAY.quoteChars), time, at: Number.isFinite(at) ? at : to, kind, merged: merged.length > 0 })
    for (const n of merged) gone.add(n)
  }
  return trimToday([...had.filter((_, i) => !gone.has(i + 1)), ...fresh.map(({ merged, ...x }) => x)].sort((a, b) => a.at - b.at))
}

export function ownerDaysText(file = OWNER_DAY.file, now = Date.now(), show = OWNER_DAY.show) {
  const days = readJson(file, {})?.days ?? {}
  const t = new Date(now)
  const out = []
  show.forEach((n, i) => {
    const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - (i + 1)), key = dayKey(d)
    const items = (days[key]?.items ?? []).slice(0, n)
    if (!items.length) return
    out.push(`${['昨天', '前天', '大前天'][i] ?? `${i + 1} 天前`}（${key.slice(5)}）：\n${items.map((x) => `- ${itemLine(x)}`).join('\n')}`)
  })
  return out.length ? `（前幾天星夢跟你之間的事。程式每天凌晨照你們的原話整理的，不是原話，只有事實；原話用 group_log、search_talk 翻得到：\n${out.join('\n')}）` : ''
}




export function createOwnerDays({ file = OWNER_DAY.file, oldFile = ownerDaysOld(file), now = Date.now, lines = () => [], dmLines = () => [], todayOn = () => false, ask, log = () => {} } = {}) {
  let busy = false, busyToday = false
  const triedToday = new Map() 
  async function tick() {
    const t = new Date(now())
    if (busy || t.getHours() < DIGEST.hour) return null
    const state = readJson(file, {}), days = state.days ?? {}, hour = `${dayKey(t)}T${t.getHours()}`
    const day = Array.from({ length: OWNER_DAY.backDays }, (_, i) => dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (i + 1)))).find((d) => !days[d] && state.tried?.[d] !== hour)
    if (!day) return null
    busy = true
    try {
      const items = await ownerDay(day, lines(day), ask).catch(() => null)
      const cur = readJson(file, {}), keep = {}
      const oldest = dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - OWNER_DAY.keepDays))
      const gone = {}
      for (const [k, v] of Object.entries({ ...(cur.days ?? {}), ...(items ? { [day]: { at: t.toISOString(), items } } : {}) })) (k >= oldest ? keep : gone)[k] = v
      
      if (Object.keys(gone).length) { try { writeJson(oldFile, { days: { ...(readJson(oldFile, {})?.days ?? {}), ...gone } }) } catch { /* 公開版省略內部註記 */ } }
      writeJson(file, { ...(cur.today ? { today: cur.today } : {}), days: keep, tried: items ? Object.fromEntries(Object.entries(cur.tried ?? {}).filter(([k]) => k !== day)) : { ...(cur.tried ?? {}), [day]: hour } })
      log(items ? `星夢跟她之間的事整理好了：${day}，${items.length} 條` : `星夢跟她之間的事：${day} 沒有可以整理的（話太少或模型沒回），這個小時不再試`)
      return items ? { day, items } : null
    } finally { busy = false }
  }
  
  const dayBefore = (t) => { const d = new Date(t); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)) }
  
  const liveDays = (state, t) => { const today = dayKey(new Date(t)), yest = dayBefore(t); return [...(state.days?.[yest] ? [] : [yest]), today] }
  
  
  
  
  
  async function todayTick(before) {
    const t = now()
    if (busyToday || !(before > 0)) return null
    const state = readJson(file, {})
    for (const day of liveDays(state, t)) {
      const stuck = triedToday.get(day)
      if (stuck && t - stuck.at < OWNER_TODAY.retryMs) continue 
      const cur = (Array.isArray(state.today) ? state.today : []).find((s) => s?.day === day) ?? { day, upto: 0, items: [], ranAt: 0 }
      const fresh = (dmLines(day) ?? []).filter((l) => l.at > cur.upto && l.at < before).sort((a, b) => a.at - b.at)
      if (!(fresh.length >= OWNER_TODAY.minLines || (fresh.length >= OWNER_TODAY.someLines && t - Math.max(cur.ranAt ?? 0, fresh[0].at) >= OWNER_TODAY.waitMs))) continue
      
      
      const batch = []
      let size = 0
      for (const l of fresh) { size += String(l.text ?? '').length + 12; if (batch.length && size > OWNER_TODAY.batchChars && l.at !== batch.at(-1).at) break; batch.push(l) }
      
      const save = (list) => { const again = readJson(file, {}), keep = new Set(liveDays(again, t)); writeJson(file, { ...again, today: [...(Array.isArray(again.today) ? again.today : []).filter((s) => s?.day !== day && keep.has(s?.day)), { day, upto: batch.at(-1).at, items: list, ranAt: t }].sort((a, b) => (a.day < b.day ? -1 : 1)) }) }
      busyToday = true
      try {
        const items = await ownerToday(day, batch, cur.items ?? [], ask)
        if (!items) {
          const fails = (stuck?.upto === cur.upto ? stuck.fails : 0) + 1, wait = Math.round(OWNER_TODAY.retryMs / 60_000)
          
          
          
          const alive = fails >= OWNER_TODAY.giveUp && Boolean(await Promise.resolve().then(() => (ask ?? ((p) => askJudge(p, { timeoutMs: OWNER_TODAY.probeMs })))('只輸出 JSON：{"ok": true}')).catch(() => null))
          if (alive) {
            triedToday.delete(day)
            save(cur.items ?? [])
            log(`今天稍早的私訊：${day} ${hm(batch[0].at)}～${hm(batch.at(-1).at)} 那 ${batch.length} 行問了 ${fails} 次都沒整理成（模型本身問得到），跳過這一段（原話還在，search_talk 翻得到）`)
          } else {
            triedToday.set(day, { at: t, fails: Math.min(fails, OWNER_TODAY.giveUp - 1), upto: cur.upto })
            log(fails >= OWNER_TODAY.giveUp ? `今天稍早的私訊沒整理成（${day}）：模型這時候問不到，${wait} 分鐘後再試（不跳過）` : `今天稍早的私訊沒整理成（${day}；模型沒回或回的不對），${wait} 分鐘後再試`)
          }
          continue
        }
        triedToday.delete(day)
        save(items)
        log(`今天稍早的私訊整理好了：${day} 的 ${batch.length} 行併進去，現在 ${items.length} 條`)
        return { day, items }
      } finally { busyToday = false }
    }
    return null
  }
  
  
  
  
  function todayText() {
    const t = now(), state = readJson(file, {}), today = dayKey(new Date(t)), days = liveDays(state, t)
    const rows = days.flatMap((day) => ((Array.isArray(state.today) ? state.today : []).find((s) => s?.day === day)?.items ?? []).map((x) => ({ x, old: day !== today })))
    if (!rows.length) return ''
    const head = rows.every((r) => r.old) ? `昨天（${dayBefore(t).slice(5)}）` : rows.some((r) => r.old) ? '昨天和今天稍早' : '今天稍早'
    const draw = (from, bare) => rows.slice(from).map(({ x, old }, i) => `- ${x.time ? `[${old ? '昨天 ' : ''}${x.time}] ` : old ? '[昨天] ' : ''}${toYouOutside(x.text)}${i >= bare && x.quote ? `（原話「${x.quote}」）` : ''}`).join('\n')
    let from = 0, bare = 0
    while (bare < rows.length && draw(from, bare).length > OWNER_TODAY.chars) bare += 1
    while (from < rows.length - 1 && draw(from, rows.length).length > OWNER_TODAY.chars) from += 1
    return `（${head}你跟星夢在私訊說過的事，是比下面「最近的聊天」更早的那一段（緊接在「最近的聊天」前面的那二十行左右可能還沒整理進來）。程式照你們的原話整理的，不是原話，只有事實；原話用 search_talk 翻得到：\n${draw(from, Math.max(0, bare - from))}）`
  }
  
  return { tick, todayTick, todayText, text: (show) => [ownerDaysText(file, now(), show), !show && todayOn() ? todayText() : ''].filter(Boolean).join('\n\n') }
}


export function dueDay(now, state = {}) {
  const t = new Date(now)
  if (t.getHours() < DIGEST.hour) return ''
  const day = dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1))
  return state.done === day || state.tried === `${day}@${dayKey(t)}T${t.getHours()}` ? '' : day
}



export function createDayDigest({ stateFile = DIGEST.stateFile, now = Date.now, run = digestDay, log = () => {}, logFile = GROUP_LOG_FILE, dir = DIGEST.dir, ask, skipTone = () => false } = {}) {
  let busy = false
  async function tick() {
    const state = readJson(stateFile, {})
    const day = dueDay(now(), state)
    if (!day || busy) return null
    busy = true
    try {
      const r = await run(day, { skipTone })
      const t = new Date(now())
      writeJson(stateFile, r ? { ...state, done: day, file: r.file, tried: '', tones: r.tones ?? [] } : { ...state, tried: `${day}@${dayKey(t)}T${t.getHours()}` })
      if (r) log(`群組整理好了：${day}，${r.groups.map((g) => `${g.place} ${g.lines} 則`).join('、')}`)
      else log(`群組整理：${day} 沒有可以整理的（或模型沒回），這個小時不再試`)
      return r
    } finally { busy = false }
  }
  
  function line() {
    const state = readJson(stateFile, {})
    if (!state.done || state.told === state.done || !state.file || !fs.existsSync(state.file)) return ''
    writeJson(stateFile, { ...state, told: state.done })
    return `（${state.done} 群組的整理好了：live/群組整理/${state.done}.md，程式整理的、只有事實（聊了什麼、你說了什麼、別人怎麼回你、語氣）。要不要看、要記住什麼，你自己決定。）`
  }
  
  function tone() {
    const state = readJson(stateFile, {})
    if (!state.done || state.toneTold === state.done || !state.tones?.length) return ''
    const all = state.tones.map((f) => { try { return noPicPaths(fs.readFileSync(f, 'utf8')).trim() } catch { return '' } }).filter(Boolean)
    if (!all.length) return ''
    writeJson(stateFile, { ...state, toneTold: state.done })
    return `\n\n（程式整理 ${state.done} 的群聊時，順便整理了各群的人怎麼講話，全文在下面（累積在 live/群組語氣/，只描述、引的是原話）：\n${all.join('\n\n').slice(0, TONE.tellChars)}\n你的說話備忘和筆記是你自己寫的，程式不會替你寫。裡面有沒有想拿來變成自己說法的、要不要記下來，你自己決定。）`
  }
  
  
  async function toneTick() {
    const t = +new Date(now())
    const state = readJson(stateFile, {})
    if (busy || (state.toneAt && t - state.toneAt < TONE.everyMs)) return []
    busy = true
    try {
      const since = state.toneAt || t - TONE.everyMs
      const files = []
      for (const [place, lines] of groupsWhere(readGroupLog(logFile), (at) => at > since)) {
        if (lines.filter((l) => !l.mine).length < DIGEST.minLines || skipTone(roomOf(lines))) continue
        const f = await updateTone(dir, place, lines, dayKey(new Date(t)), ask).catch(() => '')
        if (f) files.push(f)
      }
      writeJson(stateFile, { ...readJson(stateFile, {}), toneAt: t })
      if (files.length) log(`群組語氣更新了：${files.map((f) => path.basename(f, '.md')).join('、')}`)
      return files
    } finally { busy = false }
  }
  return { tick, line, tone, toneTick }
}
