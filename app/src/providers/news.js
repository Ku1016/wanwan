






import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bvOf, createBili } from './bili.js';
import { tradfiCatalog } from './bybit.js';


export const NEWS = { per: 5, readChars: 3000, timeoutMs: 10_000, cacheMs: 5 * 60_000, pushes: 20, replies: 5, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };
export const SOURCES = { ptt: 'PTT 幣圈版', ptt_stock: 'PTT 股票版', tradingview: 'TradingView 觀點', cnyes: '鉅亨網', youtube: 'YouTube', bili: 'B 站' };
const PTT_BOARD = { DigiCurrency: 'ptt', Stock: 'ptt_stock' }; 
const PTT = 'https://www.ptt.cc';

const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function unHtml(s, keep = false) {
  const t = String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  return keep ? t.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() : one(t);
}

export function jsonAfter(html, name) {
  const m = new RegExp(`${name}\\s*=\\s*\\{`).exec(String(html ?? ''));
  if (!m) return null;
  const s = m.index + m[0].length - 1;
  let depth = 0, str = false;
  for (let k = s; k < html.length; k += 1) {
    const c = html[k];
    if (str) { if (c === '\\') k += 1; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{') depth += 1;
    else if (c === '}' && (depth -= 1) === 0) { try { return JSON.parse(html.slice(s, k + 1)); } catch { return null; } }
  }
  return null;
}

function walk(o, see) {
  if (!o || typeof o !== 'object') return;
  if (see(o)) return;
  for (const v of Object.values(o)) walk(v, see);
}

const scripts = (html, type) => [...String(html ?? '').matchAll(new RegExp(`<script[^>]*type="${type.replace(/[+.]/g, '\\$&')}"[^>]*>([\\s\\S]*?)</script>`, 'g'))].flatMap((m) => { try { return [JSON.parse(m[1])]; } catch { return []; } });



export function parsePttSearch(html) {
  return String(html ?? '').split('<div class="r-ent">').slice(1).flatMap((b) => {
    const a = /<div class="title">\s*<a href="([^"]+)">([\s\S]*?)<\/a>/.exec(b);
    if (!a) return [];
    const at = Number(/\/M\.(\d+)\./.exec(a[1])?.[1]) * 1000 || 0;
    return [{ source: 'ptt', title: unHtml(a[2]), author: unHtml(/<div class="author">([^<]*)</.exec(b)?.[1]), at, url: `${PTT}${a[1]}`, text: '' }];
  });
}

