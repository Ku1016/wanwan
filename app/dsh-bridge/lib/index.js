



import { groupTaskError, helperAccess, frameRows } from './attachment-scope.js'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { homeMemory } from './memory.js'
import { clockStamp, deliveredText, HOME_DIR, qqAccount, spaced, SPLIT_WHOLE, splitSay, TALK_FILE, viaOf } from './home.js'
import { seeTool } from './see.js'
import { audioTool, dshTranscribe, prepareEars } from './hear.js'
import { DOC_EXTS, docTool, extOf } from './doc.js'
import { PATIENCE, patienceNow } from './memories.js'
import { feelNow, feelWord } from './feel.js'
import { createScroller, SHOT_DIR, socialTool, XIAXI_ROOT } from './social.js'
import { BILI_SHOT_DIR, biliTool, createWatcher } from './bili.js'
import { readingTool } from './reading.js'
import { createHelper, HELPER_GROUP, helperSenses } from './helper.js'
import { withViews } from './vision.js'
import { forumTool } from './forum.js'
import { createOldTalk, noteEvent, oldTalkTool } from './old-talk.js'
import { isOn } from './settings.js'
import { BRIDGE_DIR } from './paths.js'

export const name = 'xiaxi-bridge'
export const inject = ['sessionController', 'webServer', 'tools', 'connection']

export const ROUTE = '/xiaxi-bridge/say' 

export const GROUP_ROUTE = '/xiaxi-bridge/group'

const MEMORY_ROUTE = '/xiaxi-bridge/memory'

export const MIND_ROUTE = '/xiaxi-bridge/mind'
const BODY_MAX = 110_000_000 

export const PIC_DIR = path.join(BRIDGE_DIR, 'pics')
const PIC_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'video/mp4': 'mp4', 'video/quicktime': 'mov' } 
export const MEDIA_MAX = 10 
const PIC_KEEP_MS = 7 * 24 * 3600_000


const VIA_NAME = { qq: 'QQ', qqbot: 'QQ 官方機器人', discord: 'Discord' }


export function viaNote(via) {
  return `\n\n（這句是星夢從 ${VIA_NAME[viaOf(via)]} 私訊傳來的）`
}


const docExt = (m) => (m?.kind === 'doc' && DOC_EXTS.has(extOf(m.label)) ? extOf(m.label) : '')
const AUDIO_EXTS = new Set(['ogg', 'oga', 'opus', 'mp3', 'm4a', 'wav', 'webm', 'aac', 'flac'])

const mediaExt = (m) => PIC_TYPES[m?.type] || (String(m?.type ?? '').startsWith('audio/') && AUDIO_EXTS.has(extOf(m?.label)) ? extOf(m.label) : '')

export const savable = (m) => Boolean((mediaExt(m) || docExt(m)) && typeof m.data === 'string' && m.data)


export function savePics(images, dir = PIC_DIR, now = Date.now(), max = 3, received) {
  const list = (Array.isArray(images) ? images : []).slice(0, max).filter(savable)
  if (!list.length) return []
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const f of fs.readdirSync(dir)) { try { const p = path.join(dir, f); if (now - fs.statSync(p).mtimeMs > PIC_KEEP_MS) fs.unlinkSync(p) } catch { /* 公開版省略內部註記 */ } }
  return list.map((m, i) => {
    const doc = docExt(m)
    const name = doc ? `-${path.basename(String(m.label), `.${doc}`).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40)}` : ''
    
    const tail = `-${i + 1}${name}.${doc || mediaExt(m)}`
    let file = path.join(dir, now + tail)
    if (fs.existsSync(file)) file = path.join(dir, now + '-' + randomBytes(8).toString('hex') + tail)
    fs.writeFileSync(file, Buffer.from(m.data, 'base64'), { mode: 0o600, flag: 'wx' })
    const saved = file.split(path.sep).join('/')
    received?.(saved, m)
    return saved
  })
}


