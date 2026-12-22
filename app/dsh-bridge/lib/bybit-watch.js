




import fs from 'node:fs'
import path from 'node:path'
import { ACCOUNTS, KLINE_IV, LOG_FILE, cleanSymbol, klineOf, makeClient } from '../../src/providers/bybit.js'
import { breaks } from '../../src/providers/ta.js'


export const WATCH = { max: 10, hours: 24, maxHours: 72, keep: 50, reason: 200, file: path.join(path.dirname(LOG_FILE), 'bybit-watch.json') }

export const WATCH_IVS = KLINE_IV.filter((x) => !['W', 'M'].includes(x))

export const CONDS = {
  touch: '碰到 price',
  enter: '進到 low～high',
  close_above: 'interval 那一根收盤在 price 上面',
  close_below: 'interval 那一根收盤在 price 下面',
  choch_up: 'interval 出現向上轉向（CHoCH）',
  choch_down: 'interval 出現向下轉向（CHoCH）',
  bos_up: 'interval 出現向上突破（BOS）',
  bos_down: 'interval 出現向下突破（BOS）',
}

const plain = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })
const when = (ms) => { const d = new Date(ms), p = (x) => String(x).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
const ivMs = (iv) => (iv === 'D' ? 86_400_000 : Number(iv) * 60_000)
const ivName = (iv) => (iv === 'D' ? '1 天' : Number(iv) >= 60 ? `${Number(iv) / 60} 小時` : `${iv} 分鐘`)


export const readWatches = (file = WATCH.file) => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j?.items) ? j.items : [] } catch { return [] } }
const writeWatches = (items, file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify({ items }, null, 1)}\n`) }

const live = (w, t) => !w.hitAt && !w.endedAt && w.until > t


export function condText(w) {
  const sym = `${w.symbol}（${w.kind === 'spot' ? '現貨' : 'USDT 永續'}）`
  if (w.cond === 'touch') return `${sym}碰到 ${plain(w.price)}`
  if (w.cond === 'enter') return `${sym}進到 ${plain(w.low)}～${plain(w.high)}`
  if (w.cond.startsWith('close')) return `${sym}${ivName(w.iv)}那一根收盤在 ${plain(w.price)} ${w.cond === 'close_above' ? '上面' : '下面'}`
  return `${sym}${ivName(w.iv)}出現${w.cond.endsWith('up') ? '向上' : '向下'}${w.cond.startsWith('choch') ? '轉向（CHoCH）' : '突破（BOS）'}`
}
const line = (w) => `#${w.id} ${condText(w)}（${when(w.at)} 設的，${when(w.until)} 到期${w.reason ? `；你寫的：「${w.reason}」` : ''}）`


export function addWatch(args = {}, { file = WATCH.file, now = Date.now(), on = true } = {}) {
  const cond = String(args.cond ?? '').trim().toLowerCase(), symbol = cleanSymbol(args.symbol), kind = String(args.kind ?? '').toLowerCase() === 'spot' ? 'spot' : 'perp'
  if (!CONDS[cond]) return { ok: false, note: `cond 要是這幾種其中一個：${Object.entries(CONDS).map(([k, v]) => `${k}（${v}）`).join('、')}。` }
  if (!symbol) return { ok: false, note: '還缺 symbol：要盯哪個交易對，例如 BTCUSDT。' }
  const price = Number(args.price), low = Number(args.low), high = Number(args.high), iv = String(args.interval ?? '').trim().toUpperCase()
  if (['touch', 'close_above', 'close_below'].includes(cond) && !(price > 0)) return { ok: false, note: `${cond} 要給 price（盯的那個價）。` }
  if (cond === 'enter' && !(low > 0 && high > low)) return { ok: false, note: 'enter 要給 low 和 high（區間的下緣和上緣，low 比 high 小）。' }
  if (cond !== 'touch' && cond !== 'enter' && !WATCH_IVS.includes(iv)) return { ok: false, note: `${cond} 要給 interval（看哪個週期的 K）：${WATCH_IVS.join('、')}（數字是分鐘，D 是天）。` }
  const items = readWatches(file)
  if (items.filter((w) => live(w, now)).length >= WATCH.max) return { ok: false, note: `已經設了 ${WATCH.max} 條還在盯的，要先 unwatch 一條才能再設（read what=watches 看全部）。` }
  const hours = Math.min(WATCH.maxHours, Math.max(0.25, Number(args.hours) || WATCH.hours)), reason = String(args.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, WATCH.reason)
  const w = {
    id: Math.max(0, ...items.map((x) => Number(x.id) || 0)) + 1, at: now, symbol, kind, cond,
    ...(['touch', 'close_above', 'close_below'].includes(cond) ? { price } : {}), ...(cond === 'enter' ? { low, high } : {}), ...(cond === 'touch' || cond === 'enter' ? {} : { iv }),
    ...(reason ? { reason } : {}), until: now + Math.round(hours * 3_600_000),
  }
  const done = items.filter((x) => !live(x, now))
  writeWatches([...items.filter((x) => live(x, now) || done.indexOf(x) >= done.length - WATCH.keep), w], file)
  const from = cond === 'touch' || cond === 'enter' ? '從下一分鐘的 K 線起算' : '設好之後才收好的 K 才算（轉向、突破照 kline 後面寫的定義算）'
  return { ok: true, note: `設好了：${line(w)}。程式每分鐘看一次 Bybit 公開行情（${from}），碰到時從私訊那邊叫醒你一次，你在休息就等你醒；到期沒碰到就失效，不叫你。${on ? '' : '（星夢現在在工作台把盯盤關掉了：程式不看也不叫，開回來之前設的照樣算時間。）'}` }
}


