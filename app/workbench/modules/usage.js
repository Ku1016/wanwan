





import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GPT, GPT_LEDGER } from '../../dsh-bridge/lib/gpt.js';
import { billingSnapshot, billBlocks } from '../billing.js';
import { CLAUDE_LEDGER } from '../../dsh-bridge/lib/claude.js';
import { fetchBalance, GEMINI, GEMINI_LEDGER, GEMINI_MODELS } from '../../dsh-bridge/lib/mind.js';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';


export const DSH_USAGE_FILE = path.join(os.homedir(), '.dsh', '.dshw-usage.json');




export const PRICE = { cached: [0.02, 0.04], input: [1, 2], output: [4, 8] };


export const BALANCE = { everyMs: 15_000, keepMs: 15 * 60_000 };


export function isPeak(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay(), h = d.getUTCHours();
  return day >= 1 && day <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}

export function costOf(u, ms) {
  const k = isPeak(ms) ? 1 : 0;
  return ((u.inputTokens ?? 0) * PRICE.input[k] + (u.cacheReadTokens ?? 0) * PRICE.cached[k] + (u.outputTokens ?? 0) * PRICE.output[k]) / 1e6;
}


export const GEMINI_PRICE = { cached: 0.075, input: 0.75, output: 3.75, doubleFrom: Date.parse('2027-01-01T00:00:00Z') };

export const geminiCost = (u, ms) => ((u.inputTokens ?? 0) * GEMINI_PRICE.input + (u.cacheReadTokens ?? 0) * GEMINI_PRICE.cached + (u.outputTokens ?? 0) * GEMINI_PRICE.output) / 1e6 * (ms >= GEMINI_PRICE.doubleFrom ? 2 : 1);



export const CLAUDE_PRICE = {
  'claude-sonnet-5-5': { input: 2, write: 2.5, write1h: 4, cached: 0.1, output: 10 },
  'claude-sonnet-5': { input: 2, write: 2.5, write1h: 4, cached: 0.2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, write: 0.125, write1h: 0.2, cached: 0.01, output: 0.5, long: { over: 100_000, input: 0.5, write: 0.625, write1h: 1, cached: 0.05, output: 2.5 } },
};

const claudePriceText = (({ 'claude-sonnet-5-5': s, 'claude-haiku-5-5': h }) => `Sonnet 5.5 輸入 $${s.input}、快取寫 $${s.write}、快取讀 $${s.cached}、輸出含思考 $${s.output}；Haiku 5.5 輸入 $${h.input}、快取寫 $${h.write}、快取讀 $${h.cached}、輸出含思考 $${h.output}，那一次送進去超過 ${h.long.over / 10_000} 萬詞元整次照 $${h.long.input}、$${h.long.output} 那一檔`)(CLAUDE_PRICE);

export const claudeCost = (r) => {
  const base = CLAUDE_PRICE[r.model] ?? CLAUDE_PRICE[/haiku/i.test(r.model ?? '') ? 'claude-haiku-5-5' : 'claude-sonnet-5-5'];
  const p = base.long && (r.in ?? 0) + (r.write ?? 0) + (r.cached ?? 0) > base.long.over ? base.long : base;
  return ((r.in ?? 0) * p.input + Math.max(0, (r.write ?? 0) - (r.write1h ?? 0)) * p.write + (r.write1h ?? 0) * p.write1h + (r.cached ?? 0) * p.cached + (r.out ?? 0) * p.output) / 1e6;
};

export function gptCost({in:input=0,cached=0,write=0,write12h=0,out=0}) {
  const long=input+cached+write>272000;
  return ((input*8+cached*0.4+Math.max(0,write-write12h)*10+write12h*20)*(long?2:1)+out*(long?60:40))/1e6;
}


const dayOf = (ms) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
const money = (x) => `¥${x < 0.01 ? x.toFixed(4) : x.toFixed(2)}`;
const usd = (x) => `$${x < 0.01 ? x.toFixed(4) : x.toFixed(2)}`;
const ntd = (x) => `NT$${x < 0.01 ? x.toFixed(4) : x.toFixed(2)}`;
const aboutNtd = (x) => `約 NT$${Math.round(x).toLocaleString('en-US')}`;





export const FX = { url: 'https://open.er-api.com/v6/latest/USD', everyMs: 24 * 3600_000, retryMs: 3600_000, timeoutMs: 10_000, file: 'fx.json', fallback: { usd: 33.01, cny: 4.94, at: Date.parse('2026-12-06T08:00:00+08:00') } };

export function fxOf(j) {
  const usd = Number(j?.rates?.TWD), cny = usd / Number(j?.rates?.CNY), at = Number(j?.time_last_update_unix) * 1000 || 0;
  return j?.result === 'success' && usd > 20 && usd < 60 && cny > 2 && cny < 10 ? { usd, cny, at } : null;
}

