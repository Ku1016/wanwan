import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {mediaTurn, officialViews, senseTools} from '../dsh-bridge/lib/senses.js'
import {askModel} from '../dsh-bridge/lib/mind.js'
import {viewedPaths, reviewStickerPath, viewCount, withPics} from '../dsh-bridge/lib/vision.js'

const gemini=()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{url:'https://compat.invalid',key:'mock'}})
const image={type:'image_url',image_url:{url:'data:image/png;base64,SU1H'}}
const text={messages:[{role:'user',content:'想想'}]}
const body=part=>({messages:[{role:'user',content:[{type:'text',text:'看看'},part]}]})


function fixture(name) {
  const sent=[]
  const fetchFn=async(url,init)=>{
    sent.push({url,headers:init.headers,body:JSON.parse(init.body)})
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:'看見了'}]}}]}))
  }
  const ask=(request,opts={})=>opts.official ? askModel(request,{...opts,fetchFn,ledger:''}) : (sent.push({name,body:request}),{message:{content:name}})
  return {sent,open:()=>mediaTurn(ask,{gemini,enabled:()=>true})}
}

test('FR-25、FR-28：圖片、動圖、影片、音樂由官方 Gemini 理解及作答，工具後寫稿沿用同一腦，下一輪復原',async()=>{
  for(const name of ['DeepSeek','Claude','Gemini']) for(const part of [image,{type:'frames',frames:{parts:[image]}},
    ...['video/mp4','audio/mp3'].map(mime=>({type:'media',media:{kind:mime.split('/')[0],mime,data:'QUJD'}}))]){
    const {open,sent}=fixture(name)
    const ask=open()
    assert.equal((await ask(text)).message.content,name)
    assert.equal((await ask(body(part))).message.content,'看見了')
    assert.equal((await ask(text)).message.content,'看見了')
    assert.equal((await open()(text)).message.content,name)
    assert.equal(sent.length,4)
    for(const r of sent.slice(1,3)){
      assert.equal(r.url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent')
      assert.equal(r.headers['x-goog-api-key'],'mock')
      assert.equal(r.body.store,false)
    }
    assert.equal(sent[1].body.contents[0].parts.filter(p=>p.inlineData).length,1)
    assert.ok(!JSON.stringify(sent[2].body).includes('inlineData'))
  }
})

let ff=true
try { execFileSync('ffmpeg',['-version'],{windowsHide:true}) } catch { ff=false }


function sample(t,name,args){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-senses-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,name).replaceAll('\\','/')
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',...args,file],{windowsHide:true})
  return {dir,file}
}

test('FR-28、FR-38：動圖分格標時間，仍只有一個同群可收藏來源', {skip:!ff}, async t=>{
  const {dir,file}=sample(t,'1-1.gif',['testsrc=duration=2:size=180x120:rate=12'])
  const source={path:file,head:{id:'1',name:'甲'},priority:true,group:true}
  const pics=await officialViews('',{dir,group:true,prioritySticker:source,brain:'DeepSeek'})
  assert.equal(viewCount(pics).pics,6)
  assert.equal(reviewStickerPath(pics),file)
  assert.deepEqual(viewedPaths(pics),[file])
  const {open,sent}=fixture('DeepSeek')
  await open()({messages:withPics([{role:'user',content:'這張',pics}])})
  const parts=sent[0].body.contents[0].parts
  assert.equal(parts.filter(p=>p.inlineData).length,6)
  assert.equal(parts.filter(p=>/第 [1-6] 格/.test(p.text)).length,6)
  assert.equal(fs.readdirSync(dir).length,2)
})

