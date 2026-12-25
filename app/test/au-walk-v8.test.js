
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v8.js';

test('FR-32：不得重複來源或省略無停步對照',async()=>{
  await assert.rejects(verify({probes:[]}),/配對/);
  const probes=Array.from({length:24},()=>({family:'door',steps:0,kinds:[],navigation:0}));
  await assert.rejects(verify({probes}),/配對/);
});

test('FR-32：不可把人工連停誤列自然或漏報後續代步',async()=>{
  const probes=['door','escape','detour','moving','dead','bend'].flatMap(family=>
    [0,1,2,3].map(steps=>({family,steps,kinds:[[],['style'],['style'],['stuck']][steps],
      navigation:Number(steps===3)})));
  probes[3].navigation=0;
  await assert.rejects(verify({probes}),/代步/);
  probes[3].navigation=1;
  probes[1].kinds=['unknown'];
  await assert.rejects(verify({probes}),/受控/);
});
