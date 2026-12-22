





import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { APP_DIR, BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';
import { sleep } from '../util.js';
import { readJsonFile, writeJsonFile } from './bridges.js';


export const ACCOUNTS = {
  real: { name: '真帳戶', base: 'https://api.bybit.com', key: 'BYBIT_API_KEY', secret: 'BYBIT_API_SECRET' },
  demo: { name: '模擬帳戶', base: 'https://api-demo.bybit.com', key: 'BYBIT_DEMO_API_KEY', secret: 'BYBIT_DEMO_API_SECRET' },
};


export const BYBIT = { recvWindow: 5000, timeoutMs: 10_000, resyncMs: 30 * 60_000, checkMs: 1000, stopWaitMs: 1500, link: 'tw-' };

export const DEFAULTS = { real: { on: false, perOrder: 0, total: 0, leverage: 1 }, demo: { on: true, perOrder: 1000, total: 10000, leverage: 10 } };
export const CONTROLS_FILE = path.join(BRIDGE_DIR, 'bybit.json');
export const LOG_FILE = path.join(BRIDGE_DIR, 'bybit-log.jsonl');
export const CAT = { spot: 'spot', perp: 'linear' }; 
const STABLE = new Set(['USDT', 'USDC']); 
const SYMBOL = /^[A-Z0-9]{2,20}USDT$/; 
const SIDE = { buy: '買', sell: '賣' };

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export const usd = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plainNum = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 8 });




const STOP_NAME = { TakeProfit: '止盈單', PartialTakeProfit: '止盈單（部分）', StopLoss: '止損單', PartialStopLoss: '止損單（部分）', TrailingStop: '移動止損單', Stop: '條件單', tpslOrder: '止盈止損單', BidirectionalTpslOrder: '止盈止損單', OcoOrder: 'OCO 單', MmRateClose: '保證金率平倉單' };
const PRICE_BY = { LastPrice: '最新價', MarkPrice: '標記價', IndexPrice: '指數價' };
export function orderParts(o) {
  const cond = Boolean(o.stop) || o.trigger > 0, px = o.price || o.trigger;
  return {
    kind: STOP_NAME[o.stop] ?? (o.type === 'Limit' ? '限價單' : '市價單'),
    how: cond
      ? `${PRICE_BY[o.triggerBy] ?? '價格'}${o.dir === 1 ? '漲到' : o.dir === 2 ? '跌到' : '到'} ${plainNum(o.trigger)} 觸發，${o.type === 'Limit' && o.price ? `用限價 ${plainNum(o.price)}` : '用市價'}${o.reduceOnly ? '平倉' : '成交'}`
      : o.price ? plainNum(o.price) : '市價',
    after: o.tp || o.sl ? `（成交後掛${[o.tp ? `止盈 ${plainNum(o.tp)}` : '', o.sl ? `止損 ${plainNum(o.sl)}` : ''].filter(Boolean).join('、')}）` : '',
    amount: o.value > 0 ? usd(o.value) : o.qty > 0 && px > 0 ? `約 ${usd(o.qty * px)}` : cond && o.reduceOnly ? '整個倉位' : '—',
    filled: o.filledValue > 0 ? usd(o.filledValue) : o.filled > 0 && px > 0 ? `約 ${usd(o.filled * px)}` : '0',
  };
}

export function usdtText(text, px = 0) {
  const t = String(text ?? '');
  const p = px > 0 ? px : num(/均價 ([\d.]+)/.exec(t)?.[1]) || num(/價格 ([\d,.]+)/.exec(t)?.[1]?.replace(/,/g, ''));
  return p > 0 ? t.replace(/([\d,]+(?:\.\d+)?) 顆/g, (_m, n) => `約 ${usd(Number(n.replace(/,/g, '')) * p)} USDT`) : t;
}

export const cleanSymbol = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const isHers = (link) => String(link ?? '').startsWith(BYBIT.link);

