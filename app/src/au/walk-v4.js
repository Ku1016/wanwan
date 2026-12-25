
import {createHash} from 'node:crypto';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {walkOrder, continuation, measure} from './walk-v2.js';
import {LABELS} from './score-v2.js';
import {blindMetrics, independent, random} from './score-v2-eval.js';

const [system,unknown,error,waiting,style]=LABELS;
const directions=[[0,0],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
const identity=['connection','round','phase','goal','request','target'];


function same(p,q) { return p[0]===q[0] && p[1]===q[1]; }


export function judge(frames) {
  if (frames.some(f=>['offline','conflict','timeout','missing'].includes(f.control)||f.age>150)) return system;
  if (!frames.length||frames.some(f=>f.complete!==true)) return unknown;
  if (frames.every(f=>['wait','door','operator'].includes(f.control))) return waiting;
  const dead=new Set(), keys=[];
  let start=0;
  for (const [i,f] of frames.entries()) {
    const {p,q}=f;
    if (![p,q].every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isInteger)) ||
        ![f.alt,f.single,f.progress,f.changed].every(b=>typeof b==='boolean') ||
        !Number.isInteger(f.mask)) return unknown;
    keys.push(JSON.stringify([p,q,f.mask]));
    if (f.control!=='policy'||f.changed||(i&&!same(frames[i-1].q,p))) {
      start=i+1;
      dead.clear();
      continue;
    }
    if (f.single) dead.add(p.join());
    if (!same(p,q)&&dead.has(q.join())&&f.alt&&!f.progress) return error;
    const end=i+1;
    if (same(p,q)&&end-start>=3&&f.alt&&keys[i]===keys[i-1]&&keys[i]===keys[i-2]&&
        !frames.slice(i-2,end).some(r=>r.progress)) return error;
    for (let n=2;n<=6&&end-2*n>=start;n++) {
      const mid=end-n, second=frames.slice(mid,end);
      if (same(frames[mid].p,q)&&second.every((r,j)=>keys[mid+j]===keys[mid+j-n]&&!r.progress)&&
          second.some(r=>r.alt&&!same(r.p,r.q))) return error;
    }
  }
  if (frames.some(f=>f.control!=='policy')) return unknown;
  return frames.some(f=>f.changed||f.progress)?style:unknown;
}


function fingerprint(x) { return createHash('sha256').update(JSON.stringify(x)).digest('hex'); }


function film(kind,rng) {
  const sign=rng()>.5?1:-1, x=Math.floor(rng()*800), y=Math.floor(rng()*800);
  const paths={
    look:[0,1,0,1,2], observe:[0,0,0,0,1], hesitate:[0,0,1], reroute:[0,-1,0,-1,0,1],
    stall:[0,0,0,0], loop:[0,1,0,1,0], jitter:[0,1,0,1,0,1,0], dead:[0,-1,0,-1],
    unsure:[0,0], sparse:[0,1,0], partial:[0,0,0,0], hidden:[0,1],
  };
  const path=paths[kind]??[0,0,0,0], appearance=Math.floor(rng()*100);
  return path.slice(1).map((q,i)=>{
    const p=path[i], single=['dead','reroute'].includes(kind)&&i===1;
    const control=['wait','door','operator','offline','conflict','timeout'].includes(kind)?kind:'policy';
    return {p:[x+sign*p,y],q:[x+sign*q,y],single,mask:control!=='policy'?1:single?(sign>0?3:33):35,
      control,appearance,age:kind==='stale'?151:0,alt:q<=p&&!single&&control==='policy',
      changed:(kind==='observe'&&i===1)||(kind==='reroute'&&i===2),
      complete:!['sparse','partial','hidden'].includes(kind),progress:q>Math.max(...path.slice(0,i+1))};
  });
}


export function makeBlind(seed) {
  const rng=random(seed);
  const groups=[],blind=[],key=[];
  const labels={offline:system,conflict:system,timeout:system,stale:system,
    unsure:unknown,sparse:unknown,partial:unknown,hidden:unknown,
    loop:error,jitter:error,dead:error,stall:error,door:waiting,wait:waiting,operator:waiting,
    look:style,observe:style,hesitate:style,reroute:style};
  const templates=[['look','wait'],['observe','stall'],['hesitate','partial'],['reroute','stale'],
    ['offline','loop'],['conflict','operator'],['timeout','hidden'],['sparse','door'],
    ['unsure','dead'],['jitter','hesitate'],['loop','operator'],['observe','door']];
  for (const pair of templates) {
    const group=fingerprint([seed,rng()]);
    const clips=pair.map(kind=>film(kind,rng));
    groups.push({group,source:fingerprint([seed,pair]),origin:fingerprint(clips.map(rows=>rows[0].p)),
      template:fingerprint(pair),content:fingerprint(clips)});
    for (const [i,frames] of clips.entries()) {
      const code=fingerprint([rng(),group,i]);
      blind.push({code,frames});
      key.push({group,code,label:labels[pair[i]]});
    }
  }
  for (let i=blind.length-1;i>0;i--) {
    const j=Math.floor(rng()*(i+1));
    [blind[i],blind[j]]=[blind[j],blind[i]];
  }
  return {blind,key,groups};
}


