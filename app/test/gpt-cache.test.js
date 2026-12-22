
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {askModel} from '../dsh-bridge/lib/mind.js'
import {mediaTurn} from '../dsh-bridge/lib/senses.js'
import panel from '../workbench/modules/usage.js'

const model='gpt-6.3-astra',use={name:'GPT',model,cfg:{key:'mock'}}
const plain={messages:[{role:'system',content:'固定說明'},{role:'user',content:'不可以寫進帳本'}]}

function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-862-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=provider=>path.join(dir,provider+'-usage.jsonl')
  const data=()=>panel.data({bridgeDir:dir,now:()=>Date.now()+1000},{live:false,fxLive:false,dshUsageFile:path.join(dir,'none')})
  return {file,data}
}

const fakeGpt=()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'收到'}]}],
  usage:{input_tokens:2000,input_tokens_details:{cached_tokens:1200,cache_write_tokens:200},output_tokens:30}})
const fakeGoogle=()=>Response.json({candidates:[{content:{parts:[{text:'收到'}]}}],usageMetadata:{promptTokenCount:900,candidatesTokenCount:11}})

test('FR-28：GPT 純文字、媒體和同輪寫稿分開記，下一輪仍用 GPT，舊帳不猜來源',async t=>{
  const {file,data}=setup(t),seen=[]
  const opts={use,deepseek:()=>null,ledger:file('gemini'),gptLedger:file('gpt'),fetchFn:async(url,o)=>{
    assert.doesNotMatch(o.body,/maiStage|mediaRoute/)
    const google=!url.includes('api.openai.com')
    if (!google) assert.doesNotMatch(o.body,/QUJD|image_url|inlineData|mediaRoute/)
    seen.push(google?'gemini':'gpt')
    return google?fakeGoogle():fakeGpt()
  }}
  const turn=()=>mediaTurn(askModel,{enabled:()=>true,gemini:()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{key:'mock'}})})
  const first=turn()
  await first(plain,{...opts,maiStage:'plan'})
  await first({messages:[{role:'user',content:[{type:'text',text:'看圖'},{type:'image_url',image_url:{url:'data:image/png;base64,QUJD'}}]}]},opts)
  await first(plain,{...opts,maiStage:'follow'})
  await first(plain,{...opts,maiStage:'speak'})
  await turn()(plain,{...opts,maiStage:'speak'})
  assert.deepEqual(seen,['gpt','gemini','gemini','gpt','gpt'])
  for(const id of ['gpt','gemini']){
    assert.doesNotMatch(fs.readFileSync(file(id),'utf8'),/不可以寫進帳本|看圖|QUJD|收到|mock/)
    fs.appendFileSync(file(id),JSON.stringify({at:Date.now(),in:800,out:10})+'\n')
  }
  const blocks=(await data()).blocks
  const rows=blocks.find(b=>b.title==='今天請求明細')?.rows
  assert.ok(rows)
  for(const label of ['GPT 首輪規劃','GPT 寫稿','GPT 未分類','Gemini 含附件','Gemini 同輪後續文字','Gemini 未分類']){
    assert.equal(Number(rows.find(r=>r[0]===label)?.[1]),label==='GPT 寫稿'?2:1,label)
  }
  assert.ok(rows.find(r=>r[0]==='GPT 首輪規劃').includes('60.00%'))
})

