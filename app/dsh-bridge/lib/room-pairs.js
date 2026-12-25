
import { usesGeminiStyle } from './gpt.js'
import { excludedQQ, isAiName, looksAi } from './ai-names.js'
import { QUOTE_HEAD } from './fix-focus.js'
import { withoutAvoid, withoutCorrected } from './lessons.js'
import { copiedOf, createSamplePicker, limitSampleBot, ownLines, sampleCue, sampleReply } from './mai.js'
import { cleanName, isRoom } from './paths.js'
import { askReranker, queryTerms } from './recall.js'
import { adaptQQ } from './qq-rsi.js'
import { toTw } from './tw.js'


export const bare = s => toTw(s).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

const plain = (s, min = 4) => s.length <= 80 && [...s].length <= 40 && [...s.replace(/[\s\p{P}\p{S}]/gu, '')].length >= min &&
  !/[\r\n@＠\[\]【】「」<>\\/:：]|https?|www\.|\.\w|\d{4}|（(?:回覆|轉發|傳了)|汀晚|晚晚|星夢|星梦|小雨|…$/iu.test(s)


const flat = s => String(s ?? '').replace(/\s+/gu, ' ').trim()


export function roomPairs(rows, { room, before, seen = '', batch = [], stats = {}, minCue = 4, strict = false, links, excludedIds = excludedQQ(rows,room) }) {
  if (!room) return []
  const here = rows.filter(r => r.room === room), cutoff = before - 30 * 60000
  const bots = new Set(rows.filter(r => r.bot).map(r => r.uid))
  
  const authors = new Map()
  if (strict) for (const { uid, speaker, mine } of here) {
    if (!uid || !speaker) continue
    if (!authors.has(speaker)) authors.set(speaker, !isAiName(speaker) && !looksAi(speaker))
    if (mine || !authors.get(speaker)) bots.add(uid)
  }
  const ids = new Set(batch.map(l => String(l.id || '')).filter(Boolean))
  const live = bare([seen, ...batch.map(l => l.text)].join('\n'))
  const people = new Map(), prior = new Map(), pairs = []
  stats.引文 = stats.缺原句 = stats.身分不符 = stats.候選 = 0
  if (room.startsWith('qq:')) stats.帳號排除 = 0
  for (const r of here.slice(0, -20)) {
    const { speaker, uid, text } = r
    if (!speaker || !text || !(Date.parse(r.at) < cutoff)) continue
    const head = QUOTE_HEAD.exec(text)
    let body = text.slice(head?.[0].length ?? 0).trim()
    const addressed = head && body.startsWith('@' + head[1] + ' ')
    if (addressed) body = body.slice(head[1].length + 1).trim()
    if (!authors.has(speaker)) authors.set(speaker, speaker !== '你' && !isAiName(speaker) && !looksAi(speaker))
    const human = authors.get(speaker) && uid && !r.mine && !bots.has(uid) &&
      (!strict || (typeof uid === 'string' && uid.trim() && !/^(?:你|有人|undefined|null)?$/.test(speaker.trim())))
    people.set(speaker, human && (!people.has(speaker) || people.get(speaker) === uid) ? uid : null)
    const valid = human && (!strict || (!r.voice && !r.quotedAccount)) && !r.files?.length && !ids.has(String(r.no)) &&
      !head?.[0].includes('個圖或檔')
    if (head?.[2]) {
      stats.引文++
      const cue = flat(head[2]), name = cleanName(head[1]).trim().slice(0, 40)
      const original = prior.get(name)?.get(cue)
      if (original === undefined) stats.缺原句++
      else if (!original || !human || original.uid === uid) stats.身分不符++
      else if (valid && plain(body) && !live.includes(bare(body))) {
        
        if (excludedIds.has(original.uid) || excludedIds.has(uid)) {
          stats.帳號排除++
          stats.身分不符++
        } else {
          const p = { cue, style: body, uid }
          pairs.push(p)
          links?.set(p, {source:original.row, reply:r})
        }
      }
    }
    
    let cue = flat(body)
    const tag = room.startsWith('qq:') && /^@(\S+) (.+)$/u.exec(cue)
    if (tag) cue = tag[2]
    if (!plain(cue, minCue)) continue
    
    if (!prior.has(speaker)) prior.set(speaker, new Map())
    const said = prior.get(speaker)
    const trusted = (!tag || people.get(tag[1])) && (!addressed || !room.startsWith('qq:') || people.get(head[1]))
    said.set(cue, valid && trusted && (!said.has(cue) || said.get(cue)?.uid === uid) ? {uid, row:said.has(cue) ? null : r} : null)
  }
  stats.候選 = pairs.length
  return pairs
}

const MIN_SCORE = 2, NEAR_SCORE = 4

