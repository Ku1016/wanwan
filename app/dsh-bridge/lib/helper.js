


import fs from 'node:fs'
import path from 'node:path'
import { liveAgent, readJson, writeJson } from './home.js'
import { BRIDGE_DIR, isRoom } from './paths.js'

export const HELPER_DIR = path.join(BRIDGE_DIR, 'helper')
export const HELPER_STATE = path.join(BRIDGE_DIR, 'helper.json')
export const HELPER_PRESET = 'xiaxi-helper'

export const HELPER_GROUP = { dir: path.join(BRIDGE_DIR, 'helper-group'), stateFile: path.join(BRIDGE_DIR, 'helper-group.json'), preset: 'xiaxi-helper-group', title: '群組派的小弟' }



export const HELPER = { tasks: 20, tokens: 60_000, timeoutMs: 10 * 60_000, reportChars: 6000, stopWaitMs: 15_000 }


export function taskText(task, files = []) {
  const list = files.length ? `\n\n要用到的檔案：\n${files.join('\n')}` : ''
  return `汀晚交代的事：${String(task).trim()}${list}\n\n照實把原始材料交回來：網頁和文章的原文、圖和畫面裡看得到什麼、語音和影片的字幕或歌詞、搜尋到的結果。不要寫感想、不要替她下結論，做不到就說哪裡做不到。最後一則就是交給她的報告。音檔、音樂用 audio_text 交給 Gemini，沒有看見或聽見的部分照實標明。`
}


