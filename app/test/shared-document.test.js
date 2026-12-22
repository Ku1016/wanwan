import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createConversationFacts, fileKey } from '../dsh-bridge/lib/conversation-facts.js'
import { botToBridge } from '../src/providers/qqbot.js'
import { createMemoryFor } from '../src/her.js'
import { docTool } from '../dsh-bridge/lib/doc.js'
import { maiRound } from '../dsh-bridge/lib/mai.js'
import { createGroup } from '../dsh-bridge/lib/group.js'
import { listenSpoken } from '../dsh-bridge/lib/home.js'
import { PIC_DIR, sayTool, voiceSayTool } from '../dsh-bridge/lib/index.js'
import { isOn, setSwitch } from '../dsh-bridge/lib/settings.js'
import { hideAttachments, sharedTalk } from '../dsh-bridge/lib/attachment-scope.js'
import { MIND, replyMessages, createMind } from '../dsh-bridge/lib/mind.js'
import { twReady } from '../dsh-bridge/lib/tw.js'

await twReady
const at = Date.now(), consent = '我同意把這份檔案的內容分享到小屋群'
const row = (room, place) => ({ room, place, at: new Date(at).toISOString() })
const groups = [row('qq:1', 'QQ・小屋'), row('dc:2', 'DC・樹屋')]
const marker = '絕不可進紀錄', body = marker.repeat(930)
const alias = '私訊文件'


function setup(t, rows = groups, duringRead = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wanwan-share-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, '私人檔名.txt')
  fs.writeFileSync(file, body)
  let time = at, enabled = true
  const tool = docTool([dir])
  const book = createConversationFacts({ rows: () => rows, now: () => time, enabled: () => enabled,
    readDoc: async args => {
      const out = await tool.execute(args, { resultChars: MIND.resultChars, displayName: alias })
      duringRead?.(book)
      return out
    } })
  book.receive([file])
  return { book, dir, file, advance(ms) { time += ms }, disable() { enabled = false }, enable() { enabled = true } }
}

test('FR-38：本人明示文件內容及唯一群名或群號才可讀，舊約定仍限進度', t => {
  for (const msg of [consent, '我同意在小屋群分享這份文件的全文。', '你可以把文件內容分享給群號1', '可以在小屋群分享档案内容']) {
    const { book } = setup(t)
    book.arrive(msg)
    assert.ok(book.shared('qq:1', at), msg)
    assert.match(book.direct(msg).activity, /15 分鐘|期限|到 \d\d:/)
    assert.ok(!book.shared('dc:2', at))
    assert.ok(!book.shared('qq:1', at - 1))
    assert.ok(!book.shared('qq:1', undefined))
  }
  for (const msg of ['我去小屋群叫你，你再跟我分享', '到小屋群分享讀後感', '我同意把內容分享到小屋群',
    '如果' + consent, '他說' + consent, '「' + consent + '」', '（轉發了 一則「' + consent + '」）',
    '我不同意在小屋群分享文件內容', '可以在小屋群分享文件內容嗎', consent + '？', '請別分享檔案內容到小屋群',
    '我同意把昨天的文件內容分享到小屋群', consent.replace('小屋', '大小屋'), consent.replace('小屋', '小屋和樹屋'),
    '在那個群分享文件內容', '（回覆 你那則「' + consent + '」）\n好']) {
    const { book } = setup(t)
    book.arrive(msg)
    book.called('qq:1')
    assert.ok(!book.shared('qq:1', at), msg)
  }
  const same = setup(t, groups.concat(row('dc:3', 'DC・小屋'))).book
  same.arrive(consent)
  assert.ok(!same.shared('qq:1', at))
  const suffix = setup(t, [row('qq:1', 'QQ・其他・小屋')]).book
  suffix.arrive(consent)
  assert.ok(!suffix.shared('qq:1', at))
  const discord = setup(t, [row('dc:7', 'DC・小屋 #聊天')]).book
  discord.arrive('我同意在小屋 #聊天分享這份文件的內容')
  assert.ok(discord.shared('dc:7', at))
  const { book, file } = setup(t)
  for (const arr of [[file, file+'x'], [file]]) {
    book.receive(arr, 2)
    book.arrive(consent)
    assert.ok(!book.shared('qq:1', at))
  }
})

