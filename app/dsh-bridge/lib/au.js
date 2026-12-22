





import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isOn, setting } from './settings.js'
import { BRIDGE_DIR } from './paths.js'
import { actionInput, actionSchema, localAction } from './au-actions.js'
import { skillLine } from './mc.js'
import { clockStamp, groupThread, listenSpoken, ownerSaid, TALK_FILE, WAKE, WAKE_SOURCE } from './home.js'
import { groupHistory } from './group.js'
import { dropThen } from './mind.js'


export function watchBody(base, token, offline) {
  let active = true
  
  function lost() {
    if (!active) return
    active = false
    offline()
  }
  const req = http.request(base + '/au/alive', {
    method: 'POST', agent: false, headers: { authorization: `Bearer ${token}` },
  }, res => {
    req.setTimeout(0)
    if (res.statusCode === 404) active = false
    else if (res.statusCode !== 200) lost()
    res.on('error', lost).on('close', lost).resume()
  })
  req.on('error', lost)
  req.setTimeout(3000, () => req.destroy(new Error('身體沒有回應')))
  req.end()
  return () => { active = false; req.destroy() }
}

export const AU_URL_FILE = path.join(BRIDGE_DIR, 'au-url') 
export const AU = { gapMs: 5000, checkMs: 15_000, joinQuietMs: 2 * 60 * 60_000, statusMs: 5000, statusFreshMs: 30_000, recentGameMs: 2 * 60 * 60_000, notesMax: 20, seenMs: 10 * 60_000, heldCheckMs: 800, heldMaxMs: 3 * 60_000 }
const BUILT_IN = ['look', 'stop', 'help', 'keep', 'rest']






const writesDo = () => isOn('mech:planner') && isOn('mech:layers') && isOn('mech:hijack')
export const JOIN_HOW = { do: '你現在有 au 工具：要看現況就寫一行「做：au look」，要它動也是寫「做：au …」下目標——只在心裡想，身體不會動。', call: '你現在有 au 工具可以用它：do=look 看現況。' }
export const IDLE_HOW = '這是你自己的身體，只有你下目標它才會動：寫一行「做：au …」（有哪些動作見 au 工具的說明）；不想玩就不用管它。'






const DO_SWAPS = [
  ['（要說話用 chat，投票用 vote；別人說的話會幾秒一批告訴你）', '（在遊戲裡說話寫一行「做：au chat 要說的話」，投票寫「做：au vote 名字」（skip 是跳過）；只在心裡想不會說出去，寫「跟他說：」是傳給星夢的私訊、遊戲裡的人看不到。別人說的話會幾秒一批告訴你）'],
  ['（要說話用 chat，投票用 vote）', '（在遊戲裡說話寫一行「做：au chat 要說的話」，投票寫「做：au vote 名字」；只在心裡想不算，寫「跟他說：」是傳給星夢的私訊）'],
  ['（要報用 report）', '（要報就寫一行「做：au report」；只在心裡想不算報）'],
  ['跳過是 vote skip。', '跳過寫「做：au vote skip」。'], 
  
  ['（to 給房間名移過去，out 出來）', '（要出來寫一行「做：au vent out」，要移到連著的通風口寫「做：au vent 房間名」）'],
  ['；out 出來）', '；要出來寫一行「做：au vent out」）'],
  ['to 給房間名移過去，或 out 出來', '要出來寫一行「做：au vent out」，要移到連著的通風口寫「做：au vent 房間名」'],
  ['（vent 的 to 給 out 出來，給房間名移到連著的通風口：', '（要出來寫一行「做：au vent out」，要移到連著的通風口寫「做：au vent 房間名」：'],
  ['（vent 的 to 給房間名移過去，out 出來）', '（要出來寫一行「做：au vent out」，要移到連著的通風口寫「做：au vent 房間名」）'],
]
export const NEXT_HOW = '接下來要它做什麼，寫一行「做：au …」；不寫它就站著。'



export const HAND_DIRECT = ['look', 'help', 'keep', 'rest', 'chat', 'vote', 'suspect', 'practice']
const HANDS_NOTE = '在這裡寫的身體動作（走去哪、殺誰、鑽通風口、停下…）不會直接動身體，會交給遊戲那邊的你：身體只照遊戲那邊的你寫的動，那邊看得到遊戲裡發生的每件事；看現況、開會時聊天和投票在這裡照樣直接做。'
export const HAND_HOW = '要身體做，就在這邊另起一行寫「做：au …」；不寫，身體照現在的目標繼續。'



