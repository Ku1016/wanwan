



import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { askReranker, createAutoRecall, passages, readVectors, SCORE, searchTalk } from '../dsh-bridge/lib/recall.js';
import { BRIDGE_DIR, HOME_DIR } from '../dsh-bridge/lib/paths.js';

const HOME = HOME_DIR;
const BRIDGE = BRIDGE_DIR;
const DIARY_CHARS = 8000; 
const NOTES_CHARS = 8000; 
const TOP = 3;



export function openingDiaries(items, textOf) {
  const seen = new Set();
  let used = 0;
  for (const it of items.filter((x) => x.score >= SCORE.line || x.lockedAt).sort((a, b) => Boolean(b.lockedAt) - Boolean(a.lockedAt) || b.score - a.score || b.date.localeCompare(a.date))) {
    const len = (textOf(it.date) ?? '').trim().length;
    if (!len || used + len + 40 > DIARY_CHARS) continue;
    used += len + 40;
    seen.add(it.date);
  }
  return seen;
}



export function openingNotes(files) {
  const seen = new Set();
  let used = 0;
  for (const [src, text] of Object.entries(files).filter(([s]) => s.startsWith('notes/')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const len = `\n### ${src}\n${String(text).replace(/\r?\n/g, '\n').trim()}\n`.length;
    if (used + len > NOTES_CHARS) continue;
    used += len;
    seen.add(src);
  }
  return seen;
}


function cardHits(p, c) {
  const want = p.kind === 'diary' ? `日記 ${p.src}` : p.kind === 'file' ? `${{ thoughts: '想法', notes: '筆記' }[p.src.split('/')[0]] ?? ''} ${path.basename(p.src, '.md')}` : null;
  return (want ? c.src === want : c.src.startsWith(`對話 ${p.src} `)) && String(c.doc ?? c.text).includes(p.must);
}



export async function probeRecall(probes, { diaries, files, talkRows, scoreItems, rank, auto = null }) {
  const docs = [
    ...Object.entries(diaries).flatMap(([date, text]) => passages(text).map((p) => ({ kind: 'diary', src: date, text: p }))),
    ...Object.entries(files).flatMap(([src, text]) => passages(text).map((p) => ({ kind: 'file', src, text: p }))),
    ...talkRows.filter((r) => r.kind === 'say').map((r) => ({ kind: 'talk', src: new Date(r.at).toLocaleDateString('sv'), text: [r.me, ...(r.her ?? [])].join('\n') })),
  ];
  const visibleNotes = openingNotes(files);
  const rows = [];
  for (const p of probes) {
    const source = p.kind === 'diary' ? diaries[p.src] : p.kind === 'file' ? files[p.src] : null;
    
    const opening = Boolean(source?.includes(p.must)) && p.kind === 'file' && visibleNotes.has(p.src);
    const search = p.kind === 'talk' ? searchTalk(talkRows, { keyword: p.key, limit: 50 }).rows.some((r) => [r.me, ...(r.her ?? [])].join('\n').includes(p.must)) : Boolean(source?.includes(p.key) && source.includes(p.must));
    const scores = await rank(p.q, docs.map((d) => d.text.slice(0, 300)));
    const semantic = scores ? scores.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).slice(0, TOP).some(([, i]) => docs[i].kind === p.kind && docs[i].src === p.src && docs[i].text.includes(p.must)) : null;
    const cards = auto && semantic !== null ? await auto(p.q) : null;
    rows.push({ q: p.q, opening, search, semantic, auto: cards ? cards.some((c) => cardHits(p, c)) : null, visible: cards ? cards.some((c) => cardHits(p, { src: c.src, text: String(c.text ?? '').slice(0, 300) })) : null, given: Boolean(cards?.length) });
  }
  const pct = (k) => { const got = rows.filter((r) => r[k] !== null); return got.length ? Math.round((got.filter((r) => r[k]).length / got.length) * 100) : null; };
  return { rows, opening: pct('opening'), search: pct('search'), semantic: pct('semantic'), semanticN: rows.filter((r) => r.semantic !== null).length, auto: pct('auto'), visible: pct('visible'), autoGiven: rows.filter((r) => r.given).length, autoRight: rows.filter((r) => r.auto).length };
}


function hasAnswer(hit, must) {
  return hit.channel === 'dm' ? hit.me.includes(must) || hit.her.includes(must) : hit.text.includes(must);
}