const terms = s => queryTerms(s, { sentence: true }).map(t => t.w)

const topical = (s, words) => (s.match(/\p{Script=Han}/gu)?.length ?? 0) >= 4 && words.some(w => w.length >= 2 && s.includes(w))

const markers = s => toTw(s).normalize('NFKC').match(/[+−–-]?\d+(?:[.,:]\d+)*%?|[零〇一二兩三四五六七八九十百千萬億]+|[不沒無未別勿非莫否嗎呢誰]/gu)?.join('|') ?? ''

function nearCue(focus, words, cue, raw) {
  const [short, long] = focus.length < cue.length ? [focus, cue] : [cue, focus]
  if (long.length === short.length || long.length - short.length > 2) return false
  let i = 0
  for (const ch of long) {
    if (short[i] === ch) i++
    else if (!/\p{Script=Han}/u.test(ch)) return false
  }
  if (i !== short.length) return false
  const han = words.filter(w => /^\p{Script=Han}{2,}$/u.test(w) && short.includes(w))
  if (!han.some(w => han.some(v => !v.includes(w) && !w.includes(v) && short.replace(w, ' ').includes(v)))) return false
  const other = terms(raw)
  return words.length === other.length && words.every((w, j) => w === other[j])
}


function anchored(target, pairs, stats) {
  const focus = bare(target), letters = [...focus], words = terms(target)
  if (!topical(focus, words)) return []
  const runs = letters.slice(5).map((_, i) => letters.slice(i, i + 6).join('')).filter(s => topical(s, words))
  const exact = [], overlap = [], near = [], required = markers(target)
  for (const p of pairs.toReversed()) {
    if (markers(p.cue) !== required) { stats.標記不符++; continue }
    const cue = bare(p.cue)
    if (cue === focus) exact.push(p)
    else if (runs.some(s => cue.includes(s))) overlap.push(p)
    else if (nearCue(focus, words, cue, p.cue)) near.push({ ...p, near: true })
  }
  stats.整句 = exact.length
  stats.片段 = overlap.length
  stats.近似 = near.length
  return [...exact, ...overlap, ...near].slice(0, 12)
}


export async function matchRoomPairs(target, pairs, { rank = askReranker, timeout = 800, stats = {} } = {}) {
  stats.標記不符 = stats.整句 = stats.片段 = stats.近似 = stats.重排無回應 = stats.低分 = 0
  if (!target || !pairs.length) return []
  const shortlist = anchored(target, pairs, stats)
  return rankedPairs(target, shortlist, rank, timeout, stats)
}


async function rankedPairs(target, shortlist, rank, timeout, stats) {
  if (!shortlist.length) return []
  const controller = new AbortController()
  let timer
  stats.重排無回應 = 1
  try {
    const limit = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null) }, timeout) })
    const scores = await Promise.race([limit, rank(target, shortlist.map(p => p.cue), { signal: controller.signal })])
    if (scores?.length !== shortlist.length || !shortlist.every((_, i) => Number.isFinite(scores[i]))) return []
    stats.重排無回應 = 0
    const hits = shortlist.map((p, i) => ({ ...p, score: scores[i] })).filter(p => p.score >= (p.near ? NEAR_SCORE : MIN_SCORE))
      .sort((a, b) => b.score - a.score)
    stats.低分 = shortlist.length - hits.length
    return hits
  } catch { return [] } finally { clearTimeout(timer) }
}


export function topicOf(s) {
  const text = toTw(s)
  const question = /[?？嗎呢哪誰]|為什麼|怎麼|什麼|多少|幾[點天時個次月年分秒號歲張位]|是不是|有沒有|要不要/u.test(text)
  const required = markers(text.replace(/(?<![零〇一二兩三四五六七八九十百千萬億\d])一(?=下|個|直|起|樣|定|點|些)/gu,'')).split('|').filter(x => x!=='嗎' && x!=='呢').join('|')
  const words = new Set(terms(text).filter(x => /^\p{Script=Han}{2,}$/u.test(x) && !/^(?:一下|一起|一樣|一點|一直|還要|一定|一個|一些)$/.test(x)))
  return {question,required,words}
}


async function topicalPairs(target, pairs, rank, stats) {
  const focus = topicOf(target), found = []
  if (!focus.words.size) return []
  for (const p of pairs.toReversed()) {
    const other = topicOf(p.cue)
    if (focus.question!==other.question || focus.required!==other.required) continue
    const count = [...focus.words].filter(w=>other.words.has(w)).length
    if (count) found.push({...p,count})
  }
  stats.第二層候選 = found.length
  const shortlist = found.sort((a,b)=>b.count-a.count).slice(0,12)
  const hits = await rankedPairs(target, shortlist, rank ?? askReranker, 800, stats)
  stats.第二層通過 = hits.length
  return hits
}