const linkId = (now) => `${BYBIT.link}${now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;


const decimalsOf = (step) => { const s = String(step ?? ''); const e = /e-(\d+)$/i.exec(s); if (e) return Number(e[1]); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };

export function floorTo(x, step) {
  const s = num(step);
  return s > 0 ? (Math.floor(x / s + 1e-9) * s).toFixed(decimalsOf(step)) : String(x);
}

export function ceilTo(x, step) {
  const s = num(step);
  return s > 0 ? (Math.ceil(x / s - 1e-9) * s).toFixed(decimalsOf(step)) : String(x);
}


export function bybitConfig(root = APP_DIR) {
  let env = {};
  try { env = parseEnv(fs.readFileSync(path.join(root, '.env'), 'utf8').replace(/^﻿/, '')); } catch { /* 公開版省略內部註記 */ }
  return Object.fromEntries(Object.entries(ACCOUNTS).map(([id, a]) => {
    const key = String(env[a.key] ?? '').trim(), secret = String(env[a.secret] ?? '').trim();
    return [id, key && secret ? { id, base: a.base, key, secret } : null];
  }));
}


const WHY = new Map([
  [-403, 'Bybit 擋住了這台電腦的 IP（太頻繁要等 10 分鐘；美國、中國大陸的 IP 一律不行）'],
  [-429, 'Bybit 現在太忙或太頻繁，等一下再試'],
  [10002, '電腦時間跟 Bybit 差太多（對過一次時間還是不行）'],
  [10003, '金鑰不對（模擬交易的金鑰要在 Bybit 切到 Demo Trading 建、貼在「模擬帳戶」那格；真帳戶的貼在「真帳戶」那格）'],
  [10004, '簽名不對（金鑰和密鑰不是同一組？）'],
  [10005, '這把金鑰沒有這個權限（要勾「合約：訂單、倉位」和「現貨交易」）'],
  [10006, '太頻繁了，Bybit 要慢一點'],
  [10010, '這台電腦的 IP 不在金鑰綁的 IP 裡'],
  [10018, '這台電腦的 IP 太頻繁，被 Bybit 暫時擋住'],
  [10029, '這個交易對不能用'],
  [33004, '金鑰過期了'],
  [110001, '找不到這張單（可能已經成交或撤掉了）'],
  [110003, '價格超出允許的範圍'],
  [110017, '數量太小，會被截成 0'],
  [110043, '槓桿沒變'],
  [110074, '這個合約現在不能交易'],
  [110094, '這單的金額低於最小金額'],
  [110134, '這個交易對暫停交易'],
  [170121, '沒有這個交易對'],
  [170134, '價格的小數位太多'],
  [170136, '數量低於最小數量'],
  [170137, '數量的小數位太多'],
  [170140, '這單的金額低於最小金額'],
  [170151, '這個交易對還沒開放'],
  [170157, '這個交易對不能用 API 交易'],
  ...[110004, 110007, 110012, 110044, 110045, 170131].map((c) => [c, '錢不夠']),
]);

export function bybitError(code, msg = '') {
  const raw = String(msg ?? '').slice(0, 160), why = WHY.get(code);
  const text = code === 0 ? `連不上 Bybit：${raw}` : why ? `${why}（Bybit：${raw || '—'}，${code}）` : `Bybit 回：${raw || '（沒說原因）'}（${code}）`;
  return Object.assign(new Error(text), { code });
}



let ipSeen = { ip: '', at: 0 };
export async function publicIp({ fetchFn = globalThis.fetch, now = Date.now } = {}) {
  if (ipSeen.ip && now() - ipSeen.at < 5 * 60_000) return ipSeen.ip;
  try {
    const res = await fetchFn('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(5000) });
    const ip = String((await res.json())?.ip ?? '');
    if (!/^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,39}$/i.test(ip)) return '';
    ipSeen = { ip, at: now() };
    return ip;
  } catch { return ''; }
}

export async function withIp(err, deps = {}) {
  const msg = String(err?.message ?? err);
  if (err?.code !== 10010) return msg;
  const ip = await publicIp(deps);
  return ip ? `${msg}。Bybit 看到的是這台電腦對外的 IP ${ip}：把它加進這把金鑰的 IP 白名單（不是 ipconfig 看到的 192.168 開頭那個）` : msg;
}


export const signOf = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');




export function makeClient(cfg, { fetchFn = globalThis.fetch, now = Date.now, recvWindow = BYBIT.recvWindow, timeoutMs = BYBIT.timeoutMs } = {}) {
  let offset = null, syncedAt = 0;
  
  const send = async (url, init) => {
    let res;
    try { res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }); } catch (err) {
      throw bybitError(0, err?.name === 'TimeoutError' ? `等了 ${timeoutMs / 1000} 秒沒回應` : String(err?.message ?? err));
    }
    if (res.status === 403 || res.status === 429) throw bybitError(-res.status, `HTTP ${res.status}`);
    const j = await res.json().catch(() => null);
    if (typeof j?.retCode !== 'number') throw bybitError(-res.status, `看不懂的回應（HTTP ${res.status}）`);
    return j;
  };
  
  const sync = async () => {
    const t0 = now();
    const j = await send(`${cfg.base}/v5/market/time`, { method: 'GET' });
    const server = num(j.time) || num(j.result?.timeSecond) * 1000;
    offset = server ? server - Math.round((t0 + now()) / 2) : 0;
    syncedAt = now();
  };
  const request = async (method, p, params = {}, retried = false) => {
    const auth = Boolean(cfg.key && cfg.secret) && !p.startsWith('/v5/market/');
    if (auth && (offset === null || now() - syncedAt > BYBIT.resyncMs)) await sync();
    const clean = Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const query = method === 'GET' ? new URLSearchParams(Object.entries(clean).map(([k, v]) => [k, String(v)])).toString() : '';
    const body = method === 'POST' ? JSON.stringify(clean) : undefined;
    const headers = { 'content-type': 'application/json' };
    if (auth) {
      const ts = String(now() + offset);
      Object.assign(headers, { 'X-BAPI-API-KEY': cfg.key, 'X-BAPI-TIMESTAMP': ts, 'X-BAPI-RECV-WINDOW': String(recvWindow), 'X-BAPI-SIGN': signOf(cfg.secret, `${ts}${cfg.key}${recvWindow}${method === 'GET' ? query : body}`) });
    }
    const j = await send(`${cfg.base}${p}${query ? `?${query}` : ''}`, { method, headers, body });
    if (j.retCode === 10002 && auth && !retried) { offset = null; return request(method, p, params, true); }
    if (j.retCode !== 0) throw bybitError(j.retCode, j.retMsg);
    return j.result ?? {};
  };
  return { base: cfg.base, get: (p, params) => request('GET', p, params), post: (p, body) => request('POST', p, body) };
}


export const posOf = (p) => ({ symbol: p.symbol, side: p.side, size: num(p.size), entry: num(p.avgPrice), mark: num(p.markPrice), value: num(p.positionValue), upl: num(p.unrealisedPnl), leverage: num(p.leverage), liq: num(p.liqPrice), tp: num(p.takeProfit), sl: num(p.stopLoss) });

const feeOf = (x) => (x.openFee === undefined && x.closeFee === undefined ? undefined : num(x.openFee) + num(x.closeFee));


export async function readAccount(client) {
  const [wallet, pos, perpOrders, spotOrders, pnl] = await Promise.all([
    client.get('/v5/account/wallet-balance', { accountType: 'UNIFIED' }),
    client.get('/v5/position/list', { category: 'linear', settleCoin: 'USDT', limit: 200 }),
    client.get('/v5/order/realtime', { category: 'linear', settleCoin: 'USDT', limit: 50 }),
    client.get('/v5/order/realtime', { category: 'spot', limit: 50 }),
    client.get('/v5/position/closed-pnl', { category: 'linear', limit: 20 }),
  ]);
  const w = wallet.list?.[0] ?? {};
  
  
  
  const order = (kind) => (o) => ({ kind, id: String(o.orderId ?? ''), link: String(o.orderLinkId ?? ''), symbol: o.symbol, side: o.side, type: o.orderType, price: num(o.price), qty: num(o.qty), filled: num(o.cumExecQty), left: num(o.leavesQty), reduceOnly: o.reduceOnly === true, at: num(o.createdTime),
    stop: /^(UNKNOWN)?$/.test(String(o.stopOrderType ?? '')) ? '' : String(o.stopOrderType), trigger: num(o.triggerPrice), triggerBy: String(o.triggerBy ?? ''), dir: num(o.triggerDirection), tp: num(o.takeProfit), sl: num(o.stopLoss), value: num(o.leavesValue), filledValue: num(o.cumExecValue) });
  return {
    equity: num(w.totalEquity), available: num(w.totalAvailableBalance), upl: num(w.totalPerpUPL),
    
    coins: (w.coin ?? []).map((c) => { const eq = num(c.equity) || num(c.walletBalance); return { coin: String(c.coin), qty: num(c.walletBalance), usd: num(c.usdValue), locked: num(c.locked), price: eq ? num(c.usdValue) / eq : 0 }; }).filter((c) => c.qty),
    positions: (pos.list ?? []).filter((p) => num(p.size) > 0).map(posOf),
    orders: [...(perpOrders.list ?? []).map(order('perp')), ...(spotOrders.list ?? []).map(order('spot'))],
    pnl: (pnl.list ?? []).map((r) => ({ k: `${r.orderId}:${r.updatedTime}`, symbol: r.symbol, side: r.side, lev: num(r.leverage), qty: num(r.closedSize ?? r.qty), entry: num(r.avgEntryPrice), exit: num(r.avgExitPrice), pnl: num(r.closedPnl), at: num(r.updatedTime ?? r.createdTime), fee: feeOf(r) })),
  };
}


export async function readKey(client) {
  const k = await client.get('/v5/user/query-api');
  const days = Number(k.deadlineDay);
  return {
    readOnly: Number(k.readOnly) === 1,
    withdraw: Array.isArray(k.permissions?.Wallet) && k.permissions.Wallet.includes('Withdraw'),
    master: k.isMaster === true || k.isMaster === 'true',
    daysLeft: Number.isFinite(days) && days >= 0 && !String(k.expiredAt ?? '').startsWith('1970') ? days : null,
    uta: Number(k.uta) === 1,
  };
}


export const RENEW_DAYS = 14;


export function keyState(id, k) {
  const soon = k.daysLeft !== null && k.daysLeft <= RENEW_DAYS;
  return {
    value: k.withdraw ? '能提幣！' : k.readOnly ? '唯讀' : '能交易',
    tone: k.withdraw ? 'bad' : k.readOnly || (id === 'real' && k.master) || soon ? 'warn' : 'ok',
    
    
    note: [k.withdraw ? '有提幣權限：這把金鑰的「錢包（Wallet）」權限勾了「提幣（Withdraw）」；法幣交易（P2P、Bybit Pay、法幣兌換）是另外的權限，關掉不影響這個。到 Bybit 的 API 管理編輯這把金鑰，把錢包底下的提幣取消勾選（子帳戶的金鑰本來就沒有這項），不然她在這個帳戶不能下單' : '', id === 'real' ? (k.master ? '主帳戶的金鑰：她只能看' : '子帳戶') : '', k.daysLeft === null ? '綁了 IP、不會過期' : `還剩 ${k.daysLeft} 天過期`,
      soon ? '快過期了：到 Bybit 的 API 管理按這把金鑰的「編輯」，IP 設定再存一次「No IP restriction（不限 IP）」（要 email 和 2FA 驗證碼），就從那天起再 90 天；金鑰和 Secret 不變，這裡不用重貼' : '',
      k.uta ? '' : '不是統一交易帳戶（UTA）'].filter(Boolean).join('・'),
  };
}


const KEY_RE = /^[A-Za-z0-9]{8,128}$/;


export function writeEnvKeys(root, pairs, re = KEY_RE) {
  const file = path.join(root, '.env');
  let s = '';
  try { s = fs.readFileSync(file, 'utf8'); } catch { /* 公開版省略內部註記 */ }
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  for (const [k, v] of Object.entries(pairs)) {
    if (!/^[A-Z0-9_]+$/.test(k) || !re.test(v)) throw new Error('金鑰的格式不對，沒有寫。');
    const line = () => new RegExp(`^(\\uFEFF?)${k}=.*$`, 'gm'); 
    s = line().test(s) ? s.replace(line(), `$1${k}=${v}`) : `${s}${s && !s.endsWith('\n') ? nl : ''}${k}=${v}${nl}`;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, s);
  fs.renameSync(tmp, file);
}




export async function connect(id, { key, secret } = {}, { root = APP_DIR, fetchFn = globalThis.fetch, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: '沒有這個帳戶。' };
  key = String(key ?? '').trim();
  secret = String(secret ?? '').trim();
  if (!KEY_RE.test(key) || !KEY_RE.test(secret)) return { ok: false, note: 'API Key 和 API Secret 都要貼（Bybit 給的只有英文字母和數字；前後的空白會自動拿掉）。' };
  let note;
  try {
    const st = keyState(id, await readKey(makeClient({ base: a.base, key, secret }, { fetchFn, now })));
    note = `${a.name}接上了：${st.value}・${st.note}。`;
  } catch (err) {
    if (![0, -403, -429].includes(err.code)) return { ok: false, note: `沒有存：Bybit 說這組不行——${await withIp(err, { fetchFn, now })}` };
    note = `存起來了，但現在問不到 Bybit，還不知道這組對不對（${err.message}）。`;
  }
  writeEnvKeys(root, { [a.key]: key, [a.secret]: secret });
  return { ok: true, note };
}


function cleanControls(x) {
  const out = {};
  if (typeof x?.on === 'boolean') out.on = x.on;
  for (const k of ['perOrder', 'total']) if (Number.isFinite(x?.[k]) && x[k] >= 0) out[k] = x[k];
  if (Number.isFinite(x?.leverage) && x.leverage >= 1 && x.leverage <= 200) out.leverage = x.leverage;
  return out;
}

export function readControls(file = CONTROLS_FILE) {
  const saved = readJsonFile(file) ?? {};
  return Object.fromEntries(Object.keys(ACCOUNTS).map((id) => [id, { ...DEFAULTS[id], ...cleanControls(saved[id]) }]));
}

export function setControls(id, patch = {}, file = CONTROLS_FILE) {
  if (!ACCOUNTS[id]) return { ok: false, note: '沒有這個帳戶。' };
  const clean = cleanControls(patch);
  if (Object.keys(patch).some((k) => !(k in clean))) return { ok: false, note: '數字不合理：每筆、總共要 0 以上，槓桿要 1～200 倍。' };
  const controls = { ...readControls(file)[id], ...clean };
  writeJsonFile(file, { ...(readJsonFile(file) ?? {}), [id]: controls });
  return { ok: true, controls, note: '' };
}


export function exposureOf(acct) {
  const perp = acct.positions.reduce((s, p) => s + p.value, 0);
  const spot = acct.coins.filter((c) => !STABLE.has(c.coin)).reduce((s, c) => s + c.usd, 0);
  const open = acct.orders.filter((o) => (o.kind === 'perp' ? !o.reduceOnly : o.side === 'Buy')).reduce((s, o) => s + o.price * o.left, 0);
  return perp + spot + open;
}



export function blockedBy(id, { cfg, controls, key = null }) {
  const a = ACCOUNTS[id];
  if (!cfg) return `${a.name}還沒接上（星夢還沒在工作台的 Bybit 頁貼金鑰）`;
  if (!controls?.on) return `星夢在工作台關掉了你在${a.name}下單（現在只能看）`;
  if (key?.readOnly) return `${a.name}的金鑰是唯讀的，只能看`;
  if (key?.withdraw) return `${a.name}的金鑰有提幣權限，為了安全不給下單（要星夢換一把沒有提幣權限的）`;
  if (id === 'real' && key?.master) return '真帳戶的金鑰是星夢主帳戶的，只能看（主帳戶裡有他自己的倉位；要下單得用他開給你的子帳戶的金鑰）';
  return '';
}

export async function gate(id, { cfg, client, controls }) {
  if (!cfg || !controls?.on) return blockedBy(id, { cfg, controls });
  return blockedBy(id, { cfg, controls, key: await readKey(client) });
}


export function parseOrder(args = {}) {
  const kind = String(args.kind ?? '').toLowerCase(), side = String(args.side ?? '').toLowerCase(), type = String(args.type || 'market').toLowerCase(), symbol = cleanSymbol(args.symbol);
  if (!CAT[kind]) return { why: 'kind 要是 spot（現貨）或 perp（USDT 永續）' };
  if (!SYMBOL.test(symbol)) return { why: 'symbol 要是 USDT 的交易對，例如 BTCUSDT' };
  if (!SIDE[side]) return { why: 'side 要是 buy（買）或 sell（賣）' };
  if (type !== 'market' && type !== 'limit') return { why: 'type 要是 market（市價）或 limit（限價）' };
  const qty = Number(args.qty), usdt = Number(args.usdt), price = Number(args.price), leverage = args.leverage === undefined || args.leverage === null ? null : Number(args.leverage);
  const hasQty = Number.isFinite(qty) && qty > 0;
  if (!hasQty && !(Number.isFinite(usdt) && usdt > 0)) return { why: '要給 usdt（這單多少 USDT）或 qty（幾顆幣），而且要大於 0' };
  if (type === 'limit' && !(Number.isFinite(price) && price > 0)) return { why: 'limit（限價）要給 price' };
  if (leverage !== null && !(Number.isFinite(leverage) && leverage >= 1)) return { why: 'leverage 要是 1 以上的數字' };
  const reduceOnly = kind === 'perp' && (args.reduce_only === true || args.reduce_only === 'true');
  
  const opt = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
  const tp = opt(args.take_profit), sl = opt(args.stop_loss), reason = String(args.reason ?? '').trim();
  if (tp !== null && !(Number.isFinite(tp) && tp > 0)) return { why: 'take_profit（止盈價）要是大於 0 的數字' };
  if (sl !== null && !(Number.isFinite(sl) && sl > 0)) return { why: 'stop_loss（止損價）要是大於 0 的數字' };
  if ((tp || sl) && reduceOnly) return { why: '只減倉（reduce_only）的單不能帶止盈止損（Bybit 的規定）' };
  if ((tp || sl) && kind === 'spot' && type !== 'limit') return { why: '現貨要限價單（limit）才能帶止盈止損（Bybit 的規定）' };
  if ([...reason].length > REASON_MAX) return { why: `reason（這單的依據）最多 ${REASON_MAX} 字` };
  return { req: { kind, symbol, side, type, qty: hasQty ? qty : null, usdt: hasQty ? null : usdt, price: type === 'limit' ? price : null, leverage, reduceOnly, tp, sl, reason } };
}
const REASON_MAX = 500;

export const askedText = (r) => `${r.kind === 'spot' ? '現貨' : 'USDT 永續'} ${r.type === 'limit' ? '限價' : '市價'}${SIDE[r.side]} ${r.symbol} ${r.qty ? `${r.qty} 顆` : `${r.usdt} USDT`}${r.price ? `，價格 ${r.price}` : ''}${r.reduceOnly ? '（只減倉）' : ''}${r.tp ? `，止盈 ${r.tp}` : ''}${r.sl ? `，止損 ${r.sl}` : ''}`;


export async function instrumentOf(client, kind, symbol) {
  const i = (await client.get('/v5/market/instruments-info', { category: CAT[kind], symbol })).list?.[0];
  if (!i || i.status !== 'Trading') return null;
  const lot = i.lotSizeFilter ?? {};
  return kind === 'perp'
    ? { step: lot.qtyStep, minQty: num(lot.minOrderQty), maxQty: num(lot.maxOrderQty), maxMktQty: num(lot.maxMktOrderQty), minValue: num(lot.minNotionalValue), tick: i.priceFilter?.tickSize, maxLeverage: num(i.leverageFilter?.maxLeverage) }
    : { step: lot.basePrecision, quoteStep: lot.quotePrecision, minQty: 0, maxQty: num(lot.maxLimitOrderQty), maxMktQty: num(lot.maxMarketOrderQty), minValue: num(lot.minOrderAmt), tick: i.priceFilter?.tickSize, maxLeverage: 0 };
}

export async function tickerOf(client, kind, symbol) {
  return (await client.get('/v5/market/tickers', { category: CAT[kind], symbol })).list?.[0] ?? null;
}





export const MARKET = { everyMs: 6 * 3600_000, failMs: 10 * 60_000, types: ['stock', 'ETF', 'commodity', 'forex'] };
const catalogs = new WeakMap(); 


export async function tradfiCatalog({ fetchFn = globalThis.fetch, now = Date.now } = {}) {
  const c = catalogs.get(fetchFn) ?? { at: 0, ok: false, map: new Map(), pending: null };
  catalogs.set(fetchFn, c);
  if (c.at && now() - c.at < (c.ok ? MARKET.everyMs : MARKET.failMs)) return c.map;
  c.pending ??= (async () => {
    try {
      const client = makeClient({ base: ACCOUNTS.real.base }, { fetchFn, now });
      const linear = [];
      for (let cursor = '', page = 0; page < 10; page += 1) {
        const r = await client.get('/v5/market/instruments-info', { category: 'linear', limit: 1000, cursor });
        linear.push(...(r.list ?? []));
        cursor = r.nextPageCursor ?? '';
        if (!cursor) break;
      }
      const spot = (await client.get('/v5/market/instruments-info', { category: 'spot', limit: 1000 })).list ?? [];
      const map = new Map();
      for (const x of linear) if (MARKET.types.includes(x.symbolType) && x.status === 'Trading') map.set(x.symbol, { symbol: x.symbol, kind: 'perp', type: x.symbolType, name: String(x.fullName ?? ''), ticker: String(x.underlyingTicker ?? ''), region: String(x.marketRegion ?? ''), maxLev: num(x.leverageFilter?.maxLeverage), mult: 1 });
      const byTicker = new Map([...map.values()].filter((e) => e.ticker).map((e) => [e.ticker, e]));
      for (const x of spot) {
        if (x.symbolType !== 'xstocks' || x.status !== 'Trading') continue;
        const ticker = String(x.baseCoin ?? '').replace(/X$/, ''), same = byTicker.get(ticker);
        map.set(x.symbol, { symbol: x.symbol, kind: 'spot', type: 'xstocks', name: same?.name ?? '', ticker, region: same?.region ?? '', maxLev: 0, mult: num(x.xstockMultiplier) || 1 });
      }
      Object.assign(c, { at: now(), ok: true, map });
    } catch { Object.assign(c, { at: now(), ok: false }); } finally { c.pending = null; } 
  })();
  await c.pending;
  return c.map;
}


export const SESSIONS = { US: ['America/New_York', [[570, 960]]], HK: ['Asia/Hong_Kong', [[570, 720], [780, 960]]], CN: ['Asia/Shanghai', [[570, 690], [780, 900]]], KR: ['Asia/Seoul', [[540, 930]]] };

export function marketOpen(region, at = Date.now()) {
  const s = SESSIONS[region];
  if (!s) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: s[0], weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const m = Number(p.hour) * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && s[1].some(([a, b]) => m >= a && m < b);
}

async function orderState(client, kind, orderId) {
  return (await client.get('/v5/order/realtime', { category: CAT[kind], orderId })).list?.[0] ?? null;
}

export function stateNote(o) {
  if (!o) return '還沒查到成交狀態（等一下用 look 看）。';
  const got = `${num(o.cumExecQty)} 顆，均價 ${num(o.avgPrice)}`, why = o.rejectReason && o.rejectReason !== 'EC_NoError' ? `：${o.rejectReason}` : '';
  switch (o.orderStatus) {
    case 'Filled': return `全部成交：${got}。`;
    case 'PartiallyFilled': return `成交了一部分：${got}，其餘還掛著。`;
    case 'New': case 'Untriggered': return '還掛著，還沒成交。';
    case 'Rejected': return `被 Bybit 拒絕了${why}。`;
    case 'Cancelled': case 'PartiallyFilledCanceled': case 'Deactivated': return `沒有全部成交就取消了${num(o.cumExecQty) ? `（成交 ${got}）` : ''}${why}。`;
    default: return `狀態：${o.orderStatus}。`;
  }
}



export function appendLog(row, file = LOG_FILE) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(row)}\n`); } catch { /* 公開版省略內部註記 */ }
}





