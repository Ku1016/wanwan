



import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { deliveryOf, outcome } from '../../dsh-bridge/lib/qq-delivery.js';
import { clockStamp, SILENT } from '../../dsh-bridge/lib/home.js';
import { LEGACY_HOME_DIR } from '../../dsh-bridge/lib/paths.js';
import { HELPER_DIR, HELPER_GROUP } from '../../dsh-bridge/lib/helper.js';

const TURNS = 30; 
const textOf = (content) => (Array.isArray(content) ? content : []).map((b) => b?.text ?? '').join('\n');


export const draftLabel = kind => ({rewrite:'草稿重寫',silent:'寫稿時選擇不說話',empty:'空稿，沒有交付',unsent:'草稿未交付'})[kind] || '開口';
const HINT = /\n\n（(?:這句話讓你想起|你此刻心裡|這句是星夢從|他說到「|他這句裡說了|小弟|程式轉的字|程式正在轉字)/;



export function turnsOf(events, delivery) {
  const out = [];
  let t = null;
  let mark = 0; 
  let gates = []; 
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === 'user/message') {
      if (!t) { t = { at: e.time, kind: d.source?.kind === 'user' ? '星夢' : d.source?.kind === 'group' ? '群組' : '醒來', got: [], ctx: null, said: [], inner: [], gates: [], tools: [], steps: [], usage: { in: 0, cache: 0, out: 0, calls: 0 } }; gates = []; }
      
      const { firstAt, batchAt } = d.source ?? {};
      if (!t.got.length && t.kind === '群組' && Number.isSafeInteger(firstAt) && Number.isSafeInteger(batchAt) &&
          firstAt >= 0 && firstAt <= batchAt && batchAt <= t.at) t.batchTime = { firstAt, batchAt };
      
      const from = !t.got.length ? '' : d.source?.kind === 'user' ? '他中途又傳來' : d.source?.kind === 'group' ? '群組又傳來' : '觸發器告訴她';
      t.got.push(`${from ? `（${from}）` : ''}${textOf(d.content)}`);
      t.steps.push({ kind: 'got', at: e.time, from: from || '她收到的', text: textOf(d.content) });
      mark = e.time;
    } else if (!t) continue;
    else if (e.type === 'mind/progress') t.phase = { phase: d.phase, waiting: d.waiting === true, at: e.time };
    else if (e.type === 'mind/stage') { t.steps.push({ kind: 'stage', at: e.time, tools: d.tools ?? 0 }); mark = e.time; } 
    else if (e.type === 'mind/context') { t.ctx = d; mark = e.time; } else if (e.type === 'mind/gate') { t.gates.push(d); gates.push({ kind: 'gate', at: e.time, before: d.before, after: d.after }); } 
    else if (e.type === 'assistant/message') {
      const s = textOf(d.message?.content);
      const current = t.phase;
      delete t.phase;
      const status = d.replyBatch && delivery?.status(d.replyBatch);
      if (d.replyBatch && !d.inner) (t.batches ??= []).push(d.replyBatch);
      if (d.draft && d.inner) (t.writes ??= []).push({[d.draft]:true});
      if (s) (d.inner ? t.inner : t.said).push(s); 
      
      const asked = Object.keys(d.usage ?? {}).length > 0;
      if (asked) {
        t.usage.in += d.usage.inputTokens ?? 0; t.usage.cache += d.usage.cacheReadTokens ?? 0; t.usage.out += d.usage.outputTokens ?? 0; t.usage.calls += 1;
        t.steps.push({ kind: 'ask', at: e.time, ms: e.time - (current?.waiting ? current.at : mark), ...(current?.phase === 'rewrite' && {rewrite:true}), usage: d.usage, inner: d.inner ? s : '', ...(d.draft && {draft:d.draft}), ...(d.personaChars !== undefined && {personaChars:d.personaChars}), stage: d.stage ?? '', think: typeof d.think === 'string' ? d.think : '' }, ...gates.splice(0)); 
        mark = e.time;
      }
      if ((s || d.replyBatch && d.sticker) && !d.inner) t.steps.push({ kind: 'say', at: e.time, text: s || '（表情包）', early: !asked, ...(status && {status}) });
    } else if (e.type === 'tool/call') { delete t.phase; const c = { id: d.callId, name: d.name, args: d.arguments, result: '', at: e.time, ms: null }; t.tools.push(c); t.steps.push({ kind: 'tool', at: e.time, call: c }); } else if (e.type === 'tool/result') { delete t.phase; const c = t.tools.find((x) => x.id === d.message?.toolCallId); if (c) { c.result = textOf(d.message?.content); c.ms = e.time - c.at; } mark = e.time; } else if (e.type === 'turn/end') { delete t.phase; out.push({ ...t, end: e.time }); t = null; }
  }
  if (t) out.push({ ...t, running: true });
  for (const turn of out) {
    if (turn.kind !== '群組' && !turn.batches && !turn.writes) continue;
    const waited = turn.tools.some(c=>c.name==='wait' && c.result==='好，這一輪不說話。');
    const status = outcome({...turn,waited}, delivery);
    if (status) turn.status = status;
  }
  return out;
}

