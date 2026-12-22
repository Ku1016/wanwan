





import fs from 'node:fs'
import path from 'node:path'
import { setting } from './settings.js'
import { BRIDGE_DIR } from './paths.js'

export const MC_URL_FILE = path.join(BRIDGE_DIR, 'mc-url') 
export const MC = { gapMs: 5000, checkMs: 15_000, guideChars: 4000, heardMax: 20, joinQuietMs: 10 * 60_000 }
const BUILT_IN = ['look', 'stop', 'guide', 'help', 'keep', 'rest']


export function mcTurn(kind, said, text) {
  if (kind === 'user') return /\b(?:minecraft|mc)\b|麥塊|麦块|我的世界/i.test(said ?? '')
  return kind === 'plugin:xiaxi-bridge' && /^（Minecraft(?: 的聊天室)?）/.test(text ?? '')
}


export function skillLine(s) {
  const need = new Set(s.input_schema?.required ?? [])
  const params = Object.keys(s.input_schema?.properties ?? {}).map((k) => (need.has(k) ? k : `${k}?`)).join(', ')
  return `${s.name}(${params}) ${String(s.description ?? '').split(/[。\n]/)[0].slice(0, 60)}`
}



export function createMc({ urlFile = MC_URL_FILE, tokenFile = path.join(BRIDGE_DIR, 'token'), fetchFn = fetch, tell = async () => {}, running = () => false, enabled = () => true, resting = () => false, names = ['汀晚'], knowledgeDir = '', turnsPerHour = () => setting('mcTurnsPerHour'), now = () => Date.now(), log = () => {}, timers = true } = {}) {
  const state = { online: false, skills: [], keep: false, lastTurnEnd: 0, shown: [], capTold: false, heard: [], lastJoinTold: 0, busy: false }

  let generation = 0, bodySession = '', started = '', relinkUntil = 0
  let waiting = false, launched = false, paused = false, epoch = null, interrupted = false
  
  const differentBody = r => Boolean(r?.session && bodySession && (r.session !== bodySession || (r.epoch != null && r.epoch !== epoch)))
  
  function setPlay(keep, fromLauncher = false) {
    generation++
    waiting = false
    state.keep = keep
    launched = fromLauncher
  }

  let pendingStop = null
  
  async function cancelFollow() {
    const req = pendingStop
    if (!req || req.sending || !state.online) return
    req.sending = true
    try {
      const r = await call('/mc/stop', req.body, 3000)
      if (r?.ok && pendingStop === req) pendingStop = null
    } catch { if (pendingStop === req) state.online = false }
    finally { req.sending = false }
  }

  
  async function rest() {
    setPlay(false)
    if (!bodySession) return
    pendingStop ??= { body: { followOnly: true, session: bodySession, ...(epoch != null && { epoch }) } }
    await cancelFollow()
  }

  
  async function endPlay(text) {
    const notify = state.keep
    setPlay(false)
    relinkUntil = 0
    if (!notify || resting() || !enabled()) return { woke: false }
    await tell(`（Minecraft）${text}身體不在遊戲裡，已停止自動拿現況給你看。回來後要繼續可用 do=keep。`)
    return { woke: true }
  }

  
  const expireLink = () => endPlay('觀看視窗重連超過一分鐘。')

  
  async function call(route, body = {}, timeoutMs = 0) {
    const base = fs.readFileSync(urlFile, 'utf8').trim()
    const token = fs.readFileSync(tokenFile, 'utf8').trim()
    const res = await fetchFn(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) })
    if (!res.ok) throw new Error(`身體的程式回 ${res.status}`)
    return res.json()
  }

  
  async function refresh() {
    const before = generation
    let r
    try { r = await call('/mc/skills', {}, 3000) } catch { r = null }
    if (before !== generation) return state.online
    
    if (r?.session && (!bodySession || differentBody(r))) {
      
      interrupted = bodySession === r.session && state.keep
      if (bodySession) { setPlay(false); relinkUntil = 0 }
      bodySession = r.session
      epoch = r.epoch ?? null
      pendingStop = null
      paused = resting() || !enabled()
    }
    state.online = r?.ok === true && Array.isArray(r.skills) && r.skills.length > 0
    if (state.online) state.skills = r.skills
    return state.online
  }

  
  const heardText = () => { const got = state.heard.splice(0); return got.length ? `\n遊戲聊天室裡別人說的：\n${got.map((h) => `- ${h}`).join('\n')}` : '' }

  
  function guide(name) {
    let files = []
    try { files = fs.readdirSync(knowledgeDir).filter((f) => f.endsWith('.md')).sort() } catch { return { ok: false, note: '找不到生存知識的資料夾。' } }
    const want = String(name ?? '').trim()
    if (!want) return { ok: true, note: `生存知識有這幾篇（do=guide、args.name 給篇名讀那一篇）：\n${files.map((f) => f.replace(/\.md$/, '')).join('\n')}` }
    const hit = files.find((f) => f.replace(/\.md$/, '') === want) ?? files.find((f) => f.includes(want))
    if (!hit) return { ok: false, note: `沒有「${want}」這一篇。有的是：${files.map((f) => f.replace(/\.md$/, '')).join('、')}` }
    const text = fs.readFileSync(path.join(knowledgeDir, hit), 'utf8')
    return { ok: true, note: text.length > MC.guideChars ? `${text.slice(0, MC.guideChars)}\n…（這一篇共 ${text.length} 字，後面沒列）` : text }
  }

  const tool = () => ({
    name: 'mc',
    description: `你在 Minecraft 裡的身體（身體在遊戲裡的時候才有這個工具）。do 寫要做什麼：look 看現況（血量、位置、周圍、背包、記得的地點、這段時間發生的事）；stop 停下正在做的動作；guide 看生存知識有哪幾篇（args.name 給篇名就讀那一篇）；help 看一個動作的完整說明（args.name 給動作名）；keep 之後每一輪結束、你閒著，會再把遊戲裡的狀況拿給你看，直到你 rest；rest 不再自動拿給你看（身體留在遊戲裡）。其他的 do 是遊戲裡的動作，參數放 args（方塊和物品用 Minecraft 的英文名）：\n${state.skills.map(skillLine).join('\n')}\n被打、快餓死、溺水、卡住時身體會自己先保命，其他的動作都等你說才做；一個動作做完才會回來，有的要做一兩分鐘。你不用工具時寫的字是傳給星夢私訊的；要在遊戲裡說話用 do=chat。`,
    parameters: { type: 'object', properties: { do: { type: 'string', description: 'look／stop／guide／help／keep／rest，或上面列的動作名。' }, args: { type: 'object', description: '那個動作的參數。' } }, required: ['do'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }] },
    async execute(args = {}) {
      const what = String(args.do ?? '').trim()
      const input = args.args && typeof args.args === 'object' ? args.args : {}
      if (!what) return { ok: false, note: `要寫 do：${BUILT_IN.join('／')}，或一個動作名。` }
      if (what === 'guide') return guide(input.name)
      if (what === 'help') { const s = state.skills.find((x) => x.name === input.name); return s ? { ok: true, note: `${s.name}：${s.description}\n參數：${JSON.stringify(s.input_schema?.properties ?? {})}${s.input_schema?.required?.length ? `\n一定要給：${s.input_schema.required.join('、')}` : ''}` } : { ok: false, note: `沒有「${input.name ?? ''}」這個動作。有的是：${state.skills.map((x) => x.name).join('、')}` } }
      if (what === 'keep') { setPlay(true); return { ok: true, note: `好，之後每一輪結束、你閒著，會再把遊戲裡的狀況拿給你看（主人設的：一小時最多 ${turnsPerHour()} 輪）。不想再自動看就 do=rest。` } }
      if (what === 'rest') { await rest(); return { ok: true, note: '好，不再自動拿給你看。身體留在遊戲裡，會自己保命；有人在遊戲裡叫你、身體死了還是會告訴你。' } }
      try {
        if (what === 'look') { const r = await call('/mc/look'); return { ok: r.ok === true, note: `${r.text ?? ''}${heardText()}` } }
        if (what === 'stop') { const r = await call('/mc/stop'); return { ok: r.ok === true, note: String(r.text ?? '') } }
        if (!state.skills.some((x) => x.name === what)) return { ok: false, note: `沒有「${what}」這個動作。有的是：${state.skills.map((x) => x.name).join('、')}` }
        if (what === 'follow_player') { pendingStop = null; paused = false }
        const r = await call('/mc/do', { name: what, input })
        return { ok: r.ok === true, note: `${r.text ?? ''}${heardText()}` }
      } catch (err) { state.online = false; return { ok: false, note: `身體的程式叫不到（MC 可能被關掉了）：${String(err?.message ?? err).slice(0, 120)}` } }
    },
  })

  
  async function onEvent(ev = {}, received = () => {}) {
    const text = String(ev.text ?? '').trim()
    if (ev.kind === 'joined') {
      const session = String(ev.session ?? '')
      
      const ready = await refresh() && !differentBody(ev)
      received(ready)
      if (!ready) return { woke: false }
      const stopped = interrupted && !state.keep
      interrupted = false
      if (ev.missed) {
        if (!stopped || !enabled() || resting()) return { woke: false }
        state.lastJoinTold = now()
        await tell(`（Minecraft）你的身體剛才${ev.missed}，現在回到遊戲裡了。已停止自動拿現況給你看，要繼續可用 do=keep。`)
        return { woke: true }
      }
      const returning = relinkUntil > now()
      if (relinkUntil && !returning) await expireLink()
      relinkUntil = 0
      if (ev.play === true && session && session === started) return { woke: false }
      
      if (ev.play === true && session) {
        started = session
        state.lastJoinTold = now()
        setPlay(false)
        if (!enabled() || !turnsPerHour()) return { woke: false }
        waiting = true
        const { woke } = await tick()
        return { woke }
      }
      if (returning || now() - state.lastJoinTold < MC.joinQuietMs) return { woke: false }
      state.lastJoinTold = now()
      await tell(`（Minecraft）${text}${enabled() ? '你現在有 mc 工具可以用它：do=look 看現況。' : '工作台的 mc 工具已關閉。'}要不要玩、做什麼你決定。`)
      return { woke: true }
    }
    if (ev.kind === 'left') {
      if (differentBody(ev)) return { woke: false }
      state.online = false
      generation++
      if (ev.relink === true && (state.keep || waiting)) {
        relinkUntil = now() + 60_000
        return { woke: false }
      }
      return endPlay(text)
    }
    if (ev.kind === 'death') { await tell(`（Minecraft）${text}`); return { woke: true } }
    if (ev.kind === 'chat' && text) {
      const who = ev.owner === true ? '星夢' : String(ev.who ?? '有人')
      const called = ev.owner === true || names.some((n) => n && text.toLowerCase().includes(String(n).toLowerCase()))
      if (!called) { state.heard.push(`${who}：${text}`); if (state.heard.length > MC.heardMax) state.heard.shift(); return { woke: false } }
      await tell(`（Minecraft 的聊天室）${who}對你說：${text}${heardText()}\n（你不用工具時寫的字是傳到星夢私訊的；要在遊戲裡回話用 mc 的 do=chat。）`)
      return { woke: true }
    }
    return { woke: false }
  }

  
  const turnEnded = () => { state.lastTurnEnd = now(); if (state.keep && resting()) { paused = true; void rest() } }

  
  async function tick() {
    if (!enabled() || (resting() && !waiting)) {
      
      const stop = waiting || state.keep || (!paused && bodySession)
      paused = true
      if (stop) await rest()
      else if (pendingStop) await cancelFollow()
      return { woke: false, why: '工具已關閉或正在休息' }
    }
    paused = false
    if (pendingStop) await cancelFollow()
    if (relinkUntil && now() >= relinkUntil) return expireLink()
    if (waiting && !resting() && !relinkUntil && state.online) setPlay(true, true)
    if (!state.keep) return { woke: false, why: '她沒說要繼續玩' }
    if (!state.online || relinkUntil) return { woke: false, why: '身體不在遊戲裡' }
    if (state.busy || running()) return { woke: false, why: '她正在一輪裡' }
    if (now() - state.lastTurnEnd < MC.gapMs) return { woke: false, why: '上一輪才剛結束' }
    state.shown = state.shown.filter((t) => now() - t < 3600_000)
    const max = turnsPerHour()
    if (max <= 0) return { woke: false, why: '自動輪數為零' }
    const version = generation
    state.busy = true
    try {
      if (state.shown.length >= max) {
        if (state.capTold) return { woke: false, why: '到上限了，已經告訴過她' }
        state.capTold = true
        const free = new Date(state.shown[state.shown.length - max] + 3600_000)
        await tell(`（Minecraft）這一小時已經自動拿遊戲狀況給你看 ${state.shown.length} 輪，到主人設的上限了。${String(free.getHours()).padStart(2, '0')}:${String(free.getMinutes()).padStart(2, '0')} 之前不會再自動拿給你看；這中間你自己醒來、有人叫你的時候，mc 工具照樣能用。`)
        return { woke: true, why: '告訴她到上限了' }
      }
      let r
      try { r = await call('/mc/look', {}, 10_000) } catch { r = null }
      
      if (version !== generation) return { woke: false, why: '舊的遊戲回合' }
      if (!enabled() || resting()) { paused = true; await rest(); return { woke: false, why: '工具已關閉或正在休息' } }
      if (!r?.ok || differentBody(r)) state.online = false
      if (!state.keep || !state.online || running() || state.shown.length >= turnsPerHour() || now() - state.lastTurnEnd < MC.gapMs)
        return { woke: false, why: '目前不能交付現況' }
      state.capTold = false
      state.shown.push(now())
      const intro = launched ? '星夢開啟了 Minecraft 遊玩模式。' : '你說過要繼續玩，上一輪結束了。'
      await tell(`（Minecraft）${intro}現在遊戲裡：\n${r.text ?? ''}${heardText()}\n（不想再自動看就用 mc 的 do=rest。你不用工具時寫的字是傳到星夢私訊的。）`)
      return { woke: true, why: '' }
    } finally { state.busy = false; state.lastTurnEnd = now() }
  }

  let checker = null, ticker = null
  if (timers) {
    checker = setInterval(() => { refresh().catch(() => {}) }, MC.checkMs); checker.unref?.()
    ticker = setInterval(() => { tick().catch((err) => log('MC 那一輪沒叫成', String(err?.message ?? err).slice(0, 120))) }, MC.gapMs); ticker.unref?.()
    refresh().catch(() => {})
  }
  return { tools: () => (state.online && state.skills.length ? [tool()] : []), onEvent, turnEnded, refresh, tick, close: () => { clearInterval(checker); clearInterval(ticker) }, state }
}
