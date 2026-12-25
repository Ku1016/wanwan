






import path from 'node:path'
import { readJson, writeJson } from './home.js'
import { BRIDGE_DIR } from './paths.js'
import { toTw } from './tw.js'



export const LEXICON = { file: path.join(BRIDGE_DIR, 'lexicon.json'), termMin: 2, term: 20, means: 5, meansChars: 30, note: 60, show: 3, repeatMs: 30 * 60_000, max: 2000 }

const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const norm = (s) => toTw(one(s)).toLowerCase() 

const pieces = (s) => [...new Set(String(s ?? '').split(/[,，、;；|｜]+/).map(one).filter(Boolean))]





export function readLexicon(file = LEXICON.file) {
  const d = readJson(file, {}), best = new Map(), keyOf = (e) => `${e.scope ?? ''}\n${norm(e.term)}`
  const all = (Array.isArray(d.items) ? d.items : []).filter((e) => e && one(e.term) && Array.isArray(e.means) && e.means.length)
    .flatMap((e) => {
      
      const terms = byOwner(e) && /[,、;；|｜]/u.test(e.term) ? pieces(e.term).filter((x) => [...x].length >= LEXICON.termMin) : []
      return terms.length ? terms.map((term) => ({ ...e, term })) : [e]
    })
  for (const e of all) {
    const old = best.get(keyOf(e))
    if (!old || (byOwner(old) && (!byOwner(e) || (e.updated ?? 0) > (old.updated ?? 0)))) best.set(keyOf(e), e)
  }
  return all.filter((e) => !byOwner(e) || best.get(keyOf(e)) === e)
}

export const byOwner = (e) => e?.by === 'owner'


export function effectiveLexicon(entries, place = '') {
  const rank = (e) => (place && e.scope === place ? 3 : !e.scope ? 2 : 1), best = new Map()
  for (const e of entries) {
    const k = norm(e.term), old = best.get(k)
    if (!old || rank(e) > rank(old) || (rank(e) === rank(old) && (e.updated ?? 0) > (old.updated ?? 0))) best.set(k, e)
  }
  return [...best.values()]
}


const mentions = (t, k) => (/^[a-z0-9]+$/.test(k) ? new RegExp(`(?<![a-z0-9])${k}(?![a-z0-9])`).test(t) : t.includes(k))
export function lexiconHits(text, entries) {
  const t = norm(text)
  return entries.filter((e) => mentions(t, norm(e.term))).sort((a, b) => b.term.length - a.term.length)
    .filter((e, i, all) => !all.slice(0, i).some((x) => norm(x.term) !== norm(e.term) && norm(x.term).includes(norm(e.term)) && lexiconLine({ ...x, term: '' }) === lexiconLine({ ...e, term: '' })))
}

export const lexiconLine = (e) => `「${e.term}」＝${e.means.join('、')}${e.note ? `（${e.note}）` : ''}`





export function createLexiconHint({ file = LEXICON.file, now = () => Date.now() } = {}) {
  const shown = new Map() 
  function hint({ place = '', lines = [] } = {}) {
    const said = lines.map((l) => String(l ?? '').replace(/（[^（）]*）/g, ' ')).join('\n')
    if (!one(said)) return ''
    const all = readLexicon(file), t = now()
    const meanings = new Set()
    const hits = lexiconHits(said, effectiveLexicon(all, place)).filter((e) => !(t - (shown.get(`${place}｜${norm(e.term)}`) ?? -Infinity) < hint.repeatMs))
      .filter(e => {
        if (!byOwner(e)) return true
        const key = lexiconLine({ ...e, term: '' })
        if (meanings.has(key)) return false
        meanings.add(key)
        return true
      }).slice(0, LEXICON.show)
    if (!hits.length) return ''
    for (const e of hits) { shown.set(`${place}｜${norm(e.term)}`, t); e.hits = (e.hits ?? 0) + 1; e.used = t }
    try { writeJson(file, { items: all }) } catch { /* 公開版省略內部註記 */ }
    
    const mine = hits.filter((e) => !byOwner(e)), his = hits.filter(byOwner)
    return `${mine.length ? `（這批話裡有你在詞表（lexicon）記過的詞：${mine.map(lexiconLine).join('；')}。）` : ''}${his.length ? `（這批話裡有星夢在工作台加進你詞表（lexicon）的詞：${his.map(lexiconLine).join('；')}。）` : ''}`
  }
  hint.repeatMs = LEXICON.repeatMs
  return hint
}



