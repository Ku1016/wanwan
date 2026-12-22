
import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createGroupSamples } from '../dsh-bridge/lib/room-pairs.js'
import { isQQGroup } from '../dsh-bridge/lib/paths.js'
import { twReady } from '../dsh-bridge/lib/tw.js'
await twReady

const room='qq:123'
const file=path.join(tmpdir(),'qq-variety-'+process.pid+'-fixture.json')


function history() {
  const rows=[]
  const add=(speaker,text,flags={})=>{
    const r={room,uid:'qq:'+speaker,speaker,text,no:rows.length+1,at:new Date(Date.now()-3600000+rows.length*1000).toISOString(),...flags}
    rows.push(r)
    return r
  }
  const quote=(name,r,text,flags)=>add(name,'（回覆 '+r.speaker+'那則「'+r.text.split('\n').at(-1)+'」）\n'+text,flags)
  const duo=(cue,style,name='小乙')=>quote(name,add('小甲',cue),style)
  const finish=()=>{for(let i=0;i<20;i++)add('丙丙','剛剛有人講話'+i);return rows}
  return {add,quote,duo,finish,rows}
}


function picker() {
  let off=false
  const select=createGroupSamples({isOn:k=>k!=='mech:qqrsi'||!off,noLearn:()=>false,onlyRoom:isQQGroup,file})
  return async (rows,words='下班回家',{skip=false,id=room,round=[]}={})=>{
    off=skip
    const selection={}, rsi={}
    const lines=await select(id,words,[],'',{rows,words,selection,rsi,round,model:'offline'})
    assert.ok(!selection.錯誤)
    return {lines,selection,rsi}
  }
}

test('FR-28：本群口氣八輪內不重用同一句，同輪追加不消耗輪數，別群各算各的',async()=>{
  const h=history(), pick=picker()
  h.duo('記得帶傘','雨傘在車上')
  const rows=h.finish(), round=[]
  assert.equal((await pick(rows,undefined,{round})).lines.length,1)
  for(let n=0;n<3;n++)assert.deepEqual((await pick(rows,undefined,{round})).lines,[])
  assert.equal((await pick(rows.map(r=>({...r,room:'qq:456'})),undefined,{id:'qq:456'})).lines.length,1)
  for(let n=1;n<=8;n++)assert.deepEqual((await pick(rows)).lines,[],'第 '+n+' 輪')
  assert.equal((await pick(rows)).lines.length,1)
  const old=picker()
  for(let n=0;n<=4;n++)assert.equal((await old(rows,undefined,{skip:true})).lines.length,n%4===0?1:0)
})

test('FR-28：比節奏前先讓較少出現的合格回話有機會，示範不足不從外群補',async()=>{
  const h=history(), pick=picker()
  const letters=[...'春夏秋冬東西南北松竹梅蘭杏桃梨李山河海雲']
  for(const [i,l] of letters.entries())h.duo(l+'天出發去玩',l+(i<19?'天去看海':'端藏了一整座沒開門的遊樂園'),'同學'+l)
  const rows=h.finish(),seen=new Set()
  for(let i=0;i<10;i++){
    const {lines}=await pick(rows)
    assert.equal(lines.length,2)
    for(const l of lines)seen.add(l)
  }
  assert.equal(seen.size,20)
})

test('FR-28：擴大口氣示範只收完整的本群真人引文，超長、網址、名片、其他群、AI 與無帳號都不補',async()=>{
  const h=history(),cue='今天下課突然想吃巷子口的雞蛋糕',answer='雞蛋糕可能已經搭末班車回家了'
  const src=h.add('小甲',cue)
  h.quote('小乙',src,answer)
  h.quote('小丙',src,'小甲說那個店已經搬走了')
  h.quote('小丁',src,'我想買兩袋https://example.com')
  h.quote('小戊',src,answer+'但也有可能還在車站')
  h.quote('小雨',src,'雞蛋糕竟然自己跑走了')
  h.quote('阿亮',src,'這話只能留在另一個群',{room:'qq:888'})
  h.quote('阿白',src,'還有一盒沒有人領走',{uid:''})
  h.duo(cue+'我得趕快出門才行','到了以後跟我說一聲')
  const rows=h.finish()
  assert.deepEqual((await picker()(rows)).lines,['「'+cue+'」→「'+answer+'」'])
  assert.deepEqual((await picker()(rows,undefined,{skip:true})).lines,[])
  assert.deepEqual((await picker()(rows.filter(r=>r!==src))).lines,[])
})

