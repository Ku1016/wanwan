





import fs from 'node:fs'
import path from 'node:path'
import { HOME_DIR } from './paths.js'
import { toTw, twReady } from './tw.js'
import { forLearning } from './ai-names.js'


export const LEARN = { who: '小雨', dir: path.join(HOME_DIR,'live','example'), keep: 5000, show: 400, ctx: 2, chars: 160, step: 100, dmPlace: 'DC・範例群組 #示範', me: ['星夢','小禾'] }


export const SIMILAR = { n: 3, lines: 8, rare: 6, hits: 2, skipMs: 30 * 60_000, remember: 60, clip: 50 } 

export const COMPARE = { withinMs: 10 * 60_000, max: 3, chars: 60 }
export const STATS = { minMine: 10, minTheirs: 30 }

const stamp = (t) => new Date(t).toLocaleString('sv-SE').slice(5, 16) 

function bigrams(s) {
  const t = [...toTw(tidy(s)).replace(/[\s\p{P}\p{S}]/gu, '')]
  const out = new Set()
  for (let i = 0; i < t.length - 1; i += 1) out.add(t[i] + t[i + 1])
  return out
}



export const asThen = (s) => String(s ?? '').replace(/@你/g, `@${LEARN.me[1]}`).replace(/（回覆\s*你(?=那則|）)/g, `（回覆 ${LEARN.me[1]}`)
const rowOf = (p, who = LEARN.who, clip = LEARN.chars) => `- （${p.place}）${p.before.length ? `${p.before.map((b) => { const t = asThen(b.text); return `${b.name}：${t.length > clip ? `${t.slice(0, clip)}…` : t}` }).join(' ／ ')} → ` : ''}${who}：${asThen(p.reply)}`

const toWho = (p, who = LEARN.who) => p.before.filter((b) => b.text.includes(who) && !String(b.name).startsWith(who)).at(-1)

const noNames = (s, who = LEARN.who) => String(s ?? '').replace(/（回覆[^）]*）/g, '').replace(/@[^\s]+/g, '').replace(new RegExp(`${[...LEARN.me, who].join('|')}|你`, 'g'), '')

const shortReply = (s) => String(s).replace(/（回覆 (.+?)那則(「[^」]*」)?[^）]*）\s*/g, '（回覆 $1）')

export const similarText = (pairs, toward = false, who = LEARN.who, head = '') => (pairs.length ? `（${head || `收集的${who}接話裡挑的 ${pairs.length} 組${toward ? `（前文是有人叫${who}或回覆${who}的，跟這批一樣有人在叫你）` : ''}，前文跟這批撞到一樣字詞的排前面，沒有就挑最近的；原話照抄，不是規矩`}：
${pairs.map((p) => rowOf({ ...p, before: (toward && toWho(p, who) ? [toWho(p, who)] : p.before).map((b) => ({ ...b, text: shortReply(b.text) })), reply: shortReply(p.reply) }, who, SIMILAR.clip)).join('\n')}）` : '')


export const learnFiles = (who = LEARN.who, dir = LEARN.dir) => ({ store: path.join(dir, `${who}.jsonl`), md: path.join(dir, `${who}怎麼接話.md`) })





export const PHRASES = { min: 4, max: 5, pick: 4 }
let phraseCache = { key: '', list: [] }
export function catchPhrases(who = LEARN.who, dir = LEARN.dir) {
  const { store } = learnFiles(who, dir)
  let key = ''
  try { const st = fs.statSync(store); key = `${store}|${st.size}|${st.mtimeMs}` } catch { return [] }
  if (phraseCache.key === key) return phraseCache.list
  const count = new Map(), names = new Set([who, ...LEARN.me])
  for (const line of fs.readFileSync(store, 'utf8').split('\n')) {
    let reply = ''
    try { reply = JSON.parse(line).reply } catch { continue }
    
    const segs = String(reply ?? '').replace(/（回覆[\s\S]*?」）/g, ' ').replace(/（[^）]*）|\[[^\]]*\]|@\S+/g, ' ').split(/[\s\p{P}\p{S}]+/u)
    for (const seg of new Set(segs)) if (seg.length >= 2 && seg.length <= PHRASES.max && !/[a-zA-Z0-9]/.test(seg) && !names.has(seg) && !/晚安|早安|早上好|午安/.test(seg)) count.set(seg, (count.get(seg) ?? 0) + 1)
  }
  phraseCache = { key, list: [...count].filter(([, n]) => n >= PHRASES.min).sort((a, b) => b[1] - a[1]).map(([seg]) => seg) }
  return phraseCache.list
}

