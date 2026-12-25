
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { responseForms, formRow, comparisonRow } from '../workbench/rsi-trial.js'
import { twReady } from '../dsh-bridge/lib/tw.js'
import { roomSnapshot } from '../src/providers/bridges.js'
import learn, { freshResults, keepResults, RESULTS } from '../workbench/modules/learn.js'
import { createResultKeeper } from '../dsh-bridge/lib/result-keeper.js'
import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js'
import { PER_BRAIN } from '../dsh-bridge/lib/settings.js'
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


function ledgerDir(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-results-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const id=room.slice(3),me='777777',ctx={bridgeDir:dir,homeDir:dir,now:()=>now}
  const write=(f,data)=>fs.writeFileSync(path.join(dir,f),typeof data==='string'?data:Array.isArray(data)?data.map(r=>JSON.stringify(r)+'\n').join(''):JSON.stringify(data))
  write('bridge-qq.json',{connected:true,me,picked:[id],...roomSnapshot(null,me,[{id,name:scope}],now)})
  const x=sample(Array(20).fill('text'))
  for(const [i,r] of x.rounds.entries())r.writes[0]={delivered:true,model:'寫稿乙',mix:{room:2},rsi:{節奏:4,接續:i%2,說明:'這是字不能存',小江來了:3,同類提位:0},
    text:'本群真人 「開飯了」→「'+(i===17?'只有這次的':'每次都放的')+'」\n本群真人 「下雨了」→「第'+i+'句新的」'}
  x.rows.push(quote(x.rounds[17].at+2000,x.outbox[17].text),quote(x.rounds[18].at+2000,x.outbox[18].text,{bot:true,uid:'qq:91',speaker:'小機'}))
  for(const [file,key] of [['context-group','rounds'],['group-log','rows'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']])write(file+'.jsonl',x[key])
  return {dir,id,ctx,write,x}
}

test('FR-28、FR-38：結果帳本每批只存一列數字，沒滿二十分鐘的下次再存，原話輪替後對照頁仍算得到',async t=>{
  const {ctx,write,x}=ledgerDir(t)
  const rows=freshResults(ctx)
  assert.deepEqual(rows.map(r=>r.id),x.rounds.slice(0,19).map(r=>r.batches[0]))
  assert.deepEqual(rows.slice(15).map(r=>[r.swap,r.first,r.after,r.quoted]),[[undefined,undefined,undefined,0],[1,1,0,0],[0,0,0,1],[1,1,0,0]])
  assert.deepEqual([rows[17].model,rows[17].kind,rows[17].rsi],['寫稿乙','text',{節奏:4,接續:1,同類提位:0}]) 
  assert.doesNotMatch(JSON.stringify(rows),/合成原句|小江|123456|不能存|每次都放|開飯|測試小屋/)
  assert.deepEqual(freshResults({...ctx,now:()=>now+600_000}).map(r=>r.id),x.rounds.map(r=>r.batches[0]))
  write(RESULTS.file,[...rows,{...rows[0],id:'z0',model:'沒有對調結果的'}])
  write('group-log.jsonl',[])
  const [row]=(await learn.detail(ctx,{k:'rows',view:'trial'})).rows
  assert.match(row.more,/現行稿已觀察 0 輪/)
  const saved=/結果帳本從 2026-12-21 起存了 3 批.*可確認被真人引用的比例，維持組 100\.0%（1\/1）.*對調組 0\.0%（0\/2）/
  assert.match(row.more,saved)
  assert.equal(row.cells.at(-1),'樣本不足')
  
  write('context-group.jsonl',[])
  const after=(await learn.detail(ctx,{k:'rows',view:'trial'})).rows
  assert.deepEqual(after.map(r=>r.cells.slice(0,2)),[row.cells.slice(0,2)])
  assert.match(after[0].more,saved)
  write('bridges.json',{qq:{noLearn:[room.slice(3)]}})
  assert.deepEqual((await learn.detail(ctx,{k:'rows',view:'trial'})).rows,[])
})

test('FR-28、FR-38：結果帳本照群和寫稿模型分開，沒有帳本時對照頁一字不變',()=>{
  const x={id:'x',scope,model}, kept=[{at:now,swap:0,quoted:1,uncertain:0},{at:now,swap:0,quoted:0,uncertain:1},{at:now,swap:1,quoted:0,uncertain:0}]
  assert.equal(comparisonRow(x).more,comparisonRow(x,undefined,[]).more)
  assert.doesNotMatch(comparisonRow(x).more,/結果帳本/)
  assert.match(comparisonRow(x,undefined,kept).more,/結果帳本從 2026-12-21 起存了 3 批.*維持組 50\.0%（1\/2）.*對調組 0\.0%（0\/1）.*對調組減維持組/)
  assert.match(comparisonRow(x,undefined,kept).more,/其中 1 批有分不出是哪一則的引用，那些引用沒有算進去。對調是事後換算，沒有真的那樣交付過/)
})

test('FR-28、FR-38：開關或停學名單讀不到、讀不懂就不寫帳本並說出原因，開關關著和停學的群也不寫，都准了才寫，重跑不重複',t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file)
  const open={qq:{known:[id]}}
  assert.throws(()=>keepResults(ctx),/bridges\.json 讀不到（ENOENT）/)
  for(const text of ['','{"qq":{"noLearn":["876','null','[]','{}','{"qq":null}','{"qq":true}','{"qq":[]}','{"qq":"876123"}',
    ...['"876123"','null','true','{}','[null]','[["876123"]]','["花園"]','[""]'].map(v=>'{"qq":{"noLearn":'+v+'}}')]){
    write('bridges.json',text)
    assert.throws(()=>keepResults(ctx),/bridges\.json (讀不懂|沒有可核對的停學名單)$/,text)
  }
  write('bridges.json',{qq:{noLearn:[Number(id)]}})
  assert.equal(keepResults(ctx),0)
  write('bridges.json',open)
  for(const off of ['mech:learn','mech:qqrsi']){ write('switches.json',{off:[off]}); assert.equal(keepResults(ctx),0,off) }
  assert.ok(!PER_BRAIN.includes('mech:learn') && !PER_BRAIN.includes('mech:qqrsi')) 
  for(const text of ['{"off":["mech:lea','null','{}','{"off":"mech:learn"}','{"off":[["mech:learn"]]}']){ write('switches.json',text); assert.throws(()=>keepResults(ctx),/switches\.json (讀不懂|沒有可核對的開關)$/,text) }
  assert.ok(!fs.existsSync(ledger))
  fs.rmSync(path.join(dir,'switches.json')) 
  assert.equal(keepResults(ctx),19)
  const saved=fs.readFileSync(ledger,'utf8')
  assert.equal(saved.trim().split('\n').length,19)
  assert.equal(keepResults(ctx),0)
  assert.equal(fs.readFileSync(ledger,'utf8'),saved)
  assert.deepEqual(fs.readdirSync(dir).filter(f=>f.endsWith('.tmp')),[])
})

test('FR-28、FR-38：開關關著或停學時，不管哪一次讀設定剛好失敗，帳本都不會多一列',t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file), real=fs.readFileSync
  let left=Infinity, hit=0
  t.mock.method(fs,'readFileSync',(f,...a)=>{
    if(/(?:switches|bridges)\.json$/.test(String(f)) && --left===0){ hit++; throw Object.assign(new Error('EBUSY'),{code:'EBUSY'}) }
    return real(f,...a)
  })
  for(const [off,noLearn] of [[['mech:learn'],[]],[['mech:qqrsi'],[]],[[],[id]]]){
    write('switches.json',{off}); write('bridges.json',{qq:{known:[id],noLearn}})
    for(let k=1;k<=12;k++){ left=k; try { assert.equal(keepResults(ctx),0) } catch(err) { assert.match(err.message,/讀不到（EBUSY）$/) } }
    assert.ok(!fs.existsSync(ledger))
  }
  assert.ok(hit>=6)
  
  write('switches.json',{off:[]}); write('bridges.json',{qq:{known:[id]}})
  t.mock.restoreAll()
  let reads=0, then=()=>{ throw Object.assign(new Error('ENOENT'),{code:'ENOENT'}) }
  t.mock.method(fs,'readFileSync',(f,...a)=>String(f).endsWith('switches.json') && ++reads===2 ? then() : real(f,...a))
  assert.throws(()=>keepResults(ctx),/switches\.json 讀不到（ENOENT）$/)
  reads=0; then=()=>'{"off":["mech:learn"]}'
  assert.equal(keepResults(ctx),0)
  assert.equal(reads,2)
  assert.ok(!fs.existsSync(ledger))
  assert.equal(keepResults(ctx),19)
})