test('FR-28、FR-38：辨識物品代人背鍋和同字換義，只在玩笑時優先一組真的有人接下去的接話',async()=>{
  const h=history()
  h.quote('丙丙',h.duo('今天又加班','月亮也要打卡'),'打完卡還能領夜班費')
  const rows=h.finish()
  for(const words of ['我的茶杯替我背鍋了','那是水杯成精了','買菜買的什麼，傲嬌菜？','笑死']){
    const {lines,selection,rsi}=await picker()(rows,words)
    assert.equal(selection.接續候選,1,words)
    assert.equal(selection.接續優先,1,words)
    assert.ok(rsi.selected.has(lines[0]))
    assert.match(lines[0],/月亮也要打卡/)
  }
  for(const words of ['充電要充多久','鍵盤的電池沒電了','我幫同事背鍋了','別鬧 水杯成精了','水杯成精了怎麼辦','認真問水杯成精了嗎','充電充的是什麼電池？']) {
    assert.equal((await picker()(rows,words)).selection.接續優先,0,words)
  }
})

test('FR-28：共同開場、只轉述、沒有新意思、AI 接話都不列成真人接續',async()=>{
  for(const [b,c,flags] of [['說明這手很難贏','說明今天要早睡'],['月亮也要打卡','打完卡哈哈'],['月亮也要打卡','打完卡還能領夜班費',{bot:true}],
    ['月亮也要打卡','打完卡還能領夜班費',{room:'qq:456'}],['月亮也要打卡','打完卡你說錯了']]){
    const h=history()
    h.quote('小丙',h.duo('今天又加班',b),c,flags)
    const {selection}=await picker()(h.finish(),'笑死')
    assert.equal(selection.接續候選,0,c)
    assert.equal(selection.接續優先,0,c)
  }
})

test('FR-28：近八句反覆反問或反駁才避開同類示範，普通問題和單獨半邊括號都能留',async()=>{
  for(const [mine,avoid] of [[['誰說我忘了','我才沒有遲到'],'哪有這種事'],[['這不就是昨天那個嗎','不然呢'],'難道還要等到明年嗎']]){
    const h=history()
    h.duo('天氣好熱','小狗要吹冷氣（')
    h.duo('大家準備了嗎',avoid,'小丁')
    const rows=h.finish()
    for(const text of ['等我一下（','有點想睡（',mine[0]])h.add('你',text,{mine:true})
    assert.equal((await picker()(rows)).lines.length,2)
    h.add('你',mine[1],{mine:true})
    assert.deepEqual((await picker()(rows)).lines,['「天氣好熱」→「小狗要吹冷氣（」'])
    for(let i=0;i<8;i++)h.add('你','過了一會兒'+i,{mine:true})
    assert.equal((await picker()(rows)).lines.length,2)
  }
})

test('FR-28：日常詢問品項、認真求助和明確糾正，不因句型重複就優先接梗',async()=>{
  const h=history()
  h.quote('小丙',h.duo('早上去散步','月亮也要打卡'),'打卡別忘了領工資')
  const rows=h.finish()
  for(const words of ['喝水喝的什麼，檸檬水？','泡茶泡的什麼，烏龍茶？','求救啊 鬧鐘罷工了','幫我看一下 電腦罷工了','你理解錯了 杯子成精了','別開玩笑 茶杯也替我背鍋']){
    const {selection}=await picker()(rows,words)
    assert.equal(selection.接續優先,0,words)
  }
})

