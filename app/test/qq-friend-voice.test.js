
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createFriendChat } from '../dsh-bridge/lib/friend-chat.js'
import { mediaTurn } from '../dsh-bridge/lib/senses.js'
import { friendKey, setPicked, writeStatus } from '../src/providers/bridges.js'

const me = '770001', id = '770002', other = '770003'
const tick = () => new Promise(resolve => setImmediate(resolve))
const voice = (text = '原音') => ({ type: 'audio/mpeg', kind: 'audio', data: Buffer.from(text).toString('base64') })


function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friend-voice-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const calls = [], heard = [], logs = [], state = { rest: false }
  const login = account => {
    writeStatus('qq', { connected: true, me: account, friendsAt: Date.now(), friends: [id, other].map(id => ({ id, name: '小林' })) }, { dir })
    for (const who of [id, other]) setPicked('qq', friendKey(account), who, true, [], path.join(dir, 'bridges.json'))
  }
  login(me)
  const ask = async (body, opts) => {
    calls.push({ official: Boolean(opts.official), body: JSON.stringify(body) })
    if (opts.official && options.failOfficial) throw Error('模擬官方逾時')
    return { message: { content: options.answer ? options.answer() : '加油' }, usage: { prompt_tokens: 10 } }
  }
  const gemini = () => ({ name: 'Gemini', model: 'gemini-3.8-flash', cfg: { key: 'mock' } })
  const start = () => createFriendChat({
    dir, persona: () => '', knowing: () => false, resting: () => state.rest, log: s => logs.push(s),
    views: async files => files.split('\n').map(file => file.endsWith('.mp3')
      ? { type: 'media', media: { kind: 'audio', mime: 'audio/mp3', file, data: fs.readFileSync(file).toString('base64') } }
      : { type: 'image_url', image_url: { url: 'data:image/png;base64,SU1H' } }),
    hear: null,
    hearLater: file => {
      heard.push(fs.readFileSync(file, 'utf8'))
      return options.hear ? options.hear(heard.length) : { ok: true, text: '我明天要考微積分' }
    },
    ask: (body, opts) => mediaTurn(ask, { gemini, enabled: () => options.on !== false })(body, opts),
  })
  let chat = start(), seq = 0
  const call = (action, args = {}) => chat({ action, me, id, ...args })
  const receive = (text, images = [], args = {}) => call('receive', { text, images, messageId: String(++seq), ...args })
  const sent = (draft, args = {}) => call('sent', { ticket: draft.ticket, count: draft.lines.length, ...args })
  const base = path.join(dir, 'qq-friends', me, id)
  const rows = () => JSON.parse(fs.readFileSync(path.join(base, 'chat.json'), 'utf8'))
  return { call, receive, sent, calls, heard, logs, state, login, rows, base, dir, restart: () => { chat = start() } }
}

test('FR-28：正式好友接線保留 Gemini 原音，只在後續使用本機轉字', () => {
  const source = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8')
  assert.ok(/createFriendChat\(\{[^}]*views:\s*officialViews,\s*hear:\s*null,\s*hearLater:\s*hearDirect/.test(source))
})

test('FR-28：當輪只送原音，確認不等轉字，緊接的追問會等轉字並收齊等候期間的新話', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice()])
  const draft = await e.call('reply')
  assert.equal(e.calls.length, 1)
  assert.equal(e.calls[0].official, true)
  assert.ok(e.calls[0].body.includes(voice().data))
  assert.doesNotMatch(e.calls[0].body, /語音轉字|微積分|qq-friends|770001|770002/)
  assert.equal(e.heard.length, 0)
  assert.equal((await e.sent(draft, { ticket: '另一批' })).ok, false)
  assert.equal(e.heard.length, 0)
  assert.equal((await e.sent(draft)).ok, true)
  assert.deepEqual(e.heard, ['原音'])
  assert.equal(e.rows()[0].text, '[語音]')
  await e.receive('你猜我考哪一科')
  const next = e.call('reply')
  await tick()
  assert.equal(e.calls.length, 1)
  assert.equal((await e.call('reply')).ok, false)
  await e.receive('明天上午喔')
  gate.resolve({ ok: true, text: ' 我明天要考微積分 ' })
  assert.ok((await next).ticket)
  assert.equal(e.calls.length, 2)
  assert.equal(e.calls[1].official, false)
  assert.match(e.calls[1].body, /\[語音\]\\n語音轉字：我明天要考微積分.*你猜我考哪一科.*明天上午喔/)
  assert.doesNotMatch(e.calls[1].body, /"type":"media"|qq-friends/)
  assert.doesNotMatch(fs.readFileSync(path.join(e.dir, 'friend-events.jsonl'), 'utf8'), /微積分|770002|qq-friends/)
})