test('FR-28、FR-38：帳本只往後加：舊帳本只讀一次，同一批只認先存的那列，讀不懂的列留在原位，檔尾沒換行先補上',async t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file), real=fs.readFileSync, keep=RESULTS.keep
  t.after(()=>{ RESULTS.keep=keep })
  write('bridges.json',{qq:{known:[id]}})
  const read=()=>real(ledger,'utf8'), lines=()=>read().split('\n').filter(Boolean)
  assert.equal(keepResults(ctx),19)
  const all=freshResults(ctx), saved=read()
  
  let reads=0, bad=2
  const busy=t.mock.method(fs,'readFileSync',(f,...a)=>{
    if(String(f).endsWith(RESULTS.file) && ++reads===bad) throw Object.assign(new Error('EBUSY'),{code:'EBUSY'})
    return real(f,...a)
  })
  assert.equal(keepResults(ctx),0)
  reads=0; bad=1
  assert.throws(()=>keepResults(ctx),/rsi-results\.jsonl 讀不到（EBUSY）$/)
  busy.mock.restore()
  assert.equal(read(),saved)
  
  const old=[{...all[17],quoted:7},all[18],all[18]].map(r=>JSON.stringify(r)+'\n').join('')
  write(RESULTS.file,old)
  assert.equal(keepResults(ctx),17)
  assert.ok(read().startsWith(old))
  assert.deepEqual(lines().slice(3).map(l=>JSON.parse(l).id),all.slice(0,17).map(r=>r.id))
  assert.equal(keepResults(ctx),0)
  assert.equal(lines().length,20)
  
  const more=async()=>(await learn.detail(ctx,{k:'rows',view:'trial'})).rows[0].more
  assert.match(await more(),/結果帳本從 2026-12-21 起存了 3 批/) 
  
  write(RESULTS.file,[{...all[17],quoted:1},{...all[17],quoted:0}])
  assert.match(await more(),/存了 1 批.*維持組 100\.0%（1\/1）/)
  write(RESULTS.file,old+saved)
  RESULTS.keep=1
  fs.appendFileSync(ledger,'\n') 
  assert.match(await more(),/結果帳本從 2026-12-21 起存了 1 批/)
  RESULTS.keep=keep
  
  for(const line of ['{"id":"b1','null','{"at":1}','{"id":"b1"}']){
    write(RESULTS.file,old+line+'\n')
    assert.equal(keepResults(ctx),17,line)
    assert.ok(read().startsWith(old+line+'\n'),line)
    assert.equal(lines().length,3+1+17,line)
  }
  
  write(RESULTS.file,old+'{"id":"b1","at":')
  assert.equal(keepResults(ctx),17)
  assert.ok(read().startsWith(old+'{"id":"b1","at":\n{"id":"b0"'))
  assert.deepEqual(fs.readdirSync(dir).filter(f=>f.endsWith('.tmp')),[])
})