test('FR-38：真的在詢問和玩笑反問不同，停學、同題重排與每輪額度仍維持原樣',async()=>{
  const h=history()
  h.duo('想換地方吃午餐','圖書館隔壁有開門嗎')
  h.duo('等一下放學去哪玩','那你不覺得比較好嗎','同學乙')
  const rows=h.finish()
  for(const text of ['難道有別的嗎','不然呢'])h.add('你',text,{mine:true})
  const select=createGroupSamples({isOn:()=>true,noLearn:()=>false,onlyRoom:isQQGroup,file})
  const cfg={model:'offline',rows,words:'外面下著大雨',round:[]}
  assert.deepEqual(await select(room,'',[],'',cfg),['「想換地方吃午餐」→「圖書館隔壁有開門嗎」'])
  const off=createGroupSamples({isOn:()=>true,noLearn:()=>true,onlyRoom:isQQGroup,file})
  assert.deepEqual(await off(room,'',['別的群'],'',{...cfg,round:[]}),[])
  const subject='今天等一下放學去哪玩'
  const rank=(_,docs)=>docs.map(()=>0)
  const ranked=createGroupSamples({isOn:()=>true,noLearn:()=>false,onlyRoom:isQQGroup,file,rank})
  const selection={}
  assert.deepEqual(await ranked(room,subject,[],'',{...cfg,model:'gemini-3.6-flash',words:subject,round:[],selection}),[])
  assert.ok(selection.低分>0)
})

test('FR-28、FR-38：先核對整串才輪替，另記暫避反問與反駁的候選次數，只有數字',async()=>{
  const h=history(),pick=picker()
  h.quote('同學丙',h.duo('田野空空的','月亮也要打卡'),'打完卡記得吃午餐')
  h.duo('今天很晚了','哪有這種事情','小馬')
  h.add('你','誰說我生氣了',{mine:true})
  h.add('你','我才沒有生氣',{mine:true})
  const rows=h.finish()
  const first=await pick(rows,'笑死')
  assert.equal(first.selection.接續優先,1)
  assert.equal(first.rsi.metrics.反問反駁,1)
  const again=await pick(rows,'笑死')
  assert.equal(again.selection.接續候選,1)
  assert.equal(again.selection.接續優先,0)
  assert.equal(again.rsi.metrics.輪替避重,2)
  assert.deepEqual(again.lines,[])
  assert.ok(Object.values(again.rsi.metrics).every(Number.isSafeInteger))
})

test('FR-28、FR-38：梗句與誇張反轉只優先本群有人接續的真人句，排除認真提問與糾正',async()=>{
  const h=history()
  h.quote('丙丙',h.duo('今天又加班','月亮也要打卡'),'打完卡還能領夜班費')
  const rows=h.finish()
  for(const words of ['這是典中典','人類的本質就是複讀機','討厭'.repeat(24)+'你這個笨蛋，明明就很關心我，'+'喜歡'.repeat(8)]){
    const {selection,rsi}=await picker()(rows,words)
    assert.equal(selection.接續優先,1,words)
    assert.equal(rsi.metrics.玩梗線索,1)
  }
  for(const words of ['這段程式的抽象類別','認真問典中典','典中典是什麼意思','別開玩笑，典中典','討厭討厭討厭你，我真的不喜歡這樣']){
    assert.equal((await picker()(rows,words)).selection.接續優先,0,words)
  }
})

test('FR-28：近期跨句首和句中計算口頭禪，同一句只計一次，半邊括號仍可用',async()=>{
  const h=history()
  h.duo('長官又來了','又是典中典啊')
  h.duo('今天又下雨','帶傘就放晴是吧（')
  h.duo('要去哪裡','去找星星（')
  h.add('你','這就典中典，典中典',{mine:true})
  h.add('你','等下還要加班是吧（',{mine:true})
  const a=h.add('你','原來又是典中典喔',{mine:true})
  const b=h.add('你','那行，是吧！',{mine:true})
  const rows=h.finish()
  const {lines,rsi}=await picker()(rows)
  assert.equal(rsi.metrics.口頭禪避重,2)
  assert.deepEqual(lines,['「要去哪裡」→「去找星星（」'])
  const other=await picker()(rows.filter(r=>r!==a&&r!==b))
  assert.equal(other.rsi.metrics.口頭禪避重,0)
  assert.doesNotMatch(JSON.stringify(rsi.metrics),/典中典|是吧/)
})

