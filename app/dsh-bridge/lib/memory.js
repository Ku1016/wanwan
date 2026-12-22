
import fs from 'node:fs'
import path from 'node:path'

const LIST_MAX = 300
// 記憶分層參考 dsh-ming-memory。
const PERSONA = [['persona/人設.md', '人設'], ['persona/名字.md', '名字'], ['persona/約定.md', '約定']]


function read(file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}


function readJsonl(file) {
  return read(file).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
}


export function homeMemory(home, { talkFile = '', outboxFile = '' } = {}) {
  const newest = (a) => a.reverse().slice(0, LIST_MAX)
  const persona = PERSONA.map(([file, label]) => ({ file, label, text: read(path.join(home, file)).trim() }))
  const diaryDir = path.join(home, 'diary')
  let files = []
  try { files = fs.readdirSync(diaryDir).filter((f) => f.endsWith('.md')).sort().reverse() } catch { /* 公開版省略內部註記 */ }
  const diaries = files.slice(0, 60).map((f) => ({ date: f.replace(/\.md$/, ''), text: read(path.join(diaryDir, f)).trim() }))
  const talks = talkFile ? newest(readJsonl(talkFile).map((x) => ({ at: x.at, kind: x.kind === 'wake' ? 'wake' : 'say', me: String(x.me ?? ''), her: (Array.isArray(x.her) ? x.her : []).map(String) }))) : []
  const outbox = outboxFile ? newest(readJsonl(outboxFile).map((x) => ({ at: x.at, text: String(x.text ?? '') }))) : []
  const seed = read(path.join(home, 'AGENTS.md')).trim()
  return { persona, diaries, talks, outbox, seed }
}
