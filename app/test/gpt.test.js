
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {askModel,brain,brainsFact,askSide} from '../dsh-bridge/lib/mind.js'
import {GEMINI_FIRST,isOn,setSwitch,waysOf} from '../dsh-bridge/lib/settings.js'
import {mediaTurn} from '../dsh-bridge/lib/senses.js'
import models,{saveGptKey,useBrain} from '../workbench/modules/models.js'
const model='gpt-6.3-astra',key='sk-proj-'+'x'.repeat(72),use={name:'GPT',model,cfg:{url:'https://invalid.invalid',key}}
const messages=[{role:'system',content:'固定資料'},{role:'user',content:'你好'}]
const usage={input_tokens:100,input_tokens_details:{cached_tokens:20,cache_write_tokens:30,cache_write_tokens_details:{ttl_12h_tokens:5,ttl_30m_tokens:25}},output_tokens:14,output_tokens_details:{reasoning_tokens:9}}
const answer={status:'completed',usage,output:[{type:'message',content:[{type:'output_text',text:'收到'}]}]}

function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-gpt-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const gptLedger=path.join(dir,'gpt-usage.jsonl')
  return {dir,gptLedger,switchesFile:path.join(dir,'switches.json'),rows:()=>fs.readFileSync(gptLedger,'utf8').trim().split('\n').map(JSON.parse)}
}

test('FR-28：六選一不改舊檔的腦，GPT 使用 Gemini 初值、各自記住設定，無金鑰退回',async t=>{
  const ctx=setup(t),file=ctx.switchesFile
  const from=()=>brain({file,gpt:()=>use.cfg,gemini:()=>use.cfg,claude:()=>use.cfg})
  assert.equal(from().name,'DeepSeek')
  useBrain(ctx,'haiku')
  const before=JSON.parse(fs.readFileSync(file))
  assert.equal(useBrain(ctx,'gpt').ok,true)
  assert.deepEqual(from(),use)
  assert.equal(waysOf(file),'GPT')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).off.filter(x=>!x.includes('gpt')),before.off)
  for(const k of GEMINI_FIRST.off)assert.equal(isOn(k,file),false,k)
  setSwitch('mech:bold',true,file)
  for(const [choice,id] of [['3.6','Gemini'],['3.8','Gemini'],['sonnet','Claude'],['haiku','Claude'],['deepseek','DeepSeek'],['gpt','GPT']]){
    useBrain(ctx,choice)
    assert.equal(from().name,id)
    if(id==='Gemini')assert.equal(isOn('mech:bold',file),false)
  }
  assert.equal(isOn('mech:bold',file),true)
  assert.equal(brain({file,gpt:()=>null}).name,'DeepSeek')
  assert.match(brainsFact(),/OpenAI.*gpt-6\.3-astra/)
  const side=await askSide({messages},{use,on:()=>true,deepseek:()=>({test:1}),ask:(_,o)=>o.cfg})
  assert.deepEqual(side,{test:1})
})

test('FR-28：GPT 走官方、最低思考、固定前綴斷點，工具與加密接續只在同次請求鏈，計費拆開讀寫',async t=>{
  const {gptLedger,rows}=setup(t),sent=[]
  const fetchFn=async (url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/responses')
    sent.push(JSON.parse(opts.body))
    return Response.json(sent.length===1?{...answer,output:[{type:'reasoning',id:'rs_x',encrypted_content:'opaque',summary:[]},{type:'function_call',name:'reply',arguments:'{}',call_id:'call_1'}]}:answer)
  }
  const opts={use,gptLedger,fetchFn,deepseek:()=>null}
  const first=await askModel({messages,thinking:{type:'enabled'},reasoning_effort:'max',tools:[{type:'function',function:{name:'reply',parameters:{type:'object'}}}]},opts)
  assert.equal(sent[0].tools[0].strict,false)
  assert.equal(first.usage.completion_tokens,14)
  assert.equal(first.usage.prompt_cache_miss_tokens,80)
  assert.ok(!JSON.stringify(first).includes('opaque'))
  const second=await askModel({messages:[...messages,first.message,{role:'tool',tool_call_id:'call_1',content:'好'}]},opts)
  assert.equal(second.message.content,'收到')
  for(const r of sent){
    assert.equal(r.model,model)
    assert.equal(r.reasoning.effort,'low')
    assert.equal(r.store,false)
    assert.ok(!('temperature' in r))
    assert.equal(r.prompt_cache_options.mode,'explicit')
    assert.equal(JSON.stringify(r).match(/prompt_cache_breakpoint/g).length,1)
  }
  assert.equal(sent[1].input.find(x=>x.type==='reasoning').encrypted_content,'opaque')
  assert.deepEqual(sent[1].input.at(-1),{type:'function_call_output',call_id:'call_1',output:'好'})
  const [r]=rows()
  assert.deepEqual([r.in,r.cached,r.write,r.write12h,r.out],[50,20,30,5,14])
  assert.equal(rows().length,2)
  assert.doesNotMatch(JSON.stringify(rows()),/opaque|你好|sk-proj/)
})