test('FR-28：缺設定、逾時、過大或開關關閉只交原主腦文字，後續寫稿不重送',async()=>{
  for(const mode of ['缺設定','逾時','過大','關閉']){
    let attempts=0
    const calls=[]
    const ask=mediaTurn(async(payload,opts)=>{
      if(opts.official){ attempts++;throw new Error('逾時') }
      calls.push(payload)
      return {message:{content:'沒看到'}}
    },{gemini:()=>mode==='缺設定'?null:gemini(),enabled:()=>mode!=='關閉',limit:mode==='過大'?2:99999})
    const input={messages:[{role:'user',content:[{type:'text',text:'確認一下'},image,
      {type:'media',media:{kind:'audio',data:'SOUND'}},{type:'frames',frames:{parts:[image]}}]}],
      tools:[{function:{name:'sticker'}},{function:{name:'reply',parameters:{properties:{sticker_review:{type:'string'}},required:['sticker_review']}}}]}
    assert.equal((await ask(input)).mediaMissing,true)
    await ask(text)
    assert.equal(attempts,mode==='逾時'?1:0)
    assert.equal(calls.length,2)
    for(const sent of calls){
      assert.match(JSON.stringify(sent),/沒有看到圖片或影片/)
      assert.doesNotMatch(JSON.stringify(sent),/image_url|SOUND|frames|base64|SU1H|sticker/)
    }
    assert.ok(JSON.stringify(input).includes('SU1H'))
  }
})

test('FR-25、FR-28：B 站有片就附原片，剪不成仍可附聲音，不經本機辨識', {skip:!ff},async t=>{
  const {biliTool,createWatcher}=await import('../dsh-bridge/lib/bili.js')
  const {withViews}=await import('../dsh-bridge/lib/vision.js')
  const {dir,file}=sample(t,'1-1.wav',['sine=frequency=330:duration=0.8'])
  for(const clip of [true,false]){
    let transcribed=0
    const fake={view:async bvid=>({bvid,aid:1,cid:2,title:'樣本',duration:65}),subtitle:async()=>[],
      frames:async()=>{throw Error('測試不提供分鏡')},replies:async()=>[],danmaku:async()=>[],
      clip:async(b,c,start,len,out)=>{if(!clip)throw Error('剪輯失敗');fs.writeFileSync(out,'MP4')},
      audioClip:async(b,c,start,len,out)=>fs.copyFileSync(file,out)}
    const watcher=createWatcher({official:true,loadBili:async()=>fake,shotDir:dir,nowFile:path.join(dir,'now.json'),
      loadStt:async()=>{transcribed++;throw Error('不應轉字')}})
    const [tool]=senseTools([withViews(biliTool(watcher),dir)], [dir])
    const shown=await tool.execute({action:'watch',bvid:'BV1ccccc1234'},{brain:'Claude'})
    assert.equal(shown.ok,true)
    assert.equal(transcribed,0)
    const {sent,open}=fixture('Claude')
    await open()({messages:withPics([{role:'user',content:'看到了嗎',pics:shown.pics}])})
    assert.equal(sent[0].body.contents[0].parts.find(p=>p.inlineData).inlineData.mimeType,clip?'video/mp4':'audio/mp3')
    watcher.close()
  }
})

test('FR-28：已允許的 QQ 好友直接附原音，工具和好友路徑不進請求', {skip:!ff},async t=>{
  const {createFriendChat}=await import('../dsh-bridge/lib/friend-chat.js')
  const {friendKey,setPicked,writeStatus}=await import('../src/providers/bridges.js')
  const {dir,file}=sample(t,'2-1.mp3',['sine=frequency=440:duration=0.7'])
  const me='220001',id='220009'
  writeStatus('qq',{connected:true,me,friendsAt:Date.now(),friends:[{id,name:'果園'}]},{dir})
  setPicked('qq',friendKey(me),id,true,[],path.join(dir,'bridges.json'))
  const {open,sent}=fixture('Claude')
  const chat=createFriendChat({dir,ask:open(),views:officialViews,hear:null,persona:()=>'',knowing:()=>false})
  const images=[{type:'audio/mpeg',kind:'audio',data:fs.readFileSync(file).toString('base64')}]
  assert.equal((await chat({action:'receive',me,id,images})).ready,true)
  assert.equal((await chat({action:'reply',me,id})).ok,true)
  assert.equal(sent.length,1)
  assert.equal(sent[0].body.contents[0].parts.find(p=>p.inlineData).inlineData.mimeType,'audio/mp3')
  assert.doesNotMatch(JSON.stringify(sent[0].body),/qq-friends|220001|220009|語音轉字|functionDeclarations/)
})