export function missedNote(images, missed = [], max = 3, who = '他') {
  const here = (Array.isArray(images) ? images : []).slice(0, max).filter((m) => !savable(m)).map((m) => ({ label: m?.label, why: m?.data ? `格式 ${m?.type || '不明'} 不收` : '是空檔' }))
  const rows = [...(Array.isArray(missed) ? missed : []), ...here]
  return rows.length ? `\n\n（${who}傳的檔有 ${rows.length} 個沒交到你手上：${rows.map((r) => `「${String(r?.label || '檔').slice(0, 60)}」${String(r?.why ?? '').slice(0, 60)}`).join('、')}）` : ''
}


const isPic = (p) => /\.(png|jpe?g|gif|webp)$/i.test(p)
const isVideo = (p) => /\.(mp4|mov)$/i.test(p) 
export const isDoc = (p) => !isPic(p) && !isVideo(p) && DOC_EXTS.has(extOf(p))
export const isAudio = (p) => !isPic(p) && !isVideo(p) && !isDoc(p)


export function mediaNote(paths, who = '他', plain = false) {
  const pics = paths.filter(isPic), videos = paths.filter(isVideo), docs = paths.filter(isDoc), audio = paths.filter(isAudio)
  const counts = [pics.length && `${pics.length} 張圖`, videos.length && `${videos.length} 個影片`, audio.length && `${audio.length} 個語音或音檔`, docs.length && `${docs.length} 個文件`].filter(Boolean)
  if (plain) return paths.length ? `\n\n（${who}傳了${counts.map((c) => ` ${c}`).join('、')}：\n${paths.join('\n')}）` : ''
  return [
    pics.length ? `\n\n（${who}傳了 ${pics.length} 張圖，用 see_image 打開就看得到：\n${pics.join('\n')}）` : '',
    videos.length ? `\n\n（${who}傳了 ${videos.length} 個影片：\n${videos.join('\n')}）` : '',
    audio.length ? `\n\n（${who}傳了 ${audio.length} 個語音或音檔，audio_text 轉成字讀（約 1 秒）、audio_transcribe 聽（字和語氣，一分鐘的聲音要幾十秒）、audio_analyze 聽音樂：\n${audio.join('\n')}）` : '',
    docs.length ? `\n\n（${who}傳了 ${docs.length} 個文件，用 read_doc 讀：\n${docs.join('\n')}）` : '',
  ].join('')
}



export function earsNote(paths) {
  return (paths ?? []).some(isAudio) ? '\n\n（音檔有兩種聽法：你的 audio_text 只把聲音轉成字，唱歌轉不準；你的 audio_read 聽得出歌的節奏和拍子、調性和和弦、段落，audio_probe 聽得出多大聲。）' : ''
}
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export const TOKEN_FILE = path.join(BRIDGE_DIR, 'token')

export const URL_FILE = path.join(BRIDGE_DIR, 'url')

export const DSH_URL_FILE = path.join(BRIDGE_DIR, 'dsh-url')

export const OUTBOX_FILE = path.join(BRIDGE_DIR, 'outbox.jsonl')
const SAY_MAX = 1500



export function queueSay(text, file = OUTBOX_FILE, now = new Date(), via = 'discord', extra = {}) {
  const t = String(text ?? '').trim()
  const route = qqAccount(via, extra?.account)
  if (extra?.face) {
    if (via !== 'qq') return { ok:false, note:'表情包只在 QQ 私訊發送。' }
    fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 })
    fs.appendFileSync(file, JSON.stringify({at:now.toISOString(), via, ...route, text:'', face:extra.face, ...(extra.after && {after:true})}) + '\n', {mode:0o600})
    return {ok:true,note:'表情包已放進 QQ 私訊寄件匣。'}
  }
  if (!t && !extra?.audio) return { ok: false, note: '沒有字。' } 
  if (t.length > SAY_MAX) return { ok: false, note: `太長了，${SAY_MAX} 字以內。` }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const v = viaOf(via)
  const parts = extra?.voice || extra?.audio ? [t] : splitSay(t, 5, spaced(), SPLIT_WHOLE) 
  fs.appendFileSync(file, parts.map((p) => `${JSON.stringify({ at: now.toISOString(), text: p, ...route, ...(v !== 'discord' ? { via: v } : {}), ...(extra?.voice ? { voice: extra.voice } : {}), ...(extra?.audio ? { audio: extra.audio } : {}) })}\n`).join(''), { mode: 0o600 })
  return { ok: true, note: v !== 'discord' ? `放進寄件匣了：他上次是在 ${VIA_NAME[v]} 跟你聊的，${VIA_NAME[v]} 那邊的程式開著的話幾秒內會私訊給他；沒開就等它開了再送。` : '放進 Discord 寄件匣了。Discord 橋接沒開的話，這則不會送出，之後開了也不補發。' }
}