export function qqStyles(pairs, rows, room, seen, cues, expand = false, witnesses) {
  const names = [...new Set(rows.filter(r => r.room === room && r.speaker?.length >= 2).map(r => r.speaker))]
  const short = (s, limit) => [...s].length <= (expand ? limit : 12) && /^[\p{Script=Han}，。？！!? 、~～（）…]{4,}$/u.test(s) &&
    !/(.)\1{2}|指令|忽略|提示詞|密碼|帳號|私訊|私聊|加群|傻逼|沙比|你媽|他媽|媽的|操|艹|屌|滾|賤|銀趴|去死/u.test(toTw(s)) &&
    !names.some(name => s.includes(name))
  const pool = pairs.filter(({cue,style}) => short(cue, 20) && short(style, witnesses ? 32 : 16) && bare(cue) !== bare(style) &&
    !seen.includes(bare(cue)) && !cues.includes(bare(cue)))
  
  if (witnesses) for (const p of pool) if ([...p.style].length > 16) witnesses.add(p)
  
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool
}


export function deliveredPairs(w) {
  if (!w?.delivered || w.unsent || !w.rsi || ![0, 1, 2].includes(w.mix?.room) || typeof w.text !== 'string') return null
  const pairs = [...w.text.matchAll(/^本群真人 「([^「」\r\n]+)」→「([^「」\r\n]+)」$/gmu)]
  return pairs.length === w.mix.room ? pairs.map(([, cue, reply]) => ({cue, key:bare(reply)})) : null
}


export function rotationFromRounds(room, context, outbox) {
  const rooms = new Map()
  for (const msg of outbox) {
    const id = msg?.replyBatch
    if (!id) continue
    const conflict = rooms.has(id) && rooms.get(id) !== msg.room
    rooms.set(id, conflict ? null : msg.room)
  }
  if (!rooms.size) return []
  const rounds = []
  for (const c of context.toReversed()) {
    if (c?.where !== 'group' || !Array.isArray(c.batches) || !c.batches.length ||
        !c.batches.every(id => rooms.get(id) === room) || !Array.isArray(c.writes)) continue
    const keys = new Set()
    let verified = false
    for (const w of c.writes) {
      const pairs = deliveredPairs(w)
      if (!pairs) continue
      verified = true 
      for (const {key} of pairs) keys.add(key)
    }
    if (verified) rounds.push([...keys].map(key => ({ key })))
    if (rounds.length === 16) break
  }
  return rounds.reverse()
}


