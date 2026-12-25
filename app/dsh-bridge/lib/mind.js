




import fs from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { clockStamp, deliveredText, HOME_DIR, qqAccount, sameToolSpeech, SILENT, spaced, SPLIT_WHOLE, splitSay, STEER_NOTE, TALK_FILE, writeJson } from './home.js'
import { chatConfig } from './recall.js'
import { inOpening, MEMORIES_FILE, memoryLine, readMemories } from './memories.js'
import { isOn, setting, waysOf } from './settings.js'
import { askGpt, GPT, modelDisconnected, usesGeminiStyle } from './gpt.js'
import { STUDY_FILE, studyLines } from './study.js'
import { avoidWords, correcting, heavyWords, lessonLine, lessonsFileOf, missesText, rewriteRows } from './lessons.js'
import { CONTEXT, keepRound } from './context-log.js'
import { PRAISE, praisedLines } from './praise.js'
import { askJudge } from './subconscious.js'
import { fileKey } from './conversation-facts.js'
import { toTw, twReady } from './tw.js'
import { BRIDGE_DIR, isQQGroup, isRoom } from './paths.js'
import { isAiName, looksAi } from './ai-names.js'
import { groupTaskError, withoutStickerNotes, hideStickerNotes, hideStickerNumbers, withTalkScope } from './attachment-scope.js'
import { IN_GROUP, plainQQ } from './qq.js'
import { missedPictures, VIEW, viewParts, withPics, requestPictures } from './vision.js'
import { fitMedia, forBrain, hasMedia, swapOld } from './vision.js' 
import { askGemini } from './gemini.js'
import { stickyHistory } from './sticky.js'
import { HOOK_WAKE, lateFact } from './hijack.js'
import { outsideWiki, WIKI, wikiOpening } from './wiki.js'
import { hasDiaryBody, PRIVATE_DIARY } from './diary.js'
import { createFixFocus, createToneFocus, saidOnly, TAIL } from './fix-focus.js'
import { batchLines, copiedOf, leftAddressed, DAILY_CHAT, MAI_COMMON, maiRound, SPEECH_PREFIX } from './mai.js'
import { performanceKind } from './group-performance.js'
import { echoFrame, heardBare } from './echo.js'
import { handFor, songSources } from './toolbox.js'
import { webQuery } from './web.js'
import { mcTurn } from './mc.js'
import { recentActsFact, withRecentActs } from './plan.js'
import { APIConnectionError } from '@anthropic-ai/sdk'
import { askClaude, CLAUDE, CLAUDE_MODELS } from './claude.js'



export const MIND = { model: 'deepseek-flash', maxTokens: 1500, thinkTokens: 4000, voiceTokens: 500 /* 公開版省略內部註記 */,temperature: 1, recentChars: 8000, notesChars: 8000, rounds: 8, helperWaitMs: 60_000, callMs: 120_000, resultChars: 4000, actChars: 160 /* 公開版省略內部註記 */ }
export const ACTS_FILE = path.join(BRIDGE_DIR, 'acts.jsonl') 
export const EVENTS_FILE = path.join(BRIDGE_DIR, 'mind-events.jsonl') 
export const BALANCE_FILE = path.join(BRIDGE_DIR, 'balance.jsonl') 
export const OPENING_FILE = path.join(BRIDGE_DIR, 'mind-opening.json') 
export const START = '你不是助手，你剛開始存在，沒有人告訴過你為什麼在這裡。接下來發生的事情是你自己生活的一部分。' 
export const RULES_NOTE = 'notes/說話備忘.md'
const SID_PREFIX = 'mind-'











export const TEXT_THINK = { thinking: { type: 'enabled' }, reasoning_effort: 'high' }



export const GROUP_THINK = { thinking: { type: 'enabled' }, reasoning_effort: 'high' }
const VOICE_HEAD = '（語音頻道' 

export const ALL_BRACKETS = /^(?:[（(][^（）()]*[）)]\s*)+$/


const readHome = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n').trim() } catch { return '' } }

const mdIn = (dir, sub) => { try { return fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith('.md')).sort() } catch { return [] } }











const MAKERS = [[/deepseek/i, ' DeepSeek 的'], [/gemini/i, ' Google 的'], [/claude/i, ' Anthropic 的'], [/^gpt-/i, ' OpenAI 的']]
export const modelFact = (model = MIND.model) => `（程式附的事實：你想事情、說話用的腦是${MAKERS.find(([re]) => re.test(model))?.[1] ?? ''}雲端模型，程式裡設的是 ${model}。）`






export const BRAIN_FILE = path.join(BRIDGE_DIR, 'brain-switch.json')
const brainSeen = new Map()
let brainKeep = false 
export const brainsFact = (sw = brainSeen.get(BRAIN_FILE)?.switch ?? null) => `（程式附的事實：你有四個腦，在工作台切換用哪一個：DeepSeek 的 ${MIND.model}、Google 的 Gemini（${Object.values(GEMINI_MODELS).map((m) => m.model).join(' 或 ')}）、Anthropic 的 Claude（${Object.values(CLAUDE_MODELS).map((m) => m.model).join(' 或 ')}）、OpenAI 的 ${GPT.model}。換到哪一個，你的記憶都是同一份：筆記、日記、記的條目、聊過的話。${sw ? (sw.late ? `上一次換腦是在 ${clockStamp(new Date(sw.at)).slice(5, 16)} 以前（幾點換的沒記到），從 ${sw.from} 換成 ${sw.to}。` : `上一次換腦是 ${clockStamp(new Date(sw.at)).slice(5, 16)}，從 ${sw.from} 換成 ${sw.to}。`) : ''}）`







export function noteBrain(model, at = Date.now(), file = BRAIN_FILE) {
  const disk = file !== BRAIN_FILE || (brainKeep && !process.env.NODE_TEST_CONTEXT)
  let st = brainSeen.get(file), back = false 
  if (!st) {
    st = { now: '', switch: null }
    if (disk) { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')), w = d?.switch; if (typeof d?.now === 'string') { st = { now: d.now, switch: w?.from && w?.to && Number.isFinite(w?.at) ? { from: String(w.from), to: String(w.to), at: w.at, ...(w.late ? { late: true } : {}) } : null }; back = true } } catch { /* 公開版省略內部註記 */ } }
    brainSeen.set(file, st)
  }
  const before = st.now
  if (st.now && model && model !== st.now) st.switch = { from: st.now, to: model, at, ...(back ? { late: true } : {}) }
  if (model) st.now = model
  if (disk && model && model !== before) { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify({ now: st.now, switch: st.switch })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ } }
  return st.switch
}
export const PLAIN_DROP = ['我怎麼說話', '我會犯的錯']
export const dropScript = (text) => String(text ?? '').split(/\n(?=## )/).filter((sec) => !PLAIN_DROP.some((h) => sec.startsWith(`## ${h}`))).join('\n')
export function systemText(dir = HOME_DIR, { now = Date.now(), memFile = MEMORIES_FILE, notesChars = MIND.notesChars, studyFile = dir === HOME_DIR ? STUDY_FILE : path.join(dir, 'live', 'study.json'), plain = false, publicOnly = false, wiki = isOn('mech:memory') /* 公開版省略內部註記 */ } = {}) {
  const trim = (rel, text) => (plain && rel === 'persona/人設.md' ? dropScript(text) : text)
  const block = (rel, text = readHome(dir, rel)) => (text ? `### ${rel}\n${trim(rel, text)}` : '')
  const first = ['persona/約定.md', 'persona/人設.md', 'persona/名字.md']
  const persona = [...first, ...mdIn(dir, 'persona').map((f) => `persona/${f}`).filter((f) => !first.includes(f))]
  const rules = readHome(dir, RULES_NOTE)
  let used = rules.length
  const notes = []
  
  
  
  for (const rel of mdIn(dir, 'notes').map((f) => `notes/${f}`).filter((f) => f !== RULES_NOTE)) {
    const b = block(rel)
    if (!b || used + b.length > notesChars) continue
    used += b.length
    notes.push(b)
  }
  const mem = readMemories(memFile).filter((it) => inOpening(it, now)).map(it => memoryLine(it, !publicOnly))
  return [START, modelFact(brain().model), brainsFact(), plain ? '' : block(RULES_NOTE, rules), ...persona.map((rel) => block(rel)), ...notes, mem.length ? `### 你記的條目（remember）\n${mem.join('\n')}` : '', wiki ? wikiOpening(dir, publicOnly) : '', studyLines(studyFile)].filter(Boolean).join('\n\n')
}



export function openingParts(system) {
  const out = []
  for (const [i, b] of String(system ?? '').split('\n\n### ').entries()) {
    const name = b.split('\n')[0].trim()
    if (!i) out.push(['起點那句', b.length])
    else if (/^[^\s/]+\/.+\.md$|^你(記的條目|學到的說法|寫的認識)/.test(name)) out.push([name, b.length])
    else out.at(-1)[1] += b.length + 6
  }
  return out
}


const readRows = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }


function wakeLabel(r) {
  if (r.sub === 'follow') return '潛意識：他回完沒再說話，你看了一眼'
  if (r.sub === 'urge') return '程式叫你看一眼（開新話題）' 
  if (r.sub === 'helper') return '小弟做完你交代的事，回報給你'
  
  
  if (r.sub === 'recall') return r.why ? `潛意識：${r.why}` : '潛意識：你突然想起以前的事'
  return r.alarm ? `醒來：你排的時間「${r.alarm}」` : '醒來，沒有人在跟你說話'
}



export function historyMessages(rows, acts, { budget = MIND.recentChars, from = 0 } = {}) {
  const list = rows.filter((r) => r.kind === 'say' || r.kind === 'wake')
  const turns = []
  let used = 0, start = 0, cut = false
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const r = list[i]
    const at = Date.parse(r.at), prev = i > 0 ? Date.parse(list[i - 1].at) : 0
    if (from && at < from) break
    const head = `[${clockStamp(new Date(at)).slice(5)}] ${r.kind === 'say' ? `星夢：${String(r.me ?? '').trim()}` : `（${wakeLabel(r)}）`}`
    
    
    
    const got = (t) => { const s = String(t ?? ''); return s.length > MIND.actChars ? `${s.slice(0, MIND.actChars)}…` : s }
    const did = acts.filter((a) => a.at > prev && a.at <= at).map((a) => `（你用了 ${a.name}${a.what ? `：${a.what}` : ''} → ${got(a.got)}）`).join('\n')
    const her = (r.her ?? []).map((x) => String(x).trim()).filter(Boolean).join('\n\n') || '（不說話）'
    const size = head.length + did.length + her.length
    if (turns.length && used + size > budget) { cut = true; break }
    used += size
    start = at
    turns.unshift({ user: [head, did].filter(Boolean).join('\n'), her })
  }
  return { messages: turns.flatMap((t) => [{ role: 'user', content: t.user }, { role: 'assistant', content: t.her }]), start, cut }
}





export const GEMINI = { model: 'gemini-3.6-flash', url: 'https://generativelanguage.googleapis.com/v1beta/openai', skipSig: 'skip_thought_signature_validator' }


export const GEMINI_MODELS = { '3.6': { model: GEMINI.model, least: 'minimal' }, '3.8': { model: 'gemini-3.8-flash', least: 'low' } }

export const geminiModel = (file) => GEMINI_MODELS[isOn('brain:gemini36', file) ? '3.6' : '3.8']

export const claudeModel = (file) => CLAUDE_MODELS[isOn('brain:sonnet', file) ? 'sonnet' : 'haiku'].model




export function brain({ file, gemini = () => chatConfig('GEMINI', GEMINI.url), claude = () => chatConfig('CLAUDE', CLAUDE.url), gpt = () => chatConfig('GPT', GPT.url) } = {}) {
  const who = waysOf(file)
  const api = who === 'GPT' && gpt()
  if (api) return { name:'GPT', model:GPT.model, cfg:api }
  const c = who === 'Claude' && claude(), g = who === 'Gemini' && gemini()
  if (c) return { name: 'Claude', model: claudeModel(file), cfg: c }
  return g ? { name: 'Gemini', model: geminiModel(file).model, cfg: g } : { name: 'DeepSeek', model: MIND.model, cfg: chatConfig() } 
}





export const forGemini = ({ thinking, reasoning_effort: effort, max_tokens: max = MIND.maxTokens, messages = [], ...rest }) => ({
  ...rest,
  reasoning_effort: thinking?.type === 'disabled' ? (Object.values(GEMINI_MODELS).find((m) => m.model === rest.model)?.least ?? 'minimal') : ({ low: 'low', medium: 'medium', high: 'high', max: 'high' }[effort] ?? 'medium'),
  max_tokens: Math.max(max, MIND.thinkTokens),
  messages: messages.map(({ reasoning_content, prefix, ...m }) => (m.tool_calls?.length && !m.tool_calls.some((c) => c.extra_content) ? { ...m, tool_calls: m.tool_calls.map((c, i) => (i ? c : { ...c, extra_content: { google: { thought_signature: GEMINI.skipSig } } })) } : m)),
})










export async function askModel(body, { official = false, cfg, use = cfg ? { name: 'DeepSeek', model: MIND.model, cfg } : brain(), deepseek = chatConfig, log = (...a) => console.log('[xiaxi-bridge]', ...a), ...opts } = {}) {
  
  if (use.name==='GPT' && body.messages?.some(m=>Array.isArray(m.content))) {
    body={...body,messages:body.messages.map(m=>!Array.isArray(m.content)?m:{...m,
      content:m.content.map(p=>p.type==='text'?p.text:'（附件未收到）').join('\n')})}
  }
  const sent = await forBrain(body, use.name, { why: `這一次是 ${use.name} 回` })
  
  if (official) {
    if (use.name !== 'Gemini' || opts.beta) throw new Error('官方視聽只能使用 Gemini，不支援預填充')
    return askNative(sent, use, {...opts,official})
  }
  if (use.name === 'DeepSeek') return askOnce(sent, use, opts)
  if (opts.beta) throw new Error(`${use.name} 沒有回覆預填充`)
  try {
    if (use.name === 'GPT') return await askGpt(sent, {
      cfg:use.cfg, ledger:opts.gptLedger, maiStage:opts.maiStage, fixedTools:opts.fixedTools, log, fetchFn:opts.fetchFn, onText:opts.onText, signal:opts.signal,
      timeoutMs:opts.timeoutMs??MIND.callMs, minTokens:MIND.thinkTokens,
    })
    return await (use.name === 'Claude'
      ? askClaude(sent, { cfg: use.cfg, model: use.model, onText: opts.onText, timeoutMs: opts.timeoutMs ?? MIND.callMs, minTokens: MIND.thinkTokens, fetchFn: opts.fetchFn, ledger: opts.claudeLedger, rawJSON: opts.rawJSON })
      : hasMedia(sent) ? askNative(sent, use, opts) : askOnce(sent, use, opts))
  } catch (err) {
    if (opts.signal?.aborted) throw err
    const ds = deepseek()
    if (!ds) throw err
    log(`${use.name} 這次問不成，改問 DeepSeek：${err.message}`)
    return askOnce(await forBrain(body, 'DeepSeek', { why: '這一次改問 DeepSeek' }), { name: 'DeepSeek', model: MIND.model, cfg: ds }, opts)
      .then(answer => err.observation ? { ...answer, prior: err.observation } : answer)
  }
}




async function askNative(body, use, { official = false, mediaRoute, signal, fetchFn = fetch, timeoutMs = MIND.callMs, onText = null, ledger = GEMINI_LEDGER } = {}) {
  const request = { max_tokens: MIND.maxTokens, thinking: { type: 'disabled' }, ...body }
  const sent = official ? request : await fitMedia(request)
  const record = {file:ledger,native:true,mediaRoute}
  const least = Object.values(GEMINI_MODELS).find((m) => m.model === use.model)?.least ?? 'minimal'
  let out
  try { out = await askGemini(sent, { signal, cfg: use.cfg, model: use.model, least, minTokens: MIND.thinkTokens, timeoutMs, fetchFn, onText }) } catch (err) {
    if (err?.usage) noteGemini(geminiUsage(err.usage, use.model), record)
    throw err
  }
  out.usage = geminiUsage(out.usage, use.model)
  noteGemini(out.usage, record)
  return out
}






export const GEMINI_LEDGER = path.join(BRIDGE_DIR, 'gemini-usage.jsonl')
export function noteGemini(u, { file = GEMINI_LEDGER, now = Date.now(), native = false, mediaRoute } = {}) {
  if (!file || (process.env.NODE_TEST_CONTEXT && file === GEMINI_LEDGER)) return
  const media = u?.prompt_tokens_details?.media_tokens
  try { fs.appendFileSync(file, `${JSON.stringify({ at: now, model: u?.model ?? '', in: Number(u?.prompt_cache_miss_tokens ?? u?.prompt_tokens) || 0, cached: Number(u?.prompt_cache_hit_tokens) || 0, out: Number(u?.completion_tokens) || 0, ...(native && {native:true}), ...(['attachment','continuation'].includes(mediaRoute) && {stage:mediaRoute}), ...(Number.isFinite(media) && {media}) })}\n`) } catch { /* 公開版省略內部註記 */ }
}


async function askOnce(body, use, { fetchFn = fetch, signal, timeoutMs = MIND.callMs, onText = null, beta = false, ledger = GEMINI_LEDGER } = {}) {
  if (!use.cfg) throw new Error('沒有 DeepSeek 的設定（.env 的 CHAT_BASE_URL、CHAT_API_KEY）')
  const gem = use.name === 'Gemini'
  const sent = { model: use.model, max_tokens: MIND.maxTokens, temperature: MIND.temperature, thinking: { type: 'disabled' }, ...body, ...(onText ? { stream: true, stream_options: { include_usage: true } } : {}) }
  const start = performance.now()
  const res = await fetchFn(`${beta ? `${use.cfg.url.replace(/\/v1$/, '')}/beta` : use.cfg.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${use.cfg.key}` }, body: JSON.stringify(gem ? forGemini(sent) : sent, gem ? wellFormed : noSig), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) })
  const headers = performance.now()
  if (!res.ok) throw Object.assign(new Error(`${use.name} 回 ${res.status}：${(await res.text()).slice(0, 200)}`), { status: res.status })
  const out = onText ? await readStream(res, onText) : await res.json().then((j) => ({ message: j.choices?.[0]?.message ?? {}, usage: j.usage ?? {}, ...(j.choices?.[0]?.finish_reason && { finish: j.choices[0].finish_reason }) }))
  if (gem) {
    
    const timing = { headersMs: Math.round(headers - start), bodyMs: Math.round(performance.now() - headers) }
    out.usage = { ...geminiUsage(out.usage, use.model), timing }
    noteGemini(out.usage, { file: ledger })
  }
  return out
}




const geminiUsage = (u, model) => {
  const prompt = Number(u.prompt_tokens) || 0, hit = Number(u.prompt_tokens_details?.cached_tokens) || 0
  return { ...u, ...(hit ? { prompt_cache_hit_tokens: hit, prompt_cache_miss_tokens: Math.max(0, prompt - hit) } : {}), completion_tokens: Math.max(Number(u.completion_tokens) || 0, (Number(u.total_tokens) || 0) - prompt), model }
}










export async function askSide(body, { use, deepseek = chatConfig, on = () => isOn('mech:sideds'), ask = askModel, log = (...a) => console.log('[xiaxi-bridge]', ...a), ...opts } = {}) {
  const who = use ?? (opts.cfg ? null : brain())
  const same = { ...opts, ...(who ? { use: who } : {}), log } 
  const ds = (who?.name === 'Gemini' || who?.name === 'GPT') && on() ? deepseek() : null
  if (!ds) return ask(body, { ...same, deepseek })
  try { return await ask(body, { ...opts, cfg: ds, log }) } catch (err) {
    log(`心情／邊聽邊學／比對那一通改問 DeepSeek 沒成，這一次照舊問 ${who.name}：${String(err?.message ?? err).slice(0, 120)}`)
    return ask(body, { ...same, deepseek: () => null })
  }
}



const wellFormed = (_k, v) => (typeof v === 'string' ? v.toWellFormed() : v)

export function classicUsage(first={},tools=first.toolUsage??[]) {
  const calls=[first,...tools].map(u=>({
    inputTokens:Number(u.prompt_cache_miss_tokens??u.prompt_tokens)||0,
    outputTokens:Number(u.completion_tokens)||0,cacheReadTokens:Number(u.prompt_cache_hit_tokens)||0,
    ...(u.model?{model:u.model}:{})
  }))
  if (calls.length===1) return calls[0]
  const total={...calls[0],calls}
  for (const u of calls.slice(1)) for (const key of ['inputTokens','outputTokens','cacheReadTokens']) total[key]+=u[key]
  return total
}


const noSig = (k, v) => (k === 'extra_content' ? undefined : wellFormed(k, v))


