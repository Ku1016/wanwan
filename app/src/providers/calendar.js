





import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';



export const CAL = {
  url: 'https://economic-calendar.tradingview.com/events', origin: 'https://www.tradingview.com',
  countries: { US: '美國', EU: '歐元區', GB: '英國', JP: '日本', CN: '中國' }, importance: 1,
  fetchDays: 3, backMs: 12 * 3600_000, aheadMs: 24 * 3600_000, everyMs: 3600_000, timeoutMs: 10_000,
  file: path.join(BRIDGE_DIR, 'econ-calendar.json'),
};

const stamp = (ms) => { const d = new Date(ms), p = (x) => String(x).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };



export async function fetchCalendar({ fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  const q = new URLSearchParams({ from: new Date(now - CAL.backMs).toISOString(), to: new Date(now + CAL.fetchDays * 86_400_000).toISOString(), countries: Object.keys(CAL.countries).join(',') });
  const res = await fetchFn(`${CAL.url}?${q}`, { headers: { Origin: CAL.origin, 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(CAL.timeoutMs) });
  if (!res.ok) throw new Error(`TradingView 經濟日曆回 HTTP ${res.status}`);
  const j = await res.json().catch(() => null);
  if (!Array.isArray(j?.result)) throw new Error('TradingView 經濟日曆回的不是原本的格式（可能改版了）');
  const val = (v) => (v === null || v === undefined || v === '' ? null : v);
  return j.result.filter((e) => Number(e.importance) >= CAL.importance && CAL.countries[e.country])
    .map((e) => ({ at: Date.parse(e.date), country: e.country, title: String(e.title ?? ''), period: String(e.period ?? ''), actual: val(e.actual), forecast: val(e.forecast), previous: val(e.previous), unit: String(e.unit ?? ''), scale: String(e.scale ?? '') }))
    .filter((e) => Number.isFinite(e.at) && e.title).sort((a, b) => a.at - b.at);
}


export async function refreshCalendar({ file = CAL.file, fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  try {
    const events = await fetchCalendar({ fetchFn, now });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ at: now, events })}\n`);
    return { ok: true, n: events.length };
  } catch (err) { return { ok: false, note: String(err?.message ?? err).slice(0, 160) }; }
}


export const readCalendar = (file = CAL.file) => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j?.events) ? j : null; } catch { return null; } };


export function calendarText({ file = CAL.file, now = Date.now() } = {}) {
  const c = readCalendar(file);
  if (!c) return '';
  const v = (x, e) => (x === null || x === undefined ? null : `${x}${e.scale}${e.unit}`);
  const rows = c.events.filter((e) => e.at >= now - CAL.backMs && e.at <= now + CAL.aheadMs).map((e) => {
    const nums = [v(e.actual, e) && `公布 ${v(e.actual, e)}`, v(e.forecast, e) && `預估 ${v(e.forecast, e)}`, v(e.previous, e) && `前值 ${v(e.previous, e)}`].filter(Boolean);
    const late = e.at <= now && v(e.actual, e) === null ? '（時間過了，實際值還沒抓到）' : '';
    return `- ${stamp(e.at)} ${CAL.countries[e.country] ?? e.country} ${e.title}${e.period ? `（${e.period}）` : ''}${nums.length ? `：${nums.join('、')}` : ''}${late}`;
  });
  const head = `重要經濟數據和事件（TradingView 經濟日曆，只列重要度最高的，${Object.values(CAL.countries).join('、')}；過去 ${CAL.backMs / 3600_000} 小時和接下來 ${CAL.aheadMs / 3600_000} 小時，時間是台灣時間；${stamp(c.at)} 抓的）`;
  return rows.length ? `${head}：\n${rows.join('\n')}` : `${head}：這段時間沒有。`;
}
