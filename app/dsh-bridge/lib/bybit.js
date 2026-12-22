



import fs from 'node:fs'
import path from 'node:path'
import { ICT, TA, atr, boll, breaks, ema, fvgs, macd, rsi, sma, sweeps, swings, volRatio } from '../../src/providers/ta.js'
import { ACCOUNTS, CONTROLS_FILE, JOURNAL_FILE, KLINE_IV, LOG_FILE, STRATEGY_FILE, addJournal, askedText, blockedBy, bybitConfig, cancelFor, cleanSymbol, closeFor, closeLook, closedFile, exposureOf, isHers, klineOf, makeClient, marketOpen, orderOf, orderParts, parseOrder, placeFor, readAccount, readControls, readHindsight, readJournal, readKey, readLogRows, readStrategy, setStrategy, tickerOf, tpslFor, tradeMore, tradeRecords, tradeStats, tradfiCatalog, usd, usdtText } from '../../src/providers/bybit.js'
import { tradeLessonsText } from './bybit-lessons.js'
import { CONDS, WATCH, WATCH_IVS, addWatch, dropWatch, watchesText } from './bybit-watch.js'
import { calendarText } from '../../src/providers/calendar.js'
import { isOn } from './settings.js'

const SHOW = 10 
const SIDE = { Buy: '買', Sell: '賣' }

const plain = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })

const signed = (n) => `${n > 0 ? '+' : ''}${usd(n)}`

const when = (ms) => { const d = new Date(ms), p = (x) => String(x).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }



export function taText(ks) {
  const c = ks.map((k) => k.close), L = ks.length - 1
  const num6 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : plain(Number(x.toPrecision(6))))
  const two = (arr, f = num6) => { const a = f(arr[L]), b = f(arr[L - 1]); return a === null ? '根數不夠' : `${a}（${b ?? '—'}）` }
  const fixed = (d) => (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : x.toFixed(d))
  const m = macd(c), b = boll(c), vr = volRatio(ks.map((k) => k.vol))
  return [
    `技術指標（照最新那根算，括號是前一根；最新那根還沒收的話照最新價算）：`,
    TA.ma.map((n) => `MA${n} ${two(sma(c, n))}`).join('、'),
    TA.ema.map((n) => `EMA${n} ${two(ema(c, n))}`).join('、'),
    `RSI${TA.rsi} ${two(rsi(c), fixed(1))}`,
    `MACD（${TA.macd.join(', ')}）：DIF ${two(m.dif)}、DEA ${two(m.dea)}、柱 ${two(m.hist)}`,
    `布林通道（${TA.boll.join(', ')}）：上軌 ${two(b.up)}、中軌 ${two(b.mid)}、下軌 ${two(b.low)}`,
    vr[L] === null ? '成交量：根數不夠' : `成交量：這一根是前 ${TA.vol} 根平均的 ${vr[L].toFixed(2)} 倍（前一根 ${vr[L - 1] === null ? '—' : `${vr[L - 1].toFixed(2)} 倍`}）`,
  ].join('\n')
}




export function ictText(ks) {
  const last = ks.at(-1), n = ICT.show, sw = swings(ks)
  const pt = (x) => `${plain(x.p)}（${when(x.at)}）`
  const hs = sw.filter((x) => x.type === 'H').slice(-2), ls = sw.filter((x) => x.type === 'L').slice(-2)
  const bs = breaks(ks).slice(-n), gs = fvgs(ks.slice(-ICT.fvgBars)).slice(-n), sp = sweeps(ks.slice(-ICT.sweepBars)).slice(-2)
  const r = ks.slice(-ICT.range), hi = Math.max(...r.map((k) => k.high)), lo = Math.min(...r.map((k) => k.low)), a = atr(ks).at(-1)
  return [
    '結構和缺口（程式照最後一行的定義算，只有數字）：',
    `擺動高點 ${hs.map(pt).join('、') || '沒有'}；擺動低點 ${ls.map(pt).join('、') || '沒有'}`,
    `收盤突破擺動點（最近 ${n} 次，舊到新）：${bs.map((b) => `${when(b.at)} ${b.up ? '向上' : '向下'}${b.choch ? '轉向（CHoCH）' : '突破（BOS）'}，過了 ${plain(b.p)}`).join('；') || '沒有'}`,
    `還沒完全回補的 FVG（最近 ${ICT.fvgBars} 根裡最新的 ${n} 個）：${gs.map((g) => `${g.up ? '向上' : '向下'} ${plain(g.lo)}～${plain(g.hi)}（${when(g.at)} 那根，之後有 ${g.touched} 根的影線進過缺口）`).join('；') || '沒有'}`,
    `掃過擺動點又收回（最近 ${ICT.sweepBars} 根裡最新的 2 次）：${sp.map((x) => `${when(x.at)} 掃${x.high ? '高' : '低'}點 ${plain(x.p)}（${x.high ? '最高' : '最低'} ${plain(x.wick)}、收 ${plain(x.close)}）`).join('；') || '沒有'}`,
    `現價 ${plain(last.close)} 在最近 ${ICT.range} 根的區間（${plain(lo)}～${plain(hi)}）${hi > lo ? `的 ${Math.round(((last.close - lo) / (hi - lo)) * 100)}% 處（0% 是區間最低、100% 是最高）` : ''}；ATR${ICT.atr} ${a === null ? '根數不夠' : plain(Number(a.toPrecision(6)))}`,
    `定義：擺動高（低）點＝左右各 ${ICT.swing} 根都比它低（高）；突破＝收好的 K 收盤價過了最近一個擺動點（它右邊 ${ICT.swing} 根都收好了才算），跟上一次方向相反叫轉向（CHoCH），同方向和這次拿的 K 線裡第一次叫突破（BOS），同一個擺動點只算一次；FVG＝連續三根 K，第 1 根的高點低於第 3 根的低點（向上；向下反過來），之後有 K 碰到缺口另一邊才算完全回補；掃＝價格第一次越過最近一個擺動點的那根 K，影線過了、收盤又收回來（收在外面算突破）；最新那根如果還沒收，只算進現價、回補和 ATR。`,
  ].join('\n')
}


export const CLOSE = { lookMs: 10 * 60_000 }

export const ORDER = { lookMs: 10 * 60_000, holdMs: 30 * 60_000 }


export const NUDGE = { everyMs: 2 * 3600_000, roePts: 5, nearPct: 1, gapMs: 30 * 60_000, file: path.join(path.dirname(LOG_FILE), 'bybit-told.json') }

const SELF_CLOSED = ['你用 close 平的', '你下的只減倉單']


export const roeOf = (p) => { const m = p.leverage > 0 ? (p.size * p.entry) / p.leverage : 0; return m ? (p.upl / m) * 100 : null }

