

import { EVENT_GAP, eventTopics } from '../dsh-bridge/lib/owner-event.js';
import { batchRooms } from '../dsh-bridge/lib/rooms.js';
import { deliveredPairs } from '../dsh-bridge/lib/room-pairs.js';
import { question, reactions, humanReferences } from '../dsh-bridge/lib/qq-rsi.js';
import { toTw } from '../dsh-bridge/lib/tw.js';

const span = 600_000;
const flat = s => String(s ?? '').replace(/\s+/g,' ').trim();
const dateOf = t => new Date(t + 8 * 3600_000).toISOString().slice(0,10);


function counts() {
  return { n:0, first:0, after:0, joined:0, objection:0, corrected:0, either:0, neutral:0, checking:0, missing:0, observed:0, priority:0 };
}

const groups = { self:'回汀晚', owner:'回星夢', other:'回其他群友', unknown:'對象不確定', legacy:'舊資料未記', inferred:'推定對象', unlinked:'沒有可核對引用' };


function intended(to) {
  if (!to) return 'legacy';
  const {re, at=[]} = to;
  if (to.manyOthers || re==='unknown' || re==='unconfirmed' || at.includes('all')) return 'unknown';
  const roles = new Set(at);
  if (re==='typed') {
    roles.delete('self');
    roles.add('owner');
  } else if (re) roles.add(re);
  const [only] = roles;
  return roles.size===1 && ['self','owner','other'].includes(only) ? only : 'unknown';
}


function audienceOf(reply, sources) {
  if (reply.inferred) return 'inferred';
  const origin = sources.get(String(reply.replyNo));
  if (!reply.replyNo || !origin || origin.mine || origin.voice || !(Date.parse(origin.at)<Date.parse(reply.at))) return 'unlinked';
  return intended(origin.to);
}


function countAudience(audience, parts, at, now) {
  
  const linked = parts.filter(p=>p.audience!=='unlinked' && p.audience!=='inferred');
  const ids = new Set(linked.map(p=>p.replyNo));
  const key = ids.size>1 ? 'unknown' : linked[0]?.audience ?? (parts.some(p=>p.audience==='inferred') ? 'inferred' : 'unlinked');
  const stats = audience[key];
  stats.batches++;
  if (now-at<span) return;
  stats.observed++;
  if (parts.some(p=>p.type==='對象')) stats.mistaken++;
  if (parts.some(p=>p.type==='接續')) stats.joined++;
}


function deliveredSpeech(rows, room, sent, receipts, now, trackEvents, overlaps) {
  const seen = new Map(), speech = new Map();
  const confirmed = new Map(), sources = new Map();
  for (const r of rows) if (r.room===room && r.no) {
    const key = String(r.no);
    sources.set(key,sources.has(key) ? null : r);
  }
  const out = sent.filter(x=>x.room===room && x.replyBatch && !x.voice && !x.face).map(x=>({...x,time:Date.parse(x.at)}));
  const mine = rows.filter(x=>x.room===room && x.mine && !x.voice && !x.elsewhere && !x.viaSelf && !x.quotedAccount);
  for (const r of mine) {
    const time = Date.parse(r.at);
    seen.set(time,(seen.get(time) ?? 0)+1);
  }
  for (const r of mine) {
    const t = Date.parse(r.at);
    if (!r.text) continue;
    const near = out.filter(x=>Math.abs(x.time-t)<=2000);
    const ids = new Set(near.map(x=>x.replyBatch));
    if (ids.size>1 && trackEvents) for (const id of ids) overlaps.add(id);
    if (seen.get(t)!==1 || ids.size!==1) continue;
    const same = near.filter(x=>flat(x.text)===flat(r.text));
    if (same.length!==1) continue;
    const {replyBatch:id,replyPart:part} = same[0];
    const receipt = receipts.get(id+'/'+part);
    if (receipt?.state!=='accepted') continue;
    const at = receipt.at ?? t;
    if (!Number.isFinite(at) || at<t-2000 || at>=now) continue;
    confirmed.set(r,{at,id,part});
  }
  
  const timeline = rows.map(r=>confirmed.has(r) ? {...r,at:new Date(confirmed.get(r).at).toISOString()} : r)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const events = new Map(reactions(timeline,room,now).map(r=>[r.at,r.type]));
  
  const verified = trackEvents && timeline.map(r=>r.mine || r.to && !r.viaSelf ? r : {...r,to:{}});
  const eventTypes = new Map(verified ? reactions(verified,room,now).map(r=>[r.at,r.type]) : []);
  const times = new Set();
  for (const r of timeline) if (r.mine) {
    const at=Date.parse(r.at);
    if (times.has(at)) { events.delete(at); eventTypes.delete(at); }
    times.add(at);
  }
  for (const [r,{at,id,part}] of confirmed) {
    if (!speech.has(id)) speech.set(id,[]);
    speech.get(id).push({at,part,text:flat(r.text),type:events.get(at),eventType:eventTypes.get(at),replyNo:String(r.replyNo),audience:audienceOf(r,sources)});
  }
  return {speech,confirmed};
}


