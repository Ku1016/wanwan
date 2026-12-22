import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'


function dry(...args) {
  const script = fileURLToPath(new URL('../scripts/mai-cost-probe.mjs', import.meta.url))
  const [info, ...rows] = execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }).trim().split(/\r?\n/).map(line => JSON.parse(line))
  assert.equal(info.live, false)
  return rows
}

test('FR-38：兩種工具清單輪流先跑，每一對用同一題，從首通到寫完的計時不重複', () => {
  const rows = dry('--paired')
  assert.equal(rows.length, 32)
  for (const label of ['群聊閒聊', '私訊閒聊', '私訊連結', '私訊鬧鐘']) {
    const batch = rows.filter(r => r.label === label)
    assert.equal(batch.map(r => r.arm).join(''), 'ABBABAAB')
    for (let i = 0; i < batch.length; i += 2) {
      const pair = batch.slice(i, i + 2)
      const a = pair.find(r => r.arm === 'A'), b = pair.find(r => r.arm === 'B')
      assert.equal(a.pair, b.pair)
      assert.ok(a.offered.length > b.offered.length)
      assert.ok(b.offered.every(name => a.offered.includes(name)))
      for (const r of pair) {
        if (label === '群聊閒聊') assert.ok(!r.offered.includes('bybit'))
        if (label === '私訊連結') assert.ok(r.offered.includes('read_web_page'))
        if (label === '私訊鬧鐘') assert.ok(r.offered.includes('alarm'))
        assert.deepEqual(r.requests.map(x => x.stage), ['plan', 'write'])
        assert.ok(r.firstReplyMs > 0 && r.firstReplyMs <= r.ms)
        assert.ok(r.requests.every(x => x.headersMs === null))
        assert.ok(Math.abs(r.ms - r.otherMs - r.requests.reduce((t, x) => t + x.ms, 0)) < 0.1)
        assert.ok(r.otherMs >= 0)
      }
    }
  }
})

test('FR-38：預設量測仍只跑指定題一次，離線不連線', () => {
  const rows = dry('--case=群聊閒聊')
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].steps, [])
  assert.equal(rows[0].input, 0)
  assert.equal(rows[0].firstReplyMs, null)
})