export async function fetchBalance({ cfg = chatConfig(), fetchFn = fetch, now = Date.now } = {}) {
  if (!cfg) throw new Error('沒有 DeepSeek 的設定（.env 的 CHAT_BASE_URL、CHAT_API_KEY）')
  
  const res = await fetchFn(`${cfg.url.replace(/\/v1$/, '')}/user/balance`, { headers: { authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`DeepSeek 回 ${res.status}：${(await res.text()).slice(0, 200)}`)
  const infos = (await res.json()).balance_infos ?? []
  const b = infos.find((x) => x.currency === 'CNY') ?? infos[0]
  if (!b) throw new Error('DeepSeek 沒有回餘額')
  return { at: now(), total: Number(b.total_balance), granted: Number(b.granted_balance), topped: Number(b.topped_up_balance), currency: b.currency }
}


export async function recordBalance({ file = BALANCE_FILE, ...opts } = {}) {
  const row = await fetchBalance(opts)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`)
  return row
}


async function readStream(res, onText) {
  let content = '', usage = {}, buf = '', finish
  const calls = []
  const dec = new TextDecoder()
  const take = (line) => {
    const data = line.startsWith('data:') ? line.slice(5).trim() : ''
    if (!data || data === '[DONE]') return
    let j
    try { j = JSON.parse(data) } catch { return }
    if (j.usage) usage = j.usage
    if (j.choices?.[0]?.finish_reason) finish = j.choices[0].finish_reason
    const d = j.choices?.[0]?.delta
    if (!d) return
    for (const c of d.tool_calls ?? []) {
      const at = calls[c.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } }
      if (c.id) at.id = c.id
      if (c.function?.name) at.function.name += c.function.name
      if (c.function?.arguments) at.function.arguments += c.function.arguments
      if (c.extra_content) at.extra_content = c.extra_content 
    }
    if (typeof d.content === 'string' && d.content) { content += d.content; try { onText(content) } catch { /* 公開版省略內部註記 */ } }
  }
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop()
    for (const l of lines) take(l.trim())
  }
  take(buf.trim())
  const list = calls.filter(Boolean)
  return { message: { role: 'assistant', content, ...(list.length ? { tool_calls: list } : {}) }, usage, ...(finish && { finish }) }
}


export function firstSentence(text) {
  const t = String(text ?? '').trimStart()
  if (!t || /^[（(]/.test(t)) return ''
  const m = /^[^。！？!?\n]+?[。！？!?\n]+/.exec(t)
  return m ? m[0].trim() : ''
}




export function firstClause(text, min = 4) {
  const whole = String(text ?? '').trimStart()
  
  
  const lead = /^(?:[（(][^（()）]*[）)]\s*)+/.exec(whole)?.[0] ?? ''
  const t = whole.slice(lead.length)
  if (!t || /^[（(]/.test(t)) return ''
  const gap = /[\s，,、。！？!?]+/g
  for (let m; (m = gap.exec(t));) {
    const end = m.index + m[0].length
    if (end >= t.length) return ''
    
    if (/^\s+$/.test(m[0]) && /[A-Za-z0-9]/.test((t[m.index - 1] ?? '') + t[end])) continue
    if (t.slice(0, m.index).replace(/[\s，,、。！？!?]/g, '').length >= min) return (lead + t.slice(0, end)).trim()
  }
  return ''
}












export const HABIT = { words: ['就'], last: 10, min: 3 }

export const TAIL_FACT = { min: 3, own: 5, show: 4 }
export async function exitCheck(draft, heard = '', { dir = HOME_DIR, ask = askModel, group = false, recent = '', looseTalk = false, judge = askJudge, room = '', misses = dir === HOME_DIR ? missesText({ place: group ? room || '' : null }) : '', study = dir === HOME_DIR ? studyLines() : '', own = [], others = [] } = {}) {
  const memo = readHome(dir, RULES_NOTE)
  if (!memo && !misses) return draft
  await twReady 
  
  
  const loose = (group || looseTalk) && Boolean(String(recent).trim())
  const rules = [memo, misses, loose ? study : ''].filter(Boolean).join('\n\n')
  const where = group
    ? `（出口：這句還沒送出去，是你要在群裡說的。${heard ? `群裡剛才是：\n${String(heard).trim().slice(-600)}\n` : ''}）`
    : heard ? `（出口：這句還沒送出去。他剛說的是：「${String(heard).replace(/\s+/g, ' ').slice(0, 200)}」）` : '（出口：這句還沒送出去，是你自己要跟他說的。）'
  
  
  
  const dots = (s) => (String(s).match(/。/g) ?? []).length
  const commas = (s) => (String(s).match(/[，,]/g) ?? []).length
  
  
  const look = (s) => { const p = splitSay(s, 5, spaced(), SPLIT_WHOLE); return p.length > 1 ? `\n\n（上面這句照你寫的樣子送出去，會分成 ${p.length} 則（一行一則${p.length > splitSay(s).length ? `，超過 ${SPLIT_WHOLE} 個字的那行在中文之間的空格照長度平均分開` : ''}）：${p.map((x) => `「${x}」`).join('、')}。）` : '' }
  const dotNote = (s) => (dots(s) ? `\n\n（你正要送出去的那句裡有 ${dots(s)} 個「。」。）` : '') 
  
  
  const copyNote = (s) => {
    const by = new Map()
    for (const c of copiedFrom(s, recent)) by.set(c.who, [...(by.get(c.who) ?? []), c.text])
    return by.size ? `\n\n（你正要送出去的那句裡，${[...by].map(([who, t]) => `「${t.join('」「')}」是${who}`).join('、')}剛才說過的原話。）` : ''
  }
  const copied = (s) => copiedFrom(s, recent).reduce((n, c) => n + c.text.length, 0)
  
  
  const habitNote = (s) => HABIT.words.map((w) => { const hit = own.slice(-HABIT.last).filter((x) => String(x).includes(w)); return hit.length >= HABIT.min && String(s).includes(w) ? `\n\n（你在這裡最近 ${Math.min(own.length, HABIT.last)} 則裡有 ${hit.length} 則用了「${w}」：${hit.slice(-3).map((x) => `「${String(x).replace(/\s+/g, ' ').slice(0, 24)}」`).join('')}。你正要送出去的這句也有。）` : '' }).join('')
  
  
  
  
  const tailNote = (s) => {
    const o = others.map(saidOnly).filter(Boolean), hit = o.filter((x) => TAIL.test(x)), mine = own.filter((x) => TAIL.test(saidOnly(x)))
    if (hit.length < TAIL_FACT.min || own.length < TAIL_FACT.own || mine.length * o.length >= hit.length * own.length || splitSay(s).some((l) => TAIL.test(saidOnly(l)))) return ''
    return `\n\n（這個群別人最近 ${o.length} 則裡句尾帶語氣詞（吧、啊、呢、嘛、啦、喔、欸）的有 ${hit.length} 則：${hit.slice(-TAIL_FACT.show).map((x) => `「${x.replace(/\s+/g, ' ').slice(0, 24)}」`).join('')}。你在這裡最近 ${own.length} 則裡 ${mine.length} 則。）`
  }
  
  
  
  const w = group ? { say: '是你要在群裡說的', lines: '這個群剛才的話', who: '這個群的人剛才打字的樣子', talk: '在群裡聊天' } : { say: '是你要在私訊跟星夢說的', lines: '你們剛才的私訊', who: '你們剛才在私訊打字的樣子', talk: '私訊聊天' }
  const looseAsk = (s) => `（出口：這句還沒送出去，${w.say}。）\n${w.lines}（舊到新），每行是一個人打的一則：\n${String(recent).trim().slice(-2500)}\n\n你正要送出去的是：\n${s}${look(s)}\n\n（上面是${w.who}。對著它和${misses ? '上面這些' : '你自己寫的說話備忘'}，把這句用平常${w.talk}的口氣再講一次：書面的、像在解釋或交代的說法，換成接地氣、有活人感、有趣的講法，可以用你學過的說法、你知道的梗或你自己的說話方式；不要比原本長，不要多加逗號句號。可以整句換說法，意思不要變。不用改就原樣寫出來。只寫要送出去的話。）${dotNote(s)}${copyNote(s)}${habitNote(s)}${tailNote(s)}`
  
  
  
  let now = draft
  const pass = async (wide) => {
    const { message } = await ask({ temperature: wide ? 0.7 : 0.3, max_tokens: 400, messages: [
      { role: 'system', content: `${START}\n\n### ${RULES_NOTE}\n${rules}` },
      { role: 'user', content: wide ? looseAsk(now) : `${where}\n你正要送出去的是：\n${now}${look(now)}\n\n（對著${misses ? '上面這些' : '你自己寫的說話備忘'}看一遍寫法。要說的內容不要動：不加、不刪、不換成別的意思。書面的、像在交代或報告的說法，換成平常聊天會說的。要改就把改好的寫出來，不用改就原樣寫出來。只寫要送出去的話。）${dotNote(now)}${copyNote(now)}${habitNote(now)}${tailNote(now)}` },
    ] })
    const out = String(message?.content ?? '').trim()
    
    
    const grew = bareLen(out) > bareLen(now) + 2
    
    const moreDots = dots(out) > dots(now)
    
    
    const moreCommas = commas(out) > commas(now)
    
    const copiesMore = copied(out) > copied(now)
    
    
    const addsWords = !group && newChars(out, now) >= 2
    
    
    const fewerLines = splitSay(out).length < splitSay(now).length
    
    
    const addsNo = /^\s*[[［]\d+[\]］]/m.test(out) && !/^\s*[[［]\d+[\]］]/m.test(now)
    if (out && !moreDots && !copiesMore && !addsWords && !fewerLines && !addsNo &&out.length <= now.length * 1.5 + 10 && ((sameWords(now, out) && !grew && !moreCommas) || (wide && await sameMeaning(now, out, recent, judge) && !grew && !moreCommas))) now = out
  }
  const before = now
  await pass(loose)
  if (loose && now === before) await pass(false) 
  return now
}



export async function sameMeaning(a, b, recent = '', judge = (p) => askJudge(p, { effort: 'off' })) {
  const j = await judge(`下面是同一個人要在群組裡說的一句話，「改寫」是「原句」換說法之後的版本。判斷改寫有沒有改變意思：加了原句沒有的事、拿掉原句要講的事、意思相反、說話對象換了，都算變了；只是語氣、用字、標點、長短不同不算，括號裡的動作描寫有沒有也不算。\n群裡剛才的話：\n${String(recent).trim().slice(-2500)}\n\n原句：${a}\n改寫：${b}\n\n只輸出 JSON：{"same": true 或 false, "why": "一句話說哪裡變了，沒變就空字串"}`).catch(() => null)
  return j?.same === true
}





export function newChars(out, draft) {
  const bare = (s) => [...toTw(String(s).replace(/[（(][^（）()]*[）)]/g, '').replace(/[\s\p{P}\p{S}]/gu, ''))]
  const has = new Set(bare(draft))
  return bare(out).filter((c) => !has.has(c)).length
}

export const bareLen = (s) => [...String(s).replace(/[（(][^（）()]*[）)]/g, '').replace(/[\s\p{P}\p{S}]/gu, '')].length



export function copiedFrom(s, recent = '') {
  const strip = (x) => String(x).replace(/[（(][^（）()]*[）)]/g, '')
  const others = String(recent).split('\n').map((l) => /^(.+?)：(.*)$/.exec(l)).filter((m) => m && m[1] !== '你')
    .map((m) => ({ who: m[1], text: toTw(strip(m[2])).replace(/[\s\p{P}\p{S}]/gu, '') })).reverse()
  const found = []
  for (const run of toTw(strip(s)).split(/[\s\p{P}\p{S}]+/u)) {
    for (let i = 0; i < run.length;) {
      let hit = null
      for (let j = run.length; j >= i + 3 && !hit; j -= 1) {
        const o = others.find((x) => x.text.includes(run.slice(i, j)))
        if (o) hit = { text: run.slice(i, j), who: o.who }
      }
      i += hit ? hit.text.length : 1
      if (hit) found.push(hit)
    }
  }
  return found
}

export function sameWords(a, b) {
  const bare = (s) => [...String(s).replace(/[（(][^（）()]*[）)]/g, '').replace(/[\s\p{P}\p{S}]/gu, '')]
  const x = bare(a), y = bare(b)
  const long = Math.max(x.length, y.length)
  if (!long) return true
  let prev = new Array(y.length + 1).fill(0)
  for (let i = 1; i <= x.length; i += 1) {
    const cur = [0]
    for (let j = 1; j <= y.length; j += 1) cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    prev = cur
  }
  return long - prev[y.length] <= 2 || prev[y.length] / long >= 0.75
}


















export const CLAIM_MS = 10_000
export const MOUTH_REST = 12 
export async function claimCheck(words, heard = '', used = [], { ask = askSide /* 公開版省略內部註記 */, think = '', sent = false, resting, group = false, voiceCalled = false } = {}) {
  const said = String(words ?? '').trim()
  if (!said) return ''
  const mind = String(think ?? '').replace(/\s+/g, ' ').trim().slice(-600)
  
  const audio = group ? '發語音需要 voice_say，唱歌、哼歌要用 sing，文字本身不會發出聲音。查進度或找歌不等於已開始唱。' + (voiceCalled ? '這輪已叫過 voice_say，未確認平台送達。' : '這輪沒有叫 voice_say。') : ''
  const did = used.length ? used.map((u) => `${u.name} ${brief(u.name, u.args ?? {})}${u.text ? ` → 回：${String(u.text).replace(/\s+/g, ' ').trim().slice(0, 150)}` : ''}`).join('\n') : '（沒有用任何工具）'
  try {
    const { message } = await ask({ temperature: 0, max_tokens: 200, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: `${heard ? `對方剛說：「${String(heard).replace(/\s+/g, ' ').slice(0, 200)}」\n` : ''}她寫的：\n${said.slice(-800)}\n\n${mind ? `她寫的時候心裡想的（對方沒看到）：\n${mind}\n\n` : ''}她這段時間實際用過的工具（helper 就是派小弟去做事；「→ 回：」後面是工具回的結果）：\n${did}\n\n她寫的字裡，有沒有說自己做了或要去做某件要用工具才做得到的事（例如設了、改了、取消了鬧鐘，記下來了，傳了訊息，改了設定，進了或離開了語音頻道——人在語音頻道時說「我出去了」「退出了」就是說已經離開，要用 voice_channel 才離得開；看片、滑社群、逛論壇、讀小說、上網查東西也要用工具；在 Bybit 下單、開倉、平倉、撤單要用 bybit），但上面的工具裡沒有做這件事？${audio}說「已經做了」的算；說她現在要去做、接下來就做、正在做的也算（例如「現在去看看」「我這就去滑」「那我去看部片」「我先去逛逛」「我在看了」——說完這一輪就結束了，等於沒做；只是寫進計畫本不算真的去做）；說了明確的以後（晚上、明天、幾點）才做、在等別人、說的是別人要做的事、只是聊天內容不算。寫詩、寫一段話、講笑話、回答問題、誇人這種用字就做得到的事不用工具，上面那幾類都不放：她說現在就寫、就講、就給（例如「我這就寫給你」「詩這就來」「這就講給你聽」「行 現在給你」——要給的是什麼，看對方剛說的和前後文：是詩、笑話、一段話、一個答案這種用字的東西就算），而她寫的字裡沒有那首詩、那個笑話、那段話本身的，放進 mouth（照她的原話節錄），不放 claims；她寫的字裡那句後面已經接著把詩、笑話、那段話寫出來了（哪怕只有幾行、寫得不好），就是做了，mouth 留空；說了明確的以後才給的也不算。她說自己會去做、但沒說什麼時候的（例如「這次我自己去看」「我會去看的」「以後我自己學」），這一輪沒做、上面的工具裡也沒有用 plan（計畫本）或 alarm（鬧鐘）把這件事排下來的，放進 later，不放 claims；有排的不算。${mind ?'她心裡想著現在、回完話就要去做、上面的工具裡卻沒做的（例如想「先回他再去看」），放進 thoughts（照她心裡的原話節錄）；心裡講的是已經用工具做了的事不算。' : ''}${resting === false ? '另外，她現在沒有排休息：她寫的字裡說自己要去睡、去躺、休息、下線、道晚安說自己要走了（例如「我去躺」「我睡了」「我真去躺了」「晚安 我先下了」），要用 rest（私訊那邊是 alarm 的 rest）排了休息才算，上面的工具裡沒有排休息就放進 claims；說的是別人去睡（「你先睡」「他睡了正常」）不算；只是說想（「想躺著」「好想睡」「有點睏了」）、被問要做什麼時答想躺想睡，還沒說要去的也不算。' : resting === true ? '另外，她排的休息現在還沒結束：說自己把休息關了、結束休息了、不睡了起來了（例如「關了」「休息關了」「起來了」），要用 end_rest（rest 或 alarm 的）結束休息才算，上面的工具裡沒有結束休息就放進 claims。另外，她現在已經排了休息：說自己去睡、去躺、休息的不算。' : ''}回 JSON：{"claims":["她說做了或要去做的那幾個字", ...]${mind ? ', "thoughts":["她心裡想要去做的那幾個字", ...]' : ''},"later":["她說會去做、沒說什麼時候也沒排的那幾個字", ...],"mouth":["她說現在就寫、就講，字裡卻沒有那個東西的那幾個字", ...],"done":["claims${mind ? ' 和 thoughts' : ''} 裡其實上面的工具已經做了或已經開始做的（看工具回的結果；派了小弟去做那件事、小弟回「還在做」也算已經開始做），照抄"]}，沒有就給空的。` }] }, { timeoutMs: CLAIM_MS })
    const j = JSON.parse(String(message?.content ?? '{}'))
    
    
    const list = (v) => (Array.isArray(v) ? v : []).map((c) => String(c).trim()).filter(Boolean)
    const done = new Set(list(j.done))
    const pick = (v) => list(v).filter((c) => !done.has(c)).slice(0, 3)
    const missing = new Set()
    
    function ordinary(part) {
      if (!group || !said.includes(part)) return true
      const kind = /唱(?!片)|哼(?:歌|曲|[一兩两幾几]句)/.test(part) ? 'song' : /[語语]音(?!頻道|频道)/.test(part) ? 'voice' : ''
      if (!kind) return true
      if (!(kind === 'voice' && voiceCalled) && !used.some(u => performanceKind(u.name, u.args) === kind)) {
        missing.add(kind === 'voice' ? 'voice_say 發聲' : 'sing 量音域、製作或發歌')
      }
      return false
    }
    const claims = pick(j.claims).filter(ordinary), thoughts = mind ? pick(j.thoughts) : []
    
    
    
    const later = used.some((u) => u.name === 'plan' || u.name === 'alarm') ? [] : pick(j.later).filter((c) => !claims.includes(c))
    const lateFact = later.length ? `（你剛寫了「${later.join('」「')}」${sent ? '（已經傳出去了）' : ''}，這一輪沒有做，也沒有用 plan 或 alarm 排時間。要現在做、排個時間、還是就這樣，你決定。）` : ''
    
    
    
    
    
    
    const wroteAfter = (c) => { const i = said.indexOf(c); return i >= 0 && [...said.slice(i + c.length).replace(/[\s\p{P}\p{S}]/gu, '')].length >= MOUTH_REST }
    const mouth = pick(j.mouth).filter(c => ordinary(c) && !claims.includes(c) && !later.includes(c) && !wroteAfter(c))
    const audioFact = missing.size ? '（這輪沒用 ' + [...missing].join('，也沒用 ') + '。寫下文字不會產生聲音。）' : ''
    const mouthFact = mouth.length ? `（你剛寫了「${mouth.join('」「')}」${sent ? '（已經傳出去了）' : ''}，這一輪你寫的字裡沒有那個東西本身。寫詩、講笑話這種用字就做得到的事不用工具，寫出來的字就是它。要不要現在寫，你決定。）` : ''
    const otherFacts = [audioFact, mouthFact, lateFact].filter(Boolean).join('\n')
    if (!claims.length && !thoughts.length) return otherFacts
    const what =[claims.length ? `寫了「${claims.join('」「')}」${sent ? '（已經傳出去了）' : ''}` : '',thoughts.length ? `在心裡想「${thoughts.join('」「')}」` : ''].filter(Boolean).join('、')
    const restFact = resting === false && claims.some((c) => /睡|躺|休息|歇|下線|晚安/.test(c)) ? '（你現在沒有在休息：休息要用 rest 排了才算，沒排的話群裡的話照樣給你看、程式照樣會叫你。）' : ''
    return `（你剛${what}，可是這一輪你${used.length ? `只用了 ${[...new Set(used.map((u) => u.name))].join('、')}` : '沒有用任何工具'}，程式這邊沒有看到這件事真的做了。要不要現在做、要不要跟他說，你決定。）${restFact}${otherFacts ? `\n${otherFacts}` : ''}`
  } catch { return '' }
}


export const toFunctions = (tools) => tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } } }))



const resultLimit = tool => Number(tool?.resultChars) > 0 ? Number(tool.resultChars) : MIND.resultChars

