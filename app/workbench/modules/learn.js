





import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { friendsReady, readJsonFile } from '../../src/providers/bridges.js';
import { clockStamp } from '../../dsh-bridge/lib/home.js';
import { allLearned, dropExpression, dropLearned, readExpressions } from '../../dsh-bridge/lib/expressions.js';
import { addAvoid, dropAvoid, dropWord, lessonLists, oldFileOf, quotedOf, readLessons, saidOnly, timesOf } from '../../dsh-bridge/lib/lessons.js';
import { byOwner, ownerAddLexicon, ownerDropLexicon, readLexicon } from '../../dsh-bridge/lib/lexicon.js';
import { fadeDays, inOpening, isForgotten, LEVELS, readMemories, revisionNote } from '../../dsh-bridge/lib/memories.js';
import { BRIDGE_DIR, HOME_DIR } from '../../dsh-bridge/lib/paths.js';
import { contacts, exchanges, friendFiles, placeName } from '../../dsh-bridge/lib/acquaintances.js';
import { profileBody, profileSnippet } from '../../dsh-bridge/lib/profiles.js';
import { allTalk, SCORE } from '../../dsh-bridge/lib/recall.js';
import { countUsage, readStudy, STUDY_FILE } from '../../dsh-bridge/lib/study.js';
import { toTw, twReady } from '../../dsh-bridge/lib/tw.js';
import { readWiki, WIKI } from '../../dsh-bridge/lib/wiki.js';
import studyMod from './study.js';
import { readRooms } from '../../dsh-bridge/lib/room-index.js';
import { compareOrder, comparisonRow, responseForms, formRow } from '../rsi-trial.js';
import { groupRounds } from './context.js';
import { photoFile } from '../../dsh-bridge/lib/qq-photos.js';

export const LIB = { page: 50, drop: 500 }; 
export const CORPUS = '語料包'; 
const ANYWHERE = '到處都算'; 
const stamp = (at) => (at ? clockStamp(new Date(at)).slice(5, 16) : '—'); 
const ms = (at) => +new Date(at) || 0;
const jsonl = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; } };
const srcOf = (s) => (/貼吧/.test(s) ? '貼吧' : /知乎/.test(s) ? '知乎' : /B 站|BV\w/.test(s) ? 'B 站' : '其他'); 
const DAY = 86_400_000;
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const listMd = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f)); } catch { return []; } };
const diaryFiles = (dir) => [...listMd(dir), ...listMd(path.join(dir, 'archive'))]; 
const preview = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300); 

const pickOf = (x) => (x.db ? { db: x.db } : { situation: x.situation, style: x.style });



const memo = new Map();
function cached(name, files, make, salt = '') {
  const k = `${salt}|${files.map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return `${f}:-`; } }).join('|')}`, c = memo.get(name);
  if (c?.k === k) return c.v;
  try { const v = make(); memo.set(name, { k, v }); return v; } catch (err) { if (c) return c.v; throw err; }
}


const filesOf = (ctx, o = {}) => {
  const home = o.homeDir ?? ctx.homeDir ?? HOME_DIR;
  return {
    study: o.studyFile ?? STUDY_FILE, lessons: path.join(ctx.bridgeDir, 'lessons.json'), trade: path.join(ctx.bridgeDir, 'bybit-lessons.json'), db: path.join(ctx.bridgeDir, 'learned.db'), corpus: path.join(ctx.bridgeDir, 'expressions.json'),
    talk: path.join(ctx.bridgeDir, 'talk.jsonl'), glog: path.join(ctx.bridgeDir, 'group-log.jsonl'), memdb: path.join(ctx.bridgeDir, 'memory.db'), lex: path.join(ctx.bridgeDir, 'lexicon.json'),
    directory: readRooms(ctx.bridgeDir, ctx.now?.()),
    home, bridge: ctx.bridgeDir, book: path.join(ctx.bridgeDir, 'acquaintances.json'), profiles: path.join(home, '人物'), ids: path.join(ctx.bridgeDir, 'people-ids.json'), mems: path.join(home, 'live', 'memories.json'), diary: path.join(home, 'diary'), wiki: path.join(home, WIKI.folder), now: ctx.now?.() ?? Date.now(),
  };
};

const kinds = { group: '群友', owner: '星夢', friend: 'QQ 好友私訊', profile: '人物檔案', estimated: '依名字推定', topic: '主題頁' };


function estimated(F, since) {
  const old = new Map();
  
  function add(place, name, at) {
    const key = JSON.stringify([place, name]);
    const p = old.get(key) ?? { kind: 'estimated', name, places: [place], count: 0, first: at, last: at };
    p.count++;
    p.first = Math.min(p.first, at);
    p.last = Math.max(p.last, at);
    old.set(key, p);
  }
  for (const x of exchanges(jsonl(F.glog))) if (!x.key && x.place && x.at <= F.now - 60000) add(x.place, x.name, x.at);
  for (const x of table('talk', F).items) {
    if (x.channel !== 'group' || !x.who || x.who === '有人' || !x.place || !/@你(?!\p{L})|^（回覆 你那則/u.test(x.heard)) continue;
    if (!(x.at < (Object.hasOwn(since, x.place) ? since[x.place] : since['']))) continue;
    add(x.place, x.who, x.at);
  }
  return [...old.values()];
}



function contactActivity(p) {
  const sections=p.activity ?? (p.kind!=='group' && (p.checked || p.timeline) ? [p] : [])
  const stamp=at=>clockStamp(new Date(at))
  return sections.map((g,i)=>{
    const label=g.label && sections.filter(x=>x.label===g.label).length>1 ?
      g.label+'（群 '+sections.slice(0,i+1).filter(x=>x.label===g.label).length+'）' : g.label
    const events=g.timeline?.open ?? [], days=g.timeline?.days ?? []
    return ['\n'+(label || '私訊')+'　整理進度',
      g.recent ? '最新證據　'+stamp(g.recent) : '',
      g.checked ? '最近評估　'+stamp(g.checked) : '',
      g.written ? '印象更新　'+stamp(g.written)+(g.changed ? '　累計改寫 '+g.changed+' 次' : '') : '',
      g.previous ? '前一次更新　'+stamp(g.previous) : '',
      g.attempted>(g.checked || 0) ? '最近嘗試尚無評估結果' : '',
      g.waiting ? '有新的證據待整理' : '',
      ...events.map(e=>'近況未確認　'+stamp(e.at)+'　'+e.topic),
      days.length ? '共同經歷（近 30 天，依可核對的往來）' : '',
      ...days.map(d=>stamp(d.at)+'　'+d.pairs+' 次'+(d.topics.length?'　'+d.topics.join('、'):''))].filter(Boolean).join('\n')
  })
}