test('FR-28：官方逾時或關閉時當輪仍只給原腦未聽見提示，確認後才轉字，重開仍能接話', async t => {
  for (const on of [true, false]) {
    const e = setup(t, { failOfficial: true, on })
    await e.receive('[語音]', [voice()])
    const draft = await e.call('reply')
    assert.deepEqual(e.calls.map(c => c.official), on ? [true, false] : [false])
    assert.match(e.calls.at(-1).body, /沒有聽到聲音/)
    assert.doesNotMatch(e.calls.at(-1).body, /微積分|語音轉字|"type":"media"/)
    assert.equal(e.heard.length, 0)
    await e.sent(draft)
    await tick()
    e.restart()
    await e.receive('猜猜看')
    await e.call('reply')
    assert.match(e.calls.at(-1).body, /語音轉字：我明天要考微積分/)
    assert.equal(e.calls.length, on ? 3 : 2)
    assert.equal(e.heard.length, 1)
  }
})

test('FR-28：十秒逾時照常回，同批只等一次，晚到轉字只補原列', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice()])
  await e.sent(await e.call('reply'))
  await e.receive('第二句')
  const next = e.call('reply')
  await tick()
  t.mock.timers.tick(9999)
  assert.equal(e.calls.length, 1)
  t.mock.timers.tick(1)
  await e.sent(await next)
  assert.doesNotMatch(e.calls[1].body, /語音轉字/)
  await e.receive('第三句')
  const third = await e.call('reply')
  await e.receive('第四句')
  gate.resolve({ ok: true, text: '明天見' })
  await tick()
  await e.sent(third)
  assert.match(e.rows()[0].text, /語音轉字：明天見/)
  assert.equal(e.rows().find(r => r.text === '第四句').done, false)
  await e.call('reply')
  assert.match(e.calls[3].body, /明天見.*第二句.*第三句.*第四句/)
})

test('FR-28：未送出、模型出錯和失效的沉默稿不轉，重試保留原音', async t => {
  for (const why of ['未送出', '模型出錯', '失效']) {
    let bad = why === '模型出錯'
    const e = setup(t, { answer: () => {
      if (bad) throw Error('模型無法回覆')
      return why === '失效' ? '（不說話）' : '加油'
    } })
    await e.receive('[語音]', [voice()])
    if (bad) {
      await assert.rejects(e.call('reply'), /模型無法回覆/)
      bad = false
    } else {
      const draft = await e.call('reply')
      if (why === '失效') {
        e.state.rest = true
        await e.receive('睡了嗎')
        e.state.rest = false
      }
      await e.sent(draft, { count: 0 })
    }
    assert.equal(e.heard.length, 0)
    assert.equal(e.rows()[0].done, false)
    await e.receive('再問一次')
    const retry = await e.call('reply')
    assert.ok(e.calls.at(-1).body.includes(voice().data))
    assert.doesNotMatch(e.calls.at(-1).body, /語音轉字|沒能轉成/)
    await e.sent(retry)
    await tick()
    assert.equal(e.heard.length, 1)
  }
})