function matches(hit, answer) {
  if (['channel', 'src', 'place', 'at'].some(k => answer[k] != null && hit[k] !== answer[k])) return false;
  if (answer.speaker && hit.channel === 'dm') {
    const words = answer.speaker === '星夢' ? hit.me : answer.speaker === '我' ? hit.her : '';
    return words.includes(answer.must);
  }
  return (!answer.speaker || hit.speaker === answer.speaker) && hasAnswer(hit, answer.must);
}


export async function probeLookup(cases, lookup) {
  let wanted = 0, found = 0, returned = 0, correct = 0, wrongSource = 0, answered = 0, empty = 0, falseHits = 0;
  const elapsed = [];
  for (const { expected, ...args } of cases) {
    let hits = [];
    const candidates = [];
    const t0 = performance.now();
    await lookup(args, rows => { hits = rows; }, hit => candidates.push(hit));
    elapsed.push(performance.now() - t0);
    if (!expected.length) { empty++; if (hits.length) falseHits++; }
    
    if (expected.some(a => hits.some(h => matches(h, a)))) answered++;
    wanted += expected.length;
    const before = candidates.length ? candidates : hits;
    found += expected.filter(a => before.some(h => matches(h, a))).length;
    returned += hits.length;
    for (const hit of hits) {
      if (expected.some(a => matches(hit, a))) correct++;
      else if (expected.some(a => hasAnswer(hit, a.must))) wrongSource++;
    }
  }
  const pct = (n, d) => d ? Math.round(n * 1000 / d) / 10 : null;
  elapsed.sort((a, b) => a - b);
  return { cases: cases.length, returned, recall: pct(found, wanted), precision: pct(correct, returned),
    visible: pct(answered, cases.length - empty), misattributed: pct(wrongSource, returned), falsePositive: pct(falseHits, empty),
    p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1] ?? null };
}


export function probeCards({ vecDb = path.join(BRIDGE, 'memory.db'), ...options } = {}) {
  const vectors = readVectors(vecDb);
  const ar = createAutoRecall({ ...options, groupLog: '', touch: false, logFile: '' });
  return q => ar.cards(q, { vectors });
}


async function main() {
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const probes = JSON.parse(read(path.join(BRIDGE, 'recall-probes.json')) ?? '[]');
  const diaries = {};
  for (const d of ['diary', 'diary/archive']) for (const n of (fs.existsSync(path.join(HOME, d)) ? fs.readdirSync(path.join(HOME, d)) : []).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x))) diaries[n.slice(0, 10)] = read(path.join(HOME, d, n));
  const files = Object.fromEntries(probes.filter((p) => p.kind === 'file').map((p) => [p.src, read(path.join(HOME, p.src)) ?? '']));
  const bad = probes.filter((p) => p.kind !== 'talk' && !(p.kind === 'diary' ? diaries[p.src] : files[p.src])?.includes(p.must));
  if (bad.length) console.log('⚠️ 這幾題在出處找不到答案，題目要修：', bad.map((p) => p.q).join('、'));
  const talkRows = (read(path.join(BRIDGE, 'talk.jsonl')) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const scoreItems = JSON.parse(read(path.join(HOME, 'live', 'memory-score.json')) ?? '{"items":[]}').items;
  const auto = probeCards();
  const r = await probeRecall(probes, { diaries, files, talkRows, scoreItems, rank: askReranker, auto });
  const mark = (v) => (v === null ? '－' : v ? '✓' : '✗');
  const autoMark = (x) => (x.auto === null ? '－' : x.auto ? '✓' : x.given ? '錯' : '✗');
  for (const x of r.rows) console.log(`開場${mark(x.opening)} 搜尋${mark(x.search)} 換句話${mark(x.semantic)} 自動${autoMark(x)} 卡面${mark(x.visible)}  ${x.q}`);
  console.log(`\n${probes.length} 題｜開場就看得到 ${r.opening}%｜關鍵字搜得到 ${r.search}%｜換句話找得到 ${r.semantic === null ? '重排模型沒開，沒算' : `${r.semantic}%（算了 ${r.semanticN} 題）`}｜自動翻得到 ${r.auto === null ? '模型沒開，沒算' : `${r.auto}%（附了 ${r.autoGiven} 題，對 ${r.autoRight} 題）`}`);
  if (r.visible !== null) console.log(`截短後的卡面仍看得到答案 ${r.visible}%`);
  console.log('自動：✓ 附的舊事裡有出處、✗ 沒附、錯 附了但不是出處');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