function acquaintanceRows(F) {
  
  const book = readJsonFile(F.book) ?? {};
  const st = F.directory.bridges.qq;
  
  const legacy = !fs.existsSync(path.join(F.bridge,'bridge-qq.json')) && new Set(friendFiles(F.bridge).map(f=>f.me)).size===1;
  const visible = (me,id) => legacy || (friendsReady(st,F.now) && me===st.me && st.friends.some(f=>f?.id===id));
  
  const groupLabel = (name,room) => placeName(F.directory.label(name,room));
  const people = contacts(F.bridge, book, visible, groupLabel).filter(p => p && Array.isArray(p.names) && Array.isArray(p.places));
  if (book.since) people.push(...estimated(F, book.since));
  for (const p of people) {
    if (!p.impressions) p.places = [...new Set(p.places.map(name => groupLabel(name)).filter(Boolean))];
  }
  
  const names = new Map(), ambiguous = new Set(), seen = new Set();
  
  const knownNames = new Set();
  for (const p of Object.values(book.people ?? {})) {
    if (p?.kind !== 'group' || !Array.isArray(p.names)) continue;
    for (const name of new Set([p.name,...p.names])) {
      if (knownNames.has(name)) ambiguous.add(name);
      knownNames.add(name);
    }
  }
  for (const p of people) if (p.kind === 'group') {
    for (const n of p.names) {
      if (names.has(n)) ambiguous.add(n);
      names.set(n, p);
    }
  }
  const byId = readJsonFile(F.ids);
  if (!byId && fs.existsSync(F.ids)) names.clear(); 
  for (const ids of Object.values(byId ?? {})) for (const n of Object.keys(ids ?? {})) {
    if (seen.has(n)) ambiguous.add(n);
    seen.add(n);
  }
  for (const file of listMd(F.profiles)) {
    if (!fs.lstatSync(file).isFile()) continue;
    const raw = read(file), name = /^# (.+)$/m.exec(raw)?.[1].trim() || path.basename(file, '.md');
    const body = profileBody(raw, 12000);
    if (!body) continue;
    const p = !ambiguous.has(name) && names.get(name);
    if (p) {
      p.profile = [p.profile, body].filter(Boolean).join('\n\n');
      p.snippet = profileSnippet(raw);
    } else people.push({ kind: 'profile', name, profile: body, snippet: profileSnippet(raw), last: fs.statSync(file).mtimeMs });
  }
  return people.filter(p => !['group','estimated'].includes(p.kind) || p.places.length).map((p, i) => {
    const aliases = (p.names ?? []).filter(n => n !== p.name);
    const guessed = p.kind === 'estimated';
    const groups = p.impressions ?? [], seenLabels = new Map();
    const impressions = groups.map(g => {
      const n = (seenLabels.get(g.label) || 0) + 1;
      seenLabels.set(g.label,n);
      return groups.some(other=>other!==g && other.label===g.label) ? {...g,label:g.label+'（群 '+n+'）'} : g;
    }).sort((a,b) => b.written-a.written);
    const current = impressions[0];
    const summary = (current && current.label + ' · ' + current.impression) || (!p.impressions && p.impression) || p.legacy || p.snippet || (guessed ? '舊紀錄只有名字，對話對象待確認' : '汀晚還沒寫下看法');
    const details = [p.name, kinds[p.kind], aliases.length ? '也用過 ' + aliases.join('、') : '',
      p.places?.join('、'), p.count ? '至少往來 ' + p.count + ' 次，從 ' + clockStamp(new Date(p.first)) + ' 到 ' + clockStamp(new Date(p.last)) : '',
      guessed ? '這些舊紀錄只依名字推定，不合併帳號，也不交給模型。' : '',
      ...impressions.map(g => '\n' + g.label + '　' + clockStamp(new Date(g.written)) + '　' + g.source + '\n' + g.impression),
      ...contactActivity(p),
      p.legacy ? '\n歷史通用看法　' + clockStamp(new Date(p.legacyWritten)) + '\n' + p.legacy : '',
      !p.impressions && p.impression ? '\n汀晚的認識　' + clockStamp(new Date(p.written)) + '\n' + p.impression : '',
      p.profile ? '\n她另寫的人物檔案\n' + p.profile : ''].filter(Boolean).join('\n');
    return { id: 'person/' + i, title: p.name, f: p.kind, scope: '', t: Math.max(p.last || 0, current?.written || 0, p.checked || 0, ...(p.activity ?? []).map(g=>Math.max(g.recent || 0,g.checked || 0))), content: details, summary, count: p.count };
  });
}




const SOURCES = { habits: '表達習慣', room: '本群接話', corpus: '真人語料包', sampleBot: '小雨（AI）', bold: '罵人示範' };


function sampleStats(F) {
  const byPlace = new Map(), learned = table('expr', F).scopes;
  for (const r of groupRounds(F.bridge, F.directory)) {
    if (!r.writes?.some(w => w?.mix)) continue;
    if (!byPlace.has(r.scope)) byPlace.set(r.scope, Object.keys(SOURCES).map(k => ({
      scope: r.scope, k, total: k === 'habits' ? learned.get(r.scope) ?? 0 : null, used: 0, copied: 0, t: 0,
    })));
    for (const w of r.writes) for (const x of byPlace.get(r.scope)) {
      const used = w?.delivered && !w.unsent && w.mix?.[x.k], copied = w?.copied?.[x.k];
      if (Number.isSafeInteger(used) && used > 0) { x.used += used; x.t = Math.max(x.t, r.t); }
      if (Number.isSafeInteger(copied) && copied > 0) x.copied += copied;
    }
  }
  return [...byPlace.values()].flat();
}


function rsiStats(F) {
  const all = new Map();
  for (const r of groupRounds(F.bridge, F.directory)) for (const w of r.writes ?? []) {
    if (!w?.delivered || w.unsent || !w.rsi) continue;
    const {節奏,接續,避開重複,待核} = w.rsi;
    if (![節奏,接續,避開重複,待核].every(n => Number.isSafeInteger(n) && n >= 0)) continue;
    const model = w.model || r.model || '未記錄', id = JSON.stringify([r.scope, model]);
    if (!all.has(id)) all.set(id,{id,scope:r.scope,model,n:0,pace:0,joined:0,skipped:0,pending:0,batch:0,play:0,tracked:0,rotated:0,retorts:0,variety:0,memes:0,phrases:0,chains:0,multi:0,frames:0,t:0});
    const x = all.get(id);
    x.n++;
    if (節奏) x.pace++;
    if (w.rsi.整批節奏) x.batch++;
    if (w.rsi.擬人線索 || w.rsi.倒置線索 || w.rsi.換義線索) x.play++;
    const {多輪接梗,句型避重,輪替避重,反問反駁,玩梗線索,口頭禪避重} = w.rsi;
    if ([0,1].includes(多輪接梗) && Number.isSafeInteger(句型避重) && 句型避重 >= 0) {
      x.chains++;
      x.multi += 多輪接梗;
      x.frames += 句型避重;
    }
    if ([0,1].includes(玩梗線索) && Number.isSafeInteger(口頭禪避重) && 口頭禪避重 >= 0) {
      x.variety++;
      x.memes += 玩梗線索;
      x.phrases += 口頭禪避重;
    }
    if ([輪替避重,反問反駁].every(n=>Number.isSafeInteger(n) && n>=0)) {
      x.tracked++;
      x.rotated+=輪替避重;
      x.retorts+=反問反駁;
    }
    x.joined += 接續;
    x.skipped += 避開重複;
    if (r.t >= x.t) { x.pending = 待核; x.own = Number.isSafeInteger(w.rsi.被接續) ? w.rsi.被接續 : 0; x.t = r.t; }
  }
  return [...all.values()];
}


function learningRooms(F) {
  const off = new Set(readJsonFile(path.join(F.bridge,'bridges.json'))?.qq?.noLearn?.map(String));
  return new Map([...F.directory.rooms.values()].filter(r=>!r.left && /^qq:/.test(r.room) && !off.has(r.room.slice(3))).map(r=>[r.label,r.room]));
}


