



import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson } from './home.js'
import { BRIDGE_DIR } from './paths.js'
import { activeLessons } from './lessons.js'

export const REVIEW_FILE = path.join(BRIDGE_DIR, 'review.json')
export const STATUS = { todo: '待查', found: '查到原因', fixed: '已修', wontfix: '不改' }

export const REVIEW = { why: 300, note: 1000, max: 500 }

const clip = (s, n) => String(s ?? '').trim().slice(0, n)


export function readReview(file = REVIEW_FILE) {
  const j = readJson(file, null)
  return Array.isArray(j?.items) ? j.items : []
}


export function addReview(row, { file = REVIEW_FILE, now = Date.now() } = {}) {
  const items = readReview(file), old = items.find((x) => x.id === row.id)
  const item = { ...row, why: clip(row.why, REVIEW.why), at: old?.at ?? now, status: old?.status ?? 'todo', note: old?.note ?? '', statusAt: old?.statusAt ?? now }
  let next = old ? items.map((x) => (x === old ? item : x)) : [...items, item]
  while (next.length > REVIEW.max) { const i = next.findIndex((x) => ['fixed', 'wontfix'].includes(x.status)); next = next.filter((_, k) => k !== Math.max(i, 0)) }
  writeJson(file, { items: next })
  return { item, added: !old }
}


export function setReview(id, { status, note, why } = {}, { file = REVIEW_FILE, now = Date.now() } = {}) {
  const items = readReview(file), old = items.find((x) => x.id === id)
  if (!old || (status !== undefined && !STATUS[status])) return null
  const item = { ...old, ...(status !== undefined && status !== old.status ? { status, statusAt: now } : {}), ...(note !== undefined ? { note: clip(note, REVIEW.note) } : {}), ...(why !== undefined ? { why: clip(why, REVIEW.why) } : {}) }
  writeJson(file, { items: items.map((x) => (x === old ? item : x)) })
  return item
}


export function dropReview(id, file = REVIEW_FILE) {
  const items = readReview(file), rest = items.filter((x) => x.id !== id)
  if (rest.length === items.length) return false
  writeJson(file, { items: rest })
  return true
}




export const LOOK = { ms: 24 * 3600_000, each: 40, text: 200, mindBytes: 2_000_000, groupBytes: 5_000_000, logBytes: 1_000_000 }
export const LOOK_FILE = '回頭看.md' 


export function tailRows(file, bytes) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - bytes), buf = Buffer.alloc(size - from)
    fs.readSync(fd, buf, 0, buf.length, from)
    return buf.toString('utf8').split('\n').slice(from ? 1 : 0).flatMap((l) => { try { return l ? [JSON.parse(l)] : [] } catch { return [] } })
  } catch { return [] } finally { if (fd !== undefined) fs.closeSync(fd) }
}



export function lookBack(since, { dir = BRIDGE_DIR } = {}) {
  const textOf = (e) => (e.data?.content ?? []).map((b) => b?.text ?? '').join('\n')
  const ev = (f, n) => tailRows(path.join(dir, f), n).filter((e) => e.time >= since)
  const mind = ev('mind-events.jsonl', LOOK.mindBytes), group = ev('group-events.jsonl', LOOK.groupBytes)
  const claims = (rows, where) => rows.filter((e) => e.type === 'user/message' && e.data?.source?.kind === 'plugin:xiaxi-trigger' && /^（你剛/.test(textOf(e))).map((e) => ({ at: e.time, where, text: textOf(e) }))
  const byTime = (a, b) => a.at - b.at
  return {
    marks: readReview(path.join(dir, 'review.json')).filter((x) => x.at >= since).map(({ at, where, text, before, why }) => ({ at, where, text, before, why })).sort(byTime),
    lessons: activeLessons(path.join(dir, 'lessons.json')).filter((x) => x.at >= since).map(({ at, said, lesson }) => ({ at, said, lesson })).sort(byTime),
    claims: [...claims(mind, '私訊'), ...claims(group, '群組')].sort(byTime),
    gates: [
      ...mind.filter((e) => e.type === 'mind/gate' && e.data?.before !== e.data?.after).map((e) => ({ at: e.time, where: '私訊', before: e.data.before, after: e.data.after })),
      ...tailRows(path.join(dir, 'group-log.jsonl'), LOOK.logBytes).filter((r) => r.mine && r.before && Date.parse(r.at) >= since).map((r) => ({ at: Date.parse(r.at), where: `群組・${r.place ?? ''}`, before: r.before, after: r.text })),
    ].sort(byTime),
  }
}


export function lookBackLine(f) {
  if (!f.marks.length && !f.lessons.length && !f.claims.length) return ''
  const parts = [f.marks.length ? `星夢在工作台把你說的 ${f.marks.length} 句標成「這句不對」` : '', f.lessons.length ? `他糾正過你 ${f.lessons.length} 件事` : '', f.claims.length ? `程式比對出你說了但那一輪沒做 ${f.claims.length} 次` : '', f.gates.length ? `送出前出口檢查改過你 ${f.gates.length} 則` : '']
  return `你上次自己醒來之後：${parts.filter(Boolean).join('、')}。每一筆的原話（最近一天的）在 live/${LOOK_FILE}。看不看、寫不寫隨你。`
}


export function lookBackText(f, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0'), hm = (at) => { const d = new Date(at); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }
  const one = (s) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > LOOK.text ? `${t.slice(0, LOOK.text)}…` : t }
  const part = (title, rows, line) => (rows.length ? [`## ${title}（${rows.length}${rows.length > LOOK.each ? `，只列最新的 ${LOOK.each}` : ''}）`, ...rows.slice(-LOOK.each).map(line), ''] : [])
  return [
    `# 回頭看（${hm(now.getTime())} 程式整理的，最近一天）`,
    '這裡只有事實，是程式從紀錄整理的，不是你寫的；下次你自己醒來、有新的時會整份重寫。',
    '',
    ...part('星夢在工作台標「這句不對」的', f.marks, (x) => `- ${hm(x.at)} ${x.where}：你說「${one(x.text)}」${x.before ? `（送出前改過，你原本寫的是「${one(x.before)}」）` : ''}${x.why ? `。他寫的原因：${one(x.why)}` : '。他沒寫原因'}`),
    
    ...part('星夢糾正過你的（他的原話，程式記下來的）', f.lessons, (x) => `- ${hm(x.at)} 他說：「${one(x.said)}」`),
    ...part('你說了、那一輪沒做的（程式比對出來，當下告訴過你）', f.claims, (x) => `- ${hm(x.at)} ${x.where}：${one(x.text)}`),
    ...part('送出前出口檢查改過的', f.gates, (x) => `- ${hm(x.at)} ${x.where}：原本「${one(x.before)}」→ 送出「${one(x.after)}」`),
  ].join('\n')
}




export function lookBackFor(now, { dir = BRIDGE_DIR, home } = {}) {
  const t = now.getTime(), told = path.join(dir, 'review-told.json')
  const all = lookBack(t - LOOK.ms, { dir }), since = Math.max(readJson(told, null)?.at ?? 0, t - LOOK.ms)
  const line = lookBackLine(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.filter((x) => x.at > since)])))
  if (!line) return ''
  fs.mkdirSync(path.join(home, 'live'), { recursive: true })
  fs.writeFileSync(path.join(home, 'live', LOOK_FILE), lookBackText(all, now), { mode: 0o600 })
  writeJson(told, { at: t })
  return line
}
