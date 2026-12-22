import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import panel,{gptCost} from '../workbench/modules/usage.js'
import {billingSnapshot,billBlocks,fetchBills} from '../workbench/billing.js'

const now=Date.parse('2026-12-21T05:00:00Z'),end=Date.UTC(2026,11,21),start=end-86400000
const config={enabled:true,project:'query-project',apiProject:'test-project',table:'test-project.exported.gcp_billing_export_v1_A_B_C',location:'US',serviceId:'ABCD-9876-ABCD'}

function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-bill-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('FR-28：GPT 讀取、兩種寫入、思考不重扣，長上下文按整次套用',()=>{
  const r={in:271940,cached:10,write:50,write12h:20,out:10,thinking:8}
  assert.equal(gptCost(r),(271940*8+10*.4+30*10+20*20+10*40)/1e6)
  assert.equal(gptCost({...r,in:271941}),(271941*16+10*.8+30*20+20*40+10*60)/1e6)
})
test('FR-28：四家每天固定十四格。事件與帳本不重算，快取只算一次，未來資料和跨幣別排除',async t=>{
  const dir=temp(t),at=now-500
  
  const append=(name,r)=>fs.appendFileSync(path.join(dir,name+'.jsonl'),JSON.stringify(r)+'\n')
  const model='gpt-6.3-astra'
  for(const m of [model,'claude-sonnet-5-5','gemini-3.8-flash','deepseek-flash'])append('mind-events',{type:'assistant/message',time:at,data:{usage:{model:m,inputTokens:100}}})
  for(const p of ['gpt','gemini','claude']){
    append(p+'-usage',{at:now+1000,in:1e6})
    append(p+'-usage',{at,in:50,cached:20,write:p==='gemini'?0:30,out:14})
  }
  append('gpt-usage',{at,model,failed:true,missing:true})
  append('balance',{at:at-50,total:100,currency:'CNY'})
  append('balance',{at,total:35,currency:'USD',granted:0,topped:35})
  const ctx={bridgeDir:dir,now:()=>now}
  const opts={live:false,fxLive:false,dshUsageFile:path.join(dir,'missing')}
  const d=await panel.data(ctx,opts)
  const {deepseek,gpt,claude,gemini}=d.blocks[1].series
  for(const x of [deepseek,gpt,claude,gemini]){
    assert.equal(x.days.length,14)
    assert.equal(x.days[0].day,'2026-12-08')
    assert.equal(x.days[0].v,0)
    assert.equal(x.days.at(-1).day,'2026-12-21')
  }
  assert.equal(deepseek.days.at(-1).calls,1)
  assert.equal(deepseek.days.at(-1).wallet,undefined)
  assert.equal(claude.days.at(-1).calls,1)
  assert.equal(gemini.days.at(-1).calls,1)
  assert.equal(gpt.days.at(-1).failed,1)
  assert.equal(gpt.days.at(-1).calls,2)
  assert.equal(gpt.days.at(-1).v,(50*8+20*.4+30*10+14*40)/1e6)
  assert.equal(d.blocks.find(x=>x.title==='今天快取命中率').rows.at(-1)[3],'20.00%')
  assert.match(d.blocks[0].items.find(x=>x.label==='DeepSeek 官方餘額').value,/^\$35\.00 美元/)
  assert.deepEqual((await panel.data(ctx,opts)).blocks[1].series,d.blocks[1].series)
})
test('FR-28：OpenAI 分頁與折抵，Anthropic 美分轉美元，UTC 組織費用不加進本機',async()=>{
  let i=0
  const gpt=await fetchBills('gpt',{project:'proj_test'},now,{key:'fake',fetchFn:async (url,opts)=>{
    assert.equal(new URL(url).host,'api.openai.com')
    assert.equal(new URL(url).searchParams.get('project_ids'),'proj_test')
    assert.equal(opts.redirect,'error')
    if(i)assert.equal(new URL(url).searchParams.get('page'),'next')
    return Response.json({has_more:!i,next_page:i?null:'next',data:[{start_time:start/1000,end_time:end/1000,results:[{amount:{value:i++?-.5:2,currency:'usd'}}]}]})
  }})
  const claude=await fetchBills('claude',{},now,{key:'fake',fetchFn:async(url,o)=>{
    assert.equal(new URL(url).host,'api.anthropic.com')
    assert.equal(o.headers['x-api-key'],'fake')
    return Response.json({data:[{starting_at:new Date(start).toISOString(),ending_at:new Date(end).toISOString(),cost:{amount:'123.5',currency:'USD'}}]})
  }})
  assert.equal(claude.days['2026-12-20'].usd,1.235)
  const blocks=billBlocks({gpt,claude},{claude:[],gpt:[{t:end-1,usd:1},{t:end,usd:55}]})
  assert.deepEqual(blocks[1].rows.find(r=>r[1]==='OpenAI').slice(3),['1.5000','1.0000','0.5000'])
  assert.ok(!JSON.stringify(blocks).includes('fake'))
})
test('FR-28：BigQuery 限定專案、服務、日期、掃描上限，拒絕錯表、部分回覆、無效匯率',async()=>{
  let calls=0
  const row={f:['2026-12-20','TWD','48','1.5','0'].map(v=>({v}))}
  const opts={token:async()=>'test',fetchFn:async(url,o)=>{
    calls++
    assert.equal(new URL(url).host,'bigquery.googleapis.com')
    const b=JSON.parse(o.body)
    assert.equal(b.maximumBytesBilled,'104857600')
    assert.match(b.query,/UNNEST\(credits\)/)
    assert.deepEqual(b.queryParameters.slice(0,2).map(x=>x.parameterValue.value),['test-project','ABCD-9876-ABCD'])
    return Response.json({jobComplete:true,totalRows:'1',rows:[row]})
  }}
  assert.equal((await fetchBills('gemini',config,now,opts)).days['2026-12-20'].local,48)
  await assert.rejects(fetchBills('gemini',{...config,table:config.table+';'},now,opts))
  assert.equal(calls,1)
  row.f[4].v='1'
  await assert.rejects(fetchBills('gemini',config,now,opts))
  await assert.rejects(fetchBills('gemini',config,now,{...opts,fetchFn:async()=>Response.json({jobComplete:false})}))
})
test('FR-28：未啟用不查帳，重複刷新只查一次，失敗保留舊帳，關閉清除',async t=>{
  const dir=temp(t),file=path.join(dir,'billing-sync.json')
  let calls=0
  const opts={enabled:true,query:async()=>{if(calls++)throw Error('隱私');return {at:now,start,end,days:{}}}}
  assert.deepEqual(billingSnapshot(dir,now,opts),{})
  fs.writeFileSync(file,JSON.stringify({gemini:config}))
  assert.ok(billingSnapshot(dir,now,opts).gemini.busy)
  billingSnapshot(dir,now,opts)
  await new Promise(setImmediate)
  assert.equal(billingSnapshot(dir,now,opts).gemini.at,now)
  assert.equal(calls,1)
  billingSnapshot(dir,now+86400000,opts)
  await new Promise(setImmediate)
  const result=billingSnapshot(dir,now+86400001,opts)
  assert.ok(result.gemini.error && result.gemini.at===now && !JSON.stringify(result).includes('隱私'))
  fs.writeFileSync(file,'{}')
  assert.deepEqual(billingSnapshot(dir,now,opts),{})
})

