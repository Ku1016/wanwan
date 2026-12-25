
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verify as controls} from './check-au-walk-v5.js';


const valid=f=>f.control==='policy'&&f.complete===true&&!f.changed&&(f.age??0)<=150;

const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];


function around(frames,i,step,pos) {
  const rows=[];
  while (i>=0&&i<frames.length&&rows.length<12) {
    const f=frames[i];
    if (!valid(f)||!same(step>0?f.p:f.q,pos)) break;
    if (f.progress) return {rows,progress:true};
    rows.push(f);
    pos=step>0?f.q:f.p;
    i+=step;
  }
  return {rows,progress:false};
}


function repeated(rows) {
  for (let n=2;n<=6;n++) for (let i=0;i+2*n<=rows.length;i++) {
    const a=rows.slice(i,i+n), b=rows.slice(i+n,i+2*n);
    if (b.some(f=>f.alt)&&a.every((f,j)=>!same(f.p,f.q)&&same(f.p,b[j].p)&&
        same(f.q,b[j].q)&&f.mask===b[j].mask)) return true;
  }
  return false;
}


export function detect(frames) {
  const out=[];
  for (let i=0;i<frames.length;) {
    const start=i, f=frames[i++];
    if (!valid(f)||!same(f.p,f.q)) continue;
    while (i<frames.length&&valid(frames[i])&&frames[i].mask===f.mask&&
      same(f.p,frames[i].p)&&same(f.p,frames[i].q)) i++;
    const next=frames[i], size=i-start;
    const nav=next?.control==='navigation'&&same(next.p,f.p)&&next.complete===true&&
      !next.changed&&(next.age??0)<=150;
    const left=around(frames,start-1,-1,f.p), right=around(frames,i,1,f.p);
    const stuck=nav||(size>=3&&frames.slice(start,i).some(s=>s.alt))||repeated(left.rows)||repeated(right.rows);
    const kind=stuck?'stuck':size<=2&&right.progress?'style':'unknown';
    out.push({start,frames:size,kind});
  }
  return out;
}


export async function verify(data) {
  assert.ok(data.pauses?.length,'缺少停頓案例');
  for (const {name,frames,want,actual} of data.pauses) {
    const result=detect(frames);
    assert.deepEqual(result,actual,name);
    assert.deepEqual(result.map(r=>r.kind),want,name);
  }
  const result=await controls(data);
  return {...result,pauses:data.pauses.map(v=>[v.name,v.actual])};
}


function fixtures() {
  const app=fileURLToPath(new URL('../',import.meta.url));
  const res=spawnSync(resolve(app,'../amongus/venv/Scripts/python.exe'),
    ['-B','-c','import json;from walk_v6.test_walk import bridge;print(json.dumps(bridge()))'],{
      cwd:resolve(app,'amongus-mod/AI'),windowsHide:true,encoding:'utf8',timeout:30000,
      env:{...process.env,OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',
        NUMEXPR_NUM_THREADS:'1',CUDA_VISIBLE_DEVICES:'',HIP_VISIBLE_DEVICES:'',ROCR_VISIBLE_DEVICES:''}});
  if (res.error) throw res.error;
  if (res.status!==0) throw Error(res.stderr.slice(-700));
  const data=JSON.parse(res.stdout);
  assert.equal(data.cases.length,21);
  assert.equal(data.pauses.length,12);
  return data;
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)&&
    process.argv.length===3&&process.argv[2]==='--check') console.log(JSON.stringify(await verify(fixtures())));
