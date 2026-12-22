



import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { clockStamp, readJson, writeJson } from './home.js'
import { HOME_DIR } from './paths.js'
import { recordVersion, versionHistory } from './memory-history.js'


export const MEMORIES_FILE = path.join(HOME_DIR, 'live', 'memories.json')

export const LEVELS = { 骨: { days: Infinity, note: '不淡（身份、底線）' }, 釘: { days: Infinity, note: '不淡（重大決定）' }, 記: { days: 60, note: '60 天沒想起就不進開場' }, 絮: { days: 14, note: '14 天' }, 塵: { days: 1, note: '1 天' } }
export const TRUST = { 高: '可以直接引用', 中: '涉及事實要核實', 負: '只能當線索' }
export const MEMORY_LIMIT = { chars: 300, source: 80, list: 200, result: 12_000 } 
const DAY_MS = 86400_000


export const RECALL_SLOW = { perHit: 0.5, maxHits: 6 }

export const FORGET = { days: 180, levels: ['記', '絮', '塵'] }

export const MOOD_FILE = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'dsh-mood.json')
export const MOOD_FP = { reconsolidate: 0.15 }

export const PATIENCE = { perHour: 10 }

export function patienceNow(s, now = Date.now(), perHour = PATIENCE.perHour) {
  const p = Number(s?.patience ?? 100), at = Number(s?.patienceAt)
  if (!Number.isFinite(p)) return 100
  return at > 0 ? Math.min(100, p + perHour * Math.max(0, now - at) / 3_600_000) : p
}

export const MERGE = { min: 8, levels: ['絮', '塵'] }
export const MERGED_FILE = path.join(path.dirname(MEMORIES_FILE), 'memories-merged.jsonl')


export function readMood(file = MOOD_FILE) {
  const s = readJson(file, null)
  if (!s || typeof s !== 'object') return null
  const d = s.dims ?? {}
  const n = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : 0)
  return { mood: String(s.current ?? ''), dims: { affection: n(d.affection), disappointment: n(d.disappointment), selfEsteem: n(d.selfEsteem) } }
}


export function moodMatch(a, b) {
  if (!a?.dims || !b?.dims) return null
  const k = ['affection', 'disappointment', 'selfEsteem']
  const dist = Math.sqrt(k.reduce((s, x) => s + ((a.dims[x] ?? 0) - (b.dims[x] ?? 0)) ** 2, 0))
  return Math.max(0, 1 - dist / (200 * Math.sqrt(3)))
}


export function fadeDays(it) {
  const days = LEVELS[it.level]?.days ?? 0
  return days === Infinity ? days : days * (1 + RECALL_SLOW.perHit * Math.min(it.hits ?? 0, RECALL_SLOW.maxHits))
}


export function isForgotten(it, now = Date.now()) {
  const age = now - (it.touchedAt ?? it.at ?? 0)
  return FORGET.levels.includes(it.level) && age >= Math.max(FORGET.days, fadeDays(it)) * DAY_MS
}


export const memoryId = (text) => createHash('sha1').update(String(text).trim()).digest('hex').slice(0, 10)


export function readMemories(file = MEMORIES_FILE) {
  const d = readJson(file, {})
  return Array.isArray(d.items) ? d.items.filter((it) => it && it.id && it.text && LEVELS[it.level]) : []
}


export function writeMemories(items, file = MEMORIES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeJson(file, { items })
}


export function inOpening(it, now = Date.now()) {
  const days = fadeDays(it)
  return days === Infinity || now - (it.touchedAt ?? it.at ?? 0) < days * DAY_MS
}


export function revisionNote(it, showSource = true) {
  if (!Number.isFinite(it.editedAt)) return ''
  const first = Number.isFinite(it.at) ? clockStamp(new Date(it.at)).slice(0, 16) : '日期不詳'
  const edited = clockStamp(new Date(it.editedAt)).slice(0, 16)
  return `最初記下於 ${first}，目前文字改寫於 ${edited}${showSource ? '，' + (it.source || '本版來源未記') : ''}`
}


export function memoryLine(it, showRevisionSource = true) {
  const note = revisionNote(it, showRevisionSource) || it.source
  return `#${it.id} [${it.level}·${it.trust}] ${it.text}${note ? `（${note}）` : ''}`
}


const isolated = (file, history) => Boolean(history && path.relative(file, history) &&
  path.relative(MEMORIES_FILE, file) && path.relative(MEMORIES_FILE, history))


