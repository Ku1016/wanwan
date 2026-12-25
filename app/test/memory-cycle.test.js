
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAcquaintances, contacts } from '../dsh-bridge/lib/acquaintances.js'

const start=+new Date(2026,11,20,0,15), minute=60000, day=1440*minute
const iso=t=>new Date(t).toISOString()
const who={uid:'qq:813',speaker:'測試甲',room:'qq:71',place:'測試室'}

function pairs(person=who, n=3, t=start-10*minute) {
  return Array.from({length:n},(_,i)=>[
    {...person,at:iso(t+i*2000),text:'我最近在寫程式',no:i+1},
    {mine:true,place:person.place,room:person.room,at:iso(t+i*2000+500),text:'討論程式',replyNo:i+1},
  ]).flat()
}

function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'memory-cycle-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const ctx={dir,t:start,requests:[],enabled:true,answer:'這次的印象'}
  ctx.make=()=>createAcquaintances({dir,enabled:()=>ctx.enabled,paced:true,now:()=>ctx.t,persona:()=>'測試',
    ask:async body=>{ctx.requests.push(JSON.parse(body.messages[1].content));return {message:{content:ctx.answer}}}})
  ctx.read=()=>JSON.parse(fs.readFileSync(path.join(dir,'acquaintances.json'),'utf8'))
  return ctx
}

test('FR-28：實機分時釋出 2、5、8、10 次，重啟不重扣',async t=>{
  const c=setup(t), rows=Array.from({length:12},(_,i)=>pairs({...who,uid:'qq:'+(810010+i),room:'qq:'+(100+i)})).flat()
  for(const [hour,limit] of [[0,2],[8,5],[14,8],[20,10]]) {
    c.t=start+hour*60*minute
    const a=c.make()
    for(let i=0;i<6;i++) await a.tick(rows)
    assert.equal(c.requests.length,limit)
  }
})

test('FR-28：跨日只用昨天排隊且還能核對的本人證據，改寫、評估與每日經歷分開',async t=>{
  const c=setup(t), rows=pairs(), a=c.make()
  await a.tick(rows)
  c.t+=10*minute
  rows.push({...who,no:11,at:iso(c.t-2*minute),text:'我下週要面試'})
  await a.tick(rows)
  const state=()=>c.read().people[who.uid].rooms[who.room]
  assert.ok(state().waiting)
  assert.equal(state().timeline.days[0].pairs,3)
  assert.equal(state().timeline.open[0].topic,'面試')
  c.answer='新的觀察'
  c.t=start+day
  await c.make().tick([...rows,{...who,no:55,at:iso(start+1200000),text:'未排隊內容'}])
  assert.deepEqual(c.requests[1].本人群聊發言,['我下週要面試'])
  assert.equal(state().checked,c.t)
  assert.equal(state().changed,2)
  assert.ok(!state().waiting)
  assert.equal(contacts(c.dir,c.read(),()=>true,()=>null)[0]?.activity?.length ?? 0,0)
  assert.equal(contacts(c.dir,c.read())[0].activity[0].checked,c.t)
  assert.ok(!JSON.stringify(state()).includes('我下週要面試'))
})

test('FR-28：輪替或改動後不使用遞延內容，撤回後共同經歷可失效',async t=>{
  const c=setup(t), a=c.make(), rows=pairs()
  await a.tick(rows)
  c.t+=10*minute
  const r={...who,no:12,at:iso(c.t-2*minute),text:'我週五要面試'}
  await a.tick([...rows,r])
  c.t=start+day
  await c.make().tick([{...r,text:'不同文字'}])
  assert.equal(c.requests.length,1)
  const p=c.read().people[who.uid].rooms[who.room]
  assert.ok(!p.waiting)
  assert.ok(!p.timeline?.days?.length)
})

import { consolidate, rankEpisode } from '../dsh-bridge/lib/episode.js'

test('FR-28：只有雙方互動形成共同經歷，同日檢索不增加支持日，兩跳只從同日共同話題連接',()=>{
  const a={heard:'我在寫程式，也在做遊戲',reply:'一起討論',at:start}
  const b={heard:'我在寫程式',reply:'聊過',at:start-day}
  const now=start+3*day
  const state=consolidate([a,a,b,{heard:'我在畫圖',at:start+minute}],now)
  assert.equal(state.days.length,2)
  assert.equal(state.days[0].pairs,1)
  assert.deepEqual(state.days[0].topics,['遊戲開發','程式'])
  const hit=rankEpisode(state,'剛試了 Unity',now)
  assert.equal(hit.hops,1)
  assert.equal(hit.topic,'遊戲開發')
  const second=rankEpisode(state,'剛試了 Unity',now,'遊戲開發')
  assert.equal(second.hops,2)
  assert.equal(second.topic,'程式')
  assert.equal(second.support,2)
  assert.equal(rankEpisode(state,'剛試了 Unity',now,'遊戲開發和程式'),undefined)
  assert.equal(rankEpisode(state,'無關的天氣',now),undefined)
})

test('FR-38：本人事件時間、改期、拒絕和結案會改變喚起，避免代述及敏感內容',()=>{
  const r={at:start,heard:'我明天要去面試'}
  const now=start+day+20*60*minute
  const hit=(more=[],q='晚安',at=now)=>rankEpisode(consolidate([r,...more.map((heard,i)=>({heard,at:start+(i+1)*minute}))],at),q,at)
  assert.equal(hit([], '履歷',start+day),undefined)
  assert.equal(hit().topic,'面試')
  assert.equal(hit(['我的面試改到後天']),undefined)
  assert.equal(hit(['我的面試改到後天'],'履歷',now+day).topic,'面試')
  for (const text of ['取消了','我已經面試完了','別再問','我說錯了','我不想再聊','我住院了']) {
    assert.equal(hit([text]),undefined,text)
    assert.equal(hit([],text),undefined,text)
  }
  assert.equal(hit([],'晚安',start+18*day),undefined)
  for(const heard of ['我朋友明天要面試','他說我明天要面試','我明天要去醫院面試','「我明天要面試」','如果我明天要面試']) {
    assert.deepEqual(consolidate([{...r,heard}],now).open,[],heard)
  }
})

test('FR-38：同群本人、最新來源、一次一則、重啟冷卻、撤回及禁學隔離',async t=>{
  const c=setup(t), at=start-3*day
  const r={...who,no:1,text:'我的電腦壞了',at:iso(at)}
  const line={...who,no:44,at:iso(start-100),text:'剛在試驅動'}
  const check=(rows,lines=[line],room=who.room,more={})=>c.make().remember({rows,lines,room,...more})
  for (const extra of [{uid:'qq:997'},{room:'qq:81'},{shared:true},{bot:true},{viaSelf:true},{quotedAccount:true},{withdrawn:true},{authored:[]}]) {
    assert.equal(check([{...r,...extra},line]),'')
  }
  assert.equal(check([r,line],[line,{...line,uid:'qq:993'}]),'')
  assert.equal(check([r,line],[line],who.room,{visible:'已經提到電腦'}),'')
  assert.equal(check([r,line],[line],who.room,{blocked:true}),'')
  assert.equal(check([r,{...line,no:31,text:'修好了',at:iso(start-minute)},line]),'')
  const fact=check([r,line])
  assert.match(fact,/電腦/)
  assert.doesNotMatch(fact,/壞了|qq:|810003|813/)
  assert.ok(fact.length<=100)
  assert.equal(check([r,line]),'')
  assert.equal(check([line]),'')
})

test('FR-38：專屬文字私訊獨立，遊戲、語音、共用及已被拒絕的線索不用',t=>{
  const c=setup(t), r={kind:'say',plain:true,at:iso(start-2*day),me:'我的電腦一直閃退',her:['知道了']}
  const ask=(dm,extra={})=>c.make().remember({dm,said:'驅動更新了',...extra})
  for (const key of ['shared','voice','viaSelf','revoked']) assert.equal(ask([{...r,[key]:true}]),'')
  assert.equal(ask([r],{said:'別再問'}),'')
  assert.equal(ask([r],{blocked:true}),'')
  c.enabled=false
  assert.equal(ask([r]),'')
  c.enabled=true
  assert.match(ask([r]),/電腦/)
})

import { personaFit } from '../dsh-bridge/lib/persona-fit.js'
import { createMind } from '../dsh-bridge/lib/mind.js'
import { mouthSay } from '../dsh-bridge/lib/mouth.js'

test('FR-38：明確人設優先於熱門和隨機補樣，話題相關性只在相容樣本之間排序',()=>{
  const p='我喜歡攝影，說話簡短。平常常說「嗯哼」。我不用「寶貝」，不罵髒話。我不喜歡咖啡。'
  const samples=['「拍照」→「寶貝你來啦」','「喝什麼」→「我最喜歡咖啡了」','「早」→「早呀」','「拍照」→「嗯哼」','「拍照」→「傻逼」']
  const habits=[{situation:'見面',style:'叫對方寶貝'},{situation:'開心',style:'嗯哼'}]
  const original=structuredClone({samples,habits})
  const selected=personaFit(p)({target:'去拍照',samples,habits,phrases:['寶貝','嗯哼'],net:['傻逼']})
  assert.deepEqual(selected.samples,[samples[3],samples[2]])
  assert.deepEqual(selected.habits,[habits[1]])
  assert.deepEqual(selected.phrases,['嗯哼'])
  assert.deepEqual(selected.net,[])
  assert.deepEqual({samples,habits},original)
  assert.deepEqual(personaFit('')({samples,habits}),original)
  assert.deepEqual(personaFit('我不用「嗯哼」。')({samples:[samples[3]],gist:true}).samples,[])
  assert.equal(personaFit('我不用「嗯哼」。')({samples:[samples[3]],gist:true}).gist,false)
})

test('FR-28：最後改寫層也不補回已經衝突的語料',async()=>{
  const prompts=[]
  await mouthSay('原先想說的意思','測試甲：早',{pick:()=>['「來」→「不合適」','「早」→「相容」'],
    selectStyle:personaFit('我不用「不合適」。'),ask:async body=>{
      prompts.push(body.messages[0].content)
      return {message:{content:'這是測試'}}
    }})
  assert.ok(prompts.some(x=>x.includes('相容')))
  assert.ok(prompts.every(x=>!x.includes('不合適')))
})

test('FR-28、FR-38：兩個架構只在本人日常文字或群批次取一條，語音和共用都不讀',async t=>{
  const {dir}=setup(t)
  for (const arch of ['','mai']) for (const scene of ['文字','群聊','附件失敗','語音中','共用','公開']) {
    const seen=[], calls=[], group=scene==='群聊'
    const m=createMind({dir,dailyChat:true,publicOnly:scene==='公開',audience:group?'測試群':'',arch:()=>arch,chatLines:()=>"測試背景句",maiFrame:()=>({}),
      episode:q=>{calls.push(q);return '單一經歷測試'}, talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',openingFile:'',memFile:path.join(dir,'mem'),
      log(){},tools:()=>[],toolOn:()=>true,fast:()=>true,planner:()=>true,layered:()=>true,
      ask:async body=>{seen.push(JSON.stringify(body.messages));return {message:{content:'（不說話）'},usage:{}}}})
    const {sessionId}=await m.sc.create()
    const end=new Promise(resolve=>m.on('session/event',(_,evt)=>{if(evt.type==='turn/end')resolve()}))
    const content=[{type:'text',text:group?'[1] 測試甲（QQ・測試室）：今天怎樣':'今天怎樣'}]
    if (scene==='共用') (await m.sc.resolveAgent(sessionId)).agent.followup({content,source:{publicOnly:true}})
    else await m.sc.prompt({sessionId,mode:'queue',content,via:'discord',requestId:'r',heardAt:Date.now(),plain:scene!=='附件失敗',inVoice:scene==='語音中'})
    await end
    const expected=group || scene==='文字'
    if (arch && expected) assert.ok(seen.some(x=>x.includes("測試背景句")))
    assert.equal(calls.length,Number(expected),arch+scene)
    assert.equal(seen.some(x=>x.includes('單一經歷測試')),expected,arch+scene)
  }
})

import learn from '../workbench/modules/learn.js'
import { maiRound } from '../dsh-bridge/lib/mai.js'
import { replyMessages } from '../dsh-bridge/lib/mind.js'

test('FR-28：工作台分辨已評不改、等待、失敗，重啟後不重扣，不帶出來源鍵',async t=>{
  const c=setup(t), a=c.make(), rows=pairs()
  const view=async()=>JSON.stringify(await learn.detail({bridgeDir:c.dir,homeDir:path.join(c.dir,'home'),now:()=>c.t},{k:'rows',view:'wiki',f:'group'}))
  await a.tick(rows)
  const written=c.t
  c.t+=5*minute
  rows.push({...who,no:13,at:iso(c.t-2*minute),text:'我明天要面試'})
  await a.tick(rows)
  const panel=await view()
  assert.match(panel,/新.*證據待整理/)
  assert.match(panel,/共同經歷/)
  assert.doesNotMatch(panel,/810003|813|qq:71|我明天要面試|marks/)
  c.answer='（不改）'
  c.t+=day
  await c.make().tick(rows)
  const data=c.read().people[who.uid].rooms[who.room]
  assert.equal(data.written,written)
  assert.equal(data.checked,c.t)
  assert.doesNotMatch(await view(),/證據待整理/)
  c.t+=day
  c.answer=''
  rows.push({...who,no:14,at:iso(c.t-2*minute),text:'我最近在畫畫'})
  await c.make().tick(rows)
  await c.make().tick(rows)
  assert.equal(c.requests.length,3)
  assert.match(await view(),/尚無評估結果/)
})

test('FR-38：群聊選樣後及私訊開口前，都依當前人設排除矛盾，候選庫未被改動',async t=>{
  const {dir}=setup(t)
  const selectStyle=personaFit('我不用「不合適」。'), samples=['「早」→「不合適」','「早」→「相容接話」']
  const calls=[], checked=[]
  await maiRound({group:true,model:'gemini-3-flash-preview',copied:(_,src)=>{checked.push(src.samples)},dir,now:()=>start,kind:'user',heard:'測試甲：早',text:'[7] 測試甲（QQ・測試室）（叫你）：早',
    lessonPlace:who.room,tools:new Map(),inbox:[],hand:()=>[],handExtra:()=>[],chatLines:()=>'',emit(){},
    frame:()=>({who:who.speaker,target:'早',chat:'測試甲：早',place:who.place,samples:[],sampleBot:new Set()}),
    selectSamples:()=>samples, selectStyle, speak:a=>replyMessages(dir,a),post:s=>s,record(){},
    ask:async ({messages})=>{
      calls.push(JSON.stringify(messages))
      return {message:calls.length===1 ? {tool_calls:[{id:'t',type:'function',function:{name:'reply',arguments:JSON.stringify({msg_id:'7',chat_anlyze:'在打招呼',reply_style:'簡短'})}}]} : {content:'早'}}
    }})
  assert.match(calls[1],/相容接話/)
  assert.doesNotMatch(calls[1],/不合適/)
  assert.deepEqual(checked[0],[samples[1]])
  const drafts=[]
  const m=createMind({dir,selectStyle,talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',openingFile:'',memFile:path.join(dir,'mem'),
    planner:()=>true,layered:()=>true,acting:()=>true,opening:async()=>'知道了',log(){},
    speakFrame:async()=>({chat:'測試甲：早',target:'早',samples}), ask:async body=>{
      drafts.push(JSON.stringify(body.messages))
      return {message:{content:drafts.length===1?'想好了\n紙條：回個早安':'早'},usage:{}}
    }})
  const {sessionId}=await m.sc.create()
  const end=new Promise(resolve=>m.on('session/event',(_,evt)=>{if(evt.type==='turn/end')resolve()}))
  await m.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text:'早'}]})
  await end
  assert.match(drafts[1],/相容接話/)
  assert.doesNotMatch(drafts[1],/不合適/)
  assert.equal(samples.length,2)
})

test('FR-38：線索失效不借共同經歷復活，單一事件改期才可重新排時間',()=>{
  const now=start+4*day
  const event={at:start,heard:'我的電腦壞了',reply:'有一起討論'}
  const history=consolidate([event,{at:start+day,heard:'我已經修好了'}],now)
  assert.equal(rankEpisode(history,'換了驅動',now),undefined)
  const mixed=consolidate([event,{at:start+minute,heard:'我下週要面試'},{at:start+2*minute,heard:'改到明天'}],now)
  assert.deepEqual(mixed.open,[])
  const unrelated=consolidate([{...event,heard:'我問他明天要面試嗎？'}],now)
  assert.deepEqual(unrelated.open,[])
  const deferred=consolidate([{...event,heard:'我下個月才要面試'}],now)
  assert.equal(rankEpisode(deferred,'履歷',now),undefined)
})

test('FR-28：人設的正反偏好和語氣優先，保留同主題的不同表達，原先順位只作輔助',()=>{
  const frame={target:'今天在拍照嗎',samples:['「最喜歡什麼」→「我最討厭貓咪了」','「晚餐」→「我喜歡咖啡」','「在嗎」→「嗨」','「拍照」→「出門拍貓咪」']}
  const result=personaFit('我喜歡貓咪。我不喜歡喝咖啡。')(frame)
  assert.deepEqual(result.samples,[frame.samples[3],frame.samples[2]])
  assert.deepEqual(personaFit('我不喜歡說「好喔」。')({samples:['「好喔」→「好的」']}).samples,['「好喔」→「好的」'])
})