test('FR-28：Mai 搜尋接續保留 50 則聊天和全部可用工具，每一步實際使用的費率分開計',async t=>{
  const {file,data}=setup(t), requests=[], raw=[]
  const {maiRound}=await import('../dsh-bridge/lib/mai.js')
  const extra={name:'local_time',description:'讀時間測試',parameters:{type:'object',properties:{}}}
  const tools=new Map([[extra.name,extra],['group_log',{name:'group_log',description:'查群聊'}]])
  const chat=Array.from({length:50},(_,i)=>'['+(i+1)+'] 小青：測試訊息'+i).join('\n')
  await maiRound({group:true,model,dir:path.dirname(file('gpt')),kind:'user',
    text:'[71] 星夢（QQ・花園）（叫你）：晚晚 看現在',heard:'星夢：晚晚 看現在',lessonPlace:'qq:1',
    tools,hand:()=>['group_log'],handExtra:()=>[],chatLines:n=>{assert.equal(n,50);return chat},emit(){},
    inbox:[],now:()=>1800000000000,brains:'（測試腦別）',
    ask:async(body,options)=>{
      raw.push(structuredClone(body))
      return askModel(body,{...options,use,gptLedger:file('gpt'),deepseek:()=>null,fetchFn:async(_,opt)=>{
        requests.push(JSON.parse(opt.body))
        const first=requests.length===1
        return Response.json({status:'completed',usage:{input_tokens:500,output_tokens:40},output:[{
          type:'function_call',call_id:'t'+requests.length,name:first?'tool_search':'wait',arguments:first?'{"query":"local_time"}':'{}'}]})
      }})
    }})
  assert.equal(requests.length,2)
  for(const [i,r] of requests.entries()){
    const sent=[...(r.tools??[]),...r.input.flatMap(x=>x.type==='additional_tools'?x.tools:[])]
    assert.deepEqual(sent.map(t=>t.name).sort(),raw[i].tools.map(t=>t.function.name).sort())
    assert.equal(sent.some(t=>t.name==='local_time'),i===1)
    assert.ok(r.input.some(m=>m.role==='user'&&JSON.stringify(m.content).includes(JSON.stringify(chat).slice(1,-1))))
    assert.equal(r.reasoning.effort,'low')
    assert.equal(r.store,false)
  }
  assert.equal(requests[1].input.at(-1).call_id,'t1')
  const rows=(await data()).blocks.find(b=>b.title==='今天請求明細')?.rows
  for (const stage of ['GPT 首輪規劃','GPT 後續規劃']){
    assert.equal(Number(rows?.find(r=>r[0]===stage)?.[1]),1)
  }
})

test('FR-28：換話題、改變工具時保留共用前段，兩段串回原文，不為快取增加可用工具',async t=>{
  const {file}=setup(t)
  const {maiRound}=await import('../dsh-bridge/lib/mai.js')
  const seen=[]
  for(const active of [false,true]){
    const tools=new Map(['group_log','web_search','news'].map(name=>[name,{name,description:'測試'+name}]))
    tools.get('web_search').pauseNote=()=>active?'暫停':''
    tools.get('news').handy=()=>active
    await maiRound({group:true,model,dir:path.dirname(file('gpt')),kind:'user',
      text:'[71] 星夢（QQ・花園）（叫你）：晚晚 '+(active?'新聞':'工作'),heard:'星夢：晚晚 在嗎',lessonPlace:'qq:1',
      tools,hand:()=>[...tools.keys()],handExtra:()=>[],chatLines:()=>'',emit(){},
      inbox:[],now:()=>1800000000000,brains:'（測試腦別）',
      ask:async(body,options)=>askModel(body,{...options,use,deepseek:()=>null,gptLedger:file('gpt'),fetchFn:async(_,o)=>{
        seen.push({body,request:JSON.parse(o.body)})
        return Response.json({status:'completed',usage:{},output:[{type:'function_call',call_id:'x',name:'wait',arguments:'{}'}]})
      }})})
  }
  assert.equal(seen.length,2)
  for (const {body,request:r} of seen){
    assert.deepEqual(r.tools.map(x=>x.name).sort(),['group_log','query_memory'])
    assert.equal(r.input[1].type,'additional_tools')
    assert.equal(r.input[1].role,'developer')
    assert.equal(JSON.stringify(r).match(/prompt_cache_breakpoint/g)?.length,2)
    const [a,b]=[r.input[0],r.input[2]].map(x=>x.content[0])
    assert.equal(a.text+b.text,body.messages[0].content)
    assert.ok(b.text.startsWith('## 怎麼做'))
    assert.equal(a.prompt_cache_breakpoint.mode,'explicit')
    assert.equal(b.prompt_cache_breakpoint.mode,'explicit')
    assert.deepEqual([...r.tools,...r.input[1].tools].map(x=>x.name).sort(),body.tools.map(t=>t.function.name).sort())
  }
  const [a,b]=seen.map(s=>s.request)
  assert.deepEqual(a.tools,b.tools)
  assert.deepEqual(a.input[0],b.input[0])
  assert.notDeepEqual(a.input[1],b.input[1])
})

