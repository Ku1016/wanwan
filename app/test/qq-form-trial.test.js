
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { responseForms, formRow } from '../workbench/rsi-trial.js'
import { twReady } from '../dsh-bridge/lib/tw.js'
import { roomSnapshot } from '../src/providers/bridges.js'
import learn from '../workbench/modules/learn.js'
await twReady
const now=Date.UTC(2026,11,21,5), room='qq:900009', model='規劃甲', scope='測試小屋'
const iso=t=>new Date(t).toISOString()


function sample(kinds) {
  const x={room,now,rounds:[],outbox:[],receipts:[],queued:[],rows:[]}
  for(const [i,kind] of kinds.entries()) {
    const id='b'+i,at=now-(kinds.length-i)*720000, text='合成原句第'+i+'號'
    const parts=kind==='solo'?[]:[{text}]
    if(kind!=='text')parts.push({text:'',face:{no:i+1,hash:(i+1000).toString(16).padStart(16,'0')},after:kind==='mixed'})
    x.rounds.push({at,where:'group',place:scope,model,heard:['甲：（戳了戳你）','甲：去哪？','甲：開飯',''][i%4],batches:[id],
      writes:kind==='solo'?[]:[{delivered:true,model:'寫稿乙'}]})
    x.queued.push({id,queued:parts.length,total:parts.length})
    for(const [j,p] of parts.entries()) {
      const time=at+100*j
      x.outbox.push({...p,room,at:iso(time),replyBatch:id,replyPart:j+1})
      x.receipts.push({at:time+50,id,part:j+1,state:'accepted'})
      x.rows.push({at:iso(time),room,text:p.face?'[表情包：測試貓咪]':text,mine:true,part:!!j})
    }
  }
  return x
}


function quote(t,words='[表情包]',extra={}) {
  return {room,at:iso(t),uid:'qq:123456',speaker:'小江',to:{re:'self'},text:'（回覆 你那則「'+words+'」）\n你回錯人了',...extra}
}
const result=x=>responseForms(x).get(model)
const show=x=>formRow({id:'x',scope,model},result(x))

test('FR-28、FR-38：五批按規劃模型分成一、二、二，文字和圖都被引用只算一批',()=>{
  const x=sample(['text','mixed','solo','mixed','solo'])
  const t=x.rounds[1].at+2000
  x.rows.push(quote(t),quote(t+1,x.outbox[1].text),quote(x.rounds[2].at+3000))
  x.lessons=[{from:'group:'+room,at:t+100,her:x.outbox[1].text}]
  const before=JSON.stringify(x),s=result(x)
  assert.deepEqual([s.text.n,s.mixed.n,s.solo.n,s.other,s.missing],[1,2,2,0,0])
  assert.deepEqual([s.mixed.quoted,s.mixed.objection,s.mixed.corrected,s.solo.quoted,s.solo.objection],[1,1,1,1,1])
  assert.deepEqual(s.context,{poke:2,question:1,chat:1,self:1,unknown:0})
  const row=show(x)
  assert.deepEqual(row.cells.slice(0,5),[scope,model,'1','2','2'])
  assert.doesNotMatch(JSON.stringify(row),/合成原句|小江|qq:|123456|測試貓咪|00000000000003|寫稿乙|%/)
  assert.equal(before,JSON.stringify(x))
})

test('FR-28、FR-38：工具圖、別群、未核實、共用帳號和機器人不能製造貼圖回饋',()=>{
  for(const extra of [{room:'qq:7'},{to:{re:'typed'}},{to:{re:'unknown'}},{to:{re:'self',at:['other']}},{to:undefined},
    {bot:true},{quotedAccount:true},{viaSelf:true},{voice:true},{uid:''},{mine:true}]){
    const x=sample(['solo'])
    x.rows.push(quote(x.rounds[0].at+2000,'[表情包]',extra))
    assert.equal(result(x).solo.quoted,0)
  }
  const x=sample(['solo']),t=x.rounds[0].at
  x.rows.push(quote(t+4000,'[圖片]'))
  assert.equal(result(x).solo.objection,1)
  x.rows.push({room,at:iso(t+3000),mine:true,elsewhere:true,text:'[圖片]'})
  assert.equal(result(x).solo.quoted,0)
  assert.equal(result(x).ambiguous,1)
})

