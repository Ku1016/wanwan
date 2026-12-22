import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';


const MOOD = path.join(os.homedir(), 'dsh-mcp', 'dsh-mood', 'index.js');
const skip = !fs.existsSync(MOOD) && '這台沒有 ~/dsh-mcp/dsh-mood';

test('FR-28：dsh-mood 每個 defineTool 都有 output.render（這台 DSH 的 defineTool 沒有就丟錯，整個 mountCore 被清掉，她的心情永遠不動）', { skip }, () => {
  const src = fs.readFileSync(MOOD, 'utf8');
  const blocks = src.split(/defineTool\(\{/).slice(1);
  assert.ok(blocks.length >= 7, `找到 ${blocks.length} 個 defineTool`);
  for (const b of blocks) {
    const name = /name: '([^']+)'/.exec(b)?.[1] ?? '?';
    const head = b.slice(0, b.search(/\n\s+execute[:(]/)); 
    assert.match(head, /output: \{[\s\S]*render:/, `${name} 沒有 output.render`);
  }
});

test('FR-28：dsh-mood 的心情日記關掉（DIARY_OFF）', { skip }, () => {
  const src = fs.readFileSync(MOOD, 'utf8');
  assert.match(src, /const DIARY_OFF = true/);
  assert.match(src, /const diaryTick = \(now = new Date\(\)\) => \{\n\s+if \(DIARY_OFF\) return/);
});
