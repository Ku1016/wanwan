
import test from 'node:test';
import assert from 'node:assert/strict';
import {verify} from '../scripts/check-au-walk-v5.js';

const east={action:1,control:'policy',mask:3};
const west={action:5,control:'policy',mask:33};
const wait={action:0,control:'wait',mask:1};
const door={action:0,control:'door',mask:1,exit:[2,0]};
const roads=[
  {destination:9,start:[0,0],goal:[3,0],steps:[east,...Array(60).fill(wait),door,east]},
  {destination:10,start:[3,0],goal:[5,0],steps:[east,west,east,east]},
];
const cases=[{name:'問號',frames:[],want:'未知',actual:'未知'},
  {name:'等門',frames:[{complete:true,control:'door'}],want:'合法等待',actual:'合法等待'}];

test('FR-32：新路線回歸須分開測持續新幀下的策略延遲、低幀和真正未決的慢層',async()=>{
  const result=await verify({roads,cases});
  assert.equal(result.trials.length,8);
  assert.equal(result.stats.completed,4);
  assert.equal(result.stats.departureRate,1);
  assert.equal(result.normal.first95,50);
  assert.equal(result.normal.policy95,50);
  assert.equal(result.faults.length,9);
  assert.ok(result.wall.pendingDuringMove&&result.wall.pendingDuringStop&&!result.wall.lateAccepted);
  assert.ok(result.faults.every(f=>!f.pass&&f.noPolicy===1));
});

test('FR-32：無結果、不一致的判別和偽造的等待路線不能當成回歸通過',async()=>{
  await assert.rejects(verify({roads,cases:[]}));
  await assert.rejects(verify({roads,cases:[{...cases[0],actual:'合理風格'}]}));
  await assert.rejects(verify({roads:[roads[1],roads[0]],cases}));
  await assert.rejects(verify({roads:[roads[0],{...roads[1],start:[4,0]}],cases}));
});