test('FR-28、FR-38：完整回執可比文字和圖，缺群聊紀錄不算已觀察，分群且不看收藏號',()=>{
  const x=sample([...Array(16).fill('mixed'),'text','solo'])
  x.rows=[]
  x.outbox.at(-2).text=x.outbox[0].text+'！'
  x.outbox.at(-1).face.hash=x.outbox[1].face.hash
  x.rounds.at(-1).model='另一個腦'
  const m=responseForms(x),s=m.get(model)
  assert.deepEqual([s.text.words,s.text.repeat,s.mixed.images,s.mixed.observed,s.mixed.noLog],[1,1,0,0,16])
  const solo=m.get('另一個腦').solo
  assert.deepEqual([solo.images,solo.reused,solo.noLog,solo.observed],[1,1,1,0])
  assert.match(show(x).more,/文字重複 1\/1/)
  x.outbox.at(-1).face={...x.outbox[1].face,hash:'9999999999999999'}
  assert.equal(responseForms(x).get('另一個腦').solo.reused,0)
})

test('FR-28、FR-38：缺件、失敗、重號和跨群批號不計入可比較回覆，重試看最後狀態',()=>{
  for(const edit of [x=>x.queued.pop(),x=>x.queued[0].queued--,x=>x.receipts.pop(),x=>x.receipts[1].state='failed',
    x=>x.outbox[0].replyPart=2,x=>x.receipts[1].at=now+1,x=>x.rounds.push({...x.rounds[0]}),
    x=>x.outbox.push({...x.outbox[1],room:'qq:7'}),x=>x.receipts.push({...x.receipts[0],state:'retry'})]){
    const x=sample(['mixed'])
    edit(x)
    const s=result(x)
    assert.equal(s.mixed.n,0)
    assert.equal(s.missing,1)
  }
  const x=sample(['mixed'])
  x.receipts.unshift({...x.receipts[0],state:'retry'})
  x.receipts[1].at-=20
  x.receipts[2].at=now-500
  x.rows.push(quote(now-300))
  const s=result(x)
  assert.deepEqual([s.mixed.n,s.mixed.pending,s.mixed.observed,s.mixed.quoted],[1,1,0,0])
})

test('FR-28、FR-38：滿三十四批才顯示回饋比例，未發言和其他媒體分開列',()=>{
  for(const n of [33,34]){
    const x=sample([...Array(n).fill('text'),'text'])
    x.outbox.at(-1).audio='test.mp3'
    x.rounds.push({at:now-1,where:'group',room,model,silent:true,heard:'甲：嗯'})
    const s=result(x)
    assert.deepEqual([s.text.n,s.other,s.silent],[n,1,1])
    assert.equal(show(x).more.includes('%'),n===34)
    assert.doesNotMatch(show(x).more,/較好|負評 [1-9]/)
  }
})