function formRounds(F) {
  return groupRounds(F.bridge,F.directory).map(r=>{
    if (r.room || r.batches?.length || !r.silent) return r;
    const room=F.directory.find(r.place)?.room;
    return room ? {...r,room} : r;
  });
}


function formGroups(F) {
  const current=learningRooms(F), byModel=new Map(), labels=new Map(), used=new Set();
  
  for (const [name,room] of current) {
    const base=name.replaceAll('（'+room+'）','').replaceAll(room.slice(3),'').trim();
    const title=base==='QQ・' || !base ? 'QQ 群聊' : base;
    let label=title, n=1;
    while (used.has(label)) label=title+'（'+(++n)+'）';
    used.add(label);
    labels.set(room,label);
  }
  for (const r of formRounds(F)) {
    if (r.where!=='group' || !r.room || current.get(r.scope)!==r.room || !Number.isFinite(r.at) || r.at>=F.now) continue;
    if (!r.batches?.length && (!r.silent || r.held || r.said)) continue;
    const model=r.model || '未記錄', scope=labels.get(r.room), id=JSON.stringify([scope,model]);
    if (!byModel.has(id) || r.t>byModel.get(id).t) byModel.set(id,{id,room:r.room,scope,model,t:r.t});
  }
  return [...byModel.values()];
}


function trialGroups(F) {
  const current=learningRooms(F);
  
  const byModel = new Map();
  const add = (scope,room,model,t)=>{
    const id = JSON.stringify([scope, model]);
    if (!byModel.has(id) || t>byModel.get(id).t) byModel.set(id,{id,room,scope,model,t});
  };
  for (const r of groupRounds(F.bridge,F.directory)) {
    const room = current.get(r.scope);
    if (!room || (r.room && r.room!==room)) continue;
    for (const w of r.writes ?? []) if (w?.delivered && !w.unsent && !w.rewrite) add(r.scope,room,w.model || r.model || '未記錄',r.t);
  }
  
  const scopes = new Map([...current].map(([scope,room])=>[room,scope]));
  for (const r of recentResults(F)) if (r.swap!=null && scopes.has(r.room)) add(scopes.get(r.room),r.room,r.model,r.at);
  return [...byModel.values()];
}


function trialData(F,compare=compareOrder,each) {
  const rows=jsonl(F.glog), outbox=jsonl(path.join(F.bridge,'group-outbox.jsonl')), receipts=jsonl(path.join(F.bridge,'qq-receipts.jsonl'));
  const queued=jsonl(path.join(F.bridge,'group-queued.jsonl'));
  const lessons=[...readLessons(oldFileOf(F.lessons)),...readLessons(F.lessons)];
  const toolPhotos=compare===responseForms ? jsonl(photoFile(F.glog)) : [];
  const rounds=compare===responseForms ? formRounds(F) : groupRounds(F.bridge,F.directory), groups=new Map();
  return x=>{
    if (!groups.has(x.room)) groups.set(x.room,compare({room:x.room,rounds,rows,outbox,receipts,queued,lessons,toolPhotos,now:F.now,each}));
    return groups.get(x.room).get(x.model);
  };
}





const RSI_FIELDS = new Set(['人數','節奏','多人接續','新詞接續人數','反駁未見引用','當前接續','當前接梗','輪替避重','反問反駁','避開重複','待核','被接續',
  '接力線索','角色互動','多輪接梗','句型避重','玩梗線索','口頭禪避重','整批節奏','接續','同類提位','擬人線索','倒置線索','換義線索']);
export const RESULTS = { file:'rsi-results.jsonl', keep:12_000 }; 
const resultFile = F=>path.join(F.bridge,RESULTS.file);

const resultRows = text=>{
  const rows=new Map();
  for (const line of text.split('\n')) {
    let r;
    try { r=JSON.parse(line); } catch { continue; }
    if (r?.id && Number.isFinite(r.at) && !rows.has(r.id)) rows.set(r.id,r);
  }
  return [...rows.values()].sort((a,b)=>a.at-b.at);
};

const recentResults = F=>resultRows(read(resultFile(F))).slice(-RESULTS.keep);
export function freshResults(ctx,F=filesOf(ctx)) {
  const order=new Map(), out=[];
  const swaps=trialData(F,compareOrder,(ids,x)=>{ for (const id of ids) order.set(id,x); });
  const forms=trialData(F,responseForms,({id,at,room,kind,r,quoted,objection,corrected,joined,uncertain})=>{
    
    const sent=(r.writes ?? []).filter(w=>w?.delivered && !w.unsent), rsi=sent.length===1 && r.batches.length===1 ? sent[0].rsi : null;
    const model=sent.every(w=>w.model===sent[0].model) && (sent[0]?.model || r.model) || '未記錄';
    const seen=Object.entries({quoted,objection,corrected,joined,uncertain}).map(([k,v])=>[k,Number(Boolean(v))]);
    out.push({id,at,room,model,kind,...(rsi && order.get(id)),...Object.fromEntries(seen),
      rsi:Object.fromEntries(Object.entries(rsi ?? {}).filter(([k,n])=>RSI_FIELDS.has(k) && Number.isFinite(n)))});
  });
  for (const room of learningRooms(F).values()) { swaps({room}); forms({room}); }
  return out;
}



function readOnce(run) {
  const real=fs.readFileSync, seen=new Map(), bad=new Set();
  const stamp=f=>{ try { const s=fs.statSync(f); return `${s.size}:${s.mtimeMs}`; } catch { return ''; } };
  fs.readFileSync=(file,...rest)=>{
    if (typeof file!=='string') return real(file,...rest);
    const key=path.resolve(file)+'\n'+JSON.stringify(rest);
    if (!seen.has(key)) {
      const before=stamp(file);
      try {
        const value=real(file,...rest);
        let invalid;
        
        if (/\.json$/i.test(file)) {
          try { JSON.parse(String(value)); } catch { bad.add(path.basename(file)+' 讀不懂'); }
        } else if (/\.jsonl$/i.test(file)) {
          let n=0;
          for (const line of String(value).split('\n')) {
            n++;
            if (!line.trim()) continue;
            try {
              const row=JSON.parse(line);
              if (row && typeof row==='object' && !Array.isArray(row)) continue;
            } catch { /* 公開版省略內部註記 */ }
            
            invalid=new Error(path.basename(file)+' 第 '+n+' 行讀不懂');
            bad.add(invalid.message);
            break;
          }
        }
        if (stamp(file)!==before) bad.add(`${path.basename(file)} 讀的時候正在被改寫`);
        seen.set(key,invalid ? {err:invalid} : {value});
      } catch (err) {
        if (err.code!=='ENOENT') bad.add(`${path.basename(file)} 讀不到（${err.code}）`);
        seen.set(key,{err});
      }
    }
    const got=seen.get(key);
    if (got.err) throw got.err;
    return got.value;
  };
  try {
    const out=run();
    if (bad.size) throw new Error([...bad].join('、'));
    return out;
  } finally { fs.readFileSync=real; }
}


let settlement=0;


