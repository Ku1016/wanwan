
import test from 'node:test';
import assert from 'node:assert/strict';
import {verify} from '../scripts/check-au-walk-v7.js';

test('FR-32：第十期必須有完整反例，不能拿空資料當作短停通過',async()=>{
  await assert.rejects(verify({cases:[],pauses:[],roads:[]}),/片段/);
  const cases=Array(21).fill({});
  const pauses=Array(16).fill({name:'同名'});
  await assert.rejects(verify({cases,pauses,roads:[]}),/重複/);
});

test('FR-32：兩端對同一次停步歸因相反時必須拒絕',async()=>{
  const cases=Array.from({length:21},(_,i)=>({name:String(i)}));
  const pauses=Array.from({length:16},(_,i)=>({name:'反例'+i,frames:[],want:['style'],actual:[]}));
  await assert.rejects(verify({cases,pauses,roads:[]}),/反例0/);
});
