
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v13.js';


export async function verify(data) {
  const {corridors}=data;
  const reason='六格直廊的動作、時機或實扣不符';
  assert.equal(corridors?.length,2,reason);
  for (const [index,game] of corridors.entries()) {
    const later=index===1;
    assert.equal(game.reason,later ? 'arrived' : 'timeout',reason);
    assert.equal(game.steps.length,later ? 7 : 112,reason);
    let balance=0, ticks=0, denied=0, pos=-1;
    for (const [step,r] of game.steps.entries()) {
      assert.equal(r.step,step,reason);
      assert.equal(r.parent,pos===2 || pos===-1 && step>0 ? 5 : 1,reason);
      assert.equal(r.action,later && step>=5 ? 5 : [1,1,1,5,5][step<5 ? step : (step-1)%4+1],reason);
      pos+=r.action===1 ? 1 : -1;
      balance+=.049;
      ticks++;
      assert.ok([r.cap,r.spent,r.left,r.actual].every(Number.isFinite),reason);
      assert.ok(Math.abs(r.actual-r.spent)<1e-8 && r.spent>=0 && r.spent<=r.cap,reason);
      assert.equal(Boolean(r.cap),r.action!==r.parent || (!later && (step>=7 && step%4===3 || step>=9 && step%4===1)),reason);
      if (r.cap) {
        const cap=Math.min(.32,balance), timed=Math.min(cap,ticks*.049);
        const pooled=later && step===5;
        assert.ok(Math.abs(r.cap-cap)<1e-8,reason);
        if (later) {
          assert.equal(r.pooled,pooled,reason);
          assert.ok(Math.abs(r.timed-timed)<1e-8,reason);
        }
        assert.ok(Math.abs(r.window-(pooled ? cap : timed))<1e-8,reason);
        assert.ok(r.spent<=r.window && Number.isFinite(r.floor),reason);
        assert.equal(r.deferred,r.floor>r.window,reason);
        assert.ok(Math.abs(r.floor-(r.parent===5 ? .497022645 : .104663336))<1e-6,reason);
        assert.ok(Math.abs(r.spent-(r.deferred ? 0 : .10907004))<1e-6,reason);
        if (r.deferred) assert.ok(r.original && !r.spent && r.action===r.parent,reason);
        else ticks=0;
        if (r.kind==='multi' && !later) {
          assert.ok(r.deferred && r.floor<=r.cap,reason);
          denied++;
        }
        if (pooled) {
          assert.equal(r.kind,'short',reason);
          assert.ok(timed<r.floor && r.floor<=cap && !r.original && r.spent>timed,reason);
        }
      } else assert.ok(r.original && r.action===r.parent,reason);
      balance-=r.spent;
      assert.ok(Math.abs(balance-r.left)<1e-8 && r.left>=0,reason);
    }
    assert.equal(denied,later ? 0 : 26,reason);
    if (later) assert.equal(pos,-2,reason);
  }
  return {...await controls(data),corridor:{denied:26,decision:6,arrived:7}};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v14.test_walk import bridge;print(json.dumps(bridge()))'],{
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