export function keepResults(ctx) {
  if (process.env.NODE_TEST_CONTEXT && ctx.bridgeDir===BRIDGE_DIR) throw new Error('測試不碰這台的結果帳本');
  
  const text=(name,none)=>{ try { return fs.readFileSync(path.join(ctx.bridgeDir,name),'utf8'); } catch (err) { if (err.code==='ENOENT' && none!=null) return none; throw new Error(`${name} 讀不到（${err.code}）`); } };
  const parse=(name,s)=>{ try { return JSON.parse(s); } catch { throw new Error(`${name} 讀不懂`); } };
  const json=(name,none)=>parse(name,text(name,none));
  
  const untouched=fs.existsSync(path.join(ctx.bridgeDir,'switches.json')) ? null : '{"off":[]}';
  
  const stopped=()=>{
    const closed=json('switches.json',untouched)?.off;
    if (!Array.isArray(closed) || closed.some(k=>typeof k!=='string')) throw new Error('switches.json 沒有可核對的開關');
    if (closed.includes('mech:learn') || closed.includes('mech:qqrsi')) return null;
    const qq=json('bridges.json')?.qq, off=Object.hasOwn(qq ?? {},'noLearn') ? qq.noLearn : [];
    if (!qq || typeof qq!=='object' || Array.isArray(qq) || !Array.isArray(off) || off.some(n=>typeof n==='object' || !/^\d+$/.test(n))) throw new Error('bridges.json 沒有可核對的停學名單');
    return off.map(String);
  };
  const first=stopped();
  if (!first) return 0;
  
  const ledger=text(RESULTS.file,''), saved=new Set(resultRows(ledger).map(r=>r.id));
  const fresh=readOnce(()=>{
    const F=filesOf(ctx);
    if (F.directory.chatFailed) throw new Error('memory.db 讀不到');
    F.directory.version+=':結算'+(++settlement);
    return freshResults(ctx,F);
  });
  const last=stopped(); 
  if (!last) return 0;
  const off=new Set([...first,...last]);
  const rows=fresh.filter(r=>!saved.has(r.id) && !off.has(r.room.slice(3))).sort((a,b)=>a.at-b.at);
  if (!rows.length) return 0;
  
  
  
  fs.appendFileSync(path.join(ctx.bridgeDir,RESULTS.file),(ledger && !ledger.endsWith('\n') ? '\n' : '')+rows.map(r=>JSON.stringify(r)+'\n').join(''));
  return rows.length;
}


const trialFiles = F=>[path.join(F.bridge,'context-group.jsonl'),path.join(F.bridge,'bridges.json'),F.glog,path.join(F.bridge,'group-outbox.jsonl'),path.join(F.bridge,'qq-receipts.jsonl'),path.join(F.bridge,'group-queued.jsonl'),F.lessons,oldFileOf(F.lessons)];

