




import fs from 'node:fs';
import path from 'node:path';
import { clockStamp, SILENT, splitSay } from '../../dsh-bridge/lib/home.js';
import { addReview, dropReview, readReview, REVIEW, setReview, STATUS } from '../../dsh-bridge/lib/review.js';
import { fromGroupMind, recallFor, toolSaid, turnsOf } from './mind.js';
import { tailRows, wakeOf, whyBatch } from './flow.js';

const TAIL = 6_000_000; 
const FOUND = 100; 
const TEXT = 4000; 
const SENT_MS = 180_000; 
const clock = (at) => new Date(at).toTimeString().slice(0, 8);
const took = (ms) => (ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`);
const cut = (s, n = TEXT) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…（後面還有 ${t.length - n} 字）` : t; };
const bare = (s) => String(s ?? '').replace(/^\[\d+\]\s*/, '').trim(); 


export function alike(a, b) {
  const x = [...String(a ?? '')], y = new Set(String(b ?? ''));
  return x.length ? x.filter((c) => y.has(c)).length / Math.max(x.length, y.size) : 0;
}



export function logRowOf(line, at, mine, taken = new Set()) {
  let best = null, score = 0.6;
  for (const r of mine) {
    const t = Date.parse(r.at);
    if (t < at - 2000 || t > at + SENT_MS || taken.has(r)) continue;
    const s = alike(line, bare(r.before ?? r.text));
    if (s > score) { best = r; score = s; }
  }
  if (best) taken.add(best);
  return best;
}




export function saysOf(t, file, mine = [], taken = new Set()) {
  const out = [], gates = t.steps.filter((s) => s.kind === 'gate');
  const push = (x) => out.push({ key: `${file}:${t.at}:${out.length}`, file, turnAt: t.at, ...x });
  for (const s of t.steps) {
    if (s.kind === 'tool') for (const x of toolSaid(s.call)) push({ at: s.at, where: x.who.replace(/^汀晚（?|）$/g, '') || '私訊', text: x.text });
    if (s.kind !== 'say' || SILENT.test(s.text)) continue;
    for (const raw of splitSay(s.text)) {
      const line = bare(raw);
      if (!line) continue;
      if (file === 'group') {
        
        const r = logRowOf(line, s.at, mine, taken);
        push({ at: r ? Date.parse(r.at) : s.at, where: r ? `群組・${r.place ?? ''}` : '群組（群組紀錄翻不到這則，字是她寫的、出口檢查之前的）', text: r?.text ?? line, ...(r?.before ? { before: r.before } : {}) });
      } else {
        
        
        const g = gates.find((x) => String(x.after ?? '').includes(line) && x.before !== x.after);
        const was = g ? splitSay(g.before) : [], now = g ? splitSay(g.after) : [], i = now.findIndex((l) => bare(l) === line);
        const before = !g ? '' : was.length === now.length && i >= 0 ? (bare(was[i]) === line ? '' : was[i]) : g.before;
        push({ at: s.at, where: t.kind === '星夢' ? '私訊' : '私訊（她自己醒來說的）', text: line, ...(before ? { before } : {}) });
      }
    }
  }
  return out;
}


const FACTS = [[/^（這句話讓你想起/, '記憶卡：這句話翻到的舊東西'], [/^（你此刻/, '她此刻的心情'], [/^（這句是星夢從/, '從哪邊傳來'], [/^（程式(?:轉的字|正在轉字)/, '私訊音檔預聽'], [/^（小弟/, '小弟先看圖、先聽'], [/^（這段是程式附的/, '程式附的小雨原話'], [/^（你說要休息/, '她排的休息'], [/^（星夢在工作台讓你休息/, '工作台設定的休息'], [/梗/, '梗百科附註'], [/./, '程式附的事實']];
const factName = (f) => FACTS.find(([re]) => re.test(f))[1];
const CHECKS = { gate: '出口檢查：看過，沒改', claim: '說了沒做：比對過，沒事', trigger: '用了工具還沒記：沒有要提醒的' };