function correctionIndex(lessons, room, speech, outbox, receipts, here, confirmed) {
  const matched = new Set(), delivered = new Map();
  
  for (const r of outbox) {
    if (r.room!==room || !r.replyBatch || !r.text || r.face || r.voice) continue;
    const receipt = receipts.get(r.replyBatch+'/'+r.replyPart);
    if (receipt?.state!=='accepted') continue;
    const key = flat(r.text);
    if (!delivered.has(key)) delivered.set(key,[]);
    delivered.get(key).push({id:r.replyBatch,at:receipt.at ?? Date.parse(r.at)});
  }
  let missing = 0;
  
  const said = new Map();
  for (const r of here) if ((r.mine || r.viaSelf) && r.text && !confirmed.has(r)) {
    const key = flat(r.text);
    if (!said.has(key)) said.set(key,[]);
    said.get(key).push(Date.parse(r.at));
  }
  for (const item of lessons.flatMap(x=>[x,...(x.also ?? [])])) {
    if (item.from!=='group:'+room || !item.her) continue;
    const her = flat(item.her), near = at=>at<item.at && item.at-at<=span;
    const same = [...speech].filter(([,rows])=>rows.some(r=>r.at<item.at && item.at-r.at<=span && her && r.text===her));
    if (same.length===1 && !said.get(her)?.some(near) &&
        !delivered.get(her)?.some(r=>r.id!==same[0][0] && near(r.at))) matched.add(same[0][0]);
    else missing++;
  }
  return {matched,missing};
}


function answerKey(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}\p{Default_Ignorable_Code_Point}\u20e3]/gu,'');
}


function deliveryIndex(queued, receipts) {
  const settled=new Map(), accepted=new Map();
  
  for (const q of queued) settled.set(q.id,settled.has(q.id) ? null : q);
  for (const r of receipts) {
    accepted.set(r.id+'/'+r.part,r);
    const q=settled.get(r.id);
    if (q && (!Number.isSafeInteger(r.part) || r.part<1 || r.part>q.total)) settled.set(r.id,null);
  }
  return {settled,accepted};
}


