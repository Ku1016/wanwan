



import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const AUDIO_EXTS = new Set(['.ogg', '.oga', '.opus', '.mp3', '.wav', '.m4a', '.aac', '.flac', '.amr', '.webm', '.mp4', '.mov']) 

export const HEAR = { maxS: 600, chars: 6000, url: (process.env.VOICE_URL || 'http://127.0.0.1:7862').replace(/\/$/, '') }



export async function speakReady({ url = HEAR.url, fetchFn = fetch, timeoutMs = 1500 } = {}) {
  try { const r = await (await fetchFn(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) })).json(); return (r?.speak ?? r?.ready) === true } catch { return false }
}


export function runTool(cmd, args, run = execFile) {
  return new Promise((resolve, reject) => run(cmd, args, { windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, out, stderr) => {
    if (!err) return resolve(String(out ?? ''))
    reject(new Error(err.code === 'ENOENT' ? `這台電腦找不到 ${cmd}` : `${cmd} 出錯：${String(stderr || err.message).trim().slice(0, 120)}`))
  }))
}


export function allowedAudio(file, dirs) {
  let real
  try { real = fs.realpathSync(String(file ?? '')) } catch { return '' }
  if (!AUDIO_EXTS.has(path.extname(real).toLowerCase())) return ''
  return dirs.some((d) => { try { return real.startsWith(fs.realpathSync(d) + path.sep) } catch { return false } }) ? real : ''
}


export async function toWav16k(file, run = execFile, maxS = HEAR.maxS) {
  const tmp = path.join(os.tmpdir(), `xiaxi-hear-${process.pid}-${Date.now()}.wav`)
  try {
    await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, '-t', String(maxS), '-ac', '1', '-ar', '16000', tmp], run)
    return fs.readFileSync(tmp)
  } finally { fs.rmSync(tmp, { force: true }) }
}





let earsMod = null
export async function earsAsr(dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')) {
  if (earsMod) return earsMod
  let profiles = []
  try { profiles = fs.readdirSync(path.join(dshHome, 'profiles')) } catch { /* 公開版省略內部註記 */ }
  const file = profiles.map((p) => path.join(dshHome, 'profiles', p, 'node_modules', 'dsh-better-ears', 'lib', 'asr.js')).find((f) => fs.existsSync(f))
  if (!file) throw new Error('DSH 沒裝 dsh-better-ears')
  earsMod = await import(pathToFileURL(file).href)
  return earsMod
}


export function prepareEars(ctx, { log = () => {}, load = earsAsr, tries = 12, gapMs = 10_000, prepareMs = 60 * 60_000 } = {}) {
  let n = 0
  const tick = async () => {
    n += 1
    const asr = await load().catch(() => null)
    const service = asr?.speechService?.(ctx)
    if (!service) {
      if (n < tries) { const t = setTimeout(tick, gapMs); t.unref?.() } else log('DSH 裡沒有語音轉字服務（dsh-better-ears 沒開，或 DSH 沒有內建語音包），audio_text 照舊用語音服務')
      return
    }
    try { log(`DSH 的語音轉字準備好了（${await asr.ensureProvider(service, { timeoutMs: prepareMs })}）`) } catch (err) { log('DSH 的語音轉字準備不了：', String(err?.message ?? err).slice(0, 160)) }
  }
  const t = setTimeout(tick, gapMs); t.unref?.()
}


export async function dshTranscribe(ctx, file, dirs, { load = earsAsr } = {}) {
  const real = allowedAudio(file, dirs)
  if (!real) return { ok: false, note: '不是允許的音檔' }
  try {
    const asr = await load()
    const r = await asr.transcribeFile(real, { ctx, config: {}, maxSeconds: HEAR.maxS, prepare: false, timeoutMs: 120_000 })
    return { ok: true, text: String(r.text ?? '').trim(), seconds: Number(r.vad?.totalSeconds) || 0, truncated: Boolean(r.truncated), note: '' }
  } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
}


function heardText(file, sec, text, cut) {
  const head = `${path.basename(file)}：${Math.round(sec)} 秒${cut ? `，只聽了前 ${HEAR.maxS / 60} 分鐘` : ''}`
  if (!text) return { ok: true, note: `${head}，聽不出有人在講話（可能是音樂或雜音）。`, text: '' }
  return { ok: true, note: `${head}。下面是程式聽寫的字，可能有同音錯字${text.length > HEAR.chars ? `；太長了，只給前 ${HEAR.chars} 字` : ''}`, text: text.slice(0, HEAR.chars) }
}



export async function audioText(file, { run = execFile, fetchFn = fetch, dsh = null, direct = null } = {}) {
  
  let dshWhy = ''
  if (direct) {
    const r = await direct(file).catch((err) => ({ ok: false, note: String(err?.message ?? err) }))
    if (r?.ok) return heardText(file, Number(r.seconds) || 0, String(r.text ?? '').trim(), Boolean(r.truncated))
    dshWhy = `；程式的 SenseVoice 也轉不了（${String(r?.note || '沒回').slice(0, 100)}）`
  }
  if (dsh) {
    const r = await dsh({ action: 'transcribe', file }).catch((err) => ({ ok: false, note: String(err?.message ?? err) }))
    if (r?.ok) return heardText(file, Number(r.seconds) || 0, String(r.text ?? '').trim(), Boolean(r.truncated))
    dshWhy = `；DSH 的語音轉字也轉不了（${String(r?.note || '沒回').slice(0, 100)}）`
  }
  const wav = await toWav16k(file, run)
  const sec = Math.max(0, (wav.length - 44) / 32000)
  if (sec < 0.3) return { ok: false, note: '這個音檔幾乎沒有聲音。', text: '' }
  let res
  try { res = await fetchFn(`${HEAR.url}/listen`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(120_000) }) } catch { return { ok: false, note: `語音服務沒開（要星夢開「啟動語音」）${dshWhy}，轉不了字。`, text: '' } }
  const r = await res.json().catch(() => ({}))
  if (!res.ok || r.ok === false) return { ok: false, note: `語音服務轉不了：${r.error ?? `HTTP ${res.status}`}${dshWhy}`, text: '' }
  return heardText(file, sec, String(r.text ?? '').trim(), sec >= HEAR.maxS - 0.5)
}


export function audioTool(dirs, opts = {}) {
  return {
    name: 'audio_text',
    
    description: `把音檔轉成字給你讀：星夢或群裡傳的語音、音檔，B 站影片抽出來的聲音。轉字的是程式（${opts.direct ? '用 SenseVoice 轉，每段標時間' : 'DSH 開著就用 DSH 的 SenseVoice'}，轉不了就用語音頻道聽人講話的那個），可能有同音錯字，唱歌和背景音樂轉不準（聽歌用 audio_read、audio_song 這些）。最多聽前 ${HEAR.maxS / 60} 分鐘。只開得了橋給你的路徑。`,
    parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '音檔的路徑，照給你的抄。' } }, required: ['path'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' }, text: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? [out.note, out.text].filter(Boolean).join('\n\n') : `[轉不了：${out.note}]` }],
    },
    async execute(args = {}) {
      try {
        const real = allowedAudio(args.path, dirs)
        if (!real) return { ok: false, note: '這個路徑不是給你的音檔，或檔案已經不在了。', text: '' }
        return await audioText(real, opts)
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160), text: '' } }
    },
  }
}
