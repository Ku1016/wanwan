
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import * as config from '../src/providers/bridges.js'
import * as onebot from '../src/providers/onebot.js'
import * as fish from '../src/providers/fish-bridge.js'
import { createFriendBridge, qqFriend } from '../src/providers/qq-friends.js'
import { queueSay } from '../dsh-bridge/lib/index.js'
import { qqTool, resolveIds } from '../dsh-bridge/lib/qq.js'

const primary='71001', second='72002', friend='73003', self='74004', room='75005'
const owners=[primary,second], opts={owner:owners,selfId:self,groups:[room],names:['晚晚']}


function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-owners-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}


function message(id,group=false,text='晚晚，午安'){
  return {post_type:'message',message_type:group?'group':'private',sub_type:'friend',user_id:Number(id),self_id:self,
    sender:{user_id:Number(id),card:'星夢'},message_id:26,message:text,...(group&&{group_id:room})}
}


function poke(id,group=false){
  return {post_type:'notice',notice_type:'notify',sub_type:'poke',user_id:Number(id),sender_id:Number(id),target_id:self,...(group&&{group_id:room})}
}

test('FR-28：本人名單保留主號、去重，壞設定不增加權限，舊收群與好友權限不變',t=>{
  const file=path.join(folder(t),'bridges.json')
  assert.deepEqual(config.ownerAccounts(primary,file),[primary])
  fs.writeFileSync(file,'{')
  assert.deepEqual(config.ownerAccounts(primary,file),[primary])
  const before={qq:{groups:[room],noLearn:[room],[config.friendKey(self)]:[friend]},discord:{groups:['a']}}
  config.writeJsonFile(file,before)
  config.setPicked('qq','extraOwners',second,true,[],file)
  assert.deepEqual(config.ownerAccounts(primary,file),owners)
  assert.deepEqual(config.readJsonFile(file),{...before,qq:{...before.qq,extraOwners:[second]}})
  config.writeJsonFile(file,{qq:{extraOwners:[primary,second,second,'','0','1234','0012345','星夢','12,345',[friend],{}]}})
  assert.deepEqual(config.ownerAccounts(primary,file),owners)
  assert.deepEqual(config.ownerAccounts('',file),[])
})

test('FR-28、FR-35：群訊和戳她共用本人的身分，私訊只傳帳號順序，原帳號保留原格式',()=>{
  for(const [account,id] of owners.entries()){
    for(const [act,ev] of [[onebot.qqToBridge,message],[onebot.qqPoke,poke]]){
      const group=act(ev(id,true),opts)
      assert.equal(group.body.owner,true)
      assert.equal(group.body.speaker,'星夢')
      assert.equal(group.body.uid,'qq:'+primary)
      assert.ok(!JSON.stringify(group.body).includes(second))
      const dm=act(ev(id),opts)
      assert.equal(dm.kind,'dm')
      assert.equal(dm.body.account,account||undefined)
      assert.ok(!JSON.stringify(dm).includes(second))
      if(!account)assert.deepEqual(dm,act(ev(id),{...opts,owner:primary}))
      assert.equal(act(ev(friend),opts),null)
      assert.equal(act(ev(friend,true),opts).body.owner,undefined)
    }
    assert.equal(onebot.qqToBridge(message(id,false,'#sl'),opts),null)
    assert.equal(qqFriend(message(id),self,owners),'')
  }
  assert.equal(onebot.qqToBridge(message(self,true),{...opts,owner:[...owners,self]}),null)
  assert.equal(onebot.qqPoke(poke(self),{...opts,owner:[...owners,self]}),null)
  assert.equal(onebot.qqToBridge({...message(second),sender:{user_id:friend}},opts),null)
  assert.equal(onebot.qqPoke({...poke(friend),sender_id:second},opts),null)
  assert.equal(qqFriend(message(friend),self,owners),friend)
})

