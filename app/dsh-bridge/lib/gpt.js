
import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'
import { compactStickerSheet } from './qq.js'

export const GPT = { model:'gpt-6.3-astra', url:'https://api.openai.com/v1', effort:'low' }

export const usesGeminiStyle = model => /^gemini-/i.test(model) || model===GPT.model
export const GPT_LEDGER = path.join(BRIDGE_DIR,'gpt-usage.jsonl')

const continuation = Symbol('同輪工具接續')


function sharedDescriptions(tools) {
  const reply=tools.find(t=>t.name==='reply')?.parameters?.properties
  const wait=tools.find(t=>t.name==='wait')
  if (!reply || !wait?.parameters?.properties) return
  const properties={...wait.parameters.properties}
  for (const [name,p] of Object.entries(properties)) {
    if (!wait.parameters.required?.includes(name) && p.description?.length>16 && p.description===reply[name]?.description) {
      properties[name]={...p,description:'同 reply 的同名欄位。'}
    }
  }
  wait.parameters={...wait.parameters,properties}
}


function splitPlanner(input,tools,fixedTools) {
  const part=input[0]?.role==='developer' && input[0].content[0]
  const cut=part?.text?.lastIndexOf('\n\n## 怎麼做\n')
  if (!(cut>0) || !tools.some(t=>t.name==='query_memory')) return tools
  const fixed=[],extra=[]
  for (const t of tools) (fixedTools.includes(t.name)?fixed:extra).push(t)
  if (!extra.length || !fixed.length) return tools
  sharedDescriptions(extra)
  const suffix={...part,text:part.text.slice(cut+2)}
  part.text=part.text.slice(0,cut+2)
  input.splice(1,0,{type:'additional_tools',role:'developer',tools:extra},{role:'developer',content:[suffix]})
  return fixed
}


export function toGpt({messages=[],tools=[],max_tokens,tool_choice,response_format},minTokens=4000,fixedTools) {
  const input=[]
  for (const m of messages) {
    const text=(fixedTools && compactStickerSheet(m)) ?? (Array.isArray(m.content) ? m.content.filter(p=>p?.type==='text').map(p=>p.text).join('\n') : String(m.content??''))
    if (m.role==='tool') {
      input.push({type:'function_call_output',call_id:m.tool_call_id,output:text})
      continue
    }
    const role=m.role==='system' ? 'developer' : m.role
    if (text) input.push({role,content:!input.length && role==='developer'
      ? [{type:'input_text',text,prompt_cache_breakpoint:{mode:'explicit'}}] : text})
    for (const call of m.tool_calls??[]) {
      if (call[continuation]) input.push(...call[continuation])
      input.push({type:'function_call',call_id:call.id,name:call.function.name,arguments:call.function.arguments||'{}'})
    }
  }
  const definitions=tools.map(({function:f})=>({
    type:'function',name:f.name,description:f.description,parameters:f.parameters??{type:'object',properties:{}},strict:false
  }))
  const json=response_format?.type==='json_object'
  if (json && !input.some(m=>/json/i.test(typeof m.content==='string'?m.content:m.content?.[0]?.text))) {
    input.push({role:'developer',content:'回傳 JSON。'})
  }
  return {
    model:GPT.model,store:false,reasoning:{effort:GPT.effort},input,
    prompt_cache_options:{mode:'explicit'},max_output_tokens:Math.max(Number(max_tokens)||0,minTokens),
    ...(json && {text:{format:{type:'json_object'}}}),
    ...(tools.length && {tools:fixedTools && !tool_choice ? splitPlanner(input,definitions,fixedTools) : definitions}),
    ...(tool_choice && {tool_choice:typeof tool_choice==='string'?tool_choice:{type:'function',name:tool_choice.function.name}})
  }
}


async function readAnswer(res) {
  if (!res.headers?.get('content-type')?.includes('text/event-stream')) return res.json()
  let pending=''
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    const lines=(pending+chunk).split('\n')
    pending=lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const e=JSON.parse(line.slice(5))
      if (['response.completed','response.incomplete','response.failed'].includes(e.type)) return e.response
    }
  }
  throw new Error('串流中斷')
}


function messageOf(r) {
  if (r?.status!=='completed') throw new Error('未完成')
  const calls=[],message={role:'assistant',content:''},reasoning=[]
  for (const item of r.output) {
    if (item.type==='reasoning' && item.encrypted_content) reasoning.push({type:'reasoning',encrypted_content:item.encrypted_content,summary:[]})
    if (item.type==='message') for (const p of item.content) {
      if (p.type==='refusal') throw new Error('拒答')
      if (p.type==='output_text') message.content+=p.text
    }
    if (item.type==='function_call') {
      if (!item.name || !item.call_id || item.status && item.status!=='completed') throw new Error('工具未完成')
      JSON.parse(item.arguments)
      const call={id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}}
      if (reasoning.length) call[continuation]=reasoning.splice(0)
      calls.push(call)
    }
  }
  if (calls.length) message.tool_calls=calls
  else if (!message.content.trim()) throw Object.assign(new Error('空白回覆'), {emptyResponse:true})
  return message
}


