
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v14.js';

test('FR-32：拒絕缺漏校正、捏造餘額或未經循環便改選',async()=>{
  const row={step:0,action:1,parent:1,original:true,actual:0,spent:0,left:.049,cap:0,kind:'regular'};
  const old={reason:'timeout',steps:Array.from({length:112},(_,step)=>({...row,step,left:(step+1)*.049}))};
  const now={reason:'arrived',steps:[row]};
  for (const corridors of [undefined,[],[now,old],[old,now]]) {
    await assert.rejects(verify({corridors}),/直廊/);
  }
});


function sample(later) {
  let left=0,ticks=0;
  const steps=Array.from({length:later ? 7 : 112},(_,step)=>{
    left+=.049;
    ticks++;
    const parent=step%4===3 || later && step===6 ? 5 : 1;
    const bounce=step>=4 && step%4===0, pooled=later && step===5;
    const kind=pooled ? 'short' : bounce ? 'bounce' : step>=7 && step%4===3 ? 'trio'
      : step>=9 && step%4===1 ? 'multi' : 'regular';
    const action=bounce || pooled ? 5 : parent;
    const row={step,parent,kind,action,spent:0,actual:0,original:true,cap:0};
    if (kind!=='regular') {
      const cap=Math.min(.32,left), timed=Math.min(cap,.049*ticks);
      const spent=action===parent ? 0 : .10907004;
      Object.assign(row,{cap,timed,pooled,window:pooled ? cap : timed,spent,actual:spent,
        floor:parent===1 ? .104663336 : .497022645,deferred:!spent,original:!spent});
      if (spent) ticks=0;
      left-=spent;
    }
    return {...row,left};
  });
  return {reason:later ? 'arrived' : 'timeout',steps};
}

test('FR-32：同一條直廊分開核對舊版延後、新版改選和一般方向對照',async()=>{
  const corridors=[sample(false),sample(true)];
  await assert.rejects(verify({corridors}),/方向額度/);
  for (const [i,j,key,value] of [[0,9,'deferred',false],[0,9,'window',.2],[1,5,'pooled',false],
    [1,5,'spent',.03],[1,5,'cap',.32],[1,5,'floor',0],[1,5,'timed',.098],[1,6,'left',.32]]) {
    const copy=structuredClone(corridors);
    copy[i].steps[j][key]=value;
    await assert.rejects(verify({corridors:copy}),/直廊/);
  }
});