test('FR-28：GPT 超限拒答與斷線只退回一次，收到帳先記，不記金鑰、原話或未完成的工具',async t=>{
  const {gptLedger,rows}=setup(t)
  for(const bad of [{...answer,status:'incomplete'},{...answer,output:[{type:'message',content:[{type:'refusal',refusal:'拒答'}]}]},null]){
    const sent=[],log=[]
    const out=await askModel({messages},{use,gptLedger,log:x=>log.push(x),deepseek:()=>({url:'https://ds.test',key:'ds'}),fetchFn:async (url,{body})=>{
      sent.push([url,body])
      if(sent.length===1){if(!bad)throw Error(key);return Response.json(bad)}
      return Response.json({choices:[{message:{content:'備援'}}]})
    }})
    assert.equal(out.message.content,'備援')
    assert.equal(sent.length,2)
    assert.ok(!log.join('').includes(key))
  }
  assert.deepEqual(rows().map(x=>[x.failed,x.out]),[[true,14],[true,14],[true,0]])
})
test('FR-28：GPT 不收圖或音訊，當輪仍由 Gemini 接手，收不到只剩文字',async ()=>{
  const input={messages:[{role:'user',content:[{type:'text',text:'看圖'},{type:'image_url',image_url:{url:'data:image/png;base64,ABC'}}]}]}
  const turn=mediaTurn((b,o)=>({b,o}),{gemini:()=>({name:'Gemini',cfg:{key:'ok'}}),enabled:()=>true})
  assert.equal((await turn(input,{use})).o.use.name,'Gemini')
  let request
  const failed=mediaTurn(askModel,{enabled:()=>false})
  await failed(input,{use,gptLedger:null,deepseek:()=>null,fetchFn:async (_,o)=>{request=o.body;return Response.json(answer)}})
  assert.doesNotMatch(request,/base64|image_url/)
  assert.match(request,/看圖/)
})
test('FR-28：模型頁新增 GPT，金鑰只向官方查模型，錯誤不存也不回顯',async t=>{
  const ctx=setup(t),root=ctx.dir
  assert.ok(models.actions.some(x=>x.id==='gpt-key'))
  for(const v of ['sk-admin-'+key,'sk-ant-'+key,'短字'])assert.ok(!(await saveGptKey(ctx,{gpt:v},{root,fetchFn:async()=>Response.json({id:model})})).ok)
  const failed=await saveGptKey(ctx,{gpt:key},{root,fetchFn:async()=>{throw Error(key)}})
  assert.ok(!failed.ok&&!JSON.stringify(failed).includes(key))
  const ok=await saveGptKey(ctx,{gpt:key},{root,fetchFn:async url=>url.endsWith('/models/'+model)?Response.json({id:model}):Response.error()})
  assert.ok(ok.ok&&!JSON.stringify(ok).includes(key))
})

