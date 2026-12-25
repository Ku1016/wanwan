
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localRoads,checkSight,scan} from '../scripts/check-au-walk-v17.js';


function doors(vertical) {
  const h=vertical ? 46 : 32, w=vertical ? 67 : 62, y=vertical ? 4 : 0;
  const step={control:'policy',action:1,mask:3};
  const start=vertical ? {control:'policy',action:3,mask:9} : step;
  const wait={control:'wait',action:0,mask:1};
  const door={control:'door',action:0,mask:1,exit:[w-43,y]};
  const steps=[...Array(4).fill(start),...Array(60).fill(wait),door,
    ...Array(h-y).fill({control:'policy',action:2,mask:5}),...Array(43-h+y).fill(step)];
  return [{start:[0,0],goal:[w,h],steps},{start:[w,h],goal:[w+1,h],steps:[step]}];
}

test('FR-32：依實際跨門軸壓縮前後區域，拒絕懸空、偏軸、短路及提早開門',()=>{
  for (const vertical of [false,true]) {
    const raw=doors(vertical);
    const [first,next]=localRoads(raw);
    assert.deepEqual(first.steps[64].exit,vertical ? [1,4] : [5,0]);
    assert.deepEqual(first.goal,vertical ? [44,46] : [48,32]);
    assert.deepEqual(next.start,first.goal);
    assert.deepEqual(next.goal,vertical ? [45,46] : [49,32]);
    assert.deepEqual(raw,doors(vertical));
    for (const [i,change] of [[64,{exit:[25,1]}],[64,{exit:[5,0]}],[4,{action:1}],[65,{action:1}],
                             [64,{control:'wait'}],[63,{control:'door'}],[2,{action:7,mask:129}]]) {
      const routes=doors(vertical);
      Object.assign(routes[0].steps[i],change);
      assert.throws(()=>localRoads(routes));
    }
  }
});


function sample() {
  const cells=[[0,0],[1,0],[2,0],[3,0],[4,0],[2,1],[2,2],[3,2],[4,2],[5,2]];
  const a=Math.exp(.8),b=Math.exp(.3),moves=a+b+1,total=moves+Math.exp(-1.5);
  const floor=(a*Math.log(2*a/(a+b))+b*Math.log(2*b/(a+b)))/total;
  const spent=(.52*a+moves*Math.log((Math.exp(.28)+b+1)/moves))/total;
  return {cells,start:[0,0],path:[1,1],pos:[2,0],mask:43,block:null,ports:[],goal:[5,2],
    view:[[1,3,'wall'],[3,2,'turn']],previous:'pause',rule:'sight',
    front:.8,side:.3,stop:-1.5,parent:1,action:3,end:[2,1],
    window:.147,cap:.147,timed:.147,spent,actual:spent,left:.147-spent,floor,deferred:false,pooled:false};
}

test('FR-32：視線到牆、動態遮擋或轉角即停，目標與門梯棄用',()=>{
  const row=sample();
  assert.deepEqual(scan(row),row.view);
  assert.deepEqual(scan({...row,block:[4,0]}),[[1,2,'block'],[3,2,'turn']]);
  assert.deepEqual(scan({...row,cells:[...row.cells,[8,0],[5,1]]}),row.view);
  for (const extra of [{ports:[[2,2]]},{goal:[4,0]},{block:[3,1],cells:[...row.cells,[3,1]]}]) {
    assert.equal(scan({...row,...extra}),null);
  }
});

test('FR-32：獨立比對方向、實耗、上限、時點及實採，拒絕篡改單一欄位',()=>{
  checkSight(sample());
  for (const [k,v] of Object.entries({view:null,parent:3,action:5,rule:'pause',previous:'fork',
      deferred:true,pooled:true,actual:0,spent:0,window:.32,cap:.25,timed:.32,left:.4,floor:0,
      end:[3,0],mask:35,pos:[0,0],path:[5,5]})) {
    assert.throws(()=>checkSight({...sample(),[k]:v}),k);
  }
});