export async function placeFor(id, args, { cfg, client, controls, controlsFile = null, logFile = LOG_FILE, wait = sleep, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' };
  const { req, why } = parseOrder(args);
  if (why) return { ok: false, note: `${why}。` };
  const done = (ok, note, extra = {}) => { appendLog({ at: now(), who: '她', account: id, act: '下單', what: askedText(req), ok, note, ...(req.reason ? { reason: req.reason } : {}), ...extra }, logFile); return { ok, note }; };
  try {
    const blocked = await gate(id, { cfg, client, controls });
    if (blocked) return done(false, `${blocked}。`);
    const name = `${req.symbol}（${req.kind === 'spot' ? '現貨' : 'USDT 永續'}）`;
    const inst = await instrumentOf(client, req.kind, req.symbol);
    if (!inst) return done(false, `${name}現在不能交易：Bybit 沒有這個交易對，或暫停中。`);
    const last = num((await tickerOf(client, req.kind, req.symbol))?.lastPrice);
    const px = req.price ? (req.side === 'buy' ? floorTo(req.price, inst.tick) : ceilTo(req.price, inst.tick)) : '';
    const ref = px ? Number(px) : last;
    if (!(ref > 0)) return done(false, `查不到 ${name}的價格。`);
    
    const byValue = req.kind === 'spot' && req.type === 'market' && req.side === 'buy' && req.usdt !== null;
    const qty = byValue ? floorTo(req.usdt, inst.quoteStep) : floorTo(req.qty ?? req.usdt / ref, inst.step);
    const value = byValue ? Number(qty) : Number(qty) * ref;
    if (!(Number(qty) > 0)) return done(false, `數量太小：照 ${name}的最小單位 ${inst.step} 往下取是 0。`);
    if (Number(qty) < inst.minQty) return done(false, `數量低於最小數量：${name}最少 ${inst.minQty} 顆，這單 ${qty} 顆。`);
    if (!req.reduceOnly && inst.minValue && value < inst.minValue) return done(false, `金額低於最小金額：${name}每單最少 ${inst.minValue} USDT，這單約 ${usd(value)} USDT。`);
    const max = req.type === 'market' ? inst.maxMktQty : inst.maxQty;
    if (!byValue && max && Number(qty) > max) return done(false, `數量超過 ${name}${req.type === 'market' ? '市價單' : '每單'}的上限 ${max} 顆。`);
    
    if (!(req.reduceOnly || (req.kind === 'spot' && req.side === 'sell'))) {
      if (value > controls.perOrder) return done(false, `超過每筆上限：星夢定的${a.name}每筆最多 ${usd(controls.perOrder)} USDT，這單約 ${usd(value)} USDT。`);
      const held = exposureOf(await readAccount(client));
      if (held + value > controls.total) return done(false, `超過總共上限：星夢定的${a.name}總共最多 ${usd(controls.total)} USDT，現在押了 ${usd(held)}，加這單約 ${usd(held + value)}。`);
    }
    let levNote = '', lev = null;
    if (req.kind === 'perp' && !req.reduceOnly) {
      const rows = (await client.get('/v5/position/list', { category: 'linear', symbol: req.symbol })).list ?? [];
      if (rows.some((r) => num(r.positionIdx) !== 0)) return done(false, `${a.name}的 USDT 永續是雙向持倉模式，現在只支援單向（要星夢在 Bybit 切成單向持倉）。`);
      const cur = num(rows[0]?.leverage) || 1;
      const want = Math.floor(Math.min(req.leverage ?? cur, controls.leverage, inst.maxLeverage || Infinity) * 100) / 100;
      lev = want;
      if (want !== cur) {
        try { await client.post('/v5/position/set-leverage', { category: 'linear', symbol: req.symbol, buyLeverage: String(want), sellLeverage: String(want) }); } catch (err) {
          if (err.code !== 110043) return done(false, `槓桿設不成 ${want} 倍，沒有下單：${err.message}`);
        }
        const capped = want < (req.leverage ?? cur);
        levNote = `槓桿從 ${cur} 倍設成 ${want} 倍${capped ? `（${req.leverage ? `你要 ${req.leverage} 倍；` : ''}星夢定的最多 ${controls.leverage} 倍${inst.maxLeverage ? `、這個交易對最多 ${inst.maxLeverage} 倍` : ''}）` : ''}。`;
      }
    }
    if (controlsFile && !readControls(controlsFile)[id]?.on) return done(false, `星夢剛剛在工作台關掉了你在${a.name}下單，這單沒送。`);
    const body = {
      category: CAT[req.kind], symbol: req.symbol, side: req.side === 'buy' ? 'Buy' : 'Sell', orderType: px ? 'Limit' : 'Market', qty,
      ...(px ? { price: px, timeInForce: 'GTC' } : {}),
      ...(req.kind === 'spot' ? { isLeverage: 0, ...(px ? {} : { marketUnit: byValue ? 'quoteCoin' : 'baseCoin' }) } : { positionIdx: 0, ...(req.reduceOnly ? { reduceOnly: true } : {}) }),
      
      ...(req.tp ? { takeProfit: floorTo(req.tp, inst.tick), ...(req.kind === 'perp' ? { tpTriggerBy: 'LastPrice', tpOrderType: 'Market' } : {}) } : {}),
      ...(req.sl ? { stopLoss: floorTo(req.sl, inst.tick), ...(req.kind === 'perp' ? { slTriggerBy: 'LastPrice', slOrderType: 'Market' } : {}) } : {}),
      ...((req.tp || req.sl) && req.kind === 'perp' ? { tpslMode: 'Full' } : {}),
      orderLinkId: linkId(now),
    };
    let placed;
    try { placed = await client.post('/v5/order/create', body); } catch (err) {
      return done(false, err.code === 0 ? `不確定 Bybit 有沒有收到這單（${err.message}）：先用 look 看掛單和倉位，再決定要不要重下。` : `Bybit 沒收這單：${err.message}`);
    }
    await wait(BYBIT.checkMs);
    const st = await orderState(client, req.kind, placed.orderId).catch(() => null);
    const what = `${req.kind === 'spot' ? '現貨' : 'USDT 永續'} ${px ? '限價' : '市價'}${SIDE[req.side]} ${req.symbol} ${byValue ? `花 ${qty} USDT` : `${qty} 顆`}${px ? `，價格 ${px}${Number(px) !== req.price ? `（照最小跳動 ${inst.tick} 調的）` : ''}` : ''}${req.reduceOnly ? '（只減倉）' : ''}`;
    
    const tpsl = [req.tp ? `止盈 ${floorTo(req.tp, inst.tick)}` : '', req.sl ? `止損 ${floorTo(req.sl, inst.tick)}` : ''].filter(Boolean).join('、');
    return done(true, `送出了：${a.name}${what}（訂單編號 ${placed.orderId}）。${tpsl ? `掛了${tpsl}，到價由 Bybit 平掉。` : ''}${levNote}${stateNote(st)}`, { orderId: placed.orderId, symbol: req.symbol, kind: req.kind, side: req.side, ...(lev ? { lev } : {}), ...(req.reduceOnly ? { reduceOnly: true } : {}), ...(req.tp ? { tp: req.tp } : {}), ...(req.sl ? { sl: req.sl } : {}), ...(num(st?.avgPrice) ? { avg: num(st.avgPrice), filled: num(st.cumExecQty) } : {}) });
  } catch (err) { return done(false, `沒送出：${err.message}`); }
}


export async function cancelFor(id, args = {}, { cfg, client, controls, logFile = LOG_FILE, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' };
  const kind = String(args.kind ?? '').toLowerCase(), symbol = cleanSymbol(args.symbol), orderId = String(args.order_id ?? '').trim();
  if (!CAT[kind]) return { ok: false, note: 'kind 要是 spot（現貨）或 perp（USDT 永續）。' };
  if (!SYMBOL.test(symbol)) return { ok: false, note: 'symbol 要是 USDT 的交易對，例如 BTCUSDT。' };
  if (!/^[0-9A-Za-z-]{6,64}$/.test(orderId)) return { ok: false, note: '要給 order_id：look 看得到的訂單編號。' };
  const done = (ok, note) => { appendLog({ at: now(), who: '她', account: id, act: '撤單', what: `${symbol} ${orderId}`, ok, note }, logFile); return { ok, note }; };
  try {
    const blocked = await gate(id, { cfg, client, controls });
    if (blocked) return done(false, `${blocked}。`);
    await client.post('/v5/order/cancel', { category: CAT[kind], symbol, orderId });
    return done(true, `撤了：${a.name} ${symbol} 訂單 ${orderId}。`);
  } catch (err) { return done(false, `沒撤成：${err.message}`); }
}


export async function closeFor(id, args = {}, { cfg, client, controls, logFile = LOG_FILE, wait = sleep, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' };
  const symbol = cleanSymbol(args.symbol);
  if (!SYMBOL.test(symbol)) return { ok: false, note: 'symbol 要是 USDT 永續的交易對，例如 BTCUSDT。' };
  const done = (ok, note) => { appendLog({ at: now(), who: '她', account: id, act: '平倉', what: symbol, ok, note }, logFile); return { ok, note }; };
  try {
    const blocked = await gate(id, { cfg, client, controls });
    if (blocked) return done(false, `${blocked}。`);
    const rows = ((await client.get('/v5/position/list', { category: 'linear', symbol })).list ?? []).filter((p) => num(p.size) > 0);
    if (!rows.length) return done(false, `${a.name}沒有 ${symbol} 的 USDT 永續倉位。`);
    const notes = [];
    for (const p of rows) {
      const r = await client.post('/v5/order/create', { category: 'linear', symbol, side: p.side === 'Buy' ? 'Sell' : 'Buy', orderType: 'Market', qty: String(p.size), reduceOnly: true, positionIdx: num(p.positionIdx), orderLinkId: linkId(now) });
      await wait(BYBIT.checkMs);
      notes.push(`平${p.side === 'Buy' ? '多' : '空'} ${p.size} 顆（訂單編號 ${r.orderId}）：${stateNote(await orderState(client, 'perp', r.orderId).catch(() => null))}`);
    }
    return done(true, `${a.name} ${symbol}：${notes.join('')}`);
  } catch (err) { return done(false, `沒平成：${err.message}`); }
}



export async function closeLook(id, args = {}, { client } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' };
  const symbol = cleanSymbol(args.symbol);
  if (!SYMBOL.test(symbol)) return { ok: false, note: 'symbol 要是 USDT 永續的交易對，例如 BTCUSDT。' };
  if (!client) return { ok: false, note: `${a.name}還沒接上金鑰。` };
  try {
    const rows = ((await client.get('/v5/position/list', { category: 'linear', symbol })).list ?? []).filter((p) => num(p.size) > 0).map(posOf);
    return rows.length ? { ok: true, symbol, rows } : { ok: false, note: `${a.name}沒有 ${symbol} 的 USDT 永續倉位。` };
  } catch (err) { return { ok: false, note: `查不到倉位：${err.message}` }; }
}




export async function tpslFor(id, args = {}, { cfg, client, controls, logFile = LOG_FILE, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: 'account 要是 real（真帳戶）或 demo（模擬帳戶）。' };
  const symbol = cleanSymbol(args.symbol);
  if (!SYMBOL.test(symbol)) return { ok: false, note: 'symbol 要是 USDT 永續的交易對，例如 BTCUSDT。' };
  const opt = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
  const tp = opt(args.take_profit), sl = opt(args.stop_loss);
  if (tp === null && sl === null) return { ok: false, note: '要給 take_profit（止盈價）或 stop_loss（止損價）；給 0 是取消那一邊。' };
  for (const [v, n] of [[tp, 'take_profit'], [sl, 'stop_loss']]) if (v !== null && !(Number.isFinite(v) && v >= 0)) return { ok: false, note: `${n} 要是 0 以上的數字（0 是取消）。` };
  const text = [tp === null ? '' : tp ? `止盈 ${tp}` : '取消止盈', sl === null ? '' : sl ? `止損 ${sl}` : '取消止損'].filter(Boolean).join('、');
  const done = (ok, note) => { appendLog({ at: now(), who: '她', account: id, act: '止盈止損', what: `${symbol} ${text}`, ok, note, symbol, ...(tp !== null ? { tp } : {}), ...(sl !== null ? { sl } : {}) }, logFile); return { ok, note }; };
  try {
    const blocked = await gate(id, { cfg, client, controls });
    if (blocked) return done(false, `${blocked}。`);
    const rows = ((await client.get('/v5/position/list', { category: 'linear', symbol })).list ?? []).filter((p) => num(p.size) > 0);
    if (!rows.length) return done(false, `${a.name}沒有 ${symbol} 的 USDT 永續倉位。`);
    await client.post('/v5/position/trading-stop', { category: 'linear', symbol, tpslMode: 'Full', positionIdx: num(rows[0].positionIdx), ...(tp !== null ? { takeProfit: String(tp), tpTriggerBy: 'LastPrice' } : {}), ...(sl !== null ? { stopLoss: String(sl), slTriggerBy: 'LastPrice' } : {}) });
    return done(true, `${a.name} ${symbol}：${text}。掛在 Bybit 上，到價由 Bybit 市價平掉整個倉位；倉位平掉時會自己取消。`);
  } catch (err) { return done(false, `沒設成：${err.message}`); }
}


export const KLINE_IV = ['1', '3', '5', '15', '30', '60', '120', '240', '360', '720', 'D', 'W', 'M'];

export async function klineOf(client, kind, symbol, interval, n, { start, end } = {}) {
  const r = await client.get('/v5/market/kline', { category: CAT[kind], symbol, interval, limit: n, start, end });
  return (r.list ?? []).map((k) => ({ at: num(k[0]), open: num(k[1]), high: num(k[2]), low: num(k[3]), close: num(k[4]), vol: num(k[5]) })).reverse();
}




export async function stopAll(id, { cfg, client, controlsFile = CONTROLS_FILE, logFile = LOG_FILE, wait = sleep, now = Date.now } = {}) {
  const a = ACCOUNTS[id];
  if (!a) return { ok: false, note: '沒有這個帳戶。' };
  const steps = [];
  let ok = true;
  const fail = (what, err) => { steps.push(`${what}沒成功：${err?.message ?? err}`); ok = false; };
  
  try { setControls(id, { on: false }, controlsFile); steps.push(`關掉她在${a.name}下單`); } catch (err) { fail(`關掉她在${a.name}下單`, err); }
  if (!cfg) steps.push('這個帳戶還沒設定金鑰，沒有東西可以撤和平');
  for (let round = 1; cfg && round <= 2; round += 1) {
    if (round === 2) await wait(BYBIT.stopWaitMs);
    for (const [label, params] of [['USDT 永續掛單', { category: 'linear', settleCoin: 'USDT' }], ['現貨掛單', { category: 'spot' }]]) {
      try {
        const n = ((await client.post('/v5/order/cancel-all', params)).list ?? []).length;
        if (round === 1 || n) steps.push(`${label}撤掉 ${n} 張`);
      } catch (err) { fail(`${label}撤掉`, err); }
    }
    let open = [];
    try { open = ((await client.get('/v5/position/list', { category: 'linear', settleCoin: 'USDT', limit: 200 })).list ?? []).filter((p) => num(p.size) > 0); } catch (err) { fail('看倉位', err); }
    if (round === 1 && !open.length) steps.push('沒有 USDT 永續倉位');
    for (const p of open) {
      try {
        await client.post('/v5/order/create', { category: 'linear', symbol: p.symbol, side: p.side === 'Buy' ? 'Sell' : 'Buy', orderType: 'Market', qty: String(p.size), reduceOnly: true, positionIdx: num(p.positionIdx) });
        steps.push(`市價平掉 ${p.symbol} ${p.side === 'Buy' ? '多' : '空'} ${p.size} 顆`);
      } catch (err) { fail(`平 ${p.symbol}`, err); }
    }
  }
  const note = `${a.name}一鍵收手：${steps.join('；')}。現貨的幣沒有賣。`;
  appendLog({ at: now(), who: '星夢（一鍵收手）', account: id, act: '收手', what: '撤全部掛單、平全部 USDT 永續倉位', ok, note }, logFile);
  return { ok, note };
}






const DAY = 86_400_000, WEEK = 7 * DAY;
export const PNL = { everyMs: 15 * 60_000, backDays: 730, backWeeksPerRun: 8, file: path.join(BRIDGE_DIR, 'bybit-equity.jsonl') };

export const closedFile = (id, dir = BRIDGE_DIR) => path.join(dir, `bybit-closed-${id}.json`);
const round2 = (n) => Math.round(num(n) * 100) / 100;




export async function transfersBetween(client, from, to, acct, flows = {}) {
  const price = new Map(acct.coins.filter((c) => c.qty).map((c) => [c.coin, c.usd / c.qty]));
  let sum = 0;
  for (const type of ['TRANSFER_IN', 'TRANSFER_OUT']) {
    let cursor = '';
    for (let page = 0; page < 20; page += 1) {
      const r = await client.get('/v5/account/transaction-log', { accountType: 'UNIFIED', type, startTime: from, endTime: to, limit: 50, cursor });
      for (const x of r.list ?? []) {
        const q = (type === 'TRANSFER_IN' ? 1 : -1) * Math.abs(num(x.change));
        flows[x.currency] = (flows[x.currency] ?? 0) + q;
        sum += q * (STABLE.has(x.currency) ? 1 : price.get(x.currency) ?? 0);
      }
      cursor = r.nextPageCursor ?? '';
      if (!cursor) break;
    }
  }
  return sum;
}


export const pricesHeld = (acct) => Object.fromEntries((acct?.coins ?? []).filter((c) => c.price).map((c) => [c.coin, c.price]));

export const vsHold = (equity, hold, px) => num(equity) - Object.entries(hold).reduce((s, [coin, qty]) => s + num(qty) * num(px[coin]), 0);



async function pricesOf(client, acct, coins, prev = {}) {
  const held = pricesHeld(acct), usdt = held.USDT || num(prev.USDT) || 1, px = {};
  for (const coin of coins) {
    if (held[coin] || coin === 'USDT') { px[coin] = held[coin] || usdt; continue; }
    const t = await tickerOf(client, 'spot', `${coin}USDT`).catch(() => null);
    px[coin] = num(t?.lastPrice) * usdt || num(prev[coin]);
  }
  return px;
}


function lastSnapshot(file, id) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, len = Math.min(size, 64 * 1024), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n').reverse();
    for (const l of lines) { try { const r = JSON.parse(l); if (r?.account === id) return r; } catch { /* 公開版省略內部註記 */ } }
    return null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}




export async function syncClosed(id, { client, file = closedFile(id), now = Date.now } = {}) {
  const t = now(), oldest = t - PNL.backDays * DAY;
  const c = readJsonFile(file) ?? { from: 0, to: 0, rows: [] };
  const byKey = new Map(c.rows.map((r) => [r.k, r]));
  const take = async (start, end) => {
    let cursor = '';
    for (let page = 0; page < 20; page += 1) {
      const r = await client.get('/v5/position/closed-pnl', { category: 'linear', startTime: start, endTime: end, limit: 100, cursor });
      for (const x of r.list ?? []) {
        const k = `${x.orderId}:${x.updatedTime}`;
        
        const row = { k, at: num(x.updatedTime), pnl: num(x.closedPnl), symbol: x.symbol, side: x.side, qty: num(x.closedSize ?? x.qty), entry: num(x.avgEntryPrice), exit: num(x.avgExitPrice), lev: num(x.leverage), fee: feeOf(x) };
        
        if (byKey.has(k)) Object.assign(byKey.get(k), row); else { byKey.set(k, row); c.rows.push(row); }
      }
      cursor = r.nextPageCursor ?? '';
      if (!cursor) break;
    }
  };
  const save = () => { c.rows.sort((a, b) => a.at - b.at); writeJsonFile(file, c); };
  
  
  
  for (let start = Math.max(Math.min(c.to || t - WEEK, t - WEEK), oldest); start < t; start += WEEK) await take(start, Math.min(start + WEEK, t));
  c.to = t;
  if (!c.from) c.from = Math.max(t - WEEK, oldest);
  save(); 
  try {
    for (let i = 0; i < PNL.backWeeksPerRun && c.from > oldest; i += 1) { const end = c.from, start = Math.max(end - WEEK, oldest); await take(start, end); c.from = start; }
  } catch (err) {
    if (!/earlier than 2 years/i.test(err?.message ?? '')) { save(); throw err; }
    c.from = oldest; 
  }
  save();
}




export async function recordPnl(id, { client, file = PNL.file, dir = BRIDGE_DIR, now = Date.now } = {}) {
  const t = now(), acct = await readAccount(client), prev = lastSnapshot(file, id), flows = {};
  const inflow = prev ? await transfersBetween(client, Math.max(prev.at + 1, t - WEEK + 1), t, acct, flows) : 0;
  const hold = prev?.hold ? { ...prev.hold } : Object.fromEntries(acct.coins.map((c) => [c.coin, c.qty]));
  if (prev?.hold) for (const [coin, q] of Object.entries(flows)) { hold[coin] = Number(((hold[coin] ?? 0) + q).toFixed(8)); if (!hold[coin]) delete hold[coin]; }
  const px = await pricesOf(client, acct, Object.keys(hold), prev?.px);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: t, account: id, equity: round2(acct.equity), inflow: round2(inflow), hold, px })}\n`);
  await syncClosed(id, { client, file: closedFile(id, dir), now });
  return acct;
}



export async function recordPnlAll({ root = APP_DIR, fetchFn = globalThis.fetch, now = Date.now, file = PNL.file, dir = BRIDGE_DIR } = {}) {
  const cfg = bybitConfig(root), out = [];
  for (const id of Object.keys(ACCOUNTS)) {
    if (!cfg[id]) continue;
    try { out.push({ id, error: '', acct: await recordPnl(id, { client: makeClient(cfg[id], { fetchFn, now }), file, dir, now }) }); } catch (err) { out.push({ id, error: String(err?.message ?? err).slice(0, 160) }); }
  }
  return out;
}


const fileMemo = new Map();
function readMemo(file, parse) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const m = fileMemo.get(file);
  if (m && m.mtime === st.mtimeMs && m.size === st.size) return m.data;
  let data = null;
  try { data = parse(fs.readFileSync(file, 'utf8')); } catch { /* 公開版省略內部註記 */ }
  fileMemo.set(file, { mtime: st.mtimeMs, size: st.size, data });
  return data;
}


export function withTrades(points, trades) {
  const out = [];
  let k = 0;
  for (let i = 0; i < points.length; i += 1) {
    let v = i ? points[i - 1][1] : 0;
    for (; k < trades.length && trades[k][0] < points[i][0]; k += 1) {
      if (!i || trades[k][0] <= points[i - 1][0]) continue; 
      out.push([trades[k][0] - 1, round2(v)]);
      v += num(trades[k][1]);
      out.push([trades[k][0], round2(v)]);
    }
    out.push(points[i]);
  }
  return out;
}


export function thin(points, now) {
  const out = [];
  let last = null;
  for (const p of points) {
    const age = now - p[0], key = age <= 2 * DAY ? `r${p[0]}` : age <= 30 * DAY ? `h${Math.floor(p[0] / 3_600_000)}` : `d${Math.floor(p[0] / DAY)}`;
    if (key === last) out[out.length - 1] = p; else out.push(p);
    last = key;
  }
  return out;
}





const seriesMemo = new Map(); 
export function pnlSeries(id, { file = PNL.file, dir = BRIDGE_DIR, now = Date.now(), extra = [] } = {}) {
  const all = readMemo(file, (s) => s.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })) ?? [], c = readMemo(closedFile(id, dir), JSON.parse);
  const key = `${id}|${file}|${dir}`, hour = Math.floor(now / 3_600_000), sig = extra.map((r) => r.k).join(','), m = seriesMemo.get(key);
  if (m && m.all === all && m.c === c && m.hour === hour && m.sig === sig) return m.out;
  const rows = all.filter((r) => r.account === id && Number.isFinite(r.equity) && r.hold).sort((a, b) => a.at - b.at);
  const mine = rows.map((r) => vsHold(r.equity, r.hold, r.px ?? {}));
  const equity = rows.map((r, i) => [r.at, round2((mine[i] - mine[0]) / (num(r.px?.USDT) || 1))]);
  const known = new Set((c?.rows ?? []).map((r) => r.k));
  const closedRows = [...(c?.rows ?? []), ...extra.filter((r) => r?.k && !known.has(r.k))].sort((a, b) => a.at - b.at);
  let sum = 0;
  const closed = closedRows.map((r) => [r.at, round2((sum += num(r.pnl)))]);
  const since = rows[0]?.at ?? null;
  const trades = since === null ? [] : closedRows.filter((r) => r.at >= since).map((r) => [r.at, String(r.symbol ?? ''), round2(r.pnl)]);
  const out = { equity: thin(equity, now), closed: thin(closed, now), trades, start: mine[0] ?? null, hold: rows.at(-1)?.hold ?? null, px: rows.at(-1)?.px ?? {}, since };
  seriesMemo.set(key, { all, c, hour, sig, out });
  return out;
}



export const JOURNAL_FILE = path.join(BRIDGE_DIR, 'bybit-journal.jsonl');
export const STRATEGY_FILE = path.join(BRIDGE_DIR, 'bybit-strategy.json');
export const LEARN = { journalMax: 2000, strategyMax: 4000 };
const chars = (s) => [...String(s ?? '')].length;


export function readJournal(file = JOURNAL_FILE) {
  try { return fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r?.text ? [r] : []; } catch { return []; } }); } catch { return []; }
}

export function addJournal(text, where = '', { file = JOURNAL_FILE, now = Date.now } = {}) {
  const t = String(text ?? '').trim();
  if (!t) return { ok: false, note: '要給 text：日記寫什麼。' };
  if (chars(t) > LEARN.journalMax) return { ok: false, note: `日記一篇最多 ${LEARN.journalMax} 字，這篇 ${chars(t)} 字。` };
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ at: now(), where, text: t })}\n`); } catch (err) { return { ok: false, note: `沒寫成：${err.message}` }; }
  return { ok: true, note: `寫進交易日記了（第 ${readJournal(file).length} 篇；星夢在工作台看得到）。` };
}