export function somePhrases(n = PHRASES.pick, { list = catchPhrases(), rand = Math.random, allow } = {}) {
  const pool = allow ? list.filter(allow) : [...list], out = []
  while (out.length < n && pool.length) out.push(...pool.splice(Math.floor(rand() * pool.length), 1))
  return out
}


export const tidy = (s) => String(s ?? '').replace(/（傳了[^）]*）|（表情包：[^）]*）|（剛才[^）]*）|（梗百科[^）]*）/g, '').replace(/\s+/g, ' ').trim().slice(0, LEARN.chars)

const empty = (s) => !tidy(s).replace(/\[(圖片|表情包[^\]]*|表情[^\]]*|語音|影片|檔案[^\]]*|聊天記錄)\]/g, '').trim()


export function batchLines(text) {
  const out = []
  let open = false 
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\[\d+\] (.+?)（([^）]*)）(?:（叫你）)?：(.*)$/.exec(line)
    if (m) { out.push({ name: m[1] === '你' ? '汀晚' : m[1], place: m[2], text: m[3] }); open = true; continue }
    if (!line.trim() || /^[（(【]/.test(line)) { open = false; continue }
    if (open) out.at(-1).text += `\n${line}`
  }
  return out
}


export function pairsOf(lines, who = LEARN.who, ctx = LEARN.ctx) {
  const out = []
  lines.forEach((l, i) => {
    if (!String(l.name).startsWith(who) || empty(l.text)) return
    const before = lines.slice(0, i).filter((x) => x.place === l.place).slice(-ctx).map((x) => ({ name: x.name, text: tidy(x.text) })).filter((x) => x.text)
    out.push({ place: l.place, before, reply: tidy(l.text) })
  })
  return out
}


