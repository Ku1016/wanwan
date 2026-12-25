








import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HEAR, runTool } from './hear.js'
import { BRIDGE_DIR } from './paths.js'
import { GROUP_TAG } from './group-focus.js'
import { isOn } from './settings.js'


export const VIEW = { dir: path.join(BRIDGE_DIR, 'pics'), max: 4, side: 1280, gif: { n: 6, cols: 3, what: '動圖' }, video: { n: 9, cols: 3, what: '影片' } }




export const NATIVE = { videoSec: 180, audioSec: 300, audioMax: 6, request: 19_000_000, every: 2, frames: 16, side: 768, biliSide: 640, chars: 3000 }
const VIDEO = /\.(mp4|mov)$/i


export const nativeOn = (brain, kind, file) => (brain === 'Gemini' || brain === 'Claude') && isOn(kind === 'video' ? 'mech:nativevideo' : 'mech:nativeaudio', file)


const pathsIn = (exts) => (text, dir = VIEW.dir) => {
  const root = dir.split(path.sep).join('/').replace(/\/$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return [...new Set(String(text ?? '').match(new RegExp(`${root}/[^\\s/\\\\）)」]+?\\.(?:${exts})(?![\\w.])`, 'gi')) ?? [])]
}

export const viewPaths = pathsIn('png|jpe?g|gif|webp|mp4|mov')

export const hearPaths = pathsIn('ogg|oga|opus|mp3|m4a|wav|webm|aac|flac')



async function probe(file, run) {
  const webp = /\.webp$/i.test(file)
  const j = JSON.parse((await runTool('ffprobe', ['-v', 'error', ...(webp ? ['-count_frames'] : []), '-select_streams', 'v:0', '-show_entries', `format=duration:stream=nb_frames${webp ? ',nb_read_frames,avg_frame_rate' : ''}`, '-of', 'json', file], run)) || '{}')
  const s = j.streams?.[0] ?? {}, frames = Number(s.nb_frames) || Number(s.nb_read_frames) || 0
  const [a, b] = String(s.avg_frame_rate ?? '').split('/').map(Number)
  return { sec: Number(j.format?.duration) || (a > 0 && b > 0 ? (frames * b) / a : 0), frames }
}


const previewReaders = new Set()
export function onPreviewReady(read) {
  previewReaders.add(read)
  return () => previewReaders.delete(read)
}



export async function viewOf(file, run = execFile, side = VIEW.side, detailed = false) {
  const st = fs.statSync(file) 
  const out = `${file}.view.jpg`
  
  const ready = () => {
    for (const read of previewReaders) {
      try { read(file) } catch { /* 公開版省略內部註記 */ }
    }
    return { file: out, note, ...(detailed && kind === VIEW.gif && {animation:m}) }
  }
  const m = /\.(gif|webp)$/i.test(file) || VIDEO.test(file) ? await probe(file, run) : null
  const kind = m && m.sec > 0 && (VIDEO.test(file) || m.frames > 1) ? (VIDEO.test(file) ? VIEW.video : VIEW.gif) : null 
  const note = kind ? `${kind.what}約 ${m.sec.toFixed(1)} 秒，平均抽 ${kind.n} 格拼成一張，從左上往右、一排一排看${kind === VIEW.video ? '；聲音沒有附，要聽用 audio_text' : ''}` : ''
  try { if (fs.statSync(out).mtimeMs >= st.mtimeMs) return ready() } catch { /* 公開版省略內部註記 */ }
  const flat = `format=rgba,split[a][b];[a]drawbox=c=${detailed?'0x888888':'white'}:t=fill,format=rgb24[bg];[bg][b]overlay=format=auto` 
  const graph = kind
    ? `[0]fps=${kind.n}/${m.sec},scale=${Math.floor(side / kind.cols)}:-2,${flat},tile=${kind.cols}x${Math.ceil(kind.n / kind.cols)}`
    : `[0]scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease,${flat}`
  await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, '-filter_complex', graph, '-frames:v', '1', '-q:v', '4', out], run)
  return ready()
}







export function picOwners(text, dir = VIEW.dir) {
  return new Map([...picHeads(text, dir)].map(([p, source]) => [p, picLabel(source)]))
}

