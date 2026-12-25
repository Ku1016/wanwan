
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v14.js';

import {checkReturn} from './check-au-walk-v15.js';

const reason='必經旁路的退回、時機或扣款不符';
const forkError='岔路證據、收支或實採不符';

import {checkFork} from './check-au-walk-v16.js';

const dirs=[[0,0],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];


function advance(p,a) {
  return p.map((v,i)=>v+dirs[a][i]);
}


export function scan({cells,goal,ports,block,pos}) {
  const floor=new Set(cells.map(String));
  const protectedCells=new Set([goal,...ports].map(String));
  const rays=[];
  if (protectedCells.has(String(pos))) return null;
  for (const a of [1,3]) {
    let p=pos;
    for (let d=1; d<=5; d++) {
      p=advance(p,a);
      const at=String(p);
      if (protectedCells.has(at)) return null;
      if (at===String(block)||!floor.has(at)) {
        if (d===1) return null;
        rays.push([a,d,at===String(block) ? 'block' : 'wall']);
        break;
      }
      if (d===5) {
        rays.push([a,d,'range']);
        break;
      }
      const sides=(a===1 ? [3,7] : [1,5]).map(b=>String(advance(p,b)));
      if (sides.includes(String(block))) return null;
      if (sides.some(q=>floor.has(q))) {
        rays.push([a,d,'turn']);
        break;
      }
    }
  }
  return rays;
}


function approach(row) {
  const {start,path,cells}=row;
  const map=new Set(cells.map(String));
  const long=path.length!==2;
  const route=long ? [1,1,1,1,1,5,5,5,3,3,...Array(8).fill(1)] : [1,1];
  assert.deepEqual(path,route);
  let p=start;
  for (const [i,a] of path.entries()) {
    if (long && i>=2 && i<=8) {
      assert.deepEqual([1,3,5,7].filter(b=>map.has(String(advance(p,b)))),
        i===2||i===8 ? [1,3,5] : i===5 ? [5] : [1,5]);
    }
    p=advance(p,a);
    assert.ok(map.has(String(p)));
  }
  assert.deepEqual(row.pos,p);
  const free=q=>map.has(String(q)) && String(q)!==String(row.block);
  const mask=dirs.reduce((v,[dx,dy],a)=>free(advance(p,a)) &&
    (!dx||!dy||free([p[0]+dx,p[1]]) && free([p[0],p[1]+dy])) ? v|(1<<a) : v,0);
  assert.equal(mask,43);
  assert.equal(row.mask,mask);
  return long;
}


export function checkSight(row) {
  const prior=approach(row);
  const view=scan(row);
  assert.deepEqual(row.view,view);
  const closed=(view??[]).filter(r=>['block','wall'].includes(r[2]));
  const stuck=closed.length===1 ? closed[0][0] : null;
  const parent=row.front>row.side ? 1 : 3;
  const top=Math.max(row.front,row.side);
  const clear=top-row.stop>1.600001;
  const before=prior && parent===1 && clear ? 'fork' : 'pause';
  const kind=clear && stuck===parent ? 'sight' : before==='fork' && stuck===3 ? 'pause' : before;
  assert.equal(row.previous,before);
  assert.equal(row.rule,kind);
  assert.equal(row.parent,parent);
  const credit=.049*(row.path.length+1),cap=Math.min(.32,credit);
  const close=(x,y)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<1e-7);
  close(row.cap,cap);
  let spend=0,action=parent;
  if (kind==='sight') {
    const a=Math.exp(top),b=Math.exp(Math.min(row.front,row.side)),moves=a+b+1;
    const total=moves+Math.exp(row.stop),mid=(a+b)/2;
    const floor=(a*Math.log(a/mid)+b*Math.log(b/mid))/total;
    close(row.floor,floor);
    close(row.timed,cap);
    close(row.window,cap);
    assert.equal(row.pooled,false);
    assert.equal(row.deferred,floor>cap);
    if (floor<=cap) {
      const drop=.2+.2+.12;
      const shift=Math.log((a*Math.exp(-drop)+b+1)/moves);
      spend=(a*drop+moves*shift)/total;
      assert.ok(spend<=cap);
      if (top-drop<Math.min(row.front,row.side)) action=4-parent;
    }
  } else {
    assert.equal(kind,'pause');
  }
  close(row.spent,spend);
  close(row.actual,spend);
  close(row.left,credit-spend);
  assert.equal(row.action,action);
  assert.deepEqual(row.end,advance(row.pos,action));
}


