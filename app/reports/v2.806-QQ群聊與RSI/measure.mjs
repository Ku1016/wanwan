
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'


export async function measure(lines, { place, from, to, model }) {
  if (!place?.startsWith('QQ・') || !Number.isFinite(from) || !Number.isFinite(to) || from >= to)
    throw new Error('需要完整 QQ 群名及有效的起訖時間')
  const totals = { 輪數:0, 開口:0, 文字表情:0, 括號收尾:0, 含吧:0, 含哪有:0, 未確認交付稿:0,
    有統計的交付稿:0, 無示範:0, 本群:0, 小雨:0, 外部:0, 互嗆:0, 習慣:0, 所有稿中混入其他來源:0, 所有稿中缺來源統計:0, 無法解析行:0 }
  for await (const line of lines) {
    if (!line.trim()) continue
    let r
    try { r = JSON.parse(line) } catch { totals.無法解析行++; continue }
    if (r?.where !== 'group' || r.place !== place || !(r.at >= from && r.at < to) || (model && r.model !== model)) continue
    totals.輪數++
    const writes = Array.isArray(r.writes) ? r.writes : []
    const s = typeof r.said === 'string' ? r.said.trim() : ''
    const delivered = writes.filter(w => w?.delivered === true)
    for (const w of writes) {
      const m = w?.mix
      if (!['room','sampleBot','corpus','bold','habits'].every(k => Number.isSafeInteger(m?.[k]) && m[k] >= 0)) {
        totals.所有稿中缺來源統計++
        continue
      }
      if (m.sampleBot || m.corpus || m.bold || m.habits) totals.所有稿中混入其他來源++
      if (w !== delivered[0] || delivered.length !== 1 || !s) continue
      totals.有統計的交付稿++
      totals.本群 += m.room
      totals.小雨 += m.sampleBot
      totals.外部 += m.corpus
      totals.互嗆 += m.bold
      totals.習慣 += m.habits
      if (!(m.room + m.sampleBot + m.corpus + m.bold + m.habits)) totals.無示範++
    }
    if (!s) continue
    totals.開口++
    if (delivered.length !== 1) totals.未確認交付稿++
    if (/\p{Extended_Pictographic}/u.test(s)) totals.文字表情++
    if (/[（(][？?]?$/.test(s)) totals.括號收尾++
    if (s.includes('吧')) totals.含吧++
    if (s.includes('哪有')) totals.含哪有++
  }
  return totals
}


if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [place, start, end, model] = process.argv.slice(2)
  const file = new URL('../../../runtime/context-group.jsonl', import.meta.url)
  const lines = createInterface({ input:createReadStream(file,'utf8'), crlfDelay:Infinity })
  try { console.log(JSON.stringify(await measure(lines, { place, from:Date.parse(start), to:Date.parse(end), model }),null,2)) }
  finally { lines.close() }
}