function linkVersion(it, file, history, op, from, now, items) {
  if (!history) { if (op) delete it.vid; return true }
  if (!isolated(file, history)) return false
  try {
    const vid = recordVersion(history, op, from, now, items)
    if (vid) it.vid = vid
    return true
  } catch { return false }
}

const historyError = () => ({ ok: false, note: '試驗版本未能保存，記憶條目沒有更動。' })


export function addMemory({ text, level, trust, source = '' } = {}, { file = MEMORIES_FILE, now = Date.now(), mood = null, history = null } = {}) {
  const t = String(text ?? '').trim()
  if (!t) return { ok: false, note: '要給 text。' }
  if (t.length > MEMORY_LIMIT.chars) return { ok: false, note: `一條最多 ${MEMORY_LIMIT.chars} 字，現在 ${t.length} 字。` }
  if (!LEVELS[level]) return { ok: false, note: `level 是 ${Object.keys(LEVELS).join('、')} 其中一個。` }
  if (!TRUST[trust]) return { ok: false, note: `trust 是 ${Object.keys(TRUST).join('、')} 其中一個。` }
  const items = readMemories(file)
  const id = memoryId(t)
  const was = items.find((it) => it.id === id)
  if (was) {
    if (!linkVersion(was, file, history, null, [], now, items)) return historyError()
    Object.assign(was, { level, trust, touchedAt: now })
    writeMemories(items, file)
    return { ok: true, note: `這句已經記過了（#${id}），改成 ${level}·${trust}，從現在重新算。`, item: was }
  }
  const item = { id, text: t, level, trust, source: String(source ?? '').trim().slice(0, MEMORY_LIMIT.source), at: now, touchedAt: now, hits: 0, ...(mood ? { mood } : {}) }
  if (!linkVersion(item, file, history, 'add', [], now, items)) return historyError()
  items.push(item)
  writeMemories(items, file)
  return { ok: true, note: `記下了（#${id}）。`, item }
}