function checkTwins(forks) {
  assert.equal(forks?.length,4,forkError);
  const result=[];
  for (const [j,game] of forks.entries()) {
    const turn=j<2, later=j%2===1;
    assert.equal(game?.turn,turn,forkError);
    assert.equal(game.name,later ? 'v16_child' : 'v15_child',forkError);
    const repeat=(a,n)=>Array(n).fill(a);
    const actions=[...repeat(1,5),5,5,5,3,3,...repeat(1,8)];
    if (later) actions.push(3,3,...(turn ? [] : [7,7]));
    else if (turn) actions.push(1,1,1,5,5,5,3,3);
    actions.push(...repeat(1,50),...repeat(3,turn ? 37 : 39));
    const timeout=actions.length>112;
    assert.equal(game.steps?.length,Math.min(actions.length,112),forkError);
    assert.equal(game.reason,timeout ? 'timeout' : 'arrived',forkError);
    let x=0,y=0,ticks=0,balance=0;
    for (const [i,r] of game.steps.entries()) {
      assert.deepEqual(r.pos,[x,y],forkError);
      assert.equal(r.action,actions[i],forkError);
      assert.ok(r.obs[0] & (1<<r.action),forkError);
      if (j>=2 && i<=18) assert.deepEqual(r,forks[j-2].steps[i],forkError);
      if (later && i<18) assert.deepEqual(r,forks[j-1].steps[i],forkError);
      ticks++;
      balance+=.049;
      if (later && i===18) checkFork(r,balance,ticks);
      else assert.ok(r.rule!=='fork' && r.source===null,forkError);
      assert.ok(Math.abs(r.actual-r.spent)<1e-8 && r.spent>=0 && r.spent<=Math.min(.32,balance),forkError);
      balance-=r.spent;
      assert.ok(Math.abs(r.left-balance)<1e-8 && balance>=0,forkError);
      if (r.rule==='pause'||r.deferred===false) ticks=0;
      x+=Number(r.action===1)-Number(r.action===5);
      y+=Number(r.action===3)-Number(r.action===7);
    }
    assert.deepEqual(game.end,[60,timeout ? 40 : 41],forkError);
    assert.deepEqual(game.end,[x,y],forkError);
    result.push(game.steps.length);
  }
  return result;
}


export function localRoads(roads) {
  const [gate,next]=roads;
  assert.equal(roads.length,2);
  assert.deepEqual(gate.start,[0,0]);
  assert.deepEqual(gate.goal,next.start);
  assert.equal(gate.steps.length,108);
  const first=gate.steps[0].action;
  assert.ok([1,3,5,7].includes(first));
  let pos=gate.start,shift,diagonals=0;
  for (const [i,r] of gate.steps.entries()) {
    assert.ok(dirs[r.action] && (r.mask & (1<<r.action)));
    if (i===64) {
      assert.equal(r.control,'door');
      assert.equal(r.action,0);
      const delta=r.exit.map((v,j)=>v-pos[j]);
      const axis=delta.map(Math.sign);
      assert.ok(Math.abs(axis[0])+Math.abs(axis[1])===1);
      const w=axis[0]*gate.goal[0]+axis[1]*gate.goal[1];
      const h=Math.abs(axis[0]*gate.goal[1]-axis[1]*gate.goal[0]);
      const along=dirs[first][0]*axis[0]+dirs[first][1]*axis[1];
      assert.ok(along===1 ? w>=57 && w<=70 && h>=25 && h<=43 :
        along===0 && w>=65 && w<=68 && h>=44 && h<=47);
      assert.ok(Math.abs(delta[0])+Math.abs(delta[1])===w-43-4*along);
      diagonals=h-4*(1-along);
      shift=p=>p.map((v,j)=>v-delta[j]+axis[j]);
      pos=r.exit;
    } else if (i>=4 && i<64) {
      assert.equal(r.control,'wait');
      assert.equal(r.action,0);
    } else {
      assert.equal(r.control,'policy');
      if (i<4) assert.equal(r.action,first);
      if (i>64) assert.equal(r.action%2===0,i<65+diagonals);
      pos=advance(pos,r.action);
    }
  }
  assert.deepEqual(pos,gate.goal);
  const steps=gate.steps.map(s=>s.control==='door' ? {...s,exit:shift(s.exit)} : s);
  return [{...gate,steps,goal:shift(gate.goal)},{...next,start:shift(next.start),goal:shift(next.goal)}];
}