test('FR-28：沉默、結果不明和部分送達只轉一次，重複回報不重轉', async t => {
  for (const [answer, ack] of [['（不說話）', { count: 0 }], ['好喔', { count: 0, uncertain: true }], ['好喔\n收到', { count: 1 }]]) {
    const e = setup(t, { answer: () => answer })
    await e.receive('[語音]', [voice()])
    const draft = await e.call('reply')
    if (ack.count) assert.equal(draft.lines.length, 2)
    assert.equal((await e.sent(draft, ack)).ok, true)
    await tick()
    assert.equal((await e.sent(draft, ack)).ok, false)
    assert.equal(e.heard.length, 1)
    assert.match(e.rows()[0].text, /語音轉字：我明天要考微積分/)
  }
})

test('FR-28：圖片不轉字，多段依序處理，失敗、空白、缺檔都只標記該段', async t => {
  const e = setup(t, { hear: n => {
    if (n === 1) throw Error('私密路徑')
    if (n === 2) return { ok: false, text: '不可採用' }
    return { ok: true, text: n === 3 ? '   ' : '好聽' }
  } })
  await e.receive('[語音]', [voice('一'), { type: 'image/png', data: 'SU1H' }, voice('二'), voice('三'), voice('四'), voice('五')])
  const draft = await e.call('reply')
  assert.equal(e.calls[0].body.match(/"type":"media"/g).length, 4)
  fs.unlinkSync(path.join(e.base, 'media', e.rows()[0].files.at(-1)))
  await e.sent(draft)
  await tick()
  assert.deepEqual(e.heard, ['一', '二', '三', '四'])
  const missed = '（這段語音沒能轉成文字）'
  assert.equal(e.rows()[0].text, '[語音]' + missed.repeat(3) + '\n語音轉字：好聽' + missed)
  assert.doesNotMatch(e.logs.join(), /私密路徑|好聽/)
})

test('FR-28：等待和轉字都依登入帳號與好友隔離，切換帳號不會把文字寫錯地方', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice()])
  await e.sent(await e.call('reply'))
  for (const account of [{ me, id: other }, { me: '770004', id }]) {
    e.login(account.me)
    await e.receive('同名', [], { ...account, messageId: '1' })
    assert.ok((await e.call('reply', account)).ticket)
    assert.doesNotMatch(e.calls.at(-1).body, /\[語音\]|語音轉字|微積分|原音|"type":"media"|audio\/mp3|qq-friends/)
    assert.equal(e.calls.at(-1).body.includes(voice().data), false)
  }
  gate.resolve({ ok: true, text: '微積分' })
  await tick()
  assert.equal(e.rows()[0].text, '[語音]\n語音轉字：微積分')
  await e.call('reply', { me: '770004' })
  assert.doesNotMatch(e.calls.at(-1).body, /微積分/)
  assert.equal((await e.call('reply')).ok, false)
})

test('FR-28：只轉本輪核銷且保留的語音，字數外仍待續，二十則外不轉', async t => {
  const e = setup(t)
  await e.receive('[語音]', [voice('待續')])
  await e.receive('字'.repeat(12000))
  await e.sent(await e.call('reply'))
  assert.equal(e.rows().find(r => r.key === '1').done, false)
  assert.equal(e.heard.length, 0)
  for (let i = 1; i <= 22; i++) await e.receive('[語音]', [voice(String(i))])
  await e.sent(await e.call('reply'))
  await tick()
  assert.equal(e.rows().length, 20)
  assert.deepEqual(e.heard, Array.from({ length: 19 }, (_, i) => String(i + 4)))
})

test('FR-28：晚到轉字不復活舊列，不寫入重用同一訊息號的新語音', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice('舊')])
  await e.sent(await e.call('reply'))
  const file = path.join(e.base, 'chat.json')
  const newer = { key: '1', at: Date.now() + 1, files: ['123-2.mp3'], text: '新', done: true }
  fs.writeFileSync(file, JSON.stringify([newer]))
  gate.resolve({ ok: true, text: '舊' })
  await tick()
  assert.deepEqual(e.rows(), [newer])
})