export function expand(t, { file = 'mind', logs = [], batches = [], checks = [], said = [] } = {}) {
  const first = t.steps[0]?.text ?? '', steps = [];
  const add = (tone, label, at, text = '', meta = '') => steps.push({ tone, label, meta: [at ? clock(at) : '', meta].filter(Boolean).join('　'), ...(text ? { text: cut(text) } : {}) });
  let why = '';
  if (file === 'group') {
    
    const all = first.split('\n'), cutAt = Math.max(1, all.findIndex((l) => /^(\[\d+\]|（整理）)/.test(l)));
    const head = all.slice(0, cutAt).join('\n'), body = all.slice(cutAt).join('\n').split(/\n\n(?=（)/);
    const rec = batches.findLast((x) => { const at = Date.parse(x.at); return at <= t.at + 1000 && t.at - at < 120_000; });
    why = `群組一批：${rec ? whyBatch(rec) : '為什麼給她這一批沒有紀錄'}`;
    add('in', '為什麼叫她', t.at, '', why);
    add('in', '她收到的字（群裡的話）', t.at, body[0]);
    add('note', '這一批開頭附的字（提示詞和事實）', 0, head, `${head.length} 字`);
    for (const f of body.slice(1)) add('note', factName(f), 0, f, `${f.length} 字`);
  } else {
    const [said0, ...facts] = first.split(/\n\n(?=（)/);
    if (t.kind === '星夢') {
      why = `星夢傳來（${/^（語音頻道）/.test(said0) ? '語音頻道聽寫' : /這句是星夢從 Discord/.test(first) ? 'Discord 私訊' : /這句是星夢從 QQ/.test(first) ? 'QQ 私訊' : '私訊'}）`;
      add('in', '為什麼叫她', t.at, '', why);
      add('in', '她收到的字', t.at, said0);
    } else {
      why = `程式叫醒她：${wakeOf(first)[1]}`;
      add('in', '為什麼叫她', t.at, '', why);
      add('in', '叫醒她的那段字', t.at, said0);
    }
    for (const f of facts) add('note', factName(f), 0, f, `${f.length} 字`);
    const r = t.kind === '星夢' ? recallFor(t, logs) : null;
    if (r?.left?.length) add('note', '記憶卡：翻到了但沒給她的', 0, r.left.map((x) => `- ${x.src}（分數 ${x.score}，${x.why}）${x.text}`).join('\n'));
  }
  if (t.ctx) add('note', '上下文', 0, '', [t.ctx.model ? `模型 ${t.ctx.model}` : '', `開頭 ${t.ctx.systemChars ?? '?'} 字＋最近的對話 ${t.ctx.recentChars ?? '?'} 字（${Math.round(t.ctx.recentTurns ?? 0)} ${t.ctx.arch === 'mai' ? '行' : '則來回'}）`, t.ctx.tools ? `可用工具 ${t.ctx.tools} 個` : ''].filter(Boolean).join('　'));
  
  const rest = [];
  let n = 0, last = 0;
  
  const keep = () => { for (const r of rest) if (r[5] === undefined) { last = Math.max(last, r[0]); r[5] = last; } };
  t.steps.forEach((s, i) => {
    if (s.kind === 'got' && i > 0) rest.push([s.at, s.from === '觸發器告訴她' ? 'note' : 'in', s.from === '觸發器告訴她' ? '程式照實告訴她一次（說了沒做／用了工具還沒記）' : s.from, s.text, '']);
    else if (s.kind === 'ask') {
      const u = s.usage ?? {}, asked = (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.outputTokens ?? 0) > 0; 
      if (asked) n += 1;
      rest.push([s.at, 'plan', asked ? `${s.stage === 'speak' ? '開口' : s.stage === 'plan' ? '想' : '問模型'}（第 ${n} 次問模型）` : '開口：想好的話直接用（沒有再問模型）',[s.think ? `模型的思考（沒有傳出去）：${s.think}` : '', s.inner ? `她想的（沒有傳出去）：${s.inner}` : ''].filter(Boolean).join('\n'), `${took(s.ms)}　進 ${(u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0)} 詞元（快取 ${u.cacheReadTokens ?? 0}）、出 ${u.outputTokens ?? 0}`]);
    } else if (s.kind === 'tool') rest.push([s.at, 'tool', `🔧 ${s.call.name}`, `${s.call.args}\n→ ${s.call.result}`, s.call.ms === null ? '還沒做完' : took(s.call.ms)]);
    else if (s.kind === 'stage') rest.push([s.at, 'note', '想完了，換開口', '', s.tools ? `用了 ${s.tools} 次工具` : '沒用工具']);
    else if (s.kind === 'gate' && file !== 'group') rest.push([s.at, 'note', '出口檢查：送出前改過', `原本：${s.before}\n改成：${s.after}`, '']);
    else if (s.kind === 'say') rest.push([s.at, 'say', SILENT.test(s.text) ? '她決定不說話' : file === 'group' ? '她寫的（出口檢查之前）' : s.early ? '她說的（第一句先送出去念）' : '她說的', s.text, '']);
  });
  keep();
  for (const c of checks) if (c.time >= t.at && c.time <= (t.end ?? Infinity) && CHECKS[c.data?.check]) rest.push([c.time, 'note', CHECKS[c.data.check], '', c.data.ms ? took(c.data.ms) : '']);
  
  if (file === 'group') for (const x of said) rest.push([x.at, 'say', x.before ? '送進群裡（出口檢查改過）' : '送進群裡', x.before ? `原本：${x.before}\n改成：${x.text}` : x.text, x.where]);
  rest.map((r, i) => [r, i]).sort((a, b) => (a[0][5] ?? a[0][0]) - (b[0][5] ?? b[0][0]) || a[1] - b[1]).forEach(([[at, tone, label, text, meta]]) => add(tone, label, at, text, meta));
  const u = t.usage;
  add('done', t.running ? '這一輪還在跑' : '這一輪結束', t.end ?? 0, '', `${t.end ? `${took(t.end - t.at)}　` : ''}問了 ${u.calls} 次模型：進 ${u.in + u.cache} 詞元（快取 ${u.cache}）、出 ${u.out}`);
  return { why, steps };
}