export function lexiconTool({ file = LEXICON.file, now = () => Date.now(), place = () => '' } = {}) {
  return {
    name: 'lexicon',
    description: `詞表：把你聽到的暱稱、外號、黑話、新梗記成「詞＝對應的人或意思｜一句說明」。記了以後，有人說到這個詞，程式會在那批話後面附上你記的那一條。群裡冒出沒看過的說法、縮寫、外號：看是誰說的、對誰說、大家怎麼接，對上了就是它的意思；拿不準就問一句。有人教你、糾正你的意思，也可以記在這裡。action=add 記一條：term（那個詞，${LEXICON.termMin}～${LEXICON.term} 個字）、means（對應的人名或意思，最多 ${LEXICON.means} 個，用逗號隔開）、note（一句說明，可以不寫）、here（true＝只在現在這個群算數；不寫就是到處都算）。同一個詞在同一個圈子再記一次，就是改成新的意思。action=remove 拿掉一條（term，記的時候有寫 here 的這裡也要寫）。action=list 看你記過的。記不記、記成什麼，你自己決定。`,
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'remove', 'list'] }, term: { type: 'string' }, means: { type: 'string' }, note: { type: 'string' }, here: { type: 'boolean' } }, required: ['action'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒記成：${out.note}]` }] },
    async execute(args = {}, exec) {
      try {
        const items = readLexicon(file), where = one(place(exec))
        if (args.action === 'list') {
          const mine = effectiveLexicon(items, where), his = items.filter(byOwner).length 
          return { ok: true, note: mine.length ? `你記過 ${items.length - his} 條${his ? `、星夢在工作台加的 ${his} 條` : ''}${where ? `，在這裡算數的 ${mine.length} 條` : ''}：\n${mine.map((e) => `- ${lexiconLine(e)}${e.scope ? `［只在${e.scope}］` : ''}${byOwner(e) ? '［星夢在工作台加的］' : ''}`).join('\n')}` : '詞表還是空的。' }
        }
        if (args.action !== 'add' && args.action !== 'remove') return { ok: false, note: 'action 是 add、remove 或 list。' }
        const term = one(args.term), n = [...term].length
        if (!term) return { ok: false, note: '還缺 term：要記（或拿掉）的是哪個詞。' }
        if (args.here === true && !where) return { ok: false, note: '現在不在群裡，沒有「這個群」可以指；here 不用寫，記了就是到處都算。' }
        const scope = args.here === true ? where : '', at = items.findIndex((e) => norm(e.term) === norm(term) && (e.scope ?? '') === scope)
        if (args.action === 'remove') {
          if (at < 0) return { ok: false, note: `詞表裡${scope ? `（只在${scope}的那幾條）` : '（到處都算的那幾條）'}沒有「${term}」。用 action=list 看你記過的；只在某個群算數的那條要在那個群裡帶 here=true 才拿得掉。` }
          writeJson(file, { items: items.filter((_e, i) => i !== at) })
          return { ok: true, note: `拿掉了「${term}」。` }
        }
        if (n < LEXICON.termMin || n > LEXICON.term) return { ok: false, note: `term 要 ${LEXICON.termMin}～${LEXICON.term} 個字，「${term.slice(0, 30)}」是 ${n} 個字。` }
        const means = pieces(args.means)
        if (!means.length) return { ok: false, note: '還缺 means：這個詞對應誰、或是什麼意思（好幾個用逗號隔開）。' }
        if (means.length > LEXICON.means) return { ok: false, note: `means 最多 ${LEXICON.means} 個，你寫了 ${means.length} 個；多的寫進 note。` }
        const long = means.find((m) => [...m].length > LEXICON.meansChars)
        if (long) return { ok: false, note: `means 每個 ${LEXICON.meansChars} 個字以內，「${long.slice(0, 20)}…」太長；解釋寫進 note。` }
        const note = one(args.note)
        if ([...note].length > LEXICON.note) return { ok: false, note: `note ${LEXICON.note} 個字以內，現在是 ${[...note].length} 個字。` }
        if (at < 0 && items.length >= LEXICON.max) return { ok: false, note: `詞表滿了（${LEXICON.max} 條），先用 action=remove 拿掉幾條。` }
        const t = now(), old = at >= 0 ? items[at] : null, e = { term, means, note, scope, at: old?.at ?? t, updated: t, hits: old?.hits ?? 0 }
        writeJson(file, { items: old ? items.map((x, i) => (i === at ? e : x)) : [...items, e] })
        return { ok: true, note: `${old ? `改好了（原本是${byOwner(old) ? '星夢在工作台加的' : ''} ${lexiconLine(old)}）` : '記下了'}：${lexiconLine(e)}${scope ? `，只在${scope}算數` : '，到處都算'}。` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}





export function ownerAddLexicon({ term, means, note } = {}, { file = LEXICON.file, now = Date.now() } = {}) {
  if (![term, means, note ?? ''].every((x) => typeof x === 'string')) return { ok: false, note: '詞、對應、說明都要是文字。' } 
  
  if ([...term.trim()].length > LEXICON.term) return { ok: false, note: `詞那一格最多 ${LEXICON.term} 個字（好幾個詞連逗號一起算），這次是 ${[...term.trim()].length} 個字。` }
  const words = pieces(term), terms = words.length ? words : ['']
  const fits = (t) => [...t].length >= LEXICON.termMin && [...t].length <= LEXICON.term
  const misfit = (t) => `詞要 ${LEXICON.termMin}～${LEXICON.term} 個字${t ? `，「${t.slice(0, 30)}」是 ${[...t].length} 個字` : ''}。`
  if (!terms.some(fits)) return { ok: false, note: terms.map(misfit).join('\n') }
  const list = pieces(means)
  if (!list.length) return { ok: false, note: '還沒寫這個詞對應誰、或是什麼意思。' }
  if (list.length > LEXICON.means) return { ok: false, note: `對應的人或意思最多 ${LEXICON.means} 個（用逗號隔開），現在是 ${list.length} 個；多的寫進說明。` }
  const long = list.find((m) => [...m].length > LEXICON.meansChars)
  if (long) return { ok: false, note: `對應的人或意思每個 ${LEXICON.meansChars} 個字以內，「${long.slice(0, 20)}…」太長；解釋寫進說明。` }
  const say = one(note)
  if ([...say].length > LEXICON.note) return { ok: false, note: `說明 ${LEXICON.note} 個字以內，現在是 ${[...say].length} 個字。` }
  const items = readLexicon(file)
  let ok = false
  const notes = terms.map((t) => {
    if (!fits(t)) return misfit(t)
    const at = items.findIndex((e) => norm(e.term) === norm(t) && !(e.scope ?? '')), old = at >= 0 ? items[at] : null
    if (old && !byOwner(old)) return `她自己已經記了 ${lexiconLine(old)}。她記的這裡不改，要改請她自己改。`
    if (!old && items.length >= LEXICON.max) return `詞表滿了（${LEXICON.max} 條），先刪掉幾條你加的。`
    const e = { term: t, means: list, note: say, scope: '', at: old?.at ?? now, updated: now, hits: old?.hits ?? 0, ...(old?.used ? { used: old.used } : {}), by: 'owner' }
    items[old ? at : items.length] = e
    ok = true
    return `${old ? `改好了（原本是 ${lexiconLine(old)}）` : '加了'}：${lexiconLine(e)}。有人說到這個詞時她就看得到，不用重開。`
  })
  if (ok) writeJson(file, { items })
  return { ok, note: notes.join('\n') }
}


export function ownerDropLexicon(term, file = LEXICON.file) {
  const items = readLexicon(file), at = items.findIndex((e) => byOwner(e) && norm(e.term) === norm(term))
  if (at < 0) return false
  writeJson(file, { items: items.filter((_e, i) => i !== at) })
  return true
}
