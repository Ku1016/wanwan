



import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'
import { clockStamp, HOME_DIR, TALK_FILE } from './home.js'
import { herTurn, notePraise, PRAISE_FILE, praiseWord } from './praise.js'
import { isOn } from './settings.js'
import { QUIZ_FILE, readQuiz } from './study.js'
import { BRIDGE_DIR } from './paths.js'
import { toTw } from './tw.js'
import { MEMORIES_FILE, readMemories } from './memories.js'

export const LESSONS_FILE = path.join(BRIDGE_DIR, 'lessons.json')


const context = new AsyncLocalStorage()
export const withLessonContext = (scope, run) => context.run(scope, run)


export function sampleLines(chat, n) {
  const text = context.getStore()?.sampleText
  if (text !== undefined) return /[\p{L}\p{N}]/u.test(text) ? [text] : []
  return String(chat).split('\n').slice(-n).map(l => l.replace(/^[^：]*：/, ''))
}

const room = () => context.getStore()?.place ?? null
const source = (place) => place == null ? 'dm' : 'group:' + place
const sameRoom = (x, place) => Boolean(place && x.from === source(place))
const visible = (x, place) => place == null || Boolean(latestCorrection(x, place))
const keywords = (x) => [...(x.avoid ?? []), ...(x.about ?? [])]


const matchesByItem = new WeakMap()

const vague = new Set(['什麼叫', '幾次了', '說過了', '能不能'])


function inPair(x, words) {
  const her = toTw(noPaths(quotedOf(x.said) || x.her)), his = toTw(noPaths(saidOnly(x.said)))
  return words.filter(w => her.includes(w) || his.includes(w))
}


function latestCorrection(x, place, words) {
  const matches = a => !words || inPair(a, words).length > 0
  const old = !x.from && !x.also?.some(a => a.from && !sameRoom(a, place))
  let selected = (place == null || sameRoom(x, place) || old) && matches(x) ? x : null
  for (const a of x.also ?? []) {
    if (!a.from || (place != null && !sameRoom(a, place)) || (selected && a.at < selected.at)) continue
    const said = toTw(saidOnly(a.said)).replace(/[\s\p{P}]/gu, '')
    if (!said || /^(?:你)?(?:怎麼)?又(?:來|照抄)了?[啊呀嗎]?$/.test(said)) continue
    if (([...said].length >= 6 || [...keywords(x), a.better].some(w => w && said.includes(toTw(w)))) && matches(a)) selected = a
  }
  return selected
}







export const LEARN = { naMax: 2, lessonsMax: 100, batch: 6, retryMs: 20 * 3600_000, passMs: 3 * 24 * 3600_000, passMaxMs: 14 * 24 * 3600_000, inExit: 6, lessonsInExit: 10, missMs: 7 * 24 * 3600_000, text: 120, also: 20, avoidMax: 12, aboutMax: 4, mineShare: 0.005, generic: 5, heavy: 2, oftenShare: 0.01, oftenLines: 1500, onFix: 1 }
export const KINDS = { lesson: '星夢糾正過的', memo: '說話備忘', meme: '學梗', note: '筆記' }
export const USED = { yes: '做到了', variant: '換個說法用了', no: '沒做到', na: '這題看不出來', wait: '等你判' }

const short = (s) => createHash('sha1').update(String(s)).digest('hex').slice(0, 10)
export const lessonsFileOf = (dir) => (dir === HOME_DIR ? LESSONS_FILE : path.join(dir, 'lessons.json')) 


export const oldFileOf = (file) => file.replace(/\.json$/, '-old.json')


export function readLessons(file = LESSONS_FILE) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j?.items) ? j.items : [] } catch { return [] }
}
export const writeLessons = (items, file) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, `${JSON.stringify({ items }, null, 1)}\n`, { mode: 0o600 }) }

function archive(rows, file) {
  const old = readLessons(oldFileOf(file))
  for (const row of rows) {
    const same = old.find(x => x.id === row.id)
    if (!same || (row.off && same.at !== row.at)) old.push(row)
    else if (row.off) Object.assign(same, row)
  }
  writeLessons(old, oldFileOf(file))
}