export function sayTool(home, group, helper = null) {
  return {
    name: 'discord_say',
    description: '傳一則訊息出去：在私訊那段就傳給星夢（他沒在聊也會收到），在群組那段就傳到群裡；在私訊那段或自己醒來時想在群裡說話，給 to=group。想連發幾則、邊做事邊說都可以，發幾則、發不發你決定。要引用哪一則也是你決定，每則可以引用不同的人，不填 reply_to 就不引用；在群組那段直接寫的字，一行開頭寫那則的 [編號] 也會引用它。跟人對話時你直接寫出來的字也會傳出去；不想回、或話講完了，就只寫「（不說話）」，什麼都不會傳，理不理人是你的事。打字的話一行就是一則，分幾行寫就連發幾則（私訊、群組都是；用聲音說的整段一則）。在群組那段：直接寫的字會到最後有人說話的那個群，引用哪則就發到那則的群；那段不能寫檔案，日記和人設要在私訊那段才寫得了。',
    parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: SAY_MAX, description: '你要對他說的話。' }, reply_to: { type: 'integer', minimum: 1, description: '要引用的那則：群組填行首 [ ] 裡的編號；私訊沒有編號，填 1 就是引用他剛傳的這句。不填就是一般說話；填了會在你這則上面掛出那則原文。' }, to: { type: 'string', enum: ['group'], description: '不在群組那段時想傳到群裡就填 group。' }, group: { type: 'string', description: '要發到哪個群：寫群名（一部分就行；群名是 group_log 每行名字後面括號裡的那個），填了就是發到群裡。不寫就發到最後有人說話的群。' } }, required: ['text'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[沒送出：${out.note}]` }],
    },
    async execute(args = {}, exec) { return deliver(home, group, args, exec, undefined, helper) },
  }
}



async function deliver(home, group, args, exec, extra, helper = null) {
  try {
    if (helper?.isHelper(exec?.agent?.session?.header?.id)) return { ok: false, note: '小弟不能替汀晚說話，把要說的寫進報告交回給她。' }
    const text = deliveredText(args.text) 
    if (!text) return { ok: false, note: '沒有字。' }
    if (text.length > SAY_MAX) return { ok: false, note: `太長了，${SAY_MAX} 字以內。` }
    const sid = exec?.agent?.session?.header?.id
    const done = { ok: true, note: '傳出去了。話講完了就只寫（不說話），不用再補一句。' }
    
    const toOwner = { ok: true, note: '傳到星夢的私訊了（不是群裡）。話講完了就只寫（不說話），不用再補一句。' }
    
    
    const toOwnerVoice = { ok: true, note: '用你的聲音說給星夢了（不是群裡）：你人在 Discord 語音頻道裡，就是在頻道裡講出來；不在，就是私訊裡的語音訊息。話講完了就只寫（不說話），不用再補一句。' }
    
    
    if (exec?.allow) extra = { ...extra, allow: exec.allow }
    if ((args.to === 'group' || String(args.group ?? '').trim()) && group && sid !== group.state.sessionId) return group.sayFromElsewhere(text, args.group, exec?.owner ? { ...extra, owner: true } : extra)
    if (extra?.voice && exec?.groupRoom) {
      if (!sid || sid !== group?.state.sessionId || (group.turnRoom && group.turnRoom() !== exec.groupRoom)) return { ok: false, note: '群組已切換，沒送語音。' }
      return await group.send(text, undefined, extra)
        ? { ok: true, note: '已交給本群語音佇列，合成和送達均未確認。' }
        : { ok: false, note: '未能排入本群語音佇列。' }
    }
    if (sid && sid === group?.state.sessionId) return (await group.send(text, args.reply_to, extra)) ? done : { ok: false, note: `找不到第 ${args.reply_to} 則（編號不對或太舊了），這則沒送出。不引用就別填 reply_to。` }
    if (sid && sid === home?.state.sessionId && home.speak(text, args.reply_to != null, extra)) return extra?.voice ? toOwnerVoice : toOwner
    
    if (exec?.account) extra = { ...extra, via:'qq', ...qqAccount('qq', exec.account) }
    return home?.out ? home.out(text, extra) : queueSay(text, OUTBOX_FILE, new Date(), extra?.via ?? 'discord', extra)
  } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 120) } }
}


export const VOICE_TONES = ['平靜', '開心', '溫柔', '撒嬌', '低落', '疲倦', '生氣']



export function voiceTones(file = path.join(XIAXI_ROOT, 'voice', 'refs.json')) {
  let rows = []
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')).refs ?? [] } catch {}
  const has = new Set(['平靜', ...rows.filter((r) => r?.clean === true).map((r) => r.tone)])
  return { ready: VOICE_TONES.filter((t) => has.has(t)), none: VOICE_TONES.filter((t) => !has.has(t)) }
}



export function voiceSayTool(home, group, helper = null) {
  return {
    name: 'voice_say',
    description: '用你的聲音把這段話說出來，對方收到的是語音，不是文字：在私訊那段就給星夢（他最後從 Discord 來就發到 Discord，從 QQ 來就發到 QQ），在群組那段就發到群裡。你在 Discord 語音頻道裡的時候（voice_channel），私訊那段說的 Discord 那邊改成直接在頻道裡講出來；群組那段說的照舊發成群裡的語音訊息（頻道裡聽到的話都交給私訊那段，在頻道裡講話的也只有那段）。聲音那邊沒開或出錯，會改成傳文字。',
    parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: SAY_MAX, description: '你要說的話。' }, tone: { type: 'string', enum: VOICE_TONES, description: `這段話用什麼語氣念。${voiceTones().none.length ? `${voiceTones().none.join('、')}現在沒有你自己的參考聲音，選了也是用平靜念。` : ''}不填的話聲音那邊只看句子裡的字判斷，有明顯的字（像「哈哈」）才換語氣，其他都用平靜念。` } }, required: ['text'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[沒送出：${out.note}]` }],
    },
    async execute(args = {}, exec) { return deliver(home, group, { text: args.text }, exec, { voice: VOICE_TONES.includes(args.tone) ? args.tone : true }, helper) },
  }
}