export const heldFor = (from, now) => {
  if (!from || now < from) return ''
  const m = Math.floor((now - from) / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d ? `${d} 天 ${h % 24} 小時` : h ? `${h} 小時 ${m % 60} 分` : `${m} 分鐘`
}


export function positionText(p, { held = '' } = {}) {
  const r = roeOf(p), value = p.value || p.size * p.entry
  return `${p.symbol} ${p.side === 'Buy' ? '多' : '空'}單約 ${usd(value)} USDT（${plain(p.leverage)} 倍）：開 ${plain(p.entry)}、現在 ${plain(p.mark)}，未實現 ${signed(p.upl)} USDT${r === null ? '' : `（保證金的 ${r > 0 ? '+' : ''}${r.toFixed(1)}%）`}${held ? `，拿了 ${held}` : ''}；止盈 ${p.tp ? plain(p.tp) : '沒設'}、止損 ${p.sl ? plain(p.sl) : '沒設'}`
}


export function openedAt(id, p, rows = readLogRows(LOG_FILE)) {
  const side = p.side === 'Buy' ? 'buy' : 'sell'
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const r = rows[i]
    if (r.who !== '她' || r.act !== '下單' || !r.ok || r.account !== id) continue
    const o = orderOf(r)
    if (o.symbol === p.symbol && o.kind === 'perp' && o.side === side && !o.reduceOnly) return r.at
  }
  return null
}






export function pnlNudge(results, { logFile = LOG_FILE, file = NUDGE.file, dir = path.dirname(file), now = Date.now() } = {}) {
  let told = {}, seen = {}
  const seenFile = path.join(path.dirname(file), 'bybit-told-closed.json')
  try { told = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {} } catch { /* 公開版省略內部註記 */ }
  try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')) ?? {} } catch { /* 公開版省略內部註記 */ }
  const rows = readLogRows(logFile), next = {}, lines = [], closed = []
  for (const { id, error, acct } of results ?? []) {
    if (error || !acct) { for (const [k, v] of Object.entries(told)) if (k.startsWith(`${id}:`)) next[k] = v; continue }
    for (const p of acct.positions ?? []) {
      const from = openedAt(id, p, rows)
      if (!from) continue
      const key = `${id}:${p.symbol}:${p.side}`, r = roeOf(p) ?? 0, last = told[key]
      if (!last) { next[key] = { at: now, roe: r }; continue }
      const near = [p.tp, p.sl].some((x) => x > 0 && (Math.abs(p.mark - x) / x) * 100 <= NUDGE.nearPct)
      const due = now - last.at >= NUDGE.everyMs || Math.abs(r - last.roe) >= NUDGE.roePts || near
      if (due && now - last.at >= NUDGE.gapMs) { next[key] = { at: now, roe: r }; lines.push(`你在${ACCOUNTS[id].name}的 ${positionText(p, { held: heldFor(from, now) })}`) } else next[key] = last
    }
    if (!seen[id]) { seen[id] = now; continue }
    const open = new Set((acct.positions ?? []).map((p) => `${p.symbol}:${p.side}`))
    for (const r of tradeRecords({ ids: [id], logFile, dir, extra: { [id]: acct.pnl ?? [] }, since: seen[id] + 1 })) {
      seen[id] = Math.max(seen[id], r.closeAt)
      if (r.openAt && !SELF_CLOSED.includes(r.how) && !open.has(`${r.symbol}:${r.side === '多' ? 'Buy' : 'Sell'}`)) closed.push(recordLine(r, { margin: true }))
    }
  }
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(next)); fs.writeFileSync(seenFile, JSON.stringify(seen)) } catch { /* 公開版省略內部註記 */ }
  return [closed.length ? `（程式告訴你的：你開的倉位平掉了——${closed.join('；')}。）` : '', lines.length ? `（程式告訴你的：${lines.join('；')}。平不平你決定。）` : ''].filter(Boolean).join('\n')
}



export function accountFacts(id, acct, controls, key, blocked = '', tagOf = () => '') {
  const what = id === 'demo' ? '模擬交易：假的錢、真的行情' : key?.master ? '星夢主帳戶的真錢' : '星夢的真錢，他開給你的子帳戶'
  const coins = [...acct.coins].sort((x, y) => y.usd - x.usd).slice(0, SHOW)
  return [
    `${ACCOUNTS[id].name}（${what}）：總資產 ${usd(acct.equity)} USD，可用 ${usd(acct.available)}，合約未實現盈虧 ${signed(acct.upl)}。`,
    `現貨：${coins.length ? coins.map((c) => `${c.coin} ${plain(c.qty)}${c.coin === 'USDT' ? '' : `（約 ${usd(c.usd)} USD）`}`).join('、') : '沒有'}。`,
    
    `USDT 永續倉位：${acct.positions.length ? acct.positions.slice(0, SHOW).map((p) => `${p.symbol}${tagOf(p.symbol)} ${p.side === 'Buy' ? '多' : '空'}單約 ${usd(p.value || p.size * p.entry)} USDT（開倉 ${plain(p.entry)}、標記 ${plain(p.mark)}、未實現 ${signed(p.upl)}、槓桿 ${plain(p.leverage)} 倍${p.liq ? `、強平 ${plain(p.liq)}` : ''}）${p.tp || p.sl ? `，止盈 ${p.tp ? plain(p.tp) : '沒設'}、止損 ${p.sl ? plain(p.sl) : '沒設'}` : '，止盈止損沒設'}`).join('；') : '沒有'}。`, 
    `掛單：${acct.orders.length ? acct.orders.slice(0, SHOW).map((o) => { const x = orderParts(o), money = /^[約\d]/.test(x.amount) ? `${x.amount} USDT` : x.amount; return `${o.symbol}${tagOf(o.symbol)}${o.kind === 'spot' ? ' 現貨' : ' 永續'}${x.kind} ${SIDE[o.side] ?? o.side}：${x.how}${x.after}，金額 ${money}（已成交 ${x.filled} USDT，訂單編號 ${o.id}${isHers(o.link) ? '，你下的' : ''}${o.stop && o.reduceOnly && /TakeProfit|StopLoss/.test(o.stop) ? '，這個倉位的止盈止損，用 tpsl 改或取消' : ''}）` }).join('；') : '沒有'}。`,
    `最近 7 天平倉：${acct.pnl.length ? acct.pnl.slice(0, 5).map((r) => `${r.symbol} 約 ${usd(r.qty * r.entry)} USDT（開 ${plain(r.entry)} → 平 ${plain(r.exit)}）盈虧 ${signed(r.pnl)}，${when(r.at)}`).join('；') : '沒有'}。`,
    `星夢給你的：${blocked ? `不能下單（${blocked}）` : '可以下單'}；每筆最多 ${usd(controls.perOrder)} USDT、總共最多 ${usd(controls.total)} USDT（現在押了 ${usd(exposureOf(acct))}）、槓桿最多 ${plain(controls.leverage)} 倍。`,
  ].join('\n')
}