test('FR-28、FR-38：工作台只發過圖也看得到，沒有交付稿的模型不混入原對照，停學立即隱藏',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-forms-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const ctx={bridgeDir:dir,homeDir:dir,now:()=>now},id=room.slice(3),me='777777'
  const write=(f,data)=>fs.writeFileSync(path.join(dir,f),Array.isArray(data)?data.map(x=>JSON.stringify(x)).join('\n'):JSON.stringify(data))
  write('bridge-qq.json',{connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:scope}],now)})
  const x=sample(['solo'])
  for(const [file,key] of [['context-group','rounds'],['group-log','rows'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']])write(file+'.jsonl',x[key])
  const page=view=>learn.detail(ctx,{k:'rows',view})
  assert.equal((await page('trial')).total,0)
  const view=await page('forms')
  assert.equal(view.total,1)
  assert.deepEqual(view.rows[0].cells.slice(1,5),[model,'0','0','1'])
  assert.doesNotMatch(JSON.stringify(view.rows),/qq:900009|測試貓咪/)
  write('bridges.json',{qq:{noLearn:[id]}})
  assert.equal((await page('forms')).total,0)
})

test('FR-28、FR-38：同批號另有不同群的規劃、時間倒置或不完整的整批，不產生回饋',()=>{
  for(const edit of [
    x=>x.rounds.push({...x.rounds[0],room:'qq:555555'}),
    x=>x.rounds[0].at=x.receipts[0].at+100,
    x=>x.queued[0].at=now+1,
    x=>x.outbox[0].after=true,
    x=>x.receipts[0].at=Date.parse(x.outbox[0].at)-1
  ]){
    const x=sample(['solo'])
    edit(x)
    assert.equal(result(x).missing,1)
    assert.equal(result(x).solo.observed,0)
  }
})

test('FR-28、FR-38：未到觀察期、只有圖片回執、圖已輪替或另一張還在，都不憑引用猜回饋',()=>{
  const x=sample(['solo','solo'])
  const t=x.rounds[1].at
  x.rows.push(quote(t+100))
  x.rows[0].at=iso(t-20000)
  x.outbox[0].at=x.rows[0].at
  x.receipts[0].at=t-19950
  x.rounds[0].at=t-20100
  assert.equal(result(x).solo.quoted,0)
  x.rows.splice(1,1)
  assert.equal(result(x).solo.noLog,1)
  assert.equal(result(x).solo.quoted,0)
})

test('FR-28、FR-38：未發言不靠同名猜群，離開後回應方式也不再列出',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-forms-left-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const ctx={bridgeDir:dir,homeDir:dir,now:()=>now},id=room.slice(3),me='777777'
  const write=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value))
  write('bridge-qq.json',{connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:scope}],now)})
  write('context-group.jsonl',{where:'group',place:'QQ・'+scope,model,at:now-50,silent:true})
  const page=()=>learn.detail(ctx,{k:'rows',view:'forms'})
  assert.equal((await page()).rows[0].cells[5],'1')
  write('bridge-qq.json',{connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:scope},{id:'999111',name:scope}],now)})
  assert.equal((await page()).total,0)
  write('context-group.jsonl',{where:'group',room,place:'QQ・'+scope,model,at:now-50,silent:true})
  assert.equal((await page()).total,1)
  assert.doesNotMatch(JSON.stringify((await page()).rows),/900009/)
  write('bridge-qq.json',{connected:true,me,picked:[],...roomSnapshot(null,me,[],now,[id])})
  assert.equal((await page()).total,0)
})

test('FR-28、FR-38：同群工具成功送圖即使沒有群原話，也會排除貼圖歸屬，其他群與送前登記不干擾',async t=>{
  const x=sample(['solo']),at=x.rounds[0].at
  x.rows.push(quote(at+2000))
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-tool-photos-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const id=room.slice(3),me='777777',ctx={bridgeDir:dir,homeDir:dir,now:()=>now}
  fs.writeFileSync(path.join(dir,'bridge-qq.json'),JSON.stringify({connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:scope}],now)}))
  for(const [file,key] of [['context-group','rounds'],['group-log','rows'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']]){
    fs.writeFileSync(path.join(dir,file+'.jsonl'),x[key].map(r=>JSON.stringify(r)).join('\n'))
  }
  const file=path.join(dir,'qq-tool-photos.jsonl')
  const page=()=>learn.detail(ctx,{k:'rows',view:'forms'})
  const other={at:at+900,room:'qq:111111',id:'74',hash:'1234567890abcdef'}
  fs.writeFileSync(file,[other,{at:at+910,room},{...other,room,at:at-600001}].map(a=>JSON.stringify(a)).join('\n'))
  const before=await page()
  assert.match(before.rows[0].more,/真人引用 1\/1，疑似誤會 1\/1/)
  fs.appendFileSync(file,'\n'+JSON.stringify({...other,room}))
  const after=await page()
  assert.match(after.rows[0].more,/真人引用 0\/1，疑似誤會 0\/1/)
  assert.notEqual(after.ver,before.ver)
})

