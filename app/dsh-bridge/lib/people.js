



import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cleanName, looksOwner } from './paths.js'
import { readJson, writeJson } from './home.js'
import { BRIDGE_DIR, HOME_DIR } from './paths.js'
import { addToProfile, PROFILE, profileBody, profileNames, profileSnippet, readProfile, slugPerson } from './profiles.js'
import { cnChar, toTw } from './tw.js'




export const PEOPLE = { facts: path.join(BRIDGE_DIR, 'people.json'), profiles: path.join(HOME_DIR, '人物'), saveMs: 30_000, viewChars: 200, factChars: 600 /* 公開版省略內部註記 */, quoteChars: 30, max: 4, againMs: 30 * 60_000, akaDays: 30, akaMax: 2 }

const stamp = (t) => new Date(t).toLocaleString('sv-SE').slice(5, 16) 

const skip = (name) => !name || name === '星夢' || name === '你' || /^[（(]/.test(name)

const ownerLabel = (name) => looksOwner(name.replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu, '').replace(/[（(]不是本人[）)]$/u, ''))

const peerName = (name) => !ownerLabel(cleanName(name)) && !ownerLabel(slugPerson(name))


const folded = new Map()
function fold(ch) {
  let k = folded.get(ch)
  if (k === undefined) {
    let ready = true
    k = [...ch.normalize('NFKD').replace(/[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')].map((c) => { const cn = cnChar(c); if (cn == null) ready = false; return cn ?? c }).join('').toLowerCase()
    if (ready) folded.set(ch, k)
  }
  return k
}

export function keyed(text) {
  const src = String(text ?? ''), at = []
  let s = ''
  for (let i = 0; i < src.length;) {
    const ch = String.fromCodePoint(src.codePointAt(i))
    const k = /\s/u.test(ch) && !/\p{Cf}/u.test(ch) ? (s.endsWith(' ') ? '' : ' ') : fold(ch) 
    for (let j = 0; j < k.length; j += 1) at.push(i)
    s += k
    i += ch.length
  }
  at.push(src.length)
  return { s, at }
}
export const nameKey = (s) => keyed(s).s.trim()

export const SELF_WHO = /^(?:你|我|自己|你自己|我自己)$/

export function isSelfAlias(w) {
  if (!/汀晚|晚晚/u.test(w)) return false
  const plain = w.replace(/^(汀晚|晚晚)[（(][^）)]*[）)]$/u, '$1').replace(/[\p{P}\p{S}\s\ufe0f]/gu, '')
  return /^(?:汀晚|晚晚|自己|你|我)+(?:本人)?$/u.test(plain)
}

const NAME_SEG = new Intl.Segmenter('zh', { granularity: 'word' })
const NAME_CHAR = new Intl.Segmenter('zh', { granularity: 'grapheme' })

function canMention(raw) {
  const text = raw.replace(/[\s\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
  return /\p{L}/u.test(text) && NAME_CHAR.segment(text).containing(0).segment.length < text.length
}

const NAME_DECORATION = /[\p{S}\p{Extended_Pictographic}\s]/u
const NAME_HEAD = new RegExp('^(?:【[^】]*】|' + NAME_DECORATION.source + ')*([\\p{L}\\p{M}\\p{N}]+)', 'u')

export const uidOf = (v) => (/^(qq|dc|qqbot):[\w-]{1,64}$/.test(String(v ?? '')) ? String(v) : '')







export function createPeople({ facts = PEOPLE.facts, profiles = process.env.NODE_TEST_CONTEXT ? path.join(os.tmpdir(), 'tingwan-test-people') : PEOPLE.profiles, ids = String(facts).replace(/\.json$/i, '-ids.json'), now = Date.now, seed = () => [], impression = () => '' } = {}) {
  const fresh = !fs.existsSync(facts)
  const data = readJson(facts, {}) ?? {}
  const accounts = readJson(ids, {}) ?? {} 
  const owner = new Map() 
  const shared = new Set() 
  for (const [u, m] of Object.entries(accounts)) for (const [n, at] of Object.entries(m)) {
    if (owner.has(n) && owner.get(n) !== u) shared.add(n)
    if (peerName(n) && (!owner.has(n) || accounts[owner.get(n)][n] < at)) owner.set(n, u)
  }
  let timer = null
  const save = () => { if (timer) return; timer = setTimeout(() => { timer = null; try { writeJson(facts, data); writeJson(ids, accounts) } catch { /* 公開版省略內部註記 */ } }, PEOPLE.saveMs); timer.unref?.() }
  
  const namesOf = (name, uid = '') => {
    const m = accounts[uidOf(uid) || owner.get(name)]
    return m ? Object.keys(m).filter(peerName).sort((a, b) => m[b] - m[a]) : [name].filter(peerName)
  }
  
  const cardNames = (name, uid) => [...new Set([name, ...namesOf(name, uid)])].filter(n => peerName(n) && !shared.has(n))
  
  const fileName = (name, uid = '') => cardNames(name, uid).find((n) => readProfile(profiles, n)) ?? ''
  
  const onePer = (list) => [...new Set(list.map((n) => namesOf(n)[0]))]
  
  const everyone = () => [...new Set([...Object.keys(data), ...profileNames(profiles), ...owner.keys()])].filter(peerName)
  const api = {
    
    hear({ name, uid = '', place = '', called = false, text = '', at = now() }) {
      if (skip(name)) return
      const t = at
      const p = (data[name] ??= { first: t, n: 0, places: {}, called: 0 })
      p.last = t; p.n += 1
      if (place) p.places[place] = (p.places[place] ?? 0) + 1
      if (called) { p.called += 1; p.lastCall = { at: t, text: String(text).replace(/（[^）]*）/g, '').replace(/\s+/g, ' ').trim().slice(0, PEOPLE.quoteChars) } }
      const u = uidOf(uid)
      if (u) {
        (accounts[u] ??= {})[name] = Math.max(accounts[u][name] ?? 0, t)
        if (owner.has(name) && owner.get(name) !== u) shared.add(name)
        if (peerName(name)) owner.set(name, u)
      }
      save()
    },
    
    aka(name, uid = '') {
      if (skip(name)) return ''
      const m = accounts[uidOf(uid) || owner.get(name)] ?? {}
      const since = now() - PEOPLE.akaDays * 86400_000
      
      const other = [...new Set(namesOf(name, uid).filter((n) => m[n] >= since).map(cleanName))].filter((n) => n && n !== cleanName(name)).slice(0, PEOPLE.akaMax)
      return other.length ? `（也叫過 ${other.join('、')}）` : ''
    },
    
    view: (name, uid = '', room) => { const n = fileName(name, uid); return impression(uid,room) || (n ? profileSnippet(readProfile(profiles, n), PEOPLE.viewChars) : '') },
    
    profile: (name, uid = '') => { const n = fileName(name, uid); return n ? profileBody(readProfile(profiles, n)) : '' },
    
    note: (name, section, text) => peerName(name)
      ? addToProfile(profiles, name, { section, text, now: now() })
      : { ok: false, note: '這個名字或檔名和主人或共用標記相同，無法分辨群友，沒有寫入。' },
    
    setView(name, view) { if (view) api.note(name, '我的看法', view) },
    
    card(name, uid = '', room) {
      const ps = cardNames(name, uid).map((n) => data[n]).filter(Boolean), v = api.view(name, uid, room)
      if (!ps.length && !v) return ''
      const bits = []
      if (ps.length) {
        const p = { first: Math.min(...ps.map((x) => x.first)), n: ps.reduce((s, x) => s + x.n, 0), called: ps.reduce((s, x) => s + (x.called ?? 0), 0), places: {}, lastCall: ps.map((x) => x.lastCall).filter(Boolean).sort((a, b) => b.at - a.at)[0] }
        for (const x of ps) for (const [k, c] of Object.entries(x.places ?? {})) p.places[k] = (p.places[k] ?? 0) + c
        const places = Object.entries(p.places).sort((a, b) => b[1] - a[1]).map(([k]) => k.replace(/^(QQ|DC)・/, '')).slice(0, 2).join('、')
        bits.push(p.n <= 1 ? `第一次看到他說話${places ? `（${places}）` : ''}` : `${stamp(p.first)} 起${places ? `在${places}` : ''}，你看過他 ${p.n} 則`)
        if (p.called && p.lastCall) bits.push(`叫過你 ${p.called} 次，上次 ${stamp(p.lastCall.at).slice(6)}「${p.lastCall.text}」`)
      }
      if (v) bits.push(`你寫的：${v}`)
      return `- ${name}${api.aka(name, uid)}：${bits.join('；')}`
    },
    
    
    
    find(q) {
      if (!peerName(q)) return []
      const all = everyone()
      const k = toTw(String(q ?? ''))
      const exact = all.filter((n) => n === q || toTw(n) === k)
      return onePer(exact.length ? exact : all.filter((n) => k && toTw(n).includes(k)))
    },
    
    named(q) {
      const k = nameKey(q)
      
      return !!k && (Object.keys(accounts).some(u => nameKey(namesOf('', u)[0]) === k) ||
        everyone().some(n => !owner.has(n) && nameKey(n) === k))
    },
    
    
    
    only(q) {
      
      const want = nameKey(q), users = new Map(), shown = everyone().map(n => [n, nameKey(n)])
      for (const [, k] of shown) if (k) users.set(k, new Set())
      for (const [u, m] of Object.entries(accounts)) for (const n of Object.keys(m)) users.get(nameKey(n))?.add(u)
      
      const edge = '(?:(?<!\\w)|(?!\\w))', part = new RegExp(edge + want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + edge)
      
      const baseName = (k) => {
        
        const head = NAME_HEAD.exec(k)
        if (!head || head[1] === k) return ''
        
        let depth = 0
        for (const ch of k.slice(head[0].length)) {
          if (ch === '(') { depth++; continue }
          if (depth) {
            if (ch === ')') depth--
            continue
          }
          if (ch === '/' || ch === '_') break
          if (!NAME_DECORATION.test(ch)) return ''
        }
        return depth ? '' : head[1]
      }
      const all = [...users.keys()], bases = new Map(all.map(k => [k, baseName(k)]))
      const direct = all.filter(k => want && (k === want || bases.get(k) === want))
      const hit = direct.length ? direct : all.filter((k) => want && part.test(k))
      const who = new Set(hit.flatMap((k) => (users.get(k).size ? [...users.get(k)] : [`名字 ${k}`])))
      if (who.size !== 1) return null
      const uid = uidOf([...who][0]), own = uid ? all.filter((k) => users.get(k).size === 1 && users.get(k).has(uid)) : hit
      const name = uid ? namesOf('', uid)[0] : shown.find(([, k]) => k === hit[0])?.[0]
      const current = nameKey(name)
      const selected = new Set(own.filter(k => k === want || bases.get(k) === want || k === current))
      const others = new Set(all.filter(k => !own.includes(k)).flatMap(k => [k, bases.get(k)]))
      const candidates = new Set()
      for (const [raw, k] of shown) {
        if (!selected.has(k)) continue
        if (canMention(raw)) candidates.add(k)
        
        const base = bases.get(k)
        if (!base || SELF_WHO.test(base) || isSelfAlias(base) || looksOwner(base)) continue
        
        const { s, at } = keyed(raw)
        const end = NAME_HEAD.exec(s)[0].length, start = end - base.length
        if (at[start] !== at[start - 1] && at[end] !== at[end - 1] && canMention(raw.slice(at[start], at[end]))) candidates.add(base)
      }
      const names = [...candidates].filter(k => !others.has(k))
      const longer = [...others].filter(k => names.some(n => k.includes(n)))
      
      
      
      const find = (text, skip = []) => {
        const src = String(text ?? ''), { s, at } = keyed(src)
        const spans = (list) => list.flatMap((n) => {
          const out = []
          for (let i = s.indexOf(n); i >= 0; i = s.indexOf(n, i + 1)) {
            const j = i + n.length
            if (at[i] !== at[i - 1] && at[j] !== at[j - 1]) out.push([at[i], at[j]]) 
          }
          return out
        })
        const hits = spans(names)
        if (!hits.length) return []
        const cuts = new Set([src.length, ...[...NAME_SEG.segment(s)].map((w) => at[w.index])]), taken = spans(longer)
        return hits.filter(([from, to]) => cuts.has(from) && cuts.has(to) && canMention(src.slice(from, to))
          && !taken.some(([a, b]) => a <= from && to <= b && b - a > to - from)
          && !skip.some(([a, b]) => from < b && a < to)).sort((p, q) => p[0] - q[0])
      }
      return { name, uid, names, find, about: (text) => find(text).length > 0,
        is: (speaker, u) => (uid && uidOf(u) ? uidOf(u) === uid : own.includes(nameKey(speaker))) }
    },
    
    known(top = 10) { return onePer([...profileNames(profiles).filter(peerName), ...Object.keys(data).filter(peerName).sort((a, b) => data[b].n - data[a].n).slice(0, top)]) },
    flush() { if (timer) { clearTimeout(timer); timer = null } writeJson(facts, data); writeJson(ids, accounts) },
  }
  if (fresh) {
    for (const r of seed()) if (!r.mine) api.hear({ name: String(r.speaker ?? ''), uid: r.uid, place: r.place || r.room || '', called: r.called === true, text: r.text, at: Date.parse(r.at) || now() })
    api.flush()
  }
  return api
}



export function peopleFact(people, lines, shown = new Map(), t = Date.now()) {
  const names = [], uids = new Map(), rooms = new Map()
  
  const shared = new Set()
  for (const l of lines) {
    const n = String(l.speaker ?? ''), uid = uidOf(l.uid)
    if (uids.has(n) && (uids.get(n) !== uid || rooms.get(n)!==l.room)) shared.add(n)
    rooms.set(n,l.room)
    uids.set(n, uid)
  }
  for (const l of lines) {
    const n = String(l.speaker ?? '')
    if (skip(n) || shared.has(n) || names.includes(n)) continue
    const key = l.room ? JSON.stringify([l.room, l.uid, n]) : n
    if (l.called || (people.view(n, l.uid, l.room) && (!shown.has(key) || t - shown.get(key) > PEOPLE.againMs))) names.push(n)
  }
  const cards = names.slice(0, PEOPLE.max).map((n) => {
    const uid = uids.get(n), room = rooms.get(n)
    shown.set(room ? JSON.stringify([room, uid, n]) : n, t)
    return people.card(n, uid, room)
  }).filter(Boolean)
  return cards.length ? `（這批說話的人：\n${cards.join('\n')}）` : ''
}





export function personFact(people, name, { chars = PEOPLE.factChars, list = 5 } = {}) {
  const q = String(name ?? '').trim(), hit = q ? people.find(q) : []
  if (!hit.length) return ''
  if (hit.length > 1) return `群裡名字裡有「${q}」的有 ${hit.length} 個人：${hit.slice(0, list).join('、')}${hit.length > list ? '…' : ''}。要看哪一個，person 寫完整的名字。`
  const n = hit[0], c = people.card(n), p = people.profile(n)
  if (!c && !p) return ''
  return `群裡這個人（程式記的事和你寫的人物檔案）：\n${c || `- ${n}`}\n${p ? `你寫的人物檔案${p.length > chars ? `（前 ${chars} 個字，people 的 look 看得到全部）` : ''}：\n${p.slice(0, chars)}` : '你還沒寫過這個人的人物檔案（people 的 note 可以記）。'}`
}



export function peopleTool(people) {
  return {
    name: 'people',
    
    
    description: `群裡的人和你對每個人的認識（人物檔案；look 看、note 記，群組和私訊都能用）。look：看某個人程式記的事（在哪些群、你看過他幾則、叫過你幾次）和你寫的人物檔案，name 不給就列出你寫過檔的和最常看到的人。note：在某個人的檔裡記一句（${PROFILE.lineChars} 字以內，只有你寫得了），寫在哪一節（section）：${PROFILE.sections.join('、')}，沒給就記在「我的看法」。程式會標日期、加在那一節最後面，不會蓋掉以前寫的；跟以前寫的只差一個「不／沒」那種，會記進「待確認／矛盾」。他叫你、或在群裡說話時，程式會附一小段你寫的。`,
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['look', 'note'] }, name: { type: 'string', description: '群裡顯示的名字，照抄。' }, section: { type: 'string', enum: PROFILE.sections, description: '記在哪一節（預設：我的看法）' }, text: { type: 'string', description: '這次要記的一句' }, view: { type: 'string', description: '同 text（舊的寫法）' } }, required: ['action'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做成：${out.note}]` }] },
    async execute(args = {}) {
      try {
        const q = String(args.name ?? '').trim()
        if (args.action === 'look') {
          if (!q) { const all = people.known(); return { ok: true, note: all.length ? all.map((n) => people.card(n)).filter(Boolean).join('\n') : '還沒有記到任何人。' } }
          const hit = people.find(q)
          return hit.length ? { ok: true, note: hit.slice(0, 5).map((n) => { const p = people.profile(n); return p ? `${people.card(n)}\n你寫的人物檔案：\n${p}` : people.card(n) }).join('\n\n') } : { ok: false, note: `沒有叫「${q}」的人。` }
        }
        if (args.action !== 'note') return { ok: false, note: 'action 是 look 或 note。' }
        if (!q) return { ok: false, note: '要寫 name：群裡顯示的名字。' }
        const hit = people.find(q)
        const name = hit.length === 1 ? hit[0] : q
        if (hit.length > 1) return { ok: false, note: `「${q}」對到好幾個人：${hit.slice(0, 5).join('、')}，寫完整的名字。` }
        const r = people.note(name, args.section || '我的看法', args.text ?? args.view)
        return { ok: r.ok, note: r.note }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}
