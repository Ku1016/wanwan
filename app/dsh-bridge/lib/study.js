



import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson } from './home.js'
import { BRIDGE_DIR, HOME_DIR } from './paths.js'

export const STUDY_FILE = path.join(HOME_DIR, 'live', 'study.json')
export const QUIZ_FILE = path.join(BRIDGE_DIR, 'study-quiz.jsonl')

export const STUDY = { quote: 300, phrase: 20, text: 200, source: 100, inPrompt: 20, sourceMs: 48 * 3600_000, quizAfterMs: 20 * 3600_000, quizTimes: 2, quizBatch: 3 }


export function readStudy(file = STUDY_FILE) {
  const d = readJson(file, {})
  return Array.isArray(d.items) ? d.items.filter((it) => it && Number.isInteger(it.id) && it.phrase && it.quote) : []
}

const squash = (s) => String(s ?? '').replace(/\s+/g, '')


export function studyLines(file = STUDY_FILE) {
  const items = readStudy(file).slice(-STUDY.inPrompt)
  return items.length ? `### 你學到的說法（study）\n${items.map((it) => `- 「${it.phrase}」：原文「${it.quote.replace(/\s+/g, ' ').slice(0, 80)}」（${it.source}）／你造的：${it.mine}`).join('\n')}` : ''
}


export function studyTool({ file = STUDY_FILE, now = () => Date.now(), inSource = null } = {}) {
  return {
    name: 'study',
    description: `學習筆記：你看別人怎麼說話時，想學起來的說法記在這裡，之後每次開口前都看得到最近 ${STUDY.inPrompt} 條。action=add 記一條，五樣都要：source（在哪看到的，例如哪個吧、哪個問題）、quote（原文，照抄，最多 ${STUDY.quote} 字；程式會去你最近 ${STUDY.sourceMs / 3600_000} 小時用 forum 讀到的、或派小弟拿回來的東西裡對，一個字不一樣就不收）、phrase（原文裡你想學的那個說法，最多 ${STUDY.phrase} 字，要是原文裡的字）、learned（你學到什麼：這說法什麼時候用、什麼意思）、mine（你自己用這個說法造一句）。action=list 看全部。記不記、記哪句你決定。`,
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'list'] }, source: { type: 'string' }, quote: { type: 'string' }, phrase: { type: 'string' }, learned: { type: 'string' }, mine: { type: 'string' } }, required: ['action'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒記成：${out.note}]` }] },
    async execute(args = {}) {
      try {
        const items = readStudy(file)
        if (args.action === 'list') return { ok: true, note: items.length ? items.map((it) => `#${it.id} 「${it.phrase}」（${it.source}）\n   原文：${it.quote}\n   學到：${it.learned}\n   我造的：${it.mine}`).join('\n') : '學習筆記還是空的。' }
        if (args.action !== 'add') return { ok: false, note: 'action 是 add 或 list。' }
        const v = Object.fromEntries(['source', 'quote', 'phrase', 'learned', 'mine'].map((k) => [k, String(args[k] ?? '').trim()]))
        const missing = Object.entries({ source: '出處', quote: '原文', phrase: '想學的說法', learned: '學到什麼', mine: '自己造一句' }).filter(([k]) => !v[k]).map(([, zh]) => zh)
        if (missing.length) return { ok: false, note: `還缺：${missing.join('、')}。五樣都要寫。` }
        if (v.quote.length > STUDY.quote) return { ok: false, note: `原文太長了，${STUDY.quote} 字以內，挑最關鍵的那一段。` }
        if (v.phrase.length > STUDY.phrase) return { ok: false, note: `想學的說法 ${STUDY.phrase} 字以內，只寫那個說法本身。` }
        if (v.source.length > STUDY.source || v.learned.length > STUDY.text || v.mine.length > STUDY.text) return { ok: false, note: `出處 ${STUDY.source} 字以內，學到什麼和自己造的句子各 ${STUDY.text} 字以內。` }
        if (!squash(v.quote).includes(squash(v.phrase))) return { ok: false, note: `「${v.phrase}」不在你寫的原文裡。想學的說法要是原文裡照抄的字。` }
        if (inSource && !inSource(v.quote)) return { ok: false, note: `這段原文在你最近 ${STUDY.sourceMs / 3600_000} 小時用 forum 讀到的、派小弟拿回來的東西，或程式收集的小雨在群裡說的話（live/學習素材/）裡找不到。原文要照抄，一個字都不能改（簡體就照簡體）；還沒去看的話先去看。` }
        if (items.some((it) => squash(it.phrase) === squash(v.phrase))) return { ok: false, note: `「${v.phrase}」已經記過了。` }
        const id = Math.max(0, ...items.map((it) => it.id)) + 1
        writeJson(file, { items: [...items, { id, at: now(), ...v }] })
        return { ok: true, note: `記下了 #${id}「${v.phrase}」。現在有 ${items.length + 1} 條。` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}


