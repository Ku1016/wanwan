
import test from 'node:test'
import assert from 'node:assert/strict'
import {ownerEvent} from '../dsh-bridge/lib/callback.js'
import {compareOrder,comparisonRow} from '../workbench/rsi-trial.js'
const now=1800000000000

const recall=(current,...updates)=>ownerEvent(['我去考試了',...updates].map((s,i)=>({at:now-300000+i*1000,owner:1,text:'晚晚 '+s})),current,now)

test('FR-38：已改期、取消或沒有去的行程不能重新補給短句，確定的新進度可取代舊話',()=>{
  for(const s of ['我沒去考試','考試改期了','我的考试延期了','我考試取消了','我不去考試了','我考試不考了','取消了','改到明天了','不用去了']) {
    assert.ok(!recall('完蛋了喵',s)?.line,s)
    assert.match(recall('完蛋了喵',s,'我考完了').line,/我考完了/)
  }
  assert.match(recall('這下完了','我考試沒過').line,/考試沒過/)
  for(const s of ['我沒去上班','我不去上課了','我看醫生改期了','我不出門了']){
    assert.ok(!ownerEvent([{at:now-5000,owner:1,text:'晚晚 '+s}],'搞砸了',now)?.line)
  }
})
test('FR-38：短句要有唯一事件，不把問句、第三人或引文當成進度',()=>{
  for(const s of ['這下完了','完了完了','完了，完了！','这下完蛋了喵']){
    assert.match(recall(s).line,/我去考試了/)
    assert.ok(!recall(s,'我要上班')?.line)
  }
  for(const s of ['你完了完了','這下完了嗎','他這下完了','「完了完了」','考試改期了','我沒去考試'])assert.ok(!recall(s)?.line,s)
})
test('FR-28、FR-38：按事件和末稿來源對照，同類問句和無同類詞的問句分列，沒有回執不計',()=>{
  const room='qq:111',at=now-700000,id='batch',iso=new Date(at).toISOString()
  
  const run=(draft,added,text,reason,ok=true)=>{
    const event={topic:1,plan:1,analysis:0,draft,added,reason}
    const data={room,now,rounds:[{at,where:'group',batches:[id],writes:[{delivered:true,model:'甲',event}]}],
      outbox:[{room,at:iso,text,replyBatch:id,replyPart:1}],rows:[{room,at:iso,text,mine:true}],
      receipts:ok?[{id,at,part:1,state:'accepted'}]:[],queued:[{id,total:1,queued:1}]}
    return comparisonRow({id,scope:'本群',model:'甲'},compareOrder(data).get('甲')).more
  }
  assert.match(run(1,1,'考完沒呀？',0),/考試 · 換入 1 批.*同類問句 1/)
  assert.match(run(1,0,'考完好好休息',0),/考試 · 原已可見 1 批.*同類問句 0/)
  assert.match(run(0,0,'搞砸什麼了？',3),/考試 · 未換入 1 批.*未提同類的問句 1/)
  assert.doesNotMatch(run(1,1,'考完沒呀？',0,false),/考試 · 換入/)
})

test('FR-38：改成明天、沒參加或沒去成即使沒有重述主題也會阻擋舊事',async()=>{
  const {conflictsWithEvent,eventCue}=await import('../dsh-bridge/lib/owner-event.js')
  for (const s of ['改成明天了','我没考试','我沒考試','我沒去成','不參加了','明天不考試了','我沒有參加']){
    assert.ok(!recall('這下完了',s)?.line,s)
    assert.ok(conflictsWithEvent('星夢：'+s,eventCue('這下完了'),'我去考試了'),s)
  }
  assert.match(recall('完了完了','我考試沒過').line,/考試沒過/)
})

test('FR-38：撤回即使帶語氣詞也在檢索和可見前文同步失效，保留確實參加的結果',async()=>{
  const {conflictsWithEvent,eventCue}=await import('../dsh-bridge/lib/owner-event.js')
  for(const s of ['取消了欸','取消了耶','取消了呀','取消了嗚嗚','取消了哈哈','不去了唉','改期了欸','不用考了','沒考成','延到明天了','考試延到明天了','考試沒考成','考試不用考了']){
    assert.ok(!recall('這下完了',s)?.line,s)
    assert.ok(conflictsWithEvent('星夢：'+s,eventCue('這下完了'),'我去考試了'),s)
  }
  for(const s of ['我考試沒過','考試沒考好','我考完了','我考完沒去吃飯']){
    assert.ok(recall('這下完了',s)?.line.includes(s),s)
  }
})
