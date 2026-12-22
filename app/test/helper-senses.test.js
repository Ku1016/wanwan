import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {helperSenses, UNSEEN} from '../dsh-bridge/lib/helper.js'
import {readMedia, ESTIMATE, listeningTools, senseTools} from '../dsh-bridge/lib/senses.js'
import {audioTool} from '../dsh-bridge/lib/hear.js'
import {helperAccess, roomTools} from '../dsh-bridge/lib/attachment-scope.js'
import {biliTool, createWatcher} from '../dsh-bridge/lib/bili.js'
import {withPics, withViews} from '../dsh-bridge/lib/vision.js'
import {askModel} from '../dsh-bridge/lib/mind.js'

const gemini=()=>({name:'Gemini',model:'gemini-3.8-flash',cfg:{url:'https://compat.invalid',key:'mock'}})
const at=(id,agentPreset)=>({agent:{session:{header:{id,agentPreset}}}})
const img={type:'image',attachment:{mediaType:'image/png',originalDimensions:{width:1600,height:900}}}
let ff=true
try { execFileSync('ffmpeg',['-version'],{windowsHide:true}) } catch { ff=false }


function rig(options={}) {
  const sent=[],hooks=[],guards=[]
  const fetchFn=async(url,init)=>{
    sent.push({url,body:JSON.parse(init.body)})
    if(options.timeout) throw new Error('逾時')
    return new Response(JSON.stringify({candidates:[{content:{parts:[{text:options.reply??'有按鈕〔500,250〕'}]}}]}))
  }
  const ask=(b,o)=>askModel(b,{...o,fetchFn,ledger:''})
  const ctx={tools:{guard:g=>{guards.push(g);return()=>{}}},on:(n,f)=>{assert.equal(n,'tools/post-execute');hooks.push(f);return()=>{}},
    get:n=>n==='attachments'&&!options.missing?{readImage:async()=>({data:Buffer.from('IMG')})}:undefined}
  const helpers=['p','g'].map(who=>({isHelper:id=>id===who,taskFor:id=>id===who?'找按鈕':''}))
  const senses=helperSenses(ctx,helpers,{read:(p,o)=>readMedia(p,{...o,gemini,ask,...options})})
  const after=(exec,content)=>hooks[0](exec,{content},async()=>({kind:'accept'}))
  return {senses,sent,after,guards,helpers}
}

test('FR-28、L-09：兩種小弟的看圖工具、內建讀圖和桌面截圖只交回文字，主人的 DSH 對話不攔',async()=>{
  const r=rig()
  for(const e of [at('p'),at('g'),at('old','xiaxi-helper'),{}]){
    const d=await r.after({...e,name:'read_image'},[{type:'text',text:'路徑'},img])
    assert.ok(!d.content.some(b=>b.type==='image'))
    assert.match(d.content.at(-1).text,/有按鈕/)
  }
  assert.equal(r.sent.length,4)
  assert.ok(r.sent.every(x=>x.url==='https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'&&x.body.store===false))
  assert.match(JSON.stringify(r.sent[0].body),/找按鈕/)
  assert.deepEqual(await r.after({...at('owner','standard'),name:'read_image'},[img]),{kind:'accept'})
  assert.equal(r.sent.length,4)
  const desk=await r.after({...at('p'),name:'mcp__desktop__desktop_screenshot'},[{type:'text',text:'原點'},img])
  assert.match(desk.content.at(-1).text,/圖上 800, 225/)
  for(const name of ['audio_read','audio_song','audio_rhythm','audio_speech']) assert.match(r.guards[0]({...at('g'),name}),/audio_text/)
  for(const [id,name] of [['owner','audio_read'],['p','audio_text'],['p','read_image']]) assert.equal(r.guards[0]({...at(id),name}),undefined)
})

test('FR-28、L-09：讀圖失敗不留圖片，不轉給其他模型，不補送',async()=>{
  for(const opts of [{enabled:()=>false},{gemini:()=>null},{timeout:true},{limit:1},{reply:''},{missing:true}]){
    const r=rig(opts)
    const d=await r.after({...at('p'),name:'see_image'},[img])
    assert.deepEqual(d.content,[{type:'text',text:UNSEEN}])
    assert.equal(r.sent.length,opts.timeout||opts.reply===''?1:0)
    assert.ok(r.sent.every(x=>x.url.startsWith('https://generativelanguage.googleapis.com/')))
  }
})