test('FR-28：群聊標記和回覆認兩個本人，私訊引文和引圖要同一對帳號',async()=>{
  const at=[...owners,self,friend]
  const names=await onebot.atNames(at,{...opts,nameOf:async()=>'星夢'})
  assert.deepEqual(at.map(id=>names[id]),['星夢','星夢','你','星夢（不是本人）'])
  assert.deepEqual(onebot.qqTargets(at,self,owners),{at:['owner','self','other']})
  const get=async()=>({message_id:42,message_type:'group',group_id:room,sender:{user_id:second},message:'原話'})
  const ref=await onebot.qqReference('42',get,self,owners)
  assert.equal(ref.author,'owner')
  assert.match(ref.text,/星夢/)
  const dm=async()=>({message_id:42,message_type:'private',sender:{user_id:second},target_id:self,message:'原話'})
  assert.ok((await onebot.qqReference('42',dm,self,primary,null,null,true)).conflict)
  assert.ok(!(await onebot.qqReference('42',dm,self,second,null,null,true)).conflict)
})


function bridge(t) {
  const dir=folder(t), replies=[], calls=[], pending=[], groups=[], friends=[], typing=[]
  let event, drain, reference
  const bot={ready:()=>true,call:async (action,p)=>{
    if(action==='get_msg')return reference
    if(action==='get_group_info')return {group_name:'測試群'}
    calls.push([action,p])
    return {message_id:81}
  }}
  const source=fs.readFileSync('src/qq.js','utf8').replace(/^import .+$/gm,'')
  const context={...onebot,...fish,ownerAccounts:()=>owners,process:{env:{QQ_OWNER:primary,QQ_GROUPS:room},on(){},exit(){assert.fail('設定有誤')}},
    console:{log(){},error:assert.fail},setInterval:(fn,ms)=>{if(ms===200)drain=fn},clearInterval(){},
    setTimeout:fn=>fn(),fetch:()=>assert.fail('不可連外'),log:()=>{},Buffer,fs,path,
    readStatus:()=>null,picked:(_p,_k,list)=>list,autoPick:()=>[],writeStatus(){},
    createQQRooms:()=>({login(){},notice:()=>false,refresh:async()=>false}),
    createFriendBridge:()=>({login(){},refresh(){},handle:async ev=>{friends.push(ev)}}),
    connectOneBot:opts=>{event=opts.onEvent;return bot},qqConfirmSend:call=>call,
    askFish:async (body,{onSay})=>{replies.push({body,onSay});return {ok:true}},
    tellTyping:async()=>{typing.push(true)},createGroupDelivery:()=>async (_room,prepare)=>{groups.push(await prepare());return {ok:true}},
    isOn:()=>true,GROUP_LOG_FILE:path.join(dir,'test.log'),readGroupLog:()=>[],MEDIA_MAX:4,
    quietRooms:()=>new Set(),faceSegment:()=>({type:'image'}),voiceMp3:()=>Buffer.from('音訊'),
    withReceipt:(_file,send)=>send,drainOutbox:async (send,opts)=>{if(opts.file===fish.FISH_OUTBOX_FILE)for(const row of pending.splice(0))await send(row.text,row)}
  }
  runInNewContext(source,context)
  
  async function receive(ev){
    event({self_id:self,...ev})
    await new Promise(resolve=>setImmediate(resolve))
  }
  return {receive,replies,calls,groups,friends,typing,reference:r=>{reference=r},send:row=>{pending.push({via:'qq',...row});return drain()}}
}

test('FR-28、FR-38：交錯私訊的文字、語音、表情包、打字和戳一戳各自回來訊帳號，其他人仍走好友橋',async t=>{
  const b=bridge(t)
  await b.receive(message(friend))
  for(const id of [friend,primary,second])await b.receive({post_type:'notice',notice_type:'notify',sub_type:'input_status',user_id:id})
  assert.deepEqual(b.friends.map(ev=>ev.user_id),[Number(friend)])
  assert.equal(b.typing.length,1)
  await b.receive(message(primary))
  await b.receive(message(second))
  await b.receive(poke(second))
  assert.deepEqual(b.replies.map(r=>r.body.account),[undefined,1,1])
  for(const [i,who] of [[1,second],[0,primary],[2,second]]){
    const {body,onSay}=b.replies[i]
    assert.equal(body.via,'qq')
    assert.ok(!JSON.stringify(body).includes(second))
    await onSay('好',true)
    await onSay('收到',false,true)
    await onSay('',false,false,{no:7,hash:'hash'})
    const sent=b.calls.filter(([a])=>a==='send_private_msg').slice(-3)
    assert.deepEqual(sent.map(([,p])=>p.user_id),Array(3).fill(Number(who)))
    assert.deepEqual(sent.map(([,p])=>p.message.at(-1).type),['text','record','image'])
  }
  assert.equal(b.calls.filter(([a])=>a==='send_private_msg').length,9)
  assert.deepEqual(b.calls.filter(([a])=>a==='set_input_status').slice(0,3).map(([,p])=>p.user_id),[primary,second,second].map(Number))
  const voice=async (id,peer=id)=>{
    b.reference({message_id:81,message_type:'private',sender:{user_id:self},target_id:peer,message:[{type:'record',data:{}}]})
    await b.receive({...message(id),message:[{type:'reply',data:{id:'81'}},{type:'text',data:{text:'上一句'}}]})
    return b.replies.at(-1).body.text
  }
  assert.match(await voice(second),/收到/)
  assert.doesNotMatch(await voice(second,primary),/收到/)
  assert.match(await voice(primary),/收到/)
})