test('FR-28：一般圖片、透明圖和有聲影片依原路徑權限附上，群組不能補私訊的檔案', {skip:!ff},async t=>{
  const {dir,file}=sample(t,'2-1.mp4',['testsrc=duration=1:size=160x120:rate=10','-f','lavfi','-i','sine=frequency=220:duration=1','-shortest'])
  const png=file.replace('.mp4','.png')
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=white@0.0:s=160x120,format=rgba','-frames:v','1',png],{windowsHide:true})
  const views=await officialViews(file+' '+png,{dir,brain:'Claude'})
  assert.deepEqual(viewCount(views),{pics:1,videos:1,sounds:0})
  const {open,sent}=fixture('Claude')
  await open()({messages:withPics([{role:'user',content:'一起看看',pics:views}])})
  assert.deepEqual(sent[0].body.contents[0].parts.flatMap(p=>p.inlineData?.mimeType??[]),['video/mp4','image/jpeg'])
  const blocked=await officialViews('[1] 甲（QQ・小屋）：（傳了 1 張圖：\n'+png+'）',{dir,group:true,allow:()=>false})
  assert.equal(blocked.length,0)
})

test('FR-28、FR-38：一般和 Mai 架構的看圖規劃、寫稿與下一輪實際隔離',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  for(const mai of [false,true]){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-mind-media-'))
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
    const calls=[]
    const mind=createMind({dir,memFile:path.join(dir,'mem'),talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',openingFile:'',
      see:async s=>s.includes('測試照片')?[image]:[],arch:()=>mai?'mai':'',chatLines:()=>'',maiFrame:()=>({chat:'',who:'星夢',target:'測試',samples:[]}),
      turnAsk:ask=>mediaTurn(ask,{gemini,enabled:()=>true}),
      ask:async(body,opts)=>{
        calls.push([!!opts?.official,!!body.tools])
        const reply={id:'r',type:'function',function:{name:'reply',arguments:'{}'}}
        return {message:mai&&body.tools?{content:'',tool_calls:[reply]}:{content:'收到了'},usage:{}}
      },log:()=>{}})
    const {sessionId}=await mind.sc.create()
    
    async function send(text){
      const end=Promise.withResolvers()
      const off=mind.on('session/event',(_s,e)=>{if(e.type==='turn/end')end.resolve()})
      await mind.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text}]})
      await end.promise
      off()
    }
    await send('測試照片')
    assert.ok(calls.length>0 && calls.every(([official])=>official))
    if(mai) assert.ok(calls.some(([,tools])=>!tools))
    calls.length=0
    await send('再見啦')
    assert.ok(calls.length>0 && calls.every(([official])=>!official))
  }
})

test('FR-28：原生接口回 504 後，三個主腦的實際文字請求都不夾帶媒體，也不重試原附件',async()=>{
  for(const name of ['DeepSeek','Gemini','Claude']){
    const requests=[]
    const use=name==='Gemini' ? gemini() : {name,model:'test',cfg:{key:'mock',url:'https://original.invalid'}}
    const fetchFn=async(url,init)=>{
      requests.push({url:String(url),body:JSON.parse(init.body)})
      if(String(url).includes(':generateContent'))return new Response('逾時',{status:504})
      if(name==='Claude')return Response.json({type:'message',role:'assistant',content:[{type:'text',text:'已收到文字'}],stop_reason:'end_turn'})
      return Response.json({choices:[{message:{content:'已收到文字'}}]})
    }
    const ask=mediaTurn((b,o)=>askModel(b,{use,...o,fetchFn,ledger:'',claudeLedger:'',deepseek:()=>null,log:()=>{}}),{gemini,enabled:()=>true})
    const input={messages:[{role:'system',content:'測試'},{role:'user',content:[{type:'text',text:'看一下'},image,
      {type:'media',media:{mime:'audio/mp3',kind:'audio',data:'U09VTkQ='}},{type:'frames',frames:{parts:[image]}}]}]}
    for(let i=0;i<2;i++)assert.equal((await ask(input)).message.content,'已收到文字')
    assert.equal(requests.length,3)
    assert.match(requests[0].url,/^https:\/\/generativelanguage\.googleapis\.com\/.*:generateContent$/)
    assert.match(JSON.stringify(requests[0].body),/inlineData/)
    for(const entry of requests.slice(1)) {
      assert.ok(entry.url.startsWith(use.cfg.url))
      assert.match(JSON.stringify(entry.body),/沒有看到圖片或影片/)
      assert.doesNotMatch(JSON.stringify(entry.body),/U09VTkQ=|SU1H|inlineData|image_url|audio\/mp3|base64/)
    }
  }
})


