






import fs from 'node:fs'
import path from 'node:path'
import { HOME_DIR, WAKE_SOURCE, dayKey } from './home.js'
import { BRIDGE_DIR } from './paths.js'
import { wikiChunk, wikiWork } from './wiki-store.js'
import { profileNames } from './profiles.js'



export const WIKI = { folder: '認識', index: '目錄', schema: '結構', cap: 2000, shown: 5, related: 20, pageMax: 6000 }


export function outsideWiki({ name, what }) {
  return name !== 'wiki_open' && !(name === 'my_files' && /(?:^|\s)[\\/]*認識(?:[\\/]|$)/u.test(what))
}


export const asksNotebooks = text => /認識[\/／]|認識(?:那個|這個|的)?(?:頁|資料夾|目錄|檔案)|人物(?:檔案|資料夾|誌|檔)|(?:記進|寫進|放進|更新|整理|翻翻)(?:去|你|妳|的|一下|那個|\s)*認識|看看(?:你|妳|的|一下|那個|\s)*認識(?=$|[\s，。！？!?])|wiki_open|\bwiki\b|(?:(?<![驗验回])收[錄录]?|[讀读]取?|翻查?)(?:一下|這份|那份|\s)*原料|原料(?:清單|清单|編號|编号|快照|出處|出处)|(?:頁|页|目錄|目录)\s*健[檢检]|my_files/i.test(String(text ?? ''))


export function createNotebookFacts({ dir = HOME_DIR, on, now = () => new Date() }) {
  let shown = ''
  return (kind = WAKE_SOURCE, text = '') => {
    const t = now(), day = dayKey(t)
    if (!on('mech:memory') || (kind !== WAKE_SOURCE && kind !== 'user')) return ''
    if (!(kind === 'user' && asksNotebooks(text)) && (t.getHours() < 21 || shown === day)) return ''
    const facts = []
    if (on('tool:my_files') || on('tool:wiki_open')) {
      const gaps = wikiGaps(readWiki(dir)) || '（你寫的認識/ 目前 0 頁，一個主題一頁，目錄.md 收各頁標題。）'
      facts.push([gaps.slice(0, 420), on('tool:my_files') ? 'my_files 能寫認識/，第一頁會自動建資料夾。' : '', on('tool:wiki_open') ? 'wiki_open 能看目錄和內頁。' : ''].join(''))
    }
    if (on('tool:people')) {
      const profiles = profileNames(path.join(dir, '人物'))
      facts.push('（你寫的個人檔案在人物/，目前 ' + profiles.length + ' 份。people 的 look 看人物，note 記下你對這個人的認識。群聊次數是程式另外數的。）')
    }
    if (t.getHours() >= 21 && facts.length) shown = day
    return facts.join('\n')
  }
}


const key = (title) => String(title ?? '').trim().toLowerCase()
const topic = p => !isIndex(p) && p.title !== WIKI.schema
const isIndex = (page) => key(page.title) === key(WIKI.index)
const byName = (titles) => [...titles].sort((a, b) => a.localeCompare(b, 'zh'))

export const PUBLIC_MARK = '<!-- 公開 -->'
const firstMark = /^\s*<!-- 公開 -->[ \t]*(?:\n|$)/u

export function readWiki(dir = HOME_DIR) {
  const top = path.join(dir, WIKI.folder)
  let names = []
  try {
    if (fs.lstatSync(top).isSymbolicLink()) return []
    names = fs.readdirSync(top, { withFileTypes: true }).filter(f => f.isFile() && f.name.endsWith('.md')).map(f => f.name)
  } catch { return [] }
  const pages = []
  for (const f of names) {
    try {
      const full = path.join(top, f), raw = fs.readFileSync(full, 'utf8').replace(/\r\n?/g, '\n')
      const title = f.slice(0, -3), open = topic({ title }) && firstMark.test(raw)
      const content = raw.replace(firstMark, '')
      const links = [...new Set([...content.matchAll(/\[\[([^\]\n]{1,80})\]\]/g)].map((m) => m[1].trim()).filter(Boolean))]
      pages.push({ title, open, content, links, at: fs.statSync(full).mtimeMs })
    } catch { /* 公開版省略內部註記 */ }
  }
  return pages
}


