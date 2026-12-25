
import { compareGame, classifyClip, clipAt, projectPractice, LABELS } from './score-v2.js';

export const protocol = {
  version: 'au-score-v2', development: 6, groups: 12, eachRole: 6, duration: 360000, anchors: [205000, 283000],
  clips: 24, perLabel: 4, window: [2000, 6000], gap: 1500, stale: 150, speed: 1, improvement: 1,
  main: '同一事件換序號重送造成的整局計分漂移率之差（現行減候選）',
  margin: 0.20, samples: 1000, bootstrapSeed: 32872, random: 'LCG32，乘 1664525 加 1013904223 取低 32 位，逐局有放回，最近秩百分位',
  limits: [0.10, 0.05, 0.15, 0.90, null, null], labels: LABELS,
  generation: '凍結後取一次 32 位隨機種子，固定整局模板與兩個錨點，隨機化幾何、時間、外觀、題碼與順序，不補抽',
  exclusions: ['格式非法', '私下污染', '來源不可信', '缺少合法原件', '封存完整性失敗'],
  stop: '結構紅線必須為零，缺樣本或差距不明維持現行，禁止依結果調參、換種子或改門檻',
};

export function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function ratio(n, d) { return d ? n / d : null; }

function rates(pairs) {
  const bins = ['已判誤判率', '假失誤率', '可判片未知率', '真未知保留率', '全體未知率', '可判片整體錯漏率']
    .map(name => ({ name, n: 0, d: 0 }));
  for (const [t, p] of pairs) {
    const eligible = [t !== 1 && p !== 1, t === 3 || t === 4, t !== 1, t === 1, true, t !== 1];
    const hit = [p !== t, p === 2, p === 1, p === 1, p === 1, p !== t];
    for (let i = 0; i < bins.length; i++) if (eligible[i]) { bins[i].d++; bins[i].n += Number(hit[i]); }
  }
  return bins.map(x => ({ ...x, raw: ratio(x.n, x.d), ...(x.d ? {} : { note: '無可核對樣本' }) }));
}


export function blindMetrics(key, output) {
  const predictions = new Map(output.map(x => [x.code, LABELS.indexOf(x.label)]));
  const byGroup = new Map(), pairs = [], matrix = LABELS.map(() => LABELS.map(() => 0));
  if (key.length !== output.length || predictions.size !== output.length) throw Error('題碼數量不符');
  for (const row of key) {
    const t = LABELS.indexOf(row.label), p = predictions.get(row.code);
    if (t < 0 || !(p >= 0) || row.group == null || !row.code) throw Error('題碼或分類不符');
    predictions.delete(row.code);
    if (!byGroup.has(row.group)) byGroup.set(row.group, []);
    byGroup.get(row.group).push([t, p]); pairs.push([t, p]); matrix[t][p]++;
  }
  const groups = [...byGroup].map(([group, list]) => ({ group, rates: rates(list) }));
  const summary = rates(pairs).map((stat, i) => {
    const valid = groups.map(g => g.rates[i].raw).filter(x => x != null);
    const mean = ratio(valid.reduce((a, b) => a + b, 0), valid.length), limit = protocol.limits[i];
    return { ...stat, mean, validGroups: valid.length, limit, pass: limit == null ? null : mean != null && (i === 3 ? mean >= limit : mean <= limit) };
  });
  const counts = matrix.map(row => row.reduce((a, b) => a + b, 0));
  const complete = groups.length === protocol.groups && key.length === protocol.clips && counts.every(n => n >= protocol.perLabel) &&
    [...byGroup.values()].every(x => x.length === 2);
  return { labels: LABELS, matrix, counts, groups, rates: summary, complete, pass: complete && summary.every(x => x.pass !== false) };
}


export function independent(groups) {
  return ['group', 'source', 'origin', 'template', 'content'].every(field =>
    groups.every(x => x[field] != null) && new Set(groups.map(x => x[field])).size === groups.length);
}

export function paired(groups) {
  if (groups.length !== protocol.groups || !independent(groups) || !['crew', 'imp'].every(role =>
    groups.filter(g => g.role === role).length === protocol.eachRole) ||
    groups.some(g => !g.valid || ![0, 1].includes(g.a) || ![0, 1].includes(g.b)))
    return { point: null, interval: null, supported: false, note: '資料不足，維持現行' };
  const values = groups.map(g => g.a - g.b), n = values.length, rand = random(protocol.bootstrapSeed);
  const point = values.reduce((a, b) => a + b, 0) / n, samples = [];
  for (let i = 0; i < protocol.samples; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += values[Math.floor(rand() * n)];
    samples.push(sum / n);
  }
  samples.sort((a, b) => a - b);
  const interval = [samples[24], samples[974]];
  const supported = groups.every(g => !g.b) && point >= protocol.margin && interval[0] > protocol.margin;
  return { point, interval, supported, values, samples, note: supported ? '本批支持候選的重送防護' : '差距不明，維持現行' };
}


