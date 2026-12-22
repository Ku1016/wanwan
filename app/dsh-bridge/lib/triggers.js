





import fs from 'node:fs'
import path from 'node:path'
import { isOn } from './settings.js'
import { BRIDGE_DIR } from './paths.js'

export const TRIGGERS_FILE = path.join(BRIDGE_DIR, 'triggers.json')
export const ACTIONS = { recall: '翻相關的舊記憶附給她', remind: '那一輪結束前告訴她還沒記下來（記不記她決定）', notify: '私訊通知你' }

export const BUILTIN = [
  { id: 'b-recall', tool: 'helper', keyword: '', do: 'recall', on: true, builtin: true },
  { id: 'b-remind', tool: 'helper', keyword: '', do: 'remind', on: true, builtin: true },
  { id: 'b-remind-forum', tool: 'forum', keyword: '', do: 'remind', on: true, builtin: true }, 
]
export const RULE_MAX = 30

const SAVED = (u) => (u.name === 'my_files' && ['write', 'append', 'replace'].includes(u.args?.action)) || (u.name === 'remember' && ['add', 'update', 'merge'].includes(u.args?.action)) || (u.name === 'study' && u.args?.action === 'add') || (u.name === 'plan' && ['add', 'update'].includes(u.args?.action))


export function readRules(file = TRIGGERS_FILE) {
  let saved = {}
  if (!(file === TRIGGERS_FILE && process.env.NODE_TEST_CONTEXT)) { try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* 公開版省略內部註記 */ } }
  const off = new Set(Array.isArray(saved.off) ? saved.off : [])
  const custom = (Array.isArray(saved.rules) ? saved.rules : []).filter((r) => r && typeof r.id === 'string' && typeof r.tool === 'string' && ACTIONS[r.do])
  return [...BUILTIN.map((r) => ({ ...r, on: !off.has(r.id) })), ...custom.map((r) => ({ id: r.id, tool: r.tool, keyword: String(r.keyword ?? ''), do: r.do, on: r.on !== false }))]
}
function save(rules, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, `${JSON.stringify({ off: rules.filter((r) => r.builtin && !r.on).map((r) => r.id), rules: rules.filter((r) => !r.builtin) }, null, 2)}\n`, { mode: 0o600 })
}


export function addRule({ tool, keyword = '', do: act } = {}, file = TRIGGERS_FILE, id = `r-${Date.now().toString(36)}`) {
  const t = String(tool ?? '').trim(), k = String(keyword ?? '').trim()
  if (!t || !/^[\w*]+$/.test(t)) return { ok: false, note: '要選哪個工具。' }
  if (!ACTIONS[act]) return { ok: false, note: '要選做什麼：翻回憶、提醒她記、通知你。' }
  if (k.length > 40) return { ok: false, note: '關鍵字 40 字以內。' }
  const rules = readRules(file)
  if (rules.filter((r) => !r.builtin).length >= RULE_MAX) return { ok: false, note: `最多 ${RULE_MAX} 條，先刪掉幾條。` }
  if (rules.some((r) => r.tool === t && r.keyword === k && r.do === act)) return { ok: false, note: '已經有一樣的規則了。' }
  save([...rules, { id, tool: t, keyword: k, do: act, on: true }], file)
  return { ok: true, note: `加好了：她用 ${t === '*' ? '任何工具' : t}${k ? `（裡面有「${k}」）` : ''} → ${ACTIONS[act]}。` }
}

export function setRule(id, on, file = TRIGGERS_FILE) {
  const rules = readRules(file)
  const r = rules.find((x) => x.id === id)
  if (!r) return { ok: false, note: '沒有這條規則。' }
  r.on = Boolean(on)
  save(rules, file)
  return { ok: true, note: `${on ? '打開了' : '關掉了'}這條規則。` }
}

export function removeRule(id, file = TRIGGERS_FILE) {
  const rules = readRules(file)
  const r = rules.find((x) => x.id === id)
  if (!r) return { ok: false, note: '沒有這條規則。' }
  if (r.builtin) return { ok: false, note: '內建的規則不能刪，可以關掉。' }
  save(rules.filter((x) => x.id !== id), file)
  return { ok: true, note: '刪掉了。' }
}


export function matchRules(rules, name, text) {
  return rules.filter((r) => r.on && (r.tool === '*' || r.tool === name) && (!r.keyword || String(text).includes(r.keyword)))
}



export function createTriggers({ file = TRIGGERS_FILE, recall = async () => [], notify = () => {}, recallOn = () => isOn('mech:recall') } = {}) {
  return {
    
    async afterTool(name, args, text) {
      const hit = matchRules(readRules(file), name, `${JSON.stringify(args ?? {})}\n${text}`)
      let extra = ''
      if (hit.some((r) => r.do === 'notify')) { try { notify(`（系統通知，不是她說的）她用了 ${name}：${String(args?.task ?? JSON.stringify(args ?? {})).slice(0, 100)}`) } catch { /* 公開版省略內部註記 */ } }
      if (hit.some((r) => r.do === 'recall') && recallOn()) {
        try {
          const cards = await recall(`${String(args?.task ?? '')} ${String(text)}`.trim().slice(0, 400))
          if (cards.length) extra = `\n\n（這讓你想起的舊東西，是程式從你的記憶翻出來的：\n${cards.map((c) => `- [${c.src}] ${c.text}`).join('\n')}\n）`
        } catch { /* 公開版省略內部註記 */ }
      }
      return extra
    },
    
    beforeEnd(used) {
      const rules = readRules(file).filter((r) => r.do === 'remind')
      const idx = used.findLastIndex((u) => matchRules(rules, u.name, `${JSON.stringify(u.args ?? {})}\n${u.text}`).length)
      if (idx < 0 || used.slice(idx + 1).some(SAVED)) return ''
      return `（你這一輪用 ${used[idx].name} 看的東西還沒記下來。要不要記、記在哪你決定；不記也可以。）`
    },
  }
}
