

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runTool } from './hear.js'

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const BYTES_MAX = 8 * 1024 * 1024


export function allowedImage(file, dirs) {
  let real
  try { real = fs.realpathSync(String(file ?? '')) } catch { return '' }
  if (!TYPES[path.extname(real).toLowerCase()]) return ''
  return dirs.some((d) => { try { return real.startsWith(fs.realpathSync(d) + path.sep) } catch { return false } }) ? real : ''
}



export async function gifStrip(file, run = execFile) {
  const frames = Math.max(1, Number.parseInt(await runTool('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], run), 10) || 1)
  const step = Math.ceil(frames / Math.min(6, frames))
  const picked = Math.ceil(frames / step)
  const cols = Math.min(3, picked)
  const tmp = path.join(os.tmpdir(), `xiaxi-gif-${process.pid}-${Date.now()}.png`)
  try {
    await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `select='not(mod(n\\,${step}))',scale=360:-2,tile=${cols}x${Math.ceil(picked / cols)}`, '-frames:v', '1', tmp], run)
    return { png: fs.readFileSync(tmp), frames, picked }
  } finally { fs.rmSync(tmp, { force: true }) }
}


export function seeTool(ctx, dirs, { run = execFile } = {}) {
  return {
    name: 'see_image',
    description: '打開一張圖來看：B 站的畫面、滑社群的截圖、星夢傳的圖。GIF 動圖會照順序挑幾格拼成一張給你。只開得了這些工具給你的路徑。',
    parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '圖的路徑，照工具給你的抄。' } }, required: ['path'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' }, image: { type: 'object' } }, required: ['ok', 'note'] },
      
      render: (_args, out) => [{ type: 'text', text: out.ok ? `[${out.note}]` : `[打不開：${out.note}]` }, ...(out.image ? [{ type: 'image', attachment: out.image }] : [])],
    },
    async execute(args = {}) {
      try {
        const real = allowedImage(args.path, dirs)
        if (!real) return { ok: false, note: '這個路徑不是工具給你的圖，或檔案已經不在了。' }
        const attachments = ctx.get?.('attachments')
        if (!attachments?.saveImage) return { ok: false, note: 'DSH 現在存不了圖。' }
        if (path.extname(real).toLowerCase() === '.gif') {
          const g = await gifStrip(real, run)
          const ref = await attachments.saveImage({ data: g.png, mediaType: 'image/png', name: `${path.basename(real)}.png` })
          return { ok: true, note: g.frames > 1 ? `${path.basename(real)}：GIF 動圖，共 ${g.frames} 格，程式照順序挑了 ${g.picked} 格拼成一張（左到右、上到下）` : `${path.basename(real)}：GIF（只有一格）`, image: { ...ref } }
        }
        const data = fs.readFileSync(real)
        if (data.length > BYTES_MAX) return { ok: false, note: '圖太大了。' }
        const ref = await attachments.saveImage({ data, mediaType: TYPES[path.extname(real).toLowerCase()], name: path.basename(real) })
        return { ok: true, note: path.basename(real), image: { ...ref } }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}