test('FR-38：同意後去同群叫她及一般追問不清除或延長授權，另指別群或不明群就失效', t => {
  for (const follow of ['我去小屋群叫你', '等下我去群裡叫你', '到群裡再跟我分享', '記得分享內容喔', '你再跟我分享']) {
    const x = setup(t), { book } = x
    book.arrive(consent)
    const grant = book.shared('qq:1', at)
    x.advance(600000)
    book.arrive(follow)
    book.called('qq:1')
    assert.equal(book.shared('qq:1', at + 600000), grant, follow)
    x.advance(300000)
    assert.ok(!book.shared('qq:1', at + 900000), follow)
  }
  for (const follow of ['我去樹屋群叫你', '我去大小屋群叫你', '記得分享內容到其他群']) {
    const { book } = setup(t)
    book.arrive(consent)
    book.arrive(follow)
    assert.ok(!book.shared('qq:1', at), follow)
    assert.ok(!book.shared('dc:2', at), follow)
  }
})

test('FR-38：撤回、到期、換群、換檔、關閉及重開都不能沿用內容授權', async t => {
  for (const stop of [x => x.book.arrive('別分享「那份檔案」了'), x => x.book.called('qq:1', '先不要分享了'),
    x => x.book.arrive('停止授權'), x => x.book.arrive('先暫停分享'), x => x.book.arrive('改到樹屋群分享吧'),
    x => x.book.receive([], 1),
    x => { x.book.called('dc:2'); x.book.called('qq:1') }, x => x.book.receive([x.file]), x => x.disable(), x => x.advance(1)]) {
    const x = setup(t), { book } = x
    book.arrive(consent)
    const scope = book.shared('qq:1', at)
    x.advance(899999)
    book.arrive('你再跟我分享')
    assert.ok((await book.readShared(scope, 0)).text.includes(marker))
    stop(x)
    assert.ok(!book.shared('qq:1', at))
    x.enable()
    assert.ok(!(await book.readShared(scope, 0))?.text)
    assert.ok(!(await setup(t).book.readShared(scope, 0))?.text)
  }
})


async function play(t, { owner = true, room = 'qq:1', duringRead, stop, grant = consent, hasTool = true, onStart, onEvent, draft = '我看完了' } = {}) {
  const x = setup(t, groups, duringRead), { book, dir } = x
  const plans = [], events = [], pages = [], sent = []
  let drafts = 0, other = 0, record
  const msg = '晚晚讀一下那份文件', call = (name, args = {}) => ({ id: name + plans.length, type: 'function', function: { name, arguments: JSON.stringify(args) } })
  await onStart?.(x)
  book.arrive(grant)
  const tools = new Map((hasTool ? ['read_doc', 'helper'] : ['helper']).map(name => [name, { name, parameters: { type: 'object' } }]))
  await maiRound({ dir, sid: 's', group: true, lessonPlace: room, kind: 'user', model: 'deepseek-flash',
    text: '[1] 星夢（QQ・小屋）（叫你）：' + msg, heard: msg, conversations: book, tools, now: () => at,
    ownerLine: () => owner ? { text: msg, at } : null, chatLines: () => '', frame: () => ({ who: '星夢', target: msg, samples: [] }),
    speak: a => replyMessages(dir, a), post: s => s, record: r => { record = r },
    emit: (_, type, data) => {
      events.push([type, data])
      onEvent?.(type, data)
      if (data.outgoing?.allow(room)) sent.push(data.outgoing.text)
      if (type === 'assistant/message' && !data.inner && data.stage === 'speak') sent.push(data.message.content[0].text)
    },
    runTool: async () => { other++; return '不應呼叫' },
    ask: async ({ messages, tools }) => {
      if (!tools) {
        drafts++
        if (stop === 'write') book.arrive('先不要分享了')
        return { message: { content: draft } }
      }
      plans.push({ messages, tools: tools.map(t => t.function.name) })
      if (plans.length === 1) return { message: { tool_calls: [call('read_doc', { path: alias })] } }
      const page = messages.findLast(m => m.role === 'tool' && m.content.includes(marker))?.content
      if (!page) return { message: { tool_calls: [call('wait')] } }
      if (stop === 'plan') x.advance(900000)
      pages.push(page)
      const from = /from 給 (\d+)/.exec(page)?.[1]
      return { message: { content: marker, reasoning_content: marker, tool_calls: [
        call('helper', { task: marker }), call('read_doc', { path: marker }),
        from ? call('read_doc', { path: alias, from: Number(from) }) : call('reply', { msg_id: '1', chat_anlyze: marker }),
      ] } }
    },
  })
  assert.doesNotMatch(JSON.stringify([events, record]), /私人檔名|絕不可進紀錄|wanwan-share-/)
  assert.equal(other, 0)
  return { book, sent, drafts, plans, pages }
}