test('FR-38：原話已輪替的同文寄件只能排除糾正歸屬，不得讓另一批領走糾正',()=>{
  const x=sample(['text','text']), t=x.rounds[1].at
  x.rounds[0].at=t-30000
  x.receipts[0].at=t-29900
  x.outbox[0].at=iso(t-30000)
  x.outbox[0].text=x.outbox[1].text
  x.rows.shift()
  x.lessons=[{at:t+5000,from:'group:'+room,her:x.outbox[1].text}]
  assert.equal(result(x).text.corrected,0)
  x.lessons[0].at=t+585000
  assert.equal(result(x).text.corrected,1)
})

test('FR-38：共用帳號手打反駁不會撤銷真正的接續，真人更正仍優先',()=>{
  const x=sample(['text']),at=x.rounds[0].at
  const words='月亮也要打卡'
  x.rows[0].replyNo=1
  x.outbox[0].text=x.rows[0].text=words
  x.rows.unshift({room,at:iso(at-3000),no:1,speaker:'青禾',uid:'qq:91',text:'冰箱空空的'})
  x.rows.push(quote(at+2000,words,{text:'（回覆 你那則「月亮也要打卡」）\n打卡要付加班費'}))
  assert.equal(result(x).text.joined,1)
  x.rows.push(quote(at+3000,words,{viaSelf:true,uid:'qq:92'}))
  assert.equal(result(x).text.joined,1)
  x.rows.push(quote(at+4000,words))
  assert.equal(result(x).text.joined,0)
})

test('FR-28、FR-38：結算矛盾、段號超界或結算早於最後寄件時不可算成功',()=>{
  for(const edit of [
    x=>x.queued.unshift({...x.queued[0],total:3}),
    x=>x.queued.push({...x.queued[0],total:3}),
    x=>x.receipts.push({...x.receipts[1],part:3}),
    x=>x.queued[0].at=x.rounds[0].at+1
  ]){
    const x=sample(['mixed'])
    edit(x)
    assert.equal(result(x).missing,1)
  }
})

test('FR-28、FR-38：有引文但舊檔沒有對象標記時另列，不推論沒人引用',()=>{
  const x=sample(Array(34).fill('text'))
  for(const [i,r] of x.rounds.entries())x.rows.push(quote(r.at+700,x.outbox[i].text,{to:undefined}))
  const s=result(x)
  assert.deepEqual([s.text.legacy,s.text.quoted,s.text.objection],[34,0,0])
  assert.match(show(x).more,/舊引文缺對象標記 34/)
  assert.doesNotMatch(show(x).more,/真人引用 0\.0%/)
  x.rows.push(quote(x.rounds[0].at+800,x.outbox[0].text))
  assert.match(show(x).more,/真人引用 1\/1/)
})

test('FR-28、FR-38：已接受但缺結算與原話的前一張圖只能排除歧義，不能讓後一張領到引用',()=>{
  const x=sample(['solo','solo'])
  const t=x.rounds[1].at
  x.rounds[0].at=t-30000
  x.outbox[0].at=iso(t-30000)
  x.receipts[0].at=t-29900
  x.queued.shift()
  x.rows.shift()
  x.rows.push(quote(t+5000))
  const s=result(x)
  assert.deepEqual([s.solo.n,s.missing,s.solo.quoted,s.ambiguous],[1,1,0,1])
  x.receipts[0].state='failed'
  assert.equal(result(x).solo.quoted,1)
})
