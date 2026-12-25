
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify, checkReturn, localRoads} from '../scripts/check-au-walk-v15.js';

test('FR-32：缺少旁路實採，不能用先前三格的通過證明代替',async()=>{
  for (const bypasses of [undefined,[],[{},{}]]) {
    await assert.rejects(verify({bypasses}),/旁路/);
  }
});

test('FR-32：舊時間限制不足時仍受每幀、餘額和實際聯合分布約束',()=>{
  const spent=.07284;
  const row={parent:1,action:5,kind:'backtrack',pooled:true,original:false,deferred:false,window:.32,
    timed:.049,floor:.06924,cap:.32,left:.34433-spent,actual:spent,spent};
  checkReturn(row,.34433,1);
  for (const [key,value] of Object.entries({parent:5,action:1,kind:'short',pooled:false,original:true,
    deferred:true,window:.049,timed:.098,floor:.02,cap:.35,left:.32,spent:.049,actual:0})) {
    assert.throws(()=>checkReturn({...row,[key]:value},.34433,1),/旁路/);
  }
  assert.throws(()=>checkReturn(row,.049,1),/旁路/);
  assert.throws(()=>checkReturn(row,.34433,2),/旁路/);
});


function doors() {
  const step={control:'policy',action:1,mask:3};
  const wait={control:'wait',action:0,mask:1};
  const door={control:'door',action:0,mask:1,exit:[20,0]};
  const steps=[...Array(4).fill(step),...Array(60).fill(wait),door,
    ...Array(39).fill({control:'policy',action:2,mask:5}),...Array(4).fill(step)];
  return [{start:[0,0],goal:[63,39],steps},{start:[63,39],goal:[64,39],steps:[step]}];
}

test('FR-32：跨區門先驗實際落點，僅平移門後座標，拒絕偏軸、偷步及等待錯動',()=>{
  const raw=doors();
  const [first,next]=localRoads(raw);
  assert.deepEqual(first.steps[64].exit,[5,0]);
  assert.deepEqual(first.goal,[48,39]);
  assert.deepEqual(next.start,first.goal);
  assert.deepEqual(next.goal,[49,39]);
  assert.deepEqual(raw,doors());
  for (const [i,change] of [[64,{exit:[20,1]}],[64,{exit:[5,0]}],[4,{action:1}],[65,{action:1}]]) {
    const routes=doors();
    Object.assign(routes[0].steps[i],change);
    assert.throws(()=>localRoads(routes));
  }
});