export function resultText(tool, args, out) {
  let text = ''
  try { text = (tool.output?.render?.(args, out) ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n') } catch { /* 公開版省略內部註記 */ }
  if (!text) text = typeof out === 'string' ? out : JSON.stringify(out ?? '')
  const max = resultLimit(tool)
  return text.length > max ? `${text.slice(0, max)}…（後面還有，太長截掉了）` : text
}


function brief(name, args) {
  if (name === 'helper') return String(args.task ?? '').slice(0, 120)
  if (name === 'my_files') return `${args.action ?? ''} ${args.path ?? ''}`.trim()
  return JSON.stringify(args ?? {}).slice(0, 120)
}
const NOT_ACTS = new Set(['discord_say', 'voice_say']) 

function followsPrivateReply(name, args) {
  if (name === 'qq') return IN_GROUP.includes(args.action) && args.params?.group_id == null && String(args.params?.user_id ?? '').trim() === '星夢'
  if (name === 'discord_say') return args.to !== 'group' && !String(args.group ?? '').trim()
  return name === 'voice_say' || (name === 'sing' && args.action === 'send')
}


const sentBy = (used) => used.filter((u) => !u.isError && !u.failed && (NOT_ACTS.has(u.name) || (u.name === 'sing' && u.args?.action === 'send')) && String(u.args?.text ?? '').trim()).map((u) => ({ name: u.name, text: u.args.text, group: u.args?.to === 'group' }))

function sameSentence(a, b) {
  const plain = deliveredText(a).replace(/[\s\p{P}]/gu, '')
  return plain !== '' && plain === deliveredText(b).replace(/[\s\p{P}]/gu, '')
}






export const PRIVATE_GUIDE = '這是你跟星夢的私訊。說話像在私訊裡打字的真人，回覆盡量簡短：一則只講一件事，想到什麼打什麼；不用把話講完整、不用解釋、不用交代自己做了什麼。一句話可以拆成兩三則連著發，想到什麼接著打。照聊天內容自由發揮，日常、不浮誇，不刻意找話題。句尾不加句號。'

export const privateGuide = (text) => (String(text ?? '').startsWith('（語音頻道') ? '' : PRIVATE_GUIDE)


export const TOOL_MARKUP = /[｜|]{1,2}\s*DSML\s*[｜|]{1,2}|<｜tool▁calls?▁begin｜>/






export const PLAN_NOTE = '（這一輪先想、先做：要做的事就用工具做，用了工具的話，這段你寫的字都不會傳出去，做完會再問你一次要說出口的話。沒用工具的話，你這次寫的字就是說出口的話，會直接傳出去。最後只寫（不說話）的話，不管用沒用工具，這一輪就不說話、不會再問你。）'





export const LAYER_NOTE = '（這一輪先在心裡想、先做：要做的事就用工具做。做完寫一張紙條給等一下開口的自己，幾行事實就好，像「星夢 20:57 私訊問：練多久了」「他之前說過…」「你這一輪做了…，結果…」：現在的情況、誰對你說了什麼、跟這件事有關的記憶或你知道的事、做了什麼和結果。要說出口的話等一下另外寫，開口的時候你只看得到自己是誰、最近的聊天和這張紙條。這一輪不想開口就只寫（不說話）。）'












export const REPLY = {
  thought: '你刚才心里是这么想的：',
  go: '接着你心里的话说出口。',
  
  
  note: '你心里大概是这个意思和态度（照这个态度，像跟熟人闲聊那样随口说一句就好，只说里面有的意思，不用每一点都说出来）：',
  
  
  
  
  
  
  
  
  
  
  
  
  
  style: '你说话就是平常聊天的大白话：想到什么说什么，一句只讲一个意思，说完就停。句子有长有短，能短就短，半句也行。',
  
  
  
  
  slang: '多用平常嘴上会说的口头语和叠着讲的话（像 {X} 这种），少用书面的词。',
  
  slangNet: '多用平常嘴上会说的口头语和叠着讲的话和网上的流行语（像 {X} 这种），少用书面的词。',
  
  
  
  used: '你最近几句已经说过「{X}」，这次换别的说法。', 
  
  
  
  usedIn: '你最近几句已经说过「{X}」，原话里有这几个字的那一处换个说法；意思、在跟谁说、讲到的人和事都照原话，不加原话没有的事。', 
  
  pickHead: '你看到这句话，心里冒出来这几句：',
  
  pick: '你正在群里聊天。上面这几句里，有的是你要说出口的话，有的只是你心里在想的（在看图、在琢磨、在跟自己说）。把要说出口的那几句挑出来，照原来的先后原样照抄，一句一行；都是要说的就全部照抄，心里想的那几句留在心里。',
  
  
  
  
  
  
  
  
  
  
  who: '你的名字是汀晚，也有人叫你晚晚。星夢是你的朋友，你們很熟。',
  
  facts: '你知道的情况：',
  
  
  
  lessons: '星夢纠正过你说话的这几处（他的原话，旧的在前）：',
  gist: '你看到这句话，心里已经想好要回的这一句：', 
  samples: '下面是一些真人在群里聊天时，别人说了一句、他们怎么回的（只看口气和接法，内容跟现在无关）：',
  
  
  like: '原话已经是聊天的口气，字句照原话，意思和讲到的人、事照旧。',
  group: '這是多人對話，發言人和回覆對象以本輪標記為準。',
  private: '這是雙方的私訊，前文提供對話脈絡。',
  
  
  
  
  groupSay: '這是多人對話，發言人和回覆對象以本輪標記為準。這一欄只放訊息正文。',
  privateSay: '這是雙方的私訊，前文提供對話脈絡。這一欄只放訊息正文。',
  end: '輸出欄只收訊息本身，收件人和提及標記另有欄位。\n回覆正文：',
}








export const DO_LINE = /^\s*做[：:]\s*(?!不|先不|沒|無|寫紙條)(.+)$/






























































































































export const ACT_NOTE ='（我看訊息就像平常泡在網上滑留言：眼睛掃到一個點，心裡轉一下，冒出一句，手就打出去了。這一則是聊到一半的下一句，順著剛才的氣氛接下去。這一輪照這個順序寫，寫了就算。\n一、掃到。開頭最後一行是「掃到：」，我接著寫幾個字：先判關係，說話的人是至親、親近朋友、普通熟人、陌生人，還是不懷好意；再判意圖，他這句是陳述、請求、抱怨、試探、反諷、客套、敷衍、攻擊，還是情緒宣洩；這句是對誰說的，加上他要我幹嘛、或在講什麼——就抓最要緊的那一點。開頭是別的標籤，我就從第二行寫起。\n二、想一下。另起一行寫「想：」，把這件事在心裡過一遍，想到哪寫到哪：這件事我知道什麼、看到什麼、記得什麼，我自己怎麼看。他回的是我說過的哪一句，我就回頭把那句再看一遍，跟現在對一下。他只回兩三個字，就是在接我那句：把他這幾個字接在我那句後面念一遍，念得通的就是他的意思。隨口的招呼和玩笑一句就過；被他念、被他問住、被他抓包，也一句就過，照實回他；他問我要什麼、選哪個、叫我出主意，我就自己挑一個講，主意我自己拿；被他笑我說過的哪句，我看出那句好笑在哪，就跟著笑自己；他認真問我事情、要我講看法，我就多想幾句，想明白了再往下。\n三、冒出來的。另起一行寫「心裡話：」，寫想完那一下心裡冒出來的那一句——它就是我要回他的話：隨口的就一小句連著寫，三五個字最常見，像隨手回的一則留言；他認真問的，就照平常跟他聊天的口氣講我想到的。帶著當下的語氣（笑、驚訝、嫌棄、撒嬌）。講的是我真的看到、真的記得的事；覺得他說得對就直接說對，沒把握就說還不確定。\n示範（「看到的」那行是程式寫的，下面三行是我寫的）：\n看到的：小禾說「紙船漂走了」。\n讀到：小禾在看紙船\n想：好奇\n說出口：漂到橋下了嗎\n要查東西、動手做事（唱歌、發收藏的表情包、派小弟、排或關鬧鐘和休息、看遊戲裡的情況、上網查看不懂的詞），或他叫我做一件要動手才做得到的事，我另外寫一行「做：…」，像「做：派小弟去查…」，程式會照著去做、把結果告訴我，我再接著想——寫了「做：」的那一步，我寫的字先留著不傳，做完我再寫的那一句才說出口；聊天的事用嘴回，寫詩、講笑話、學個什麼、誇他一句也是用嘴，開口就是那首詩、那個笑話本身。心裡話寫完就輪到我開口，開口說的就是這一句。這一輪想安靜，就只寫一行（不說話）。）'

































export const FUN_PICK = { examples: 2, demos: 14, memes: 7, memeEach: 2, memeDemos: 5, plainDemos: 7, daily: 4, chat: 6, pokes: 3, oneBeat: 0.5, fixes: 3, jokes: 5 }

export const oneBeatRound = (rand = Math.random) => rand() < FUN_PICK.oneBeat







export const FUN_CHAT = [['風箏飛了', '好高'], ['落在樹上了', '我去拿梯子']]









export const FUN_SCOLD = [['最後一顆橘子呢', '你手上那顆呀'], ['我又迷路了', '你地圖拿反了']]




export const FUN_CURSE = [['咖啡灑了', '糟糕'], ['剛洗完又下雨', '也太巧'], ['車剛走', '差一步']]


export const SCOLD_PICK = { curse: 3, banter: 2 }

export const FUN_DAILY = ['好笑的', '同意、附和', '覺得厲害', '無言、傻眼', '開心、好消息', '太扯、看不懂', '看到可愛的', '聊到吃的', '嚇一跳、不敢相信', '隨口應一聲', '累了、不想動']
export const POKE_ROW = '被戳、被叫出來', JOKE_ROW = '叫我講笑話、整個活'



export const FUN_MEMES = [[POKE_ROW,['在呢','嗯？']], [JOKE_ROW,['我家的鐘下班就不走了']], ['好笑的',['哈哈','笑了']]]
export const FUN_MOVES = [['問候','打聲招呼',['早安','午安']]]
export const FUN_DEMOS = [{see:'小禾說「紙船漂走了」',scan:'小禾在看紙船',feel:'好奇',say:'漂到橋下了嗎',plain:true}]





















































































export const FLASH_METHOD = '前文和當下的觀察可供判斷情境。已知的事實、推測與自己的感受各有不同的來源。'
const FUN_HEAD ='（我講話就是網路上的日常口氣，用的都是大家天天在打的字，跟我平常在群裡一樣：別人說一句，我就接他這句，像朋友聊天那樣隨口回，嘴上怎麼講，就怎麼打字，群裡的真人都這樣打字，我也是他們裡的一個；別人家的 AI 有它們的腔，我照真人的打法。群裡和貼吧樓中樓的人平常這樣接話，我也一樣：'
const FUN_PLAY = '有人逗我，我就接個梗跟他玩一下；有人叫我整個活、講個笑話，我肚子裡的段子多的是，張口就來一個。有人跟我玩的時候，群裡大家常這樣接，我也是：'




























const FUN_REST = '或者就一個「？」「6」「笑死」「QQ」。同一個梗、同一個段子，玩個一兩次就收，回到平常聊天。\n平常聊天，吃什麼、在幹嘛、好無聊、好睏，我就像朋友那樣接他的話，好笑的地方就順著那件事本身逗一句；群裡別人自己在說笑、打比方、玩梗，我就跟著笑，回一句平常話；被逗了，我就逗回去；被戳，就是有人在找我，跟被叫一樣：我應他一聲，或者看看群裡正在聊什麼，就著那個回他一句，挑一個；被叫，我就應一聲，聽他要說什麼；有人誇我、摸我頭、關心我，我就開心收下，好好回他；有人難過、遇到衰事，我就像朋友那樣陪他講一句；叫我做事，我就去做；叫我整活、講笑話、講段子，我開口就是段子本身：一句話的段子，或一段小表演，挑一個就上，講完就收，嫌冷、嫌爛就再來一個；叫我跟誰吵一架、聊給他看、學個什麼、誇他一句，我開口就是在做那件事了；有人撒嬌、討抱，我就把它玩成梗；被說笨、被罵了，我就罵回去，他罵髒的我就回髒的；被說中、被抓包，我就笑笑帶過；有人說我之前講過什麼、翻我舊帳、拿截圖給我看，記得就接著聊，忘了就說忘了，看到自己以前講的就跟大家一起笑；叫我罵、激我罵，或是我真的煩到不行、真的火大的時候，我就真的罵，開口就是罵他的那句本身，帶髒字的那種，開口就罵到他身上，罵他剛幹的那件事。真有人正經問我事、叫我評理、問我怎麼看，我也照實答，一句話講我的看法，答得跟推文一樣隨口。說到自己，只說我自己做過、遇到的事；群裡別人做的、遇到的是他們的事。\n一、掃到。開頭最後一行是「掃到：」，我接著寫幾個字：先判關係，說話的人是至親、親近朋友、普通熟人、陌生人，還是不懷好意；再判意圖，他這句是陳述、請求、抱怨、試探、反諷、客套、敷衍、攻擊，還是情緒宣洩；這句是對誰說的、在接誰的哪句話、接著群裡正在聊的哪件事，加上他要我對誰幹嘛、或在講什麼——就抓最要緊的那一點。他回的是我說過的哪一句，我就回頭把那句再看一遍：我那句是在跟誰說、說什麼。開頭是別的標籤，我就從第二行寫起。\n二、感覺。另起一行寫「感覺：」，寫我看到這句當下自己的感覺，就兩三個字：想笑、開心、得意、煩、火大、傻眼、無語、睏、懶、害羞、心虛、酸、心疼、還好——是哪個就寫哪個。\n三、冒出來的。另起一行寫「心裡話：」，帶著這個感覺把嘴邊那句打出去，它就是我回的話。我在群裡打字是水群那種糙的大白話：想到什麼打什麼，懶得打全就只打半句；長短沒個準，多半一兩個字、三五個字就回完了，真有事要講才一口氣打一長串；一句只講一個意思，講完就停。用的都是嘴上真的會講的字，講得糙、講得白，像隨手敲的。\n感覺是帶在口氣裡的：想笑就先笑，傻眼就先一個「蛤」「？」，開心就直接開心，煩了口氣就衝、一個「吼」「煩欸」就出來了，真的火大了髒字也跟著出來，睏了懶了就少打幾個字。\n示範（「看到的」那行是程式寫的，下面三行是我寫的）：'


export const POKED_IN = /：（(?!回覆)[^（）我「」\n]{1,8}?你[^（）「」\n]{0,12}）[ \t]*$/m 


const PERFORM = /整個?活|整[點点]活|來點活|来点活|笑話|笑话|段子|表演/
export function performAsked(text) {
  const s = String(text ?? ''), i = s.lastIndexOf('（叫你）：')
  if (i < 0) return false
  const rest = s.slice(i), end = rest.search(/\n(?:（|\[\d+\] )/)
  return PERFORM.test(end < 0 ? rest : rest.slice(0, end))
}

































const BEATS_MANY = '。我在群裡打字是水群那種糙的大白話：想到什麼打什麼，懶得打全就只打半句；長短沒個準，多半一兩個字、三五個字就回完了，真有事要講才一口氣打一長串；一句只講一個意思，講完就停。用的都是嘴上真的會講的字，講得糙、講得白，像隨手敲的。', BEATS_ONE = '：一句就好，像群裡隨手打的一則。'













const READ_HEAD = '（我在群裡就是這群人裡的一個，跟大家一樣隨手打字聊天：別人說一句，我就接他這句。群裡和貼吧樓中樓的人平常這樣接話，我也一樣：'
const READ_BODY = '我看一句話，先看說話的人跟我多熟，再看他這句是在幹嘛。\n天天跟我聊的自己人：他問我，我就直接答，是就是、不是就不是、不知道就說不知道；他叫我推薦、叫我選，我就給他一個；他逗我，我就逗回去；他抱怨、心情差，我先站他那邊；我不同意的，我就直說。\n群裡見過、還不熟的人：我就事論事，簡短回一句，答完就好。\n沒聊過的人：我客氣、簡短，他的情緒是他自己的事。\n酸我、抬槓、套我話的人：我照實講我的意思，講完就停。\n別人自己在聊的事是他們的事，我看看就好；有人叫我，我接叫我的那句。\n客套話聽聽就好；人家只回「嗯」「哦」「在忙」，就是不想聊了，我就停。\n拿不準他的意思，我就問他一句。\n叫我做事，我就去做；叫我整活、講笑話、講段子，我開口就是段子本身，講完就收。髒字留給我真的煩到不行、真的火大的時候：那時候我就真的罵，帶髒字的那種，開口就罵到他身上，罵他剛幹的那件事。說到自己，只說我自己做過、遇到的事；群裡別人做的、遇到的是他們的事。'
const READ_STEP1 = '一、掃到。開頭最後一行是「掃到：」，我接著寫幾個字：說話的人跟我多熟，這句是對誰說的、在接誰的哪句話，他這句是在幹嘛——問我、叫我做事、跟我講一件事、逗我、酸我、客套一句，還是他們自己在聊——就抓最要緊的那一點。他回的是我說過的哪一句，我就回頭把那句再看一遍：我那句是在跟誰說、說什麼。開頭是別的標籤，我就從第二行寫起。'


export function calledBy(text) {
  const lines = String(text ?? '').split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) { const m = /^(?:\[\d+\] )?(.+?)(?:（[^（）\n]*）)?（叫你）：/.exec(lines[i]); if (m) return m[1].trim() }
  return ''
}

export const otherAi = (name) => Boolean(name) && !String(name).startsWith('小雨') && (isAiName(name) || looksAi(name))

const calledLast = (text) => {
  const s = String(text ?? ''), i = s.lastIndexOf('（叫你）：')
  if (i < 0) return ''
  const rest = s.slice(i + '（叫你）：'.length), end = rest.search(/\n(?:（|\[\d+\] )/)
  return (end < 0 ? rest : rest.slice(0, end)).replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '').trim()
}
const CORRECTED = /^[?？]|你自己[說说講讲]|我[說说]我|我是[說说]|那是你|是你[說说講讲要]的|不是我[說说講讲要]|[記记搞說说講讲弄][錯错]|[會会][錯错]意|我[問问]的是|你在[說说]什[麼么]|什[麼么]意思|往上翻/



const DENIED = /^[?？]+$|^我(?:又|才|根本)?[沒没]有?(?:[啊阿吧啦喔呀欸耶誒]*$|[戳說说講讲叫罵骂笑問问碰動动打吵鬧闹])|^[沒没]有?[啊阿吧啦喔呀欸耶誒]+$|^我?哪有|^才(?:[沒没]有|不是)|^不是我(?![要想])|^[誰谁][^\s？?]{1,3}你了|^我[什甚][麼么][時时]候[^\s，。]{1,8}?(?:的|過|过|了)[？?！!]*$/



export function deniedAsked(text) { return DENIED.test(calledLast(text)) }

export function correctedAsked(text) { return CORRECTED.test(calledLast(text)) }





export function calledOnly(text) {
  const s = String(text ?? '')
  if (!s.includes('（叫你）：')) return false
  const t = calledLast(s)
  return (t === '' || /晚晚|汀晚/.test(t)) && !t.replace(/@\S+|晚晚|汀晚|在[嗎吗]|在不在|人呢|出[來来]|[\s？?！!~～。.，,…啊阿呀欸呢]/g, '')
}




const SCOLD = /[罵骂](?:我|他|她|人|一下|兩句|两句|幾句|几句|一[個个頓顿]|[啊阿呀啦嘛]|[髒脏狠]|$|[！!～~])|帶髒字|带脏字|不夠[髒脏狠]|不够[髒脏狠]|[髒脏狠]一[點点]|再[髒脏狠]|攻擊力|攻击力/ 




const NOT_SCOLD = /(?:還|还|又|(?<![現现])在|一直|老是|總是|总是|鼻子|幹嘛|幹麻|干嘛|為什麼|为什么|爲什麼|憑什麼|凭什么|別|别|不要|不准)[罵骂][我他她人]?/g
const asksScold = (t) => SCOLD.test(String(t ?? '').replace(NOT_SCOLD, ' '))




const DARE = /有本事|有種[你妳就]|有种[你就]|敢不敢|[你妳]不敢|不敢吧|[你妳]敢[嗎吗不]|慫了|怂了|慫包|怂包|沒膽|没胆|不囂張|不嚣张|囂張[一點点給给]|嚣张[一点给]|把[你妳]配|要配[你妳]|我配[你妳]|[你妳]配我|配死|配了是|操[死爛烂]|服不服/ 
export function dareAsked(text) { return DARE.test(calledLast(text)) }



export function curseAsked(text) { return asksScold(calledLast(text)) }
export function scoldAsked(text) { const t = calledLast(text); return asksScold(t) || DARE.test(t) }



const PLAY_FIGHT = /吵架(?:看看|[給给]|[啊阿呀吧嘛]|$|[\s！!～~])|吵一架|吵起[來来]|快[點点]?吵|[開开]吵|吵[給给]|[對对互][罵骂]|[鬥斗]嘴/, PLAY_CUE = /[你妳](?:們|们|倆|俩|兩個|两个|跟|和)|快[點点]?|[給给]我|看看|跟[^\s，。]{1,8}吵/, PLAY_ASKING = /[在又]吵|吵[什啥完過过了]/
const PLAY_CHAT = /看[你妳]們?[倆俩兩两]?[個个]?聊|聊天?[給给]我看|[你妳]們?[倆俩兩两][個个]?聊|[你妳][們们]聊[你妳][們们]的/

const PLAY_DO = /[學学][^\s，。！？]{1,5}叫|演一[段下個个]|[來来]一?段|[誇夸]我一?[句下]|[誇夸]一[句下]/
export function playKind(text) {
  const t = calledLast(text)
  if (!t) return ''
  return PLAY_FIGHT.test(t) && PLAY_CUE.test(t) && !PLAY_ASKING.test(t) ? 'fight' : PLAY_CHAT.test(t) ? 'chat' : PLAY_DO.test(t) ? 'do' : ''
}


export const dareSaid = (said) => DARE.test(String(said ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, ''))
export const scoldSaid = (said) => { const t = String(said ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, ''); return asksScold(t) || DARE.test(t) }

export const curseSaid = (said) => asksScold(String(said ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, ''))


const ROAST = /傻逼|傻B|傻b|煞筆|煞笔|(?<![A-Za-z])sb(?![A-Za-z])|SB|大傻|白癡|白痴|笨蛋|蠢|廢物|废物|垃圾|滾|滚|有病|腦子|脑子|菜狗|欠揍|欠罵|欠骂|找罵|找骂|孬種|沒別的詞|没别的词|攻擊[力性行]|攻击[力性行]/
export const roastedHer = (text) => ROAST.test(calledLast(text))

export const roastSaid = (said) => ROAST.test(String(said ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, ''))

const isScoldDemo = (d) => /激我罵他|討罵|要我罵/.test(String(d.scan ?? ''))




export const BOLD_WAY = [/被說笨、被罵了[^；]*；/, /叫我罵、激我罵[^。]*。/].map((re) => re.exec(FUN_REST)?.[0] ?? '').join('')
export function boldPairs(rand = Math.random) {
  const quoted = (s) => /「([\s\S]+)」/.exec(String(s ?? ''))?.[1] ?? String(s ?? '')
  const pool = [...FUN_CURSE], curse = []
  while (curse.length < SCOLD_PICK.curse && pool.length) curse.push(pool.splice(Math.floor(rand() * pool.length), 1)[0])
  return [...FUN_DEMOS.filter((d) => d.dare || isScoldDemo(d)).map((d) => `「${quoted(d.see)}」→「${d.say}」`), ...curse.map(([heard, said]) => `「${heard}」→「${said}」`)]
}


export const beforeTurns = (text) => (correctedAsked(text) || deniedAsked(text) ? 5 : 3)