test('FR-28：備用帳號獨立的打字通知有效，引用和標記她都能認人，好友的通知無效',async t=>{
  const b=bridge(t)
  for(const id of [friend,second]){
    await b.receive({post_type:'notice',notice_type:'notify',sub_type:'input_status',user_id:id})
    assert.equal(b.typing.length,id===second?1:0)
  }
  b.reference({message_id:81,message_type:'group',group_id:room,sender:{user_id:second},message:'原話'})
  await b.receive({...message(friend,true),message:[{type:'reply',data:{id:'81'}},{type:'at',data:{qq:second}},{type:'text',data:{text:'午安'}}]})
  assert.equal(b.groups.length,1)
  assert.equal(b.groups[0].to.re,'owner')
  assert.deepEqual([...b.groups[0].to.at],['owner'])
  assert.match(b.groups[0].text,/@星夢/)
  assert.equal(b.groups[0].owner,undefined)
})

test('FR-28、FR-31：寄件匣的文字、歌與表情跟隨這一輪；主動寄送與無效序號只用原號',async t=>{
  const b=bridge(t),dir=folder(t),file=path.join(dir,'out'),audio=path.join(dir,'test.mp3')
  fs.writeFileSync(audio,'假音訊')
  for(const extra of [{},{voice:true},{face:{no:1,hash:'x'}},{audio}]){
    const res=queueSay('在這裡',file,new Date(),'qq',{...extra,account:1})
    assert.equal(res.ok,true)
  }
  queueSay('主動來訊',file,new Date(),'qq')
  queueSay('其他平台',file,new Date(),'discord',{account:1})
  const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(s=>JSON.parse(s))
  assert.deepEqual(rows.map(r=>r.account),[1,1,1,1,undefined,undefined])
  assert.ok(!JSON.stringify(rows).includes(second))
  for(const row of rows.slice(0,5))await b.send(row)
  await b.send({text:'無效序號',account:9})
  const targets=b.calls.filter(([a])=>a==='send_private_msg'||a==='upload_private_file')
  assert.deepEqual(targets.map(([,p])=>p.user_id),[second,second,second,second,second,primary,primary].map(Number))
})

test('FR-28：已開放的好友成為本人後，好友入口和名單都排除，不刪原設定',async t=>{
  const dir=folder(t),file=path.join(dir,'bridges.json')
  const ids=()=>config.ownerAccounts(primary,file)
  const setup={qq:{[config.friendKey(self)]:[second,friend]}}
  config.writeJsonFile(file,setup)
  const bot={ready:()=>true,call:async()=>[...owners,self,friend].map(user_id=>({user_id}))}
  const f=createFriendBridge({bot,owner:ids,dir,request:async()=>assert.fail('不能再進好友私訊')})
  f.login(self)
  await f.refresh()
  assert.deepEqual(f.status().friends.map(p=>p.id),[second,friend])
  config.setPicked('qq','extraOwners',second,true,[],file)
  await f.handle(message(second))
  await f.refresh()
  assert.deepEqual(f.status().friends.map(p=>p.id),[friend])
  assert.deepEqual(config.readJsonFile(file).qq[config.friendKey(self)],[second,friend])
})

