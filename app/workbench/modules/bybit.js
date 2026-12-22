




import path from 'node:path';
import { ACCOUNTS, DEFAULTS, blockedBy, bybitConfig, connect, exposureOf, isHers, keyState, makeClient, orderOf, orderParts, pnlSeries, pricesHeld, readAccount, readControls, readHindsight, readJournal, readKey, readLogRows, readStrategy, setControls, stopAll, tradeRecords, usd, usdtText, vsHold, withIp, withTrades } from '../../src/providers/bybit.js';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';
import { openedAt } from '../../dsh-bridge/lib/bybit.js';

export const EVERY = { accountMs: 15_000, keyMs: 10 * 60_000 };
const DAY = 86_400_000;
const IDS = Object.keys(ACCOUNTS);
const SIDE = { Buy: '買', Sell: '賣' };

export const seen = new Map();
const plain = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const signed = (n) => `${n > 0 ? '+' : ''}${usd(n)}`;

const when = (ms) => { const d = new Date(ms), p = (x) => String(x).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const controlsFile = (ctx) => path.join(ctx.bridgeDir, 'bybit.json');
const logFile = (ctx) => path.join(ctx.bridgeDir, 'bybit-log.jsonl');

const liveConfig = (ctx) => (ctx.bridgeDir === BRIDGE_DIR ? bybitConfig(ctx.root) : { real: null, demo: null });
const liveRoot = (ctx) => (ctx.bridgeDir === BRIDGE_DIR ? ctx.root : null);


export function refresh(id, cfg, { fetchFn, now = Date.now } = {}) {
  const sig = cfg ? `${cfg.base}|${cfg.key}` : '';
  if (seen.get(id)?.sig !== sig) seen.set(id, { sig, client: cfg ? makeClient(cfg, { fetchFn, now }) : null, at: 0, keyAt: 0, acct: null, key: null, error: '', keyError: '', busy: null });
  const s = seen.get(id);
  if (!cfg || s.busy || now() - s.at < EVERY.accountMs) return undefined;
  s.at = now();
  
  const jobs = [readAccount(s.client).then((acct) => { s.acct = acct; s.error = ''; }, async (err) => { s.error = (await withIp(err, { fetchFn, now })).slice(0, 320); })];
  if (now() - s.keyAt >= EVERY.keyMs) {
    s.keyAt = now();
    jobs.push(readKey(s.client).then((key) => { s.key = key; s.keyError = ''; }, (err) => { s.keyError = String(err?.message ?? err).slice(0, 200); s.keyAt = 0; }));
  }
  s.busy = Promise.all(jobs).finally(() => { s.busy = null; });
  return s.busy;
}


function accountCards(id, s, cfg) {
  const a = ACCOUNTS[id];
  if (!cfg) return [{ label: a.name, value: '還沒接上', tone: 'off', note: `在「金鑰」分頁貼上 API Key 和 Secret 就會出現（${id === 'demo' ? '在 Bybit 切到「Demo Trading」再建金鑰' : '用給她的子帳戶建金鑰，不勾提幣、轉帳'}）` }];
  if (!s?.acct) return [{ label: a.name, value: s?.error ? '查不到' : '查詢中…', tone: s?.error ? 'bad' : '', note: s?.error || '每 15 秒查一次' }];
  const k = s.key, st = k ? keyState(id, k) : null;
  return [
    { label: `${a.name}・總資產`, value: `${usd(s.acct.equity)} USD`, note: `可用 ${usd(s.acct.available)}・合約未實現 ${signed(s.acct.upl)}${s.error ? `・剛才那次查不到：${s.error}` : ''}` },
    { label: `${a.name}・金鑰`, value: st ? st.value : s.keyError ? '查不到' : '查詢中…', tone: st ? st.tone : s.keyError ? 'bad' : '', note: st ? st.note : s.keyError },
  ];
}



const keyForms = (cfg) => IDS.map((id) => ({ type: 'form', tab: '金鑰', title: `金鑰・${ACCOUNTS[id].name}（${cfg[id] ? `現在接著 API Key …${cfg[id].key.slice(-4)}，要換就貼新的一組` : '還沒接上'}；貼上之後先問 Bybit 這組對不對，對了才存進 .env；Secret 不會顯示出來）`, action: `keys-${id}`, submit: cfg[id] ? '換這組' : '連上', fields: [
  { key: 'key', label: 'API Key', type: 'text', value: '' },
  { key: 'secret', label: 'API Secret', type: 'password' },
] }));


export async function saveKeys(ctx, id, values = {}, { root = liveRoot(ctx), fetchFn } = {}) {
  if (!root) return { ok: false, note: '這是測試用的暫存資料夾，不寫 .env。' };
  const r = await connect(id, { key: values?.key, secret: values?.secret }, { root, fetchFn, now: ctx.now });
  if (r.ok) seen.delete(id);
  return r;
}


function controlBlock(controls, states, cfgs) {
  return { type: 'services', tab: '控制', wide: true, title: '她能下單（開關、上限改了，她下一單就照新的；一鍵收手會先問你）', items: IDS.flatMap((id) => {
    const a = ACCOUNTS[id], c = controls[id], s = states[id];
    const why = blockedBy(id, { cfg: cfgs[id], controls: { ...c, on: true }, key: s?.key ?? null });
    return [
      { name: `${a.name}：她能下單`, on: c.on, switch: true, state: c.on ? '可以' : '不行', note: `每筆最多 ${usd(c.perOrder)} USDT・總共最多 ${usd(c.total)}${s?.acct ? `（現在押了 ${usd(exposureOf(s.acct))}）` : ''}・槓桿最多 ${plain(c.leverage)} 倍${why ? `・開了也不能下單：${why}` : ''}`,
        button: { label: c.on ? '關掉' : '打開', action: 'switch', args: { account: id, on: !c.on } } },
      { name: `${a.name}：一鍵收手`, state: '', note: '關掉她的開關、撤掉全部掛單、市價平掉全部 USDT 永續倉位（現貨的幣不賣）', button: { label: '一鍵收手', action: `stop-${id}`, tone: 'danger', args: {} } },
    ];
  }) };
}


const limitForms = (controls) => IDS.map((id) => ({ type: 'form', tab: '控制', title: `上限・${ACCOUNTS[id].name}`, action: `limits-${id}`, submit: '存起來', fields: [
  { key: 'perOrder', label: '每筆最多（USDT，照這一單的價值）', value: controls[id].perOrder, def: DEFAULTS[id].perOrder, min: 0, max: 10_000_000 },
  { key: 'total', label: '總共最多（USDT：永續倉位＋現貨的幣＋掛著的買單）', value: controls[id].total, def: DEFAULTS[id].total, min: 0, max: 10_000_000 },
  { key: 'leverage', label: '槓桿最多（倍）', value: controls[id].leverage, def: DEFAULTS[id].leverage, min: 1, max: 200, note: '她開永續倉時超過這個，程式先把槓桿設成這個' },
] }));



function chartBlock(ctx, cfg, states) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const views = IDS.filter((id) => cfg[id]).map((id) => {
    const st = states[id], s = pnlSeries(id, { file: path.join(ctx.bridgeDir, 'bybit-equity.jsonl'), dir: ctx.bridgeDir, now: ctx.now(), extra: st?.acct?.pnl ?? [] });
    
    
    
    const px = { ...s.px, ...pricesHeld(st?.acct) };
    const live = st?.acct && st.at && s.hold ? [[st.at, r2((vsHold(st.acct.equity, s.hold, px) - s.start) / (px.USDT || 1))]] : [];
    
    return { key: id, label: ACCOUNTS[id].name, since: s.since,
      series: [{ key: 'equity', label: '她的盈虧（跟放著不動比）', points: withTrades([...s.equity, ...live], s.trades.map((t) => [t[0], t[2]])) }],
      marks: s.trades.map(([at, symbol, pnl]) => [at, symbol ? `平倉 ${symbol}` : '平倉', pnl]) };
  });
  return { type: 'chart', tab: '總覽', title: '總盈虧（USDT）', unit: 'USDT', views, ranges: [['1d', '1 天', DAY], ['7d', '7 天', 7 * DAY], ['30d', '30 天', 30 * DAY], ['all', '全部', 0]], marksLabel: '平倉',
    empty: views.length ? '還沒有資料：她的程式每 15 分鐘記一次總資產和帳戶裡的幣（重開她之後開始記），平倉紀錄會往回補到兩年前。' : '還沒接上 Bybit：先到「金鑰」分頁貼金鑰。',
    
    flat: '這段時間沒有賺賠。',
    note: '她的盈虧＝現在的總資產，減掉「她什麼都沒做」的話帳戶會值多少（第一筆記錄時帳戶裡的幣、加上之後你轉進轉出的，用現在的價格算）：帳戶裡本來就有的幣（例如模擬帳戶送的 BTC、ETH）漲跌、你轉進轉出的都不算她的；她買賣現貨和合約的賺賠、手續費、資金費都算，賣掉本來的幣之後它再漲，少賺的也算。線上的點是每一筆 USDT 永續平倉（綠的賺、紅的賠，滑過去看是哪個幣、多少）。她的程式每 15 分鐘記一次總資產，兩次中間有平倉的，照平倉時間畫那一筆；最後一點是工作台每 15 秒查到的。從她的程式開始記帳戶裡的幣那一刻算起，之前的平倉不算（例如真帳戶你自己以前的交易）；選的那段時間從 0 算起。Bybit 的總資產是美元，照 USDT 的價換成 USDT。' };
}