function sample(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hs-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const bili=path.join(dir,'bili'),pics=path.join(dir,'pics'),any=path.join(dir,'music')
  for(const d of [bili,pics,any])fs.mkdirSync(d)
  const a=path.join(any,'a.mp3'),b=path.join(bili,'b.mp3')
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=2',a],{windowsHide:true})
  fs.copyFileSync(a,b)
  return {dir,bili,pics,any,a,b}
}

test('FR-28、L-09：小弟聽音檔和 B 站只交回文字，保留群組路徑限制，舊的 DSH 轉字只留主人', {skip:!ff}, async t=>{
  const {dir,bili,pics,any,a,b}=sample(t)
  const r=rig({reply:'有人唱歌'})
  let local=0
  const plain=audioTool([pics,bili],{dsh:async()=>{local++;return{ok:true,text:'本機'}}})
  const ears=helperAccess(r.senses.tool(plain,plain,[any,bili]),r.helpers[1],bili)
  const ok=await ears.execute({path:a},at('p'))
  assert.match(ok.text,/有人唱歌/)
  assert.ok(ok.text.includes(ESTIMATE))
  assert.equal(ok.pics,undefined)
  assert.equal((await ears.execute({path:a},at('g'))).ok,false)
  assert.equal((await ears.execute({path:b},at('g'))).ok,true)
  const txt=path.join(any,'x.txt')
  fs.writeFileSync(txt,'文字')
  assert.equal((await ears.execute({path:txt},at('p'))).ok,false)
  assert.equal(local,0)
  assert.equal((await ears.execute({path:b},at('owner','standard'))).text,'本機')
  assert.equal(local,1)
  assert.equal(r.sent.length,2)
  assert.equal(r.sent[0].body.contents[0].parts.find(p=>p.inlineData).inlineData.mimeType,'audio/mp3')
  const fake={view:async bvid=>({bvid,aid:1,cid:2,title:'樣',duration:65}),subtitle:async()=>[],frames:async()=>{throw Error('無分鏡')},
    replies:async()=>[],danmaku:async()=>[],clip:async(x,y,s,l,o)=>fs.writeFileSync(o,'MP4'),audioClip:async(x,y,s,l,o)=>fs.copyFileSync(a,o)}
  const mk=official=>createWatcher({official,loadBili:async()=>fake,shotDir:bili,nowFile:path.join(dir,'n.json'),loadStt:async()=>{local++;return{available:()=>true,transcribe:async()=>[{text:'本機'}]}}})
  const w1=mk(false),w2=mk(true)
  t.after(()=>{w1.close();w2.close()})
  const watch=r.senses.tool(biliTool(w1),withViews(biliTool(w2),bili),[bili])
  for(const mime of ['video/mp4','audio/mp3']){
    if(mime==='audio/mp3') fake.clip=async()=>{throw Error('無影片')}
    const v=await watch.execute({action:'watch',bvid:'BV1ccccc1234',from:0},at('g'))
    assert.equal(v.ok,true)
    assert.match(v.text,/有人唱歌/)
    assert.deepEqual(v.images,[])
    assert.doesNotMatch(JSON.stringify(v),/TVA0|Shazam|base64|"pics"/)
    assert.equal(local,1)
    assert.equal(r.sent.at(-1).body.contents[0].parts.find(p=>p.inlineData).inlineData.mimeType,mime)
  }
  const fail=rig({timeout:true})
  const bad=await fail.senses.tool(plain,plain,[any]).execute({path:a},at('p'))
  assert.equal(bad.text,UNSEEN)
  assert.equal(bad.pics,undefined)
  assert.equal(local,1)
})

