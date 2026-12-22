
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {createInterface} from 'node:readline'
import {roomPairs,qqStyles,bare} from '../../dsh-bridge/lib/room-pairs.js'
import {rhythm,reactions,adaptQQ} from '../../dsh-bridge/lib/qq-rsi.js'
import {twReady} from '../../dsh-bridge/lib/tw.js'
import {BRIDGE_DIR,isQQGroup} from '../../dsh-bridge/lib/paths.js'
import {noLearn} from '../../src/providers/bridges.js'


export function singleRoom(rows,place) {
  const rooms=new Set(rows.filter(r=>r.place===place&&r.room).map(r=>r.room))
  const room=[...rooms][0]
  if(rooms.size!==1||!isQQGroup(room))throw Error('這段時間無法核對唯一的 QQ 群號')
  return room
}


export function holdout(rows,room,split,to) {
  const period=(from,end)=>{
    const list=rows.filter(r=>r.room===room&&Date.parse(r.at)>=from&&Date.parse(r.at)<end)
    const links=new Map(), pairs=roomPairs(list,{room,before:end,strict:true,links})
    return {list,links,pool:qqStyles(pairs,list,room,'',[])}
  }
  const first=period(-Infinity,split), last=period(split,to)
  const seen=new Set(first.list.map(r=>bare(r.text?.split('\n').at(-1)??'')))
  const kept=new Set(), hold=[]
  
  for(const p of [...last.pool].sort((a,b)=>Date.parse(last.links.get(a).reply.at)-Date.parse(last.links.get(b).reply.at))) {
    const {source,reply}=last.links.get(p)
    const cue=bare(p.cue), style=bare(p.style)
    const skip=!source||seen.has(cue)||seen.has(style)||kept.has(source)
    kept.add(reply)
    seen.add(cue)
    seen.add(style)
    if(!skip)hold.push(p)
  }
  let n=0, delta=0, base=0, same=0
  for(const p of hold) {
    const {節奏}=rhythm(first.pool,p.cue)
    if(!節奏)continue
    const length=bare(p.style).length
    const dist=x=>Math.abs(bare(x.style).length-length)
    delta+=Math.abs(節奏-length)
    base+=first.pool.reduce((a,x)=>a+dist(x),0)/first.pool.length
    if(節奏===length)same++
    n++
  }
  return {前段短答:first.pool.length,後段短答:last.pool.length,排除重疊後:hold.length,可比較:n,完全等長:same,
    參考字數平均差:n?+(delta/n).toFixed(2):null,隨機短答平均差:n?+(base/n).toFixed(2):null}
}


export function observe(rows,room,split,to) {
  const here=rows.filter(r=>r.room===room&&Date.parse(r.at)<to)
  const links=new Map(), pairs=roomPairs(here,{room,before:to,strict:true,links})
  const pool=qqStyles(pairs,here,room,'',[]), stats={}, rsi={}
  adaptQQ(pool,{rows:here,room,before:to,words:'',links,stats,rsi})
  const review={接續:0,對象:0,圖片:0,答意:0}
  for(const {type} of reactions(here,room,to))review[type]++
  return {訊息:here.length,她的訊息:here.filter(r=>r.mine).length,真人配對:pairs.length,短答:pool.length,
    接續候選:stats.接續候選,避免再用:stats.避開重複,明確引用:review,留後驗證:holdout(here,room,split,to)}
}


export function progress(rounds,place,model,from,to) {
  const dates=new Set()
  let n=0,withSample=0,joined=0,unwanted=0,copy=0,emojis=0
  for(const r of rounds) {
    if (r.where!=='group'||r.place!==place||!(r.at>=from&&r.at<to)||!r.said?.trim()||!Array.isArray(r.writes))continue
    const final=r.writes.filter(w=>w?.delivered&&!w.unsent)
    if(final.length!==1)continue
    const w=final[0]
    if(!w.rsi||(w.model||r.model)!==model)continue
    dates.add(new Date(r.at+28800000).toISOString().slice(0,10))
    n++
    if(w.mix?.room>0)withSample++
    if(w.rsi.接續)joined++
    if(!w.mix||w.mix.room>2||w.mix.sampleBot||w.mix.corpus||w.mix.habits||w.mix.bold)unwanted++
    if(w.copied?.room)copy++
    if(/\p{Extended_Pictographic}/u.test(r.said))emojis++
  }
  return {日期數:dates.size,交付:n,有示範:withSample,接續優先:joined,來源待核:unwanted,交付照搬標記:copy,文字表情:emojis,
    狀態:unwanted||copy?'停止並查核':dates.size>=3&&n>=50?'可人工複核':'樣本不足'}
}


async function read(file,from,to,field) {
  const list=[]
  let bad=0
  for await(const line of createInterface({input:fs.createReadStream(path.join(BRIDGE_DIR,file)),crlfDelay:Infinity})) {
    if(!line.trim())continue
    try {
      const r=JSON.parse(line), at=field==='iso'?Date.parse(r.at):r.at
      if(at>=from&&at<to)list.push(r)
    } catch { bad++ }
  }
  return {list,bad}
}


if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  await twReady
  const [place,a,b,c,model]=process.argv.slice(2)
  const [from,split,to]=[a,b,c].map(Date.parse)
  if(!model||!place?.startsWith('QQ・')||!(from<split&&split<to))throw Error('需要完整群名、開始、分界、結束與模型')
  const group=await read('group-log.jsonl',from,to,'iso')
  const room=singleRoom(group.list,place)
  if(noLearn(room))throw Error('這個群不學習')
  const ctx=await read('context-group.jsonl',from,to,'ms')
  console.log(JSON.stringify({...observe(group.list,room,split,to),線上:progress(ctx.list,place,model,from,to),
    兩檔解析失敗:group.bad+ctx.bad},null,2))
}
