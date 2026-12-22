import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { maiRound, replyRe } from '../dsh-bridge/lib/mai.js'
import { replyMessages } from '../dsh-bridge/lib/mind.js'
import { clipReplyLine, createGroup } from '../dsh-bridge/lib/group.js'
import { twReady } from '../dsh-bridge/lib/tw.js'

await twReady


function scene(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-aim-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  let now = Date.now()
  const place = 'QQ・' + path.basename(dir)
  const spokeAt = {}
  
  async function say(who, id, text, answer, { called = false, room = place, explicit = true, history = '', again = false, extra = '', first = '' } = {}) {
    now += 1000
    spokeAt[who] = now
    const input = '[' + id + '] ' + who + '（' + place + '）' + (called ? '（叫你）' : '') + '：' + text
    const events = []
    let frame, rec, plans = 0, drafts = 0
    await maiRound({ dir, now: () => now, group: true, sid: 'group', lessonPlace: room,
      text: (history ? '[99] 路人（' + place + '）：路過' : input) + extra.replaceAll('群名', place),
      heard: who + '：' + text, kind: 'plugin:xiaxi-group', tools: new Map(), againTell: () => again,
      chatLines: () => history || '[' + id + '] ' + who + '：' + text.replace(/\s+/g, ' '),
      frame: ({ heard }) => ({ target: heard.split('：').slice(1).join('：'), who, chat: input, place, spokeAt }),
      post: s => s, echo: (_, said) => first && said === first ? first : '', speak: a => { frame = a; return replyMessages(dir, a) },
      record: r => { rec = r },
      emit: (_, type, e) => { if (type === 'assistant/message' && e.stage === 'speak' && !e.inner) events.push(e) },
      ask: async ({ tools }) => {
        if (!tools) return { message: { content: first && drafts++ === 0 ? first : answer } }
        const args = { chat_anlyze: '大家在接話。', msg_id: explicit ? String(id) : '' }
        return { message: { tool_calls: [{ id: String(++plans), type: 'function', function: { name: 'reply', arguments: JSON.stringify(args) } }] } }
      },
    })
    return { rec, plans, frame, prompt: rec.writes[0]?.text, re: events[0]?.re, inferred: events[0]?.inferred, said: events[0]?.message.content[0].text }
  }
  return { say, advance: ms => { now += ms } }
}

const other = '（回覆 丙那則「那個字是什麼（）」）\n@丙  写'
test('FR-38：引文內有括號和引號，紀錄只記本人新話，引用的圖也不算這則傳的', () => {
  assert.deepEqual(replyRe({ id: '2', speaker: '乙', text: other }), { no: 2, who: '乙', text: '写' })
  const text = '（回覆 丙那則「看（「字」）[圖片]」，那則有 1 個圖或檔）\n@丙  明天'
  assert.deepEqual(replyRe({ id: '3', speaker: '乙', text }, '圖是車票。'), { no: 3, who: '乙', text: '明天' })
})

test('FR-38、D-13：乙回丙猜字，短稿又接了甲那句，不把引用、紀錄和已回提醒掛給乙', async t => {
  const { say } = scene(t)
  await say('甲', 1, '（回覆 你那則「好」）\n@你 嘴硬一個', '嘴硬你妹', { called: true })
  const r = await say('乙', 2, other, '你才嘴硬')
  assert.equal(r.frame.target, '写')
  assert.match(r.prompt, /乙這則是在回覆丙那則/)
  assert.ok(r.frame.chat.includes('那個字是什麼'))
  assert.equal(r.said, '你才嘴硬')
  assert.equal(r.re, undefined)
  assert.equal(r.plans, 1)
  assert.equal(r.rec.writes.length, 1)
  assert.deepEqual(r.rec.misattr, { reason: 'prev-overlap', len: 2 })
  assert.equal((await say('丁', 3, '你還在嗎', '還在', { called: true })).said, '還在')
  assert.equal((await say('乙', 2, other, '是這個字', { again: true })).plans, 1)
})