export function fxRead(dir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir, FX.file), 'utf8')); if (j.usd > 0 && j.cny > 0) return j; } catch { /* 公開版省略內部註記 */ }
  return { ...FX.fallback, fallback: true };
}


const fxTries = new Map(); 
export function fxRefresh(dir, { fetchFn = fetch, now = Date.now() } = {}) {
  const file = path.join(dir, FX.file), t = fxTries.get(file) ?? fxTries.set(file, { at: 0, busy: null, error: '' }).get(file);
  if (t.busy || now - (fxRead(dir).got ?? 0) < FX.everyMs || now - t.at < FX.retryMs) return undefined;
  t.at = now;
  t.busy = Promise.resolve().then(() => fetchFn(FX.url, { signal: AbortSignal.timeout(FX.timeoutMs) }))
    .then((r) => { if (!r.ok) throw new Error(`匯率那邊回 ${r.status}`); return r.json(); })
    .then((j) => { const fx = fxOf(j); if (!fx) throw new Error('匯率讀到的數字不對'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...fx, at: fx.at || now, got: now })); t.error = ''; })
    .catch((err) => { t.error = String(err?.message ?? err).slice(0, 120); })
    .finally(() => { t.busy = null; });
  return t.busy;
}

const fxText = (fx, error) => `${dayOf(fx.at).slice(5)} 的匯率（1 美元 = ${fx.usd.toFixed(2)}、1 人民幣 = ${fx.cny.toFixed(2)} 台幣${fx.fallback ? '；還沒讀到過，先用程式裡寫的' : ''}）${error ? `；剛剛沒讀成：${error}` : ''}`;
const num = (n) => Math.round(n).toLocaleString('en-US');
const ZERO = () => ({ calls: 0, input: 0, cached: 0, output: 0, cost: 0, gCalls: 0, gUsd: 0 });


function* individualCalls(events) {
  for (const e of events) {
    const calls=e.type==='assistant/message' && e.data?.usage?.calls;
    if (Array.isArray(calls) && calls.length) {
      for (const usage of calls) yield {time:e.time,type:e.type,data:{usage}};
    } else yield e;
  }
}


export function byDay(events) {
  const days = new Map();
  for (const e of individualCalls(events)) {
    const u = e.type === 'assistant/message' ? e.data?.usage : null;
    if (!u || !Number.isFinite(e.time)) continue;
    const d = days.get(dayOf(e.time)) ?? days.set(dayOf(e.time), ZERO()).get(dayOf(e.time));
    if (/gemini/i.test(u.model ?? '')) { d.gCalls += 1; d.gUsd += geminiCost(u, e.time); continue; }
    if (u.model && !/deepseek/i.test(u.model)) continue; 
    d.calls += 1; d.input += u.inputTokens ?? 0; d.cached += u.cacheReadTokens ?? 0; d.output += u.outputTokens ?? 0; d.cost += costOf(u, e.time);
  }
  return days;
}

const addDays = (into, from) => {
  for (const [k, v] of from) { const d = into.get(k) ?? into.set(k, ZERO()).get(k); for (const f of Object.keys(v)) d[f] += v[f]; }
  return into;
};



export function officialByDay(rows) {
  const days = new Map();
  for (let i = 1; i < rows.length; i += 1) {
    const d = dayOf(rows[i].at);
    if ((rows[i-1].currency??'CNY')!=='CNY' || (rows[i].currency??'CNY')!=='CNY') continue;
    days.set(d, (days.get(d) ?? 0) + Math.max(0, rows[i - 1].total - rows[i].total));
  }
  return days;
}



const readers = new Map();
export function readNew(file) {
  let size;
  try { size = fs.statSync(file).size; } catch { readers.delete(file); return { rows: [], fresh: true, pending: null, missing: true }; }
  const fd = fs.openSync(file, 'r');
  try {
    const headBuf = Buffer.alloc(Math.min(64, size));
    fs.readSync(fd, headBuf, 0, headBuf.length, 0);
    const head = headBuf.toString('latin1');
    let r = readers.get(file), fresh = false;
    if (!r || size < r.offset || r.head !== head) { r = { offset: 0, head }; readers.set(file, r); fresh = true; }
    if (size === r.offset) return { rows: [], fresh, pending: null };
    const buf = Buffer.allocUnsafe(size - r.offset);
    fs.readSync(fd, buf, 0, buf.length, r.offset);
    const end = buf.lastIndexOf(10) + 1; 
    r.offset += end;
    const parse = (text) => text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    return { rows: parse(buf.subarray(0, end).toString('utf8')), fresh, pending: parse(buf.subarray(end).toString('utf8'))[0] ?? null };
  } finally { fs.closeSync(fd); }
}


const geminiRows = (events) => Array.from(individualCalls(events)).flatMap((e) => { const u = e.type === 'assistant/message' ? e.data?.usage : null; return u && /gemini/i.test(u.model ?? '') ? [{ t: e.time, usd: geminiCost(u, e.time), model: u.model, input: u.inputTokens ?? 0, cached: u.cacheReadTokens ?? 0, output:u.outputTokens??0 }] : []; });