test('FR-28：收回一方資料後不再是共同經歷，禁用和休息仍不扣額',async t=>{
  const c=setup(t), rows=pairs(), old=rows.at(-1)
  c.enabled=false
  await c.make().tick(rows)
  assert.equal(c.requests.length,0)
  c.enabled=true
  await c.make().tick(rows)
  assert.equal(c.requests.length,1)
  const p=()=>c.read().people[who.uid].rooms[who.room]
  assert.equal(p().timeline.days[0].pairs,3)
  await c.make().tick([...rows.slice(0,-1),{...old,withdrawn:true}])
  assert.equal(p().timeline.days[0].pairs,2)
  c.t+=day+3*60*minute
  await c.make().tick([...rows,{...who,no:15,at:iso(c.t-2*minute),text:'我在畫畫'}])
  assert.equal(c.requests.length,1)
})

test('FR-38：多則同群來源須逐一核對，冷卻檔破損不放行也不覆蓋',t=>{
  const c=setup(t), ctx=c.make()
  const r={...who,no:1,text:'我昨天電腦壞了',at:iso(start-2*day)}
  const last={...who,no:3,at:iso(start-100),text:'驅動'}
  const prior={...who,no:2,at:iso(start-1000),text:'哈囉'}
  const input={room:who.room,lines:[prior,last],rows:[r,prior,last]}
  assert.equal(ctx.remember({...input,rows:[r,last]}),'')
  assert.equal(ctx.remember({...input,rows:[r,{...prior,bot:true},last]}),'')
  assert.equal(ctx.remember({...input,rows:[r,prior,prior,last]}),'')
  assert.equal(ctx.remember({...input,rows:[r,{...prior,uid:'qq:02'},last]}),'')
  const f=path.join(c.dir,'episode-hints.json')
  fs.writeFileSync(f,'[')
  assert.equal(ctx.remember(input),'')
  assert.equal(fs.readFileSync(f,'utf8'),'[')
})

test('FR-38：同一問題重提累積獨立支持日，不推遲原時機，結案之後另起事件',()=>{
  const first={at:start,heard:'我電腦開不了'}
  const repeat={at:start+day,heard:'我的電腦還沒修好'}
  const now=start+day+minute
  const x=consolidate([first,repeat,repeat],now)
  const hit=rankEpisode(x,'剛買了驅動工具',now)
  assert.equal(hit?.support,2)
  assert.equal(hit?.at,start)
  const opened={...first,at:start+3*day}
  const updated=consolidate([first,repeat,{at:start+2*day,heard:'修好了'},opened],start+5*day)
  assert.equal(updated.open[0].at,opened.at)
})

test('FR-28：跨日初評不把改過的第三組直接往來補回去',async t=>{
  const c=setup(t), rows=pairs()
  await c.make().tick(rows,[],{}, {registerOnly:true})
  c.t+=day
  rows[4].text='我新改的一句話'
  await c.make().tick(rows)
  assert.equal(c.requests.length,0)
  await c.make().tick([...rows,...pairs(who,1,c.t-3*minute).map(r=>r.mine?{...r,replyNo:11}:{...r,no:11})])
  assert.equal(c.requests.length,1)
  assert.doesNotMatch(JSON.stringify(c.requests),/新改/)
})

test('FR-38：狀態先於句尾問號，否定和不確定日期不排提醒，星期天不提早',()=>{
  const at=+new Date(2026,11,21,9), now=at+3*day
  const prior={at,heard:'我明天要面試'}
  for (const heard of ['我已經面試完了，你呢？','我不想再提面試了','我的面試改到下週五，你有空嗎？','我沒有打算去面試']) {
    assert.equal(rankEpisode(consolidate([prior,{at:at+minute,heard}],now),'履歷',now),undefined,heard)
  }
  const pending=heard=>consolidate([{at,heard}],now).open
  assert.deepEqual(pending('我沒有打算去面試'),[])
  assert.deepEqual(pending('我下週末要面試'),[])
  assert.equal(pending('我下星期天要面試')[0].due,+new Date(2027,0,3,19))
})

test('FR-38：無關發言不更改共同經歷的支持時刻或冷卻',()=>{
  const at=start+8*60*minute, event={at:start,heard:'我最近在寫程式',reply:true}
  const state=consolidate([event,{at:start+minute,heard:'今天吃麵',reply:true}],at)
  assert.equal(rankEpisode(state,'剛試了 Python',at).at,start)
  assert.equal(rankEpisode(state,'剛試了 Python',at,'',(_,t)=>t===start),undefined)
})

test('FR-28、FR-38：群聊證據必須在原群有唯一編號，附檔、回別人與不明私訊都不取',async t=>{
  const c=setup(t), a=c.make(), line={...who,no:30,text:'剛更新驅動',at:iso(start-200)}
  const r={...who,no:29,text:'我的電腦壞了',at:iso(start-2*day)}
  for (const source of [[{...r,no:undefined}],[r,{...r,uid:'qq:998'}],[{...r,quotedAccount:true}],[{...r,to:{re:'other'}}],[{...r,hasFiles:true}],[{...r,files:['測試']}]]){
    assert.equal(a.remember({room:who.room,rows:[...source,line],lines:[line]}),'')
    await a.tick([...source,...pairs()],[],{},{registerOnly:true})
    assert.deepEqual(c.read().people[who.uid].rooms[who.room].timeline.open,[])
  }
  for (const plain of [false,undefined]) assert.equal(a.remember({dm:[{kind:'say',me:r.text,at:r.at,plain}],said:line.text}),'')
})

import { createGroup, readGroupLog } from '../dsh-bridge/lib/group.js'
import { createHome } from '../dsh-bridge/lib/home.js'
import { noticeKey, sourceKey, withdraw, withdrawnKeys } from '../dsh-bridge/lib/withdrawals.js'
import { privateEventKey } from '../src/providers/onebot.js'
import { samplePairs } from '../dsh-bridge/lib/mouth.js'
import { createCollector, somePhrases } from '../dsh-bridge/lib/learnfrom.js'
import { pickHabits } from '../dsh-bridge/lib/expressions.js'
import { runInNewContext } from 'node:vm'

test('FR-28、FR-38：真人、隨機、口頭語和習慣在搶名額以前按人設排除',async t=>{
  const {dir}=setup(t), file=path.join(dir,'pairs'), {allow}=personaFit('我不用「不合適」。')
  const replies=['不合適','相容的字']
  fs.writeFileSync(file,replies.map(reply=>JSON.stringify({before:'回覆前句',reply})).join('\n'))
  const rand=()=>0
  assert.deepEqual(samplePairs('回覆前句',{file,top:1,random:1,allow,rand}),Array(2).fill('「回覆前句」→「相容的字」'))
  assert.deepEqual(somePhrases(1,{list:replies,rand,allow}),[replies[1]])
  const source=createCollector({who:'測試乙',dir,now:()=>start})
  source.add(replies.map(reply=>({reply,place:who.place,before:[{name:'測試甲',text:'回覆前句'}]})),start-day)
  assert.equal(source.sample(1,rand,allow)[0].reply,replies[1])
  assert.equal((await source.similar(['回覆前句'],{n:1,allow}))[0].reply,replies[1])
  let heard=''
  await pickHabits('測試甲：回覆前句',{file:path.join(dir,'空'),rand,allow,
    own:replies.map(style=>({style,situation:'回覆前句'})),
    ask:async body=>{heard=body.messages[0].content;return {message:{content:'{"selected_ids":[]}'}}}})
  assert.match(heard,/相容的字/)
  assert.doesNotMatch(heard,/不合適/)
  assert.equal(source.count(),2)
})

test('FR-38：OneBot 正式群聊收件及撤回經重啟仍失效，撤回不改寫對話檔',async t=>{
  const c=setup(t), file=name=>path.join(c.dir,name), logFile=file('group'), messages=[]
  let at=start-2*day
  const group=createGroup({sessionController:{}},{dir:c.dir,stateFile:file('state'),logFile,quietFile:file('quiet'),
    restartFile:file('restart'),outboxFile:file('out'),now:()=>new Date(at),rand:()=>1,log(){}})
  group.setWake({mode:'some'})
  group.hear({...who,text:'我的電腦壞了',messageId:'qq:71:201'})
  at=start-100
  group.hear({...who,text:'測試驅動',messageId:'qq:71:202'})
  const rows=readGroupLog(logFile), line=rows.at(-1), q={room:who.room,rows,lines:[line]}
  const make=()=>createAcquaintances({dir:c.dir,requireKey:true,now:()=>start})
  const ev={post_type:'notice',notice_type:'group_recall',group_id:71,message_id:201}
  assert.equal(rows[0].eventKey,noticeKey(ev,['71'],false))
  assert.equal(noticeKey(ev,['72'],false),'')
  assert.match(make().remember(q),/電腦/)
  const fresh=path.join(c.dir,'fresh')
  withdraw(fresh,'qq',[noticeKey(ev,['71'],false)],m=>messages.push(m),start)
  assert.deepEqual(messages,[])
  assert.ok(withdrawnKeys(fresh).has(rows[0].eventKey))
  assert.equal(createAcquaintances({dir:fresh,requireKey:true,now:()=>start}).remember(q),'')
  assert.deepEqual(readGroupLog(logFile),rows)
})

test('FR-28、FR-38：私訊收件保留純文字及識別摘要，QQ 與 Discord 私訊撤回不互相影響',async t=>{
  const c=setup(t), talkFile=path.join(c.dir,'talk'), handlers=new Set(), prompts=[]
  const emit=e=>{for(const h of handlers) h({header:{id:'a'}},e)}
  const sc={tracksRequests:true,create:async()=>({sessionId:'a'}),resolveAgent:async()=>({agent:{}}),
    prompt:async req=>{prompts.push(req);emit({type:'user/message',data:{source:req}});emit({type:'turn/end'})}}
  const home=createHome({sessionController:sc,on:(_,fn)=>{handlers.add(fn);return ()=>handlers.delete(fn)}},
    {dir:c.dir,stateFile:path.join(c.dir,'state'),talkFile,now:()=>new Date(start-2*day),log(){}})
  const eventKey=privateEventKey({post_type:'message',message_type:'private',message_id:201})
  for (const plain of [true,false]) await home.say('我的電腦壞了',{plain,via:'qq',eventKey})
  const dm=readGroupLog(talkFile)
  for (const rows of [prompts,dm]) {
    assert.deepEqual(rows.map(x=>x.plain),[true,false])
    assert.ok(rows.every(x=>x.eventKey===eventKey))
  }
  const q={dm,said:'測試驅動',eventKey:sourceKey('qq:dm',202)}
  const ref={post_type:'notice',notice_type:'friend_recall',message_id:201}
  assert.equal(noticeKey(ref,[],false),'')
  const key=noticeKey(ref,[],true)
  assert.equal(key,eventKey)
  const events={}, GROUP_LOG_FILE=path.join(c.dir,'group')
  const src=fs.readFileSync(new URL('../src/discord.js',import.meta.url),'utf8')
  runInNewContext(src.slice(src.indexOf('function removed('),src.indexOf('client.on(Events.MessageCreate')),{
    client:{on:(name,f)=>{events[name]=f}},ownerId:'1',chans:()=>['2'],ChannelType:{DM:'dm'},path,
    Events:{MessageDelete:'one',MessageBulkDelete:'many'},withdraw,sourceKey,GROUP_LOG_FILE,log:assert.fail})
  events.one({channel:{type:'dm',recipientId:'1'},id:'201',channelId:'1'})
  events.many([{id:'202',channelId:'2'},{id:'203',channelId:'3'}])
  const keys=withdrawnKeys(c.dir)
  assert.equal(keys.size,2)
  assert.ok(keys.has(sourceKey('dc:dm','201')) && keys.has(sourceKey('dc:2','202')))
  assert.ok(!keys.has(key))
  const info=()=>createAcquaintances({dir:c.dir,requireKey:true,now:()=>start})
  assert.equal(info().remember({...q,dm:[{...dm[0],eventKey:sourceKey('dc:dm','201')}]}),'')
  assert.equal(info().remember({...q,eventKey:sourceKey('dc:dm','201')}),'')
  assert.match(createAcquaintances({dir:path.join(c.dir,'control'),requireKey:true,now:()=>start}).remember(q),/電腦/)
  withdraw(c.dir,'qq',[key],assert.fail,start)
  assert.equal(info().remember(q),'')
})

test('FR-28：每天一組累計三組初評與再十組回顧，跨日資格不回填昨天的發言',async t=>{
  const c=setup(t), rows=[]
  for (let i=0;i<13;i++) {
    c.t=start+day*i
    rows.push(...pairs(who,1,c.t-4*minute).map(x=>x.mine ? {...x,replyNo:i+1} : {...x,no:i+1,text:'我在寫程式第'+i+'天'}))
    await c.make().tick(rows)
    if (i<2) assert.equal(c.requests.length,0)
    else {
      const p=c.read().people[who.uid].rooms[who.room]
      assert.equal(p.reviewed,i<12?3:13)
      assert.equal(c.requests.at(-1).直接往來.length,1)
      assert.equal(c.requests.at(-1).直接往來[0].對方,'我在寫程式第'+i+'天')
    }
  }
})

test('FR-28：跨日憑證綁定來源，撤回後同時間同文字不能借用資格',async t=>{
  for(const change of ['no','eventKey']) {
    const c=setup(t), rows=pairs()
    rows[4].eventKey=sourceKey(who.room,'qq:71:991')
    await c.make().tick(rows,[],{},{registerOnly:true})
    c.t+=day
    if (change==='no') { rows[4].no=20; rows[5].replyNo=20 }
    else rows[4].eventKey=sourceKey(who.room,'qq:71:992')
    await c.make().tick(rows)
    assert.equal(c.requests.length,0,change)
  }
})

test('FR-28：印象整理等待模型時，撤回、來源變更或輪替均保留舊印象和已扣額度',async t=>{
  for (const action of ['撤回','改字','輪替']) {
    const c=setup(t), rows=pairs()
    await c.make().tick(rows)
    c.t+=day
    const key=sourceKey(who.room,'qq:71:991')
    rows.push({...who,no:19,at:iso(c.t-3*minute),eventKey:key,text:'我在寫報告'})
    let fresh=rows,asked=0
    const a=createAcquaintances({dir:c.dir,paced:true,now:()=>c.t,persona:()=>'測試',reload:()=>({rows:fresh,dm:[]}),
      ask:async()=>{
        asked++
        if (action==='撤回') withdraw(c.dir,'qq',[key],assert.fail,c.t)
        else fresh=action==='改字' ? [...rows.slice(0,-1),{...rows.at(-1),text:'新內容'}] : rows.slice(0,-1)
        return {message:{content:'不應寫入的新印象'}}
      }})
    await a.tick(rows)
    assert.equal(asked,1)
    assert.equal(a.group(who.uid,who.room),'這次的印象')
    assert.equal(JSON.parse(fs.readFileSync(path.join(c.dir,'acquaintances-quota.json'),'utf8')).n,1)
    assert.equal(c.read().people[who.uid].rooms[who.room].checked,start)
  }
})

test('FR-28：本人印象和共同經歷核對相同的純文字來源，等待期間撤回不寫入',async t=>{
  const c=setup(t), calls=[]
  const dm=[1,2,3].map(i=>({at:iso(start-(5-i)*minute),kind:'say',plain:true,eventKey:sourceKey('qq:dm',i),me:'我在寫程式',her:['談過']}))
  const a=createAcquaintances({dir:c.dir,paced:true,requireKey:true,now:()=>c.t,persona:()=>'測試',ask:async body=>{
    calls.push(body)
    withdraw(c.dir,'qq',[dm[0].eventKey],assert.fail,c.t)
    return {message:{content:'不應該寫入'}}
  }})
  for(const extra of [{plain:false},{plain:undefined},{eventKey:undefined},{shared:true},{me:'（引用他人）我在寫程式'},{me:'「我在寫程式」'},{voice:true},{files:['圖']}]) {
    await a.tick([],dm.map(r=>({...r,...extra})))
    assert.equal(calls.length,0)
  }
  for(const extra of [{quotedAccount:true},{hasFiles:true},{viaSelf:true},{to:{re:'other'}}]) {
    await a.tick(pairs({...who,owner:true,...extra}).map((r,i)=>({...r,eventKey:sourceKey(who.room,'qq:71:'+i)})))
    assert.equal(calls.length,0)
  }
  await a.tick([],dm)
  assert.equal(calls.length,1)
  assert.equal(a.owner(),'')
})

test('FR-38：空格和換行後接問句仍結案或改期，無法確認的日期不預排到隔天',()=>{
  const at=+new Date(2026,11,21,9), now=at+3*day
  const prior={at,heard:'我明天要面試'}
  for (const tail of [' 你呢？','\n你呢？','　你有空嗎？','  你呢?']) {
    for (const heard of ['我已經面試完了','我的面試改到下週五']) {
      const state=consolidate([prior,{at:at+minute,heard:heard+tail}],now)
      assert.equal(rankEpisode(state,'履歷',now),undefined)
      if (heard.includes('改到')) assert.equal(state.open[0].due,+new Date(2027,0,1,19))
    }
  }
  for(const heard of ['我三天後要去面試','我3天后要去面试','我下個月底要面試','我兩星期後要去面試','我準備面試']) {
    assert.equal(rankEpisode(consolidate([{at,heard}],now),'履歷',now),undefined,heard)
  }
})

import * as onebot from '../src/providers/onebot.js'
import { fishBody } from '../src/providers/fish-bridge.js'


function exchangeAt(n,t,person=who) {
  return pairs(person,1,t).map(x=>x.mine ? {...x,replyNo:n} :
    {...x,text:'我在寫第'+n+'個程式',no:n,eventKey:sourceKey(person.room,person.room+':'+n)})
}

