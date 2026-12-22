
import test from 'node:test'
import assert from 'node:assert/strict'
import {compareOrder,comparisonRow} from '../workbench/rsi-trial.js'
import {ownerEvent} from '../dsh-bridge/lib/callback.js'
import {EVENT_GAP} from '../dsh-bridge/lib/owner-event.js'

const now=1800000000000, room='qq:1', id='evt', sent=now-5*3600000, text='考試考砸了嗎'
const iso=at=>new Date(at).toISOString()
const event={topic:1,plan:1,analysis:1,draft:1,added:1,reason:0}
const mine={room,at:iso(sent),text,mine:true}, near={room,at:iso(sent-60000),speaker:'小青',text:'早'}
const later={room,at:iso(sent+3600000),speaker:'小青',text:'後來的話'}, renamed={room,place:'舊名',at:iso(sent-9*86400000),speaker:'小青',text:'以前的話'}

function detail(rows,over={}){
  const data={room,now,rows,rounds:[{at:sent-500,where:'group',batches:[id],writes:[{delivered:true,model:'甲',event}]}],
    outbox:[{room,at:iso(sent),text,replyBatch:id,replyPart:1}],receipts:[{id,part:1,at:sent+100,state:'accepted'}],queued:[{id,total:1,queued:1}],...over}
  return comparisonRow({id:'a',scope:'本群',model:'甲'},compareOrder(data).get('甲')).more
}

test('FR-28、FR-38：那段原話已輪替掉，仍按寄件匣原文和完整回執結算，反應另列',()=>{
  assert.match(detail([near,mine,later]),/字面接上 1.*無可核對反應 1。/)
  for(const rows of [[later],[renamed,later]]) assert.match(detail(rows),/字面接上 1.*無可核對反應 0，原話已輪替、只核對送達內容 1/)
})

test('FR-28、FR-38：不是輪替造成的缺漏、回執不全或整份紀錄讀不到，仍不結算',()=>{
  for(const [rows,over] of [[[near,later]],[[]],[[later],{receipts:[]}],[[later],{queued:[]}],[[later],{queued:[{id,total:2,queued:1}]}]]){
    const s=detail(rows,over)
    assert.match(s,/回執或段落未核對 1/)
    assert.doesNotMatch(s,/字面接上 1/)
  }
})

test('FR-38：提過同類的事但沒叫她、轉述或問句，和眼前衝突分開記',()=>{
  const gap=(...rows)=>ownerEvent(rows.map((text,i)=>({text,owner:1,at:now-(rows.length-i)*600000})),'晚晚 這下完了',now).gap
  for(const words of ['我去考試了','晚晚 我同學去考試了','晚晚 你覺得考試難嗎']) assert.equal(gap(words),EVENT_GAP.unsure,words)
  assert.equal(gap('晚晚 早安'),EVENT_GAP.absent)
  assert.equal(gap('晚晚 我去考試了','晚晚 考試取消了'),EVENT_GAP.withdrawn)
  assert.match(detail([mine],{rounds:[{at:sent-500,where:'group',batches:[id],writes:[{delivered:true,model:'甲',event:{topic:0,plan:0,analysis:0,draft:0,added:0,reason:1,gap:EVENT_GAP.unsure}}]}]}),/有提過但不能當來源 1，未分類 0/)
})

test('FR-28、FR-38：結算矛盾、早於寄件或多出回執段號，一律不能算事件或點歌命中',()=>{
  const q={id,total:1,queued:1,at:sent+50},ack={id,at:sent+100,part:1,state:'accepted'}
  const rounds=[{at:sent-500,where:'group',batches:[id],writes:[{model:'甲',delivered:true,event,songMemory:1}]}]
  for(const rows of [[mine,later],[later]]){
    for(const data of [{queued:[{...q,total:2},q]},{queued:[{...q,at:sent-1}]},
      {receipts:[ack,{...ack,part:2,state:'failed'}]},{receipts:[{...ack,at:sent-10}]}]){
      const s=detail(rows,{rounds,...data})
      assert.doesNotMatch(s,/字面接上 1|點歌進度/)
      assert.match(s,/回執或段落未核對 1/)
    }
  }
})

