
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkChoice} from '../scripts/check-au-walk-v18.js';

const base=[-2,0,0,0];
const scores=[.1,0,0,0];
const spent=Math.log((Math.exp(.1)+3)/(Math.exp(-2)+3))-2.1*Math.exp(-2)/(Math.exp(-2)+3);
const row={base,scores,action:0,kind:'rest',spent,balance:1,left:1.049-spent};

test('FR-32：只有情境停步分數嚴格勝出才可新增停步',()=>{
  checkChoice(row);
  assert.throws(()=>checkChoice({...row,action:1}));
  assert.throws(()=>checkChoice({...row,scores:[0,0,0,0]}));
});

test('FR-32：實扣和上限都要核對',()=>{
  for (const change of [{spent:0},{left:.4},{spent:NaN},{balance:.05},{scores:[.1,0,0,.2]}])
    assert.throws(()=>checkChoice({...row,...change}));
});

test('FR-32：延續不能偷走停步機率或改選移動方向',()=>{
  const delta=Math.log(3/(2+Math.exp(.4)));
  const fee=-Math.log(3+Math.exp(-2))+Math.log(3+Math.exp(-2))-(.4+3*delta)/(3+Math.exp(-2));
  const move={...row,kind:'pace',action:1,scores:[-2,.4+delta,delta,delta],spent:fee,left:1.049-fee};
  checkChoice(move);
  assert.throws(()=>checkChoice({...move,action:2}));
  assert.throws(()=>checkChoice({...move,scores:[-3,.4+delta,delta,delta]}));
});
