
import test from 'node:test';
import assert from 'node:assert/strict';
import {detect,verify} from '../scripts/check-au-walk-v6.js';


function frames(...points) {
  return points.slice(1).map((q,i)=>({p:[points[i],0],q:[q,0],control:'policy',changed:false,
    complete:true,alt:q<=points[i],mask:35,progress:q>Math.max(...points.slice(0,i+1))}));
}

test('FR-32：短停須看相鄰進展或閉環，不以結局判定',()=>{
  assert.deepEqual(detect(frames(0,0,0,1)),[{start:0,frames:2,kind:'style'}]);
  assert.equal(detect(frames(1,1,0,1,0,1))[0].kind,'stuck');
  assert.equal(detect(frames(0,0,0,0))[0].kind,'stuck');
  assert.equal(detect(frames(0,0))[0].kind,'unknown');
  const path=frames(0,0,1,2);
  path[2].control='navigation';
  assert.equal(detect(path)[0].kind,'style');
  path[1].control='navigation';
  assert.equal(detect(path)[0].kind,'stuck');
  path[1].age=151;
  assert.equal(detect(path)[0].kind,'unknown');
  path[0].control='wait';
  assert.deepEqual(detect(path),[]);
});

test('FR-32：缺少跨語言樣本或拿錯標記必須明確拒絕',async()=>{
  await assert.rejects(verify({pauses:[]}),/停頓/);
  const item={name:'短停',frames:frames(0,0,1),actual:[],want:['style']};
  await assert.rejects(verify({pauses:[item]}),/短停/);
});