export function delivery(game, resent) {
  return game.events.filter(e => resent || !e.data.copy).map((e, i) => ({ ...e, seq: i + 1 }));
}

function same(x, y) { return JSON.stringify(x) === JSON.stringify(y); }

export function measure(game) {
  const { events, ...meta } = game;
  const clean = compareGame(delivery(game, false)), resent = compareGame(delivery(game, true));
  const probes = [], faults = [];
  let a = 0, b = 0, known = 0;
  for (const r of clean.trace) if (!same(r.a, r.b) || !same(r.timers[0], r.timers[1]) || r.counts[0] !== r.counts[1]) faults.push('乾淨版分流');
  const originals = resent.events.filter(e => !e.copy);
  if (clean.blocked.length || originals.some(e => e.blocked) || !same(clean.events, originals)) faults.push('錯擋原件');
  if (!same(clean.denominators, resent.denominators) || !same(clean.evidence, resent.evidence) || !same(clean.actions, resent.actions)) faults.push('重複計數');
  if (!same(clean.timeline, resent.timeline) || !same(clean.excluded, resent.excluded)) faults.push('重送改變可見觀察或資格');
  for (const p of clean.trace) {
    const q = resent.trace.find(x => x.at === p.at);
    if (!q || !same(p.b, q.b) || !same(p.timers[1], q.timers[1]) || p.counts[1] !== q.counts[1] || !same(p.input, q.input)) faults.push('候選重送漂移');
  }
  for (const p of clean.probes) {
    const q = resent.probes.find(x => x.eventKey === p.eventKey);
    if (!q || p.gameId !== q.gameId || p.phaseEpoch !== q.phaseEpoch || p.at !== q.at || p.rows.length !== q.rows.length) throw Error('探針錯配');
    const changes = [];
    for (const [i, r] of p.rows.entries()) {
      const other = q.rows[i];
      if (r.who !== other.who || r.key !== other.key || r.a.status !== other.a.status) throw Error('欄位錯配');
      if (r.a.status !== 'known') continue;
      known++;
      if (r.a.value !== other.a.value) a = 1;
      if (r.b.value !== other.b.value) b = 1;
      if (!same(r, other)) changes.push({ clean: r, resent: other });
    }
    probes.push({ at: p.at, id: p.eventKey, changes, timers: [p.timers, q.timers], counts: [p.counts, q.counts] });
  }
  const n = events.filter(e => e.data.copy).length;
  const valid = !!known && !!n && resent.blocked.length === n && probes.some(p => p.at < resent.blocked[0]?.at) &&
    probes.some(p => p.at >= resent.blocked[0]?.at) && probes.some(p => p.at >= resent.blocked[0]?.at + 60000) &&
    originals.some(e => e.id === game.newId && e.at > resent.blocked[0]?.at) &&
    events.at(-1).at - events[0].at === protocol.duration && !faults.length;
  return { ...meta, valid, known, a, b, faults, probes, blocked: resent.blocked, originals };
}


export function demonstration(fixtures) {
  const practice = projectPractice(fixtures);
  const dictionary = [], byRow = new Map();
  
  function compact(row) {
    const key = JSON.stringify(row);
    if (!byRow.has(key)) { byRow.set(key, dictionary.length); dictionary.push(row); }
    return byRow.get(key);
  }
  const games = fixtures.games.map(game => {
    const runs = [false, true].map(resent => {
      const r = compareGame(delivery(game, resent));
      const probes = r.probes.map(({ at, eventKey, rows, timers, counts }) => ({ at, eventKey, rows: rows.map(compact), timers, counts }));
      return { probes, blocked: r.blocked, denominators: r.denominators, evidence: r.evidence, excluded: r.excluded };
    });
    const clips = protocol.anchors.map(anchor => {
      const clip = clipAt(game.events, anchor), sample = clip.frames.find(r => r.t === 2000);
      return { anchor, goal: sample.intent, scene: sample.door, ...classifyClip(clip) };
    });
    return { role: game.role, runs, clips };
  });
  if (games.length !== protocol.development || !fixtures.practice?.length) throw Error('合成練習不完整');
  return { games, dictionary, practice, labels: LABELS };
}