test('FR-38：換人時也核對簡繁與改稿後的字，不綁定某個詞或反問句型', async t => {
  const { say } = scene(t)
  await say('甲', 1, '你真倔强', '哪有倔強')
  const result = await say('乙', 2, '@丙 桃子', '倔強什麼啊', { first: '桃子什麼桃子', extra: '\n[3] 丁（群名）：路過' })
  assert.equal(result.rec.writes.length, 2)
  assert.equal(result.said, '倔強什麼啊')
  assert.equal(result.re, undefined)
  assert.match(result.prompt, /乙這則是在對丙說/)
})

test('FR-38：正常換人、直接叫她、自己提過相同詞、長回答、前文和省略編號都照舊', async t => {
  for (const [text, answer, called] of [
    [other, '寫字的寫', false], [other, '你才嘴硬', true], ['你又來了', '你才嘴硬', false],
    [other.replace('写', '嘴硬'), '你才嘴硬', false], [other.replace('那個字', '嘴硬'), '你才嘴硬', false],
    [other, '你才嘴硬 我們剛才在說的是另外一件事', false],
    ['（回覆 你那則「好」）\n@你 字', '你才嘴硬', false],
  ]) {
    const { say } = scene(t)
    await say('甲', 1, '你嘴硬', '哪有嘴硬')
    const r = await say('乙', 2, text, answer, { called })
    assert.equal(r.said, '[2] ' + answer, text)
    assert.equal(r.re.who, '乙')
    assert.equal(r.rec.misattr, undefined)
  }
  const { say } = scene(t)
  const p = await say('乙', 6, '前文', '是', { history: '[6] 乙：前文' })
  assert.equal(p.said, '[6] 是')
  assert.equal(p.re.no, 6)
  assert.equal((await say('甲', 8, '你呢', '還好', { called: true, explicit: false })).re.no, 8)
})

test('FR-38：不同群號、隔過三十秒或上一人只是引用這個詞，都不會串用對象，沉默則保留', async t => {
  const a = scene(t)
  await a.say('甲', 1, '你嘴硬', '哪有嘴硬', { room: 'qq:1' })
  assert.equal((await a.say('乙', 2, other, '你才嘴硬', { room: 'qq:2' })).said, '你才嘴硬')
  const b = scene(t)
  await b.say('甲', 1, '你嘴硬', '哪有嘴硬')
  b.advance(31000)
  assert.equal((await b.say('乙', 2, other, '你才嘴硬')).re.who, '乙')
  const c = scene(t)
  await c.say('甲', 1, '（回覆 你那則「嘴硬」）\n@你 早安', '哪有嘴硬')
  assert.equal((await c.say('乙', 2, other, '你才嘴硬')).said, '[2] 你才嘴硬')
  const d = scene(t)
  await d.say('甲', 1, '你嘴硬', '哪有嘴硬')
  await d.say('丁', 4, '嗯', '（不說話）')
  assert.equal((await d.say('乙', 2, other, '你才嘴硬')).re, undefined)
})


function bridge(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-route-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = n => path.join(dir, n)
  const rows = n => fs.readFileSync(file(n), 'utf8').trim().split('\n').map(s => JSON.parse(s))
  
  function open() {
    const ready = Promise.withResolvers()
    const sessionController = { create: async () => ({ sessionId: 'g' }), rename: async () => {},
      resolveAgent: async () => ({ agent: { followup: () => { ready.resolve() } } }) }
    const g = createGroup({ sessionController, on: () => () => {} }, {
      dir, stateFile: file('state'), outboxFile: file('out'), logFile: file('log'), quietFile: file('quiet'),
      restartFile: file('restart'), interestsFile: file('int'), actsFile: file('acts'), log: () => {}, rand: () => 1,
      batch: { quietMs: 0, maxMs: 0, calledMs: 0 }, gate: async d => d, split: { max: 4, baseMs: 0, perCharMs: 0, maxMs: 0 },
    })
    const hear = (room, messageId) => g.hear({ speaker: '甲', text: '測試', room, messageId, place: '群' + room, called: true })
    return { g, hear, ready: ready.promise }
  }
  return { open, out: () => rows('out'), mine: () => rows('log').filter(r => r.mine), file }
}