const VIEWS = {
  forms: {
    label:'回應方式', noun:'列', search:'搜尋群名或規劃模型', empty:'目前沒有可核對的 QQ 群回應。',
    note:'每批只算一次，按群與規劃模型分開。展開看完整回執的文字重複、貼圖重用，以及有原話且已滿十分鐘的回饋。未發言按輪次另計，可能包含只用工具送圖的情況。',
    cols:[['群組','grow'],['規劃模型','who'],['純文字','num'],['文字附圖','num'],['單發表情包','num'],['未發言','num'],['原話滿十分鐘','who']],
    files:F=>[...trialFiles(F),photoFile(F.glog)], salt:F=>Math.floor(F.now/60000), load:formGroups, extra:F=>trialData(F,responseForms), text:x=>x.scope+' '+x.model,
    sorts:[['recent','最近回應的在前',(a,b)=>b.t-a.t]], row:(x,stats)=>formRow(x,stats(x)),
  },
  trial: {
    label:'接話對照', noun:'列', search:'搜尋群名或模型', empty:'目前沒有能核對的 QQ 群交付稿。',
    note:'這裡只比文字，貼圖另見「回應方式」。比較本群最近 16 輪交付稿。兩格前句同為問句或同為陳述時，候選把出現較少的回答換到第一格。實答另按 QQ 回執核對，合併同批文字後忽略空白、標點和符號，比對同群前 16 批至少四字的實答。展開看原話的對象、疑似回錯人、接續、糾正與區間。',
    cols:[['群組','grow'],['寫稿模型','who'],['可比較','num'],['現行首格重複','who'],['候選首格重複','who'],['對調','num'],['實答重複','who'],['判讀','who']],
    files:F=>[...trialFiles(F),resultFile(F)],
    salt:F=>Math.floor(F.now/60000), load:trialGroups, extra:F=>[trialData(F),recentResults(F)], text:x=>x.scope+' '+x.model,
    sorts:[['recent','最近交付的在前',(a,b)=>b.t-a.t]], row:(x,[stats,kept])=>comparisonRow(x,stats(x),kept.filter(r=>r.room===x.room && r.model===x.model && r.swap!=null)),
  },
  rsi: {
    label: 'QQ 接話學習', noun:'列', search:'搜尋群名或模型',
    empty:'還沒有用新版挑選口氣示範的交付稿。',
    note:'只計留存的 QQ 交付稿，送達狀態請看群組上下文。參考長短按稿計，接續是有人接著發揮的示範組數，避重是略過的候選次數。待核是最近一次選樣前，她在該群近八則話被明確引用指出疑似誤會的則數，未判定對錯。能核對群號的舊名合併顯示，同名而群號不明的另列。',
    cols:[['群組','grow'],['模型','who'],['交付稿','num'],['參考長短','num'],['接續','num'],['避重','num'],['待核','num'],['最近','time']],
    files:F=>[path.join(F.bridge,'context-group.jsonl')],
    load:rsiStats, text:x=>x.scope+' '+x.model,
    sorts:[['recent','最近交付的在前',(a,b)=>b.t-a.t],['n','交付稿多的在前',(a,b)=>b.n-a.n]],
    row:x=>({id:x.id,cells:[x.scope,x.model,...[x.n,x.pace,x.joined,x.skipped,x.pending].map(String),stamp(x.t)],
      more:`其中 ${x.batch} 稿未指定對象，${x.play} 稿有擬人、主客倒置或換義線索。${x.tracked ? `有輪替紀錄的 ${x.tracked} 稿中，候選因輪替略過 ${x.rotated} 次，因重複反問或反駁略過 ${x.retorts} 次。` : ''}${x.variety ? `新紀錄 ${x.variety} 稿中，${x.memes} 稿有玩梗線索，候選因重複口頭禪略過 ${x.phrases} 次。` : ''}${x.chains ? `有多輪紀錄的 ${x.chains} 稿中，${x.multi} 稿有多輪接梗線索，候選因重複句型略過 ${x.frames} 次。` : ''}最近一次選樣時，近八則中有 ${x.own} 則可能被群友接著發揮，${x.pending} 則被指出可能有誤。接續只代表有人引用並帶出新詞，無法判斷好不好笑。`}),
  },
  mix: {
    label: '學了和用了', noun: '列', search: '搜尋群名或樣本來源',
    empty: '還沒有記到新稿。舊紀錄沒有來源統計，不回推。',
    note: '已收錄是這個群名下現有的表達習慣。其餘來源沒有逐群收錄數。送進寫稿只計群聊紀錄中每次交付的最後一稿，照抄重寫另計被移除的樣本。送進去不代表她學會或照著說。只統計留存且有來源數字的批次。',
    cols: [['群組','grow'],['來源','who'],['已收錄','num'],['送進寫稿','num'],['照抄重寫','num'],['最近送入','time']],
    files: F => [path.join(F.bridge,'context-group.jsonl'), ...VIEWS.expr.files(F)],
    load: sampleStats, text: x => x.scope+' '+SOURCES[x.k],
    sorts: [['used','送進寫稿最多的在前',(a,b)=>b.used-a.used],['copied','照抄重寫最多的在前',(a,b)=>b.copied-a.copied],['recent','最近送入的在前',(a,b)=>b.t-a.t]],
    row: x => ({ id:x.scope+'/'+x.k, cells:[x.scope,SOURCES[x.k],x.total==null?'—':String(x.total),String(x.used),String(x.copied),stamp(x.t)] }),
  },
  expr: {
    label: '表達方式', noun: '條表達方式', search: '搜尋情境、說法或誰說的（簡繁都找得到）', empty: '還沒學到。她在群裡邊聽邊學，聽滿 30 則真人的話學一次。',
    note: '群裡邊聽邊學的說法和語料包。開啟「表達習慣」才會挑最多 3 條給 Mai 寫稿。刪掉的她就挑不到。',
    cols: [['情境', 'grow'], ['說法', 'grow'], ['從誰學的', 'who'], ['聽到', 'num'], ['最近一次', 'time']],
    files: (F) => [F.db, `${F.db}-wal`, F.corpus],
    load: (F) => [
      ...allLearned(F.db).map((r) => ({ ...r, id: `db:${r.id}`, db: r.id, scope: r.place, t: r.last_at })),
      ...readExpressions(F.corpus).map((e, i) => ({ id: `cp:${i}`, scope: CORPUS, situation: e.situation, style: e.style, who: '', source: '', heard: 0, t: 0 })),
    ],
    text: (x) => `${x.situation}\n${x.style}\n${x.who}\n${x.source}`,
    sorts: [['recent', '最近聽到的在前', (a, b) => b.t - a.t], ['heard', '聽到最多次的在前', (a, b) => b.heard - a.heard || b.t - a.t]],
    row: (x) => ({
      id: x.id, cells: [x.situation, x.style, x.who || '—', x.heard ? String(x.heard) : '—', stamp(x.t)], pick: pickOf(x),
      more: [x.source ? `原話：${x.source}` : '', `在哪學的：${x.scope === CORPUS ? '語料包（論壇、貼吧整理好的聊天，scripts/learn-expressions.js 學的）' : x.scope}`].filter(Boolean).join('\n'),
      acts: [{ label: '刪掉', action: 'drop-expr', args: { items: [pickOf(x)] }, tone: 'danger', icon: 'trash' }],
    }),
    select: { label: '刪掉勾選的', action: 'drop-expr', tone: 'danger' },
  },
  said: {
    label: '學到的說法', noun: '條說法', search: '搜尋說法、她學到的或出處', empty: '她還沒記下任何說法。',
    note: '她去貼吧、知乎、B 站自己記下的，每條的原文都對過她實際看到的。',
    cols: [['說法', 'grow'], ['她學到的', 'grow'], ['對話用上', 'num'], ['學的時間', 'time']],
    files: (F) => [F.study],
    load: (F) => readStudy(F.study).map((it) => ({ ...it, n: it.id, id: String(it.id), scope: srcOf(it.source), t: ms(it.at) })),
    
    extra: (F) => cached('said-use', [F.study, F.talk, F.glog], () => ({ usage: countUsage(readStudy(F.study), jsonl(F.talk), jsonl(F.glog)) })),
    text: (x) => `${x.phrase}\n${x.learned}\n${x.quote}\n${x.source}\n${x.mine}`,
    sorts: [['new', '最新學的在前', (a, b) => b.t - a.t]],
    row: (x, e) => {
      const u = e.usage.get(x.n) ?? { count: 0, examples: [] };
      return {
        id: x.id, cells: [`「${x.phrase}」`, x.learned, String(u.count), stamp(x.t)],
        more: [`出處：${x.source}`, `原文：${x.quote}`, `她造的句子：${x.mine}`, u.examples.length ? `真的對話裡用上的：\n${u.examples.map((ex) => `- ${stamp(ex.at)} ${ex.text}`).join('\n')}` : ''].filter(Boolean).join('\n'),
      };
    },
  },
  lesson: {
    label: '糾正過的事', noun: '條', search: '搜尋你說過的話', noScope: true, empty: '還沒有記到。你在私訊糾正她講話或做事的方式時，程式會記一條在這裡；記錯的可以刪。',
    note: '程式從你糾正她的話記下來的（私訊和群組）：她送出前查有沒有又用你嫌的詞、聊到時擺給她看；你說過越多次的排越前面。攤開可以拿掉抽錯的詞、自己加詞（加了她下一句就查得到，不用重開）；記錯的可以刪。',
    
    cols: [['你糾正她的話', 'grow'], ['說過', 'num'], ['最近一次', 'time']],
    
    files: (F) => [F.lessons, oldFileOf(F.lessons)],
    load: (F) => {
      const { current, old, off } = lessonLists(F.lessons);
      
      const kept = x => !String(x.from).startsWith('group:') || !F.directory.left(x.from.slice(6));
      return [...old.map(x => ({ ...x, old: true })), ...current].flatMap(x => {
        const also = (x.also ?? []).filter(kept);
        if (kept(x)) return [{ ...x, also, off: off.has(x.id), scope:'', n:timesOf(x), t:ms(x.lastAt ?? x.at) }];
        
        return also.map((a,i)=>({...a, id:x.id+'/'+i, partial:true, scope:'', n:1, t:ms(a.at)}));
      });
    },
    text: (x) => [x.lesson, x.said, x.her ?? '', ...(x.avoid ?? []), ...(x.wide ?? []), ...(x.about ?? []), x.better ?? '', ...(x.also ?? []).flatMap((a) => [a.said, a.her ?? ''])].join('\n'),
    sorts: [['times', '你說過最多次的在前', (a, b) => b.n - a.n || b.t - a.t], ['new', '最近說的在前', (a, b) => b.t - a.t]],
    
    
    row: (x) => {
      const each = [{ at: x.at, said: x.said, her: x.her }, ...(x.also ?? [])].map((a) => { const her = quotedOf(a.said) || a.her; return `- ${stamp(ms(a.at))} ${her ? `她：「${her}」→ ` : ''}你：「${saidOnly(a.said)}」`; });
      if (x.partial) return { id:x.id, cells:[saidOnly(x.said), '1', stamp(x.t)], more:each.join('\n') };
      if (x.off) return { id: x.id, cells: ['（已停用）' + (x.lesson ?? x.said), String(x.n), stamp(x.t)], more: ['已停用，保留原始紀錄。', ...each].join('\n') };
      return {
        id: x.id, cells: [x.lesson, String(x.n), stamp(x.t)],
        more: [x.old ? '（這一條已經擠到舊清單：送出前照樣查它的詞、聊到照樣擺給她看）' : '', x.about?.length ? `關鍵詞（聊到時擺給她看）：${x.about.join('、')}` : '', x.better ? `你給的說法：${x.better}` : '',
          `你說過 ${x.n} 次${x.n > each.length ? `（留著原句的 ${each.length} 次）` : ''}：\n${each.join('\n')}`].filter(Boolean).join('\n'),
        chips: [
          { label: '送出前會擋的詞（按一下拿掉那個詞）：', items: (x.avoid ?? []).map((w) => ({ label: `拿掉「${w}」`, action: 'avoid-word', args: { id: x.id, word: w } })) },
          { label: '她平常就常說、沒自動擋的（按一下改成要擋）：', items: (x.wide ?? []).map((w) => ({ label: `也擋「${w}」`, action: 'avoid-add', args: { id: x.id, word: w } })) },
        ],
        add: { label: '加一個要擋的詞', hint: '她說了你不想再看到的詞（兩個字以上）', action: 'avoid-add', args: { id: x.id }, max: 20 },
        acts: [...(x.avoid?.length ? [{ label: '不查這條的詞', action: 'drop-avoid', args: { id: x.id } }] /* 公開版省略內部註記 */ : []), { label: '刪掉', action: 'drop-lesson', args: { id: x.id }, tone: 'danger', icon: 'trash' }],
      };
    },
  },
  
  
  trade: {
    label: '交易上糾正過的', noun: '條', search: '搜尋你說過的話', noScope: true, empty: '還沒有記到。你糾正她交易（策略、下單操作）的話，程式會另外記一條在這裡；記錯的可以刪。',
    note: '程式從你糾正她交易的話記下來的（私訊和群組），跟「糾正過的事」分開：不查她說的話、不進聊天，只在她用 bybit 看帳戶和要下單時擺給她看（開新倉的單分兩步，第一步先擺這些和她自己的策略，她再確認才送出）；你說過越多次的排越前面。記錯的可以刪。',
    cols: [['你糾正她交易的話', 'grow'], ['說過', 'num'], ['最近一次', 'time']],
    files: (F) => [F.trade],
    load: (F) => readLessons(F.trade).map((x) => ({ ...x, scope: '', n: timesOf(x), t: ms(x.lastAt ?? x.at) })),
    text: (x) => [x.said, x.her ?? '', x.had ?? '', ...(x.also ?? []).flatMap((a) => [a.said, a.her ?? ''])].join('\n'),
    sorts: [['times', '你說過最多次的在前', (a, b) => b.n - a.n || b.t - a.t], ['new', '最近說的在前', (a, b) => b.t - a.t]],
    row: (x) => {
      const each = [{ at: x.at, said: x.said, her: x.her, had: x.had }, ...(x.also ?? [])].map((a) => { const her = quotedOf(a.said) || a.her; return `- ${stamp(ms(a.at))} ${her ? `她：「${her}」→ ` : ''}你：「${saidOnly(a.said)}」${a.had ? `\n  那時她的帳戶：${a.had}` : ''}`; });
      if (x.off) return { id: x.id, cells: ['（已停用）' + saidOnly(x.said), String(x.n), stamp(x.t)], more: ['已停用，保留原始紀錄。', ...each].join('\n') };
      return {
        id: x.id, cells: [saidOnly(x.said), String(x.n), stamp(x.t)],
        more: `你說過 ${x.n} 次${x.n > each.length ? `（留著原句的 ${each.length} 次）` : ''}：\n${each.join('\n')}`,
        acts: [{ label: '刪掉', action: 'drop-lesson', args: { id: x.id, list: 'trade' }, tone: 'danger', icon: 'trash' }],
      };
    },
  },
  
  
  
  lex: {
    label: '詞表', noun: '條', search: '搜尋詞、對應的人或意思、說明', empty: '詞表還是空的。她聽到暱稱、外號、黑話會自己記；你也可以按「加一條」。',
    note: '暱稱、外號、黑話對應誰或什麼意思。有人說到那個詞，程式就把那一條擺給她看：她自己記的寫成「你記過的詞」，你在這裡加的寫成「星夢在工作台加進你詞表的詞」。她記的這裡只能看；你加的可以刪，同一個詞再加一次就是改，加了不用重開。',
    cols: [['詞', 'who'], ['對應的人或意思', 'grow'], ['說明', 'grow'], ['誰加的', 'tag'], ['擺給她看', 'num'], ['最近改', 'time']],
    files: (F) => [F.lex],
    load: (F) => readLexicon(F.lex).map((e) => ({ ...e, id: `${e.scope ?? ''}｜${e.term}`, scope: e.scope || ANYWHERE, f: byOwner(e) ? 'owner' : 'her', t: e.updated ?? e.at ?? 0 })),
    filters: { her: '她記的', owner: '你加的' },
    text: (x) => `${x.term}\n${x.means.join('\n')}\n${x.note ?? ''}\n${x.scope}`,
    sorts: [['new', '最近改的在前', (a, b) => b.t - a.t], ['hits', '擺給她看最多次的在前', (a, b) => (b.hits ?? 0) - (a.hits ?? 0) || b.t - a.t]],
    row: (x) => ({
      id: x.id, cells: [x.term, x.means.join('、'), x.note || '—', { text: x.f === 'owner' ? '你加的' : '她記的', tone: x.f === 'owner' ? 'wait' : 'ok' }, String(x.hits ?? 0), stamp(x.t)],
      more: [`在哪裡算數：${x.scope === ANYWHERE ? ANYWHERE : `只在${x.scope}`}`, `記下的時間：${stamp(x.at)}`, x.used ? `最近一次擺給她看：${stamp(x.used)}` : x.hits ? '' : '還沒擺給她看過'].filter(Boolean).join('\n'),
      ...(x.f === 'owner' ? { acts: [{ label: '刪掉', action: 'lex-drop', args: { term: x.term }, tone: 'danger', icon: 'trash' }] } : {}),
    }),
    tools: [{
      label: '加一條', primary: true, panel: true, action: 'lex-add', title: '你自己加一個暱稱、外號或黑話；她自己記的不會被蓋掉',
      fields: [{ name: 'term', label: '詞（好幾個用逗號隔開，一個詞存一條；整格最多 20 個字）', hint: '例如：小克', max: 20 }, { name: 'means', label: '對應的人或意思（最多 5 個，用逗號隔開）', hint: '例如：Claude', max: 160 }, { name: 'note', label: '說明（可以不寫）', hint: '一句話，60 個字以內', max: 60 }],
    }],
  },
  
  talk: {
    label: '往來', noun: '段', search: '搜尋誰、他說的或她回的', empty: '還沒存到往來（記憶框架的開關關著，或還沒人跟她說過話）。',
    note: `他說的和她回的每一段（私訊、群裡對她說的，存在 memory.db），翻記憶時翻得到；起點 ${SCORE.start} 分、每天掉 ${SCORE.perDay}，被翻出來給她看加 ${SCORE.used}，掉到 ${SCORE.line} 以下就淡掉、不再翻（她標住的不掉）。這是她自己回的規則，程式照著算。`,
    cols: [['誰', 'who'], ['他說的', 'grow'], ['她回的', 'grow'], ['現在', 'tag'], ['時間', 'time']],
    
    files: (F) => [F.memdb, `${F.memdb}-wal`], salt: (F) => Math.floor(F.now / 3_600_000),
    load: (F) => allTalk(F.memdb, F.now).map((r) => ({ ...r, id: String(r.id), scope: r.place, f: r.keep ? 'keep' : r.alive ? 'alive' : 'faded', t: r.at })),
    filters: { alive: '還記得', faded: '淡掉了', keep: '她標住的' },
    text: (x) => `${x.who}\n${x.heard}\n${x.reply}\n${x.place}`,
    sorts: [['new', '最新的在前', (a, b) => b.t - a.t], ['score', '分數高的在前', (a, b) => b.cur - a.cur || b.t - a.t]],
    extra: (F) => F.now,
    
    row: (x, now) => ({
      id: x.id, cells: [x.who, x.heard, x.reply, { text: x.keep ? '她標住的' : `${x.alive ? '還記得' : '淡掉了'}・${x.cur} 分`, tone: x.keep ? 'wait' : x.alive ? 'ok' : '', ...(x.alive && !x.keep ? { sub: x.fadeAt - now < DAY ? '不到一天就淡掉' : `${Math.floor((x.fadeAt - now) / DAY)} 天後淡掉` } : {}) }, stamp(x.t)],
      more: [x.scope, x.slow ? '存的時候她心情起伏大，掉得慢一半' : '', x.told ? '淡掉以後她醒來時念過她一次' : '', x.alive && !x.keep ? `沒再被翻出來的話 ${stamp(x.fadeAt)} 淡掉` : ''].filter(Boolean).join('・'),
    }),
  },
  mem: {
    label: '她記的', noun: '條', search: '搜尋她記的內容或出處', empty: '她還沒用 remember 記過東西。',
    note: '她自己用 remember 記的記憶條目（在她的家，只讀）：在開場的，每段對話開頭都會放；沒想起超過那一級的天數就淡了（不進開場，翻記憶還翻得到）。想起越多次淡得越慢。',
    cols: [['她記的', 'grow'], ['等級', 'tag'], ['可信度', 'tag'], ['現在', 'tag'], ['想起', 'num'], ['最近想起', 'time']],
    files: (F) => [F.mems], salt: (F) => Math.floor(F.now / DAY),
    load: (F) => readMemories(F.mems).map((it) => {
      const status = inOpening(it, F.now) ? '在開場' : isForgotten(it, F.now) ? '已遺忘' : '淡了';
      return { ...it, id: String(it.id), scope: it.level, f: status, status, t: ms(it.touchedAt ?? it.at) };
    }),
    scopes: Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, `${k}・${v.days === Infinity ? '不淡' : `${v.days} 天`}`])),
    filters: { 在開場: '在開場', 淡了: '淡了', 已遺忘: '已遺忘' },
    text: (x) => `${x.text}\n${x.source ?? ''}`,
    sorts: [['touched', '最近想起的在前', (a, b) => b.t - a.t], ['hits', '想起最多次的在前', (a, b) => (b.hits ?? 0) - (a.hits ?? 0) || b.t - a.t]],
    row: (x) => {
      const fade = fadeDays(x);
      return {
        id: x.id, cells: [x.text, x.level, x.trust, { text: x.status, tone: x.status === '在開場' ? 'ok' : x.status === '淡了' ? 'wait' : '' }, String(x.hits ?? 0), stamp(x.t)],
        more: [revisionNote(x) || [x.source ? `出處：${x.source}` : '', `最初記下於 ${stamp(ms(x.at))}，沒有改寫紀錄`].filter(Boolean).join('\n'),
          `沒想起多久會淡：${fade === Infinity ? '不會淡' : `${Math.round(fade)} 天`}`].join('\n'),
      };
    },
  },
  diary: {
    label: '日記', noun: '篇', search: '搜尋日記裡的字', noScope: true, empty: '她還沒寫日記。',
    note: '她自己寫的日記（在她的家，只讀；封存的也列在這裡）。',
    cols: [['日期', 'who'], ['寫了什麼', 'text'], ['字數', 'num']],
    files: (F) => [F.diary, path.join(F.diary, 'archive'), ...diaryFiles(F.diary)], 
    load: (F) => diaryFiles(F.diary).map((f) => {
      const name = path.basename(f, '.md'), text = read(f).trim();
      let t = Date.parse(`${name.slice(0, 10)}T23:00:00+08:00`);
      if (!t) try { t = fs.statSync(f).mtimeMs; } catch { t = 0; }
      return { id: name, name, text, scope: '', t, archived: path.basename(path.dirname(f)) === 'archive' };
    }),
    text: (x) => `${x.name}\n${x.text}`,
    sorts: [['new', '新的在前', (a, b) => b.t - a.t], ['old', '舊的在前', (a, b) => a.t - b.t]],
    row: (x) => ({ id: x.id, cells: [x.name, preview(x.text), String([...x.text].length)], more: `${x.archived ? '（封存的：她的規格是開場不出現）\n' : ''}${x.text}` }),
  },
  wiki: {
    label: '認識', noun: '筆', search: '搜尋名字、曾用名、群名或主題', noScope: true, empty: '目前還沒有可確認的往來或主題頁。汀晚啟動後每分鐘更新名單。',
    note: '往來只計能查到的次數，群聊以排入發送為準。同群直接往來滿 3 次後汀晚可以寫下看法。已認識的群友當天有新發言或每多 10 次直接往來可再更新，旁聽不增加次數。每個帳號每天最多整理一次，合計最多 10 次。凌晨、上午、下午和傍晚分批釋出，合格未整理的新證據保留至次日。展開可看評估、改寫及共同經歷。好友私訊獨立計算。早期紀錄只依名字推定。主題頁保留她寫的原文和閱讀範圍。',
    filters: kinds,
    cols: [['名字或主題', 'tag'], ['她的認識', 'text'], ['往來／連結', 'num'], ['類別', 'who'], ['最近', 'time']],
    salt: (F) => JSON.stringify([Math.floor(F.now / 60000), friendsReady(F.directory.bridges.qq,F.now), F.directory.bridges.qq?.me, F.directory.bridges.qq?.friends]),
    files: (F) => [F.wiki, ...listMd(F.wiki), path.join(F.bridge,'bridge-qq.json'), F.book, F.ids, F.profiles, ...listMd(F.profiles),
      ...friendFiles(F.bridge).map(x => path.join(x.base, 'know.json')), F.memdb, F.memdb + '-wal'],
    load: (F) => [...acquaintanceRows(F), ...readWiki(F.home).map((p) => ({ ...p, id: p.title, scope: '', f: 'topic', t: p.at }))],
    text: (x) => `${x.title}\n${x.content}`,
    sorts: [['new', '最近往來或更新', (a, b) => b.t - a.t], ['most', '往來最多', (a, b) => (b.count ?? 0) - (a.count ?? 0)]],
    row: (x) => x.f !== 'topic' ? { id: x.id, cells: [x.title, preview(x.summary), x.count ? String(x.count) : '—', kinds[x.f], stamp(x.t)], more: x.content } :
      ({ id: x.id, cells: [x.title, preview(x.content), String(x.links.length), x.open ? '公開' : '只限私訊', stamp(x.t)], more: `${x.links.length ? `連到：${x.links.map((l) => `[[${l}]]`).join('、')}\n\n` : ''}${x.content}` }),
  },
};


