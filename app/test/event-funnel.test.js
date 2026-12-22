
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import {ownerEvent,ownerRecentFact} from '../dsh-bridge/lib/callback.js'
import {maiRound} from '../dsh-bridge/lib/mai.js'
import {replyLines,replyMessages} from '../dsh-bridge/lib/mind.js'
import {compareOrder,comparisonRow} from '../workbench/rsi-trial.js'
import {twReady} from '../dsh-bridge/lib/tw.js'
await twReady
const now=1800000000000, room='qq:1', dir=path.join(os.tmpdir(),'ww862-fake-persona')
const frame=['小青：'+'昨天去買了好多茶葉'.repeat(8),...Array.from({length:12},(_,i)=>'小白：還有第'+i+'份')].join('\n')
const current='晚晚 這下完了', exam='晚晚 我去考試了'

async function draft({earlier='',speaker='星夢',history=[exam],visible='',learn=true}={}) {
  const rows=history.map((text,i)=>({owner:1,at:now-600000+i*2000,text}))
  const prior=earlier?'[6] '+speaker+'（QQ・花園）：'+earlier+'\n':''
  const chat=[visible,frame].filter(Boolean).join('\n')
  let record, calls=0
  await maiRound({group:true,dir,model:'gpt-6.3-astra',now:()=>now,kind:'user',heard:'星夢：'+current,
    text:prior+'[7] 星夢（QQ・花園）（叫你）：'+current,lessonPlace:room,tools:new Map(),inbox:[],
    hand:()=>[],handExtra:()=>[],chatLines:()=>chat,emit(){},
    ownerLine:(p,id)=>p===room&&(id==='7'||id==='6'&&speaker==='星夢')&&{text:id==='7'?current:earlier,at:now-(id==='7'?1000:2000)},
    ownerRecent:(place,view,before,extra)=>ownerRecentFact(rows,{now,visible:view,...extra}),
    ownerEvent:(place,before,target)=>ownerEvent(rows,target,now),eventStats:()=>learn,replyLines,
    frame:()=>({who:'星夢',target:current,chat,place:'花園',samples:[]}),
    speak:a=>replyMessages(dir,a),post:s=>s,record:r=>{record=r},
    ask:async ()=>({message:++calls===1?{tool_calls:[{id:'t1',type:'function',function:{name:'reply',
      arguments:JSON.stringify({msg_id:'7',chat_anlyze:'他說完了',reply_style:'簡短表達'})}}]}:{content:'嗯'}})})
  assert.equal(calls,2)
  return record.writes[0]
}

test('FR-38：同批較早的省略主題撤回也阻擋舊事，其他人同句不能替本人取消',async()=>{
  for(const earlier of ['取消了','延期了','改期了欸','不用考了','明天才考']){
    const w=await draft({earlier})
    assert.ok(!w.text.includes('我去考試了'),earlier)
    assert.equal(w.event.topic,0)
    assert.equal(w.event.added,0)
    assert.ok((await draft({earlier,speaker:'小青'})).text.includes('我去考試了'))
  }
  const off=await draft({earlier:'取消了',learn:false})
  assert.ok(!off.text.includes('我去考試了'))
  assert.equal(off.event,undefined)
  assert.equal((await draft({earlier:'好喔'})).event.added,1)
})

test('FR-38：新進度仍可接上，改天再考不再誤召回，保留明確結果',async()=>{
  for(const later of ['明天才考','改天再考','延到下週再考','改明天考了']){
    assert.ok(!(await draft({history:[exam,later]})).text.includes('我去考試了'),later)
    assert.ok(!(await draft({visible:'星夢：'+later})).text.includes('我去考試了'),later)
    const after=await draft({history:[exam,later,'晚晚 我考完了']})
    assert.ok(after.text.includes('我考完了'))
  }
  assert.ok((await draft({history:[exam,'晚晚 我考試沒過']})).text.includes('我考試沒過'))
})


function detail(writes,{received=true,age=700000,gap=3000}={}){
  const text='嗯'
  
  const when=i=>now-age+i*gap
  const ids=writes.map((_,i)=>'evt-'+i)
  const data={room,now,
    rounds:ids.map((id,i)=>({at:when(i),where:'group',batches:[id],writes:[{...writes[i],delivered:true,model:'甲'}]})),
    outbox:ids.map((id,i)=>({room,at:new Date(when(i)).toISOString(),text:text+i,replyBatch:id,replyPart:1})),
    rows:ids.map((_,i)=>({room,at:new Date(when(i)).toISOString(),text:text+i,mine:true})),
    receipts:received?ids.map((id,i)=>({id,at:when(i),part:1,state:'accepted'})):[],
    queued:ids.map(id=>({id,total:1,queued:1}))}
  return comparisonRow({id:'a',scope:'本群',model:'甲'},compareOrder(data).get('甲')).more
}