function answerStats(room, rounds, outbox, speech, corrections, map, now, settled, accepted, overlaps, here) {
  const byModel = new Map(), authors = new Map(), sent = new Map(), events = new Map(), songs = new Map();
  const began = new Map(), places = new Map();
  for (const x of outbox) {
    if (x.room!==room || !x.replyBatch) continue;
    if (!sent.has(x.replyBatch)) sent.set(x.replyBatch,[]);
    sent.get(x.replyBatch).push(x);
  }
  for (const r of rounds) {
    if (r.where!=='group' || !(r.at<now) || !Array.isArray(r.batches) || !r.batches.every(b=>map.get(b)===room)) continue;
    const drafts = (r.writes ?? []).filter(w=>w?.delivered && !w.unsent && !w.rewrite);
    const model = drafts.length===1 && (drafts[0].model || r.model || '未記錄');
    if (model && r.batches.length===1) {
      const {event,songMemory} = drafts[0];
      began.set(r.batches[0],r.at);
      if (r.place) places.set(r.batches[0],r.place);
      if (event) events.set(r.batches[0],event);
      if ([1,2,3].includes(songMemory)) songs.set(r.batches[0],songMemory);
    }
    for (const id of r.batches) authors.set(id,authors.has(id) ? null : model);
  }
  
  const deliveredAt = new Map(), simultaneous = new Set();
  if (events.size || songs.size) for (const [id,batch] of sent) for (const x of batch) {
    if (x.voice || x.face || !flat(x.text)) continue;
    const r = accepted.get(id+'/'+x.replyPart);
    if (r?.state!=='accepted' || !Number.isFinite(r.at) || r.at>=now) continue;
    const other = deliveredAt.get(r.at);
    if (other && other!==id) simultaneous.add(other).add(id);
    else deliveredAt.set(r.at,id);
  }
  const batches = [];
  for (const [id, model] of authors) {
    if (!model) continue;
    if (!byModel.has(model)) byModel.set(model,answerCounts());
    const stats = byModel.get(model), parts = speech.get(id), batch = sent.get(id) ?? [];
    const dispatch = settled?.get(id);
    const delivery = events.has(id) && (stats.eventDelivery ??= {waiting:0,missing:0,overlap:0});
    
    const receipt = (delivery || songs.has(id)) && acceptedForm(batch,dispatch,accepted,began.get(id),now);
    const incomplete = settled && (!dispatch || dispatch.total!==batch.length || dispatch.queued!==dispatch.total ||
      (delivery || songs.has(id)) && !['text','mixed'].includes(receipt?.kind));
    const all = batch.map(x=>x.replyPart).sort((a,b)=>a-b).every((part,i)=>{
      const receipt = accepted.get(id+'/'+part);
      return part===i+1 && receipt?.state==='accepted' && (receipt.at==null || receipt.at<now);
    });
    const texts = batch.filter(x=>flat(x.text) && !x.face && !x.voice);
    if (incomplete || !all || !parts || parts.length!==texts.length || new Set(parts.map(x=>x.part)).size!==parts.length) {
      if (delivery) {
        if (!incomplete && all && (overlaps.has(id) || simultaneous.has(id))) delivery.overlap++;
        else if (dispatch && !parts && !incomplete && all && texts.length && rotatedBatch(batch,accepted,id,here,now,places.get(id))) {
          eventResult(stats,events.get(id),texts.map(x=>({text:flat(x.text)})),false,true);
        } else delivery.missing++;
      }
      stats.missing++;
      continue;
    }
    const sentAt = Math.max(...batch.map(x=>accepted.get(id+'/'+x.replyPart).at ?? 0),...parts.map(p=>p.at));
    countAudience(stats.audience,parts,sentAt,now);
    if (delivery || songs.has(id)) {
      const missing = !dispatch || !batch.every(x=>Number.isFinite(accepted.get(id+'/'+x.replyPart)?.at));
      const gap = missing ? 'missing' : simultaneous.has(id) ? 'overlap' : now-sentAt<span ? 'waiting' : '';
      if (gap) {
        if (delivery) delivery[gap]++;
      } else {
        const corrected = corrections.matched.has(id);
        if (delivery) eventResult(stats,events.get(id),parts,corrected);
        if (songs.has(id)) {
          const s = stats.songs ??= {known:0,missing:0,ambiguous:0,corrected:0};
          s[['','known','missing','ambiguous'][songs.get(id)]]++;
          if (corrected) s.corrected++;
        }
      }
    }
    const text = answerKey([...parts].sort((a,b)=>a.part-b.part).map(x=>x.text).join(''));
    if ([...text].length<4) { stats.short++; continue; }
    batches.push({stats,id,text,at:Math.max(...parts.map(x=>x.at))});
  }
  const prior = [];
  for (const {stats,id,text,at} of batches.sort((a,b)=>a.at-b.at)) {
    if (prior.length<16) stats.early++;
    else {
      stats.total++;
      if (prior.includes(text)) stats.repeat++;
      if (now-at>=span) {
        stats.observed++;
        if (corrections.matched.has(id)) stats.corrected++;
      }
      prior.shift();
    }
    prior.push(text);
  }
  return byModel;
}


function rotatedBatch(batch,accepted,id,here,now,place) {
  const posted = batch.map(x=>Date.parse(x.at));
  const receipts = batch.map(x=>accepted.get(id+'/'+x.replyPart)?.at);
  if (!receipts.every((t,i)=>Number.isFinite(t) && Number.isFinite(posted[i]) && t>=posted[i]-2000)) return false;
  const start = Math.min(...posted,...receipts), end = Math.max(...posted,...receipts);
  
  const places = new Set([place,...batch.map(x=>x.place)].filter(Boolean));
  if (!places.size) for (const r of here) if (Date.parse(r.at)>end+2000) places.add(r.place ?? '');
  
  return now-end>=span && here.some(r=>Date.parse(r.at)>end+2000) && !here.some(r=>{
    const at = Date.parse(r.at);
    return at<=end+2000 && (at>=start-span || places.has(r.place ?? ''));
  });
}


function eventResult(stats, event, parts, corrected, rotated=false) {
  const {topic,plan,analysis,draft,added,reason} = event;
  if (!Number.isInteger(topic) || topic<0 || topic>5 || !Number.isInteger(reason) || reason<0 || reason>4 ||
      ![plan,analysis,draft,added].every(n=>n===0 || n===1)) return;
  const s = stats.events ??= {n:0,plan:0,analysis:0,draft:0,added:0,hit:0,ask:0,mismatch:0,corrected:0,unknown:0,reasons:[0,0,0,0,0]};
  s.n++;
  if (reason) s.reasons[reason]++;
  if (!topic) {
    const gaps=s.gaps??={absent:0,ambiguous:0,withdrawn:0,conflict:0,unsure:0,legacy:0};
    const key=Object.keys(EVENT_GAP).find(k=>EVENT_GAP[k]===event.gap);
    gaps[key??'legacy']++;
    return;
  }
  s.plan+=plan;
  s.analysis+=analysis;
  s.draft+=draft;
  s.added+=added;
  const hits=parts.filter(p=>eventTopics(p.text).includes(topic));
  if (hits.length) s.hit++;
  if (!hits.length && draft && parts.some(p=>question(p.text))) s.ask++;
  const mismatch=hits.some(p=>p.eventType==='對象'||p.eventType==='答意');
  if (mismatch) s.mismatch++;
  if (corrected) s.corrected++;
  if (rotated) s.rotated=(s.rotated??0)+1;
  else if (!corrected && !mismatch && !parts.some(p=>p.eventType==='接續')) s.unknown++;
  const category=['','考試','工作','課業','就醫','出行'][topic];
  const group=category+' · '+(added?'換入':draft?'原已可見':'未換入');
  const groups=s.groups??={};
  const g=groups[group]??={n:0,hit:0,sameQuestion:0,otherQuestion:0,mismatch:0,corrected:0};
  g.n++;
  if (hits.length) g.hit++;
  if (hits.some(p=>question(p.text))) g.sameQuestion++;
  if (!hits.length && parts.some(p=>question(p.text))) g.otherQuestion++;
  if (mismatch) g.mismatch++;
  if (corrected) g.corrected++;
}


