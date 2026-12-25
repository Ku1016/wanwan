
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v12.js';

const periods=[0,1,23].map(n=>({multi:n,trio:n,other_multi:0,trio_games:Number(n>0)}));
test('FR-32：十五期拒絕提前計分、漏算三格或重複計入其他多格',async()=>{
  await assert.rejects(verify({}),/三格四步/);
  for (const field of ['multi','trio','other_multi','trio_games']) {
    for (let i=0;i<3;i++) {
      const wrong=structuredClone(periods);
      wrong[i][field]++;
      await assert.rejects(verify({periods:wrong}),/三格四步/);
    }
  }
});

test('FR-32：十五期核過多格後仍須保留停步和等待檢查',async()=>{
  await assert.rejects(verify({periods}),/移動/);
});
