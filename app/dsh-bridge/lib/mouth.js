



import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { COMMON } from './group-focus.js'
import { APP_DIR } from './paths.js'
import { SILENT } from './home.js'
import { askModel, copiedFrom, sameMeaning } from './mind.js'
import { toTw, twReady } from './tw.js'




export const MOUTH = { corpus: path.join(path.dirname(APP_DIR), 'corpus', 'pairs-discord.jsonl'), tieba: path.join(path.dirname(APP_DIR), 'corpus', 'pairs-tieba.jsonl'), forums: ['ptt', 'bahamut', 'dcard'].map((n) => path.join(path.dirname(APP_DIR), 'corpus', `pairs-${n}.jsonl`)), top: 25, random: 10 }

export const MOUTH_FACT = '（你打的字送出去之前，會交給另一個模型照最近的聊天和真人隨口聊天的口氣換個說法再送，意思照你寫的；換了以後意思不一樣，就照你原本寫的送。最近的對話裡你說過的話，是送出去的那個說法。）'

const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

export const grams = (t) => { const a = [...toTw(String(t)).replace(/（[^）]*）|@\S+/g, '').replace(/[\s\p{P}\p{S}]/gu, '')], o = new Set(a); for (let i = 0; i < a.length - 1; i += 1) o.add(a[i] + a[i + 1]); return o }
let cache = null

const PLAYFUL = new Set([
  'c40a29617e8a3041', '2a8a94ef0d4c66af', '8ed444b4df80e119', '4fd2af16be08c032',
  'f03f9bbdb0b08177', '2ecbf600b8650740', 'd5d8f1c42a09ddd3', '08cac32040c2b9e7',
  '06e2ccc313b92521', '7d96e11b049956ba', '2948fd674dd7daff', 'a8774b7f3f85bf72',
  'c7bb0e1bc2959e95', 'f599c4b1c949cb6b', '614459cdcd038726', '6b47b36c43d15835',
])



function corpus(file) {
  const files = [].concat(file), key = files.join('\n')
  if (cache?.file === key) return cache.list
  const pairs = []
  for (const f of files) {
    try { pairs.push(...fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const p = JSON.parse(l); return p.before && p.reply && !p.beforeBot && !String(p.reply).includes('@某人') ? [{...p, explicit:p.replied === true || f === MOUTH.tieba || MOUTH.forums.includes(f)}] : [] } catch { return [] } })) } catch { /* 公開版省略內部註記 */ }
  }
  cache = { file: key, list: pairs.map((p) => {
    if (p.explicit) p.key = createHash('sha256').update(JSON.stringify([p.before, p.reply])).digest('hex').slice(0, 16)
    return { p, g: grams(p.before) }
  }) }
  return cache.list
}


export function samplePairs(text, { file = [MOUTH.corpus, MOUTH.tieba, ...MOUTH.forums], top = MOUTH.top, random = MOUTH.random, rand = Math.random, explicitFirst = false, featured = PLAYFUL, avoid = '', allow } = {}) {
  const list = allow ? corpus(file).filter(({p})=>allow(p.reply)) : corpus(file)
  if (!list.length) return []
  const q = grams(text)
  const best = list.map(({ p, g }) => { let n = 0; for (const x of g) if (q.has(x)) n += x.length; return { p, g, n: n / Math.sqrt(g.size + 4) } }).sort((a, b) => b.n - a.n)
  
  const threshold = best[0].n / 2
  const preferred = x => x.p.explicit && x.n > 0 && x.n >= threshold
  const ordered = explicitFirst ? [...best.filter(preferred), ...best.filter(x => !preferred(x) && x.n > 0)] : best
  const pool = explicitFirst ? list.filter(x => x.p.explicit) : list
  const out = [], seen = new Set()
  for (const { p } of ordered) { if (out.length >= top) break; if (!seen.has(p.reply)) { seen.add(p.reply); out.push(p) } }
  
  let pick
  if (explicitFirst && random > 0 && featured.size) {
    const chat = toTw(one(avoid))
    const choices = best.filter(({ p, n }) => n > 0 && p.explicit && featured.has(p.key) && !seen.has(p.reply) && !chat.includes(toTw(one(p.reply))))
    
    const related = choices.filter(({ g }) => [...g].some(w => [...w].length === 2 && q.has(w) && [...w].some(c => !COMMON.has(c))))
    const candidates = related.length ? related : choices
    if (candidates.length) pick = candidates[Math.floor(rand() * candidates.length)]
  }
  if (pick) out.push(pick.p)
  const rest = pick ? pool.filter(x => x.p.reply !== pick.p.reply) : pool
  for (let i = pick ? 1 : 0; rest.length && i < random; i += 1) out.push(rest[Math.floor(rand() * rest.length)].p)
  return out.map((p) => `「${one(p.before).slice(0, 40)}」→「${one(p.reply)}」`)
}



export async function mouthSay(draft, recent = '', { group = false, ask = askModel, judge, pick = samplePairs, selectStyle } = {}) {
  const d = String(draft ?? '').trim()
  if (!d || SILENT.test(d) || !d.replace(/[（(][^（）()]*[）)]/g, '').trim()) return null 
  await twReady
  const chat = String(recent).trim().split('\n').slice(-10).join('\n')
  const say = async (content, max) => String((await ask({ messages: [{ role: 'user', content }], max_tokens: max }))?.message?.content ?? '').trim()
  try {
    const gist = await say(`下面這句是一個人要回的話。用一句平淡的話寫出它想表達的意思：換成自己的字詞，人名、歌名、數字、時間照原本的寫，不加引號。\n最近的對話：\n${chat}\n要回的：「${d}」`, 120)
    if (!gist) return null
    const candidates = pick(chat.split('\n').slice(-3).map((l) => l.replace(/^[^：]*：/, '')).join(' '), {allow:selectStyle?.allow})
    const samples=selectStyle ? selectStyle({samples:candidates,target:chat.split('\n').at(-1)}).samples : candidates
    if (selectStyle && candidates.length && !samples.length) return null
    
    const prompt = `你是晚晚（汀晚）。星夢是你的朋友，你們很熟。\n\n${samples.length ? `下面是一些真人在 Discord 群組聊天時，別人說了一句、他們怎麼回（看口氣和接法）：\n${samples.join('\n')}\n\n` : ''}${group ? '這是群裡' : '這是你跟星夢的私訊'}，最近的對話（舊到新，「你」是你自己）：\n${chat}\n\n你接下來要說的意思是：${gist}\n照上面那些真人隨口聊天的樣子，把這個意思打出來：意思照這句，事情不多也不少，一行一則，用繁體字，只寫要送出去的字。`
    const out = toTw((await say(prompt, 300)).replace(/^「|」$/g, '')).trim()
    if (!out || out === d) return null
    const NO = /^\s*[[［]\d+[\]］]/m, copied = (s) => copiedFrom(s, chat).reduce((n, c) => n + c.text.length, 0)
    const keep = d.match(/https?:\/\/\S+|[^\s（「：:]+\.(?:mp3|wav|m4a|flac|png|jpe?g|gif|webp|mp4|md|txt)\b/gi) ?? [] 
    if ((NO.test(out) && !NO.test(d)) || copied(out) > copied(d) || out.length > d.length * 2 + 20 || keep.some((k) => !out.includes(k))) return null
    return (await sameMeaning(d, out, chat, judge)) ? out : null
  } catch { return null } 
}