function answerCounts() {
  const audience = Object.fromEntries(Object.keys(groups).map(k=>[k,{batches:0,observed:0,mistaken:0,joined:0}]));
  return {total:0,repeat:0,short:0,missing:0,early:0,observed:0,corrected:0,audience};
}


export function compareOrder({room, rounds, outbox, rows, lessons=[], receipts=[], queued, now=Date.now(), each}) {
  const models = new Map(), past = [], used = new Set();
  const map = batchRooms(outbox);
  const here = rows.filter(r=>r.room===room && Date.parse(r.at)<now);
  const start = here.length ? Math.min(...here.map(r=>Date.parse(r.at))) : 0;
  const {settled,accepted} = deliveryIndex(queued ?? [],receipts);
  const trackEvents = rounds.some(r=>r.writes?.some(w=>w?.event));
  const overlaps = new Set();
  const {speech,confirmed} = deliveredSpeech(here,room,outbox,accepted,now,trackEvents,overlaps);
  const corrections = correctionIndex(lessons,room,speech,outbox,accepted,here,confirmed);
  const answers = answerStats(room,rounds,outbox,speech,corrections,map,now,queued && settled,accepted,overlaps,here);
  for (const r of [...rounds].sort((a,b)=>a.at-b.at)) {
    if (r.where!=='group' || !Array.isArray(r.batches) || !r.batches.length || !r.batches.every(b=>map.get(b)===room) ||
      !Number.isFinite(r.at) || r.at>=now || r.batches.some(b=>used.has(b))) continue;
    const drafts = (r.writes ?? []).filter(w=>w?.delivered && !w.unsent && w.rsi);
    const pairs = drafts.map(deliveredPairs).filter(Boolean);
    if (!pairs.length) continue;
    for (const b of r.batches) used.add(b);
    const prior = past.slice(-16);
    past.push(new Set(pairs.flat().map(p=>p.key)));
    if (drafts.length!==1) continue;
    const w = drafts[0], model = w.model || r.model || '未記錄';
    if (!models.has(model)) models.set(model,{answers:answers.get(model) ?? answerCounts(),keep:counts(),swap:counts(),skip:0,from:start,days:new Set(),rewrites:0,unmatched:corrections.missing});
    const result = models.get(model);
    result.days.add(dateOf(r.at));
    result.rewrites += r.writes.filter(x=>x.rewrite).length;
    const [a,b] = pairs[0];
    if (!a?.key || !b?.key || prior.length<16 || question(a.cue)!==question(b.cue)) { result.skip++; continue; }
    const first = prior.filter(x=>x.has(a.key)).length, next = prior.filter(x=>x.has(b.key)).length;
    const group = first>next ? result.swap : result.keep;
    group.n++;
    group.first += Number(first>0);
    group.after += Number(Math.min(first,next)>0);
    if (w.rsi.接續) group.priority++;
    each?.(r.batches,{swap:Number(first>next),first:Number(first>0),after:Number(Math.min(first,next)>0)});
    const actual = r.batches.flatMap(id=>speech.get(id) ?? []);
    if (!actual.length || r.at<start) { group.missing++; continue; }
    if (actual.some(x=>now-x.at<span)) { group.checking++; continue; }
    group.observed++;
    const corrected = r.batches.some(id=>corrections.matched.has(id));
    const objection = actual.some(x=>x.type && x.type!=='接續');
    const joined = actual.some(x=>x.type==='接續');
    if (objection) group.objection++;
    if (corrected) group.corrected++;
    if (objection || corrected) group.either++;
    if (joined) group.joined++;
    if (!joined && !objection && !corrected) group.neutral++;
  }
  
  for (const [model,stats] of answers) {
    if (!models.has(model)) models.set(model,{answers:stats,keep:counts(),swap:counts(),skip:0,from:start,days:new Set(),rewrites:0,unmatched:corrections.missing});
    models.get(model).audience=stats.audience;
  }
  return models;
}


const ratio = (n,total) => total ? (100*n/total).toFixed(1)+'%（'+n+'/'+total+'）' : '無資料';