test('FR-28、FR-38：一輪交付好幾稿時，對不上哪一稿是哪一批，接話數字留空，不拿最後一稿頂；幾個群一起存時照時間排',t=>{
  const {dir,id,ctx,write,x}=ledgerDir(t), ledger=path.join(dir,RESULTS.file)
  const rounds=structuredClone(x.rounds), [a,b]=rounds.splice(4,2)
  const two=(model)=>[...rounds,{...a,batches:[...a.batches,...b.batches],writes:[a.writes[0],{...b.writes[0],model}]}]
  for(const [model,want] of [['寫稿乙','寫稿乙'],['寫稿丙','未記錄']]){
    write('context-group.jsonl',two(model))
    assert.deepEqual(freshResults(ctx).filter(r=>['b4','b5'].includes(r.id)).map(r=>[r.model,r.rsi]),[[want,{}],[want,{}]])
  }
  
  for(const r of [{...a,batches:[...a.batches,...b.batches]},{...a,writes:[...a.writes,...b.writes]}]){
    write('context-group.jsonl',[...rounds,r])
    assert.deepEqual(freshResults(ctx).find(r=>r.id==='b4').rsi,{})
  }
  write('context-group.jsonl',[...rounds,a])
  assert.notDeepEqual(freshResults(ctx).find(r=>r.id==='b4').rsi,{})
  
  const swap=()=>freshResults(ctx).filter(r=>['b17','b18'].includes(r.id)).map(r=>[r.swap,r.first,r.after])
  const last=x.rounds.slice(0,17), [c,d]=x.rounds.slice(17,19)
  write('context-group.jsonl',[...last,c,d])
  assert.deepEqual(swap(),[[0,0,0],[1,1,0]])
  const both={...c,batches:[...c.batches,...d.batches]}
  for(const r of [both,{...both,writes:[{...c.writes[0],rsi:undefined},...d.writes]}]){
    write('context-group.jsonl',[...last,r])
    assert.deepEqual(swap(),[[undefined,undefined,undefined],[undefined,undefined,undefined]])
  }
  
  const later=JSON.parse(JSON.stringify(x).replaceAll(id,'876124').replace(/"b(\d+)"/g,'"c$1"').replace(/"2026-[^"]+Z"/g,s=>JSON.stringify(iso(Date.parse(JSON.parse(s))+360_000))))
  for(const r of [...later.rounds,...later.receipts]) r.at+=360_000
  for(const r of later.rounds) r.place='測試小店'
  write('bridge-qq.json',{connected:true,me:'777777',picked:[id,'876124'],...roomSnapshot(null,'777777',[{id,name:scope},{id:'876124',name:'測試小店'}],now)})
  for(const [file,key] of [['context-group','rounds'],['group-log','rows'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']])write(file+'.jsonl',[...x[key],...later[key]])
  write('bridges.json',{qq:{known:[id,'876124']}})
  assert.ok(keepResults(ctx)>30)
  const saved=fs.readFileSync(ledger,'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.deepEqual(saved.slice(0,4).map(r=>r.id),['b0','c0','b1','c1'])
  assert.deepEqual(saved.map(r=>r.at),saved.map(r=>r.at).toSorted((p,q)=>p-q))
})

test('FR-28、FR-38：算到一半才停學的群不寫，一開始停學、算到一半才恢復的也不寫；舊帳本讀不到就停，既有的列原封不動',t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file), real=fs.readFileSync
  write('bridges.json',{qq:{known:[id]}})
  write(RESULTS.file,[{id:'old1',at:1},{id:'old2',at:2}])
  const before=real(ledger,'utf8')
  
  let reads=0, counted=false, when=()=>false
  const mock=t.mock.method(fs,'readFileSync',(f,...a)=>{
    if(String(f).endsWith('qq-receipts.jsonl')) counted=true
    return String(f).endsWith('bridges.json') && when(++reads) ? JSON.stringify({qq:{noLearn:[id]}}) : real(f,...a)
  })
  for(const [name,rule] of [['算完才停學',()=>counted],['只有第一次是停學的',k=>k===1],['只有開始算的那一次是停學的',k=>k===2]]){
    reads=0; counted=false; when=rule
    assert.equal(keepResults(ctx),0,name)
    assert.ok(reads>=3,name) 
    assert.equal(real(ledger,'utf8'),before,name)
  }
  when=()=>false
  assert.equal(keepResults(ctx),19)
  mock.mock.restore()
  assert.ok(real(ledger,'utf8').startsWith(before))
  assert.deepEqual(real(ledger,'utf8').trim().split('\n').map(l=>JSON.parse(l).id),['old1','old2',...Array.from({length:19},(_,i)=>'b'+i)])
  fs.rmSync(ledger); fs.mkdirSync(ledger)
  assert.throws(()=>keepResults(ctx),/rsi-results\.jsonl 讀不到（EISDIR）/)
})

test('FR-28、FR-38：來源的紀錄有一份讀不到、讀的時候正在被改寫，或往來的資料庫開不了，這一次整個不存；讀得齊了才存',t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file), real=fs.readFileSync
  write('bridges.json',{qq:{known:[id]}})
  const busy=()=>{ throw Object.assign(new Error('EBUSY'),{code:'EBUSY'}) }
  
  for(const name of ['context-group.jsonl','group-log.jsonl','group-outbox.jsonl','qq-receipts.jsonl','group-queued.jsonl','bridge-qq.json']){
    let hit=0
    const mock=t.mock.method(fs,'readFileSync',(f,...a)=>String(f).endsWith(name) && !hit++ ? busy() : real(f,...a))
    assert.throws(()=>keepResults(ctx),new RegExp(name.replaceAll('.','\\.')+' 讀不到（EBUSY）'),name)
    mock.mock.restore()
    assert.ok(hit>0 && !fs.existsSync(ledger),name)
  }
  
  let grew=0
  const rewrite=t.mock.method(fs,'readFileSync',(f,...a)=>{
    const got=real(f,...a)
    if(String(f).endsWith('group-outbox.jsonl') && !grew++) fs.appendFileSync(f,'\n')
    return got
  })
  assert.throws(()=>keepResults(ctx),/group-outbox\.jsonl 讀的時候正在被改寫/)
  rewrite.mock.restore()
  assert.ok(!fs.existsSync(ledger))
  
  write('memory.db','這不是資料庫')
  assert.throws(()=>keepResults(ctx),/memory\.db 讀不到/)
  assert.ok(!fs.existsSync(ledger))
  fs.rmSync(path.join(dir,'memory.db'))
  assert.equal(keepResults(ctx),19)
  assert.equal(fs.readFileSync,real) 
})

test('FR-28、FR-38：兩支同時存：各加各的，對方剛存的不會被蓋掉，同一批只認先存的那列',t=>{
  const {dir,id,ctx,write}=ledgerDir(t), ledger=path.join(dir,RESULTS.file), real=fs.readFileSync
  write('bridges.json',{qq:{known:[id]}})
  const all=freshResults(ctx)
  
  let done=false
  const other=t.mock.method(fs,'readFileSync',(f,...a)=>{
    if(!done && String(f).endsWith('group-queued.jsonl')){ done=true; fs.appendFileSync(ledger,JSON.stringify({...all[0],quoted:9})+'\n'+JSON.stringify({...all[0],id:'別支才有的',at:5})+'\n') }
    return real(f,...a)
  })
  assert.equal(keepResults(ctx),19)
  other.mock.restore()
  const rows=real(ledger,'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.deepEqual(rows.slice(0,2).map(r=>[r.id,r.quoted]),[[all[0].id,9],['別支才有的',all[0].quoted]])
  assert.deepEqual(rows.slice(2).map(r=>r.id),all.map(r=>r.id))
  assert.equal(keepResults(ctx),0) 
  assert.equal(real(ledger,'utf8').trim().split('\n').length,21)
})

test('FR-28：結果帳本滿一小時才叫一次，開關關著不叫，上一支沒結束不再叫，沒存成記下原因、下個小時再試',()=>{
  let at=0,on=false
  const runs=[],logs=[],log=(...a)=>logs.push(a.join(''))
  const k=createResultKeeper({enabled:()=>on,log,now:()=>at,run:done=>runs.push(done)})
  k.tick()
  assert.equal(runs.length,0)
  on=true; k.tick()
  assert.equal(runs.length,1)
  at=7_200_000; k.tick()
  assert.equal(runs.length,1)
  runs[0](null,'存了 3 批',''); k.tick()
  assert.deepEqual([runs.length,logs.length],[2,0])
  runs[1](new Error('Command failed'),'','bridges.json 讀不懂\n')
  assert.deepEqual(logs,['群聊接話的結果沒存成：bridges.json 讀不懂'])
  at+=3_599_999; k.tick()
  assert.equal(runs.length,2)
  at++; k.tick()
  assert.equal(runs.length,3)
  let tries=0
  const bad=createResultKeeper({enabled:()=>true,log,now:()=>at,run(){ tries++; throw new Error('開不起來') }})
  bad.tick(); at+=3_600_000; bad.tick()
  assert.deepEqual([tries,logs.at(-1)],[2,'群聊接話的結果沒存成：開不起來'])
  
  const her=fs.readFileSync(new URL('../src/her.js',import.meta.url),'utf8')
  assert.ok(her.includes("createResultKeeper({ log, enabled: () => isOn('mech:learn') && isOn('mech:qqrsi') })"))
  const timer=her.slice(her.indexOf('waker = setInterval(() => {'))
  assert.ok(timer.slice(0,timer.indexOf('}, 60_000);')).includes('\n      resultKeeper.tick();\n'))
  assert.match(her,/const close = \(\) => \{ clearInterval\(waker\);/)
})

test('FR-28：她每小時叫的那支真的跑得起來，跑測試時不碰這台的帳本，原因傳得回她的紀錄',{timeout:60_000},async()=>{
  const real=path.join(BRIDGE_DIR,RESULTS.file), size=()=>{ try { return fs.statSync(real).mtimeMs } catch { return 0 } }, before=size()
  assert.throws(()=>keepResults({bridgeDir:BRIDGE_DIR}),/測試不碰這台的結果帳本/)
  const said=await new Promise(done=>createResultKeeper({enabled:()=>true,log:(...a)=>done(a.join(''))}).tick())
  assert.equal(said,'群聊接話的結果沒存成：測試不碰這台的結果帳本')
  assert.equal(size(),before)
})

test('FR-28、FR-38 補驗：接話 24 項數字都進帳，未知欄位不存',async t=>{
  const {adaptQQ}=await import('../dsh-bridge/lib/qq-rsi.js')
  const rsi={}, {ctx,x,write}=ledgerDir(t)
  adaptQQ([],{rows:[],room,before:now,words:'早安',links:new Map(),stats:{},rsi,focus:[]})
  const data={...rsi.metrics,接續:1,同類提位:1}
  assert.equal(Object.keys(data).length,24)
  x.rounds[0].writes[0].rsi={...data,未核對:1}
  write('context-group.jsonl',x.rounds)
  assert.deepEqual(freshResults(ctx)[0].rsi,data)
})
test('FR-28、FR-38 補驗：來源 JSON 檔空白或截斷都不留殘缺帳本',t=>{
  const {dir,id,ctx,write}=ledgerDir(t)
  write('bridges.json',{qq:{known:[id]}})
  for(const text of ['', '{"me":']){
    write('bridge-qq.json',text)
    assert.throws(()=>keepResults(ctx),/bridge-qq\.json 讀不懂/)
    assert.ok(!fs.existsSync(path.join(dir,RESULTS.file)))
  }
})
test('FR-28 補驗：轉換表沒載入時先拒絕結算',async()=>{
  const {spawnSync}=await import('node:child_process')
  const code="import {registerHooks} from 'node:module';registerHooks({resolve(id,c,next){if(id.includes('opencc-js'))throw Error('模擬缺表');return next(id,c)}});await import('./scripts/qq-rsi-keep.mjs')"
  const r=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:'child-v8'}})
  assert.equal(r.status,1)
  assert.match(r.stderr,/繁簡轉換表未就緒/)
})

