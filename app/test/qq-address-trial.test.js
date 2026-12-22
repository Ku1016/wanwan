
import test from 'node:test'
import assert from 'node:assert/strict'
import { compareOrder, comparisonRow } from '../workbench/rsi-trial.js'
import { reactions } from '../dsh-bridge/lib/qq-rsi.js'
import { twReady } from '../dsh-bridge/lib/tw.js'

await twReady
const room='qq:999999', now=Date.UTC(2026,11,20,6)
const iso=t=>new Date(t).toISOString()


function trial(targets) {
  const rows=[],rounds=[],outbox=[],receipts=[],queued=[]
  for(const [i,to] of targets.entries()){
    const id='r'+i, at=now-(targets.length-i+12)*60000, text='這是第'+i+'句原答', no=i+1
    rows.push({room,no,at:iso(at-2000),speaker:'收件甲',uid:'qq:123456',text:'這裡的問題',to})
    rows.push({room,mine:true,at:iso(at),text,replyNo:no})
    const w={model:'模型',delivered:true,mix:{room:2},rsi:{},text:'本群真人 「早安」→「早上好」\n本群真人 「午安」→「中午好」'}
    rounds.push({at,where:'group',writes:[w],batches:[id]})
    outbox.push({room,at:iso(at),text,replyBatch:id,replyPart:1})
    receipts.push({at:at+200,id,part:1,state:'accepted'})
    queued.push({id,queued:1,total:1})
    rows.push({room,at:iso(at+1000),speaker:'收件乙',uid:'qq:234567',to:{re:'self'},text:'（回覆 你那則「'+text+'」）\n你回錯人了'})
  }
  return {room,now,rows,rounds,outbox,receipts,queued}
}

test('FR-38：只把確實引用她的後續列為疑似對象糾正，名片、轉向、手打、未確認都不代替原作者',()=>{
  const {rows}=trial([{}])
  for (const to of [{},{re:'owner'},{re:'other'},{re:'typed',at:['self']},{re:'unconfirmed'},{re:'unknown'},{at:['self']}]){
    rows[2].to=to
    assert.deepEqual(reactions(rows,room,now),[])
  }
  rows[2].to={re:'self'}
  rows.push({...rows[2],text:rows[2].text.replace('回錯人','說錯')})
  assert.deepEqual(reactions(rows,room,now).map(x=>x.type),['對象'])
})

test('FR-28、FR-38：從已送達整批追到同群原訊息，指向混合另算，短答和前十六批也能追，輸出不帶識別資料',()=>{
  const input=trial([{re:'self'},{at:['self']},{re:'typed',at:['self']},{re:'owner'},{at:['owner']},
    {re:'other'},{at:['other']},{at:['owner','self']},{re:'unconfirmed'},{re:'other',at:['self']},{at:['all']},{},undefined])
  input.rows.push({...input.rows[0],room:'qq:2'})
  const original=JSON.stringify(input)
  const d=compareOrder(input).get('模型')
  const view=comparisonRow({scope:'測試群',model:'模型'},d)
  for(const [key,n] of Object.entries({self:2,owner:3,other:2,unknown:5,legacy:1})) {
    assert.equal(d.audience[key].batches,n)
    assert.equal(d.audience[key].observed,n)
    assert.equal(d.audience[key].mistaken,n)
  }
  for(const label of ['回汀晚','回星夢','回其他群友','對象不確定','舊資料未記','疑似被指出回錯人'])assert.ok(view.more.includes(label))
  assert.doesNotMatch(JSON.stringify(view),/收件甲|收件乙|qq:|原答|這裡的問題/)
  assert.equal(JSON.stringify(input),original)
})