test('FR-28：重開後舊的 Discord 引用仍送到原頻道，QQ 的紀錄也留在原群', async t => {
  const { open, out, mine } = bridge(t)
  const a = open()
  a.hear('dc:1', 'd1')
  a.hear('qq:55', 'qq:55:9')
  a.hear('dc:2', 'd2')
  a.g.dispose()
  const { g } = open()
  try {
    await g.send('[1] 好啊', undefined, { re: { no: 1, who: '甲' } })
    await g.send('可以', 2)
    assert.deepEqual(out().map(r => [r.room, r.replyTo]), [['dc:1', 'd1'], ['qq:55', '9']])
    assert.deepEqual(mine().map(r => r.place), ['群dc:1', '群qq:55'])
  } finally { g.dispose() }
})

test('FR-28：Mai 逐行核對原群，過期、跨群或編號不合都不記成引用，沒有前綴的接話照舊', async t => {
  const { open, out, mine } = bridge(t)
  const { g, hear, ready } = open()
  try {
    hear('dc:1', 'd1')
    await ready
    hear('qq:55', 'qq:55:9')
    const say = (text, no) => g.send(text, undefined, { re: { no, who: '甲', text: '測試' } })
    await say('[1] 正確\n[2] 第二行', 1)
    await say('[2] 跨群', 2)
    await say('[999] 過期', 999)
    await say('[1] 編號不合', 9)
    await say('接話', 1)
    assert.deepEqual(out().map(r => r.room), Array(6).fill('dc:1'))
    assert.deepEqual(out().map(r => r.replyTo), ['d1', undefined, undefined, undefined, undefined, undefined])
    assert.deepEqual(mine().map(r => r.re?.no), [1, undefined, undefined, undefined, undefined, 1])
    await g.send('手動指定', 2)
    assert.equal(out().at(-1).room, 'qq:55')
  } finally { g.dispose() }
})

test('FR-38：他回覆第三人的純附件時保留本則圖片，回覆前文時也分開引文和本人新話', async t => {
  const { say } = scene(t)
  const a = await say('乙', 5, '（回覆 丙（小名）那則，那則有 1 個圖或檔）\n@丙（小名） 看這張[圖片]', '真的')
  assert.equal(a.frame.target, '看這張[圖片]')
  assert.match(a.prompt, /乙這則是在回覆丙（小名）那則/)
  assert.equal(a.re.text, '看這張[圖片]')
  const b = await say('乙', 6, '', '收到', { history: '[6] 乙：' + other.replace('\n', ' ') })
  assert.equal(b.frame.target, '写')
  assert.equal(b.re.text, '写')
})

test('FR-28：舊紀錄已修剪時，Mai 留在本輪頻道，不掛未知頻道的舊編號', async t => {
  const { open, file, out, mine } = bridge(t)
  const a = open()
  a.hear('dc:9', 'd9')
  a.g.dispose()
  fs.writeFileSync(file('log'), '')
  const { g, hear, ready } = open()
  try {
    hear('dc:3', 'd3')
    await ready
    await g.send('[1] 沒有舊紀錄', undefined, { re: { no: 1, who: '甲' } })
    assert.equal(out().at(-1).room, 'dc:3')
    assert.equal(out().at(-1).replyTo, undefined)
    assert.equal(mine().at(-1).re, undefined)
  } finally { g.dispose() }
})

test('FR-38：上一人只用直接叫她也算上一段，撤銷歸屬時稿件每行自帶的編號都不生效', async t => {
  for (const explicit of [false, true]) {
    const { say } = scene(t)
    const prev = await say('甲', 1, '你嘴硬', '哪有嘴硬', { called: true, explicit })
    assert.equal(prev.re.no, 1)
    const r = await say('乙', 2, other, '[2] 你才嘴硬\n［345678］ 哈')
    assert.equal(r.re, undefined)
    assert.equal(r.said, '你才嘴硬\n哈')
  }
})

