
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v14.js';

import {checkWindow,checkSteady} from './check-au-walk-v19.js';
export {checkWindow,checkSteady};


function logProbabilities(scores) {
  const peak=Math.max(...scores);
  const sum=scores.reduce((a,v)=>a+Math.exp(v-peak),0);
  return scores.map(v=>v-peak-Math.log(sum));
}


export function checkTurn({base,prior,scores,spent,oldSpent,balance,left,action}) {
  assert.equal(prior.length,base.length);
  assert.equal(scores.length,base.length);
  assert.ok([...base,...prior,...scores,spent,oldSpent,balance,left].every(Number.isFinite));
  assert.ok(Number.isInteger(action) && action>0 && action<base.length);
  assert.equal(base.indexOf(Math.max(...base)),action);
  assert.equal(scores[0],prior[0]);
  const p=logProbabilities(base),q=logProbabilities(prior),r=logProbabilities(scores);
  const cost=z=>p.reduce((s,v,i)=>s+Math.exp(v)*(v-z[i]),0);
  assert.ok(Math.abs(cost(q)-oldSpent)<1e-8 && Math.abs(cost(r)-spent)<1e-8);
  assert.ok(Math.abs(Math.exp(q[0])-Math.exp(r[0]))<=2e-7 && r[action]>q[action]);
  const changes=[];
  for(const [i,v] of prior.entries()) {
    assert.equal(v>-1e8,scores[i]>-1e8);
    assert.equal(v>-1e8,base[i]>-1e8);
    if(v<=-1e8) assert.equal(scores[i],v);
    if(i!==action) assert.ok(v<prior[action] && scores[i]<scores[action]);
    if(i && i!==action && v>-1e8) changes.push(scores[i]-v);
  }
  assert.ok(changes.length && Math.max(...changes)-Math.min(...changes)<2e-6);
  assert.ok(Math.abs(balance+.049-spent-left)<1e-8 && left>=.32);
  assert.ok(oldSpent>=0 && spent>oldSpent && spent<=.049);
  assert.ok(spent-oldSpent<=Math.min(.025,.10*(balance+.049-oldSpent-.32))+1e-12);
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
      assert.ok(along===1 && w>=76 && w<=80 && h>=1 && h<=5);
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
  assert.deepEqual(data.turns.map(v=>v.kind),['outward_steady','outward_pace','returning_regular']);
  data.turns.forEach(checkTurn);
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
    ['-B','-c','import json;from walk_v20.test_walk import bridge;print(json.dumps(bridge()))'],{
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