export function lessonLists(file) {
  const current = readLessons(file), old = readLessons(oldFileOf(file))
  const off = new Set([...old, ...current].filter(x => x.off).map(x => x.id))
  return { current, old, off }
}


export function activeLessons(file, includeOld = false) {
  const { current, old, off } = lessonLists(file)
  return (includeOld ? [...old, ...current] : current).filter(x => !off.has(x.id))
}


const REPLY_MARK = /^（回覆 你那則「([\s\S]+?)」(?:，那則有 \d+ 個圖或檔)?）\s*/
export const quotedOf = (said) => String(REPLY_MARK.exec(String(said ?? '').replace(/\s+/g, ' ').trim())?.[1] ?? '').replace(/…$/, '').trim()

export const saidOnly = (said) => String(said ?? '').replace(/\s+/g, ' ').trim().replace(REPLY_MARK, '').replace(/@你\s*/g, '').trim()

export const timesOf = (x) => Number(x?.times) || 1 + (x?.also?.length ?? 0)













const NAME_WORD = /^(晚晚|汀晚|星夢)$/
export function lessonFields(r, said = '', her = '', common = () => false, { mine = () => false, generic = () => false, often = () => false } = {}) {
  const sq = (s) => String(s ?? '').replace(/\s+/g, '')
  const hers = sq(her) + sq(quotedOf(said))
  const seen = (w) => hers.includes(sq(w)) || sq(said).includes(sq(w))
  
  const list = (v, ok, max) => [...new Set((Array.isArray(v) ? v : []).map((w) => toTw(String(w ?? '').trim())).filter((w) => w && ok(w) && !common(w)))].slice(0, max)
  const words = list(r?.avoid, (w) => w.length >= 2 && w.length <= 20 && hers.includes(sq(w)), 4)
  const avoid = words.filter((w) => !mine(w)), wide = words.filter((w) => mine(w))
  const about = list(r?.about, (w) => w.length <= 8 && seen(w) && !generic(w) && !NAME_WORD.test(w) && !often(w) && (w.length >= 2 || sq(said).includes(`${w}是`) || sq(said).includes(`${w}的意思`)), 3)
  const better = String(r?.better ?? '').trim()
  return { ...(avoid.length ? { avoid } : {}), ...(wide.length ? { wide } : {}), ...(about.length ? { about } : {}), ...(better && better.length <= 40 && sq(said).includes(sq(better)) ? { better } : {}), ...(r?.onCorrected === true ? { onCorrected: true } : {}) }
}


export const commonIn = (lines, share = 0.02) => { const t = (lines ?? []).map((x) => toTw(String(x ?? ''))); return (w) => [...w].length >= 2 && t.filter((s) => s.includes(w)).length > t.length * share }

export const mineIn = (lines) => commonIn(lines, LEARN.mineShare)


export const oftenIn = (talkFile = TALK_FILE) => {
  try { return commonIn(fs.readFileSync(talkFile, 'utf8').split('\n').flatMap((l) => { try { const me = JSON.parse(l).me; return me ? [String(me)] : [] } catch { return [] } }).slice(-LEARN.oftenLines), LEARN.oftenShare) } catch { return () => false }
}









export const FIELDS_ASK = '"avoid": [他嫌的是汀晚用的某個詞、某幾個字時，把那幾個字從汀晚說的那句照原文抄（他這句開頭有「回覆 你那則」就是那一則，沒有就是汀晚前一句；至少兩個字）；他只說是哪一種毛病（魚腔、套模板、照抄、反問、太格式、語境不對這類）沒指哪幾個字、或嫌的是做的事，就空的；他是在告訴她某個詞、他那句話是什麼意思（她理解錯了），或在糾正她的想法、立場，不是嫌她用那個詞，也空的],"about": [這件事的關鍵詞，從兩句裡照原文抄，最多 3 個], "better": "他教她可以改說的那個詞或那句——她照著說出口也通的才算（照他的原話，只抄那個詞或那句）；他是在要求她、命令她做什麼，或在說他自己的事，或沒教她怎麼說，就空字串", "onCorrected": 他這句講的是「被他糾正、被他說了之後她該怎麼回話」（像「說一句好或知道了就可以」「不用跟我報告」「不用一直解釋」）就 true，其他都 false'


