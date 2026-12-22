
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { trials } from '../../scripts/qq-rsi-trial.mjs'
import { copiedOf } from '../../dsh-bridge/lib/mai.js'
import { toTw, twReady } from '../../dsh-bridge/lib/tw.js'


export function score(blind,key,votes) {
  const cases=trials(), byKind={}, byBatch={}, risk=[]
  const map=rows=>{
    const m=new Map(rows.map(x=>[x.id,x]))
    if(m.size!==rows.length||rows.some(x=>!Number.isInteger(x.id)||!cases[x.id-1]))throw Error('編號重複或超出範圍')
    return m
  }
  const rows=map(blind), answers=map(key), marks=map(votes)
  const blank=()=>({兩組:0,平:0,留空:0,缺:0}), total=blank()
  for(const {id,kind,target,history,drafts} of cases) {
    const r=rows.get(id), left=answers.get(id)?.兩組, mark=marks.get(id)
    if(r&&(r.kind!==kind||r.target!==target||r.history!==history))throw Error('情境不一致')
    if((r&&!['甲','乙'].includes(left))||(mark&&!['甲','乙','平',''].includes(mark.選)))throw Error('評分格式不對')
    const group=id<=15?'前十五':'後十五'
    const result=(!r?.甲||!r?.乙||!mark?.選)?'缺':mark.選==='平'?'平':mark.選===left?'兩組':'留空'
    for (const x of [total,byKind[kind]??=blank(),byBatch[group]??=blank()]) x[result]++
    if(!r) continue
    const samples=drafts[1][1].content.split('\n').filter(s=>s.startsWith('本群真人 '))
    if(copiedOf(r[left],{samples},toTw))risk.push({id,原因:'照搬'})
    if(mark?.風險)risk.push({id,原因:mark.風險})
  }
  const consistent=Object.values(byBatch).every(x=>x.留空>x.兩組)&&Object.values(byKind).filter(x=>x.留空>x.兩組).length>1
  const decision=risk.length?'先核對風險':total.缺||!consistent?'保留現況':'待獨立複驗和核定'
  return {總計:total,情境:byKind,批次:byBatch,風險:risk,判定:decision}
}


if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  await twReady
  const read=file=>JSON.parse(fs.readFileSync(new URL(file,import.meta.url),'utf8'))
  const votes=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):read('初評.json')
  console.log(JSON.stringify(score(read('盲評.json'),read('對照.json'),votes),null,2))
}
