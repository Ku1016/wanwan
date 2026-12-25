
import assert from 'node:assert/strict';
import test from 'node:test';
import {verify} from '../scripts/check-au-walk-v11.js';

const move={policy_stops:2,event_stops:1,moves:6,through_long:1,revisits:5};
test('FR-32：十四期拒絕把等待當成停步、少計事件與因短停漏掉往返',async()=>{
  for (const key of Object.keys(move)) {
    await assert.rejects(verify({movement:{...move,[key]:0}}),/移動/);
  }
  await assert.rejects(verify({}),/移動/);
});

test('FR-32：十四期核過停步後仍須檢查多格循環與受控插停來源',async()=>{
  await assert.rejects(verify({movement:move}),/三格/);
  const diagnostic={multi:23,reentry:23,multi_games:1,reentry_games:1};
  await assert.rejects(verify({movement:move,diagnostic,probes:[{family:'door'}]}),/來源/);
});