function picLabel({ head, quoted, thread, carried, group, priority, summarized, recent }) {
  if (recent) return recent
  const line = `[${head.id}] ${head.name}`
  if (priority) return `${line} 傳的表情包（${summarized ? '本批整理裡補看的' : '本則新附'}）`
  if (carried && !quoted) return `上一輪你回話時 ${line} 傳的、那時沒附給你`
  if (thread) return `${line} 接著講的、先前傳的圖`
  if (quoted) return `${head.to ? head.to + '傳的、' : ''}${line} 回覆時帶上的${group ? '（引圖）' : ''}`
  return `${line} 傳的${group ? '（本則新附）' : ''}`
}

const TIME_ID = /^\d{2}-\d{2} \d{2}:\d{2}$/
const PIC_HEAD = new RegExp(String.raw`^\[(\d+|\d{2}-\d{2} \d{2}:\d{2})\]\s*(.+?)${GROUP_TAG.source}(（叫你）)?[：:](.*)$`)

const OTHER_HEAD = new RegExp(String.raw`^(?:（整理）|【[^】]*群組|.*?${GROUP_TAG.source}(?:（[^）]*）)*[：:])`)

const pictureSpeaker = name => name.replace(/（也叫過 .*$/, '').trim()


function carrySpeakers(text) {
  const speakers = new Set(), callers = new Set()
  let speaker = '', forwarded = 0
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = PIC_HEAD.exec(line)
    
    if (!m && forwarded > 0) { forwarded--; continue }
    if (m) {
      forwarded = 0
      speaker = TIME_ID.test(m[1]) ? '' : pictureSpeaker(m[2])
      if (speaker) speakers.add(speaker)
    } else if (!line.trim() || OTHER_HEAD.test(line) || /^【/.test(line)) speaker = ''
    if (!speaker) continue
    const body = (m ? m[4] : line).trimStart()
    if (m?.[3] || body.startsWith('（回覆 你那則')) callers.add(speaker)
    
    const qq = /^（轉發了一段聊天記錄，共 (\d+) 則(?:，下面是前 (\d+) 則)?：$/.exec(body)
    if (qq) forwarded = Number(qq[2] ?? qq[1])
    if (/^（(?:回覆 |轉發了)/.test(body)) continue
    if (/[@＠]你(?=$|[\s，。！？、：,!?;；])/u.test(body)) callers.add(speaker)
  }
  return callers.size ? callers : speakers
}



