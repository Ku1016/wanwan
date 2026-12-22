import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createConversationFacts } from '../dsh-bridge/lib/conversation-facts.js'
import { wikiOpenTool } from '../dsh-bridge/lib/wiki.js'
import { filesTool } from '../dsh-bridge/lib/mind.js'


function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'wiki-material-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = path.join(dir,'store'), facts = createConversationFacts()
  const exec = { owner: true, privateMai: true, ownFile: p => facts.ownFile(p), agent: { session: { header: { id: 'dm' } } } }
  const tool = () => wikiOpenTool({ state: { sessionId: 'dm' } }, { state: { sessionId: 'g' } }, { dir, store })
  const call = (action, args = {}, overrides = {}) => tool().execute({ action, ...args }, { ...exec, ...overrides })
  const doc = (name, text) => { const file = path.join(dir, name); fs.writeFileSync(file, text); return file }
  const page = (name, text) => filesTool(dir).execute({ action: 'write', path: '認識/' + name + '.md', text })
  return { dir, store, facts, call, doc, page }
}

test('FR-28：收錄只認本人當批私訊文件，重收不覆蓋，斷點重開可讀，竄改會拒讀', async t => {
  const { store, facts, call, doc, dir } = setup(t)
  const file = doc('筆記.txt', '深藍信封'), other = doc('別群.txt', '不可收')
  facts.receive([other])
  facts.receive([file])
  for (const [p,opts] of [[file,{owner:false}], [other,{}], [dir + '/x/../筆記.txt',{}]])
    assert.equal((await call('ingest',{ path:p },opts)).ok, false)
  const bad = doc('空白.txt','  ')
  facts.receive([bad])
  assert.equal((await call('ingest',{ path:bad })).ok, false)
  assert.deepEqual(fs.readdirSync(path.join(store,'sources')), [])
  facts.receive([file])
  const { id } = await call('ingest',{ path:file })
  assert.match(id, /^[a-f0-9]{12}$/)
  assert.equal((await call('ingest',{ path:file })).id, id)
  assert.equal((await call('log')).note.match(/^## /gm).length, 1)
  assert.match((await call('lint')).note, /尚未引用/)
  doc('筆記.txt','後來改過')
  assert.match((await call('source',{ id })).note, /深藍信封/)
  const raw = path.join(store,'sources',id,'original.txt')
  assert.equal(fs.readFileSync(raw,'utf8'), '深藍信封')
  fs.chmodSync(raw, 0o600)
  fs.writeFileSync(raw,'篡改')
  assert.equal((await call('source',{ id })).ok, false)
  assert.match((await call('lint')).note, /雜湊/)
  assert.equal(fs.existsSync(path.join(dir,'認識')), false)
})

test('FR-28：原料與整理紀錄僅文字私訊使用。公開頁隱去出處，結構檔永不公開', async t => {
  const { call, page } = setup(t)
  await page('結構','<!-- 公開 -->\n維護用暗號')
  await page('公園','<!-- 公開 -->\n有鹿〔原料:123456abcdef 1-5〕，見 [[結構]]')
  assert.match((await call('schema')).note, /維護用暗號/)
  const group = { agent: { session: { header: { id: 'g' } } } }
  for (const opts of [group, { publicOnly:true }, { privateMai:false }]) {
    for (const action of ['schema','ingest','source','record','log','lint']) {
      const r = await call(action,{ id:'123456abcdef' },opts)
      assert.equal(r.ok,false)
      assert.doesNotMatch(r.note,/維護用暗號|123456abcdef/)
    }
  }
  assert.equal((await call('open',{ title:'結構' },group)).ok,false)
  const r = await call('open',{ title:'公園' },group)
  assert.match(r.note,/有鹿/)
  assert.doesNotMatch(r.note,/原料|123456abcdef|結構/)
})

test('FR-28：兩份相反資料寫成互連頁。核對出處、衝突與孤頁，長頁分段沒有缺字', async t => {
  const { facts, call, doc, page } = setup(t)
  const files = [doc('春季.txt','週二開門'),doc('夏季.txt','週二休館')]
  facts.receive(files)
  const [a,b] = await Promise.all(files.map(async p => (await call('ingest',{ path:p })).id))
  const cite = id => '〔原料:' + id + ' 1-4〕'
  await page('甲館','〔衝突〕春季開門' + cite(a) + ' 夏季休館' + cite(b) + ' [[行程]]')
  await page('行程','見 [[甲館]] ' + cite(a))
  await page('孤島','〔衝突〕待查〔原料:' + a + ' 1-20〕 [[未建]]')
  await page('目錄','[[甲館]] 展覽 [[行程]] 假日')
  const args = { kind:'ingest', id:a, pages:['甲館','行程'], note:'整理了\n## 一筆' }
  assert.equal((await call('record',args)).ok,true)
  assert.match((await call('record',{ ...args,id:b })).note,/行程/)
  const lint = (await call('lint')).note
  for (const word of ['衝突','孤島','未建','範圍']) assert.ok(lint.includes(word), lint)
  assert.equal((await call('log')).note.match(/^## /gm).length, 3)
  const body = '春秋'.repeat(4500) + '[[行程]]'
  await page('長篇',body)
  const first = await call('open',{ title:'長篇' })
  assert.match(first.note,/這頁連到：行程/)
  const second = await call('open',{ title:'長篇',from:first.next })
  assert.equal(first.text + second.text, body)
  assert.ok(first.note.endsWith(first.text) && second.note.endsWith(second.text))
})


test('FR-38：私訊 Mai 能把當批文件收進 Wiki，讀過原料不能轉發到群或空間，私訊照常', async t => {
  const { createMind } = await import('../dsh-bridge/lib/mind.js')
  const { facts, dir, store, doc } = setup(t)
  const file = doc('深山.txt','山裡有鹿')
  const { createHash } = await import('node:crypto')
  const id = createHash('sha256').update('山裡有鹿').digest('hex').slice(0,12)
  facts.receive([file])
  const calls = [['wiki_open',{ action:'ingest',path:file }],['wiki_open',{ action:'source',id }],
    ['discord_say',{ to:'group',text:'山裡有鹿' }],['qq',{ action:'send_qzone_msg',text:'山裡有鹿' }],['qq',{ action:'comment_qzone' }],['discord_say',{ to:'dm',text:'B' }],['wait',{}]]
  const home = { state: {} }, sent = [], bodies = []
  const send = name => ({ name, parameters:{ type:'object',properties:{} }, description:name,
    execute(args, exec) {
      if (args.to !== 'group' || !exec.allow || exec.allow('g')) sent.push(name + args.to)
      return { ok:true,note:'執行完成' }
    } })
  const actsFile = path.join(dir,'acts'), eventsFile = path.join(dir,'events')
  const mind = createMind({ dir, conversations:facts, talkFile:'', actsFile, eventsFile, openingFile:'', memFile:path.join(dir,'m'),
    tools:() => [wikiOpenTool(home,null,{ dir,store }),send('discord_say'),send('qq')], toolOn:()=>true, log:()=>{},
    arch:()=> 'mai', chatLines:()=>'', fast:()=>true, maiFrame:async()=>({chat:'',samples:[]}), handExtra:()=>['wiki_open','qq','discord_say'],
    ask: async body => {
      bodies.push(JSON.stringify(body.messages))
      if (!body.tools) return { usage:{}, message:{ content:'私訊照常' } }
      const [name,args] = calls.shift() ?? ['wait',{}]
      return { usage:{}, message:{ content:'',tool_calls:[{ type:'function',id:'k' + bodies.length,function:{ name,arguments:JSON.stringify(args) } }] } }
    } })
  const { sessionId } = await mind.sc.create()
  home.state.sessionId = sessionId
  const end = new Promise(resolve => mind.on('session/event',(_,e)=>{
    if (e.type === 'assistant/message' && JSON.stringify(e).includes('私訊照常')) sent.push('discord_saydm')
    if (e.type === 'turn/end') resolve()
  }))
  await mind.sc.prompt({ sessionId,mode:'queue',content:[{type:'text',text:'將這份文件收進 Wiki'}] })
  await end
  assert.ok(bodies.some(b => b.includes('山裡有鹿')))
  assert.deepEqual(sent,['discord_saydm'])
  assert.doesNotMatch(fs.readFileSync(actsFile,'utf8')+fs.readFileSync(eventsFile,'utf8'),/山裡有鹿/)
  bodies.length = 0
  const next = new Promise(resolve=>mind.on('session/event',(_,e)=>{ if (e.type === 'turn/end') resolve() }))
  await mind.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text:'下一輪'}]})
  await next
  assert.doesNotMatch(bodies.join(''),/山裡有鹿/)
})