export const LINE_HOW = '（要身體做事，另起一行寫「做：au …」，像「做：au look」（看現況）、「做：au tasks」（做任務）、「做：au go 房間」、「做：au chat 要說的話」和「做：au vote 名字」（開會時）、「做：au kill 名字」（當內鬼時）；只在嘴上說它不會動。）'

export const swapDo = (text) => DO_SWAPS.reduce((t, [from, to]) => t.replace(from, to), String(text ?? ''))

export const doText = (text) => { const t = swapDo(text); return /^(目標 |會議結束)/.test(t) || /^你的身分換了[^]*現在沒有目標，站著。$/.test(t) ? `${t}${NEXT_HOW}` : t }







export function createAu({ urlFile = AU_URL_FILE, tokenFile = path.join(BRIDGE_DIR, 'token'), fetchFn = fetch, tell = async () => {}, running = () => false, turnsPerHour = () => setting('auTurnsPerHour'), now = () => Date.now(), log = () => {}, timers = true, watch = timers ? watchBody : null, valuesFile = path.join(BRIDGE_DIR, 'au-values.jsonl'), idleEach = () => isOn('mech:auIdle'), doLine = writesDo, meet = null, talk = false, validSession = null, forward = null } = {}) {
  const state = { online: false, skills: [], keep: false, lastTurnEnd: 0, shown: [], capTold: false, lastJoinTold: 0, lastMatchTold: '', mtg: '', busy: false, status: '', statusAt: 0, idleTold: false, idleWoke: false, notes: [], seen: [], held: [], lastGoalAt: 0 }

  
  function endpoint() {
    const base = fs.readFileSync(urlFile, 'utf8').trim()
    const token = fs.readFileSync(tokenFile, 'utf8').trim()
    return { base, token }
  }
  
  async function call(route, body = {}, timeoutMs = 0, { base, token } = endpoint()) {
    const res = await fetchFn(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) })
    if (!res.ok) throw new Error(`身體的程式回 ${res.status}`)
    return res.json()
  }

  
  const stamp = () => state.round ? { round: state.round, mtg: state.mtg || '' } : {};
  
  function resetRound(round) {
    if (state.meeting) meet?.over?.()
    Object.assign(state, { round, rooms: [], freeplay: false, mtg: '', meeting: false, held: [], seen: [], status: '', lastGoalAt: 0 })
  }
  let monitor = null, retry = null, generation = 0, closed = false
  
  function unwatch() {
    const old = monitor
    monitor = null
    generation++
    clearTimeout(retry)
    old?.cancel?.()
  }
  
  function listen({ base, token }) {
    if (!watch || closed || monitor?.base === base) return
    unwatch()
    const current = monitor = { base }
    current.cancel = watch(base, token, () => {
      if (monitor !== current) return
      unwatch()
      state.online = false
      state.status = ''
      retry = setTimeout(refresh, 1000)
      retry.unref?.()
    })
  }
  
  async function refresh() {
    const { round, mtg } = state, version = generation
    try {
      const address = endpoint()
      const r = await call('/au/skills', {}, 3000, address)
      if (version !== generation || state.round !== round || closed) return state.online
      if (r.round && r.round !== round) resetRound(r.round)
      if (r.mtg && !state.mtg && (!mtg || r.round !== round)) { state.mtg = r.mtg; state.meeting = true }
      state.freeplay = r.freeplay === true
      state.rooms = Array.isArray(r.rooms) ? r.rooms : []
      state.online = r.ok === true && Array.isArray(r.skills) && r.skills.length > 0
      if (state.online) { state.skills = r.skills; listen(address) }
    } catch {
      if (version !== generation || state.round !== round) return state.online
      state.online = false
    }
    if (!state.online) { state.status = ''; unwatch() }
    return state.online
  }

  
  const meetHow = (where) => (!talk ? '開會時會馬上叫醒你、把誰叫的會和誰還活著給你；別人在聊天室說的話會幾秒一批告訴你；說話用 chat、投票用 vote。'
    : `開會時：你開的會（按緊急按鈕、報屍體）馬上叫醒你；別人開的會，等聊天室有人說話、或投票時間開始才叫你，那時你寫的話會打在遊戲聊天室${where === '開會' ? '' : '（在這裡要讓遊戲裡的人看到，說話用 chat、投票用 vote）'}。`)
  const tool = (where = '私訊') => { const session = stamp(); const hands = Boolean(forward) && (where === '私訊' || where === '群組'); return {
    name: 'au',
    description: `你在 Among Us 裡的身體（身體在一局裡的時候才有這個工具）。do 寫要做什麼：look 看現況（你是船員還是內鬼、在哪、任務、看得到誰、屍體、現在的目標、你的數值、這段時間發生的事）；stop 停下現在的目標、站著；help 看一個動作的完整說明（args.name 給動作名）；keep 之後每一輪結束、你閒著，會再把遊戲裡的狀況拿給你看，直到你 rest；rest 不再自動拿給你看（身體留在遊戲裡）。其他的 do 是遊戲裡的動作，參數放 args：\n${state.skills.map(skillLine).join('\n')}\n你說去哪、做哪個任務、跟誰，怎麼走是身體的事。給人名（player）時整個名字照抄，名字中間的空白和數字也是名字的一部分（「假人 1」不是「假人」）。沒有目標時身體站著不動，任務也不會自己做。數值（懷疑、害怕、衝動…）是程式照你看到的事算的，每個數字後面寫原因；怎麼做你決定。只有害怕到很高、又跟懷疑的人獨處或燈被關的時候，身體會自己先躲開或去人多的地方，做了會告訴你。${meetHow(where)}當內鬼時有 kill、vent、sabotage、fake_task；自由練習裡能用 practice 換職業來練。現在身體還不會的：死後（鬼魂）的事、內鬼以外各職業的特殊能力；開會只接遊戲的聊天室（Discord 語音還沒接）。${where === '群組' ? `你在群裡說的話是發到群裡的，不會進遊戲的聊天室；${hands ? HANDS_NOTE : '在這裡下的目標不等它做完就回來，做完、做不了是私訊那邊的你會被叫醒看到。'}` : where === '開會' ? '開會這邊你寫的話會打在遊戲聊天室（一行一則），不用 chat；投票用 vote。' : `你不用工具時寫的字是傳給星夢私訊的。${hands ? HANDS_NOTE : ''}`}`,
    parameters: actionSchema(state.skills),
    localAction: ['遊戲', '開會'].includes(where) ? content => localAction(content, state.skills) : null,
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }] },
    async execute(args = {}, exec) {
      if (hidden(where)) return { ok: false, note: '真人對局的狀態只在遊戲和私訊顯示。' }
      const what = String(args.do ?? '').trim()
      if (session.round && session.round !== state.round) return { ok: false, note: '這一局已經結束。' }
      if (!state.online) return { ok: false, note: '身體不在一局裡。' }
      const local = ['help', 'keep', 'rest'].includes(what)
      if (!local && where === '開會' && validSession && !validSession(exec?.agent?.session?.header?.id)) return { ok: false, note: '這場會已經結束。' }
      if (!local && what !== 'look' && session.round && session.mtg !== state.mtg) {
        const note = !state.mtg ? '已經散會，這場會已經結束。' : session.mtg ? '前一場會已經結束，現在是另一場會。' : '剛開始開會，原動作沒有送出。'
        return { ok: false, note }
      }
      if (!what) return { ok: false, note: `要寫 do：${BUILT_IN.join('／')}，或一個動作名。` }
      if (where === '開會' && what === 'chat') return { ok: false, note: '開會這邊你寫的話就會打在遊戲聊天室，不用 chat；這句沒打出去，要說就直接寫。' }
      const { input, error } = actionInput({ ...args, do: what }, state.skills, state.rooms)
      if (error) return { ok: false, note: error }
      if (what === 'help') { const s = state.skills.find((x) => x.name === input.name); return s ? { ok: true, note: `${s.name}：${s.description}\n參數：${JSON.stringify(s.input_schema?.properties ?? {})}${s.input_schema?.required?.length ? `\n一定要給：${s.input_schema.required.join('、')}` : ''}` } : { ok: false, note: `沒有「${input.name ?? ''}」這個動作。有的是：${state.skills.map((x) => x.name).join('、')}` } }
      if (what === 'keep') { state.keep = true; state.capTold = false; return { ok: true, note: `好，之後每一輪結束、你閒著，會再把遊戲裡的狀況拿給你看（主人設的：一小時最多 ${turnsPerHour()} 輪）。不想再自動看就 do=rest。` } }
      if (what === 'rest') { state.keep = false; return { ok: true, note: '好，不再自動拿給你看。身體留在遊戲裡，照你最後下的目標做；目標做完、做不了、看到屍體還是會告訴你。' } }
      
      
      if (hands && !HAND_DIRECT.includes(what) && (what === 'stop' || state.skills.some((x) => x.name === what))) {
        const plain = `${what}${Object.keys(input).length ? ` ${JSON.stringify(input)}` : ''}`
        const now0 = state.status && now() - state.statusAt < AU.statusFreshMs ? `身體現在：${state.status}` : ''
        if (await forward(`（Among Us）你在${where}那邊回話時，寫了要身體做：${plain}。那邊不會動身體，身體只照遊戲這邊的你寫的做。${now0}${doLine() ? HAND_HOW : ''}`)) return { ok: true, note: `交給遊戲那邊的你了：身體只照遊戲那邊的你寫的動，那邊會看到你在這裡寫了要做 ${plain}。` }
      }
      try {
        
        const said = (r) => { const t = where === '私訊' || where === '遊戲' ? once(r.text) : String(r.text ?? ''); return doLine() ? swapDo(t) : t }
        if (what === 'look') { const r = await call('/au/look', session.round ? { round: session.round } : {}); return { ok: r.ok === true, note: said(r) } }
        if (what === 'stop') { const r = await call('/au/stop', session); return { ok: r.ok === true, note: said(r) } }
        if (!state.skills.some((x) => x.name === what)) return { ok: false, note: `沒有「${what}」這個動作。有的是：${state.skills.map((x) => x.name).join('、')}` }
        const r = await call('/au/do', { ...session, name: what, input, ...(where === '群組' ? { nowait: true } : {}) }) 
        state.idleTold = false 
        if (r.ok === true) state.lastGoalAt = now() 
        return { ok: r.ok === true, note: said(r) }
      } catch (err) { state.online = false; return { ok: false, note: `身體的程式叫不到（Among Us 可能被關掉了）：${String(err?.message ?? err).slice(0, 120)}` } }
    },
  } }

  
  
  
  const sawIt = (text) => state.seen.some((x) => x.text === text && now() - x.at < AU.seenMs)
  
  const saw = (text) => { state.seen = [...state.seen.filter((x) => x.text !== text && now() - x.at < AU.seenMs), { text, at: now() }].slice(-60) }
  const HAPPENED = '\n這段時間發生的：' 
  
  const cutBullet = (tail, text) => { const key = `\n- ${text}`, i = tail.indexOf(key); if (i < 0) return null; const rest = tail.slice(i + key.length); return rest && !rest.startsWith('\n- ') ? null : tail.slice(0, i) + rest }
  
  function once(raw) {
    const out = String(raw ?? ''), at = out.indexOf(HAPPENED)
    if (at < 0) return out
    let tail = out.slice(at + HAPPENED.length)
    const pending = new Set([...state.held, ...state.notes].map((x) => x.text)) 
    for (const x of state.seen) { if (pending.has(x.text) || !sawIt(x.text)) continue; const cut = cutBullet(tail, x.text); if (cut !== null) tail = cut }
    for (const text of pending) {
      if (cutBullet(tail, text) === null) continue
      state.held = state.held.filter((x) => x.text !== text)
      state.notes = state.notes.filter((x) => x.text !== text)
      saw(text)
    }
    return tail ? `${out.slice(0, at)}${HAPPENED}${tail}` : out.slice(0, at)
  }

  
  function remember(text) {
    const at = now()
    const same = state.notes.find((x) => x.text === text)
    if (same) { same.n++; same.last = at } else state.notes.push({ at, last: at, n: 1, text })
    state.notes = state.notes.slice(-AU.notesMax)
  }

  
  function notes() {
    if (!state.notes.length) return ''
    const hm = (t) => new Date(t).toTimeString().slice(0, 5)
    const out = `（Among Us 這段時間記著、沒叫醒你的事：\n${state.notes.map((x) => `- ${hm(x.at)} ${x.text}${x.n > 1 ? `（${hm(x.at)}～${hm(x.last)} 同一件 ${x.n} 次）` : ''}`).join('\n')}）`
    for (const x of state.notes) saw(x.text)
    state.notes = []
    return out
  }

  
  const wake = (text) => { const n = notes(); return tell(n ? `${text}\n\n${n}` : text) }

  
  async function onEvent(ev = {}) {
    
    if (ev.run && ev.run !== state.run) {
      if (state.run && ev.kind !== 'joined') return { woke: false }
      state.run = ev.run
      state.seq = 0
    }
    if (ev.round && Number.isFinite(ev.seq)) {
      if (ev.round === state.sequenceRound && ev.seq <= state.seq) return { woke: false }
      state.sequenceRound = ev.round
      state.seq = ev.seq
    }
    if (ev.round && !state.round && ev.kind !== 'left') state.round = ev.round
    if (ev.kind !== 'joined' && ev.round && state.round && state.round !== ev.round) return { woke: false }
    
    if (ev.kind === 'left') {
      const result = state.held.find(h => h.result)
      if (result) ev = { ...ev, text: result.text + '\n' + (ev.text ?? '') }
    }
    if (ev.kind === 'joined' || ev.kind === 'left') resetRound(ev.kind === 'joined' ? ev.round : '')
    if (ev.meeting === 'start') {
      if (state.meeting) meet?.over?.()
      state.mtg = ev.mtg || ''
    } else if (ev.meeting && (!state.meeting || (ev.mtg && ev.mtg !== state.mtg))) return { woke: false }
    if (ev.meeting === 'over') {
      state.mtg = ''
      state.meeting = false
    }
    if (meet && ev.kind === 'event' && ['start', 'chat', 'voting'].includes(ev.meeting)) { state.meeting = true; await meet.onEvent(ev); return { woke: true } }
    if (meet && ev.meeting === 'over') { const said = meet.over?.() ?? ''; if (said && (state.freeplay || !ev.round)) ev = { ...ev, text: `${ev.text ?? ''}\n${said}` } }
    const text = String(ev.text ?? '').trim()
    if (ev.kind === 'joined') {
      await refresh()
      if (ev.round && ev.round !== state.round) return { woke: false }
      state.idleTold = false 
      state.idleWoke = false 
      
      if (ev.round && ev.freeplay === false) {
        if (state.lastMatchTold === ev.round) { remember(text); return { woke: false } }
        state.lastMatchTold = ev.round
      } else if (now() - state.lastJoinTold < AU.joinQuietMs) { remember(text); return { woke: false } }
      state.lastJoinTold = now()
      await wake(`（Among Us）${text}${doLine() ? JOIN_HOW.do : JOIN_HOW.call}要不要玩、做什麼你決定。`)
      return { woke: true }
    }
    if (ev.kind === 'left') {
      state.online = false
      if (state.keep) { state.keep = false; await wake(`（Among Us）${text}你說過要繼續玩，所以告訴你一聲；身體不在一局裡的時候沒辦法再自動拿狀況給你看，回來之後要繼續再說一次 do=keep。`); return { woke: true } }
      if (ev.freeplay === false) { await wake(`（Among Us）${text}`); return { woke: true } } 
      remember(text) 
      return { woke: false }
    }
    
    
    
    
    
    if (ev.kind === 'idle' && text) {
      if (state.idleTold && !ev.again) return { woke: false }
      state.idleTold = true
      if (!ev.again && state.idleWoke && !idleEach()) { remember(text); return { woke: false } }
      state.idleWoke = true
      await wake(`（Among Us）${text}${doLine() ? IDLE_HOW : ''}`)
      return { woke: true }
    }
    if (ev.kind === 'note' && text) { if (!text.includes('聊天室有人說話')) remember(text); return { woke: false } }
    if (ev.kind === 'event' && text) {
      
      if (running()) { state.held.push({ text, at: now(), ...(ev.result === true ? { result: true } : {}) }); return { woke: false, held: true } }
      saw(text)
      await wake(`（Among Us）${doLine() ? doText(text) : text}`)
      return { woke: true }
    }
    return { woke: false }
  }

  
  async function pullStatus() {
    if (!state.online) { state.status = ''; return }
    const { round, mtg } = state, version = generation
    let r
    try { r = await call('/au/status', {}, 2000) } catch { if (version === generation && round === state.round && mtg === state.mtg) state.status = ''; return }
    if (version !== generation || !state.online || round !== state.round || mtg !== state.mtg) return
    if (r.round && r.round !== round) resetRound(r.round)
    state.status = String(r.text ?? '')
    state.statusAt = now()
    
    if (round && r.round === round && mtg && r.mtg === '' && state.meeting) {
      await onEvent({ kind: 'event', round, mtg, meeting: 'over', text: '會議結束，回到遊戲裡了。' })
    }
  }

  
  function lastGameAt() {
    try {
      const fd = fs.openSync(valuesFile, 'r')
      try { const size = fs.fstatSync(fd).size, n = Math.min(size, 4096), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); return Number(JSON.parse(buf.toString('utf8').trim().split('\n').at(-1)).at) || 0 } finally { fs.closeSync(fd) }
    } catch { return 0 }
  }

  
  
  
  
  const hidden = where => where === '群組' && state.online && state.round && !state.freeplay
  function line(where = '私訊') {
    if (hidden(where)) return '（你正在玩 Among Us。）'
    let out = ''
    if (state.online) out = state.status && now() - state.statusAt < AU.statusFreshMs ? `${state.status}${doLine() ? LINE_HOW : ''}` : ''
    else { const last = lastGameAt(); if (last && now() - last < AU.recentGameMs) out = `（你現在沒有在 Among Us 的一局裡；最後在一局裡是 ${new Date(last).toTimeString().slice(0, 5)}）` }
    if (out) log(`${where}附上 Among Us：`, out)
    return out
  }

  
  async function flushHeld() {
    const got = state.held.splice(0)
    if (!got.length) return
    for (const h of got) saw(h.text)
    
    const lines = got.map((h, i) => (!doLine() ? h.text : i === got.length - 1 && state.lastGoalAt <= h.at ? doText(h.text) : swapDo(h.text)))
    for (const [i, h] of got.entries()) if (now() - h.at >= 5000) lines[i] = `（${Math.floor((now() - h.at) / 1000)} 秒前）${lines[i]}`
    await wake(`（Among Us）${lines.join('\n')}`)
  }
  
  const flushSoon = () => { if (state.held.length && (!running() || now() - state.held[0].at > AU.heldMaxMs)) flushHeld().catch((err) => log('Among Us 留著的事沒叫成', String(err?.message ?? err).slice(0, 120))) }

  
  const turnEnded = () => { state.lastTurnEnd = now(); if (timers && state.held.length) setTimeout(flushSoon, AU.heldCheckMs).unref?.() }

  
  async function tick() {
    if (!state.keep) return { woke: false, why: '她沒說要繼續玩' }
    if (!state.online) return { woke: false, why: '身體不在一局裡' }
    if (state.meeting) return { woke: false, why: '開會中（開會那條在聽聊天室）' } 
    if (state.busy || running()) return { woke: false, why: '她正在一輪裡' }
    if (now() - state.lastTurnEnd < AU.gapMs) return { woke: false, why: '上一輪才剛結束' }
    state.shown = state.shown.filter((t) => now() - t < 3600_000)
    const max = turnsPerHour()
    state.busy = true
    try {
      if (state.shown.length >= max) {
        if (state.capTold) return { woke: false, why: '到上限了，已經告訴過她' }
        state.capTold = true
        const free = new Date(state.shown[0] + 3600_000)
        await wake(`（Among Us）這一小時已經自動拿遊戲狀況給你看 ${state.shown.length} 輪，到主人設的上限了。${String(free.getHours()).padStart(2, '0')}:${String(free.getMinutes()).padStart(2, '0')} 之前不會再自動拿給你看；這中間你自己醒來、有事告訴你的時候，au 工具照樣能用。`)
        return { woke: true, why: '告訴她到上限了' }
      }
      state.capTold = false
      let r
      const before = stamp()
      try { r = await call('/au/look', before, 10_000) } catch { state.online = false; return { woke: false, why: '身體的程式叫不到' } }
      if (state.meeting || (before.round && state.round !== before.round)) return { woke: false, why: '局面已換' }
      if (r.ok !== true) { state.online = false; return { woke: false, why: '身體不在一局裡' } }
      state.shown.push(now())
      await wake(`（Among Us）你說過要繼續玩，上一輪結束了。現在遊戲裡：\n${r.text ?? ''}\n（不想再自動看就用 au 的 do=rest。你不用工具時寫的字是傳到星夢私訊的。）`)
      return { woke: true, why: '' }
    } finally { state.busy = false; state.lastTurnEnd = now() }
  }

  let checker = null, ticker = null, statusTimer = null
  if (timers) {
    statusTimer = setInterval(() => { pullStatus().catch(() => {}); flushSoon() }, AU.statusMs); statusTimer.unref?.() 
    checker = setInterval(() => { refresh().catch(() => {}) }, AU.checkMs); checker.unref?.()
    ticker = setInterval(() => { tick().catch((err) => log('Among Us 那一輪沒叫成', String(err?.message ?? err).slice(0, 120))) }, AU.gapMs); ticker.unref?.()
    refresh().catch(() => {})
  }
  
  async function say(text) {
    try { const r = await call('/au/do', { ...stamp(), name: 'chat', input: { text } }, 10_000); return { ok: r.ok === true, note: String(r.text ?? '') } } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 120) } }
  }
  
  async function meetingStatus() {
    if (!state.meeting || !state.mtg) return null
    const before = stamp()
    const result = await call('/au/meeting', before, 2000).catch(() => undefined)
    if (before.round !== state.round || before.mtg !== state.mtg || result?.ok === false) return null
    return result?.skipVoteWake ? result : result?.text
  }
  return { meetingStatus, tools: (where = '私訊') => (!hidden(where) && state.online && state.skills.length ? [tool(where)] : []), onEvent, turnEnded, refresh, tick, close: () => { closed = true; unwatch(); clearInterval(checker); clearInterval(ticker); clearInterval(statusTimer) }, line, notes, pullStatus, flushHeld, say, state }
}





