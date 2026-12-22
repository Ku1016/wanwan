
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {WAKE} from '../dsh-bridge/lib/home.js'
import {createGroup} from '../dsh-bridge/lib/group.js'


async function until(ok,what,ms=5000){
  const end=Date.now()+ms
  while(!ok()){
    if(Date.now()>end)throw Error('等不到：'+what)
    await new Promise(r=>setTimeout(r,5))
  }
}


function room(t,limits,{first,lostSteer=false}={}){
  const was={...WAKE}
  Object.assign(WAKE,limits)
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-late-')),file=n=>path.join(dir,n)
  const hooks=new Set(),jobs=[],given=[],steered=Promise.withResolvers()
  let sessions=0,busy=false,done=0
  const emit=(id,type,data={})=>{for(const h of [...hooks])h({header:{id}},{type,data})}
  async function pump(){
    if(busy)return
    busy=true
    while(jobs.length){
      const {id,text}=jobs.shift()
      emit(id,'turn/start')
      emit(id,'user/message',{content:[{type:'text',text}]})
      if(!done)await first
      emit(id,'assistant/message',{message:{id:randomUUID(),content:[{type:'text',text:'回'+/(甲|乙|丙)群/.exec(text)[1]}]}})
      done++
      emit(id,'turn/end')
    }
    busy=false
  }
  const sessionController={create:async()=>({sessionId:'g'+(++sessions)}),rename:async()=>{},prompt:async()=>{steered.resolve();return {}},
    resolveAgent:async id=>({agent:{followup:m=>{given.push(m.content[0].text);jobs.push({id,text:m.content[0].text});pump()}}})}
  const g=createGroup({sessionController,on:(_,fn)=>{hooks.add(fn);return ()=>hooks.delete(fn)}},
    {dir,fresh:lostSteer,logFile:file('log'),stateFile:file('state'),outboxFile:file('out'),quietFile:file('quiet'),restartFile:file('restart'),
      interestsFile:file('none'),actsFile:file('acts'),batch:{quietMs:0,calledMs:0,maxMs:0},quick:()=>false,rand:()=>1,steerMs:1,log(){}})
  t.after(()=>{Object.assign(WAKE,was);g.dispose();fs.rmSync(dir,{recursive:true,force:true})})
  const hear=(name,id)=>g.hear({speaker:'小青',text:name+'群的問題',called:true,messageId:'qq:'+id+':'+id,room:'qq:'+id,place:'QQ・'+name})
  const out=()=>fs.existsSync(file('out'))?fs.readFileSync(file('out'),'utf8').trim().split('\n').map(l=>JSON.parse(l)).map(r=>[r.room,r.text]):[]
  return {hear,out,given,steered:steered.promise,done:()=>done}
}


async function run(t,limits,ready){
  const slow=Promise.withResolvers(),r=room(t,limits,{first:slow.promise})
  r.hear('甲',111)
  await until(()=>r.given.length===1,'甲群交付')
  r.hear('乙',222)
  await ready(r)
  slow.resolve()
  await until(()=>r.done()===2,'乙群寫完')
  r.hear('丙',333)
  await until(()=>r.out().at(-1)?.[1]==='回丙','丙群寄件')
  return r.out()
}

test('FR-28：甲群拖過五分鐘但還在跑，回覆仍回甲群，乙群、丙群各收到自己的',async t=>{
  assert.deepEqual(await run(t,{replyWaitMs:100,stuckMs:5000},()=>new Promise(f=>setTimeout(f,350))),[['qq:111','回甲'],['qq:222','回乙'],['qq:333','回丙']])
})

test('FR-28：過了最後上限，甲群遲到的回覆不發到別群，也不吃掉後兩群的回覆',async t=>{
  assert.deepEqual(await run(t,{replyWaitMs:150,stuckMs:450},r=>until(()=>r.given.length===2,'乙群先開批')),[['qq:222','回乙'],['qq:333','回丙']])
})

test('FR-28：這一輪已結束、只是插話沒被讀到，照原本上限放行，不多等',async t=>{
  const slow=Promise.withResolvers(),r=room(t,{replyWaitMs:200,stuckMs:60000},{first:slow.promise,lostSteer:true})
  r.hear('甲',111)
  await until(()=>r.given.length===1,'甲群交付')
  r.hear('甲',111)
  await r.steered
  slow.resolve()
  r.hear('乙',222)
  await until(()=>r.given.length===2,'乙群交付',3000)
  assert.match(r.given[1],/乙群/)
})

