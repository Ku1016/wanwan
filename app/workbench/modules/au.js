



import path from 'node:path';
import { outcomeBlocks } from '../../src/au/outcomes.js';

export const AU_VIEW = { windowMs: 20 * 60_000, liveMs: 15_000, maxLines: 4, readRows: 800 };
const COLORS = ['var(--ux-accent)', 'var(--ux-warn)', 'var(--ux-mint)', 'var(--ux-accent-2)'];


const hm = (t, sec = false) => new Date(t).toTimeString().slice(0, sec ? 8 : 5);
const meeting = r => ['開會', '討論', '投票', '開票'].includes(r.phase);
const unavailable = r => meeting(r) || r.phase === '已死亡';
const display = n => Number.isFinite(n) ? n : '—';


export function pickPeople(rows, key) {
  const peak = new Map(), first = new Map();
  rows.forEach((r, i) => { for (const [n, v] of Object.entries(r[key] ?? {})) { if (!v) continue; peak.set(n, Math.max(peak.get(n) ?? 0, v)); if (!first.has(n)) first.set(n, i); } });
  const picked = [...peak.keys()].sort((a, b) => peak.get(b) - peak.get(a)).slice(0, AU_VIEW.maxLines).sort((a, b) => first.get(a) - first.get(b));
  return { picked, rest: peak.size - picked.length };
}


export function chartSvg(esc, label, series, rows) {
  const start = rows[0].at, span = rows.at(-1).at - start || 1;
  const x = t => +((t - start) / span * 1000).toFixed(2);
  const desc = series.map(s => (s.latestLabel ?? s.name) + '：' + display(s.get(rows.at(-1)))).join('、');
  const bands = rows.map((r, i) => {
    if (!meeting(r)) return '';
    const width = x(Math.min(rows.at(-1).at, rows[i + 1]?.at ?? r.at, r.at + 5000)) - x(r.at);
    return `<rect x="${x(r.at)}" width="${Math.max(1, width)}" height="200" fill="var(--ux-accent-soft)"/>`;
  }).join('');
  const lines = series.map(s => {
    const chunks = [];
    let run;
    rows.forEach((r, i) => {
      const v = s.get(r);
      if (!Number.isFinite(v)) { run = null; return; }
      if (!run || r.at - rows[i - 1].at > AU_VIEW.liveMs || r.impostor !== rows[i - 1].impostor) {
        run = []; chunks.push(run);
      }
      run.push([x(r.at), 200 - 2 * Math.min(100, Math.max(0, v))]);
    });
    const paths = chunks.map(points => {
      const [cx, cy] = points.at(-1);
      return `<polyline vector-effect="non-scaling-stroke" points="${points.join(' ')}"/><circle cx="${cx}" cy="${cy}" r="3" fill="${s.color}" stroke="none"><title>${esc(s.name)}：${(200 - cy) / 2}</title></circle>`;
    }).join('');
    return `<g fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ' stroke-dasharray="6 5"' : ''}>${paths}</g>`;
  }).join('');
  const grid = [0, 50, 100, 150, 200].map(y => `<path d="M0 ${y}H1000" stroke="var(--border2)" vector-effect="non-scaling-stroke"/>`).join('');
  return `<svg class="au-plot" viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><title>${esc(desc)}</title>${bands}${grid}${lines}</svg>`;
}


function estimate(row, key) {
  if (unavailable(row) || (row.learnedOn && !row.learnedOn[key])) return null;
  return row.learned?.[key] ?? null;
}

