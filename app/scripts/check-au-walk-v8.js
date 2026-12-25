
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v6.js';


export async function verify(data) {
  const families=['door','escape','detour','moving','dead','bend'];
  const entries=new Set(data.probes?.map(p=>p.family+'/'+p.steps));
  assert.ok(data.probes?.length===24&&families.every(f=>[0,1,2,3].every(n=>entries.has(f+'/'+n))),
    '受控配對缺漏或重複');
  for (const p of data.probes) {
    assert.equal(p.navigation,Number(p.steps===3),'代步歸因不符');
    assert.deepEqual(p.kinds,[[],['style'],['style'],['stuck']][p.steps],'受控停頓分類錯誤');
  }
  assert.equal(data.cases.length,31);
  assert.equal(data.pauses.length,31);
  const byName=new Map(data.pauses.map(p=>[p.name,p]));
  assert.equal(byName.size,31);
  for (const p of data.probes) {
    const event=byName.get(p.name);
    assert.equal(p.name,p.family+' 插停 '+p.steps+' 步');
    assert.deepEqual(event.actual.map(r=>r.kind),p.kinds);
    assert.equal(event.actual.reduce((n,r)=>n+r.frames,0),p.steps);
  }
  return {...await controls(data),probes:data.probes};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v8.test_walk import bridge;print(json.dumps(bridge()))'],{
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
