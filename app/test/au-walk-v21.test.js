
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkWindow, checkSteady, checkFollow} from '../scripts/check-au-walk-v21.js';

test('FR-32：13 和 14 幀只差一幀，不能混用時間與原觀察',()=>{
  const tight={remaining:28,dx:-8,dy:7,margin:13,kind:'withdraw',action:1,original:1};
  checkWindow(tight);
  checkWindow({...tight,remaining:29,margin:14,kind:'rest',action:0});
  for (const diff of [{remaining:29},{margin:14},{kind:'rest'},{action:2},{remaining:null},{remaining:28.5}])
    assert.throws(()=>checkWindow({...tight,...diff}));
});


function cost(a,b) {
  const sum=z=>z.reduce((s,v)=>s+Math.exp(v),0);
  return Math.log(sum(b)/sum(a))+a.reduce((s,v,i)=>s+Math.exp(v)*(v-b[i]),0)/sum(a);
}
const base=[-2,0,-1,-2];
const shift=Math.log((1+Math.exp(-1)+Math.exp(-2))/(Math.exp(.1)+Math.exp(-1)+Math.exp(-2)));
const prior=[-2,.1+shift,-1+shift,-2+shift];
const scores=[-2.1,...prior.slice(1)];
const spent=cost(base,scores);
const row={base,prior,scores,spent,oldSpent:cost(base,prior),balance:1,left:1.049-spent,action:1};
test('FR-32：同額度只扣最終聯合分布，移動不可被換掉',()=>{
  checkSteady(row);
  for(const diff of [{oldSpent:.1},{spent:0},{left:.5},{action:2},{scores:[-2.1,1,-1,-2]},{balance:NaN}])
    assert.throws(()=>checkSteady({...row,...diff}));
});
test('FR-32：弱停步仍可抽樣，不能超過降幅上限',()=>{
  const low=[-2.35,...prior.slice(1)];
  const fee=cost(base,low);
  assert.ok(fee-row.oldSpent<.01);
  assert.throws(()=>checkSteady({...row,scores:low,spent:fee,left:1.049-fee}));
});


test('FR-32：只調整移動比例，不能篡改次選、方向遮罩、餘額或停步',()=>{
  const q=[...prior,-1e9],z=[...base,-1e9];
  const probe={base:z,prior:z,scores:q,action:1,spent:row.oldSpent,oldSpent:0,balance:1,left:1.049-row.oldSpent};
  checkFollow(probe);
  for(const diff of [{prior:q},{action:2},{action:true},{left:.2},{spent:0},{oldSpent:true},
      {scores:[...prior,-7]},{scores:[-2.01,...q.slice(1)]},{scores:[...q.slice(0,3),-2,-1e9]},
      {base:[]},{balance:Infinity},{balance:.30},{balance:.44,left:.489-row.oldSpent}])
    assert.throws(()=>checkFollow({...probe,...diff}));
});