const tallies = new Map();
function eventDays(file) {
  const { rows, fresh, pending, missing } = readNew(file);
  if (missing) { tallies.delete(file); return { maps: [], gem: [] }; }
  let t = tallies.get(file);
  if (!t || fresh) { t = { days: new Map(), gem: [] }; tallies.set(file, t); }
  addDays(t.days, byDay(rows));
  for (const g of geminiRows(rows)) t.gem.push(g);
  return pending ? { maps: [t.days, byDay([pending])], gem: [...t.gem, ...geminiRows([pending])] } : { maps: [t.days], gem: t.gem };
}



const ledgers = new Map();
function ledgerOf(file, cost = (r) => geminiCost({ inputTokens: r.in, cacheReadTokens: r.cached, outputTokens: r.out }, r.at)) {
  const { rows, fresh, pending, missing } = readNew(file);
  if (missing) { ledgers.delete(file); return []; }
  let l = ledgers.get(file);
  if (!l || fresh) { l = []; ledgers.set(file, l); }
  const row = (r) => {
    const known=!r.model || (cost===gptCost ? r.model===GPT.model :
      cost===claudeCost ? Object.hasOwn(CLAUDE_PRICE,r.model) : Object.values(GEMINI_MODELS).some(m=>m.model===r.model));
    const missing=!known || Boolean(r.missing) || ![r.in,r.write,r.cached,r.out].some(n=>Number.isFinite(n)&&n>0);
    return { t:r.at,usd:missing?0:cost(r),model:r.model,stage:r.stage,failed:Boolean(r.failed),missing,output:Number(r.out)||0,thinking:Number(r.thinking)||0,write:Number(r.write)||0,
    input: (Number(r.in)||0) + (Number(r.write)||0), cached: Number(r.cached)||0, native: r.native, media: r.media };
  };
  for (const r of rows) if (Number.isFinite(r.at)) l.push(row(r));
  return pending && Number.isFinite(pending.at) ? [...l, row(pending)] : l;
}




export const GEMINI_BALANCE = { file: 'gemini-balance.json', max: 1_000_000 };

export function geminiBase(dir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir, GEMINI_BALANCE.file), 'utf8')); return Number.isFinite(j.twd) && j.twd >= 0 && j.at > 0 ? j : null; } catch { return null; }
}

export function saveGeminiBalance(ctx, values = {}) {
  const twd = Number(String(values?.twd ?? '').replace(/NT\$|[,\s元台幣$]/gi, ''));
  if (!String(values?.twd ?? '').trim() || !Number.isFinite(twd) || twd < 0 || twd > GEMINI_BALANCE.max) return { ok: false, note: '要填 AI Studio 帳單頁上看到的餘額（台幣，數字就好，例如 273 或 NT$273.50）。' };
  const at = ctx.now();
  fs.mkdirSync(ctx.bridgeDir, { recursive: true });
  const previous=geminiBase(ctx.bridgeDir);
  const prior=previous && previous.at<at && twd<=previous.twd ? {at:previous.at,twd:previous.twd} : undefined;
  fs.writeFileSync(path.join(ctx.bridgeDir, GEMINI_BALANCE.file), JSON.stringify({ twd, at, prior }));
  return { ok: true, note: `記下了：NT$${twd.toFixed(2)}，從現在起照記到的 Gemini 花費往下扣。` };
}





export const CLAUDE_CREDIT = { monthly: 200, file: 'claude-credit.json', max: 10_000 };

export function claudeCredit(dir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(dir, CLAUDE_CREDIT.file), 'utf8')); return Number.isFinite(j.usd) && j.usd >= 0 && j.at > 0 ? j : null; } catch { return null; }
}