test('FR-28：轉字期間紀錄損壞不覆寫，錯誤日誌只記固定原因', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice()])
  await e.sent(await e.call('reply'))
  const file = path.join(e.base, 'chat.json')
  fs.writeFileSync(file, '壞掉的私人內容')
  gate.resolve({ ok: true, text: '私人語音' })
  await tick()
  assert.equal(fs.readFileSync(file, 'utf8'), '壞掉的私人內容')
  assert.deepEqual(e.logs, ['好友語音的轉字沒存成'])
})

test('FR-28：等轉字時取消資格或進入休息，當次不再問模型', async t => {
  for (const why of ['取消資格', '休息留訊']) {
    const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
    await e.receive('[語音]', [voice()])
    await e.sent(await e.call('reply'))
    await e.receive('還記得嗎')
    const next = e.call('reply')
    await tick()
    if (why === '取消資格') {
      setPicked('qq', friendKey(me), id, false, [], path.join(e.dir, 'bridges.json'))
    } else {
      e.state.rest = true
      await e.receive('晚安')
      e.state.rest = false
    }
    gate.resolve({ ok: true, text: '明天見' })
    assert.equal((await next).ok, false)
    assert.equal(e.calls.length, 1)
    assert.equal(e.rows().find(r => r.text === '還記得嗎').done, false)
  }
})


async function bridgeSetup(t, options = {}) {
  const { createFriendBridge } = await import('../src/providers/qq-friends.js')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friend-voice-bridge-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  setPicked('qq', friendKey(me), id, true, [], path.join(dir, 'bridges.json'))
  const calls = [], heard = [], requests = [], delivered = [], state = { rest: false }
  const chat = createFriendChat({
    dir, persona: () => '', knowing: () => false, resting: () => state.rest, hear: null,
    views: async () => [{ type: 'media', media: { kind: 'audio', mime: 'audio/mp3', data: voice().data } }],
    hearLater: file => { heard.push(file); return options.hear?.(heard.length) ?? { ok: true, text: '只說一次' } },
    ask: async body => {
      calls.push(JSON.stringify(body))
      return { message: { content: await options.answer?.(calls.length) ?? '收到' } }
    },
  })
  const bot = { ready: () => true, call: async (action, args) => {
    if (action === 'get_friend_list') return [{ user_id: id, nickname: '小林' }]
    if (action === 'get_record') return { base64: voice().data }
    if (action !== 'send_private_msg') throw Error('非預期的動作')
    await options.send?.(calls.length)
    delivered.push(args.message[0].data.text)
  } }
  const bridge = createFriendBridge({
    dir, bot, owner: '770005', pause: async ms => options.pause?.(ms),
    request: input => { requests.push(input); return chat(input) },
    publish: () => writeStatus('qq', { connected: true, me, ...bridge.status() }, { dir }),
  })
  const login = async () => { bridge.login(me); await bridge.refresh() }
  await login()
  let seq = 0
  const receive = (message = [{ type: 'record', data: { file: 'voice' } }]) => bridge.handle({
    post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: me, user_id: id, message_id: ++seq, message,
  })
  const rows = () => JSON.parse(fs.readFileSync(path.join(dir, 'qq-friends', me, id, 'chat.json'), 'utf8'))
  return { calls, heard, requests, delivered, state, login, receive, rows }
}