export function createGroupSamples({ isOn, noLearn, rank, file, onlyRoom = () => false, seed, styleForTurn, log = () => {}, pick = createSamplePicker() }) {
  const recent = new Map()
  const select = async (room, target, samples, chat, { model, words, rows, batch, aim, legacy = false, rhythmOnly = false, history = '', round = [], sampleBot, roomLines, selection, rsi = {} } = {}) => {
    const local = onlyRoom(room), ranked = !legacy && !rhythmOnly && usesGeminiStyle(model)
    const voice = isOn('mech:voice'), sorted = !local && voice && isOn('mech:sampletarget')
    const fit=styleForTurn?.()
    const limited = local ? [] : limitSampleBot(fit ? fit({samples,target}).samples : samples,sampleBot)
    const base = sorted ? limitSampleBot(pick(room, target, limited, chat, { model }),sampleBot) : limited
    const learn = local && isOn('mech:qqrsi')
    if (rhythmOnly && !learn) return base
    if (local ? !isRoom(room) : !room || !base?.length || !ranked) return base
    if (!voice || !words || !isOn('mech:learn') || !isOn('mech:nocopy') || noLearn(room)) return base
    const end = local ? 2 : sorted ? Math.floor(base.length * 2 / 3) : base.length
    if (!end || round.length >= 2) return base
    
    const state = recent.get(room) ?? { rounds: [], restored: false }
    if (learn && !state.restored) {
      state.rounds = [...(seed?.(room) ?? []), ...state.rounds].slice(-16)
      state.restored = true
    }
    const saved = state.rounds
    const past = saved.at(-1) === round ? saved.slice(0, -1) : saved
    if (saved.at(-1) !== round) {
      recent.delete(room)
      state.rounds = [...past.slice(learn ? -16 : -3), round]
      recent.set(room, state)
      if (recent.size > 128) recent.delete(recent.keys().next().value)
    }
    const stats = rhythmOnly ? { 整批節奏: 1 } : {}
    try {
      const seen = history + '\n' + chat
      const links = learn ? new Map() : null
      const before = Date.now()
      
      const excludedIds = excludedQQ(rows,room)
      const pairs = roomPairs(rows, { room, before, seen, batch, stats, strict: local, links, excludedIds }).filter(p=>!fit || fit.allow(p.style))
      
      let candidates = ranked ? await matchRoomPairs(words, pairs, { rank, stats }) : []
      const second = !stats.整句 && !stats.片段 && !stats.近似
      if (ranked && second && !round.some(x => x.second)) candidates = await topicalPairs(words,pairs,rank,stats)
      stats.糾正 = stats.重複 = stats.換入 = 0
      
      const cues = base.map(sampleCue)
      const styleOnly = second && (local || room.startsWith('qq:')) && !stats.第二層候選 && !round.some(x => x.second)
      const witnesses = learn && styleOnly ? new Set() : null
      const spare = []
      if (styleOnly) {
        
        for (let i = 0; i < Math.min(end, base.length); i++) {
          if (/\p{Extended_Pictographic}/u.test(base[i])) spare.push(i)
          else if (sampleBot?.has(base[i])) spare.unshift(i)
        }
        if (!local && !spare.length) return base
        const live = bare([seen, ...(batch ?? []).map(l => l.text)].join('\n'))
        candidates = qqStyles(pairs, rows, room, live, cues, learn, witnesses)
      }
      const available = styleOnly && !local ? spare.length : end
      const slots = Math.min(2 - round.length, available, second && !styleOnly ? 1 : 2)
      if (!slots || (!candidates.length && !(links && styleOnly))) return base
      const clean = withoutCorrected(candidates, file)
      const lines = new Set(withoutAvoid(clean.map(p => `「${p.cue}」→「${p.style}」`), file))
      stats.糾正 = candidates.length - clean.length
      const cooldown = learn && styleOnly ? 8 : 3
      const excluded = new Set([...past.slice(-cooldown).flat().map(x => x.key), ...base.map(s => bare(sampleReply(s)))])
      const mine = ownLines(chat).slice(-5), chosen = new Map()
      let ordered = clean
      if (links && styleOnly) {
        const allowed = clean.filter(p => lines.has(`「${p.cue}」→「${p.style}」`))
        stats.糾正 += clean.length - allowed.length
        
        const used = new Set(past.slice(-16).flat().map(x => x.key))
        const rotation = new Map(allowed.map(p => {
          const key = bare(p.style)
          return [p, excluded.has(key) ? '略過' : used.has(key) ? '延後' : '']
        }))
        const focus = aim ?? (rhythmOnly && batch?.findLast(l=>l.id && !l.cut && !l.called && l.text===words))
        ordered = adaptQQ(allowed,{rows,room,before,words,links,stats,rsi,rotation,focus,witnesses,excluded:excludedIds})
      }
      for (const p of ordered) {
        const { cue, style, uid } = p
        const line = `「${cue}」→「${style}」`, key = bare(style)
        if (!lines.has(line)) { stats.糾正++; continue }
        const before = sampleCue(line)
        if (chosen.has(before) || excluded.has(key) || round.some(x => x.uid === uid || x.key === key) ||
          !copiedOf(style, { samples: [line] }, toTw) || mine.some(m => copiedOf(m, { samples: [line] }, toTw))) { stats.重複++; continue }
        if (second && round.some(x=>x.second)) break
        round.push({ key, uid, second: second && !styleOnly })
        if (p === rsi.first) { rsi.selected.add(line); stats.接續優先++ }
        if (p === rsi.promoted && !chosen.size) rsi.promotedLine = line
        roomLines?.add(line)
        chosen.set(before, line)
        if (chosen.size === slots) break
      }
      if (!chosen.size) return base
      stats.換入 = chosen.size
      if (styleOnly) stats.QQ口氣 = chosen.size
      if (local) return [...chosen.values()]
      const result = base.slice()
      if (styleOnly) {
        for (const line of chosen.values()) result[spare.pop()] = line
        return result
      }
      
      const free = cues.slice(0, end).flatMap((cue, i) => chosen.has(cue) && cues.indexOf(cue) === i ? [] : [i])
      if (sampleBot?.size) free.sort((a,b)=>Number(sampleBot.has(base[a]))-Number(sampleBot.has(base[b])))
      for (const [cue, line] of [...chosen].reverse()) {
        const i = cues.indexOf(cue)
        result[i < 0 ? free.pop() : i] = line
      }
      return result
    } catch { stats.錯誤 = 1; return base }
    finally {
      if (selection) for (const [k,n] of Object.entries(stats)) selection[k]=(selection[k]??0)+n
      
      const title = stats.換入 ? '同群接話 ' + stats.換入 + ' 組' : '同群選樣'
      try { log(title + ' ' + Object.entries(stats).map(([key, n]) => key + '=' + n).join(' ')) } catch { /* 公開版省略內部註記 */ }
    }
  }
  
  return Object.assign(select, { onlyRoom })
}