export function saveClaudeCredit(ctx, values = {}) {
  const raw = String(values?.usd ?? '').trim(), usd = Number(raw.replace(/US\$|[$,\s美元]/gi, ''));
  if (!raw || !Number.isFinite(usd) || usd < 0 || usd > CLAUDE_CREDIT.max) return { ok: false, note: '要填 Claude Console 帳單頁「Promotional credits」上看到的剩餘（美元，數字就好，例如 187.5）。' };
  const day = String(values?.until ?? '').trim(), m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(day);
  const until = m ? Date.parse(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T00:00:00+08:00`) : 0;
  if (day && !(until > 0)) return { ok: false, note: '到期日要寫成 2027-01-09 這樣（Console 上寫的那天）；不知道可以先空著。' };
  fs.mkdirSync(ctx.bridgeDir, { recursive: true });
  fs.writeFileSync(path.join(ctx.bridgeDir, CLAUDE_CREDIT.file), JSON.stringify({ usd, until, at: ctx.now() }));
  return { ok: true, note: `記下了：剩 $${usd.toFixed(2)}${until ? `、${dayOf(until)} 到期（到期後回到 ${CLAUDE_CREDIT.monthly} 美元重算）` : ''}，從現在起照記到的 Claude 花費往下扣。` };
}



export function claudePeriod(credit, firstAt, now) {
  let p = credit ? { usd: credit.usd, at: credit.at, until: credit.until || 0, filled: true } : firstAt < Infinity ? { usd: CLAUDE_CREDIT.monthly, at: firstAt, until: 0, filled: false } : null;
  while (p?.until && now >= p.until) { const d = new Date(p.until); d.setUTCMonth(d.getUTCMonth() + 1); p = { usd: CLAUDE_CREDIT.monthly, at: p.until, until: d.getTime(), filled: true }; }
  return p;
}


const balances = new Map();

const addBalance = (b, r) => {
  if (!Number.isFinite(r.total) || !r.at) return;
  const d = dayOf(r.at);
  if (!b.from.has(d)) b.from.set(d, b.last && dayOf(b.last.at) !== d ? b.last.at : r.at);
  if (b.last && (b.last.currency??'CNY')==='CNY' && (r.currency??'CNY')==='CNY' && b.last.at<=r.at) b.days.set(d, (b.days.get(d) ?? 0) + Math.max(0, b.last.total - r.total));
  b.lastAt.set(d, r.at);
  b.last = r;
};
function balanceOf(file) {
  const { rows, fresh, pending, missing } = readNew(file);
  if (missing) { balances.delete(file); return { last: null, days: new Map(), lastAt: new Map(), from: new Map() }; }
  let b = balances.get(file);
  if (!b || fresh) { b = { last: null, days: new Map(), lastAt: new Map(), from: new Map() }; balances.set(file, b); }
  for (const r of rows) addBalance(b, r);
  if (!pending) return b;
  
  const view = { last: b.last, days: new Map(b.days), lastAt: new Map(b.lastAt), from: new Map(b.from) };
  addBalance(view, pending);
  return view;
}




const checks = new Map();
export function checkBalance(file, last, opts = {}, now = Date.now()) {
  const c = checks.get(file) ?? checks.set(file, { at: 0, row: null, busy: null, error: '' }).get(file);
  if (c.busy || now - Math.max(c.at, last?.at ?? 0) < BALANCE.everyMs) return undefined;
  c.at = now;
  c.busy = fetchBalance(opts).then((row) => {
    c.row = row;
    c.error = '';
    if (!last || row.currency !== last.currency || row.total !== last.total || row.at - last.at >= BALANCE.keepMs) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(row)}\n`); }
  }).catch((err) => { c.error = String(err?.message ?? err).slice(0, 120); }).finally(() => { c.busy = null; });
  return c.busy;
}



export function dshDays(file = DSH_USAGE_FILE) {
  try {
    const acc = JSON.parse(fs.readFileSync(file, 'utf8')).accounting;
    const book = acc?.books?.[acc.active];
    if (book?.currency && book.currency!=='CNY') return new Map();
    const days = book?.days ?? {};
    return new Map(Object.values(days).filter((d) => d?.day && Number.isFinite(d.debitUnits)).map((d) => [d.day, { yuan: d.debitUnits / 1e8, lastAt: d.lastAt }]));
  } catch { return new Map(); }
}


function cacheRow(name, {input, cached, native, media}) {
  const total = input + cached;
  const share = total ? (100 * cached / total).toFixed(2) + '%' : '—';
  const detail = native ? `原生 ${num(native)} 次，${media == null ? '未回報媒體分項' : '已回報媒體 ' + num(media) + ' 詞元'}` : '—';
  return [name, num(total), num(cached), share, detail];
}


function cacheCounts() {
  const totals = {input:0, cached:0, native:0};
  const add = r => {
    totals.input += r.input;
    totals.cached += r.cached;
    if (r.native) totals.native++;
    if (Number.isFinite(r.media)) totals.media = (totals.media ?? 0) + r.media;
  };
  return {totals, add};
}


function estimateText(value,missing,total) {
  if (!missing) return value;
  return missing===total ? '—（用量或單價不全）' : value+'（不全）';
}


function requestDetails(gpt, gemini, start, now) {
  const rows=[]
  
  function add(name, ledger, stages) {
    const groups = new Map()
    for (const r of ledger) {
      if (!(r.t>=start && r.t<=now)) continue
      const id = typeof r.stage==='string' && Object.hasOwn(stages,r.stage) ? r.stage : 'unknown'
      const group = groups.get(id) ?? {calls:0,total:0,cached:0,write:0,out:0,missing:0,usd:0}
      group.calls++
      group.total+=(r.input??0)+(r.cached??0)
      group.cached+=r.cached??0
      group.write+=r.write??0
      group.out+=r.output??0
      if (r.missing) group.missing++
      else group.usd+=r.usd
      groups.set(id,group)
    }
    for (const [id,label] of Object.entries({...stages,unknown:'未分類'})) {
      const g=groups.get(id)
      if (!g) continue
      rows.push([name+' '+label,num(g.calls),num(g.total),num(g.cached),name==='GPT'?num(g.write):'—',num(g.out),
        g.total?(100*g.cached/g.total).toFixed(2)+'%':'—',estimateText(g.usd.toFixed(6),g.missing,g.calls)])
    }
  }
  add('GPT',gpt,{plan:'首輪規劃',follow:'後續規劃',speak:'寫稿'})
  add('Gemini',gemini,{attachment:'含附件',continuation:'同輪後續文字'})
  return {type:'table',tab:'總覽',title:'今天請求明細',head:['用途','次數','總輸入','快取讀取','快取寫入','輸出','命中率','估算美元'],rows}
}