test('FR-38：信箱不是標記別人，壓成前文的巢狀引文也不算上一人的新話', async t => {
  const a = scene(t)
  await a.say('甲', 1, '今天好嗎', '今天還好')
  const email = await a.say('乙', 2, '我的信箱是 test@example.org', '今天寄給你')
  assert.equal(email.re.no, 2)
  const b = scene(t)
  const history = '[1] 甲：' + clipReplyLine('（回覆 丙那則「看（「字」） 嘴硬」）\n@丙 早安')
  assert.equal((await b.say('甲', 1, '', '哪有嘴硬', { history })).re.text, '早安')
  assert.equal((await b.say('乙', 2, other, '你才嘴硬')).re.no, 2)
})

test('FR-28：沒有接話紀錄也逐行核對，禁言攔下首行就不能沿用上次發話的群', async t => {
  const { open, file, out } = bridge(t)
  const { g, hear, ready } = open()
  try {
    hear('dc:1', 'd1')
    await ready
    hear('qq:55', 'qq:55:9')
    await g.send('[2] 甲\n[2] 乙')
    assert.deepEqual(out().map(r => [r.room, r.replyTo]), [['dc:1', undefined], ['dc:1', undefined]])
    await g.send('回原群', 2)
    fs.writeFileSync(file('quiet'), JSON.stringify({ rooms: { 'dc:1': true } }))
    assert.equal(await g.send('第一行\n第二行'), false)
    assert.deepEqual(out().map(r => r.text), ['甲', '乙', '回原群'])
  } finally { g.dispose() }
})

test('FR-28：舊狀態檔比聊天紀錄少一則時，仍能找回已存的 Discord 引用', async t => {
  const { open, file, out } = bridge(t)
  fs.writeFileSync(file('state'), JSON.stringify({ seq: 1, ids: { 1: 'd1' }, lastRoom: 'dc:2' }))
  fs.writeFileSync(file('log'), [1, 2].map(no => JSON.stringify({ no, speaker: '甲', place: '甲群', room: 'dc:' + no })).join('\n') + '\n')
  const { g } = open()
  try {
    assert.equal(await g.send('回舊頻道', 1), true)
    assert.equal(out()[0].room, 'dc:1')
  } finally { g.dispose() }
})

test('FR-28：手動編號決定整批的目的群，首行和後續前綴都不能改群', async t => {
  const { open, out } = bridge(t)
  const { g, hear, ready } = open()
  try {
    hear('dc:1', 'd1')
    await ready
    hear('qq:55', 'qq:55:9')
    await g.send('[1] 甲\n[1] 乙', 2)
    assert.deepEqual(out().map(r => [r.room, r.replyTo]), [['qq:55', '9'], ['qq:55', undefined]])
  } finally { g.dispose() }
})

test('FR-28：重開後不靠聊天原文也能按編號找到舊頻道，舊表遇到重編則不投到預設頻道', async t => {
  const { open, file, out } = bridge(t)
  const a = open()
  a.hear('dc:1', 'd1')
  a.hear('dc:2', 'd2')
  a.g.dispose()
  fs.writeFileSync(file('log'), '')
  const b = open()
  try {
    assert.equal(await b.g.send('原頻道', 1), true)
    assert.equal(out()[0].room, 'dc:1')
  } finally { b.g.dispose() }
  fs.writeFileSync(file('state'), JSON.stringify({ seq: 1, ids: { 1: 'd3' }, places: { 小屋: 'dc:3' } }))
  fs.writeFileSync(file('log'), [1, 9000].map(no => JSON.stringify({ no, place: '舊群', room: 'dc:1' })).join('\n') + '\n')
  const c = open()
  try {
    assert.equal(await c.g.send('不明', 1), false)
    assert.equal(out().length, 1)
  } finally { c.g.dispose() }
})