function picHeads(text, dir, group = false) {
  const out = new Map()
  let head = null, quoted = false, thread = false, block = false, song = false
  for (const line of String(text ?? '').split('\n')) {
    const m = PIC_HEAD.exec(line)
    
    if (group && !m && OTHER_HEAD.test(line)) { head = null; block = false }
    if (m) { head = { id: m[1], name: pictureSpeaker(m[2]), to: /^（回覆 (.+?)那則/.exec(m[4])?.[1] ?? '' }; quoted = thread = false; song = /^（回覆 .+?那則「\[檔案：[^\n]*」）/.test(m[4]) }
    if (!head) continue
    const body = m ? m[4] : line
    
    if (m) block = false
    const mark = /（(?:你們這一串在講的圖|他回覆的那則的圖|傳了 )/.exec(body)
    if (mark && (!group || m || !body.slice(0, mark.index).trim())) {
      block = true
      thread = mark[0].startsWith('（你們')
      quoted = mark[0].startsWith('（他回覆')
    }
    if (group && !m && !block) continue
    const end = block ? body.indexOf('）', mark?.index ?? 0) : -1
    const content = group && end >= 0 ? body.slice(0, end) : body
    if (end >= 0) block = false
    for (const p of [...viewPaths(content, dir), ...hearPaths(content, dir)]) {
      const had = out.get(p)
      
      const clearer = group && !TIME_ID.test(head.id) && !thread && (had?.thread || (had?.quoted && !quoted))
      if (!had || clearer || (TIME_ID.test(had.head.id) && !TIME_ID.test(head.id))) out.set(p, { head, quoted, thread, group, ...(song && quoted && { song }) })
    }
  }
  return out
}


export const oldPics = (text, dir = VIEW.dir) => new Set([...picHeads(text, dir)].filter(([, h]) => TIME_ID.test(h.head.id)).map(([p]) => p))


export function missedPictures(text, dir = VIEW.dir) {
  const pics = []
  for (const [path, { head, quoted, thread }] of picHeads(text, dir, true)) {
    if (!quoted && !thread && !TIME_ID.test(head.id) && /\.(?:png|jpe?g|gif|webp)$/i.test(path)) {
      pics.push({ path, head: { id: head.id, name: head.name }, carried: true })
    }
  }
  return pics
}



async function detailedImage(file, preview, run) {
  const m = preview.animation
  if (!m) return imgOf(preview.file)
  const n = Math.min(VIEW.gif.n,m.frames)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ww-motion-'))
  try {
    const vf = `[0]fps=${n}/${m.sec},scale='min(768,iw)':'min(768,ih)':force_original_aspect_ratio=decrease,format=rgba,split[a][b];[a]drawbox=c=0x888888:t=fill,format=rgb24[bg];[bg][b]overlay=format=auto`
    await runTool('ffmpeg',['-v','error','-i',file,'-filter_complex',vf,'-frames:v',String(n),'-q:v','2',path.join(dir,'%d.jpg')],run)
    const parts = []
    for (let i=1;i<=n;i++) {
      const image = imgOf(path.join(dir,i+'.jpg'))
      parts.push({type:'text',text:`（第 ${i} 格，約 ${((i-0.5)*m.sec/n).toFixed(2)} 秒）`},image)
    }
    return {type:'frames',frames:{file,parts}}
  } catch { return imgOf(preview.file) }
  finally { fs.rmSync(dir,{recursive:true,force:true}) }
}

const imgOf = (file) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}` } })

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

const fresh = (out, src) => { try { return fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs } catch { return false } }


async function mediaInfo(file, run) {
  const j = JSON.parse((await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration', '-of', 'json', file], run)) || '{}')
  const sec = Number(j.format?.duration) || 0, video = (j.streams ?? []).find((s) => s?.codec_type === 'video')
  return { sec, vsec: Number(video?.duration) || sec, audio: (j.streams ?? []).some((s) => s?.codec_type === 'audio') }
}


const squeezed = new Map()
async function squeeze(file, kind, args, ext, run) {
  const key = `${file}|${fs.statSync(file).mtimeMs}|${kind}` 
  if (squeezed.has(key)) { const v = squeezed.get(key); squeezed.delete(key); squeezed.set(key, v); return v }
  const tmp = path.join(os.tmpdir(), `xiaxi-g-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`)
  try {
    await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, ...args, tmp], run)
    const buf = fs.readFileSync(tmp)
    if (!buf.length) throw new Error('轉出來是空的') 
    squeezed.set(key, buf)
    while (squeezed.size > 12) squeezed.delete(squeezed.keys().next().value)
    return buf
  } finally { fs.rmSync(tmp, { force: true }) }
}


const FIT640 = "fps=2,scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"


async function geminiVideo(file, run) {
  const info = await mediaInfo(file, run)
  const data = await squeeze(file, 'video', ['-t', String(NATIVE.videoSec), '-map', '0:v:0', '-map', '0:a:0?', '-vf', FIT640, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', '-b:a', '48k', '-movflags', '+faststart'], 'mp4', run)
  return { data, sec: info.sec, cut: info.sec > NATIVE.videoSec + 0.5, audio: info.audio }
}

async function geminiAudio(file, run, from) {
  const info = await mediaInfo(file, run)
  if (!Number.isFinite(from) || from < 0 || (from && from >= info.sec)) throw new Error('音檔起點超出範圍')
  
  const data = await squeeze(file, 'audio:'+from, [...(from ? ['-ss', String(from)] : []), '-t', String(NATIVE.audioSec), '-vn', '-ac', '2', '-ar', '44100', '-b:a', '96k'], 'mp3', run)
  return { data, sec: info.sec - from, cut: info.sec - from > NATIVE.audioSec + 0.5 }
}




async function claudeFrames(file, sec, run) {
  const s = sec > 0 ? sec : 1, n = Math.max(1, Math.min(NATIVE.frames, Math.ceil(s / NATIVE.every))), every = s / n
  const names = Array.from({ length: n }, (_, i) => `${file}.c${String(i + 1).padStart(2, '0')}.jpg`)
  if (!names.every((f) => fresh(f, file))) await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `fps=${n}/${s},scale='min(${NATIVE.side},iw)':'min(${NATIVE.side},ih)':force_original_aspect_ratio=decrease`, '-frames:v', String(n), '-q:v', '4', `${file}.c%02d.jpg`], run)
  return { shots: names.map((f, i) => ({ file: f, t: (i + 0.5) * every })).filter((x) => fs.existsSync(x.file)), every }
}


const hearLocal = (file) => import('./ears-direct.js').then((m) => m.hearDirect(file))

const heardCache = new Map()
async function heardOf(file, hear) {
  const key = `${file}|${fs.statSync(file).mtimeMs}`
  if (heardCache.has(key)) return heardCache.get(key)
  const h = await hear(file)
  heardCache.set(key, h)
  while (heardCache.size > 50) heardCache.delete(heardCache.keys().next().value)
  return h
}

function heardLine(what, h, sec) {
  const t = String(h?.text ?? '').trim(), len = Math.round(Number(sec) || Number(h?.seconds) || 0), cut = h?.truncated ? `；只轉了前 ${HEAR.maxS / 60} 分鐘` : ''
  if (!t) return `（${what}約 ${len} 秒，程式在本機聽不出有人在講話（可能是音樂或雜音）${cut}）`
  return `（${what}約 ${len} 秒，程式在本機轉成的字（SenseVoice，可能有同音錯字，聽不出語氣）${cut}${t.length > NATIVE.chars ? `；太長，只給前 ${NATIVE.chars} 字` : ''}：\n${t.slice(0, NATIVE.chars)}）`
}


async function videoParts(p, who, brain, run, hear) {
  if (brain === 'Gemini') {
    const v = await geminiVideo(p, run)
    return [{ type: 'media', media: { kind: 'video', mime: 'video/mp4', data: v.data.toString('base64'), bytes: v.data.length, file: p, who, label: `（下面這段是 ${who}${p}：影片約 ${v.sec.toFixed(1)} 秒，${v.audio ? '畫面和聲音一起附給你' : '只有畫面（這段影片沒有聲音）'}${v.cut ? `；太長，只附前 ${NATIVE.videoSec / 60} 分鐘` : ''}）` } }]
  }
  const info = await mediaInfo(p, run), { shots, every } = await claudeFrames(p, info.vsec, run)
  if (!shots.length) throw new Error('抽不到畫面')
  const sound = !info.audio ? { type: 'text', text: '（這段影片沒有聲音）' }
    : await heardOf(p, hear).then((h) => ({ type: 'text', text: heardLine('這段影片的聲音', h, info.sec), heard: true }), (err) => ({ type: 'text', text: `（這段影片的聲音沒能轉成字：${String(err?.message ?? err).slice(0, 100)}）` }))
  return [{ type: 'frames', frames: { file: p, who, parts: [
    { type: 'text', text: `（下面是 ${who}${p}：影片約 ${info.sec.toFixed(1)} 秒，平均每 ${every.toFixed(1)} 秒抽一張、共 ${shots.length} 張，每張前面寫是第幾秒）` },
    ...shots.flatMap((s) => [{ type: 'text', text: `（${clock(s.t)}）` }, imgOf(s.file)]),
    sound,
  ] } }]
}

export async function soundParts(p, who, brain, run = execFile, hear = hearLocal, from = 0) {
  if (brain === 'Gemini') {
    const a = await geminiAudio(p, run, from)
    const tag = 'audio:' + path.resolve(p) + ':' + from
    return [{ type: 'media', tag, media: { kind: 'audio', mime: 'audio/mp3', data: a.data.toString('base64'), bytes: a.data.length, file: p, who, label: `（下面這段聲音是 ${who}${p}${from ? `，從第 ${from} 秒開始` : ''}，約 ${a.sec.toFixed(1)} 秒${a.cut ? `；太長，只附前 ${NATIVE.audioSec / 60} 分鐘` : ''}）` } }]
  }
  const info = await mediaInfo(p, run)
  return [{ type: 'text', text: heardLine(`${who}${p} 這段聲音`, await heardOf(p, hear), info.sec), heard: true }]
}


const attached = new WeakMap()
const originals = new WeakMap()
export const PIC_BYTES_MAX = 8 * 1024 * 1024

export const faceHash = buf => createHash('sha1').update(buf).digest('hex').slice(0, 16)


function originalProof(file) {
  try {
    const st = fs.lstatSync(file,{bigint:true})
    if (!st.isFile() || !st.size || st.size>PIC_BYTES_MAX) return
    const hash = faceHash(fs.readFileSync(file))
    return () => {
      const now = fs.lstatSync(file,{bigint:true,throwIfNoEntry:false})
      return now?.isFile() && now.dev===st.dev && now.ino===st.ino && now.size===st.size &&
        now.mtimeNs===st.mtimeNs && now.ctimeNs===st.ctimeNs ? hash : ''
    }
  } catch { return }
}

const requested = new WeakMap()
export const requestPictures = messages => messages.flatMap(m=>requested.get(m) ?? [])
const coverage = new WeakSet()

const groupFiles = new WeakMap()

export const groupViewFiles = parts => groupFiles.get(parts) ?? ''

export const viewedPaths = parts => (parts ?? []).map(p => originals.get(p)?.file).filter(Boolean)

export const reviewStickerPath = parts => originals.get(parts?.find(p => attached.get(p)?.priority))?.file


export function pictureFact(pics, aim) {
  const sources = pics.map(p => attached.get(p)).filter(Boolean)
  const counts = pics.filter(p => coverage.has(p)).map(p => p.text)
  if (!sources.some(s => s.carried || s.quoted || s.thread || s.head.id !== aim?.id || s.head.name !== aim.speaker)) return counts.join('\n')
  const target = aim?.id && aim.speaker ? `你這次回的是 [${aim.id}] ${aim.speaker} 說的。` : ''
  return [...counts, `（這輪附給你看的圖裡，能核對來源的有${[...new Set(sources.map(picLabel))].join('、')}。${target}）`].join('\n')
}


function groupCoverage(all, owners, made, prioritized) {
  const by = new Map()
  for (const [i, file] of all.entries()) {
    const label = picLabel(owners.get(file)).replace(/（本則新附）$/, '')
    if (!by.has(label)) by.set(label, { yes: 0, no: 0 })
    const parts = made[i - (all.length - made.length)]
    if (parts?.some(p => ['image_url', 'media', 'frames'].includes(p.type))) by.get(label).yes++
    else by.get(label).no++
  }
  const total = [...by.values()].reduce((sum, row) => sum + row.yes, 0)
  const rows = [...by].map(([label, { yes, no }]) => `${label}已附 ${yes} 個，未附 ${no} 個`)
  const order = prioritized ? '優先處理一張本群表情包，共處理' : '只處理最後'
  const note = { type: 'text', text: `（這批圖或影片共 ${all.length} 個，${order} ${made.length} 個。這次已附 ${total} 個，未附 ${all.length - total} 個。\n${rows.join('。\n')}。）` }
  coverage.add(note)
  return note
}




export async function viewParts(text, { disabled = false, detailed = false, allow = () => true, dir = VIEW.dir, max = VIEW.max, run = execFile, brain = 'DeepSeek', hear = hearLocal, group = false, carry = [], prioritySticker, recentPhoto, quoteBatch = [] } = {}) {
  const owners = picHeads(text, dir, group)
  const permitted = p => (!group || owners.has(p)) && !TIME_ID.test(owners.get(p)?.head.id) && allow(p)
  const all = viewPaths(text, dir).filter(permitted)
  
  const file = prioritySticker?.path
  if (group && max > 0 && file && viewPaths(file, dir)[0] === file && allow(file) && fs.existsSync(file)) {
    owners.set(file, prioritySticker)
    const pos = all.indexOf(file)
    if (pos < 0) all.push(file)
    else if (pos < all.length - max) all.push(...all.splice(pos, 1))
  }
  const sounds = nativeOn(brain, 'audio') ? hearPaths(text, dir).filter(p => permitted(p) && !owners.get(p)?.song) : []
  
  if (group && quoteBatch.length && all.length<max) {
    const extra = []
    for (const {file,id,name} of quoteBatch) {
      if (all.includes(file) || extra.includes(file) || viewPaths(file,dir)[0]!==file || !fs.existsSync(file)) continue
      owners.set(file,{head:{id,name},group:true,quoted:true,carried:true,temporary:true})
      extra.push(file)
      if (extra.length+all.length>=max) break
    }
    all.unshift(...extra)
  }
  
  if (group && carry.length && all.length < max) {
    const speakers = carrySpeakers(text)
    for (const source of carry.slice().reverse()) {
      if (!speakers.has(source.head?.name)) continue
      const p = source.path
      if (all.includes(p) || viewPaths(p, dir)[0] !== p || !allow(p) || !fs.existsSync(p)) continue
      owners.set(p, source)
      all.unshift(p)
      if (all.length === max) break
    }
  }
  
  if (disabled) return all.length || sounds.length ? [{type:'text',text:'（這次沒有看到圖片或影片，也沒有聽到聲音。）',missingMedia:true}] : []
  if (!all.length && !sounds.length) {
    if (!recentPhoto || max<=0) return []
    
    try {
      const source = recentPhoto()
      if (!source) return []
      const preview = source.file+'.view.jpg'
      try { if (!fs.lstatSync(preview).isFile()) return [] } catch (err) { if (err.code!=='ENOENT') return [] }
      const v = await viewOf(source.file,run,VIEW.side,detailed)
      if (!fs.lstatSync(v.file).isFile()) return []
      const image = await detailedImage(source.file,v,run)
      if (image.type==='frames') v.note = '動圖按時間分格'
      attached.set(image,{carried:true,recent:source.label})
      return [{type:'text',text:'（'+source.label+(v.note?'，'+v.note:'')+'）'},image]
    } catch { return [] }
  }
  const who = (p) => (owners.has(p) ? `${picLabel(owners.get(p))} ` : '')
  const why = (err) => (err?.code === 'ENOENT' ? '檔案已經不在了' : String(err?.message ?? err).slice(0, 100))
  const parts = []
  const video = nativeOn(brain, 'video') ? brain : ''
  if (group) groupFiles.set(parts, all.filter(p => !owners.get(p)?.carried).join('\n'))
  
  async function preview(p) {
    if (video && VIDEO.test(p)) return videoParts(p, who(p), video, run, hear)
    const original = !VIDEO.test(p) && !owners.get(p)?.carried
    const verify = original ? originalProof(p) : null
    const v = await viewOf(p,run,VIEW.side,detailed)
    const image = await detailedImage(p,v,run)
    if (image.type==='frames') v.note = '動圖按時間分格'
    if (original) originals.set(image, {file:p,proof:verify?.()})
    if (owners.has(p) && !VIDEO.test(p)) attached.set(image, owners.get(p))
    if (owners.get(p)?.temporary) return [{type:'text',text:'（下面這張是 '+who(p).trim()+'）'},image]
    return [{ type: 'text', text: `（下面這張是 ${who(p)}${p}${v.note ? `：${v.note}` : ''}）` }, image]
  }
  const made = await Promise.all(all.slice(Math.max(0, all.length - max)).map(p => preview(p)
    .catch((err) => owners.get(p)?.temporary ? [{type:'text',text:'（引用的圖這次沒能附上）'}] : [{ type: 'text', text: `（${who(p)}${p} 沒能附給你看：${why(err)}）` }])))
  if (all.length > max) parts.push(group ? groupCoverage(all, owners, made, owners.get(file)?.priority)
    : { type: 'text', text: `（這次有 ${all.length} 個圖或影片，一次最多附 ${max} 個，下面是最後 ${max} 個）` })
  
  if (group && all.length > max) {
    const omitted = all.slice(0, all.length - max).map(p => `[${owners.get(p).head.id}] ${p}`)
    parts.push({type:'text', text:`（這批超過上限而未附的檔案，按訊息編號列出）\n${omitted.join('\n')}`})
  }
  parts.push(...made.flat())
  if (sounds.length > NATIVE.audioMax) parts.push({ type: 'text', text: `（這次有 ${sounds.length} 段聲音，一次最多附 ${NATIVE.audioMax} 段，下面是最後 ${NATIVE.audioMax} 段）` })
  const heard = await Promise.all(sounds.slice(-NATIVE.audioMax).map((p) => soundParts(p, who(p), brain, run, hear).catch((err) => [{ type: 'text', text: `（${who(p)}${p} 這段聲音沒能附給你：${why(err)}）` }])))
  parts.push(...heard.flat())
  return parts
}


export function viewCount(parts = []) {
  const flat = parts.flatMap((p) => (p?.type === 'frames' ? p.frames?.parts ?? [] : [p]))
  return { pics: flat.filter((p) => p?.type === 'image_url').length, videos: flat.filter((p) => p?.media?.kind === 'video').length, sounds: flat.filter((p) => p?.media?.kind === 'audio' || p?.heard).length }
}


export function withPics(messages) {
  if (!messages.some(m => 'pics' in m)) return messages
  const sounds = new Set(), pictures = new Set(), presented = new WeakSet()
  
  function repeated(p) {
    const key = p.type==='image_url' ? p.image_url?.url :
      p.type==='frames' && (!p.frames?.file || /\.(gif|webp)$/i.test(p.frames.file)) ? JSON.stringify(p.frames.parts) : ''
    if (!key || presented.has(p)) return false
    presented.add(p)
    if (pictures.has(key)) return true
    pictures.add(key)
    return false
  }
  return messages.map(({ pics, ...m }) => {
    if (!pics?.length) return m
    const content = [{ type:'text', text:m.content }]
    for (const p of pics) {
      if (repeated(p)) {
        content.push({type:'text',text:'（與這一輪前面的是同一張圖，未重複附上。）'})
        continue
      }
      const { tag, heard, ...part } = p
      if (tag?.startsWith('audio:')) {
        if (sounds.has(tag)) continue
        sounds.add(tag)
      }
      content.push(part)
    }
    const message = { ...m, content }
    const files = pics.map(p=>originals.get(p)).filter(item=>item?.proof)
    if (files.length) requested.set(message,files)
    return message
  })
}


const isMedia = (p) => p?.type === 'media'

const isFrames = (p) => p?.type === 'frames'

export const hasMedia = (body) => (body?.messages ?? []).some((m) => Array.isArray(m?.content) && m.content.some(isMedia))




async function plainOf(x, why, run, hear) {
  const because = why ? `（${why}）` : ''
  if (x.kind !== 'video') {
    try {
      const [h, info] = await Promise.all([heardOf(x.file, hear), mediaInfo(x.file, run)])
      return [{ type: 'text', text: `（${x.who ?? ''}${x.file} 這段聲音這次沒附給你聽${because}，下面是轉成的字）` }, { type: 'text', text: heardLine(`${x.who ?? ''}${x.file} 這段聲音`, h, info.sec), heard: true }]
    } catch { return [{ type: 'text', text: `（${x.who ?? ''}${x.file} 這段聲音這次沒附給你聽${because}；要聽用 audio_text）` }] }
  }
  try {
    if (x.still?.file) { const v = await viewOf(x.still.file, run); return [{ type: 'text', text: `（${x.still.note || '下面這張是這一段的分鏡圖'}${because}）` }, imgOf(v.file)] }
    const v = await viewOf(x.file, run)
    return [{ type: 'text', text: `（下面這張是 ${x.who ?? ''}${x.file}${v.note ? `：${v.note}` : ''}${because}）` }, imgOf(v.file)]
  } catch (err) { return [{ type: 'text', text: `（${x.who ?? ''}${x.file} 沒能附給你看${because}：${String(err?.message ?? err).slice(0, 100)}）` }] }
}

async function mapParts(body, want, fn) {
  const messages = await Promise.all((body.messages ?? []).map(async (m) => (Array.isArray(m.content) && m.content.some(want) ? { ...m, content: (await Promise.all(m.content.map((p) => (want(p) ? fn(p) : [p])))).flat() } : m)))
  return { ...body, messages }
}



export async function forBrain(body, brain, { why = '', run = execFile, hear = hearLocal } = {}) {
  const packed = (p) => isMedia(p) || isFrames(p)
  if (!(body?.messages ?? []).some((m) => Array.isArray(m?.content) && m.content.some(packed))) return body
  return mapParts(body, packed, async (p) => {
    if (isMedia(p)) return brain === 'Gemini' ? [p] : plainOf(p.media, why, run, hear)
    if (brain === 'DeepSeek') return plainOf({ kind: 'video', file: p.frames.file, who: p.frames.who, still: p.frames.still }, why, run, hear)
    return (p.frames.parts ?? []).map(({ heard, tag, ...x }) => x)
  })
}

export const plainMedia = (body, opts = {}) => forBrain(body, 'DeepSeek', opts)

export async function fitMedia(body, { limit = NATIVE.request, run = execFile, hear = hearLocal } = {}) {
  const size = (b) => Buffer.byteLength(JSON.stringify(b))
  let out = body
  for (let left = (body?.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content.filter(isMedia) : [])); left.length && size(out) > limit; left = left.slice(1)) {
    const drop = left[0]
    out = await mapParts(out, (p) => p === drop, (p) => plainOf(p.media, '這一次附的影片、聲音加起來太大', run, hear))
  }
  return out
}



export function swapOld(messages, pics) {
  const tags = new Set((pics ?? []).map((p) => p?.tag).filter(Boolean))
  if (!tags.size) return
  for (const m of messages) if (m.pics?.some((p) => tags.has(p?.tag))) m.pics = [...m.pics.filter((p) => !tags.has(p?.tag)), { type: 'text', text: m.pics.some(p => tags.has(p?.tag) && p.tag.startsWith('audio:')) ? '（相同的音檔片段只附在後面一次）' : '（這裡原本附著前一段的畫面，看到新的一段了，不再附）' }]
}


function clipParts(c, still) {
  const data = fs.readFileSync(c.file)
  return [{ type: 'media', tag: 'bili', media: { kind: 'video', mime: 'video/mp4', data: data.toString('base64'), bytes: data.length, file: c.file, who: '', label: `（下面是這一段的影片（${clock(c.from)}～${clock(c.to)}），畫面和聲音一起附給你）`, ...(still?.file ? { still } : {}) } }]
}


async function frameParts(frames, still, run) {
  const made = await Promise.all(frames.map((f) => viewOf(f.file, run, NATIVE.biliSide).then((v) => [{ type: 'text', text: `（${clock(f.t)}）` }, imgOf(v.file)], () => [])))
  if (!made.some((x) => x.length)) throw new Error('畫面都沒做成')
  return [{ type: 'frames', tag: 'bili', frames: { file: frames[0].file, who: '', ...(still?.file ? { still } : {}), parts: made.flat() } }]
}




export function withViews(tool, dir, { view = viewParts, run = execFile } = {}) {
  return {
    ...tool,
    output: { ...tool.output, render: (_args, out) => [{ type: 'text', text: [out.note, out.text, out.pics?.length ? '（畫面接在下面）' : ''].filter(Boolean).join('\n\n') }] },
    async execute(args, exec) {
      const { clip, frames, still, sound, ...out } = (await tool.execute(args, exec)) ?? {}
      const own = clip ? await Promise.resolve().then(() => clipParts(clip, still)).catch(() => null) : frames?.length ? await frameParts(frames, still, run).catch(() => null) : null
      const pics = own ?? (out?.images?.length ? await view(out.images.join(' '), { dir }).catch(() => []) : [])
      if (sound && nativeOn('Gemini','audio')) {
        try { pics.push(...(await soundParts(sound,'','Gemini',run)).map(p=>({...p,tag:'bili'}))) }
        catch { out.text = (out.text ?? '') + '\n（這一段的聲音沒有附上）' }
      }
      const miss = (clip || frames?.length) && !own ? `（上面說的${clip ? '這一段的影片' : '一張張畫面'}這次沒附成${pics.length ? '，改附這一段的分鏡圖' : ''}）` : ''
      return { ...out, ...(miss ? { text: [out.text, miss].filter(Boolean).join('\n\n') } : {}), images: [], pics }
    },
  }
}