const memo = new Map(); 
const rowsOf = (file, bytes) => {
  let st;
  try { st = fs.statSync(file); } catch { return []; }
  const k = `${st.size}:${st.mtimeMs}:${bytes}`, c = memo.get(file);
  if (c?.k === k) return c.rows;
  const rows = tailRows(file, bytes);
  memo.set(file, { k, rows });
  return rows;
};


export function loadSays(ctx) {
  const dir = ctx.bridgeDir, at = (f, n = TAIL) => rowsOf(path.join(dir, f), n);
  const mindEv = at('mind-events.jsonl'), groupEv = at('group-events.jsonl'), rows = at('group-log.jsonl', 2_000_000);
  const mine = rows.filter((r) => r.mine), taken = new Set();
  const sids = new Map([...mindEv, ...groupEv].filter((e) => e.type === 'user/message').map((e) => [e.time, e.sid ?? '']));
  const byKey = new Map(), says = [];
  for (const [file, ev] of [['mind', mindEv], ['group', fromGroupMind(groupEv)]]) {
    const checks = ev.filter((e) => e.type === 'mind/check');
    for (const t of turnsOf(ev)) {
      const said = saysOf(t, file, mine, taken);
      for (const s of said) { says.push(s); byKey.set(s.key, { t, file, said, checks }); }
    }
  }
  says.sort((a, b) => b.at - a.at);
  const turnOf = (s) => {
    const x = byKey.get(s.key);
    return x ? { t: x.t, file: x.file, sid: sids.get(x.t.at) ?? '', opts: { file: x.file, checks: x.checks, said: x.said, logs: x.file === 'mind' ? at('recall-log.jsonl', 700_000) : [], batches: x.file === 'group' ? at('group-batch.jsonl', 300_000) : [] } } : null;
  };
  return { says, turnOf };
}

