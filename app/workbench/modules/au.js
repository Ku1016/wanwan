



import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { outcomeBlocks } from '../../src/au/outcomes.js';
import { demo as synthetic } from '../../src/au/replay.js';
import { MOD_LOG, readModLog } from '../../src/au/modlog.js';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';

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


function fileHash(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}



export function modBlock(ctx) {
  const file = ctx.auModLog ?? (ctx.bridgeDir === BRIDGE_DIR && !process.env.NODE_TEST_CONTEXT ? MOD_LOG : null);
  if (!file) return null;
  const log = readModLog(file), cut = s => String(s ?? '').slice(0, 220);
  const block = (bad, items) => ({ type: 'cards', title: '模組載入狀態', auMod: { bad }, items });
  if (log.state === 'none') return block(false, [{ label: '遊戲的載入紀錄', value: '還沒有', note: '開過一次遊戲才有：' + file }]);
  if (log.state === 'unreadable') return block(false, [{ label: '遊戲的載入紀錄', value: '讀不到', tone: 'warn', note: cut(log.why) }]);
  const d = new Date(log.at), when = `${d.getMonth() + 1}/${d.getDate()} ${d.toTimeString().slice(0, 5)}`;
  const short = type => type.split('.').at(-1);
  
  const [state, tone, why] = log.loadError ? ['載入中斷', 'bad', `原因：${cut(log.loadError)}。`]
    : log.failed.length ? ['有元件沒註冊成功', 'bad', log.failed.map(f => `${short(f.type)}：${cut(f.why)}`).join('；') + '。']
    : !log.done ? ['還在載入，或紀錄不完整', 'warn', '']
    : !log.plugin ? ['這次沒有載入', 'bad', '載入流程跑完了，紀錄裡沒看到她的模組。']
    : ['載入正常', 'ok', ''];
  const items = [{ label: '她的模組', value: state, tone, note: [why, log.plugin ? `Neuro ${log.plugin}，${log.registered.length} 個元件註冊成功。` : '', `紀錄最後寫在 ${when}${log.cut ? '（這次啟動的紀錄很長，只看了前 4 MB）' : ''}。`].filter(Boolean).join(' ') }];
  const panelWhy = log.failed.find(f => f.type === 'Neuro.Goals.Vitals')?.why ?? log.panelError ?? log.loadError ?? '';
  items.push({ label: '遊戲面板', ...{
    mounted: { value: '掛上了', tone: 'ok', note: '有沒有畫出來要看遊戲畫面（F2 開關）。' },
    failed: { value: '沒掛上', tone: 'bad', note: cut(panelWhy) },
    registered: { value: '已註冊', note: '這版模組不會回報有沒有掛上。' },
    unknown: { value: '沒有紀錄', tone: 'warn', note: '紀錄裡沒有面板註冊的那一行。' },
  }[log.panel] });
  const errors = log.errors.reduce((n, e) => n + e.n, 0);
  if (errors) items.push({ label: '另外出的錯', value: `${errors} 次`, tone: 'warn', note: log.errors.slice(0, 3).map(e => `${e.where || cut(e.why).slice(0, 80)}（${e.n} 次）`).join('；') });
  
  const plugin = fileHash(path.join(path.dirname(file), 'plugins', 'Neuro.dll')), full = fileHash(path.join(path.dirname(file), '..', '..', 'builds', 'Neuro.full.dll'));
  if (plugin && full && plugin !== full) items.push({ label: '下次啟動', value: '會換成新模組', tone: 'warn', note: '啟動來源跟遊戲裡的外掛不同：上面是舊模組的紀錄，用啟動檔開一次遊戲才知道新模組有沒有載好。' });
  return block(tone === 'bad' || log.panel === 'failed', items);
}


let shadow;
try {
  const { loadShadow } = await import('../../src/au/shadow-v1.js');
  shadow = loadShadow();
} catch {
  shadow = { error: true };
}


let compare, classify;
try {
  const { demonstration } = await import('../../src/au/score-v2-eval.js');
  const { classifyClip } = await import('../../src/au/score-v2.js');
  const fixtures = JSON.parse(fs.readFileSync(new URL('../../src/au/score-v2-fixtures.json', import.meta.url), 'utf8'));
  const data = demonstration(fixtures);
  compare = { ...data, version: crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex') };
  classify = classifyClip;
} catch {
  compare = { error: '比較資料未載入，請確認工作台已更新。' };
}

export default {
  id: 'au', title: 'Among Us 數值', order: 9, wide: true,
  
  detail(ctx, params) {
    if (!params || params.m !== 'au' || Object.keys(params).length !== 2 || typeof params.q !== 'string') return null;
    const item = compare.practice?.find(row => row.code === params.q);
    if (!item) return null;
    try {
      const keys = JSON.parse(fs.readFileSync(new URL('../../src/au/score-v2-practice-key.json', import.meta.url), 'utf8'));
      const rows = keys.filter(k => k.code === item.code);
      if (rows.length !== 1) return null;
      const [answer] = rows;
      if (!compare.labels.includes(answer.label) || typeof answer.reason !== 'string' ||
        !Number.isFinite(answer.delta) || !Number.isFinite(answer.freeMs)) return null;
      if (answer?.fingerprint !== crypto.createHash('sha256').update(JSON.stringify(item.clip)).digest('hex')) return null;
      const result = classify(item.clip);
      return { code: item.code, prediction: result.label, reference: answer.label, reason: answer.reason,
        basis: result.reason, delta: answer.delta, freeMs: answer.freeMs };
    } catch { return null; }
  },
  
  data(ctx) {
    const mod = [modBlock(ctx)].filter(Boolean);
    const all = ctx.readTail(path.join(ctx.bridgeDir, 'au-values.jsonl'), AU_VIEW.readRows).filter((r) => Number.isFinite(r?.at));
    if (!all.length) return { blocks: [{ type: 'text', emptyGame: true, synthetic, compare, shadow, text: '還沒有紀錄：她的身體在 Among Us 的一局裡時，每 5 秒記一筆數值，這裡就會畫出曲線。' }, ...outcomeBlocks(ctx.bridgeDir), ...mod] };
    const end = all.at(-1);
    const rows = all.filter(r => r.game === end.game && r.at >= end.at - AU_VIEW.windowMs && r.at <= end.at).sort((a, b) => a.at - b.at);
    const age = ctx.now() - end.at;
    const live = age >= 0 && age <= AU_VIEW.liveMs;
    const role = end.impostor ? '內鬼' : '船員';
    const head = live ? `她正在玩（${role}）` : '她現在不在一局裡，或暫時沒有更新';
    const meta = { live, role, practice: end.practice, phase: end.phase, goal: end.goal, at: rows.map(r => r.at),
      stages: rows.map(r => r.phase ?? ''), parts: end.parts, legacy: rows.some(r => r.learned && !r.learnedOn) };
    const blocks = [{ type: 'text', text: `${head}，最新一筆 ${hm(end.at, true)}。`, au: meta, synthetic, compare, shadow }];
    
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
    blocks.push(...outcomeBlocks(ctx.bridgeDir), ...mod);
    return { blocks };
  },
};
