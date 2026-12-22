


import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

export const DOC_EXTS = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'doc', 'xls', 'ppt', 'html', 'htm',
  'txt', 'md', 'csv', 'tsv', 'json', 'log', 'yaml', 'yml', 'xml', 'ini', 'toml', 'srt', 'vtt', 'ass',
  'js', 'mjs', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'bat', 'ps1', 'sql', 'css', 'lua', 'kt', 'swift'])
const OLD_OFFICE = new Set(['doc', 'xls', 'ppt'])
const CHUNK = 6000 
const BYTES_MAX = 8 * 1024 * 1024
const PDFTOTEXT = ['C:/Program Files/Git/mingw64/bin/pdftotext.exe', 'pdftotext'] 


export const extOf = (name) => path.extname(String(name ?? '')).slice(1).toLowerCase()


export function allowedDoc(file, dirs) {
  let real
  try { real = fs.realpathSync(String(file ?? '')) } catch { return '' }
  if (!DOC_EXTS.has(extOf(real))) return ''
  return dirs.some((d) => { try { return real.startsWith(fs.realpathSync(d) + path.sep) } catch { return false } }) ? real : ''
}


export function unzip(buf) {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1
  if (end < 0) throw new Error('不是壓縮檔格式')
  const files = new Map()
  let p = buf.readUInt32LE(end + 16)
  for (let i = buf.readUInt16LE(end + 10); i > 0 && buf.readUInt32LE(p) === 0x02014b50; i -= 1) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const local = buf.readUInt32LE(p + 42)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    if (method === 0 || method === 8) files.set(name, (method ? zlib.inflateRawSync(raw) : raw).toString('utf8'))
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return files
}

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' }

export function xmlText(xml) {
  return String(xml)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(w:tab|a:tab|text:tab)\b[^>]*\/>/g, '\t')
    .replace(/<(w:br|a:br|text:line-break|br)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(table:table-cell|td|th)>/gi, '\t')
    .replace(/<\/(w:p|a:p|text:p|text:h|table:table-row|p|h\d|li|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}


const byNum = (a, b) => Number(a.match(/(\d+)\.\w+$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.\w+$/)?.[1] ?? 0)


export function xlsxText(files) {
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')))
  const names = [...(files.get('xl/workbook.xml') ?? '').matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => xmlText(m[1]))
  const sheets = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(byNum)
  return sheets.map((s, i) => {
    const rows = [...files.get(s).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
      const v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      if (/\bt="s"/.test(c[1])) return shared[Number(v)] ?? ''
      if (/\bt="inlineStr"/.test(c[1])) return xmlText(c[2] ?? '')
      return v === undefined ? '' : xmlText(v)
    }).join('\t').replace(/\t+$/, '')).filter(Boolean)
    return `【工作表：${names[i] ?? i + 1}】\n${rows.join('\n')}`
  }).join('\n\n')
}


export function decodeText(buf) {
  const bad = (s) => (s.match(/\uFFFD/g) ?? []).length
  let best = buf.toString('utf8').replace(/^\uFEFF/, '')
  for (const enc of ['gb18030']) {
    if (!bad(best)) break
    try { const s = new TextDecoder(enc).decode(buf); if (bad(s) < bad(best)) best = s } catch { /* 公開版省略內部註記 */ }
  }
  return best
}


export async function pdfText(file, run = execFile, tools = PDFTOTEXT) {
  const exe = tools.find((t) => !path.isAbsolute(t) || fs.existsSync(t))
  const out = await new Promise((resolve, reject) => run(exe, ['-enc', 'UTF-8', file, '-'], { timeout: 60_000, maxBuffer: 50 * 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout)))))
  const pages = out.split('\f')
  return pages.map((t, i) => (t.trim() ? `【第 ${i + 1} 頁】\n${t.trim()}` : '')).filter(Boolean).join('\n\n')
}