test('FR-28：談日常原料不觸發認識頁，私訊要求收錄或查 Wiki 原料仍會觸發', async () => {
  const { asksNotebooks } = await import('../dsh-bridge/lib/wiki.js')
  for (const s of ['這家奶茶原料漲價了','我明天要去公司健檢','這個配方的原料是什麼','他說要收集原料做料理']) assert.equal(asksNotebooks(s),false,s)
  for (const s of ['收原料','翻一下那份原料','認識頁健檢','這份文件收進 Wiki','翻一下原料清單','查一下 Wiki 原料','查原料編號']) assert.equal(asksNotebooks(s),true,s)
})


test('FR-28：舊目錄的純文字標題算已列，健檢另報少連結，不會誤報未進目錄', async t => {
  const { call, page } = setup(t)
  await page('唱片店','見 [[車站]]')
  await page('車站','附近有唱片店')
  await page('茶館','暫時休業')
  await page('車','交通工具')
  await page('目錄','- 唱片店：營業時間\n- [[車站]]')
  const { note }=await call('lint')
  assert.match(note,/目錄提到但未連結 唱片店/)
  assert.doesNotMatch(note,/未進目錄 唱片店|未連結 車站/)
  assert.match(note,/未進目錄 茶館/)
  assert.match(note,/未進目錄 車$/m)
})


test('FR-28：工廠驗收或回收原料不叫出 Wiki，直接說收原料仍可用', async () => {
  const { asksNotebooks } = await import('../dsh-bridge/lib/wiki.js')
  for (const text of ['工廠今天要驗收原料','這家工廠用回收原料做杯子','今天验收原料']) assert.equal(asksNotebooks(text),false,text)
  for (const text of ['幫我收原料','收錄這份原料','請收一下原料']) assert.equal(asksNotebooks(text),true,text)
})
