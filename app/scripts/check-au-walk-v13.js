
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v12.js';


export async function verify(data) {
  const {reserve}=data;
  const reason='方向額度或改選時點不符';
  assert.equal(reserve?.length,3,reason);
  let balance=0;
  for (const [i,row] of reserve.entries()) {
    const expected=balance+.049;
    assert.equal(row?.action,i<2 ? 1 : 5,reason);
    assert.equal(row.original,i<2,reason);
    assert.ok([row.cap,row.spent,row.left].every(Number.isFinite),reason);
    assert.ok(Math.abs(row.cap-expected)<1e-8,reason);
    assert.ok(i<2 ? row.spent===0 : row.spent>.098 && row.spent<=row.cap,reason);
    balance=expected-row.spent;
    assert.ok(Math.abs(balance-row.left)<1e-8,reason);
  }
  return {...await controls(data),reserve};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v13.test_walk import bridge;print(json.dumps(bridge()))'],{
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