export default {
  id: 'au', title: 'Among Us 數值', order: 9, wide: true,
  
  data(ctx) {
    const all = ctx.readTail(path.join(ctx.bridgeDir, 'au-values.jsonl'), AU_VIEW.readRows).filter((r) => Number.isFinite(r?.at));
    if (!all.length) return { blocks: [{ type: 'text', emptyGame: true, text: '還沒有紀錄：她的身體在 Among Us 的一局裡時，每 5 秒記一筆數值，這裡就會畫出曲線。' }, ...outcomeBlocks(ctx.bridgeDir)] };
    const end = all.at(-1);
    const rows = all.filter(r => r.game === end.game && r.at >= end.at - AU_VIEW.windowMs && r.at <= end.at).sort((a, b) => a.at - b.at);
    const age = ctx.now() - end.at;
    const live = age >= 0 && age <= AU_VIEW.liveMs;
    const role = end.impostor ? '內鬼' : '船員';
    const head = live ? `她正在玩（${role}）` : '她現在不在一局裡，或暫時沒有更新';
    const meta = { live, role, practice: end.practice, phase: end.phase, goal: end.goal, at: rows.map(r => r.at),
      stages: rows.map(r => r.phase ?? ''), parts: end.parts, legacy: rows.some(r => r.learned && !r.learnedOn) };
    const blocks = [{ type: 'text', text: `${head}，最新一筆 ${hm(end.at, true)}。`, au: meta }];
    
    function add(id, title, label, series, note = '') {
      const data = series.map(({ name, color, get, dash }) => ({ name, color, dash, points: rows.map(r => get(r) ?? null) }));
      const html = series.length ? chartSvg(ctx.esc, title, series, rows) : '';
      blocks.push({ type: 'html', title, html: html + (note ? `<p class="note">${ctx.esc(note)}</p>` : ''), au: { id, label, data } });
    }
    const self = [[end.impostor ? '怕被發現' : '害怕', 'fear'], ['衝動', 'impulse'], ['想做別的', 'bored']];
    add('self', '她自己', '狀態', self.map(([name, key], i) => ({ name, color: COLORS[i], get: r => r.impostor === end.impostor ? r[key] : null })));
    
    blocks.at(-1).au.reasons = rows.map(r => r.impostor !== end.impostor ? null : self.map(([, key]) =>
      r.parts?.[key] ?? r.why?.[key]?.map(why => [null, why]) ?? null));
    for (const [key, title] of [['sus', '懷疑'], ['kill', '殺意']]) {
      if (key === 'kill' && !end.impostor) continue;
      const { picked, rest } = pickPeople(rows, key);
      const series = picked.map((name, i) => ({ name, color: COLORS[i], get: r => {
        if (key === 'kill' && unavailable(r)) return null;
        return Object.hasOwn(r[key] ?? {}, name) ? r[key][name] : null;
      } }));
      if (key === 'kill' && rows.some(r => r.killNone != null)) {
        const empty = !Object.keys(end.kill ?? {}).length && !unavailable(end);
        series.push({ name: '時間壓力', latestLabel: empty ? '眼前沒有人' : '時間壓力', color: 'var(--dim)', dash: true, get: r => unavailable(r) ? null : r.killNone });
      }
      add(key, title, title, series, rest ? `另外 ${rest} 個人沒畫，數字在下方明細。` : series.length ? '' : '目前沒有分數。');
    }
    if (rows.some(r => r.learned)) {
      const learned = [['報告', 'report'], ['殺人', 'kill'], ['鑽通風口', 'vent']].filter(([, k]) => k === 'report' || end.impostor);
      add('learned', '真人會不會按（實況估計）', '按鍵', learned.map(([name, k], i) => ({ name, color: COLORS[i], get: r => estimate(r, k) })));
      if (end.impostor && rows.some(r => ['sabotage', 'shift', 'vanish'].some(k => Object.hasOwn(r.learned ?? {}, k)))) {
        add('ability', '真人會不會按：破壞、能力', '能力', [
          { name: '打開破壞地圖', color: COLORS[0], get: r => estimate(r, 'sabotage') },
          { name: '變身／隱形', color: COLORS[1], get: r => {
            const n = [estimate(r, 'shift'), estimate(r, 'vanish')].filter(Number.isFinite);
            return n.length ? Math.max(...n) : null;
          } },
        ]);
      }
    }
    const why = end.why ?? {};
    const people = (k, label) => Object.entries(end[k] ?? {}).filter(([, v]) => v > 0 || k === 'kill').sort((a, b) => b[1] - a[1])
      .map(([n, v]) => [label + '：' + n, String(v), (why[k]?.[n] ?? []).join('、')]);
    const table = self.map(([n, k]) => [n, String(display(end[k])), (why[k] ?? []).join('、')]);
    const pressure = end.kill && !Object.keys(end.kill).length && end.killNone && !unavailable(end) ? [['殺意：眼前沒有人', String(end.killNone), (why.killNone ?? []).join('、')]] : [];
    blocks.push({ type: 'table', title: `${hm(end.at, true)} 的數字和原因`, head: ['項目', '分數', '原因'], rows: [...table, ...people('sus', '懷疑'), ...people('kill', '殺意'), ...pressure] });
    blocks.push(...outcomeBlocks(ctx.bridgeDir));
    return { blocks };
  },
};