export function dropWatch(id, { file = WATCH.file, now = Date.now() } = {}) {
  const items = readWatches(file), w = items.find((x) => String(x.id) === String(id ?? '').replace(/^#/, '').trim() && live(x, now))
  if (!w) return { ok: false, note: `沒有還在盯的 #${String(id ?? '').replace(/^#/, '')}（read what=watches 看全部）。` }
  w.endedAt = now; w.ended = '你取消的'
  writeWatches(items, file)
  return { ok: true, note: `取消了：${line(w)}。` }
}


export function watchesText({ file = WATCH.file, now = Date.now(), all = false, on = true, n = 10 } = {}) {
  const items = readWatches(file), act = items.filter((w) => live(w, now))
  const off = on ? '' : '（星夢現在在工作台把盯盤關掉了：程式不看也不叫你。）'
  const head = act.length ? `你設著的盯盤（${act.length} 條）${off}：\n${act.map(line).join('\n')}` : `你現在沒有設盯盤（bybit watch 設得到）。${off}`
  if (!all) return head
  const old = items.filter((w) => !live(w, now)).slice(-n).reverse()
  const end = (w) => (w.hitAt ? `${when(w.hitAt)} 碰到了：${w.hit}` : w.endedAt ? `${when(w.endedAt)} ${w.ended ?? '結束了'}` : `${when(w.until)} 到期沒碰到`)
  return old.length ? `${head}\n\n最近結束的（新的在前）：\n${old.map((w) => `${line(w)}——${end(w)}`).join('\n')}` : head
}


async function hitOf(market, w, now) {
  if (w.cond === 'touch' || w.cond === 'enter') {
    
    const from = Math.max(Math.ceil(w.at / 60_000) * 60_000, (Number(w.checkedAt) || 0) - 120_000)
    const n = Math.min(200, Math.max(2, Math.ceil((now - from) / 60_000) + 1))
    const k = (await klineOf(market, w.kind, w.symbol, '1', n)).filter((x) => x.at >= from)
      .find((x) => (w.cond === 'touch' ? x.low <= w.price && x.high >= w.price : x.low <= w.high && x.high >= w.low))
    return k ? `${condText(w)}：${when(k.at)} 那一分鐘最高 ${plain(k.high)}、最低 ${plain(k.low)}` : ''
  }
  const ms = ivMs(w.iv)
  if (w.cond.startsWith('close')) {
    
    const k = (await klineOf(market, w.kind, w.symbol, w.iv, 5)).find((x) => x.at + ms <= now && x.at + ms > w.at && (w.cond === 'close_above' ? x.close > w.price : x.close < w.price))
    return k ? `${condText(w)}：${when(k.at)} 那根收 ${plain(k.close)}` : ''
  }
  const ks = await klineOf(market, w.kind, w.symbol, w.iv, 200), up = w.cond.endsWith('up'), choch = w.cond.startsWith('choch')
  const b = breaks(ks).find((x) => x.up === up && x.choch === choch && x.at + ms > w.at)
  return b ? `${condText(w)}：${when(b.at)} 那根收 ${plain(ks[b.i].close)}，過了擺動${up ? '高' : '低'}點 ${plain(b.p)}` : ''
}



export async function checkWatches({ file = WATCH.file, fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  const act = readWatches(file).filter((w) => !w.hitAt && !w.endedAt)
  if (!act.length) return { told: '', errors: [] }
  const market = makeClient({ base: ACCOUNTS.real.base }, { fetchFn, now: () => now }), upd = new Map(), hits = [], errors = []
  for (const w of act) {
    if (w.until <= now) { upd.set(w.id, { endedAt: now, ended: '到期沒碰到' }); continue }
    try {
      const hit = await hitOf(market, w, now)
      upd.set(w.id, hit ? { hitAt: now, hit, checkedAt: now } : { checkedAt: now })
      if (hit) hits.push(`${hit}（你 ${when(w.at)} 設的盯盤 #${w.id}${w.reason ? `：「${w.reason}」` : ''}；這條用掉了，要再盯就再設一條）`)
    } catch (err) { errors.push(`#${w.id} ${w.symbol}：${String(err?.message ?? err).slice(0, 120)}`) }
  }
  const fresh = readWatches(file)
  for (const w of fresh) if (upd.has(w.id) && !w.hitAt && !w.endedAt) Object.assign(w, upd.get(w.id))
  writeWatches(fresh, file)
  return { told: hits.length ? `盯盤碰到了（程式每分鐘看一次 Bybit 公開行情）：\n${hits.map((h) => `- ${h}`).join('\n')}` : '', errors }
}