export function createHelper(ctx, { dir = HELPER_DIR, stateFile = HELPER_STATE, preset = HELPER_PRESET, title = '她的小弟', log = (...a) => console.log('[xiaxi-bridge]', ...a) } = {}) {
  const sc = ctx.sessionController ?? ctx.get?.('sessionController')
  const s = { sessionId: '', tasks: 0, tokens: 0, ...readJson(stateFile, {}) }
  const grouped = preset === HELPER_GROUP.preset
  
  const sessions = new Set([s.sessionId].filter(Boolean))
  const tasks = new Map() 
  let chain = Promise.resolve()
  let mine = false 

  
  async function session(room) {
    if (mine && (!grouped || (isRoom(room) && room === s.room)) && s.sessionId && s.tasks < HELPER.tasks && s.tokens < HELPER.tokens) {
      try { await liveAgent(sc, s.sessionId); return s.sessionId } catch { /* 公開版省略內部註記 */ }
    }
    fs.mkdirSync(dir, { recursive: true })
    let created = null
    try { created = await sc.create({ cwd: dir, agentPreset: preset }) } catch (err) { log(`${title}的預設開不起來${preset === HELPER_PRESET ? '，這次用 standard' : ''}：`, String(err?.message ?? err).slice(0, 160)) }
    if (!created && preset === HELPER_PRESET) created = await sc.create({ cwd: dir }) 
    const sid = String(created?.sessionId ?? created?.id ?? '')
    if (!sid) throw new Error(created ? '宿主建了對話但沒給 id' : `${title}的預設開不起來`)
    await sc.rename?.({ sessionId: sid, title })?.catch?.(() => {})
    
    try { (ctx.get?.('approval') ?? ctx.approval)?.setPolicy?.(await liveAgent(sc, sid), 'never') } catch (err) { log(`${title}改不了批准方式：`, String(err?.message ?? err).slice(0, 160)) }
    sessions.add(sid)
    Object.assign(s, { sessionId: sid, tasks: 0, tokens: 0, ...(grouped ? { room } : {}) })
    mine = true
    writeJson(stateFile, s)
    return sid
  }

  
  async function run(task, files, room) {
    const sid = await session(room)
    const said = []
    let failed = '' 
    let finish
    const done = new Promise((r) => { finish = r })
    const off = ctx.on?.('session/event', (session, event) => {
      if ((session?.header?.id ?? session?.id) !== sid) return
      if (event?.type === 'assistant/message') {
        const u = event?.data?.usage
        if (u) s.tokens = (Number(u.inputTokens) || 0) + (Number(u.cacheReadTokens) || 0) + (Number(u.cacheWriteTokens) || 0)
        const blocks = event?.data?.message?.content ?? event?.data?.content ?? []
        const text = (Array.isArray(blocks) ? blocks : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim()
        if (text) said.push(text)
      }
      
      
      if (event?.type === 'turn/end') {
        if (event?.data?.reason?.kind === 'error') { failed = String(event.data.reason.error?.message ?? '出錯了'); s.sessionId = '' }
        finish()
      }
    })
    let late = false
    const timer = setTimeout(() => { late = true; finish() }, HELPER.timeoutMs)
    try {
      tasks.set(sid,task)
      s.tasks += 1
      await sc.prompt({ requestId: `xiaxi-helper-${Date.now()}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: taskText(task, files) }] }, new AbortController().signal)
      await done
    } finally { tasks.delete(sid); clearTimeout(timer); try { off?.() } catch { /* 公開版省略內部註記 */ } writeJson(stateFile, s) }
    
    
    
    if (late) {
      let stopped
      const ended = new Promise((r) => { stopped = r })
      const offEnd = ctx.on?.('session/event', (session, event) => { if ((session?.header?.id ?? session?.id) === sid && event?.type === 'turn/end') stopped() })
      const wait = setTimeout(() => stopped(), Math.min(HELPER.stopWaitMs, HELPER.timeoutMs))
      try { await (await liveAgent(sc, sid)).cancel?.({ kind: 'user' }); await ended } catch (err) { log(`${title}停不下來：`, String(err?.message ?? err).slice(0, 160)) } finally { clearTimeout(wait); try { offEnd?.() } catch { /* 公開版省略內部註記 */ } }
    }
    const report = said.join('\n\n').trim()
    const lateNote = `小弟做了 ${HELPER.timeoutMs / 60_000} 分鐘還沒做完，先叫它停了。`
    if (!report && failed) return `小弟那邊出錯了，這件沒做（DSH 回：${failed.slice(0, 160)}）；下一件會換一段新的工作對話。`
    if (!report) return late ? lateNote : '小弟這次什麼都沒交回來（可能還在做或出錯了）。'
    const cut = report.length > HELPER.reportChars ? `…${report.slice(-HELPER.reportChars)}` : report
    return late ? `${lateNote}它停之前交回的：\n${cut}` : cut
  }

  
  function ask(task, files = [], room = '') {
    const job = chain.then(() => run(task, files, room)).catch((err) => `小弟出錯了：${String(err?.message ?? err).slice(0, 200)}`)
    chain = job
    return job
  }

  return { ask, taskFor: sid => tasks.get(sid) ?? '', isHelper: (sid) => Boolean(sid) && sessions.has(sid), state: s }
}

export const UNSEEN = '（這次沒有看到圖片或影片，也沒有聽到聲音。）'


const readAttachment = async (parts,opts) => (await import('./senses.js')).readMedia(parts,opts)


export function helperSenses(ctx, helpers, {read=readAttachment}={}) {
  const presets = [HELPER_PRESET,HELPER_GROUP.preset]
  const header = exec => exec?.agent?.session?.header
  
  const mine = exec => {
    const h = header(exec)
    return !h?.id || presets.includes(h.agentPreset) || helpers.some(hp=>hp.isHelper(h.id))
  }
  
  const options = exec => {
    const id = header(exec)?.id
    return {signal:exec?.signal,task:helpers.find(h=>h.isHelper(id))?.taskFor(id) ?? ''}
  }
  
  const deny = exec=>mine(exec) && /^audio_(?!text$)/.test(exec.name)
    ? '小弟聽聲音請用 audio_text，由官方 Gemini 聽。' : undefined
  const guard = ctx.tools.guard ? ctx.tools.guard(deny) : ctx.on('tools/pre-execute',(exec,next)=>{
    const reason = deny(exec)
    return reason ? {kind:'deny',reason} : next()
  })

  
  const off = ctx.on('tools/post-execute',async(exec,result,next)=>{
    const decision = await next()
    if (!mine(exec) || decision.kind!=='accept' || Object.hasOwn(decision,'value')) return decision
    const content = decision.content ?? result.content
    const images = content.filter(b=>b?.type==='image')
    if (!images.length) return decision
    let text = UNSEEN
    try {
      const store = ctx.get('attachments')
      const parts = await Promise.all(images.map(async({attachment})=>{
        const {data} = await store.readImage(attachment,exec.signal)
        return {type:'image_url',image_url:{url:'data:'+attachment.mediaType+';base64,'+Buffer.from(data).toString('base64')}}
      }))
      const ref = images[0].attachment
      const desk = /desktop_/.test(exec.name) ? ref.originalDimensions ?? ref : null
      text = await read(parts,{...options(exec),desk})
    } catch { /* 公開版省略內部註記 */ }
    return {...decision,content:[...content.filter(b=>b?.type!=='image'),{type:'text',text}]}
  })

  
  const tool = (ordinary,official,dirs)=>({...ordinary,async execute(args={},exec) {
    if (!mine(exec)) return ordinary.execute(args,exec)
    try {
      const {senseTools} = await import('./senses.js')
      const [current] = senseTools([official],dirs)
      const {pics,...out} = await current.execute(args,exec)
      if (!pics?.length) return out
      const text = await read(pics,options(exec))
      if (ordinary.name==='audio_text') return {ok:text!==UNSEEN,note:text===UNSEEN ? UNSEEN : '',text}
      return {...out,text:[out.text,text].filter(Boolean).join('\n\n'),images:[]}
    } catch { return {ok:false,note:UNSEEN,text:UNSEEN} }
  }})
  
  const audio = (ordinary,dirs) => ({
    ...tool(ordinary,ordinary,dirs),
    description:'聽收件和 B 站音檔。小弟由官方 Gemini 聽，最多五分鐘，可指定起點。主人一般對話由 DSH 從頭轉字。',
    parameters:{...ordinary.parameters,properties:{...ordinary.parameters.properties,
      from:{type:'number',minimum:0,description:'小弟從第幾秒開始聽，預設從頭。'}}}
  })
  return {tool,audio,dispose:()=>{off?.();guard?.()}}
}