test('FR-28：正式回顧只計初評後仍有效的十組，同日改號、改字或撤回都不借用資格',async t=>{
  for (const action of ['改號','改字','撤回','換來源']) {
    const c=setup(t), rows=pairs()
    await c.make().tick(rows)
    c.t+=day
    for(let n=4;n<=13;n++) rows.push(...exchangeAt(n,c.t-(16-n)*minute))
    await c.make().tick(rows,[],{},{registerOnly:true})
    for(let i=6;i<24;i+=2){
      if(action==='撤回') withdraw(c.dir,'qq',[rows[i].eventKey],assert.fail,c.t)
      if(action==='換來源') rows[i].eventKey=sourceKey(who.room,who.room+':'+(i+100))
      if(action==='改字') rows[i].text='這句已經改過'
      if(action==='改號') rows[i+1].replyNo=rows[i].no=i+100
    }
    c.t+=day
    await c.make().tick(rows)
    const p=()=>c.read().people[who.uid].rooms[who.room]
    assert.equal(p().reviewed,3,action)
    assert.equal(c.requests.length,2)
    assert.equal(c.requests.at(-1).直接往來.length,1)
    c.t+=day
    for(let n=14;n<=22;n++) rows.push(...exchangeAt(n,c.t-(25-n)*minute))
    await c.make().tick(rows)
    assert.equal(p().reviewed,22)
    assert.equal(c.requests.at(-1).直接往來.length,9)
  }
})

test('FR-28：十次門檻在等回覆時也重驗，當天沒送出的舊證據撤回會阻止寫入',async t=>{
  const c=setup(t), rows=pairs()
  await c.make().tick(rows)
  for (let n=4;n<=12;n++) {
    c.t+=day
    rows.push(...exchangeAt(n,c.t-3*minute))
    await c.make().tick(rows)
  }
  c.t+=day
  rows.push(...exchangeAt(13,c.t-3*minute))
  let called=0
  const a=createAcquaintances({dir:c.dir,paced:true,now:()=>c.t,persona:()=>'測試',ask:async()=>{
    called++
    withdraw(c.dir,'qq',[rows[6].eventKey],assert.fail,c.t)
    return {message:{content:'不能寫入'}}
  }})
  await a.tick(rows)
  assert.equal(called,1)
  assert.equal(c.read().people[who.uid].rooms[who.room].reviewed,3)
  assert.equal(a.group(who.uid,who.room),'這次的印象')
})

test('FR-28：主人群聊和私訊只使用合格新話，撤回摘要輪替後不會復活',async t=>{
  for(const useDM of [true,false]) {
    const c=setup(t), rows=[], dm=[]
    const add=n=>useDM ? dm.push({kind:'say',plain:true,at:iso(c.t-(10-n)*minute),me:'舊話第'+n,her:['回應'],eventKey:sourceKey('qq:dm',n)}) :
      rows.push(...exchangeAt(n,c.t-(10-n)*minute,{...who,owner:true}))
    add(1)
    withdraw(c.dir,'qq',[(useDM?dm:rows)[0].eventKey],assert.fail,c.t)
    c.t+=32*day
    withdraw(c.dir,'qq',[sourceKey('qq:dm',91)],assert.fail,c.t)
    add(2);add(3)
    await c.make().tick(rows,dm)
    assert.equal(c.requests.length,0)
    add(4)
    await c.make().tick(rows,dm,{}, {registerOnly:true})
    c.t+=3*day
    await c.make().tick(rows,dm)
    assert.equal(c.requests.length,0)
    add(5)
    await c.make().tick(rows,dm)
    assert.equal(c.requests.length,1)
    assert.equal(c.requests[0].往來.length,1)
    assert.match(c.requests[0].往來[0].對方,/5/)
    assert.doesNotMatch(JSON.stringify(contacts(c.dir,c.read())),/proofs|marks/)
  }
})

test('FR-38：當輪每個收件鍵都要對上原群和原編號，不能用同文替換已撤回的話',t=>{
  const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>start,requireKey:true})
  const r={...who,no:1,eventKey:sourceKey(who.room,'qq:71:1'),at:iso(start-2*day),text:'我電腦壞了'}
  const line={...who,no:2,eventKey:sourceKey(who.room,'qq:71:2'),at:iso(start-200),text:'更新驅動'}
  const replacement={...line,eventKey:sourceKey(who.room,'qq:71:3')}
  const q={room:who.room,rows:[r,replacement]}
  withdraw(c.dir,'qq',[line.eventKey],assert.fail,start)
  assert.equal(a.remember({...q,lines:[line]}),'')
  assert.equal(a.remember({...q,lines:[{...replacement,messageId:'qq:71:2'}]}),'')
  assert.match(a.remember({...q,lines:[{...replacement,messageId:'qq:71:3'}]}),/電腦/)
})

test('FR-38：未確認的相對日期，有雙方回話也不能從共同經歷先提示',t=>{
  const c=setup(t)
  for (const heard of ['我三天後有面試','我三天後面試','我3天后面试','我兩個星期後面試','我下月有面試','我下週末面試','我大後天面試']) {
    const at=start-2*day, state=consolidate([{at,heard,reply:true}],start)
    assert.equal(rankEpisode(state,'更新了履歷',start),undefined,heard)
    const dm=[{kind:'say',plain:true,me:heard,her:['討論過'],at:iso(at)}]
    assert.equal(c.make().remember({dm,said:'履歷'}),'')
  }
})

test('FR-38：正式 Discord 與 OneBot 引用讀取失敗，保留正文但不視為獨立新話',async t=>{
  const c=setup(t), source=fs.readFileSync('src/discord.js','utf8'), calls=[]
  const run=runInNewContext(source.slice(source.indexOf('async function prepareMessage('),source.indexOf('\n}',source.indexOf('async function prepareMessage('))+2)+';prepareMessage',{
    client:{user:{id:'1'}},ownerId:'2',MEDIA_MAX:4,fetch:null,fetchMedia:async()=>[],log(){},setInterval(){},clearInterval(){},
    voiceCh:null,fishBody,sourceKey,askFish:async body=>{calls.push(body);return {ok:true}}})
  const original={text:'我電腦壞了',authored:[[0,5]],files:[],missed:[],reply:'5',directed:true}
  const msg={authorId:'2',messageId:'3',channelId:'4'}
  const raw={channel:{sendTyping:async()=>{}},fetchReference:async()=>{throw Error('讀不到')}}
  const g=await run(raw,{...msg,isDM:false},original)
  await run(raw,{...msg,isDM:true},original)
  const src=fs.readFileSync('src/qq.js','utf8')
  const enrich=runInNewContext(src.slice(src.indexOf('async function enrich('),src.indexOf('const pause ='))+';enrich',{
    ...onebot,selfId:'1',owner:'2',bot:{call:raw.fetchReference},mine:new Map(),voiced:new Map(),MEDIA_MAX:4,
    GROUP_LOG_FILE:path.join(c.dir,'log'),placeOf:async()=>who.place,readGroupLog:()=>[],isOn:()=>false,log(){},fetch:null})
  const ev={message:[{type:'reply',data:{id:'5'}},{type:'text',data:{text:original.text}}]}
  for(const body of [fishBody(g,'2'),calls[0],await enrich({text:original.text},ev),await enrich({room:who.room,text:original.text},ev)]) {
    assert.match(body.text,/電腦/)
    assert.equal(body.unconfirmed,true)
  }
})

test('FR-28：跨午夜回寫逐筆重驗期限，當日送出可跨一天，昨日遞延不能再跨一天',async t=>{
  for (const owner of [false,true]) for (const expired of [true,false]) {
    const c=setup(t), rows=owner ? [] : pairs()
    const dm=owner ? [1,2,3].map(i=>({kind:'say',at:iso(start-i*minute-2*minute),plain:true,
      eventKey:sourceKey('qq:dm',i),me:'我在寫程式',her:['一起討論']})) : []
    await c.make().tick(rows,dm,{},{registerOnly:true})
    c.t=+new Date(2026,11,expired?21:20,23,59,59)
    let calls=0
    const a=createAcquaintances({dir:c.dir,paced:true,now:()=>c.t,persona:()=>'測試',
      ask:async()=>{calls++; c.t+=2000; return {message:{content:'跨午夜的評估'}}}})
    await a.tick(rows,dm)
    const p=owner?c.read().people.owner:c.read().people[who.uid].rooms[who.room]
    assert.equal(calls,1)
    assert.equal(p.reviewed,expired?undefined:3)
    assert.equal(p.checked,expired?undefined:c.t)
    assert.equal(owner?a.owner():a.group(who.uid,who.room),expired?'':'跨午夜的評估')
    assert.equal(JSON.parse(fs.readFileSync(path.join(c.dir,'acquaintances-quota.json'),'utf8')).n,1)
    await c.make().tick(rows,dm)
    assert.equal(c.requests.length,0)
  }
})

test('FR-28：群友跨日的公開發言過期不重寫既有印象，亦不重扣額度',async t=>{
  const c=setup(t), rows=pairs()
  await c.make().tick(rows)
  c.t+=5*minute
  rows.push({...who,no:18,text:'我最近在畫畫',at:iso(c.t-2*minute)})
  await c.make().tick(rows,[],{},{registerOnly:true})
  c.t=+new Date(2026,11,21,23,59,59)
  let calls=0
  const a=createAcquaintances({dir:c.dir,paced:true,now:()=>c.t,persona:()=>'測試',
    ask:async()=>{calls++; c.t+=2000;return {message:{content:'過期了'}}}})
  await a.tick(rows)
  assert.equal(calls,1)
  assert.equal(a.group(who.uid,who.room),'這次的印象')
  assert.equal(c.read().people[who.uid].rooms[who.room].checked,start)
  assert.equal(JSON.parse(fs.readFileSync(path.join(c.dir,'acquaintances-quota.json'),'utf8')).n,1)
})

test('FR-28：主人認識頁顯示待整理及失敗，後續成功清掉提示，不顯示憑證',async t=>{
  const c=setup(t), dm=[1,2,3].map(i=>({kind:'say',at:iso(start-i*minute-2*minute),plain:true,
    eventKey:sourceKey('qq:dm',i),me:'我在寫程式',her:['一起討論']}))
  const row=()=>contacts(c.dir,c.read()).find(p=>p.kind==='owner')
  const view=async()=>JSON.stringify(await learn.detail({bridgeDir:c.dir,homeDir:path.join(c.dir,'home'),now:()=>c.t},{k:'rows',view:'wiki',f:'owner'}))
  await c.make().tick([],dm,{},{registerOnly:true})
  assert.match(await view(),/有新的證據待整理/)
  assert.equal(row().waiting,true)
  assert.doesNotMatch(JSON.stringify(row()),/proofs|marks|[a-f0-9]{64}/)
  c.answer=''
  c.t+=minute
  await c.make().tick([],dm)
  assert.equal(row().attempted,c.t)
  assert.equal(row().waiting,false)
  assert.match(await view(),/最近嘗試尚無評估結果/)
  assert.doesNotMatch(await view(),/待整理|proofs|marks|[a-f0-9]{64}/)
  c.t+=day
  c.answer='重新整理'
  dm.push({...dm[0],eventKey:sourceKey('qq:dm',4),at:iso(c.t-3*minute)})
  await c.make().tick([],dm)
  assert.match(await view(),/最近評估/)
  assert.doesNotMatch(await view(),/尚無評估結果|待整理|[a-f0-9]{64}/)
})

test('FR-38：帶年份的斜線日期按明示的年判定，不以年份末兩位當作月份',()=>{
  const due=when=>consolidate([{at:start,heard:'我的面試在'+when,reply:true}],start).open[0]?.due
  assert.equal(due('2026/12/27'),+new Date(2026,11,27,19))
  assert.equal(due('2027/1/7'),+new Date(2027,0,7,19))
  assert.equal(due('2026/1/7'),undefined)
  assert.equal(due('2027/2/29'),undefined)
})

test('FR-38：改期只認最後一次改期後的明確日期，結案及否認優先，不以舊日期補空白',()=>{
  const original={at:start,heard:'我的面試在12/27',reply:true}
  const due=heard=>consolidate([original,{at:start+minute,heard,reply:true}],start+day).open.map(x=>x.due)
  for (const heard of ['我的面試原訂12月27日，改到12月29日','我的面試12/27改到12/28又改到12/29','我的面試本來是明天，改期到12/29']) {
    assert.deepEqual(due(heard),[+new Date(2026,11,29,19)],heard)
  }
  for (const heard of ['我的面試原訂12/27，延期了','我的面試原訂12/27，改到12/29或12/30',
    '我的面試改到12/29，後來取消了','我的面試改到12/29，面試完了','我的面試改到12/29，我不去了',
    '我的面試原訂12/27，改到12/29，後來又延期','我的面試改到12/29，日期還沒定']) {
    assert.deepEqual(due(heard),[],heard)
  }
})

test('FR-38：同一則改期按事件合併日期、未定與候選，面試和考試各自處理',()=>{
  const base=[{heard:'我的面試在12/27',at:start},{heard:'我的考試在12/28',at:start+minute}]
  const dates=heard=>Object.fromEntries(consolidate([...base,{heard,at:start+2*minute}],start+day).open.map(x=>[x.topic,new Date(x.due).getDate()]))
  for(const text of ['我的面試改期了。面試日期是12/30。','我的面試改期了。12/30。','我的面試改期了。我的面談時間是12/30。',
    '我的面試改期了。考試日期還沒定。面試日期是12/30。','我的面試改到12/30。我朋友的面試日期還沒定。',
    '我的面試改到12/30。如果面試改到12/31，我就帶傘。','我的面試改到12/30。面試就定在12/30。',
    '我的面試改到12/30。我可能要去騎車。']) {
    assert.deepEqual(dates(text),{面試:30,考試:28},text)
  }
  for (const text of ['我的面試改到12/30。面試日期還沒定。','我的面試改到12/30。面試也可能是12/31。',
    '我的面試改期了。面試日期是12/30。後來面試取消了。','我的面試取消了。原本面試是改到12/30。',
    '我的面試改到12/30。面試也有12/31這個選項。','我的面試改到12/30。12/31也可以。']) {
    assert.deepEqual(dates(text),{考試:28},text)
  }
  assert.deepEqual(dates('我的面試改期了。考試也改期了。面試日期是12/30。考試日期是12/31。'),{面試:30,考試:31})
  assert.deepEqual(dates('我的面試改到12/30。我的考試改到12/31。面試日期未定。'),{考試:31})
})

test('FR-38：改期區分原訂、未定、明確新日期與無關近況，最後一次確定變更才生效',()=>{
  const original={at:start,heard:'我的面試在12/27',reply:true}
  const dates=text=>consolidate([original,{at:start+minute,heard:text,reply:true}],start+day).open.map(e=>new Date(e.due).getDate())
  for(const old of ['面試原訂日期是12/27','面試原定在12月27日','原本面試日期是12/27','面試本來是12/27']) {
    assert.deepEqual(dates('我的面試改期了。'+old),[],old)
    assert.deepEqual(dates('我的面試改到12/30。'+old),[30],old)
    assert.deepEqual(dates('我的面試改期了。'+old+'，新日期是12/30。'),[30],old)
  }
  for(const candidate of ['面試日期未定，可能改到12/31','面試也許改到12/31','可能改到12/31',
    '面試日期不確定，或許延期到12/31','日期還沒定','可能是12/31','或是12/31','面試改到12/30或改到12/31']) {
    assert.deepEqual(dates('我的面試改到12/30。'+candidate),[],candidate)
  }
  for(const other of ['可能要去騎車','也許明天要去騎車','或許我會去騎車','不確定要不要騎車']) {
    assert.deepEqual(dates('我的面試改到12/30。'+other),[30],other)
  }
  for(const change of ['我的面試12/27改到12/29又改到12/30','我的面試原訂12/27，改到12/30',
    '我的面試可能改到12/29。後來確定改到12/30。','我的面試改到12/29。面試原訂日期是12/27，後來改到12/30。']) {
    assert.deepEqual(dates(change),[30],change)
  }
})

test('FR-38：改期的原訂範圍、相鄰動詞、日期選項和同一天的不同寫法',()=>{
  const prior={heard:'我的面試在12/27',at:start,reply:true}
  const dates=heard=>consolidate([prior,{at:start+minute,heard,reply:true}],start+day).open.map(e=>new Date(e.due).getDate())
  for(const text of ['我的面試改期了原訂日期是12/27。','我的面試改期了。面試原本是改到12/27。']) {
    assert.deepEqual(dates(text),[],text)
  }
  for(const tail of ['12/31也有可能','可能是12/30或12/31','可能改期改到12/31','但也可能是12/31']) {
    assert.deepEqual(dates('我的面試改到12/30，'+tail),[],tail)
  }
  for(const tail of ['面試原來是改到12/27','面試日期12月30日','原先我可能改到12/31','可能12/31要去騎車']) {
    assert.deepEqual(dates('我的面試改到12/30。'+tail),[30],tail)
  }
  assert.deepEqual(dates('我的面試原本是改到12/29。'),[27])
  assert.deepEqual(consolidate([{at:start,heard:'我的面試原本是改到12/29。'}],start+day).open,[])
})

test('FR-38：假設、代述與跨句引文不更新本人事件，拒絕與敏感內容仍保護整則訊息',()=>{
  const original=+new Date(2026,11,27,19), moved=+new Date(2026,11,30,19)
  const prior={heard:'我的面試在12/27',at:start,reply:true}
  const dates=heard=>consolidate([prior,{at:start+minute,heard,reply:true}],start+day).open.map(x=>x.due)
  for (const text of ['我朋友的面試取消了','如果下雨，我的面試就取消了','假如改到12/30，我也會去',
    '我朋友說，面試改到12/30','他說：「你好。我的面試取消了。再見。」','如果我記錯了，我會問問']) {
    assert.deepEqual(dates(text),[original],text)
  }
  for (const text of ['我朋友的面試取消了。我的面試改到12/30。','我的面試改到12/30。如果下雨，就取消。',
    '我的面試改到12/30。我的朋友說他記錯了。','我的面試改到12/30。明天要去騎車。',
    '我的面試改期了。改到12/30。','我的面試改期了。\n改到12/30。如果下雨，我就帶傘。']) {
    assert.deepEqual(dates(text),[moved],text)
  }
  for(const text of ['我朋友很喜歡騎車。我的面試取消了。','我的面試改到12/30。如果下雨也別再問。',
    '我的面試改到12/30。我朋友住院了。','我的面試改到12/30。後來取消了。',
    '我的面試已經取消了。原本是改到12/30。','我的面試改到12/30。日期還沒定。']) {
    assert.deepEqual(dates(text),[],text)
  }
})