const clock = (at) => new Date(at).toTimeString().slice(0, 8); 
const took = (ms) => (ms < 1000 ? `${ms} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`);
const tokens = (u) => `進 ${(u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0)} 詞元（其中快取 ${u.cacheReadTokens ?? 0}）、出 ${u.outputTokens ?? 0}`;



export function stepsOf(t, recall = '') {
  let n = 0;
  const steps = t.steps.map((s) => {
    if (s.kind === 'got') return { tone: 'in', label: s.from, meta: clock(s.at), text: s.text };
    if (s.kind === 'stage') return { tone: 'note', label: 'Planner 想完了，換開口', meta: clock(s.at), text: s.tools ? `這一輪用了 ${s.tools} 次工具，接著只寫要說出口的話（這次不給工具）` : '這一輪沒用工具，接著只寫要說出口的話' };
    if (s.kind === 'ask') {
      n += 1;
      
      const ctx = n === 1 && t.ctx ? [t.ctx.model ? `模型 ${t.ctx.model}` : '', t.ctx.arch === 'mai' ? `系統提示 ${t.ctx.systemChars} 字 · 最近聊天 ${t.ctx.recentChars} 字（${t.ctx.recentTurns} 行）` : `上下文：開頭 ${t.ctx.systemChars} 字＋最近的對話 ${t.ctx.recentChars} 字（${t.ctx.recentTurns} 則來回，從 ${t.ctx.start ? clockStamp(new Date(t.ctx.start)) : '頭'} 開始）`, t.ctx.tools ? `可用工具 ${t.ctx.tools} 個` : ''].filter(Boolean).join('　') : '';
      
      const label = s.stage === 'plan' ? `Planner（第 ${n} 次想）` : s.stage === 'speak' ? `開口（第 ${n} 次問模型）` : `問模型（第 ${n} 次）`;
      return { tone: 'plan', label, meta: [clock(s.at), took(s.ms), tokens(s.usage), ctx].filter(Boolean).join('　'), text: [s.think ? `她想的（模型的思考，沒有傳出去）：${s.think}` : '', s.inner ? `${s.stage === 'plan' ? '她想的' : '她心裡的話'}（沒有傳出去）：${s.inner}` : ''].filter(Boolean).join('\n') };
    }
    if (s.kind === 'gate') return { tone: 'note', label: '出口檢查：送出前她自己改過', meta: '', text: `原本：${s.before}\n改成：${s.after}` };
    if (s.kind === 'say') return { tone: 'say', label: SILENT.test(s.text) ? '她決定不說話' : s.early ? '她說的（第一句先送出去念）' : '她說的', meta: clock(s.at), text: s.text };
    return { tone: 'tool', label: `🔧 ${s.call.name}`, meta: `${clock(s.at)}　${s.call.ms === null ? '還沒做完' : took(s.call.ms)}`, text: `${s.call.args}\n→ ${String(s.call.result).slice(0, 600)}` };
  });
  if (recall) steps.splice(1, 0, { tone: 'note', label: '回憶卡', meta: '', text: recall });
  const u = t.usage;
  steps.push({ tone: 'done', label: t.running ? '這一輪還在跑' : '輪次結果', meta: `${t.end ? `${took(t.end - t.at)}　` : ''}問了 ${u.calls} 次模型：進 ${u.in + u.cache} 詞元（其中 ${u.cache} 是快取，比較便宜）、出 ${u.out}`, text: '' });
  return steps;
}