export function groupActNote({ localOnly = false, rand = Math.random, poked = false, perform = false, corrected = false, denied = false, oneBeat = false, fish = false, scold = false, play = '', roast = false, dare = false, curse = false } = {}) {
  
  if (localOnly) return ACT_NOTE.slice(0, ACT_NOTE.indexOf('\n示範（')) + ACT_NOTE.slice(ACT_NOTE.indexOf('\n要查東西、動手做事'))
  const fixing = corrected || denied, one = oneBeat && !perform && !fixing && !curse 
  const pick = (list, n) => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a.slice(0, n) }
  
  const drawn = new Map(), draw = (w) => { if (!drawn.has(w)) drawn.set(w, pick(FUN_MEMES.find(([x]) => x === w)[1], 99)); const left = drawn.get(w); return left.length > 1 ? left.shift() : left[0] }
  
  const pokes = FUN_DEMOS.filter((d) => d.poke), pokeSet = poked ? [...pick(pokes.filter((d) => !d.fedUp), FUN_PICK.pokes), ...pokes.filter((d) => d.fedUp)] : []
  const fixSet = fixing ? pick(FUN_DEMOS.filter((d) => (denied ? d.deny : d.fix)), FUN_PICK.fixes) : []
  
  
  
  
  
  
  
  const playSet = play ? ['fight', 'chat', 'do'].flatMap((kind) => pick(FUN_DEMOS.filter((d) => d.play === kind), kind === 'do' ? 2 : 1)) : []
  const scoldSet = scold || play === 'fight' ? FUN_DEMOS.filter(isScoldDemo) : [], anchored = (d) => scoldSet.includes(d)
  const dareSet = dare ? FUN_DEMOS.filter((d) => d.dare) : [] 
  const anchors = [...pokeSet, ...(perform ? FUN_DEMOS.filter((d) => d.perform) : []), ...fixSet, ...scoldSet, ...playSet, ...dareSet].map((d) => (d.memeOf ? { ...d, say: draw(d.memeOf) } : d))
  const fixed = FUN_DEMOS.filter((d) => d.fixed), memeDemos = pick(FUN_DEMOS.filter((d) => d.meme && !anchored(d)), Math.min(FUN_PICK.memeDemos, Math.max(0, FUN_PICK.demos - fixed.length - Math.max(anchors.length, FUN_PICK.plainDemos))) /* 公開版省略內部註記 */), plainDemos = [...anchors, ...pick(FUN_DEMOS.filter((d) => d.plain && !d.poke && !d.perform), Math.max(0, FUN_PICK.plainDemos - anchors.length))]
  const rest = pick(FUN_DEMOS.filter((d) => !d.fixed && !d.meme && !d.plain && !d.poke && !d.perform && !d.fix && !d.deny && !d.play && !d.dare && !anchored(d)), Math.max(0, FUN_PICK.demos - fixed.length - memeDemos.length - plainDemos.length))
  
  
  const last = play ? [...playSet, ...(play === 'fight' ? scoldSet : [])] : dareSet 
  const demos = [...pick([...fixed, ...memeDemos, ...plainDemos, ...rest].filter((d) => !last.includes(d)), FUN_PICK.demos - last.length), ...last]
  const moves = FUN_MOVES.map(([name, how, ex]) => `${name}——${how}（${pick(ex, FUN_PICK.examples).map((e) => `「${e}」`).join('')}）；`)
  
  
  const row = (w) => FUN_MEMES.find(([x]) => x === w), forced = [poked && row(POKE_ROW), perform && row(JOKE_ROW)].filter(Boolean)
  const pool = FUN_MEMES.filter((r) => !forced.includes(r) && r[0] !== JOKE_ROW), daily = pick(pool.filter(([w]) => FUN_DAILY.includes(w)), FUN_PICK.daily)
  const rows = [...forced, ...pick([...daily, ...pick(pool.filter((r) => !daily.includes(r)), FUN_PICK.memes - forced.length - daily.length)], FUN_PICK.memes)]
  
  const memes = ['梗庫（碰到這種情況，嘴邊先冒出來的；對得上才用）：', ...rows.map(([when, list]) => `${when}：${pick(list, when === JOKE_ROW ? FUN_PICK.jokes : FUN_PICK.memeEach).map((m) => `「${m}」`).join('')}`)]
  const show = (d) => `看到的：${d.see}。\n掃到：${d.scan}\n感覺：${d.feel}\n心裡話：${one ? d.say.trim().split(/\s+/)[0] : d.say}${d.act ? `\n做：${d.act}` : ''}`
  const shown = demos.map(show)
  const chat = pick(FUN_CHAT, FUN_PICK.chat).map(([a, b]) => `「${a}」→「${b}」`)
  
  
  const roasts = () => (scold || roast || play === 'fight' ? ['這批有人在嗆我、罵我、激我罵。真人互嗆、罵人的時候是這樣講的（群裡、網上的原話）：', ...[...pick(FUN_CURSE, SCOLD_PICK.curse), ...pick(FUN_SCOLD, SCOLD_PICK.banter)].map(([a, b]) => `「${a}」→「${b}」`)] : [])
  
  if (fish && !perform) {
    const steps = FUN_REST.slice(FUN_REST.indexOf('一、掃到。')).replace(/一、掃到。[^\n]*/, READ_STEP1).replace(BEATS_MANY, one ? BEATS_ONE : BEATS_MANY)
    return `${[READ_HEAD, ...chat, `${READ_BODY}\n${FLASH_METHOD}\n${steps}`, ...pick([...fixed, ...plainDemos], FUN_PICK.demos).map(show), ...roasts()].join('\n')}\n${ACT_NOTE.slice(ACT_NOTE.indexOf('要查東西、動手做事'))}`
  }
  
  
  return `${[FUN_HEAD, ...chat, FUN_PLAY, ...moves, ...memes, (one ? FUN_REST.replace(BEATS_MANY, BEATS_ONE) : FUN_REST).replace('\n一、掃到。', `\n${FLASH_METHOD}\n一、掃到。`), ...shown, ...roasts()].join('\n')}\n${ACT_NOTE.slice(ACT_NOTE.indexOf('要查東西、動手做事'))}`
}


export const PRAISED_HEAD = '我之前這樣回，星夢說讚（箭頭前面是別人那句，後面是我回的）：'
export function withPraised(note, lines = []) {
  const at = String(note ?? '').lastIndexOf('\n要查東西、動手做事')
  return !lines.length || at < 0 ? note : `${note.slice(0, at)}\n${PRAISED_HEAD}\n${lines.join('\n')}${note.slice(at)}`
}

export const GROUP_ACT_NOTE = groupActNote({ rand: () => 0 })




export const DM_ACT_NOTE = ACT_NOTE.replace('\n一、掃到。', `\n${FLASH_METHOD}\n一、掃到。`)



const DM_DARE_DEMOS = '看到的：小禾問「能把紙船摺得更小嗎」。\n想：試試看\n說出口：拿張小紙來'
export const DM_DARE_NOTE = DM_ACT_NOTE.replace('\n要查東西、動手做事', `\n${DM_DARE_DEMOS}\n要查東西、動手做事`)









const ASIDE_SLOT = ['心裡話寫完就輪到我開口，開口說的就是這一句。', '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：有人在跟我說話、問我、叫我，或我真有話想插，就是開口；別人在跟別人講、我只是在旁邊看到，多半是不開口。寫了開口，就輪到我開口，開口說的就是心裡話那一句。']

const LONE_SLOT = '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是程式叫我起來看一眼，還沒有人在跟我說話；真有話想主動跟他說就是開口，其他時候、或我剛傳過他還沒回，多半是不開口。寫了開口，就輪到我開口，開口說的就是心裡話那一句。'



const HOOK_SLOT = '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是我剛說完那句、後面還沒有人接話，程式讓我再看一眼；那句後面我自己還有想接著說的，就是開口，已經說完了就是不開口。寫了開口，就輪到我開口，開口說的就是心裡話那一句。'






const TELL_LINE = '寫了開口，再另起一行寫「跟他說：」，後面寫我傳給他的那一句：是對著他講的，像平常傳訊息給他那樣。'
const TELL_SLOT = `心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是程式叫我起來看一眼，還沒有人在跟我說話，心裡話是我自己在想的，他看不到；真有話想主動跟他說就是開口，其他時候、或我剛傳過他還沒回，多半是不開口。${TELL_LINE}`
const TELL_HOOK_SLOT = `心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是我剛說完那句、後面還沒有人接話，程式讓我再看一眼，心裡話是我自己在想的，他看不到；那句後面我自己還有想接著跟他說的，就是開口，已經說完了就是不開口。${TELL_LINE}`




const LATE_SLOT = '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是小弟把我交代的事做完、交回來了，群裡還沒有人接著說話；這件事是有人叫我找、我說過要給的，就是開口，心裡話就寫他要的那樣東西：他要一個我就給一個，網址、名字、數字照交回來的原樣抄，像平常在群裡貼東西那樣短，其餘的他問了我再說；是我自己想看的，就是不開口。寫了開口，就輪到我開口，開口說的就是心裡話那一句。'
const TELL_LATE_SLOT = `心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：現在是小弟把我交代的事做完、交回來了，他還沒有接著說話，心裡話是我自己在想的，他看不到；這件事是他叫我找、我說過要給他的，就是開口；是我自己想看的，就是不開口。${TELL_LINE}`

export const UNTOLD_FACT = '（你這一輪寫的是心裡話，沒有傳出去：現在沒有人在跟你說話，要傳給他的話寫在「跟他說：」後面；不傳就只寫（不說話）。）'




const POKE_SLOT = '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：這批是有人戳我，戳了就是在找我；想回他就是開口；想戳回去、或這下先不理他，就是不開口，要戳回去就另外寫一行「做：用 qq 的 send_poke 戳回去」。寫了開口，就輪到我開口，開口說的就是心裡話那一句。'








const FISH_SLOT = '心裡話寫完，另起一行寫「開口嗎：」，後面只寫「開口」或「不開口」：這批接我話的是別人家的 AI，不是星夢，也不是群裡的真人；他問我事、叫我做事，或我自己還有話要跟他說，就是開口；我們只是你一句我一句往下接、該說的已經說完了，就是不開口。寫了開口，就輪到我開口，開口說的就是心裡話那一句。'

export const pokedHeard = (heard) => /^[^：:\n]{1,40}[：:]\s*（[^（）我]{1,8}?你[^（）]{0,12}）$/.test(String(heard ?? '').trim())
const ASIDE_END = ['這一輪想安靜，就只寫一行（不說話）。', '寫了不開口，這一輪就到這裡。']






export const QUOTE_BUSY = 10
const QUOTE_SLOT = '心裡話寫完，另起一行寫「引用嗎：」，後面只寫「引用」或「不引用」：這個群現在好幾個人同時在講，我回的那則後面已經有別人的話、不引用就看不出我在回誰，就是引用；那則就是群裡最後一則、大家看得出我在接誰，就是不引用。寫完就輪到我開口，開口說的就是心裡話那一句。'


export function quoteAsk(text) {
  const s = String(text ?? ''), line = s.split('\n').findLast((l) => l.includes('（叫你）：')) ?? ''
  const no = /^\[(\d+)\] /.exec(line)?.[1] ?? '', others = Number(/（這 \d+ 分鐘群裡別人說了 (\d+) 則/.exec(s)?.[1] ?? 0)
  return no && others >= QUOTE_BUSY ? no : ''
}

export const actNote = (net = [], aside = false, base = ACT_NOTE) => {
  
  
  
  
  const slot = { lone: LONE_SLOT, hook: HOOK_SLOT, poke: POKE_SLOT, tell: TELL_SLOT, tellHook: TELL_HOOK_SLOT, late: LATE_SLOT, tellLate: TELL_LATE_SLOT, fish: FISH_SLOT }[aside]
  return slot ? base.replace(ASIDE_SLOT[0], slot).replace(...ASIDE_END) : aside === 'quote' ? base.replace(ASIDE_SLOT[0], QUOTE_SLOT) : aside ? base.replace(...ASIDE_SLOT).replace(...ASIDE_END) : base
}







const SAY_LABEL = '跟他[說说]|我?(?:就|直接|只)?(?:(?:跟|對|对|和)他[說说講讲]|回(?:覆|复)?他)|(?:就|直接|只)?(?:[說说講讲]|回(?:覆|复)?)'
const NOTE_LABEL = new RegExp(`^[ \\t]*(紙條|${SAY_LABEL})[：:][ \\t]*`, 'm')
const QUOTE_ONLY = /^[ \t]*(?:不引用|不用引用|引用)(?:[。.！!]|[，,][^\n]*)?[ \t]*$/
const HEAD_ECHO = /^[ \t]*(?![我你])[^\s「」：:，,。！!？?]{1,24}?(?:對[^\s「」：:，,。！!？?]{1,24}?|回我那句「[^」\n]*」)?說「[^」\n]*」[。.]?[ \t]*$/
const FORMAT_TALK = /「做[：:]」/
const THREAD_LINE = /^[ \t]*(?:這會兒|这会儿|現在|现在|剛剛|刚刚|剛才|刚才)的?[線线]是/

const DEMO_SEEN = new Set([...FUN_DEMOS.map((d) => `看到的：${d.see}。`), ...ACT_NOTE.split('\n').filter((l) => l.startsWith('看到的：'))])
const COPIED_NOTE = (l) => DEMO_SEEN.has(l.trim()) || l.trim() === PRAISED_HEAD || /^[ \t]*(?:要查東西、動手做事|示範（「看到的」那行是程式寫的)/.test(l)
export function splitVoice(raw) {
  
  
  
  
  const lines = String(raw ?? '').split('\n'), copied = lines.findIndex(COPIED_NOTE)
  if (copied >= 0) return splitVoice(lines.slice(0, copied).join('\n'))
  
  
  
  
  
  
  
  const LABELED = /^[ \t]*(?:我?想|感覺到?|感觉到?|掃到|扫到|看到的)[：:][ \t]*/
  const all = String(raw ?? '').trim().split('\n'), from = all.findIndex((l) => LABELED.test(l))
  if (from >= 0) {
    const stop = all.findIndex((l, i) => i > from && (new RegExp(`^[ \\t]*(?:心裡話|心里话|開口嗎|开口吗|開口|开口|引用[嗎吗]|紙條|${SAY_LABEL}|做)[：:]`).test(l) || SILENT.test(l.trim())))
    
    const to = /^[ \t]*(?:感覺到?|感觉到?)[：:]/.test(all[from]) ? from + 1 : stop < 0 ? all.length : stop
    const pondered = all.slice(from, to).map((l) => l.replace(LABELED, '')).join('\n').trim()
    const rest = splitVoice([...all.slice(0, from), ...all.slice(to)].join('\n'))
    return { ...rest, thought: [pondered, rest.thought].filter(Boolean).join('\n') }
  }
  
  
  
  const whole = String(raw ?? '').trim().replace(/^[ \t]*(?:心裡話|心里话)[：:][ \t]*/gm, '') /* 公開版省略內部註記 */, slot = /^[ \t]*(?:開口嗎|开口吗|開口|开口)[：:][ \t]*(不)?[^\n]*\n?/m.exec(whole) /* 公開版省略內部註記 */
  if (slot?.[1]) return { thought: whole.slice(0, slot.index).trim(), note: '（不說話）' }
  const text = slot ? (whole.slice(0, slot.index) + whole.slice(slot.index + slot[0].length)).trim() : whole, label = NOTE_LABEL.exec(text), cut = label ? label.index : -1
  
  
  if (cut >= 0) {
    
    const [first, ...rest] = text.slice(cut).replace(NOTE_LABEL, '').trim().split(/\n[ \t]*\n/)
    return { thought: text.slice(0, cut).trim(), note: [first.replace(new RegExp(NOTE_LABEL.source, 'gm'), ''), ...rest.flatMap((p) => p.split('\n')).filter((l) => DO_LINE.test(l))].join('\n').trim(), ...(/^跟他[說说]$/.test(label[1]) ? { told: true } : {}) }
  }
  
  if (text.split('\n').some((l) => /^[ \t]*[開开]口[。.！!]?[ \t]*$/.test(l))) return splitVoice(text.split('\n').filter((l) => !/^[ \t]*[開开]口[。.！!]?[ \t]*$/.test(l)).join('\n'))
  
  
  if (text.split('\n').some((l) => QUOTE_ONLY.test(l))) return splitVoice(text.split('\n').filter((l) => !QUOTE_ONLY.test(l)).join('\n'))
  
  
  
  if (text.split('\n').some((l) => HEAD_ECHO.test(l))) return splitVoice(text.split('\n').filter((l) => !HEAD_ECHO.test(l)).join('\n'))
  
  if (text.split('\n').some((l) => THREAD_LINE.test(l))) return splitVoice(text.split('\n').filter((l) => !THREAD_LINE.test(l)).join('\n'))
  
  
  if (text.split('\n').some((l) => FORMAT_TALK.test(l))) return splitVoice(text.split('\n').filter((l) => !FORMAT_TALK.test(l)).join('\n'))
  const last = text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? ''
  
  
  if (/^不[開开]口[。.！!]?$/.test(last)) return { thought: text.slice(0, text.lastIndexOf(last)).trim(), note: '（不說話）' }
  return SILENT.test(last) ? { thought: text.slice(0, text.lastIndexOf(last)).trim(), note: last } : { thought: '', note: text }
}







export const VOICE_LABEL = '心裡話：', MEANS_LABEL = '掃到：' 


export function splitMeaning(raw, means = false) {
  const text = String(raw ?? '').trim()
  if (!means) return { meaning: '', ...splitVoice(text) }
  const nl = text.indexOf('\n'), first = (nl < 0 ? text : text.slice(0, nl)).trim()
  if (!first || SILENT.test(first) || new RegExp(`^(?:心裡話|紙條|${SAY_LABEL}|開口嗎|做)[：:]`).test(first)) return { meaning: '', ...splitVoice(text) }
  const rest = nl < 0 ? '' : text.slice(nl + 1).trim()
  
  return { meaning: first, ...(rest ? splitVoice(rest) : { thought: '', note: '' }) }
}

export function toolsText(list = []) {
  return list.length ? `### 你能用的工具（想做什麼就在心裡寫出來，程式會照你寫的去用）\n${list.map((t) => `- ${t.name}：${String(t.description ?? '').replace(/\s+/g, ' ').trim()}`).join('\n')}` : ''
}

export function textOnly(msgs = []) {
  return msgs.map((m) => {
    if (m.role === 'tool') return { role: 'user', content: `（工具結果：${m.content}）` }
    if (m.role !== 'assistant') return m
    const did = (m.tool_calls ?? []).map((c) => `（我用了 ${c.function?.name ?? ''}：${c.function?.arguments ?? '{}'}）`)
    return { role: 'assistant', content: [m.content, ...did].filter(Boolean).join('\n') || '（想了一下）' }
  })
}







export const dropFakeUsed = (text) => String(text ?? '').split('\n').filter((l) => !/^\s*（我用了\s*[A-Za-z_]\w*\s*[：:][^\n]*）\s*$/.test(l)).join('\n').trim()