export async function verify(data) {
  assert.equal(data.sights.length,14);
  data.sights.forEach(checkSight);
  assert.deepEqual(data.sights.map(s=>s.action),[3,1,1,1,1,1,1,1,3,1,1,1,1,1]);
  const twins=checkTwins(data.forks);
  const {bypasses}=data;
  assert.equal(bypasses?.length,2,reason);
  const visits=[];
  for (const [index,game] of bypasses.entries()) {
    const later=index===1;
    assert.equal(game?.reason,later ? 'arrived' : 'timeout',reason);
    assert.equal(game.steps?.length,later ? 110 : 112,reason);
    const prefix=[1,1,1,1,1,1,5,5,5,...(later ? [] : [1,1,1,5,5,5]),5,3,3];
    const seen=new Set(['0,0']);
    let x=0,y=0,balance=0,ticks=0,revisits=0;
    for (const [i,row] of game.steps.entries()) {
      assert.deepEqual(row.pos,[x,y],reason);
      assert.equal(row.action,prefix[i] ?? (x<59 ? 1 : 3),reason);
      assert.ok(row.mask & (1<<row.action),reason);
      balance+=.049;
      ticks++;
      if (i<9 && later) assert.deepEqual(row,bypasses[0].steps[i],reason);
      if (i===9) {
        if (later) checkReturn(row,balance,ticks);
        else assert.ok(row.kind==='regular' && row.parent===1 && row.original && !row.spent,reason);
      } else assert.notEqual(row.kind,'backtrack',reason);
      const cap=Math.min(.32,balance);
      assert.ok(Number.isFinite(row.spent) && Math.abs(row.actual-row.spent)<1e-8,reason);
      assert.ok(row.spent>=0 && row.spent<=cap && (!row.cap || Math.abs(row.cap-cap)<1e-8),reason);
      if (row.kind==='pause' || row.deferred===false) ticks=0;
      balance-=row.spent;
      assert.ok(Math.abs(row.left-balance)<1e-8 && row.left>=0,reason);
      x+=Number(row.action===1)-Number(row.action===5);
      y+=Number(row.action===3);
      const key=[x,y].join(',');
      if (seen.has(key)) revisits++;
      seen.add(key);
    }
    assert.equal(game.remaining,Math.abs(59-x)+Math.abs(43-y),reason);
    assert.equal(game.remaining,later ? 0 : 4,reason);
    visits.push(revisits);
  }
  assert.deepEqual(visits,[10,4],reason);
  return {...await controls({...data,roads:localRoads(data.roads)}),sights:data.sights.length,twins,bypass:{decision:10,arrived:110,revisits:visits}};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v17.test_walk import bridge;print(json.dumps(bridge()))'],{
      cwd:resolve(app,'amongus-mod/AI'),windowsHide:true,encoding:'utf8',timeout:30000,
      env:{...process.env,OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',
        NUMEXPR_NUM_THREADS:'1',CUDA_VISIBLE_DEVICES:'',HIP_VISIBLE_DEVICES:'',ROCR_VISIBLE_DEVICES:''}});
  if (res.error) throw res.error;
  if (res.status!==0) throw Error(res.stderr.slice(-700));
  const data=JSON.parse(res.stdout);
  assert.equal(data.cases.length,31);
  assert.equal(data.pauses.length,31);
  return data;
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)&&
    process.argv.length===3&&process.argv[2]==='--check') console.log(JSON.stringify(await verify(fixtures())));
