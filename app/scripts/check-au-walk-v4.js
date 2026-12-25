
import {createHash, randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {homedir, tmpdir} from 'node:os';
import {mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';
import {judge, runChecks, makeBlind, reveal} from '../src/au/walk-v4.js';

const app=fileURLToPath(new URL('../',import.meta.url));
const sources=['src/au/walk-v4.js','src/au/walk-v2.js','src/au/score-v2.js','src/au/score-v2-eval.js',
  'scripts/check-au-walk-v4.js','amongus-mod/AI/walk_v4/motion.py','amongus-mod/AI/walk_v4/test_walk.py'];


function sha(file) { return createHash('sha256').update(readFileSync(file)).digest('hex'); }


function freeze() {
  return {version:'walk-v4',groups:12,clips:24,code:Object.fromEntries(sources.map(k=>[k,sha(join(app,k))]))};
}


function fixtures() {
  const child=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v4.test_walk import bridge;print(json.dumps(bridge()))'],{
      cwd:join(app,'amongus-mod/AI'),windowsHide:true,encoding:'utf8',timeout:30000,
      env:{...process.env,OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',
        NUMEXPR_NUM_THREADS:'1',CUDA_VISIBLE_DEVICES:'',HIP_VISIBLE_DEVICES:'',ROCR_VISIBLE_DEVICES:''}});
  if (child.error) throw child.error;
  if (child.status!==0) throw Error(child.stderr.slice(-700));
  return JSON.parse(child.stdout);
}


async function check() {
  const {cases,roads}=fixtures();
  for (const {frames,want,actual,name} of cases) {
    assert.equal(actual,want,name);
    assert.equal(judge(frames),actual,name);
    assert.equal(judge(frames.map(f=>({...f,appearance:'其他'}))),actual,name);
  }
  assert.equal(roads[0].steps.filter(r=>r.control==='wait').length,60);
  assert.deepEqual(roads[0].goal,roads[1].start);
  const checks=await runChecks(roads);
  assert.ok(checks.trials.filter(t=>!t.departure).every(t=>t.waits===60&&t.locked===2));
  return {boundaryCount:cases.length,steps:roads.map(r=>r.steps.length),...checks};
}


function once() {
  const temp=resolve(tmpdir());
  if (process.platform!=='win32'||temp!==resolve(homedir(),'AppData/Local/Temp')||
      realpathSync.native(temp)!==temp||temp.startsWith(resolve(app))) throw Error('暫存目錄不符');
  const root=join(temp,'au-style-877-39ac7e28b3fc');
  mkdirSync(root);
  if (realpathSync.native(root)!==root) throw Error('隔離目錄重導');

  
  function save(name,value) {
    const file=join(root,name+'.json');
    writeFileSync(file,JSON.stringify(value),{flag:'wx'});
    return sha(file);
  }

  
  function read(name,hash) {
    const file=join(root,name+'.json');
    assert.equal(sha(file),hash);
    return JSON.parse(readFileSync(file,'utf8'));
  }

  const hashes={freeze:save('freeze',freeze())};
  const seed=randomBytes(4).readUInt32BE();
  hashes.seed=save('seed',seed);

  
  function prepare() {
    const {blind,key,groups}=makeBlind(seed);
    hashes.blind=save('blind',blind);
    hashes.key=save('key',{key,groups});
  }
  prepare();
  const votes=read('blind',hashes.blind).map(({code,frames})=>{
    const label=judge(frames);
    assert.equal(judge(frames.map(f=>({...f,appearance:'已替換'}))),label);
    return {code,label};
  });
  hashes.predictions=save('predictions',votes);
  const lock=save('lock',hashes);
  const frozen=read('lock',lock);
  assert.deepEqual(freeze(),read('freeze',frozen.freeze));
  const original=makeBlind(read('seed',frozen.seed));
  const {key,groups}=read('key',frozen.key);
  assert.deepEqual(read('blind',frozen.blind),original.blind);
  assert.deepEqual({key,groups},{key:original.key,groups:original.groups});
  const metrics=reveal(groups,key,read('predictions',frozen.predictions));
  const report=save('report',{lock,metrics,adoption:false});
  return {root,lock,report,pass:metrics.pass,rates:metrics.rates};
}

if (process.argv.length===3&&process.argv[2]==='--check') console.log(JSON.stringify(await check()));
else if (process.argv.length===3&&process.argv[2]==='--blind-once') console.log(JSON.stringify(once()));
else console.log('第七期離線檢查。--check 只做自測，--blind-once 只供核准後一次盲評。');
