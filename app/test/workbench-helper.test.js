
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { helperCalls, roundOf, turnsOf, withHelperSteps } from '../workbench/modules/mind.js';

test('FR-28 工作台：她叫的 helper 下面接上小弟在 DSH 裡做的每一步（從她叫的那刻到下一次叫 helper），桌面工具名稱的 mcp__desktop__ 拿掉；讀不到小弟的對話就照舊', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-sessions-'));
  const t0 = Date.parse('2026-11-25T00:20:00+08:00');
  
  const ev = [
    { type: 'session', agentPreset: 'xiaxi-helper-group' },
    { type: 'tool/call', time: t0 + 9_000, data: { callId: 'a', name: 'mcp__desktop__desktop_type', arguments: '{"text":"powershell"}' } },
    { type: 'tool/result', time: t0 + 9_500, data: { message: { toolCallId: 'a', content: [{ type: 'text', text: '打好了' }] } } },
    { type: 'tool/call', time: t0 + 11_000, data: { callId: 'b', name: 'mcp__desktop__desktop_press', arguments: '{"keys":"return"}' } },
    { type: 'tool/call', time: t0 + 200_000, data: { callId: 'c', name: 'memory', arguments: '{"action":"search"}' } },
  ].map((e) => JSON.stringify(e));
  const s = path.join(dir, 'session-1');
  fs.mkdirSync(s);
  fs.writeFileSync(path.join(s, 'session.v4.jsonl.zstd'), Buffer.concat([zlib.zstdCompressSync(Buffer.from(`${ev.slice(0, 3).join('\n')}\n`)), zlib.zstdCompressSync(Buffer.from(`${ev.slice(3).join('\n')}\n`))]));
  const calls = helperCalls(dir);
  assert.deepEqual(calls.map((c) => [c.name, c.result]), [['mcp__desktop__desktop_type', '打好了'], ['mcp__desktop__desktop_press', ''], ['memory', '']]);
  
  const turns = withHelperSteps(turnsOf([
    { type: 'user/message', time: t0, data: { content: [{ type: 'text', text: '群組那批' }], source: { kind: 'group' } } },
    { type: 'tool/call', time: t0 + 1_000, data: { callId: 'x', name: 'helper', arguments: '{"task":"比對兩個 mp3"}' } },
    { type: 'tool/result', time: t0 + 40_000, data: { message: { toolCallId: 'x', content: [{ type: 'text', text: '小弟還在做，做完會叫你看。' }] } } },
    { type: 'tool/call', time: t0 + 180_000, data: { callId: 'y', name: 'helper', arguments: '{"task":"回答一個問題"}' } },
    { type: 'tool/result', time: t0 + 210_000, data: { message: { toolCallId: 'y', content: [{ type: 'text', text: '答了' }] } } },
    { type: 'turn/end', time: t0 + 211_000, data: {} },
  ]), calls);
  const steps = roundOf(turns[0], 1).steps.filter((x) => x.tone === 'tool').map((x) => x.label);
  assert.deepEqual(steps, ['helper', '小弟・desktop_type', '小弟・desktop_press', 'helper', '小弟・memory'], '每一步接在叫它的那次 helper 下面');
  assert.match(roundOf(turns[0], 1).steps[1].text, /\{"text":"powershell"\}\n→ 打好了/);
  assert.deepEqual(helperCalls(path.join(dir, '沒有')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