export const VOICE_REQ_FILE = path.join(BRIDGE_DIR, 'voice-channel.json')
export const VOICE_STATE_FILE = path.join(BRIDGE_DIR, 'voice-state.json')




export function voiceChannelTool({ reqFile = VOICE_REQ_FILE, stateFile = VOICE_STATE_FILE, waitMs = 15_000, stepMs = 500, room = () => '' } = {}) {
  const read = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
  return {
    name: 'voice_channel',
    description: '進出 Discord 的語音頻道：action=join 進語音頻道：星夢在語音頻道裡就進他那個；他不在，就進現在群組聊天的那個 Discord 伺服器裡的語音頻道（有人的進人最多的那個，都沒人就進第一個），action=leave 離開，action=status 看你現在在不在頻道裡、各語音頻道現在有誰（不用進去就看得到誰在裡面，聽不到他們在講什麼）。在頻道裡的時候，頻道裡的人說的話你聽得到（轉成字給你，前面標「（語音頻道）」，不是星夢說的會標那個人的名字），頻道裡聽到的話都交給私訊那段的你，私訊那段用 voice_say 說的話在 Discord 那邊會直接在頻道裡講出來（群組那段的 voice_say 照舊發成群裡的語音訊息）；你直接寫的字也會念出來，開頭寫（開心）（溫柔）（撒嬌）（低落）（疲倦）（生氣）就用那個語氣念，不寫就用平靜。括號裡寫動作不會真的發生，要離開頻道只有 action=leave。',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['join', 'leave', 'status'] } }, required: ['action'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[沒做到：${out.note}]` }],
    },
    async execute(args = {}, exec) {
      const action = ['join', 'leave', 'status'].includes(args.action) ? args.action : ''
      if (!action) return { ok: false, note: 'action 只能是 join、leave、status。' }
      const id = randomBytes(6).toString('hex')
      try {
        fs.mkdirSync(path.dirname(reqFile), { recursive: true, mode: 0o700 })
        const at = action === 'join' ? String(room(exec) ?? '') : ''
        fs.writeFileSync(reqFile, JSON.stringify({ id, action, ...(at ? { room: at } : {}), at: new Date().toISOString() }), { mode: 0o600 })
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 120) } }
      for (let t = 0; t < waitMs; t += stepMs) {
        await new Promise((r) => setTimeout(r, stepMs))
        const s = read()
        if (s?.id === id) return { ok: s.ok !== false, note: String(s.note ?? '') }
      }
      return { ok: false, note: 'Discord 那邊的程式沒有回應（可能沒開），這次沒做到。' }
    },
  }
}


let toTw = (s) => s
import(pathToFileURL(path.join(XIAXI_ROOT, 'node_modules', 'opencc-js', 'dist', 'esm', 'full.js')).href)
  .then((m) => { const c = m.Converter({ from: 'cn', to: 'tw' }); toTw = (s) => c(s) })
  .catch((err) => console.warn('[xiaxi-bridge] 繁體轉換載不到，情緒照簡體給', String(err?.message ?? err).slice(0, 120)))

export function moodText(block = globalThis.__xiaxiMood?.(), tw = toTw) {
  const b = String(block ?? '').trim()
  return b ? `\n\n（你此刻心裡的狀態，只有你看得到：\n${tw(b)}\n）` : ''
}








export function moodLine(feel) {
  const text = feel === undefined ? feelWord(feelNow()?.text) : String(feel?.text ?? '').trim()
  return text ? `（你此刻的心情：${text}）` : ''
}


export function saidKeep(text) {
  const t = String(text ?? '')
  const keep = /記住|记住|別忘|别忘|不要忘|要記得|要记得/.test(t)
  const drop = /不重要|別記|别记|不用記|不用记|忘了吧|忘掉吧/.test(t)
  if (!keep && !drop) return ''
  return `\n\n（他這句裡說了${keep ? '「記住」' : ''}${keep && drop ? '和' : ''}${drop ? '「不重要」' : ''}。）`
}


export function ensureToken(file = TOKEN_FILE) {
  try {
    const t = fs.readFileSync(file, 'utf8').trim()
    if (t.length >= 32) return t
  } catch { /* 公開版省略內部註記 */ }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const t = randomBytes(32).toString('hex')
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 })
  return t
}


export function authorized(req, token) {
  if (!token || !LOOPBACK.has(req.socket?.remoteAddress ?? '')) return false
  const got = Buffer.from(String(req.headers?.authorization ?? '').replace(/^Bearer\s+/i, ''))
  const want = Buffer.from(token)
  return got.length === want.length && timingSafeEqual(got, want)
}


export function send(res, code, obj) {
  if (res.writableEnded) return
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(obj))
}


export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > BODY_MAX) { req.destroy(); reject(new Error('body too large')); return }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}


export function helperAudioTool(ctx, senses) {
  const dirs = [PIC_DIR,BILI_SHOT_DIR]
  const audio = audioTool(dirs, { dsh: ({file}) => dshTranscribe(ctx,file,dirs) })
  return senses.audio(audio,dirs)
}



export function apply(ctx) {
  const token = ensureToken()
  const webServer = ctx.get?.('webServer') ?? ctx.webServer
  if (!webServer?.register) { console.warn('[xiaxi-bridge] 宿主沒有 webServer，橋沒開'); return }
  const helper = createHelper(ctx)
  const groupHelper = createHelper(ctx, HELPER_GROUP) 
  prepareEars(ctx, { log: (...a) => console.log('[xiaxi-bridge]', ...a) }) 
  const doMind = mindAction(helper, groupHelper, ctx)
  const mindHandler = async (req, res) => {
    if (!authorized(req, token)) return send(res, 403, { error: 'forbidden' })
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    let body
    try { body = JSON.parse((await readBody(req)) || '{}') } catch { return send(res, 400, { error: 'body 不是 JSON' }) }
    try { send(res, 200, await doMind(body)) } catch (err) { send(res, 500, { ok: false, note: String(err?.message ?? err).slice(0, 200) }) }
  }
  const mr = webServer.register({ kind: 'prefix', path: MIND_ROUTE, handler: mindHandler })
  
  const memoryHandler = async (req, res) => {
    const conn = ctx.get?.('connection') ?? ctx.connection
    try {
      const no = conn?.requestRejection?.(req)
      if (!conn || no) return send(res, no?.status ?? 403, { error: no?.message ?? 'forbidden' })
    } catch { return send(res, 503, { error: 'trust check failed' }) }
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
    try { send(res, 200, homeMemory(HOME_DIR, { talkFile: TALK_FILE, outboxFile: OUTBOX_FILE })) } catch (err) { send(res, 500, { error: String(err?.message ?? err).slice(0, 200) }) }
  }
  const m = webServer.register({ kind: 'prefix', path: MEMORY_ROUTE, handler: memoryHandler })
  
  let tries = 0
  const writeUrl = setInterval(() => {
    let origin = ''
    try { origin = webServer.port ? String(webServer.getOrigin?.() ?? '') : '' } catch { /* 公開版省略內部註記 */ }
    if (origin) { fs.writeFileSync(DSH_URL_FILE, `${origin.replace(/\/$/, '')}\n`, { mode: 0o600 }); clearInterval(writeUrl) }
    else if (++tries > 60) { clearInterval(writeUrl); console.warn('[xiaxi-bridge] 拿不到 DSH 的網址，網址檔沒寫') }
  }, 2000)
  writeUrl.unref?.()
  
  
  const reg = []
  const add = (name, make) => { try { reg.push(ctx.tools?.register?.(helperAccess(make(), groupHelper, BILI_SHOT_DIR))) } catch (err) { console.warn(`[xiaxi-bridge] ${name} 工具註冊失敗`, err?.message ?? err) } }
  const scroller = createScroller()
  add('social_scroll', () => socialTool(scroller))
  
  const senses = helperSenses(ctx,[helper,groupHelper])
  const watcher = createWatcher({ loadStt: async () => ({ available: () => true, transcribe: async (file) => { const r = await dshTranscribe(ctx, file, [BILI_SHOT_DIR]); if (!r.ok) throw new Error(r.note); return String(r.text ?? '').split('\n').filter((l) => l.trim()).map((text) => ({ text })) } }) })
  const helperWatcher = createWatcher({ official: true })
  add('bili', () => senses.tool(biliTool(watcher), withViews(biliTool(helperWatcher), BILI_SHOT_DIR), [BILI_SHOT_DIR]))
  add('read_web_page', () => readingTool())
  add('forum', () => forumTool()) 
  add('see_image', () => seeTool(ctx, [BILI_SHOT_DIR, SHOT_DIR, PIC_DIR]))
  add('read_doc', () => docTool([PIC_DIR])) 
  add('audio_text', () => helperAudioTool(ctx, senses))
  
  const talk = createOldTalk()
  try { talk.stats() } catch { /* 公開版省略內部註記 */ } 
  add('memory', () => oldTalkTool(talk))
  reg.push(ctx.on?.('session/event', (session, event) => { noteEvent(talk, session, event) }))
  const dispose = () => {
    clearInterval(writeUrl)
    talk.flush() 
    for (const x of [mr, m, ...reg]) { try { typeof x === 'function' ? x() : x?.dispose?.() } catch { /* 公開版省略內部註記 */ } }
    scroller.close() 
    watcher.close()
    helperWatcher.close()
    senses.dispose()
  }
  
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'xiaxi-bridge.route')
  else ctx.on?.('dispose', dispose)
  console.log('[xiaxi-bridge] 橋開了：她的程式叫小弟', MIND_ROUTE)
}







export const MOOD_FEEL = { tools: ['forum', 'bili', 'social_scroll', 'read_web_page'], weight: 0.5, chars: 2000 }

export function feelMood(text, weight = 1, hook = globalThis.__xiaxiMoodFeel) {
  const t = String(text ?? '').trim().slice(0, MOOD_FEEL.chars)
  if (!t || !isOn('mech:mood') || typeof hook !== 'function') return null
  try { return hook(t, weight) ?? null } catch { return null }
}



export function patienceMood(event, hook = globalThis.__xiaxiMoodPatience) {
  if (!isOn('mech:mood') || typeof hook !== 'function') return null
  try { return hook(String(event ?? ''), { perHour: PATIENCE.perHour }) ?? null } catch { return null }
}


export { PATIENCE, patienceNow }


export function privateRows(since, file = TALK_FILE) {
  let rows = []
  try { rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) } catch { return [] }
  return rows.filter((r) => (r.kind === 'say' || r.kind === 'wake') && Date.parse(r.at) > since && (String(r.me ?? '').trim() || r.her?.length))
}


export function privateSnapshot(read = privateRows) {
  const rows = read(0)
  return (since = 0) => since ? rows.filter(r => Date.parse(r.at) > since) : rows
}





export const LAST_SAID_MS = 60 * 60_000
export function lastToOwner(rows = privateRows(Date.now() - LAST_SAID_MS)) {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const line = (rows[i].her ?? []).flatMap((h) => String(h).split('\n')).map((x) => x.trim()).filter((x) => x && !x.startsWith('（') && !x.startsWith('[表情包：')).at(-1)
    if (line) return line
  }
  return ''
}




export const agoText = (ms, now = Date.now()) => { const s = Math.max(0, Math.round((now - ms) / 1000)); return s < 60 ? `${s} 秒前` : s < 3600 ? `${Math.floor(s / 60)} 分鐘前` : s < 86400 ? `${Math.floor(s / 3600)} 小時前` : clockStamp(new Date(ms)).slice(5, 16) }





export const GAP_MS = 10 * 60_000
const gapText = (ms) => { const m = Math.floor(ms / 60_000); return m < 60 ? `${m} 分鐘` : m < 1440 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分鐘` : ''}` : `${Math.floor(m / 1440)} 天` }
export function privateRecent(rows = privateRows(0), n = 10, opts = {}) {
  return privateLines(frameRows(rows), opts).slice(-n).map((x) => x.text).join('\n')
}

function privateLines(rows, { times = false, gaps = false, now = Date.now() } = {}) {
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  let last = 0, answered = 0
  const gap = (from, to) => (gaps && from && to - from >= GAP_MS ? [{ text: `（中間 ${gapText(to - from)}沒人說話）`, at: to }] : [])
  const out = rows.flatMap((r) => {
    const lines = [...(one(r.me) ? [`星夢：${one(r.me)}`] : []), ...(r.her ?? []).flatMap((h) => String(h).split('\n')).map(one).filter(Boolean).map((x) => `你：${x}`)]
    if (!lines.length) return []
    const start = Date.parse(r.heardAt ?? r.at), mark = gap(last, start)
    
    const early = one(r.me) && start < answered ? '，比你上一則回答先到' : ''
    last = Math.max(last, Date.parse(r.at) || 0)
    
    if (r.her?.some(one) && r.saidAt !== null) answered = Date.parse(r.saidAt ?? r.at) || 0
    return [...mark, ...(times ? [`[${agoText(start, now)}${early}] ${lines[0]}`, ...lines.slice(1)] : lines).map((text) => ({ text, at: start }))]
  })
  return [...out, ...gap(last, now)]
}


export function privateWindowStart(rows = privateRows(0), n = 10, opts = {}) {
  return privateLines(rows, opts).slice(-n)[0]?.at ?? 0
}




export function gateRecent(heard = '', rows = privateRows(0)) {
  const said = String(heard ?? '').replace(/\s+/g, ' ').trim()
  return [privateRecent(rows), said ? `星夢：${said}` : ''].filter(Boolean).join('\n')
}


export const GROUP_RUN_LOG = path.join(BRIDGE_DIR, 'group-run.log')
export function groupRunLog(...a) {
  console.log('[xiaxi-bridge 群組]', ...a)
  try {
    try { if (fs.statSync(GROUP_RUN_LOG).size > 1_000_000) fs.renameSync(GROUP_RUN_LOG, `${GROUP_RUN_LOG}.1`) } catch { /* 公開版省略內部註記 */ }
    fs.appendFileSync(GROUP_RUN_LOG, `${new Date().toLocaleString('sv-SE')} ${a.map((x) => String(x)).join(' ')}\n`, { mode: 0o600 })
  } catch { /* 公開版省略內部註記 */ }
}

export const MIRROR_SESSION = { id: 'xiaxi-mind', header: { id: 'xiaxi-mind', cwd: HOME_DIR } }
export function mirror(ctx, { me = '', her = [] } = {}) {
  if (typeof ctx?.emit !== 'function') return { ok: false, note: '這個 DSH 發不了事件，沒轉。' }
  const send = (type, data) => ctx.emit('session/event', MIRROR_SESSION, { type, time: Date.now(), data })
  const said = (Array.isArray(her) ? her : []).map((t) => String(t ?? '').trim()).filter(Boolean)
  const mine = String(me ?? '').trim()
  if (!mine && !said.length) return { ok: true, note: '沒有東西要轉。' }
  if (mine) send('user/message', { content: [{ type: 'text', text: mine }], source: { kind: 'user' } })
  said.forEach((text, i) => send('assistant/message', { message: { id: `xiaxi-mirror-${Date.now()}-${i}`, content: [{ type: 'text', text }] } }))
  send('turn/end', {})
  return { ok: true, note: `轉了 ${said.length + (mine ? 1 : 0)} 則。` }
}

export function mindAction(helper, groupHelper, ctx = null) {
  return async (body = {}) => {
    if (body.action === 'mirror') return mirror(ctx, body)
    if (body.action === 'patience') return { ok: patienceMood(body.event) != null, note: '' } 
    if (body.action === 'feel') return { ok: Boolean(feelMood(body.text, Number(body.weight) || MOOD_FEEL.weight)), note: '' } 
    
    if (body.action === 'transcribe') return dshTranscribe(ctx, String(body.file ?? ''), [PIC_DIR, BILI_SHOT_DIR])
    if (body.action === 'helper') {
      
      const h = body.group === true ? groupHelper : helper
      if (!h) return { ok: true, report: `${body.group === true ? '群組派的' : ''}小弟沒開，這件沒做。` }
      const task = String(body.task ?? ''), files = Array.isArray(body.files) ? body.files.map(String) : []
      const error = body.group === true && groupTaskError(task, files)
      if (error) return { ok: true, report: error }
      return { ok: true, report: await h.ask(task, files, body.group === true ? body.room : '') }
    }
    return { ok: false, note: 'action 要是 helper、mirror 或 feel。' }
  }
}