function wilson(k,n) {
  if (!n) return null;
  const z=1.96, p=k/n, scale=1+z*z/n, center=p+z*z/(2*n);
  const half=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n);
  return [Math.max(0,(center-half)/scale),Math.min(1,(center+half)/scale)];
}


function differenceRange(a,b) {
  if (!a.observed || !b.observed) return null;
  const x=a.either/a.observed, y=b.either/b.observed;
  const [loA,hiA]=wilson(a.either,a.observed), [loB,hiB]=wilson(b.either,b.observed);
  return [y-x-Math.hypot(y-loB,hiA-x), y-x+Math.hypot(hiB-y,x-loA)];
}


function interval(k,n) {
  const range=wilson(k,n);
  return range ? ratio(k,n)+'，95% 區間 '+range.map(x=>(100*x).toFixed(1)+'%').join(' 至 ') : '無資料';
}


export function comparisonRow(x, data, kept=[]) {
  const d = data ?? {keep:counts(),swap:counts(),skip:0,days:new Set(),unmatched:0,rewrites:0};
  const {keep:a,swap:b} = d, n = a.n+b.n;
  const minimum = Math.min(a.observed,b.observed);
  const apart = Math.abs(a.either*b.observed-b.either*a.observed)*10 >= a.observed*b.observed;
  const range = differenceRange(a,b), seen = range && (range[0]>0 || range[1]<0);
  const mark = minimum<34 ? '樣本不足' : minimum>=68 && apart && seen ? '差距達觀察門檻' : '不足以判定';
  const answers = d.answers ?? answerCounts();
  const lines = [`本群交付稿涵蓋 ${d.days.size} 個台北日，可核對的群紀錄起點 ${d.from ? new Date(d.from+28800000).toISOString().slice(0,16).replace('T',' ') : '未知'}。改稿 ${d.rewrites} 次，前文不足、缺格或前句類型不同 ${d.skip} 輪。`];
  for (const [label,g] of [['維持',a],['對調',b]]) {
    lines.push(`候選會${label}的 ${g.n} 輪，含接續優先 ${g.priority} 輪。現行稿已觀察 ${g.observed} 輪，有接續 ${g.joined}、疑似誤會 ${g.objection}、核對得到的糾正紀錄 ${g.corrected}、無可核對反應 ${g.neutral}、觀察中 ${g.checking}、未歸屬 ${g.missing}。`);
  }
  if (answers.songs) {
    const {known,missing,ambiguous,corrected} = answers.songs;
    lines.push(`點歌進度 · 有原話 ${known}、找不到 ${missing}、歧義 ${ambiguous}。其中被糾正 ${corrected} 批。只計整批送達且觀察滿十分鐘的回覆，糾正不一定針對歌名。`);
  }
  if (answers.eventDelivery) {
    const {waiting,missing,overlap} = answers.eventDelivery;
    lines.push(`事件送達 · 觀察中 ${waiting}，回執或段落未核對 ${missing}，同時多批無法歸屬 ${overlap}。這些批次不計入結果。`);
  }
  if (answers.events) {
    const s = answers.events, [,none,long,space,quote] = s.reasons;
    lines.push(`同群重要事件 · 已送達滿十分鐘 ${s.n} 批，其中有可用主題 ${s.n-none} 批。規劃有原話 ${s.plan}，分析提到 ${s.analysis}，末稿有原話 ${s.draft}（換入 ${s.added}）。`);
    lines.push(`實答字面接上 ${s.hit}，仍反問 ${s.ask}，疑似誤配 ${s.mismatch}，核對糾正 ${s.corrected}，無可核對反應 ${s.unknown}${s.rotated ? `，原話已輪替、只核對送達內容 ${s.rotated}` : ''}。`);
    lines.push(`未換入原因　沒有唯一來源 ${none}，原話太長 ${long}，沒有足夠空間 ${space}，會改變引用說明 ${quote}。`);
    if (s.gaps) {
      const {absent,ambiguous,withdrawn,conflict,unsure,legacy}=s.gaps;
      lines.push(`沒有唯一來源的明細　找不到 ${absent}，歧義 ${ambiguous}，撤回 ${withdrawn}，前文衝突 ${conflict}，有提過但不能當來源 ${unsure}，未分類 ${legacy}。`);
    }
    for (const [label,g] of Object.entries(s.groups??{})) {
      lines.push(`${label} ${g.n} 批，字面接上 ${g.hit}，其中同類問句 ${g.sameQuestion}。未提同類的問句 ${g.otherQuestion}，疑似誤配 ${g.mismatch}，核對糾正 ${g.corrected}。`);
    }
    lines.push('問句可能是正常關心。這些分組只供觀察，不會自動調整權重。');
    lines.push('字面接上只代表同類詞出現。末稿有來源、實答未提同類且帶問句才列仍反問。真人明確引用提到事件的那一段，指出對象或答意有誤才列疑似誤配。糾正另外按原答核對，各項可重疊。');
  }
  lines.push('她接的那則話原本在對誰說？只按 QQ 實際引用對回同群原訊息，共用帳號手打算星夢。多個對象、只提名字和全體都列不確定。');
  for (const [key,label] of Object.entries(groups)) {
    const g = (d.audience ?? answers.audience)[key];
    lines.push(label+'　送達 '+g.batches+' 批，已觀察十分鐘 '+g.observed+' 批，有接續 '+g.joined+' 批，疑似被指出回錯人 '+g.mistaken+' 批。');
  }
  lines.push('以上包含短答與前十六批。只有明確引用她發言的後續回覆才列入「疑似被指出回錯人」，不代表確定回錯。');
  lines.push('實答重複 '+interval(answers.repeat,answers.total)+'。同群前 16 批可比文字中出現過相同整批回答才計入。未核對 '+answers.missing+' 批、短答 '+answers.short+' 批、前文不足 '+answers.early+' 批另計。');
  lines.push('可比實答中，已觀察十分鐘且核對到糾正的比例為 '+interval(answers.corrected,answers.observed)+'。');
  lines.push('現行稿有疑似誤會或糾正的比例，維持組 '+interval(a.either,a.observed)+'，對調組 '+interval(b.either,b.observed)+'。');
  if (range) lines.push('對調組減維持組的差距，95% 區間為 '+range.map(x=>(100*x).toFixed(1)).join(' 至 ')+' 個百分點。');
  if (kept.length) {
    
    const [same,moved] = [0,1].map(k=>{ const g=kept.filter(r=>r.swap===k); return {either:g.filter(r=>r.quoted).length,observed:g.length}; });
    const gap = differenceRange(same,moved);
    lines.push(`結果帳本從 ${dateOf(Math.min(...kept.map(r=>r.at)))} 起存了 ${kept.length} 批，原話輪替後數字仍在。十分鐘內可確認被真人引用的比例，維持組 ${interval(same.either,same.observed)}，對調組 ${interval(moved.either,moved.observed)}。${gap ? '對調組減維持組，95% 區間為 '+gap.map(v=>(100*v).toFixed(1)).join(' 至 ')+' 個百分點。' : ''}`);
    lines.push(`其中 ${kept.filter(r=>r.uncertain).length} 批有分不出是哪一則的引用，那些引用沒有算進去。對調是事後換算，沒有真的那樣交付過，差距不代表換順序有效。`);
  }
  lines.push((!seen || minimum<68 ? '不足以判定兩組有差距。' : '')+'各輪可能互相影響，區間只是近似，不能據此判定換順序有效。');
  lines.push(`本群留存糾正中 ${d.unmatched} 筆無法唯一對回。候選未交付，接續和糾正均無資料。沉默不算負評。只觀察，不會自動套用。`);
  return {id:x.id,cells:[x.scope,x.model,String(n),ratio(a.first+b.first,n),ratio(a.after+b.after,n),String(b.n),ratio(answers.repeat,answers.total),mark],more:lines.join('\n')};
}