let verN = 0, lastRoster = '', visibility = 0;

function rosterVersion(F) {
  const st = F.directory.bridges.qq;
  const key = JSON.stringify([F.directory.version, friendsReady(st,F.now) ? [st.me,st.friends.map(x=>x?.id).sort()] : null]);
  if (key !== lastRoster) { lastRoster = key; visibility++; }
  return visibility;
}
const table = (view, F) => cached(view, [...VIEWS[view].files(F),
  ...(['mix','rsi','trial'].includes(view) ? [path.join(F.bridge,'group-outbox.jsonl')] : [])], () => {
  let items = VIEWS[view].load(F);
  const scopes = new Map(), filters = new Map();
  if (['expr','talk','lex'].includes(view)) {
    items = items.filter(x => {
      if ((view === 'talk' && x.channel !== 'group') || x.scope === CORPUS || x.scope === ANYWHERE) return true;
      x.scope = F.directory.label(x.scope, x.room);
      return x.scope !== null;
    });
  }
  
  const previous = memo.get(view)?.v;
  if (view === 'wiki' && previous && isDeepStrictEqual(items, previous.items.map(({ hay, ...row }) => row))) return previous;
  for (const x of items) { scopes.set(x.scope, (scopes.get(x.scope) ?? 0) + 1); if (x.f !== undefined) filters.set(x.f, (filters.get(x.f) ?? 0) + 1); }
  verN += 1;
  return { items, scopes, filters, ver: verN };
}, (VIEWS[view].salt?.(F) ?? '') + (['expr','talk','lex','mix','rsi','trial','forms','wiki','lesson'].includes(view) ? F.directory.version : ''));


