
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v14.js';

import {checkReturn} from './check-au-walk-v15.js';

const reason='必經旁路的退回、時機或扣款不符';
const forkError='岔路證據、收支或實採不符';


export function checkFork(row,balance,ticks) {
  const front=Math.exp(.8), side=Math.exp(.3), pause=Math.exp(-1.5);
  const moves=front+side+1, total=moves+pause, mean=(front+side)/2;
  const floor=(front*Math.log(front/mean)+side*Math.log(side/mean))/total;
  const shift=Math.log((front+Math.exp(.82)+1)/moves);
  const spent=(moves*shift-side*.52)/total;
  const cap=Math.min(.32,balance), timed=Math.min(cap,ticks*.049);
  assert.deepEqual(row.source,{origin:[58,41],depth:3,front:1,side:3},forkError);
  assert.ok(row.rule==='fork' && row.parent===1 && row.action===3,forkError);
  assert.ok(row.pooled===false && row.deferred===false && row.spent<=timed && floor<=timed,forkError);
  for (const [key,value] of Object.entries({cap,timed,window:timed,spent,actual:spent,floor,left:balance-spent})) {
    assert.ok(Number.isFinite(row[key]) && Math.abs(row[key]-value)<1e-6,forkError);
  }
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
  const dirs=[[0,0],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
  const [gate,next]=roads;
  assert.equal(roads.length,2);
  assert.deepEqual(gate.start,[0,0]);
  assert.deepEqual(gate.goal,next.start);
  assert.equal(gate.steps.length,108);
  const dir=gate.steps[0].action;
  assert.ok([1,3,5,7].includes(dir));
  const axis=dirs[dir];
  const w=axis[0]*gate.goal[0]+axis[1]*gate.goal[1];
  const h=Math.abs(axis[0]*gate.goal[1]-axis[1]*gate.goal[0]);
  assert.ok(w>=68 && w<=70 && h>=35 && h<=43);
  const shift=p=>p.map((v,i)=>v-axis[i]*(w-48));
  let pos=gate.start;
  for (const [i,r] of gate.steps.entries()) {
    assert.ok(dirs[r.action] && (r.mask & (1<<r.action)));
    if (i===64) {
      assert.equal(r.control,'door');
      assert.equal(r.action,0);
      assert.deepEqual(r.exit,axis.map(v=>v===0 ? 0 : v*(w-43)));
      pos=r.exit;
    } else if (i>=4 && i<64) {
      assert.equal(r.control,'wait');
      assert.equal(r.action,0);
    } else {
      assert.equal(r.control,'policy');
      if (i<4) assert.equal(r.action,dir);
      pos=pos.map((v,j)=>v+dirs[r.action][j]);
    }
  }
  assert.deepEqual(pos,gate.goal);
  const steps=gate.steps.map(s=>s.control==='door' ? {...s,exit:shift(s.exit)} : s);
  return [{...gate,steps,goal:shift(gate.goal)},{...next,start:shift(next.start),goal:shift(next.goal)}];
}


export async function verify(data) {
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
  return {...await controls({...data,roads:localRoads(data.roads)}),twins,bypass:{decision:10,arrived:110,revisits:visits}};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v16.test_walk import bridge;print(json.dumps(bridge()))'],{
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