import {createMind} from '../dsh-bridge/lib/mind.js'


for (const arch of ['mai','classic']) test('FR-28：'+arch+' 過期回合不執行遲到的工具，不沿用待辦或私訊路由',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-retire-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let calls=0, tools=0
  const ready=Promise.withResolvers(),release=Promise.withResolvers()
  const end=[],seen=[]
  const mind=createMind({dir,log(){},audience:'群友',talkFile:path.join(dir,'talk'),memFile:path.join(dir,'mem'),
    openingFile:'',eventsFile:'',actsFile:'',arch:()=>arch,fast:()=>true,chatLines:()=>'',maiFrame:async()=>({}),
    lateTo:()=>({room:'qq:555'}),toolOn:()=>true,
    tools:()=>[{name:'sing',description:'翻唱',input:{schema:{type:'object'}},execute:async()=>{tools++;return {ok:true,note:'送出'}}}],
    ask:async()=>{
      if (++calls===1) {
        ready.resolve()
        await release.promise
        return {message:{tool_calls:[{id:'late',type:'function',function:{name:'sing',arguments:'{"action":"send"}'}}]}}
      }
      return {message:{content:'（不說話）'}}
    }})
  const first=(await mind.sc.create()).sessionId,second=(await mind.sc.create()).sessionId
  const off=mind.on('session/event',(s,e)=>{
    if(e.type==='turn/end') end.push(s.header.id)
    if(e.type==='user/message') seen.push(s.header.id)
  })
  t.after(off)
  const tell=async(sid,no)=>(await mind.sc.resolveAgent(sid)).agent.followup({
    content:[{type:'text',text:'['+no+'] 小青（QQ・花園）（叫你）：晚晚'}],source:{kind:'plugin:xiaxi-group'}})
  await tell(first,1)
  await until(()=>calls===1,'第一輪請求')
  await tell(first,2)
  await tell(second,3)
  mind.sc.retireGroup(first)
  release.resolve()
  await until(()=>end.includes(second),'第二輪結束')
  assert.equal(tools,0)
  assert.deepEqual(end,[second])
  assert.deepEqual(seen,[first,second])
})

test('FR-28：群組核對卡住仍受整批上限約束，放行乙群後不再補送甲群',async t=>{
  const old={...WAKE}
  Object.assign(WAKE,{replyWaitMs:100,stuckMs:500})
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-claim-'))
  const hooks=new Set(),wait=Promise.withResolvers(),given=[]
  let sid=0,checking=false
  const emit=(id,type,data={})=>{for(const h of [...hooks])h({header:{id}},{type,data})}
  const sessionController={create:async()=>({sessionId:'g'+(++sid)}),rename:async()=>{},
    resolveAgent:async id=>({agent:{followup:m=>{
      const text=m.content[0].text
      given.push(text)
      emit(id,'turn/start')
      if(given.length===1)emit(id,'assistant/message',{message:{id:'first',content:[{type:'text',text:'我去看看'}]}})
      emit(id,'turn/end')
    }}})}
  const g=createGroup({sessionController,on:(_,h)=>{hooks.add(h);return ()=>hooks.delete(h)}},{
    batch:{quietMs:0,calledMs:0,maxMs:0},rand:()=>1,log(){},stateFile:path.join(dir,'state'),
    interestsFile:path.join(dir,'none'),outboxFile:path.join(dir,'out'),
    claim:()=>{checking=true;return wait.promise}})
  t.after(()=>{Object.assign(WAKE,old);wait.resolve('');g.dispose();fs.rmSync(dir,{recursive:true,force:true})})
  g.hear({room:'qq:111',speaker:'小青',called:true,text:'甲群的話'})
  await until(()=>checking,'進入核對')
  g.hear({room:'qq:222',speaker:'小白',called:true,text:'乙群的話'})
  await until(()=>given.length===2,'核對超時後交付乙群',2000)
  wait.resolve('過期補話')
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(given[1],/乙群的話/)
  assert.equal(given.length,2)
})