function formCounts() {
  return {n:0,noLog:0,pending:0,observed:0,legacy:0,quoted:0,objection:0,corrected:0,joined:0,
    words:0,repeat:0,short:0,images:0,reused:0,noHash:0};
}


function acceptedForm(batch,dispatch,receipts,start,now) {
  if (dispatch?.at!=null && (!Number.isFinite(dispatch.at) || dispatch.at<start || dispatch.at>=now)) return null;
  if (!batch?.length || dispatch?.total!==batch.length || dispatch.queued!==batch.length) return null;
  const parts=[];
  for (const [i,x] of [...batch].sort((a,b)=>a.replyPart-b.replyPart).entries()) {
    const r=receipts.get(x.replyBatch+'/'+x.replyPart), time=Date.parse(x.at);
    if (x.replyPart!==i+1 || r?.state!=='accepted' || !Number.isFinite(time) || time<start || time>dispatch.at ||
        !Number.isSafeInteger(r.at) || r.at<time || r.at>=now) return null;
    parts.push({row:x,at:r.at,time});
  }
  const pics=parts.filter(p=>p.row.face), last=parts.at(-1).row;
  const text=parts.filter(p=>!p.row.face && flat(p.row.text));
  if (parts.some(p=>p.row.voice || p.row.audio)) return {kind:'other'};
  if (text.length+pics.length!==parts.length || pics.length>1 ||
      (pics.length && (!last.face || flat(last.text) || !!last.after!==!!text.length))) return null;
  const kind=pics.length ? text.length ? 'mixed' : 'solo' : 'text';
  return {kind,parts,at:Math.max(...parts.map(p=>p.at)),hash:last.face?.hash,
    key:answerKey(text.map(p=>flat(p.row.text)).join(''))};
}