export function reveal(groups,key,votes) {
  const ids=new Set(groups.map(g=>g.group));
  if (groups.length!==12||!independent(groups)||key.some(k=>!ids.has(k.group))) throw Error('盲評來源不獨立');
  const report=blindMetrics(key,votes);
  if (!report.complete) throw Error('盲評分母不足');
  return report;
}


function live(id,f) {
  return identity.every(k=>f[k]===id[k]) && f.alive===true && f.movable===true &&
    ['manual','meeting','protected','cancelled','disconnected','replaced','vent'].every(k=>f[k]===false) &&
    Number.isSafeInteger(f.now)&&Number.isSafeInteger(f.observed)&&f.observed>=0&&f.now>=f.observed&&f.now-f.observed<=150;
}

export class Controller {
  
  constructor(frame,roads) {
    this.id=Object.fromEntries(identity.map(k=>[k,frame[k]]));
    this.roads=structuredClone(roads);
    this.mode='idle';
    this.events=[];
    this.progress=0;
    this.sequence=0;
    this.last=-1;
    this.ui_active=0;
  }

  
  grant(order,f,proof) {
    if (this.pending&&!this.observe(f)) return false;
    if (this.mode!=='idle'||order?.approved!==true) return false;
    if (!live(this.id,f)||f.now<this.last) {
      if (proof||this.pending) this.stop();
      return false;
    }
    const road=this.roads.find(r=>r.destination===order.destination);
    if (!road?.steps.length||road.supported===false||(this.pos&&!same(this.pos,road.start))) return false;
    let packet;
    if (proof||this.pending) {
      if (!this.pending) {
        this.pending={check:continuation(order,this.sequence+1),order:structuredClone(order),death:proof.death?.at};
        this.conflict=f.pending===true?f.pendingRequest:null;
        this.departure={impostor:f.impostor,standby:f.standby,reserved:f.reserved};
        this.last=f.now;
        this.observed=f.observed;
      }
      if (!proof||JSON.stringify(this.pending.order)!==JSON.stringify(order)) return false;
      packet=this.pending.check(proof,f);
    } else {
      if (order.then!==undefined) return false;
      packet=walkOrder(order,f,this.sequence+1);
    }
    if (!packet) return false;
    this.pending=null;
    this.sequence++;
    this.id.goal=packet[5];
    this.road=road;
    this.pos=road.start;
    this.index=0;
    this.mode='moving';
    this.last=f.now;
    this.observed=f.observed;
    this.auto=packet[9]===1;
    this.started=proof?Math.max(proof.death.at,f.ready):f.now;
    this.requested=proof?proof.press.at:order.requestedAt;
    this.granted=f.now;
    this.event={eligible:true,first:null,policy:null,total:null,moved:null,warm:false,frames:0,fallback:0};
    this.events.push(this.event);
    return true;
  }

  
  stop() {
    this.mode='stopped';
    this.road=null;
    this.pending=null;
    this.suggestion=null;
    this.departure=null;
    this.conflict=null;
    if (this.event&&!this.event.frames) this.event.frames=1;
    return {action:0,mode:this.mode};
  }

  
  observe(f) {
    if (this.mode==='stopped') return false;
    const waiting=this.pending;
    const conflict=this.conflict;
    const invalid=!live(this.id,f)||f.now<this.last||f.observed<this.observed||
      (this.mode==='moving'&&(f.now-this.last>150||f.observed-this.observed>150))||
      (f.pending!==false&&!(waiting&&f.pending===true&&conflict&&f.pendingRequest===conflict))||
      (waiting&&(f.now-waiting.death>=2000||
        (f.pendingRequest!==undefined&&f.pendingRequest!==conflict)))||
      (conflict&&([f.accepted,f.timedOut,f.aborted].includes(conflict)||
        (f.pending===true&&f.rejected===conflict)));
    
    const auto=waiting?waiting.order.then==='none':this.auto;
    const role=this.departure&&{...this.departure,...f};
    if (invalid||(role&&(role.impostor!==true||auto&&(role.standby!==false||role.reserved!==false)))||
        (this.mode==='moving'&&auto&&f.now-this.started>=6000)) {
      this.stop();
      return false;
    }
    this.last=f.now;
    this.observed=f.observed;
    return true;
  }

  
  suggest() {
    if (this.mode!=='moving') return null;
    return this.suggestion??=Object.freeze({observed:this.observed,index:this.index,
      sequence:this.sequence,action:this.road.steps[this.index]?.action});
  }

  
  step(f,reply) {
    if (!this.observe(f)||this.mode!=='moving') return {action:0,mode:this.mode};
    if (this.suggestion&&f.now-this.suggestion.observed>150) return this.stop();
    if (this.suggestion&&reply===undefined) return {action:0,mode:this.mode};
    if (this.index&&f.now-this.previousTick<50) return {action:0,mode:this.mode};
    if (reply===undefined) reply=this.suggest();
    const row=this.road.steps[this.index];
    if (!reply||reply!==this.suggestion||reply.sequence!==this.sequence||reply.index!==this.index||
        !row||reply.action!==row.action||!Number.isInteger(row.action)||!directions[row.action]) return this.stop();
    this.suggestion=null;
    const {action,control,mask}=row, e=this.event;
    if (!Number.isInteger(mask)||mask<1||mask>511||!(mask&1)||!(mask&(1<<action))) return this.stop();
    if (control==='policy'||control==='navigation') {
      e.frames++;
      if (control==='navigation') e.fallback++;
      else e.policy??=f.now-this.granted;
    } else if (!['wait','door'].includes(control)||action!==0) return this.stop();
    if (action!==0) {
      e.first??=f.now-this.started;
      e.moved??=f.now-this.started;
      e.total??=f.now-this.requested;
      this.pos=this.pos.map((v,i)=>v+directions[action][i]);
    } else if (control==='door') {
      if (!row.exit||Math.abs(row.exit[0]-this.pos[0])+Math.abs(row.exit[1]-this.pos[1])!==1) return this.stop();
      this.pos=row.exit;
    }
    this.previousTick=f.now;
    this.index++;
    if (this.auto&&Math.hypot(...this.pos.map((v,i)=>v-this.road.start[i]))>=4) {
      this.stop();
      return {action,control,mode:this.mode};
    }
    if (this.index===this.road.steps.length) {
      if (!same(this.pos,this.road.goal)) return this.stop();
      this.mode=this.auto?'stopped':'operator';
      this.arrived=f.now;
    }
    return {action,control,mode:this.mode};
  }

  
  ack(receipt,f) {
    if (!this.observe(f)) return false;
    if (this.mode!=='operator'||!identity.every(k=>receipt?.[k]===this.id[k])||
        receipt.destination!==this.road.destination||receipt.complete!==true||
        !Number.isSafeInteger(receipt.at)||receipt.at<this.arrived||receipt.at>f.now||f.now-receipt.at>150||
        receipt.before!==this.progress||receipt.after!==this.progress+1) return false;
    this.progress++;
    this.mode='idle';
    this.road=null;
    this.departure=null;
    this.conflict=null;
    return true;
  }

  
  measure() { return measure(this.events); }
}