async function turn(mind,sessionId,text) {
  const end=Promise.withResolvers()
  const off=mind.on('session/event',(_s,e)=>{if(e.type==='turn/end')end.resolve()})
  try{
    await mind.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text}]})
    await end.promise
  }finally{off()}
}


function localSettings(t,mai) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-ask-check-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return {dir,memFile:path.join(dir,'mem'),talkFile:path.join(dir,'talk'),actsFile:'',eventsFile:'',openingFile:'',
    arch:()=>mai?'mai':'',chatLines:()=>'',maiFrame:()=>({chat:'',who:'星夢',target:'測試',samples:[]}),log:()=>{}}
}
const action=(name,args={})=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}})

test('FR-28、FR-38：兩種架構只在當輪模型請求提供引文比對，不寫入上下文檔案',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  for(const mai of [false,true]){
    const settings=localSettings(t,mai), asks=[]
    const contextFile=path.join(settings.dir,'context')
    let quoted='已核對私訊的發話時間 13:56'
    const mind=createMind({...settings,contextFile,quoteCheck:()=>quoted,audience:'群裡的人',see:async()=>[],
      ask:async b=>{
        asks.push(JSON.stringify(b))
        const plan=mai&&b.tools
        return {message:plan?{tool_calls:[action('reply',{msg_id:'1'})]}:{content:'收到了'},usage:{}}
      }})
    const {sessionId}=await mind.sc.create()
    await turn(mind,sessionId,'[1] 星夢（QQ・小屋）（叫你）：晚晚 那段你記得嗎')
    assert.ok(asks.length>0 && asks.every(s=>s.includes(quoted)))
    if(mai) assert.doesNotMatch(fs.readFileSync(contextFile,'utf8'),/已核對私訊的發話時間/)
    asks.length=0
    quoted=''
    await turn(mind,sessionId,'[2] 甲（QQ・小屋）（叫你）：晚晚 在嗎')
    assert.ok(asks.length>0 && asks.every(s=>!s.includes('已核對私訊的發話時間')))
  }
})

test('FR-28：同批工具取得圖片後才寫稿，工具先後都只讓官方 Gemini 看圖作答',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  for(const reverse of [false,true]){
    const calls=[], draft=action('reply'), read=action('see_image',{path:'mock.png'})
    const mind=createMind({...localSettings(t,true),see:async()=>[],turnAsk:ask=>mediaTurn(ask,{gemini,enabled:()=>true}),
      tools:()=>[{name:'see_image',parameters:{type:'object',properties:{}},execute:async()=>({ok:true,note:'工具取圖',pics:[image]})}],
      ask:async(b,opts)=>{
        calls.push([!!opts?.official,JSON.stringify(b.messages).includes('SU1H')])
        return {message:b.tools?{tool_calls:reverse?[draft,read]:[read,draft]}:{content:'收到了'},usage:{}}
      }})
    const {sessionId}=await mind.sc.create()
    await turn(mind,sessionId,'看看這張')
    assert.deepEqual(calls,[[false,false],[true,true]])
  }
})