function spendSeries(start,now,fx,days,official,ledgers) {
  const series={};
  for (const [id,name,unit] of [['deepseek','DeepSeek','CNY'],['gemini','Gemini','TWD'],['claude','Claude','USD'],['gpt','GPT','USD']]) {
    const rows=Array.from({length:14},(_,i)=>({day:dayOf(start-(13-i)*86400000),v:0,calls:0,input:0,cached:0,output:0,failed:0,missing:0,write:0,thinking:0}));
    series[id]={name,unit,days:rows};
    if (id==='deepseek') {
      for (const row of rows) {
        const d=days.get(row.day), o=official(row.day);
        if (d) Object.assign(row,{calls:d.calls,input:d.input,cached:d.cached,output:d.output});
        row.estimate=d?.cost??0;
        if (o) row.wallet=o.yuan;
        row.v=row.wallet??row.estimate;
      }
      continue;
    }
    for (const r of ledgers[id]) {
      if (r.t<start-13*86400000 || r.t>now) continue;
      const row=rows[13+Math.floor((r.t-start)/86400000)];
      row.calls++;
      if (r.failed) row.failed++;
      if (r.missing) row.missing++;
      else row.v+=r.usd;
      for (const k of ['input','cached','output','write','thinking']) row[k]+=r[k]??0;
    }
    for (const r of rows) {
      if (r.missing && r.missing===r.calls) r.v=null;
      else if (id==='gemini') { r.usd=r.v; r.v*=fx.usd; }
    }
  }
  return series;
}

