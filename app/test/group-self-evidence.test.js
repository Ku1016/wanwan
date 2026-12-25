
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as her from '../src/her.js'
import { quoteLine } from '../src/providers/discord-media.js'
import * as chat from '../dsh-bridge/lib/chatlog.js'
import { createMind } from '../dsh-bridge/lib/mind.js'
import { groupText, threadPics } from '../dsh-bridge/lib/group.js'
import { batchLines } from '../dsh-bridge/lib/mai.js'
import { cardFixes, createAutoRecall, pickCards, talkDbFile } from '../dsh-bridge/lib/recall.js'
import { memoryRef } from '../dsh-bridge/lib/turn-notes.js'
import { sourceKey, withdraw } from '../dsh-bridge/lib/withdrawals.js'
import { twReady } from '../dsh-bridge/lib/tw.js'

await twReady
const now = new Date(2026, 11, 25, 18).getTime(), hour = 3600000
const room = 'qq:71', place = 'QQ・花園', old = 'QQ・小園'
const statements = ['你只提到松樹 藍松果是我現編的', '藍松果是我現編的 抱歉', '還真是我給湊成藍松果的']
const question = '那你到底還記不記得當初為什麼會冒出蓝松果這個名字啊？'
const denial = '藍松果真不是我取的'

const mine = (text, hours = 30) => ({at:now-hours*hour, room, place:old, speaker:'你', mine:true, text})


function fixture(t, words = question, history = [mine(statements[2])]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-origin-'))
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}))
  const logFile = path.join(dir,'group.jsonl'), db = talkDbFile(logFile)
  assert.equal(chat.keepChat(db, history, now), history.length)
  const prefix = '（回覆 你那則「先前的話」）\n@你 '
  const line = {room, place, at:now-500, no:7, uid:'qq:21', speaker:'甲', called:true, text:prefix+words,
    messageId:room+':81', quotedSelf:true, quotedRoom:room, to:{re:'self',at:['self']}}
  const key = sourceKey(room,line.messageId)
  const row = {...line, at:new Date(now-493).toISOString(), authored:[[prefix.length,line.text.length]], eventKey:key}
  const picture = {at:now-600,room,place,no:6,speaker:'乙',uid:'qq:22',text:'[圖片]',hasFiles:true}
  const state = {dir,logFile,db,line,row,picture,key,room,enabled:true,rows:[row],since:0,batch:[picture,line]}
  state.group = {turnRoom:()=>state.room, turnTo:()=>({room:state.room,place}), episodeBatch:()=>state.batch}
  state.save = () => fs.writeFileSync(logFile,state.rows.map(r=>JSON.stringify(r)).join('\n'))
  state.save()
  return state
}