function learnBlocks(ctx, states) {
  const st = readStrategy(path.join(ctx.bridgeDir, 'bybit-strategy.json')), js = readJournal(path.join(ctx.bridgeDir, 'bybit-journal.jsonl')).reverse();
  const extra = Object.fromEntries(IDS.filter((id) => states[id]?.acct).map((id) => [id, states[id].acct.pnl]));
  const rs = tradeRecords({ logFile: logFile(ctx), dir: ctx.bridgeDir, extra }).reverse();
  const dur = (ms) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} 分鐘` : ms < DAY ? `${(ms / 3_600_000).toFixed(1)} 小時` : `${(ms / DAY).toFixed(1)} 天`);
  
  const hs = readHindsight(ctx.bridgeDir).reverse(), pct = (x) => (x === undefined || x === null ? '—' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`);
  const result = (h) => ({ tp: `先碰到止盈（約 ${dur(h.hitAt - h.entryAt)}後）`, sl: `先碰到止損（約 ${dur(h.hitAt - h.entryAt)}後）`, same: '同一根 K 線分不出先後', none: h.tp || h.sl ? '都沒碰到' : '沒帶止盈止損', nofill: '限價沒到', nodata: '算不出來' })[h.hit] ?? '—';
  return [
    { type: 'text', tab: '她的交易', title: st ? `她現在的策略（${when(st.at)} 寫的，第 ${st.old.length + 1} 版）` : '她現在的策略', text: st?.text ?? '她還沒寫過策略。' },
    { type: 'list', tab: '她的交易', title: '策略的舊版', empty: '還沒有舊版。', items: (st?.old ?? []).map((v, i) => ({ key: String(v.at), title: `第 ${st.old.length - i} 版`, meta: when(v.at), text: v.text })) },
    { type: 'list', tab: '她的交易', title: '交易日記', empty: '她還沒寫過交易日記。', items: js.map((j) => ({ key: String(j.at), title: when(j.at), meta: String(j.where ?? ''), text: j.text })) },
    
    { type: 'table', tab: '她的交易', title: '交易紀錄（她的依據 → 結果）', head: ['平倉時間', '帳戶', '交易對', '方向', '槓桿', '開倉', '她的依據', '平倉價', '盈虧', '手續費（已扣）', 'R', '拿多久', '怎麼平的'], empty: '還沒有平倉過的交易。',
      rows: rs.map((r) => [when(r.closeAt), ACCOUNTS[r.account]?.name ?? r.account, r.symbol, r.side || '—', r.lev ? `${plain(r.lev)} 倍` : '—', r.openPx ? `${plain(r.openPx)}（${when(r.openAt ?? r.closeAt)}）` : '對不到', r.reason || '—', r.closePx ? plain(r.closePx) : '—', signed(r.pnl), r.fee === null ? '—' : usd(r.fee), r.r === null ? '—' : `${r.r > 0 ? '+' : ''}${r.r}`, r.holdMs !== null ? dur(r.holdMs) : '—', r.how]) },
    { type: 'table', tab: '她的交易', title: '事後驗證（她下過的單滿 24 小時後，照她下單時寫的方向、限價、止盈止損看之後 24 小時的 5 分鐘 K 線；不管後來撤沒撤、平沒平；手續費、滑價沒算）', head: ['下單時間', '帳戶', '交易對', '方向', '限價', '止盈', '止損', '送出了嗎', '結果', '碰到前最順', '碰到前最逆', '24 小時後'], empty: '還沒有算好的（下單滿 24 小時後，她的程式每 15 分鐘算一次）。',
      rows: hs.map((h) => [when(h.at), ACCOUNTS[h.account]?.name ?? h.account, h.symbol, h.kind === 'spot' ? '買' : h.side === 'buy' ? '多' : '空', h.type === 'limit' ? plain(h.price) : '市價', h.tp ? plain(h.tp) : '—', h.sl ? plain(h.sl) : '—', h.ok ? '送出了' : `沒送出：${h.why}`, result(h), pct(h.best), pct(h.worst), h.hit === 'none' ? pct(h.end) : '—']) },
  ];
}