test('FR-38：首次提及也需要唯一確定的日期，未定事件不從共同話題重新喚起',()=>{
  const at=+new Date(2026,11,30,19)
  for(const heard of ['我的面試可能是12/30或12/31','我的面試12/30、12/31都行','我的面試可能在12/30',
    '我明天或後天要去面試','我的面試日期還沒確定','我的面試日期未定','我的面試12/30。還沒確定日期。',
    '我的面試在12/30，或是12/31都可以。','我的面試在12/30。面試日期還沒定。']) {
    const state=consolidate([{at:start,heard,reply:true}],at)
    assert.deepEqual(state.open,[],heard)
    assert.equal(rankEpisode(state,'我改了履歷',at),undefined,heard)
  }
  for(const heard of ['我的面試在12/30。面試日期12月30日。','我的面試是12/30。可能明天要去騎車。']) {
    assert.equal(consolidate([{at:start,heard,reply:true}],at).open[0]?.due,at,heard)
  }
})

test('FR-38：另則未定說明撤下舊日期，僅作用於本人可確認的同一事件',()=>{
  const at=+new Date(2026,11,30,19)
  const before=['我的面試在12/27','我的面試改到12/30']
  const state=lines=>consolidate(lines.map((heard,i)=>({at:start+i*minute,heard,reply:true})),at)
  for(const text of ['我的面試日期還沒確定','面試日期還沒確定','我還沒確定面談時間','日期未定',
    '我的面試可能改到12/31','我的面試可能是12/30或12/31','還沒確定日期','不確定是12/30還是12/31']) {
    const updated=state([...before,text])
    assert.deepEqual(updated.open,[],text)
    assert.equal(rankEpisode(updated,'我改了履歷',at),undefined,text)
    assert.equal(rankEpisode(state(before),text,at),undefined,text)
  }
  for(const text of ['可能明天要去騎車','我的朋友面試日期還沒確定','你的面試日期還沒確定嗎？',
    '他的面試日期還沒確定','如果面試日期未定，我就帶傘','我還沒確定騎車的日期','我的考試日期還沒確定']) {
    assert.equal(state([...before,text]).open.find(e=>e.topic==='面試')?.due,at,text)
  }
  assert.deepEqual(state([...before,'我的考試在12/31','我的面試日期還沒確定']).open.map(e=>e.topic),['考試'])
  assert.equal(state([...before,'我的面試日期還沒確定','我的面試確定在12/30']).open[0]?.due,at)
})

test('FR-38：未確認、未決定與暫定在初次、另則和改期時一致，保留非日期問題',()=>{
  const at=+new Date(2026,11,30,19)
  const state=lines=>consolidate(lines.map((heard,i)=>({at:start+i*minute,heard,reply:true})),at)
  const prior='我的面試在12/27'
  for(const text of ['我的面試日期還沒確認','我還沒有確定面試日期','我的面試日期還沒決定',
    '我的面試日期暫定12/30','我還沒決定哪天面試','我想說，12/30或12/31要面試']) {
    assert.deepEqual(state([text]).open,[],text)
    assert.deepEqual(state([prior,text]).open,[],text)
  }
  for(const text of ['日期尚未確認','日期還沒有確定','日期未決定','還沒有確定日期']) {
    assert.deepEqual(state([prior,text]).open,[],text)
    assert.deepEqual(state([prior,'我的面試改到12/30。'+text]).open,[],text)
  }
  assert.equal(state(['我不確定電腦為什麼打不開']).open[0]?.topic,'電腦')
  assert.equal(state(['我電腦打不開','日期還沒確定']).open[0]?.topic,'電腦')
})

test('FR-38：另則只說某日也可以仍是選項，不能保留舊日期或直接排到新日期',()=>{
  const at=+new Date(2026,11,30,19)
  const prior={at:start,heard:'我的面試在12/30',reply:true}
  for (const heard of ['12/31也可以','明天也行','我的面試12月31日也可以','我的面談也可以是12/31']) {
    const extra={at:start+minute,heard,reply:true}
    assert.deepEqual(consolidate([prior,extra],at).open,[],heard)
    assert.deepEqual(consolidate([extra],at).open,[],heard)
    assert.equal(rankEpisode(consolidate([prior],at),heard,at),undefined,heard)
  }
})

test('FR-38：未定狀態可在日期之前，候選日可帶選擇語，不把另有活動的時間當成改期',()=>{
  const prior={heard:'我的面試在12/27',at:start,reply:true}
  const dates=tail=>consolidate([prior,{heard:'我的面試改到12/30。'+tail,at:start+minute}],start+day).open.map(e=>new Date(e.due).getDate())
  for(const status of ['還沒確定','尚未確定','不確定','還沒定','未定']) {
    for(const noun of ['日期','時間','新的日期']) assert.deepEqual(dates(status+noun),[],status+noun)
  }
  for(const choice of ['或是12/31都可以','不確定是12/30還是12/31','也許是12月30日或12月31日',
    '或是12/31這兩天都可以','12/30和12/31兩天都可以','12/30、12/31這兩天都行',
    '也可能是12/31下午','12/30跟12/31都行','12/31也是候選日期','另外還有12/31這個選項']) {
    assert.deepEqual(dates(choice),[],choice)
  }
  for(const other of ['不確定要不要騎車','還沒確定騎車的日期','可能12/31要去騎車','或是明天去看電影都可以',
    '不確定是12/30還是12/31要去騎車','可能還有時間去騎車','我可能要去騎車']) {
    assert.deepEqual(dates(other),[30],other)
  }
})

test('FR-38：先排除無關問句、代述和假設，再按本人各話題撤下未定日期',()=>{
  const at=+new Date(2026,11,30,19)
  const before=['我的面試在12/27','我的面試改到12/30','我的考試在12/31']
  const open=heard=>consolidate([...before,heard].map((heard,i)=>({at:start+i*minute,heard,reply:true})),at).open.map(e=>e.topic)
  for(const text of ['你考試了嗎？','你考試改到哪天？','我朋友明天考試。','如果考試改期，我會帶傘。','他說他的考試日期還沒定。']) {
    for(const line of ['我的面試日期還沒確定。'+text,text+'我的面試日期還沒確定。']) {
      assert.deepEqual(open(line),['考試'],line)
    }
  }
  assert.deepEqual(open('我的面試日期還沒確定。我的考試日期也還沒定。'),[])
  assert.deepEqual(open('我的面試日期還沒確定。我的考試仍在12/31。'),['考試'])
})

test('FR-38：同則明示本人兩件事可分別撤下或改期，對晚晚的直接更正仍然有效',()=>{
  const at=+new Date(2026,11,30,19)
  const before=['我的面試在12/30','我的考試在12/31']
  const dates=heard=>Object.fromEntries(consolidate([...before,heard].map((heard,i)=>({at:start+i*minute,heard,reply:true})),at).open.map(e=>[e.topic,new Date(e.due).getDate()]))
  for (const mark of ['，','。']) {
    assert.deepEqual(dates('我朋友明天考試'+mark+'我的面試日期還沒確定。'),{考試:31})
    assert.deepEqual(dates('我的面試日期還沒確定'+mark+'我的考試取消了。'),{})
    assert.deepEqual(dates('我的面試日期還沒確定'+mark+'我的考試改到12/29。'),{考試:29})
    assert.deepEqual(dates('我的面試改到12/29'+mark+'我的考試日期還沒定。'),{面試:29})
  }
  assert.deepEqual(dates('你記錯了。'),{})
  assert.deepEqual(dates('你記錯了嗎？'),{面試:30,考試:31})
  assert.deepEqual(dates('你考試了嗎？面試日期還沒確定。'),{考試:31})
  assert.deepEqual(dates('我的面試改到12/29。你考試了嗎？面試日期未定。'),{考試:31})
  assert.deepEqual(dates('我朋友說，我的面試日期還沒確定。'),{面試:30,考試:31})
  assert.deepEqual(dates('他記錯了。'),{面試:30,考試:31})
})

test('FR-38：日期補充繼承前面的對象，換回本人後才更新本人日期',()=>{
  const at=+new Date(2026,11,30,19)
  const before=['我的面試在12/27','我的面試改到12/30']
  const open=heard=>consolidate([...before,heard].map((heard,i)=>({at:start+i*minute,heard,reply:true})),at).open.map(e=>new Date(e.due).getDate())
  for(const whose of ['他的','她的','你的','我朋友的','我同學的']) for(const mark of ['，',',','。','；','\n']) {
    const line=whose+'面試'+mark+'日期還沒確定。'
    assert.deepEqual(open(line),[30],line)
    assert.deepEqual(open(line+'我的面試日期也還沒確定。'),[],line)
    assert.deepEqual(open('我的面試改到12/31。'+line),[31],line)
  }
  assert.deepEqual(open('他的面試，改到12/31。'),[30])
  assert.deepEqual(open('他的面試，取消了。'),[30])
  assert.deepEqual(open('你記錯了嗎？改到12/31。'),[31])
})

test('FR-38：初次及另則重述同個話題，補充日期可放在話題之前或之後',()=>{
  const at=+new Date(2026,11,30,19)
  const first='我的面試在12/30'
  const state=lines=>consolidate(lines.map((heard,i)=>({at:start+i*minute,heard,reply:true})),at)
  for(const other of ['或是12/31面試也可以','但面試日期還沒確定','不過面談時間未定','也可能是12/31面試','12/31面談也可以']) {
    for(const lines of [[first+'，'+other],[first+'。'+other],[first,other]]) {
      const s=state(lines)
      assert.deepEqual(s.open,[],lines.join('／'))
      assert.equal(rankEpisode(s,'我改了履歷',at),undefined)
    }
  }
})

test('FR-38：候選日期問句整句排除，問句裡的逗號不影響前後獨立陳述',()=>{
  const at=+new Date(2026,11,31,19)
  const state=lines=>consolidate(lines.map((heard,i)=>({at:start+i*minute,heard,reply:true})),at)
  const dates=lines=>state(lines).open.map(e=>new Date(e.due).getDate())
  const before=['我的面試在12/27','我的面試改到12/30']
  for (const comma of ['，',',']) for(const q of ['？','?']) {
    const option='我的面試在12/30'+comma+'還是12/31'+q
    assert.deepEqual(dates([option]),[])
    assert.equal(rankEpisode(state([option]),'履歷',at),undefined)
    assert.deepEqual(dates([before[0],option]),[27])
    assert.deepEqual(dates([before[0],option+'我的面試改到12/31。']),[31])
    const ask='你的考試'+comma+'準備好了嗎'+q
    assert.deepEqual(dates([...before,ask+'面試取消了。']),[])
    assert.deepEqual(dates([...before,ask+'面試改到12/31。']),[31])
    assert.deepEqual(dates([...before,ask+'日期還沒確定。']),[])
    assert.deepEqual(dates([...before,'我的面試改到12/31'+comma+ask]),[31])
    assert.deepEqual(dates([...before,'我的面試取消了'+comma+ask]),[])
    assert.deepEqual(dates([...before,'他的面試。'+ask+'日期還沒確定。']),[30])
    assert.deepEqual(dates([...before,'我的面試日期還沒確定'+comma+'為什麼還問'+q]),[])
    assert.deepEqual(dates([...before,'我記錯了'+comma+'怎麼辦'+q]),[])
    assert.deepEqual(dates([...before,'我的面試取消了'+comma+'考試準備好了嗎'+q]),[])
    assert.deepEqual(dates([...before,'我的面試改到12/31'+comma+'還有什麼問題'+q]),[31])
    assert.deepEqual(dates([before[0],'我的面試在12/30'+comma+'還是12/31'+comma+'你覺得呢'+q]),[27])
  }
})

test('FR-38：首次及另則回述原訂日期都不建新事件、不復活舊事件、不蓋過新安排',()=>{
  const at=+new Date(2026,11,31,19), prior='我的面試在12/27', later='我的面試改到12/30'
  const state=lines=>consolidate(lines.map((heard,i)=>({at:start+i*minute,heard,reply:true})),at)
  const dates=lines=>state(lines).open.map(e=>new Date(e.due).getDate())
  for (const old of ['我的面試原訂12/27。','我的面試原定在12月27日。','我本來明天要面談。','我原先的面試日期是2026/12/27。']) {
    for (const before of [[],[prior,'我的面試改期了'],[prior,'我的面試取消了'],[prior,'我的面試日期未定']]) {
      const s=state([...before,old])
      assert.deepEqual(s.open,[],old)
      assert.equal(rankEpisode(s,'我改了履歷',at),undefined,old)
    }
    assert.deepEqual(dates([prior,later,old]),[30],old)
    assert.deepEqual(dates([prior,old+'面試改到12/31。']),[31],old)
    assert.deepEqual(dates([old+'我的面試確定在12/31。']),[31],old)
    assert.deepEqual(dates(['我的面試在12/31。'+old]),[31],old)
  }
  for (const old of ['我的面試，原訂12/27。','我的面試原訂，12/27。','我的面試原訂日期是，12/27。']) {
    const s=state([prior,'我的面試改期了',old])
    assert.deepEqual(s.open,[],old)
    assert.equal(rankEpisode(s,'我改了履歷',at),undefined,old)
    assert.deepEqual(dates([prior,later,old]),[30],old)
  }
  assert.deepEqual(dates(['我的面試原訂12/27，現在確定在12/31。']),[31])
  assert.deepEqual(dates([prior,'我的面試原訂12/27，新日期是12/31。']),[31])
})

test('FR-38：略過原訂日期仍保留該主題，後句不誤撤其他事件',()=>{
  const at=+new Date(2026,11,31,19), interview='我的面試在12/27', exam='我的考試在12/31'
  const dates=(...lines)=>Object.fromEntries(consolidate(lines.map((heard,i)=>({heard,at:start+i*minute,reply:true})),at).open.map(e=>[e.topic,new Date(e.due).getDate()]))
  for(const mark of ['，',',','。','；','\n']) for(const tail of ['日期還沒確定','可能是12/30或12/31','還沒確定日期','12/30也可以']) {
    const update='我的面試原訂12/27'+mark+tail
    assert.deepEqual(dates(interview,exam,update),{考試:31},update)
    assert.deepEqual(dates(exam,update),{考試:31},update)
    assert.deepEqual(dates(interview,'我的考試原訂12/31'+mark+tail),{面試:27},tail)
    assert.deepEqual(dates(interview,exam,'我的面談原定'+mark+'12/27'+mark+tail),{考試:31},tail)
  }
  assert.deepEqual(dates(interview,exam,'我的面試原訂12/27。我的考試原訂12/31，日期未定。'),{面試:27})
  assert.deepEqual(dates(interview,exam,'我的面試原訂12/27，日期未定。我的考試改到12/30。'),{考試:30})
  assert.deepEqual(dates(interview,exam,'我的面試原訂12/27，日期還沒確定。我的考試原訂12/31。'),{考試:31})
})

test('FR-38：轉問前的改期、結案與直接更正有效，純問句及選擇問句不更動事件',()=>{
  const at=+new Date(2026,11,31,19), prior={at:start,heard:'我的面試在12/27',reply:true}
  const dates=heard=>consolidate([prior,{at:start+minute,heard,reply:true}],at).open.map(e=>new Date(e.due).getDate())
  for(const mark of ['，',',']) for(const q of ['？','?']) {
    for(const ask of ['明天你有空嗎','下週五妳有空嗎','12/30您方便嗎','明天 你有空嗎','那明天你呢']) {
      assert.deepEqual(dates('我的面試取消了'+mark+ask+q),[],ask)
      assert.deepEqual(dates('我的面試改到12/31'+mark+ask+q),[31],ask)
      assert.deepEqual(dates('我的面試日期還沒確定'+mark+ask+q),[],ask)
    }
    for(const person of ['你','妳','您']) {
      assert.deepEqual(dates(person+'記錯了'+mark+'怎麼會是12/27'+q),[],person)
      assert.deepEqual(dates(person+'說錯了'+mark+'為什麼還問'+q),[],person)
      assert.deepEqual(dates(person+'記錯了嗎'+q),[27])
      assert.deepEqual(dates(person+'的考試'+mark+'準備好了嗎'+q+'面試取消了。'),[])
      assert.deepEqual(dates('我的面試是12/30'+mark+'還是12/31'+mark+person+'覺得呢'+q),[27])
    }
  }
})


function eventCalendar(...lines) {
  const entries=lines.map((heard,i)=>({heard,at:start+i*minute,reply:true}))
  const events=consolidate(entries,+new Date(2026,11,31,19)).open
  return Object.fromEntries(events.map(e=>[e.topic,new Date(e.due).getDate()]))
}

test('FR-38：時間領頭的他人陳述不改本人行程，換回本人仍可改期',()=>{
  const prior='我的面試在12/27'
  for(const time of ['明天','下週五','12月30日','那明天','今天下午']) for(const gap of ['',' ']) {
    for(const person of ['你','妳','您','他','她']) {
      const subject=time+gap+person+'的面試'
      for (const change of ['取消了。','改到12/31。','，日期還沒確定。']) {
        assert.deepEqual(eventCalendar(prior,subject+change),{面試:27},subject+change)
      }
      assert.deepEqual(eventCalendar(prior,'我的面試改到12/30，'+subject+'取消了。'),{面試:30})
      assert.deepEqual(eventCalendar(prior,subject+'取消了。我的面試改到12/31。'),{面試:31})
    }
  }
})