function formContext(heard) {
  if (typeof heard!=='string') return 'unknown';
  if (!heard.trim()) return 'self';
  const words=heard.replace(/^[^：\n]*：/u,'');
  if (/^（[^（）我]{1,8}?你[^（）]{0,12}）$/u.test(words.trim())) return 'poke';
  return question(words) ? 'question' : 'chat';
}


function countRepeat(prior,key,s,total,repeat) {
  if (prior.length===16) {
    s[total]++;
    if (prior.includes(key)) s[repeat]++;
    prior.shift();
  }
  prior.push(key);
}

const picture=/^\[(?:表情包|圖片)(?:：[^\]\r\n]*)?\]$/u;


function formFeedback(room,rows,batches,lessons,toolPhotos,now,sent,accepted) {
  const here=rows.filter(r=>r.room===room && Date.parse(r.at)<now);
  const mine=here.filter(r=>r.mine && !r.voice);
  
  const pool=mine.filter(r=>!r.elsewhere && !r.viaSelf && !r.quotedAccount)
    .map(row=>({row,time:Date.parse(row.at),image:picture.test(row.text),text:flat(row.text)}));
  const match=new Map(), hits=new Map();
  for (const b of batches) for (const p of b.parts) {
    const text=flat(p.row.text);
    const candidates=pool.filter(c=>Math.abs(c.time-p.time)<=2000 && (p.row.face ? c.image : !c.image && c.text===text));
    if (candidates.length!==1) continue;
    const r=candidates[0].row;
    hits.set(r,hits.has(r) ? null : p);
    match.set(p,r);
  }
  
  const owner=new Map();
  for (const b of batches) {
    if (b.parts.some(p=>hits.get(match.get(p))!==p)) { b.s.noLog++; continue; }
    for (const p of b.parts) owner.set(match.get(p),b);
    if (now-b.at<span) b.s.pending++;
    else { b.s.observed++; b.seen=true; }
  }
  const timeline=here.map(r=>hits.get(r) ? {...r,at:new Date(hits.get(r).at).toISOString()} : r)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  
  const evidence=mine.map(row=>({row,at:hits.get(row)?.at ?? Date.parse(row.at),image:picture.test(row.text),text:flat(toTw(row.text))}));
  const paired=new Set([...hits.values()].map(p=>p?.row));
  
  for (const parts of sent.values()) for (const row of parts) {
    if (paired.has(row) || row.voice || row.audio) continue;
    const receipt=accepted.get(row.replyBatch+'/'+row.replyPart);
    if (receipt?.state!=='accepted' || !(receipt.at>=Date.parse(row.at) && receipt.at<now)) continue;
    evidence.push({at:receipt.at,image:!!row.face,text:flat(toTw(row.text))});
  }
  
  for (const p of toolPhotos) if (p.room===room && p.id && Number.isFinite(p.at) && p.at<now) {
    evidence.push({at:p.at,image:true});
  }
  
  const refs=humanReferences(timeline,room,now);
  for (const item of lessons.flatMap(x=>[x,...(x.also ?? [])])) {
    if (item.from==='group:'+room && flat(item.her) && item.at<now) refs.push({at:item.at,quote:toTw(item.her),correction:true});
  }
  for (const ref of refs) {
    const image=picture.test(ref.quote), quote=flat(ref.quote);
    const candidates=evidence.filter(e=>ref.at>e.at && ref.at-e.at<=span && (image ? e.image : e.text===quote));
    if (ref.legacy) {
      for (const {row} of candidates) {
        const b=owner.get(row);
        if (b && ref.at>b.at && now-b.at>=span) b.legacy=true;
      }
      continue;
    }
    if (candidates.length!==1) {
      for (const {row} of candidates) if (owner.has(row)) owner.get(row).uncertain=true;
      continue;
    }
    const b=owner.get(candidates[0].row);
    if (!b || ref.at<=b.at || now-b.at<span) continue;
    if (ref.correction) { b.corrected=true; continue; }
    b.quoted=true;
    if (ref.objection) b.objection=true;
    if (!image && ref.joined) b.joined=true;
  }
  for (const b of batches) {
    if (b.uncertain) b.stats.ambiguous++;
    if (b.corrected) b.s.corrected++;
    if (b.quoted) b.s.quoted++;
    else if (b.legacy) b.s.legacy++;
    if (b.objection) b.s.objection++;
    if (b.joined && !b.objection) b.s.joined++;
  }
}