const rowsOf = (states, pick) => IDS.flatMap((id) => (states[id]?.acct ? pick(states[id].acct).map((r) => [ACCOUNTS[id].name, ...r]) : []));





export function orderCells(o, { mine = isHers(o.link) } = {}) {
  const x = orderParts(o);
  return [`${o.kind === 'spot' ? '現貨' : '永續'}・${x.kind}`, o.symbol, SIDE[o.side] ?? o.side, `${x.how}${x.after}`, x.amount, x.filled, mine ? '她' : '不是她', when(o.at)];
}

function orderRows(id, a, rows) {
  const herPos = new Set(a.positions.filter((p) => openedAt(id, p, rows)).map((p) => p.symbol));
  return a.orders.map((o) => [ACCOUNTS[id].name, ...orderCells(o, { mine: isHers(o.link) || (o.kind === 'perp' && /TakeProfit|StopLoss/.test(o.stop) && herPos.has(o.symbol)) })]);
}

const tpslOf = (p) => (p.tp || p.sl ? `止盈 ${p.tp ? plain(p.tp) : '沒設'}／止損 ${p.sl ? plain(p.sl) : '沒設'}` : '沒設');

function tradingNow(states, rows) {
  const out = IDS.flatMap((id) => {
    const a = states[id]?.acct, name = ACCOUNTS[id].name;
    if (!a) return [];
    const where = name.replace('帳戶', ''); 
    return [...a.positions.filter((p) => openedAt(id, p, rows)).map((p) => `${p.symbol} ${p.side === 'Buy' ? '多' : '空'}・${where}`),
      ...a.orders.filter((o) => isHers(o.link) && !o.stop).map((o) => `${o.symbol} 掛單・${where}`)];
  });
  return out.filter((x, i) => out.indexOf(x) === i);
}