test('FR-28：GPT 的串流切段不丟字，JSON 模式有提示，後續換腦不傳加密接續',async t=>{
  const {gptLedger,rows}=setup(t)
  const seen=[]
  const fetchFn=async(url,o)=>{
    const r=JSON.parse(o.body)
    assert.ok(r.stream)
    assert.equal(r.text.format.type,'json_object')
    assert.match(JSON.stringify(r.input),/JSON/i)
    const body='{"狀態":"收到"}'
    const events=[{type:'response.output_text.delta',delta:body.slice(0,8)},
      {type:'response.output_text.delta',delta:body.slice(8)},
      {type:'response.completed',response:{...answer,output:[{type:'message',content:[{type:'output_text',text:body}]}]}}]
    const bytes=new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join(''))
    return new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=4)c.enqueue(bytes.slice(i,i+4));c.close()}}),
      {headers:{'content-type':'text/event-stream; charset=utf-8'}})
  }
  const out=await askModel({messages,response_format:{type:'json_object'}},{use,gptLedger,fetchFn,onText:s=>seen.push(s),deepseek:()=>null})
  assert.equal(out.message.content,'{"狀態":"收到"}')
  assert.equal(seen.at(-1),out.message.content)
  assert.equal(rows().length,1)
  const first=await askModel({messages},{use,gptLedger,deepseek:()=>null,fetchFn:async()=>Response.json({...answer,output:[
    {type:'reasoning',encrypted_content:'private_blob'},{type:'function_call',name:'wait',call_id:'call_other',arguments:'{}'}]})})
  const second=await askModel({messages:[...messages,first.message,{role:'tool',tool_call_id:'call_other',content:'已完成'}]},
    {use,gptLedger,deepseek:()=>({url:'https://ds.test',key:'ds'}),log:()=>{},fetchFn:async(url,o)=>{
      if(url.includes('api.openai.com'))return Response.error()
      assert.doesNotMatch(o.body,/private_blob|encrypted_content/)
      return Response.json({choices:[{message:{content:'完成'}}]})
    }})
  assert.equal(second.message.content,'完成')
})
test('FR-28：模型頁 GPT 第七列、獨立密碼欄和實際選擇一致，不顯示金鑰',async t=>{
  const ctx=setup(t)
  useBrain(ctx,'gpt')
  const data=await models.data({...ctx,bridgeDir:ctx.dir,root:ctx.dir,now:()=>Date.now()},
    {gpu:async()=>null,procs:async()=>[],lm:async()=>null,rr:async()=>null,health:async()=>null,sing:()=>({models:[]}),py:()=>'',gpt:()=>use.cfg})
  const card=data.blocks[0].items[0]
  assert.equal(card.rows[6].name,model)
  assert.equal(card.rows[6].state,'她現在用')
  assert.equal(card.forms[1].fields[0].type,'password')
  assert.equal(card.forms[1].action,'gpt-key')
  assert.ok(!JSON.stringify(data).includes(key))
})

test('FR-28：GPT 和 DeepSeek 各自保留不同時間開關的設定',t=>{
  const ctx=setup(t),file=ctx.switchesFile
  useBrain(ctx,'gpt')
  setSwitch('mech:bold',true,file)
  useBrain(ctx,'deepseek')
  setSwitch('mech:bold',false,file)
  assert.equal(isOn('mech:bold',file),false)
  useBrain(ctx,'gpt')
  assert.equal(isOn('mech:bold',file),true)
})

test('FR-28：GPT 串流先來半句再失敗或用量空值，只交付備援文字並記錄失敗',async t=>{
  const {gptLedger,rows}=setup(t),seen=[]
  for(const truncated of [false,true]){
    const fetchFn=async url=>{
      if(url.includes('ds.test'))return new Response('data: '+JSON.stringify({choices:[{delta:{content:'成功備援'}}]})+'\n')
      const events=[{type:'response.output_text.delta',delta:'先說一句。還有'}]
      if(!truncated)events.push({type:'response.incomplete',response:{status:'incomplete',usage:null}})
      return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}})
    }
    const out=await askModel({messages},{use,gptLedger,fetchFn,deepseek:()=>({url:'https://ds.test',key:'ds'}),log:()=>{},onText:s=>seen.push(s)})
    assert.equal(out.message.content,'成功備援')
  }
  assert.deepEqual(seen,['成功備援','成功備援'])
  assert.deepEqual(rows().map(x=>[x.missing,x.failed]),[[true,true],[true,true]])
})
test('FR-28：OpenAI 金鑰貼進 Gemini 欄位直接拒收，不向 Google 送出',async t=>{
  const {saveGeminiKey}=await import('../workbench/modules/models.js')
  const ctx=setup(t)
  let calls=0
  for(const k of [key,'sk-ant-'+key,'sk-admin-'+key]){
    const r=await saveGeminiKey(ctx,{key:k},{root:ctx.dir,fetchFn:async()=>{calls++;return Response.json({})}})
    assert.equal(r.ok,false)
  }
  assert.equal(calls,0)
})

test('FR-28：換成 GPT 的提示說明生效時機，所有腦仍共用完整記憶說明',t=>{
  const ctx=setup(t)
  assert.equal(useBrain(ctx,'gpt').note,'大腦換成 GPT-6.3 Astra（gpt-6.3-astra），她下一次問模型就換。')
  assert.match(brainsFact(null),/程式附的事實：你有四個腦.*OpenAI 的 gpt-6\.3-astra。換到哪一個，你的記憶都是同一份：筆記、日記、記的條目、聊過的話。/)
})
