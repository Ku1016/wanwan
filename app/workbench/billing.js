
import fs from 'node:fs'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {BRIDGE_DIR} from '../dsh-bridge/lib/paths.js'

const day=86400000
const names={gemini:'Gemini',gpt:'OpenAI',claude:'Anthropic'}
const cache=new Map()

const date=t=>new Date(t).toISOString().slice(0,10)

function amount(value) {
  if (!['number','string'].includes(typeof value) || !String(value).trim() || !Number.isFinite(Number(value))) throw Error()
  return Number(value)
}


async function googleToken() {
  const windows=process.platform==='win32'
  const args=['auth','application-default','print-access-token']
  const {stdout}=await promisify(execFile)(windows?'cmd.exe':'gcloud',windows?['/d','/c','gcloud.cmd',...args]:args,
    {windowsHide:true,timeout:12000,maxBuffer:16384})
  return stdout.trim()
}


async function googleBills(c,start,end,request,token) {
  const id=/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
  if (!id.test(c.project||'') || !id.test(c.apiProject||'') ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]\.[a-zA-Z0-9_]+\.gcp_billing_export_v1_[A-Za-z0-9_]+$/.test(c.table||'') ||
      !/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c.serviceId||'') || !/^[A-Za-z0-9-]{2,32}$/.test(c.location||'')) throw Error()
  const query=`SELECT FORMAT_DATE('%F',DATE(usage_start_time)) AS day, currency,
    SUM(net) AS total, SUM(SAFE_DIVIDE(net,currency_conversion_rate)) AS usd,
    COUNTIF(currency_conversion_rate IS NULL OR currency_conversion_rate<=0) AS invalid
    FROM (SELECT usage_start_time, currency, currency_conversion_rate,
      CAST(cost AS NUMERIC)+IFNULL((SELECT SUM(CAST(cr.amount AS NUMERIC)) FROM UNNEST(credits) cr),0) AS net
      FROM \`${c.table}\`
      WHERE project.id=@project AND service.id=@service AND cost_type='regular'
        AND usage_start_time>=@start AND usage_start_time<@end)
    GROUP BY day,currency ORDER BY day`
  
  const param=(name,value,type='STRING')=>({name,parameterType:{type},parameterValue:{value}})
  const key=await token()
  if (!key) throw Error()
  const data=await request('https://bigquery.googleapis.com/bigquery/v2/projects/'+c.project+'/queries',{
    method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},
    body:JSON.stringify({query,useLegacySql:false,location:c.location,maximumBytesBilled:'104857600',timeoutMs:12000,
      parameterMode:'NAMED',queryParameters:[param('project',c.apiProject),param('service',c.serviceId),
        param('start',new Date(start).toISOString(),'TIMESTAMP'),param('end',new Date(end).toISOString(),'TIMESTAMP')]})
  })
  if (!data.jobComplete || data.pageToken || data.errors?.length || Number(data.totalRows)!==(data.rows??[]).length) throw Error()
  const days={}
  for (const row of data.rows??[]) {
    const [d,currency,sum,usd,invalid]=row.f.map(cell=>cell.v)
    const t=Date.parse(d)
    if (!(t>=start && t<end) || date(t)!==d || days[d] || !/^[A-Z]{3}$/.test(currency) || amount(invalid)!==0) throw Error()
    days[d]={usd:amount(usd),local:amount(sum),currency}
  }
  return days
}


async function adminBills(id,c,start,end,request,key) {
  const open=id==='gpt'
  const url=new URL(open?'https://api.openai.com/v1/organization/costs':'https://api.anthropic.com/v1/organizations/analytics/cost')
  const params=open?{start_time:start/1000,end_time:end/1000,bucket_width:'1d',limit:14}
    :{starting_at:new Date(start).toISOString(),ending_at:new Date(end).toISOString(),time_bucket_width:'1d',limit:100}
  if (open && c.project) params.project_ids=c.project
  if (!open && c.workspace) params['workspace_ids[]']=c.workspace
  url.search=new URLSearchParams(params)
  const headers=open?{authorization:'Bearer '+key}:{'x-api-key':key,'anthropic-version':'2026-10-21','anthropic-beta':'analytics-usage-cost-2026-08-24'}
  const days={}
  for (let i=0;i<10;i++) {
    const page=await request(url.href,{headers})
    for (const row of page.data) {
      const t=open?row.start_time*1000:Date.parse(row.starting_at)
      const until=open?row.end_time*1000:Date.parse(row.ending_at)
      if (!(t>=start && t<end && t%day===0 && until===t+day)) throw Error()
      for (const a of open?row.results.map(r=>r.amount):[row.cost]) {
        if (String(a.currency).toUpperCase()!=='USD') throw Error()
        const d=days[date(t)]??={usd:0}
        d.usd+=open?amount(a.value):amount(a.amount)/100
      }
    }
    if (!page.has_more && !page.next_page) return days
    if (!page.next_page || page.next_page===url.searchParams.get('page')) throw Error()
    url.searchParams.set('page',page.next_page)
  }
  throw Error()
}


