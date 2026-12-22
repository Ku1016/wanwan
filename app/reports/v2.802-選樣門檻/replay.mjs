
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { topicOf, bare, roomPairs } from '../../dsh-bridge/lib/room-pairs.js'
import { samplePairs, grams, MOUTH } from '../../dsh-bridge/lib/mouth.js'
import { replyBody } from '../../dsh-bridge/lib/mai.js'
import { REPLY } from '../../dsh-bridge/lib/mind.js'
import { twReady, toTw } from '../../dsh-bridge/lib/tw.js'


export function parts(text) {
  const title = /^本輪群組訊息(?:（發言人見每行標記）)?$/m.exec(text)
  const head = title ? text.slice(0,title.index) : text
  const body = title ? text.slice(title.index+title[0].length) : ''
  const [history='',...tail] = body.split(/\r?\n\r?\n/)
  const lines = tail.join('\n').split('\n')
  const target = lines.map(line=>/^接話來源 .*?｜原文：(.*)（本輪）\r?$/.exec(line)).find(Boolean)?.[1] ?? ''
  const chat = history.split('\n').filter(s=>s.includes(' 说：')).map(s=>s.slice(s.indexOf(' 说：')+3)).join('\n')
  const plan = lines.flatMap(s=>[REPLY.facts,REPLY.note].filter(h=>s.startsWith(h)).map(h=>s.slice(h.length))).join('\n')
  
  const from = name=>head.split('\n').filter(l=>l.startsWith(name+' ')).join('\n')
  return {chat,plan,corpus:from('真人語料包'),sampleBot:from('小雨（AI）'),room:from('本群真人'),target}
}


const cache=new Map()

function details(s) {
  if (!cache.has(s)) {
    const relaxed=topicOf(toTw(s).replace(/一般|萬一|十分(?!鐘)|一定|一直/g,'詞')).required.replace(/[沒無未別勿非莫否]/gu,'不')
    cache.set(s,{...topicOf(s),relaxed,text:bare(s)})
  }
  return cache.get(s)
}


export function gates(target,pairs,short=[]) {
  const focus=details(target), stats={total:pairs.length,question:0,marker:0,word:0,matched:0}
  const frequency=new Map()
  let relaxed=false,contained=false
  for (const {cue} of pairs) for(const term of details(cue).words) frequency.set(term,(frequency.get(term)??0)+1)
  for (const {cue} of pairs) {
    const other=details(cue)
    if (focus.question!==other.question) { stats.question++; continue }
    const share=[...focus.words].some(w=>other.words.has(w))
    if (focus.required!==other.required) {
      stats.marker++
      if (share && focus.relaxed===other.relaxed) relaxed=true
    } else if (!share) {
      stats.word++
      if ([...focus.words,...other.words].some(w=>(w.length>=3 || frequency.get(w)<=2) && focus.text.includes(w) && other.text.includes(w))) contained=true
    } else stats.matched++
  }
  const exact=/^\p{Script=Han}{2,3}$/u.test(focus.text) &&
    short.some(({cue})=>bare(cue)===focus.text && details(cue).question===focus.question && details(cue).required===focus.required)
  return {...stats,rounds:1,hit:Number(stats.matched>0),v1:Number(!stats.matched && relaxed),v2:Number(!stats.matched && contained),v3:Number(!stats.matched && exact)}
}


const retort=/你才|挨揍|揍你|欠打|動手|皮癢|皮又在癢|皮真的特厚|厚臉皮|真拿打火機|關你|憑什麼|少來/u

function longest(s,part) {
  let length=0
  for (let i=0;i<s.length;i++) while (i+length<s.length && part.includes(s.slice(i,i+length+1))) length++
  return length
}


export function tone(rounds) {
  const result={total:0,marked:0,copied:0,sections:{},groups:{}}
  for (const r of rounds) {
    const sent=r.writes.filter(w=>w.delivered && !w.unsent)
    if (!r.said || sent.length!==1) continue
    const w=sent[0],p=parts(w.text),answer=toTw(r.said).replace(/^\[\d+\]\s*/u,''),mark=answer.match(retort)?.[0]
    const hostile=/干你|幹你|笨蛋|有病|白痴|神經病|欠揍|欠打/u.test(toTw(replyBody(p.target).text))
    const kind=(/^gemini-|^deepseek-|^claude-/i.test(w.model) ? w.model.split('-')[0] : '其他') + (hostile?'有挑釁詞':'無挑釁詞')
    const group=result.groups[kind]??={total:0,marked:0}
    result.total++; group.total++
    if (mark) { result.marked++; group.marked++ }
    if (r.writes.some(d=>Object.values(d.copied??{}).some(n=>n>0))) result.copied++
    for (const key of ['chat','plan','corpus','sampleBot','room']) {
      const s=toTw(p[key]),part=result.sections[key]??={same:0,overlap:[],present:[0,0],absent:[0,0]}
      const side=retort.test(s)?part.present:part.absent
      side[0]++; if (mark) side[1]++
      if (mark && s.includes(mark)) part.same++
      part.overlap.push(longest(answer,s))
    }
  }
  for(const part of Object.values(result.sections)) part.overlap=median(part.overlap)
  return result
}


