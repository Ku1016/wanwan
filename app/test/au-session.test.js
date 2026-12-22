
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import {createAuBody,SKILLS} from '../src/au.js'
import {createAu,createAuMeeting} from '../dsh-bridge/lib/au.js'
const game={ok:true,scene:'game',map:'Skeld',freeplay:false,nn:true,me:{name:'汀晚',pos:[0,0],room:'MedBay',dead:false,impostor:false,role:'Crewmate'},tasks:[],players:[{name:'Red',colorId:0},{name:'Blue',colorId:1}],bodies:[]}
const m={phase:'discussion',left:20,caller:'Red',body:'Pink',players:[{name:'Red'},{name:'Blue'},{name:'汀晚',me:true}],chat:[]}
const meeting={...game,meeting:true,meetingInfo:m}
const start={event:'meeting',phase:'start',caller:'Red',body:'Pink'},over={event:'meeting',phase:'over'}

function make(){
const told=[],timers=[];let t=1e6
const mod={connected:()=>true,ask:async r=>r.do==='state'?mod.state:{ok:true,note:'好'},state:meeting}
const body=createAuBody({mod,learned:null,talk:true,now:()=>t,later:fn=>timers.push(fn),tell:async e=>told.push(e)})
body.feed(game);told.length=0
return {told,timers,mod,body,tick:(dt=3000)=>t+=dt}}

test('FR-32：離局收尾等待，下一局同名動作不會結算上一局',async()=>{
  const {body}=make()
  const waiting=body.act('go',{room:'餐廳'})
  await tick()
  body.feed({ok:true,scene:'menu'})
  body.feed(game)
  body.onModEvent({event:'goal',goal:'go',status:'done',note:'新局才完成'})
  const r=await waiting
  assert.equal(r.ok,false)
  assert.match(r.text,/這一局.*結束/)
  assert.doesNotMatch(r.text,/新局才完成/)
})

test('FR-32：短暫拿不到現況不清空這局，明確回到大廳才離局',async()=>{
  const {body,told,mod}=make()
  mod.ask=async()=>{throw Error('逾時')}
  assert.equal((await body.look()).ok,false)
  assert.equal(body.state.inGame,true)
  body.feed(game)
  assert.deepEqual(told,[])
  body.feed({ok:true,scene:'lobby'})
  assert.deepEqual(told.map(x=>x.kind),['left'])
})

test('FR-32：散會後遲到的開場和批次聊天都不重開會議',async()=>{
  const {body,timers,told,mod,tick}=make()
  body.onModEvent(start)
  body.onModEvent({event:'chat',who:'Red',text:'哪裡',meeting:true})
  body.onModEvent(over)
  mod.state=game
  tick()
  for(const fn of timers)await fn()
  assert.deepEqual(told.map(x=>x.meeting),['over'])
})

test('FR-32：別人開會直接進投票，她還沒投也會被提醒，已投或死亡不追問',async()=>{
  for(const [dead,voted,want] of [[false,false,true],[true,false,false],[false,true,false]]){
    const {body,timers,told,mod}=make()
    mod.state={...meeting,me:{...game.me,dead},meetingInfo:{...m,phase:'voting',iVoted:voted}}
    body.onModEvent(start)
    await timers.shift()()
    await body.poll()
    assert.equal(told.filter(e=>e.meeting==='voting'||(e.meeting==='start'&&e.voting)).length,Number(want))
  }
})

test('FR-32：滾動的四十句仍會處理新指控，疑問和轉述不當作指控',()=>{
  const {body}=make()
  body.onModEvent(start)
  const chat=Array.from({length:40},()=>({who:'Red',text:'hi'}))
  
  const add=text=>{
    chat.shift()
    chat.push({who:'Red',text})
    body.feed({...meeting,meetingInfo:{...m,chat}})
  }
  add('hi')
  for(const text of ['藍是內鬼嗎','汀晚你投誰','汀晚說是藍','汀晚在哪','blue or red?'])add(text)
  assert.equal(body.state.accusedSeen.size,0)
  add('blue sus')
  add('投藍')
  assert.equal(body.state.accusedSeen.size,1)
  add('汀晚是內鬼')
  assert.equal(body.state.accusedSeen.size,2)
})