test('FR-28：缺少 Gemini 時普通架構不接受舊收藏動作，兩種架構都不留看圖印象',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  for(const mai of [false,true]){
    let saved=0,first=true
    const calls=[]
    const mind=createMind({...localSettings(t,mai),see:async s=>s.includes('新圖片')?[image]:[],
      turnAsk:ask=>mediaTurn(ask,{gemini:()=>null,enabled:()=>true}),
      tools:()=>[{name:'qq',parameters:{type:'object',properties:{action:{type:'string',enum:['add_custom_face','poke']}}},
        execute:async()=>{saved++;return {ok:true,note:'不該執行'}}}],
      ask:async b=>{
        calls.push(JSON.stringify(b))
        if(first){
          first=false
          const call=mai?action('reply',{chat_anlyze:'誤以為是小貓'}):action('qq',{action:'add_custom_face'})
          return {message:{tool_calls:[call]},usage:{}}
        }
        return {message:mai&&b.tools?{tool_calls:[action('wait')]}:{content:'明白了'},usage:{}}
      }})
    const {sessionId}=await mind.sc.create()
    await turn(mind,sessionId,'剛傳的新圖片')
    assert.equal(saved,0)
    assert.doesNotMatch(calls[0],/add_custom_face|SU1H/)
    calls.length=0
    await turn(mind,sessionId,'再說一次')
    assert.ok(calls.length)
    assert.doesNotMatch(calls[0],/上一輪私訊附了|誤以為是小貓/)
  }
})

test('FR-28：關閉官方視聽只回未交付提示，不讀檔也不送出猜測的收藏動作',async()=>{
  const dir='C:/mock',file=dir+'/1-1.png'
  const opts={dir,run:()=>assert.fail('關閉不應轉檔')}
  const pics=await officialViews(file,opts,()=>false)
  const f=fixture('DeepSeek')
  const result=await f.open()({messages:withPics([{role:'user',content:'照片',pics}])})
  assert.equal(result.mediaMissing,true)
  assert.equal(f.sent[0].name,'DeepSeek')
  assert.match(JSON.stringify(f.sent),/沒有看到圖片/)
  assert.doesNotMatch(JSON.stringify(f.sent),/missingMedia|inlineData|mock/)
  assert.deepEqual(await officialViews('純文字',opts,()=>false),[])
  assert.deepEqual(await officialViews(file,{...opts,allow:()=>false},()=>false),[])
})

test('FR-28：同一張圖片在好友兩則待處理訊息出現，兩段話都在，圖交給 Gemini 一次',async t=>{
  const {createFriendChat}=await import('../dsh-bridge/lib/friend-chat.js')
  const {friendKey,setPicked,writeStatus}=await import('../src/providers/bridges.js')
  const {dir}=localSettings(t,false),me='220002',id='220010'
  writeStatus('qq',{connected:true,me,friendsAt:Date.now(),friends:[{id,name:'果園'}]},{dir})
  setPicked('qq',friendKey(me),id,true,[],path.join(dir,'bridges.json'))
  const {open,sent}=fixture('Claude')
  const chat=createFriendChat({dir,ask:open(),views:async()=>[structuredClone(image)],hear:null,persona:()=>'',knowing:()=>false})
  const images=[{type:'image/png',kind:'image',data:'SU1H'}]
  for(const text of ['第一份','補充文字']) assert.equal((await chat({action:'receive',me,id,text,images})).ready,true)
  assert.ok((await chat({action:'reply',me,id})).ok)
  const parts=sent[0].body.contents.flatMap(m=>m.parts)
  assert.equal(parts.filter(p=>p.inlineData).length,1)
  assert.match(JSON.stringify(parts),/第一份.*補充文字/)
})