function initial() {
  return {connection:1,round:2,phase:3,goal:4,request:5,target:6,now:100,observed:100,ready:100,
    pending:false,alive:true,movable:true,impostor:true,manual:false,meeting:false,vent:false,
    planning:false,protected:false,disconnected:false,cancelled:false,replaced:false,standby:false,reserved:false};
}


function approved(f,road) {
  return {...f,approved:true,next:f.goal+1,destination:road.destination,requestedAt:f.now};
}


function confirmation(f) {
  return {press:{...f,own:true,at:50},death:{...f,confirmed:true,at:90},done:{...f,complete:true,at:100}};
}


function frameAt(c,now) {
  return {...initial(),...c.id,now,observed:now};
}


function progress(c,at) {
  return {...c.id,destination:c.road.destination,at,complete:true,before:c.progress,after:c.progress+1};
}


function simulate(roads,delay,departure) {
  const first=initial(), c=new Controller(first,roads);
  let now=first.now,waits=0,late=0,locked=0;
  const stale=approved(first,roads[0]);
  for (const road of departure?roads.slice(0,1):roads) {
    const f=frameAt(c,now);
    const order=approved(f,road);
    if (departure) order.then='go';
    if (!c.grant(order,f,departure?confirmation(f):null)) throw Error('合成授權失敗');
    for (let i=0;i<road.steps.length;i++) {
      now+=50;
      const next=frameAt(c,now);
      if (!late&&delay!=null&&now>=first.now+delay) {
        if (c.grant(stale,next)) throw Error('舊回覆覆蓋新目標');
        late++;
      }
      const r=c.step(next);
      if (r.control==='wait') waits++;
      if (r.mode==='stopped'||(r.control==='wait'&&r.action!==0)) throw Error('低階軌跡中斷或等待錯動');
    }
    if (c.mode!=='operator'||c.ui_active!==0) throw Error('抵達核對失敗');
    if (departure) break;
    now+=50;
    const lock=frameAt(c,now);
    if (c.step(lock).action!==0) throw Error('操作中誤移');
    locked++;
    const receipt=progress(c,now);
    if (c.ack({...receipt,request:0},lock)||c.ack({...receipt,after:c.progress},lock)||
        !c.ack(receipt,lock)||c.ack(receipt,lock)) throw Error('進度回執不符');
  }
  if (!late&&delay!=null) {
    if (c.grant(stale,frameAt(c,first.now+delay))) throw Error('過期回覆生效');
    late++;
  }
  return {delay,departure,waits,locked,late,completed:departure?c.mode==='operator':c.progress===roads.length,
    events:c.events,metrics:c.measure()};
}