test('FR-28：代號只在本人點名且群號相符時能讀，讀後只開續讀、回話及沉默，僅記進度', async t => {
  const r = await play(t)
  assert.ok(r.plans[0].tools.includes('read_doc'))
  assert.ok(JSON.stringify(r.plans[0]).includes(alias))
  assert.deepEqual(r.sent, ['我看完了'])
  assert.ok(r.pages.length > 1 && r.pages.every(s => s.length <= MIND.resultChars && !s.includes('私人檔名')))
  assert.equal(r.pages.map(s => s.slice(s.indexOf('\n\n') + 2)).join(''), body)
  for (const p of r.plans.slice(1)) assert.deepEqual(p.tools.sort(), ['read_doc', 'reply', 'wait'])
  assert.match(r.book.status(r.book.direct('這份文件')), /已讀完/)
  for (const opts of [{ owner: false }, { room: 'dc:2' }, { grant: '我去小屋群叫你，你再跟我分享' }, { hasTool: false }]) {
    const no = await play(t, opts)
    assert.equal(no.pages.length, 0)
    assert.deepEqual(no.sent, [])
  }
})

test('FR-38：讀檔時換群、規劃中到期、寫稿中撤回都停止送出', async t => {
  for (const opts of [{ duringRead: book => book.called('dc:2') }, { stop: 'plan' }, { stop: 'write' }]) {
    const r = await play(t, opts)
    assert.deepEqual(r.sent, [])
    if (opts.stop !== 'write') assert.equal(r.drafts, 0)
    else assert.equal(r.drafts, 1)
    if (opts.duringRead) assert.equal(r.pages.length, 0)
  }
})

test('FR-28：群聊查看私訊時，QQ 的收件標籤也不給原檔名', () => {
  const raw = { me: '[檔案：私人檔名.txt]收到嗎', her: ['我看到[文件：私人檔名.txt]了'] }
  const [view] = sharedTalk([raw])
  assert.equal(view.me, '（私訊附件）收到嗎')
  assert.equal(view.her[0], '我看到（私訊附件）了')
  assert.match(raw.me, /私人檔名/)
})


async function inbox(t, dir, gate = async s => s) {
  const f = n => path.join(dir, n), logs = []
  const ready = Promise.withResolvers()
  const sessionController = { create: async () => ({ sessionId: 'g' }), rename: async () => {},
    resolveAgent: async () => ({ agent: { followup: () => ready.resolve() } }) }
  const g = createGroup({ sessionController, on: () => () => {} }, {
    dir, stateFile: f('state'), outboxFile: f('out'), logFile: f('log'), quietFile: f('quiet'),
    restartFile: f('restart'), interestsFile: f('int'), actsFile: f('acts'), log: (...a) => logs.push(a), rand: () => 1,
    batch: { quietMs: 0, maxMs: 0, calledMs: 0 }, gate, split: { max: 4, baseMs: 0, perCharMs: 0, maxMs: 0 },
  })
  t.after(() => g.dispose())
  g.hear({ speaker: '甲', text: '測試', room: 'qq:1', messageId: 'qq:1:1', place: 'QQ・小屋', called: true })
  await ready.promise
  const read = n => fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : []
  return { g, logs, out: () => read('out'), mine: () => read('log').filter(r => r.mine), f }
}