export const recentLessons = (n = 5, file = LESSONS_FILE) => activeLessons(file).map((x) => ({ x, t: Number(x.lastAt ?? x.at) || 0 })).sort((a, b) => a.t - b.t).slice(-n).map(({ x }) => String(x.lesson ?? x.said ?? ''))



function editLesson(id, file, change) {
  const { current, old, off } = lessonLists(file)
  if (off.has(id)) return false
  for (const [f, items] of [[file, current], [oldFileOf(file), old]]) {
    const hit = items.find((x) => x.id === id)
    if (!hit) continue
    const out = change(hit, items)
    if (out === false) return false
    writeLessons(Array.isArray(out) ? out : items, f)
    return true
  }
  return false
}

export const dropLesson = (id, file = LESSONS_FILE) => editLesson(id, file, (hit, items) => items.filter((x) => x !== hit))





export function lessonLine(item, { place = room() } = {}) {
  const x = latestCorrection(item, place, matchesByItem.get(item)?.pairWords)
  if (!x) return ''
  const her = quotedOf(x.said) || x.her
  const n = place != null && x.from ? [item, ...(item.also ?? [])].filter(a => sameRoom(a, place)).length : timesOf(item)
  return `${clockStamp(new Date(x.at)).slice(5, 16)} ${her ? `你說「${her}」之後，` : ''}星夢說：「${saidOnly(x.said)}」${x.better ? `（他說可以說「${x.better}」）` : ''}${n >= 2 ? `（他說過 ${n} 次）` : ''}`
}

const allLessons = file => activeLessons(file, true)

export const avoidWords = (file = LESSONS_FILE) => [...new Set(allLessons(file).flatMap((x) => x.avoid ?? []))]

export const heavyWords = (file = LESSONS_FILE) => [...new Set(allLessons(file).filter((x) => timesOf(x) >= LEARN.heavy).flatMap((x) => x.avoid ?? []))]


const noPaths = (s) => String(s ?? '').replace(/[A-Za-z]:[\\/][^\s）)」]*/g, '')


const tailComplaint = /(?:又是|又在|怎麼又|別再|別用|不要再|少用|一直|老是|還在)(?:在|用|打|加|帶|留|掛|那個|這個|了|的|[ \t]){0,5}(?:半[個邊]?|單邊|左|句尾)括號|(?:^|[，。！？\s])(?:你|妳|汀晚|晚晚)?(?:怎麼|為什麼)?(?:又在|又|一直|還在|老是|別再|不要再|少)(?:用|打|加|帶|留)括號[了啊呀啦呢喔嗎]*[？！?！!。\s]*$/u


function matchingLessons(items, text, place, avoid) {
  const t = toTw(noPaths(text))
  if (!t.trim()) return []
  const mentionsTail = !avoid && tailComplaint.test(t)
  const out = []
  for (const x of items) {
    const blocked = (x.avoid ?? []).filter(w => avoid ? avoid.has(w) : t.includes(w))
    const words = avoid ? blocked : [...blocked, ...(x.about ?? []).filter(w => !vague.has(w) && (t.includes(w) || (w === '掛括號' && mentionsTail)))]
    if (!words.length) continue
    const merged = x.also?.length
    const pair = latestCorrection(x, place, merged ? words : undefined)
    let noteWords = words
    if (!pair) {
      
      if (!merged || !blocked.length || [x, ...x.also].some(a => a.from || a.her || quotedOf(a.said))) continue
      noteWords = blocked.filter(w => !x.also.some(a => inPair(a, [w]).length))
      if (!noteWords.length) continue
    } else if (merged) noteWords = inPair(pair, words)
    const hit = { ...x }
    matchesByItem.set(hit, { noteWords, pairWords: merged && pair ? noteWords : undefined })
    out.push(hit)
  }
  return out
}