test('FR-28：普通架構只收這輪交付成功的原圖，工具同批、關閉、逾時、未看過和跨輪都不能收',async t=>{
  const {createMind,seeImageTool}=await import('../dsh-bridge/lib/mind.js')
  const {qqTool,readFaces}=await import('../dsh-bridge/lib/qq.js')
  for(const mode of ['同批','逆序','關閉','未設定','逾時','另一張','成功']){
    const settings=localSettings(t,false),dir=settings.dir.replaceAll('\\','/'),facesDir=dir+'/faces'
    const file=dir+'/1-1.png',other=dir+'/2-1.png'
    for(const f of [file,other]){
      fs.writeFileSync(f,Buffer.from('89504e470d0a1a0a0000','hex'))
      fs.writeFileSync(f+'.view.jpg','IMG')
    }
    const qq=qqTool({picDir:dir,imageDirs:[dir],facesDir,connect:()=>assert.fail('不能連線')})
    t.after(()=>qq.close())
    const see=s=>officialViews(s,{dir},()=>mode!=='關閉')
    const read=action('see_image',{path:file})
    const save=f=>action('qq',{action:'add_custom_face',params:{file:f,note:'圖案',when:'發呆'}})
    const batch=mode==='同批'?[[read,save(file)]]:mode==='逆序'?[[save(file),read]]:[[read],[save(mode==='另一張'?other:file)]]
    const calls=[]
    const mind=createMind({...settings,tools:()=>[qq.tool,seeImageTool({see})],see,
      turnAsk:ask=>mediaTurn(ask,{gemini:()=>mode==='未設定'?null:gemini(),enabled:()=>mode!=='關閉'}),
      ask:async(b,o)=>{
        if(o?.official && mode==='逾時') throw Error('逾時')
        calls.push([!!o?.official,JSON.stringify(b.messages).includes('SU1H')])
        return {message:batch.length?{tool_calls:batch.shift()}:{content:'知道了'},usage:{}}
      }})
    const {sessionId}=await mind.sc.create()
    await turn(mind,sessionId,'拿這張')
    assert.equal(readFaces(facesDir).faces.length,Number(mode==='成功'),mode)
    assert.ok(calls.every(([official,pic])=>!pic||official))
    if(mode==='成功'){
      assert.ok(calls.some(([official,pic])=>official&&pic))
      fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0101','hex'))
      batch.push([save(file)])
      await turn(mind,sessionId,'再收藏')
      assert.equal(readFaces(facesDir).faces.length,1)
    }
  }
})

test('FR-28、FR-38：桌面回圖和混合讀檔批次都先交付畫面，維持取圖與讀檔次序',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  for(const order of [['reply','desktop_screenshot'],['reply','see_image','read_doc'],['reply','read_doc','see_image']]){
    const actions=[],drafts=[]
    const tools=['desktop_screenshot','see_image','read_doc'].map(name=>({name,parameters:{type:'object',properties:{}},
      execute:async()=>{actions.push(name);return {ok:true,note:'測試',...(name!=='read_doc'&&{pics:[image]})}}}))
    const mind=createMind({...localSettings(t,true),see:async()=>[],tools:()=>tools,
      turnAsk:ask=>mediaTurn(ask,{gemini,enabled:()=>true}),
      ask:async(b,o)=>{
        if(b.tools) return {message:{tool_calls:order.map(name=>action(name,{path:'mock'}))},usage:{}}
        drafts.push([!!o?.official,JSON.stringify(b.messages).includes('SU1H')])
        return {message:{content:'看到了'},usage:{}}
      }})
    const {sessionId}=await mind.sc.create()
    await turn(mind,sessionId,'看看吧')
    assert.deepEqual(actions,order.slice(1))
    assert.deepEqual(drafts,[[true,true]])
  }
})