function head(view, F) {
  const V = VIEWS[view], t = table(view, F), names = V.scopes ?? {}, order = Object.keys(names);
  const scopes = V.noScope ? [] : [...t.scopes].sort((a, b) => (order.length ? order.indexOf(a[0]) - order.indexOf(b[0]) : (a[0] === CORPUS) - (b[0] === CORPUS) || b[1] - a[1]));
  return {
    id: view, label: V.label, noun: V.noun, total: t.items.length, search: V.search, note: V.note, empty: V.empty, ver: t.ver, cols: V.cols, sorts: V.sorts.map(([id, label]) => ({ id, label })),
    scopes: scopes.length ? [{ id: '', label: '全部', n: t.items.length }, ...scopes.map(([id, n]) => ({ id, label: names[id] ?? id, n }))] : [],
    filters: V.filters ? [{ id: '', label: '全部', n: t.items.length }, ...Object.entries(V.filters).map(([id, label]) => ({ id, label, n: t.filters.get(id) ?? 0 }))] : [],
    ...(V.tools ? { tools: V.tools } : {}), ...(V.select ? { select: V.select } : {}), ...(V.form ? { form: V.form } : {}),
  };
}


const hayOf = (x, V) => (x.hay ??= ((s) => `${s}\n${toTw(s)}`.toLowerCase())(V.text(x)));


