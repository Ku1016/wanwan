
import test from 'node:test';
import assert from 'node:assert/strict';
import { peakDb, rtpSeen, rtpStats } from '../src/providers/discord-voice.js';

const pcmOf = (samples) => { const b = Buffer.alloc(samples.length * 2); samples.forEach((s, i) => b.writeInt16LE(s, i * 2)); return b; };

test('FR-28：一句的最大音量（dBFS）：全靜音 -99', () => {
  assert.equal(peakDb(pcmOf([0, 1000, -1000])), -30);
  assert.equal(peakDb(pcmOf([16000, -8000])), -6);
  assert.equal(peakDb(pcmOf([0, 0])), -99);
});

test('FR-28：一句的封包統計：照 RTP 序號算收到幾成，序號倒退的另外算亂序，序號繞回 0 也對；沒收到算 100%', () => {
  const s = { got: 0, back: 0 };
  for (const seq of [10, 11, 13, 12, 14]) rtpSeen(s, seq); 
  assert.deepEqual(rtpStats(s), { pct: 100, back: 1 }, '都收到了，只是 12 晚到');
  const wrap = { got: 0, back: 0 };
  for (const seq of [65534, 65535, 0, 2]) rtpSeen(wrap, seq); 
  assert.deepEqual(rtpStats(wrap), { pct: 80, back: 0 });
  assert.deepEqual(rtpStats({ got: 0, back: 0 }), { pct: 100, back: 0 });
});