const byTime = (a, b) => (a.lastAt ?? a.at) - (b.lastAt ?? b.at)

const byImportance = (a, b) => timesOf(b) - timesOf(a) || byTime(b, a)


function distinctLessons(items) {
  const byId = new Map()
  for (const x of items) {
    const key = x.id || x, previous = byId.get(key)
    if (!previous || byImportance(x, previous) <= 0) byId.set(key, x)
  }
  return [...byId.values()]
}



export function lessonsIn(text, { file = LESSONS_FILE, n = 3, place = room() } = {}) {
  if (!String(text ?? '').trim()) return []
  return distinctLessons(matchingLessons(allLessons(file), text, place)).sort(byImportance).slice(0, n).sort(byTime)
}


export function rewriteRows(words, priority, { file = LESSONS_FILE, place = room() } = {}) {
  const avoid = new Set(words.map(w => toTw(w)))
  const hits = distinctLessons(matchingLessons(allLessons(file), words.join(' '), place, avoid)).sort(byImportance)
  const same = new Map(hits.filter(x => x.id).map(x => [x.id, x]))
  const kept = priority.slice(0, 3).map(x => same.get(x.id) ?? x)
  const required = kept.filter(x => same.has(x.id))
  const reserved = Math.max(required.length, kept.length ? 1 : 0)
  const extra = hits.filter(x => !kept.includes(x)).slice(0, 3 - reserved).sort(byTime)
  const rest = kept.filter(x => !same.has(x.id)).slice(0, 3 - extra.length - required.length)
  return [...kept.filter(x => required.includes(x) || rest.includes(x)), ...extra]
}

const CORRECTING = /改掉|改一下|記得改|要改|少用|別用|不要用|不准|別再|別叫|別說|別一直|不要再|說過|說了很多次|幾次了|魚腔|照抄|套模板|模板|亂用|不是這樣用|這樣用|人類不會|人類很少|正常人|沒人這樣|很少人|換個說法|換個講法|用詞|語境|理解錯|不用說|不用一直|不用跟我|沒必要/
export const correcting = (said) => CORRECTING.test(toTw(saidOnly(said)))






export function lessonsFor(chat, his = '', { file = LESSONS_FILE, n = 3, picked = [], place = room(), board = context.getStore()?.board } = {}) {
  const last = (x) => x.lastAt ?? x.at
  const fix = correcting(his) ? distinctLessons(allLessons(file).filter(x => x.onCorrected && visible(x, place))).sort(byImportance).slice(0, Math.min(LEARN.onFix, n)) : []
  const frame = context.getStore()
  if (fix.length || picked?.length) {
    if (frame) frame.exclusive = true
    return fix.length ? fix.sort((a, b) => last(a) - last(b)) : picked.filter(x => visible(x, place)).slice(0, n)
  }
  
  const scope = frame?.lessonText
  const other = lessonsIn(scope ?? chat, { file, n, place })
  if (!board?.length) return other
  const keep = distinctLessons(matchingLessons(board, scope ?? (chat + '\n' + his), place))
  if (frame) frame.priority = keep.slice(0, n)
  const rest = other.filter(x => !keep.some(k => k.id === x.id)).sort((a, b) => timesOf(b) - timesOf(a) || last(b) - last(a))
  return [...keep, ...rest].slice(0, n).sort((a, b) => last(a) - last(b))
}









export const PICK = { days: 2, recent: 80, times: 3, max: 2, chat: 8, waitMs: 1500, timeoutMs: 6000 }


