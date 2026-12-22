


import fs from 'node:fs'
import path from 'node:path'
import { clockStamp, parseAlarm, readJson, writeJson } from './home.js'
import { HOME_DIR } from './paths.js'

export const PLAN_FILE = path.join(HOME_DIR, 'live', 'plan.json')



export const PLAN = { open: 20, text: 200, note: 300, notes: 5, staleMs: 3 * 3600_000 }
export const STATUS = { todo: '想做', doing: '正在做', done: '做完了', dropped: '不做了' }



export function readPlan(file = PLAN_FILE, now = Date.now()) {
  const d = readJson(file, {})
  return Array.isArray(d.items) ? d.items.filter((it) => it && Number.isInteger(it.id) && it.text && (it.status === 'todo' || it.status === 'doing') && now - Math.max(it.updatedAt, it.when ?? 0) < PLAN.staleMs) : []
}

const stamp = (t) => clockStamp(new Date(t)).slice(5, 16) 

const whenText = (it, now) => (it.when ? `（排在 ${stamp(it.when)}${now > it.when ? '，時間過了' : ''}）` : '')
const line = (it, now) => { const n = it.notes?.at(-1); return `#${it.id} ${it.text}${whenText(it, now)}${n?.text ? `（${stamp(n.at)} 記的：${n.text}）` : ''}` }


export function planFacts(file = PLAN_FILE, now = Date.now()) {
  const items = readPlan(file, now)
  const doing = items.filter((it) => it.status === 'doing'), todo = items.filter((it) => it.status === 'todo')
  if (!doing.length && !todo.length) return '你的計畫本現在是空的（plan 可以寫下你想做的事和做到哪）。'
  return ['你的計畫本（plan 可以改）：', doing.length ? `正在做：${doing.map((it) => line(it, now)).join('；')}` : '', todo.length ? `想做：${todo.map((it) => line(it, now)).join('；')}` : ''].filter(Boolean).join('\n')
}

export function planLine(file = PLAN_FILE, now = Date.now()) {
  const doing = readPlan(file, now).filter((it) => it.status === 'doing')
  return doing.length ? `（你的計畫本裡正在做：${doing.map((it) => line(it, now)).join('；')}）` : ''
}


export function usedToday(actsFile, now = Date.now()) {
  const day0 = new Date(now).setHours(0, 0, 0, 0)
  const used = new Map()
  try {
    for (const l of fs.readFileSync(actsFile, 'utf8').split('\n')) {
      let a
      try { a = JSON.parse(l) } catch { continue }
      
      if (a?.name && !a.late && a.at >= day0 && a.at <= now) used.set(a.name, { n: (used.get(a.name)?.n ?? 0) + 1, at: a.at })
    }
  } catch { /* 公開版省略內部註記 */ }
  return used
}
const usedText = (used) => [...used].map(([name, u]) => `${name} ${u.n} 次（最後 ${stamp(u.at).slice(6)}）`).join('、')



export function todayLine(actsFile, now = Date.now()) {
  const used = usedToday(actsFile, now)
  return used.size ? `（你今天用過的工具：${usedText(used)}）` : ''
}



export function elsewhereFacts({ file = PLAN_FILE, actsFile = '', now = Date.now() } = {}) {
  const items = readPlan(file, now)
  const used = usedToday(actsFile, now)
  return [
    items.length ? `你的計畫本（在私訊那邊用 plan 寫的，群組這邊沒有這個工具）：${items.map((it) => `[${STATUS[it.status]}] ${line(it, now)}`).join('；').replace(/。+$/, '')}。` : '', 
    used.size ? `你今天在私訊那邊用過的工具：${usedText(used)}。` : '',
  ].join('')
}