for (const block of ['模型','工具']) test('FR-28：舊群'+block+'沒有返回也能開始下一群，晚到結果不能寫回',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-held-'))
  const wait=Promise.withResolvers(),ended=[],notes=[],calls=[]
  let held=false
  const mind=createMind({dir,audience:'群友',log(){},talkFile:path.join(dir,'talk'),actsFile:path.join(dir,'actions'),
    eventsFile:'',memFile:path.join(dir,'mem'),openingFile:'',arch:()=> 'mai',fast:()=>true,chatLines:()=>'',maiFrame:async()=>({}),
    lateTo:()=>({room:'qq:777'}),toolOn:()=>true,onAct:(...v)=>notes.push(v),
    tools:()=>[{name:'sing',description:'翻唱',parameters:{type:'object',properties:{action:{type:'string'}}},
      execute:async()=>{held=true;await wait.promise;return {ok:true,note:'甲群才有的工作'}}}],
    ask:async body=>{
      calls.push(JSON.stringify(body.messages))
      if(calls.length===1){
        if(block==='模型'){held=true;await wait.promise}
        else return {message:{tool_calls:[{id:'查',type:'function',function:{name:'sing',arguments:'{"action":"status"}'}}]}}
      }
      return {message:{tool_calls:[{id:'等',type:'function',function:{name:'wait',arguments:'{}'}}]}}
    }})
  const off=mind.on('session/event',(s,e)=>{if(e.type==='turn/end') ended.push(s.header.id)})
  t.after(()=>{wait.resolve();off();fs.rmSync(dir,{recursive:true,force:true})})
  const a=(await mind.sc.create()).sessionId,b=(await mind.sc.create()).sessionId
  const say=async(sid,no)=>(await mind.sc.resolveAgent(sid)).agent.followup({
    content:[{type:'text',text:'['+no+'] 小青（QQ・花園）（叫你）：晚晚'}],source:{kind:'plugin:xiaxi-group'}})
  await say(a,1)
  await until(()=>held,'卡住舊群')
  mind.sc.retireGroup(a)
  await say(b,2)
  await until(()=>ended.includes(b),'新群在舊請求返回前結束',2000)
  wait.resolve()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(ended,[b])
  assert.doesNotMatch(JSON.stringify([calls,notes]),/甲群才有的工作/)
  assert.equal(notes.length,0)
})

test('FR-28：甲群準備學習前文卡住仍會放行乙群，遲來的片段不交付',async t=>{
  const old={...WAKE}
  Object.assign(WAKE,{replyWaitMs:125,stuckMs:500})
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-prepare-'))
  const hooks=new Set(),wait=Promise.withResolvers(),given=[]
  let reading=false
  const sessionController={create:async()=>({sessionId:randomUUID()}),
    resolveAgent:async id=>({agent:{followup:m=>{
      given.push(m.content[0].text)
      for(const h of hooks)h({header:{id}},{type:'turn/end'})
    }}})}
  const g=createGroup({sessionController,on:(_,h)=>{hooks.add(h);return ()=>hooks.delete(h)}},{
    batch:{quietMs:0,calledMs:0,maxMs:0},rand:()=>1,log(){},stateFile:path.join(dir,'state'),
    interestsFile:path.join(dir,'none'),outboxFile:path.join(dir,'out'),
    learnFor:()=>{if(reading)return '';reading=true;return wait.promise}})
  t.after(()=>{Object.assign(WAKE,old);wait.resolve('');g.dispose();fs.rmSync(dir,{recursive:true,force:true})})
  g.hear({room:'qq:111',speaker:'小青',called:true,text:'甲群的話'})
  await until(()=>reading,'開始準備前文')
  g.hear({room:'qq:222',speaker:'小白',called:true,text:'乙群的話'})
  await until(()=>given.length===2,'甲、乙兩群依序交付',2500)
  wait.resolve('過期片段')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(given.length,2)
  assert.match(given[0],/甲群的話/)
  assert.doesNotMatch(given[0],/乙群的話|過期片段/)
  assert.match(given[1],/乙群的話/)
  assert.doesNotMatch(given[1],/甲群的話|過期片段/)
})

