import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {withPics, forBrain} from '../dsh-bridge/lib/vision.js'
import {mediaTurn} from '../dsh-bridge/lib/senses.js'
import {askModel} from '../dsh-bridge/lib/mind.js'
import {toGemini,fromGemini} from '../dsh-bridge/lib/gemini.js'
import usage from '../workbench/modules/usage.js'

const img = (n=0)=>({type:'image_url',image_url:{url:'data:image/png;base64,'+Buffer.from('測試'+n).toString('base64')}})
const gif = (last=5)=>({type:'frames',frames:{file:'a.gif',parts:Array.from({length:6},(_,i)=>[
  {type:'text',text:'第'+i+'格'},img(i===5?last:i)]).flat()}})
const show = (who,picture)=>({role:'user',content:who,pics:[picture]})
const gemini=()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{key:'mock'}})


async function attachments(messages) {
  const body=await forBrain({messages:withPics(messages)},'Gemini')
  return toGemini(body).contents.flatMap(m=>m.parts)
}

test('FR-28、FR-38：同一個請求去掉完全相同的圖和動圖，保留來源、不同影格與刻意的收藏複核',async()=>{
  for(const [make,n] of [[img,1],[gif,6]]){
    const a=make(),b=make()
    const input=[show('甲',a),show('乙',b),show('工具',make())]
    const parts=await attachments(input)
    assert.equal(parts.filter(p=>p.inlineData).length,n)
    for(const who of ['甲','乙','工具']) assert.ok(parts.some(p=>p.text===who))
    assert.equal(parts.filter(p=>p.text?.includes('同一張')).length,2)
    assert.equal((await attachments([show('另一群',b)])).filter(p=>p.inlineData).length,n)
    assert.equal((await attachments([...input,show('複核',a)])).filter(p=>p.inlineData).length,n*2)
    assert.equal((await attachments([...input,show('有改',make(9))])).filter(p=>p.inlineData).length,n*2)
    assert.equal(input[1].pics[0],b)
  }
})

test('FR-28、FR-38：官方視聽讓固定系統提示在前，工具後保留第一步的請求開頭，失敗後仍先放原人設',async()=>{
  for(const fail of [false,true]){
    const calls=[]
    const ask=mediaTurn(async (body,opts)=>{
      if(fail && opts.official) throw new Error('逾時')
      calls.push(body)
      return {message:{content:'完成'}}
    },{gemini,enabled:()=>true})
    const first=[{role:'system',content:'人設'},{role:'system',content:'本輪規則'},show('這張',img())]
    const tools=[{type:'function',function:{name:'check',parameters:{type:'object'}}}]
    await ask({messages:withPics(first),tools})
    const call={id:'1',type:'function',function:{name:'check',arguments:'{}'}}
    await ask({messages:withPics([...first,{role:'assistant',content:'',tool_calls:[call]},{role:'tool',tool_call_id:'1',content:'結果'}]),tools})
    await ask({messages:[first[0],{role:'user',content:'寫稿'}]})
    for(const b of calls)assert.equal(b.messages[0].content,'人設')
    if(fail){ assert.doesNotMatch(JSON.stringify(calls),/image_url|base64/);return }
    const [a,b]=calls.map(x=>toGemini(x))
    assert.ok(a.systemInstruction.parts[0].text.startsWith('人設\n\n本輪規則'))
    assert.deepEqual(b.systemInstruction,a.systemInstruction)
    assert.deepEqual(b.tools,a.tools)
    assert.deepEqual(b.contents.slice(0,a.contents.length),a.contents)
  }
})


function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-cost-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const now=Date.parse('2026-12-21T10:00:00+08:00')
  const file=name=>path.join(dir,name+'.jsonl')
  const push=(name,row)=>fs.appendFileSync(file(name),JSON.stringify(row)+'\n')
  const data=()=>usage.data({bridgeDir:dir,now:()=>now},{dshUsageFile:path.join(dir,'none.json'),live:false,fxLive:false})
  return {file,push,data,now}
}

test('FR-28：Gemini 原生請求只記官方回傳的媒體詞元數，沒有分項不補零也不存內容',async t=>{
  const {file}=setup(t),ledger=file('gemini-usage')
  const json={candidates:[{content:{parts:[{text:'收到'}]}}],usageMetadata:{promptTokenCount:900,cachedContentTokenCount:300}}
  assert.deepEqual(fromGemini(json).usage.prompt_tokens_details,{cached_tokens:300})
  const ask=()=>askModel({messages:withPics([show('不能存',img())])},{official:true,use:gemini(),ledger,
    fetchFn:async()=>new Response(JSON.stringify(json))})
  await ask()
  json.usageMetadata.promptTokensDetails=[{modality:'TEXT',tokenCount:100},{modality:'IMAGE',tokenCount:200},{modality:'VIDEO',tokenCount:250},{modality:'AUDIO',tokenCount:350}]
  await ask()
  const raw=fs.readFileSync(ledger,'utf8')
  assert.doesNotMatch(raw,/不能存|收到|base64|mock/)
  const [a,b]=raw.trim().split('\n').map(l=>JSON.parse(l))
  assert.equal(a.native,true)
  assert.equal(a.media,undefined)
  assert.deepEqual([b.native,b.media,b.in,b.cached],[true,800,600,300])
})

test('FR-28：用量頁依輸入詞元分算四個腦，Claude 寫入也算分母，舊 Gemini 事件與帳本不重算，無樣本顯示破折號',async t=>{
  const {push,data,now}=setup(t)
  const table=async()=>(await data()).blocks.find(b=>b.title==='今天快取命中率').rows
  const empty=await table()
  assert.ok(empty.length===4 && empty.every(r=>r[3]==='—'))
  const event=(time,model,inputTokens,cacheReadTokens)=>push('group-events',{type:'assistant/message',time,data:{usage:{model,inputTokens,cacheReadTokens}}})
  event(now-300,'deepseek',70,30)
  event(now-200,'gemini-3.8-flash',100,0)
  event(now-100,'gemini-3.8-flash',1,99)
  push('gemini-usage',{at:now-100,in:1,cached:99,native:true,media:70})
  push('gemini-usage',{at:now-10,in:80,cached:20})
  push('claude-usage',{at:now-86400000,in:1,cached:510})
  push('claude-usage',{at:now-700,in:50,write:25,write1h:5,cached:25})
  const rows=await table()
  assert.deepEqual(rows.map(r=>r.slice(0,4)),[['DeepSeek','100','30','30.00%'],['Gemini','300','119','39.67%'],['Claude','100','25','25.00%'],['GPT','0','0','—']])
  assert.match(rows[1][4],/1 次.*70/)
  assert.deepEqual(await table(),rows)
})