export const inUsdt = (r, text) => (orderOf(r).avg > 0 ? usdtText(text, orderOf(r).avg) : String(text ?? ''));


export async function stopFor(ctx, id, { cfg = liveConfig(ctx)[id], fetchFn, wait } = {}) {
  const s = seen.get(id), sig = cfg ? `${cfg.base}|${cfg.key}` : '';
  const client = s?.sig === sig && s.client ? s.client : cfg ? makeClient(cfg, { fetchFn, now: ctx.now }) : null;
  const r = await stopAll(id, { cfg, client, controlsFile: controlsFile(ctx), logFile: logFile(ctx), now: ctx.now, ...(wait ? { wait } : {}) });
  if (s) s.at = 0; 
  return r;
}

export default {
  id: 'bybit', title: 'Bybit：真帳戶和模擬帳戶，她能不能下單、上限、一鍵收手', order: 27,
  actions: [
    { id: 'switch', label: '她能不能下單', run: (ctx, { account, on } = {}) => {
      if (!ACCOUNTS[account]) return { ok: false, note: '沒有這個帳戶。' };
      const r = setControls(account, { on: on === true }, controlsFile(ctx));
      if (!r.ok) return r;
      const c = r.controls, name = ACCOUNTS[account].name;
      return { ok: true, note: c.on ? `${name}：她可以下單了${c.perOrder > 0 && c.total > 0 ? '' : '（不過上限是 0：先在「上限」填數字，她才下得了單）'}。` : `${name}：她不能下單了（只能看）。` };
    } },
    ...IDS.map((id) => ({ id: `limits-${id}`, label: `${ACCOUNTS[id].name}的上限`, run: (ctx, { values } = {}) => {
      const r = setControls(id, { perOrder: Number(values?.perOrder), total: Number(values?.total), leverage: Number(values?.leverage) }, controlsFile(ctx));
      return r.ok ? { ok: true, note: `${ACCOUNTS[id].name}的上限存好了：每筆最多 ${usd(r.controls.perOrder)} USDT、總共最多 ${usd(r.controls.total)} USDT、槓桿最多 ${plain(r.controls.leverage)} 倍（她下一單就照新的）。` } : r;
    } })),
    ...IDS.map((id) => ({ id: `keys-${id}`, label: `${ACCOUNTS[id].name}的金鑰`, run: (ctx, { values } = {}) => saveKeys(ctx, id, values) })),
    ...IDS.map((id) => ({ id: `stop-${id}`, label: `${ACCOUNTS[id].name}一鍵收手`, tone: 'danger', confirm: `${ACCOUNTS[id].name}一鍵收手：關掉她在${ACCOUNTS[id].name}下單、撤掉全部掛單、市價平掉全部 USDT 永續倉位（現貨的幣不賣）。確定嗎？`, run: (ctx) => stopFor(ctx, id) })),
  ],
  
  async data(ctx, { cfg = liveConfig(ctx), fetchFn } = {}) {
    for (const id of IDS) refresh(id, cfg[id], { fetchFn, now: ctx.now });
    const states = Object.fromEntries(IDS.map((id) => [id, cfg[id] ? seen.get(id) : null]));
    const controls = readControls(controlsFile(ctx));
    const logRows = IDS.some((id) => states[id]?.acct) ? readLogRows(logFile(ctx)) : []; 
    
    return {
      
      
      summary: [...IDS.filter((id) => states[id]?.acct).map((id) => ({ label: `Bybit ${ACCOUNTS[id].name}`, value: `${usd(states[id].acct.equity)} USD` })), ...((t) => (t.length ? [{ label: '她正在交易', value: t.join('、') }] : []))(tradingNow(states, logRows))],
      blocks: [
        { type: 'cards', tab: '總覽', title: '帳戶', items: IDS.flatMap((id) => accountCards(id, states[id], cfg[id])) },
        chartBlock(ctx, cfg, states),
        { type: 'table', tab: '持倉與掛單', title: '持倉（USDT 永續）', head: ['帳戶', '交易對', '方向', '金額（USDT）', '開倉價', '標記價', '未實現盈虧', '槓桿', '止盈／止損', '強平價'], empty: '沒有 USDT 永續倉位。',
          rows: rowsOf(states, (a) => a.positions.map((p) => [p.symbol, p.side === 'Buy' ? '多' : '空', usd(p.value || p.size * p.entry), plain(p.entry), plain(p.mark), signed(p.upl), `${plain(p.leverage)} 倍`, tpslOf(p), p.liq ? plain(p.liq) : '—'])) },
        { type: 'table', tab: '持倉與掛單', title: '現貨', head: ['帳戶', '幣', '數量', '約值（USD）', '掛單鎖住'], empty: '沒有。',
          rows: rowsOf(states, (a) => [...a.coins].sort((x, y) => y.usd - x.usd).map((c) => [c.coin, plain(c.qty), usd(c.usd), c.locked ? plain(c.locked) : '—'])) },
        { type: 'table', tab: '持倉與掛單', title: '掛單（止盈止損單寫出什麼價格觸發）', head: ['帳戶', '種類', '交易對', '方向', '價格／什麼時候觸發', '金額（USDT）', '已成交（USDT）', '誰下的', '時間'], empty: '沒有掛單。',
          rows: IDS.flatMap((id) => (states[id]?.acct ? orderRows(id, states[id].acct, logRows) : [])) },
        { type: 'table', tab: '最近平倉', title: '盈虧（最近 7 天平倉）', head: ['帳戶', '交易對', '金額（USDT）', '開倉均價', '平倉均價', '盈虧', '時間'], empty: '最近 7 天沒有平倉。',
          rows: rowsOf(states, (a) => a.pnl.map((r) => [r.symbol, usd(r.qty * r.entry), plain(r.entry), plain(r.exit), signed(r.pnl), when(r.at)])) },
        ...learnBlocks(ctx, states),
        controlBlock(controls, states, cfg),
        ...limitForms(controls),
        ...keyForms(cfg),
        { type: 'table', tab: '紀錄', title: '紀錄（她做過的、一鍵收手）', head: ['時間', '帳戶', '誰', '做什麼', '結果'], empty: '她還沒動過手。',
          rows: ctx.readTail(logFile(ctx), 20).reverse().map((r) => [when(r.at), ACCOUNTS[r.account]?.name ?? String(r.account), String(r.who ?? ''), `${r.act}：${inUsdt(r, r.what)}`, `${r.ok ? '' : '沒做成：'}${inUsdt(r, r.note)}`]) },
      ],
    };
  },
};