test('FR-32：會議中離局解除續玩阻擋，遲到的舊討論不會再叫醒她',async()=>{
  const got=[]
  const side=createAu({timers:false,doLine:()=>false,meet:{onEvent:async e=>got.push(e.meeting),over:()=>''}})
  await side.onEvent({kind:'event',meeting:'start',mtg:'old',text:'會議'})
  await side.onEvent({kind:'left',freeplay:true,text:'離開'})
  await side.onEvent({kind:'event',meeting:'chat',mtg:'old',text:'舊內容'})
  assert.equal(!!side.state.meeting,false)
  assert.deepEqual(got,['start'])
})

test('FR-32：遲到的模型發言和送出回執都不跨會議',async()=>{
  const listeners=new Set(),said=[]
  let i=0,release
  const sent=new Promise(r=>{release=r})
  const mind={on:(_,fn)=>{listeners.add(fn);return ()=>listeners.delete(fn)},sc:{create:async()=>({sessionId:'s'+ ++i}),prompt:async()=>{}}}
  
  const emit=(type,data={})=>{for(const fn of listeners)fn({header:{id:'s1'}},{type,data});return listeners.size}
  const meet=createAuMeeting({mind,gapMs:0,say:async t=>{said.push(t);await sent;return {ok:true}}})
  const old=meet.onEvent({meeting:'start',mine:true,text:'第一場'})
  await tick()
  emit('user/message',{content:[{text:'第一場'}]})
  emit('assistant/message',{message:{id:'m1',content:[{type:'text',text:'一句\n二句'}]}})
  await tick()
  meet.over()
  await meet.onEvent({meeting:'start',mine:false,text:'第二場'})
  emit('assistant/message',{message:{id:'m2',content:[{type:'text',text:'第三句'}]}})
  emit('turn/end')
  release()
  await old
  assert.deepEqual(said,['一句'])
  assert.deepEqual(meet.rows(),[])
})

import { discussion } from '../src/au/discussion.js'

test('FR-32：英文片段不誤判為叫名，別名、提到、作證與多對象分開',()=>{
  const s={...game,meetingInfo:{players:[{name:'Red',id:1},{name:'Wanwan',id:2,me:true},{name:'Blue',id:3}]}}
  const read=text=>discussion(s,[{who:'Red',playerId:1,text}])[0]
  assert.equal(!!read('he wants to vent').called,false)
  assert.equal(read('晚晚你投誰').called,true)
  assert.equal(read('我看到晚晚').called,false)
  assert.equal(read('Blue safe').kind,'作證')
  assert.equal(read('晚晚說是 Blue').kind,undefined)
  s.meetingInfo.players.push({name:'晚晚',id:4})
  assert.equal(!!read('晚晚你投誰').called,false)
})

test('FR-32：她親自預交代，只允許移動、修破壞、報屍體，一次觸發且不跨局',async()=>{
  const {body,mod}=make()
  const sent=[]
  mod.ask=async r=>{sent.push(r);return {ok:true,note:'收到'}}
  const plan=(trigger,action,room)=>body.act('plan',{trigger,action,room})
  for(const action of ['vote','kill','meeting','chat','ability'])assert.equal((await plan('body',action)).ok,false)
  assert.equal((await plan('body','report')).ok,true)
  const corpse={...game,bodies:[{name:'Blue',id:2,pos:[0,0],dist:1}]}
  body.feed({...corpse,meeting:true})
  assert.equal(sent.length,0)
  body.feed(corpse)
  await tick()
  body.feed(corpse)
  assert.deepEqual(sent,[{do:'goal',goal:'report'}])
  assert.equal((await plan('sabotage','fix')).ok,true)
  body.feed({...game,tasks:[{emergency:true,done:false}]})
  await tick()
  assert.equal(sent.at(-1).goal,'fix')
  assert.equal((await plan('idle','go','餐廳')).ok,true)
  body.feed(game)
  await tick()
  assert.equal(sent.at(-1).room,'Cafeteria')
  await plan('body','report')
  body.feed({ok:true,scene:'menu'})
  body.feed(corpse)
  assert.equal(sent.length,3)
})