test('FR-28：純文字末稿和改稿回原 GPT，附件與一般接續仍在原生 Gemini，其他腦和失敗路徑不變',async()=>{
  const gemini=()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{key:'mock'}})
  const media={messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,QUJD'}}]}]}
  for(const name of ['GPT','DeepSeek','Claude','Gemini']){
    const calls=[]
    const turn=mediaTurn(async (body,o)=>{calls.push([o.use.name,!!o.official]); return {message:{content:'好'}}},
      {enabled:()=>true,gemini,textBrain:()=>({...use,name})})
    await turn(media,{maiStage:'plan'})
    await turn(plain,{maiStage:'follow'})
    await turn(plain,{maiStage:'speak'})
    await turn(plain,{maiStage:'speak'})
    await turn(media,{maiStage:'speak'})
    const google=['Gemini',true],writer=name==='GPT'?['GPT',false]:google
    assert.deepEqual(calls,[google,google,writer,writer,google])
  }
  let n=0
  const turn=mediaTurn(async (body,o)=>{n++;if (!o.official) throw Error('寫稿中斷');return {message:{content:'好'}}},
    {enabled:()=>true,gemini,textBrain:()=>use})
  await turn(media)
  await assert.rejects(turn(plain,{maiStage:'speak'}),/寫稿中斷/)
  assert.equal(n,2)
})

test('FR-28：原生 Gemini 看圖的分析直接交給 GPT 寫稿，不增呼叫、不帶檔案',async t=>{
  const {file}=setup(t),calls=[]
  const {maiRound}=await import('../dsh-bridge/lib/mai.js')
  const {replyMessages}=await import('../dsh-bridge/lib/mind.js')
  const dir=path.dirname(file('gpt'))
  const answer='圖片上有一隻橘貓靠在雨傘旁邊'
  const ask=mediaTurn((body,o)=>askModel(body,{...o,deepseek:()=>null,ledger:file('gemini'),gptLedger:file('gpt'),
    fetchFn:async(url,req)=>{
      calls.push({url,data:req.body})
      if(url.includes('api.openai.com')) return fakeGpt()
      return Response.json({candidates:[{content:{parts:[{functionCall:{name:'reply',args:{msg_id:'71',chat_anlyze:answer,reply_style:'簡短'}}}]}}],
        usageMetadata:{promptTokenCount:900,candidatesTokenCount:11}})
    }}),{textBrain:()=>use,enabled:()=>true,gemini:()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{key:'mock'}})})
  const target='晚晚 看這張',chat='星夢：'+target
  await maiRound({group:true,dir,model,now:()=>1800000000000,kind:'user',heard:chat,
    text:'[71] 星夢（QQ・花園）（叫你）：'+target,lessonPlace:'qq:1',tools:new Map(),inbox:[],
    pics:[{type:'image_url',image_url:{url:'data:image/png;base64,QUJD'}}],
    hand:()=>[],handExtra:()=>[],chatLines:()=>chat,emit(){},ask,
    frame:()=>({who:'星夢',target,chat,place:'花園',samples:[]}),speak:a=>replyMessages(dir,a),post:s=>s})
  assert.equal(calls.length,2)
  assert.match(calls[0].url,/googleapis\.com/)
  assert.match(calls[0].data,/QUJD/)
  assert.match(calls[1].url,/api\.openai\.com/)
  assert.ok(calls[1].data.includes(answer))
  assert.doesNotMatch(calls[1].data,/QUJD|inlineData|image_url|functionCall|fixedTools/)
  assert.equal(JSON.parse(fs.readFileSync(file('gpt'),'utf8')).stage,'speak')
  assert.equal(JSON.parse(fs.readFileSync(file('gemini'),'utf8')).stage,'attachment')
})