test('FR-28、FR-38：同段鋪陳反轉後分行表達，不能只因討厭或不喜歡就當梗',async()=>{
  const h=history()
  h.quote('丙丙',h.duo('今天又加班','月亮也要打卡'),'打完卡還能領夜班費')
  const rows=h.finish()
  const turn='討厭討厭討厭，又要早起了。\n沒想到你準備了早餐，喜歡你啦。\n笨蛋，還是很喜歡你。'
  assert.equal((await picker()(rows,turn)).selection.接續優先,1)
  for(const words of [turn.replaceAll('喜歡','不喜歡'),turn.replace('笨蛋','同事'),turn+'別開玩笑']){
    assert.equal((await picker()(rows,words)).selection.接續優先,0,words)
  }
})

test('FR-28、FR-38：沒有示範可選也把反覆口頭禪放進既有四格，不混別群、引文、語音和未來發言',async()=>{
  const {qqUsed}=await import('../dsh-bridge/lib/qq-rsi.js')
  const h=history(), used=['第一','第二','第三','第四','是吧']
  h.add('你','這就典中典！',{mine:true})
  h.add('你','（回覆 甲那則「典中典」）\n又開始了是吧（',{mine:true})
  h.add('你','典中典，是吧',{mine:true,room:'qq:2'})
  h.add('你','典中典，是吧',{mine:true,voice:true})
  const next=h.add('你','這才叫典中典，是吧（',{mine:true})
  const rows=h.finish()
  assert.deepEqual(qqUsed(rows,room,used,Date.parse(next.at)),used)
  const got=qqUsed(rows,room,used)
  assert.deepEqual(got.slice(0,4),['典中典','是吧','第一','第二'])
  assert.equal(got.filter(k=>k==='是吧').length,1)
  assert.equal(used[0],'第一')
})

test('FR-28、FR-38：變換前後主題仍辨識她重複的口語句型，無示範也提醒，不把話題或引文當口頭禪',async()=>{
  const {qqUsed}=await import('../dsh-bridge/lib/qq-rsi.js')
  const h=history(),used=['天氣','收藏','明天','昨天']
  h.duo('聽過水星嗎','水星是什麼鬼啦')
  h.duo('猜誰來了','這也太離譜了吧（','乙乙')
  h.duo('中午吃什麼','來碗米粉（','丙丙')
  const say=(text,extra)=>h.add('你',text,{mine:true,...extra})
  say('端盆吃飯是什麼鬼啦 你怎麼想到的')
  say('（回覆 甲那則「什麼鬼啦」）\n我明天要去圖書館')
  say('主角是什麼鬼啦',{room:'qq:5'})
  say('主角是什麼鬼啦',{voice:true})
  say('我明天要去圖書館買書')
  assert.deepEqual(qqUsed(h.rows,room,used),used)
  say('這也太離譜了吧！')
  say('價格太離譜了吧（')
  const last=say('主角是什么鬼啦（笑')
  const rows=h.finish(),hint=qqUsed(rows,room,used)
  assert.ok(hint.slice(0,4).includes('是什麼鬼啦'))
  assert.ok(hint.slice(0,4).includes('太離譜了吧'))
  assert.ok(!qqUsed(rows,room,used,Date.parse(last.at)).includes('是什麼鬼啦'))
  const {lines,rsi}=await picker()(rows)
  assert.deepEqual(lines,['「中午吃什麼」→「來碗米粉（」'])
  assert.equal(rsi.metrics.句型避重,2)
  assert.doesNotMatch(JSON.stringify(rsi.metrics),/什麼鬼|離譜/)
})

