
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v10.js';

test('FR-32：十三期不接受漏計重複週期、重入死巷或把次數當局數',async()=>{
  const expected={multi:23,reentry:23,multi_games:1,reentry_games:1};
  for (const k of Object.keys(expected)) {
    const diagnostic={...expected,[k]:0};
    await assert.rejects(verify({diagnostic}),/三格/);
  }
  await assert.rejects(verify({}),/三格/);
});

test('FR-32：十三期仍須核對每族四次插停的原始來源',async()=>{
  const diagnostic={multi:23,reentry:23,multi_games:1,reentry_games:1};
  await assert.rejects(verify({diagnostic,probes:[{family:'door'}]}),/來源/);
});