test('FR-28：轉字等候中的新話合併一次，產稿或送出失敗也等下次新話才重問', async t => {
  for (const outcome of ['正常', '產稿失敗', '傳送失敗']) {
    const gate = Promise.withResolvers()
    const e = await bridgeSetup(t, {
      hear: () => gate.promise,
      answer: n => { if (n === 2 && outcome === '產稿失敗') throw Error('模型忙碌') },
      send: n => { if (n === 2 && outcome === '傳送失敗') throw Error('確定沒送出') },
    })
    await e.receive()
    const first = e.receive('第一句')
    await tick()
    const second = e.receive('第二句')
    await tick()
    gate.resolve({ ok: true, text: '前面那段' })
    await Promise.all([first, second])
    assert.equal(e.calls.length, 2, outcome)
    assert.equal(e.requests.filter(r => r.action === 'reply').length, 2, outcome)
    assert.match(e.calls[1], /前面那段.*第一句.*第二句/)
    assert.equal(e.rows().find(r => r.text === '第一句').done, outcome === '正常')
    await e.receive('第三句')
    assert.equal(e.calls.length, 3)
    assert.match(e.calls[2], /第一句.*第二句.*第三句/)
  }
})

test('FR-28：等候時併入的長句不會自動重問原本超出字數的語音', async t => {
  const gate = Promise.withResolvers(), e = await bridgeSetup(t, { hear: () => gate.promise })
  await e.receive()
  const first = e.receive()
  await tick()
  const second = e.receive('字'.repeat(12000))
  await tick()
  gate.resolve({ ok: true, text: '上一段' })
  await Promise.all([first, second])
  assert.equal(e.calls.length, 2)
  assert.equal(e.heard.length, 1)
  assert.equal(e.rows().find(r => r.key === '2').done, false)
})

test('FR-28：重連後兩張稿交錯確認，同一段原音只轉一次，保留最早送達批次', async t => {
  const pausing = Promise.withResolvers(), resume = Promise.withResolvers()
  const writing = Promise.withResolvers(), finish = Promise.withResolvers()
  const e = await bridgeSetup(t, {
    pause: ms => { if (ms) { pausing.resolve(); return resume.promise } },
    answer: n => {
      if (n === 1) return '第一句\n第二句'
      writing.resolve()
      return finish.promise
    },
  })
  const first = e.receive()
  await pausing.promise
  await e.login()
  const second = e.receive('還在嗎')
  await writing.promise
  resume.resolve()
  await first
  const original = e.rows()[0].exchange
  assert.ok(original)
  finish.resolve('在呀')
  await second
  await tick()
  assert.deepEqual(e.delivered, ['第一句', '在呀'])
  assert.equal(e.heard.length, 1)
  assert.equal(e.rows()[0].text, '[語音]\n語音轉字：只說一次')
  assert.equal(e.rows()[0].exchange, original)
  assert.notEqual(e.rows().find(r => r.text === '還在嗎').exchange, original)
})

test('FR-28：等候轉字時休息使這輪失效，醒後的新話仍可觸發下一輪', async t => {
  const gate = Promise.withResolvers(), e = await bridgeSetup(t, { hear: () => gate.promise })
  await e.receive()
  const first = e.receive('第一句')
  await tick()
  e.state.rest = true
  const held = e.receive('休息中')
  await tick()
  e.state.rest = false
  const awake = e.receive('醒了嗎')
  await tick()
  gate.resolve({ ok: true, text: '前面的語音' })
  await Promise.all([first, held, awake])
  assert.equal(e.calls.length, 2)
  assert.match(e.calls[1], /前面的語音.*第一句.*休息中.*醒了嗎/)
  assert.deepEqual(e.delivered, ['收到', '收到'])
})

test('FR-28：正式官方視聽關閉路徑有明確未聽見提示，不交本輪轉字、原音或路徑', async t => {
  const { officialViews } = await import('../dsh-bridge/lib/senses.js')
  const e = setup(t)
  await e.receive('[語音]', [voice()])
  const asked = []
  const chat = createFriendChat({
    dir: e.dir, persona: () => '', knowing: () => false, hear: null,
    views: (text, opts) => officialViews(text, opts, () => false),
    hearLater: () => ({ ok: true, text: '下一輪才看得到' }),
    ask: mediaTurn(async body => { asked.push(JSON.stringify(body)); return { message: { content: '嗯' } } }, { enabled: () => false, gemini: () => null }),
  })
  const draft = await chat({ me, id, action: 'reply' })
  assert.equal(asked.length, 1)
  assert.match(asked[0], /沒有聽到聲音/)
  assert.doesNotMatch(asked[0], /下一輪才看得到|語音轉字|qq-friends|audio\/mp3|"type":"media"/)
  assert.equal(asked[0].includes(voice().data), false)
  await chat({ me, id, action: 'sent', ticket: draft.ticket, count: 1 })
  await tick()
  assert.match(e.rows()[0].text, /語音轉字：下一輪才看得到/)
})