export function readStrategy(file = STRATEGY_FILE) {
  const s = readJsonFile(file);
  return s?.text ? { text: String(s.text), at: num(s.at), old: Array.isArray(s.old) ? s.old : [] } : null;
}

export function setStrategy(text, { file = STRATEGY_FILE, now = Date.now } = {}) {
  const t = String(text ?? '').trim();
  if (!t) return { ok: false, note: '要給 text：你現在的策略。' };
  if (chars(t) > LEARN.strategyMax) return { ok: false, note: `策略最多 ${LEARN.strategyMax} 字，這次 ${chars(t)} 字。` };
  const cur = readStrategy(file);
  try { writeJsonFile(file, { text: t, at: now(), old: cur ? [{ text: cur.text, at: cur.at }, ...cur.old] : [] }); } catch (err) { return { ok: false, note: `沒寫成：${err.message}` }; }
  return { ok: true, note: `策略改好了（第 ${cur ? cur.old.length + 2 : 1} 版${cur ? '，舊的留著' : ''}；星夢在工作台看得到）。` };
}


export function readLogRows(file = LOG_FILE) {
  try { return fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r?.at ? [r] : []; } catch { return []; } }); } catch { return []; }
}
const HIT = 0.005; 

export function orderOf(r) {
  const what = String(r?.what ?? ''), note = String(r?.note ?? '');
  return {
    symbol: r?.symbol ?? /\b([A-Z0-9]{2,20}USDT)\b/.exec(what)?.[1] ?? '',
    kind: r?.kind ?? (what.startsWith('USDT 永續') ? 'perp' : what.startsWith('現貨') ? 'spot' : ''),
    side: r?.side ?? ({ 買: 'buy', 賣: 'sell' })[/[市限]價(買|賣)/.exec(what)?.[1]] ?? '',
    reduceOnly: r?.reduceOnly ?? what.includes('（只減倉）'),
    avg: num(r?.avg) || num(/均價 ([\d.]+)/.exec(note)?.[1]),
    lev: num(r?.lev) || num(/槓桿從 [\d.]+ 倍設成 ([\d.]+) 倍/.exec(note)?.[1]) || null,
  };
}






