
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { recordFeeling, feelSeries } from '../dsh-bridge/lib/feel.js'
import status from '../workbench/modules/status.js'
import { compareOrder, comparisonRow } from '../workbench/rsi-trial.js'

const now = Date.parse('2026-12-20T08:21:30Z')
const html = fs.readFileSync(new URL('../workbench/page.html',import.meta.url),'utf8')

test('FR-28：只填刻度和被濾去的自述保留合法分數，隔日重寫仍分版，首頁用上次有文字的時間',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-feeling-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'feel-log.jsonl')
  fs.writeFileSync(file,JSON.stringify({at:now-2000,channel:'group',src:'self',brain:'甲',text:'放鬆',p:0,e:1})+'\n')
  let called=0
  const options={dir,channel:'group',names:['小藍'],brain:'甲',happened:'甲：公車來了',ask:async()=>{called++}}
  const cases=[{feel:'小藍來了',energy:0,pleasure:1},{feel:'公車來了',energy:2,pleasure:-3},{energy:1},{feel:'有8個',energy:3}]
  for(const [i,args] of cases.entries()) await recordFeeling({...options,args,now:()=>now+i})
  assert.equal(called,0)
  const ctx={bridgeDir:dir,now:()=>now+10,readTail:()=>[],readJson:()=>({})}
  const page=await status.data(ctx,{procs:async()=>[],gpu:async()=>null,groupDir:'',feel:()=>null})
  assert.equal(page.summary.find(x=>x.label==='心情').value,'放鬆')
  assert.equal(page.blocks.find(x=>x.type==='feeling').rows.at(-1).at,now-2000)
  await recordFeeling({...options,args:{feel:'好奇'},now:()=>now+86400000})
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/小藍|公車|有8個/)
  assert.deepEqual(feelSeries(dir,now+86400000).map(r=>[r.scale,r.text,r.p,r.e]),[
    [undefined,'放鬆',0,1],[2,'',1,0],[2,'',null,2],[2,'',null,1],[2,'好奇',null,null]])
})

test('FR-28：自述分版，估計與缺字不進詞雲。精神一檔達 95% 就用筆數說明，未填不算一般',()=>{
  const code=html.slice(html.indexOf('function feelingSummary('),html.indexOf('function feelingView('))
  const summarize=vm.runInNewContext(code+'\nfeelingSummary')
  const rows=Array.from({length:20},(_,i)=>({src:'self',scale:2,text:i===0?'好奇':'平靜',e:i===0?2:1}))
  rows.push({src:'side',text:'估計',e:0},{src:'self',scale:2,text:'',e:null},{src:'self',text:'較早',e:0})
  const s=summarize(rows,2)
  assert.equal(s.words.length,20)
  assert.equal(s.unique,2)
  assert.equal(s.repeats,18)
  assert.equal(s.top,20)
  assert.equal(s.side.length,1)
  assert.equal(s.energy.length,20)
  assert.match(s.concentrated,/20 筆.*19 筆.*一般/)
  assert.equal(summarize([...rows,{src:'self',scale:2,text:'害羞',e:0}],2).concentrated,'')
  assert.equal(summarize(rows,1).words.length,1)
  assert.equal(summarize([],2).concentrated,'')
})

const room='qq:1'

function trial() {
  const rounds=[],outbox=[],rows=[],receipts=[]
  for(let i=0;i<20;i++) {
    const at=now-(50-i)*60000,id='b'+i,iso=new Date(at).toISOString()
    const w={model:'甲',delivered:true,mix:{room:2},rsi:{},text:'本群真人 「一句」→「甲'+i+'」\n本群真人 「兩句」→「乙'+i+'」'}
    rounds.push({where:'group',at,batches:[id],writes:[{rewrite:true,text:'不列入的草稿'},w]})
    const lines=i===16?['回覆內容','第1句！']:[i===17?'嗯':i===18?'回覆內容第1句':'回覆內容第'+i+'句']
    for(const [index,text] of lines.entries()){
      const time=index?new Date(at+200).toISOString():iso
      outbox.push({room,replyBatch:id,replyPart:index+1,text,at:time})
      rows.push({room,mine:true,at:time,text})
      receipts.push({id,part:index+1,state:i===18?'retry':'accepted',at:at+500+index*200})
    }
  }
  return {rounds,outbox,rows,receipts,room,now}
}