test('FR-28：同一句重貼不算換話題重用句型，最早一則離開最近八則後就不再提醒',async()=>{
  const {qqUsed}=await import('../dsh-bridge/lib/qq-rsi.js')
  const rows=[]
  const say=text=>rows.push({text,mine:true,room,at:new Date(1000+rows.length).toISOString()})
  const frames=()=>qqUsed(rows,room,[],10000)
  say('這台車也太誇張了吧')
  say('這台車也太誇張了吧')
  assert.deepEqual(frames(),[])
  say('你家的貓也太誇張了吧（')
  for(const s of ['星星','月亮','雲層','山谷','白天','晚上'])say(s)
  assert.deepEqual(frames(),['也太誇張了吧'])
  say('隔天')
  assert.deepEqual(frames(),[])
})

test('FR-28、FR-38：長的真人續句只作接續證據，不交給寫稿，AI、同文、他群和糾正不採用',async()=>{
  const long='打卡下班的時候記得順便把天上的星星一起帶回家'
  for(const [c,flags,n] of [[long,{},1],[long,{bot:true},0],[long,{room:'qq:2'},0],[long,{voice:true},0],
    [long,{quotedAccount:true},0],[long,{uid:'qq:小乙'},0],['你說錯了打卡下班之後人家根本沒有回家啊',{},0]]){
    const h=history()
    h.quote('小丙',h.duo('今天又加班','月亮也要打卡'),c,flags)
    const {selection,lines}=await picker()(h.finish(),'笑死')
    assert.equal(selection.接續優先,n,JSON.stringify(flags))
    assert.deepEqual(lines,['「今天又加班」→「月亮也要打卡」'])
  }
})

test('FR-28、FR-38：接梗優先已有人接的反轉或擬人，只占一格，普通問事不優先',async()=>{
  const h=history(),pick=picker()
  h.quote('小丙',h.duo('今天的天氣','雲朵很多'),'雲朵很多要帶把傘')
  h.quote('小丁',h.duo('昨天沒睡好','我的鬧鐘竟然在申請加班費','小戊'),'加班費都被棉被吃掉了')
  h.duo('明天去旅行','我出門了','小己')
  h.duo('等會去哪兒','東邊有風','小庚')
  const rows=h.finish()
  const a=await pick(rows,'不是我在玩遊戲，是遊戲在玩我')
  assert.match(a.lines[0],/加班費/)
  assert.equal(a.lines.length,2)
  assert.equal(a.selection.接續優先,1)
  assert.equal(a.rsi.selected.size,1)
  assert.equal((await picker()(rows,'鬧鐘請假了怎麼修')).selection.接續優先,0)
})

test('FR-28：本群真人短答換掉前後角色且被人接續，優先於無關的普通問答，保留輪替',async()=>{
  const h=history()
  h.quote('小丙',h.duo('今天要幹嘛','看看雲朵'),'雲朵今天變成小狗')
  h.quote('小丁',h.duo('今天休假嗎','不是我遛狗，是狗遛我','小戊'),'遛我的那隻還會打卡')
  h.duo('今天去上班','現在出發','小己')
  const rows=h.finish(),pick=picker()
  const a=await pick(rows,'笑死')
  assert.match(a.lines[0],/狗遛我/)
  assert.ok(!(await pick(rows,'笑死')).lines.some(x=>x.includes('狗遛我')))
})

test('FR-28：QQ 同類問句或陳述只借第一格一字的餘裕，仍先守輪替與三人門檻',async()=>{
  const {adaptQQ}=await import('../dsh-bridge/lib/qq-rsi.js')
  
  function trial({ask=true,delta=1,rotate='',few=false}={}){
    const pool=['今晚出門看星','明天有空嗎','今晚回家吃飯','還要等多久呢','路上風景很好','這邊有車嗎']
      .map((cue,i)=>({uid:'qq:'+Math.floor(i/2),cue,style:'星'.repeat(i===0?6:i===1?6+delta:i===2?5:i===3?3:i===4?8:6)}))
    if(!ask)for(const p of pool)p.cue=p.cue.includes('嗎')||p.cue.includes('多久')?'今天看星星':'你也來嗎'
    if(few)pool.splice(4)
    const links=new Map(pool.map(p=>[p,{}])),rotation=new Map([[pool[1],rotate],[pool[5],'略過']])
    const rsi={},stats={}
    const ordered=adaptQQ(pool,{room,rows:[],before:Date.now(),words:ask?'有辦法嗎':'今天放假',links,stats,rsi,rotation})
    return ordered.map(p=>pool.indexOf(p))
  }
  for(const ask of [true,false]){
    assert.deepEqual(trial({ask}),[1,0,2,4,3])
    assert.equal(trial({ask,delta:2})[0],0)
    assert.equal(trial({ask,rotate:'延後'})[0],0)
    assert.equal(trial({ask,rotate:'略過'})[0],0)
    assert.equal(trial({ask,few:true})[0],0)
  }
})