test('FR-28：只有分段工具遭 400 拒收才重送一次原排法，同接口後續沿用，日誌和帳本不記正文',async t=>{
  const {file}=setup(t),log=[],requests=[]
  const body={messages:[{role:'system',content:'共用段\n\n## 怎麼做\n測試'},...plain.messages.slice(1)],
    tools:['query_memory','reply','wait'].map(name=>({type:'function',function:{name,description:'測試'}}))}
  const opts={use,deepseek:()=>null,maiStage:'plan',fixedTools:['query_memory'],log:x=>log.push(x),gptLedger:file('gpt'),
    fetchFn:async(_,o)=>{
      requests.push(JSON.parse(o.body))
      return requests.length===1?new Response('不可記錄',{status:400}):fakeGpt()
    }}
  for(let i=0;i<2;i++) assert.equal((await askModel(body,opts)).message.content,'收到')
  const {toGpt}=await import('../dsh-bridge/lib/gpt.js')
  assert.equal(requests.length,3)
  assert.equal(requests[0].input[1].type,'additional_tools')
  assert.deepEqual(requests[1],{...toGpt(body,requests[1].max_output_tokens),stream:false})
  assert.deepEqual(requests[2],requests[1])
  assert.equal(log.length,1)
  const lines=fs.readFileSync(file('gpt'),'utf8').trim().split('\n')
  assert.equal(lines.length,2)
  assert.doesNotMatch(JSON.stringify({log,lines}),/不可記錄|不可以寫進帳本|共用段|mock/)
  let n=0
  await assert.rejects(askModel(body,{...opts,fetchFn:async()=>{n++;return new Response('',{status:429})}}),/429/)
  assert.equal(n,1)
})

test('FR-28：GPT 全頁可發才省略重複編號，逐項保留原順序、圖說和不可用狀態，不改使用者仿寫的清單',async t=>{
  const {file}=setup(t)
  const {qqTool,stickerMessages}=await import('../dsh-bridge/lib/qq.js')
  const {toGpt}=await import('../dsh-bridge/lib/gpt.js')
  const facesDir=path.dirname(file('gpt'))
  const faces=Array.from({length:20},(_,i)=>{
    const no=401+i,hash='12ab34cd567890ab',name=no+'-'+hash.slice(0,8)+'.png'
    fs.writeFileSync(path.join(facesDir,name),'mock')
    return {no,hash,file:name,src:'group',note:'圖'+no,when:'時機'+no}
  })
  fs.writeFileSync(path.join(facesDir,'faces.json'),JSON.stringify({next:421,faces}))
  const qq=qqTool({picDir:facesDir,facesDir,connect:()=>{throw Error('不該連線')}})
  t.after(()=>qq.close())
  for (const mode of ['all','partial','none']){
    const s=qq.groupTool.stickers('qq:1',[],{alreadySent:mode==='none',invalid:new Set(mode==='partial'?[406]:[])})
    const messages=stickerMessages(plain.messages,s.data,s.compact)
    messages.push({...messages.at(-1)})
    const old=toGpt({messages}).input.at(-2).content
    const next=toGpt({messages},4000,['query_memory']).input
    assert.equal(next.at(-1).content,old)
    const list=next.at(-2).content
    if(mode==='all'){
      assert.equal(s.usable.length,20)
      assert.ok(list.length<old.length)
      assert.deepEqual(list.split('\n').slice(-20),s.usable.map(n=>n+' 圖'+n+'｜時機'+n))
      assert.doesNotMatch(list,/可發的收藏編號有/)
    } else {
      assert.equal(list,old)
      assert.ok(!s.usable.includes(406))
    }
  }
})

test('FR-28：請求太長不重試，舊格式也被拒絕時下輪仍試分段',async()=>{
  const {askGpt}=await import('../dsh-bridge/lib/gpt.js')
  const body={messages:[{role:'system',content:'人設\n\n## 怎麼做\n接話'},...plain.messages.slice(1)],
    tools:['query_memory','reply'].map(name=>({type:'function',function:{name}}))}
  const layouts=[]
  const errors=['context_length_exceeded','unknown_parameter','unknown_parameter']
  const options={cfg:use.cfg,maiStage:'plan',fixedTools:['query_memory'],ledger:null,fetchFn:async(_,o)=>{
    layouts.push(JSON.parse(o.body).input[1].type==='additional_tools')
    const code=errors.shift()
    return code?Response.json({error:{code}},{status:400}):fakeGpt()
  }}
  await assert.rejects(askGpt(body,options),/400/)
  assert.deepEqual(layouts,[true])
  await assert.rejects(askGpt(body,options),/400/)
  assert.deepEqual(layouts,[true,true,false])
  await askGpt(body,options)
  assert.deepEqual(layouts,[true,true,false,true])
})

