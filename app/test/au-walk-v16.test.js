
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify,checkFork,localRoads} from '../scripts/check-au-walk-v16.js';

test('FR-32：兩個岔口的四條軌跡都必須存在',async()=>{
  for (const forks of [undefined,[],[{},{}],[{},{},{},{}]]) {
    await assert.rejects(verify({forks}),/岔路/);
  }
});

test('FR-32：岔路改向不能漏掉來源、超支或隱藏實扣',()=>{
  const logits=[-1.5,.8,.3,0];
  const moved=[-1.5,.8,.82,0];
  const sum=z=>z.reduce((a,b)=>a+Math.exp(b),0);
  const remap=Math.log((sum(moved)-Math.exp(-1.5))/(sum(logits)-Math.exp(-1.5)));
  const spent=logits.slice(1).reduce((k,v,i)=>k+Math.exp(v)*(v-moved[i+1]+remap),0)/sum(logits);
  const p=Math.exp(.8)/sum(logits), q=Math.exp(.3)/sum(logits);
  const floor=p*Math.log(2*p/(p+q))+q*Math.log(2*q/(p+q));
  const row={parent:1,action:3,rule:'fork',source:{origin:[58,41],depth:3,front:1,side:3},
    window:.147,cap:.32,timed:.147,spent,actual:spent,left:.4-spent,floor,deferred:false,pooled:false};
  checkFork(row,.4,3);
  for (const [k,v] of Object.entries({source:null,action:5,rule:'pause',parent:3,deferred:true,pooled:true,
    actual:0,spent:0,window:.32,cap:.25,timed:.32,left:.4,floor:0})) {
    assert.throws(()=>checkFork({...row,[k]:v},.4,3),/岔路/);
  }
  assert.throws(()=>checkFork({...row,source:{...row.source,depth:2}},.4,3),/岔路/);
});


function doors() {
  const step={control:'policy',action:1,mask:3};
  const wait={control:'wait',action:0,mask:1};
  const door={control:'door',action:0,mask:1,exit:[25,0]};
  const steps=[...Array(4).fill(step),...Array(60).fill(wait),door,
    ...Array(39).fill({control:'policy',action:2,mask:5}),...Array(4).fill(step)];
  return [{start:[0,0],goal:[68,39],steps},{start:[68,39],goal:[69,39],steps:[step]}];
}

test('FR-32：跨區門先驗實際落點，僅平移門後座標，拒絕偏軸、偷步及等待錯動',()=>{
  const raw=doors();
  const [first,next]=localRoads(raw);
  assert.deepEqual(first.steps[64].exit,[5,0]);
  assert.deepEqual(first.goal,[48,39]);
  assert.deepEqual(next.start,first.goal);
  assert.deepEqual(next.goal,[49,39]);
  assert.deepEqual(raw,doors());
  for (const [i,change] of [[64,{exit:[25,1]}],[64,{exit:[5,0]}],[4,{action:1}],[65,{action:1}]]) {
    const routes=doors();
    Object.assign(routes[0].steps[i],change);
    assert.throws(()=>localRoads(routes));
  }
});