test('FR-28：擴展漢字各算一字，四字回話離六字中位數太遠不會提前',async()=>{
  const {adaptQQ}=await import('../dsh-bridge/lib/qq-rsi.js')
  const pool=['今晚一起回家','𠮷野家𠮷','一起回家吃飯','明天陪你出門'].map((style,i)=>
    ({uid:'qq:'+i,cue:i?'還有車嗎':'今天打烊了',style}))
  const rsi={}
  const ranked=adaptQQ(pool,{room,rows:[],before:Date.now(),words:'要回家嗎',links:new Map(pool.map(p=>[p,{}])),stats:{},rsi,rotation:new Map()})
  assert.equal(rsi.metrics.節奏,6)
  assert.equal(ranked[0],pool[2])
})

test('FR-28、FR-38：重開後同群第一輪避開寄件批號核實的示範，連續八輪、每群只補一次', async () => {
  const h=history()
  h.duo('記得帶傘','雨傘在車上')
  const rows=h.finish(), calls=[]
  const select=createGroupSamples({isOn:()=>true,noLearn:()=>false,onlyRoom:isQQGroup,file,
    seed:id=>{calls.push(id);return [[{key:'雨傘在車上'}]]}})
  const next=()=>select(room,'下班回家',[],'',{rows,words:'下班回家',model:'offline'})
  for(let i=0;i<8;i++)assert.deepEqual(await next(),[])
  assert.deepEqual(await next(),['「記得帶傘」→「雨傘在車上」'])
  assert.deepEqual(calls,[room])
  for(const opt of [{isOn:k=>k!=='mech:qqrsi'},{noLearn:()=>true}]) {
    const disabled=createGroupSamples({isOn:()=>true,noLearn:()=>false,onlyRoom:isQQGroup,file,
      seed:id=>{calls.push(id);return []},...opt})
    await disabled(room,'下班回家',[],'',{rows,words:'下班回家',model:'offline'})
  }
  assert.deepEqual(calls,[room])
})