export function splitQuote(text) {
  const m = /^（(?:引用 ([^：]{1,40})：|回覆 (.{1,40}?)那則)「([\s\S]*?)」[^）\n]*）\n?/.exec(String(text ?? ''));
  return m ? { quote: { who: m[1] ?? m[2], text: m[3] }, text: String(text).slice(m[0].length).trim() } : { quote: null, text: String(text ?? '') };
}





const ms = (n) => (n < 1000 ? `${n}ms` : `${(n / 1000).toFixed(2)}s`);

export function toolSaid(c) {
  if (!['discord_say', 'voice_say'].includes(c.name) || /^\[沒送出/.test(String(c.result))) return [];
  let a = {};
  try { a = JSON.parse(c.args); } catch { return []; }
  if (!String(a.text ?? '').trim()) return [];
  const where = a.to === 'group' || a.group ? `傳到${a.group ? ` ${a.group}` : '群組'}` : '';
  const how = [c.name === 'voice_say' ? '用聲音說' : '', where].filter(Boolean).join('、');
  return [{ who: how ? `汀晚（${how}）` : '汀晚', at: clock(c.at), text: String(a.text).trim(), mine: true }];
}
export function roundOf(t, n, recall = '') {
  const said = t.steps.flatMap((s) => (s.kind === 'say' ? [{ who: '汀晚', at: clock(s.at), text: s.text, mine: true }] : s.kind === 'tool' ? toolSaid(s.call) : []));
  const first = t.got[0].split(HINT)[0];
  
  const [head, ...lines] = first.split('\n');
  const msg = t.kind === '星夢' ? { who: '星夢', at: clock(t.at), ...splitQuote(first) }
    : t.kind === '群組' ? { who: '群組', at: clock(t.at), quote: null, text: lines.join('\n').trim() || head }
      : { who: '程式叫醒她', at: clock(t.at), quote: null, text: lines.length ? `${head}\n${lines[0]}` : head };
  let asks = 0;
  const steps = [];
  t.steps.forEach((s, i) => {
    if (s.kind === 'got' && i > 0) steps.push({ tone: 'note', label: s.from, meta: clock(s.at), text: s.text });
    else if (s.kind === 'ask') {
      asks += 1;
      
      const ctx = asks === 1 && t.ctx ? `模型: ${t.ctx.model ?? '沒記'}　最近聊天 ${Math.round(t.ctx.recentTurns ?? 0)} ${t.ctx.arch === 'mai' ? '行' : '則'} / 可用工具 ${t.ctx.tools ?? '沒記'}` : `第 ${asks} 次`;
      steps.push({ tone: 'plan', label: s.draft ? draftLabel(s.draft) : s.rewrite ? '重寫回覆' : s.stage === 'speak' ? '開口' : s.stage === 'plan' ? 'Planner' : '問模型', meta: `${ctx}　${clock(s.at)} ${ms(s.ms)}`, text: [s.think ? `她想的（模型的思考）：${s.think}` : '', s.inner && !SILENT.test(s.inner) ? s.inner : ''].filter(Boolean).join('\n') });
      if (asks === 1 && recall) steps.push({ tone: 'note', label: '回憶卡', meta: '這句話翻到的舊記憶', text: recall }); 
    } else if (s.kind === 'tool') {
      steps.push({ tone: 'tool', label: s.call.name, meta: s.call.ms === null ? `${clock(s.at)} 還沒做完` : `${clock(s.at)}-${clock(s.at + s.call.ms)} ${ms(s.call.ms)}`, text: `${s.call.args}\n→ ${String(s.call.result).slice(0, 600)}` });
      
      for (const h of s.call.sub ?? []) steps.push({ tone: 'tool', label: `小弟・${h.name.replace(/^mcp__\w+?__/, '')}`, meta: clock(h.at), text: `${h.args.slice(0, 300)}${h.result ? `\n→ ${h.result.slice(0, 300)}` : ''}` });
    }
    else if (s.kind === 'gate') steps.push({ tone: 'note', label: '送出前她自己改過', meta: '', text: `原本：${s.before}\n改成：${s.after}` });
    else if (s.kind === 'stage') steps.push({ tone: 'note', label: 'Planner 想完了', meta: `${clock(s.at)} ${s.tools ? `用了 ${s.tools} 次工具` : '沒用工具'}，換開口` });
  });
  const spoke = said.filter((x) => !SILENT.test(x.text)).length;
  steps.push({ tone: 'done', label: '輪次結果', meta: t.running ? '這一輪還在跑' : t.status ? clock(t.end) + '　' + t.status : `${clock(t.end)} ${t.tools.length ? `用了 ${t.tools.length} 次工具` : '沒用工具'}，${spoke ? `說了 ${spoke} 則` : said.length ? '她決定不說話' : '沒說話'}。` });
  const u = t.usage;
  const timing = batchNote(t);
  return { key: t.at, badge: `第 ${n} 輪`, range: `${clock(t.at)}${t.end ? `-${clock(t.end)}` : ''}`, right: `${timing ? timing + ' · 開輪後 ' : ''}${t.end ? `${((t.end - t.at) / 1000).toFixed(2)}s · ` : '還在跑 · '}${u.in + u.cache + u.out} tok`, msg, steps, said };
}


export const recallFor = (turn, logs) => { const said = turn.got[0].split(HINT)[0]; return logs.findLast((l) => l.q && said.startsWith(l.q) && Date.parse(l.at) <= turn.at && turn.at - Date.parse(l.at) < 5 * 60_000) ?? null; };



function unzstd(buf) {
  const starts = [];
  for (let i = buf.indexOf(ZSTD); i >= 0; i = buf.indexOf(ZSTD, i + 1)) starts.push(i);
  starts.push(buf.length);
  let out = '', from = starts[0] ?? buf.length;
  for (const end of starts.slice(1)) {
    try { out += zlib.zstdDecompressSync(buf.subarray(from, end)).toString('utf8'); from = end; } catch { /* 公開版省略內部註記 */ }
  }
  return out;
}
const ZSTD = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);


