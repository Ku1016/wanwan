import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { wikiOpenTool, WIKI } from '../dsh-bridge/lib/wiki.js'
import { maiSystem } from '../dsh-bridge/lib/mai.js'
import { systemText } from '../dsh-bridge/lib/mind.js'
import { createAutoRecall } from '../dsh-bridge/lib/recall.js'


function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-scope-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const folder = path.join(dir, WIKI.folder)
  fs.mkdirSync(folder)
  const write = (name, text) => fs.writeFileSync(path.join(folder, name + '.md'), text)
  const home = { state: { sessionId: 'dm' } }, group = { state: { sessionId: 'group' } }
  const open = (title, sid = 'group') => wikiOpenTool(sid === 'dm' ? home : null, group, { dir })
    .execute({ title }, { agent: { session: { header: { id: sid } } } })
  write('私人星圖', '只在私訊看得到的墨綠信封。見 [[山路]]。')
  write('目錄', '[[私人星圖]] 個人目錄的說明')
  return { dir, write, open }
}

test('FR-28：群聊不能讀未標公開的頁、私人目錄、近似頁名或反向連結，私訊可讀', async t => {
  const { open } = setup(t)
  for (const title of ['私人星圖', '目錄', '星圖', '找不到']) {
    const result = await open(title)
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.note, /墨綠信封|私人星圖|個人目錄/)
  }
  assert.match((await open('私人星圖', 'dm')).note, /墨綠信封/)
  assert.equal((await open('私人星圖', '陌生')).ok, false)
})


const mark = '<!-- 公開 -->'
test('FR-28：只認首個非空行，群聊目錄另組、連結和反向查詢都不能揭露私頁', async t => {
  const { dir, write, open } = setup(t)
  write('目錄', mark + '\n[[私人星圖]] 私人目錄的說明')
  write('山路', ' \n' + mark + '\n白色路標，經過 [[溪谷]]。另見 [[私人星圖]] 和 [[不存在]]')
  write('溪谷', mark + '\n回程到 [[山路]]')
  write('藏字', '這裡是正文\n' + mark)
  write('錯字', '<!--公開-->\n內文')
  const pub = (await open('山路')).note
  assert.match(pub, /白色路標/)
  assert.match(pub, /連到這頁的：溪谷/)
  assert.doesNotMatch(pub, /私人星圖|不存在|<!--/)
  for (const text of [(await open('目錄')).note, systemText(dir, { memFile: path.join(dir, 'mem'), publicOnly: true, wiki: true })]) {
    assert.match(text, /山路/)
    assert.doesNotMatch(text, /藏字|錯字|私人星圖|私人目錄|白色路標/)
  }
  assert.equal((await open('私人星圖')).note, (await open('從未建過')).note)
  assert.match((await open('山路', 'dm')).note, /私人星圖/)
  assert.match(systemText(dir, { memFile: path.join(dir, 'mem'), wiki: true }), /私人星圖/)
  assert.doesNotMatch(maiSystem(dir, { group: true }), /私人星圖|墨綠信封/)
  write('山路', '改回私人')
  assert.equal((await open('山路')).ok, false)
  assert.doesNotMatch((await open('溪谷')).note, /山路/)
})

test('FR-28：語音或遊戲即使共用私訊工具，也只能看公開頁且不能用 my_files 直接操作認識', async t => {
  const { dir, write, open } = setup(t)
  const { filesTool } = await import('../dsh-bridge/lib/mind.js')
  const exec = { publicOnly: true, agent: { session: { header: { id: 'dm' } } } }
  const tool = wikiOpenTool({ state: { sessionId: 'dm' } }, null, { dir })
  write('山路', mark + '\n白色路標')
  assert.equal((await tool.execute({ title: '山路' }, exec)).ok, true)
  assert.equal((await tool.execute({ title: '私人星圖' }, exec)).ok, false)
  for (const action of ['list', 'read', 'write', 'append', 'replace']) {
    const r = await filesTool(dir).execute({ action, path: action === 'list' ? '認識' : '認識\\私人星圖.md', text: '改了', old: '信封' }, exec)
    assert.equal(r.ok, false, action)
    assert.doesNotMatch(r.note, /私人星圖|墨綠信封/)
  }
  assert.match((await open('私人星圖', 'dm')).note, /墨綠信封/)
})



function memories(dir, groupOnly, more = {}) {
  return createAutoRecall({ home: dir, talkFile: path.join(dir, 'talk'), vecFile: path.join(dir, 'vec'),
    groupOnly, touch: false, reload: true, embed: async rows => rows.map(() => [0, 1]),
    rank: async (_, rows) => rows.map(() => 9), ...more })
}