test('FR-28：重號、未到、推定、觀察中和查不到來源分開，未送達與無法配對不得製造糾正',()=>{
  const x=trial(Array.from({length:7},()=>({re:'owner'})))
  x.rows.push({...x.rows[0]})
  x.receipts[1].state='retry'
  x.rows[7].inferred=true
  x.receipts[3].at=now-60000
  delete x.rows[13].replyNo
  x.rows[16].replyNo=999
  x.queued[6].total=2
  const d=compareOrder(x).get('模型')
  assert.equal(d.answers.missing,2)
  assert.equal(d.audience.owner.batches,1)
  assert.equal(d.audience.owner.observed,0)
  assert.equal(d.audience.owner.mistaken,0)
  assert.equal(d.audience.inferred.batches,1)
  assert.equal(d.audience.unlinked.batches,3)
})

test('FR-38：後續引用她又標記別人時不歸因，重複指正同一批也只列一次',()=>{
  const input=trial([{re:'self'}])
  const reply=input.rows[2]
  for(const at of [['all'],['other'],['self','owner']]){
    reply.to={re:'self',at}
    assert.deepEqual(reactions(input.rows,room,now),[])
    assert.equal(compareOrder(input).get('模型').audience.self.mistaken,0)
  }
  reply.to={re:'self',at:['self']}
  input.rows.push({...reply,at:iso(Date.parse(reply.at)+100),uid:'qq:777777'})
  assert.equal(compareOrder(input).get('模型').audience.self.mistaken,1)
})

test('FR-28、FR-38：多位群友列不確定，同編號分段或整批推定只算一次，不同原話分開核對',()=>{
  for(const [to,kind,expected] of [[{at:['other'],manyOthers:true},'same','unknown'],
    [{re:'other',at:['other'],manyOthers:true},'same','unknown'],[{re:'owner'},'same','owner'],
    [{re:'owner'},'inferred','inferred'],[{re:'owner'},'different','unknown']]){
    const x=trial([to]), first=x.rows[1], next=Date.parse(first.at)+400
    if(kind==='inferred')first.inferred=true
    if(kind==='different')x.rows.push({...x.rows[0],no:20,to:{re:'self'}})
    const second={...first,at:iso(next),text:'分開的第二段',replyNo:kind==='different'?20:first.replyNo}
    x.rows.push(second)
    x.outbox.push({...x.outbox[0],replyPart:2,at:second.at,text:second.text})
    x.receipts.push({...x.receipts[0],part:2,at:next+200})
    x.queued[0]={id:'r0',total:2,queued:2}
    const a=compareOrder(x).get('模型').audience
    assert.equal(a[expected].batches,1,kind)
    assert.equal(Object.values(a).reduce((n,g)=>n+g.batches,0),1)
  }
})

test('FR-28、FR-38：接話對照也列完整送達但沒示範指標的模型，停學後兩者都不列',async t=>{
  const fs=await import('node:fs'), path=await import('node:path'), os=await import('node:os')
  const {default:learn}=await import('../workbench/modules/learn.js')
  const {roomSnapshot}=await import('../src/providers/bridges.js')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-trial-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const ctx={bridgeDir:dir,homeDir:dir,now:()=>now}, id=room.slice(3), me='777777'
  const write=(file,data)=>fs.writeFileSync(path.join(dir,file),Array.isArray(data)?data.map(r=>JSON.stringify(r)).join('\n'):JSON.stringify(data))
  write('bridge-qq.json',{connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:'測試'}],now)})
  write('group.json',{places:{'QQ・測試':room}})
  const x=trial([{re:'owner'},{re:'other'}])
  for(const r of x.rounds)r.place='QQ・測試'
  x.rounds[0].writes[0].rsi={節奏:1,避開重複:1,接續:0,待核:0}
  x.rounds[1].writes=[{model:'無示範',delivered:true}]
  for(const [file,key] of [['context-group','rounds'],['group-log','rows'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']])write(file+'.jsonl',x[key])
  const page=()=>learn.detail(ctx,{k:'rows',view:'trial'})
  const a=await page()
  assert.equal(a.total,2)
  assert.doesNotMatch(JSON.stringify(a.rows),/qq:999999|收件甲|收件乙|這裡的問題|這是第/)
  assert.match(a.rows.find(r=>r.cells[1]==='無示範').more,/回其他群友\s+送達 1 批/)
  write('bridges.json',{qq:{noLearn:[id]}})
  assert.equal((await page()).total,0)
})
