
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createFriendBridge} from '../src/providers/qq-friends.js'
import {friendKey,setPicked} from '../src/providers/bridges.js'

const me='80001',owner='80002',a='80003',b='80004'


async function setup(t,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-friend-time-')),file=path.join(dir,'bridges.json')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const calls=[],acks=[],friends=[a,b],owners=[owner]
  let at=100_000,seq=0,online=true
  const allow=(id,on)=>setPicked('qq',friendKey(me),id,on,[],file)
  for(const id of friends)allow(id,true)
  const bot={ready:()=>online,call:async(action,p)=>{
    if(action==='get_friend_list')return friends.map(user_id=>({user_id}))
    const id=String(p.user_id)
    calls.push({action,id,at,text:p.message?.[0]?.data?.text,event:p.event_type})
    if(action==='set_input_status')return options.typing?.(id)
    assert.equal(action,'send_private_msg')
    await options.send?.(id)
  }}
  const request=async input=>{
    const {action,id}=input
    calls.push({action,id,at})
    if(action==='receive')return {ok:true,ready:options.ready!==false}
    if(action==='reply'){
      await options.reply?.(id)
      return {ok:true,lines:options.lines??['早安','今天好嗎','再見'],ticket:'t'+id}
    }
    if(action==='sent')acks.push(input)
    return {ok:options.canSend?.(input)??true}
  }
  const bridge=createFriendBridge({dir,bot,request,owner:()=>owners,now:()=>at,
    typing:id=>bot.call('set_input_status',{user_id:Number(id),event_type:1}),
    pause:async ms=>{
      calls.push({action:'pause',ms,at})
      at+=ms??1000
      await options.pause?.(ms)
    }})
  bridge.login(me)
  await bridge.refresh()
  const receive=(id=a,more={})=>bridge.handle({post_type:'message',message_type:'private',sub_type:'friend',user_id:id,self_id:me,
    message_id:++seq,message:'午安',...more})
  const by=action=>calls.filter(x=>x.action===action)
  return {bridge,receive,calls,acks,allow,by,owners,offline:()=>{online=false}}
}

test('FR-28：好友收到就亮輸入，第二句起按字數等，再逐句核准；不多問模型',async t=>{
  const {calls,receive,by,acks}=await setup(t)
  await receive()
  const stage=['pause','canSend','send_private_msg']
  assert.deepEqual(calls.map(x=>x.action),['receive','set_input_status','pause','reply','canSend','send_private_msg',
    'set_input_status',...stage,'set_input_status',...stage,'sent'])
  const gaps=by('pause').map(x=>x.ms).slice(1)
  const lines=by('send_private_msg')
  assert.deepEqual(lines.map(x=>x.text),['早安','今天好嗎','再見'])
  for(const [i,ms] of gaps.entries()){
    const base=600+200*lines[i+1].text.length
    assert.ok(ms>=base+700 && ms<base+2500)
    assert.equal(lines[i+1].at,lines[i].at+ms)
  }
  assert.ok(by('set_input_status').every(p=>p.id===a&&p.event===1))
  assert.equal(acks[0].count,3)
})

test('FR-28：每八秒補輸入提示、最多三十七次，其他好友不排在這輪後面',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  const open=Promise.withResolvers(),finish=Promise.withResolvers()
  const env=await setup(t,{lines:['好'],reply:async id=>{if(id===a){open.resolve();await finish.promise}}})
  const active=env.receive()
  await open.promise
  const times=id=>env.by('set_input_status').filter(p=>p.id===id).length
  try{
    assert.equal(times(a),1)
    t.mock.timers.tick(7999)
    assert.equal(times(a),1)
    t.mock.timers.tick(1)
    assert.equal(times(a),2)
    await env.receive(b)
    assert.deepEqual(env.by('send_private_msg').map(x=>x.id),[b])
    for(let n=0;n<40;n++)t.mock.timers.tick(8000)
    assert.equal(times(a),38)
    assert.equal(times(b),1)
  }finally{finish.resolve();await active}
  assert.deepEqual(env.by('send_private_msg').map(x=>x.id),[b,a])
})

test('FR-28：本人、未授權、非好友、指令、重複或休息留訊都不顯示輸入',async t=>{
  const env=await setup(t,{ready:false})
  env.allow(b,false)
  await env.receive(b)
  await env.receive(owner)
  await env.receive(a,{sub_type:'group'})
  await env.receive(a,{message:'#sl'})
  await env.receive(a,{message_id:99})
  await env.receive(a,{message_id:99})
  assert.deepEqual(env.calls.map(x=>x.action),['receive'])
})

test('FR-28：等第二句時撤權、刪好友、換號、斷線、列為主人或進入休息，只確認第一句',async t=>{
  for(const stop of ['off','remove','logout','offline','owner','rest']){
    let resting=false
    const env=await setup(t,{canSend:()=>!resting,pause:ms=>{
      if(!ms)return
      if(stop==='off')env.allow(a,false)
      if(stop==='remove')env.bridge.remove(a)
      if(stop==='logout')env.bridge.login('80005')
      if(stop==='offline')env.offline()
      if(stop==='owner')env.owners.push(a)
      if(stop==='rest')resting=true
    }})
    await env.receive()
    assert.deepEqual(env.by('send_private_msg').map(x=>x.text),['早安'],stop)
    assert.deepEqual(env.acks.map(r=>[r.count,r.uncertain]),[[1,false]],stop)
  }
})

test('FR-28：思考時撤權不再亮，沉默、失敗和已送完都會停掉計時器',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  for(const state of ['off','quiet','error','timeout','sent']){
    const env=await setup(t,{lines:state==='quiet'?[]:['好'],reply:async()=>{
      if(state==='off')env.allow(a,false)
      t.mock.timers.tick(8000)
      if(state==='error')throw Error('收件失敗')
    },send:()=>{if(state==='timeout')throw Error('timeout')}})
    await env.receive()
    t.mock.timers.tick(8000)
    assert.equal(env.by('set_input_status').length,state==='off'?1:2,state)
    assert.equal(env.by('send_private_msg').length,['timeout','sent'].includes(state)?1:0,state)
    if(state==='timeout')assert.equal(env.acks[0].uncertain,true)
  }
})

test('FR-28：好友輸入提示沒有回應或不支援也不擋回覆，長句的時間有上限',async t=>{
  for(const typing of [()=>new Promise(()=>{}),async()=>{throw Error('不支援')} ]){
    const env=await setup(t,{typing,lines:['好','很長'.repeat(35)]})
    await env.receive()
    assert.equal(env.by('set_input_status').length,2)
    assert.equal(env.by('send_private_msg').length,2)
    const ms=env.by('pause').at(-1).ms
    assert.ok(ms>=5700&&ms<7500)
  }
})

test('FR-28：QQ 好友橋共用本人私訊的 OneBot 輸入提示',()=>{
  const src=fs.readFileSync(new URL('../src/qq.js',import.meta.url),'utf8')
  assert.match(src,/createFriendBridge\(\{[^}]*typing:\s*showTyping/)
  assert.match(src,/showTyping = \(peer\) => bot\.call\('set_input_status', \{ user_id: Number\(peer\), event_type: 1 \}/)
})
