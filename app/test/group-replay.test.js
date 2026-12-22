
import test from 'node:test'
import assert from 'node:assert/strict'
import { gates, tone, parts } from '../reports/v2.802-選樣門檻/replay.mjs'
import { twReady } from '../dsh-bridge/lib/tw.js'
await twReady

test('FR-28：逐關統計，一組只記在第一個不符的條件',()=>{
  const pairs=['流星雨今天看','流星雨三點看嗎','蛋糕甜嗎','流星雨怎麼看'].map(cue=>({cue}))
  const g=gates('流星雨在哪看',pairs)
  assert.deepEqual([g.total,g.question,g.marker,g.word,g.matched],[4,1,1,1,1])
})

test('FR-38：前文、規劃、真人和 AI 分開計算，只看交付稿，不輸出原話',()=>{
  const text='群聊接話樣本（只看口氣和接法，內容跟現在無關）：\n小雨（AI） 「花」→「花開了」\n真人語料包 「太陽」→「很亮」\n\n本輪群組訊息\n乙 说：你才是貓\n\n接話來源 乙｜原文：真假（本輪）\n你知道的情况：今天下雨\n'
  const r={model:'test',said:'你才是貓',writes:[{text,copied:{corpus:1}},{text,delivered:true}]}
  assert.equal(parts(text).plan,'今天下雨')
  assert.doesNotMatch(parts(text).chat,/很亮|花開了|今天下雨/)
  const stats=tone([r,{...r,writes:[{text}]}])
  assert.deepEqual(stats,tone([r]))
  assert.equal(stats.total,1)
  assert.equal(stats.marked,1)
  assert.equal(stats.copied,1)
  assert.equal(stats.sections.chat.same,1)
  assert.equal(stats.sections.corpus.same,0)
  assert.doesNotMatch(JSON.stringify(stats),/你才是貓|今天下雨|太陽/)
})

test('FR-28：重播先截當時紀錄，日後補話、當輪內容與前文已出現的句子不算候選',async()=>{
  const { replayGates }=await import('../reports/v2.802-選樣門檻/replay.mjs')
  const room='qq:11',before=Date.now()
  const rows=Array.from({length:22},(_,i)=>({room,speaker:i?'乙':'甲',uid:i?'qq:2':'qq:1',
    at:new Date(before-3600000+i).toISOString(),no:i+1,text:i===1?'（回覆 甲那則「流星雨怎麼看」）\n我去山頂看':'流星雨怎麼看'}))
  const r={at:before,think:'最近的聊天（舊的在前）：\n好耶',writes:[{text:'本輪群組訊息\n\n接話來源 甲｜原文：流星雨在哪看（本輪）'}]}
  const count=(a,b=r)=>replayGates(a,room,b).matched
  assert.equal(count(rows),1)
  assert.equal(count(rows.slice(0,21)),0)
  assert.equal(count([...rows.slice(0,21),{...rows[21],at:new Date(before+1).toISOString()}]),0)
  assert.equal(count(rows,{...r,think:r.think+'\n乙：我去山頂看'}),0)
  assert.equal(count(rows,{...r,think:r.think+'\n\n這一批新進來的（編號）：\n[2] 乙（叫你）：另一句話'}),0)
})

test('FR-28：重播排除當批續行、引文後的正文和沒有編號的已見接話',async()=>{
  const { replayGates }=await import('../reports/v2.802-選樣門檻/replay.mjs')
  const room='qq:11',before=Date.now()
  const rows=Array.from({length:22},(_,i)=>({room,speaker:i?'乙':'甲',uid:i?'qq:2':'qq:1',
    at:new Date(before-3600000+i).toISOString(),no:i+1,text:i===1?'（回覆 甲那則「流星雨怎麼看」）\n我去山頂看':'流星雨怎麼看'}))
  const text='本輪群組訊息\n\n接話來源 甲｜原文：流星雨在哪看（本輪）'
  const count=body=>replayGates(rows,room,{at:before,writes:[{text}],
    think:'這一批新進來的（編號）：\n'+body+'\n[24] 甲（叫你）：流星雨在哪看'}).matched
  assert.equal(count('[23] 青禾：好的'),1)
  assert.equal(count('[23] 青禾：好的\n我去山頂看'),0)
  assert.equal(count('[23] 青禾：（回覆 甲那則「在哪看」）\n我去山頂看'),0)
  assert.equal(count('青禾：我去山頂看'),0)
})
