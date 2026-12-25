

import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../../scripts/qq-rsi-keep.mjs', import.meta.url))


export function createResultKeeper({ enabled, log, now = Date.now, everyMs = 3_600_000, run = (done) => execFile(process.execPath, [SCRIPT], { windowsHide: true, timeout: 300_000 }, done) }) {
  let last = -Infinity, running = false
  const done = (err, _out, stderr) => {
    running = false
    if (err) log('群聊接話的結果沒存成：', String(stderr || err.message || err).trim().slice(-200))
  }
  return {
    tick() {
      if (running || now() - last < everyMs || !enabled()) return
      running = true
      last = now()
      try { run(done) } catch (err) { done(err) }
    },
  }
}
