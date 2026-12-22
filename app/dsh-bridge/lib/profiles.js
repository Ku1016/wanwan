
// 照 HDM（baigeiexe325/DSH-hdm v0.3.1，MIT License，Copyright (c) 2026 HDM Contributors）的 lib/characters.js 改寫：



import fs from 'node:fs'
import path from 'node:path'

export const PROFILE = {
  sections: ['基本', '偏好與語氣', '關係與互動', '我的看法', '待確認／矛盾'],
  conflict: '待確認／矛盾',
  lineChars: 200, 
  maxChars: 12_000, 
}

const ALIASES = new Map(Object.entries({ 基本資料: '基本', 基礎: '基本', 偏好: '偏好與語氣', 語氣: '偏好與語氣', 性格: '偏好與語氣', 關係: '關係與互動', 互動: '關係與互動', 跟我的關係: '關係與互動', 看法: '我的看法', 評價: '我的看法', 印象: '我的看法', 待確認: '待確認／矛盾', 矛盾: '待確認／矛盾' }))
const NEGATION = /不|沒|没|並非|并非|不再|從未|从未|無|无|別|别/
const HEADING = /^##[ \t]+(.+?)[ \t]*$/gm


export function slugPerson(name) {
  return String(name ?? '').normalize('NFKC').trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/_+/g, '_').replace(/^[. _]+|[. _]+$/g, '').slice(0, 60) || '未命名'
}
export const profilePath = (dir, name) => path.join(dir, `${slugPerson(name)}.md`)
const template = (name) => `# ${name}\n\n${PROFILE.sections.map((s) => `## ${s}\n`).join('\n')}`
const today = (now) => new Date(now).toLocaleDateString('sv-SE')


export function readProfile(dir, name) {
  try { return fs.readFileSync(profilePath(dir, name), 'utf8') } catch { return '' }
}


export function sectionsOf(text) {
  const src = String(text ?? ''), heads = [...src.matchAll(HEADING)]
  return heads.map((m, i) => ({ title: m[1].trim(), lines: src.slice(m.index + m[0].length, heads[i + 1]?.index ?? src.length).split(/\r?\n/).map((l) => l.replace(/^[-*]\s+/, '').trim()).filter(Boolean) }))
}


const plain = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/^\[[^\]]*\]\s*/, '').replace(/^⚠️ 對不上：/, '').replace(/[\s，。！？、；：,.!?;:"“”'（）()【】[\]]/g, '')
export function contradicts(old, fresh) {
  const a = plain(old), b = plain(fresh)
  if (!a || !b || NEGATION.test(a) === NEGATION.test(b)) return false
  const sa = a.replace(new RegExp(NEGATION.source, 'g'), ''), sb = b.replace(new RegExp(NEGATION.source, 'g'), '')
  return sa.length >= 2 && sb.length >= 2 && (sa.includes(sb) || sb.includes(sa))
}


export function addToProfile(dir, name, { section = '我的看法', text = '', now = Date.now() } = {}) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!words) return { ok: false, note: '要寫 text：這次要記的一句。' }
  if (words.length > PROFILE.lineChars) return { ok: false, note: `一次 ${PROFILE.lineChars} 字以內（一句一件事）。` }
  const want = ALIASES.get(String(section).trim()) ?? String(section).trim()
  if (!PROFILE.sections.includes(want)) return { ok: false, note: `節名要是：${PROFILE.sections.join('、')}。` }
  const old = readProfile(dir, name) || template(name)
  const clash = want === PROFILE.conflict ? '' : sectionsOf(old).flatMap((s) => s.lines).find((l) => contradicts(l, words)) ?? ''
  const title = clash ? PROFILE.conflict : want
  const entry = `- [${today(now)}] ${clash ? '⚠️ 對不上：' : ''}${words}`
  const heads = [...old.matchAll(HEADING)], at = heads.findIndex((m) => m[1].trim() === title)
  const end = at < 0 ? old.length : heads[at + 1]?.index ?? old.length
  const next = at < 0 ? `${old.trimEnd()}\n\n## ${title}\n${entry}\n` : `${old.slice(0, end).trimEnd()}\n${entry}\n${end < old.length ? `\n${old.slice(end)}` : ''}`
  if (next.length > PROFILE.maxChars) return { ok: false, note: `${name} 的檔寫滿了（${PROFILE.maxChars} 字），這句沒記。` }
  fs.mkdirSync(dir, { recursive: true })
  const file = profilePath(dir, name), tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, next)
  fs.renameSync(tmp, file)
  return { ok: true, section: title, clash, note: clash ? `跟以前寫的「${clash.replace(/^\[[^\]]*\]\s*/, '')}」對不上，記進「${PROFILE.conflict}」了。` : `記在 ${name} 的「${title}」了。` }
}


export function profileSnippet(text, max = PROFILE.lineChars) {
  const secs = sectionsOf(text), lines = (t) => secs.find((s) => s.title === t)?.lines.map((l) => l.replace(/^\[[^\]]*\]\s*/, '')) ?? []
  const mine = lines('我的看法').at(-1)
  const pick = mine || lines('基本').slice(0, 2).join('；') || PROFILE.sections.map((t) => lines(t)[0]).find(Boolean) || ''
  return pick.slice(0, max)
}


export function profileBody(text, max = 1500) {
  const body = sectionsOf(text).filter((s) => s.lines.length).map((s) => `【${s.title}】\n${s.lines.map((l) => `- ${l}`).join('\n')}`).join('\n')
  return body.length > max ? `${body.slice(0, max)}\n…（後面還有，太長了）` : body
}


export function profileNames(dir) {
  let files = []
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')) } catch { return [] }
  return files.map((f) => { try { return /^# (.+)$/m.exec(fs.readFileSync(path.join(dir, f), 'utf8'))?.[1].trim() ?? '' } catch { return '' } }).filter(Boolean)
}
