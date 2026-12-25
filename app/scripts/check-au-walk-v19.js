
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v14.js';

import {checkChoice} from './check-au-walk-v18.js';


function logProbabilities(scores) {
  const peak=Math.max(...scores);
  const sum=scores.reduce((a,v)=>a+Math.exp(v-peak),0);
  return scores.map(v=>v-peak-Math.log(sum));
}


export function checkWindow({remaining,dx,dy,margin,kind,action,original}) {
  assert.ok([remaining,dx,dy,margin,action,original].every(Number.isSafeInteger));
  assert.ok(remaining>0 && remaining<=112 && original>0 && original<=8);
  assert.equal(margin,remaining-Math.abs(dx)-Math.abs(dy));
  assert.equal(kind,margin<14?'withdraw':'rest');
  assert.equal(action,margin<14?original:0);
}


export function checkSteady({base,prior,scores,spent,oldSpent,balance,left,action}) {
  checkChoice({base,scores:prior,action,kind:'pace',spent:oldSpent,balance,left:balance+.049-oldSpent});
  assert.ok([...scores,spent,left].every(Number.isFinite));
  assert.deepEqual(scores.slice(1),prior.slice(1));
  const p=logProbabilities(base),q=logProbabilities(scores);
  const drop=Math.exp(logProbabilities(prior)[0])-Math.exp(q[0]);
  const fee=p.reduce((s,v,i)=>s+Math.exp(v)*(v-q[i]),0);
  assert.ok(Math.exp(q[0])>0 && drop>0 && drop<=.016);
  assert.ok(spent>oldSpent && spent-oldSpent<=.010 && spent<=.049 && Math.abs(fee-spent)<1e-8);
  assert.ok(left>=.32 && Math.abs(balance+.049-spent-left)<1e-8);
}

const dirs=[[0,0],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];


function advance(p,a) {
  return p.map((v,i)=>v+dirs[a][i]);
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
      assert.ok(along===1 && w>=71 && w<=75 && h>=1 && h<=5);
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
  assert.deepEqual(data.windows.map(v=>v.margin),[13,14]);
  data.windows.forEach(checkWindow);
  checkSteady(data.steady);
  const result=await controls({...data,roads:localRoads(data.roads)});
  assert.equal(result.faults.length,9);
  assert.equal(result.trials.length,8);
  assert.ok(result.normal.pass && result.normal.total95<=100);
  assert.ok(result.wall.pendingDuringMove && result.wall.pendingDuringStop && !result.wall.lateAccepted);
  return {...result,windows:data.windows.map(v=>v.kind)};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v19.test_walk import bridge;print(json.dumps(bridge()))'],{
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