export function parsePttArticle(html, url) {
  const h = String(html ?? '');
  const meta = Object.fromEntries([...h.matchAll(/<span class="article-meta-tag">([^<]*)<\/span><span class="article-meta-value">([^<]*)<\/span>/g)].map((m) => [m[1], unHtml(m[2])]));
  const start = h.indexOf('id="main-content"');
  if (start < 0) return null;
  const main = h.slice(start), lastMeta = main.lastIndexOf('article-metaline'), bodyFrom = lastMeta < 0 ? main.indexOf('>') + 1 : main.indexOf('</div>', lastMeta) + 6;
  const end = main.indexOf('※ 發信站');
  const text = unHtml(main.slice(bodyFrom, end < 0 ? undefined : end).replace(/\n--\s*$/, ''), true).replace(/\n--$/, '').trim();
  const pushes = [...main.matchAll(/<div class="push">[\s\S]*?push-tag">([^<]*)<\/span>[\s\S]*?push-userid">([^<]*)<\/span>[\s\S]*?push-content">([\s\S]*?)<\/span>/g)].map((m) => ({ tag: one(m[1]), user: one(m[2]), text: unHtml(m[3]).replace(/^:\s*/, '') }));
  const at = Number(/\/M\.(\d+)\./.exec(url)?.[1]) * 1000 || 0;
  return { source: 'ptt', title: meta['標題'] ?? '', author: meta['作者'] ?? '', at, url, text, pushes };
}



const COIN_NAMES = { 比特幣: 'BTC', 比特币: 'BTC', 以太坊: 'ETH', 以太幣: 'ETH', 以太币: 'ETH' };
export function tvSymbol(keyword) {
  const k = String(keyword ?? '');
  const named = Object.entries(COIN_NAMES).find(([n]) => k.includes(n))?.[1];
  const coin = (named ?? /[A-Za-z][A-Za-z0-9]{1,14}/.exec(k)?.[0] ?? '').toUpperCase();
  return coin ? (coin.endsWith('USDT') ? coin : `${coin}USDT`) : '';
}

const TV_FIXED = [[/黃金|金價|\bGOLD\b|\bXAUT?(USDT)?\b|\bPAXG(USDT)?\b/i, 'XAUUSD'], [/白銀|銀價|\bSILVER\b|\bXAG(USDT)?\b/i, 'XAGUSD'], [/布蘭特|\bBRENT\b|\bBZ(USDT)?\b|\bUKOIL\b/i, 'UKOIL'], [/原油|油價|石油|\bWTI\b|\bCL(USDT)?\b|\bUSOIL\b/i, 'USOIL'], [/\b(EURUSD|GBPUSD|USDJPY|USDBRL)(USDT)?\b/i, '']];




export function tvCandidates(keyword, markets = new Map()) {
  const k = String(keyword ?? '');
  for (const [re, to] of TV_FIXED) { const m = re.exec(k); if (m) return [to || m[1].toUpperCase()]; }
  const tokens = k.toUpperCase().match(/[A-Z0-9.]+/g) ?? [];
  for (const e of markets.values()) {
    if (!['stock', 'ETF', 'xstocks'].includes(e.type) || !e.ticker) continue;
    const names = [e.symbol, e.symbol.replace(/USDT$/, ''), ...(e.region !== 'US' || e.symbol === `${e.ticker}USDT` ? [e.ticker] : [])];
    if (!tokens.some((t) => names.includes(t))) continue;
    if (e.region === 'US') return ['NASDAQ-', 'NYSE-', 'AMEX-'].map((p) => `${p}${e.ticker}`);
    if (e.region === 'HK') return [`HKEX-${e.ticker.replace(/HK$/, '').replace(/^0+/, '')}`];
    if (e.region === 'KR') return [`KRX-${e.ticker}`];
    if (e.region === 'CN') return [`${/^6/.test(e.ticker) ? 'SSE' : 'SZSE'}-${e.ticker}`];
  }
  const sym = tvSymbol(k);
  return sym ? [sym] : [];
}

export function parseTvIdeas(html) {
  const seen = new Set(), out = [];
  for (const block of scripts(html, 'application/prs.init-data+json')) {
    walk(block, (o) => {
      if (typeof o.chart_url !== 'string' || !o.created_at || typeof o.name !== 'string') return false;
      if (!seen.has(o.chart_url)) { seen.add(o.chart_url); out.push({ source: 'tradingview', title: one(o.name), author: one(o.user?.username), at: Date.parse(o.created_at) || 0, url: o.chart_url, text: one(o.description) }); }
      return true;
    });
  }
  return out;
}

export function parseTvIdea(html, url) {
  let got = null;
  for (const block of scripts(html, 'application/prs.init-data+json')) walk(block, (o) => { if (got) return true; if (o.ssrIdeaData?.description) { got = o.ssrIdeaData; return true; } return false; });
  const link = String(got?.chart_url ?? ''); 
  return got ? { source: 'tradingview', title: one(got.name), author: one(got.user?.username), at: Date.parse(got.created_at) || 0, url: url || (link.startsWith('/') ? `https://www.tradingview.com${link}` : link), text: String(got.description ?? '').trim() } : null;
}


export const cnyesUrl = (id) => `https://news.cnyes.com/news/id/${id}`;

export function parseCnyesSearch(json) {
  return (json?.items?.data ?? []).filter((n) => n?.newsId && n?.title).map((n) => ({ source: 'cnyes', title: unHtml(n.title), author: '', tag: one(n.categoryName), at: (Number(n.publishAt) || 0) * 1000, url: cnyesUrl(n.newsId), text: unHtml(n.content) }));
}

export function parseCnyesPage(html, url) {
  let got = null;
  for (const block of scripts(html, 'application/ld+json')) walk(block, (o) => { if (got) return true; if (typeof o.articleBody === 'string' && o.articleBody.trim()) { got = o; return true; } return false; });
  if (!got) return null;
  const by = [got.author].flat().map((a) => one(a?.name ?? a)).filter(Boolean).join('、');
  return { source: 'cnyes', title: one(got.headline), author: by, at: Date.parse(got.datePublished) || 0, url, text: String(got.articleBody).trim() };
}


export const ytUrl = (id) => `https://www.youtube.com/watch?v=${id}`;
const runs = (t) => one(t?.simpleText ?? (t?.runs ?? []).map((r) => r.text).join(''));

export function parseYtSearch(html) {
  const out = [];
  walk(jsonAfter(html, 'ytInitialData'), (o) => {
    const v = o.videoRenderer;
    if (!v?.videoId) return false;
    out.push({ source: 'youtube', title: runs(v.title), author: runs(v.ownerText), at: 0, when: runs(v.publishedTimeText), url: ytUrl(v.videoId), text: runs(v.detailedMetadataSnippets?.[0]?.snippetText), length: runs(v.lengthText) });
    return true;
  });
  return out;
}

export function parseYtWatch(html, url) {
  const p = jsonAfter(html, 'ytInitialPlayerResponse'), d = p?.videoDetails;
  if (!d?.videoId) return null;
  return { source: 'youtube', title: one(d.title), author: one(d.author), at: Date.parse(p.microformat?.playerMicroformatRenderer?.publishDate) || 0, url: url || ytUrl(d.videoId), text: String(d.shortDescription ?? '').trim(), length: Number(d.lengthSeconds) || 0 };
}


export const biliUrl = (bvid) => `https://www.bilibili.com/video/${bvid}`;

export function realBili(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')) {
  let cookie = '';
  try { cookie = JSON.parse(fs.readFileSync(path.join(root, 'data', 'bili.json'), 'utf8')).cookie ?? ''; } catch { /* 公開版省略內部註記 */ }
  return createBili({ cookie });
}



export function createNews({ fetchFn = globalThis.fetch, bili = null, now = Date.now, markets = () => tradfiCatalog({ fetchFn }) } = {}) {
  const lanes = new Map(), cache = new Map();
  let client = bili;
  const biliClient = () => (client ??= realBili());
  
  const get = (url, headers = {}) => {
    const host = new URL(url).host, prev = lanes.get(host) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      const res = await fetchFn(url, { headers: { 'User-Agent': NEWS.ua, 'Accept-Language': 'zh-TW,zh;q=0.9', ...headers }, signal: AbortSignal.timeout(NEWS.timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    });
    lanes.set(host, run);
    return run;
  };
  const why = (err) => (err?.name === 'TimeoutError' || err?.name === 'AbortError' ? `等了 ${Math.round(NEWS.timeoutMs / 1000)} 秒沒回應` : String(err?.message ?? err).slice(0, 80));
  const finders = {
    ptt: async (q) => parsePttSearch(await get(`${PTT}/bbs/DigiCurrency/search?q=${encodeURIComponent(q)}`, { Cookie: 'over18=1' })),
    ptt_stock: async (q) => parsePttSearch(await get(`${PTT}/bbs/Stock/search?q=${encodeURIComponent(q)}`, { Cookie: 'over18=1' })).map((r) => ({ ...r, source: 'ptt_stock' })),
    
    tradingview: async (q) => {
      const tries = tvCandidates(q, await Promise.resolve(markets()).catch(() => new Map()));
      if (!tries.length) throw new Error('TradingView 觀點要給幣的代號（像 SOL、BTC）、股票代號（像 NVDA）或黃金 XAU、原油，這個字認不出來');
      for (const sym of tries) {
        try { return parseTvIdeas(await get(`https://www.tradingview.com/symbols/${sym}/ideas/`)); } catch (err) { if (err?.message !== 'HTTP 404') throw err; }
      }
      throw new Error(`TradingView 沒有這個的觀點頁（試過 ${tries.join('、')}）`);
    },
    cnyes: async (q) => parseCnyesSearch(JSON.parse(await get(`https://api.cnyes.com/media/api/v1/search?q=${encodeURIComponent(q)}&limit=${NEWS.per}`))),
    youtube: async (q) => parseYtSearch(await get(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-TW&gl=TW`)),
    bili: async (q) => (await biliClient().search(q, NEWS.per)).map((v) => ({ source: 'bili', title: one(v.title), author: one(v.owner), at: v.at || 0, url: biliUrl(v.bvid), text: one(v.desc), length: v.duration })),
  };
  
  async function search(q, sources = []) {
    const want = sources.length ? Object.keys(SOURCES).filter((s) => sources.includes(s)) : Object.keys(SOURCES);
    return Promise.all(want.map(async (source) => {
      const key = `${source}|${q}`, hit = cache.get(key);
      if (hit && now() - hit.at < NEWS.cacheMs) return { source, rows: hit.rows };
      try {
        const rows = (await finders[source](q)).slice(0, NEWS.per);
        cache.set(key, { at: now(), rows });
        return { source, rows };
      } catch (err) { return { source, why: why(err) }; }
    }));
  }
  
  async function read(url) {
    let u;
    try { u = new URL(String(url ?? '').trim()); } catch { return { ok: false, why: 'url 要是 search 給的網址（https://…）。' }; }
    try {
      
      if (/^(b23\.tv|bili2233\.cn)$/i.test(u.host)) {
        const bv = await bvOf(u.href, { fetchImpl: fetchFn });
        if (!bv) return { ok: false, why: 'B 站短網址轉不出影片（可能失效了）。' };
        u = new URL(biliUrl(bv));
      }
      const board = u.host === 'www.ptt.cc' ? /^\/bbs\/(DigiCurrency|Stock)\/M\.\d+\.A\.[0-9A-F]+\.html$/i.exec(u.pathname)?.[1] : '';
      if (board) {
        const item = parsePttArticle(await get(u.href, { Cookie: 'over18=1' }), u.href);
        return item ? { ok: true, item: { ...item, source: PTT_BOARD[board] ?? 'ptt' } } : { ok: false, why: 'PTT 這篇讀不到內文（可能被刪了，或 PTT 改版）。' };
      }
      if (/(^|\.)tradingview\.com$/.test(u.host) && u.pathname.startsWith('/chart/')) {
        const item = parseTvIdea(await get(u.href), u.href);
        return item ? { ok: true, item } : { ok: false, why: 'TradingView 這則讀不到全文（可能被刪了，或 TradingView 改版）。' };
      }
      if (u.host === 'news.cnyes.com' && /^\/news\/id\/\d+/.test(u.pathname)) {
        const item = parseCnyesPage(await get(u.href), u.href);
        return item ? { ok: true, item } : { ok: false, why: '鉅亨網這篇讀不到內文（可能是付費文章，或鉅亨網改版）。' };
      }
      const yt = u.host.endsWith('youtube.com') ? u.searchParams.get('v') : u.host === 'youtu.be' ? u.pathname.slice(1) : '';
      if (yt && /^[\w-]{11}$/.test(yt)) {
        const item = parseYtWatch(await get(`${ytUrl(yt)}&hl=zh-TW&gl=TW`), ytUrl(yt));
        return item ? { ok: true, item: { ...item, subs: false } } : { ok: false, why: 'YouTube 這部讀不到（可能是私人影片、被刪了，或 YouTube 改版）。' };
      }
      const bv = u.host.endsWith('bilibili.com') ? /\/video\/(BV[0-9A-Za-z]{10})/.exec(u.pathname)?.[1] : '';
      if (bv) {
        const c = biliClient(), v = await c.view(bv);
        const lines = await c.subtitle(bv, v.cid).catch(() => []);
        const replies = lines.length ? [] : await c.replies(v.aid, NEWS.replies).catch(() => []);
        return { ok: true, item: { source: 'bili', title: one(v.title), author: one(v.owner), at: v.at || 0, url: biliUrl(bv), text: lines.length ? lines.map((l) => l.text).join(' ') : String(v.desc ?? '').trim(), subs: lines.length > 0, replies, length: v.duration } };
      }
      return { ok: false, why: `這個網址不是這幾個來源的（${Object.values(SOURCES).join('、')}）：用 search 給的網址。` };
    } catch (err) { return { ok: false, why: why(err) }; }
  }
  return { search, read };
}