export function publicWiki(pages) {
  const visible = pages.filter(p => p.open && topic(p))
  const titles = new Set(visible.map(p => key(p.title)))
  return visible.map(p => ({
    ...p, links: p.links.filter(t => titles.has(key(t))),
    content: p.content.replace(/〔原料[:：][^〕\n]*〕/gu, '').replace(/\[\[([^\]\n]+)\]\]/gu, (link, name) =>
      titles.has(key(name)) ? link : '（未公開的頁）'),
  }))
}


export function wikiOpening(dir, publicOnly) {
  const pages = readWiki(dir)
  if (!publicOnly) return wikiCatalog(pages)
  const titles = publicWiki(pages).map(p => p.title)
  return titles.length ? '### 你寫的公開認識頁（wiki_open）\n' + byName(titles).map(t => `- [[${t}]]`).join('\n').slice(0, WIKI.cap) : ''
}


export function wikiCatalog(pages) {
  const head = `### 你寫的認識（${WIKI.folder}/）\n這是你自己寫的、你現在對人和事的理解：一個主題一頁，頁和頁用 [[標題]] 連。這裡只放目錄，正文要看用 wiki_open 寫頁名打開。`
  const index = pages.find(isIndex)?.content.trim()
  if (index) return `${head}\n下面是你寫的目錄.md：\n${index.slice(0, WIKI.cap)}${index.length > WIKI.cap ? `\n（目錄後面還有 ${index.length - WIKI.cap} 字沒放進來，要看全用 wiki_open 打開「${WIKI.index}」。）` : ''}`
  const others = pages.filter(topic).sort((a, b) => b.at - a.at)
  if (!others.length) return ''
  const lines = []
  let used = 0
  for (const p of others) { const line = `- [[${p.title}]]`; if (used + line.length + 1 > WIKI.cap) break; lines.push(line); used += line.length + 1 }
  return `${head}\n你還沒寫目錄.md，這些是你寫過的頁（最近改的在前${lines.length < others.length ? `，只列 ${lines.length} 頁、一共 ${others.length} 頁` : ''}）：\n${lines.join('\n')}`
}


export function wikiGaps(pages) {
  const real = pages.filter(topic)
  if (!real.length) return ''
  const titles = new Set(pages.map((p) => key(p.title)))
  const listed = (items) => `${items.slice(0, WIKI.shown).join('、')}${items.length > WIKI.shown ? ` 等 ${items.length} 個` : ''}`
  const broken = pages.flatMap((p) => p.links.filter((t) => !titles.has(key(t))).map((t) => `${p.title} → ${t}`))
  const index = pages.find(isIndex), catalog = index?.content.toLowerCase() ?? ''
  const outside = real.filter((p) => !catalog.includes(key(p.title))).map((p) => p.title)
  const newest = [...real].sort((a, b) => b.at - a.at)[0]
  const parts = [
    `一共 ${real.length} 頁，最近改的是「${newest.title}」`,
    ...(broken.length ? [`${broken.length} 處 [[連結]] 指到還沒有的頁：${listed(broken)}`] : []),
    ...(outside.length ? [index ? `${outside.length} 頁不在目錄.md 裡：${listed(outside)}` : '還沒有目錄.md'] : []),
  ]
  return `（你寫的認識（${WIKI.folder}/）現在：${parts.join('；')}。）`
}


export function pageNamed(pages, title) {
  const wanted = key(String(title ?? '').trim().replace(/^\[\[|\]\]$/g, '').replace(/\.md$/i, ''))
  return pages.find((p) => key(p.title) === wanted)
}


