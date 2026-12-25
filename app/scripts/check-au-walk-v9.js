
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v8.js';


export async function verify(data) {
  const sources=new Map();
  for (const {family,source} of data.probes) {
    assert.ok(typeof source==='string'&&/^[0-9a-f]{64}$/.test(source),'缺少來源');
    assert.ok(!sources.has(family)||sources.get(family)===source,'同族來源不一致');
    sources.set(family,source);
  }
  assert.equal(new Set(sources.values()).size,6,'來源重複或不足');
  return controls(data);
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v9.test_walk import bridge;print(json.dumps(bridge()))'],{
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