export async function docText(file, { pdf = pdfText } = {}) {
  const ext = extOf(file)
  if (OLD_OFFICE.has(ext)) return { ok: false, text: '', note: `舊版 Office 格式（.${ext}）讀不了，要對方另存成 .${ext}x 或 PDF 再傳。` }
  const buf = fs.readFileSync(file)
  if (buf.length > BYTES_MAX) return { ok: false, text: '', note: '檔案太大了（超過 8MB）。' }
  let text
  if (ext === 'pdf') {
    try { text = await pdf(file) } catch (err) { return { ok: false, text: '', note: `PDF 轉不出字：${String(err?.message ?? err).slice(0, 120)}` } }
    if (!text.trim()) return { ok: false, text: '', note: '這個 PDF 抽不出字，可能整份是掃描的圖。' }
  } else if (['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'].includes(ext)) {
    let files
    try { files = unzip(buf) } catch (err) { return { ok: false, text: '', note: `檔案打不開（可能壞了或有密碼）：${String(err?.message ?? err).slice(0, 80)}` } }
    if (ext === 'docx') text = ['word/document.xml', 'word/footnotes.xml'].map((n) => xmlText(files.get(n) ?? '')).filter(Boolean).join('\n\n')
    else if (ext === 'xlsx') text = xlsxText(files)
    else if (ext === 'pptx') text = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNum).map((n, i) => `【第 ${i + 1} 張投影片】\n${xmlText(files.get(n))}`).join('\n\n')
    else if (ext === 'epub') text = [...files.keys()].filter((n) => /\.x?html?$/i.test(n)).sort().map((n) => xmlText(files.get(n))).filter(Boolean).join('\n\n') 
    else text = xmlText(files.get('content.xml') ?? '')
  } else if (['html', 'htm', 'xml'].includes(ext)) text = xmlText(decodeText(buf))
  else text = decodeText(buf)
  return text.trim() ? { ok: true, text: text.trim(), note: '' } : { ok: false, text: '', note: '這個檔裡沒有字。' }
}


export function docTool(dirs) {
  return {
    name: 'read_doc',
    description: '讀別人傳來的文件：PDF、Word、Excel、PowerPoint、文字檔、程式碼。一次給你一段（約 6000 字），想繼續就給 from（第幾個字）。只開得了橋給你的路徑。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, description: '文件的路徑，照給你的抄。' },
        from: { type: 'integer', minimum: 0, description: '從第幾個字開始（不給就從頭）。' },
      },
      required: ['path'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' }, text: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: [out.note, out.text].filter(Boolean).join('\n\n') }],
    },
    async execute(args = {}, { resultChars, displayName, onDocument } = {}) {
      try {
        const real = allowedDoc(args.path, dirs)
        if (!real) return { ok: false, note: '這個路徑不是給你的文件，或檔案已經不在了。', text: '' }
        onDocument?.(real) 
        const got = await docText(real)
        if (!got.ok) return { ok: false, note: got.note, text: '' }
        const total = got.text.length
        const from = Math.min(Math.max(0, Math.trunc(Number(args.from) || 0)), total)
        if (resultChars && from === total) return { ok: true, note: '共 ' + total + ' 字，這次的起點已到檔尾，沒有新內容。', text: '' }
        let end = Math.min(total, from + CHUNK)
        
        for (;;) {
          const note = `${displayName || path.basename(real)}：共 ${total} 字，這裡是第 ${from + 1}～${end} 字${end < total ? `；後面還有，接著讀 from 給 ${end}` : resultChars && from ? '（本段讀完了，已到檔尾）' : '（讀完了）'}`
          if (!resultChars || note.length + 2 + end - from <= resultChars) {
            return { ok: true, note, text: got.text.slice(from, end), from, end, total }
          }
          end = from + Math.floor(resultChars) - note.length - 2
          if (/[\uD800-\uDBFF]/.test(got.text[end - 1])) end--
          if (end <= from) return { ok: false, note: '這次容得下的字數太少，放不下文件開頭和正文。', text: '' }
        }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160), text: '' } }
    },
  }
}