const dur = (ms) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} 分鐘` : ms < 86_400_000 ? `${(ms / 3_600_000).toFixed(1)} 小時` : `${(ms / 86_400_000).toFixed(1)} 天`)

const cut = (s, n) => { const a = [...String(s ?? '').replace(/\s+/g, ' ').trim()]; return a.length > n ? `${a.slice(0, n).join('')}…` : a.join('') }


export function recordLine(r, { margin = false } = {}) {
  const m = margin && r.qty && r.openPx && r.lev ? (r.pnl / ((r.qty * r.openPx) / r.lev)) * 100 : null
  const notes = [m === null ? '' : `保證金的 ${m > 0 ? '+' : ''}${m.toFixed(1)}%`, r.fee === null || r.fee === undefined ? '' : `已扣手續費 ${usd(r.fee)}`].filter(Boolean)
  return `${when(r.closeAt)} ${ACCOUNTS[r.account]?.name ?? ''} ${r.symbol}${r.side ? ` ${r.side}` : ''}${r.lev ? ` ${plain(r.lev)} 倍` : ''}：${r.openPx ? `開 ${plain(r.openPx)}` : '開倉的單紀錄裡對不到'}${r.closePx ? ` → 平 ${plain(r.closePx)}` : ''}，${signed(r.pnl)} USDT${notes.length ? `（${notes.join('；')}）` : ''}${r.holdMs !== null ? `，拿了 ${dur(r.holdMs)}` : ''}，${r.how}${r.reason ? `；你那時寫的依據：「${cut(r.reason, 80)}」` : r.openAt ? '；那時沒寫依據' : ''}`
}

export const withR = (r) => `${recordLine(r)}${r.r === null || r.r === undefined ? '' : `；盈虧是開倉時止損距離的 ${r.r > 0 ? '+' : ''}${r.r} 倍（R）`}`


export function hindsightLine(h) {
  const pct = (x) => `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`, way = `最順 ${pct(h.best)}、最逆 ${pct(h.worst)}`, after = () => `約 ${dur(Math.max(0, h.hitAt - h.entryAt))}後`
  const head = `${when(h.at)} ${ACCOUNTS[h.account]?.name ?? ''} ${h.symbol} ${h.kind === 'spot' ? '買' : h.side === 'buy' ? '多' : '空'}${h.type === 'limit' ? ` 限價 ${plain(h.price)}` : ' 市價'}${h.tp ? `、止盈 ${plain(h.tp)}` : ''}${h.sl ? `、止損 ${plain(h.sl)}` : ''}（${h.ok ? '送出了' : `沒送出：${h.why}`}）`
  const filled = h.type === 'limit' && h.entryAt ? `價格約 ${dur(Math.max(0, h.entryAt - h.at))}後到你的限價，` : ''
  const body = h.hit === 'nofill' ? `24 小時內價格沒到你的限價（這段最低 ${plain(h.lo)}、最高 ${plain(h.hi)}）`
    : h.hit === 'nodata' ? 'Bybit 沒給這段的 K 線，算不出來'
      : h.hit === 'tp' || h.hit === 'sl' ? `${filled}${after()}先碰到${h.hit === 'tp' ? '止盈' : '止損'}；碰到之前${way}`
        : h.hit === 'same' ? `${filled}${after()}的同一根 5 分鐘 K 線裡碰到不只一個價（進場、止盈、止損），分不出先後；那之前${way}`
          : `${filled}${h.tp || h.sl ? '24 小時內止盈止損都沒碰到' : '這單沒帶止盈止損'}：24 小時後照你的方向是 ${pct(h.end)}，中間${way}`
  return `${head}：${body}`
}
const STRATEGY_SHOW = 600 


export function experienceText({ logFile = LOG_FILE, dir, journalFile = JOURNAL_FILE, strategyFile = STRATEGY_FILE, extra = {}, now = Date.now() } = {}) {
  const st = readStrategy(strategyFile), rs = tradeRecords({ logFile, ...(dir ? { dir } : {}), extra }), last = readJournal(journalFile).at(-1), s = tradeStats(rs, { now })
  return [
    '（你的交易紀錄）',
    st ? `你的策略（${when(st.at)} 寫的，第 ${st.old.length + 1} 版）：${cut(st.text, STRATEGY_SHOW)}${[...st.text].length > STRATEGY_SHOW ? '（後面還有，read what=strategy 看全文）' : ''}` : '你還沒寫過策略（strategy 寫得進去）。',
    rs.length ? `最近平倉的：${rs.slice(-5).map(withR).join('；')}。` : '還沒有平倉過的交易。',
    s.n ? `最近 30 天：${s.n} 筆，賺 ${s.win} 筆、賠 ${s.lose} 筆，合計 ${signed(s.sum)} USDT${s.win ? `，賺的平均 ${signed(s.avgWin)}` : ''}${s.lose ? `，賠的平均 ${signed(s.avgLose)}` : ''}${s.avgHoldMs ? `，平均拿 ${dur(s.avgHoldMs)}` : ''}${s.levs.length ? `，用過的槓桿 ${s.levs.map((x) => `${plain(x)} 倍`).join('、')}` : ''}。` : '',
    s.n ? moreLine(tradeMore(rs, { now })) : '',
    hindsightSum(readHindsight(dir)),
    
    
    last ? `最近一篇交易日記是 ${when(last.at)} 寫的（read what=journal 看全文）。` : '你還沒寫過交易日記（journal 寫得進去）。',
  ].filter(Boolean).join('\n')
}

const moreLine = (m) => `最近 30 天的其他數字：${[
  m.pf === null ? '還沒賠過，算不出盈虧比' : `盈虧比 ${m.pf}（賺的合計 ÷ 賠的合計）`,
  `平均每筆 ${signed(m.avgPnl)} USDT`,
  m.maxLoseRun ? `最多連賠 ${m.maxLoseRun} 筆` : '',
  m.maxDd ? `最大回撤 ${usd(m.maxDd)} USDT（照平倉順序把盈虧加起來，從最高點往下掉最多多少）` : '',
  m.holdWin ? `賺的平均拿 ${dur(m.holdWin)}` : '',
  m.holdLose ? `賠的平均拿 ${dur(m.holdLose)}` : '',
  m.feeN ? `手續費合計 ${usd(m.fee)}（${m.feeN} 筆有記，盈虧已經扣掉了）` : '',
].filter(Boolean).join('、')}。`

const HIND = [['tp', '先碰到止盈'], ['sl', '先碰到止損'], ['same', '同一根分不出先後'], ['none', '24 小時都沒碰到或沒帶止盈止損'], ['nofill', '限價沒到'], ['nodata', '算不出來']]
const hindsightSum = (hs) => (hs.length ? `你下過的單滿 24 小時後看（照你下單時寫的方向、限價、止盈止損，沒送出的也算；read what=hindsight 看每一張）：${hs.length} 張——${HIND.map(([h, w]) => [w, hs.filter((x) => x.hit === h).length]).filter(([, n]) => n).map(([w, n]) => `${w} ${n} 張`).join('、')}。` : '')


export function yesterdayLine({ since = 0, now = Date.now(), logFile = LOG_FILE, dir } = {}) {
  const d = new Date(now); d.setHours(0, 0, 0, 0)
  const t0 = d.getTime(), y0 = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime()
  if (since >= t0) return ''
  const rs = tradeRecords({ logFile, ...(dir ? { dir } : {}) }).filter((r) => r.closeAt >= y0 && r.closeAt < t0)
  if (!rs.length) return ''
  const s = tradeStats(rs, { now: t0, days: 2 })
  return `（昨天你在 Bybit 平倉 ${s.n} 筆：賺 ${s.win} 筆、賠 ${s.lose} 筆，合計 ${signed(s.sum)} USDT。${rs.map(withR).join('；')}。）`
}

const ivName = (iv) => ({ D: '1 天', W: '1 週', M: '1 月' })[iv] ?? (Number(iv) >= 60 ? `${Number(iv) / 60} 小時` : `${iv} 分鐘`)


function tickerLine(kind, t, tag = '') {
  const pct = Number(t.price24hPcnt) * 100
  return `${t.symbol}${tag} 最新 ${plain(t.lastPrice)}，24 小時 ${pct > 0 ? '+' : ''}${pct.toFixed(2)}%（最高 ${plain(t.highPrice24h)}、最低 ${plain(t.lowPrice24h)}）${kind === 'perp' ? `，標記價 ${plain(t.markPrice)}，資金費率 ${(Number(t.fundingRate) * 100).toFixed(4)}%` : ''}`
}


const REGION = { US: '美股', HK: '港股', CN: '陸股', KR: '韓股' }
const COMMODITY = { XAUUSDT: '黃金', XAGUSDT: '白銀', CLUSDT: 'WTI 原油', BZUSDT: '布蘭特原油' } 
const COMMODITY_WORDS = [[/黃金|金價/, 'XAUUSDT'], [/白銀|銀價/, 'XAGUSDT'], [/布蘭特/, 'BZUSDT'], [/原油|油價|石油/, 'CLUSDT']] 
const ASSET = { stock: 'stock', etf: 'ETF', commodity: 'commodity', forex: 'forex', xstocks: 'xstocks' } 
const FIND_MAX = 20


export function marketTag(e, now = Date.now()) {
  if (!e) return ''
  const kind = { stock: `${REGION[e.region] ?? ''}永續`, ETF: `${REGION[e.region] ?? ''} ETF 永續`.trim(), commodity: '商品永續', forex: '外匯永續', xstocks: '股票代幣' }[e.type] ?? ''
  const name = COMMODITY[e.symbol] ?? e.name, open = marketOpen(e.region, now)
  return [name, kind, e.ticker && e.ticker !== name ? e.ticker : '', e.type === 'xstocks' ? `1 顆約 ${plain(Number(e.mult.toPrecision(5)))} 股` : '', open === null ? '' : `${REGION[e.region]}現在${open ? '開盤' : '休市'}`].filter(Boolean).join('・')
}






export function bybitTool({ root, controlsFile = CONTROLS_FILE, logFile = LOG_FILE, journalFile = JOURNAL_FILE, strategyFile = STRATEGY_FILE, dir, where = () => '私訊那邊', fetchFn = globalThis.fetch, wait, now = Date.now, lessonsFile = '', learnOn = () => false, watchFile = path.join(path.dirname(logFile), 'bybit-watch.json'), calendarFile = path.join(path.dirname(logFile), 'econ-calendar.json'), watchOn = () => isOn('mech:watch'), calendarOn = () => isOn('mech:calendar') } = {}) {
  const learning = () => Boolean(lessonsFile) && learnOn()
  
  const lessons = (n) => (learning() ? tradeLessonsText({ file: lessonsFile, ...(n ? { n } : {}) }) : '')
  
  const exp = (extra = {}) => [experienceText({ logFile, dir, journalFile, strategyFile, extra, now: now() }), lessons(), calendarOn() ? calendarText({ file: calendarFile, now: now() }) : ''].filter(Boolean).join('\n\n')
  const clients = new Map()
  
  const deps = (id) => {
    const cfg = bybitConfig(root)[id], sig = cfg ? `${cfg.base}|${cfg.key}` : ''
    if (cfg && clients.get(id)?.sig !== sig) clients.set(id, { sig, client: makeClient(cfg, { fetchFn, now }) })
    return { cfg, client: cfg ? clients.get(id).client : null, controls: readControls(controlsFile)[id], controlsFile, logFile, now, ...(wait ? { wait } : {}) }
  }
  const market = makeClient({ base: ACCOUNTS.real.base }, { fetchFn, now }) 
  const looked = new Map() 
  const catalog = () => tradfiCatalog({ fetchFn, now }) 
  
  const tagIn = (tags, symbol) => { const t = marketTag(tags.get(symbol), now()); return t ? `（${t}）` : '' }

  
  async function look(only) {
    const fresh = {}, tags = await catalog()
    const parts = await Promise.all((only ? [only] : Object.keys(ACCOUNTS)).map(async (id) => {
      const d = deps(id)
      if (!d.cfg) return `${ACCOUNTS[id].name}：還沒接上（星夢還沒在工作台的 Bybit 頁貼金鑰）。`
      try {
        const [acct, key] = await Promise.all([readAccount(d.client), readKey(d.client)])
        fresh[id] = acct.pnl
        return accountFacts(id, acct, d.controls, key, blockedBy(id, { ...d, key }), (s) => tagIn(tags, s))
      } catch (err) { return `${ACCOUNTS[id].name}：查不到——${err.message}` }
    }))
    return { ok: true, note: `Bybit（${when(now())} 查的）\n${parts.join('\n\n')}\n\n${watchesText({ file: watchFile, now: now(), on: watchOn() })}\n\n${exp(fresh)}` }
  }

  
  
  async function kline(args) {
    const kind = String(args.kind ?? '').toLowerCase() === 'spot' ? 'spot' : 'perp', symbol = cleanSymbol(args.symbol)
    const iv = String(args.interval ?? '60').trim().toUpperCase(), n = Math.max(1, Math.min(100, Math.floor(Number(args.n) || 30)))
    if (!symbol) return { ok: false, note: '還缺 symbol：要看哪個交易對，例如 BTCUSDT。' }
    if (!KLINE_IV.includes(iv)) return { ok: false, note: `interval 要是 ${KLINE_IV.join('、')} 其中一個（數字是分鐘，D 天、W 週、M 月）。` }
    const all = await klineOf(market, kind, symbol, iv, Math.max(n, TA.need)), ks = all.slice(-n)
    if (!ks.length) return { ok: false, note: `查不到 ${symbol} 的 K 線（Bybit 沒有這個${kind === 'spot' ? '現貨' : ' USDT 永續'}交易對？）。` }
    const hi = Math.max(...ks.map((k) => k.high)), lo = Math.min(...ks.map((k) => k.low)), pct = ((ks.at(-1).close - ks[0].open) / ks[0].open) * 100
    const rows = ks.map((k) => `${when(k.at)} 開 ${plain(k.open)} 高 ${plain(k.high)} 低 ${plain(k.low)} 收 ${plain(k.close)} 量 ${plain(k.vol)}`)
    return { ok: true, note: `Bybit ${kind === 'spot' ? '現貨' : 'USDT 永續'} ${symbol}${tagIn(await catalog(), symbol)} K 線（一根 ${ivName(iv)}，${ks.length} 根，舊到新；最後一根還沒收的話，收是最新價）：\n${rows.join('\n')}\n這段最高 ${plain(hi)}、最低 ${plain(lo)}，從第一根開到最後一根收 ${pct > 0 ? '+' : ''}${pct.toFixed(2)}%。\n\n${taText(all)}\n\n${ictText(all)}` }
  }

  
  
  function readBack(args) {
    const what = String(args.what ?? '').toLowerCase(), n = Math.max(1, Math.min(20, Math.floor(Number(args.n) || 5)))
    if (what === 'journal') { const js = readJournal(journalFile); return { ok: true, note: js.length ? `交易日記（共 ${js.length} 篇，新的在前）：\n${js.slice(-n).reverse().map((j) => `${when(j.at)}${j.where ? `（${j.where}）` : ''}：${j.text}`).join('\n\n')}` : '你還沒寫過交易日記。' } }
    if (what === 'strategy') {
      const st = readStrategy(strategyFile)
      if (!st) return { ok: true, note: '你還沒寫過策略。' }
      
      const rs = tradeRecords({ logFile, ...(dir ? { dir } : {}) })
      const used = (from, to) => { const s = tradeStats(rs.filter((r) => (r.openAt ?? r.closeAt) >= from && (r.openAt ?? r.closeAt) < to), { days: Infinity }); return s.n ? `（這版用的時候開的、已經平倉的：${s.n} 筆，賺 ${s.win} 筆、賠 ${s.lose} 筆，合計 ${signed(s.sum)} USDT）` : '（這版用的時候開的倉位，還沒有平倉的）' }
      return { ok: true, note: [`現在這版（${when(st.at)}，第 ${st.old.length + 1} 版）：${st.text}\n${used(st.at, Infinity)}`, ...st.old.slice(0, n).map((v, i) => `第 ${st.old.length - i} 版（${when(v.at)}）：${v.text}\n${used(v.at, i ? st.old[i - 1].at : st.at)}`)].join('\n\n') }
    }
    if (what === 'trades') { const rs = tradeRecords({ logFile, ...(dir ? { dir } : {}) }); return { ok: true, note: rs.length ? `交易紀錄（共 ${rs.length} 筆，新的在前）：\n${rs.slice(-n).reverse().map(withR).join('\n')}` : '還沒有平倉過的交易。' } }
    if (what === 'hindsight') { const hs = readHindsight(dir); return { ok: true, note: hs.length ? `事後驗證（你下過的單滿 24 小時後，照你下單時寫的方向、限價、止盈止損看之後 24 小時的 5 分鐘 K 線；不管後來撤沒撤、平沒平，沒送出的也算；手續費、滑價沒算；共 ${hs.length} 張，新的在前）：\n${hs.slice(-n).reverse().map(hindsightLine).join('\n')}` : '還沒有算好的事後驗證（下單滿 24 小時後，程式每 15 分鐘算一次）。' } }
    
    if (what === 'corrections' && learning()) return { ok: true, note: lessons(Infinity) || '程式還沒記到星夢糾正你交易的話。' }
    
    if (what === 'watches') return { ok: true, note: watchesText({ file: watchFile, now: now(), all: true, on: watchOn() }) }
    return { ok: false, note: `what 要是 journal（交易日記）、strategy（策略和舊版）或 trades（交易紀錄）；hindsight 是事後驗證${learning() ? '；corrections 是星夢糾正過你交易的話' : ''}。` }
  }

  
  async function price(args) {
    const given = String(args.kind ?? '').toLowerCase(), kind = given === 'perp' ? 'perp' : 'spot'
    const symbols = [...new Set(String(args.symbols ?? args.symbol ?? '').toUpperCase().split(/[,，、\s]+/).map((s) => s.replace(/[^A-Z0-9]/g, '')).filter(Boolean))].slice(0, 5)
    if (!symbols.length) return { ok: false, note: '還缺 symbols：要看哪幾個交易對，例如 BTCUSDT,ETHUSDT。' }
    const tags = await catalog()
    const rows = await Promise.all(symbols.map(async (s) => {
      try {
        const t = await tickerOf(market, kind, s).catch((err) => { if (given || err.code !== 10001) throw err; return null })
        if (t) return tickerLine(kind, t, tagIn(tags, s))
        const p = given ? null : await tickerOf(market, 'perp', s).catch(() => null)
        return p ? tickerLine('perp', p, tagIn(tags, s)) : `${s}：Bybit 沒有這個${given ? (kind === 'spot' ? '現貨' : ' USDT 永續') : '現貨，也沒有 USDT 永續'}交易對`
      } catch (err) { return `${s}：查不到——${err.message}` }
    }))
    return { ok: true, note: `Bybit ${given ? `${kind === 'spot' ? '現貨' : 'USDT 永續'}行情（${when(now())}）` : `行情（${when(now())}，現貨沒有的看 USDT 永續）`}：\n${rows.join('\n')}` }
  }

  
  
  async function find(args) {
    const k = String(args.keyword ?? '').trim(), a = String(args.asset ?? '').toLowerCase()
    if (a && !ASSET[a]) return { ok: false, note: 'asset 要是 stock（股票）、etf、commodity（商品：黃金、白銀、原油）、forex（外匯）、xstocks（股票代幣）其中一個。' }
    const all = [...(await catalog()).values()]
    if (!all.length) return { ok: false, note: '現在拿不到 Bybit 的交易對清單，等一下再試。' }
    const word = COMMODITY_WORDS.find(([re]) => re.test(k))?.[1], K = k.toUpperCase().replace(/\s+/g, ' '), code = K.replace(/ /g, '')
    const named = new RegExp(`(^|[^A-Z0-9])${K.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
    const hit = all.filter((e) => (!a || e.type === ASSET[a]) && (!k || e.symbol === word || [e.symbol, e.ticker].some((x) => x && x.includes(code)) || named.test(e.name.toUpperCase())))
      .sort((x, y) => Number(y.ticker === code) - Number(x.ticker === code))
    if (!hit.length) return { ok: true, note: `Bybit 的股票、ETF、商品、外匯、股票代幣裡沒有符合「${k}」的${a ? `（${a}）` : ''}（加密貨幣直接用 price 看）。` }
    const lines = hit.slice(0, FIND_MAX).map((e) => `${e.symbol}（${marketTag(e, now())}）｜${e.kind === 'spot' ? '現貨' : `槓桿最多 ${plain(e.maxLev)} 倍`}`)
    return { ok: true, note: `Bybit 的股票、ETF、商品、外匯、股票代幣${k ? `（「${k}」）` : ''}${a ? `（${a}）` : ''}：共 ${hit.length} 個${hit.length > FIND_MAX ? `，列前 ${FIND_MAX} 個` : ''}；開盤、休市照那個市場的一般交易時段（週一到五、當地時間）算，國定假日沒算。\n${lines.join('\n')}` }
  }

  return {
    name: 'bybit',
    description: `你在 Bybit 的兩個帳戶：real 是星夢的真錢（他開給你的子帳戶），demo 是模擬交易（假的錢、真的行情）。能交易現貨（kind=spot）和 USDT 永續合約（kind=perp），交易對寫成 BTCUSDT 這樣。除了加密貨幣，Bybit 也有股票、ETF、商品（黃金、白銀、原油）、外匯的 USDT 永續，和股票代幣（現貨，像 AAPLXUSDT）；這些的行情、K 線、倉位、掛單、下成的單，交易對後面會寫它是什麼和那個市場現在開盤還是休市（照一般交易時段，國定假日沒算）。action：look 看帳戶（總資產、現貨、倉位和掛著的止盈止損、掛單、最近 7 天平倉盈虧、星夢給你的開關和上限，後面附你的交易紀錄、策略、最近的日記${lessonsFile ? '、星夢糾正過你交易的話' : ''}、過去 12 小時和接下來 24 小時的重要經濟數據和事件、你設著的盯盤）；price 看行情（沒給 kind 時現貨沒有的看 USDT 永續）；find 查股票、ETF、商品、外匯、股票代幣的交易對（keyword 給名字或代號，像 Apple、NVDA、黃金；asset 只看哪一類：stock、etf、commodity、forex、xstocks）；kline 看 K 線（interval 是一根多長：1、5、15、60、240 分鐘或 D、W、M，n 是幾根；後面附 MA、EMA、RSI、MACD、布林通道、量比，和擺動高低點、收盤突破（BOS、CHoCH）、還沒回補的 FVG、掃過擺動點又收回的 K、現價在區間的位置、ATR——後面那些照寫在最後一行的定義算，只有數字）；order 下單（take_profit 止盈價、stop_loss 止損價可以一起帶，掛在 Bybit 上到價它自己平，現貨要限價單才能帶；reason 寫這單的依據，平倉後會跟結果一起給你看）${lessonsFile ? '，開新倉的單（買現貨、永續不是只減倉的）分兩步：第一次先回這張單、你的策略和交易紀錄、星夢糾正過你交易的話，還沒送出，' + Math.round(ORDER.lookMs / 60_000) + ' 分鐘內再叫一次 order 帶 confirm: true 才送出，內容可以改（星夢在工作台把「交易版糾正清單」關掉時照舊一次送出）' : ''}；tpsl 設、改、取消一個永續倉位的止盈止損（給 0 是取消那一邊）；cancel 撤單；close 平一個永續倉位：先回那個倉位現在賺賠多少（還沒平），${Math.round(CLOSE.lookMs / 60_000)} 分鐘內再叫一次帶 confirm: true 才市價平掉；journal 寫交易日記（text；記的是交易的事；查帳戶、下成的單後面會寫最近一篇是幾點寫的，內容用 read 看）；strategy 改寫你自己的交易策略（text，舊版會留著）；read 翻舊的（what：journal 日記、strategy 策略和舊版、trades 交易紀錄、hindsight 事後驗證：你下過的單（沒送出的也算）滿 24 小時後，照你下單時寫的方向、限價、止盈止損看之後怎麼走${lessonsFile ? '、corrections 星夢糾正過你交易的話（全部）' : ''}、watches 你設的盯盤）；watch 設盯盤（symbol、kind，cond 是盯什麼：touch 碰到 price、enter 進到 low～high、close_above／close_below 是 interval 那一根收盤在 price 上面／下面、choch_up／choch_down／bos_up／bos_down 是 interval 出現向上／向下的轉向或突破，照 kline 後面寫的定義算；reason 寫為什麼盯，hours 幾小時後到期，預設 24、最多 72；同時最多 ${WATCH.max} 條）：程式每分鐘看一次 Bybit 公開行情，碰到時從私訊那邊叫醒你一次，你在休息就等你醒，到期沒碰到就失效；unwatch 取消一條（watch_id）。日記和策略星夢在工作台看得到。每個帳戶你能不能下單、每筆最多、總共最多、槓桿最多是星夢在工作台定的，他隨時會改；超過的單程式會擋下來，告訴你原因和數字。賣現貨、平倉、只減倉（reduce_only）的單和止盈止損不算進上限。回來的數字都是 Bybit 給的。你拿著自己開的倉位時，程式會不時告訴你現在的盈虧。要看消息面用 news（每一筆附來源）。`,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['look', 'price', 'find', 'kline', 'order', 'tpsl', 'cancel', 'close', 'journal', 'strategy', 'read', 'watch', 'unwatch'], description: 'look 看帳戶、price 看行情、find 查股票黃金這些的交易對、kline 看 K 線、order 下單、tpsl 設止盈止損、cancel 撤單、close 平倉、journal 寫交易日記、strategy 改寫策略、read 翻舊的、watch 設盯盤、unwatch 取消盯盤' },
        cond: { type: 'string', enum: Object.keys(CONDS), description: `watch：盯什麼——${Object.entries(CONDS).map(([k, v]) => `${k} ${v}`).join('、')}` },
        low: { type: 'number', description: 'watch 的 enter：區間下緣' },
        high: { type: 'number', description: 'watch 的 enter：區間上緣' },
        hours: { type: 'number', description: 'watch：幾小時後到期（預設 24、最多 72）' },
        watch_id: { type: 'string', description: 'unwatch：盯盤的編號（#後面那個數字，看帳戶、read what=watches 看得到）' },
        keyword: { type: 'string', description: 'find：名字、代號或交易對，例如 Apple、NVDA、1211HK、黃金' },
        asset: { type: 'string', enum: ['stock', 'etf', 'commodity', 'forex', 'xstocks'], description: 'find：只看哪一類——stock 股票、etf、commodity 商品（黃金、白銀、原油）、forex 外匯、xstocks 股票代幣' },
        account: { type: 'string', enum: ['real', 'demo'], description: 'real 真帳戶、demo 模擬帳戶；order、tpsl、cancel、close 一定要給，look 不給就兩個都看' },
        kind: { type: 'string', enum: ['spot', 'perp'], description: 'spot 現貨、perp USDT 永續合約' },
        symbol: { type: 'string', description: '交易對，例如 BTCUSDT' },
        symbols: { type: 'string', description: 'price 用：幾個交易對用逗號分開，例如 BTCUSDT,ETHUSDT（最多 5 個）' },
        side: { type: 'string', enum: ['buy', 'sell'], description: 'buy 買（永續是做多）、sell 賣（永續是做空）' },
        type: { type: 'string', enum: ['market', 'limit'], description: 'market 市價（預設）、limit 限價' },
        usdt: { type: 'number', description: '這單多少 USDT（現貨市價買就是花多少；其他照價格換成幾顆）' },
        qty: { type: 'number', description: '幾顆幣（給了就不看 usdt）' },
        price: { type: 'number', description: 'limit 的價格；watch 的 touch、close_above、close_below 盯的那個價' },
        leverage: { type: 'number', description: 'perp 開倉用的槓桿（不給就用那個交易對現在的；超過星夢定的上限會設成上限）' },
        reduce_only: { type: 'boolean', description: 'perp：只減倉（只拿來平掉一部分，不會開新倉）' },
        confirm: { type: 'boolean', description: `close：看過盈虧、決定要平，再叫一次時帶 true${lessonsFile ? '；order：看過第一步回來的那些、決定要下，再叫一次時帶 true' : ''}` },
        order_id: { type: 'string', description: 'cancel 用：訂單編號（look 看得到）' },
        take_profit: { type: 'number', description: 'order、tpsl：止盈價（到這個價 Bybit 市價平掉整個倉位）；tpsl 給 0 是取消止盈' },
        stop_loss: { type: 'number', description: 'order、tpsl：止損價（到這個價 Bybit 市價平掉整個倉位）；tpsl 給 0 是取消止損' },
        reason: { type: 'string', description: 'order：這單的依據（可寫可不寫，最多 500 字）；平倉後會跟結果一起給你看。watch：為什麼盯（最多 200 字），碰到時會一起給你看' },
        interval: { type: 'string', description: `kline：一根多長，1、3、5、15、30、60、120、240、360、720（分鐘）、D、W、M；預設 60。watch 的 close、choch、bos 看哪個週期：${WATCH_IVS.join('、')}` },
        n: { type: 'number', description: 'kline：幾根（預設 30、最多 100）；read：幾筆（預設 5、最多 20）' },
        text: { type: 'string', description: 'journal：日記內容（最多 2000 字）；strategy：你現在的策略全文（最多 4000 字）' },
        what: { type: 'string', enum: ['journal', 'strategy', 'trades', 'hindsight', ...(lessonsFile ? ['corrections'] : []), 'watches'], description: `read：翻哪個——journal 交易日記、strategy 策略和舊版（每一版後面寫那版用的時候的成績）、trades 交易紀錄、hindsight 事後驗證（你下過的單之後 24 小時怎麼走）${lessonsFile ? '、corrections 星夢糾正過你交易的話' : ''}、watches 你設的盯盤（還在盯的和最近結束的）` },
      },
      required: ['action'],
    },
    output: { render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做成：${out.note}]` }] },
    async execute(args = {}, exec) {
      const action = String(args.action ?? '').toLowerCase(), id = args.account ? String(args.account).toLowerCase() : ''
      if (id && !ACCOUNTS[id]) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' }
      try {
        if (action === 'look') return await look(id)
        if (action === 'price') return await price(args)
        if (action === 'find') return await find(args)
        if (action === 'kline') return await kline(args)
        if (action === 'journal') return addJournal(args.text, String(where(exec) ?? ''), { file: journalFile, now })
        if (action === 'strategy') return setStrategy(args.text, { file: strategyFile, now })
        if (action === 'read') return readBack(args)
        if (action === 'watch') return addWatch(args, { file: watchFile, now: now(), on: watchOn() })
        if (action === 'unwatch') return dropWatch(args.watch_id, { file: watchFile, now: now() })
        if (!['order', 'tpsl', 'cancel', 'close'].includes(action)) return { ok: false, note: 'action 要是 look、price、order、cancel、close、kline、tpsl、journal、strategy、read、find、watch、unwatch 其中一個。' }
        if (!id) return { ok: false, note: `${action} 要給 account：real（真帳戶）或 demo（模擬帳戶）。` }
        
        if (action === 'close') {
          const key = `${id}:${cleanSymbol(args.symbol)}`, seen = looked.get(key)
          if (!(args.confirm === true || args.confirm === 'true') || !(seen && now() - seen <= CLOSE.lookMs)) {
            const v = await closeLook(id, args, deps(id))
            if (!v.ok) return v
            looked.set(key, now())
            const rows = readLogRows(logFile)
            return { ok: true, note: `${ACCOUNTS[id].name} ${v.symbol} 現在（還沒平）：${v.rows.map((p) => positionText(p, { held: heldFor(openedAt(id, p, rows), now()) })).join('；')}。\n要平就再叫一次 close、帶 confirm: true（${Math.round(CLOSE.lookMs / 60_000)} 分鐘內有效，過了要重看一次）；平不平你決定。` }
          }
          looked.delete(key)
        }
        
        
        
        let shown = false 
        if (action === 'order' && learning()) {
          const { req } = parseOrder(args)
          if (req && !(req.reduceOnly || (req.kind === 'spot' && req.side === 'sell')) && !blockedBy(id, deps(id))) {
            const key = `order:${id}:${req.symbol}`, seen = looked.get(key)
            if (!(args.confirm === true || args.confirm === 'true') || !(seen && now() - seen <= ORDER.lookMs)) {
              looked.set(key, now())
              return { ok: true, note: `這張單還沒送出——${ACCOUNTS[id].name} ${usdtText(askedText(req))}${req.leverage ? `，槓桿 ${plain(req.leverage)} 倍` : ''}；${req.reason ? `你寫的依據：「${req.reason}」` : '這張沒寫依據（reason）'}。\n\n${exp()}\n\n要下就再叫一次 order、帶 confirm: true（${Math.round(ORDER.lookMs / 60_000)} 分鐘內有效，過了要重看一次；內容要改就照改好的給）；下不下、改不改你決定。` }
            }
            looked.delete(key)
            shown = true
          }
        }
        const run = { order: placeFor, tpsl: tpslFor, cancel: cancelFor, close: closeFor }[action]
        const raw = await run(id, args, deps(id)), out = { ...raw, note: usdtText(raw.note) } 
        if (!(action === 'order' && out.ok)) return out
        
        const sym = cleanSymbol(args.symbol), tag = marketTag((await catalog()).get(sym), now())
        return { ...out, note: `${out.note}${tag ? `\n（${sym}：${tag}）` : ''}${shown ? '' : `\n\n${exp()}`}` }
      } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 200) } }
    },
  }
}







let lastSeen = null





export function tradesToday({ logFile = LOG_FILE, dir, now = Date.now(), seen = lastSeen } = {}) {
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0)
  const from = day0.getTime(), hhmm = (ms) => when(ms).slice(6), items = []
  const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return '' } }
  const today = read(logFile).split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r?.at >= from && r.at <= now && ACCOUNTS[r.account] ? [r] : [] } catch { return [] } })
  const later = (r) => {
    const id = String(r.orderId ?? ''), a = id && seen?.at >= r.at && seen.at <= now ? (seen.results ?? []).find((x) => x?.id === r.account)?.acct : null
    if (!a) return ''
    const open = (a.orders ?? []).find((o) => o.id === id), o = orderOf(r)
    if (open) return `；${hhmm(seen.at)} 程式查帳戶時還掛著，${open.filled > 0 ? '成交了一部分' : '還沒成交'}`
    const gone = today.some((x) => x.at > r.at && x.account === r.account && ((x.act === '撤單' && x.ok && String(x.what ?? '').includes(id)) || x.act === '收手'))
    const held = !gone && o.kind === 'perp' && (a.positions ?? []).some((p) => p.symbol === o.symbol && String(p.side ?? '').toLowerCase() === o.side)
    return `；${hhmm(seen.at)} 程式查帳戶時${held ? '這張已經成交，現在是倉位' : '已經不在掛單裡'}`
  }
  for (const r of today) {
    const acct = ACCOUNTS[r.account].name
    if (r.act === '收手') items.push([r.at, `${hhmm(r.at)} 星夢在工作台按了一鍵收手（${acct}）`])
    
    
    else if (r.who === '她' && r.ok) { const got = /(全部成交：[^。]+|還掛著[^。]*)/.exec(String(r.note ?? ''))?.[1], after = got?.startsWith('還掛著') ? later(r) : '', fill = after ? `下單時還掛著${after}` : got?.startsWith('還掛著') ? `下單時${got}` : got, px = orderOf(r).avg; items.push([r.at, `${hhmm(r.at)} 你在${acct}${r.act}：${usdtText(r.what, px)}${fill ? `（${usdtText(fill, px)}）` : ''}`]) } 
  }
  for (const id of Object.keys(ACCOUNTS)) {
    let c = null
    try { c = JSON.parse(read(dir ? closedFile(id, dir) : closedFile(id))) } catch { /* 公開版省略內部註記 */ }
    for (const x of c?.rows ?? []) if (x.at >= from && x.at <= now) items.push([x.at, `${hhmm(x.at)} ${ACCOUNTS[id].name}平倉 ${x.symbol ?? ''}，${x.pnl >= 0 ? '賺' : '虧'} ${usd(Math.abs(x.pnl))} USDT`])
  }
  items.sort((a, b) => a[0] - b[0])
  return items.length ? `你今天在 Bybit：${items.slice(-8).map((x) => x[1]).join('；')}。` : ''
}




export function holdingNow({ now = Date.now(), seen = lastSeen } = {}) {
  if (!seen || now - seen.at > ORDER.holdMs) return ''
  return (seen.results ?? []).flatMap((r) => {
    const a = r?.acct
    if (!a || !ACCOUNTS[r.id]) return []
    const held = (a.positions ?? []).slice(0, 3).map((p) => `${p.symbol} ${p.side === 'Buy' ? '多' : '空'}單約 ${usd(p.value || p.size * p.entry)} USDT（${plain(p.leverage)} 倍）開 ${plain(p.entry)}、止盈 ${p.tp ? plain(p.tp) : '沒設'}、止損 ${p.sl ? plain(p.sl) : '沒設'}`)
    const open = (a.orders ?? []).filter((o) => !o.stop).slice(0, 3).map((o) => { const x = orderParts(o); return `掛著 ${o.symbol} ${SIDE[o.side] ?? o.side} ${x.how}${x.after}` })
    return held.length || open.length ? [`${ACCOUNTS[r.id].name} ${[...held, ...open].join('；')}`] : []
  }).join('；')
}






export const SNAP = { freshMs: 60_000, waitMs: 300, dustUsd: 1 }



export function snapshotText(results, { trades = '', at = Date.now() } = {}) {
  const coinsOf = (a) => (a.coins ?? []).filter((c) => c.coin !== 'USDT' && c.usd >= SNAP.dustUsd).sort((x, y) => y.usd - x.usd)
  const rows = (results ?? []).filter((r) => ACCOUNTS[r?.id])
  if (!trades && !rows.some(({ acct: a }) => a && (a.positions?.length || a.orders?.length || coinsOf(a).length))) return ''
  const line = ({ id, error, acct: a }) => (!a ? `${ACCOUNTS[id].name}：這次沒查到${error ? `（${cut(error, 60)}）` : ''}` : `${ACCOUNTS[id].name}：${[
    `總資產 ${usd(a.equity)} USD`,
    a.positions?.length ? a.positions.slice(0, SHOW).map((p) => positionText(p)).join('；') : '沒有永續倉位',
    coinsOf(a).length ? `現貨 ${coinsOf(a).slice(0, SHOW).map((c) => `${c.coin} 約 ${usd(c.usd)} USD`).join('、')}` : '',
    a.orders?.length ? `掛單 ${a.orders.length} 張` : '沒有掛單',
  ].filter(Boolean).join('；')}`)
  return `（程式 ${when(at)} 查的 Bybit 帳戶：\n${[...rows.map(line), trades].filter(Boolean).join('\n')}\n）`
}



export function accountsReader({ root, fetchFn = globalThis.fetch, now = Date.now } = {}) {
  const clients = new Map()
  return async () => {
    const cfg = bybitConfig(root)
    return Promise.all(Object.keys(ACCOUNTS).filter((id) => cfg[id]).map(async (id) => {
      const sig = `${cfg[id].base}|${cfg[id].key}`
      if (clients.get(id)?.sig !== sig) clients.set(id, { sig, client: makeClient(cfg[id], { fetchFn, now }) })
      try { return { id, error: '', acct: await readAccount(clients.get(id).client) } } catch (err) { return { id, error: String(err?.message ?? err).slice(0, 160) } }
    }))
  }
}



export function snapshotKeeper({ read, trades = () => '', now = Date.now, freshMs = SNAP.freshMs, waitMs = SNAP.waitMs } = {}) {
  let seen = null, reading = null
  const keep = (results, at = now()) => { if ((results ?? []).some((r) => r?.acct)) lastSeen = seen = { at, results } } 
  const refresh = () => (reading ??= Promise.resolve().then(read).then((r) => keep(r)).catch(() => {}).finally(() => { reading = null }))
  async function text() {
    if (!seen || now() - seen.at > freshMs) await Promise.race([refresh(), new Promise((r) => { setTimeout(r, waitMs).unref?.() })])
    if (!seen) return ''
    let t = ''
    try { t = trades() } catch { /* 公開版省略內部註記 */ }
    return snapshotText(seen.results, { trades: t, at: seen.at })
  }
  return { keep, text }
}







export function groupBybitTool(ownerAsked, opts = {}) {
  const t = bybitTool(opts)
  return {
    ...t,
    ownerAsked, 
    ...(typeof opts.handy === 'function' ? { handy: opts.handy } : {}),
    description: `${t.description}群組這邊：只有星夢本人在這一批叫你的時候能用；別人叫你的那一輪用了，程式什麼都不做。`,
    async execute(args = {}, exec) {
      if (!ownerAsked(exec)) return { ok: false, note: '群組這邊只有星夢本人在這一批叫你的時候才能用 bybit；這一批不是他叫你的，程式什麼都沒做（沒看帳戶、沒下單）。' }
      return t.execute(args, exec)
    },
  }
}