export const dshSessionsDir = (home) => path.join(os.homedir(), '.dsh', 'sessions', `--${home.replace(/[:\\/]+/g, '-')}--`);
const cache = new Map(); 


export function dshGroupEvents(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).map((d) => path.join(dir, d, 'session.v4.jsonl.zstd')).filter((f) => fs.existsSync(f)).map((f) => ({ f, mtime: fs.statSync(f).mtimeMs })).sort((a, b) => b.mtime - a.mtime); } catch { return []; }
  const picked = [];
  for (const { f, mtime } of files) {
    if (picked.length >= 2) break;
    let c = cache.get(f);
    if (!c || c.mtime !== mtime) {
      const events = unzstd(fs.readFileSync(f)).split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
      c = { mtime, events };
      cache.set(f, c);
    }
    if (c.events[0]?.agentPreset === 'xiaxi-group') picked.unshift(c.events);
  }
  return picked.flat();
}


function sessionEvents(f) {
  try {
    const mtime = fs.statSync(f).mtimeMs;
    let c = cache.get(f);
    if (!c || c.mtime !== mtime) { c = { mtime, events: unzstd(fs.readFileSync(f)).split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }) }; cache.set(f, c); }
    return c.events;
  } catch { return []; }
}




export function helperCalls(dir, sessions = 3) {
  let files = [];
  try { files = fs.readdirSync(dir).map((d) => path.join(dir, d, 'session.v4.jsonl.zstd')).filter((f) => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(0, sessions); } catch { return []; }
  const out = [];
  for (const f of files) {
    const events = sessionEvents(f);
    const got = new Map(events.filter((e) => e.type === 'tool/result').map((e) => [e.data?.message?.toolCallId, textOf(e.data?.message?.content)]));
    for (const e of events) if (e.type === 'tool/call') out.push({ at: e.time, name: String(e.data?.name ?? ''), args: String(e.data?.arguments ?? '{}'), result: got.get(e.data?.callId) ?? '' });
  }
  return out.sort((a, b) => a.at - b.at);
}


export function withHelperSteps(turns, calls = []) {
  const asks = turns.flatMap((t) => t.tools.filter((c) => c.name === 'helper')).sort((a, b) => a.at - b.at);
  asks.forEach((c, i) => { const end = Math.min(asks[i + 1]?.at ?? Infinity, c.at + 15 * 60_000); c.sub = calls.filter((h) => h.at >= c.at && h.at < end); });
  return turns;
}




export function fromDsh(events) {
  const out = [];
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === 'user/message') {
      if (d.source?.kind !== 'plugin:xiaxi-group') continue;
      out.push({ type: 'user/message', time: e.time, data: { content: d.content, source: { kind: 'group' } } });
    } else if (e.type === 'assistant/message') {
      const blocks = d.message?.content ?? [];
      const think = blocks.filter((b) => b.type === 'reasoning').map((b) => b.text).join('\n').trim();
      const said = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (think || !said) out.push({ type: 'assistant/message', time: e.time, data: { message: { content: think ? [{ type: 'text', text: think }] : [] }, inner: true, stage: 'plan', usage: d.usage ?? {} } });
      if (said) out.push({ type: 'assistant/message', time: e.time, data: { message: { content: [{ type: 'text', text: said }] }, usage: think ? {} : (d.usage ?? {}) } });
    } else if (['tool/call', 'tool/result', 'turn/end'].includes(e.type)) out.push(e);
  }
  return out;
}


