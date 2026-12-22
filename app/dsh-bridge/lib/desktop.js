



import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { APP_DIR, HER_WORK_DIR } from './paths.js'
import { viewOf } from './vision.js'

export const DESKTOP = { python: 'D:\\Anaconda\\python.exe', server: path.join(APP_DIR, 'dsh-bridge', 'desktop-mac', 'server.py'), callMs: 60_000, shots: path.join(HER_WORK_DIR, 'desktop-shots') }


export function createDesktop({ python = DESKTOP.python, server = DESKTOP.server, spawnFn = spawn, view = viewOf, shots = DESKTOP.shots, callMs = DESKTOP.callMs, log = () => {} } = {}) {
  let proc = null, buf = '', nextId = 1, starting = null, list = []
  const waiting = new Map()

  
  const send = (method, params) => new Promise((resolve, reject) => {
    if (!proc) return reject(new Error('桌面那支程式沒開'))
    const id = nextId++
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('桌面那支程式太久沒回')) }, callMs)
    t.unref?.()
    waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v) }, reject: (e) => { clearTimeout(t); reject(e) } })
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })

  
  function open() {
    const p = proc = spawnFn(python, [server], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    buf = ''
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (d) => {
      buf += d
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m
        try { m = JSON.parse(line) } catch { continue }
        const w = waiting.get(m.id)
        if (w) { waiting.delete(m.id); if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result) }
      }
    })
    p.stderr.on('data', () => {})
    p.on('error', (e) => log(`桌面那支程式開不起來：${e.message}`))
    p.on('exit', () => {
      if (proc === p) { proc = null; starting = null }
      for (const w of waiting.values()) w.reject(new Error('桌面那支程式結束了'))
      waiting.clear()
    })
  }

  
  async function picOf(data, i) {
    fs.mkdirSync(shots, { recursive: true })
    const png = path.join(shots, `${Date.now()}-${i + 1}.png`)
    fs.writeFileSync(png, Buffer.from(String(data), 'base64'))
    try {
      const v = await view(png)
      const parts = [{ type: 'text', text: `（桌面截圖${i ? ` ${i + 1}` : ''}）` }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(v.file).toString('base64')}` } }]
      fs.rmSync(v.file, { force: true })
      return parts
    } finally { fs.rmSync(png, { force: true }) }
  }

  
  const toTool = (t) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema ?? { type: 'object', properties: {} },
    output: { render: (_a, out) => [{ type: 'text', text: out.text }] },
    async execute(args = {}) {
      try {
        await ensure()
        const r = await send('tools/call', { name: t.name, arguments: args })
        const content = r?.content ?? []
        const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim()
        const pics = []
        for (const [i, c] of content.filter((x) => x.type === 'image').entries()) pics.push(...await picOf(c.data, i))
        return { ok: !r?.isError, text: text || (r?.isError ? '出錯了。' : '好了。'), ...(pics.length ? { pics } : {}) }
      } catch (err) { return { ok: false, text: `桌面沒做成：${String(err?.message ?? err).slice(0, 160)}` } }
    },
  })

  
  async function start() {
    if (!proc) open()
    await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tingwan', version: '1' } })
    proc?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    const r = await send('tools/list', {})
    list = (r?.tools ?? []).map(toTool)
  }
  const ensure = () => (starting ??= start().catch((err) => { starting = null; log(`桌面工具沒開成：${String(err?.message ?? err).slice(0, 120)}`); throw err }))

  return {
    tools() { if (!list.length && !starting) ensure().catch(() => {}); return list },
    close() { try { proc?.kill() } catch { /* 公開版省略內部註記 */ } },
  }
}