export const MEET = { head: '【Among Us 開會・遊戲聊天室', gapMs: 3200, lineMax: 100 }

export const MEET_SPEAK = { tidy: dropThen, draftSay: () => isOn('mech:draft'), dodgeSay: () => isOn('mech:dodge') }
export function createAuMeeting(options = {}) {
  let current = meetingSession(options)
  return {
    onEvent(ev) {
      if (ev.meeting === 'start') {
        current.over()
        current = meetingSession(options)
      }
      return current.onEvent(ev)
    },
    over: () => current.over(), accepts: id => current.accepts(id),
    rows: () => current.rows(), running: () => current.running(),
    history: n => current.history(n), chatLines: n => current.chatLines(n),
  }
}


export function meetingGap(text, gapMs = MEET.gapMs) {
  return gapMs > 0 ? Math.max(gapMs, Math.min(8000, 1200 + [...text].length * 100)) : 0
}


function meetingSession({ mind, currentFacts = null, say = async () => ({ ok: false, note: '沒接上遊戲' }), now = () => Date.now(), waitMs = WAKE.replyWaitMs, gapMs = MEET.gapMs, log = () => {} } = {}) {
  let active = true, cancel
  let sid = '', busy = false, again = false, rows = [], fresh = [], facts = '', cut = Infinity, sending = Promise.resolve(), lastSent = 0
  const spoken = new Set()
  const stamp = () => new Date(now()).toISOString()
  
  const send = (line) => {
    sending = sending.then(async () => {
      if (!active) return
      
      const text = line.slice(0, MEET.lineMax).replace(/[\uD800-\uDBFF]$/, '')
      const wait = lastSent + meetingGap(text, gapMs) - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      if (!active) return
      const r = await say(text).catch((err) => ({ ok: false, note: String(err?.message ?? err) }))
      if (!active) return
      lastSent = Date.now()
      if (r?.ok) rows.push({ at: stamp(), place: 'au', speaker: '你', text, mine: true })
      else log('開會那條這句沒打出去：', text.slice(0, 40), String(r?.note ?? '').slice(0, 80))
    })
    return sending
  }
  
  const batch = (lines) => (lines.length ? [`${MEET.head} · ${clockStamp(new Date(now()))}】`, ...lines.map((r) => `${r.speaker}${r.called ? '（叫你）' : ''}：${r.text}`), '', facts].join('\n') : facts)
  
  async function once(text) {
    if (!sid) sid = String((await mind.sc.create())?.sessionId ?? '')
    if (!active) return
    const head = text.slice(0, 80)
    let heard = false, finish
    const done = new Promise((r) => { finish = r })
    cancel = finish
    const offSay = listenSpoken({ on: mind.on }, sid, (x) => { for (const l of String(x).split('\n').map((t) => t.trim()).filter(Boolean)) send(l) }, spoken)
    const offEnd = mind.on('session/event', (s, e) => {
      if (s?.header?.id !== sid) return
      if (e?.type === 'user/message' && (e.data?.content ?? []).some((b) => String(b?.text ?? '').startsWith(head))) heard = true
      if (e?.type === 'turn/end' && heard) finish()
    })
    const timer = setTimeout(finish, waitMs)
    timer.unref?.()
    try {
      await mind.sc.prompt({ sessionId: sid, mode: 'queue', content: [{ type: 'text', text }] }) 
      await done
    } finally { clearTimeout(timer); offSay(); offEnd() }
    if (spoken.size > 500) spoken.clear()
    await sending
  }
  
  async function wake() {
    if (busy) { again = true; return }
    busy = true
    try {
      do {
        const delayed = again
        again = false
        if (delayed && currentFacts) {
          
          let latest
          try { latest = await currentFacts() } catch { /* 公開版省略內部註記 */ }
          if (!active || latest === null) break
          
          if (latest?.skipVoteWake && !fresh.length && !again) break
          if (latest && !again) facts = latest.text ?? latest
          again = false
        }
        const lines = fresh.splice(0)
        cut = lines.length ? rows.indexOf(lines[0]) : rows.length 
        await once(batch(lines))
      } while (active && (again || fresh.length))
    } catch (err) { log('開會那條沒叫醒她：', String(err?.message ?? err).slice(0, 120)) } finally { busy = false }
  }
  
  function onEvent(ev = {}) {
    if (!active) return Promise.resolve()
    if (ev.meeting === 'start') { rows = []; fresh = []; cut = Infinity; facts = String(ev.text ?? ''); return ev.mine || ev.voting ? wake() : Promise.resolve() } 
    if (ev.text) facts = String(ev.text)
    if (ev.meeting === 'chat') for (const c of ev.chat ?? []) { const r = { at: stamp(), place: 'au', speaker: `${c.who}${c.dead ? '（死了）' : ''}`, text: String(c.text ?? ''), called: Boolean(c.called) }; rows.push(r); fresh.push(r) }
    return wake()
  }
  
  function over() {
    active = false
    cancel?.()
    const got = rows.slice(-12)
    rows = []; fresh = []; facts = ''; cut = Infinity
    return got.length ? `這場會聊天室說了（最後 ${got.length} 句）：\n${got.map((r) => `- ${r.mine ? '你' : r.speaker}：${r.text}`).join('\n')}` : ''
  }
  return {
    onEvent, over, accepts: id => Boolean(active && sid && sid === id), rows: () => rows, running: () => busy,
    chatLines: (n = 20) => rows.slice(-n).map((r) => `${r.mine ? '你' : r.speaker}：${r.text}`).join('\n'),
    history: (budget) => groupHistory(rows.slice(0, cut), [], 'au', { before: Infinity, budget }),
  }
}