export const fromGroupMind = (events) => events.map((e) => (e.type === 'user/message' && e.data?.source?.kind === 'plugin:xiaxi-group' ? { ...e, data: { ...e.data, source: { ...e.data.source, kind: 'group' } } } : e));




export function withGroupGates(events, logRows) {
  const out = [...events];
  for (const r of logRows) {
    if (!r?.mine || !r.before) continue;
    const at = Date.parse(r.at);
    const last = out.findLast((e) => e.type === 'assistant/message' && e.time <= at);
    if (!last || at - last.time > 60_000) continue; 
    out.splice(out.findIndex((e) => e.type === 'assistant/message' && e.time === last.time), 0, { type: 'mind/gate', time: last.time, data: { before: r.before, after: r.text } });
  }
  return out;
}


function batchNote(t) {
  if (!t.batchTime) return '';
  const plans = t.steps.filter(s => s.kind === 'ask' && s.stage === 'plan');
  const elapsed = t.batchTime.batchAt - t.batchTime.firstAt;
  return '收訊等待 ' + took(elapsed) + (plans.length ? ' · 思考 ' + took(plans.reduce((n,s) => n+s.ms,0)) : '');
}




export function turnProgress(t, all, now = Date.now()) {
  if (!t.running || now - t.at > 10 * 60_000) return null;
  const same = all.filter((x) => !x.running && x.end && x.kind === t.kind).slice(-40);
  const tooled = same.filter((x) => (x.tools.length > 0) === (t.tools.length > 0));
  const past = (tooled.length >= 5 ? tooled : same).map((x) => x.end - x.at).sort((a, b) => a - b);
  const expect = Math.max(past.length ? past[Math.floor(past.length / 2)] : 8000, 1);
  const open = t.tools.find((c) => c.ms === null);
  const phase = open ? `用 ${open.name}` : t.phase ? phaseLabel(t.phase) : t.steps.some((s) => s.kind === 'stage') ? '開口' : '想';
  const wait = t.phase?.waiting ? `這次已等 ${Math.max(0, Math.floor((now - t.phase.at) / 1000))} 秒，` : '';
  const timing = batchNote(t);
  return { label: `這一輪：${phase}`, note: `${timing ? timing + ' · ' : ''}${wait}問了 ${t.usage.calls} 次模型${t.tools.length ? `、用了 ${t.tools.length} 次工具` : ''}`, start: t.at, done: 0, cur: expect, total: expect };
}