test('FR-28：認歌、節拍等八個工具附原音，重複區間只附一次，不能讀別群檔案', {skip:!ff}, async t=>{
  const {pics,bili,a,any}=sample(t)
  const tools=senseTools(listeningTools(),[any,pics])
  const names=['audio_song','audio_analyze','audio_rhythm','audio_tonal','audio_structure','audio_tags','audio_read','audio_text']
  assert.deepEqual(tools.map(t=>t.name).sort(),names.sort())
  const all=[]
  for(const tool of tools){
    const key=tool.parameters.required[0]
    const out=await tool.execute({[key]:a,from:1})
    assert.equal(out.ok,true)
    assert.ok(out.note.includes(ESTIMATE))
    assert.equal(out.pics[0].media.kind,'audio')
    assert.match(out.pics[0].media.label,/第 1 秒/)
    all.push(...out.pics)
    assert.equal((await tool.execute({[key]:a,from:8})).ok,false)
    const [group]=roomTools([tool],{pics,bili,files:()=>[]})
    assert.equal((await group.execute({[key]:a})).ok,false)
  }
  const start=await tools.find(t=>t.name==='audio_song').execute({path:a})
  assert.notEqual(start.pics[0].media.data,all[0].media.data)
  assert.equal(withPics([{role:'user',content:'聽',pics:[...all,...start.pics]}])[0].content.filter(x=>x.type==='media').length,2)
})

test('FR-28、L-09：沒有 guard 的舊版 DSH 也會在小弟執行前擋下替代辨識服務',async()=>{
  const hooks = new Map()
  const ctx={tools:{},on:(event,fn)=>{hooks.set(event,fn);return ()=>hooks.delete(event)}}
  const senses=helperSenses(ctx,[{isHelper:id=>id==='p'}])
  const check=hooks.get('tools/pre-execute')
  const next=()=>({kind:'allow'})
  assert.equal((await check({...at('p'),name:'audio_song'},next)).kind,'deny')
  assert.equal((await check({...at('owner'),name:'audio_song'},next)).kind,'allow')
  assert.equal((await check({...at('p'),name:'audio_text'},next)).kind,'allow')
  senses.dispose()
  assert.equal(hooks.size,0)
})

test('FR-28、L-09：小弟的音檔只用橋指定的收件或 B 站目錄，私訊也不能任選資料夾', {skip:!ff},async t=>{
  const {bili,pics,a,b}=sample(t)
  const r=rig(), dirs=[pics,bili], file=path.join(pics,'私訊.mp3')
  fs.copyFileSync(a,file)
  const ears=helperAccess(r.senses.audio(audioTool(dirs),dirs),r.helpers[1],bili)
  assert.match(ears.description,/Gemini/)
  assert.equal(ears.parameters.properties.from.type,'number')
  assert.equal((await ears.execute({path:a},at('p'))).ok,false)
  assert.equal((await ears.execute({path:file},at('g'))).ok,false)
  assert.equal(r.sent.length,0)
  assert.ok((await ears.execute({path:file,from:1},at('p'))).ok)
  assert.ok((await ears.execute({path:b},at('g'))).ok)
  assert.equal(r.sent.length,2)
})

test('FR-28：小弟工具同一次交付兩份相同圖片只送一次',async()=>{
  const r=rig()
  await r.after({...at('p'),name:'read_image'},[img,{...img}])
  assert.equal(r.sent[0].body.contents[0].parts.filter(p=>p.inlineData).length,1)
})

test('FR-28、L-09：DSH 的 audio_text 註冊只給固定兩個目錄，不以音檔位置擴充',async t=>{
  const {helperAudioTool,PIC_DIR}=await import('../dsh-bridge/lib/index.js')
  const {BILI_SHOT_DIR}=await import('../dsh-bridge/lib/bili.js')
  const r=rig(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-outside-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'outside.mp3')
  fs.writeFileSync(file,'測試')
  const ears=helperAudioTool({}, {audio(ordinary,dirs){
    assert.deepEqual(dirs,[PIC_DIR,BILI_SHOT_DIR])
    return r.senses.audio(ordinary,dirs)
  }})
  assert.equal(ears.name,'audio_text')
  assert.deepEqual(await ears.execute({path:file},at('p')),{ok:false,note:'找不到這個允許使用的音檔。'})
  assert.equal(r.sent.length,0)
  const source=fs.readFileSync(new URL('../dsh-bridge/lib/index.js',import.meta.url),'utf8')
  assert.match(source,/add\('audio_text', \(\) => helperAudioTool\(ctx, senses\)\)/)
})
