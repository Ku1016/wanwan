


import fs from 'node:fs'
import path from 'node:path'



export function memoryStore(compute, { freshMs = 60_000, now = Date.now } = {}) {
  let cache = null, at = 0, busy = null
  const run = () => (busy ??= compute().then((c) => { cache = c; at = now() }).finally(() => { busy = null }))
  return { again: run, fresh: async () => { if (!cache) await run(); else if (now() - at > freshMs) run().catch(() => {}); return cache } }
}



export function memoryRoutes({ M, store }) {
  const json = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
  return async (req) => {
    try {
      const u = new URL(req.url), html = (j) => new Response(M.page(j), { headers: { 'content-type': 'text/html; charset=utf-8' } })
      if (u.pathname === '/' && store.ready?.() === false) { store.fresh().catch(() => {}); return html('null') }
      const c = await store.fresh()
      if (u.pathname === '/') return html(c.json)
      if (u.pathname === '/status.json') return json(`{"hash":"${c.hash}","bili":${c.bili}${c.at ? `,"at":${c.at}` : ''}}`)
      if (u.pathname === '/data.json') return json(c.json)
      if (u.pathname === '/pulse.json') return json(JSON.stringify((c.ask ? await c.ask('pulse', { since: u.searchParams.get('since') }) : M.pulses?.(Number(u.searchParams.get('since')) || 0)) ?? { events: [] })) 
      if (u.pathname === '/node.json') {
        const id = u.searchParams.get('id') ?? '', f = await c.full.get(id) ?? await c.full.get(Number(id))
        return json(JSON.stringify(f ?? { text: '', links: [] }), f ? 200 : 404)
      }
      
      const ask = /^\/(list|place|people|again)\.json$/.exec(u.pathname)?.[1]
      if (ask && c.ask) { const d = await c.ask(ask, Object.fromEntries(u.searchParams)); return json(JSON.stringify(d ?? { error: '沒有這一筆' }), d ? 200 : 404) }
      return json('{"error":"not found"}', 404)
    } catch (err) {
      console.error('[記憶庫 出錯：', String(err?.message ?? err))
      return new Response('讀不到記憶庫', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }
  }
}


export function benchRoutes({ W, mods, ctx, dir }) {
  const byId = new Map(mods.map((m) => [m.id, m]))
  const hub = W.liveHub(mods, ctx) 
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
  const file = (f, type = W.TYPES[path.extname(f).toLowerCase()]) => new Response(fs.readFileSync(f), { headers: { 'content-type': type ?? 'application/octet-stream' } })
  return async (req) => {
    try {
      const u = new URL(req.url)
      if (u.pathname === '/') return file(path.join(dir, 'page.html'), 'text/html; charset=utf-8')
      if (u.pathname === '/api/modules') return json(W.moduleList(mods))
      
      if (u.pathname === '/api/live') {
        const enc = new TextEncoder()
        let leave = () => {}
        const body = new ReadableStream({
          start(c) { c.enqueue(enc.encode('retry: 2000\n\n')); leave = hub.join((text) => { try { c.enqueue(enc.encode(text)) } catch { leave() } }) },
          cancel() { leave() },
        })
        return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
      }
      if (u.pathname === '/api/data') {
        const m = byId.get(u.searchParams.get('m') ?? '')
        return m ? json(await W.moduleData(m, ctx)) : json({ error: '沒有這個模組' }, 404)
      }
      
      if (u.pathname === '/api/detail') {
        const d = await byId.get(u.searchParams.get('m') ?? '')?.detail?.(ctx, Object.fromEntries(u.searchParams))
        return d ? json(d) : json({ error: '沒有這一筆' }, 404)
      }
      if (u.pathname === '/api/action' && req.method === 'POST') {
        if (req.headers.get('x-bench') !== '1') return json({ ok: false, note: '不是從工作台頁面按的。' }, 403) 
        let b = {}
        try { b = await req.json() } catch { return json({ ok: false, note: '格式不對。' }, 400) }
        return json(await W.runAction(byId.get(String(b.m ?? '')), ctx, String(b.action ?? ''), b.args ?? {}))
      }
      
      if (u.pathname === '/api/file') {
        const f = byId.get(u.searchParams.get('m') ?? '')?.file?.(ctx, u.searchParams.get('f') ?? '')
        return f ? file(f) : json({ error: '沒有這個檔' }, 404)
      }
      if (u.pathname.startsWith('/assets/')) {
        const f = W.assetFile(decodeURIComponent(u.pathname.slice('/assets/'.length)))
        return f ? file(f) : json({ error: '沒有這張圖' }, 404)
      }
      return json({ error: 'not found' }, 404)
    } catch (err) {
      console.error('[工作台 App] 出錯：', String(err?.message ?? err))
      return json({ error: '出錯了' }, 500)
    }
  }
}