export function phaseLabel({phase, waiting}) {
  const label = {plan:'規劃', speak:'寫回覆', rewrite:'重寫回覆', tool:'使用工具'}[phase] ?? '處理中';
  return label + (waiting ? '・等待模型回應' : '');
}


function cardsOf(all, recallOf = () => '', now = Date.now()) {
  const nth = new Map(); const perDay = {};
  for (const t of all) { const d = clockStamp(new Date(t.at)).slice(0, 10); perDay[d] = (perDay[d] ?? 0) + 1; nth.set(t, perDay[d]); }
  return all.slice(-TURNS).reverse().map((t) => { const r = roundOf(t, nth.get(t), recallOf(t)), p = turnProgress(t, all, now); return p ? { ...r, progress: p } : r; });
}

export default {
  id: 'mind', title: '她怎麼想的', order: 5, wide: true, 
  
  
  
  
  async data(ctx, { groupDir = dshSessionsDir(LEGACY_HOME_DIR), helperDir = dshSessionsDir(HELPER_DIR), helperGroupDir = dshSessionsDir(HELPER_GROUP.dir) } = {}) {
    
    const all = withHelperSteps(turnsOf(ctx.readTail(path.join(ctx.bridgeDir, 'mind-events.jsonl'), 1500)), helperCalls(helperDir));
    const logs = ctx.readTail(path.join(ctx.bridgeDir, 'recall-log.jsonl'), 300);
    
    const items = cardsOf(all, (t) => {
      const r = t.kind === '星夢' ? recallFor(t, logs) : null;
      return r ? `給了：${r.sent?.length ? r.sent.join('、') : '一張都沒有'}${r.left?.length ? `\n沒給的：\n${r.left.map((x) => `- ${x.src}（分數 ${x.score}，${x.why}）${x.text}`).join('\n')}` : ''}` : '';
    }, ctx.now?.() ?? Date.now());
    const group = cardsOf(withHelperSteps(turnsOf(withGroupGates([...fromDsh(dshGroupEvents(groupDir)), ...fromGroupMind(ctx.readTail(path.join(ctx.bridgeDir, 'group-events.jsonl'), 1500))], ctx.readTail(path.join(ctx.bridgeDir, 'group-log.jsonl'), 400)), deliveryOf(ctx.bridgeDir)), helperCalls(helperGroupDir)), () => '', ctx.now?.() ?? Date.now());
    
    const bars = [['私訊', items[0]], ['群組', group[0]]].filter(([, it]) => it?.progress).map(([w, it]) => ({ ...it.progress, label: `${w}・${it.progress.label}` }));
    
    return { ...(bars.length ? { bars } : {}), blocks: [{ type: 'rounds', items, empty: '新腦上線後她還沒收到話、也還沒醒過。', views: [
      { label: '私訊（她自己的程式）', items, empty: '新腦上線後她還沒收到話、也還沒醒過。' },
      { label: '群組', items: group, empty: '群組那段還沒收到話，也讀不到 DSH 群組那一段（搬出 DSH 之前）的對話（DSH 沒開過群組、或對話檔的格式變了）。' },
    ] }] };
  },
};