test('FR-38 第八輪：來源逐行檔有截斷列就整次停存，快取和重試也不能結算成零引用',t=>{
  const {dir,id,ctx,write,x}=ledgerDir(t), ledger=path.join(dir,RESULTS.file)
  write('bridges.json',{qq:{known:[id]}})
  const old='{"id":"舊批","at":1}\n{"壞列":'
  write(RESULTS.file,old)
  assert.equal(freshResults(ctx)[17].quoted,1)
  for (const file of ['group-log','context-group','group-queued','qq-receipts','group-outbox','qq-tool-photos']) {
    const name=file+'.jsonl', source=path.join(dir,name)
    const clean=fs.existsSync(source)?fs.readFileSync(source,'utf8'):''
    const rows=clean.trimEnd().split('\n'), i=file==='group-log'?x.rows.length-2:0
    rows[i]='{"不可印出原話":'
    write(name,rows.join('\n')+'\n')
    for(let retry=0;retry<2;retry++){
      assert.throws(()=>keepResults(ctx),err=>err.message.includes(name) && err.message.includes('第 '+(i+1)+' 行') && !err.message.includes('不可印出原話'),name)
      assert.equal(fs.readFileSync(ledger,'utf8'),old,name)
    }
    write(name,clean+'\n \t\r\n')
  }
  assert.equal(keepResults(ctx),19)
  const saved=fs.readFileSync(ledger,'utf8')
  assert.ok(saved.startsWith(old+'\n'))
  assert.equal(JSON.parse(saved.slice(old.length).trim().split('\n')[17]).quoted,1)
  assert.equal(keepResults(ctx),0)
})