test('FR-38：更正問句不清空事件，真正的更正後接追問仍生效',()=>{
  const prior=['我的面試在12/27','我的考試在12/31']
  for(const person of ['你','妳','您','我']) for(const verb of ['記錯','說錯']) {
    for(const ask of [verb+'了嗎','是不是'+verb+'了','有沒有'+verb,'是否'+verb+'了','會不會'+verb+'了']) {
      const question=person+ask+'，怎麼會是12/27？'
      assert.deepEqual(eventCalendar(...prior,question),{面試:27,考試:31},question)
      assert.deepEqual(eventCalendar(...prior,person+ask),{面試:27,考試:31},ask)
      assert.deepEqual(eventCalendar(...prior,'我的面試取消了，'+question),{考試:31})
    }
    assert.deepEqual(eventCalendar(...prior,person+verb+'了，為什麼還問？'),{})
  }
})

test('FR-38：省略還是的日期選擇問句不取第一個日期，也不覆蓋已確認日期',()=>{
  const prior='我的面試在12/27'
  for(const comma of ['，',',','、']) for(const ask of ['這兩天你選哪天','這兩天妳挑哪一天','您選哪個日期','，你覺得哪天比較好']) {
    const question='我的面試在12/30'+comma+'12/31'+ask+'？'
    assert.deepEqual(eventCalendar(question),{},question)
    assert.deepEqual(eventCalendar(prior,question),{面試:27},question)
    assert.deepEqual(eventCalendar(prior,question+'我的面試改到12/31。'),{面試:31})
  }
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/31，12/30你有空嗎？'),{面試:31})
  assert.deepEqual(eventCalendar(prior,'我的面試從12/27改到12/31，你的考試是哪天？'),{面試:31})
  assert.deepEqual(eventCalendar(prior,'我的面試取消了，妳的考試12/30，12/31妳選哪天？'),{})
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/31，明天你的考試選哪天？'),{面試:31})
  assert.deepEqual(eventCalendar(prior,'你記錯了，12/30，12/31這兩天你選哪天？'),{})
})

test('FR-38：本人改期後轉問同類行程或另列兩個日期，僅採用本人已確認的變更',()=>{
  const prior='我的面試在12/27', change='我的面試改到12/30'
  for(const ask of ['你覺得要改到哪天','你選哪一天，才知道要改到哪天','您認為面試改到哪天好']) {
    assert.deepEqual(eventCalendar(prior,change+'，12/31'+ask+'？'),{面試:27},ask)
  }
  for(const mark of ['，',',']) for(const q of ['？','?']) for(const you of ['你','妳','您']) {
    for(const ask of ['明天'+you+'的面試改到哪天','下週五 '+you+'的面談改到哪天','12/29'+you+'的考試改到哪天',
      '明天'+you+'改到哪天','12/29、12/31這兩天'+you+'選哪天','12月29日和12月31日'+you+'選哪天',
      '12/29'+mark+'12/31這兩天'+you+'挑哪一天']) {
      const text=change+mark+ask+q
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar(prior,'我的考試在12/31',text),{面試:30,考試:31},text)
    }
    for(const ask of ['12/31這兩天'+you+'選哪天','12/31'+you+'覺得哪天比較好','12/29、12/31這三天'+you+'選哪天']) {
      const text=change+mark+ask+q
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(text),{},text)
    }
  }
})

test('FR-38：撞期條件裡的日期只修飾後一件事，月日、星期和相對日期都保留選日問句',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/29'
  for (const pause of ['','，',',']) for (const when of ['12/29','12月29日','12月29號','2026/12/29','明天','後天','下週二','下星期二']) {
    const lead='我的面試改到12/30，12/31'+pause
    for (const condition of ['跟'+when+'的考試撞期','和 '+when+' 的考試時間重疊','與我'+when+'的考試同一天',
      '跟你的 '+when+' 下午的考試有衝突','和'+when+'那天的考試排在同一時段','跟'+when+'上午考試撞到']) {
      const text=lead+'你覺得我該改到哪天才不會'+condition+'？'
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(prior,exam,text),{面試:27,考試:29},text)
      assert.deepEqual(eventCalendar('我的面試在12/30，12/31'+pause+'你覺得我該選哪天才不會'+condition+'？'),{},text)
    }
  }
  for (const other of ['你覺得哪天去考試不會和12/29的比賽撞期','你覺得哪天跟你去考試才不會和明天的比賽撞期',
    '你覺得哪天跟你去考試，12/29的比賽有撞期嗎','你自己想改到哪天才不會跟12/29的考試撞期']) {
    const text='我的面試改到12/30，12/31'+other+'？'
    assert.deepEqual(eventCalendar(prior,exam,text),{面試:30,考試:29},text)
  }
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/30，12/28和12/31這兩天你選哪天才不會跟12/29的考試撞期？'),{面試:30})
})

test('FR-38：本人問選哪天才不撞期，不必明列選項數或在條件前加逗號',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  for (const mark of ['','，',',']) for (const gap of ['','，',',',' ']) {
    for (const lead of ['我的面試在12/30，12/31','我的面試改到12/30，12/31']) {
      for (const ask of ['你覺得我該改到哪天','我該選哪天','你覺得我該選哪天','妳建議我挑哪一天','您認為我該改到幾號']) {
        for (const condition of ['才不會撞到考試','能避開考試','才不影響搬家','比較好以免撞到比賽',
          '才不會跟考試撞期','才不會和我的考試時間重疊','才不耽誤考試','才不會卡到考試',
          '才不會跟你的考試有衝突','才不會和考試排在同一天']) {
          const text=lead+mark+ask+gap+condition+'？'
          assert.deepEqual(eventCalendar(text),{},text)
          assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
          assert.deepEqual(eventCalendar(prior,exam,text),{面試:27,考試:31},text)
        }
      }
    }
  }
  for (const next of ['你覺得哪天考試比較好','你覺得我該選哪天考試','你覺得我該改到哪天去考試',
    '你覺得我該選哪天參加比賽','你自己想改到哪天才不會撞到考試','你覺得我該選哪天跟你去考試比較好',
    '你覺得哪天考試才不會撞到比賽','你覺得哪天跟你去考試，才不會撞到比賽']) {
    const text='我的面試改到12/30，12/31'+next+'？'
    assert.deepEqual(eventCalendar(prior,exam,text),{面試:30,考試:31},text)
  }
})

test('FR-38：日期清單已明示選項數，後文另一個話題不能讓第一個候選變成定案',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  for (const lead of ['我的面試在12/30，','我的面試改到12/30，']) {
    for (const other of ['你的考試三選一你會選哪個','你的考試準備好了嗎']) {
      const text=lead+'12/29和12/31這兩天你選哪天，'+other+'？'
      assert.deepEqual(eventCalendar(prior,exam,text),{面試:30,考試:31},text)
      if (lead.includes('在')) assert.deepEqual(eventCalendar(text),{面試:30},text)
    }
    for (const ask of ['12/29和12/31三選一，你覺得哪天面試不會撞到考試',
      '12/29和12/31這三天你選哪天，你建議考試通知要改到哪天寄出',
      '12/29和12/31這三天你選哪天，你的考試二選一你會選哪個',
      '12/29和12/31這三天你選哪天，考試會給兩個選項嗎',
      '12/31你覺得哪天面試不會撞到考試','12/31你選哪天，考試準備好了嗎',
      '12/29和12/31這兩天你覺得我該改到哪天才不會撞到考試',
      '12/29和12/31你覺得我面試該改到哪天才不會撞到考試',
      '12/29、12/31，三個選項你挑哪一天，明天你的考試要準備嗎',
      '12/29或12/31這三個日期你選哪天才不影響搬家',
      '12/31二選一，你覺得哪天面試不會撞到考試','12/31這兩天你選哪天，考試準備好了嗎']) {
      const text=lead+ask+'？'
      assert.deepEqual(eventCalendar(text),{},text)
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(prior,exam,text),{面試:27,考試:31},text)
      assert.deepEqual(eventCalendar(prior,text+'我的面試改到12/29。'),{面試:29},text)
    }
  }
  for (const ask of ['明天你的考試選哪天','12/29你的考試二選一，你選哪天',
    '12/31你覺得哪天考試比較好','12/31你的面試改到哪天，考試準備好了嗎',
    '12/29和12/31這兩天你選哪天，你的考試三選一你會選哪個',
    '12/29和12/31這兩天你選哪天，你的考試準備好了嗎','你的考試12/28、12/29和12/31三選一，你選哪天',
    '12/29你的考試有12/28和12/31這兩個選項，你選哪天']) {
    const text='我的面試改到12/30，'+ask+'？'
    assert.deepEqual(eventCalendar(prior,exam,text),{面試:30,考試:31},text)
  }
})

test('FR-38：按整組選項和改期意見辨識日期，不以連接詞猜選項數',()=>{
  const prior='我的面試在12/27', change='我的面試改到12/30，12/29'
  assert.deepEqual(eventCalendar(prior,change+'或12/31你覺得我們兩個人該選哪天？'),{面試:27})
  assert.deepEqual(eventCalendar(prior,change+'、12/31你覺得我應該選哪天？'),{面試:27})
  assert.deepEqual(eventCalendar(prior,change+'或12/31這兩天你改到哪天？'),{面試:30})
  assert.deepEqual(eventCalendar(prior,change+'或12/31這兩天依你的意見我該改到哪天？'),{面試:27})
  for(const join of ['、','和','與','跟','或','或是','或者','還是','，',',']) {
    const dates=change+join+'12/31'
    for(const question of ['三選一，你覺得要改到哪天？','三選一，你覺得呢？','這三個選項你選哪天？',
      '這3個日期妳挑哪一天？','你覺得要改到哪天？','，您認為我應該改到哪天？']) {
      const text=dates+question
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(prior,'我的考試在12/31',text),{面試:27,考試:31},text)
      assert.deepEqual(eventCalendar(text),{},text)
    }
    for(const question of ['這兩天你選哪天？','這兩個選項您挑哪一天？','二選一，妳選哪個？']) {
      const text=dates+question
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar(prior,'我的考試在12/31',text),{面試:30,考試:31},text)
    }
  }
})

test('FR-38：轉問對方想改哪天與詢問本人改期意見按對象區分',()=>{
  const prior='我的面試在12/27', change='我的面試改到12/30，12/29'
  for(const ask of ['你選哪天改期','妳要挑哪天改期','您打算選哪一天改期']) {
    const question='我的面試在12/30，12/31'+ask+'？'
    assert.deepEqual(eventCalendar(question),{},question)
    assert.deepEqual(eventCalendar(prior,question),{面試:27},question)
  }
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/30，明天你要改到哪天？'),{面試:30})
  for(const join of ['和','、','或','或是','還是']) for(const person of ['你','妳','您']) {
    const lead=change+join+'12/31這兩天'+person
    for(const ask of ['改到哪天','要改到哪天','想改到哪天','打算改到哪一天','準備把'+person+'的面試改到哪天',
      '要把'+person+'的面試改到哪天','選哪天改期','想選哪天改期','打算把面試改到哪天']) {
      const text=lead+ask+'？'
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar(prior,'我的考試在12/31',text),{面試:30,考試:31},text)
    }
    for(const ask of ['覺得我該改到哪天','覺得要改到哪天','要我改到哪天','要把我的面試改到哪天',
      '會建議改到哪天','建議我選哪天改期','想幫我改到哪天','選哪天讓我改期']) {
      const text=lead+ask+'？'
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(text),{},text)
    }
  }
})

test('FR-38：選日用語在改期前後都要核對整組日期，句尾二選一也算',()=>{
  const prior='我的面試在12/27'
  for(const tail of ['候選人有幾位','你選哪間公司','你要挑哪一套西裝']) {
    const text='我的面試改到12/30，明天你的面試改到哪天，'+tail+'？'
    assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
  }
  for(const ask of ['選了哪天改期','選哪個改期','想改期，選了哪天']) {
    const text='我的面試改到12/30，12/31你'+ask+'？'
    assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
  }
  for(const mark of ['，',',']) for(const q of ['？','?']) for(const person of ['你','妳','您']) {
    for(const ask of ['想選哪天改期','想改期選哪天','想改期'+mark+'這兩天選哪天','想改到哪天'+mark+'二選一',
      '要改期'+mark+'哪一天比較好'+mark+'這兩天挑一天','的面試改到哪天'+mark+'二選一']) {
      const question=person+ask+q
      for(const lead of ['我的面試改到','我的面試在']) {
        const text=lead+'12/30'+mark+'12/31'+question
        assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
        assert.deepEqual(eventCalendar(text),{},text)
      }
      const separate='我的面試改到12/30'+mark+'12/29和12/31這兩天'+question
      assert.deepEqual(eventCalendar(prior,separate),{面試:30},separate)
    }
    assert.deepEqual(eventCalendar(prior,'我的面試改到12/30'+mark+'明天'+person+'要改到哪天'+q),{面試:30})
  }
})

test('FR-38：候選人人數及等待或延後時長不算日期選項，另列候選日期仍有效',()=>{
  const prior='我的面試在12/27'
  for (const options of ['12/29或12/31，兩天','12/29或12/31 兩天','12月29日或12月31日兩天','12/29或12/31，兩者']) {
    const text='我的面試改到12/30，'+options+'你選哪天？'
    assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
  }
  for (const mark of ['，',',']) for (const person of ['你','妳','您']) {
    for (const tail of ['3個候選人都能去嗎','3位候選人都能去嗎','兩個候選人要一起去嗎','這兩天有3個候選人嗎','會延後兩天嗎',
      '會提前3天嗎','還要等三日嗎','要請兩天假嗎','兩天後有空嗎','這兩天有空嗎','兩天內會知道嗎']) {
      const ask=mark+'明天'+person+'的面試改到哪天'+mark+tail+'？'
      assert.deepEqual(eventCalendar('我的面試在12/30'+ask),{面試:30},ask)
      assert.deepEqual(eventCalendar(prior,'我的面試改到12/30'+ask),{面試:30},ask)
    }
    const lead='我的面試改到12/30'+mark+'12/29或12/31'
    assert.deepEqual(eventCalendar(prior,lead+'這兩個候選日期'+person+'挑哪天？'),{面試:30})
    assert.deepEqual(eventCalendar(prior,lead+'這三個候選日期'+person+'挑哪天？'),{面試:27})
    assert.deepEqual(eventCalendar(prior,'我的面試改到12/30'+mark+'12/31'+person+'想改到哪天'+mark+'二選一？'),{面試:27})
  }
})

test('FR-38：擇一與日期清單的合計天數能分辨選項，不把人數或等待天數列入',()=>{
  const prior='我的面試在12/27'
  const choose='我的面試改到12/30，12/31你想改到哪天，這兩天'
  for(const suffix of ['請擇一回覆','你挑一個方便的','你選一個比較好']) {
    assert.deepEqual(eventCalendar(prior,choose+suffix+'？'),{面試:27},suffix)
  }
  for(const suffix of ['選一個人','選一個候選人','選一位候選人']) {
    assert.deepEqual(eventCalendar(prior,choose+suffix+'？'),{面試:30},suffix)
  }
  for(const mark of ['，',',']) for(const q of ['？','?']) for(const person of ['你','妳','您']) {
    const lead='我的面試改到12/30'+mark
    const ask='12/31'+person+'想改到哪天'+mark
    for(const choice of ['這兩天擇一','兩者擇一','這兩天選一','這兩天挑一','共兩天，請選一']) {
      const text=lead+ask+choice+q
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
      assert.deepEqual(eventCalendar(text),{},text)
      assert.deepEqual(eventCalendar('我的面試在12/30'+mark+ask+choice+q),{},text)
    }
    for(const total of ['共','一共','共有','總共','合計','總計']) {
      const question=mark+person+'選哪天'+q
      const three=lead+'12/29和12/31'+mark+total+'三天'+question
      const two=lead+'12/29或12/31'+mark+total+'兩天'+question
      assert.deepEqual(eventCalendar(prior,three),{面試:27},three)
      assert.deepEqual(eventCalendar(prior,two),{面試:30},two)
    }
    for(const tail of ['共等兩天嗎','共三個候選人嗎','共兩天的假嗎','這兩天要選一位候選人嗎']) {
      const text=lead+'明天'+person+'的面試改到哪天'+mark+tail+q
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
    }
  }
})

test('FR-38：合計限所屬日期清單，擇一要分清從人選中挑人或由候選人選日',()=>{
  const prior='我的面試在12/27'
  const askPeople='我的面試改到12/30，12/31你的面試改到哪天，這兩天'
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/30，12/29或12/31你想延後，這兩天選哪天？'),{面試:30})
  assert.deepEqual(eventCalendar(prior,'我的面試改到12/30，12/29和12/31你選哪天，等待時間預計共三天嗎？'),{面試:30})
  assert.deepEqual(eventCalendar(prior,askPeople+'要從兩位候選人中二選一？'),{面試:30})
  assert.deepEqual(eventCalendar(prior,askPeople+'讓兩位候選人中午前擇一？'),{面試:27})
  assert.deepEqual(eventCalendar(prior,askPeople+'請候選人從這兩天擇一？'),{面試:27})
  for(const mark of ['，',',']) for(const q of ['？','?']) for(const person of ['你','妳','您']) {
    const lead='我的面試改到12/30'+mark
    const pick='12/29和12/31'+person+'選哪天'+mark
    for(const wait of ['等待時間共三天嗎','等候時間一共3天嗎','排隊時間總共三日嗎','等待時長合計三天嗎','等待時間，共三天嗎']) {
      const text=lead+pick+wait+q
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar(prior,'我的考試在12/31',text),{面試:30,考試:31},text)
    }
    const ask='12/31'+person+'的面試改到哪天'+mark+'這兩天'
    for(const people of ['要從兩位候選人中擇一','在三名候選人中選一','要從兩個人選裡挑一個','從兩位候選人當中選一個']) {
      const text=lead+ask+people+q
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar('我的面試在12/30'+mark+ask+people+q),{面試:30},text)
    }
    for (const days of ['擇一','請兩位候選人擇一','要從兩個日期中擇一','讓候選人挑一天']) {
      const text=lead+ask+days+q
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
    }
    assert.deepEqual(eventCalendar(prior,lead+'12/29和12/31，共三天，你選哪天？'),{面試:27})
    assert.deepEqual(eventCalendar(prior,lead+'12/29或12/31，共兩天，你選哪天？'),{面試:30})
  }
})

