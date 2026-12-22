





import fs from 'node:fs'
import path from 'node:path'
import { askJudge } from './subconscious.js'
import { askModel, exitCheck, privateGuide, systemText } from './mind.js'
import { HOME_DIR, SILENT, TALK_FILE } from './home.js'
import { privateRecent } from './index.js'
import { isOn } from './settings.js'
import { readQuiz } from './study.js'
import { KINDS, quizLearned } from './lessons.js'


export const SCENES = ['深夜睡不著', '剛起床', '上課中偷傳訊息', '打遊戲打到一半', '吃飯的時候', '心情不好', '很興奮想分享一件事', '隨口問一個問題', '抱怨一件小事', '忙到沒空多說', '剛忙完很累', '無聊想找人聊天']
const LINES = { pick: 12, min: 2, max: 60 } 


export function pastLines(talkFile = TALK_FILE, { rand = Math.random, n = LINES.pick } = {}) {
  let rows = []
  try { rows = fs.readFileSync(talkFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) } catch { return [] }
  const clean = (s) => String(s ?? '').split('\n\n（')[0].replace(/^(?:（[^（）]*）\s*)+/, '').replace(/\s+/g, ' ').trim()
  const all = [...new Set(rows.filter((r) => r.kind === 'say').map((r) => clean(r.me)).filter((t) => t.length >= LINES.min && t.length <= LINES.max))]
  const out = []
  while (out.length < n && all.length) out.push(...all.splice(Math.floor(rand() * all.length), 1))
  return out
}


export async function quizNow({ force = false, judge = askJudge, ask = askModel, dir = HOME_DIR, lessonsFile, batch, talkFile = dir === HOME_DIR ? TALK_FILE : path.join(dir, 'talk.jsonl'), recent = dir === HOME_DIR ? privateRecent() : '', rand = Math.random, ...opts } = {}) {
  
  
  const answer = async (msg) => {
    const draft = String((await ask({ messages: [{ role: 'system', content: systemText(dir) }, { role: 'user', content: [privateGuide(msg), msg].filter(Boolean).join('\n\n') }] })).message.content ?? '').trim()
    if (!draft || SILENT.test(draft) || !isOn('mech:gate')) return draft
    return String(await exitCheck(draft, msg, { dir, ask, judge, recent, looseTalk: true }).catch(() => draft) ?? '').trim() || draft
  }
  
  const aim = (it) => (it.kind === 'meme' ? '讓回話的人有機會自然用上這個梗' : it.kind === 'note' ? '讓回話的人用得上這一條筆記' : '讓回話的人回這句時用得上這一條')
  
  return quizLearned({
    force, dir, ...(lessonsFile ? { lessonsFile } : {}), ...(batch ? { batch } : {}), ...(opts.quizFile ? { quizFile: opts.quizFile } : {}), ...(opts.now ? { now: opts.now } : {}),
    
    makeScene: async (it) => {
      const lines = rand() < 0.5 ? pastLines(talkFile, { rand }) : []
      if (lines.length >= 3) {
        const r = await judge(`汀晚（AI）有一條${KINDS[it.kind]}：「${it.text}」。下面是星夢以前真的在私訊跟她說過的話，挑一句最能${aim(it)}的；都用不上就回 0。\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n只輸出 JSON：{"n": 第幾句或 0}`)
        const pick = lines[Number(r?.n) - 1]
        if (pick) return { msg: pick, src: 'talk' }
      }
      const where = SCENES[Math.floor(rand() * SCENES.length)]
      const r = await judge(`汀晚（AI）有一條${KINDS[it.kind]}：「${it.text}」。寫一句朋友在私訊裡會說的話（場合：${where}；20 字以內、口語、繁體中文、不能提到這一條本身、不能叫她做或不做這件事），${aim(it)}。\n只輸出 JSON：{"msg":"那句話"}`)
      return { msg: r?.msg, src: 'sim' }
    },
    answer,
  })
}


export function quizzedToday(now = Date.now(), quizFile) {
  const day = new Date(now).toDateString()
  return readQuiz(quizFile).some((q) => new Date(Date.parse(q.at)).toDateString() === day)
}