test('FR-28：實際引用和沒填編號的接話分開記，群友插話和多人點名不會換人',async t=>{
  const {exchanges}=await import('../dsh-bridge/lib/acquaintances.js')
  const {open,file}=bridge(t)
  const {g}=open()
  t.after(()=>g.dispose())
  const call=(speaker,n,called)=>g.hear({speaker,text:'我來了',room:'qq:88',place:'群',messageId:'qq:88:'+n,called,uid:'qq:'+n})
  call('甲',1,false)
  call('乙',2,true)
  await new Promise(resolve=>setTimeout(resolve,10))
  await g.send('答甲',1)
  const rows=fs.readFileSync(file('log'),'utf8').trim().split('\n').map(s=>JSON.parse(s))
  assert.deepEqual(exchanges(rows).map(x=>x.name),['甲'])
  const r=await scene(t).say('甲',1,'我來了','大家好',{called:true,explicit:false,extra:'\n[2] 乙（群名）（叫你）：我來了'})
  assert.equal(r.re?.no,2)
  const multi=[{...rows[0],called:true},rows[1],{...rows.at(-1),replyNo:undefined,re:r.re,inferred:r.inferred}]
  assert.deepEqual(exchanges(multi),[])
  assert.equal(exchanges(multi.slice(1))[0].name,'乙')
  const chosen=await scene(t).say('甲',1,'我來了','乙早',{called:true,explicit:true})
  assert.equal(exchanges([...multi.slice(0,2),{...multi[2],re:chosen.re,inferred:chosen.inferred}])[0].name,'甲')
})

test('FR-28、FR-38：推定對象在純文字和跟圖的事件都能傳到群聊紀錄，原有引用欄位不變',async t=>{
  const {listenSpoken}=await import('../dsh-bridge/lib/home.js')
  const {open,mine}=bridge(t)
  const {g,hear,ready}=open()
  t.after(()=>g.dispose())
  hear('qq:88','qq:88:11')
  await ready
  let fire,done
  listenSpoken({on:(_,fn)=>{fire=fn}},'g',(text,no,extra)=>{done=g.send(text,no,extra)})
  const re={no:1,who:'甲',text:'測試'}
  for(const sticker of [null,{scope:'qq:99',face:{no:1},text:'[表情包]'}]){
    fire({id:'g'},{type:'assistant/message',data:{message:{content:[{type:'text',text:'大家好'}]},re,inferred:true,sticker}})
    await done
    assert.deepEqual(mine().at(-1).re,re)
    assert.equal(mine().at(-1).inferred,true)
  }
})

test('FR-28：回甲的續行和跟圖不算回給中途插話的乙，真正引用乙的另一行才算', async t => {
  const { exchanges } = await import('../dsh-bridge/lib/acquaintances.js')
  for (const planned of [false, true]) {
    const { open, mine, file } = bridge(t)
    const { g } = open()
    t.after(() => g.dispose())
    const where = { room: 'qq:88', place: '群' }
    g.hear({ ...where, speaker: '甲', uid: 'qq:11', text: '甲問書', messageId: 'qq:88:1' })
    const extra = { afterFace: { scope: 'qq:88', face: { no: 1 }, text: '[表情包]' } }
    if (planned) extra.re = { no: 1, who: '甲', text: '甲問書' }
    await g.send('這本書不錯\n結局很好看', planned ? undefined : 1, extra)
    g.hear({ ...where, speaker: '乙', uid: 'qq:22', text: '玩遊戲嗎', called: true, messageId: 'qq:88:2' })
    await g.send('補一句\n[2] 晚點玩', 1)
    const [a, b] = fs.readFileSync(file('log'), 'utf8').trim().split('\n').map(s => JSON.parse(s)).filter(r => !r.mine)
    const [first, second, picture, , answer] = mine()
    assert.equal(second.text, '結局很好看')
    assert.equal(picture.text, '[表情包]')
    assert.equal(answer.replyNo, 2)
    
    for (const rows of [[a, first, b, second, picture], [a, first, second, b, picture]]) {
      const log = [...rows, answer].map((r, i) => ({ ...r, at: new Date(1000 * i).toISOString() }))
      assert.deepEqual(exchanges(log.slice(0, -1)).map(x => x.name), ['甲'])
      assert.deepEqual(exchanges(log).map(x => [x.name, x.reply]), [['甲', '這本書不錯'], ['乙', '晚點玩']])
    }
  }
})