function usageOf(usage) {
  const u=usage??{}
  const total=Number(u.input_tokens)||0, details=u.input_tokens_details??{}, byTtl=details.cache_write_tokens_details
  const cached=Number(details.cached_tokens)||0, write12h=Number(byTtl?.ttl_12h_tokens)||0
  const write=Number(details.cache_write_tokens) || (Number(byTtl?.ttl_30m_tokens)||0)+write12h
  return {at:Date.now(),model:GPT.model,in:Math.max(0,total-cached-write),cached,write,write12h,
    out:Number(u.output_tokens)||0,thinking:Number(u.output_tokens_details?.reasoning_tokens)||0,
    ...(!Number.isFinite(u.input_tokens)||!Number.isFinite(u.output_tokens)?{missing:true}:{})}
}


const legacyLayout=new WeakSet()


async function layoutRejected(res) {
  if (res.status!==400) return false
  let error
  try { error=(await res.json())?.error } catch { /* 公開版省略內部註記 */ }
  if (error?.code && !['unknown_parameter','unsupported_parameter','unsupported_value','invalid_value',
    'invalid_request_error','invalid_type','missing_required_parameter','invalid_function_parameters'].includes(error.code)) return false
  return !error?.param || /^(?:input|tools)(?:$|\[|\.)/.test(error.param)
}


export function modelDisconnected(err) {
  const code=err?.cause?.code ?? err?.code
  return (err instanceof TypeError && err.message==='fetch failed') ||
    ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EAI_AGAIN','EPIPE','ENETUNREACH','EHOSTUNREACH',
      'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'].includes(code)
}


export async function askGpt(body,{cfg,fetchFn=fetch,ledger=GPT_LEDGER,maiStage,fixedTools,log=()=>{},minTokens,signal,timeoutMs=120000,onText}={}) {
  const timeout=AbortSignal.timeout(timeoutMs)
  let response,success=false,status
  try {
    if (!cfg?.key) throw new Error()
    const layout=['plan','follow'].includes(maiStage) && !legacyLayout.has(fetchFn) ? fixedTools : undefined
    const request=toGpt(body,minTokens,layout)
    
    const send=data=>fetchFn(GPT.url+'/responses',{method:'POST',redirect:'error',
      headers:{'content-type':'application/json',authorization:'Bearer '+cfg.key},
      body:JSON.stringify({...data,stream:Boolean(onText)},(_,v)=>typeof v==='string'?v.toWellFormed():v),
      signal:signal?AbortSignal.any([timeout,signal]):timeout})
    let res=await send(request)
    const retry=request.input[1]?.type==='additional_tools' && await layoutRejected(res) && !timeout.aborted && !signal?.aborted
    if (retry) res=await send(toGpt(body,minTokens))
    status=res.status
    if (!res.ok) throw new Error()
    response=await readAnswer(res)
    const message=messageOf(response),u=usageOf(response.usage)
    success=true
    if (retry) {
      legacyLayout.add(fetchFn)
      log('GPT 未接受分段工具，原排法成功，後續規劃沿用原排法。')
    }
    if (onText && message.content && !message.tool_calls) {
      try { onText(message.content) } catch { /* 公開版省略內部註記 */ }
    }
    return {message,finish:message.tool_calls?'tool_calls':'stop',usage:{model:GPT.model,prompt_tokens:u.in+u.write+u.cached,
      prompt_cache_hit_tokens:u.cached,prompt_cache_miss_tokens:u.in+u.write,completion_tokens:u.out,
      completion_tokens_details:{reasoning_tokens:u.thinking}}}
  } catch (cause) {
    const short=response?.status==='incomplete'
    const error=new Error(timeout.aborted?'GPT 等候逾時':short?'GPT 未完成回覆':status>=400?'OpenAI 回傳 '+status:'GPT 沒有可用回覆')
    
    if (status>=400) error.status=status
    else if (cause?.emptyResponse) error.emptyResponse=true
    else if (!response && (timeout.aborted || cause?.name==='TimeoutError' || modelDisconnected(cause))) error.connectionFailed=true
    if (short) error.observation={finish:'length',kinds:['truncated']}
    throw error
  } finally {
    if (ledger && !(ledger===GPT_LEDGER && process.env.NODE_TEST_CONTEXT)) {
      const row={...usageOf(response?.usage),...(!success&&{failed:true})}
      if (['plan','follow','speak'].includes(maiStage)) row.stage=maiStage
      try { fs.appendFileSync(ledger,JSON.stringify(row)+'\n',{mode:0o600}) } catch { /* 公開版省略內部註記 */ }
    }
  }
}