test('FR-28：認識頁只進主動查詢，公開遮蔽版也有向量，改回私人立即失效', async t => {
  const { dir, write } = setup(t)
  write('山路', mark + '\n白色路標，見 [[私人星圖]]')
  const dm = memories(dir, false), group = memories(dir, true)
  const query = '我想查這條路'
  assert.equal(await dm.warm(), 3)
  assert.equal(await dm.warm(), 0)
  for (const rec of [dm, group]) {
    assert.deepEqual(await rec.cards(query), [])
    assert.deepEqual(await rec.loose(query, { skipTop: 0 }), [])
    for (const only of ['dm', 'group']) assert.deepEqual(await rec.cards('私人星圖', { lookup: { only } }), [])
  }
  const full = JSON.stringify(await dm.cards(query, { lookup: {} }))
  assert.match(full, /墨綠信封/)
  assert.match(full, /私人星圖/)
  const shown = JSON.stringify(await group.cards(query, { lookup: {} }))
  assert.match(shown, /白色路標/)
  assert.doesNotMatch(shown, /私人星圖|墨綠信封/)
  write('山路', '白色路標')
  assert.deepEqual(await group.cards('山路', { lookup: {} }), [])
  assert.deepEqual(await dm.cards('私人星圖', { lookup: { group: true } }), [])
})

test('FR-28：新頁和短正文可立即精確查，向量逾時、出錯或舊卡尚在都一樣', async t => {
  const { dir, write } = setup(t)
  const { AUTO } = await import('../dsh-bridge/lib/recall.js')
  const old = AUTO.deadlineMs
  t.after(() => { AUTO.deadlineMs = old })
  AUTO.deadlineMs = 40
  await memories(dir, false).warm()
  write('花圃', '澆水')
  for (const embed of [async () => null, async () => { throw Error() }, () => new Promise(() => {}), undefined]) {
    const rec = memories(dir, false, embed ? { embed } : {})
    for (const q of ['花圃', '浇水']) assert.match((await rec.cards(q, { lookup: {}, minChars: 2 }))[0].text, /澆水/)
  }
  assert.deepEqual(await memories(dir, false, { frame: () => false }).cards('花圃', { lookup: {} }), [])
  write('山路', mark + '\n新的登山口')
  const rec = memories(dir, false, { embed: async () => { write('山路', '不再公開'); return [[0, 1]] } })
  await memories(dir, false).warm()
  assert.deepEqual(await rec.cards('山路', { lookup: { group: true }, minChars: 2 }), [])
})


test('FR-38：模型收到的開場、歷史和工具回傳都遵守公開範圍，語音插話另起一輪', async t => {
  const { createMind } = await import('../dsh-bridge/lib/mind.js')
  const { groupHistory } = await import('../dsh-bridge/lib/group.js')
  const { dir, write } = setup(t)
  const talkFile = path.join(dir, 'talk'), actsFile = path.join(dir, 'acts'), at = Date.now() - 10000
  const acts = [{ at, name: 'wiki_open', what: '私人星圖', got: '墨綠信封' },
    { at, name: 'my_files', what: 'read 認識/私人星圖.md', got: '墨綠信封' }]
  fs.writeFileSync(actsFile, acts.map(x => JSON.stringify(x)).join('\n'))
  fs.writeFileSync(talkFile, JSON.stringify({ at: new Date(at + 1), kind: 'say', me: '上次聊過', her: ['好啊'] }))
  const hidden = /墨綠信封|私人星圖/
  assert.doesNotMatch(JSON.stringify(groupHistory([{ at: new Date(at - 1), place: '甲群', text: '早', speaker: '小白' }], acts, '甲群')), hidden)
  write('山路', mark + '\n白色路標')
  for (const mode of ['群聊', '遊戲', '語音', '插話']) {
    const prompts = []
    const sid = 'dm'
    const tool = wikiOpenTool({ state: { sessionId: sid } }, null, { dir })
    let started = 0, finished = 0
    const end = Promise.withResolvers()
    const mind = createMind({ dir, talkFile, actsFile, memFile: path.join(dir, 'mem'), openingFile: '', eventsFile: '', log: () => {},
      audience: mode === '群聊' ? '群裡' : '', publicOnly: mode === '遊戲', tools: () => [tool], toolOn: () => true,
      ask: async ({ messages }) => {
        prompts.push(JSON.stringify(messages))
        if (mode === '插話' && started === 1) {
          await mind.sc.prompt({ sessionId: sid, mode: 'steer', content: [{ text: '（語音頻道）哈囉' }] })
          return { usage: {}, message: { content: '好' } }
        }
        return { usage: {}, message: messages.at(-1).role === 'user' && started > 0
          ? { content: '', tool_calls: [{ id: 'w', type: 'function', function: { name: 'wiki_open', arguments: '{"title":"山路"}' } }] }
          : { content: '看到了' } }
      } })
    mind.on('session/event', (_, event) => {
      if (event.type === 'turn/start') started++
      if (event.type === 'turn/end' && ++finished === (mode === '插話' ? 2 : 1)) end.resolve()
    })
    await mind.react('你好')
    assert.doesNotMatch(prompts.shift(), hidden)
    await mind.sc.prompt({ sessionId: sid, content: [{ text: mode === '語音' ? '（語音頻道）哈囉' : '你好' }] })
    await end.promise
    if (mode === '插話') assert.match(prompts.shift(), hidden)
    assert.match(prompts.join(''), /白色路標/, mode)
    assert.doesNotMatch(prompts.join(''), hidden, mode)
  }
})