export function meetingHeard(text) {
  const [head, ...rest] = String(text ?? '').split('\n')
  if (!head?.startsWith(MEET.head)) return ''
  const chat = []
  for (const l of rest) { if (!l.trim()) break; const m = /^(.+?)(（叫你）)?：(.*)$/.exec(l); if (m) chat.push({ who: m[1], called: Boolean(m[2]), text: m[3] }) }
  const pick = chat.filter((c) => c.called).at(-1) ?? chat.at(-1)
  return pick ? `${pick.who}：${pick.text}` : ''
}






export function createAuThread({ mind, scope = () => '', out = () => {}, talkFile = TALK_FILE, groupLogFile = '', now = () => Date.now(), waitMs = WAKE.replyWaitMs } = {}) {
  let sid = '', busy = false, chain = Promise.resolve()
  const spoken = new Set()
  async function once(text, expected) {
    if (expected !== scope()) return []
    try {
      const rows = groupLogFile ? fs.readFileSync(groupLogFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
      for (const th of [ownerSaid(rows, now()), groupThread(rows, now())]) if (th && !text.includes(th)) text = `${text}\n${th}`
    } catch { /* 公開版省略內部註記 */ }
    if (!sid) sid = String((await mind.sc.create())?.sessionId ?? '')
    const got = await mind.sc.resolveAgent(sid)
    if (expected !== scope()) return []
    if (!got?.agent) throw got?.error ?? new Error('遊戲那條叫不起來')
    const her = [], head = text.slice(0, 80)
    let heard = false, finish
    const done = new Promise((r) => { finish = r })
    const offSay = listenSpoken({ on: mind.on }, sid, (x) => { her.push(x); out(x) }, spoken)
    
    const offEnd = mind.on('session/event', (s, e) => {
      if (s?.header?.id !== sid) return
      if (e?.type === 'user/message' && (e.data?.content ?? []).some((b) => String(b?.text ?? '').startsWith(head))) heard = true
      if (e?.type === 'turn/end' && heard) finish()
    })
    const timer = setTimeout(finish, waitMs)
    timer.unref?.()
    busy = true
    try {
      got.agent.followup({ id: `xiaxi-au-${randomUUID()}`, role: 'user', content: [{ type: 'text', text }], source: { kind: WAKE_SOURCE } })
      await done
    } finally { clearTimeout(timer); offSay(); offEnd(); busy = false }
    if (spoken.size > 500) spoken.clear()
    try { fs.mkdirSync(path.dirname(talkFile), { recursive: true, mode: 0o700 }); fs.appendFileSync(talkFile, `${JSON.stringify({ at: new Date(now()).toISOString(), kind: 'wake', sub: 'au', her })}\n`, { mode: 0o600 }) } catch { /* 公開版省略內部註記 */ }
    return her
  }
  
  const tell = (text) => { const expected = scope(); const p = chain.then(() => once(String(text ?? ''), expected)); chain = p.catch(() => {}); return p }
  return { tell, running: () => busy, sessionId: () => sid }
}