export function wikiOpenTool(home, group, { gameSession = () => '', dir = HOME_DIR, store = path.join(dir === HOME_DIR ? BRIDGE_DIR : dir, 'wiki') } = {}) {
  const fields = { title: { type: 'string', description: '頁名或目錄。' }, from: { type: 'integer', description: '接續開頁或原料的位置，從 1 起算。' } }
  if (home) Object.assign(fields, {
    action: { type: 'string', enum: ['open','schema','ingest','source','record','lint','log'], description: '預設開頁。文字私訊能查結構、收原料、讀原文、記整理結果、健檢與翻日誌。' },
    path: { type: 'string', description: 'ingest 用星夢指定的當批私訊文件路徑。' },
    id: { type: 'string', description: '原料編號。source 不填編號列清單。' },
    kind: { type: 'string', enum: ['ingest','query','lint'] },
    pages: { type: 'array', items: { type: 'string' }, description: 'record 核對整理過的主題頁名。' },
    note: { type: 'string', description: 'record 的整理摘要。' }
  })
  return {
    name: 'wiki_open', resultChars: WIKI.pageMax + 500,
    
    
    
    description: `打開你自己寫的一頁認識（${WIKI.folder}/ 資料夾裡的，你對某件事、某個人的理解；只能讀）；人物檔案不在這裡，在 people（群組也能記）。title 寫頁名，群聊、遊戲和語音只看公開頁。${home ? '私訊的 LLM Wiki 原料、出處、衝突和日誌可用 action=schema 看結構。' : ''}寫「${WIKI.index}」看整份目錄。要寫、要改用 my_files（只有私訊那段有，path 例如 ${WIKI.folder}/小林.md）。`,
    parameters: { type: 'object', properties: fields, required: home ? [] : ['title'] },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.note }],
    },
    async execute(args = {}, exec) {
      const sid = exec?.agent?.session?.header?.id
      const game = exec?.publicOnly === true && sid && sid === gameSession()
      if (!sid || (!game && ![home?.state.sessionId, group?.state.sessionId].filter(Boolean).includes(sid))) return { ok: false, note: '這個只能在私訊和群組那段用。' }
      const restricted = exec.publicOnly || sid === group?.state.sessionId
      if (args.action && args.action !== 'open') {
        if (restricted || !exec.privateMai || sid !== home?.state.sessionId)
          return { ok: false, note: '原料和整理紀錄只在文字私訊的 Mai 回合開放。' }
        return wikiWork(store, readWiki(dir), args, exec)
      }
      const all = readWiki(dir)
      const pages = restricted ? publicWiki(all) : all
      if (restricted) {
        if (!pages.length) return { ok: false, note: '目前沒有可讀的公開認識頁。' }
        if (key(String(args.title ?? '').replace(/^\[\[|\]\]$/g, '').replace(/\.md$/i, '')) === WIKI.index)
          return { ok: true, note: '【公開目錄】\n' + byName(pages.map(p => p.title)).join('、').slice(0, WIKI.pageMax) }
      }
      
      
      if (!pages.length) return { ok: false, note: `${WIKI.folder}/ 裡現在一頁都沒有。人物檔案不在這裡，在 people（群組也能記）。` }
      const page = pageNamed(pages, args.title)
      if (!page && key(args.title) === WIKI.index) return { ok: true, note: '【認識頁名】\n' + byName(pages.map(p => p.title)).join('、').slice(0, WIKI.pageMax) }
      if (!page) {
        if (restricted) return { ok: false, note: '公開目錄裡找不到這一頁。' }
        const want = key(String(args.title ?? '').replace(/^\[\[|\]\]$/g, ''))
        const near = pages.filter((p) => { const n = key(p.title); return want && (n.includes(want) || want.includes(n)) })
        const offer = (near.length ? near : [...pages].sort((a, b) => b.at - a.at)).slice(0, 8).map((p) => p.title)
        return { ok: false, note: `沒有叫「${String(args.title ?? '').trim()}」的頁。${near.length ? '名字接近的' : '最近改過的'}有：${offer.join('、')}。` }
      }
      const titles = new Set(pages.map((p) => key(p.title)))
      const cut = (list) => `${byName(list).slice(0, WIKI.related).join('、')}${list.length > WIKI.related ? ` 等 ${list.length} 頁` : ''}`
      const from = pages.filter((p) => p !== page && topic(p) && p.links.some((t) => key(t) === key(page.title))).map((p) => p.title)
      const missing = page.links.filter((t) => !titles.has(key(t)))
      const rel = [page.links.length ? `這頁連到：${cut(page.links)}` : '', from.length ? `連到這頁的：${cut(from)}` : '', missing.length ? `連到但還沒有的頁：${cut(missing)}` : ''].filter(Boolean)
      const body = page.content.trim()
      if (body.length > WIKI.pageMax || args.from != null || body.length + rel.join('').length > WIKI.pageMax)
        return wikiChunk('【' + page.title + '】' + rel.join('；'), body, args.from, WIKI.pageMax)
      return { ok: true, note: `【${page.title}】\n${body || '（空的）'}${rel.length ? `\n\n（${rel.join('；')}）` : ''}` }
    },
  }
}