test('FR-28、FR-31、FR-38：兩個帳號交錯插話仍分輪，同一首歌在各自的對話都能收到',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  const {createHome}=await import('../dsh-bridge/lib/home.js')
  const dir=folder(t),box=[],received=[],arrivals=[],started=Promise.withResolvers(),release=Promise.withResolvers()
  let drafts=0,home
  const mind=createMind({dir,arch:()=> 'mai',tools:()=>[],toolOn:()=>true,fast:()=>true,chatLines:()=>'',noCopy:()=>false,stock:()=>false,
    maiFrame:()=>({who:'星夢',chat:'',target:'晚晚'}),talkFile:dir+'/talk',contextFile:dir+'/context',memFile:dir+'/mem',actsFile:'',openingFile:'',eventsFile:'',log(){},
    ask:async body=>{
      if(body.tools)return {message:{tool_calls:[{id:'reply',type:'function',function:{name:'reply',arguments:'{"msg_id":"1"}'}}]}}
      const n=++drafts
      if(n===1){started.resolve();await release.promise}
      home.out('歌來了',{audio:'song.mp3'})
      return {message:{content:n===1?'早安呀':'晚安啦'}}
    }})
  mind.on('session/event',(_,event)=>{if(event.type==='user/message')arrivals.push(event.data.source.account)})
  home=createHome({sessionController:mind.sc,on:mind.on,get:()=>undefined},{dir,talkFile:dir+'/talk',stateFile:dir+'/state',groupLogFile:'',outboxFile:'',send:(text,extra)=>{box.push(extra);return {ok:true}},log(){},embed:async()=>null})
  t.after(()=>home.dispose())
  const first=home.say('今天早安',{via:'qq',account:1,onSay:text=>received.push([1,text])})
  await started.promise
  const next=home.say('晚安',{via:'qq',onSay:text=>received.push([0,text])})
  await new Promise(resolve=>setImmediate(resolve))
  release.resolve()
  await Promise.all([first,next])
  assert.deepEqual(arrivals,[1,undefined])
  assert.deepEqual(received,[[1,'早安呀'],[0,'晚安啦']])
  assert.deepEqual(box.map(x=>x.account),[1,undefined])
  assert.ok(box.every(x=>x.via==='qq'))
  assert.equal(home.state.account,undefined)
})

test('FR-28：本人私訊工具跟隨來訊，群裡兩個帳號都在時仍找原號',async t=>{
  const calls=[],dir=folder(t),file=path.join(dir,'pic.png')
  fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a','hex'))
  const connect=()=>({ready:()=>true,close(){},call:async (action,p)=>{calls.push([action,p]);return {message_id:83}}})
  const {tool,close}=qqTool({connect,imageDirs:[dir],ownerAccounts:()=>owners,photoLog:path.join(dir,'sent')})
  t.after(close)
  for(const [exec,who] of [[{account:1},second],[{},primary],[{account:9},primary]]){
    const result=await tool.execute({action:'send_image',params:{user_id:'星夢',file}},exec)
    assert.equal(result.ok,true,result.note)
    assert.ok(!result.note.includes(who))
    assert.equal(String(calls.at(-1)[1].user_id),who)
    const poke=await tool.execute({action:'send_poke',params:{user_id:'星夢'}},exec)
    assert.ok(poke.ok,poke.note)
    assert.equal(String(calls.at(-1)[1].user_id),who)
  }
  for(const [list,want] of [[[second,primary],primary],[[friend,second],second],[[friend],primary]]){
    const target=await resolveIds(async()=>list.map(user_id=>({user_id,card:'星夢'})),{group_id:room,user_id:'星夢'},owners)
    assert.equal(target.user_id,want)
  }
  assert.ok(!fs.readFileSync(path.join(dir,'sent'),'utf8').includes(second))
})

test('FR-28：放棄一個帳號的文字時，不能跳過另一個帳號的表情包',async t=>{
  const file=path.join(folder(t),'out'),sent=[]
  queueSay('失敗',file,new Date(),'qq')
  queueSay('',file,new Date(),'qq',{account:1,face:{no:1},after:true})
  await fish.drainOutbox(async (text,row)=>{if(text)throw Error('模擬失敗');sent.push(row.account)},
    {file,mark:{at:0},faces:true,giveUp:{tries:1,ms:0}})
  assert.deepEqual(sent,[1])
})