test('FR-38 第九輪：來源非物件列只報檔名和行號，讀取函式原樣還原，修復後重試不漏引用',t=>{
  const {dir,id,ctx,write,x}=ledgerDir(t), real=fs.readFileSync, ledger=path.join(dir,RESULTS.file)
  write('bridges.json',{qq:{known:[id]}})
  const previous='{"id":"舊批","at":1}\n'
  write(RESULTS.file,previous)
  for(const [file,key] of [['group-log','rows'],['context-group','rounds'],['group-outbox','outbox'],['qq-receipts','receipts'],['group-queued','queued']]){
    const lines=x[key].map(r=>JSON.stringify(r)), source=file+'.jsonl'
    for(const bad of ['null','[]','"不輸出原文"','false','77']){
      write(source,[...lines,' ',bad].join('\r\n'))
      assert.throws(()=>keepResults(ctx),err=>err.message===source+' 第 '+(lines.length+2)+' 行讀不懂',file+' '+bad)
      assert.equal(fs.readFileSync,real)
      assert.equal(real(ledger,'utf8'),previous)
    }
    write(source,x[key])
  }
  assert.equal(keepResults(ctx),19)
  assert.equal(fs.readFileSync,real)
  assert.equal(JSON.parse(real(ledger,'utf8').trim().split('\n')[18]).quoted,1)
})