test('FR-38：同群同名還保留更早的訊息，中間缺一批不能當成輪替',()=>{
  for(const place of [undefined,'花園']){
    const row={room,place,at:iso(sent),text,replyBatch:id,replyPart:1}
    const prev={...near,place,at:iso(sent-11*60000)}
    const next={...later,place,at:iso(sent+60000)}
    const s=detail([prev,next],{outbox:[row]})
    assert.doesNotMatch(s,/原話已輪替|字面接上 1/)
    assert.match(s,/回執或段落未核對 1/)
  }
})

test('FR-28、FR-38：同文的另批送達即使時間重疊不能認領，也會排除對其他模型的糾正',()=>{
  const at=[sent,sent+10000,sent+11500],words=[text,text,'另一句回答']
  const rows=at.map((t,i)=>({...mine,at:iso(t),text:words[i]}))
  const data={room,now,rows,
    rounds:at.map((t,i)=>({at:t-1000,where:'group',batches:['b'+i],writes:[{model:i?'乙':'甲',delivered:true,event,songMemory:1}]})),
    outbox:rows.map((r,i)=>({...r,replyBatch:'b'+i,replyPart:1})),
    receipts:at.map((t,i)=>({id:'b'+i,part:1,at:t+100,state:'accepted'})),
    queued:at.map((t,i)=>({id:'b'+i,total:1,queued:1,at:t+50})),
    lessons:[{at:sent+15000,from:'group:'+room,her:text}]}
  const s=comparisonRow({id:'a',scope:'本群',model:'甲'},compareOrder(data).get('甲')).more
  assert.match(s,/有原話 1.*被糾正 0/)
  assert.match(s,/核對糾正 0/)
})

test('FR-38：群組寄件匣未附群名，使用當輪群名排除相同分區的中間缺漏',()=>{
  const place='花園'
  const rows=[{...near,place,at:iso(sent-11*60000)},{...later,place}]
  const rounds=[{at:sent-500,place,where:'group',batches:[id],writes:[{model:'甲',delivered:true,event}]}]
  assert.match(detail(rows,{rounds}),/回執或段落未核對 1/)
  assert.match(detail(rows),/回執或段落未核對 1/)
  assert.match(detail([{...near,place:'改名前',at:iso(sent-11*60000)},rows[1]],{rounds}),/原話已輪替/)
})

test('FR-38：同群另有未帶批號的同文時不把糾正算給唯一有批號的模型',()=>{
  const rounds=[{at:sent-500,where:'group',batches:[id],writes:[{model:'甲',delivered:true,event,songMemory:1}]}]
  const lessons=[{from:'group:'+room,her:text,at:sent+45000}]
  for(const extra of [{elsewhere:true},{viaSelf:true}]){
    const same={...mine,...extra,at:iso(sent+12000)}
    const result=detail([mine,same,later],{rounds,lessons})
    assert.match(result,/有原話 1.*被糾正 0/)
    assert.match(result,/核對糾正 0/)
    assert.match(detail([mine,{...same,room:'qq:99'},later],{rounds,lessons}),/有原話 1.*被糾正 1/)
  }
})

test('FR-38：共用帳號手打原始紀錄只有 viaSelf 時，也不能把同文糾正算給她',()=>{
  const rounds=[{at:sent-500,where:'group',batches:[id],writes:[{model:'甲',delivered:true,event,songMemory:1}]}]
  const lessons=[{from:'group:'+room,her:text,at:sent+45000}]
  const same={room,viaSelf:true,at:iso(sent+12000),text}
  assert.match(detail([mine,same,later],{rounds,lessons}),/有原話 1.*被糾正 0/)
  assert.match(detail([mine,{...same,at:iso(sent+60000)},later],{rounds,lessons}),/有原話 1.*被糾正 1/)
})