for (const step of ['查記憶','寫稿前文','選樣本']) test('FR-28：舊群'+step+'卡住仍能結束下一群，回來後不能寫稿',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-lookup-'))
  const wait=Promise.withResolvers(),ended=[],calls=[]
  let held=false
  const hold=()=>{held=true;return wait.promise}
  const mind=createMind({dir,audience:'群友',log(){},talkFile:path.join(dir,'talk'),actsFile:path.join(dir,'actions'),
    eventsFile:'',memFile:path.join(dir,'mem'),openingFile:'',arch:()=> 'mai',fast:()=>true,chatLines:()=>'',lateTo:()=>({room:'qq:777'}),
    memory:hold,maiFrame:()=>step==='寫稿前文'?hold():{samples:[],chat:'',target:'晚晚'},selectSamples:hold,
    ask:async body=>{
      calls.push(body.messages)
      const name=calls.length===1 ? (step==='查記憶'?'query_memory':'reply') : 'wait'
      return {message:{tool_calls:[{id:'查',type:'function',function:{name,arguments:JSON.stringify({query:'之前的事',msg_id:'1',chat_anlyze:'看到了'})}}]}}
    }})
  const off=mind.on('session/event',(s,e)=>{if(e.type==='turn/end')ended.push(s.header.id)})
  t.after(()=>{wait.resolve('');off();fs.rmSync(dir,{recursive:true,force:true})})
  const a=(await mind.sc.create()).sessionId,b=(await mind.sc.create()).sessionId
  const say=async(sid,no)=>(await mind.sc.resolveAgent(sid)).agent.followup({
    content:[{type:'text',text:'['+no+'] 小青（QQ・花園）（叫你）：晚晚'}],source:{kind:'plugin:xiaxi-group'}})
  await say(a,1)
  await until(()=>held,'開始'+step,2000)
  mind.sc.retireGroup(a)
  await say(b,2)
  await until(()=>ended.includes(b),'另一群結束',2000)
  wait.resolve('舊群記憶')
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(ended,[b])
  assert.equal(calls.length,2)
  assert.doesNotMatch(JSON.stringify(calls),/舊群記憶/)
})

import {singTool} from '../dsh-bridge/lib/sing.js'