export function createCollector({ who = LEARN.who, dir = LEARN.dir, now = Date.now } = {}) {
  const files = learnFiles(who, dir)
  let items = []
  try { items = fs.readFileSync(files.store, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { /* 公開版省略內部註記 */ }
  
  
  const humans = (p) => ({ ...p, before: (p.before ?? []).filter((b) => forLearning(b.name, { keep: who })) })
  const key = (p) => `${p.place}|${p.reply}`
  const seen = new Set(items.map(key))
  let index = null 
  const shown = [] 
  const gramsOf = (p) => bigrams(humans(p).before.map((b) => b.text).join(' ') || p.reply)
  const count = (gs, d) => { for (const g of gs) for (const b of g) index.df.set(b, (index.df.get(b) ?? 0) + d) }
  const squash = (s) => String(s ?? '').replace(/\s+/g, '')
  const write = () => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(files.store, items.map((p) => JSON.stringify(p)).join('\n') + '\n')
    const shown = items.slice(-LEARN.show).reverse()
    const row = (p) => `- （${p.place}）${p.before.length ? `${p.before.map((b) => `${b.name}：${asThen(b.text)}`).join(' ／ ')} → ` : ''}**${who}：${asThen(p.reply)}**`
    fs.writeFileSync(files.md, `# ${who}在群裡怎麼接話\n\n程式從群組紀錄收集的原話（前面別人說了什麼 → ${who}回了什麼），照抄、不是規矩，新的在前。全部 ${items.length} 組，這裡列最近 ${shown.length} 組。想學的說法可以用 study 記（這裡的原話也算出處）。\n\n${shown.map((p) => row(humans(p))).join('\n')}\n`)
  }
  return {
    files,
    count: () => items.length,
    
    add(pairs, at = now()) {
      const fresh = pairs.filter((p) => p.reply && !seen.has(key(p)))
      if (!fresh.length) return 0
      for (const p of fresh) { seen.add(key(p)); items.push({ at, ...p }); if (index) { const g = gramsOf(p); index.grams.push(g); count([g], 1) } }
      if (items.length > LEARN.keep) { const drop = items.length - LEARN.keep; items = items.slice(drop); if (index) count(index.grams.splice(0, drop), -1) }
      write()
      return fresh.length
    },
    
    has(quote) { const q = squash(quote); return Boolean(q) && items.some((p) => squash(p.reply).includes(q)) },
    
    recent(n = 30) { return items.slice(-n).map((p) => rowOf(humans(p), who)).join('\n') },
    
    
    sample(n = 8, rand = Math.random, allow) {
      
      const pool = items.map(humans).filter((p) => { const b = p.before?.at(-1); return b && p.reply && (!allow || allow(p.reply)) && !String(b.name).startsWith(who) })
      const out = []
      while (out.length < n && pool.length) out.push(...pool.splice(Math.floor(rand() * pool.length), 1))
      return out
    },
    
    
    
    
    async similar(texts, { n = SIMILAR.n, at = now(), toward = false, place = '', must = false, allow } = {}) {
      await twReady
      if (!index) { index = { grams: items.map(gramsOf), df: new Map() }; count(index.grams, 1) }
      const q = new Set((texts ?? []).slice(-SIMILAR.lines).flatMap((t) => [...bigrams(t)]))
      
      
      const qTo = toward ? new Set((texts ?? []).flatMap((t) => [...bigrams(noNames(t, who))])) : null
      const top = items.map((raw, i) => {
        const p = humans(raw) 
        if (at - (p.at ?? 0) < SIMILAR.skipMs || shown.includes(key(p)) || (allow && !allow(p.reply))) return null
        let hits = 0
        if (toward) {
          const to = toWho(p, who)
          if (!to) return null
          for (const b of bigrams(noNames(to.text, who))) if (qTo.has(b) && (index.df.get(b) ?? 0) <= SIMILAR.rare) hits += 1
          return { p, i, s: hits, here: p.place === place ? 1 : 0 }
        }
        for (const b of index.grams[i]) if (q.has(b) && index.df.get(b) <= SIMILAR.rare) hits += 1
        return { p, i, s: hits >= SIMILAR.hits ? hits : 0, here: p.place === place ? 1 : 0 }
      }).filter((x) => x && (!must || x.s > 0)).sort((a, b) => b.s - a.s || b.here - a.here || b.i - a.i).slice(0, n).map((x) => x.p)
      for (const p of top) { shown.push(key(p)); if (shown.length > SIMILAR.remember) shown.shift() }
      return top
    },
  }
}

const placeOf = (r) => String(r?.place || r?.room || '')

const bare = (r) => String(r?.text ?? '').replace(/（[^）]*）/g, '').replace(/@\S+/g, '').replace(/\s+/g, ' ').trim()


export function compareFact(rows, place, from, to, who = LEARN.who) {
  const inside = (rows ?? []).filter((r) => placeOf(r) === place && Date.parse(r.at) > from && Date.parse(r.at) < to)
  const said = (f) => inside.filter(f).map(bare).filter((t) => t && !empty(t)).slice(-COMPARE.max).map((t) => `「${t.slice(0, COMPARE.chars)}」`).join('')
  const mine = said((r) => r.mine), theirs = said((r) => !r.mine && String(r.speaker ?? '').startsWith(who))
  return mine && theirs ? `（上一批到這批之間（${stamp(from).slice(6)}～${stamp(to).slice(6)}），這個群裡你說了${mine}；${who}說了${theirs}。照實擺給你對照。）` : ''
}


const STYLE = [
  ['句尾有語氣詞（吧、呗、啊、呢、嘛、啦、哦、呀）', (s) => /[吧呗唄啊呢嘛啦哦喔呀]\s*[。！？?!~～…]*$/.test(s)],
  ['有問句', (s) => /[?？]|咋|啥|嗎|吗|幹嘛|干嘛/.test(s)],
  ['4 個字以內', (s) => [...s].length <= 4],
  ['句子裡有「我」', (s) => s.includes('我')],
]

export function statsFact(rows, place, who = LEARN.who) {
  const here = (rows ?? []).filter((r) => placeOf(r) === place)
  const mine = here.filter((r) => r.mine).map(bare).filter(Boolean), theirs = here.filter((r) => !r.mine && String(r.speaker ?? '').startsWith(who)).map(bare).filter(Boolean)
  if (mine.length < STATS.minMine || theirs.length < STATS.minTheirs) return ''
  const med = (a) => a.map((s) => [...s].length).sort((x, y) => x - y)[a.length >> 1]
  const pct = (a, f) => `${Math.round((100 * a.filter(f).length) / a.length)}%`
  return `（這個群從 ${stamp(Date.parse(here[0].at))} 到現在（群組紀錄裡還有的），你說了 ${mine.length} 則、${who} ${theirs.length} 則：一則字數的中位數 你 ${med(mine)}／${who} ${med(theirs)}；${STYLE.map(([k, f]) => `${k} 你 ${pct(mine, f)}／${who} ${pct(theirs, f)}`).join('；')}。只是數字，不是規矩。）`
}