test('FR-28：一則多段語音已輪替，第一段晚到時不再辨識剩下音檔', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice('舊一'), voice('舊二')])
  await e.sent(await e.call('reply'))
  const file = path.join(e.base, 'chat.json')
  const newer = Array.from({ length: 20 }, (_, i) => ({ key: String(i + 5), at: Date.now(), files: [], text: '新話', done: true }))
  fs.writeFileSync(file, JSON.stringify(newer))
  gate.resolve({ ok: true, text: '舊' })
  await tick()
  assert.deepEqual(e.heard, ['舊一'])
  assert.deepEqual(e.rows(), newer)
})

test('FR-28：等轉字的收件併入這輪，開始產稿後才收到的話仍另開一輪', async t => {
  const gate = Promise.withResolvers(), writing = Promise.withResolvers(), finish = Promise.withResolvers()
  const e = await bridgeSetup(t, {
    hear: () => gate.promise,
    answer: n => { if (n === 2) { writing.resolve(); return finish.promise } },
  })
  await e.receive()
  const first = e.receive('先問')
  await tick()
  const joined = e.receive('等候時補充')
  await tick()
  gate.resolve({ ok: true, text: '前面的語音' })
  await writing.promise
  const later = e.receive('產稿時補充')
  await tick()
  finish.resolve('知道了')
  await Promise.all([first, joined, later])
  assert.equal(e.calls.length, 3)
  assert.match(e.calls[1], /先問.*等候時補充/)
  assert.doesNotMatch(e.calls[1], /產稿時補充/)
  assert.match(e.calls[2], /產稿時補充/)
})

test('FR-28：兩個音檔都沒附上時按件數提示，沒有預覽路徑或內部標記', async t => {
  const e = setup(t)
  await e.receive('[語音]', [voice('甲'), voice('乙')])
  const asked = []
  const chat = createFriendChat({
    dir: e.dir, persona: () => '', knowing: () => false, hear: null, views: async () => [],
    ask: async body => { asked.push(JSON.stringify(body)); return { message: { content: '嗯' } } },
  })
  await chat({ me, id, action: 'reply' })
  assert.equal(asked.length, 1)
  assert.match(asked[0], /2 個附件沒能附上.*沒有聽到聲音/)
  assert.doesNotMatch(asked[0], /missingMedia|qq-friends|audio\/mp3|"type":"media"/)
})

test('FR-28：不推進十秒計時器，其他好友與另一個登入仍各自完成，原好友等自己的轉字', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const account of [{ me, id: other }, { me: '770004', id }]) {
    const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
    await e.receive('[語音]', [voice()])
    await e.sent(await e.call('reply'))
    if (account.me !== me) e.login(account.me)
    await e.receive('不相干的話', [], account)
    let independent
    const reply = e.call('reply', account).then(result => { independent = result })
    await tick()
    assert.equal(e.calls.length, 2, '不可讓無關對話等到十秒逾時')
    assert.ok(independent?.ticket, '另一段對話在計時器尚未推進時就能完成')
    await reply
    assert.doesNotMatch(e.calls[1].body, /\[語音\]|語音轉字|微積分/)
    if (account.me !== me) e.login(me)
    await e.receive('我剛才說什麼')
    let done = false
    const followUp = e.call('reply').then(result => { done = true; return result })
    await tick()
    assert.equal(done, false)
    assert.equal(e.calls.length, 2, '別人的回覆不能用掉原好友的等待機會')
    gate.resolve({ ok: true, text: '微積分' })
    assert.ok((await followUp).ticket)
    assert.match(e.calls[2].body, /語音轉字：微積分.*我剛才說什麼/)
  }
})