test('FR-28：未知單價保留輸入用量，不套別的模型價格，缺報也不算零元',async t=>{
  const dir=temp(t)
  for(const id of ['gpt','gemini','claude'])fs.writeFileSync(path.join(dir,id+'-usage.jsonl'),JSON.stringify({at:now-1000,in:500,cached:10,out:100,model:id+'-other'})+'\n')
  const d=await panel.data({bridgeDir:dir,now:()=>now},{live:false,fxLive:false,dshUsageFile:path.join(dir,'missing')})
  for(const id of ['gpt','gemini','claude']){
    const row=d.blocks[1].series[id].days.at(-1)
    assert.equal(row.input,500)
    assert.equal(row.v,null)
    assert.equal(row.missing,1)
  }
  assert.ok(d.summary.filter(r=>/Gemini 今天|GPT 今天|Claude 本期/.test(r.label)).every(r=>r.value.includes('—')))
})

test('FR-28：舊架構規劃和工具跨腦時，DeepSeek 僅計自己實際回答的請求',async()=>{
  const {classicUsage}=await import('../dsh-bridge/lib/mind.js')
  const {byDay}=await import('../workbench/modules/usage.js')
  const gpt={model:'gpt-6.3-astra',prompt_tokens:500,completion_tokens:50}
  const ds={prompt_tokens:60,prompt_cache_miss_tokens:40,prompt_cache_hit_tokens:20,completion_tokens:4}
  for(const [first,second] of [[gpt,ds],[ds,gpt]]){
    const usage=classicUsage(first,[second])
    const totals=byDay([{time:now,type:'assistant/message',data:{usage}}]).get('2026-12-21')
    assert.deepEqual([totals.calls,totals.input,totals.cached,totals.output],[1,40,20,4])
    assert.deepEqual([usage.inputTokens,usage.cacheReadTokens,usage.outputTokens],[540,20,54])
  }
})

test('FR-28：對帳登入資料和雲端命令不供對話工具取用',async()=>{
  const {SHELL,blockedCommand}=await import('../dsh-bridge/lib/shell.js')
  for(const p of ['mock/application_default_credentials.json','mock/gcloud/configurations/config_default','mock/credentials.db','mock/access_tokens.db']){
    assert.ok(SHELL.secret.test(p),p)
    assert.ok(blockedCommand('cat '+p),p)
  }
  assert.ok(blockedCommand('gcloud version'))
  assert.ok(blockedCommand('gcloud.cmd version'))
  assert.equal(blockedCommand('cat notes.txt'),'')
})

test('FR-28：部分缺報保留已知費用和估計餘額並標記，對帳不計差額',async t=>{
  const dir=temp(t)
  for(const id of ['gemini','claude','gpt']){
    const rows=[{at:now-500,in:1e6},{at:now-400,missing:true}]
    fs.writeFileSync(path.join(dir,id+'-usage.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
  }
  fs.writeFileSync(path.join(dir,'gemini-balance.json'),JSON.stringify({at:now-1000,twd:100}))
  const data=await panel.data({bridgeDir:dir,now:()=>now},{live:false,fxLive:false,dshUsageFile:path.join(dir,'missing')})
  for(const label of ['Gemini 今天花費','Gemini 餘額','Claude 本期','GPT 今天估算']){
    assert.match(data.summary.find(r=>r.label===label).value,/\d.*不全/,label)
  }
  const gpt={start,end,days:{'2026-12-20':{usd:2}}}
  const missing={t:start,missing:true}
  assert.deepEqual(billBlocks({gpt},{gpt:[missing]})[1].rows[0].slice(4),['—','—'])
  assert.deepEqual(billBlocks({gpt},{gpt:[missing,{t:start,usd:1}]})[1].rows[0].slice(4),['1.0000（不全）','—'])
})