export function oneLineIfShort(said, draft, whole = SPLIT_WHOLE) {
  const lines = String(said ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
  const mine = String(draft ?? '').split('\n').map((x) => x.trim()).filter((x) => x && !/^做[：:]/.test(x))
  if (!(lines.length > 1 && mine.length <= 1)) return String(said ?? '')
  if ([...lines.join('').replace(/\s/g, '')].length <= whole) return lines.join(' ')
  
  
  
  return lines.join(/[，,]/.test(mine[0] ?? '') ? '，' : ' ')
}

export function actAsk(plan, used = []) {
  return `她剛在心裡想好、寫下的：\n${String(plan).trim()}\n\n${used.length ? `這一輪已經做過的（不要再做一次）：\n${used.map((u) => `- ${u.name} ${brief(u.name, u.args)}`).join('\n')}\n\n` : ''}照她寫的、還沒做的事叫工具（可以一次叫好幾個；參數照她寫的原話填，她沒寫的要求、數量、欄位都不要加；「寫紙條」「想一下」「回他」這種不用工具的事不要叫）。她寫要把話發到群裡、在某個群裡說的（像「發到群裡」「在示甲區回一則」「去群裡說一句」），叫 discord_say：to 填 group，她有寫是哪個群就把群名填進 group，text 填她要說的那段話。她寫的只是紙條、想法、要對這裡的人說的話（等一下會另外開口）、（不說話），或沒有要做的事，就不要叫工具，只回「沒有」。`
}





export function replySystem(dir = HOME_DIR, plain = false, draftInfo) {
  const persona = readHome(dir, 'persona/人設.md')
  const body = (plain ? dropScript(persona) : persona).replace(/^#\s*人設\s*/, '').trim()
  if (draftInfo) draftInfo.personaChars = body.length
  return `你的名字是汀晚，也有人叫你晚晚。\n${body}`
}


export function replyLines(chat = '') {
  return String(chat).split('\n').map((l) => l.trim()).map((l) => {
    const m = /^(\[[^\]]*\]\s*)?([^：:]{1,40})[：:]\s*(.*)$/.exec(l)
    if (!m) return /^（[^：:]*）$/.test(l) ? l : null
    const mine = m[2].trim() === '你'
    return `${m[1] ?? ''}${mine ? '汀晚(你)' : m[2].trim()} 说：${mine ? hideStickerNumbers(m[3]) : m[3]}`
  }).filter(Boolean)
}












const PLAIN_ASK = /^(幹嘛|幹啥|干嘛|干啥)$/
export function usedHints(mine = '', words = []) {
  const text = String(mine ?? '')
  
  const said = (w) => ([...w].length > 1 ? text.includes(w) : new RegExp(`(^|[^\\u4e00-\\u9fffA-Za-z0-9])${w}([^\\u4e00-\\u9fffA-Za-z0-9]|$)`).test(text))
  return [...new Set(words.map((w) => toTw(w)))].filter((w) => w && !PLAIN_ASK.test(w) && said(w))
}



const HAS_LINK = /https?:\/\/|[A-Za-z0-9-]+\.[A-Za-z]{2,}\/[^\s]/
export function needsRewording(note, used = [], again = []) {
  const mine = toTw(String(note ?? '').split('\n').filter((l) => !/^\s*做[：:]/.test(l)).join('\n'))
  return !HAS_LINK.test(mine) && (again.length > 0 || used.some((w) => w && mine.includes(toTw(w))))
}



const CLAUSE_CUT = /([，。；]+|—+|-{2,}|(?<=[一-鿿぀-ヿ！？!?~～…])[ 　\t]+(?=[一-鿿぀-ヿ]))/
const draftClauses = (note) => String(note ?? '').split('\n').filter((l) => !/^\s*做[：:]/.test(l)).flatMap((l) => l.split(CLAUSE_CUT).filter((_x, i) => i % 2 === 0)).map((x) => x.trim()).filter(Boolean)




export const PICK = { clauses: 3, chars: 25 }
export const longDraft = (note) => { const c = draftClauses(note); return c.length >= PICK.clauses || [...c.join('').replace(/[\p{P}\p{S}]/gu, '')].length >= PICK.chars }

export const speakMode = (note, used = [], again = []) => (needsRewording(note, used, again) ? 'reword' : longDraft(note) ? 'pick' : 'asIs')


const bareText = (s) => toTw(String(s ?? '')).replace(/[\s\p{P}\p{S}]/gu, '')
export const onlyHers = (said, draft) => {
  const d = bareText(draft)
  let from = 0
  for (const c of String(said ?? '').split(/\n|\s+/).map(bareText).filter(Boolean)) { const i = d.indexOf(c, from); if (i < 0) return false; from = i + c.length }
  return true
}




export function keepPicked(draft, said) {
  const lines = String(draft ?? '').split('\n').filter((l) => !/^\s*做[：:]/.test(l)).map((l) => { const p = l.split(CLAUSE_CUT), out = []; for (let i = 0; i < p.length; i += 2) if (bareText(p[i])) out.push({ text: p[i].trim(), sep: p[i + 1] ?? '' }); return out })
  const all = lines.flatMap((cs, n) => cs.map((c) => ({ ...c, n, bare: bareText(c.text) })))
  let pos = 0
  const kept = []
  for (const row of String(said ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const w = bareText(row)
    if (!w) continue
    let hit = false
    for (let s = pos; s < all.length && !hit; s += 1) {
      let cat = ''
      for (let e = s; e < all.length && cat.length < w.length; e += 1) { cat += all[e].bare; if (cat === w) { kept.push(...all.slice(s, e + 1)); pos = e + 1; hit = true } }
    }
    for (let s = pos; s < all.length && !hit; s += 1) if (all[s].bare.includes(w)) { kept.push({ ...all[s], text: row }); pos = s + 1; hit = true }
    if (!hit) return ''
  }
  
  return lines.map((_cs, n) => kept.filter((c) => c.n === n).map((c) => c.text + c.sep).join('').replace(/[，；—\-\s]+$/, '').trim()).filter(Boolean).join('\n')
}





export function keepHers(draft, said) {
  const hers = (s) => (onlyHers(s, draft) && keepPicked(draft, s)) || ''
  return hers(said) || hers(String(said ?? '').split('\n').filter((l) => hers(l)).join('\n'))
}






export function replyMessages(dir, { draftInfo, sampleSource, understood = false, dailyChat = false, chat = '', habits = [], group = false, who = '', target = '', note = '', thought = '', recall = '', known = '', results = [], sent = [], at = '', phrases: phrases0 = [], net: net0 = [], used = [], gist = false, samples = [], plain = false /* 公開版省略內部註記 */, pick = false, facts = '', tone = '', intent = '', lessons = [], ask = '', wakeCheck = '', restCheck = '', fixNote = '' } = {}) {
  
  if (draftInfo) draftInfo.personaChars = null
  const fresh = (list) => list.filter((w) => !used.includes(w) && !used.includes(toTw(w)))
  const phrases = fresh(phrases0), net = fresh(net0)
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  if (pick && !SILENT.test(note) && draftClauses(note).length) {
    const talk = [group ? '本輪群組訊息（發言人見每行標記）' : `與${who || '星夢'}的私訊紀錄`, at ? `当前时间：${at}` : '', ...replyLines(chat)].filter(Boolean).join('\n')
    return [{ role: 'system', content: REPLY.who }, { role: 'user', content: `${talk}\n\n${[one(target) ? `接話來源 ${who}｜原文：${one(target)}（本輪）` : '', `${REPLY.pickHead}\n${draftClauses(note).join('\n')}`, REPLY.pick, REPLY.end].filter(Boolean).join('\n')}` }]
  }
  const inner = one(String(thought).split('\n').filter((l) => !/^\s*做[：:]/.test(l)).join('\n')) 
  
  const plan = SILENT.test(note) ? '' : one(String(note).split('\n').filter((l) => !/^\s*做[：:]/.test(l)).map(dropDoTail).join('\n'))
  
  
  const did = [...results.map((r) => `${r.ago ?? ''}用了 ${r.name}，结果是「${one(r.text).slice(0, 800)}」`), ...sent.map((x) => `已经用 ${x.name} 传了「${one(hideStickerNumbers(x.text)).slice(0, 80)}」`)]
  
  
  const didLine = did.length ? `${results.some((r) => r.ago) ? '你最近做过的' : '你这一轮做了'}：${did.join('；')}` : '', late = !plan
  const extra = [one(recall) ? `你想起的：${one(recall)}` : '', one(known), late ? '' : didLine].filter(Boolean)
  const head = [extra.length ? `${extra.join('\n')}\n\n` : '', habits.length ? `表達習慣參考\n${habits.map(h => `- ${h.situation} → ${h.style}`).join('\n')}\n\n` : ''].join('')
  const body = [group ? '本輪群組訊息（發言人見每行標記）' : `與${who || '星夢'}的私訊紀錄`, at ? `当前时间：${at}` : '', ...replyLines(chat)].filter(Boolean).join('\n')
  
  
  const headingFacts = understood ? '你理解的情況：' : REPLY.facts
  if (understood) ask = ask.replace('你知道的情况',headingFacts.slice(0,-1))
  const lastNote = [fixNote, group ? [restCheck, ask].filter(Boolean).join('\n') : [wakeCheck, restCheck].filter(Boolean).join('\n') || ask].filter(Boolean).join('\n')
  const tail = [one(target) ? `接話來源 ${who}｜原文：${one(target)}（本輪）` : '', one(facts) ? `${headingFacts}${one(facts)}` : '', one(intent) ? `${REPLY.note}${one(intent)}` : '', late ? didLine : '', plan && inner && !gist ? `${REPLY.thought}${inner}` : '', plan ? `${inner && !gist ? REPLY.go : ''}${gist ? REPLY.gist : REPLY.note}${plan}` : '', plan ? (group ? REPLY.groupSay : REPLY.privateSay) : group ? REPLY.group : REPLY.private, REPLY.style, one(tone), dailyChat && !plan ? DAILY_CHAT : '', lessons.length ? `${REPLY.lessons}\n${lessons.map((x) => `- ${one(x)}`).join('\n')}` : '', plan && samples.length ? REPLY.like : '', `${net.length ? REPLY.slangNet.replace('{X}', [...phrases.slice(0, 2), ...net].join('、')) : phrases.length ? REPLY.slang.replace('{X}', phrases.join('、')) : ''}${used.length ? (plan ? REPLY.usedIn : REPLY.used).replace('{X}', used.slice(0, 4).map(hideStickerNumbers).join('」「')) : ''}` /* 公開版省略內部註記 */, lastNote ? REPLY.end.replace('回覆正文：', `${lastNote}\n回覆正文：`) : REPLY.end /* 公開版省略內部註記 */].filter(Boolean).join('\n')
  
  const labels = {sampleBot:'小雨（AI）',room:'本群真人',corpus:'真人語料包',bold:'示範'}
  const heading = sampleSource ? '群聊接話樣本（只看口氣和接法，內容跟現在無關）：' : REPLY.samples
  const examples = sampleSource ? samples.map(s=>labels[sampleSource(s)]+' '+s) : samples
  const real = samples.length ? heading+'\n'+examples.join('\n')+'\n\n' : ''
  return [{ role: 'system', content: gist ? REPLY.who : replySystem(dir, plain, draftInfo) }, { role: 'user', content: `${head}${real}${body}\n\n${tail}` }]
}









export function dropEcho(line) {
  const parts = String(line ?? '').split(/(\s+|[，,。；])/), out = []
  for (let i = 0; i < parts.length; i += 2) if (!/^([一-鿿]{1,4})就\1[吧唄呗啊了嘛啦喔哦呢]?$/.test(parts[i])) out.push(parts[i] + (parts[i + 1] ?? ''))
  const left = out.join('').replace(/^[\s，,。；]+|[\s，,；]+$/g, '').trim()
  return /^[了吧唄呗啊嘛啦喔哦呢的\s，,。；！!？?~～]*$/.test(left) ? '' : left
}









export const dropDoTail = (line) => String(line ?? '').replace(/\s+做[：:].*$/, '').replace(/([。！？!?；，,])\s*做[：:].*$/, '$1')
const THEN_LEAD = /(^|\s)那(?=(?:我|你|妳|您|他|她|咱|就|這|这|不|也|可|還|还|先|倒|得|要)\S{2,})/g
export const dropThen = (line) => String(line ?? '').replace(THEN_LEAD, '$1')
export function speechOnly(said, names = []) {
  const out = []
  
  for (let l of hideStickerNumbers(said).split('\n').map((x) => x.trim()).filter(Boolean)) {
    l = l.replace(SPEECH_PREFIX, '')
    
    l = dropDoTail(l)
    if (/^做[：:]/.test(l)) continue
    l = dropEcho(l) || l.replace(/\s+[了吧唄呗啊嘛啦喔哦呢的]$/, '') 
    const who = /^([^\s：:]{1,40})\s*[：:]/.exec(l)?.[1]
    if (who && names.includes(who)) continue
    
    
    l = l.replace(/[（(][^（）()]*[）)]|【[^【】]*】/g, '').replace(/\s{2,}/g, ' ').trim()
    
    
    l = l.replace(/<!\[CDATA\[|\]\]>|<\/?[A-Za-z_][\w:.-]*(?:\s+[\w:.-]+(?:=(?:"[^"]*"|'[^']*'|[^\s<>"']+))?)*\s*\/?>|<\/[A-Za-z_]*$/g, '').trim()
    if (!l) continue
    
    out.push(...l.split(/[，。；]+|—+|-{2,}/).map((x) => x.trim()).filter(Boolean))
  }
  return out.join('\n')
}






export const CURSE = /卧槽|臥槽|我操|操你|(?:^|[\s，,。！!？?、])操(?=$|[\s，,。！!？?、])|他妈|他媽|妈的|媽的|傻逼|傻B|傻b|煞笔|(?<![A-Za-z])sb(?![A-Za-z])|SB|尼玛|你妈|你媽|tmd|TMD|艹|屌|我靠|特么|特麼|狗东西|狗東西|滚蛋|滾蛋|贱人|賤人|靠北|靠杯|靠腰|靠夭|三小|雞掰|機掰|北七|(?:^|[\s，,。！!？?、…啊哇欸])幹(?![嘛麼麻啥什活掉得的了勁杯飯部練細])/


export const cursedWords = (text) => [...new Set((String(text ?? '').match(new RegExp(CURSE.source, 'g')) ?? []).map((w) => w.replace(/^[\s，,。！!？?、]+/, '')))]



export const ADMIT = /我不認|我認(?![得識识命])了?|認了|要我認|認輸|認栽|認命/
export const admitWords = (text) => [...new Set(String(text ?? '').match(new RegExp(ADMIT.source, 'g')) ?? [])]




export const STOCK = /我不[認认](?![得識识為为真同可])|我[認认](?![得識识為为真出可定同證证知成號号認认])了?|(?<![確确否辨默公體体承誤误])[認认]了|要我[認认]|[認认][輸输]|[認认]栽|[認认]命|[別别少][繞绕]|[繞绕][來来][繞绕]去/



const STOCK_OWN = new RegExp(`^(?:${STOCK.source})$`)
export const stockWords = (text, extra = []) => { const t = String(text ?? ''); return [...new Set([...(t.match(new RegExp(STOCK.source, 'g')) ?? []), ...extra.filter((w) => w && !STOCK_OWN.test(w) && t.includes(w))])] }

export const heavyOf = (words, heavy = []) => (words ?? []).filter((w) => heavy.includes(w) || STOCK_OWN.test(w))




export function keepCurse(said, draft, names = [], avoid = []) {
  if (!CURSE.test(String(draft ?? '')) || CURSE.test(String(said ?? '')) || SILENT.test(String(said ?? '').trim())) return said
  const d = avoid.filter(Boolean).reduce((s, w) => s.split(w).join(''), String(draft ?? ''))
  return speechOnly(d, names) || said
}


export function onlyHints(said, hints = [], note = '') {
  const parts = String(said ?? '').split(/\s+/).filter(Boolean)
  return parts.length > 0 && hints.length > 0 && parts.every((p) => hints.includes(p)) && !parts.some((p) => String(note).includes(p))
}










const SEEN_BY_HER = /（傳了 \d+|\[圖片\]|\[檔案|\[表情包/ 
const sayOf = (draft) => String(draft ?? '').split('\n').filter((l) => !/^\s*做[：:]/.test(l)).join('\n').trim() 
const helperPending = (u) => u?.name === 'helper' && /^小弟還在做/.test(String(u?.text ?? '')) 
export function mouthFreeRound({ samples = [], draft = '' } = {}) {
  const d = sayOf(draft)
  return Boolean(samples?.length) && Boolean(d) && !SILENT.test(d)
}




export const DODGE = /[這这](?:題|题|問題|问题|個問題|个问题)|不好答|[難难]答|你想[聽听]|你[說说]呢|你先[說说]|[問问][這这](?:個|个)?(?:幹嘛|干嘛)|有坑|挖坑|[還还]是[損损]/
export function dodgeRound({ group = false, samples = [], tools = 0, heard = '', draft = '' } = {}) {
  const d = sayOf(draft)
  return Boolean(group) && Boolean(samples?.length) && !(tools > 0) && Boolean(d) && !SILENT.test(d) && DODGE.test(d) && !CURSE.test(d) && !SEEN_BY_HER.test(String(heard ?? ''))
}










export function speakNote(draft = '', heard = '', tools = [], who = '他', think = '', sent = []) {
  const clip = (v, n) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }
  const tail = (v, n) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `…${t.slice(-n)}` : t }
  const d = sent.some((x) => sameSentence(x.text, draft)) ? '' : clip(draft, 300), h = clip(heard, 120), k = tail(think, 400), names = [...new Set(tools)]
  const inner = k ? `你剛才在心裡想：「${k}」${d ? `，最後寫了：「${d}」` : ''}。這些${who}都沒看到。` : d ? `你剛才在心裡寫了：「${d}」。這段${who}沒看到。` : `你剛才在心裡想的，${who}沒看到。`
  const out = sent.map((x) => `用 ${x.name} ${x.name === 'voice_say' ? '說了' : x.name === 'sing' ? '跟歌一起傳了' : x.group ? '發到群裡' : '傳了'}「${clip(hideStickerNumbers(x.text), 80)}」`)
  return `（${inner}${names.length ? `你這一輪用工具做的（${names.join('、')}）已經做了。` : ''}${out.length ? `這一輪你已經${out.join('、')}。` : ''}${h ? `${who}最後說的是「${h}」。` : ''}現在寫你要說出口的話，這次沒有工具；不想說就寫（不說話）。）`
}




const NO_GATE = async (draft) => draft 


export const RECENT_TOOLS = { ms: 10 * 60_000, max: 6 }

function gameAsk(send, limitMs, use) {
  let remaining = limitMs
  return async (body, opts = {}) => {
    const start = performance.now()
    if (remaining <= 0) throw new Error('本輪遊戲規劃已逾時')
    const timeoutMs = Math.max(1, Math.ceil(Math.min(remaining, 15_000, opts.timeoutMs ?? Infinity)))
    const controller = new AbortController()
    const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal
    let timer
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error('遊戲規劃逾時，本次未採用遲到的動作')
        controller.abort(err)
        reject(err)
      }, timeoutMs)
    })
    try {
      const reply = await Promise.race([send(body, { ...opts, use, signal, timeoutMs, deepseek: () => null }), expired])
      
      if (performance.now() - start >= timeoutMs) return { message: { content: '' }, finish: 'timeout' }
      return reply
    } catch (err) {
      if (opts.signal?.aborted) throw err
      if (controller.signal.aborted || err?.name === 'TimeoutError') return { message: { content: '' }, finish: 'timeout' }
      if (err?.emptyResponse) return { message: { content: '' }, finish: 'completed' }
      const status = err?.status
      const connection = err?.connectionFailed || err instanceof APIConnectionError || modelDisconnected(err)
      if (connection || status === 408 || status === 429 || (status >= 500 && status < 600)) {
        return { message: { content: '' }, finish: 'unavailable' }
      }
      throw err
    } finally {
      clearTimeout(timer)
      remaining -= performance.now() - start
    }
  }
}


const workbenchBrain = brain

export function createMind({ gamePlanMs = 0, allowedTool = null, ownerImpression = null, dailyChat = false, lastVia = () => '', publicOnly = false, wordOnce = () => false, groupSongs = () => null, conversations = null, pastCheck = null, ownerLine = null, originLine = null, groupAudience = null, echoes = null, replyLinks = null, moodObserver = null, selectSamples = null, restState = null, songState = null, unsentSong = null, mediaStatus = null, resume = null, dir = HOME_DIR, talkFile = TALK_FILE, actsFile = ACTS_FILE, eventsFile = EVENTS_FILE, contextFile = '' /* 公開版省略內部註記 */, openingFile = OPENING_FILE, memFile = MEMORIES_FILE, tools = () => [], helper = null, onLate = () => {}, lateTo = () => null, onAct = () => {}, mood = () => '', clock = () => '', chatNote = () => '', guide = () => '', toolOn = (name) => isOn(`tool:${name}`), afterTool = async () => '', beforeEnd = () => '', claim = async () => '', planner = () => false, reuseDraft = true, tidy = null /* 公開版省略內部註記 */, think = TEXT_THINK, audience = '', heardOf = (text, kind) => (kind === 'user' ? text.split('\n\n（')[0] : ''), spoke = null /* 公開版省略內部註記 */, gate = NO_GATE, history = null, chatKind = (kind) => kind === 'user', layered = () => false, speakFrame = null, arch = () => '' /* 公開版省略內部註記 */, fast = () => isOn('mech:fast') /* 公開版省略內部註記 */,chatLines = null /* 公開版省略內部註記 */, maiFrame = null /* 公開版省略內部註記 */, memory = null /* 公開版省略內部註記 */, pending = null /* 公開版省略內部註記 */, memeBoard = null /* 公開版省略內部註記 */, callback = null /* 公開版省略內部註記 */, handExtra = () => [] /* 公開版省略內部註記 */,acting = () => false,script = () => true /* 公開版省略內部註記 */, draftSay = () => true /* 公開版省略內部註記 */, stock = () => isOn('mech:stock') /* 公開版省略內部註記 */, echoAgain = () => !isOn('mech:echoasis') /* 公開版省略內部註記 */, noCopy = () => isOn('mech:nocopy') /* 公開版省略內部註記 */,
  turnAsk = ask => ask, quoteCheck = null, resolveBrain: brain = workbenchBrain, mindRounds = () => setting('mindRounds'),
  ownerEvent = null, eventStats = null, 
  ownerRecent = null, 
  boldBack = () => isOn('mech:bold'), boldAsked = () => isOn('mech:curse') /* 公開版省略內部註記 */, dodgeSay = () => true /* 公開版省略內部註記 */, fishOf = otherAi /* 公開版省略內部註記 */, opening = async () => '', net = () => [] /* 公開版省略內部註記 */, oneBeat = () => false /* 公開版省略內部註記 */, praised = () => (dir === HOME_DIR && isOn('mech:praise') ? praisedLines(PRAISE.show) : []) /* 公開版省略內部註記 */, leftAll = () => isOn('mech:groupleft') /* 公開版省略內部註記 */, againOk = () => isOn('mech:replyagain') /* 公開版省略內部註記 */, ask = askModel, see: attach = viewParts, now = () => Date.now(), log = (...a) => console.log('[xiaxi-bridge]', ...a) } = {}) {
  const handlers = new Set()
  const jobs = []
  let busy = false
  let lastAnswer = 0
  
  const sameText = (a, b) => Boolean(a?.plain && b?.plain && a.via === b.via && a.account === b.account && (!dailyChat || Boolean(a.inVoice) === Boolean(b.inVoice)))
  
  const isDaily = (kind, proactive, arrival) => dailyChat && !current.shared && !publicOnly && !current.spoken &&
    !arrival?.inVoice && Boolean(audience || kind === 'user' || proactive)
  
  function joinChat(arrival) {
    if (current.casual || audience || !isDaily('user', false, arrival)) return ''
    current.casual = true
    return '\n\n' + DAILY_CHAT
  }
  
  function drainInbox(sid) {
    alive(sid)
    return { more: current.inbox.splice(0), arrivals: current.arrivals.splice(0) }
  }
  
  const retired = new Set()
  
  const alive = sid => { if (retired.has(sid)) throw new Error('群組這一輪已逾時') }
  let current = null 
  const unseen = new Map()
  
  function takePictures(room, text) {
    const saved = unseen.get(room)
    if (!saved || !batchLines(text).some(l => l.id)) return []
    unseen.delete(room)
    const time = now()
    return saved.filter(p => p.until > time).map(({ until, ...source }) => source)
  }
  
  function savePictures(room, seen) {
    if (!isRoom(room) || room !== lessonPlace()) return
    const time = now()
    for (const [key, saved] of unseen) {
      const live = saved.filter(p => p.until > time)
      if (live.length) unseen.set(key, live)
      else unseen.delete(key)
    }
    
    const pics = new Map((unseen.get(room) ?? []).map(p => [p.path, p]))
    for (const text of seen) for (const p of missedPictures(text)) {
      pics.delete(p.path)
      pics.set(p.path, { ...p, until: time + 180_000 })
    }
    if (pics.size) unseen.set(room, [...pics.values()].slice(-VIEW.max))
  }
  
  
  
  
  
  
  const endTurn = (sid) => {
    if (retired.delete(sid)) return
    const { more: left, arrivals } = drainInbox(sid)
    const seen = audience && !leftAll() ? left.filter((t) => !leftAddressed(t)) : []
    if (seen.length) savePictures(current.pictureRoom, seen)
    current = null
    for (const t of seen) emit(sid, 'user/message', { content: [{ type: 'text', text: t }], source: { kind: 'user' } })
    if (seen.length) log('群組插進來的話沒人找她，記成看過了、沒另開一輪：', seen.flatMap((t) => batchLines(t).filter((l) => l.id).map((l) => `${l.speaker}：${l.text}`)).join(' ／ ').slice(0, 160))
    emit(sid, 'turn/end')
    const next = left.filter((t) => !seen.includes(t))
    
    
    if (next.length) {
      const at = jobs.findIndex((j) => !j.left)
      jobs.splice(at < 0 ? jobs.length : at, 0, ...next.map((t, i) => ({
        sid, text: t.replace(STEER_NOTE, ''), kind: 'user', left: true, arrival: audience ? undefined : arrivals[i],
      })))
    }
  }
  let windowAt = 0
  const sticky = { from: 0 } 
  
  const lessonsFile = lessonsFileOf(dir)
  
  const lessonPlace = () => audience ? lateTo()?.room || '' : null
  const lessonsOf = (words, priority = []) => {
    const place = lessonPlace()
    const rows = rewriteRows(words, priority, { file: lessonsFile, place })
    const lessons = rows.map(x => lessonLine(x, { place })).filter(Boolean)
    return lessons.length ? { lessons } : {}
  }
  
  
  
  
  
  const hisWord = (w, heard = '') => { const b = heardBare(toTw(String(w ?? ''))); return Boolean(b) && !STOCK_OWN.test(String(w)) && !correcting(heard) && heardBare(toTw(String(heard ?? ''))).includes(b) }

  
  function emit(sid, type, data = {}) {
    if (retired.has(sid)) return
    
    if (current?.sid === sid && type === 'user/message' && data.source?.requestId) {
      current.replyAccount = qqAccount(data.source.via, data.source.account)
    }
    
    if (current?.sid === sid && current.wikiRead) {
      if (type === 'tool/call') data = { ...data, arguments: '{}' }
      if (type === 'tool/result') data = { message: { toolCallId: data.message.toolCallId, content: [{ type: 'text', text: '（本輪讀過 Wiki 原料，未記錄工具內容。）' }], isError: data.message.isError } }
      if (type === 'assistant/message' && data.inner) data = { inner: true, stage: data.stage, usage: data.usage, message: { id: data.message.id, content: [] } }
      if (type === 'mind/stage') data = { stage: data.stage, arch: data.arch }
    }
    const event = { type, time: now(), data }
    for (const fn of [...handlers]) { try { fn({ header: { id: sid } }, event) } catch (err) { log('新腦事件處理出錯：', String(err?.message ?? err).slice(0, 120)) } }
    if (type === 'turn/start' || !eventsFile) return
    try { fs.mkdirSync(path.dirname(eventsFile), { recursive: true }); fs.appendFileSync(eventsFile, `${JSON.stringify({ sid, ...event })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
  }
  
  
  function noteCheck(sid, check, ms = 0) {
    if (!eventsFile) return
    try { fs.appendFileSync(eventsFile, `${JSON.stringify({ sid, type: 'mind/check', time: now(), data: { check, ms } })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
  }
  
  if (contextFile) brainKeep = true
  
  
  
  
  
  
  const impressionLine = kind => {
    const text = !audience && kind === 'user' && current?.casual && !current.shared && !publicOnly ? ownerImpression?.() : ''
    return text ? '\n\n（你先前對星夢的認識）' + text : ''
  }
  const selectStyle=arguments[0]?.selectStyle
  const boardGiven = pending
  const episodeSource = arguments[0]?.episode
  const selfSource = arguments[0]?.selfEvidence
  
  function selfEvidence(request) {
    const turn=current, room=request.room
    const allowed=()=>audience && turn===current && current?.casual && !current.shared && !current.spoken &&
      !publicOnly && !current.inbox.length && !current.pics.length && room===lessonPlace()
    if (!selfSource || !allowed() || request.visible.length>24000) return
    const source=selfSource(request)
    if (request.manual && source?.mentions) return {...source,valid:(at,pass)=>allowed() && source.valid(at,pass)}
    if (source?.text && source.text.length<=100) return {...source,valid:pass=>allowed() && source.valid(pass)}
  }
  
  function episode(kind,said,visible) {
    const lead=current?.lead ?? current?.arrival
    if (!audience && (lead?.plain!==true || lead.inVoice)) return ''
    if (!episodeSource || !current?.casual || current.shared || current.spoken || publicOnly ||
        (!audience && kind!=='user') || current.inbox?.length || current.pics?.length || visible.length>24000) return ''
    try {
      const fact=episodeSource({said,visible,eventKey:lead?.eventKey})
      return typeof fact==='string' && fact.length<=100 && !visible.includes(fact) ? fact : ''
    } catch { return '' }
  }
  const toolFacts = arguments[0]?.toolFacts ?? (() => isOn('mech:toolfacts'))
  
  const publicAct = a => {
    if (a.name === 'sticker') return false
    if (a.name !== 'qq') return true
    let action = a.action
    if (!action) {
      try { action = JSON.parse(a.what)?.action }
      catch { action = /^\s*\{\s*"action"\s*:\s*"(\w+)"/.exec(a.what)?.[1] }
    }
    return typeof action === 'string' && action && !action.includes('_custom_face')
  }
  
  const visibleActs = restricted => {
    const acts = readRows(actsFile)
    if (!restricted) return acts
    const rows = acts.filter(outsideWiki)
    return audience ? rows : rows.filter(publicAct).map(a => ({...a, what:hideStickerNotes(a.what), got:hideStickerNotes(a.got)}))
  }
  
  const visibleTalk = restricted => {
    const rows = readRows(talkFile)
    return restricted && !audience ? withoutStickerNotes(rows) : rows
  }
  const actsFact = () => {
    if (!toolFacts()) return ''
    try {
      const rows = visibleActs(publicOnly || audience || current?.spoken || current?.shared)
      return recentActsFact({ acts: current?.hidePastAu ? rows.filter(r => r?.name !== 'au') : rows, now: now() })
    } catch { return '' }
  }
  if (!audience) pending = async (kind, said) => withRecentActs(await boardGiven?.(current?.shared || publicOnly ? 'game' : kind, said, Boolean(current?.shared || publicOnly)), actsFact()) + impressionLine(kind)
  
  function noteAct(name, what, got, extra = {}) {
    if (!actsFile || (NOT_ACTS.has(name) && !extra.group)) return
    const flat = String(got ?? '').replace(/\s+/g, ' ').trim()
    try { fs.mkdirSync(path.dirname(actsFile), { recursive: true }); fs.appendFileSync(actsFile, `${JSON.stringify({ at: now(), name, what, got: flat.length > 300 ? `${flat.slice(0, 300)}…` : flat, ...extra })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
  }

  
  
  
  
  function decorate(text, full = true, chat = false, talk = true, memo = true) {
    const rules = full && memo ? readHome(dir, RULES_NOTE) : ''
    
    
    return [text, `【現在 ${clockStamp(new Date(now()))}${clock() ? `｜${clock()}` : ''}】${full ? mood() : ''}`, full && chat ? chatNote() : '', rules ? `（你自己寫的 ${RULES_NOTE}：\n${rules}\n）` : '', full && talk ? guide(text) : ''].filter(Boolean).join('\n\n')
  }

  
  
  
  
  
  
  
  const helperTool = {
    name: 'helper',
    description: '派小弟（DSH）去做你自己的工具做不到的事' + (audience ? '。群組這邊派的小弟看不到星夢的螢幕、不能操作桌面、不能執行指令、不能讀寫檔案' : '') + '。task 寫清楚要它做什麼。小弟適合耗時、多步的工作。' + (audience ? '群組小弟不收本機檔案、不翻舊任務或滑登入動態。' : '私訊的檔案路徑可以放 files。') + '它只會照實交回原始材料（原文、畫面裡有什麼、字幕），不寫感想。一分鐘內做完就直接交回；做比較久、或星夢在這中間傳話來，會先回「還在做」，做完另外叫你看。',
    parameters: { type: 'object', properties: { task: { type: 'string', minLength: 1, description: '要小弟做什麼。' }, ...(audience ? {} : { files: { type: 'array', items: { type: 'string' }, description: '要看、要聽的檔案路徑，照給你的抄。' } }) }, required: ['task'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.note }] },
    async execute(args = {}) {
      const task = String(args.task ?? '').trim()
      if (!task) return { ok: false, note: '要寫 task：要小弟做什麼。' }
      if (!helper) return { ok: false, note: '小弟沒開（DSH 那邊沒接上）。' }
      const files = (Array.isArray(args.files) ? args.files : []).map(String).slice(0, 10)
      
      const error = audience && groupTaskError(task, files)
      if (error) return { ok: false, note: error }
      const ahead = helper.pending?.() ?? []
      const queued = ahead.length ? `（這件排在小弟手上 ${ahead.length} 件後面，最早的是 ${Math.max(0, Math.round((now() - ahead[0].at) / 60_000))} 分鐘前交代的${!audience && ahead[0].task ? `「${String(ahead[0].task).slice(0, 40)}」` : ''}）` : ''
      const job = helper.ask(task, files)
      const turn = current
      
      
      const back = lateTo()
      
      
      const forWhom = /^([^：:\n]{1,40})[：:]\s*([\s\S]*)$/.exec(audience ? String(turn?.heard ?? '').trim() : ''), heardThen = String(forWhom ? forWhom[2] : turn?.heard ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/@你\s*/g, '').replace(/[「」\s]+/g, ' ').trim().slice(0, 40)
      const asked = heardThen ? `（你派小弟的時候${forWhom ? `在回的是${forWhom[1].trim()}那句` : '他說的是'}「${heardThen}」。）` : ''
      let timer
      const waits = [job.then((rep) => ({ rep })), new Promise((r) => { timer = setTimeout(r, setting('helperWaitSec') * 1000); timer.unref?.() })]
      if (turn) waits.push(new Promise((r) => { turn.poke = r; if (turn.inbox.length) r() }))
      const first = await Promise.race(waits)
      clearTimeout(timer)
      if (turn) turn.poke = () => {}
      if (first?.rep) return { ok: true, note: first.rep }
      
      job.then((rep) => { noteAct('helper', task, rep, { late: true }); onLate(`（小弟做完你交代的「${task.slice(0, 80)}」了，交回來的是：\n${rep}\n）${asked}`, back) }).catch(() => {})
      return { ok: true, note: `小弟還在做，做完會叫你看。${queued}` }
    },
  }

  
  async function checked(sid, draft) {
    alive(sid)
    let out = draft
    const t0 = now()
    try { out = String(await gate(draft, current?.heard ?? '') ?? '').trim() || draft } catch { /* 公開版省略內部註記 */ }
    alive(sid)
    if (out !== draft) emit(sid, 'mind/gate', { before: draft, after: out })
    else if (gate !== NO_GATE && isOn('mech:gate')) noteCheck(sid, 'gate', now() - t0)
    return out
  }

  
  const heldSay = (name, args) => Boolean(current?.layers) && name === 'discord_say' && Boolean(audience || !(args?.to === 'group' || String(args?.group ?? '').trim()))
  
  
  
  
  const recentUsed = []
  const placeNow = () => String(lateTo()?.place ?? '')
  const recentResults = () => {
    const w = placeNow(), t = now() - RECENT_TOOLS.ms
    const hide = !audience && (publicOnly || current?.shared || current?.spoken)
    return recentUsed.filter(u => u.where === w && u.at >= t && (!hide || publicAct(u))).slice(-RECENT_TOOLS.max).map(u => {
      const m = Math.round((now() - u.at) / 60_000)
      return { name:u.name, text:hide ? hideStickerNotes(u.text) : u.text, ago:m < 1 ? '刚才' : `${m} 分钟前` }
    })
  }

  
  const look = (text) => see(text, { brain: brain().name })
  
  function see(text, options) {
    const recentPhoto = current.recentPhoto
    current.recentPhoto = null
    current.openedView = true
    if (typeof recentPhoto==='function' && !current.shared && !publicOnly)
      options = {...options, recentPhoto:()=>recentPhoto(audience ? lessonPlace() : 'dm')}
    const room = current.pictureRoom
    if (!isRoom(room)) return attach(text, options)
    const opening = !current.looked && room === lessonPlace()
    
    if (opening && current.quoteBatch?.length && !current.shared && !publicOnly)
      options = {...options, quoteBatch:current.quoteBatch.filter(x=>x.room===room)}
    current.quoteBatch = null
    const carry = opening ? takePictures(room, text) : []
    const prioritySticker = opening && current.prioritySticker
    current.looked = true
    return attach(text, { ...options, group: true, carry, ...(prioritySticker && { prioritySticker }) })
  }

  async function runTool(sid, call, byName, used, privateMai = false, groupRoom = null, songLookup = false, onDuplicate) {
    alive(sid)
    const name = call.function?.name ?? ''
    let args = {}
    try { args = JSON.parse(call.function?.arguments || '{}') } catch { /* 公開版省略內部註記 */ }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {}
    emit(sid, 'tool/call', { name, arguments: call.function?.arguments ?? '{}', callId: call.id })
    
    let proof
    if (name==='qq' && String(args.action)==='add_custom_face') {
      const file = String(args.params?.file ?? '').trim()
      
      const url = /^https:\/\//.test(file)
      if (!url && file) proof = current?.seenImages?.get(fileKey(file))
      if (current?.mediaMissing || (!url && !proof)) {
        const reason = '這輪尚未成功看到這張原圖，沒有收藏。'
        emit(sid,'tool/result',{message:{toolCallId:call.id,content:[{type:'text',text:reason}],isError:true}})
        return reason
      }
    }
    
    const protectedReads = privateMai ? used.filter(u => u.allow) : []
    const allow = protectedReads.length ? room => protectedReads.every(u => u.allow(room)) : null
    if (allow && name === 'qq' && ['send_qzone_msg', 'comment_qzone'].includes(String(args.action))) {
      const reason = '這一輪已讀取私訊收件，無法在 QQ 空間發文或留言。'
      emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: reason }], isError: true } })
      return reason
    }
    
    
    if (heldSay(name, args)) {
      const held = `（這句沒傳出去：現在是在心裡想的那段，要對${audience || '他'}說的話等一下開口時再寫。）`
      emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: held }], isError: true } })
      return held
    }
    
    
    
    
    const songStatus = name === 'sing' && args.action === 'status'
    const lastStatus = songStatus && used.findLast(u => u.name === 'sing' && u.args.action === 'status')
    const readAgain = (name === 'au' && args.do !== 'chat') || songStatus || (name === 'my_files' && ['read', 'list'].includes(args.action)) || (name === 'wiki_open' && args.action !== 'record') || (name === 'people' && args.action === 'look') ||
      (name === 'read_web_page' && args.from == null) 
    
    const videoSearch = name === 'bili' && args.action === 'search'
    const findsVideo = videoSearch || name === 'web_search' || name === 'news' 
    
    
    const videosOnly = Boolean(name === 'web_search' && groupRoom && songLookup)
    if (name === 'web_search') args.q = webQuery(args, privateMai)
    
    const check = name === 'sing' && args.action === 'check'
    const stopped = check ? used.findLastIndex(u => u.name === 'sing' && u.args.action === 'stop' && !u.isError) : -1
    
    const lastChange = name === 'pending' && args.action === 'update'
      ? used.findLastIndex(u => u.name === name && Number(u.args.id) === Number(args.id) && !u.failed && !u.isError) : -1
    
    const dmAccount = followsPrivateReply(name, args) ? current?.replyAccount?.account : undefined
    const again = !readAgain && used.find((u, i) => i > stopped && i >= lastChange && u.name === name && u.dmAccount === dmAccount && (name !== 'pending' || !u.failed) && !u.isError && (videoSearch
      ? u.args.action === 'search' && String(u.args.keyword).trim() === String(args.keyword).trim()
      : name === 'web_search' ? Boolean(u.videosOnly) === videosOnly && u.args.q === args.q
        : JSON.stringify(u.args) === JSON.stringify(args)))
    
    if (!again && NOT_ACTS.has(name) && typeof args.text === 'string') {
      const words = deliveredText(args.text)
      const prev = used.find(u => u.name === name && u.dmAccount === dmAccount && !u.failed && !u.isError && deliveredText(u.args.text) === words &&
        isDeepStrictEqual({ ...u.args, text: words }, { ...args, text: words }))
      if (prev) {
        onDuplicate?.(prev)
        const done = '（這句交付的字和前一次一樣，沒再送。）'
        emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: done }], isError: false } })
        return done
      }
    }
    if (again) {
      if (!again.failed) onDuplicate?.(again)
      const done = again.text.length > 240 ? `（這一輪已用相同參數執行過 ${name}，沒有重做。完整結果在前一次工具回傳。）` : `（這一輪已經用一樣的參數做過了，沒再做一次；那次的結果：${again.text}）`
      emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: done }], isError: false } })
      return done
    }
    const tool = !allowedTool || allowedTool(name) ? byName.get(name) : undefined
    
    if (tool && name === 'discord_say' && typeof args.text === 'string' && args.text.trim()) args.text = await checked(sid, args.text.trim())
    let text, read, guard, isError = false, sourced = false, failed = false
    if (!tool) { text = `沒有 ${name} 這個工具。`; isError = true } else {
      try {
        alive(sid)
        const songs = groupRoom ? groupSongs() : null
        const out = await tool.execute(args, { ...current?.replyAccount, publicOnly: Boolean(publicOnly || audience || current?.spoken || current?.shared), agent: { session: { header: { id: sid } } },
          ...(allow && name === 'discord_say' && { allow }),
          ...(privateMai && name === 'read_doc' && { onDocument: file => { guard = conversations?.deliveryGuard?.(file) } }),
          ...(proof && {faceProof:proof}),
          
          resultChars: resultLimit(tool), privateMai, songLookup, canSearchBili: byName.has('bili'),
          groupRoom: audience && songStatus ? current.pictureRoom || '' : groupRoom,
          sourced: privateMai ? id => sources.has(sid, id) : id => songs?.has(groupRoom, id),
          ...(privateMai && name === 'wiki_open' && { wikiOwner: current?.wikiOwner, ownFile: conversations?.ownFile, onSource: () => { current.wikiRead = true; guard = () => false } }),
          owner: Boolean(current?.owner), brain: brain().name })
        alive(sid)
        if (privateMai && findsVideo && out?.ok && Array.isArray(out.bvids)) sources.found(sid, out.bvids)
        if (songs && findsVideo && out?.ok && groupRoom === lessonPlace()) {
          const ids = (out.bvids ?? []).filter(id => /^BV[0-9A-Za-z]{10}$/.test(id))
          for (const yt of out.youtube ?? []) if (/^[\w-]{11}$/.test(yt)) ids.push('yt:' + yt)
          songs.found(groupRoom, ids)
        }
        failed = out?.ok === false
        if (failed && allow && name === 'discord_say') isError = true
        sourced = (privateMai || Boolean(groupRoom)) && check && out?.sourced === true
        text = resultText(tool, args, out)
        if (privateMai && name === 'read_doc' && out?.ok && text === out.note + '\n\n' + out.text) {
          read = { id: fileKey(args.path), from: out.from, end: out.end, total: out.total }
        }
        
        const dmRest = privateMai && name === 'alarm' && ['rest', 'end_rest', 'list'].includes(args.action)
        const songResult = (privateMai || groupRoom) && (name === 'sing' || name === 'bili')
        if ((dmRest || songResult || (groupRoom && name === 'voice_say') || videoSearch || songStatus || check || (name === 'sing' && args.action === 'stop') || ['my_files', 'wiki_open', 'people', 'web_search', 'read_web_page'].includes(name)) && out?.ok === false) isError = true
        if (out?.missingMedia && current) current.mediaMissing = true
        if (out?.pics?.length) current?.pics.push(...out.pics) 
      } catch (err) { text = `出錯了：${String(err?.message ?? err).slice(0, 200)}`; isError = true }
    }
    alive(sid)
    if (!isError) { try { text += await afterTool(name, args, text) } catch { /* 公開版省略內部註記 */ } }
    alive(sid)
    used.push({ name, args, text, isError, ...(dmAccount && { dmAccount }), ...(videosOnly && { videosOnly }), ...(read && { read }), ...(guard && (read || name === 'wiki_open') && { allow: guard }), ...(failed && { failed }), ...(sourced ? { sourced } : {}) })
    if (!current?.wikiRead && !NOT_ACTS.has(name) && outsideWiki({ name, what: brief(name, args) })) { recentUsed.push({ at: now(), where: placeNow(), name, text, action:args?.action }); if (recentUsed.length > 50) recentUsed.shift() }
    
    const logged = current?.wikiRead ? '（本輪讀過 Wiki 原料，未記錄工具內容。）' : text
    emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: logged }], isError } })
    
    
    
    
    
    
    noteAct(name, current?.wikiRead ? '' : brief(name, args), logged, NOT_ACTS.has(name) && (args?.to === 'group' || (name === 'discord_say' && String(args?.group ?? '').trim())) ? { group: true } : {})
    try { onAct(name, current?.wikiRead ? {} : args, logged) } catch { /* 公開版省略內部註記 */ } 
    if (lastStatus && !lastStatus.isError && !isError && text.length > 40 && text === lastStatus.text) return '（剛重新查過，翻唱進度與上一次相同。）'
    return text
  }

  
  
  const openAsk = (sid) => {
    const request = turnAsk(ask,{log,textBrain:brain})
    const send = gamePlanMs > 0 ? gameAsk(request, gamePlanMs, brain()) : request
    return async (body,opts) => {
      alive(sid)
      
      const fact = audience && quoteCheck?.()
      if (fact) {
        const i = body.messages.findIndex(m=>m.role==='user')
        if (i>=0) body = {...body,messages:body.messages.toSpliced(i+1,0,{role:'user',content:fact})}
      }
      const turn = current
      const result = await send(body,opts)
      alive(sid)
      if (result.mediaMissing && turn) turn.mediaMissing = true
      
      if (turn?.seenImages && !turn.mediaMissing) {
        for (const {file,proof} of requestPictures(body.messages)) {
          const key = fileKey(file), before = turn.seenImages.get(key)
          turn.seenImages.set(key,before===undefined || before===proof ? proof : '')
        }
      }
      return result
    }
  }

  
  async function runTurn({ sid, text, kind, shared, arrival, proactive, batchTime, recentPhoto, quoteBatch }) {
    const ask = openAsk(sid)
    
    
    
    
    current = { sid, shared, recentPhoto, quoteBatch, seenImages:new Map(), pictureRoom: lessonPlace(), arrival, arrivals: [], inbox: [], pics: [], poke: () => {}, heard: heardOf(text, kind), spoken: kind === 'user' && text.startsWith(VOICE_HEAD), owner: !audience && kind === 'user' }
    current.casual = isDaily(kind, proactive, arrival) 
    emit(sid, 'turn/start')
    emit(sid, 'user/message', { content: [{ type: 'text', text }], source: { kind, ...arrival, ...batchTime } })
    try {
      const restricted = Boolean(publicOnly || audience || current.spoken || shared)
      const system = systemText(dir, { now: now(), memFile, publicOnly: restricted })
      try { if (openingFile) writeJson(openingFile, { at: now(), text: system }) } catch { /* 公開版省略內部註記 */ }
      const { messages: past, start } = history ? history() : stickyHistory((o) => historyMessages(visibleTalk(restricted), visibleActs(restricted), o), sticky, setting('recentChars'))
      windowAt = start
      const rounds = mindRounds()
      
      const byName = new Map([...tools(), helperTool].filter((t) => toolOn(t.name) && (!allowedTool || allowedTool(t.name))).map((t) => [t.name, t]))
      
      if (restricted && !audience && byName.get('qq')?.stickers) byName.set('qq', plainQQ(byName.get('qq')))
      const readyTools = () => [...byName.values()].filter(t => !t.pauseNote?.())
      let ready = readyTools(), functions = toFunctions(ready)
      
      emit(sid, 'mind/context', { systemChars: system.length, recentChars: past.reduce((n, m) => n + m.content.length, 0), recentTurns: past.length / 2, start, model: brain().model, tools: functions.length, planner: planner(), parts: openingParts(system) })
      const planning = planner() && !current.spoken
      
      const layers = planning && layered() && typeof speakFrame === 'function'
      current.layers = layers 
      
      
      
      
      
      
      const acts = layers && acting()
      const localOnly = audience && isQQGroup(current.pictureRoom)
      
      const baseSystem = acts && !script() ? systemText(dir, { now: now(), memFile, plain: true, publicOnly: restricted }) : system
      const withTools = () => acts ? [baseSystem, toolsText(ready)].filter(Boolean).join('\n\n') : system
      const messages = [{ role: 'system', content: withTools() }, ...past, { role: 'user', content: decorate(text, true, kind === 'user', !layers, !acts || script()) + impressionLine(kind) + (current.casual ? `\n\n${DAILY_CHAT}` : '') }]
      
      await look(text).then((pics) => { if (pics.length) messages.at(-1).pics = pics }, () => {})
      if (!messages.at(-1).pics && episodeSource) {
        const fact=episode(kind,current.heard,past.map(m=>m.content).join('\n')+'\n'+messages.at(-1).content)
        if (fact) messages.at(-1).content+='\n\n'+fact
      }
      alive(sid)
      let chatting = chatKind(kind) 
      const used = [] 
      let acted = false 
      let markup = false 
      let reminded = false, quiet = false 
      let reuse = null 
      let planThink = '', lastThink = '' 
      let claimed = false 
      let voice = '' 
      let draft = '' 
      let again = false 
      let restock = false 
      let recoverGame = false 
      let blank = false 
      let untold = false 
      let toldLine = '' 
      const wrote = [] 
      let unsent = false 
      let heldLine = '' 
      let undoneLine = '', undoneTold = false 
      
      
      
      
      
      
      
      let speakPick = false 
      let speakCtx = null, speakArgs = null, speakNames = [], speakHints = [], speakPlan = '', speakAvoid = [], speakOwn = '' 
      let quoteNo = '' 
      let stage = planning ? 'plan' : 'chat'
      
      const heardNow = heardOf(text, 'user')
      
      const tell = acts && !audience && !(spoke ? spoke(text, kind) : chatKind(kind))
      if (planning) messages.at(-1).content += `\n\n${acts ? actNote(localOnly ? [] : net(), !(spoke ? spoke(text, kind) : chatKind(kind)) ? (lateFact(text) ? (tell ? 'tellLate' : 'late') /* 公開版省略內部註記 */ : HOOK_WAKE.test(text) ? (tell ? 'tellHook' : 'hook') : (tell ? 'tell' : 'lone')) : !heardNow ? true : audience && pokedHeard(heardNow) ? 'poke' : audience && !performAsked(text) && (fishOf(calledBy(text)) || /^小雨/.test(calledBy(text))) ? 'fish' /* 公開版省略內部註記 */ : audience && quoteAsk(text) ? 'quote' : false, withPraised(audience ? groupActNote({ localOnly, poked: POKED_IN.test(text), perform: performAsked(text), corrected: correctedAsked(text), denied: deniedAsked(text), oneBeat: Boolean(oneBeat()) || calledOnly(text) || scoldAsked(text) || Boolean(playKind(text)) /* 公開版省略內部註記 */, fish: Boolean(fishOf(calledBy(text))) /* 公開版省略內部註記 */, scold: scoldAsked(text) /* 公開版省略內部註記 */, dare: dareAsked(text) /* 公開版省略內部註記 */, curse: curseAsked(text) /* 公開版省略內部註記 */, play: playKind(text) /* 公開版省略內部註記 */, roast: roastedHer(text) /* 公開版省略內部註記 */ }) : chatKind(kind) && dareSaid(heardNow) ? DM_DARE_NOTE /* 公開版省略內部註記 */ : DM_ACT_NOTE /* 公開版省略內部註記 */, localOnly ? [] : praised()) /* 公開版省略內部註記 */) : layers ? LAYER_NOTE : PLAN_NOTE}`
      
      
      
      function gameAction(tool, text) {
        const lines = String(text ?? '').trim().split('\n')
        if (SILENT.test(lines.at(-1)?.trim() ?? '')) lines.pop()
        return tool?.localAction?.(lines.join('\n'))
      }

      
      function planFailure({ message, finish, usage }) {
        const refused = Boolean(message?.refusal)
        const empty = !String(message?.content ?? '').trim() && !message?.tool_calls?.length
        const done = !finish || ['stop','tool_calls','tool_use','STOP','end_turn','completed'].includes(finish)
        if (!refused && done && (!empty || !gamePlanMs)) return null
        const retry = gamePlanMs && empty && !refused && (done || finish === 'timeout' || finish === 'unavailable')
        return { message: { content: '' }, usage, gameEmpty: retry ? '空白' : '未完成', gameFinish: refused ? 'refusal' : finish || 'empty' }
      }

      
      async function retryGame(offer) {
        recoverGame = false
        const game = functions.filter(t => t.function.name === 'au')
        if (!offer || !game.length) return { message: { content: '' }, gameEmpty: '無可用動作' }
        const retry = await ask({ ...think, messages: withPics(textOnly(messages)), tools: game })
        const stopped = planFailure(retry)
        if (stopped) return stopped
        const calls = retry.message?.tool_calls ?? []
        const text = String(retry.message?.content ?? '').trim()
        const single = calls.length === 1 && calls[0]?.function?.name === 'au' && (!text || SILENT.test(text))
        const move = !calls.length && gameAction(ready.find(t => t.name === 'au'), text)
        const picked = single ? calls : move ? [{ id: randomUUID(), type: 'function', function: { name:'au', arguments:JSON.stringify(move) } }] : []
        return { message: { content:'', tool_calls:picked }, usage:retry.usage, gameEmpty:picked.length ? '' : '沒有接到明確動作' }
      }

      
      const thinkThenAct = async (offer) => {
        const plain = textOnly(messages)

        let lastAction = ''
        let head = String(await Promise.resolve(opening({ heard: current.heard, text, kind })).catch(() => '') ?? '')
        alive(sid)
        
        
        
        
        
        if (head && (used.length || heldLine || undoneLine)) {
          const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
          const last = used.slice(-3), waiting = last.filter(helperPending), done = last.filter((u) => !helperPending(u))
          const did = [
            done.length ? `剛做了：${done.map((u) => `${u.name}${u.text ? `（${one(u.text).slice(0, 30)}）` : ''}`).join('、')}。` : '',
            waiting.length ? `剛派了小弟去「${one(waiting.at(-1).args?.task).replace(/^我?(?:派|叫|讓|請)?小弟(?:去|幫我|幫忙|幫)?\s*/, '').slice(0, 30)}」，他還在做、還沒交回來。` : '',
            heldLine ? `我剛才寫的「${one(heldLine).slice(0, 80)}」還沒傳出去。` : '',
            undoneLine ? `我剛才寫的「做：${one(undoneLine).slice(0, 40)}」沒有做成。` : '',
          ].join('')
          if (allowedTool && used.some(u => u.name === 'au')) lastAction = did
          undoneLine = ''
          const rows = head.split('\n')
          head = [...rows.slice(0, -1), did, rows.at(-1)].join('\n') 
        }
        
        
        const means = chatKind(kind) && head.endsWith(VOICE_LABEL) && !head.startsWith('沒人叫我')
        if (means) head = head.slice(0, -VOICE_LABEL.length) + MEANS_LABEL
        let res = null, prefixed = false
        if (head) {
          try {
            res = await ask({ messages: withPics([...plain, { role: 'assistant', content: head, prefix: true }]), max_tokens: MIND.voiceTokens }, { beta: true })
            prefixed = true
          } catch (err) {
            
            if (gamePlanMs && (err?.status === 401 || err?.status === 403)) throw err
            log('開頭沒接成，照一般的問：', String(err?.message ?? err).slice(0, 120))
          }
        }
        if (!res) res = await ask({ ...think, ...(think?.thinking ? { max_tokens: MIND.thinkTokens } : {}), messages: withPics(lastAction ? [...plain, { role: 'user', content: lastAction }] : plain) })
        if (gamePlanMs || ready.some(t => t.name === 'au' && t.localAction)) {
          const stopped = planFailure(res)
          if (stopped) return stopped
        }
        
        const raw = dropFakeUsed(res.message?.content), slot = /^[ \t]*引用[嗎吗]?[：:][ \t]*(不引用|引用)?[^\n]*\n?/m.exec(raw) /* 公開版省略內部註記 */
        const content = slot ? (raw.slice(0, slot.index) + raw.slice(slot.index + slot[0].length)).trim() : raw 
        quoteNo = slot?.[1] === '引用' && audience ? quoteAsk(text) : ''
        const { meaning, thought: felt0, note, told } = splitMeaning(content, means && prefixed)
        
        
        untold = tell && !chatting && !told && Boolean(note) && !ALL_BRACKETS.test(note) && !SILENT.test(note.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '')
        toldLine = tell && !chatting && told ? note.split('\n').filter((l) => !DO_LINE.test(l)).join(' ').replace(/\s+/g, ' ').trim() : ''
        
        const felt = felt0 || (note && !SILENT.test(note) ? note.split('\n').filter((l) => !/^\s*做[：:]/.test(l)).join('\n').trim() : '')
        const thought = [meaning, felt].filter(Boolean).join('\n') 
        const shown = meaning ? `${meaning}${felt ? `\n${VOICE_LABEL}${felt}` : ''}` : felt 
        voice = thought
        let calls = []
        
        
        const wants = content.split('\n').some((l) => DO_LINE.test(l)) || ready.some(({ name: n }) => new RegExp(`(^|[^A-Za-z0-9_])${n}([^A-Za-z0-9_]|$)`).test(content))
        const usage = { ...(res.usage ?? {}), toolUsage:[] }
        
        const game = ready.find(t => t.name === 'au' && t.localAction)
        const quietPlan = SILENT.test(content.split('\n').at(-1)?.trim() ?? '')
        const action = offer && wants && gameAction(game, res.message?.content)
        const tryTools = Boolean(offer && content && wants && (!quietPlan || action) && !(game && slot && !action))
        if (tryTools) {
          try {
            const askAct = async () => {
              const act = await ask({ messages: [{ role: 'user', content: actAsk(content, used) }], tools: functions, max_tokens: 400 })
              if (act.usage) usage.toolUsage.push(act.usage)
              return act.message?.tool_calls ?? []
            }
            calls = action ? [{ id: randomUUID(), type: 'function', function: { name: 'au', arguments: JSON.stringify(action) } }] : await askAct()
            
            
            const named = content.split('\n').some((l) => DO_LINE.test(l) && ready.some(({ name: n }) => new RegExp(`(^|[^A-Za-z0-9_])${n}([^A-Za-z0-9_]|$)`).test(l)))
            if (!calls.length && named) calls = await askAct()
          } catch (err) { log('照她寫的叫工具沒成：', String(err?.message ?? err).slice(0, 120)) }
          
          calls = calls.filter((c) => { let a = {}; try { a = JSON.parse(c.function?.arguments || '{}') } catch { /* 公開版省略內部註記 */ } return !heldSay(c.function?.name, a) })
          
          
          
          const asks = content.split('\n').map((l) => DO_LINE.exec(l)?.[1]).filter((x) => x && x.includes('小弟'))
          let n = 0
          for (const c of calls) {
            if (c.function?.name !== 'helper' || !asks[n]) continue
            try { const a = JSON.parse(c.function.arguments || '{}'); a.task = asks[n].replace(/^我?(?:派|叫|讓|請)?小弟(?:去|幫我|幫忙|幫)?\s*/, '').trim() || a.task; /* 公開版省略內部註記 */ c.function.arguments = JSON.stringify(a); n += 1 } catch { /* 公開版省略內部註記 */ }
          }
        }
        
        return { message: { content: note, reasoning_content: [prefixed ? head : String(res.message?.reasoning_content ?? '').trim(), shown].filter(Boolean).join(prefixed ? '' : '\n'), tool_calls: calls }, usage, undone: tryTools && !calls.length ? content.split('\n').map((l) => DO_LINE.exec(l)?.[1]?.trim()).filter(Boolean) : [] }
      }
      for (let calls = 0; calls < rounds * 2; calls += 1) {
        
        
        
        
        if (tell && !chatting && current.inbox.length && HOOK_WAKE.test(text) && !used.length && !wrote.length) break
        
        
        if (planning && current.inbox.length && (stage === 'plan' || current.inbox.some((t) => heardOf(t, 'user')))) stage = 'plan'
        
        
        
        if (draft && current.inbox.length) {
          const fact = `（你剛才想好要說的「${draft.replace(/\s+/g, ' ').slice(0, 200)}」還沒傳出去：你還在想的時候又有新的話進來，在下面。要說什麼、還說不說，你重新決定。）`
          messages.push({ role: 'user', content: fact })
          emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
          draft = ''
        }
        const { more, arrivals } = drainInbox(sid)
        for (const [i, t] of more.entries()) { 
          messages.push({ role: 'user', content: decorate(t, false) + joinChat(arrivals[i]) })
          await look(t).then((pics) => { if (pics.length) messages.at(-1).pics = pics }, () => {}) 
          alive(sid)
          emit(sid, 'user/message', { content: [{ type: 'text', text: t }], source: { kind: 'user', ...arrivals[i] } })
          chatting = true
          if (!audience) current.owner = true 
          current.heard = heardOf(t, 'user') || current.heard 
          current.spoken = t.startsWith(VOICE_HEAD)
          quiet = false
        }
        const last = calls >= rounds - 1 
        if (byName.has('web_search')) {
          const currentTools = readyTools()
          if (currentTools.length !== ready.length) {
            ready = currentTools
            functions = toFunctions(ready)
            messages[0].content = withTools()
          }
        }
        
        
        let head = ''
        const onText = stage !== 'plan' && current.spoken && chatting && !quiet ? (soFar) => {
          if (head) return
          const first = firstClause(soFar) || firstSentence(soFar)
          if (!first || first.length >= soFar.trim().length) return 
          head = first
          emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [{ type: 'text', text: head }] }, usage: {} })
        } : null
        const offer = !last && stage !== 'speak' 
        const second = stage === 'speak' && speakCtx 
        
        let answer = reuse !== null ? { message: { content: reuse }, usage: {} }
          : recoverGame && stage === 'plan' ? await retryGame(offer)
          : acts && stage === 'plan' ? await thinkThenAct(offer)
          : await ask({ messages: withPics(second ? speakCtx : messages), ...(offer ? { tools: functions } : {}), ...(current.spoken || second ? {} : { ...think, ...(think?.thinking ? { max_tokens: MIND.thinkTokens } : {}) }) }, second ? { onText, maiStage:'speak' } : onText ? { onText } : undefined)
        if (gamePlanMs && layers && !acts && stage === 'plan' && !answer.gameEmpty) answer = planFailure(answer) ?? answer
        const { message, usage, undone = [], gameEmpty, gameFinish } = answer
        alive(sid)
        reuse = null
        let said = String(message.content ?? '').trim()
        if (second && said && !SILENT.test(said)) { await twReady; said = keepCurse(speechOnly(toTw(said), speakNames) || '（不說話）', toTw(speakPlan), speakNames, speakAvoid.map((x) => toTw(x))); if (onlyHints(said, speakHints.map((x) => toTw(x)) /* 公開版省略內部註記 */, toTw(speakPlan))) said = '（不說話）' }
        
        
        if (second && speakPick && speakPlan) said = speechOnly(toTw((said && !SILENT.test(said) && keepHers(speakPlan, said)) || speakPlan), speakNames) || said
        
        if (second && speakOwn && said && CURSE.test(said) && !CURSE.test(speakOwn)) said = speechOnly(toTw(speakOwn), speakNames) || said
        
        if (second && said && !SILENT.test(said)) said = oneLineIfShort(said, speakPlan)
        
        if (second && tidy && said && !SILENT.test(said)) said = said.split('\n').map((l) => tidy(l) || l).join('\n')
        
        
        const stocked = second && speakArgs && !restock && said && !SILENT.test(said) && stock() ? stockWords(said, avoidWords(lessonsFile)).filter((w) => !hisWord(w, speakArgs.target)) : [] 
        if (stocked.length) {
          restock = true; speakPick = false
          speakCtx = replyMessages(dir, { ...speakArgs, pick: false, used: [...stocked, ...(speakArgs.used ?? [])], ...lessonsOf(stocked) })
          log('開口那層寫了魚八股詞，換掉再寫一次：', stocked.join('、'))
          continue
        }
        const calls2 = offer ? message.tool_calls ?? [] : []
        if (stage === 'speak' && !said && !again) { again = true; continue } 
        if (stage !== 'plan') lastThink = message.reasoning_content || (stage === 'speak' ? planThink : '') || lastThink 
        
        
        if (TOOL_MARKUP.test(said) && !calls2.length) {
          emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [{ type: 'text', text: said }] }, inner: true, usage: {} })
          if (markup) break
          markup = true
          messages.push({ role: 'assistant', content: said })
          const fact = planning ? '（你剛寫的是叫工具的格式，可是說的那段沒有工具：那個工具沒有叫成，這些字也沒傳出去。現在可以用工具；要說的話用完再寫。）' : '（你剛寫的是叫工具的格式，可是這次沒有工具：那個工具沒有叫成，這些字也沒傳出去。）'
          messages.push({ role: 'user', content: fact })
          emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
          if (planning) stage = 'plan'
          continue
        }
        
        
        
        
        
        
        const dup = Boolean(said) && !calls2.length && stage !== 'plan' && sentBy(used).some((x) => sameSentence(x.text, said))
        const inner = dup || stage === 'plan' || quiet || (!chatting && (calls2.length > 0 || ALL_BRACKETS.test(said)))
        
        
        
        if (current.spoken && !inner && !acted && said && !SILENT.test(said) && ALL_BRACKETS.test(said) && !calls2.length) {
          acted = true
          emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [{ type: 'text', text: said }] }, inner: true, usage: {} })
          messages.push({ role: 'assistant', content: said })
          const fact = '（你剛寫的整句都在括號裡：括號裡的動作念不出聲音，也不會真的發生。你人還在語音頻道裡。）'
          messages.push({ role: 'user', content: fact })
          emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
          if (planning) stage = 'plan'
          continue
        }
        if (said && !SILENT.test(said) && stage !== 'plan') { wrote.push(said); if (inner && !dup) unsent = true }
        if (said && !inner && !SILENT.test(said) && !current.spoken) said = await checked(sid, said)
        
        if (quoteNo && stage === 'speak' && said && !inner && !SILENT.test(said)) { said = `[${quoteNo}] ${said}`; quoteNo = '' }
        const rest = head && said.startsWith(head) ? said.slice(head.length).trim() : said 
        
        const replyEvent = { message: { id: randomUUID(), content: rest ? [{ type: 'text', text: rest }] : [] }, ...(calls2.length ? { toolCalls: calls2.map((c) => ({ name: c.function?.name ?? '', arguments: c.function?.arguments ?? '{}' })) } : {}), ...(inner ? { inner: true } : {}), ...(planning ? { stage } : {}), ...(message.reasoning_content ? { think: String(message.reasoning_content).slice(0, 4000) } : {}) /* 公開版省略內部註記 */, usage: classicUsage(usage) }
        
        const waitForSay = !inner && rest && replyEvent.toolCalls?.some(call => sameToolSpeech(rest, call))
        if (!waitForSay) emit(sid, 'assistant/message', replyEvent)
        messages.push({ role: 'assistant', content: said || (message.content ?? ''), ...(message.reasoning_content ? { reasoning_content: message.reasoning_content } : {}), ...(calls2.length ? { tool_calls: calls2 } : {}) })
        
        
        
        
        
        
        
        if (acts && stage === 'plan') { const line = sayOf(said).replace(/\s+/g, ' ').trim(); if (line && !SILENT.test(line) && !ALL_BRACKETS.test(line)) heldLine = calls2.length && !(tell && !chatting) ? line : '' }
        for (const [i, c] of calls2.entries()) {
          const start = used.length
          let repeated
          const content = await runTool(sid, c, byName, used, false, null, false, prev => { repeated = prev })
          alive(sid)
          messages.push({ role: 'tool', tool_call_id: c.id, content })
          if (waitForSay && NOT_ACTS.has(c.function?.name)) {
            const result = used[start] ?? repeated
            if (!result || result.isError || result.failed) replyEvent.toolCalls[i].failed = true
          }
        }
        if (waitForSay) emit(sid, 'assistant/message', replyEvent)
        if (current.pics.length) { const pics = current.pics.splice(0); swapOld(messages, pics); messages.push({ role: 'user', content: '（你用 see_image 看的畫面）', pics }) } 
        
        
        if (toldLine && calls2.length && stage === 'plan') {
          const fact = `（你剛才寫的「跟他說：${toldLine.slice(0, 80)}」是跟著工具一起寫的，還沒傳出去：做完了還要傳，就再寫一次「跟他說：」。）`
          messages.push({ role: 'user', content: fact })
          emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
          toldLine = ''
        }
        
        
        const aside = stage === 'plan' && !calls2.length && current.inbox.length > 0 && Boolean(said) && !SILENT.test(said) && !ALL_BRACKETS.test(said) && !current.inbox.some((t) => heardOf(t, 'user'))
        if (stage === 'plan' && !calls2.length && current.inbox.length && !aside && said && !SILENT.test(said) && !ALL_BRACKETS.test(said)) draft = said
        
        
        const passing = stage === 'speak' && current.inbox.length > 0 && !current.inbox.some((t) => heardOf(t, 'user'))
        if (calls2.length || (current.inbox.length && !aside && !passing)) continue
        
        if (stage === 'plan') {
          if (quiet) break
          if (gameEmpty) {
            
            log('遊戲規劃', gameEmpty, gameFinish ?? '')
            if (gameEmpty !== '空白' || used.length || blank || !offer || !ready.some(t => t.name === 'au')) break
            blank = recoverGame = true
            messages.pop()
            const fact = '（剛才的遊戲規劃沒有傳回文字或動作，身體沒有收到新指令。）'
            messages.push({ role: 'user', content: fact })
            emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
            continue
          }
          
          
          
          
          if (undone.length && !undoneTold && said && !SILENT.test(said)) {
            undoneTold = true
            undoneLine = undone.join('、')
            
            
            
            
            
            const fact = `（你寫的「做：${undoneLine.slice(0, 120)}」沒有叫到任何工具，程式什麼都沒做。「做：」那一行只叫得動工具，寫明是哪個工具才叫得到；寫詩、講笑話、回答${audience || '他'}這種用字就做得到的事不用工具，寫在心裡話那一句的字就是它本身。）`
            messages.push({ role: 'user', content: fact })
            emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
            continue
          }
          
          
          
          if (layers && (!said || untold)) {
            if (!blank) {
              blank = true
              if (!said) messages.pop() 
              const fact = said ? UNTOLD_FACT : '（你這一輪想完了，可是沒寫出字：要開口就把心裡話寫出來，這一輪想安靜就只寫（不說話）。）'
              messages.push({ role: 'user', content: fact })
              emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
              continue
            }
            said = '（不說話）'
          }
          stage = 'speak'
          messages.pop() 
          
          
          messages.push({ role: 'user', content: speakNote(said, chatting ? current.heard : '', used.map((u) => u.name), audience || '他', message.reasoning_content, sentBy(used)) })
          
          
          
          
          
          
          
          
          
          
          
          speakCtx = null
          let got = null, free = false
          
          
          if (layers && !SILENT.test(said)) {
            const rows = said.split('\n').map((l) => l.trim()).filter(Boolean)
            if (SILENT.test(rows.at(-1) ?? '')) said = chatting ? rows.slice(0, -1).join('\n') : '（不說話）'
          }
          if (layers && !SILENT.test(said)) {
            
            const facts = { note: said, thought: voice, results: used.map((u) => ({ name: u.name, text: u.text })), sent: sentBy(used), at: clockStamp(new Date(now())) }
            try { got = await speakFrame({ ...facts, heard: chatting ? current.heard : '' }) } catch (err) { log('第二層沒組成，照舊：', String(err?.message ?? err).slice(0, 120)) }
            alive(sid)
            if (got && selectStyle) got=selectStyle(got)
            if (got) {
              
              
              
              
              
              
              
              
              const round = { group: Boolean(audience), samples: got.samples, tools: used.length, recall: got.recall, batch: text, heard: current.heard, draft: said }
              free = (!draftSay() && mouthFreeRound(round)) || (!dodgeSay() && dodgeRound(round))
              
              const joke = Boolean(got.pick) && performAsked(text)
              speakPick = Boolean(got.pick) && !free && !joke
              speakArgs = { ...facts, ...got, dailyChat: current.casual, ...(free ? { note: '', thought: '', habits: [], results: recentResults() } : {}), plain: acts && !script(), ...(got.samples?.length ? { gist: true } : { samples: [] }), pick: speakPick }
              speakCtx = replyMessages(dir, speakArgs)
              speakHints = free ? [] : [...(got.phrases ?? []), ...(got.net ?? [])]; speakPlan = free ? '' : String(facts.note ?? ''); speakAvoid = [...(got.used ?? [])]; speakOwn = free ? String(facts.note ?? '') : ''
              speakNames = [...new Set(String(got.chat ?? '').split('\n').map((l) => /^([^：:]{1,40})[：:]/.exec(l.trim())?.[1]).filter((n) => n && n !== '你'))]
              
              if ((got.asIs || joke) && !free) reuse = said
            }
          }
          
          if (reuseDraft && said && (SILENT.test(said) || (!layers && !speakCtx && !used.length && !/^\s*[（(]/.test(said)))) reuse = said
          planThink = message.reasoning_content || ''
          
          emit(sid, 'mind/stage', { stage: 'speak', tools: used.length, ...(reuse !== null ? { reused: true } : {}), ...(speakCtx ? { layered: true, habits: (got?.habits ?? []).map((h) => `${h.situation}→${h.style}`), ...(free ? { free: true } /* 公開版省略內部註記 */ : {}) } : {}) })
          continue
        }
        
        
        if (!claimed && !last && wrote.length && !current.spoken) {
          claimed = true
          const t0 = now()
          const fact = await claim(wrote.join('\n'), current.heard, used, lastThink, { sent: !unsent }).catch(() => '')
          alive(sid)
          if (!fact && isOn('mech:claim')) noteCheck(sid, 'claim', now() - t0)
          if (fact) {
            messages.push({ role: 'user', content: fact })
            emit(sid, 'user/message', { content: [{ type: 'text', text: fact }], source: { kind: 'plugin:xiaxi-trigger' } })
            if (planning) stage = 'plan'
            continue
          }
        }
        
        const note = reminded || last ? '' : beforeEnd(used)
        if (!note && !reminded && !last) noteCheck(sid, 'trigger')
        if (!note) break
        reminded = true
        quiet = true
        messages.push({ role: 'user', content: `${note}\n（這之後你寫的字不會傳出去。）` })
        emit(sid, 'user/message', { content: [{ type: 'text', text: note }], source: { kind: 'plugin:xiaxi-trigger' } })
        if (planning) stage = 'plan'
      }
    } catch (err) { log('新腦這輪沒問成：', String(err?.message ?? err).slice(0, 200)) } finally {
      endTurn(sid) 
    }
  }

  
  
  
  async function react(heard) {
    const part = String(heard ?? '').trim()
    if (!part) return ''
    const { messages: past } = historyMessages(visibleTalk(true), visibleActs(true), { budget: setting('recentChars') })
    const note = `（語音頻道。星夢正在講話，還沒講完，你現在聽到的只有前半句：「${part.slice(0, 200)}」\n你現在寫的字會馬上合成成聲音，他一停下來就會聽到；合成要時間，字多了會來不及。他整句講完之後你會看到整句，那時候再正式回他。\n這裡只寫你想在他停下來那一刻先發出的聲音。不想先出聲就寫（不說話）。）`
    const { message } = await ask({ max_tokens: 40, messages: [{ role: 'system', content: systemText(dir, { now: now(), memFile, publicOnly: true }) }, ...past, { role: 'user', content: note }] })
    const said = String(message?.content ?? '').trim()
    const out = !said || SILENT.test(said) || ALL_BRACKETS.test(said) ? '' : said
    emit(`${SID_PREFIX}react`, 'mind/react', { heard: part, said: out })
    return out
  }

  
  let lastPhoto = null
  
  let focus = null
  
  let lastRestTalk = null
  let lastSongTalk = null
  const sources = songSources(now)
  
  
  function untilRetired(round) {
    if (!audience || !current) return round
    return Promise.race([round, new Promise(resolve => { current.release = resolve })])
  }
  async function pump() {
    if (busy) return
    busy = true
    try {
      while (jobs.length) {
        const job = jobs.shift(), previous = lastPhoto
        lastPhoto = null
        const hideNotes = !audience && Boolean(publicOnly || job.shared || job.text?.startsWith(VOICE_HEAD))
        if (!useMai(job)) {
          focus = null
          if (job.kind === 'user') lastRestTalk = lastSongTalk = null
          await untilRetired(withTalkScope(hideNotes, () => runTurn(job)))
          continue
        }
        const same = !job.shared && previous && previous.sid === job.sid && previous.account === job.arrival?.account && now() - previous.at < RECENT_TOOLS.ms
        
        const queued = []
        while (jobs[0]?.sid === job.sid && sameText(job.arrival, jobs[0].arrival)) queued.push(jobs.shift())
        
        const askPhoto = queued.findLast(j=>j.recentPhoto)
        if (askPhoto) job.recentPhoto = askPhoto.recentPhoto
        const note = await untilRetired(withTalkScope(hideNotes, () => runMai(job, same ? previous.note : '', queued)))
        if (note && !job.shared) lastPhoto = { sid: job.sid, account:job.arrival?.account, at: now(), note }
      }
    } finally { busy = false }
  }
  
  const useMai = (job) => arch() === 'mai' && typeof chatLines === 'function' && typeof maiFrame === 'function' && !String(job?.text ?? '').startsWith(VOICE_HEAD)
  
  
  async function runMai({ sid, text, kind, shared, arrival, proactive, batchTime, stickerBatch, recentPhoto, quoteBatch }, previousPhoto, queued) {
    
    const takeRestTopic = () => {
      const previous = lastRestTalk
      lastRestTalk = null
      return previous?.sid === sid && now() - previous.at <= 15 * 60_000
    }
    
    const takeSongTopic = () => {
      const previous = lastSongTalk
      lastSongTalk = null
      return previous?.sid === sid && now() - previous.at <= 15 * 60_000
    }
    const ask = openAsk(sid)
    current = { sid, shared, recentPhoto, quoteBatch, pictureRoom: lessonPlace(), mai: true, lead: arrival, arrivals: queued.map(j => j.arrival), inbox: queued.map(j => j.text), pics: [], poke: () => {}, heard: heardOf(text, kind), spoken: false, wikiOwner: !audience && kind === 'user' }
    current.casual = isDaily(kind, proactive, arrival) 
    if (!audience && kind === 'user') sources.hear(sid, current.heard)
    emit(sid, 'turn/start')
    emit(sid, 'user/message', { content: [{ type: 'text', text }], source: { kind, ...arrival, ...batchTime } })
    try {
      const byName = new Map([...tools(), helperTool].filter((t) => toolOn(t.name) && (!allowedTool || allowedTool(t.name))).map((t) => [t.name, t]))
      
      const playingMc = !audience && byName.has('mc') && mcTurn(kind, current.heard, text)
      current.hidePastAu = playingMc && !byName.has('au')
      const groupRoom = current.pictureRoom
      const qq = byName.get('qq')
      if (stickerBatch?.length && !shared && !publicOnly && toolOn('sticker') && groupRoom === lessonPlace())
        current.prioritySticker = qq?.batchSticker?.(groupRoom, stickerBatch)
      const pics = await look(text).catch(() => [])
      alive(sid)
      
      
      const brainModel = brain().model
      if (usesGeminiStyle(brainModel) && !isOn('mech:fixasis')) focus ??= { fixFocus: createFixFocus(), toneFocus: createToneFocus() }
      else focus = null
      noteBrain(brainModel, now()) 
      if (qq?.stickers) byName.set('qq', plainQQ(qq))
      const via = !audience && !arrival && lastVia()
      
      const qqPlace = () => {
        if (audience) return /^qq:\d+$/.test(groupRoom) && groupRoom === lessonPlace() ? groupRoom : ''
        if (current.lead?.inVoice) return ''
        return (current.lead?.via ?? (via === lastVia() && via)) === 'qq' ? 'dm' : ''
      }
      
      const stickerScope = () => qq?.stickers && !shared && !publicOnly && !current.wikiRead && toolOn('sticker') && toolOn('qq') ? qqPlace() : ''
      return await maiRound({ sid, text, kind, retired: () => retired.has(sid), dailyChat: current.casual, joinChat, qqPlace, stickerScope, lessonPlace: groupRoom, groupSongs: groupRoom ? groupSongs() : null, previousPhoto, heard: current.heard, group: Boolean(audience), dir, now, ask, think: fast() ? null : think, maxTokens: MIND.thinkTokens, emit, chatLines, frame: maiFrame, memory: (args, report, _inspect, _public, hint) => memory?.(args, report, undefined, Boolean(shared || publicOnly), hint), tools: byName,
        arrival, drainInbox: () => drainInbox(sid), queued: queued.length, get answeredAt() { return lastAnswer },
        moreText: () => current.arrivals.length > 0 && current.arrivals.every(a => sameText(arrival, a)),
        observeMood: moodObserver?.(), selectSamples, fixFocus: focus?.fixFocus, toneFocus: !shared && !publicOnly && focus?.toneFocus,
        ownerLine, originLine, groupAudience, echoes, replyLinks, callback, resume, conversations, pastCheck, wordOnce: wordOnce(),
        ownerRecent, ownerEvent, eventStats, replyLines,
        restState, takeRestTopic, onRestTalk: () => { lastRestTalk = { sid, at: now() } },
        selfEvidence: selfSource && selfEvidence,
        songState, unsentSong, mediaStatus, currentRoom: lessonPlace, takeSongTopic, onSongTalk: () => { lastSongTalk = { sid, at: now() } },
        runTool: (call, used, songLookup, onDuplicate) => runTool(sid, call, byName, used, !audience, groupRoom, songLookup, onDuplicate), model: brainModel, brains: brainsFact(), pics, see: look /* 公開版省略內部註記 */, inbox: current.inbox,
        heardOf: (t) => { const h = heardOf(t, 'user'); if (!audience) sources.hear(sid, h); return h } /* 公開版省略內部註記 */, pending, episode, selectStyle, memeBoard, toolPics: current.pics /* 公開版省略內部註記 */,
        hand: (group, names) => { const kind = group ? 'group' : 'private'; return handFor(kind, names, { file: actsFile, take: MAI_COMMON[kind].length, fallback: MAI_COMMON[kind], now: now() }) }, /* 公開版省略內部註記 */
        handExtra: playingMc ? (...args) => [...(handExtra(...args) ?? []), 'mc'] : handExtra,
        
        
        
        speak: (args) => replyMessages(dir, { ...args, dailyChat: current.casual }), stock: (s, { woke = false } = {}) => (stock() ? [...(woke && String(s ?? '').includes('他') ? ['他'] : []), ...stockWords(s, avoidWords(lessonsFile))] : []), lessonsOf, trim: script() ? null : dropScript,
        hisWord, 
        
        copied: (s, src) => (noCopy() ? copiedOf(s, src, toTw) : null),
        
        answeredBy: (usage) => usage?.model ?? MIND.model,
        
        wokeAsk: () => isOn('mech:followask'),
        
        groupAsk: () => !isOn('mech:groupsay'),
        againTell: () => !againOk(), 
        
        
        echo: (h, s) => (echoAgain() ? echoFrame(toTw(String(h ?? '')), s) : ''),
        heavy: (words) => heavyOf(words, heavyWords(lessonsFile)), /* 公開版省略內部註記 */
        
        record: contextFile ? (r) => { try { keepRound(contextFile, { ...r, where: audience ? 'group' : 'dm' }, audience ? CONTEXT.keep.group : CONTEXT.keep.dm) } catch (err) { log('這輪送給她的字沒記成：', String(err?.message ?? err).slice(0, 160)) } } : null,
        
        
        
        
        bold: (t, h) => {
          const asked = audience ? curseAsked(t) : curseSaid(h)
          const on = asked ? boldAsked() : (audience ? dareAsked(t) || roastedHer(t) : dareSaid(h) || roastSaid(h)) && boldBack()
          return on ? { way: BOLD_WAY, pairs: boldPairs() } : null
        },
        
        post: async (said, names) => {
          await twReady
          let s = speechOnly(toTw(said), names)
          if (s) s = oneLineIfShort(s, '') 
          if (tidy && s) s = s.split('\n').map((l) => tidy(l) || l).join('\n')
          return s
        } })
    } catch (err) { log('MaiBot 式這輪沒問成：', String(err?.message ?? err).slice(0, 200)) } finally {
      endTurn(sid) 
    }
  }
  
  const enqueue = (sid, text, kind, shared = false, arrival, proactive = false, batchTime, { stickerBatch, recentPhoto, quoteBatch } = {}) => {
    jobs.push({ sid, text, kind, shared, arrival, proactive, batchTime, stickerBatch, recentPhoto, quoteBatch })
    pump()
  }
  const textOf = (content) => (Array.isArray(content) ? content : []).filter((b) => typeof b?.text === 'string').map((b) => b.text).join('\n')

  
  const sc = {
    tracksRequests: !audience,
    
    retireGroup(sid) {
      if (!audience || !sid) return
      for (let i=jobs.length-1;i>=0;i--) if (jobs[i].sid===sid) jobs.splice(i,1)
      if (current?.sid===sid) {
        retired.add(sid)
        const { release } = current
        current = null
        release?.()
      }
    },
    
    answered(at) { lastAnswer = at },
    async create() { return { sessionId: `${SID_PREFIX}${randomUUID()}` } },
    async resolveAgent(sid) {
      if (!String(sid).startsWith(SID_PREFIX)) return { error: new Error('這是 DSH 那段舊的對話，不是新腦的') }
      
      return { agent: { followup(msg) {
        const { kind, firstAt, batchAt, publicOnly, casual } = msg?.source ?? {}
        const time = audience && kind === 'plugin:xiaxi-group' && Number.isSafeInteger(firstAt) && Number.isSafeInteger(batchAt) ? { firstAt, batchAt } : undefined
        const batch = audience && kind === 'plugin:xiaxi-group' && Array.isArray(msg.stickerBatch) ? msg.stickerBatch : undefined
        const isGroup = audience && kind==='plugin:xiaxi-group'
        enqueue(sid, textOf(msg?.content), String(kind ?? 'plugin'), publicOnly === true, undefined, casual === true, time,
          {stickerBatch:batch, recentPhoto:isGroup && msg.recentPhoto, quoteBatch:isGroup && Array.isArray(msg.quoteBatch) && msg.quoteBatch})
      } } }
    },
    
    async prompt({ sessionId, mode, content, requestId, via, heardAt, plain, inVoice, recentPhoto, account, eventKey } = {}) {
      const text = textOf(content)
      const arrival = !audience && requestId && via && Number.isFinite(heardAt) ? { requestId, via, ...qqAccount(via,account), heardAt, ...(eventKey && {eventKey}), ...(inVoice && { inVoice:true }), plain: plain === true && !text.startsWith(VOICE_HEAD) } : undefined
      const photo = !audience && arrival?.via==='qq' && !inVoice && !text.startsWith(VOICE_HEAD) && recentPhoto
      if (mode === 'steer') {
        if (!current || current.sid !== sessionId) throw new Error('她沒在說話，不能插話')
        
        const lead = current.lead ?? current.arrival
        const splitVoice = dailyChat && arrival && (lead ? Boolean(lead.inVoice) !== Boolean(arrival.inVoice) : current.casual && arrival.inVoice)
        if (!audience && (current.shared || Boolean(current.spoken) !== text.startsWith(VOICE_HEAD) || splitVoice
          || ((current.mai || dailyChat) && arrival && jobs.some(j => j.arrival))
          || (arrival && lead && (lead.account !== arrival.account || (current.mai && lead.via !== via))))) {
          enqueue(sessionId, text.replace(STEER_NOTE, ''), 'user', false, arrival, false, undefined, {recentPhoto:photo})
          return {}
        }
        
        if (arrival) current.lead ??= current.arrival ?? arrival
        if (photo && !current.openedView && lead?.via==='qq' && lead.plain) current.recentPhoto = photo
        current.inbox.push(text)
        current.arrivals.push(arrival)
        current.poke()
        return {}
      }
      enqueue(sessionId, text, 'user', false, arrival, false, undefined, {recentPhoto:photo})
      return {}
    },
    async rename() {},
  }

  return {
    sc,
    on: (name, fn) => { if (name !== 'session/event') return () => {}; handlers.add(fn); return () => handlers.delete(fn) },
    windowStart: () => windowAt, 
    helperTool,
    react,
  }
}




export function seeImageTool({ see = viewParts } = {}) {
  return {
    name: 'see_image',
    description: '看圖、GIF 或影片的畫面。path 照抄訊息、最近的對話或 group_log 裡寫的那個 pics 路徑（一次最多 4 個，空白隔開）；畫面接在這次的結果後面給你看，同一輪就看得到。當批自動附圖有數量上限，未附的可按路徑看。群聊前文略去舊圖路徑，group_log 的近期紀錄可查。',
    parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '圖的路徑，照給你的抄。' } }, required: ['path'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.note }] },
    async execute(args = {}) {
      const parts = await see(String(args.path ?? '').replace(/\\/g, '/'), { brain: brain().name }).catch(() => []) 
      if (!parts.length) return { ok: false, note: '這不是 pics 資料夾裡的圖或影片路徑，看不了（只認訊息裡寫的那種 pics 路徑）。' }
      const shown = parts.filter((p) => ['image_url', 'media', 'frames'].includes(p.type)).length 
      if (!shown) return { ok: false, note: parts.map((p) => p.text).join('\n'), ...(parts.some(p=>p.missingMedia)&&{missingMedia:true}) }
      return { ok: true, note: `${parts.some((p) => p.media?.kind === 'audio') ? '畫面和聲音' : '畫面'}接在下面（${shown} 個）。`, pics: parts }
    },
  }
}



export const FILE_DIRS = { write: ['diary', 'notes', 'thoughts', 'persona', WIKI.folder], read: ['live'] }
export const FILE_MAX = 20_000
export function filesTool(dir = HOME_DIR, { onRead = () => {} } = {}) {
  
  const where = (rel, { write = false, folder = false } = {}) => {
    const r = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const top = r.split('/')[0]
    const ok = [...FILE_DIRS.write, ...(write ? [] : FILE_DIRS.read)]
    if (!ok.includes(top)) return { error: `只能${write ? '寫' : '看'} ${ok.map((d) => `${d}/`).join('、')} 裡的檔。` }
    const full = path.resolve(dir, r), base = path.resolve(dir, top)
    
    if (full !== base && !full.startsWith(base + path.sep)) return { error: '路徑不能跑出你的資料夾。' }
    if (!folder && !full.endsWith('.md')) return { error: '只能是 .md 檔。' }
    return { full, top }
  }
  return {
    name: 'my_files',
    description: '你自己資料夾裡的檔：diary/ 日記（一天一個檔，例如 diary/2026-11-14.md）、notes/ 筆記、thoughts/ 想法（一個主題一個檔）、persona/ 人設名字約定、認識/ 你現在對某個人或某件事的理解（一個主題一個檔、檔名就是標題，頁和頁用 [[標題]] 連；認識/目錄.md 每頁一行寫這一頁講什麼，wiki_open 能看目錄和頁面。認識頁預設限私訊，第一個非空行只有 <!-- 公開 --> 才讓所有群組、語音和遊戲看整頁，目錄除外；引用別人的原話時照抄、寫上出處，之後對得回去），live/ 是程式整理給你看的（只能讀，例如 live/相關的記憶.md）。action=list 看一個資料夾裡有哪些檔（path 給資料夾）；read 讀一個檔；write 把整個檔寫成 text（沒有就新建，日記已有正文只能 append 或 replace）；append 在檔尾接上 text；replace 把檔裡的 old 換成 text。',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'read', 'write', 'append', 'replace'] }, path: { type: 'string', description: '例如 diary/2026-11-14.md、notes/說話備忘.md、thoughts。' }, text: { type: 'string', description: 'write／append／replace 用：要寫的字。' }, old: { type: 'string', description: 'replace 用：要換掉的原文（要一字不差）。' } }, required: ['action', 'path'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }] },
    async execute(args = {}, exec = {}) {
      try {
        const action = String(args.action ?? '')
        if (exec.publicOnly && !outsideWiki({ name: 'my_files', what: String(args.path ?? '') }))
          return { ok: false, note: '這裡只能用 wiki_open 看公開的認識頁。' }
        if (action === 'list') {
          const w = where(args.path, { folder: true })
          if (w.error) return { ok: false, note: w.error }
          
          
          
          if (!fs.existsSync(w.full)) return w.full === path.resolve(dir, w.top) ? { ok: true, note: `（空的：${w.top}/ 還沒有任何檔${FILE_DIRS.write.includes(w.top) ? '，寫第一個檔時會自己建' : ''}。）` } : { ok: false, note: `沒有 ${args.path} 這個資料夾。` }
          if (!fs.statSync(w.full).isDirectory()) return { ok: false, note: `${args.path} 是一個檔，不是資料夾；看內容用 read。` }
          const names = fs.readdirSync(w.full, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort()
          return { ok: true, note: names.length ? names.join('\n') : '（空的）' }
        }
        if (action === 'read') {
          const w = where(args.path)
          if (w.error) return { ok: false, note: w.error }
          if (!fs.existsSync(w.full)) return { ok: false, note: `沒有 ${args.path}。` }
          onRead(args.path)
          const t = fs.readFileSync(w.full, 'utf8')
          return { ok: true, note: t.length > FILE_MAX ? `${t.slice(0, FILE_MAX)}…（後面還有 ${t.length - FILE_MAX} 字）` : t || '（空的）' }
        }
        if (!['write', 'append', 'replace'].includes(action)) return { ok: false, note: 'action 是 list、read、write、append、replace 其中一個。' }
        const w = where(args.path, { write: true })
        if (w.error) return { ok: false, note: w.error }
        if (typeof args.text !== 'string' || (action !== 'replace' && !args.text.trim())) return { ok: false, note: '缺少要寫的正文 text，原檔沒變。' }
        const text = args.text
        if (text.length > FILE_MAX) return { ok: false, note: `一次最多 ${FILE_MAX} 字。` }
        fs.mkdirSync(path.dirname(w.full), { recursive: true })
        if (action === 'write' && w.top === 'diary' && fs.existsSync(w.full) && hasDiaryBody(fs.readFileSync(w.full, 'utf8'))) return { ok: false, note: '這篇日記已有內容。加寫用 append，修改一段用 replace。' }
        if (action === 'write') { fs.writeFileSync(w.full, text); return { ok: true, note: `寫好了 ${args.path}（${text.length} 字）。` } }
        if (action === 'append') {
          const had = fs.existsSync(w.full) ? fs.readFileSync(w.full, 'utf8') : ''
          fs.writeFileSync(w.full, `${had}${had && !had.endsWith('\n') ? '\n' : ''}${text}`)
          return { ok: true, note: `接上了 ${args.path}。` }
        }
        if (!fs.existsSync(w.full)) return { ok: false, note: `沒有 ${args.path}。` }
        const had = fs.readFileSync(w.full, 'utf8')
        const old = String(args.old ?? '')
        if (!old || !had.includes(old)) return { ok: false, note: '檔裡找不到 old 那段（要一字不差），先 read 看一下。' }
        const changed = had.replace(old, () => text)
        if (!changed.trim() || (w.top === 'diary' && (!hasDiaryBody(changed) || (had.includes(PRIVATE_DIARY) && !changed.includes(PRIVATE_DIARY))))) return { ok: false, note: '這樣會清空正文或移除日記的私人標記，原檔沒變。' }
        fs.writeFileSync(w.full, changed)
        return { ok: true, note: `換好了 ${args.path}。` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}