export default {
  id: 'usage', title: '用量和花費', order: 30,
  
  
  async data(ctx, { dshUsageFile = DSH_USAGE_FILE, live = ctx.bridgeDir === BRIDGE_DIR, balanceOpts = {}, fxLive = ctx.bridgeDir === BRIDGE_DIR, fxOpts = {} } = {}) {
    const now = ctx.now(), today = dayOf(now), hhmm = (ms) => new Date(ms + 8 * 3600_000).toISOString().slice(11, 16);
    const days = new Map(), evGem = [];
    for (const f of ['mind-events.jsonl', 'group-events.jsonl', 'friend-events.jsonl']) { const e = eventDays(path.join(ctx.bridgeDir, f)); for (const m of e.maps) addDays(days, m); for (const g of e.gem) evGem.push(g); }
    const mine = days.get(today) ?? ZERO();
    
    const led = ledgerOf(path.join(ctx.bridgeDir, path.basename(GEMINI_LEDGER))), ledFrom = led.reduce((t,r)=>Math.min(t,r.t),Infinity);
    
    const start = Date.parse(`${today}T00:00:00+08:00`);
    const google = cacheCounts(), anthropic = cacheCounts(), openai=cacheCounts();
    const gp=ledgerOf(path.join(ctx.bridgeDir,path.basename(GPT_LEDGER)),gptCost);
    for (const r of gp) if (r.t>=start && r.t<=now) openai.add(r);
    const gem=evGem.filter(r=>r.t<ledFrom).concat(led);
    const gemSince = (from, cache, until=now) => {
      let n = 0, usd = 0, missing = 0;
      const models = new Map();
      const add = g => {
        n++; usd += g.usd; if (g.missing) missing++;
        const m = g.model || GEMINI.model;
        models.set(m, (models.get(m) ?? 0) + 1);
        if (cache && g.t <= now) cache.add(g);
      };
      for (const g of gem) if (g.t>=from && g.t<=until) add(g);
      return { n, usd, models, missing };
    };
    const gToday = gemSince(start, google), base = geminiBase(ctx.bridgeDir), spent = base ? gemSince(base.at) : null;
    const all = [...days.values()].reduce((a, d) => ({ calls: a.calls + d.calls, cost: a.cost + d.cost }), { calls: 0, cost: 0 });
    const balFile = path.join(ctx.bridgeDir, 'balance.jsonl'), bal = balanceOf(balFile);
    if (live) checkBalance(balFile, bal.last, balanceOpts, now);
    
    const c = checks.get(balFile), last = c?.row && c.row.at > (bal.last?.at ?? 0) ? c.row : bal.last;
    
    if (fxLive) fxRefresh(ctx.bridgeDir, { now, ...fxOpts });
    const fx = fxRead(ctx.bridgeDir), fxNote = fxText(fx, fxTries.get(path.join(ctx.bridgeDir, FX.file))?.error);
    const walletMoney=last?.currency==='USD'?usd:money;
    const balText = last ? `${walletMoney(last.total)} ${last.currency === 'USD' ? '美元' : '人民幣'}` : '', balTwd = last ? last.total * (last.currency === 'USD' ? fx.usd : fx.cny) : 0;
    const gTwd = gToday.usd * fx.usd, left = base ? base.twd - spent.usd * fx.usd : 0, leftText = estimateText(left > 0 ? aboutNtd(left) : '可能用完了',spent?.missing,spent?.n);
    
    const cl = ledgerOf(path.join(ctx.bridgeDir, path.basename(CLAUDE_LEDGER)), claudeCost), credit = claudeCredit(ctx.bridgeDir), period = claudePeriod(credit, cl.reduce((t,r)=>r.t<=now?Math.min(t,r.t):t,Infinity), now);
    for (const r of cl) if (r.t >= start && r.t <= now) anthropic.add(r);
    let cMissing=0, cTotal=0, cCost=0;
    if (period) for (const r of cl) if (r.t>=period.at && r.t<=now) {
      cTotal++;
      if (r.missing) cMissing++;
      else cCost+=r.usd;
    }
    const cLeft = period ? period.usd - cCost : 0, cUsed = Math.max(0, CLAUDE_CREDIT.monthly - cLeft), cLeftText = cLeft > 0 ? usd(cLeft) : '可能用完了';
    
    const dsh = dshDays(dshUsageFile);
    const official = (day) => {
      const d = dsh.get(day), yuan = bal.days.get(day), at = day === today && last ? Math.max(bal.lastAt.get(day) ?? 0, last.at) : bal.lastAt.get(day) ?? 0;
      if (d && (yuan === undefined || (d.lastAt ?? 0) >= at)) return { yuan: d.yuan, dsh: true, at: d.lastAt };
      return yuan === undefined ? undefined : { yuan, dsh: false, at };
    };
    const ledgers={gemini:gem,claude:cl,gpt:gp};
    const bills=billBlocks(billingSnapshot(ctx.bridgeDir,now,{enabled:live && ctx.bridgeDir===BRIDGE_DIR && !process.env.NODE_TEST_CONTEXT}),ledgers);
    const series=spendSeries(start,now,fx,days,official,ledgers), gpt=series.gpt.days.at(-1);
    const gText=estimateText(ntd(gTwd)+' 台幣',gToday.missing,gToday.n);
    const cToday=series.claude.days.at(-1);
    const cText=estimateText('用了 '+usd(cUsed),cMissing,cTotal);
    const gptText=gpt.v===null?'—':usd(gpt.v)+(gpt.missing?'（不全）':'');
    const prior=base?.prior;
    const drift=prior && !gemSince(prior.at,null,base.at-1).missing && Number.isFinite(prior.twd) && prior.at<base.at && prior.twd>=base.twd?
      `上次到本次校準，填報餘額減少 ${ntd(prior.twd-base.twd)}，同段本機估計 ${ntd(gemSince(prior.at,null,base.at-1).usd*fx.usd)}。期間若有儲值或折抵，兩者無法直接比較。`:'';
    const off = official(today), from = bal.from.get(today);
    const offCard = !off
      ? { label: 'DeepSeek 帳戶減少額', value: '還算不出來', note: '要今天查到兩次餘額才算得出' }
      : off.dsh
        ? { label: 'DeepSeek 帳戶減少額', value: `${money(off.yuan)} 人民幣`, note: `DSH 記的帳，今天 0 點到 ${hhmm(off.at)}；整個帳號的（含群組），不只新腦` }
        : { label: 'DeepSeek 帳戶減少額', value: `${money(off.yuan)} 人民幣`, note: `${dayOf(from) === today ? '' : '昨天 '}${hhmm(from)} 到 ${hhmm(off.at)} 餘額相減；整個帳號的（含群組），不只新腦` };
    
    const rest = off ? off.yuan - mine.cost : 0, share = off && off.yuan > 0 ? Math.round((mine.cost / off.yuan) * 100) : null;
    const dayKeys = [...new Set([...days.keys(), ...dsh.keys(), ...bal.days.keys()])].sort().reverse().slice(0, 14);
    return {
      
      
      
      
      
      
      
      
      summary: [off ? { label: '今天花費', value: `${money(off.yuan)} 人民幣` } : { label: '新腦今天花費', value: `${money(mine.cost)} 人民幣` }, ...(last ? [{ label: 'DeepSeek 餘額', value: `${balText}（${aboutNtd(balTwd)}）` }] : []), ...(gToday.n ? [{ label: 'Gemini 今天花費', value: gText }] : []), ...(base ? [{ label: 'Gemini 餘額', value: leftText }] : led.length ? [{ label: 'Gemini 餘額', value: '還沒填（用量頁總覽填一次）' }] : []),
        ...(period ? [{ label: 'Claude 本期', value: estimateText(`用了 ${usd(cUsed)}／剩 ${cLeftText}`,cMissing,cTotal) }] : []), ...(gpt.calls?[{label:'GPT 今天估算',value:gptText}]:[])],
      blocks: [
        { type: 'cards', items: [
          offCard,
          { label: 'DeepSeek 官方餘額', value: last ? balText : '還沒查到',
            note: last ? `${dayOf(last.at) === today ? '今天' : dayOf(last.at)} ${hhmm(last.at)} 查的（工作台開著時每 15 秒查一次）；${aboutNtd(balTwd)}，照 ${fxNote}；贈金 ${walletMoney(last.granted)}、充值 ${walletMoney(last.topped)}${c?.error ? `；剛剛沒查成：${c.error}` : ''}` : '工作台開著時每 15 秒查一次，她的程式開著時每小時查一次' },
          { label: '新腦今天花費', value: `${money(mine.cost)} 人民幣`, note: `只算她私訊、醒來、群組說話（群組 11-18 搬出 DSH 起）；問了 ${mine.calls} 次模型${share === null ? '' : `。是帳戶減少額的 ${share}%，${rest>=0?'比帳戶少 '+money(rest):'比帳戶多 '+money(-rest)}（小弟、潛意識、送出前的檢查、記憶分數…）`}` },
          { label: '今天送進去', value: `${num(mine.input + mine.cached)} 詞元`, note: `其中 ${num(mine.cached)} 是快取（便宜 50 倍）` },
          { label: '今天她寫的', value: `${num(mine.output)} 詞元` },
          { label: '新腦上線以來', value: `${money(all.cost)} 人民幣`, note: `共問了 ${all.calls} 次` },
          ...(gToday.n ? [{ label: 'Gemini 今天花費', value: gText, note: gToday.missing?'有缺少用量或尚未定價的呼叫，合計不完整。':`${usd(gToday.usd)} 美元，照 ${fxNote}換算。今天問了 ${[...gToday.models].map(([m, k]) => `${m} ${k} 次`).join('、')}（不算在上面的人民幣裡）；${led.length ? `她說話、邊聽邊學、心情、送出前的檢查和離線重跑都算（${dayOf(ledFrom) === today ? '' : `${dayOf(ledFrom).slice(5)} `}${hhmm(ledFrom)} 起記的帳）` : '還沒開始記帳（她重開後才開始），先只算她說話那兩層'}；2026-12-11（v2.743）起 Gemini 當腦時心情、邊聽邊學、比對「說了沒做」預設改問 DeepSeek（開關「Gemini 當腦時，心情、邊聽邊學、比對…改問 DeepSeek」），那幾通不在這本帳，可能計入 DeepSeek 帳戶變動；照 Google 官方單價估的（每百萬詞元：輸入 $${GEMINI_PRICE.input}、快取 $${GEMINI_PRICE.cached}、輸出含思考 $${GEMINI_PRICE.output}，2027 年起加倍），實際扣款看 Google AI Studio` }] : []),
          { label: 'Gemini 預付餘額', value: base ? leftText : '還沒填',
            note: spent?.missing?`校準後有 ${spent.missing} 次缺用量或單價。只扣可計費的部分，剩餘金額可能偏高。`:base ? `你 ${dayOf(base.at) === today ? '今天' : dayOf(base.at).slice(5)} ${hhmm(base.at)} 填的 NT$${base.twd.toFixed(2)}，${spent.n ? `扣掉之後問 Gemini ${spent.n} 次約 ${ntd(spent.usd * fx.usd)}（${usd(spent.usd)} 美元，照 ${fxNote}）` : '之後還沒問過 Gemini'}。Google 沒有給查預付餘額的介面，這是估的；跟 AI Studio 帳單頁對不上就在下面再填一次`
              : 'Google 沒有給查預付餘額的介面：在下面填一次 AI Studio 帳單頁上看到的餘額，之後照記到的 Gemini 花費往下扣' },
          
          { label: 'Claude 本期', value: period ? cText : '還沒問過',
            note: cMissing?`本期有 ${cMissing} 次缺用量或單價。${cMissing===cTotal?'無法推算餘額。':`估計剩 ${cLeftText}，只扣可計費的部分，剩餘金額可能偏高。`}`:period ? `剩 ${cLeftText}（Ultra 方案每期 ${CLAUDE_CREDIT.monthly} 美元，沒用完不留到下一期）；今天花了 ${estimateText(usd(cToday.v??0),cToday.missing,cToday.calls)}。${period.filled ? `${period.at === credit?.at ? `從你 ${dayOf(period.at).slice(5)} ${hhmm(period.at)} 填的 ${usd(period.usd)} 往下扣` : `${dayOf(period.at).slice(5)} 起新的一期，從 ${CLAUDE_CREDIT.monthly} 美元往下扣`}${period.until ? `，${dayOf(period.until).slice(5)} 到期` : '，到期日沒填'}` : `還沒填 Console 上的剩餘：先當 ${dayOf(period.at).slice(5)} ${hhmm(period.at)} 開始記帳那時是 ${CLAUDE_CREDIT.monthly} 美元，也不知道哪天到期，在下面填一次就準了`}。Sonnet、Haiku 各照官方單價算記到的每一次（每百萬詞元：${claudePriceText}），她說話、邊聽邊學、心情、送出前的檢查和離線重跑都算；實際以 Claude Console 帳單頁為準`
              : 'Anthropic 沒有給查這筆額度的介面：她第一次問 Claude 起每次記一筆帳，照官方單價算這一期用了多少、200 美元還剩多少' },
          {label:'GPT 今天估算',value:gptText,note:`${GPT.model} · ${gpt.calls} 次，失敗 ${gpt.failed} 次，缺用量 ${gpt.missing} 次。今日寫入快取 ${num(gpt.write)} 詞元，輸出已含思考 ${num(gpt.thinking)} 詞元。按標準費率逐次估算，超過 272,000 輸入詞元整次改用長上下文費率。`},
        ] },
        { type: 'table', title: '每天', series, head: ['日期', '問幾次', '進（沒快取）', '進（快取）', '出', '花費（人民幣）', '帳戶減少額'], empty: '新腦上線後還沒問過模型。', rows: dayKeys.map((day) => { const d = days.get(day), o = official(day) === undefined ? '—' : money(official(day).yuan); return d ? [day, String(d.calls), num(d.input), num(d.cached), num(d.output), money(d.cost), o] : [day, '—', '—', '—', '—', '—', o]; }) },
        { type: 'text', text: `單價是 DeepSeek 官方 deepseek-flash 的人民幣價（每百萬詞元，離峰／尖峰）：快取 ¥${PRICE.cached.join('／')}、沒快取 ¥${PRICE.input.join('／')}、輸出 ¥${PRICE.output.join('／')}；尖峰是平日台灣時間 9–12 點、14–18 點。\n「新腦」那幾格只算她說話和醒來。潛意識的判斷、送出前的檢查、每天一次的記憶分數沒記詞元，沒算進來；小弟在 DSH 那邊跑，也不在這裡，但它們用的是同一個 DeepSeek 帳號，會算進官方扣款。
DeepSeek 餘額由官方提供。帳戶減少額採用餘額差或 DSH 較新的紀錄，可能跨日或包含其他程式。儲值、折抵或漏記會影響差值。沒有帳戶資料時圖表改用本機估算。` },
        { type: 'table', tab: '總覽', title: '今天快取命中率', head: ['模型', '輸入詞元', '命中詞元', '命中率', 'Gemini 原生接口'],
          rows: [cacheRow('DeepSeek', mine), cacheRow('Gemini', google.totals), cacheRow('Claude', anthropic.totals), cacheRow('GPT',openai.totals)] },
        ...(gpt.calls || gToday.n ? [requestDetails(gp,gem,start,now),
          {type:'html',tab:'總覽',html:'<p class="note">選 GPT 時，圖片、表情包、影音和同輪工具接續仍由 Gemini 處理。純文字寫稿和改稿交回 GPT。好友與小弟的視聽也列在 Gemini。表內含失敗回報，舊資料無法分辨用途時列為未分類。</p>'}] : []),
        ...bills,
        ...(drift?[{type:'text',title:'Gemini 校準紀錄',text:drift}]:[]),
        
        { type: 'form', tab: '總覽', title: 'Gemini 預付餘額', action: 'gemini-balance', submit: '記下來', fields: [{ key: 'twd', label: 'AI Studio 帳單頁上看到的餘額（台幣）', type: 'text' }] },
        
        { type: 'form', tab: '總覽', title: 'Claude 額度（Claude Console 帳單頁「Promotional credits」那一行）', action: 'claude-credit', submit: '記下來', fields: [{ key: 'usd', label: '剩多少（美元）', type: 'text' }, { key: 'until', label: '到期日（例如 2027-01-09，可以空著）', type: 'text' }] },
        
        { type: 'html', tab: '總覽', html: '<p class="note">台幣是照公開匯率換算的（工作台開著時一天讀一次，讀不成就用上一次的）：<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a>。Gemini 預付餘額以 <a href="https://aistudio.google.com/billing" target="_blank" rel="noopener noreferrer">AI Studio 帳單頁</a> 為準；Sonnet 的額度以 <a href="https://platform.claude.com/spending/billing" target="_blank" rel="noopener noreferrer">Claude Console 帳單頁</a> 為準。</p>' },
      ],
    };
  },
  actions: [{ id: 'gemini-balance', label: 'Gemini 預付餘額', run: (ctx, { values } = {}) => saveGeminiBalance(ctx, values) }, { id: 'claude-credit', label: 'Claude 額度', run: (ctx, { values } = {}) => saveClaudeCredit(ctx, values) }],
};