test('FR-28、FR-38：實答整批計次，前十六批、短答、未送達、他群和改稿分開，離線對照不改原稿',()=>{
  const input=trial()
  input.rows.push({...input.rows[1],room:'qq:2',text:'回覆內容第19句'})
  const original=JSON.stringify(input)
  const stats=compareOrder(input).get('甲')
  assert.deepEqual([stats.answers.total,stats.answers.repeat,stats.answers.short,stats.answers.early],[2,1,1,16])
  const view=comparisonRow({scope:'屋',model:'甲'},stats)
  assert.match(view.more,/實答重複.*1\/2/)
  assert.match(view.more,/95%/)
  assert.doesNotMatch(view.more,/回覆內容|不列入的草稿/)
  assert.equal(JSON.stringify(input),original)
  assert.match(comparisonRow({scope:'屋',model:'乙'}).more,/實答重複.*無資料/)
})

test('FR-28：現行稿兩組差距的區間跨零，不能報達觀察門檻',()=>{
  const stats=compareOrder(trial()).get('甲')
  Object.assign(stats.keep,{observed:68,either:14})
  Object.assign(stats.swap,{observed:68,either:21})
  const row=comparisonRow({scope:'屋',model:'甲'},stats)
  assert.doesNotMatch(row.cells.at(-1),/達觀察門檻/)
  assert.match(row.more,/不足以判定/)
  assert.match(row.more,/候選未交付/)
})

test('FR-38：規劃在原來一次呼叫就能只填精力，零分保留，三個心情欄都可省略',async t=>{
  const {maiRound}=await import('../dsh-bridge/lib/mai.js')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-scale-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const calls=[],observed=[]
  await maiRound({sid:'test',kind:'user',dir,now:()=>now,group:false,text:'天快亮了',heard:'天快亮了',inbox:[],
    tools:new Map(),emit:()=>{},chatLines:()=>'',observeMood:r=>observed.push(r),ask:async body=>{
      calls.push(body)
      return {message:{tool_calls:[{id:'1',type:'function',function:{name:'wait',arguments:'{"energy":0}'}}]}}
    }})
  assert.equal(calls.length,1)
  assert.equal(observed.length,1)
  assert.equal(observed[0].args.energy,0)
  const params=calls[0].tools.find(x=>x.function.name==='wait').function.parameters
  for(const k of ['feel','pleasure','energy']){
    assert.ok(!params.required?.includes(k))
    assert.match(params.properties[k].description,/可省略/)
  }
  assert.match(params.properties.energy.description,/0 沒精神.*1 一般.*2 充沛/)
  assert.match(params.properties.pleasure.description,/-2 很不愉快.*0 平常.*2 很愉快/)
})

test('FR-28：只有第二段、未全入列、少回執的實答不能算整批',()=>{
  for (const situation of ['缺第一段','少入列','缺結算','漏回執']) {
    const input=trial()
    const id='b16'
    input.queued=input.rounds.map(r=>({id:r.batches[0],total:r.batches[0]===id?2:1,queued:r.batches[0]===id?2:1}))
    if(situation==='缺第一段') {
      input.outbox=input.outbox.filter(x=>x.replyBatch!==id||x.replyPart===2)
      input.queued[16].total=input.queued[16].queued=1
    }
    if(situation==='少入列') input.queued[16].total=3
    if(situation==='缺結算') input.queued.splice(16,1)
    if(situation==='漏回執') input.receipts=input.receipts.filter(x=>x.id!==id||x.part===2)
    assert.equal(compareOrder(input).get('甲').answers.total,1,situation)
  }
})

test('FR-28：表情變體與零寬連接符不算文字，相差恰好十個百分點也能達觀察門檻',()=>{
  const input=trial()
  for (const r of [...input.outbox,...input.rows]) {
    if (r.text==='嗯') r.text='❤️❤️❤️❤️👨‍👩‍👦'
    if (r.text==='回覆內容第19句') r.text='回覆內容第2句❤️'
  }
  const d=compareOrder(input).get('甲')
  assert.equal(d.answers.short,1)
  assert.equal(d.answers.repeat,2)
  Object.assign(d.keep,{observed:200,either:40})
  Object.assign(d.swap,{observed:200,either:60})
  assert.equal(comparisonRow({scope:'屋',model:'甲'},d).cells.at(-1),'差距達觀察門檻')
})

test('FR-28：首頁心情線跟隨所顯示的文字、場合及版本，沒填愉快刻度就不畫',()=>{
  const code=html.slice(html.indexOf('function cardFeelings('),html.indexOf('const moodCard ='))
  const pick=vm.runInNewContext(code+'\ncardFeelings')
  const dm={channel:'dm',src:'self',p:1,at:now-2000,text:'開心'}
  const latest={channel:'group',src:'self',scale:2,p:null,e:2,at:now-1000,text:''}
  const rows=[dm,{...dm,channel:'group'},latest]
  assert.deepEqual(pick(rows,dm),[dm])
  assert.deepEqual(pick(rows,latest),[])
  assert.deepEqual(pick(rows,{...dm,scale:2}),[])
})
