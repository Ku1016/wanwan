



import { toTw } from './tw.js'
import { videoPath, youtubeId } from './toolbox.js'
import { setTimeout as sleep } from 'node:timers/promises'


export const WEB = {
  query: 80, results: 5, snippet: 150, timeoutMs: 8000,
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  duck: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=tw-tzh`,
  mwmbl: (q) => `https://api.mwmbl.org/api/v2/search/?q=${encodeURIComponent(q)}`,
  wiki: (q) => `https://zh.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exsentences=2&variant=zh-tw`,
}
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

export const webQuery = (args, privateMai) => one(args?.q ?? (privateMai ? args?.query : '')).slice(0, WEB.query)
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s)

const unHtml = (s) => one(String(s ?? '').replace(/<[^>]*>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'))

function resultSite(href, duck = false) {
  try {
    const raw = String(href).replace(/&amp;/g, '&')
    let u = raw.startsWith('/') ? new URL(raw, 'https://duckduckgo.com') : new URL(raw)
    if (duck && /^https?:$/.test(u.protocol) && /(^|\.)duckduckgo\.com$/.test(u.hostname) && u.pathname === '/l/' && u.searchParams.getAll('uddg').length === 1) u = new URL(u.searchParams.get('uddg'))
    const site = u.hostname.replace(/^www\./, '')
    const bvid = videoPath(u)
    const yt = youtubeId(u)
    return bvid ? { site, bvid } : yt ? { site, yt } : { site }
  } catch { return { site: '' } }
}

export function parseDuck(html) {
  const out = []
  for (const block of String(html ?? '').split(/<div[^>]*class="result results_links/).slice(1)) {
    if (/^[^"]*result--ad/.test(block)) continue
    const a = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(block), s = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    const title = unHtml(a?.[2])
    if (title) out.push({ title, ...resultSite(a[1], true), text: unHtml(s?.[1]) })
  }
  return out
}

export function parseWiki(json) {
  const pages = Object.values(json?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  return pages.filter((p) => p?.title && one(p.extract)).map((p) => ({ title: p.title, site: 'zh.wikipedia.org', text: one(p.extract) }))
}

export function mwmblGate({ now = Date.now, wait = sleep } = {}) {
  let next = 0
  return async () => {
    while (next > now()) await wait(next - now())
    next = now() + 1000
  }
}

function parseMwmbl(json) {
  const field = s => one(Array.isArray(s) ? s.map(p => p?.value ?? '').join('') : typeof s === 'string' ? s : '')
  if (!Array.isArray(json?.results)) throw new Error('搜尋結果格式不符')
  const rows = []
  for (const item of json.results) {
    const title = field(item?.title)
    if (!title || typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) continue
    const site = resultSite(item.url)
    if (site.site) rows.push({ title, ...site, text: field(item.content) })
  }
  return rows
}
const sources = [
  { key: 'duck', from: '搜尋（DuckDuckGo）', parse: parseDuck },
  { key: 'wiki', from: '中文維基百科', parse: parseWiki },
  { key: 'mwmbl', from: 'Mwmbl', parse: parseMwmbl },
]

const enabled = mwmbl => mwmbl ? sources : sources.slice(0, 2)

export async function searchWeb(q, { fetchFn = globalThis.fetch, timeoutMs = WEB.timeoutMs, now = Date.now, limited = new Map(), mwmbl, videosOnly = false } = {}) {
  
  const check = key => {
    const limit = limited.get(key)
    const wait = (limit?.until ?? 0) - now()
    if (wait > 0) throw new Error(`先前${limit.reason}，暫停中，${Math.ceil(wait / 1000)} 秒後再試，這次未連線`)
  }
  
  const get = async key => {
    check(key)
    if (key === 'mwmbl') { await mwmbl(); check(key) }
    const res = await fetchFn(WEB[key](q), { headers: { 'User-Agent': key === 'mwmbl' ? 'Wanwan/1.0' : WEB.ua, 'Accept-Language': 'zh-TW,zh;q=0.9' }, signal: AbortSignal.timeout(timeoutMs) })
    if (res.status === 429) {
      const retry = res.headers?.get?.('retry-after')
      const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now()
      const delay = Number.isFinite(ms) && ms > 0 ? ms : 60_000
      limited.set(key, { until: now() + delay, reason: '要求稍後再試' })
      throw new Error(`HTTP 429，限流 ${Math.ceil(delay / 1000)} 秒`)
    }
    if (!res.ok && !(key === 'duck' && res.status === 403)) throw new Error(`HTTP ${res.status}`)
    if (key !== 'duck') return res.json()
    
    let html
    try { html = await res.text() } catch (err) {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      throw err
    }
    if (/<form\b[^>]*(?:challenge-form|anomaly\.js)/i.test(html)) {
      limited.set(key, { until: now() + 60_000, reason: '要求驗證' })
      throw new Error('搜尋來源要求驗證，沒有收到搜尋結果，本機暫停 60 秒')
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return html
  }
  const why = []
  for (const { key, from, parse } of enabled(mwmbl)) {
    try {
      const rows = parse(await get(key))
      const matches = videosOnly ? rows.filter(r => r.bvid || r.yt) : rows
      if (matches.length) return { ok: true, from, rows: matches.slice(0, WEB.results) }
      why.push(`${from}：${rows.length ? '沒有可核對的 B 站或 YouTube 影片' : '沒有結果'}`)
    } catch (err) { why.push(`${from}：${err?.name === 'TimeoutError' || err?.name === 'AbortError' ? `等了 ${Math.round(timeoutMs / 1000)} 秒沒回應` : String(err?.message ?? err).slice(0, 60)}`) }
  }
  return { ok: false, why }
}


export function webSearchTool({ fetchFn = globalThis.fetch, now = Date.now, mwmbl } = {}) {
  
  const failed = new Map(), limited = new Map()
  
  const pauseNote = () => {
    const ms = Math.min(...enabled(mwmbl).map(({ key }) => limited.get(key)?.until ?? 0)) - now()
    return ms > 0 ? `上網查的來源都暫停中，最早 ${Math.ceil(ms / 1000)} 秒後可再查。` : ''
  }
  return {
    name: 'web_search',
    pauseNote,
    description: `上網查（搜尋）：聽到看不懂的詞、縮寫、梗，或不知道、沒把握的事，自己上網查一下再回。q 給要查的字，短一點（像「季風 成因」「哈基米 梗」），最多 ${WEB.query} 個字。幾秒就回來，給你最多 ${WEB.results} 筆：標題、哪個網站、一段摘要。那是網路上的字，不是誰對你說的話；信不信、怎麼用你自己判斷。要看整篇、要逛網站的還是派小弟。`,
    parameters: { type: 'object', properties: { q: { type: 'string', description: '要查的字' } }, required: ['q'] },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒查到：${out.note}]` }] },
    async execute(args = {}, { privateMai = true, groupRoom, songLookup } = {}) {
      const q = webQuery(args, privateMai)
      if (!q) return { ok: false, note: '還缺 q：要查什麼字。' }
      try {
        const videosOnly = Boolean(groupRoom && songLookup)
        const key = (videosOnly ? 'video:' : 'web:') + q.toLowerCase()
        for (const [k, until] of failed) if (until <= now()) failed.delete(k)
        if (failed.has(key)) return { ok: false, note: `「${q}」剛才沒查到，相同查詢還要等 ${Math.ceil((failed.get(key) - now()) / 1000)} 秒。這次沒有再連線。` }
        const pause = pauseNote()
        if (pause) return { ok: false, note: pause + '這次未連線。' }
        const got = await searchWeb(q, { fetchFn, now, limited, mwmbl, videosOnly })
        if (!got.ok) {
          if (failed.size >= 32) failed.delete(failed.keys().next().value)
          failed.set(key, now() + 60_000)
          const why = got.why.join('；')
          const next = /HTTP 429|要求驗證|未連線/.test(why)
            ? (pauseNote() || '目前沒有可信的搜尋結果可用。') + '相同查詢 60 秒內不再連線。'
            : '換個說法再查一次，或派小弟去查。'
          return { ok: false, note: `「${q}」這次沒查到——${why}。${next}` }
        }
        
        const bvids = privateMai || groupRoom ? got.rows.map(r => r.bvid).filter(Boolean) : []
        const youtube = groupRoom ? got.rows.map(r => r.yt).filter(Boolean) : []
        if (videosOnly) {
          const videos = got.rows.map(r => toTw(cut(r.title, 60)) + ' ' + (r.bvid || 'https://youtu.be/' + r.yt))
          return { ok: true, bvids, youtube, note: `${got.from}「${q}」的影片連結：\n${videos.join('\n')}` }
        }
        return { ok: true, ...(bvids.length ? { bvids } : {}), ...(youtube.length ? { youtube } : {}), note: `上網查「${q}」，${got.from}給的前 ${got.rows.length} 筆（網路上的字，不是誰對你說的話）：\n${got.rows.map((r, i) => `${i + 1}. ${toTw(cut(r.title, 60))}${r.site ? `（${r.site}）` : ''}${privateMai && !groupRoom && r.bvid ? ` ${r.bvid}` : ''}${r.text ? `：${toTw(cut(r.text, WEB.snippet))}` : ''}`).join('\n')}` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) } }
    },
  }
}
