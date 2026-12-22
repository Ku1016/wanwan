/* 公開版省略內部註記 */




window.__ModuleLoader__.load({
  
  id: 'dsh-xiaxi-bridge',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { createElement: h, useCallback, useEffect, useState } = React

    const API = '/xiaxi-bridge/memory'
    const TABS = [
      ['persona', '人設・名字・約定'],
      ['diaries', '日記'],
      ['talks', '對話'],
      ['outbox', '主動私訊'],
      ['seed', '起點'],
    ]

    
    function when(iso) {
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return ''
      return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    }

    
    function item(key, meta, body) {
      return h('div', { key, className: 'card', style: { marginBottom: '8px' } },
        h('div', { className: 'dim', style: { fontSize: '12px' } }, meta),
        h('div', { style: { whiteSpace: 'pre-wrap', marginTop: '4px' } }, body))
    }

    
    function page(tab, data) {
      const empty = (t) => [h('p', { key: 'e', className: 'hint' }, t)]
      if (tab === 'persona') return data.persona.map((x) => item(x.file, `${x.label}（${x.file}，她自己寫的）`, x.text || '（還沒寫）'))
      if (tab === 'diaries') return data.diaries.length ? data.diaries.map((x) => item(x.date, x.date, x.text)) : empty('還沒有日記。')
      if (tab === 'talks') return data.talks.length ? data.talks.map((x, i) => item(i, `${when(x.at)}・${x.kind === 'wake' ? (x.alarm != null ? '她的鬧鐘' : '叫醒她') : 'Discord 私訊'}`, `${x.kind === 'wake' ? (x.alarm ? `她留的：${x.alarm}\n\n` : '') : `你：${x.me}\n\n`}她：${x.her.length ? x.her.join('\n\n') : '（沒說話）'}`)) : empty('還沒有經過 Discord 的對話（在 DSH 桌面直接說的不在這裡）。')
      if (tab === 'outbox') return data.outbox.length ? data.outbox.map((x, i) => item(i, when(x.at), x.text)) : empty('她還沒用 discord_say 主動私訊過你。')
      if (tab === 'seed') return data.seed ? [h('pre', { key: 'seed', className: 'card', style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit' } }, data.seed)] : empty('沒有起點檔（她的家/AGENTS.md）。')
      return []
    }

    
    function MemorySection() {
      const [tab, setTab] = useState('persona')
      const [data, setData] = useState(null)
      const [err, setErr] = useState('')
      const load = useCallback(async () => {
        try {
          const r = await fetch(API, { credentials: 'same-origin', cache: 'no-store' })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
          setData(j); setErr('')
        } catch (e) { setErr(String(e?.message ?? e)) }
      }, [])
      useEffect(() => { load() }, [load])
      const count = (k) => (data ? (Array.isArray(data[k]) ? data[k].length : (data[k] ? 1 : 0)) : 0)
      return h('div', null,
        h('p', { className: 'hint', style: { margin: '0 0 8px' } }, '她的記憶（她的家），只能看不能改。最新的在上面。'),
        h('div', { className: 'row', style: { flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } },
          ...TABS.map(([k, label]) => h('button', { key: k, onClick: () => setTab(k), disabled: tab === k }, `${label}${count(k) ? `（${count(k)}）` : ''}`)),
          h('button', { key: 'reload', onClick: load }, '重新整理')),
        err ? h('div', { className: 'err' }, `讀不到：${err}`) : null,
        data ? page(tab, data) : (err ? null : h('p', { className: 'hint' }, '讀取中…')))
    }

    const inject = ['slots']
    
    function apply(ctx) {
      ctx.effect(
        () => ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: 'xiaxi-fish-memory', order: 8, label: () => '她的記憶' }, MemorySection),
        'xiaxi-bridge: settings section'),
        'xiaxi-bridge: settings section',
      )
    }

    exports.apply = apply
    exports.inject = inject
    exports.MemorySection = MemorySection
    return module.exports
  },
})