export function inHelperResults(quote, eventsFile, { now = Date.now(), within = STUDY.sourceMs } = {}) {
  const want = squash(quote)
  if (!want) return false
  let text = ''
  try { text = fs.readFileSync(eventsFile, 'utf8') } catch { return false }
  const calls = new Map() 
  const body = (content) => squash((content ?? []).map((b) => b?.text ?? '').join(''))
  for (const l of text.split('\n')) {
    if (!l.includes('"tool/') && !l.includes('小弟做完')) continue
    let e
    try { e = JSON.parse(l) } catch { continue }
    if (now - e.time > within) continue
    if (e.type === 'tool/call') calls.set(e.data?.callId, e.data?.name === 'helper' || e.data?.name === 'forum') 
    else if (e.type === 'tool/result' && calls.get(e.data?.message?.toolCallId) && body(e.data.message.content).includes(want)) return true
    
    else if (e.type === 'user/message' && body(e.data?.content).startsWith('（小弟做完') && body(e.data.content).includes(want)) return true
  }
  return false
}


export function countUsage(items, talkRows = [], groupRows = []) {
  const said = [...talkRows.flatMap((r) => (r.her ?? []).map((text) => ({ at: Date.parse(r.at), text }))), ...groupRows.filter((r) => r.mine).map((r) => ({ at: Date.parse(r.at), text: r.text }))]
  const out = new Map()
  for (const it of items) {
    const hits = said.filter((s) => s.at > it.at && squash(s.text).includes(squash(it.phrase)))
    out.set(it.id, { count: hits.length, examples: hits.slice(-3).map((h) => ({ at: h.at, text: String(h.text).slice(0, 80) })) })
  }
  return out
}


export const readQuiz = (file = QUIZ_FILE) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) } catch { return [] } }


export function quizDue(items, quizzes, { now = Date.now(), force = false } = {}) {
  const times = new Map()
  for (const q of quizzes) times.set(q.id, (times.get(q.id) ?? 0) + 1)
  return items.filter((it) => (force || now - it.at >= STUDY.quizAfterMs) && (times.get(it.id) ?? 0) < STUDY.quizTimes).sort((a, b) => (times.get(a.id) ?? 0) - (times.get(b.id) ?? 0) || a.at - b.at).slice(0, STUDY.quizBatch)
}



export async function runQuiz({ file = STUDY_FILE, quizFile = QUIZ_FILE, makeScene, answer, sameIdea = async () => false, now = () => Date.now(), force = false } = {}) {
  const due = quizDue(readStudy(file), readQuiz(quizFile), { now: now(), force })
  const out = []
  for (const it of due) {
    try {
      const msg = String(await makeScene(it) ?? '').trim()
      if (!msg) continue
      const reply = String(await answer(msg) ?? '').trim()
      const used = squash(reply).includes(squash(it.phrase)) ? 'yes' : (await sameIdea(it, reply).catch(() => false)) ? 'variant' : 'no'
      const row = { at: new Date(now()).toISOString(), id: it.id, phrase: it.phrase, msg, reply, used }
      fs.mkdirSync(path.dirname(quizFile), { recursive: true, mode: 0o700 })
      fs.appendFileSync(quizFile, `${JSON.stringify(row)}\n`, { mode: 0o600 })
      out.push(row)
    } catch { /* 公開版省略內部註記 */ }
  }
  return out
}