test('FR-38：授權回覆經正式事件交付，出口撤回或禁言後未送草稿不進紀錄', async t => {
  for (const mode of ['正常', '撤回', '禁言']) {
    let delivery, sink, box
    await play(t, { draft: marker, onStart: async ({ book, dir }) => {
      box = await inbox(t, dir, async s => {
        if (mode === '撤回') book.arrive('停止授權')
        return s
      })
      if (mode === '禁言') fs.writeFileSync(box.f('quiet'), JSON.stringify({ rooms: { 'qq:1': true } }))
      listenSpoken({ on: (_, fn) => { sink = fn } }, 's', (...args) => { delivery = box.g.send(...args) })
    }, onEvent: (type, data) => sink({ header: { id: 's' } }, { type, data }) })
    assert.equal(await delivery, mode === '正常')
    const expected = mode === '正常' ? [marker] : []
    assert.deepEqual(box.out().map(r => r.text), expected)
    assert.deepEqual(box.mine().map(r => r.text), expected)
    assert.ok(!JSON.stringify(box.logs).includes(marker))
  }
})

test('FR-28：寄件匣逐行重驗授權，換群、到期、換檔及撤回不送後續行', async t => {
  for (const stop of [x => x.book.called('dc:2'), x => x.advance(900000), x => x.book.receive([x.file]), x => x.book.arrive('收回授權')]) {
    const x = setup(t), box = await inbox(t, x.dir)
    x.book.arrive(consent)
    const permitted = x.book.deliveryGuard(x.file)
    const allow = room => { if (box.out().length) stop(x); return permitted(room) }
    await box.g.send('第一行\n第二行\n第三行', undefined, { allow })
    assert.deepEqual(box.out().map(r => r.text), ['第一行'])
    assert.deepEqual(box.mine().map(r => r.text), ['第一行'])
  }
})

test('FR-38：私訊讀到當批文件才核對真正目的群，不能用空間發文，語音仍送本人', async t => {
  for (const mode of ['指定', '只約進度', '換檔', '撤回', '逾時', '舊檔']) {
    const x = setup(t), { book, dir, file } = x
    const box = await inbox(t, dir), group = box.g, voice = [], posts = []
    group.hear({ room: 'dc:2', place: 'DC・樹屋', messageId: 'd2', speaker: '乙', text: '另一群' })
    if (mode === '舊檔') book.receive([file + 'x'])
    book.arrive(mode === '只約進度' ? '我去小屋群叫你，你再跟我分享' : consent)
    const home = { state: {}, speak: s => { voice.push(s); return true } }
    const tools = [docTool([dir]), sayTool(home, group), voiceSayTool(home, group),
      { name: 'qq', parameters: { type: 'object' }, execute: async a => { posts.push(a.action); return { ok: true } } }]
    let step = 0, counter = 0
    const call = (name, args = {}) => ({ id: 'c' + counter++, type: 'function', function: { name, arguments: JSON.stringify(args) } })
    const mind = createMind({ dir, talkFile: box.f('talk'), actsFile: '', eventsFile: '', openingFile: '', memFile: box.f('mem'),
      conversations: book, log() {}, tools: () => tools, handExtra: () => tools.map(t => t.name),
      toolOn: () => true, arch: () => 'mai', fast: () => true, chatLines: () => '', maiFrame: async () => ({}),
      ask: async () => {
        step++
        if (step === 1) return { message: { tool_calls: [call('read_doc', { path: file })] } }
        if (step === 2) {
          if (mode === '換檔') book.receive([file])
          if (mode === '撤回') book.arrive('暫停分享')
          if (mode === '逾時') x.advance(900000)
          return { message: { tool_calls: [
            call('discord_say', { group: '小屋', text: '小屋收到' }), call('discord_say', { group: '樹屋', text: '樹屋收到' }),
            call('discord_say', { to: 'group', text: '預設群' }), call('qq', { action: 'send_qzone_msg' }),
            call('qq', { action: 'comment_qzone' }), call('voice_say', { group: '樹屋', text: '只給本人' }),
          ] } }
        }
        return { message: { tool_calls: [call('wait')] } }
      } })
    const { sessionId } = await mind.sc.create()
    home.state.sessionId = sessionId
    const end = new Promise(resolve => mind.on('session/event', (_, e) => { if (e.type === 'turn/end') resolve() }))
    await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '看這份文件' }] })
    await end
    assert.deepEqual(voice, ['只給本人'], mode)
    assert.deepEqual(posts, mode === '舊檔' ? ['send_qzone_msg', 'comment_qzone'] : [], mode)
    assert.deepEqual(box.out().map(r => r.room), mode === '舊檔' ? ['qq:1', 'dc:2', 'dc:2'] : mode === '指定' ? ['qq:1'] : [], mode)
  }
})