export function planTool({ file = PLAN_FILE, now = () => Date.now() } = {}) {
  
  const lastId = (items) => Math.max(Number(readJson(file, {}).last) || 0, 0, ...items.map((it) => it.id))
  const save = (items, last = lastId(items)) => writeJson(file, { last, items: items.filter((it) => it.status === 'todo' || it.status === 'doing') })
  const gone = `做完（done）、不做了（dropped）的馬上拿掉，超過 ${PLAN.staleMs / 3600_000} 小時沒再改狀態或記進度的也會自動拿掉（排了時間的留到那個時間過後 ${PLAN.staleMs / 3600_000} 小時）`
  
  const whenOf = (v) => (v ? parseAlarm(v, new Date(now()))?.getTime() ?? false : null)
  const badWhen = { ok: false, note: 'when 看不懂：寫 HH:MM（今天；已經過了就算明天）或 YYYY-MM-DD HH:MM。' }
  const show = (items) => {
    const rows = items.map((it) => `#${it.id} [${STATUS[it.status]}] ${it.text}${whenText(it, now())}${(it.notes ?? []).map((n) => `\n   ${clockStamp(new Date(n.at)).slice(5, 16)} ${n.text}`).join('')}`)
    return rows.length ? rows.join('\n') : '計畫本是空的。'
  }
  return {
    name: 'plan',
    description: `你自己的計畫本：想做的事、正在做的事、做到哪。寫什麼、做不做、先做哪件都是你決定。你自己醒來時會看到本子裡現在有什麼。action=add 加一件想做的事（text，最多 ${PLAN.text} 字）；action=update 改 id 那件：status 可以是 todo（想做）、doing（正在做）、done（做完了）、dropped（不做了），note 寫這次做到哪、下次從哪接（最多 ${PLAN.note} 字，每件留最近 ${PLAN.notes} 筆）；action=list 看全部。還沒做完的最多 ${PLAN.open} 件。本子裡只留你現在打算做的：${gone}；還想做就再寫一次。add、update 都可以寫 when（打算幾點做）：時間到了程式不會叫醒你，你醒來時看得到；要到點醒來用 alarm。`,
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'list'] }, text: { type: 'string', description: 'add 用：想做什麼。' }, id: { type: 'integer', description: 'update 用：哪一件。' }, status: { type: 'string', enum: Object.keys(STATUS), description: 'update 用：改成哪個狀態。' }, note: { type: 'string', description: 'update 用：這次做到哪、下次從哪接。' }, when: { type: 'string', description: 'add、update 用：打算幾點做，寫 HH:MM（今天；已經過了就算明天）或 YYYY-MM-DD HH:MM。不寫就是沒排時間。' } }, required: ['action'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }] },
    async execute(args = {}) {
      try {
        const items = readPlan(file, now())
        if (args.action === 'list') return { ok: true, note: show(items) }
        if (args.action === 'add') {
          const text = String(args.text ?? '').trim()
          if (!text) return { ok: false, note: '要寫 text：想做什麼。' }
          if (text.length > PLAN.text) return { ok: false, note: `太長了，${PLAN.text} 字以內（細節可以之後用 note 記）。` }
          if (items.length >= PLAN.open) return { ok: false, note: `還沒做完的已經有 ${PLAN.open} 件，先把做完的標 done、不做的標 dropped。` }
          const when = whenOf(args.when)
          if (when === false) return badWhen
          const id = lastId(items) + 1
          items.push({ id, text, status: 'todo', at: now(), updatedAt: now(), notes: [], ...(when ? { when } : {}) })
          save(items, id)
          return { ok: true, note: `記下了 #${id}${when ? `，排在 ${stamp(when)}（到時候程式不會叫醒你，要到點醒來用 alarm）` : ''}。現在還沒做完的有 ${items.length} 件。` }
        }
        if (args.action === 'update') {
          const it = items.find((x) => x.id === Number(args.id))
          if (!it) return { ok: false, note: `計畫本裡現在沒有 #${args.id}（${gone}），plan list 看得到現在有哪些。` }
          const note = String(args.note ?? '').trim()
          const when = whenOf(args.when)
          if (when === false) return badWhen
          if (!args.status && !note && !when) return { ok: false, note: '要給 status（todo、doing、done、dropped）、note（做到哪）或 when（幾點做）至少一樣。' }
          if (args.status && !STATUS[args.status]) return { ok: false, note: 'status 是 todo、doing、done、dropped 其中一個。' }
          if (note.length > PLAN.note) return { ok: false, note: `note 太長了，${PLAN.note} 字以內。` }
          if (args.status) it.status = args.status
          if (when) it.when = when
          if (note) it.notes = [...(it.notes ?? []), { at: now(), text: note }].slice(-PLAN.notes)
          it.updatedAt = now()
          save(items)
          if (it.status === 'done' || it.status === 'dropped') return { ok: true, note: `#${it.id} 標成「${STATUS[it.status]}」，從計畫本拿掉了。` }
          return { ok: true, note: `#${it.id} 現在是「${STATUS[it.status]}」${note ? '，進度記下了' : ''}${when ? `，排在 ${stamp(when)}` : ''}。` }
        }
        return { ok: false, note: 'action 是 add、update、list 其中一個。' }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}
























export const RECENT_ACTS = { windowMs: 20 * 60_000, max: 6, what: 120, got: 150 }


export function recentActsFact({ acts = [], now = Date.now() } = {}) {
  const all = (acts ?? []).filter((a) => a?.name && a.at <= now && a.at > now - RECENT_ACTS.windowMs), used = all.slice(-RECENT_ACTS.max)
  if (!used.length) return ''
  const one = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }
  const ago = (t) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s} 秒前` : `${Math.floor(s / 60)} 分鐘前` }
  
  const got = (a) => a.name === 'see_image'
    ? String(a.got ?? '').replace(/^(畫面(?:和聲音)?)接在下面（(\d+) 個）。/u, '當時附了$1（$2 個），這行只是紀錄。')
    : a.got
  const min = Math.round(RECENT_ACTS.windowMs / 60_000)
  return [all.length > used.length ? `你這 ${min} 分鐘用過 ${all.length} 次工具，下面是最近 ${used.length} 次（程式記的，舊的在前）：` : `你這 ${min} 分鐘用過的工具（程式記的，舊的在前）：`,
    ...used.map((a) => `- ${ago(a.at)} ${a.name} ${one(a.what, RECENT_ACTS.what)} → ${one(got(a), RECENT_ACTS.got)}`)].join('\n')
}

export const withRecentActs = (board, fact) => [String(board ?? '').trim(), String(fact ?? '').trim()].filter(Boolean).join('\n\n')