test('FR-28：產稿後關閉好友私訊，照實記錄送達、沉默或不確定，不啟動本機轉字', async t => {
  const { setFriend } = await import('../workbench/modules/bridges.js')
  for (const [answer, ack] of [['收到', { count: 1 }], ['（不說話）', { count: 0 }], ['好喔', { count: 0, uncertain: true }]]) {
    const e = setup(t, { answer: () => answer })
    await e.receive('[語音]', [voice()])
    const draft = await e.call('reply')
    assert.ok(setFriend({ bridgeDir: e.dir, now: Date.now }, { me, id, on: false }).ok)
    assert.equal((await e.sent(draft, ack)).ok, true)
    await tick()
    assert.deepEqual(e.heard, [])
    const rows = e.rows()
    assert.equal(rows[0].done, true)
    assert.equal(rows[0].text, '[語音]')
    if (ack.count) {
      assert.equal(rows[0].exchange, draft.ticket)
      assert.equal(rows.at(-1).text, answer)
    }
    assert.equal((await e.sent(draft, ack)).ok, false)
    if (ack.uncertain) assert.match(rows.at(-1).text, /不確定/)
    assert.equal((await e.call('reply')).ok, false)
    assert.equal(e.calls.length, 1)
  }
})

test('FR-28：轉第一段時停用，捨棄晚到內容和錯誤，不再轉下一段，也不清除之前的轉字', async t => {
  for (const success of [true, false]) {
    const gate = Promise.withResolvers()
    const e = setup(t, { hear: n => n === 1 ? { ok: true, text: '昨天的事' } : gate.promise })
    await e.receive('[語音]', [voice('舊的')])
    await e.sent(await e.call('reply'))
    await tick()
    await e.receive('[語音]', [voice('第一段'), voice('第二段')])
    await e.sent(await e.call('reply'))
    assert.deepEqual(e.heard, ['舊的', '第一段'])
    setPicked('qq', friendKey(me), id, false, [], path.join(e.dir, 'bridges.json'))
    const before = e.rows()
    assert.match(before[0].text, /語音轉字：昨天的事/)
    if (success) gate.resolve({ ok: true, text: '不應寫回' })
    else gate.reject(Error('停止後的錯誤'))
    await tick()
    assert.deepEqual(e.heard, ['舊的', '第一段'])
    assert.deepEqual(e.rows(), before)
    assert.deepEqual(e.logs, [])
  }
})

test('FR-28：核銷前成為本人、設定讀不到或有效名單已刪好友，保留送達紀錄但不轉字', async t => {
  for (const why of ['本人', '壞檔', '缺檔', '刪好友']) {
    const e = setup(t)
    await e.receive('[語音]', [voice()])
    const draft = await e.call('reply')
    const file = path.join(e.dir, 'bridges.json')
    if (why === '本人') setPicked('qq', 'extraOwners', id, true, [], file)
    if (why === '壞檔') fs.writeFileSync(file, '{')
    if (why === '缺檔') fs.unlinkSync(file)
    if (why === '刪好友') writeStatus('qq', { me, connected: true, friendsAt: Date.now(), friends: [{ id: other }] }, { dir: e.dir })
    assert.equal((await e.sent(draft)).ok, true)
    await tick()
    assert.deepEqual(e.heard, [], why)
    assert.deepEqual(e.rows().map(r => [r.text, r.done, r.exchange]), [
      ['[語音]', true, draft.ticket], ['加油', true, draft.ticket],
    ])
    assert.equal((await e.sent(draft)).ok, false)
  }
})