test('FR-28：普通架構等看圖回覆時原圖已被替換，即使同名同大小也不能收藏',async t=>{
  const {createMind}=await import('../dsh-bridge/lib/mind.js')
  const {qqTool,readFaces}=await import('../dsh-bridge/lib/qq.js')
  const settings=localSettings(t,false),dir=settings.dir.replaceAll('\\','/'),facesDir=dir+'/faces'
  const file=dir+'/1-1.png'
  fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0000','hex'))
  fs.writeFileSync(file+'.view.jpg','IMG')
  const qq=qqTool({picDir:dir,imageDirs:[dir],facesDir,connect:()=>assert.fail('不該連線')})
  t.after(()=>qq.close())
  let asked=false
  const mind=createMind({...settings,tools:()=>[qq.tool],see:s=>officialViews(s,{dir}),
    turnAsk:ask=>mediaTurn(ask,{gemini,enabled:()=>true}),
    ask:async(b,o)=>{
      if(asked) return {message:{content:'知道了'},usage:{}}
      if(!o?.official) return {message:{content:'沒有附件'},usage:{}}
      asked=true
      fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0101','hex'))
      const call=action('qq',{action:'add_custom_face',params:{file,note:'圖案',when:'發呆'}})
      return {message:{tool_calls:[call]},usage:{}}
    }})
  const {sessionId}=await mind.sc.create()
  await turn(mind,sessionId,'這張圖\n'+file)
  assert.equal(asked,true)
  assert.equal(readFaces(facesDir).faces.length,0)
})

test('FR-28：看圖工具取完預覽到送模型之間換檔，只交原畫面，不得把替換圖收藏',async t=>{
  const {createMind,seeImageTool}=await import('../dsh-bridge/lib/mind.js')
  const {qqTool,readFaces}=await import('../dsh-bridge/lib/qq.js')
  const settings=localSettings(t,false),dir=settings.dir.replaceAll('\\','/'),facesDir=dir+'/faces'
  const file=dir+'/1-1.png'
  fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0000','hex'))
  fs.writeFileSync(file+'.view.jpg','IMG')
  const qq=qqTool({picDir:dir,imageDirs:[dir],facesDir,connect:()=>assert.fail('不該連線')})
  t.after(()=>qq.close())
  const see=s=>officialViews(s,{dir}), calls=[]
  const batch=[action('see_image',{path:file}),action('qq',{action:'add_custom_face',params:{file,note:'圖案',when:'發呆'}})]
  let replaced=false
  const mind=createMind({...settings,tools:()=>[qq.tool,seeImageTool({see})],see,
    turnAsk:ask=>mediaTurn(ask,{gemini,enabled:()=>true}),
    afterTool:async(name)=>{
      if(name==='see_image'){
        fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0101','hex'))
        replaced=true
      }
      return ''
    },
    ask:async(b,o)=>{
      calls.push([replaced,!!o?.official,JSON.stringify(b.messages).includes('SU1H')])
      return {message:batch.length?{tool_calls:[batch.shift()]}:{content:'知道了'},usage:{}}
    }})
  const {sessionId}=await mind.sc.create()
  await turn(mind,sessionId,'看這張')
  assert.deepEqual(calls.slice(0,2),[[false,false,false],[true,true,true]])
  assert.equal(batch.length,0)
  assert.equal(readFaces(facesDir).faces.length,0)
})

test('FR-28：換檔發生在取得預覽期間，這次請求不給收藏憑據，指紋不隨圖片傳出',async t=>{
  const {onPreviewReady,requestPictures,faceHash}=await import('../dsh-bridge/lib/vision.js')
  const dir=localSettings(t,false).dir.replaceAll('\\','/'),file=dir+'/1-1.png'
  const first=Buffer.from('89504e470d0a1a0a0000','hex')
  fs.writeFileSync(file,first)
  fs.writeFileSync(file+'.view.jpg','IMG')
  const view=async()=>withPics([{role:'user',content:'圖片',pics:await officialViews(file,{dir})}])
  const ok=await view()
  assert.deepEqual(requestPictures(ok),[{file,proof:faceHash(first)}])
  assert.ok(!JSON.stringify(ok).includes(faceHash(first)))
  let changed=false
  const off=onPreviewReady(source=>{
    if(source!==file)return
    fs.writeFileSync(file,Buffer.from('89504e470d0a1a0a0101','hex'))
    fs.utimesSync(file,1000,1000)
    changed=true
  })
  t.after(off)
  const swapped=await view()
  assert.equal(changed,true)
  assert.deepEqual(requestPictures(swapped),[])
})
