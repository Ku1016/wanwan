
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v9.js';


function fixtures() {
  return ['door','escape','detour','moving','dead','bend'].flatMap((family,i)=>
    [0,1,2,3].map(steps=>({family,steps,source:String(i).repeat(64)})));
}

test('FR-32：十二期人工插停拒絕換圖與跨族重用',async()=>{
  const probes=fixtures();
  probes[1].source=probes[6].source;
  await assert.rejects(verify({probes}),/來源/);
  for (const p of probes.slice(0,4)) p.source=probes[6].source;
  await assert.rejects(verify({probes}),/來源/);
});

test('FR-32：十二期人工插停須提供完整的資料來源',async()=>{
  const probes=fixtures();
  delete probes[8].source;
  await assert.rejects(verify({probes}),/來源/);
});