test('FR-32：真人局群聊無身分或遊戲工具，舊會議的投票和發言不送出，私訊和練習照舊',async()=>{
  const side=createAu({timers:false,meet:{onEvent:async()=>{},over:()=>''}})
  Object.assign(side.state,{round:'r',online:true,skills:SKILLS,status:'內鬼正在殺人',statusAt:Date.now(),freeplay:false})
  assert.doesNotMatch(side.line('群組'),/內鬼|殺人/)
  assert.match(side.line(),/內鬼/)
  assert.deepEqual(side.tools('群組'),[])
  await side.onEvent({kind:'event',meeting:'start',mtg:'m1',round:'r'})
  const [old]=side.tools('開會')
  await side.onEvent({kind:'event',meeting:'start',mtg:'m2',round:'r'})
  for(const action of ['vote','chat'])assert.match((await old.execute({do:action})).note,/已經結束/)
  side.state.freeplay=true
  assert.match(side.line('群組'),/內鬼/)
  assert.equal(side.tools('群組').length,1)
})

import { EventEmitter } from 'node:events'
import { connectMod } from '../src/au.js'

test('FR-32：模組同包回覆和完成事件，排除不同局、不同目標編號的同名結果', async () => {
  const socket = new EventEmitter()
  const mod = connectMod({ token:'', connect:()=>socket, onEvent:e=>body.onModEvent(e) })
  const body = createAuBody({ mod, learned:null })
  body.feed({...game,round:'g1'})
  socket.emit('connect')
  socket.write = raw => {
    const {id,round,mtg} = JSON.parse(raw)
    assert.equal(round,'g1')
    assert.equal(mtg,'')
    const event = {event:'goal',goal:'go',status:'done',round,goalId:'ok',note:'到了'}
    socket.emit('data', [{id,ok:true,goalId:'ok',round},{...event,round:'g0',note:'上局'},{...event,goalId:'old',note:'上一條'},event].map(x=>JSON.stringify(x)+'\n').join(''))
  }
  const pending = body.act('go',{room:'餐廳'})
  await tick()
  if (body.state.waiting) body.feed({ok:true,scene:'menu'})
  assert.deepEqual(await pending,{ok:true,text:'到了'})
  mod.close()
})

test('FR-32：新模組補上途中才連線的會議，重複通知和已散會的舊票不會重開', async () => {
  const {body,timers,told,mod}=make()
  mod.state={...meeting,round:'r',mtg:'one'}
  body.feed(mod.state)
  assert.equal(body.state.mtg,'one')
  body.onModEvent({...start,round:'r',mtg:'one'})
  await timers.shift()()
  assert.equal(told.filter(x=>x.meeting==='start').length,1)
  body.feed({...game,round:'r',mtg:''})
  assert.equal(body.state.meetingStarted,false)
  body.onModEvent({event:'meeting',phase:'votes',round:'r',mtg:'one'})
  assert.equal(told.at(-1).meeting,'over')
})

test('FR-32：同局舊通知、真人局遊戲外的聊天原文、散會逐字稿不混到遊戲回合', async () => {
  const got=[], told=[]
  const side=createAu({timers:false,meet:{onEvent:async e=>got.push(e.meeting),over:()=>'逐字稿'},doLine:()=>false,tell:async t=>told.push(t)})
  const send=(seq,meeting)=>side.onEvent({kind:'event',round:'game',mtg:'m',seq,meeting,text:'會議'})
  await send(4,'start')
  await send(6,'over')
  await send(5,'start')
  await side.onEvent({kind:'note',text:'聊天室有人說話：玩家原文'})
  assert.deepEqual(got,['start'])
  assert.equal(side.state.meeting,false)
  assert.doesNotMatch(told.join('')+side.notes(),/逐字稿|玩家原文/)
})

import { suspectNow } from '../src/au/learned.js'
import fs from 'node:fs'

test('FR-32：即時投票機率和身體一致，不把疑問或轉述當指控，同人指控同一目標只算一次',()=>{
  const model={suspect:{crew:{cand:['acc1','acc2'],w:[1,2],skip:[],u:[0]}}}
  const chat=['藍是內鬼嗎','Blue safe?','汀晚說是藍','晚晚你投誰'].map(text=>({who:'Red',text}))
  const read=()=>suspectNow(model,{...meeting,meetingInfo:{...m,chat}})
  assert.deepEqual(read().chat,{lines:4,accused:0,defended:0})
  chat.push({who:'Red',text:'blue sus'},{who:'Red',text:'投藍'})
  assert.equal(read().people.find(p=>p.name==='Blue').accused,1)
  assert.equal(read().people.find(p=>p.name==='Red').has.spoke,true)
})