test('FR-28：輪替只取群號可核對的最近十六輪，不從同名群、未交付稿、普通正文或缺檔還原', async t => {
  const fs=await import('node:fs')
  const {seedGroupSamples}=await import('../src/her.js')
  const dir=fs.mkdtempSync(path.join(tmpdir(),'qq-rotation-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const context=path.join(dir,'rounds.jsonl'), outbox=path.join(dir,'outbox.jsonl')
  const load=()=>seedGroupSamples(room,context,outbox)
  assert.deepEqual(load(),[])
  const draft=s=>({text:'本群真人 「前面那句」→「'+s+'！」',delivered:true,rsi:{},mix:{room:1}})
  const lines=[],sent=[]
  const add=(id,where,writes)=>{
    lines.push({where:'group',place:'同名',batches:[id],writes})
    sent.push({room:where,replyBatch:id})
  }
  for(let i=0;i<17;i++)add('b'+i,room,[draft('本群'+i)])
  add('final',room,[{...draft('第一稿'),delivered:false},draft('最後一稿')])
  sent.push({room,replyBatch:'final'})
  add('else','qq:456',[draft('他群')])
  add('ambiguous',room,[draft('批號有誤')])
  sent.push({room:'qq:456',replyBatch:'ambiguous'})
  add('unsent',room,[{...draft('沒發'),unsent:true}])
  add('fake',room,[{...draft('普通聊天'),mix:{room:0}}])
  add('extra',room,[{...draft('多一行'),text:draft('甲').text+'\n'+draft('乙').text}])
  lines.push({where:'group',place:'同名',batches:['missing'],writes:[draft('沒有寄件')]})
  fs.writeFileSync(context,lines.map(x=>JSON.stringify(x)).join('\n')+'\n{')
  assert.deepEqual(load(),[])
  fs.writeFileSync(outbox,sent.map(x=>JSON.stringify(x)).join('\n')+'\n')
  assert.deepEqual(load(),[...Array.from({length:15},(_,i)=>[{key:'本群'+(i+2)}]),[{key:'最後一稿'}]])
})

test('FR-28：已交付但沒有示範的八輪也消耗避重期，重開後不重新禁用同一句', async () => {
  const { rotationFromRounds } = await import('../dsh-bridge/lib/room-pairs.js')
  const history = Array.from({ length: 9 }, (_, i) => ({
    where:'group', batches:['b'+i], writes:[{ rsi:{}, delivered:true, mix:{room:i ? 0 : 1},
      text:i ? '這批沒有示範' : '本群真人 「記得帶傘」→「雨傘在車上」' }]
  }))
  const sent = history.map(c => ({room, replyBatch:c.batches[0]}))
  const rounds = rotationFromRounds(room,history,sent)
  assert.equal(rounds.length,9)
  assert.deepEqual(rounds.slice(1),Array.from({length:8},()=>[]))
  assert.deepEqual(rounds[0],[{key:'雨傘在車上'}])
})

test('FR-28：重開後先關閉 QQ 學習也不會耗掉第一次恢復輪替的機會', async () => {
  let learn=false, calls=0
  const select=createGroupSamples({isOn:k=>k!=='mech:qqrsi'||learn,noLearn:()=>false,onlyRoom:isQQGroup,file,
    seed:()=>{calls++;return [[{key:'雨傘在車上'}]]}})
  const h=history()
  h.duo('記得帶傘','雨傘在車上')
  const pick=rows=>select(room,'下班回家',[],'',{rows,words:'下班回家',model:'offline'})
  await pick([])
  assert.equal(calls,0)
  learn=true
  assert.deepEqual(await pick(h.finish()),[])
  assert.equal(calls,1)
})

test('FR-28、FR-38：有接梗線索也不取剛用的、外群或 AI 句，重開後寧可少放', async () => {
  const {rotationFromRounds}=await import('../dsh-bridge/lib/room-pairs.js')
  const h=history()
  h.quote('小丙',h.duo('今天又加班','月亮也要打卡'),'打完卡還能領夜班費')
  h.duo('下班要吃飯','冰箱還有晚餐','小雨')
  h.quote('小丁',h.add('小甲','外頭下大雨'),'雨傘還在車上',{bot:true})
  const other=history()
  other.duo('月色真漂亮','雲朵在打瞌睡')
  const rows=h.finish().concat(other.finish().map(r=>({...r,room:'qq:456'})))
  const old={where:'group',batches:['本批'],writes:[{delivered:true,rsi:{},mix:{room:1},
    text:'本群真人 「今天又加班」→「月亮也要打卡」'}]}
  const seed=id=>rotationFromRounds(id,[old],[{room,replyBatch:'本批'}])
  const pick=createGroupSamples({isOn:()=>true,noLearn:()=>false,onlyRoom:isQQGroup,file,seed})
  const next=async()=>{
    const selection={},rsi={}
    const lines=await pick(room,'笑死',['外部示範'],'',{model:'offline',words:'笑死',rows,selection,rsi})
    assert.equal(selection.接續候選,1)
    assert.ok(!selection.錯誤)
    return {lines,first:selection.接續優先}
  }
  assert.deepEqual(await next(),{lines:['「月亮也要打卡」→「打完卡還能領夜班費」'],first:0})
  for(let i=1;i<8;i++)assert.deepEqual(await next(),{lines:[],first:0})
  assert.deepEqual(await next(),{lines:['「今天又加班」→「月亮也要打卡」'],first:1})
})