const call=(name,args)=>({message:{tool_calls:[{id:'c'+Math.random(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}})
for(const arch of ['mai','classic']) test('FR-28、FR-31：'+arch+' 甲群寄歌逾時，乙群正常回覆，遲到的歌只寄到甲群一次',async t=>{
  const old={...WAKE}; Object.assign(WAKE,{replyWaitMs:200,stuckMs:900})
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ww-r-')),p={jobs:path.join(root,'jobs')}
  const id='20261222-000244-abcd'; fs.mkdirSync(path.join(p.jobs,id),{recursive:true})
  fs.writeFileSync(path.join(p.jobs,id,'job.json'),JSON.stringify({by:'her',id,title:'《藍天》',status:'done',createdAt:Date.now()-60000,finishedAt:Date.now()-30000,where:{kind:'group',to:{room:'qq:111',place:'QQ・甲'}}}))
  const gate=Promise.withResolvers(),sent=[],asks=[],logs=[]; let inSend=false,g
  const at=exec=>exec?.agent?.session?.header?.id===g.state.sessionId&&g.turnTo()?{kind:'group',to:g.turnTo()}:{kind:'dm'}
  const sing=singTool({where:at,p,send:async job=>{inSend=true;await gate.promise;sent.push(job.where);return {ok:true,note:'歌發了'}}})
  const mind=createMind({dir:root,audience:'群友',log(){},talkFile:path.join(root,'talk'),actsFile:path.join(root,'acts'),eventsFile:path.join(root,'ev'),memFile:path.join(root,'mem'),openingFile:'',
    arch:()=>arch,fast:()=>true,planner:()=>false,chatLines:()=>'',maiFrame:async()=>({who:'小青',target:'乙群的話',chat:'小青：乙群的話',place:'QQ・乙',samples:[]}),history:()=>({messages:[],start:0}),
    lateTo:()=>g.turnTo(),toolOn:()=>true,tools:()=>[sing],gate:async s=>s,claim:async()=>'',afterTool:async()=>'',
    ask:async body=>{ const s=JSON.stringify(body.messages); asks.push(s); const b=s.includes('乙群的話')
      if(!b) return call('sing',{action:'send',job:id})
      if(arch==='classic') return {message:{content:'回乙'}}
      return asks.filter(x=>x.includes('乙群的話')).length===1?call('reply',{msg_id:'2',chat_anlyze:'打招呼',reply_style:'簡短表達'}):{message:{content:'回乙'}} }})
  g=createGroup({sessionController:mind.sc,on:mind.on},{dir:root,fresh:true,batch:{quietMs:0,calledMs:0,maxMs:0},rand:()=>1,quick:()=>false,log:(...parts)=>logs.push(parts.join(' ')),stateFile:path.join(root,'state'),logFile:path.join(root,'log'),
    interestsFile:path.join(root,'none'),outboxFile:path.join(root,'out'),quietFile:path.join(root,'quiet'),restartFile:path.join(root,'re'),actsFile:path.join(root,'gacts')})
  t.after(()=>{Object.assign(WAKE,old);gate.resolve();g.dispose();try{fs.rmSync(root,{recursive:true,force:true})}catch{}})
  const hear=(n,name,rid)=>g.hear({speaker:'小青',text:name+'群的話',called:true,messageId:rid+':'+n,room:rid,place:'QQ・'+name})
  const out=()=>fs.existsSync(path.join(root,'out'))?fs.readFileSync(path.join(root,'out'),'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)).map(r=>[r.room,r.text]):[]
  hear(1,'甲','qq:111'); await until(()=>inSend,'甲群開始寄歌'); hear(2,'乙','qq:222')
  await until(()=>out().some(x=>x[0]==='qq:222'),'乙群收到回覆')
  gate.resolve()
  await until(()=>sent.length,'甲群交寄完成')
  await new Promise(r=>setImmediate(r))
  const late=logs.find(s=>s.includes('遲到的回覆'))
  assert.match(late,/\d+ 秒.*工具 sing/)
  assert.doesNotMatch(late,/小青|qq:|甲群|乙群|藍天|群的話/)
  assert.deepEqual(sent.map(x=>[x.kind,x.to?.room]),[['group','qq:111']])
  assert.deepEqual(out(),[['qq:222','回乙']])
  assert.doesNotMatch(asks.filter(x=>x.includes('乙群的話')).join(''),/歌發了/)
})

test('FR-28：傳統架構插話看圖卡住後作廢，不改寫下一輪聽到的話',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-s-')); t.after(()=>{try{fs.rmSync(dir,{recursive:true,force:true})}catch{}})
  const pic=Promise.withResolvers(),first=Promise.withResolvers(),second=Promise.withResolvers(),gates=[],ended=[]; let held=false,na=0,nb=0
  const mind=createMind({dir,audience:'群友',log(){},talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',memFile:path.join(dir,'mem'),openingFile:'',arch:()=>'classic',planner:()=>false,
    history:()=>({messages:[],start:0}),lateTo:()=>({room:'qq:777',place:'QQ・花園'}),toolOn:()=>true,tools:()=>[],claim:async()=>'',afterTool:async()=>'',
    heardOf:t=>/：(.*)$/s.exec(t)?.[1]??'',
    see:async s=>{ if(/插圖/.test(s)&&!held){held=true;await pic.promise} return [] },
    gate:async(s,h)=>{gates.push(h);return s},
    ask:async body=>{ if(JSON.stringify(body.messages).includes('乙批的話')){ if(++nb===1) await second.promise; return {message:{content:nb===1?'乙的回覆':'（不說話）'}} } if(++na===1) await first.promise; return {message:{content:'（不說話）'}} }})
  mind.on('session/event',(s,e)=>{if(e.type==='turn/end')ended.push(s.header.id)})
  const A=(await mind.sc.create()).sessionId,B=(await mind.sc.create()).sessionId
  const line=(no,s)=>[{type:'text',text:'['+no+'] 小青（QQ・花園）（叫你）：'+s}]
  const say=async(sid,no,s)=>(await mind.sc.resolveAgent(sid)).agent.followup({content:line(no,s),source:{kind:'plugin:xiaxi-group'}})
  await say(A,1,'甲批的話'); await until(()=>na===1,'甲問模型')
  await mind.sc.prompt({sessionId:A,mode:'steer',content:line(2,'甲批的插圖')}); first.resolve(); await until(()=>held,'甲在看插話的圖')
  mind.sc.retireGroup(A); await say(B,3,'乙批的話'); await until(()=>nb===1,'乙問模型')
  pic.resolve(); await new Promise(r=>setImmediate(r)); second.resolve(); await until(()=>ended.includes(B),'乙結束')
  assert.ok(gates.length,'乙有過出口檢查'); assert.ok(gates.every(h=>h==='乙批的話'),'乙輪聽到的話被改成：'+gates.join('｜'))
})