export function pickPool(file = LESSONS_FILE, now = Date.now()) {
  const day = new Date(now); day.setHours(0, 0, 0, 0)
  const from = day.getTime() - (PICK.days - 1) * 86_400_000
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const occ = (item, first) => ({ item, first, at: Number(item.at) || 0, her: one(quotedOf(item.said) || item.her), said: saidOnly(item.said) })
  const all = distinctLessons(allLessons(file)).flatMap((x) => [occ(x, true), ...(x.also ?? []).map((a) => occ({ id: x.id, at: a.at, said: a.said, ...(a.her ? { her: a.her } : {}) }, false))]).filter((o) => o.said && o.at < now)
  const old = all.filter((o) => o.first && o.at < from && timesOf(o.item) >= PICK.times).sort((a, b) => a.at - b.at)
  const recent = all.filter((o) => o.at >= from).sort((a, b) => a.at - b.at).slice(-PICK.recent)
  return [...old, ...recent].map(({ item, at, her, said }) => ({ item, at, her, said }))
}

export const pickAsk = (pool, chat, his) => `下面是星夢以前糾正、教過汀晚（AI）的話，一條一行（編號. 汀晚那時說的 → 星夢說的）：
${pool.map((o, i) => `${i + 1}. ${o.her ? `「${o.her.slice(0, 40)}」` : '（沒記她那句）'} → 星夢：「${o.said.slice(0, 80)}」`).join('\n')}

現在兩人私訊聊到這裡（舊的在前）：
${chat || '（沒有前文）'}
星夢剛說：「${his}」

汀晚接下來要回他這句。上面哪幾條講的正好是「現在這種情況她該怎麼回、怎麼做」？只挑真的對得上現在這個情況的，最多 ${PICK.max} 條；只是同一類毛病、或情況不一樣的不要挑。多數時候一條都沒有，沒有就給空的。
只輸出 JSON：{"use": [編號]}`