test('FR-38：工作台快速關開與後續寫入仍撤回先前同意，改名後舊群名無效', t => {
  const { dir, file } = setup(t), switches = path.join(dir, 'switches')
  const key = 'mech:ownerboard'
  const book = createConversationFacts({ rows: () => groups, now: () => at, enabled: stamp => isOn(key, switches, stamp) })
  book.receive([file])
  book.arrive(consent)
  assert.ok(book.shared('qq:1', at))
  for (const v of [false, true]) assert.ok(setSwitch(key, v, switches).ok)
  assert.ok(setSwitch('mech:stock', true, switches).ok)
  assert.ok(isOn(key, switches))
  assert.ok(!book.shared('qq:1', at))
  const renamed = setup(t, [...groups, row('qq:1', 'QQ・新屋')]).book
  renamed.arrive(consent)
  assert.ok(!renamed.shared('qq:1', at))
})

test('FR-28：群查私訊遮住檔名中括號、失敗的檔名和截斷標籤，保留本群標籤', () => {
  const raw = '[檔案：私]人.txt]收到嗎\n\n（他傳的檔有 1 個沒交到你手上：「沒收到.txt」是空檔）'
  const [view] = sharedTalk([{ me: raw, her: ['好的'] }])
  assert.equal(view.me, '（私訊附件）收到嗎\n\n（他傳的檔有 1 個沒交到你手上）')
  assert.equal(sharedTalk([{ me: '[文件：秘密半句' }])[0].me, '（私訊附件）')
  assert.equal(hideAttachments('[檔案：本群.txt]'), '[檔案：本群.txt]')
})

test('FR-28：官方 QQ 拒收的大檔、不支援的附件和沒有音檔的語音都會換批', t => {
  const { book, file } = setup(t)
  const dm = attachments => botToBridge('C2C_MESSAGE_CREATE', { attachments, author: { user_openid: 'me' } }, { owners: ['me'] })
  for (const bad of [{ filename: '[會議]私人檔名[草稿].pdf', size: 1e9 }, { filename: '私人檔名.exe' }, { content_type: 'voice' }]) {
    book.receive([file])
    book.arrive(consent)
    const old = book.deliveryGuard(file)
    assert.ok(old('qq:1'))
    const { body } = dm([bad])
    assert.equal(body.missed.length, 1)
    assert.doesNotMatch(sharedTalk([{ me: body.text }])[0].me, /私人檔名/)
    book.receive([], body.missed.length)
    assert.ok(!old('qq:1'))
    const mixed = dm([bad, { filename: '新檔.txt', url: 'https://example.invalid/x' }])
    book.receive([file], mixed.files.length + mixed.body.missed.length)
    book.arrive(consent)
    assert.ok(!book.shared('qq:1', at))
  }
})

test('FR-38：群查私訊在切分段摘要前遮住含中括號的檔名，原始收件識別仍可核對', async t => {
  const { dir } = setup(t)
  const raw = path.join(PIC_DIR, '123-私人名單.txt')
  const me = '[檔案：[草稿]私人名單.txt]收到了嗎\n\n（他傳了 1 個文件，用 read_doc 讀：\n' + raw + '）'
  const rows = [{ kind: 'say', at: new Date(2026, 11, 13, 14).toISOString(), me, her: ['我看到了'] }]
  const auto = { cards: async () => [] }
  const make = createMemoryFor(auto, { groupLog: path.join(dir, 'group.jsonl'), privateRows: () => rows,
    peopleOf: () => null, freshChat: () => [], now: () => new Date(2026, 11, 13, 18).getTime(), rank: async (_, docs) => docs.map(() => 2) })
  const group = make({ ...auto })
  let hits
  const text = await group({ query: '私訊', date: '2026-12-13' }, list => { hits = list })
  assert.match(text, /分成這幾段/)
  assert.match(text, /收到了嗎/)
  assert.doesNotMatch(text + JSON.stringify(hits), /私人名單|草稿/)
  assert.deepEqual(hits[0].files, [fileKey(raw)])
  assert.doesNotMatch(await group({ query: '私訊 私人名單' }), /收到了嗎/)
  assert.match(await make(auto)({ query: '私訊 私人名單' }), /私人名單/)
})