export function tradeRecords({ ids = Object.keys(ACCOUNTS), logFile = LOG_FILE, dir = BRIDGE_DIR, extra = {}, since } = {}) {
  const log = readLogRows(logFile), out = [], from = since ?? log[0]?.at ?? 0;
  for (const id of ids) {
    
    const c = readJsonFile(closedFile(id, dir)), fresh = new Map((extra[id] ?? []).filter((r) => r?.k).map((r) => [r.k, r]));
    const known = new Set((c?.rows ?? []).map((r) => r.k));
    const closes = [...(c?.rows ?? []).map((r) => ({ ...fresh.get(r.k), ...r })), ...[...fresh.values()].filter((r) => !known.has(r.k))].filter((r) => num(r.at) >= from).sort((a, b) => a.at - b.at);
    const mine = log.filter((r) => r.account === id).map((r) => (r.act === '下單' ? { ...r, ...orderOf(r) } : r));
    for (const x of closes) {
      const closeSide = String(x.side ?? '').toLowerCase(); 
      const open = mine.filter((r) => r.act === '下單' && r.ok && r.kind === 'perp' && !r.reduceOnly && r.symbol === x.symbol && r.at <= x.at && (!closeSide || r.side !== closeSide)).at(-1) ?? null;
      
      let tp = num(open?.tp), sl = num(open?.sl);
      for (const r of mine) if (open && r.act === '止盈止損' && r.ok && r.symbol === x.symbol && r.at >= open.at && r.at <= x.at) { if (r.tp !== undefined) tp = num(r.tp); if (r.sl !== undefined) sl = num(r.sl); }
      const near = (r) => Math.abs(r.at - x.at) <= 15_000, exit = num(x.exit), at = (p) => p > 0 && exit > 0 && Math.abs(exit - p) / p <= HIT;
      const how = mine.some((r) => r.act === '平倉' && r.ok && near(r) && String(r.what ?? '').startsWith(x.symbol)) ? '你用 close 平的'
        : log.some((r) => r.act === '收手' && r.account === id && r.ok && near(r)) ? '星夢一鍵收手'
          : mine.some((r) => r.act === '下單' && r.ok && r.reduceOnly && r.symbol === x.symbol && near(r)) ? '你下的只減倉單'
            : at(tp) ? '到你掛的止盈價' : at(sl) ? '到你掛的止損價' : '不確定（紀錄裡沒有：可能是止盈止損、強平，或在 Bybit 網站上平的）';
      
      const risk = num(open?.sl) ? Math.abs((num(open?.avg) || num(x.entry)) - num(open.sl)) * num(x.qty) : 0;
      out.push({ fee: x.fee ?? null, r: risk ? round2(num(x.pnl) / risk) : null, account: id, symbol: x.symbol, side: open ? (open.side === 'buy' ? '多' : '空') : closeSide === 'sell' ? '多' : closeSide === 'buy' ? '空' : '', lev: num(open?.lev) || num(x.lev) || null, reason: String(open?.reason ?? ''), openAt: open?.at ?? null, openPx: num(open?.avg) || num(x.entry) || null, closeAt: num(x.at), closePx: exit || null, qty: num(x.qty) || null, pnl: round2(x.pnl), holdMs: open ? num(x.at) - open.at : null, how });
    }
  }
  return out.sort((a, b) => a.closeAt - b.closeAt);
}


