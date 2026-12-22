
import { plainLines } from './group.js'
import { otherAddress } from './group-focus.js'

const ttl = 15 * 60_000
const clean = text => String(text ?? '').replace(/\s+/g,' ').trim()
const eligible = l => /^qq:\d+$/.test(l.room) && l.owner === true && !l.viaSelf && !l.quotedAccount && !l.idle && !otherAddress(l)


function published(line, entries, typed) {
  if (entries?.length) {
    const visible = line.text.split('\n')
    const first = visible.findIndex(x=>/^（轉發了一段聊天記錄，共 \d+ 則/.test(x))
    if (first < 0) return []
    const rows = []
    for (const e of entries.slice(0,40)) {
      const shown = visible[first+1+rows.length]
      
      const expected = plainLines('\n'+e.line).slice(1)
      if (shown !== expected && shown !== expected+'）') break
      if (e.text && e.line.slice(e.line.indexOf('：')+1)!==e.text) break
      rows.push(e)
    }
    return rows
  }
  if (!/私訊|私信|私聊|私下|私讯/.test(typed)) return []
  return [...typed.matchAll(/「([^「」\n]{1,200})」|“([^“”\n]{1,200})”|"([^"\n]{1,200})"/gu)]
    .filter(m=>line.text.includes(m[0])).map(m=>({text:clean(m[1]||m[2]||m[3])}))
}


function matches(entries, rows, at) {
  const index = new Map()
  
  function add(role, text, stamp) {
    const time = Date.parse(stamp), key = clean(text)
    if (!key || !Number.isFinite(time) || time > at || /（他傳了|[\\/]pics[\\/]/i.test(key)) return
    if (!index.has(key)) index.set(key,[])
    index.get(key).push({role,time})
  }
  for (const r of rows) {
    if (!['say','wake'].includes(r.kind)) continue
    add('me',r.me,r.heardAt || r.at)
    if (Array.isArray(r.her)) for (const s of r.her) add('her',s,r.saidAt || r.at)
  }
  const hits = []
  for (let i=0;i<entries.length;i++) {
    let key='', best
    for (let j=i;j<entries.length;j++) {
      const q = entries[j]
      if (!q.text || q.cut || q.role === 'other') break
      key += (key ? ' ' : '') + q.text
      const options = index.get(key)?.filter(x=>entries.slice(i,j+1).every(e=>
        (!e.role || e.role===x.role) && (!e.at || Math.abs(x.time-e.at)<=90_000)))
      if (options?.length) best={options,i,j,long:key.replace(/[^\p{L}\p{N}]/gu,'').length>=8}
    }
    if (best) { hits.push(best); i=best.j }
  }
  
  return hits.flatMap((x,i)=>{
    const nearby = [hits[i-1],hits[i+1]].filter(y=>y?.long && y.options.length===1 && (y.j+1===x.i || x.j+1===y.i))
    const possible = x.long && x.options.length===1 ? x.options : x.options.filter(o=>nearby.some(y=>{
      const dt = y.options[0].time-o.time
      return Math.abs(dt)<=120_000 && dt*(y.i-x.i)>=0
    }))
    return possible.length===1 ? [{...possible[0],i:x.i,j:x.j}] : []
  })
}


export function publicQuotes(read) {
  const recent = new Map()
  
  function receive(line, entries, typed='') {
    if (!eligible(line)) return
    const list = published(line,entries,typed)
    if (!list.length) {
      if (entries?.length || /\[聊天記錄\]/.test(line.text)) recent.delete(line.room)
      return
    }
    recent.delete(line.room)
    for (const [room,old] of recent) if (line.at-old.at>ttl) recent.delete(room)
    const found = matches(list,read(0),line.at)
    if (!found.length) return
    const count = found.reduce((n,x)=>n+x.j-x.i+1,0)
    const details = found.map(({i,j,role,time})=>{
      const d = new Date(time)
      return '第'+(i+1)+(i===j?'':'～'+(j+1))+'則 '+(role==='her'?'你':'星夢')+' '+(d.getMonth()+1)+'/'+d.getDate()+' '+d.toTimeString().slice(0,5)
    })
    const text = '星夢在本群公開的引文'+(line.no?'（群訊 '+line.no+'）':'')+'與私訊紀錄對上 '+count+' 則。'+details.join('、')+'。僅核對字句，未驗證整份轉發的真偽。'
    recent.set(line.room,{at:line.at,no:line.no,text})
  }
  
  function fact(lines, room, now) {
    const item=recent.get(room)
    if (!item || now<item.at || now-item.at>ttl || lines.some(l=>l.room!==room)) return ''
    return lines.some(l=>eligible(l) && l.at>=item.at && (l.called || (l.at===item.at && l.no===item.no))) ? item.text : ''
  }
  return {receive,fact}
}