test('FR-38：主動查詢保留原題，跨段也找得到，未經重排不標已重排，交付前再次核對', async t => {
  const { createMemoryFor } = await import('../src/her.js')
  const { dir, write } = setup(t)
  const auto = memories(dir,false)
  let revoked = false
  const make = createMemoryFor(auto, { groupLog:path.join(dir,'group.jsonl'), freshChat:()=>[], peopleOf:()=>null,
    privateRows:()=>{ if (revoked) write('汀晚','已收回'); return [] }, rank:async(_,docs)=>docs.map(()=>2) })
  const group = make(memories(dir,true))
  write('汀晚',mark + '\n' + '甲'.repeat(594) + '跨段的藍信封')
  let hits
  assert.match(await group({query:'汀晚'}, h => { hits=h }), /認識 汀晚/)
  assert.equal(hits.find(h => h.src === '認識 汀晚').ranked, false)
  assert.match(await group({query:'跨段的藍信封'}),/跨段的藍信封/)
  revoked = true
  assert.doesNotMatch(await group({query:'跨段的藍信封'}, h => {hits=h}) + JSON.stringify(hits), /認識 汀晚/)
  assert.doesNotMatch(await make(auto)({query:'已收回'}, undefined, undefined, true),/認識 汀晚/)
})

test('FR-28：Minecraft 借私訊送進遊戲訊息時，新舊架構均只看公開頁', async t => {
  const { createHome } = await import('../dsh-bridge/lib/home.js')
  const { createMind } = await import('../dsh-bridge/lib/mind.js')
  const { createMc } = await import('../dsh-bridge/lib/mc.js')
  const { dir, write } = setup(t)
  write('山路',mark + '\n白色路標')
  for (const arch of ['', 'mai']) {
    const seen = [], talkFile = path.join(dir,arch+'talk')
    let home
    const mind = createMind({ dir, talkFile, memFile:path.join(dir,'m'), actsFile:'', eventsFile:'', openingFile:'', log:()=>{},
      arch:()=>arch, tools:()=>[wikiOpenTool(home,null,{dir})], toolOn:()=>true, handExtra:()=>['wiki_open'],
      chatLines:()=>'', maiFrame:async()=>({chat:'',samples:[]}),
      memory:async(_args,_report,_inspect,restricted)=>restricted?'公開查詢':'私人星圖',
      pending:async(_kind,_said,restricted)=>restricted?'公開提示':'私人星圖',
      ask: async ({messages}) => {
        seen.push(JSON.stringify(messages))
        const name = seen.length === 1 ? 'wiki_open' : arch && seen.length === 2 ? 'query_memory' : arch ? 'wait' : ''
        return { usage:{}, message:{content:name?'':'（不說話）',tool_calls:name?[{type:'function',id:'k'+seen.length,function:{name,arguments:'{"title":"山路","query":"山路"}'}}]:[]} }
      } })
    let clock = new Date(2026, 11, 15, 16)
    home = createHome({sessionController:mind.sc,on:mind.on,get:()=>undefined},{now:()=>clock,wakeFacts:(_since,publicOnly)=>publicOnly?'遊戲紀錄':'私人星圖',dir,talkFile,stateFile:path.join(dir,arch+'state'),groupLogFile:'',send:()=>{},log:()=>{},embed:async()=>null})
    const mc = createMc({tell:text=>home.tell(text,'mc'),timers:false})
    t.after(()=>{home.dispose();mc.close()})
    await mc.onEvent({kind:'chat',who:'路人',text:'汀晚讀一下'})
    assert.ok(seen.some(s=>s.includes('白色路標')),arch)
    if (arch) assert.ok(seen.some(s=>s.includes('公開查詢') && s.includes('公開提示')))
    assert.ok(seen.every(s=>!/私人星圖|墨綠信封/.test(s)))
    for (const sub of ['mc','au']) {
      seen.length = 0
      home.restFor({minutes:10})
      await home.tell('遊戲在休息時傳來',sub)
      clock = new Date(clock.getTime()+11*60_000)
      assert.equal((await home.tick()).woke,true)
      assert.match(seen[0],/遊戲在休息時傳來/)
      assert.doesNotMatch(seen.join(''),/私人星圖|墨綠信封/)
    }
  }
})


test('FR-28：Among Us 綁定目前的遊戲對話，換段後舊編號失效，只有公開頁可開', async t => {
  const { dir, write } = setup(t)
  write('遊戲規則',mark+'\n開會前的事')
  let sid = '遊戲一'
  const open = wikiOpenTool({state:{sessionId:'私訊'}},null,{dir, gameSession:()=>sid})
  const ask = (title,publicOnly=true) => open.execute({title},{publicOnly,agent:{session:{header:{id:'遊戲一'}}}})
  assert.match((await ask('遊戲規則')).note,/開會前/)
  assert.equal((await ask('私人星圖')).ok,false)
  assert.equal((await ask('遊戲規則',false)).ok,false)
  sid = '遊戲二'
  assert.equal((await ask('遊戲規則')).ok,false)
})