function median(a) {
  if(!a.length) return null
  const b=a.slice().sort((x,y)=>x-y)
  return (b[Math.floor((b.length-1)/2)] + b[Math.floor(b.length/2)])/2
}


function read(file) {
  return fs.readFileSync(file,'utf8').split('\n').filter(Boolean).flatMap(s=>{try{return [JSON.parse(s)]}catch{return []}})
}


function human(rounds) {
  const sources=new Map()
  for (const file of [MOUTH.corpus,MOUTH.tieba,...MOUTH.forums]) {
    if(!fs.existsSync(file)) continue
    for (const p of read(file)) {
      if (!p.before || !p.reply || p.beforeBot || p.reply.includes('@某人')) continue
      const line='「'+p.before.replace(/\s+/gu,' ').trim().slice(0,40)+'」→「'+p.reply.replace(/\s+/gu,' ').trim()+'」'
      sources.set(line,{explicit:file!==MOUTH.corpus||p.replied===true,words:grams(p.before)})
    }
  }
  return [false,true].map(explicitFirst=>{
    let seed=802,explicit=0
    const scores=[]
    
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32)
    for(const r of rounds) {
      const q=parts(r.writes[0].text).chat.split('\n').slice(-3).join(' '),words=grams(q)
      for(const line of samplePairs(q,{top:8,random:2,rand,explicitFirst})) {
        const source=sources.get(line)
        if(source.explicit)explicit++
        let score=0
        for (const w of source.words) if(words.has(w))score+=w.length
        scores.push(score/Math.sqrt(source.words.size+4))
      }
    }
    return {explicitFirst,total:scores.length,explicit,median:median(scores)}
  })
}


export function replayGates(rows,room,r) {
  const {chat,target:raw}=parts(r.writes[0].text)
  const target=replyBody(raw).text.replace(/（[^）]*）|\[[^\]]*\]/g,'').trim()
  if(!target) return null
  const before=+new Date(r.at), past=rows.filter(row=>+new Date(row.at)<=before)
  const think=r.think.replaceAll('\r\n','\n')
  const history=think.split('最近的聊天（').at(1)?.split('\n\n')[0]??''
  const incoming=think.split('這一批新進來的（').at(1)?.split('\n\n')[0]??''
  
  const batch=[...incoming.matchAll(/^\[(\d+)\] /gmu)].map(m=>({id:m[1]}))
  const options={room,before,batch,seen:[history,chat,incoming].join('\n')}
  const pairs=roomPairs(past,options)
  const short=bare(target).length<4?roomPairs(past,{...options,minCue:2}):[]
  return gates(target,pairs,short)
}


async function main([room,from,to,baseline=from]) {
  const start=Date.parse(from),end=Date.parse(to),since=Date.parse(baseline)
  if(!room || !(since<=start && start<end)) throw Error('請指定群號、開始與截止時間（含時區）')
  await twReady
  const dir=fileURLToPath(new URL('../../../runtime/',import.meta.url))
  const all=read(path.join(dir,'group-log.jsonl')).filter(r=>Date.parse(r.at)<end)
  const rows=all.filter(r=>r.room===room),places=new Set(rows.map(r=>r.place))
  for (const r of all) if(r.room && r.room!==room) places.delete(r.place)
  const rounds=read(path.join(dir,'context-group.jsonl')).filter(r=>places.has(r.place) && +new Date(r.at)>=since && +new Date(r.at)<end && r.writes?.length)
  const recent=rounds.filter(r=>+new Date(r.at)>=start)
  const current={},wide={}
  for(const r of rounds) {
    const before=+new Date(r.at)
    const counts=replayGates(rows,room,r)
    if(!counts) continue
    for(const stats of before>=start && r.selection?.候選 ? [wide,current] : [wide]) {
      for (const [key,n] of Object.entries(counts)) stats[key]=(stats[key]??0)+n
    }
  }
  console.log(JSON.stringify({current,wide,drafts:recent.length,human:human(recent),tone:tone(recent)},null,2))
}
if (process.argv[1]===fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