test('FR-38：徵詢寄送日期的建議保留新日期，詢問本人行程不受後面的寄送字眼影響',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  const dates='我的面試改到12/30，12/29和12/31'
  const pick=dates+'這兩天你選哪天，'
  for (const send of ['你建議郵件要延後幾天寄出','你建議通知要改到哪天寄出','你推薦郵件改到哪天發送',
    '你建議通知延後幾天再寄送','你建議我回覆的時間要推到哪天','你建議郵件要改到哪天寄出面試通知',
    '我該把郵件延後到哪一天發出','我該把通知推遲多久才送達','你建議面試通知要延後到哪天寄出',
    '你建議郵件要延後兩個星期再寄出','你建議通知延後多長時間才發送','你建議通知要改到哪天下午寄出']) {
    assert.deepEqual(eventCalendar(prior,pick+send+'？'),{面試:30},send)
    assert.deepEqual(eventCalendar(prior,exam,pick+send+'？'),{面試:30,考試:31},send)
    assert.deepEqual(eventCalendar(prior,dates+'這三天你選哪天，'+send+'？'),{面試:27},send)
    assert.deepEqual(eventCalendar(prior,pick+send+'，我該改到哪天？'),{面試:27},send)
  }
  for (const advice of ['你建議我回覆改到哪天面試再寄出資料','我該寄信延後面試再寄出附件嗎',
    '你建議我回覆改到哪天再去面試才寄送資料','你建議通知要改到哪天寄出才知道我該延後幾天',
    '你建議我回覆改到哪天比較好再把資料寄出','我該回覆延期多久比較好再寄出文件']) {
    assert.deepEqual(eventCalendar(prior,pick+advice+'？'),{面試:27},advice)
  }
})

test('FR-38：本人詢問怎麼回覆改期時，回覆是動作，不能略過本人的意見問題',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  const dates='我的面試改到12/30，12/29和12/31'
  for (const wait of ['我回覆的時間會延後多久','我寄信時間會延後多少天','你寄給我通知的時間會延後多久',
    '寄信時間要改到哪一天','寄信的日期會推到哪天','通知要改到哪天寄出']) {
    assert.deepEqual(eventCalendar(prior,dates+'這兩天你選哪天，'+wait+'？'),{面試:30},wait)
  }
  for (const advice of ['我應該要回覆延期多久','我該發訊息延期多久才好','你覺得我該用郵件延後幾天面試']) {
    assert.deepEqual(eventCalendar(prior,dates+'這兩天你選哪天，'+advice+'？'),{面試:27},advice)
  }
  for (const how of ['回覆','寄信','回信','發信','通知']) {
    const pick=dates+'這兩天你選哪天，'
    for (const decision of ['改到哪天面試比較好','推到哪一天','改期嗎','延後到哪天比較好',
      '延期多久比較好','推遲幾天','延後兩天嗎','延後面試嗎']) {
      const advice='你覺得我該'+how+decision+'？'
      assert.deepEqual(eventCalendar(prior,pick+advice),{面試:27},advice)
      assert.deepEqual(eventCalendar(prior,exam,pick+'通知會延後多久，'+advice),{面試:27,考試:31},advice)
      assert.deepEqual(eventCalendar(pick+advice),{},advice)
    }
    for (const wait of ['會延後多久','是否延期','要推遲幾天','時間會延後兩天嗎']) {
      const question='你覺得'+how+wait+'？'
      assert.deepEqual(eventCalendar(prior,pick+question),{面試:30},question)
      assert.deepEqual(eventCalendar(prior,dates+'這三天你選哪天，'+question),{面試:27},question)
    }
  }
})

test('FR-38：選日後按延後的主體判斷，問通知多久或是否延期都不要求有數字',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  const dates='我的面試改到12/30，12/29和12/31'
  const pick=dates+'這兩天你選哪天，'
  for (const follow of ['通知會延後多久','通知會延後多少天','寄信要推遲多長時間','結果通知是否延期',
    '通知大概會延後到什麼時候','收到面試通知的時間還會再延後嗎','寄信時間預計要延後多久',
    '公告會延後多久，通知會推遲幾天','通知會延後多久才寄出','郵件要延後半小時嗎',
    '通知會延後多久才能知道我的面試時間','通知會延後兩天才收到面試結果嗎','通知延後我收得到嗎',
    '通知是否也會因此延後','寄信會往後推遲多久','通知信有可能延後嗎','通知書是不是會延後']) {
    assert.deepEqual(eventCalendar(prior,pick+follow+'？'),{面試:30},follow)
    assert.deepEqual(eventCalendar(prior,exam,pick+follow+'？'),{面試:30,考試:31},follow)
    assert.deepEqual(eventCalendar(prior,dates+'這三天你選哪天，'+follow+'？'),{面試:27})
    assert.deepEqual(eventCalendar(prior,dates+'這兩天你覺得我該改到哪天，'+follow+'？'),{面試:27})
    assert.deepEqual(eventCalendar(prior,pick+follow+'，我該延後多久？'),{面試:27})
  }
  assert.deepEqual(eventCalendar(prior,dates+'二選一，你選哪個，通知會延後多久？'),{面試:30})
  for (const advice of ['我該延後多久','通知我面試要延後多久','通知我該延後多少天','面試會延後多長時間','要通知延後面試嗎',
    '你覺得我應該改到哪天才不會讓通知延後','通知會延後多久才知道我該改到哪天','要通知延後我的面試嗎']) {
    assert.deepEqual(eventCalendar(prior,pick+advice+'？'),{面試:27},advice)
  }
})

test('FR-38：問完選日再問通知延後多久，不把時長當作本人改期意見',()=>{
  const prior='我的面試在12/27', exam='我的考試在12/31'
  const chosen='我的面試改到12/30，12/29和12/31這兩天你選哪天，'
  for (const follow of ['還是延後兩天比較好','要不要延後兩天','能不能延後兩天','要通知我該延後兩天嗎']) {
    assert.deepEqual(eventCalendar(prior,chosen+follow+'？'),{面試:27},follow)
  }
  assert.deepEqual(eventCalendar(prior,chosen+'通知延後兩天我收得到嗎？'),{面試:30})
  assert.deepEqual(eventCalendar(prior,chosen+'面試通知會延後兩天嗎？'),{面試:30})
  for(const mark of ['，',',']) for(const q of ['？','?']) for(const person of ['你','妳','您']) {
    const lead='我的面試改到12/30'+mark
    const pair=lead+'12/29和12/31這兩天'+person+'選哪天'+mark
    for(const follow of ['通知會延後兩天嗎','通知要推遲3天嗎','結果通知會延期一週嗎','收到通知的時間會延後幾天',
      '寄信要延後兩小時嗎','通知會延後兩天才收到嗎']) {
      const text=pair+follow+q
      assert.deepEqual(eventCalendar(prior,text),{面試:30},text)
      assert.deepEqual(eventCalendar(prior,exam,text),{面試:30,考試:31},text)
      assert.deepEqual(eventCalendar(prior,lead+'12/29和12/31這三天'+person+'選哪天'+mark+follow+q),{面試:27})
      assert.deepEqual(eventCalendar(prior,lead+'12/29或12/31這兩天'+person+'覺得我該改到哪天'+mark+follow+q),{面試:27})
    }
    for (const advice of ['我該改到哪天','你覺得我該延後兩天嗎','我的面試該推遲兩天嗎','通知會延後兩天'+mark+'我應該改到哪天']) {
      const text=pair+advice+q
      assert.deepEqual(eventCalendar(prior,text),{面試:27},text)
    }
  }
})

test('FR-38：被否定的改期目標不作新日期，另行確認的新日期仍生效',()=>{
  const now=+new Date(2026,11,27,19)
  const prior={at:start,heard:'我的面試在12/27'}
  for(const word of ['不改到12/30','不再延後到 12 / 30','別再推到12月30日','不會延期至2026/12/30',
    '沒有要改到明天','不要延後到下週五','不改到12/30或12/31','不改到 12 / 30 或是 12 / 31','不改到12/30 或 12/31']) {
    const next=heard=>({at:start+day,heard})
    for(const text of ['我的面試'+word,'我的面試維持12/27，'+word,'我的面試'+word+'，維持12/27']) {
      const state=consolidate([prior,next(text)],now)
      assert.deepEqual(state.open,[{topic:'面試',at:start,due:now}],text)
      assert.equal(rankEpisode(state,text,now)?.topic,'面試',text)
    }
    assert.deepEqual(consolidate([next('我的面試'+word)],now).open,[],word)
    assert.equal(consolidate([prior,next('我的面試'+word+'，後來改到12/29')],now).open[0]?.due,+new Date(2026,11,29,19),word)
    assert.deepEqual(consolidate([prior,next('我的面試'+word+'，日期未定')],now).open,[],word)
  }
})

test('FR-38：否定改期不重設事件或冷卻，肯定改期、結案、拒絕及未定照常處理',()=>{
  const now=+new Date(2026,11,27,19)
  const original={at:start,heard:'我的面試在12/27'}
  const update=heard=>consolidate([original,{at:start+day,heard}],now)
  for(const word of ['不改期了','不要再延後','不再改期','不會延期','別再推遲','沒有要改期','不用再延後','不取消了']) {
    for(const text of ['我的面試維持12/27，'+word,'我的面試'+word+'，維持12 / 27',
      word+'，我的面試維持12/27','我的面試'+word]) {
      const kept=update(text)
      assert.deepEqual(kept.open,[{topic:'面試',at:start,due:now}],text)
      assert.equal(rankEpisode(kept,'我改了履歷',now,'',(topic,at)=>at===start),undefined,text)
    }
    const line='我的面試維持12/27，'+word
    for(const suffix of ['但我的面試取消了','我不想再提面試了','我的面試日期未定','日期未定','改期了','改到12/30或12/31']) {
      assert.deepEqual(update(line+'，'+suffix).open,[],word+suffix)
    }
    for(const text of [line+'，後來改到12/30','我的面試改到12/30，'+word]) {
      assert.deepEqual(update(text).open,[{topic:'面試',at:start+day,due:+new Date(2026,11,30,19)}],text)
    }
  }
  assert.equal(update('我的面試不得不改期，改到12/30').open[0]?.due,+new Date(2026,11,30,19))
  assert.deepEqual(update('我的面試不得不改期了').open,[])
})

test('FR-38：維持同一日看本機日曆，晚間字樣增減不改動原事件，真正改期及結案另計',()=>{
  const at=start+day, now=+new Date(2026,11,28,7)
  for (const [old,newTime,hour] of [['晚上','',23],['','晚上',19]]) {
    const prior={at:start,heard:'我的面試在12/27'+old}
    const update=heard=>consolidate([prior,{at,heard}],now).open
    const text='我的面試維持12/27'+newTime+'，不改期了'
    assert.deepEqual(update(text),[{topic:'面試',at:start,due:+new Date(2026,11,27,hour)}])
    for(const change of ['取消了','不要再問了','日期未定']) assert.deepEqual(update(text+'，'+change),[])
    assert.deepEqual(update(text+'，後來改到12/30晚上'),[{topic:'面試',at,due:+new Date(2026,11,30,23)}])
    assert.deepEqual(update('我的面試改到12/27'+newTime),[{topic:'面試',at,due:+new Date(2026,11,27,hour===19?23:19)}])
  }
})

test('FR-38：明確維持同一日期沿用原事件和冷卻，改到新日期仍更新',()=>{
  const prior={at:start,heard:'我的面試在12/27'}
  const now=+new Date(2026,11,27,19)
  const kept=consolidate([prior,{at:now-minute,heard:'我的面試時間不要再提前了，維持12 / 27'}],now)
  assert.deepEqual(kept.open,[{topic:'面試',at:start,due:now}])
  assert.equal(rankEpisode(kept,'最近整理了履歷',now,'',(topic,at)=>at===start),undefined)
  const changed=consolidate([prior,{at:now-minute,heard:'我的面試改到12/30'}],now)
  assert.deepEqual(changed.open,[{topic:'面試',at:now-minute,due:+new Date(2026,11,30,19)}])
  assert.equal(rankEpisode(changed,'最近整理了履歷',now),undefined)
})

test('FR-38：婉拒追問同時擋住當輪與後續聯想，普通動詞不會撤下行程',async()=>{
  const {twReady}=await import('../dsh-bridge/lib/tw.js')
  await twReady
  const now=start+8*day, prior={at:start,heard:'我的面試在12/27',reply:true}
  const state=consolidate([prior],now)
  for(const [refused,words] of [
    [true,['不用再問了','不必問我','不需要再提了','無需再提起','不用再追問這件事','不需要再過問了',
      '不用再提醒我了','別再追問','不用再问了','不用再問面試了','不用再提起這件事了']],
    [false,['不用再提前','不用再提早','不用再提交履歷','不用再提供文件','不用問路','不用問也知道','不用再請假','不用再問老師','我說的是普通的問題']]]) {
    for(const word of words) {
      const heard='我的面試'+word
      const after=consolidate([prior,{heard,at:start+minute,reply:true}],now)
      assert.equal(rankEpisode(state,heard,now)?.topic,refused?undefined:'面試',heard)
      assert.equal(after.open.length,refused?0:1,heard)
      assert.equal(rankEpisode(after,'我在整理履歷',now)?.topic,refused?undefined:'面試',heard)
    }
  }
})