export function responseForms({room,rounds,outbox,rows,receipts=[],queued=[],lessons=[],toolPhotos=[],now=Date.now(),each}) {
  const models=new Map(), authors=new Map(), sent=new Map(), batches=[];
  const seen=new Set(), duplicates=new Set();
  const rooms=batchRooms(outbox), {settled,accepted}=deliveryIndex(queued,receipts);
  for (const x of outbox) if (x.replyBatch && x.room===room) {
    if (!sent.has(x.replyBatch)) sent.set(x.replyBatch,[]);
    sent.get(x.replyBatch).push(x);
  }
  for (const r of rounds) {
    if (r.where!=='group' || !Number.isFinite(r.at) || r.at>=now) continue;
    const ids=Array.isArray(r.batches) ? r.batches : [];
    
    for (const id of ids) {
      if (seen.has(id)) duplicates.add(id);
      seen.add(id);
    }
    const statsOwner=r.room===room || (!r.room && ids.length && ids.every(id=>sent.has(id)));
    if (statsOwner) {
      const model=r.model || '未記錄';
      if (!models.has(model)) models.set(model,{text:formCounts(),mixed:formCounts(),solo:formCounts(),other:0,
        silent:0,missing:0,ambiguous:0,context:{poke:0,question:0,chat:0,self:0,unknown:0}});
      const stats=models.get(model);
      if (!ids.length && r.silent && !r.said && !r.held) stats.silent++;
      for (const id of ids) if (!authors.has(id)) authors.set(id,{stats,r});
    }
  }
  for (const [id,{stats,r}] of authors) {
    const batch=!duplicates.has(id) && r.batches.every(k=>rooms.get(k)===room) &&
      acceptedForm(sent.get(id),settled.get(id),accepted,r.at,now);
    if (!batch) { stats.missing++; continue; }
    if (batch.kind==='other') { stats.other++; continue; }
    const s=stats[batch.kind];
    s.n++;
    stats.context[formContext(r.heard)]++;
    batches.push({...batch,s,stats,id,r});
  }
  const words=[],images=[];
  for (const {s,kind,key,hash} of batches.sort((a,b)=>a.at-b.at)) {
    if (kind!=='solo') {
      if ([...key].length<4) s.short++;
      else countRepeat(words,key,s,'words','repeat');
    }
    if (kind!=='text') {
      if (/^[a-f0-9]{16}$/i.test(hash ?? '')) countRepeat(images,hash,s,'images','reused');
      else s.noHash++;
    }
  }
  formFeedback(room,rows,batches,lessons,toolPhotos,now,sent,accepted);
  
  if (each) for (const b of batches) if (b.seen && !b.legacy && now-b.at>=2*span) each({...b,room});
  return models;
}


function formRatio(n,total) {
  if (!total) return '無資料';
  return total<34 ? n+'/'+total : interval(n,total);
}


export function formRow(x,d) {
  const lines=[], c=d.context;
  let n=0, observed=0;
  for (const [key,label] of [['text','純文字'],['mixed','文字附圖'],['solo','單發表情包']]) {
    const s=d[key];
    n+=s.n;
    observed+=s.observed;
    if (!s.n) { lines.push(label+'　沒有已核對的批次。'); continue; }
    lines.push(label+'　QQ 已接受 '+s.n+' 批，缺原話或無法配對 '+s.noLog+'，觀察中 '+s.pending+'，已觀察十分鐘 '+s.observed+'。');
    if (key!=='solo') lines.push('文字重複 '+formRatio(s.repeat,s.words)+'，短答 '+s.short+'，前文不足 '+(s.n-s.short-s.words)+'。');
    if (key!=='text') lines.push('貼圖重用 '+formRatio(s.reused,s.images)+'，缺圖檔指紋 '+s.noHash+'，前圖不足 '+(s.n-s.noHash-s.images)+'。');
    const known=s.observed-s.legacy;
    if (s.legacy) lines.push('舊引文缺對象標記 '+s.legacy+' 批，排除於真人引用、疑似誤會和文字接續的分母。');
    if (s.observed) lines.push('真人引用 '+formRatio(s.quoted,known)+'，疑似誤會 '+formRatio(s.objection,known)+
      '，核對到糾正 '+formRatio(s.corrected,s.observed)+(key==='solo'?'。':'，文字接續 '+formRatio(s.joined,known)+'。'));
  }
  lines.push('依最後收件字面分組　被戳 '+c.poke+'，問句 '+c.question+'，其他發言 '+c.chat+'，自己開口 '+c.self+'，未記錄 '+c.unknown+'。');
  lines.push('其他媒體 '+d.other+' 批，寄件或回執未核對 '+d.missing+' 批，引用可能指向多則的批次 '+d.ambiguous+'。未發言另計，可能包含只用工具送圖的輪次，不當成負評。');
  lines.push('同群前 16 批至少四字的文字、前 16 張有指紋的圖各自比對。回饋只計有群聊原話且已滿十分鐘的批次。分母未滿 34 只列次數。');
  if (n>=34) lines.push('原話可核對且已滿十分鐘 '+interval(observed,n)+'。');
  return {id:x.id,cells:[x.scope,x.model,String(d.text.n),String(d.mixed.n),String(d.solo.n),String(d.silent),n<34 ? formRatio(observed,n) : ratio(observed,n)],more:lines.join('\n')};
}