export async function rowsOf(ctx, a = {}, o = {}) {
  const V = VIEWS[a.view];
  if (!V) return null;
  const F = filesOf(ctx, o), t = table(a.view, F), words = String(a.q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) await twReady;
  const cmp = (V.sorts.find(([id]) => id === a.sort) ?? V.sorts[0])[2];
  const hit = t.items.filter((x) => (!a.scope || x.scope === a.scope) && (!a.f || x.f === a.f) && words.every((w) => hayOf(x, V).includes(w))).sort(cmp);
  const pages = Math.max(1, Math.ceil(hit.length / LIB.page)), page = Math.min(pages, Math.max(1, Number.parseInt(a.page, 10) || 1)), extra = V.extra?.(F);
  return { total: hit.length, page, pages, ver: t.ver, rows: hit.slice((page - 1) * LIB.page, page * LIB.page).map((x) => V.row(x, extra)) };
}

export default {
  id: 'learn', title: '學習與記憶：她學了什麼、記得什麼', order: 7, wide: true,
  async data(ctx, o = {}) {
    const F = filesOf(ctx, o), h = Object.fromEntries(Object.keys(VIEWS).map((v) => [v, head(v, F)]));
    const hasMix = h.mix.total || fs.existsSync(path.join(F.bridge, 'context-group.jsonl'));
    if (!hasMix) h.expr.note += '還沒有寫稿紀錄，有了才會列出「學了和用了」。';
    return {
      summary: h.said.total ? [{ label: '學了', value: `${h.said.total} 條` }] : [],
      blocks: [{ type: 'library', visible: rosterVersion(F), tabs: [
        { id: 'learn', label: '學習', views: [h.expr, ...(hasMix ? [h.mix] : []), ...(h.rsi.total ? [h.rsi] : []), ...(h.trial.total ? [h.trial] : []), ...(h.forms.total ? [h.forms] : []), h.said, h.lesson, h.trade, h.lex] },
        { id: 'memory', label: '長期記憶', views: [h.talk, h.mem, h.diary, h.wiki] },
      ] }],
    };
  },
  
  detail: async (ctx, args = {}, o = {}) => (args.k === 'rows' ? rowsOf(ctx, args, o) : null),
  
  actions: [...studyMod.actions.filter((a) => a.id === 'drop-lesson'), {
    
    id: 'drop-avoid', label: '不查這條的詞',
    run: async (ctx, args) => (dropAvoid(String(args?.id ?? ''), path.join(ctx.bridgeDir, 'lessons.json')) ? { ok: true, note: '拿掉了：這條照舊留著，送出前不再查它的詞。' } : { ok: false, note: '找不到這一條，或它本來就沒有詞。' }),
  }, {
    
    id: 'avoid-add', label: '加一個要擋的詞',
    run: async (ctx, args) => { const w = String(args?.word ?? '').replace(/\s+/g, ' ').trim(); return addAvoid(String(args?.id ?? ''), w, path.join(ctx.bridgeDir, 'lessons.json')) ? { ok: true, note: `加了「${w}」：她下一句起送出前會查這個詞，不用重開。` } : { ok: false, note: '沒加成：要兩個字以上、20 個字以內，而且這一條還沒有這個詞。' }; },
  }, {
    
    id: 'avoid-word', label: '拿掉這個詞',
    run: async (ctx, args) => { const w = String(args?.word ?? ''); return dropWord(String(args?.id ?? ''), w, path.join(ctx.bridgeDir, 'lessons.json')) ? { ok: true, note: `拿掉了「${w}」：這一條和其他的詞照舊留著。` } : { ok: false, note: '找不到這一條或這個詞。' }; },
  }, {
    id: 'drop-expr', label: '刪掉表達方式', tone: 'danger', confirm: '刪掉這幾條表達方式？刪了她開口時就不會再挑到，刪掉的拿不回來。',
    run: async (ctx, args) => {
      const items = (Array.isArray(args?.items) ? args.items : []).slice(0, LIB.drop);
      const ids = items.map((x) => x?.db).filter(Number.isInteger), pairs = items.filter((x) => x?.db === undefined && typeof x?.situation === 'string' && typeof x?.style === 'string');
      try {
        const n = dropLearned(ids, path.join(ctx.bridgeDir, 'learned.db')) + (pairs.length ? dropExpression(pairs, path.join(ctx.bridgeDir, 'expressions.json')) : 0);
        return n ? { ok: true, note: `刪掉 ${n} 條，她開口時不會再挑到。` } : { ok: false, note: '找不到要刪的那幾條（可能已經刪過了）。' };
      } catch (err) { return { ok: false, note: `沒刪成（她的程式可能正在寫，等一下再按一次）：${String(err?.message ?? err).slice(0, 120)}` }; }
    },
  }, {
    
    id: 'lex-add', label: '加一條詞',
    run: async (ctx, args) => { try { return ownerAddLexicon({ term: args?.term, means: args?.means, note: args?.note }, { file: path.join(ctx.bridgeDir, 'lexicon.json'), now: ctx.now?.() ?? Date.now() }); } catch (err) { return { ok: false, note: `沒加成：${String(err?.message ?? err).slice(0, 120)}` }; } },
  }, {
    
    id: 'lex-drop', label: '刪掉你加的詞', tone: 'danger',
    run: async (ctx, args) => { try { const t = String(args?.term ?? ''); return ownerDropLexicon(t, path.join(ctx.bridgeDir, 'lexicon.json')) ? { ok: true, note: `刪掉了你加的「${t}」。` } : { ok: false, note: '找不到你加的這一條（她自己記的這裡不刪）。' }; } catch (err) { return { ok: false, note: `沒刪成：${String(err?.message ?? err).slice(0, 120)}` }; } },
  }],
};