export function tradeStats(records, { now = Date.now(), days = 30 } = {}) {
  const rs = records.filter((r) => now - r.closeAt <= days * DAY), win = rs.filter((r) => r.pnl > 0), lose = rs.filter((r) => r.pnl < 0), held = rs.filter((r) => r.holdMs !== null);
  const avg = (xs, f) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : 0);
  return { n: rs.length, win: win.length, lose: lose.length, sum: round2(rs.reduce((s, r) => s + r.pnl, 0)), avgWin: round2(avg(win, (r) => r.pnl)), avgLose: round2(avg(lose, (r) => r.pnl)), avgHoldMs: Math.round(avg(held, (r) => r.holdMs)), levs: [...new Set(rs.map((r) => r.lev).filter(Boolean))].sort((a, b) => a - b) };
}




export function tradeMore(records, { now = Date.now(), days = 30 } = {}) {
  const rs = records.filter((r) => now - r.closeAt <= days * DAY), fees = rs.filter((r) => r.fee !== null && r.fee !== undefined);
  const gain = rs.filter((r) => r.pnl > 0).reduce((s, r) => s + r.pnl, 0), loss = -rs.filter((r) => r.pnl < 0).reduce((s, r) => s + r.pnl, 0);
  let run = 0, maxRun = 0, cum = 0, peak = 0, dd = 0;
  for (const r of rs) { run = r.pnl < 0 ? run + 1 : 0; maxRun = Math.max(maxRun, run); cum += r.pnl; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
  const hold = (won) => { const xs = rs.filter((r) => (won ? r.pnl > 0 : r.pnl < 0) && r.holdMs !== null); return xs.length ? Math.round(xs.reduce((s, r) => s + r.holdMs, 0) / xs.length) : 0; };
  return { pf: loss > 0 ? round2(gain / loss) : null, avgPnl: rs.length ? round2((gain - loss) / rs.length) : 0, maxLoseRun: maxRun, maxDd: round2(dd), holdWin: hold(true), holdLose: hold(false), fee: round2(fees.reduce((s, r) => s + r.fee, 0)), feeN: fees.length };
}




export const HINDSIGHT = { windowMs: DAY, iv: '5', ivMs: 5 * 60_000, perRun: 10 };

export const hindsightFile = (dir = BRIDGE_DIR) => path.join(dir, 'bybit-hindsight.json');

export const readHindsight = (dir = BRIDGE_DIR) => (readJsonFile(hindsightFile(dir))?.rows ?? []).sort((a, b) => a.at - b.at);





export function hindsightOf(o, ks) {
  if (!ks.length) return { hit: 'nodata' };
  const dir = o.side === 'buy' ? 1 : -1, limit = o.type === 'limit';
  const i = limit ? ks.findIndex((k) => (dir > 0 ? k.low <= o.price : k.high >= o.price)) : 0;
  if (i < 0) return { hit: 'nofill', lo: Math.min(...ks.map((k) => k.low)), hi: Math.max(...ks.map((k) => k.high)) };
  const entry = limit ? o.price : o.avg || ks[0].open, pct = (p) => round2(((dir * (p - entry)) / entry) * 100);
  const tpHit = (k) => o.tp > 0 && (dir > 0 ? k.high >= o.tp : k.low <= o.tp), slHit = (k) => o.sl > 0 && (dir > 0 ? k.low <= o.sl : k.high >= o.sl);
  const base = { entry, entryAt: limit ? ks[i].at : o.at };
  let best = 0, worst = 0;
  if (limit && (tpHit(ks[i]) || slHit(ks[i]))) return { ...base, hit: 'same', hitAt: ks[i].at, best, worst };
  for (const k of ks.slice(limit ? i + 1 : 0)) {
    const tp = tpHit(k), sl = slHit(k);
    if (tp || sl) return { ...base, hit: tp && sl ? 'same' : tp ? 'tp' : 'sl', hitAt: k.at, best: tp && !sl ? Math.max(best, pct(o.tp)) : best, worst: sl && !tp ? Math.min(worst, pct(o.sl)) : worst };
    best = Math.max(best, pct(dir > 0 ? k.high : k.low)); worst = Math.min(worst, pct(dir > 0 ? k.low : k.high));
  }
  return { ...base, hit: 'none', best, worst, end: pct(ks.at(-1).close) };
}




export async function syncHindsight({ client = makeClient({ base: ACCOUNTS.real.base }), logFile = LOG_FILE, dir = BRIDGE_DIR, now = Date.now } = {}) {
  const file = hindsightFile(dir), c = readJsonFile(file) ?? { rows: [] }, seen = new Set(c.rows.map((r) => r.k)), before = c.rows.length, t = now(), W = HINDSIGHT.windowMs;
  const due = readLogRows(logFile).filter((r) => r.act === '下單' && t - r.at >= W && !seen.has(`${r.at}:${r.account}`)).map((r) => {
    
    const what = String(r.what ?? ''), pick = (re) => num(re.exec(what)?.[1]);
    return { ...r, ...orderOf(r), type: what.includes('限價') ? 'limit' : 'market', price: pick(/價格 ([\d.]+)/), tp: num(r.tp) || pick(/止盈 ([\d.]+)/), sl: num(r.sl) || pick(/止損 ([\d.]+)/) };
  }).filter((o) => o.symbol && o.side && (o.kind === 'perp' ? !o.reduceOnly : o.kind === 'spot' && o.side === 'buy')).slice(0, HINDSIGHT.perRun);
  for (const o of due) {
    let hit;
    try {
      const ks = await klineOf(client, o.kind, o.symbol, HINDSIGHT.iv, 300, { start: o.at, end: o.at + W });
      hit = hindsightOf(o, ks.filter((k) => k.at >= o.at && k.at + HINDSIGHT.ivMs <= o.at + W));
    } catch (err) { if (!(err?.code > 0)) break; hit = { hit: 'nodata' }; }
    c.rows.push({ k: `${o.at}:${o.account}`, at: o.at, account: o.account, symbol: o.symbol, kind: o.kind, side: o.side, type: o.type, price: o.price || null, tp: o.tp || null, sl: o.sl || null, ok: Boolean(o.ok), why: o.ok ? '' : String(o.note ?? '').split(/[：（。]/)[0], ...hit });
  }
  if (c.rows.length > before) writeJsonFile(file, c);
}
