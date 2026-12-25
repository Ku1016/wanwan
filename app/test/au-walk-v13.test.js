
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v13.js';

const reserve=[1,1,5].map((action,i)=>{
  const cap=.049*(i+1);
  const spent=i===2 ? .11 : 0;
  return {action,original:i<2,cap,spent,left:cap-spent};
});

test('FR-32：十六期拒收錯誤餘額、重領、未還原、錯誤方向和零成本改選',async()=>{
  await assert.rejects(verify({}),/方向額度/);
  for (const [i,key,value] of [[0,'spent',.01],[1,'original',false],[0,'left',0],
    [1,'cap',.147],[2,'action',1],[2,'spent',0],[2,'left',NaN],[2,'spent',.15]]) {
    const copy=structuredClone(reserve);
    copy[i][key]=value;
    await assert.rejects(verify({reserve:copy}),/方向額度/);
  }
});

test('FR-32：十六期核過方向額度仍須逐項檢查三格計分',async()=>{
  await assert.rejects(verify({reserve}),/三格四步/);
});