for (const room of ['qq:dm','dc:dm','qq:71','dc:71','qqbot:GROUP0001']) {
  
  function interviewHint(t,second,said='我改了履歷') {
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
    const history=['我的面試在12/27',second].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
      ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
    c.t=+new Date(2026,11,27,19)
    const line={...who,room,uid,no:5,text:said,at:iso(c.t-100),eventKey:key(5)}
    return a.remember(direct?{dm:history,said,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
  }

  
  function sameDateHint(t,first) {
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const c=setup(t)
    return (at,second,when)=>{
      const history=[first,second].filter(Boolean).map((me,i)=>({at:iso(i?when:start),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      const a=createAcquaintances({dir:c.dir,now:()=>at,requireKey:true})
      const line={...who,room,uid,no:at,text:'我改了履歷',at:iso(at-100),eventKey:key(at)}
      return a.remember(direct?{dm:history,said:line.text,eventKey:key(at)}:{room,rows:[...history,line],lines:[line]})
    }
  }

  test('FR-38：'+room+' 維持同一日省略晚上，不提前到十九點',t=>{
    const hint=sameDateHint(t,'我的面試在12/27晚上')
    const text='我的面試維持12/27，不改期了'
    assert.equal(hint(+new Date(2026,11,27,19),text,start+day),'')
    assert.match(hint(+new Date(2026,11,27,23),text,start+day),/面試/)
  })

  test('FR-38：'+room+' 維持同一日補上晚上，隔日不會再提示',t=>{
    const hint=sameDateHint(t,'我的面試在12/27')
    const first=+new Date(2026,11,27,19)
    assert.match(hint(first),/面試/)
    assert.equal(hint(+new Date(2026,11,28,7),'我的面試維持12/27晚上，不改期了',first+20*minute),'')
  })

  test('FR-38：'+room+' 維持原日並否定改期，前後分句、當輪及歷史都保留原安排',t=>{
    for (const word of ['不改期了','不再改期','不要再延後','不會延期','別再推遲','沒有要改期']) {
      for (const text of ['我的面試維持12/27，'+word,'我的面試'+word+'，維持12/27',
        word+'。我的面試維持12 / 27','我的面試維持12月27日'+word]) {
        assert.match(interviewHint(t,text),/面試/,text)
        assert.match(interviewHint(t,'我在準備履歷',text),/面試/,text)
      }
      for(const tail of ['後來改到12/30','我的面試取消了','不要再問了','日期未定']) {
        const text='我的面試維持12/27，'+word+'，'+tail
        assert.equal(interviewHint(t,text),'',text)
      }
    }
  })

  test('FR-28、FR-38：'+room+' 數字路徑內的標點檔名不撤銷行程，檔名後的正文仍有效',t=>{
    for(const date of ['12/ 27','12 / 27','12 /27','2026/ 12/27','2026/12/ 27','12/　27']) {
      for(const name of ['面試(取消了).txt','面試（別再問）.pdf','草稿，取消了，第一版.md','履歷,別再問,第二版.csv',
        '面試！取消了？確認.txt','面試（取消了）/資料']) {
        const line='我整理了 D:/tmp/'+date+name+'，照原安排'
        assert.match(interviewHint(t,line),/面試/,line)
      }
      const file='我整理了 D:/tmp/'+date+'面試(取消了).txt'
      assert.equal(interviewHint(t,file+'，別再問了'),'',file)
      assert.equal(interviewHint(t,file+'，我的面試取消了'),'',file)
    }
  })

  test('FR-38：'+room+' 不要再提前或提交仍保留行程，要求別再提則不提示',t=>{
    for(const lead of ['不要再','別再','不想再','不用再']) {
      for(const word of ['提前','提早','提交','提供']) {
        const text='我的面試時間'+lead+word+'了，維持12/27'
        assert.match(interviewHint(t,text),/面試/,text)
        assert.match(interviewHint(t,'我在準備履歷',text),/面試/,text)
      }
      for(const word of ['提','提起','提我的面試']) {
        const text=lead+word+'了'
        assert.equal(interviewHint(t,text),'',text)
        assert.equal(interviewHint(t,'我在準備履歷',text),'',text)
      }
    }
  })

  test('FR-28、FR-38：'+room+' 數字目錄與下一段日期分開，保留本人拒絕、取消和改期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [dir,gap,when] of [
      ['D:/docs/v2/',' ','12/27'],['/tmp/2/','　','12 / 27'],['D:/docs/2026/','\t','12/ 27'],
      ['D:/v2/','\u2028','12/27'],['/tmp/2/','\u2029','12/27'],['/tmp/v2/','\n','12/27'],
      ['D:/docs/2/',' ','12月27日'],['D:/docs/v2/',' ','2026 / 12 / 27'],
      ['D:/docs/2/',' ','12月27號'],['/tmp/v2/',' ','12月27日']]) {
      for(const [words,expected] of [['不要再問我面試了',0],['我的面試取消了',0],['我的面試改到12 / 30',30],
        ['我的面試改到12/30',30],['我整理了履歷',27]]) {
        const second='我把履歷放在 '+dir+gap+when+words+' D:/backup/'
        const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
        const history=['我的面試在12/27',second].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
          ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
        for (const date of [27,30]) {
          c.t=+new Date(2026,11,date,19)
          const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
          const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
          assert.equal(hint.includes('面試'),date===expected,second+' '+date)
        }
      }
    }
  })

  test('FR-38：'+room+' 本人婉拒後不再提示，檔名裡的拒絕不算',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [second,said,expected] of [
      ['我的面試不用再問了','我改了履歷',false],['我改了履歷','我的面試不用再問了',false],
      ['我的面試不用再提前','我改了履歷',true],['我存了 D:/tmp/不用再問了.txt','我改了履歷',true]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',second].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      c.t=start+8*day
      const line={...who,room,uid,no:5,text:said,at:iso(c.t-100),eventKey:key(5)}
      const hint=a.remember(direct?{dm:history,said,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
      assert.equal(hint.includes('面試'),expected,second+' / '+said)
    }
  })

  test('FR-38：'+room+' 斜線兩側或單側留空的日期經過路徑過濾後仍可辨認',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', lead='我的面試改到12/30，12/31'
    for(const when of ['12 / 29','12/ 29','12 /29','2026 / 12 / 29','2026/12 /29','12　/　29']) {
      const ask='你覺得我該改到哪天才不會跟 '+when+' 的考試撞期？'
      for(const [texts,expected] of [
        [[prior,lead+ask],27],[[prior,lead+'，'+ask],27],
        [['我的面試在12/30，12/31你覺得我該選哪天才不會跟 '+when+' 的考試撞期？'],0],
        [[prior,lead+'你覺得哪天去考試才不會和 '+when+' 的比賽撞期？'],30],
        [['我的面試在'+when],29],[[prior,'我的面試改到'+when],29],
        [[prior,'我的面試改到'+when+'，別再問'],0],[[prior,'我的面試改到'+when+'，後來取消了'],0],
        [[prior,'我整理了 D:/tmp/'+when+'取消了.txt'],27]]) {
        const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
        const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
          ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
        for(const date of [27,29,30,31]) {
          c.t=+new Date(2026,11,date,19)
          const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
          const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
          assert.equal(hint.includes('面試'),date===expected,texts.join(' / ')+' '+date)
        }
      }
    }
  })

  test('FR-38：'+room+' 撞期條件中有日期，不提前登記、不改動或移除原面試',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', lead='我的面試改到12/30，12/31'
    for(const [texts,expected] of [
      [[prior,lead+'你覺得我該改到哪天才不會跟12/29的考試撞期？'],27],
      [[prior,lead+'，你覺得我該改到哪天才不會跟12/29的考試撞期？'],27],
      [[prior,lead+'你覺得我該改到哪天才不會跟明天的考試撞期？'],27],
      [[prior,lead+'你覺得我該改到哪天才不會和12月29日的考試時間重疊？'],27],
      [['我的面試在12/30，12/31你覺得我該選哪天才不會跟12/29的考試撞期？'],0],
      [[prior,lead+'你覺得哪天去考試才不會和12/29的比賽撞期？'],30]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join(' / ')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 本人問改到哪天才不撞期，前後逗號不改變原安排',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', lead='我的面試改到12/30，12/31'
    for(const [texts,expected] of [
      [[prior,lead+'你覺得我該改到哪天才不會撞到考試？'],27],
      [[prior,lead+'，你覺得我該改到哪天才不會撞到考試？'],27],
      [[prior,lead+'你覺得我該改到哪天，才不會撞到考試？'],27],
      [['我的面試在12/30，12/31你覺得我該選哪天才不會撞到考試？'],0],
      [[prior,lead+'你覺得哪天考試比較好？'],30],[[prior,lead+'你覺得我該選哪天去考試？'],30]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join(' / ')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 三選一後提到考試，首次登記和改期都不採用第一個面試日',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const first of [true,false]) for(const [ask,choice] of [
      ['12/29和12/31三選一，你覺得哪天面試不會撞到考試？',true],
      ['12/29和12/31這三天你選哪天，你建議考試通知要改到哪天寄出？',true],
      ['12/31這兩天你選哪天，考試準備好了嗎？',true],
      ['12/29你的考試二選一，你選哪天？',false]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const texts=first?['我的面試在12/30，'+ask]:['我的面試在12/27','我的面試改到12/30，'+ask]
      const expected=choice?(first?0:27):30
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join(' / ')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 建議何時寄出通知不會提前提示面試',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const pick='我的面試改到12/30，12/29和12/31這兩天你選哪天，'
    for(const [ask,expected] of [['你建議郵件要延後幾天寄出？',30],['你建議通知要改到哪天寄出？',30],
      ['你建議面試通知要延後到哪天寄出？',30],['你建議我回覆改到哪天面試再寄出資料？',27],
      ['你建議郵件要延後幾天寄出，我該改到哪天？',27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',pick+ask].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 如何回覆改期和詢問寄信延遲按不同日期聯想',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const pick='我的面試改到12/30，12/29和12/31這兩天你選哪天，'
    for(const how of ['回覆','寄信']) for(const [ask,expected] of [
      ['你覺得我該'+how+'改到哪天面試比較好？',27],['我該'+how+'延期多久比較好？',27],
      ['你覺得'+how+'會延後多久？',30],[how+'時間要推遲幾天？',30]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',pick+ask].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 通知延後多久不應提前提示面試，並保留本人改期意見',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const lead='我的面試改到12/30，12/29和12/31', pick='這兩天你選哪天，'
    for(const [ask,expected] of [[pick+'通知會延後多久？',30],[pick+'寄信會延後多少天？',30],
      [pick+'通知會推遲多長時間？',30],['這三天你選哪天，通知會延後多久？',27],
      [pick+'通知會延後多久，我應該改到哪天？',27],[pick+'通知我該延後多久？',27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',lead+ask].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 通知延後的追問不改選日，三選一與本人改期意見仍保留舊日',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const lead='我的面試改到12/30，12/29和12/31', wait='，通知會延後兩天嗎？'
    for(const [ask,expected] of [['這兩天你選哪天'+wait,30],['這兩天你選哪天，通知要推遲3天嗎？',30],
      ['這三天你選哪天'+wait,27],['這兩天你覺得我該改到哪天'+wait,27],['這兩天你選哪天，通知會延後兩天，我應該改到哪天？',27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const texts=['我的面試在12/27',lead+ask]
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 選日後問等待時間與從候選人中擇一不動本人改期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', lead='我的面試改到12/30，'
    const wait='12/29和12/31你選哪天，等待時間共三天嗎？'
    const people='12/31你的面試改到哪天，這兩天要從兩位候選人中擇一？'
    for(const [texts,expected] of [[[prior,lead+wait],30],[[prior,lead+people],30],[['我的面試在12/30，'+people],30],
      [[prior,lead+'12/29和12/31，共三天，你選哪天？'],27],[[prior,lead+'12/31你的面試改到哪天，這兩天擇一？'],27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 兩者擇一和合計選項維持正確聯想日期，等待天數不改行程',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', lead='我的面試改到12/30，', ask='12/31你想改到哪天，'
    for(const [texts,expected] of [
      [[prior,lead+ask+'這兩天擇一？'],27],[[prior,lead+ask+'兩者擇一？'],27],[[prior,lead+ask+'這兩天選一？'],27],
      [['我的面試在12/30，'+ask+'這兩天擇一？'],0],[[prior,lead+'12/29和12/31，共三天，你選哪天？'],27],
      [[prior,lead+'12/29或12/31，共兩天，你選哪天？'],30],[[prior,lead+'明天你的面試改到哪天，共等兩天嗎？'],30],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 轉問候選人與延後時長不吞掉初次登記或改期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const tail of ['3個候選人都能去嗎','3位候選人都能去嗎','會延後兩天嗎','兩天後有空嗎']) for(const first of [true,false]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const ask='12/30，明天你的面試改到哪天，'+tail+'？'
      const texts=first?['我的面試在'+ask]:['我的面試在12/27','我的面試改到'+ask]
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===30,texts.join('／')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 句尾選日不會提前確認首日，另列兩日與獨立轉問仍保留本人改期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', change='我的面試改到12/30，'
    const first=change+'12/31你想改期，這兩天選哪天？', second=change+'12/31你想改到哪天，二選一？'
    for(const [texts,expected] of [[[prior,first],27],[[prior,second],27],[[first],0],[[second],0],
      [[prior,change+'12/31你想選哪天改期？'],27],[[prior,change+'12/29和12/31這兩天你想改期選哪天？'],30],
      [[prior,change+'明天你想改到哪天？'],30]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／')+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 對方要改期時保留本人的新日期，徵詢本人改期意見仍用原日期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [ask,expected] of [['你改到哪天？',30],['你要改到哪天？',30],['你要把你的面試改到哪天？',30],
      ['你選哪天改期？',30],['你覺得我該改到哪天？',27],['你要把我的面試改到哪天？',27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const texts=['我的面試在12/27','我的面試改到12/30，12/29和12/31這兩天'+ask]
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 三選一與改期意見維持原日期，明示另兩天保留已確認改期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [ask,expected] of [['、12/31三選一，你覺得要改到哪天？',27],['、12/31這三個選項你選哪天？',27],
      ['、12/31你覺得要改到哪天？',27],['或12/31這兩天你選哪天？',30],['或是12/31這兩天你選哪天？',30],
      ['還是12/31這兩天你選哪天？',30],['和12/31這兩天你選哪天？',30]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const texts=['我的面試在12/27','我的面試改到12/30，12/29'+ask]
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 改期後另問同類行程或另外兩日，聯想在新日期出現',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [ask,expected] of [['明天你的面試改到哪天？',30],['12/29、12/31這兩天你選哪天？',30],
      ['明天你的考試改到哪天？',30],['12/31這兩天你選哪天？',27],['12/29、12/31這三天你選哪天？',27]]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const texts=['我的面試在12/27','我的面試改到12/30，'+ask]
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,29,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,ask+' '+date)
      }
    }
  })

  test('FR-38：'+room+' 他人行程、更正問句及日期選擇不影響本人的聯想提示',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', choice='我的面試在12/30，12/31這兩天你選哪天？'
    for (const [texts,expected] of [
      [[prior,'明天 你的面試取消了。'],27],[[prior,'下週五 你的面試改到12/31。'],27],
      [[prior,'你記錯了嗎，為什麼還問？'],27],[[prior,'你是不是記錯了，怎麼會是12/27？'],27],
      [[prior,'你有沒有說錯，為什麼還問？'],27],[[prior,choice],27],[[choice],0],
      [[prior,'我的面試改到12/31，12/30 你有空嗎？'],31],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／'))
      }
    }
  })

  test('FR-38：'+room+' 原訂話題保留與轉問前獨立陳述經過實際聯想入口',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', exam='我的考試在12/31'
    for (const [texts,expected] of [
      [[prior,exam,'我的面試原訂12/27，日期還沒確定。'],0],
      [[prior,'我的考試原訂12/31，日期還沒確定。'],27],
      [[prior,'我的面試取消了，明天你有空嗎？'],0],
      [[prior,'我的面試改到12/31，明天你有空嗎？'],31],
      [[prior,'你記錯了，怎麼會是12/27？'],0],
      [[prior,'你記錯了嗎？'],27],
      [[prior,'我的面試在12/30，還是12/31？'],27],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／'))
      }
    }
  })

  test('FR-38：'+room+' 候選問句不建事件，逗號問句不切換對象，另則原訂日期不重建',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior='我的面試在12/27', move='我的面試改到12/30', old='我的面試原訂12/27。'
    for (const [texts,expected] of [
      [['我的面試在12/30，還是12/31？'],0],
      [[prior,move,'你的考試，準備好了嗎？面試取消了。'],0],
      [[prior,move,'你的考試，準備好了嗎？面試改到12/31。'],31],
      [[prior,'我的面試改期了',old],0],[[old],0],[[prior,move,old],30],
      [[prior,'我的面試改到12/30，妳的考試，準備好了嗎？'],30],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／'))
      }
    }
  })

  test('FR-38：'+room+' 混合問句、他人日期和重提主題的候選按本人陳述辨認',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const prior=['我的面試在12/27','我的面試改到12/30']
    for (const [texts,expected] of [
      [[...prior,'我的面試日期還沒確定。你考試了嗎？'],0],
      [[...prior,'我的面試日期還沒確定。我朋友明天考試。'],0],
      [[...prior,'我的面試日期還沒確定。如果明天考試，我會早起。'],0],
      [[...prior,'他的面試，日期還沒確定。'],30],
      [[...prior,'她的面試。日期還沒確定。'],30],
      [['我的面試在12/30，或是12/31面試也可以。'],0],
      [['我的面試在12/30，但面試日期還沒確定。'],0],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／'))
      }
    }
  })

  test('FR-38：'+room+' 初次候選與後續未定都不提示，另行確定新日期才恢復',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const original='我的面試在12/27', move='我的面試改到12/30', pending='我的面試日期還沒確定'
    for (const [texts,expected] of [
      [['我的面試可能是12/30或12/31'],0],[[original,move,pending],0],[[original,pending],0],
      [[original,move,'日期未定'],0],[[original,move,pending,'我的面試確定在12/31'],31],
      [[original,move,'我朋友的面試日期還沒確定'],30],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=texts.map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:5,text:'我改了履歷',at:iso(c.t-100),eventKey:key(5)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(5)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,texts.join('／'))
      }
    }
  })

  test('FR-38：'+room+' 改期後補述日期未定或另有選擇，逗號及句號後都撤下提示',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const mark of ['，','。']) for(const tail of ['還沒確定日期','或是12/31都可以','不確定是12/30還是12/31']) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const text='我的面試改到12/30'+mark+tail+'。'
      const history=['我的面試在12/27',text].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:3,text:'我改了履歷',at:iso(c.t-100),eventKey:key(3)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(3)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint,'',text)
      }
    }
  })

  test('FR-38：'+room+' 改期後舊日期和候選日不啟用，無關可能性不改動已確認的日期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for(const [text,expected] of [
      ['我的面試改期了。面試原訂日期是12/27。',0],
      ['我的面試改到12/30。面試日期未定，可能改到12/31。',0],
      ['我的面試改到12/30。可能要去騎車。',30],
      ['我的面試改期了。面試原訂日期是12/27。面試新日期是12/30。',30],
      ['我的面試改到12/30。後來面試又改到12/31。',31],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',text].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for(const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:3,text:'我改了履歷',at:iso(c.t-100),eventKey:key(3)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(3)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,text)
      }
    }
  })

  test('FR-38：'+room+' 同一事件重述主題後才補日期、未定或備選，按整則訊息決定是否到期',t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    for (const [text,expected] of [
      ['我的面試改期了。面試日期是12/30。',30],
      ['我的面試改到12/30。面試日期還沒定。',0],
      ['我的面試改到12/30。面試也可能是12/31。',0],
      ['我的面試改到12/30。考試日期還沒定。',30],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,requireKey:true})
      const history=['我的面試在12/27',text].map((me,i)=>({at:iso(start+i*minute),eventKey:key(i+1),
        ...(direct?{kind:'say',plain:true,me,her:['收到']}:{...who,room,uid,no:i+1,text:me,authored:[[0,me.length]]})}))
      for (const date of [27,30,31]) {
        c.t=+new Date(2026,11,date,19)
        const line={...who,room,uid,no:3,text:'我改了履歷',at:iso(c.t-100),eventKey:key(3)}
        const hint=a.remember(direct?{dm:history,said:line.text,eventKey:key(3)}:{room,rows:[...history,line],lines:[line]})
        assert.equal(hint.includes('面試'),date===expected,text)
      }
    }
  })

  test('FR-38：'+room+' 長話的無關假設或朋友近況不干擾本人取消和改期',async t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const original=+new Date(2026,11,27,19), moved=+new Date(2026,11,30,19)
    for (const tail of ['如果下雨，我就帶傘。','我朋友很喜歡騎車。']) for(const update of ['我的面試取消了。','我的面試改到12/30。']) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,now:()=>c.t,paced:true,requireKey:true})
      const history=['我的面試在12/27',update+'甲'.repeat(350)+'。'+tail,'我最近去騎車']
      const dm=direct?history.map((me,i)=>({kind:'say',plain:true,at:iso(start-(8-i)*minute),me,her:['收到'],eventKey:key(i+1)})):[]
      const rows=direct?[]:pairs({...who,room,uid})
      for (const r of rows) if (!r.mine) {
        r.text=history[r.no-1]
        r.authored=[[0,r.text.length]]
        r.eventKey=key(r.no)
      }
      await a.tick(rows,dm,{},{registerOnly:true})
      const p=direct?c.read().people.owner:c.read().people[uid].rooms[room]
      const changed=update.includes('改到')
      assert.deepEqual(p.timeline.open.map(x=>x.due),changed?[moved]:[],update+tail)
      for(const at of [original,moved]) {
        c.t=at
        const line={...who,room,uid,no:4,at:iso(at-200),text:'我在改履歷',eventKey:key(4)}
        const hint=a.remember(direct?{dm,said:line.text,eventKey:key(4)}:{room,rows:[...rows,line],lines:[line]})
        assert.equal(hint.includes('面試'),changed && at===moved,update+tail)
      }
    }
  })

  test('FR-28、FR-38：'+room+' 長訊息的意願、敏感內容及結案看完整正文，印象取樣仍限制 350 字',async t=>{
    const direct=room.endsWith(':dm'), uid=room.startsWith('qqbot:')?'qqbot:MEMBER0002':room.split(':')[0]+':813'
    const key=n=>sourceKey(room,direct||room.startsWith('dc:')?n:room+':'+n)
    const due=+new Date(2026,11,30,19)
    for (const [n,tail] of [[349,'別再問'],[350,'我住院了'],[351,'我記錯了'],[480,'面試取消了'],[348,'別再問了'],[640,'照新日期']]) {
      const c=setup(t), confirm=tail==='照新日期'
      const text='你記錯了嗎？我的面試改到12/30。'.padEnd(n,'甲')+'。'+tail
      const history=['我的面試在12/27',text,'我最近去騎車']
      const dm=direct?history.map((me,i)=>({kind:'say',plain:true,at:iso(start-(8-i)*minute),me,her:['收到'],eventKey:key(i+1)})):[]
      const rows=direct?[]:pairs({...who,room,uid})
      for(const r of rows) if(!r.mine) {
        r.text=history[r.no-1]
        r.authored=[[0,r.text.length]]
        r.eventKey=key(r.no)
      }
      const a=createAcquaintances({dir:c.dir,now:()=>c.t,paced:true,requireKey:true,persona:()=>'測試',ask:async body=>{
        c.requests.push(JSON.parse(body.messages[1].content))
        return {message:{content:'這次的印象'}}
      }})
      await a.tick(rows,dm)
      const p=direct?c.read().people.owner:c.read().people[uid].rooms[room]
      assert.deepEqual(p.timeline.open.map(x=>x.due),confirm?[due]:[],tail)
      const sent=c.requests[0]
      assert.equal((direct?sent.往來:sent.直接往來)[1].對方.length,350)
      assert.doesNotMatch(JSON.stringify(p),/甲甲甲甲/)
      c.t=due
      
      function ask(said) {
        if(direct) return a.remember({dm,said,eventKey:key(4)})
        const r={...who,room,uid,at:iso(c.t-100),text:said,no:4,eventKey:key(4),authored:[[0,said.length]]}
        return a.remember({room,rows:[...rows,r],lines:[r]})
      }
      if(confirm) for(const end of ['別再問','我住院了','我記錯了','面試取消了']) {
        assert.equal(ask('改了履歷'.padEnd(600,'乙')+'。'+end),'',end)
      }
      assert.equal(ask('我在改履歷').includes('面試'),confirm,tail)
    }
  })
}

for (const room of ['qq:dm','dc:dm']) {
  test('FR-28、FR-38：'+room+' 私訊時間軸、歷史聯想及當輪線索都排除路徑，保留本人意願',async t=>{
    const due=+new Date(2026,11,27,19), moved=+new Date(2026,11,30,19)
    for (const [me,expected] of [
      ['我的檔案在 D:/tmp/改到12月26日.txt，日期照舊',due],
      ['我的檔案在 D:/tmp/取消了.txt，日期照舊',due],
      ['我的檔案在 D:\\tmp\\專案,別再問,名單.txt，日期照舊',due],
      ['我的檔案在 /tmp/普通.txt：面試改到12/30',moved],
      ['我的檔案在 D:/tmp/普通.txt，別再問了',0],
      ['你記錯了嗎？我的面試改到12/30。',moved],
      ['我記錯了。',0],
      ['你說錯了嗎？我不想再提面試了',0],
      ['我住院了，面試改到12/30',0],
      ['我的面試資料 https://example.org/info',0],
    ]) {
      const c=setup(t), a=createAcquaintances({dir:c.dir,paced:true,now:()=>c.t,requireKey:true})
      const dm=['我的面試在12/27',me].map((text,i)=>({kind:'say',plain:true,me:text,
        at:iso(start-(6-i)*minute),her:['已讀'],eventKey:sourceKey(room,i+1)}))
      await a.tick([],dm,{},{registerOnly:true})
      assert.deepEqual(c.read().people.owner.timeline.open.map(x=>x.due),expected?[expected]:[],me)
      const ask=said=>a.remember({dm,said,eventKey:sourceKey(room,3)})
      c.t=due-day
      assert.equal(ask('我在改履歷'),'',me)
      c.t=expected || moved
      assert.equal(ask('D:/tmp/履歷.txt'),'',me)
      assert.equal(ask('履歷放在 https://example.org/info'),'',me)
      assert.equal(ask('我的履歷放在 D:/tmp/取消了.txt').includes('面試'),Boolean(expected),me)
    }
  })
}

for (const [room,uid] of [['qq:71','qq:813'],['dc:71','dc:813'],['qqbot:GROUP0001','qqbot:MEMBER0002']]) {
  test('FR-28、FR-38：'+room.split(':')[0]+' 核對來源後只排除問句，保留問號和路徑冒號後的陳述',async t=>{
    const original=+new Date(2026,11,27,19), moved=+new Date(2026,11,30,19)
    for (const legacy of [true,false]) for (const [question,colon] of [['？','：'],['?',':']]) {
      const prefix='你收到了嗎'+question
      const files='我的面試檔案在D:/tmp/a.txt'+colon
      for (const [text,expected] of [
        [prefix+'我的面試已經取消了。',0],
        [prefix+'我的面試改到12/30。',moved],
        [prefix+'我的面試改到12/30。你呢'+question,moved],
        ['你記錯了嗎'+question+'我的面試改到12/30。',moved],
        ['你說錯了嗎'+question+'我的面試改到12/30。',moved],
        ['你記錯了嗎'+question+'我的面試日期照舊。',original],
        ['我記錯了。你收到了嗎'+question,0],
        ['你記錯了嗎'+question+'我的面試改到12/30，別再問。',0],
        ['你記錯了嗎'+question+'我住院了，面試改到12/30。',0],
        ['你的面試取消了嗎'+question,original],
        ['你的面試改到12/30了嗎'+question,original],
        [files+'別再問了（詳見D:/tmp/b.txt）',0],
        [files+'後來取消了（詳見D:/tmp/b.txt）',0],
        [files+'改到12/30（詳見D:/tmp/b.txt）',moved],
        [files+'日期照舊',original],
      ]) {
        const c=setup(t), rows=pairs({...who,room,uid})
        const a=createAcquaintances({dir:c.dir,now:()=>c.t,paced:true,requireKey:true})
        
        function received(r) {
          const key=sourceKey(room,room.startsWith('dc:')?r.no:room+':'+r.no)
          return {...r,eventKey:key,...(!legacy&&{authored:[[0,r.text.length]]})}
        }
        rows[0].text='我的面試在12/27'
        rows[2].text=text
        const history=rows.map(r=>r.mine?r:received(r))
        await a.tick(history,[],{},{registerOnly:true})
        const timeline=c.read().people[uid].rooms[room].timeline
        assert.deepEqual(timeline.open.map(x=>x.due),expected?[expected]:[],text)
        for (const time of [original,moved]) {
          c.t=time
          const r=received({...who,room,uid,no:4,at:iso(time-100),text:'剛更新了履歷'})
          const hint=a.remember({rows:[...history,r],room,lines:[r]})
          assert.equal(hint.includes('面試'),time===expected,text)
        }
      }
    }
  })

  test('FR-28、FR-38：'+room.split(':')[0]+' 逐條遮蔽路徑，檔名中的取消無效，兩條路徑之間的意願有效',async t=>{
    for (const legacy of [true,false]) for (const [suffix,kept,pending] of [
      ['D:/tmp/a.txt，別再問了(詳見D:/tmp/b.txt)','別再問了',false],
      ['D:/tmp/a.txt，後來取消了(詳見D:/tmp/b.txt)','後來取消了',false],
      ['D:/tmp/a.txt!別再問','別再問',false],
      ['D:/tmp/a.txt;後來取消了，另見D:/tmp/b.txt','後來取消了',false],
      ['D:/tmp/專案,第一版,名單.txt，別再問','別再問',false],
      ['D:/tmp/專案,取消了,名單.txt，確認這天','確認這天',true],
      ['D:/tmp/專案(取消了).txt，確認這天','確認這天',true],
      ['D:/tmp/專案,，第一版!取消了,名單.txt，照原計畫','照原計畫',true],
      ['D:/tmp/專案（第一版）/名單.txt，別再問','別再問',false],
      ['/tmp/專案，別再問，第一版,名單.csv，照原計畫','照原計畫',true],
      ['D:\\tmp\\專案,取消了,第一版,名單.csv，確定了(另見/tmp/b.txt)','確定了',true],
      ['D:/tmp/a.txt，後來改到12/30（另見D:/tmp/b.txt）','改到12/30',false],
    ]) {
      const c=setup(t), a=c.make(), rows=pairs({...who,room,uid})
      rows[0].text='我的面試在12/27'
      rows[2].text='我的面試12/27改到12/29，檔案在 '+suffix
      for (const r of rows) if (!r.mine) {
        r.eventKey=sourceKey(room,room.startsWith('dc:')?r.no:room+':'+r.no)
        if (!legacy) r.authored=[[0,r.text.length]]
      }
      await a.tick(rows)
      const sent=c.requests[0].直接往來[1].對方
      assert.ok(sent.includes(kept),sent)
      assert.doesNotMatch(sent,/tmp|\.txt|\.csv|專案|第一版|名單|D:|\\/)
      if (pending) assert.doesNotMatch(sent,/取消了|別再問/)
      c.t=+new Date(2026,11,29,19)
      const line={...who,uid,room,no:4,text:'履歷更新了',at:iso(c.t-200),eventKey:sourceKey(room,room.startsWith('dc:')?4:room+':4')}
      const fact=a.remember({room,rows:[...rows,line],lines:[line]})
      if (pending) assert.match(fact,/面試/)
      else assert.equal(fact,'',suffix)
    }
  })

  test('FR-28、FR-38：'+room.split(':')[0]+' 檔案路徑只遮到分句邊界，保留後面的拒絕或結案',async t=>{
    for(const legacy of [true,false]) for(const [file,mark,tail] of [
      ['D:/tmp/a.txt','，','別再問'],['D:/tmp/a.txt','，','後來取消了'],
      ['D:\\tmp\\a.txt',',','別再提'],['/tmp/a.txt','。','後來取消了'],
      ['D:/tmp/12/27/測試稿.txt','；','不想再談'],['/tmp/12/27/測試稿.txt','！','面試完了'],
      ['D:/tmp/兩頁,測試稿.txt','，','別再問'],['D:/tmp/兩頁，測試稿.txt','，','取消了'],
      ['D:/tmp/a.txt','，','我確認是這天'],
    ]) {
      const c=setup(t), a=c.make(), rows=pairs({...who,uid,room})
      rows[0].text='我的面試在12/27'
      rows[2].text='我的面試12/27改到12/29，檔案在 '+file+mark+tail
      for (const row of rows) if (!row.mine) {
        row.eventKey=sourceKey(room,room.startsWith('dc:')?row.no:room+':'+row.no)
        if(!legacy) row.authored=[[0,row.text.length]]
      }
      await a.tick(rows)
      const sent=c.requests[0].直接往來[1].對方
      assert.ok(sent.endsWith(mark+tail),sent)
      assert.doesNotMatch(sent,/tmp|\.txt|兩頁|測試稿|D:|\\/)
      c.t=+new Date(2026,11,29,19)
      const line={...who,uid,room,no:4,text:'履歷更新了',at:iso(c.t-200),eventKey:sourceKey(room,room.startsWith('dc:')?4:room+':4')}
      const fact=a.remember({room,rows:[...rows,line],lines:[line]})
      if(tail==='我確認是這天') assert.match(fact,/面試/)
      else assert.equal(fact,'',tail)
    }
  })

  test('FR-28、FR-38：'+room.split(':')[0]+' 連續斜線日期保留本人拒絕、改期目標與結案，兩種正文皆重驗',async t=>{
    const due=+new Date(2026,11,29,19)
    for(const legacy of [true,false]) for(const [text,expect] of [
      ['我的面試12/27改到12/29，別再問',false],
      ['我的面試原訂12/27，改到12/29',true],
      ['我的面試改到12/29，後來取消了',false],
      ['我的面試12/27改到12/29',true],
      ['我的面試原訂12/27，後來延期了',false],
    ]) {
      const c=setup(t), rows=pairs({...who,room,uid}), a=c.make()
      rows[0].text='我的面試在12/27'
      rows[2].text=text
      rows[4].text='我準備了 /12/27改到12/29/測試稿 12/27改到12/29.txt D:/12/27改到12/29'
      
      function received(r) {
        return {...r,eventKey:sourceKey(room,room.startsWith('dc:')?r.no:room+':'+r.no),...(!legacy&&{authored:[[0,r.text.length]]})}
      }
      const history=rows.map(r=>r.mine?r:received(r))
      await a.tick(history)
      const sent=c.requests[0].直接往來
      assert.equal(sent[1].對方,text)
      assert.doesNotMatch(sent[2].對方,/測試稿|27改到|\.txt|D:/)
      for(const at of [due-1,due]) {
        c.t=at
        const r=received({...who,room,uid,no:4,text:'履歷更新了',at:iso(at-200)})
        const fact=a.remember({room,rows:[...history,r],lines:[r]})
        if(expect && at===due) assert.match(fact,/面試/,text)
        else assert.equal(fact,'',text)
      }
    }
  })
}

for (const platform of ['qq','dc']) {
  const person={...who,uid:platform+':813',room:platform+':71'}
  test('FR-28：'+platform+' 數字路徑中的標點檔名不進印象，只保留後續正文',async t=>{
    const c=setup(t), rows=pairs(person), a=c.make()
    rows[0].text='我的面試在12/27'
    rows[2].text='我整理了 D:/tmp/12/ 27面試(取消了).txt，照原安排'
    rows[4].text='另一份在 /tmp/2026/ 12/27，別再問，第二版.csv，時間沒變'
    await a.tick(rows)
    const samples=c.requests[0].直接往來
    assert.match(samples[1].對方,/照原安排/)
    assert.match(samples[2].對方,/時間沒變/)
    assert.doesNotMatch(samples.slice(1).map(s=>s.對方).join(' '),/tmp|取消了|別再問|第二版|txt|csv|\d/)
    assert.equal(c.read().people[person.uid].rooms[person.room].timeline.open[0]?.due,+new Date(2026,11,27,19))
  })

  test('FR-28、FR-38：'+platform+' 保留斜線日期原文和相鄰正文，排除含空白的數字路徑與副檔名',async t=>{
    for (const when of ['12 / 29','12 /29','12/ 29','2026 / 12 / 29','12　/　29']) {
      const c=setup(t), rows=pairs(person), a=c.make()
      rows[0].text='我的面試在12/27'
      rows[2].text='我的面試從12 / 27改到'+when+'，現在確定了'
      rows[4].text='我整理了 D:/tmp/'+when+'取消了.txt /'+when+'/測試稿 '+when+'.csv '+when+'/別再問，照原安排'
      await a.tick(rows)
      const sent=c.requests[0].直接往來
      assert.equal(sent[1].對方,rows[2].text)
      assert.match(sent[2].對方,/照原安排/)
      assert.doesNotMatch(sent[2].對方,/取消了|別再問|測試稿|tmp|\.txt|\.csv|D:|[\\/]/)
      const timeline=c.read().people[person.uid].rooms[person.room].timeline
      assert.equal(timeline.open[0]?.due,+new Date(2026,11,29,19))
    }
  })

  test('FR-38：'+platform+' 群聊的斜線日期不提前提示，拒絕和取消到期後也不提示',async t=>{
    for (const suffix of ['','，別再問','，已經取消了']) {
      const c=setup(t), rows=pairs(person), a=c.make()
      rows[4].text='我的面試在12/27'+suffix
      await a.tick(rows)
      
      function recall(at) {
        c.t=at
        const line={...person,no:4,at:iso(at-minute),text:'我在改履歷'}
        return a.remember({room:person.room,rows:[...rows,line],lines:[line]})
      }
      assert.equal(recall(start+day),'',suffix)
      const after=recall(start+8*day)
      if (suffix) assert.equal(after,'',suffix)
      else assert.match(after,/面試/)
      assert.equal(c.requests[0].直接往來.at(-1).對方,rows[4].text)
    }
  })

  test('FR-28、FR-38：'+platform+' 改期保留月日與後文，數字目錄和檔名不傳入印象',async t=>{
    const c=setup(t), rows=pairs(person), a=c.make()
    rows[0].text='我的面試在明天'
    rows[2].text='我的面試改到12/27下午'
    rows[4].text='我整理了 /12/27/測試稿 C:/12/27/測試稿 D:\\12\\27\\測試稿 12/27.txt 12/27/測試稿 12/27.測試稿'
    await a.tick(rows)
    const sent=c.requests[0].直接往來
    assert.equal(sent[1].對方,rows[2].text)
    assert.doesNotMatch(JSON.stringify(sent),/測試稿|\.txt|[CD]:/)
    const timeline=c.read().people[person.uid].rooms[person.room].timeline
    assert.equal(timeline.open[0]?.due,+new Date(2026,11,27,19))
  })
}
