



import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'


export const CONTEXT = { dm: path.join(BRIDGE_DIR, 'context-dm.jsonl'), group: path.join(BRIDGE_DIR, 'context-group.jsonl'), keep: { dm: 500, group: 1500 }, slack: 1.2 }

const counts = new Map() 
const linesOf = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) } catch { return [] } }


export function keepRound(file, entry, keep) {
  if (!file || (process.env.NODE_TEST_CONTEXT && (file === CONTEXT.dm || file === CONTEXT.group))) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (!counts.has(file)) counts.set(file, linesOf(file).length)
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`)
  counts.set(file, counts.get(file) + 1)
  if (counts.get(file) > Math.ceil(keep * CONTEXT.slack)) {
    const rows = linesOf(file).slice(-keep)
    fs.writeFileSync(file, rows.length ? `${rows.join('\n')}\n` : '')
    counts.set(file, rows.length)
  }
}


export const readRounds = (file) => linesOf(file).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })




export function sectionOf(text, head) {
  const s = String(text ?? ''), i = head ? s.indexOf(head) : -1
  if (i < 0) return null
  const lines = s.slice(i).split('\n')
  let n = 1
  while (n < lines.length && lines[n].startsWith('- ')) n += 1
  return { start: i, end: i + lines.slice(0, n).join('\n').length, items: n - 1 }
}



const wordSpots = (text, words, sec) => words.flatMap((w) => {
  const q = `「${w}」`, out = []
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) out.push([i, i + q.length])
  return out
}).filter(([a]) => !sec || a < sec.start || a >= sec.end)



export function marksOf(round, heads) {
  const b = sectionOf(round?.think, heads.board)
  const writes = round?.writes ?? [], ws = writes.map((w) => sectionOf(w?.text, heads.reply))
  return {
    board: b?.items ?? 0, reply: ws[0]?.items ?? 0, rewrite: Math.max(0, writes.length - 1), words: [...new Set(writes.flatMap((w) => w?.words ?? []))],
    marks: { think: b ? [[b.start, b.end]] : [], writes: ws.map((x, i) => [...(x ? [[x.start, x.end]] : []), ...wordSpots(String(writes[i]?.text ?? ''), writes[i]?.words ?? [], x)].sort((p, q) => p[0] - q[0])) },
  }
}