const stamp = (at) => clockStamp(new Date(at)).slice(5, 16); 

const lightOf = ({ turn, ...x }) => ({ ...x, when: stamp(x.saidAt ?? x.turnAt), marked: stamp(x.at) });

export default {
  
  id: 'review', title: '復盤：哪一句不對、那一輪怎麼來的', order: 7, wide: true, hidden: true,
  async data(ctx, { file = path.join(ctx.bridgeDir, 'review.json') } = {}) {
    const items = readReview(file), count = (s) => items.filter((x) => x.status === s).length;
    return {
      summary: count('todo') ? [{ label: '復盤待查', value: `${count('todo')} 筆` }] : [],
      blocks: [
        { type: 'review', statuses: STATUS, max: { why: REVIEW.why, note: REVIEW.note }, items: [...items].reverse().map(lightOf) },
      ],
    };
  },
  
  async detail(ctx, { k, q = '', key = '', id = '' } = {}, { file = path.join(ctx.bridgeDir, 'review.json') } = {}) {
    if (k === 'item') { const it = readReview(file).find((x) => x.id === id); return it ? { turn: it.turn ?? { why: '', steps: [] } } : null; }
    const { says, turnOf } = loadSays(ctx), have = new Set(readReview(file).map((x) => x.id));
    if (k === 'says') {
      const words = String(q).trim().toLowerCase().split(/\s+/).filter(Boolean);
      const hit = says.filter((s) => { const hay = `${s.text}\n${s.before ?? ''}\n${s.where}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
      return { total: hit.length, says: hit.slice(0, FOUND).map((s) => ({ ...s, when: stamp(s.at), ...(have.has(s.key) ? { marked: true } : {}) })) };
    }
    if (k === 'say') { const s = says.find((x) => x.key === key), x = s && turnOf(s); return x ? { say: { ...s, when: stamp(s.at), ...(have.has(s.key) ? { marked: true } : {}) }, turn: expand(x.t, x.opts) } : null; }
    return null;
  },
  actions: [
    { id: 'mark', label: '這句不對', run: async (ctx, args) => {
      const { says, turnOf } = loadSays(ctx), s = says.find((x) => x.key === String(args?.key ?? '')), x = s && turnOf(s);
      if (!x) return { ok: false, note: '找不到這一則（事件檔裡已經翻不到那一輪了）。' };
      const { key, at, ...rest } = s;
      const { added } = addReview({ id: key, ...rest, saidAt: at, sid: x.sid, why: args?.why, turn: expand(x.t, x.opts) }, { file: path.join(ctx.bridgeDir, 'review.json'), now: ctx.now() });
      return { ok: true, note: added ? `標下了：「${s.text.slice(0, 30)}」，在清單裡等著查。` : '這一則之前標過，原因和那一輪換成現在的了。' };
    } },
    { id: 'set', label: '改狀態和備註', run: async (ctx, args) => {
      const it = setReview(String(args?.id ?? ''), { status: args?.status, note: args?.note, why: args?.why }, { file: path.join(ctx.bridgeDir, 'review.json'), now: ctx.now() });
      return it ? { ok: true, note: `存好了：${STATUS[it.status]}。` } : { ok: false, note: '找不到這一筆，或狀態不對。' };
    } },
    { id: 'drop', label: '從清單刪掉', confirm: '把這一筆從復盤清單刪掉？（標錯的才刪；查完的改狀態就好）', tone: 'danger', run: async (ctx, args) => (dropReview(String(args?.id ?? ''), path.join(ctx.bridgeDir, 'review.json')) ? { ok: true, note: '刪掉了。' } : { ok: false, note: '找不到這一筆。' }) },
  ],
};
