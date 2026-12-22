


import fs from 'node:fs'
import path from 'node:path'
import { clockStamp, HOME_DIR, TALK_FILE } from './home.js'
import { GROUP_LOG_FILE, readGroupLog } from './group.js'
import { askJudge } from './subconscious.js'


export const DREAM = { dir: path.join(HOME_DIR, 'live', '夢'), pick: 8, backMs: 2 * 86_400_000, fragChars: 80 }


const jsonl = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }


export function dreamFragments({ talkRows = [], groupRows = [], t = Date.now(), pick = DREAM.pick, backMs = DREAM.backMs, fragChars = DREAM.fragChars, rand = Math.random } = {}) {
  const recent = (r) => t - Date.parse(r.at) <= backMs
  const all = [
    ...talkRows.filter((r) => r.kind === 'say' && recent(r)).flatMap((r) => [`星夢：${r.me ?? ''}`, ...(r.her ?? []).map((h) => `你：${h}`)]),
    ...groupRows.filter((r) => recent(r) && !String(r.speaker).startsWith('（')).map((r) => `${r.mine ? '你' : r.speaker}：${r.text ?? ''}`),
  ].map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.replace(/^[^：]*：/, '').length >= 4).map((x) => (x.length > fragChars ? `${x.slice(0, fragChars)}…` : x))
  for (let i = all.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [all[i], all[j]] = [all[j], all[i]] }
  return all.slice(0, pick)
}


export async function dreamText(fragments, ask = (p) => askJudge(p, { timeoutMs: 120_000 })) {
  const j = await ask(`下面是汀晚（AI）這兩天聽過、說過的幾個片段，順序是亂的。把它們拼成一段夢：像人睡著時做的夢一樣，跳躍、場景會突然換、片段會變形混在一起，不用合理。用第一人稱「我」，150～300 字繁體中文，只寫夢裡發生的事，不解釋、不寫夢的意義、不寫醒來。
只輸出 JSON：{"dream": "夢的內容"}

${fragments.map((f) => `- ${f}`).join('\n')}`)
  return typeof j?.dream === 'string' ? j.dream.trim().slice(0, 800) : ''
}


export async function dream({ t = Date.now(), dir = DREAM.dir, talkFile = TALK_FILE, groupLogFile = GROUP_LOG_FILE, ask, rand } = {}) {
  const frags = dreamFragments({ talkRows: jsonl(talkFile), groupRows: readGroupLog(groupLogFile), t, rand })
  if (frags.length < 3) return null
  const text = await dreamText(frags, ...(ask ? [ask] : []))
  if (!text) return null
  const d = new Date(t), p2 = (n) => String(n).padStart(2, '0')
  const name = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.md`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), `# 夢（${clockStamp(d)}）\n\n休息的時候，潛意識把這兩天的片段拼起來的，不是真的發生過。\n\n${text}\n\n拼進來的片段：\n${frags.map((f) => `- ${f}`).join('\n')}\n`)
  return { rel: `live/夢/${name}`, at: t }
}
