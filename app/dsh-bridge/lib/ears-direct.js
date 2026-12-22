





import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { allowedAudio, HEAR } from './hear.js'
import { toTw } from './tw.js'

export const EARS = {
  betterEars: path.join(os.homedir(), 'dsh-mcp', 'dsh-better-ears', 'lib', 'tools.js'),
  omni: path.join(os.homedir(), 'dsh-mcp', 'dsh-omni', 'lib', 'audio.js'),
  python: path.join(os.homedir(), 'dsh-mcp', 'omni-venv', 'Scripts', 'python.exe'),
  models: path.join(os.homedir(), '.dsh', 'ears', 'speech', 'models'),
  rate: 16000,
  window: 512, 
  chunk: 28, 
  pad: 0.2, 
}


const MUSIC = {
  audio_probe: '音檔、影片的聲音先看概況（不用解開整個檔）：多長、多大聲、哪裡沒聲音；影片還能找換鏡頭的地方。',
  audio_read: '整首歌聽一遍：節奏和拍子、調性和和弦、段落；有人說話的部分這裡不轉字（轉字用 audio_text）。',
  audio_rhythm: '聽節奏：速度（BPM）、拍子、重拍在哪。',
  audio_tonal: '聽調性和和弦：什麼調、和弦怎麼走、旋律線。',
  audio_structure: '聽歌的段落：前奏、主歌、副歌、間奏各在哪幾秒。',
}

const sec = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`


export async function pcm16k(file, { maxS = HEAR.maxS, run = execFile } = {}) {
  const buf = await new Promise((resolve, reject) => run('ffmpeg', ['-v', 'error', '-i', file, '-t', String(maxS), '-ac', '1', '-ar', String(EARS.rate), '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: (maxS + 5) * EARS.rate * 4, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out))))
  const pcm = new Float32Array(Math.floor(buf.length / 4))
  new Uint8Array(pcm.buffer).set(buf.subarray(0, pcm.length * 4))
  return pcm
}

let sherpa = null, recognizer = null

async function asr() {
  sherpa ??= await import('sherpa-onnx-node').then((m) => m.default ?? m)
  const dir = path.join(EARS.models, 'sensevoice-onnx')
  recognizer ??= new sherpa.OfflineRecognizer({ featConfig: { sampleRate: EARS.rate, featureDim: 80 }, modelConfig: { senseVoice: { model: path.join(dir, 'model.int8.onnx'), language: '', useInverseTextNormalization: 1 }, tokens: path.join(dir, 'tokens.txt'), numThreads: 2, provider: 'cpu', debug: 0 } })
  return { s: sherpa, rec: recognizer }
}





let hearQueue = Promise.resolve()
export function hearPcm(pcm, opts = {}) {
  const job = hearQueue.then(() => hearOne(pcm, opts))
  hearQueue = job.catch(() => {})
  return job
}

async function hearOne(pcm, { load = asr } = {}) {
  const { s, rec } = await load()
  const vad = new s.Vad({ sileroVad: { model: path.join(EARS.models, 'silero', 'silero_vad.onnx'), threshold: 0.5, minSilenceDuration: 0.25, minSpeechDuration: 0.25, windowSize: EARS.window, maxSpeechDuration: 20 }, sampleRate: EARS.rate, numThreads: 1, provider: 'cpu', debug: false }, 60)
  const spans = []
  const drain = () => { while (!vad.isEmpty()) { const seg = vad.front(false); vad.pop(); spans.push({ start: seg.start, end: seg.start + seg.samples.length }) } }
  for (let i = 0, n = 0; i + EARS.window <= pcm.length; i += EARS.window, n += 1) { vad.acceptWaveform(pcm.subarray(i, i + EARS.window)); drain(); if (n % 500 === 499) await new Promise((r) => setImmediate(r)) }
  vad.flush()
  drain()
  const chunks = []
  for (const sp of spans) { const last = chunks.at(-1); if (last && sp.end - last.start <= EARS.chunk * EARS.rate) last.end = sp.end; else chunks.push({ ...sp }) }
  const pad = Math.round(EARS.pad * EARS.rate), out = []
  for (const c of chunks) {
    const from = Math.max(0, c.start - pad), st = rec.createStream()
    st.acceptWaveform({ samples: pcm.subarray(from, Math.min(pcm.length, c.end + pad)), sampleRate: EARS.rate })
    const r = rec.decodeAsync ? await rec.decodeAsync(st) : (rec.decode(st), rec.getResult(st)) 
    const text = String(r?.text ?? '').trim()
    if (text) out.push({ at: from / EARS.rate, text })
  }
  return out
}



export async function hearDirect(file, { maxS = HEAR.maxS, run = execFile, load = asr, offset = 0 } = {}) {
  const pcm = await pcm16k(file, { maxS, run })
  const seconds = pcm.length / EARS.rate
  const lines = await hearPcm(pcm, { load })
  return { ok: true, text: toTw(lines.map((l) => `[${sec(offset + l.at)}] ${l.text}`).join('\n')), seconds, truncated: seconds >= maxS - 0.5 }
}


const pick = (file, dirs) => allowedAudio(file, dirs)
const NOT_MINE = '這個路徑不是給你的音檔（pics、B 站截圖、你的工作資料夾裡的才行），或檔案已經不在了。'


export async function musicTools(dirs, { file = EARS.betterEars, log = () => {} } = {}) {
  let tools = []
  try { tools = (await import(pathToFileURL(file).href)).createTools({ ctx: null, getConfig: () => ({}), localAsr: null }) } catch (err) { log(`better-ears 載不到：${String(err?.message ?? err).slice(0, 120)}`); return [] }
  return Object.values(tools).flat().filter((t) => MUSIC[t?.name]).map((t) => ({
    ...t,
    description: `${MUSIC[t.name]}\n${t.description}`,
    async execute(args = {}, exec) {
      const real = pick(args.file, dirs)
      if (!real) return { text: NOT_MINE }
      const out = await t.execute({ ...args, file: real }, exec)
      return { ...out, text: toTw(String(out?.text ?? '')) } 
    },
  }))
}


export function omniTools(dirs, { file = EARS.omni, python = EARS.python, load = (f) => import(pathToFileURL(f).href) } = {}) {
  const config = { pythonPath: python }
  const make = (name, description, extra, call) => ({
    name, description,
    parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '音檔或影片的路徑，照給你的抄。' }, ...extra }, required: ['path'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.text }] },
    async execute(args = {}) {
      const real = pick(args.path, dirs)
      if (!real) return { ok: false, text: NOT_MINE }
      try { return { ok: true, text: toTw(await call(await load(file), real, args)) } } catch (err) { return { ok: false, text: `聽不了：${String(err?.message ?? err).slice(0, 160)}` } }
    },
  })
  return [
    make('audio_song', '認歌名：從一首歌裡切 15 秒（沒給 from 就從三分之一處）送 Shazam 比對，回歌名、歌手、專輯；翻唱、改編會對到原唱那首。', { from: { type: 'number', description: '從第幾秒開始聽（可以不給）' } },
      async (m, input, a) => m.formatSong(await m.songOf(config, { input, ...(a.from != null ? { from: a.from } : {}) }))),
    make('audio_tags', '聽曲風、樂器、有沒有人聲（本機的 AudioSet 模型）。', {}, async (m, input) => m.formatTags(await m.tagAudio(config, { input }))),
    make('audio_analyze', '聲音量出來的數字：多大聲、音高、節奏、頻譜亮暗這類特徵。', {}, async (m, input) => m.formatAnalysis(await m.analyseAudio(config, { input }))),
  ]
}