test('FR-32：投票游標按完或中斷都釋放，另有散會時的保底',()=>{
  const code=fs.readFileSync(new URL('../amongus-mod/Neuro/Impostor/MeetingHandler.cs',import.meta.url),'utf8').split('IEnumerator CoVoteFor(')[1]
  assert.match(code,/HideWhen\(/)
  assert.match(code,/finally\s*\{[^}]*\.Hide\(\)/)
})

test('FR-32：跟丟仍保留原目標和後續動作，成功後只接一次', async () => {
  const {body,mod}=make()
  const sent=[]
  mod.ask=async r=>{ sent.push(r.goal); return {ok:true,note:'收到'} }
  await body.act('kill',{player:'Blue',then:'vent'})
  const goal={event:'goal',goal:'kill',note:'暫時跟丟'}
  body.onModEvent({...goal,status:'lost'})
  assert.equal(body.state.killGoalOn,true)
  assert.equal(body.state.killTarget,'Blue')
  assert.deepEqual(sent,['kill'])
  body.onModEvent({...goal,status:'done',note:'完成'})
  await tick()
  assert.deepEqual(sent,['kill','vent'])
})

test('FR-32：身體強制關閉後即使沒送離局，群聊也不再顯示正在玩或洩漏身分', async () => {
  const side=createAu({timers:false,now:()=>6*3600_000,valuesFile:'',urlFile:''})
  Object.assign(side.state,{round:'r',online:true,freeplay:false,status:'內鬼',statusAt:6*3600_000})
  assert.match(side.line('群組'),/正在玩/)
  await side.refresh()
  assert.doesNotMatch(side.line('群組'),/正在玩|內鬼/)
})

test('FR-32：含括號的玩家名只按原字比對，繁簡叫她和轉述分開', () => {
  for(const name of ['a{','b}','a{2}','[a]','a(b)','a|b','a+$','a\\b']){
    const players=[{name:'Red'},{name,me:true}]
    const s={...game,meetingInfo:{players}}
    const read=text=>discussion(s,[{who:'Red',text}])[0]
    assert.equal(read(name+' 你投誰').called,true)
    for(const text of ['晚晚在吗','晚晚怎么看','晚晚為什麼不說話'])assert.equal(read(text).called,true)
    assert.equal(read('他說晚晚在吗').called,false)
  }
})

test('FR-32：新模組散會只在自由練習交回對話，真人局不附',async()=>{
  for(const freeplay of [false,true]){
    const told=[]
    const side=createAu({timers:false,doLine:()=>false,tell:async t=>told.push(t),meet:{onEvent:async()=>{},over:()=>'這場會聊天室說了'} })
    Object.assign(side.state,{round:'r',online:true,freeplay})
    for(const meeting of ['start','over'])await side.onEvent({kind:'event',round:'r',mtg:'m',meeting,text:'遊戲通知'})
    assert.equal(told.join('').includes('這場會聊天室說了'),freeplay)
  }
})

test('FR-32：她忙到離局，排隊中的遊戲結算仍隨離局通知一次交給她',async()=>{
  const told=[]
  const side=createAu({timers:false,doLine:()=>false,running:()=>true,tell:async t=>told.push(t)})
  const {body,told:events}=make()
  body.onModEvent({event:'gameover',winner:'crew'})
  body.feed({ok:true,scene:'menu'})
  for(const ev of events)await side.onEvent({...ev,round:'r'})
  await side.flushHeld()
  assert.equal(told.length,1)
  assert.match(told[0],/船員獲勝/)
  assert.match(told[0],/離開/)
})

test('FR-32：排隊的投票提醒遇到一次查詢失敗會沿用當場資料，明確散會仍取消',async()=>{
  for(const closed of [false,true]){
    const listeners=new Set(),seen=[]
    const mind={on:(_,fn)=>{listeners.add(fn);return ()=>listeners.delete(fn)},sc:{create:async()=>({sessionId:'m'}),prompt:async ({content})=>{
      seen.push(content[0].text)
      for(const fn of listeners)fn({header:{id:'m'}},{type:'user/message',data:{content}})
      if(seen.length===1)await meet.onEvent({meeting:'voting',text:'投票開始'})
      for(const fn of listeners)fn({header:{id:'m'}},{type:'turn/end'})
    }}}
    const meet=createAuMeeting({mind,currentFacts:async()=>{ if(closed)return null; throw Error('逾時') }})
    await meet.onEvent({meeting:'start',mine:true,text:'開會'})
    assert.deepEqual(seen,closed?['開會']:['開會','投票開始'])
  }
})

import { startApi } from '../src/au.js'

test('FR-32：本機入口查現況只核對局，投票與停止仍核對會議，換局連現況都不能讀',async t=>{
  const {body,mod}=make()
  body.feed({...game,round:'r',mtg:'',rooms:['Cafeteria','MedBay']})
  const api=startApi(body,{port:0,token:'simulation',urlFile:''})
  t.after(()=>api.close())
  await new Promise(resolve=>api.once('listening',resolve))
  
  const send=async (route,params={})=>(await fetch('http://127.0.0.1:'+api.address().port+'/au/'+route,{
    method:'POST',headers:{authorization:'Bearer simulation'},body:JSON.stringify(params)
  })).json()
  const {round,mtg,rooms}=await send('skills')
  assert.deepEqual(rooms,['餐廳','醫務室'])
  mod.state={...meeting,round:'r',mtg:'m1'}
  body.feed(mod.state)
  assert.match((await send('look',{round,mtg})).text,/開會/)
  assert.equal((await send('stop',{round,mtg})).ok,false)
  assert.equal((await send('do',{round,mtg,name:'vote',input:{player:'skip'}})).ok,false)
  body.feed({...game,round:'other',mtg:''})
  assert.equal((await send('look',{round,mtg})).ok,false)
})

test('FR-32：跟丟後改目標遭拒、參數錯誤或逾時，不蓋掉已採用的對象和接續行動',async()=>{
  for(const mode of ['拒絕','參數錯誤','逾時']){
    const {body,mod}=make()
    const sent=[]
    mod.ask=async req=>{
      sent.push(req.goal)
      if(req.player==='Nobody'){
        if(mode==='逾時')throw Error('逾時')
        return {ok:false,note:'找不到這個人'}
      }
      return {ok:true,goalId:req.goal,note:'收到'}
    }
    await body.act('kill',{player:'Blue',then:'vent'})
    body.onModEvent({event:'goal',goal:'kill',goalId:'kill',status:'lost',note:'暫時跟丟'})
    const rejected=await body.act('kill',{player:'Nobody',then:mode==='參數錯誤'?'火星':'餐廳'})
    assert.equal(rejected.ok,false)
    assert.equal(body.state.killTarget,'Blue')
    body.onModEvent({event:'goal',goal:'kill',goalId:'kill',status:'done',note:'完成'})
    await tick()
    assert.equal(sent.at(-1),'vent')
    assert.deepEqual([...body.state.myKills],['Blue'])
  }
})

test('FR-32：先查到散會或先收到通知都只收尾一次，保留練習摘要，真人局不附',async()=>{
  for(const freeplay of [false,true])for(const statusFirst of [true,false]){
    let overCount=0
    const told=[]
    const side=createAu({timers:false,doLine:()=>false,urlFile:new URL(import.meta.url),tokenFile:new URL(import.meta.url),
      fetchFn:async()=>({ok:true,json:async()=>({ok:true,round:'r',mtg:'',freeplay,text:'結束'})}),
      tell:async text=>told.push(text),meet:{onEvent:async()=>{},over:()=>{overCount++;return '練習摘要'}}})
    Object.assign(side.state,{round:'r',online:true,freeplay})
    const ev={kind:'event',round:'r',mtg:'m',text:'會議結束'}
    await side.onEvent({...ev,meeting:'start'})
    if(statusFirst)await side.pullStatus()
    await side.onEvent({...ev,meeting:'over'})
    await side.pullStatus()
    assert.equal(overCount,1)
    assert.equal(told.length,1)
    assert.match(told[0],/會議結束/)
    assert.equal(told[0].includes('練習摘要'),freeplay)
    assert.equal(side.state.meeting,false)
  }
})