test('FR-28：斷線、舊名單、重連空檔和換登入都不代表停用，已收下的原音仍補回原好友', async t => {
  for (const status of [
    { connected: false }, { friendsAt: Date.now() - 180_000 }, { friendsAt: 0 }, { me: '770004' },
  ]) {
    const e = setup(t)
    await e.receive('[語音]', [voice()])
    const draft = await e.call('reply')
    writeStatus('qq', { me, connected: true, friends: [], friendsAt: Date.now(), ...status }, { dir: e.dir })
    await e.sent(draft)
    await tick()
    assert.deepEqual(e.heard, ['原音'])
    assert.match(e.rows()[0].text, /語音轉字：我明天要考微積分/)
    assert.equal((await e.call('reply')).ok, false)
  }
})

test('FR-28：同列第二段轉字中停用，第一段保留，第三段不啟動，重新開啟只轉新來的語音', async t => {
  const gate = Promise.withResolvers()
  const e = setup(t, { hear: n => n === 2 ? gate.promise : { ok: true, text: '第' + n + '次' } })
  const file = path.join(e.dir, 'bridges.json')
  await e.receive('[語音]', [voice('甲'), voice('乙'), voice('丙')])
  await e.sent(await e.call('reply'))
  await tick()
  assert.deepEqual(e.heard, ['甲', '乙'])
  setPicked('qq', friendKey(me), id, false, [], file)
  gate.resolve({ ok: true, text: '晚到' })
  await tick()
  setPicked('qq', friendKey(me), id, true, [], file)
  await e.receive('[語音]', [voice('丁')])
  await e.sent(await e.call('reply'))
  await tick()
  assert.deepEqual(e.heard, ['甲', '乙', '丁'])
  assert.deepEqual(e.rows().filter(r => !r.mine).map(r => r.text), ['[語音]\n語音轉字：第1次', '[語音]\n語音轉字：第3次'])
  assert.doesNotMatch(e.calls[1].body, /晚到/)
})

test('FR-28：兩次核對之間關閉又開啟，寫回時按當下開關決定', async t => {
  const gate = Promise.withResolvers(), e = setup(t, { hear: () => gate.promise })
  await e.receive('[語音]', [voice()])
  await e.sent(await e.call('reply'))
  for (const on of [false, true]) setPicked('qq', friendKey(me), id, on, [], path.join(e.dir, 'bridges.json'))
  gate.resolve({ ok: true, text: '已開啟' })
  await tick()
  assert.deepEqual(e.heard, ['原音'])
  assert.equal(e.rows()[0].text, '[語音]\n語音轉字：已開啟')
})

test('FR-28：橋接分句停頓中關閉好友私訊，只核銷第一句且不轉本批語音', async t => {
  const { createFriendBridge } = await import('../src/providers/qq-friends.js')
  const { setFriend } = await import('../workbench/modules/bridges.js')
  const e = setup(t, { answer: () => '第一句\n第二句' })
  const sent = [], replies = []
  const bot = { ready: () => true, call: async (action, args) => {
    if (action === 'get_friend_list') return [{ user_id: id, nickname: '小林' }]
    if (action === 'get_record') return { base64: voice().data }
    if (action === 'send_private_msg') sent.push(args.message[0].data.text)
  } }
  const bridge = createFriendBridge({
    dir: e.dir, bot, owner: '770005',
    pause: async ms => {
      if (ms) setFriend({ bridgeDir: e.dir, now: Date.now }, { me, id, on: false })
    },
    request: input => {
      if (input.action === 'sent') replies.push(input.count)
      return e.call(input.action, input)
    },
  })
  bridge.login(me)
  await bridge.refresh()
  await bridge.handle({ post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: me,
    user_id: id, message_id: 11, message: [{ type: 'record', data: { file: 'voice' } }] })
  await tick()
  assert.deepEqual(sent, ['第一句'])
  assert.deepEqual(replies, [1])
  assert.deepEqual(e.heard, [])
  assert.deepEqual(e.rows().map(r => r.text), ['[語音]', '第一句'])
  assert.equal(e.rows()[0].exchange, e.rows()[1].exchange)
})