export function updateMemory(id, { level, trust, text, source } = {}, { file = MEMORIES_FILE, now = Date.now(), history = null, showRevisionSource = true } = {}) {
  const items = readMemories(file)
  const it = items.find((x) => x.id === String(id ?? '').replace(/^#/, ''))
  if (!it) return { ok: false, note: `沒有 #${id}。` }
  if (level !== undefined && !LEVELS[level]) return { ok: false, note: `level 是 ${Object.keys(LEVELS).join('、')} 其中一個。` }
  if (trust !== undefined && !TRUST[trust]) return { ok: false, note: `trust 是 ${Object.keys(TRUST).join('、')} 其中一個。` }
  let t = it.text
  if (text !== undefined) {
    t = String(text).trim()
    if (!t || t.length > MEMORY_LIMIT.chars) return { ok: false, note: `text 要有字、最多 ${MEMORY_LIMIT.chars} 字。` }
    if (items.some((x) => x !== it && x.id === memoryId(t))) return { ok: false, note: '已經有一條一模一樣的。' }
  }
  const changed = t !== it.text
  if (!linkVersion(it, file, history, changed ? 'update' : null, [it], now, items)) return historyError()
  if (changed) Object.assign(it, { text: t, id: memoryId(t), editedAt: now, source: String(source ?? '').trim().slice(0, MEMORY_LIMIT.source) })
  Object.assign(it, { ...(level !== undefined ? { level } : {}), ...(trust !== undefined ? { trust } : {}), touchedAt: now })
  writeMemories(items, file)
  return { ok: true, note: `改好了：${memoryLine(it, showRevisionSource)}${!changed && source !== undefined ? '（內容沒變，出處沒改）' : ''}` }
}


export function mergeMemories(ids, { text, level, trust, source = '' } = {}, { file = MEMORIES_FILE, mergedFile = path.join(path.dirname(file), 'memories-merged.jsonl'), now = Date.now(), mood = null, history = null, showRevisionSource = true } = {}) {
  const want = [...new Set((Array.isArray(ids) ? ids : String(ids ?? '').split(/[,，、\s]+/)).map((x) => String(x).replace(/^#/, '')).filter(Boolean))]
  if (want.length < 2) return { ok: false, note: 'ids 至少要兩條。' }
  const items = readMemories(file)
  const old = want.map((id) => items.find((it) => it.id === id))
  const miss = want.filter((_, i) => !old[i])
  if (miss.length) return { ok: false, note: `沒有 ${miss.map((x) => '#' + x).join('、')}。` }
  const t = String(text ?? '').trim()
  if (!t || t.length > MEMORY_LIMIT.chars) return { ok: false, note: `text 要有字、最多 ${MEMORY_LIMIT.chars} 字。` }
  if (!LEVELS[level]) return { ok: false, note: `level 是 ${Object.keys(LEVELS).join('、')} 其中一個。` }
  if (!TRUST[trust]) return { ok: false, note: `trust 是 ${Object.keys(TRUST).join('、')} 其中一個。` }
  const id = memoryId(t)
  if (items.some((x) => x.id === id && !want.includes(id))) return { ok: false, note: `已經有一條一模一樣的（#${id}），把它也放進 ids。` }
  const at = Math.min(...old.map(it => it.at ?? now))
  const keep = old.find(it => it.text === t)
  
  const editedAt = keep ? keep.editedAt ?? (keep.at !== at ? keep.at : undefined) : now
  const item = { id, text: t, level, trust,
    source: keep ? keep.source : String(source ?? '').trim().slice(0, MEMORY_LIMIT.source) || `本版來源未記，合併自 ${want.map((x) => '#' + x).join('、')}`,
    at, ...(Number.isFinite(editedAt) && { editedAt }), touchedAt: now,
    hits: Math.max(...old.map((it) => it.hits ?? 0)), ...(mood ? { mood } : {}) }
  if (keep?.vid) item.vid = keep.vid
  if (!linkVersion(item, file, history, keep ? null : 'merge', old, now, items)) return historyError()
  fs.mkdirSync(path.dirname(mergedFile), { recursive: true })
  fs.appendFileSync(mergedFile, old.map((it) => JSON.stringify({ ...it, mergedInto: id, mergedAt: now }) + '\n').join(''))
  writeMemories([...items.filter((it) => !want.includes(it.id)), item], file)
  return { ok: true, note: `合成一條了：${memoryLine(item, showRevisionSource)}；舊的 ${want.length} 條搬到 live/memories-merged.jsonl。` }
}


export const fragmentCount = (file = MEMORIES_FILE) => readMemories(file).filter((it) => MERGE.levels.includes(it.level)).length


export function touchMemories(ids, { file = MEMORIES_FILE, now = Date.now(), mood = null } = {}) {
  const want = new Set(ids)
  if (!want.size) return 0
  const items = readMemories(file)
  let n = 0
  for (const it of items) {
    if (!want.has(it.id)) continue
    it.touchedAt = now
    it.hits = (it.hits ?? 0) + 1
    if (mood) {
      it.recallMood = { ...mood, at: now }
      if (it.mood?.dims) for (const k of Object.keys(mood.dims)) it.mood.dims[k] = Math.round(((it.mood.dims[k] ?? 0) * (1 - MOOD_FP.reconsolidate) + mood.dims[k] * MOOD_FP.reconsolidate) * 10) / 10
    }
    n += 1
  }
  if (n) writeMemories(items, file)
  return n
}


export function searchMemories(keyword, { file = MEMORIES_FILE, now = Date.now(), showRevisionSource = true } = {}) {
  const words = String(keyword ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return { ok: false, note: '要給 text（要找的字）。' }
  const hits = readMemories(file).filter((it) => words.every((w) => it.text.toLowerCase().includes(w)))
  if (!hits.length) return { ok: true, note: '沒找到。' }
  const where = (it) => (inOpening(it, now) ? '在開場' : isForgotten(it, now) ? '已遺忘' : '淡了')
  return { ok: true, note: hits.map((it) => `${memoryLine(it, showRevisionSource)}｜${where(it)}｜想起 ${it.hits ?? 0} 次`).join('\n') }
}


export function listMemories({ file = MEMORIES_FILE, now = Date.now(), showRevisionSource = true } = {}) {
  const items = readMemories(file).sort((a, b) => (b.touchedAt ?? 0) - (a.touchedAt ?? 0))
  if (!items.length) return '還沒有記憶條目。'
  const on = items.filter((it) => inOpening(it, now))
  const gone = items.filter((it) => !inOpening(it, now) && isForgotten(it, now))
  const off = items.filter((it) => !inOpening(it, now) && !isForgotten(it, now))
  const feel = (m) => (m?.dims ? `（好感 ${m.dims.affection}／失望 ${m.dims.disappointment}／自我肯定 ${m.dims.selfEsteem}${m.mood ? `，${m.mood}` : ''}）` : '')
  const fmt = (it) => `${memoryLine(it, showRevisionSource)}｜上次想起 ${clockStamp(new Date(it.touchedAt ?? it.at)).slice(0, 16)}、共 ${it.hits ?? 0} 次${it.mood ? `｜記下時的心情${feel(it.mood)}` : ''}`
  return [
    `在開場的 ${on.length} 條：`, ...on.slice(0, MEMORY_LIMIT.list).map(fmt),
    ...(off.length ? ['', `淡了、不在開場的 ${off.length} 條（自動回憶還翻得到）：`, ...off.slice(0, MEMORY_LIMIT.list).map(fmt)] : []),
    ...(gone.length ? ['', `已遺忘的 ${gone.length} 條（自動回憶還翻得到但排在後面；改它就回來）`] : []),
  ].join('\n')
}



export function rememberTool(home, group, { file = MEMORIES_FILE, now = () => Date.now(), moodFile = '', history = null } = {}) {
  const trial = Boolean(home && isolated(file, history))
  const levels = Object.entries(LEVELS).map(([k, v]) => `${k}（${v.note}）`).join('、')
  const trusts = Object.entries(TRUST).map(([k, v]) => `${k}（${v}）`).join('、')
  return {
    name: 'remember',
    resultChars: MEMORY_LIMIT.result, 
    description: `記憶條目：一條一條記你想留著的事。level 有五檔：${levels}；沒想起超過那個天數就不放進每段對話的開場，但不刪，自動回憶還翻得到，被翻到或你改它就從那天重新算；被自動回憶翻到一次，那條的天數就多 ${RECALL_SLOW.perHit * 100}%（最多算 ${RECALL_SLOW.maxHits} 次）。${FORGET.levels.join('、')} ${FORGET.days} 天沒想起算已遺忘：自動回憶還翻得到但排在後面，改它就回來。trust 是這條能不能當事實用：${trusts}。記下時會蓋上你當時的心情（dsh-mood 的）。action=add 記一條（text 最多 ${MEMORY_LIMIT.chars} 字、level、trust，source 寫是哪來的）；action=list 看全部；action=search 用 text 找（含已遺忘的）；action=update 改 id 那條的 level、trust 或 text；action=merge 把 ids 那幾條零碎的合成一條（text、level、trust 是合成後的），舊的搬走不刪。同一句話只會有一條。`,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'list', 'search', 'update', 'merge', ...(trial ? ['history'] : [])] },
        ...(trial && { asOf: { type: 'integer', description: 'history 選填，查該毫秒當時的版本，省略則列出各版。' } }),
        text: { type: 'string', description: 'add／update／merge 用：這條記什麼；search 用：要找的字（空白分開，每個都要有）。' },
        level: { type: 'string', enum: Object.keys(LEVELS), description: 'add／update／merge 用：哪一檔。' },
        trust: { type: 'string', enum: Object.keys(TRUST), description: 'add／update／merge 用：可信度。' },
        source: { type: 'string', description: 'add、update 改文字或 merge 用，這一版的出處。改文字沒填就不沿用原出處。' },
        id: { type: 'string', description: 'update 用：哪一條。' },
        ids: { type: 'array', items: { type: 'string' }, description: 'merge 用：要合成一條的那幾條（至少兩條）。' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.note }],
    },
    async execute(args = {}, exec) {
      const sid = exec?.agent?.session?.header?.id
      if (!sid || ![home?.state.sessionId, group?.state.sessionId].filter(Boolean).includes(sid)) return { ok: false, note: '這個只能在私訊和群組那段用。' }
      const opts = { file, now: now(), history, showRevisionSource: sid === home?.state.sessionId && sid !== group?.state.sessionId && !exec.publicOnly && !exec.inVoice }
      
      if (args.action === 'history' && trial) {
        if (sid !== home.state.sessionId || sid === group?.state.sessionId || exec.owner !== true || exec.publicOnly !== false ||
            exec.kind !== 'user' || exec.channel !== 'dm' || exec.inVoice !== false) return { ok: false, note: '只有本人文字私訊能查。' }
        const it = readMemories(file).find(x => x.id === String(args.id ?? '').replace(/^#/, ''))
        if (!it) return { ok: false, note: '沒有這條現行記憶。' }
        return versionHistory(history, it, args.asOf, opts.now)
      }
      if (args.action === 'add') return addMemory(args, { ...opts, mood: readMood(moodFile) })
      if (args.action === 'update') return updateMemory(args.id, args, opts)
      if (args.action === 'list') return { ok: true, note: listMemories(opts) }
      if (args.action === 'search') return searchMemories(args.text, opts)
      if (args.action === 'merge') return mergeMemories(args.ids, args, { ...opts, mood: readMood(moodFile) })
      return { ok: false, note: 'action 是 add、list、search、update、merge 其中一個。' }
    },
  }
}