test('FR-28：規劃只縮同名選填說明，續查加入工具不改首段，受限步驟不補工具，也不改備援原稿',async()=>{
  const {toGpt}=await import('../dsh-bridge/lib/gpt.js')
  const {MAI_TOOLS,maiSystem}=await import('../dsh-bridge/lib/mai.js')
  const messages=[{role:'system',content:maiSystem(path.join(os.tmpdir(),'ww862-fake-persona'),{group:true,model})},plain.messages[1]]
  const shared={type:'integer',minimum:0,maximum:2,description:'自己此刻的精力，可以省略，無法判斷時可以留空。'}
  const tools=structuredClone(MAI_TOOLS).map(f=>{
    if(['reply','wait'].includes(f.name)){
      f.parameters.properties.energy=shared
      f.parameters.properties.sticker_review={type:'string',enum:['keep','skip'],description:'不能省略的評估欄位有明確選擇，不得省掉這段說明。'}
      f.parameters.required=[...(f.parameters.required??[]),'sticker_review']
    }
    return {function:f,type:'function'}
  })
  const body={messages,tools}, copy=structuredClone(body), fixed=['query_memory','group_log']
  const first=toGpt(body,4000,fixed)
  const ext={function:{name:'see_image',description:'打開已經核對的圖片'},type:'function'}
  const next=toGpt({messages,tools:[...tools,ext]},4000,fixed)
  assert.deepEqual(next.tools,first.tools)
  assert.deepEqual(next.input[0],first.input[0])
  assert.equal(next.input[1].tools.at(-1).name,'see_image')
  const fields=name=>first.input[1].tools.find(t=>t.name===name).parameters.properties
  assert.deepEqual(fields('reply').energy,shared)
  assert.ok(fields('wait').energy.description.length<shared.description.length)
  assert.deepEqual({...fields('wait').energy,description:shared.description},shared)
  assert.deepEqual(fields('reply').sticker_review,fields('wait').sticker_review)
  const only={messages,tools:tools.filter(t=>['reply','wait'].includes(t.function.name))}
  assert.deepEqual(toGpt(only,4000,fixed),toGpt(only))
  assert.deepEqual(body,copy)
})

test('FR-28：分段缺參數或函式格式被拒時原排法可恢復，非輸入或工具欄位不重送',async()=>{
  const {askGpt}=await import('../dsh-bridge/lib/gpt.js')
  const body={messages:[{role:'system',content:'人設\n\n## 怎麼做\n接話'},...plain.messages.slice(1)],
    tools:['query_memory','reply'].map(name=>({type:'function',function:{name}}))}
  for (const code of ['missing_required_parameter','invalid_function_parameters']){
    for(const param of ['input[1].tools','model']){
      const layouts=[]
      const options={cfg:use.cfg,maiStage:'plan',fixedTools:['query_memory'],ledger:null,fetchFn:async(_,o)=>{
        layouts.push(JSON.parse(o.body).input[1].type==='additional_tools')
        return layouts.length===1?Response.json({error:{code,param}},{status:400}):fakeGpt()
      }}
      if(param==='model'){
        await assert.rejects(askGpt(body,options),/400/)
        assert.deepEqual(layouts,[true])
      } else {
        assert.equal((await askGpt(body,options)).message.content,'收到')
        assert.deepEqual(layouts,[true,false])
      }
    }
  }
})

test('FR-28：官方視聽提示只陳述附件由誰處理，不預先指派回覆模型',async()=>{
  let note
  const turn=mediaTurn(async body=>{note=body.messages.find(m=>m.role==='system')?.content;return {}},
    {enabled:()=>true,gemini:()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{key:'mock'}}),textBrain:()=>use})
  await turn({messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,QUJD'}}]}]},{maiStage:'plan'})
  assert.match(note,/附件.*Gemini/)
  assert.doesNotMatch(note,/及回覆/)
})