export async function pickLessons(chat, his, { judge, file = LESSONS_FILE, now = Date.now() } = {}) {
  const said = String(his ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  if (!said || !judge) return []
  if (correcting(said) && allLessons(file).some((x) => x.onCorrected)) return []
  const pool = pickPool(file, now)
  if (!pool.length) return []
  const lines = String(chat ?? '').split('\n').filter((l) => l.trim()).slice(-PICK.chat).map((l) => l.replace(/^你：/, '汀晚：')).join('\n')
  const r = await judge(pickAsk(pool, lines, said))
  const ids = [...new Set((Array.isArray(r?.use) ? r.use : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= pool.length).slice(0, PICK.max)
  
  return ids.map((n) => pool[n - 1]).sort((a, b) => a.at - b.at).map(({ item }) => item.also?.length ? { ...item, times: timesOf(item), also: [] } : item)
}



export function lessonFacts(text, { file = LESSONS_FILE, memFile = MEMORIES_FILE, n = 3, place = room(), into = context.getStore()?.board } = {}) {
  text = context.getStore()?.lessonText ?? text
  const hit = lessonsIn(text, { file, n, place })
  if (!hit.length) return ''
  const words = [...new Set(hit.flatMap(x => matchesByItem.get(x).noteWords))]
  const mine = readMemories(memFile).filter((it) => words.some((w) => it.text.includes(w))).slice(-2)
  into?.push(...hit)
  return [LESSON_HEAD, ...hit.map((x) => `- ${lessonLine(x, { place })}`), ...mine.map((it) => `- 你記過：「${it.text}」`)].join('\n')
}

export const LESSON_HEAD = '星夢糾正過、跟這次的話有關的（他的原話，程式記下來的）：'

export function withoutAvoid(lines, file = LESSONS_FILE) {
  const w = avoidWords(file)
  return w.length ? (lines ?? []).filter((s) => !w.some((x) => toTw(String(s)).includes(x))) : lines ?? []
}

const bareLine = (s) => toTw(String(s ?? '')).replace(/[\s，。！？、~～…·.,!?「」『』"'“”]/g, '')

export const correctedSaid = (file = LESSONS_FILE) => [...new Set(allLessons(file).flatMap((x) => [quotedOf(x.said) || x.her, ...(x.also ?? []).map((a) => quotedOf(a.said) || a.her)]).map(bareLine).filter((s) => [...s].length >= 4))]



export function withoutCorrected(habits, file = LESSONS_FILE) {
  const said = correctedSaid(file)
  if (!said.length) return habits ?? []
  return (habits ?? []).filter((h) => { const s = bareLine(String(h?.style ?? '').replace(/^使用\s*/, '')); return !([...s].length >= 4 && said.some((x) => x.includes(s))) })
}


export const dropAvoid = (id, file = LESSONS_FILE) => editLesson(id, file, (hit) => { if (!hit.avoid?.length) return false; delete hit.avoid })

export function addAvoid(id, word, file = LESSONS_FILE) {
  const w = String(word ?? '').replace(/\s+/g, ' ').trim()
  if (w.length < 2 || w.length > 20) return false
  return editLesson(id, file, (hit) => {
    if (hit.avoid?.includes(w)) return false
    hit.avoid = [...(hit.avoid ?? []), w]
    if (hit.wide) { hit.wide = hit.wide.filter((x) => x !== w); if (!hit.wide.length) delete hit.wide }
  })
}

export const dropWord = (id, word, file = LESSONS_FILE) => editLesson(id, file, (hit) => {
  if (![...(hit.avoid ?? []), ...(hit.wide ?? [])].includes(word)) return false
  for (const k of ['avoid', 'wide']) if (hit[k]) { hit[k] = hit[k].filter((x) => x !== word); if (!hit[k].length) delete hit[k] }
})









export async function noteCorrection(me, herLast = '', { from = source(room()), judge, file = LESSONS_FILE, confirmMerge = file === LESSONS_FILE, now = Date.now(), praiseFile = file === LESSONS_FILE ? PRAISE_FILE : '', talkFile = TALK_FILE, praiseOn = () => isOn('mech:praise'), common = () => false, mine = () => false, often = null } = {}) {
  const said = String(me ?? '').trim()
  const word = praiseWord(said)
  if (word) {
    if (praiseFile && praiseOn()) {
      const rows = (() => { try { return fs.readFileSync(talkFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } })()
      const got = herTurn(rows, herLast)
      if (got) notePraise({ said: word, ...got, where: '私訊', file: praiseFile, now })
    }
    return null
  }
  if (said.length < 3 || said.length > 500 || !judge) return null
  const have = activeLessons(file)
  const her = String(herLast ?? '').replace(/\s+/g, ' ').trim()
  
  
  
  
  const question = list => `下面是星夢對汀晚（AI）說的一句話（私訊或群組裡），和汀晚前一句說的。判斷星夢這句是不是在糾正她「講話或做事的方式」（要她以後都怎樣、不要怎樣、嫌她又犯了什麼老毛病）。
這些都不算：單純聊天、問問題、交代一次性的事；只是這一次要她怎樣（「用溫柔的聲音說」「平靜的語氣」「再說一次」「用語音」）；看不出具體要什麼的（只說「又來了」「那你要改」）。
${list ? `已經記過的（他以前說過的原話，意思一樣就算記過）：
${list.map((x, i) => `${i + 1}. ${x.said}`).join('\n') || '（還沒有）'}\n` : ''}汀晚前一句：${her.slice(0, 200) || '（沒有）'}
星夢這句：${said}
只輸出 JSON：{"correct": true 或 false${list ? `, "same": 0 或 意思一樣的那一條的編號, ${FIELDS_ASK}` : ''}}`
  const r = await judge(question(have))
  if (r?.correct !== true || r?.same === true) return null 
  const same = Number(r.same)
  const id = Number.isInteger(same) && same >= 1 ? have[same - 1]?.id : null
  if (Number.isInteger(same) && same >= 1) {
    if (!id || !activeLessons(file).some(x => x.id === id)) return null
    
    let check
    try { if (confirmMerge) check = await judge(question()) } catch { /* 公開版省略內部註記 */ }
    if (check?.correct === false) {
      if (file === LESSONS_FILE) console.log('[汀晚] 言語糾正合併前核對否決一次')
      return null
    }
  }
  
  const flat = (s) => String(s ?? '').replace(/\s+/g, '')
  const generic = (w) => have.filter((x) => flat(x.said).includes(flat(w))).length >= LEARN.generic
  const got = lessonFields(r, said, her, common, { mine, generic, often: often ?? (file === LESSONS_FILE ? oftenIn(talkFile) : () => false) })
  
  const target = (quotedOf(said) || her).slice(0, LEARN.text)
  
  
  const { current: fresh, off } = lessonLists(file)
  if (off.has(id ?? `lesson:${short(said)}`)) return null
  
  
  
  if (id) {
    const hit = fresh.find(x => x.id === id)
    if (hit) {
      
      
      const join = (a, b, max) => [...new Set([...(a ?? []), ...(b ?? [])])].slice(0, max)
      const also = [...(hit.also ?? []), { at: now, from, ...(got.better ? { better: got.better } : {}), said: said.slice(0, LEARN.text), ...(target ? { her: target } : {}) }].slice(-LEARN.also)
      const wide = join(hit.wide, got.wide, LEARN.avoidMax).filter((w) => !hit.avoid?.includes(w))
      writeLessons([...fresh.filter((x) => x !== hit), { ...hit, lastAt: now, times: timesOf(hit) + 1 /* 公開版省略內部註記 */, ...(got.avoid ? { avoid: join(hit.avoid, got.avoid, LEARN.avoidMax) } : {}), ...(wide.length ? { wide } : {}), ...(got.about ? { about: join(hit.about, got.about, LEARN.aboutMax) } : {}), ...(got.onCorrected ? { onCorrected: true } : {}), also }], file)
    }
    return null
  }
  const row = { id: `lesson:${short(said)}`, at: now, from, said: said.slice(0, LEARN.text), lesson: said.slice(0, LEARN.text), ...(target ? { her: target } : {}), ...got }
  if (fresh.some((x) => x.id === row.id)) return null
  const all = [...fresh, row]
  if (all.length > LEARN.lessonsMax) archive(all.slice(0, all.length - LEARN.lessonsMax), file)
  writeLessons(all.slice(-LEARN.lessonsMax), file)
  return row
}


const bullets = (file) => { try { return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n').map((l) => /^\s*[-*]\s+(.+)$/.exec(l)?.[1]?.trim()).filter(Boolean) } catch { return [] } }


const otherNotes = (dir) => { try { return fs.readdirSync(path.join(dir, 'notes')).filter((f) => f.endsWith('.md') && f !== '說話備忘.md' && f !== '學梗.md').sort() } catch { return [] } }


export function learnedItems({ dir = HOME_DIR, lessonsFile = lessonsFileOf(dir) } = {}) {
  return [
    ...activeLessons(lessonsFile).map((x) => ({ id: x.id, kind: 'lesson', text: x.lesson })),
    ...bullets(path.join(dir, 'notes', '說話備忘.md')).map((t) => ({ id: `memo:${short(t)}`, kind: 'memo', text: t.slice(0, LEARN.text) })),
    ...bullets(path.join(dir, 'notes', '學梗.md')).map((t) => ({ id: `meme:${short(t)}`, kind: 'meme', text: t.slice(0, LEARN.text) })),
    ...otherNotes(dir).flatMap((f) => bullets(path.join(dir, 'notes', f)).map((t) => ({ id: `note:${short(f + t)}`, kind: 'note', text: t.slice(0, LEARN.text), from: f }))),
  ]
}




export function learnedDue(items, quizzes, { now = Date.now(), force = false, batch = LEARN.batch } = {}) {
  const last = new Map(), streak = new Map(), nas = new Map()
  for (const q of quizzes) { last.set(q.id, q); streak.set(q.id, q.used === 'no' ? 0 : (streak.get(q.id) ?? 0) + 1); nas.set(q.id, q.used === 'na' ? (nas.get(q.id) ?? 0) + 1 : 0) }
  const dueAt = (it) => {
    const q = last.get(it.id)
    if (!q) return 0
    return Date.parse(q.at) + (q.used === 'no' ? LEARN.retryMs : Math.min(LEARN.passMaxMs, LEARN.passMs * streak.get(it.id)))
  }
  return items.filter((it) => last.get(it.id)?.used !== 'wait' && (nas.get(it.id) ?? 0) < LEARN.naMax && (force || dueAt(it) <= now)).sort((a, b) => dueAt(a) - dueAt(b)).slice(0, batch)
}




export async function quizLearned({ dir = HOME_DIR, lessonsFile = lessonsFileOf(dir), quizFile = QUIZ_FILE, makeScene, answer, now = () => Date.now(), force = false, batch = LEARN.batch } = {}) {
  const due = learnedDue(learnedItems({ dir, lessonsFile }), readQuiz(quizFile), { now: now(), force, batch })
  const out = []
  for (const it of due) {
    try {
      const scene = await makeScene(it) 
      const msg = String(scene?.msg ?? scene ?? '').trim()
      if (!msg) continue
      const reply = String(await answer(msg) ?? '').trim()
      const row = { at: new Date(now()).toISOString(), id: it.id, kind: it.kind, phrase: it.text, msg, reply, used: 'wait', ...(scene?.src ? { src: scene.src } : {}) }
      fs.mkdirSync(path.dirname(quizFile), { recursive: true, mode: 0o700 })
      fs.appendFileSync(quizFile, `${JSON.stringify(row)}\n`, { mode: 0o600 })
      out.push(row)
    } catch { /* 公開版省略內部註記 */ }
  }
  return out
}



export function judgeQuiz(at, id, used, { quizFile = QUIZ_FILE, now = Date.now() } = {}) {
  if (!['yes', 'no', 'na'].includes(used)) return false
  const rows = readQuiz(quizFile)
  const row = rows.find((q) => q.kind && q.at === at && String(q.id) === String(id))
  if (!row) return false
  Object.assign(row, { used, by: 'owner', judgedAt: new Date(now).toISOString() })
  fs.writeFileSync(quizFile, `${rows.map((q) => JSON.stringify(q)).join('\n')}\n`, { mode: 0o600 })
  return true
}


export function missesText({ place = room(), quizFile = QUIZ_FILE, lessonsFile = LESSONS_FILE, now = Date.now() } = {}) {
  const last = new Map()
  for (const q of readQuiz(quizFile)) if (q.kind && q.by === 'owner') last.set(q.id, q)
  const misses = [...last.values()].filter((q) => q.used === 'no' && now - Date.parse(q.at) < LEARN.missMs).slice(-LEARN.inExit)
  const lessons = activeLessons(lessonsFile).filter(x => visible(x, place))
  const byId = new Map(lessons.map((x) => [x.id, x]))
  const told = lessons.slice(-LEARN.lessonsInExit).filter((x) => !misses.some((m) => m.id === x.id))
  
  const words = x => lessonLine(x, { place })
  const shown = misses.filter((m) => m.kind !== 'lesson' || byId.has(m.id)) 
  return [
    shown.length ? `### 最近抽考你沒做到的（程式拿你學過的東西出題、你照平常回的，星夢看了判沒做到）\n${shown.map((m) => `- ${m.kind === 'lesson' ? words(byId.get(m.id)) : m.phrase}`).join('\n')}` : '',
    told.length ? `### 星夢糾正過你的（他的原話，程式記下來的）\n${told.map((x) => `- ${words(x)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
}


export function quizFacts(since = 0, { quizFile = QUIZ_FILE } = {}) {
  const rows = readQuiz(quizFile).filter((q) => Date.parse(q.at) > since).slice(-8)
  if (!rows.length) return ''
  const cut = (s, n) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)
  return [`你上次醒來之後，程式拿你學過的東西考了你 ${rows.length} 題（題目是程式出的一句話，你照平常的樣子回的；沒有傳給任何人）：`,
    ...rows.map((q) => `- ${q.kind ? KINDS[q.kind] : '貼吧知乎學的說法'}「${cut(q.phrase, 60)}」→ ${USED[q.used] ?? q.used}。題目「${cut(q.msg, 40)}」你回「${cut(q.reply, 80)}」`)].join('\n')
}