function large(f) {
  const db = new DatabaseSync(f.db)
  try {
    db.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<90000)
      INSERT INTO chat(at,place,room,mine,speaker,speaker_tw,text,text_tw)
      SELECT ${now}-n*2801, CASE n%4 WHEN 0 THEN '${place}' WHEN 1 THEN '${old}' WHEN 2 THEN 'QQ・舊園' ELSE 'QQ・新園' END,
        CASE WHEN n%2=0 THEN '${room}' ELSE 'qq:99' END,n%24=0,'丙','丙','聊天','聊天' FROM seq`)
  } finally { db.close() }
  const rows = Array.from({length:41},(_,i)=>({room,place,speaker:'丙',at:now-hour-i*1000,text:'藍松果話題'+i}))
  rows.push(mine(denial,0.01))
  assert.equal(chat.keepChat(f.db, rows, now, {all:true}), rows.length)
}


function lookup(f, score = docs=>docs.map(d=>d.includes('我：') ? -4 : 8)) {
  const calls = [], cards=[]
  const memory = her.createMemoryFor(null,{groupLog:f.logFile, privateRows:()=>[], now:()=>now, here:f.group.turnTo,
    freshChat:()=>[], getPlaces:()=>({[old]:room,[place]:room}), peopleOf:()=>({named:()=>false}),
    rank:async (_,docs)=>{ calls.push(docs); return score(docs) }})({
    cards:async (_, {lookup})=>{
      const card={src:'群裡 2026-12-24 12:00（'+old+'）', at:now-30*hour,place:old,speaker:'乙',
        heard:'說的是松樹',doc:'乙：說的是松樹\n我：低分卡不應出現 '+statements[2]}
      lookup.near.push(card)
      
      const pool=[...Array.from({length:6},(_,i)=>({src:'筆記 '+i,text:'範例 '+i+'草稿'.repeat(70)})),{...card,text:card.doc}]
      const selected=pickCards(pool,[7,6,5,1,1,1,1.5])
      cards.push(selected)
      return selected
    }})
  return {memory,calls,cards}
}


async function round(f, {pics=2, id=7, after, manual, options={}}={}) {
  const {dir,logFile,group,line} = f, requests = [], episodes = []
  const text = f.batchText ?? '[6] 乙（'+place+'）：[圖片]\n[7] 甲（'+place+'）（叫你）：'+(f.display ?? line.text)+'\n\n【系統附註】'
  const selfEvidence = her.createGroupSelfEvidence({getGroup:()=>group,logFile,dir,enabled:()=>f.enabled,restart:()=>f.since,now:()=>now})
  const m = createMind({dir,dailyChat:true,audience:'群友',talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',
    openingFile:'',memFile:path.join(dir,'mem'),log(){},tools:()=>[],toolOn:()=>true,fast:()=>true,arch:()=>'mai',
    planner:()=>true,layered:()=>true,stock:()=>false,echoAgain:()=>false,noCopy:()=>true,lateTo:group.turnTo,
    chatLines:()=>'[5] 丙：早',maiFrame:()=>({group:true,place,chat:text,target:line.text,who:'甲'}),
    selfEvidence,episode:()=>{episodes.push(true); return '人物事件'},memory:manual,
    groupAudience:()=>({targets:new Map([['7',line]])}),
    see:async()=>Array.from({length:pics},(_,i)=>({type:'image_url',image_url:{url:'data:image/png;base64,'+i}})),
    ask:async ({messages},opts)=>{
      const content = messages[1].content
      requests.push({text:Array.isArray(content)?content[0].text:content,pics:Array.isArray(content)?content.length-1:0,
        tool:messages.find(x=>x.role==='tool')?.content,stage:opts?.maiStage})
      await after?.(requests.length,m)
      const look = manual && requests.length===1
      if (requests.length > (manual ? 2 : 1)) return {message:{content:f.answer && requests.length===(manual?3:2) ? f.answer : '好的呀'},usage:{}}
      const args = look ? {...f.searchArgs,query:f.lookupWord ?? '藍松果'} : {msg_id:id===null?undefined:id,chat_anlyze:'聊名稱'}
      return {message:{tool_calls:[{id:'a'+requests.length,type:'function',function:{name:look?'query_memory':'reply',arguments:JSON.stringify(args)}}]},usage:{}}
    },...options})
  const {sessionId} = await m.sc.create()
  f.sid=sessionId
  const end = new Promise(resolve=>m.on('session/event',(_,e)=>{if(e.type==='turn/end') resolve()}))
  await m.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text}],via:'qq',requestId:'r',heardAt:now})
  await end
  assert.equal(episodes.length,0)
  return requests
}

test('FR-28、FR-38：五批混圖只從當批可信文字找回改名前的本人原話，兩層均有時間與出處',async t=>{
  const f = fixture(t,question,statements.map((s,i)=>mine(s,[51,37,30][i])))
  large(f)
  const batches = [question,'那是什麼？','你看看？','藍松果？','剛剛呢？']
  for (const [i,pics] of [2,1,1,9,2].entries()) {
    const g = fixture(t,batches[i])
    fs.copyFileSync(f.db,talkDbFile(g.logFile))
    if (i===2) {
      g.line.text=g.row.text='（回覆 丙那則「藍松果」）\n@你 你看看？'
      g.line.unconfirmed=g.row.unconfirmed=true
      g.row.authored=[[g.line.text.indexOf('你看看'),g.line.text.length]]
      g.save()
    }
    const req=await round(g,{pics})
    assert.equal(req.length,2)
    assert.equal(req[0].pics,pics)
    for (const r of req) {
      if (i===0 || i===3) {
        assert.match(r.text,/12-24 12:00.*小園.*還真是我給湊成藍松果的/)
        assert.doesNotMatch(r.text,/真不是我取的/)
      } else assert.doesNotMatch(r.text,/給湊成|現編的/)
    }
  }
})

test('FR-28、FR-38：純詞明查在原四十筆重排與十則內保留過門檻原話，規劃與寫稿都看得到',async t=>{
  const f=fixture(t,'查一下',statements.map((s,i)=>mine(s,[51,37,30][i])))
  large(f)
  const {memory,calls,cards}=lookup(f)
  const req=await round(f,{manual:memory})
  assert.equal(cards.length,1)
  assert.equal(cards[0].length,3)
  assert.ok(cards[0].every(c=>!c.text.includes('低分卡')))
  assert.equal(calls.length,1)
  assert.equal(calls[0].length,40)
  assert.ok(calls[0].some(d=>d.includes('現編的') || d.includes('給湊成')))
  assert.equal(req.length,3)
  assert.ok(req[1].tool.length<=2500)
  assert.equal(req[1].tool.split('\n').filter(s=>s.includes('QQ・')).length,10)
  for (const text of [req[1].tool,req[2].text]) {
    assert.match(text,/12-2\d \d\d:\d\d.*小園.*(?:給湊成|現編的)/)
    assert.doesNotMatch(text,/低分卡不應出現/)
  }
})


function find(f, query='藍松果？', opts={}) {
  return chat.selfStatement(f.db,{room,query,before:now-600,deadline:performance.now()+2000,...opts})
}

test('FR-28：同群三種直接自述各自成立，保留原字；不同事件、轉述與疑問不推定',t=>{
  for (const text of [...statements,'还真是我给凑成蓝松果的','紫海螺是我自己取的','我臨時編了紫海螺']) {
    const f=fixture(t,'', [mine(text),mine(denial,1)])
    assert.equal(find(f,text.includes('紫')?'紫海螺？':question)?.r.text,text)
  }
  const bad=[denial,'藍松果是我編的嗎','難道藍松果是我編的？','藍松果是我編的才怪','如果當時，藍松果是我編的',
    '那款遊戲叫藍松果，是我取的','藍松果的作者是我想出來的','藍松果是他現編的','我沒說，藍松果是我編的',
    '轉述：藍松果是我編的','對方說，藍松果是我編的','他說「藍松果是我編的」','藍松果，是我自己取的',
    '藍松，果是我取的','[圖片] 藍松果是我編的','要是藍松果是我編的','請你說，藍松果是我編的']
  for (const text of bad) assert.equal(find(fixture(t,'',[mine(text)])),undefined,text)
  const f=fixture(t,'',[mine(statements[1]),mine('紫海螺是我取的',35)])
  for (const q of ['藍松果跟紫海螺？','藍松？','今天的藍松果？','17:00','2026-12-60 藍松果？']) assert.equal(find(f,q),undefined,q)
  assert.equal(find(f,'昨天的藍松果？').r.text,statements[1])
  assert.equal(find(f,'請你跟我講一講這批探索相關設備設定伺服器命名記錄細節當初最早究竟怎麼決定叫做藍松果的？').r.text,statements[1])
  assert.equal(find(f,'藍松果？',{since:now-hour}),undefined)
  assert.equal(find(f,'藍松果？',{deadline:performance.now()-1}),undefined)
  const missing=fixture(t,'',[{...mine(statements[1]),room:''},{...mine(statements[0],35),room:'qq:72'},
    {...mine(statements[0],29),mine:false},mine(statements[2],73),mine(statements[1],0)])
  assert.equal(find(missing),undefined)
})

test('FR-38：省略目標只認唯一當批提問，錯號、歷史號和改回別人不能用備援',async t=>{
  const f=fixture(t)
  for (const id of [null,'[7]',6,5,19,'無','7和6','7xyz']) {
    const req=await round(f,{id})
    assert.match(req[0].text,/給湊成/)
    assert.equal(req[1].text.includes('給湊成'),id===null || id==='[7]',String(id))
  }
  const g=fixture(t)
  g.line.text=g.row.text='@你 藍松果？'
  g.line.to=g.row.to={at:['self']}
  g.row.authored=[[3,g.line.text.length]]
  g.save()
  assert.match((await round(g,{id:null}))[1].text,/給湊成/)
})

test('FR-28、FR-38：不從引用、圖片、附件、轉發、錯誤方向、無法核對或被截斷的原件補話',async t=>{
  for (const change of [
    f=>{f.row.hasFiles=true}, f=>{f.line.files=['附件']},f=>{f.line.forwarded=true},f=>{f.row.uid='qq:33'},
    f=>{f.line.uid='dc:21'}, f=>{f.row.eventKey=''},f=>{f.row.room='qq:17'},f=>{f.row.bot=true},
    f=>{f.row.viaSelf=true},f=>{f.row.to={re:'typed'}},f=>{f.line.quotedRoom='qq:81'},f=>{f.row.authored=[]},
    f=>{f.display=f.line.text.slice(0,-1)},f=>{f.row.authored=[[0,4]]},f=>{f.row.text+='多出來'},
    f=>{f.rows.push({...f.row,no:81})},f=>{f.rows.push({...f.row,eventKey:'假'})},
    f=>{f.batch.push({...f.line,no:8})},f=>{f.enabled=false},f=>{f.since=now-hour},
    f=>{f.row.deleted=true}, f=>{f.line.to=f.row.to={at:['self','other'],re:'self'}},
    f=>{withdraw(f.dir,'qq',[f.key],()=>{},now)}
  ]) {
    const f=fixture(t)
    change(f)
    f.save()
    const req=await round(f)
    assert.equal(req.length,2)
    for (const r of req) assert.ok(!r.text.includes('給湊成'),String(change))
  }
  for (const query of ['[圖片：藍松果]誰說的？','私訊裡的藍松果？','誰說「藍松果」？','（轉發了藍松果）是真的嗎？']) {
    const req=await round(fixture(t,query))
    assert.doesNotMatch(req[0].text,/給湊成/,query)
  }
  for (const options of [{publicOnly:true},{dailyChat:false},{chatLines:()=> '甲'.repeat(24100)}]) {
    assert.doesNotMatch((await round(fixture(t),{options}))[0].text,/給湊成/)
  }
})


function replace(f) {
  const db=new DatabaseSync(f.db)
  try { db.exec("UPDATE chat SET text='其他話' WHERE mine=1") } finally { db.close() }
}

test('FR-38：規劃後才撤回、換群、切換開關、重新起頭、換原件或更改正文範圍，一律不進寫稿',async t=>{
  for (const change of [f=>{withdraw(f.dir,'qq',[f.key],()=>{},now)},f=>{f.room='qq:18'},f=>{f.enabled=false},
    f=>{f.since=now},f=>{f.row.authored=[];f.save()},replace]) {
    const f=fixture(t)
    const req=await round(f,{after:n=>{if (n===1) change(f)}})
    assert.match(req[0].text,/給湊成/)
    assert.doesNotMatch(req[1].text,/給湊成/,String(change))
  }
  const f=fixture(t)
  f.answer=statements[2]
  const req=await round(f,{after:n=>{if(n===2) withdraw(f.dir,'qq',[f.key],()=>{},now)}})
  assert.equal(req.length,3)
  assert.match(req[1].text,/給湊成/)
  assert.doesNotMatch(req[2].text,/給湊成/)
})

test('FR-28、FR-38：明查不把失效列、缺分、低分與字面降級送去寫稿，仍可查七十二小時前的事',async t=>{
  const f=fixture(t,'查一下',[mine(statements[1],120)])
  assert.equal(find(f),undefined)
  for (const score of [()=>null,()=>{throw Error('重排未開')},()=>[],()=>[-7],()=>[NaN]]) {
    const {memory,calls}=lookup(f,score)
    const req=await round(f,{manual:memory})
    assert.equal(calls.length,1)
    assert.equal(req.length,3)
    assert.doesNotMatch(req[2].text,/現編的/)
    assert.doesNotMatch(req[1].tool,/\[m\w+-\d+\][^\n]*現編的/)
  }
  const {memory}=lookup(f)
  const req=await round(f,{manual:memory})
  assert.match(req[1].tool,/現編的/)
  assert.match(req[2].text,/現編的/)
  const stale=lookup(f,docs=>{replace(f);return docs.map(()=>3)})
  const changed=await round(f,{manual:stale.memory})
  assert.doesNotMatch(changed[1].tool,/現編的/)
  assert.doesNotMatch(changed[2].text,/現編的/)
})

test('FR-28：磁碟大表按 chat_at 搜尋，限量交付，鎖、缺索引和缺群號不遷移、不等待重試',async t=>{
  let db
  t.after(()=>db?.close())
  const f=fixture(t)
  large(f)
  db=new DatabaseSync(f.db)
  let sql
  const original=DatabaseSync.prototype.prepare
  const spy=t.mock.method(DatabaseSync.prototype,'prepare',function (query,...args) {
    if (query.startsWith('WITH recent AS')) sql=query
    return original.call(this,query,...args)
  })
  const delays=[]
  for (let i=0;i<7;i++) {
    const from=performance.now()
    const tick=new Promise(resolve=>setImmediate(()=>resolve(performance.now()-from)))
    assert.equal(find(f).r.text,statements[2])
    delays.push(await tick)
  }
  spy.mock.restore()
  const args=[room,now-600-72*hour,now-600,'藍松','松果']
  const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(x=>x.detail)
  assert.ok(plan.some(s=>s.includes('SEARCH chat USING INDEX chat_at')))
  assert.doesNotMatch(plan.join(' '),/SCAN chat\b|TEMP B-TREE/)
  assert.deepEqual(db.prepare(sql).all(...args).map(r=>r.text),[denial,statements[2]])
  db.exec("UPDATE chat SET text='藍松果我想想',text_tw='藍松果我想想' WHERE mine=1 AND room='qq:71' AND text='聊天'")
  assert.equal(db.prepare(sql).all(...args).length,96)
  assert.equal(find(f),undefined)
  db.exec('BEGIN EXCLUSIVE')
  const locked=performance.now()
  assert.equal(find(f),undefined)
  const wait=performance.now()-locked
  db.exec('ROLLBACK')
  assert.ok(wait<400)
  db.exec('DROP INDEX chat_at')
  assert.equal(find(f),undefined)
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='chat_at'").get(),undefined)
  db.exec('CREATE INDEX chat_at ON chat(at); DROP INDEX chat_place_room; ALTER TABLE chat DROP COLUMN room')
  assert.equal(find(f),undefined)
  assert.ok(!db.prepare('PRAGMA table_info(chat)').all().some(c=>c.name==='room'))
  t.diagnostic(JSON.stringify({plan,delays,wait}))
})

test('FR-28、FR-38：換行附註不參與比對，正文被截斷、來源不明或話題在他人引文中均不採用',async t=>{
  const f=fixture(t,'藍松果？')
  f.display=f.line.text+'\n（這批另有訊息）'
  const req=await round(f)
  for (const r of req) assert.match(r.text,/給湊成/)
  f.line.text=f.row.text=f.display
  f.save()
  for (const r of await round(f)) assert.match(r.text,/給湊成/)
  const g=fixture(t,'你還記得嗎？')
  g.line.text=g.row.text=g.line.text.replace('先前的話','藍松果')
  g.row.authored=[[g.line.text.indexOf('你還記得'),g.line.text.length]]
  g.save()
  assert.doesNotMatch((await round(g))[0].text,/給湊成/)
  g.display=g.line.text+'\n（藍松果）'
  assert.doesNotMatch((await round(g))[0].text,/給湊成/)
})

test('FR-38：實際插話和超時都撤下本輪原話，寫稿與後續規劃不沿用',async t=>{
  const f=fixture(t)
  const req=await round(f,{after:async(n,m)=>{
    if (n===1) await m.sc.prompt({sessionId:f.sid,mode:'steer',content:[{type:'text',text:'[9] 丙（QQ・花園）（叫你）：另外一件事'}],via:'qq',requestId:'s',heardAt:now})
  }})
  assert.match(req[0].text,/給湊成/)
  assert.ok(req.length>=2)
  for (const r of req.slice(1)) assert.doesNotMatch(r.text,/給湊成/)
  let checked=0
  const clock=performance.now.bind(performance)
  const timer=t.mock.method(performance,'now',()=>clock()+(checked ? 2001 : 0))
  const late=await round(f,{options:{selfEvidence:()=>({text:'超時的自述',own:[],valid:()=>{checked++;return true}})}})
  timer.mock.restore()
  assert.equal(checked,1)
  assert.doesNotMatch(late[0].text,/超時的自述/)
})

test('FR-28、FR-38：同一答句有配對或重複顯示時保留獨立原話，舊錯答不進寫稿，當天否認不抹掉歷史',async t=>{
  const later=mine(statements[1],51)
  const before=mine('藍松果是你取的',51+2/60)
  const q={at:later.at-2000,room,place:old,speaker:'甲',mine:false,text:'藍松果到底誰取的'}
  const f=fixture(t,'查一下',[before,q,later,mine(denial,1)])
  const pairs=[{...q,reply:later.text,replyAt:later.at,timesAt:[later.at]}]
  const result=await chat.recallChat(f.db,{query:'藍松果',limit:10,now,rank:async(_,docs)=>docs.map(()=>3),
    lookup:{pairs,originRoom:room,here:{room,place}}})
  assert.equal(result.rows[0].text,later.text)
  assert.equal(result.rows.filter(r=>r.text===later.text || r.reply===later.text).length,1)
  assert.equal(result.rows.find(r=>r.text===before.text).superseded,true)
  assert.ok(!result.rows.find(r=>r.text===denial).superseded)
  const {memory}=lookup(f)
  const req=await round(f,{manual:memory})
  assert.match(req[1].tool,/藍松果是你取的/)
  assert.doesNotMatch(req[2].text,/藍松果是你取的/)
  assert.match(req[2].text,/藍松果是我現編的/)
  const proof=req[2].text.match(/你想起的：([^\n]+)/u)[1]
  assert.ok(proof.length<=300 && proof.split('群組 [').length<=4)
})

test('FR-28、FR-38：日期、私訊、別人和失效房間不提升新來源，重排時換群停止交付',async t=>{
  const f=fixture(t,'查一下')
  for (const args of [{query:'藍松果',person:'丙'},{query:'藍松果',date:'2026-12-22'},{query:'私訊 藍松果'}]) {
    const {memory}=lookup(f)
    const hits=[]
    await memory(args,rows=>hits.push(...rows))
    assert.ok(hits.every(h=>!h.origin))
  }
  const {memory}=lookup(f,docs=>{f.room='qq:9';return docs.map(()=>5)})
  assert.doesNotMatch(await memory({query:'藍松果'}),/給湊成/)
})

test('FR-38：原話查詢途中改選目標，舊自述不經一般命中或防抄提示回流',async t=>{
  const f=fixture(t)
  for (const id of [5,'無',6]) {
    const req=await round(f,{manual:lookup(f).memory,id})
    assert.match(req[0].text,/給湊成/)
    assert.doesNotMatch(req[2].text,/給湊成/)
  }
})

test('FR-28：明查重排超時，僅回報字面結果，不把預留位置當成已重排',async t=>{
  const f=fixture(t,'查一下')
  const {memory,calls}=lookup(f,()=>new Promise(()=>{}))
  let hits
  const result=await memory({query:'藍松果'},rows=>{hits=rows})
  assert.equal(calls.length,1)
  assert.match(result,/重排未完成/)
  assert.equal(hits.find(h=>h.channel==='group').ranked,false)
})

test('FR-38：自述和工具結果同時出現不重列，整行超過一百字就不預附',async t=>{
  const f=fixture(t)
  const req=await round(f,{manual:lookup(f).memory})
  const line=req[0].text.split('\n').find(s=>s.includes(statements[2]))
  assert.ok(line.length<=100)
  assert.equal(req[2].text.split(statements[2]).length-1,1)
  const g=fixture(t,question,[{...mine(statements[2]),place:old.repeat(25)}])
  for (const r of await round(g)) assert.doesNotMatch(r.text,/給湊成/)
})


function threadBatch(t, query, statement, count, pics) {
  const f=fixture(t,' '+query,[mine(statement),mine('這名字不是我取的',1)])
  const previous=[
    {at:new Date(now-5000).toISOString(),called:true,text:'[圖片]\n\n（傳了 1 張圖：\nD:/demo/fixture/fake.png）'},
    {at:new Date(now-3000).toISOString(),mine:true,text:'先前的話'}
  ]
  const files=threadPics(f.line.text,previous,now)
  assert.equal(files.length,1)
  f.line.text=f.row.text+='\n\n（你們這一串在講的圖：\n'+files.join('\n')+'）'
  f.line.no=f.row.no=count-1
  f.batch=Array.from({length:count},(_,i)=>i+1===f.line.no ? f.line :
    {...f.picture,no:i+1,...(i>=pics-1 ? {text:'在聽',hasFiles:false} : {})})
  f.save()
  return f
}


async function threadRound(f, pics, id=f.line.no) {
  f.batchText=groupText(f.batch,new Date(now))
  const parsed=batchLines(f.batchText)
  assert.equal(parsed.length,f.batch.length)
  assert.deepEqual(parsed.filter(l=>l.called).map(l=>l.id),[String(f.line.no)])
  const called=parsed.find(l=>l.called)
  assert.ok(called.cut)
  assert.equal(called.text,f.line.text.split('\n\n')[0])
  return round(f,{pics,id,options:{
    groupAudience:()=>({targets:new Map(f.batch.map(l=>[String(l.no),l]))}),
    maiFrame:({heard})=>({group:true,place,chat:parsed.map(l=>l.speaker+'：'+l.text).join('\n'),target:heard,who:'甲'})
  }})
}

test('FR-28：分詞漏掉的連續三字在各種自述中單獨可查，前段他人只發的字不拼入名稱',t=>{
  for (const name of ['岑七七','洛九九','谷38']) {
    for (const text of ['你只發了個七 '+name+'是我現編的',name+'是我現編的 對不起','還真是我給湊成'+name+'的',
      '你只发了个七 '+name+'是我现编的','还真是我给凑成'+name+'的']) {
      const f=fixture(t,'',[mine(text),mine(name+'真不是我取的',1)])
      for (const q of [name+'？',name+'什么时候出生啊','請你再想想當初那個'+name+'究竟是怎麼出現的？']) {
        const hit=find(f,q)
        assert.equal(hit?.r.text,text,q)
        assert.equal(hit.term,name)
      }
      assert.equal(find(f,name+name.at(-1)+'？'),undefined)
    }
  }
})

test('FR-28、FR-38：真實混圖排版中，引用自己與多行附圖之間的完整正文送達規劃及指定編號的寫稿',async t=>{
  for (const [name,ask,count,pics] of [['岑七七','什么时候出生啊',9,2],['洛九九','？',11,9],['藍松果','？',9,2]]) {
    const text=name+'是我現編的 對不起'
    const f=threadBatch(t,name+ask,text,count,pics)
    const req=await threadRound(f,pics)
    assert.equal(req.length,2)
    assert.equal(req[0].pics,pics)
    for (const r of req) {
      assert.ok(r.text.includes(text),name)
      assert.match(r.text,/12-24 12:00.*小園/)
      assert.doesNotMatch(r.text,/fixture|fake\.png|這一串在講的圖/)
    }
    const wrong=await threadRound(f,pics,count)
    assert.ok(wrong[0].text.includes(text))
    assert.ok(!wrong[1].text.includes(text))
  }
})

test('FR-28、FR-38：純三字明查沿用原候選，一次重排四十筆、十則內保留有出處的本人自述',async t=>{
  for (const text of ['你只發了個七 岑七七是我現編的','岑七七是我現編的 對不起','還真是我給湊成岑七七的']) {
    const f=fixture(t,'查一下',[mine(text,51),mine('岑七七真不是我取的',1)])
    f.lookupWord='岑七七'
    const noise=Array.from({length:45},(_,i)=>({room,place,at:now-2*hour-i*1000,speaker:'丙',text:'岑七七話題'+i}))
    assert.equal(chat.keepChat(f.db,noise,now,{all:true}),noise.length)
    const {memory,calls}=lookup(f)
    const req=await round(f,{manual:memory})
    assert.equal(req.length,3)
    assert.deepEqual(calls.map(c=>c.length),[40])
    assert.ok(calls[0].some(d=>d.includes(text)),text)
    assert.ok(req[1].tool.length<=2500)
    assert.equal(req[1].tool.split('\n').filter(s=>s.includes('QQ・')).length,10)
    for (const s of [req[1].tool,req[2].text]) {
      assert.ok(s.includes(text))
      assert.match(s,/12-23 15:00.*小園/)
    }
  }
})

test('FR-28：數字、時間與泛稱不當成實體，三字片段不把假設、引文、否定或不同物件變成自述',async t=>{
  for (const w of ['七七七','七7七','777','二十三','星期六','三小時','第七天','昨天早上','你說的','這個人','什麼時候','那個東西',
    '十二點半','五月份','兩星期前','三個人','三個字','兩小時前','某某某','一個人','七月半','三年前']) {
    const f=fixture(t,'',[mine(w+'是我取的')])
    assert.equal(find(f,w+'？'),undefined,w)
    const {memory}=lookup(f)
    await memory({query:w},hits=>assert.ok(hits.every(h=>!h.origin),w))
  }
  for (const s of ['你只發了個七 岑七七不是我現編的','如果岑七七是我現編的','他說「岑七七是我現編的」',
    '你只發了個七 岑七七是我現編的嗎','岑七七的生日是我編的','你只發了個岑 七七是我編的','還真是我給湊成洛九九的']) {
    const f=fixture(t,'',[mine(s)])
    assert.equal(find(f,'岑七七什么时候出生啊'),undefined,s)
    await lookup(f).memory({query:'岑七七'},hits=>assert.ok(hits.every(h=>!h.origin),s))
  }
})

test('FR-38：只在圖片附註有詞、偽造附註、正文未完整核實、未核實引用或提問者傳圖都不能補話',async t=>{
  for (const change of [
    f=>{f.line.text=f.row.text=f.line.text.replace('岑七七？','還記得？').replace('fake.png','岑七七.png')},
    f=>{f.line.text=f.row.text=f.line.text.replace('在講的圖','在傳的圖')},
    f=>{f.line.text=f.row.text=f.line.text.replace('D:/demo/fixture/fake.png','使用者自行補寫')},
    f=>{f.line.text=f.row.text=f.line.text.replace('fake.png','fake.png\n另有一行')},
    f=>{f.row.authored[0][1]=f.line.text.length},f=>{f.row.authored[0][1]--},
    f=>{f.row.authored[0][0]+=2},
    f=>{f.line.quotedSelf=false},f=>{f.line.hasFiles=true},f=>{f.row.files=['附件']},
    f=>{f.line.unconfirmed=true},f=>{f.line.to=f.row.to={re:'other',at:['self']}}
  ]) {
    const f=threadBatch(t,'岑七七？','岑七七是我現編的',9,2)
    change(f)
    f.save()
    for (const r of await threadRound(f,2)) assert.doesNotMatch(r.text,/是我現編的/,String(change))
  }
})


function manualCase(t, hours=120, paired=false) {
  const answer=mine('岑七七是我現編的',hours)
  const ask={room,place:old,no:10,called:true,uid:'qq:44',speaker:'丙',at:answer.at-2000,text:'岑七七是誰取的？'}
  const f=fixture(t,'岑七七？',paired?[ask,answer]:[answer])
  f.lookupWord='岑七七'
  f.answerRow=answer
  f.short=paired?[ask,{...answer,replyNo:10}].map(r=>({...r,at:new Date(r.at).toISOString()})):[]
  if (!paired) {
    const rows=Array.from({length:45},(_,i)=>({at:now-i*1000-hour,room,place,speaker:'丙',text:'岑七七同詞干擾'+i}))
    assert.equal(chat.keepChat(f.db,rows,now,{all:true}),rows.length)
  }
  return f
}


function manualLookup(f, score=docs=>docs.map(()=>5)) {
  const calls=[]
  const memory=her.createMemoryFor(null,{groupLog:f.logFile,privateRows:()=>[],now:()=>now,here:f.group.turnTo,
    freshChat:()=>f.short??[],getPlaces:()=>({[old]:room,[place]:room}),peopleOf:()=>({named:()=>false}),
    rank:async(_,docs)=>{calls.push(docs);return score(docs)}})({cards:async()=>[]})
  return {memory,calls}
}


function removeAnswer(f, at=f.answerRow.at) {
  const db=new DatabaseSync(f.db)
  try { return db.prepare('DELETE FROM chat WHERE mine=1 AND at=?').run(at).changes } finally { db.close() }
}

test('FR-28、FR-38：明查獨立核對本批收件與目標，七十二小時外也能只交給正確的寫稿',async t=>{
  for (const hours of [30,120]) {
    const f=manualCase(t,hours)
    for (const id of [7,null,6,5,99,'無','7xyz']) {
      const {memory,calls}=manualLookup(f)
      const req=await round(f,{manual:memory,id})
      assert.deepEqual(calls.map(x=>x.length),[40])
      assert.equal(req.length,3)
      assert.equal(req[0].text.includes(f.answerRow.text),hours===30)
      assert.ok(req[1].tool.includes(f.answerRow.text))
      assert.equal(req[2].text.includes(f.answerRow.text),id===7||id===null,String(id))
    }
  }
})

test('FR-38：明查在查前、重排中與規劃後撤回，或收件在重排中被換掉，不流入下一層',async t=>{
  for (const hours of [30,120]) for (const when of ['before','during','after','changed']) {
    const f=manualCase(t,hours)
    const revoke=()=>withdraw(f.dir,'qq',[f.key],()=>{},now)
    if (when==='before') revoke()
    const {memory}=manualLookup(f,docs=>{
      if (when==='during') revoke()
      if (when==='changed') { f.row.uid='qq:88'; f.save() }
      return docs.map(()=>6)
    })
    const req=await round(f,{manual:memory,after:n=>{if(n===2 && when==='after')revoke()}})
    assert.equal(req[1].tool.includes(f.answerRow.text),when==='after',when)
    assert.match(req[1].tool,/同詞干擾/)
    assert.ok(!req[2].text.includes(f.answerRow.text),when)
  }
})

test('FR-38：多位叫她仍可明查，依實際問題與指定編號送達，沒有單一提問仍可查工具',async t=>{
  const f=manualCase(t)
  const extra={...f.line,no:8,uid:'qq:24',speaker:'丁',messageId:room+':82',text:'@你 今天好嗎？',to:{at:['self']},quotedSelf:false}
  f.batch.push(extra)
  f.rows.push({...extra,at:f.row.at,eventKey:sourceKey(room,extra.messageId),authored:[[3,extra.text.length]]})
  f.save()
  f.batchText=groupText(f.batch,new Date(now))
  const options={groupAudience:()=>({targets:new Map(f.batch.map(l=>[String(l.no),l]))})}
  for (const id of [7,8,null]) {
    const req=await round(f,{manual:manualLookup(f).memory,id,options})
    assert.ok(req[1].tool.includes(f.answerRow.text))
    assert.equal(req[2].text.includes(f.answerRow.text),id===7)
  }
  f.batch=[f.picture]
  f.batchText=groupText(f.batch,new Date(now))
  const req=await round(f,{manual:manualLookup(f).memory,id:6,options})
  assert.ok(req[1].tool.includes(f.answerRow.text))
  assert.ok(!req[2].text.includes(f.answerRow.text))
})

test('FR-28：完整語意排除句尾反諷、轉述和另件，較新反例不會獨占自述；名稱須有邊界',async t=>{
  for (const text of ['藍松果是我編的，才怪','藍松果是我編的。才怪！','藍松果是我編的，這句是錯的',
    '他當時的原話是，藍松果是我編的','對方原文如下。藍松果是我編的','聊的是另一隻小貓，藍松果是我取的']) {
    const f=fixture(t,question,[mine(statements[1],51),mine(text,1)])
    assert.equal(find(f)?.r.text,statements[1],text)
    const req=await round(f)
    for (const r of req) assert.ok(r.text.includes(statements[1]))
    const {memory}=manualLookup(f)
    let hits
    await memory({query:'藍松果'},found=>{hits=found})
    assert.deepEqual(hits.filter(h=>h.origin).map(h=>h.text),[statements[1]])
  }
  for (const [term,q] of [['藍松果','藍松果醬是誰命名的？'],['藍松果','紅藍松果是誰取的？'],['Car','Cartoon 是誰取的？'],
    ['藍松果','藍松果餅乾的名字是誰取的？'],['Car','BoxCar？']]) {
    const f=fixture(t,q,[mine(term+'是我命名的')])
    assert.equal(find(f,q),undefined,q)
    await manualLookup(f).memory({query:q},hits=>assert.ok(hits.every(h=>!h.origin),q))
  }
})

test('FR-28：舊答只讓位給仍有效且屬同一事件的更正，改口失效、低分或不同事件不遮舊答',async t=>{
  const older=mine('藍松果是你取的',51)
  for (const kind of ['remote','other','removed','unrelated','low','correction']) {
    const later=mine(kind==='other'?'聊的是另一隻小貓，藍松果是我取的':kind==='remote'?'藍松果是我取的':statements[1],
      ['remote','other'].includes(kind)?1:51-2/60)
    const q={at:later.at-2000,room,place:old,speaker:'甲',mine:false,text:kind==='unrelated'?'這是其他的話題':'藍松果到底誰取的'}
    const f=fixture(t,'查一下',[older,q,later])
    const {memory}=manualLookup(f,docs=>{
      if (kind==='removed') assert.equal(removeAnswer(f,later.at),1)
      return docs.map(d=>kind==='low' && d.includes(later.text)?-99:5)
    })
    const req=await round(f,{manual:memory})
    assert.ok(req[1].tool.includes(older.text))
    assert.equal(req[2].text.includes(older.text),kind!=='correction',kind)
    if (kind==='correction') assert.ok(req[2].text.includes(later.text))
  }
})

test('FR-28、FR-38：同列原話透過配對命中時也要重驗，失效不回流工具、評價和寫稿',async t=>{
  for (const kind of ['normal','replace','remove','after','wrong','revoke']) {
    const f=manualCase(t,120,true)
    const {memory,calls}=manualLookup(f,docs=>{
      if (kind==='replace') replace(f)
      if (kind==='remove') assert.equal(removeAnswer(f),1)
      
      return docs.map(d=>['wrong','revoke','after'].includes(kind) && d.startsWith('我：')?-99:5)
    })
    const req=await round(f,{manual:memory,id:kind==='wrong'?6:7,after:n=>{
      if (n===2 && kind==='after') removeAnswer(f)
      if (n===2 && kind==='revoke') withdraw(f.dir,'qq',[f.key],()=>{},now)
    }})
    assert.equal(calls.length,1)
    assert.ok(calls[0].some(d=>d.includes('岑七七是誰取的？') && d.includes(f.answerRow.text)))
    assert.equal(req[1].tool.includes(f.answerRow.text),!['remove','replace'].includes(kind),kind)
    if (['remove','replace'].includes(kind)) assert.doesNotMatch(req[1].tool,/\[m\w+-\d+\][^\n]*現編的/)
    assert.equal(req[2].text.includes(f.answerRow.text),kind==='normal',kind)
  }
})

test('FR-28：短檔留著已刪除或被替換的原答，重查不能讓舊配對復活，續行也要逐列核實',async t=>{
  for (const kind of ['before','replaced','continued','unchanged']) {
    const f=manualCase(t,120,true)
    if (kind==='before') assert.equal(removeAnswer(f),1)
    if (kind==='replaced') replace(f)
    const extra=mine('這個稱呼是先前的事',120-1/3600)
    if (kind==='continued' || kind==='unchanged') {
      assert.equal(chat.keepChat(f.db,[extra],now,{all:true}),1)
      f.short.push({...extra,part:true,at:new Date(extra.at).toISOString()})
    }
    const {memory}=manualLookup(f,docs=>{
      if (kind==='continued') assert.equal(removeAnswer(f,extra.at),1)
      return docs.map(d=>d.startsWith('我：')?-99:6)
    })
    const req=await round(f,{manual:memory})
    for (const s of [req[1].tool,req[2].text]) {
      assert.equal(s.includes(f.answerRow.text),kind==='unchanged',kind)
      assert.equal(s.includes(extra.text),kind==='unchanged',kind)
    }
  }
})

test('FR-38：兩名群友先後叫她，已撤回該名稱提問不轉交給另一人，其他命中仍可查',async t=>{
  const f=manualCase(t)
  const b={...f.line,no:8,uid:'qq:24',speaker:'丁',messageId:room+':82',text:'@你 幾點了？',to:{at:['self']},quotedSelf:false}
  f.batch.push(b)
  f.rows.push({...b,at:f.row.at,eventKey:sourceKey(room,b.messageId),authored:[[3,b.text.length]]})
  f.batchText=groupText(f.batch,new Date(now))
  f.save()
  withdraw(f.dir,'qq',[f.key],()=>{},now)
  const req=await round(f,{manual:manualLookup(f).memory,id:8,
    options:{groupAudience:()=>({targets:new Map(f.batch.map(l=>[String(l.no),l]))})}})
  assert.match(req[1].tool,/同詞干擾/)
  assert.ok(!req[1].tool.includes(f.answerRow.text))
  assert.ok(!req[2].text.includes(f.answerRow.text))
})

test('FR-28：同事件更正在規劃後失效，先前有出處且已過門檻的舊答仍保留',async t=>{
  const older=mine('藍松果是你取的',51), later=mine(statements[1],51-2/60)
  const q={at:later.at-2000,room,place:old,speaker:'甲',mine:false,text:'藍松果到底誰取的'}
  const f=fixture(t,'查一下',[older,q,later])
  const req=await round(f,{manual:manualLookup(f).memory,after:n=>{if(n===2)removeAnswer(f,later.at)}})
  assert.ok(req[1].tool.includes(later.text))
  assert.ok(req[2].text.includes(older.text))
  assert.ok(!req[2].text.includes(later.text))
})

test('FR-38：明查的本人自述在改稿前撤回，防抄也不可重帶，撤回檔損壞不影響其他命中',async t=>{
  const f=manualCase(t)
  f.answer=f.answerRow.text
  const req=await round(f,{manual:manualLookup(f).memory,after:n=>{if(n===3)withdraw(f.dir,'qq',[f.key],()=>{},now)}})
  assert.equal(req.length,4)
  assert.ok(req[2].text.includes(f.answerRow.text))
  assert.ok(!req[3].text.includes(f.answerRow.text))
  const g=manualCase(t)
  const {memory}=manualLookup(g,docs=>{
    fs.writeFileSync(path.join(g.dir,'withdrawals-qq.json'),'{')
    return docs.map(()=>6)
  })
  const guarded=await round(g,{manual:memory})
  assert.match(guarded[1].tool,/同詞干擾/)
  assert.ok(!guarded[1].tool.includes(g.answerRow.text))
  assert.ok(!guarded[2].text.includes(g.answerRow.text))
})

test('FR-28：兩個回答都有明確回覆編號時，只讓回同一個原問的更正取代舊答',async t=>{
  for (const same of [true,false]) {
    const first=mine('藍松果是你取的',51), fixed=mine('更正，藍松果是我取的',51-2/60)
    const q={room,place:old,no:10,called:true,uid:'qq:44',speaker:'甲',at:first.at-2000,text:'藍松果是誰取的？'}
    const other={...q,no:11,uid:'qq:45',speaker:'乙',at:fixed.at-2000}
    const rows=[q,{...first,replyNo:10},...(same?[]:[other]),{...fixed,replyNo:same?10:11}]
    const f=fixture(t,'查一下',rows)
    f.short=rows.map(r=>({...r,at:new Date(r.at).toISOString()}))
    const req=await round(f,{manual:manualLookup(f).memory})
    assert.ok(req[1].tool.includes(first.text))
    assert.ok(req[2].text.includes(fixed.text))
    assert.equal(req[2].text.includes(first.text),!same)
  }
})

test('FR-28、FR-38：明查指定本人別稱與不填人物時都核對有效收件，保留指定其他群友的查詢',async t=>{
  for (const person of ['汀晚','自己','你','我','晚晚',undefined]) {
    for (const when of ['ok','during','wrong','after']) {
      const f=manualCase(t,120,true)
      f.searchArgs={person}
      const cancel=()=>withdraw(f.dir,'qq',[f.key],()=>{},now)
      const {memory,calls}=manualLookup(f,docs=>{
        if (when==='during') cancel()
        return docs.map(()=>5)
      })
      const req=await round(f,{manual:memory,id:when==='wrong'?6:7,after:n=>{if(n===2&&when==='after')cancel()}})
      assert.equal(calls.length,1)
      assert.equal(req.length,3)
      assert.equal(req[1].tool.includes(f.answerRow.text),when!=='during',person+' '+when)
      assert.equal(/\[m\w+-\d+\][^\n]*岑七七是我現編的/.test(req[1].tool),when!=='during')
      assert.equal(req[2].text.includes(f.answerRow.text),when==='ok',person+' '+when)
    }
  }
  const f=fixture(t,'你去查一下',[{at:now-120*hour,room,place,speaker:'丙',text:'藍松果是今天的主題'}])
  f.searchArgs={person:'丙'}
  const req=await round(f,{manual:manualLookup(f).memory})
  for (const s of [req[1].tool,req[2].text]) assert.match(s,/丙.*藍松果是今天的主題/)
})

test('FR-38：明查名稱核對不受當批叫她的人數影響，省略名稱的查詢仍可接續當天否認',async t=>{
  const text='藍松果是我編的'
  for (const query of ['藍松果？','藍松果醬是誰命名的？','紅藍松果是誰取的？','紫海螺是誰取的？','去查一下','你自己去查一下記憶']) {
    for (const multi of [false,true]) {
      const f=fixture(t,query,[mine(text,120),mine(denial,0.01)])
      f.line.text=f.row.text=f.line.text.replace('先前的話',denial)
      f.row.authored=[[f.line.text.lastIndexOf(query),f.line.text.length]]
      if (multi) {
        const b={...f.line,no:8,uid:'qq:24',speaker:'丁',messageId:room+':82',text:'@你 幾點了？',to:{at:['self']},quotedSelf:false}
        f.batch.push(b)
        f.rows.push({...b,at:f.row.at,eventKey:sourceKey(room,b.messageId),authored:[[3,b.text.length]]})
      }
      f.save()
      f.batchText=groupText(f.batch,new Date(now))
      const allowed=query==='藍松果？' || query.includes('去查')
      for (const person of [undefined,'自己']) {
        f.searchArgs={person}
        const req=await round(f,{manual:manualLookup(f).memory,id:7,options:{
          groupAudience:()=>({targets:new Map(f.batch.map(l=>[String(l.no),l]))})
        }})
        assert.equal(req[1].tool.includes(text),allowed,query)
        assert.equal(req[2].text.includes(text),allowed,query)
        if (!allowed) assert.doesNotMatch(req[1].tool,/\[m\w+-\d+\][^\n]*藍松果是我編的/)
      }
    }
  }
})


function correctionCase(t,paired,person) {
  const older=mine('藍松果是你取的',120), later=mine('更正，藍松果是我取的',120-2/60)
  const q={at:paired?older.at-2000:later.at-2000,room,place:old,no:10,uid:'qq:44',called:true,speaker:'甲',text:'藍松果到底誰取的'}
  const rows=paired?[q,{...older,replyNo:10},{...later,replyNo:10}]:[older,q,later]
  const f=fixture(t,'藍松果？',rows)
  if (paired) f.short=rows.map(r=>({...r,at:new Date(r.at).toISOString()}))
  f.searchArgs={person}
  return {f,older,later}
}

test('FR-28、FR-38：舊答存續與更正分開重驗，指定本人、配對、刪改任一原列都不讓失效內容回流',async t=>{
  for (const paired of [false,true]) for (const person of [undefined,'汀晚']) {
    for (const when of ['during','later','after','changed','both','ok']) {
      const {f,older,later}=correctionCase(t,paired,person)
      const {memory}=manualLookup(f,docs=>{
        if (when==='during') assert.equal(removeAnswer(f,older.at),1)
        return docs.map(()=>5)
      })
      const req=await round(f,{manual:memory,after:n=>{
        if (n!==2) return
        if (when==='after'||when==='both') removeAnswer(f,older.at)
        if (when==='later'||when==='both') removeAnswer(f,later.at)
        if (when==='changed') {
          const db=new DatabaseSync(f.db)
          try { assert.equal(db.prepare("UPDATE chat SET text='替換內容',text_tw='替換內容' WHERE at=?").run(older.at).changes,1) }
          finally { db.close() }
        }
      }})
      const where=[paired,person,when].join(' ')
      assert.equal(req[1].tool.includes(older.text),when!=='during',where)
      assert.doesNotMatch(req[1].tool,/\[m\w+-\d+\][^\n]*藍松果是你取的/,where)
      assert.equal(req[2].text.includes(older.text),when==='later',where)
      assert.equal(req[2].text.includes(later.text),!['later','both'].includes(when),where)
    }
  }
})

test('FR-38：明查同一步共用短檔，跨過規劃與改稿仍重讀，十筆自述不讀十次短檔',async t=>{
  const rows=['是我現編的','是我取的','是我創造的','是我取名的','是我給取的','是我瞎編的','是我命名的','是我自己取的','是我編出來的','是我剛剛取名的']
  for (const count of [1,10]) {
    const f=fixture(t,'岑七七？',rows.slice(0,count).map((s,i)=>mine('岑七七'+s,120+i)))
    f.lookupWord='岑七七'
    f.rows=[...Array.from({length:7999},(_,i)=>({...f.row,no:120+i,room:'qq:'+ (80+Math.floor(i/2000)),
      speaker:'乙',eventKey:sourceKey(room,room+':'+(i+1000000)),text:'其他群的話'})),f.row]
    f.save()
    const original=fs.readFileSync
    let reads=0
    const spy=t.mock.method(fs,'readFileSync',function(p,...args) {
      if (p===f.logFile) reads++
      return original.call(fs,p,...args)
    })
    const start=performance.now(), steps=[]
    const req=await round(f,{manual:manualLookup(f).memory,after:()=>{steps.push(reads)}})
    const ms=performance.now()-start
    spy.mock.restore()
    t.diagnostic(JSON.stringify({short:8000,count,reads,steps,ms}))
    assert.equal(req[1].tool.split('\n').filter(s=>s.includes('岑七七是我')).length,count)
    assert.ok(req[2].text.includes('岑七七是我'))
    assert.ok(steps[1]>steps[0] && steps[2]>steps[1])
    assert.ok(reads<=5,String(reads))
  }
})

test('FR-38：同批另有人只說去查，不能接走已撤回的具名提問，也不能在改稿借回失效原列',async t=>{
  for (const before of [true,false]) {
    const f=manualCase(t)
    f.searchArgs={person:'晚晚'}
    const b={...f.line,no:8,uid:'qq:24',speaker:'丁',messageId:room+':82',text:'@你 你自己去查一下',to:{at:['self']},quotedSelf:false}
    f.batch.push(b)
    f.rows.push({...b,at:f.row.at,eventKey:sourceKey(room,b.messageId),authored:[[3,b.text.length]]})
    f.batchText=groupText(f.batch,new Date(now))
    f.save()
    if (before) withdraw(f.dir,'qq',[f.key],()=>{},now)
    const req=await round(f,{manual:manualLookup(f).memory,id:8,
      options:{groupAudience:()=>({targets:new Map(f.batch.map(l=>[String(l.no),l]))})}})
    assert.equal(req[1].tool.includes(f.answerRow.text),!before)
    assert.ok(!req[2].text.includes(f.answerRow.text))
  }
  for (const paired of [true,false]) for (const outdated of [true,false]) {
    const {f,older,later}=correctionCase(t,paired,'自己')
    const source=outdated ? older : later
    if (outdated) removeAnswer(f,later.at)
    f.answer=source.text
    const req=await round(f,{manual:manualLookup(f).memory,after:n=>{
      if (n===3) assert.equal(removeAnswer(f,source.at),1)
    }})
    assert.equal(req.length,4)
    assert.ok(req[2].text.includes(source.text))
    assert.ok(!req[3].text.includes(source.text))
  }
})

test('FR-28：指定本人只索引核對同事件原問，不把群友補進明查重排或工具結果',async t=>{
  const {f,older,later}=correctionCase(t,false,'我')
  const original=DatabaseSync.prototype.prepare
  let sql
  const spy=t.mock.method(DatabaseSync.prototype,'prepare',function(query,...args) {
    if (query.includes('INDEXED BY chat_at') && query.includes('instr(text_tw,')) sql=query
    return original.call(this,query,...args)
  })
  const {memory,calls}=manualLookup(f)
  const req=await round(f,{manual:memory})
  spy.mock.restore()
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].toSorted(),['我：'+older.text,'我：'+later.text].toSorted())
  assert.doesNotMatch(req[1].tool,/到底誰取的/)
  assert.ok(req[2].text.includes(later.text))
  assert.ok(!req[2].text.includes(older.text))
  const db=new DatabaseSync(f.db)
  try {
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(older.at+1,later.at,room,'藍松果').map(x=>x.detail)
    t.diagnostic(JSON.stringify({correction:plan}))
    assert.ok(plan.some(s=>s.includes('SEARCH chat USING INDEX chat_at')))
    assert.doesNotMatch(plan.join(' '),/SCAN chat\b|TEMP B-TREE/)
  } finally { db.close() }
})


async function challenged(t,hours,mode) {
  const first=mine('藍松果是你取的',hours), changed=mine('更正，藍松果是我取的',hours-2/60)
  const q={at:changed.at-2000,room,place:old,uid:'qq:44',no:10,called:true,speaker:'丙',text:'藍松果到底誰取的'}
  const challenge={...q,at:changed.at+10000,no:11,text:'你說錯了，藍松果是我取的'}
  const history=[first,q,changed,mode==='denial'?mine(denial,0.01):challenge,
    {...changed,at:changed.at+20000,text:'我再想一下'},
    ...Array.from({length:65},(_,i)=>({room,place:old,at:now-hour-i*500,uid:'qq:42',speaker:'乙',text:'其他話題'+i}))]
  if (mode==='overlap') history.splice(3,0,{...q,at:changed.at+5000,uid:'qq:47',speaker:'丁',no:12,text:'換個話題'})
  const f=fixture(t,'藍松果？',mode==='onlyCard'?history.filter(r=>r!==challenge):history)
  const rows=history.map(r=>({...r,at:new Date(r.at).toISOString()}))
  f.rows=[...rows,f.row]
  f.save()
  const rec=createAutoRecall({home:f.dir,groupLog:f.logFile,talkFile:path.join(f.dir,'talk'),vecFile:path.join(f.dir,'v'),
    now:()=>now,touch:false,frame:()=>true,embed:async docs=>docs.map(s=>s.includes('你說錯了')?[0,1]:[1,0]),
    rank:async(_,docs)=>docs.map(s=>s.includes('到底誰取的')?8:1)})
  await rec.warm()
  if (['rotated','onlyCard','overlap'].includes(mode)) {
    f.rows=[f.row]
    f.save()
  }
  const memory=her.createMemoryFor(null,{groupLog:f.logFile,privateRows:()=>[],now:()=>now,here:f.group.turnTo,
    freshChat:()=>f.rows.length===1?[]:rows,getPlaces:()=>({[old]:room,[place]:room}),peopleOf:()=>({named:()=>false}),
    rank:async(_,docs)=>docs.map(()=>6)})(rec)
  const options={chatLines:()=>rows.slice(-50).map(l=>l.speaker+'：'+l.text).join('\n')}
  return {f,first,changed,memory,options}
}

test('FR-28、FR-38：群友糾正過的原答不能從首次聯想補回，明查只恢復仍有效的舊答',async t=>{
  for (const hours of [120,51]) for (const mode of ['card','rotated','denial','overlap','onlyCard']) {
    const {f,first,changed,memory,options}=await challenged(t,hours,mode)
    const req=await round(f,{manual:memory,options})
    const valid=mode==='denial'
    assert.equal(req.length,3)
    if (!valid) assert.match(req[1].tool,/（接著）丙：你說錯了/)
    assert.equal(req[0].text.includes(changed.text),valid && hours<72,mode)
    assert.equal(req[2].text.includes(changed.text),valid,mode)
    assert.equal(req[2].text.includes(first.text),!valid,mode)
    
    if (!valid) {
      assert.doesNotMatch(req[1].tool.split('翻到的記憶：')[0],/\[m\w+-\d+\][^\n]*更正，藍松果是我取的/)
      assert.match(req[1].tool,/更正，藍松果是我取的（接著）丙：你說錯了/)
    }
  }
})

test('FR-28、FR-38：不發工具也排除已知錯答，輪替短檔仍驗實際群號、原句和時間，不抹除本人否認前的原話',async t=>{
  for (const mode of ['card','rotated','denial','onlyCard','overlap']) {
    const {f,changed,options}=await challenged(t,51,mode)
    const req=await round(f,{options})
    assert.equal(req.length,2)
    for (const r of req) assert.equal(r.text.includes(changed.text),mode==='denial',mode)
  }
})


async function lookupBatch(t,wide,revoke,split=false) {
  const answer=mine('岑七七是我現編的',120)
  const f=fixture(t,'岑七七？',[answer])
  const contextFile=path.join(f.dir,'ctx')
  const rows=Array.from({length:9},(_,i)=>({at:now-hour-i*1000,room,place:place+'園'.repeat(wide?43:0),
    speaker:'丙',text:'岑七七同詞干擾'+i+'甲'.repeat(wide?195:0)}))
  assert.equal(chat.keepChat(f.db,rows,now,{all:true}),9)
  let runs=0
  const {memory}=manualLookup(f,docs=>{
    if (++runs===2 && revoke) withdraw(f.dir,'qq',[f.key],()=>{},now)
    return docs.map(()=>6)
  })
  const seen=[]
  
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}})
  const first=call('a','query_memory',{query:'岑七七'}), second=call('b','query_memory',{query:'岑七七',person:'自己'})
  const options={contextFile,ask:async({messages,tools})=>{
    const guide=tools?.find(x=>x.function?.name==='reply')?.function.parameters.properties.memory_marks?.description ?? ''
    const outputs=messages.filter(x=>x.role==='tool').map(m=>m.content)
    const content=messages[1].content
    seen.push({guide,outputs,text:Array.isArray(content)?content[0].text:content})
    if (seen.length===1) return {message:{tool_calls:split?[first]:[first,second]},usage:{}}
    if (split && seen.length===2) return {message:{tool_calls:[second]},usage:{}}
    if (seen.length===(split?3:2)) {
      const id=/2=(m[\da-f]+-\d+)\b/.exec(guide)?.[1] ?? /\[(m[\da-f]+-\d+)\]/.exec(outputs[0])?.[1]
      return {message:{tool_calls:[call('c','reply',{msg_id:7,chat_anlyze:'聊名稱',memory_marks:id+':used'})]},usage:{}}
    }
    return {message:{content:'好的呀'},usage:{}}
  }}
  await round(f,{manual:memory,options})
  assert.equal(runs,2)
  const record=JSON.parse(fs.readFileSync(contextFile,'utf8').trim())
  const ref=memoryRef('group',answer.place,answer.at,answer.speaker,answer.text)
  return {seen,answer,ref,marks:record.memory ?? []}
}

test('FR-38：兩筆查詢同批交付前撤回，只為實際完整行給評價和行號對照',async t=>{
  for (const wide of [true,false]) for (const revoke of [true,false]) {
    const {seen,answer,ref,marks}=await lookupBatch(t,wide,revoke)
    assert.equal(seen.length,3)
    const {outputs,guide}=seen[1]
    assert.equal(outputs.length,2)
    assert.ok(outputs.every(x=>x.length<=2500))
    assert.equal(outputs.some(x=>x.includes(answer.text)),!revoke)
    assert.equal(seen[2].text.includes(answer.text),!revoke)
    assert.equal(marks.filter(m=>m.ref===ref).length,revoke?0:2)
    assert.equal(marks.length,revoke?9:11)
    const used=marks.filter(m=>m.mark==='used')
    assert.equal(used.length,1)
    assert.equal(used[0].ref===ref,!revoke)
    if (wide && !revoke) assert.match(guide,/第1次 query_memory 結果行號.*2=m/)
    if (wide && revoke) assert.doesNotMatch(guide,/\b2=m/)
    for (const [,number,id] of guide.matchAll(/(\d+)=(m[\da-f]+-\d+)/g)) {
      const hit=marks.find(m=>m.id===id)
      assert.ok(hit)
      assert.equal(outputs[0].split('\n')[Number(number)-1].includes(answer.text),hit.ref===ref)
    }
  }
})

test('FR-38：前次交付後才撤回，歷史觀測保留但下一次規劃與寫稿不再顯示，行號不誤指',async t=>{
  for (const wide of [false,true]) {
    const {seen,answer,ref,marks}=await lookupBatch(t,wide,true,true)
    assert.equal(seen.length,4)
    assert.ok(seen[1].outputs[0].includes(answer.text))
    assert.ok(seen[2].outputs.every(x=>!x.includes(answer.text)))
    assert.ok(!seen[3].text.includes(answer.text))
    const historical=marks.filter(m=>m.ref===ref)
    assert.equal(historical.length,1)
    assert.equal(historical[0].mark,undefined)
    assert.ok(!seen[2].guide.includes('='+historical[0].id+'、'))
    const rows=seen[2].outputs[0].split('\n')
    for (const [,number,id] of seen[2].guide.matchAll(/(\d+)=(m[\da-f]+-\d+)/g)) {
      assert.notEqual(id,historical[0].id)
      const original=seen[1].guide.match(new RegExp('(\\d+)='+id+'\\b'))?.[1]
      assert.ok(original)
      assert.equal(rows[Number(number)-1],seen[1].outputs[0].split('\n')[Number(original)-1])
    }
  }
})

test('FR-28：歸屬原問在判斷唯一之前統一大小寫與空白，兩個同名追問不能當成唯一',async t=>{
  for (const [name,labels] of [['BlueFox',['BlueFox']],['BlueFox',['bluefox']],['藍松果',['藍 松果']],['藍松果',['藍\t松果']],
    ['BlueFox',['bluefox','BlueFox']],['藍松果',['藍松果','藍 松果']]]) for (const person of [undefined,'我']) {
    const before=mine(name+'是你取的',120),later=mine('更正，'+name+'是我取的',120-2/60)
    const paired=labels.length===1
    const qs=labels.map((label,i)=>({at:(paired?before.at:later.at)-2000+1000*i,room,place:old,no:10+i,
      uid:'qq:'+(44+i),called:true,speaker:['甲','丁'][i],text:label+'到底誰取的'}))
    const rows=paired?[...qs,{...before,replyNo:10},{...later,replyNo:10}]:[before,...qs,later]
    const f=fixture(t,name+'？',rows)
    if (paired) f.short=rows.map(r=>({...r,at:new Date(r.at).toISOString()}))
    f.lookupWord=name
    f.searchArgs={person}
    const req=await round(f,{manual:manualLookup(f).memory})
    assert.ok(req[2].text.includes(later.text),labels.join())
    assert.equal(req[2].text.includes(before.text),!paired,labels.join())
    assert.equal(req[1].tool.split('\n').find(l=>l.includes(before.text))?.startsWith('[m'),!paired,labels.join())
  }
})

test('FR-28、FR-38：同批明查只有一次找到延伸卡，糾正只作用在同一原列，先後順序不影響交付',async t=>{
  for (const which of [1,2]) for (const same of [true,false]) {
    const first=mine('藍松果是你取的',51), changed=mine('更正，藍松果是我取的',51-2/60)
    const q={at:changed.at-2000,room,place:old,speaker:'丙',text:'藍松果到底誰取的'}
    const f=fixture(t,'藍松果？',[first,q,changed])
    const doc='丙：'+q.text+'\n我：'+changed.text
    const card={src:'群裡 2026-12-23 15:02（'+old+'）',doc,text:doc+'（接著）丙：你說錯了，藍松果是我取的',
      correctedAt:[changed.at+(same?0:1000)]}
    let queries=0
    const memory=her.createMemoryFor(null,{groupLog:f.logFile,privateRows:()=>[],now:()=>now,here:f.group.turnTo,
      freshChat:()=>[],getPlaces:()=>({[old]:room,[place]:room}),peopleOf:()=>({named:()=>false}),
      rank:async(_,docs)=>docs.map(()=>6)})({cards:async()=>++queries===which?[card]:[]})
    const seen=[]
    const options={ask:async({messages})=>{
      const body=messages[1].content
      seen.push({text:Array.isArray(body)?body[0].text:body,tools:messages.filter(m=>m.role==='tool').map(m=>m.content)})
      if (seen.length===1) return {message:{tool_calls:[1,2].map(i=>({id:'q'+i,type:'function',
        function:{name:'query_memory',arguments:JSON.stringify({query:'藍松果',person:i===2?'自己':''})}}))},usage:{}}
      if (seen.length===2) return {message:{tool_calls:[{id:'r',type:'function',
        function:{name:'reply',arguments:JSON.stringify({msg_id:7,chat_anlyze:'聊名稱'})}}]},usage:{}}
      return {message:{content:'好的呀'},usage:{}}
    }}
    await round(f,{manual:memory,options})
    assert.equal(queries,2)
    assert.equal(seen.length,3)
    assert.ok(seen[0].text.includes(changed.text))
    assert.equal(seen[1].text.includes(changed.text),!same)
    assert.equal(seen[2].text.includes(changed.text),!same)
    assert.equal(seen[2].text.includes(first.text),same)
    for (const output of seen[1].tools) {
      const raw=output.split('翻到的記憶：')[0]
      assert.equal(/\[m\w+-\d+\][^\n]*更正，藍松果是我取的/.test(raw),!same)
      assert.equal(/\[m\w+-\d+\][^\n]*藍松果是你取的/.test(raw),same)
    }
  }
})

test('FR-28：原列糾正只核對同群原答，保留其他事件，查核只回布林、走索引且鎖住不等',async t=>{
  const {f,changed}=await challenged(t,51,'onlyCard')
  let sql,params
  const original=DatabaseSync.prototype.prepare
  const spy=t.mock.method(DatabaseSync.prototype,'prepare',function(query,...args){
    const stmt=original.call(this,query,...args)
    if (query.includes('WITH nearby AS') && query.includes('JOIN talk')) {
      sql=query
      const get=stmt.get.bind(stmt)
      stmt.get=(...values)=>{ params=values; return get(...values) }
    }
    return stmt
  })
  assert.equal(find(f),undefined)
  spy.mock.restore()
  const db=new DatabaseSync(f.db)
  try {
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...params).map(x=>x.detail)
    assert.ok(plan.some(s=>s.includes('SEARCH chat USING INDEX chat_at')))
    assert.ok(plan.some(s=>s.includes('SEARCH t USING INDEX sqlite_autoindex_talk')))
    assert.doesNotMatch(plan.join(' '),/SCAN (?:chat|talk|t|n)\b|TEMP B-TREE/)
    assert.equal(db.prepare(sql).get(...params),undefined)
    assert.equal(db.prepare('UPDATE chat SET room=? WHERE at=?').run('qq:92',changed.at+20000).changes,1)
    assert.deepEqual(Object.keys(db.prepare(sql).get(...params)),['1'])
    const hit=find(f)
    assert.equal(hit.r.text,changed.text)
    db.exec('BEGIN EXCLUSIVE')
    const start=performance.now()
    assert.equal(hit.valid(),false)
    const wait=performance.now()-start
    db.exec('ROLLBACK')
    assert.ok(wait<400)
    t.diagnostic(JSON.stringify({verification:plan,wait}))
  } finally { db.close() }
  for (const mode of ['adjacent','quote','otherRoom','wrongQuote','bot','late','mine','unrelated']) {
    const answer=mine(statements[1],37), earlier=mine(statements[2],51)
    const mark={room,place:old,at:answer.at+(mode==='late'?181000:3000),speaker:'丁',text:'你說錯了'}
    if (mode==='mine') {mark.mine=true;mark.speaker='你'}
    if (mode==='otherRoom') mark.room='qq:24'
    if (mode==='bot') mark.bot=true
    if (mode==='quote'||mode==='wrongQuote') mark.text='（回覆 你那則「'+(mode==='quote'?answer.text:'不同的事')+'」）\n你說錯了'
    const rows=[earlier,answer]
    if (mode==='quote'||mode==='unrelated') rows.push({...mark,at:answer.at+1000,speaker:'丙',text:'另一件事'})
    const g=fixture(t,'藍松果？',[...rows,mark])
    assert.equal(find(g)?.r.text,['adjacent','quote'].includes(mode)?earlier.text:answer.text,mode)
  }
})


async function attributionRound(t,{hours=51,feedback,other=false,oldFix=false,quoted=false,onlyCard=false,person}) {
  const first=mine('藍松果是你取的',hours), changed=mine('更正，藍松果是我取的',hours-2/60)
  const ask={room,place:old,at:changed.at-2000,uid:'qq:44',no:10,called:true,speaker:'丙',text:'藍松果到底誰取的'}
  const prior={...ask,at:first.at+10000,no:9,text:'（回覆 你那則「'+first.text+'」）\n你說錯了，藍松果是丁取的'}
  const follow={...ask,...(other?{speaker:'乙',uid:'qq:47'}:{}),at:changed.at+10000,no:11,
    text:(quoted?'（回覆 你那則「'+changed.text+'」）\n':'')+feedback}
  const history=[first,...(oldFix?[prior]:[]),ask,changed,follow,{...changed,at:changed.at+20000,text:'我再想一下'},
    ...Array.from({length:65},(_,i)=>({room,place:old,at:now-2*hour+i*500,uid:'qq:42',speaker:'乙',text:'其他話題'+i}))]
  const f=fixture(t,'藍松果？',onlyCard?history.filter(r=>r!==follow):history)
  f.searchArgs={person}
  const rows=history.map(r=>({...r,at:new Date(r.at).toISOString()}))
  f.rows=[...rows,f.row]
  f.save()
  
  const rec=createAutoRecall({home:f.dir,groupLog:f.logFile,talkFile:path.join(f.dir,'talk'),vecFile:path.join(f.dir,'v'),
    now:()=>now,touch:false,frame:()=>true,embed:async docs=>docs.map(s=>s.includes(ask.text)?[1,0]:[0,1]),
    rank:async(_,docs)=>docs.map(s=>s.includes(ask.text)?8:1)})
  await rec.warm()
  if (onlyCard) {f.rows=[f.row];f.save()}
  const memory=her.createMemoryFor(null,{groupLog:f.logFile,privateRows:()=>[],now:()=>now,here:f.group.turnTo,
    freshChat:()=>onlyCard?[]:rows,getPlaces:()=>({[old]:room,[place]:room}),peopleOf:()=>({named:()=>false}),
    rank:async(_,docs)=>docs.map(()=>6)})(rec)
  const req=await round(f,{manual:memory,options:{chatLines:()=>rows.slice(-50).map(l=>l.speaker+'：'+l.text).join('\n')}})
  assert.equal(req.length,3)
  return {first,changed,plan:req[0].text,writer:req[2].text,raw:req[1].tool.split('翻到的記憶：')[0],tool:req[1].tool}
}

test('FR-28、FR-38：確認與反駁依實際歸屬區分，另一人接話和原問者往來卡均不會推翻別件事',async t=>{
  for (const feedback of ['沒錯，那是你取的','那是你今天要玩的遊戲嗎？','你說錯了，紫海螺是我取的',
    '沒錯，我也記得','我沒說你說錯了','你自己說的對','你說錯了嗎？','他說「你說錯了」','你說錯了，藍松果醬是我取的',
    '你說錯了，藍松果是我今天要玩的遊戲','你說錯了，藍松果是我取的嗎？','（回覆 丁那則「別的事」）你說錯了']) {
    for (const other of [true,false]) for (const hours of [51,120]) {
      const {plan,writer,raw,first,changed}=await attributionRound(t,{feedback,other,hours})
      assert.equal(plan.includes(changed.text),hours<72,feedback)
      assert.ok(writer.includes(changed.text),feedback)
      assert.ok(!writer.includes(first.text),feedback)
      assert.match(raw,/\[m\w+-\d+\][^\n]*更正，藍松果是我取的/)
    }
  }
})

test('FR-28、FR-38：兩答各自驗證，原列失效的四種組合在短檔輪替和跨七十二小時時一致',async t=>{
  for (const hours of [51,120]) for (const oldFix of [true,false]) for (const newFix of [true,false]) {
    for (const person of [undefined,'自己']) {
      const feedback=newFix?'你說錯了，藍松果是丁取的':'沒錯，那是你取的'
      const {plan,writer,raw,first,changed}=await attributionRound(t,{hours,oldFix,feedback,person})
      const which=[hours,oldFix,newFix,person].join(' ')
      assert.equal(plan.includes(changed.text),hours<72 && !newFix,which)
      assert.equal(writer.includes(first.text),!oldFix && newFix,which)
      assert.equal(writer.includes(changed.text),!newFix,which)
      assert.equal(/\[m\w+-\d+\][^\n]*你（[^）]+）：藍松果是你取的/.test(raw),!oldFix && newFix,which)
      assert.equal(/\[m\w+-\d+\][^\n]*更正，藍松果是我取的/.test(raw),!newFix,which)
      if (oldFix) assert.ok(!raw.includes('你（'+old+'）：'+first.text))
    }
  }
})

test('FR-28、FR-38：歸屬接話的明確引用、往來卡和相鄰原列使用相同判斷',async t=>{
  for (const [feedback,disputed] of [['沒錯，那是你取的',false],['你說錯了，紫海螺是丙取的',false],
    ['你說錯了',true],['你記錯了，藍松果是我取的',true],['你说错了，蓝松果是丁取的',true],
    ['@你 你說錯了，藍 松果是我取的！',true],['你記錯了：藍松果不是你取的。',true]]) {
    for (const onlyCard of [false,true]) for (const quoted of [true,false]) {
      const {plan,writer,first,changed,tool}=await attributionRound(t,{feedback,onlyCard,quoted})
      const which=[feedback,onlyCard,quoted].join(' ')
      assert.equal(plan.includes(changed.text),!disputed,which)
      assert.equal(writer.includes(changed.text),!disputed,which)
      assert.equal(writer.includes(first.text),disputed,which)
      if (disputed) assert.ok(tool.includes('（接著）丙：'),which)
    }
  }
})

test('FR-28、FR-38：水平空白在原句、原問、當批提問和查詢詞一致處理，保持原文與重排名額',async t=>{
  for (const [name,stored,ask,query] of [['BlueFox','Blue Fox','bluefox','BlueFox'],
    ['BlueFox','Blue\tFox','BLUE FOX','BlueFox'],['BlueFox','BlueFox','Blue Fox','Blue Fox'],
    ['BlueFox','Blue\u00a0Fox','Blue\u3000Fox','B l u e F o x'],['BlueFox','BlueFox','B l u e F o x','Blue Fox'],
    ['岑七七','岑七七','岑 七七','岑七七'],['岑七七','岑七七','岑七 七','岑七七'],
    ['岑七七','岑 七七','岑\t七七','岑 七 七'],['藍松果','藍　松果','蓝 松果','藍松果']]) {
    for (const hours of [51,120]) for (const person of [undefined,'自己']) {
      const before=mine(name+'是你取的',hours),after=mine('更正，'+stored+'是我取的',hours-2/60)
      const q={at:after.at-2000,room,place:old,speaker:'丙',text:ask+'到底誰取的'}
      const f=fixture(t,ask+'？',[before,q,after])
      f.searchArgs={person}
      f.lookupWord=query
      const {memory,calls}=manualLookup(f)
      const req=await round(f,{manual:memory})
      const visible=after.text.replace(/\s+/g,' '), which=[name,stored,ask,query,hours,person].join(' ')
      assert.equal(req.length,3)
      assert.equal(req[0].text.includes(visible),hours<72,which)
      assert.equal(calls.length,1,which)
      assert.ok(calls[0].length<=40 && calls[0].some(s=>s.includes(visible)),which)
      assert.ok(req[1].tool.includes(visible),which)
      assert.ok(req[2].text.includes(visible),which)
      assert.ok(!req[2].text.includes(before.text),which)
    }
  }
})

test('FR-28、FR-38：名稱分隔只容許同句水平空白，不跨行、跨子句或錯借另一名稱的一段',async t=>{
  for (const [name,words] of [['岑七七','岑 七七'],['岑七七','岑七 七'],['岑七七','岑　七七'],['BlueFox','Blue\tFox']]) {
    const f=fixture(t,words+'？',[mine(name+'是我取的',37)])
    assert.equal(find(f,words+'？')?.term,name.toLowerCase(),words)
    for (const req of await round(f)) assert.ok(req.text.includes(name+'是我取的'))
  }
  for (const [name,q] of [['BlueFox','Blue\nFox？'],['BlueFox','Blue，Fox？'],['BlueFox','Blue Foxes？'],
    ['Blue','Blue Fox？'],['Fox','Blue Fox？'],['藍松果','藍 松果 醬是誰取的？'],['岑七七','岑。七七？'],['岑七七','岑七\n七？']]) {
    const f=fixture(t,q,[mine(name+'是我取的',37)])
    f.lookupWord=name
    assert.equal(find(f,q),undefined,q)
    const req=await round(f,{manual:manualLookup(f).memory})
    assert.ok(!req[0].text.includes(name+'是我取的'),q)
    assert.ok(!req[2].text.includes(name+'是我取的'),q)
  }
  for (const q of ['Blue','Fox','Blue\nFox','Blue，Fox','Blue Foxes']) {
    const f=fixture(t,'查一下',[mine('Blue Fox是你取的',120),mine('Blue Fox是我取的',119)])
    f.lookupWord=q
    const req=await round(f,{manual:manualLookup(f).memory})
    assert.doesNotMatch(req[2].text,/Blue Fox是[你我]取的/,q)
  }
})

test('FR-28、FR-38：橋接全文和未壓縮原文都能核實兩次糾正，額外空白不讓舊答或更正回流',async t=>{
  for (const gap of ['　','\t','  ','\u00a0',' ']) for (const raw of [false,true]) {
    const name='岑'+gap+'七七'
    for (const hours of [51,120]) for (const person of [undefined,'自己']) {
      const first=mine(name+'是你取的',hours), later=mine('更正，'+name+'是我取的',hours-2/60)
      const q={room,place:old,at:later.at-2000,speaker:'丙',text:'岑七七到底誰取的'}
      
      const challenge=r=>({...q,at:r.at+10000,speaker:'丁',
        text:(raw?'（回覆 你那則「'+r.text+'」）':quoteLine('你',r.text))+'\n你說錯了，岑七七是我取的'})
      const f=fixture(t,'岑 七七？',[first,challenge(first),q,later,challenge(later)])
      f.lookupWord='岑七七'
      f.searchArgs={person}
      const where=JSON.stringify([gap,raw,hours,person])
      const req=await round(f,{manual:manualLookup(f).memory})
      assert.equal(req.length,3)
      assert.doesNotMatch(req[0].text,/岑\s*七七是我取的/,where)
      assert.doesNotMatch(req[1].tool,/\[m\w+-\d+\][^\n]*岑\s*七七是[你我]取的/,where)
      assert.doesNotMatch(req[2].text,/岑\s*七七是[你我]取的/,where)
    }
  }
})

test('FR-28：引文全句依橋接保留分行，錯人、跨行、摘要、後綴與只引一部分均非同答',t=>{
  const answer=mine('更正，岑　七七是我取的',37)
  const shown=quoteLine('你',answer.text)
  assert.equal(shown,'（回覆 你那則「更正，岑 七七是我取的」）')
  for (const [head,actual] of [[shown,true],['（回覆 你那則「'+answer.text+'」）',true],
    [quoteLine('你',answer.text.replace('　','\n')),false],[quoteLine('你',answer.text.replace('　','\u2028')),false],
    [quoteLine('你',answer.text.slice(3)),false],[quoteLine('你',answer.text+'的確如此'),false],
    [quoteLine('丁',answer.text),false],[quoteLine('你',answer.text,1),false],
    [quoteLine('你',answer.text+'…'),false],[quoteLine('你',answer.text+'附'.repeat(310)),false],
    [quoteLine('你',answer.text.replace('　','')),false],[quoteLine('你',answer.text.replace('　','\uFEFF')),false]]) {
    const key=JSON.stringify(head)
    const follow={room,place:old,at:answer.at+2000,speaker:'丁',text:head+'\n你說錯了'}
    const card='丁：之前的事\n我：'+answer.text+'（接著）丁：'+follow.text
    const f=fixture(t,'岑七七？',[answer,{...follow,speaker:'乙',at:answer.at+500,text:'另一件事'},follow])
    assert.equal(Boolean(find(f,'岑七七？')),!actual,key)
    assert.equal(cardFixes(card).length,Number(actual),key)
  }
})


async function questionOrder(t, name, questions, {person,linked=false,hours=120}={}) {
  const term=name.replace(/[ \t　]/gu,'')
  const first=mine(term+'是你取的',hours), later=mine('更正，'+name+'是我取的',hours-2/60)
  const qs=questions.map((q,i)=>({room,place:old,at:(linked?first:later).at-(questions.length-i)*1000,
    speaker:i%2?'丁':'甲',uid:'qq:'+(44+i),no:10+i,called:true,...(typeof q==='string'?{text:q+'到底誰取的'}:q)}))
  const rows=linked?[...qs,{...first,replyNo:linked[0]},{...later,replyNo:linked[1]}]:[first,...qs,later]
  const f=fixture(t,name+'？',rows)
  if (linked) f.short=rows.map(r=>({...r,at:new Date(r.at).toISOString()}))
  f.lookupWord=term
  f.searchArgs={person}
  const {memory,calls}=manualLookup(f)
  const req=await round(f,{manual:memory})
  const where=JSON.stringify([name,questions,person,linked,hours])
  assert.equal(calls.length,1,where)
  assert.ok(calls[0].length<=40,where)
  assert.ok(req[2].text.includes(later.text),where)
  const line=req[1].tool.split('\n').find(s=>s.includes(first.text))
  assert.ok(line,where)
  return {writer:req[2].text.includes(first.text),rated:line.startsWith('[m'),where}
}

test('FR-28、FR-38：完整歸屬追問才計入唯一性，長名先後都不能讓已更正的短名舊答復活',async t=>{
  for (const [name,long] of [['Blue Fox','BlueFoxes'],['岑 七七','岑七七七'],['藍 松果','藍松果醬']]) {
    for (const qs of [[long,name],[name,long],[long,long,name],[name,long,long]]) for (const person of [undefined,'自己']) {
      const {writer,rated,where}=await questionOrder(t,name,qs,{person})
      assert.equal(writer,false,where)
      assert.equal(rated,false,where)
    }
  }
})

test('FR-28：歸屬原問身分、完整問句和群號在計數前核實，不把同名陳述或別人引文當成追問',async t=>{
  const name='藍 松果', text='藍松果到底誰取的'
  const other=[{text,bot:true},{text,mine:true,speaker:'你'},{text,room:'qq:92'},
    {text,speaker:'有人'},{text:'藍松果很好看'},{text:'藍松果是誰'},{text:'藍\n松果到底誰取的'},
    {text:quoteLine('丁',text)+'\n這是什麼'},{text:'大藍松果到底誰取的'}]
  for (const q of other) {
    for (const qs of [[q],[q,{text:'@你 蓝　松果這個名字究竟是誰命名的？'}]]) {
      const {writer,rated,where}=await questionOrder(t,name,qs,{person:'自己'})
      assert.equal(writer,qs.length===1,where)
      assert.equal(rated,qs.length===1,where)
    }
  }
  
  for (const when of ['text','bot']) {
    const {f,older,later}=correctionCase(t,false,'自己')
    const db=new DatabaseSync(f.db)
    try {
      if (when==='text') assert.equal(db.prepare("UPDATE chat SET text='藍松果醬是誰取的' WHERE mine=0").run().changes,1)
      const req=await round(f,{manual:manualLookup(f).memory,after:n=>{
        if (when==='bot' && n===2) assert.equal(db.prepare('UPDATE chat SET bot=1 WHERE mine=0').run().changes,1)
      }})
      assert.ok(req[2].text.includes(later.text),when)
      assert.ok(req[2].text.includes(older.text),when)
    } finally { db.close() }
  }
})

test('FR-28：同名多問仍有歧義，兩答確實回同一原問時才按回覆編號配對',async t=>{
  for (const person of [undefined,'自己']) for (const linked of [false,[10,10],[10,11]]) {
    const {writer,rated,where}=await questionOrder(t,'Blue Fox',['BLUEFOX','Blue Fox'],{linked,person})
    assert.equal(writer,!linked || linked[0]!==linked[1],where)
    assert.equal(rated,!linked || linked[0]!==linked[1],where)
  }
  for (const linked of [[10,10],[10,11]]) {
    const q={at:now-120*hour-1000,text:'Blue Fox是誰取的'}
    const {writer,rated,where}=await questionOrder(t,'Blue Fox',[q,q],{linked,person:'自己'})
    assert.equal(writer,linked[0]!==linked[1],where)
    assert.equal(rated,linked[0]!==linked[1],where)
  }
})

test('FR-28、FR-38：往來卡依原列保留引文分行，不能把單行摘要誤當原答',async t=>{
  for (const gap of ['\n','\u2028','　','\t','']) for (const rotated of [false,true]) {
    const answer=mine('更正，岑　七七是我取的',51)
    const ask={room,place:old,at:answer.at-2000,uid:'qq:44',no:10,speaker:'丙',text:'岑七七到底誰取的'}
    const reply={...ask,at:answer.at+2000,no:11,text:quoteLine('你',answer.text.replace('　',gap))+'\n你說錯了'}
    const history=[ask,answer,reply,{...answer,at:answer.at+4000,text:'想一下'}]
    const f=fixture(t,'岑七七？',history)
    f.lookupWord='岑七七'
    f.rows=[...history.map(r=>({...r,at:new Date(r.at).toISOString()})),f.row]
    f.save()
    const rec=createAutoRecall({home:f.dir,groupLog:f.logFile,talkFile:path.join(f.dir,'talk'),vecFile:path.join(f.dir,'v'),
      now:()=>now,touch:false,frame:()=>true,embed:async docs=>docs.map(s=>s.includes(ask.text)?[1,0]:[0,1]),
      rank:async(_,docs)=>docs.map(s=>s.includes(ask.text)?8:1)})
    await rec.warm()
    if (rotated) { f.rows=[f.row]; f.save() }
    const memory=her.createMemoryFor(null,{groupLog:f.logFile,privateRows:()=>[],now:()=>now,here:f.group.turnTo,
      freshChat:()=>f.rows,getPlaces:()=>({[old]:room,[place]:room}),peopleOf:()=>({named:()=>false}),
      rank:async(_,docs)=>docs.map(()=>6)})(rec)
    const req=await round(f,{manual:memory})
    const want=!['　','\t'].includes(gap)
    const which=JSON.stringify([gap,rotated])
    assert.equal(req[0].text.includes('更正，岑 七七是我取的'),want,which)
    assert.equal(req[2].text.includes('更正，岑 七七是我取的'),want,which)
    assert.match(req[1].tool,/（接著）丙：/,which)
  }
})

test('FR-28：引文核實要求完整往來，不能用同名群的答句、卡片前綴或截到反駁處的摘要',async t=>{
  const {f,changed}=await challenged(t,51,'onlyCard')
  const db=new DatabaseSync(f.db)
  try {
    const reply=db.prepare('UPDATE talk SET reply=? WHERE at=?')
    const heard=db.prepare('UPDATE talk SET heard=? WHERE at=?')
    const follow=changed.at+20000
    assert.equal(heard.run(quoteLine('你',changed.text)+' 你說錯了',follow).changes,1)
    assert.equal(find(f),undefined)
    assert.equal(reply.run(changed.text+' 另一則話',changed.at).changes,1)
    assert.equal(find(f)?.r.text,changed.text)
    assert.equal(reply.run(changed.text,changed.at).changes,1)
    assert.equal(heard.run(quoteLine('你',changed.text)+' 你說錯了'.padStart(120-quoteLine('你',changed.text).length),follow).changes,1)
    assert.equal(find(f)?.r.text,changed.text)
    assert.equal(heard.run(quoteLine('你',changed.text)+' 你說錯了',follow).changes,1)
    assert.equal(db.prepare('UPDATE chat SET room=? WHERE at=?').run('qq:92',follow).changes,1)
    assert.equal(find(f)?.r.text,changed.text)
  } finally { db.close() }
})