export async function fetchBills(id,c,now,{fetchFn=fetch,token=googleToken,key}={}) {
  const end=Math.floor(now/day)*day,start=end-14*day
  
  const request=async (url,options)=>{
    const r=await fetchFn(url,{...options,redirect:'error',signal:AbortSignal.timeout(18000)})
    if (!r.ok) throw Error()
    return r.json()
  }
  if (id!=='gemini' && !key) throw Error()
  const days=id==='gemini'?await googleBills(c,start,end,request,token):await adminBills(id,c,start,end,request,key)
  return {start,end,at:now,days}
}


export function billingSnapshot(dir,now,{enabled=dir===BRIDGE_DIR&&!process.env.NODE_TEST_CONTEXT,query=fetchBills}={}) {
  if (!enabled) return {}
  let config={}
  const file=path.join(dir,'billing-sync.json')
  try { config=JSON.parse(fs.readFileSync(file,'utf8')) } catch (e) {
    if (e.code!=='ENOENT') return {error:true}
  }
  const out={}
  for (const id of Object.keys(names)) {
    const c=config?.[id],k=file+':'+id
    if (c?.enabled!==true) { cache.delete(k); continue }
    try {
      const auth=id==='gemini'?null:path.join(dir,id==='gpt'?'openai-admin.key':'anthropic-admin.key')
      const scope=JSON.stringify([c,auth&&fs.statSync(auth).mtimeMs])
      let state=cache.get(k)
      if (state?.scope!==scope) { state={scope,next:0};cache.set(k,state) }
      if (!state.busy && now>=state.next) {
        const key=auth?fs.readFileSync(auth,'utf8').trim():null
        state.next=now+6*3600000
        state.busy=query(id,c,now,{key}).then(result=>{state.result=result; state.error=false})
          .catch(()=>{state.error=true}).finally(()=>{state.busy=null})
      }
      out[id]={...state.result,busy:Boolean(state.busy),error:Boolean(state.error),
        scope:id==='gemini'?'專案及服務':id==='gpt'&&c.project?'專案':id==='claude'&&c.workspace?'工作區':'整個組織'}
    } catch { cache.delete(k);out[id]={error:true} }
  }
  return out
}


export function billBlocks(snapshot,ledgers) {
  const notes=[],rows=[]
  for (const [id,label] of Object.entries(names)) {
    const s=snapshot[id]
    const status=!s?'未啟用':s.error?'未能同步，請檢查權限和設定':s.busy?'查詢中':!Object.keys(s.days??{}).length?'這段期間沒有帳單資料':'已同步'
    notes.push(label+'　'+status+(s?.at?' · '+s.scope+' · '+new Date(s.at).toISOString().slice(0,16).replace('T',' ')+' UTC':''))
    if (!s?.days) continue
    const sums={}
    for (const r of ledgers[id]) if (r.t>=s.start && r.t<s.end) {
      const d=sums[date(r.t)]??={usd:0,known:false}
      if (r.missing) d.partial=true
      else { d.usd+=r.usd; d.known=true }
    }
    for (let t=s.end-day;t>=s.start;t-=day) {
      const d=date(t),a=s.days[d],b=sums[d]
      if (!a && !b) continue
      rows.push([d,label,a?.currency && a.currency!=='USD'?a.currency+' '+a.local.toFixed(4):'—',
        a?a.usd.toFixed(4):'—',b?.known?b.usd.toFixed(4)+(b.partial?'（不全）':''):'—',a && b && !b.partial?(a.usd-b.usd).toFixed(4):'—'])
    }
  }
  return [{type:'text',title:'官方費用對照',text:[snapshot.error?'無法讀取 billing-sync.json。':'最近 14 個完整 UTC 日，台灣時間早上 8 點換日。網站可能延後入帳，範圍也可能含其他程式。',...notes,
    'Google Cloud 匯出含折抵，可能延後一天以上。這裡不查預付餘額。差額按官方減本機，缺資料顯示 —。'].join('\n')},
    ...(rows.length?[{type:'table',title:'帳單與估算',head:['UTC 日期','來源','帳單原幣','官方 USD','本機 USD','差額 USD'],rows}]:[])]
}