test('FR-28、FR-38：完整送達才對照找不到、歧義、撤回及前文衝突，不回推舊原因',async()=>{
  const writes=[await draft({history:[]}),await draft({history:[exam,'晚晚 我去上班了']}),
    await draft({history:[exam,'取消了']}),await draft({visible:'星夢：我去上班'}),
    await draft(),{event:{topic:0,plan:0,analysis:0,draft:0,added:0,reason:1}}]
  for (const w of writes) assert.ok(Object.values(w.event).every(Number.isInteger))
  const s=detail(writes)
  assert.match(s,/已送達滿十分鐘 6 批/)
  assert.match(s,/找不到 1.*歧義 1.*撤回 1.*前文衝突 1.*未分類 1/)
  assert.doesNotMatch(detail(writes,{received:false}),/找不到 1/)
  assert.doesNotMatch(detail(writes,{age:599999}),/找不到 1/)
})

test('FR-38：兩批同時送達，來源不唯一時不歸因',async()=>{
  const w=await draft()
  assert.doesNotMatch(detail([w,w],{gap:0}),/已送達滿十分鐘/)
})

test('FR-38：取消考試不能回頭拿舊工作補位，取消以後新報的進度仍可用',async()=>{
  const work='晚晚 我去上班了'
  const w=await draft({history:[work,exam,'晚晚 考試取消了']})
  assert.equal(w.event.topic,0)
  assert.equal(w.event.gap,3)
  assert.doesNotMatch(w.text,/我去上班了|我去考試了/)
  assert.match((await draft({history:[exam,'考試取消了',work]})).text,/我去上班了/)
  for (const later of ['改考明天','改三點考','時間改了','延一天','改到下週二再考','往後延兩天','改星期五','下個月才考']){
    for (const where of [{history:[exam,later]},{earlier:later},{visible:'星夢：'+later}]){
      assert.equal((await draft(where)).event.gap,3,later)
    }
  }
  for (const earlier of ['改天再聊','改明天去吃飯','我再考慮一下']) assert.equal((await draft({earlier})).event.added,1,earlier)
  for (const word of ['補考','重考']) assert.equal((await draft({history:['晚晚 我去'+word+'了']})).event.topic,1)
})

test('FR-28、FR-38：未核對、觀察中與同時多批各自列出，不計入結果',async()=>{
  const w=await draft()
  assert.match(detail([w],{received:false}),/回執或段落未核對 1/)
  assert.match(detail([w],{age:599999}),/事件送達.*觀察中 1/)
  assert.match(detail([w,w],{gap:0}),/同時多批無法歸屬 2/)
})

test('FR-38：排隊時間相隔三秒但成功回執在同一毫秒，兩批都不歸因',()=>{
  const ids=['先','後'], when=i=>now-700000+i*3000
  const event={topic:1,plan:1,analysis:1,draft:1,added:0,reason:0}
  const data={room,now,
    rounds:ids.map((id,i)=>({at:when(i),where:'group',batches:[id],writes:[{event,delivered:true,model:'甲'}]})),
    outbox:ids.map((id,i)=>({room,at:new Date(when(i)).toISOString(),text:'考試'+i,replyBatch:id,replyPart:1})),
    rows:ids.map((_,i)=>({room,at:new Date(when(i)).toISOString(),text:'考試'+i,mine:true})),
    receipts:ids.map(id=>({id,at:when(1),part:1,state:'accepted'})),
    queued:ids.map(id=>({id,total:1,queued:1}))}
  const s=comparisonRow({id:'a',scope:'本群',model:'甲'},compareOrder(data).get('甲')).more
  assert.match(s,/同時多批無法歸屬 2/)
  assert.doesNotMatch(s,/已送達滿十分鐘/)
})

test('FR-38：複合日期、時段和鐘點，以及補考／重考的撤回在三處都會阻擋舊考試',async()=>{
  for(const later of ['改到明天下午了','延到後天三點','改下週三下午兩點半','時間改到星期五早上八點',
    '晚晚 我沒補考','晚晚 我不重考了','晚晚 重考改明天了','晚晚 我考試改明天了','改成下星期二下午才補考']){
    for (const where of [{history:[exam,later]},{earlier:later},{visible:'星夢：'+later}]){
      const w=await draft(where)
      assert.equal(w.event.gap,3,later)
      assert.equal(w.event.added,0,later)
    }
  }
  for (const later of ['晚晚 我補考沒過','晚晚 我重考沒過']){
    const w=await draft({history:[exam,later]})
    assert.equal(w.event.topic,1)
    assert.ok(w.text.includes(later))
  }
})

test('FR-38：保留舊版簡寫、日期和語尾的改期判斷，省略主題也不能拿舊安排補位',async()=>{
  for (const later of ['又改到明天了','臨時改到明天','今天改到下午三點','已經改成明早了耶','延到月底',
    '改到12/25','延期到下週','改期到明天','順延到下個月','延後一個禮拜','順延一天','明天才要考','突然取消了']){
    for(const where of [{history:[exam,later]},{earlier:later},{visible:'星夢：'+later}]){
      const w=await draft(where)
      assert.equal(w.event.gap,3,later)
      assert.equal(w.event.added,0,later)
      assert.doesNotMatch(w.text,/我去考試了/,later)
    }
  }
})

test('FR-38：同批已交代新進度不把舊事換回來，也不記前文衝突，撤回仍單列',async()=>{
  const w=await draft({history:['晚晚 我去上班了'],earlier:'我去考試了',visible:'星夢：我去考試了'})
  assert.doesNotMatch(w.text,/我去上班了/)
  assert.equal(w.event,undefined)
  assert.equal((await draft({earlier:'取消了'})).event.gap,3)
})
