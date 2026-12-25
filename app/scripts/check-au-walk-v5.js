
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {judge,runChecks} from '../src/au/walk-v4.js';


export async function verify({cases,roads}) {
  assert.ok(cases.length>0);
  for (const {frames,want,actual,name} of cases) {
    assert.equal(actual,want,name);
    assert.equal(judge(frames),want,name);
    assert.equal(judge(frames.map(f=>({...f,appearance:'替換外觀'}))),want,name);
  }
  assert.equal(roads.length,2);
  assert.deepEqual(roads[0].goal,roads[1].start);
  assert.equal(roads[0].steps.filter(s=>s.control==='wait').length,60);
  const result=await runChecks(roads);
  const {normal,stats,trials,faults,wall}=result;
  assert.deepEqual(trials.filter(t=>!t.departure).map(t=>t.delay),[0,5000,15000,null]);
  assert.ok(trials.every(t=>t.completed&&t.metrics.pass&&t.metrics.fallbackRate<=.05));
  assert.ok(trials.filter(t=>!t.departure).every(t=>t.waits===60&&t.locked===2));
  assert.ok(normal.pass&&normal.first95<=100&&normal.policy95<=100&&normal.fallbackRate<=.05);
  assert.equal(stats.supportedRate,1);
  assert.equal(stats.departureRate,1);
  assert.equal(faults.length,9);
  assert.ok(faults.every(f=>!f.pass&&f.missed===1&&f.noPolicy===1));
  assert.ok(faults.some(f=>f.frameGap===50&&f.policyAge===500));
  assert.ok(faults.some(f=>f.frameGap===200&&f.policyAge===0));
  assert.ok(wall.pendingDuringMove&&wall.pendingDuringStop&&!wall.lateAccepted);
  return {boundaryCount:cases.length,labels:cases.map(c=>[c.name,c.actual]),
          steps:roads.map(r=>r.steps.length),...result};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v5.test_walk import bridge;print(json.dumps(bridge()))'],{
      cwd:resolve(app,'amongus-mod/AI'),windowsHide:true,encoding:'utf8',timeout:30000,
      env:{...process.env,OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',
        NUMEXPR_NUM_THREADS:'1',CUDA_VISIBLE_DEVICES:'',HIP_VISIBLE_DEVICES:'',ROCR_VISIBLE_DEVICES:''}});
  if (res.error) throw res.error;
  if (res.status!==0) throw Error(res.stderr.slice(-700));
  const data=JSON.parse(res.stdout);
  assert.equal(data.cases.length,21);
  return data;
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)&&
    process.argv.length===3&&process.argv[2]==='--check') console.log(JSON.stringify(await verify(fixtures())));