async function concurrent(roads) {
  const f=initial(), c=new Controller(f,roads), order=approved(f,roads[0]);
  let release,resolved=false,now=f.now;
  const slow=new Promise(resolve=>{release=resolve}).then(reply=>{
    resolved=true;
    return c.grant(reply,frameAt(c,now));
  });
  const start=performance.now();
  let firstMs,lockedMs,stopMs,pendingDuringMove=false,pendingDuringStop=false;
  try {
    if (!c.grant(order,f)) throw Error('首個路點未核可');
    for (const row of roads[0].steps) {
      await nextTurn();
      const r=c.step(frameAt(c,now+=50));
      if (r.action) {
        firstMs??=performance.now()-start;
        pendingDuringMove=!resolved;
      }
      if (r.action!==row.action) throw Error('並行走位不同步');
    }
    await nextTurn();
    if (resolved||c.mode!=='operator'||c.step(frameAt(c,now+=50)).action) throw Error('沒有維持操作鎖');
    lockedMs=performance.now()-start;
    if (!c.ack(progress(c,now),frameAt(c,now))) throw Error('進度未核對');
    const next=frameAt(c,now);
    if (!c.grant(approved(next,roads[1]),next)) throw Error('第二個路點未核可');
    await nextTurn();
    c.step(frameAt(c,now+=50));
    await nextTurn();
    c.step({...frameAt(c,now+=50),manual:true});
    stopMs=performance.now()-start;
    pendingDuringStop=!resolved&&c.mode==='stopped';
  } finally { release(order); }
  const lateAccepted=await slow;
  if (lateAccepted||!pendingDuringMove||!pendingDuringStop||c.mode!=='stopped') throw Error('慢層干預控制');
  return {firstMs,lockedMs,stopMs,pendingDuringMove,pendingDuringStop,lateAccepted};
}


export async function runChecks(roads) {
  const trials=[0,5000,15000,null].flatMap(delay=>[simulate(roads,delay,false),simulate(roads,delay,true)]);
  const normal=measure(trials.flatMap(t=>t.events)), faults=[];
  for (const change of [{now:600,observed:600},{now:300,observed:300},{disconnected:true},{manual:true},{meeting:true},
      {goal:77},{phase:11},{alive:false},{cancelled:true}]) {
    const f=initial(), c=new Controller(f,roads);
    if (!c.grant(approved(f,roads[0]),f)) throw Error('故障測試未起步');
    const next={...frameAt(c,f.now),...change};
    let reply;
    if (next.now-f.now===500) {
      reply=c.suggest();
      for (let at=f.now+50;at<next.now;at+=50) {
        if (!c.observe(frameAt(c,at))||c.mode!=='moving'||c.index) throw Error('策略回覆前的觀察中斷');
      }
    }
    const frameGap=next.now-c.last, policyAge=next.now-(reply?.observed??next.observed);
    const r=c.step(next,reply);
    if (r.action||c.mode!=='stopped'||c.measure().pass) throw Error('故障未令控制撤銷');
    faults.push({change,frameGap,policyAge,...c.measure()});
  }
  const tasks=trials.filter(t=>!t.departure), exits=trials.filter(t=>t.departure);
  const unsupported={...roads[0],supported:false};
  const blocked=new Controller(initial(),[unsupported]);
  if (blocked.grant(approved(initial(),unsupported),initial())) throw Error('未支援任務不應通過');
  const supported=tasks.length, total=supported+1, completed=tasks.filter(t=>t.completed).length;
  const stats={total,supported,completed,supportRate:supported/total,allRate:completed/total,
    supportedRate:completed/supported,departureRate:exits.filter(t=>t.completed).length/exits.length};
  if (!normal.pass||trials.some(t=>!t.completed||!t.metrics.pass)) throw Error('正常走位未達門檻');
  return {normal,trials,faults,stats,wall:await concurrent(roads)};
}
