





import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'


export const QQ_SAMPLES = { file: process.env.NODE_TEST_CONTEXT ? '' : path.join(BRIDGE_DIR,'bridges.json') }


export function excludedQQ(rows, room, list) {
  const excluded = new Set()
  if (!/^qq:\d+$/.test(room)) return excluded
  if (list === undefined) {
    if (!QQ_SAMPLES.file) return excluded
    try { list = JSON.parse(fs.readFileSync(QQ_SAMPLES.file,'utf8'))?.qq?.noSample } catch { return excluded }
  }
  if (!Array.isArray(list) || !list.length) return excluded
  const seen = new Set()
  for (const r of rows) {
    if (r.room !== room || typeof r.uid !== 'string' || !/^qq:\d+$/.test(r.uid) || seen.has(r.uid)) continue
    seen.add(r.uid)
    if (list.includes(createHash('sha256').update(r.uid).digest('hex'))) excluded.add(r.uid)
  }
  return excluded
}

export const AI_NAMES = ['小雨', '雲偶', 'ExampleBot', 'Claude', '汀晚', '晚晚']
export const HUMAN_NAMES = ['星夢', '小禾']


const AI_MARK = /AI|ＡＩ|(?<![A-Za-z])ai(?![A-Za-z])|的鱼|的魚|的小鱼|肥鱼|鱼[）)]|魚[）)]|家的|团子|Bot|bot|管家|[（(][^（）()，,、。\s]{1,8}(?:的|'s|’s)[）)]/
const NOT_AI = /不是\s*ai/i 


export function isAiName(name) {
  const n = String(name ?? '')
  if (HUMAN_NAMES.some((h) => n.includes(h)) || NOT_AI.test(n)) return false
  return AI_NAMES.some((a) => n.includes(a)) || AI_MARK.test(n)
}











export const AI_LOOK = { min: 20, pic: 0.05, at: 0.05, dot: 0.3, noAt: 0.01, allDot: 0.6, saveMs: 60_000, file: path.join(BRIDGE_DIR, 'ai-look.json') }
const baseOf = (name) => String(name ?? '').replace(/[（(].*$/, '').trim() || String(name ?? '').trim() 

const lookOf = (text) => {
  
  const own = String(text ?? '').replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '').replace(/（他回覆的那則[\s\S]*$/, ''), words = own.replace(/（傳了[\s\S]*$/, '')
  return [/\[表情包|\[圖片\]|\[語音\]|\[影片\]|\[檔案|（傳了 \d+/.test(own), /@\S/.test(words), /。/.test(words)]
}
let look = null 
const onDisk = (file) => !(file === AI_LOOK.file && process.env.NODE_TEST_CONTEXT) 
function lookState(file = AI_LOOK.file) {
  if (look?.file === file) return look
  look = { file, upto: 0, who: new Map(), saved: Date.now() }
  if (onDisk(file)) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'))
      look.upto = Number(d.upto) || 0
      for (const [k, v] of Object.entries(d.who ?? {})) if (Array.isArray(v)) look.who.set(k, v.map((x) => Number(x) || 0))
    } catch { /* 公開版省略內部註記 */ }
  }
  return look
}
function saveLook(s) {
  s.saved = Date.now()
  if (!onDisk(s.file)) return
  try { fs.mkdirSync(path.dirname(s.file), { recursive: true }); fs.writeFileSync(s.file, JSON.stringify({ upto: s.upto, who: Object.fromEntries(s.who) }), { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
}
function count(s, name, text) {
  const n = baseOf(name)
  if (!n || String(name).startsWith('（')) return
  const c = s.who.get(n) ?? [0, 0, 0, 0]
  c[0] += 1
  lookOf(text).forEach((x, i) => { if (x) c[i + 1] += 1 })
  s.who.set(n, c)
}

export function noteSpeech(name, text, file = AI_LOOK.file) {
  const s = lookState(file)
  count(s, name, text)
  s.upto = Math.max(s.upto, Date.now())
  if (Date.now() - s.saved > AI_LOOK.saveMs) saveLook(s)
}

export function noteRows(rows, file = AI_LOOK.file) {
  const s = lookState(file), from = s.upto
  let n = 0
  for (const r of rows ?? []) {
    const t = Date.parse(r?.at)
    if (r?.mine || !(t > from)) continue
    count(s, r.speaker, r.text); n += 1
    if (t > s.upto) s.upto = t
  }
  if (n) saveLook(s)
  return n
}

export function looksAi(name, file = AI_LOOK.file) {
  const n = String(name ?? '')
  if (HUMAN_NAMES.some((h) => n.includes(h)) || NOT_AI.test(n)) return false
  const c = lookState(file).who.get(baseOf(n))
  return Boolean(c) && c[0] >= AI_LOOK.min && ((c[1] / c[0] <= AI_LOOK.pic && (c[2] / c[0] <= AI_LOOK.at || c[3] / c[0] >= AI_LOOK.dot)) || (c[2] / c[0] <= AI_LOOK.noAt && c[3] / c[0] >= AI_LOOK.allDot))
}


export const forLearning = (name, { mine = false, keep = '小雨' } = {}) => !mine && (String(name ?? '').startsWith(keep) || (!isAiName(name) && !looksAi(name)))
