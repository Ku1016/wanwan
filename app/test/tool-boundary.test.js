import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createGroup } from '../dsh-bridge/lib/group.js'
import { mindAction, savePics, PIC_DIR } from '../dsh-bridge/lib/index.js'
import { talkSearchTool } from '../dsh-bridge/lib/recall.js'
import { qqTool } from '../dsh-bridge/lib/qq.js'
import { viewParts } from '../dsh-bridge/lib/vision.js'
import { createHelper, HELPER_GROUP } from '../dsh-bridge/lib/helper.js'
import { roomTools, roomViews, hideAttachments, helperAccess } from '../dsh-bridge/lib/attachment-scope.js'
import { handTools } from '../dsh-bridge/lib/toolbox.js'
import { toolboxLine, sentNote } from '../dsh-bridge/lib/mai.js'
import { lookFirst, listenFiles, createMemoryFor, createGroupOwnerBoard, remoteHelper } from '../src/her.js'


function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wanwan-room-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('FR-28：以橋接存下的附件決定群號，手打路徑、舊紀錄和別群的檔案不算，自動附圖也相同', async t => {
  const dir = temp(t), pics = path.join(dir, 'pics'), bili = path.join(dir, 'bili'), home = path.join(dir, 'home')
  fs.mkdirSync(bili); fs.mkdirSync(home)
  const img = { type: 'image/png', data: 'eA==' }
  const [a, b, dm] = savePics([img, img, img], pics)
  assert.notEqual(savePics([img], pics, Number(path.basename(a).split('-')[0]))[0], a)
  const g = createGroup({}, { dir, stateFile: path.join(dir, 'state'), logFile: path.join(dir, 'log'), outboxFile: path.join(dir, 'out'), quietFile: path.join(dir, 'quiet'), restartFile: path.join(dir, 'restart') })
  t.after(() => g.dispose())
  g.hear({ room: 'dc:1', speaker: '甲', place: '同名', text: '手打 ' + dm, files: [a] })
  g.hear({ room: 'qq:1', speaker: '乙', place: '同名', text: '檔案', files: [b] })
  const own = path.join(home, 'own.png'), shot = path.join(bili, 'shot.png')
  for (const f of [own, shot]) fs.writeFileSync(f, 'x')
  const policy = { pics, bili, home, files: () => g.roomFiles('dc:1') }
  const tool = name => roomTools([{ name, execute: async () => ({ ok: true }) }], policy)[0]
  for (const name of ['read_doc', 'audio_text', 'audio_read', 'audio_tags', 'see_image', 'sing', 'qq']) {
    const run = f => tool(name).execute(name === 'qq' ? { action: 'send_image', params: { file: f } } : name === 'audio_read' ? { file: f } : { path: f })
    assert.equal((await run(a)).ok, true, name)
    for (const file of [dm, b, b.replaceAll('/', '\\'), pics + '/../pics/' + path.basename(dm)]) assert.equal((await run(file)).ok, false, name)
  }
  assert.equal((await tool('qq').execute({ action: 'send_qzone_msg', params: { images: [a, b] } })).ok, false)
  assert.equal((await tool('qq').execute({ action: 'send_image', params: { file: own } })).ok, true)
  assert.equal((await tool('qq').execute({ action: 'add_custom_face', params: { file: 'https://example.org/public.png' } })).ok, true)
  assert.equal((await tool('audio_text').execute({ path: own })).ok, false)
  assert.equal((await tool('audio_text').execute({ path: shot })).ok, true)
  assert.equal((await tool('see_image').execute({ path: a + ' ' + dm })).ok, false)
  const shown = await roomViews(policy, async (s, opts) => opts.allow(a) && !opts.allow(dm) && !opts.allow(b))(a + ' ' + dm)
  assert.ok(shown)
  assert.deepEqual(await roomViews(policy)(dm, { dir: pics }), [])
  assert.deepEqual(await viewParts(dm, { dir: pics, allow: () => false }), [])
  assert.equal(hideAttachments('文字 ' + dm + '\n另一句', pics), '文字 （私訊附件）\n另一句')
  const lower = { ...policy, files: () => [a.replace(/^[a-z]:/i, d => d.toLowerCase())] }
  assert.ok(await roomViews(lower, (s, opts) => opts.allow(s))(a))
})

test('FR-28：QQ 空間在群裡不另存圖片、不提示開圖，私訊仍可看圖', async t => {
  const dir = temp(t)
  const connect = () => ({ ready: () => true, call: async () => ({ content: '今天', pic: 'https://example.org/day.png' }) })
  let downloads = 0
  const fetchFn = async () => { downloads++; return { ok: true, arrayBuffer: async () => new ArrayBuffer(2) } }
  const qq = qqTool({ connect, fetchFn, sniff: () => 'png', picDir: dir })
  t.mock.method(fs, 'readFileSync', () => '') 
  const query = { action: 'get_qzone_msg_list' }
  assert.doesNotMatch(qq.groupTool.description, /see_image/)
  const result = await qq.groupTool.execute(query)
  assert.match(result.note, /今天/)
  assert.doesNotMatch(result.note, /see_image|裡面的圖存在/)
  assert.equal(downloads, 0)
  assert.match((await qq.tool.execute(query)).note, /用 see_image 看/)
  assert.equal(downloads, 1)
  qq.close()
})

test('FR-28：群裡翻私訊時，搜尋、逐筆證據都保留話但不露出路徑，私訊自己仍看得到', async t => {
  const dir = temp(t), talkFile = path.join(dir, 'talk.jsonl')
  const doc = path.join(PIC_DIR, '123-1-機密.pdf').replaceAll('\\', '/')
  const rows = [{ kind: 'say', at: new Date().toISOString(), me: '風鈴\n\n（他傳了 1 個文件，用 read_doc 讀：\n' + doc + '）', her: ['風鈴 ' + doc.replaceAll('/', '\\')] }]
  fs.writeFileSync(talkFile, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  const rank = async (_, texts) => texts.map(() => 2)
  const tool = talkSearchTool({ state: { sessionId: 'd' } }, { group: { state: { sessionId: 'g' } }, talkFile, rank })
  const run = id => tool.execute({ keyword: '風鈴' }, { agent: { session: { header: { id } } } })
  const chat = (await run('g')).text
  assert.match(chat, /風鈴/)
  assert.doesNotMatch(chat, /機密/)
  assert.match((await run('d')).text, /機密/)
  const auto = { cards: async () => [] }
  const make = createMemoryFor(auto, { groupLog: path.join(dir, 'group.jsonl'), privateRows: () => rows, peopleOf: () => null, rank, freshChat: () => [] })
  let hits
  const result = await make({ ...auto })({ query: '私訊 風鈴' }, list => { hits = list })
  assert.match(result, /風鈴/)
  assert.ok(hits.length && hits.every(h => result.includes(h.line)))
  assert.doesNotMatch(result + JSON.stringify(hits), /機密/)
  assert.match(await make(auto)({ query: '私訊 風鈴' }), /機密/)
  const board = createGroupOwnerBoard({
    group: { ownerQuestions: () => [{ speaker: '星夢', text: '晚晚 我在私訊說的風鈴', at: new Date().toISOString() }] },
    logFile: path.join(dir, 'group.jsonl'), enabled: () => true, readPrivate: () => rows, days: { text: () => '' },
    pastOf: async (_, __, { talkRows }) => talkRows[0].me,
  })
  const fact = await board()
  assert.match(fact, /風鈴/)
  assert.doesNotMatch(fact, /機密/)
})

test('FR-28：群組派工不收 files 或交代裡的本機路徑，公開網址仍可用，私訊照常', async () => {
  const calls = [], h = { ask: async (...args) => { calls.push(args); return '收到' } }
  const send = (task, files = [], group = true) => mindAction(h, h)({ action: 'helper', group, task, files, room: 'dc:5' })
  for (const s of ['讀 D:\\pics\\x.txt', 'file:///D:/pics/x', '讀 /home/user/file', '讀 ../pics/a', '讀 \\\\remote\\folder\\a']) assert.match((await send(s)).report, /檔案/)
  await send('看一下', ['d:/pics/x'])
  await send('讀 pics/a.txt')
  await send('讀取：/tmp/a.txt')
  for (const task of ['讀pics/a.txt', '讀/tmp/a.txt', '幫我讀~/a']) assert.match((await send(task)).report, /檔案/)
  assert.equal(calls.length, 0)
  await send('比較 https://example.org/a 與 https://example.org/b')
  assert.equal(calls[0][2], 'dc:5')
  await send('讀 D:/pics/x', ['D:/pics/x'], false)
  assert.equal(calls.length, 2)
  await send('比較甲 / 乙')
  assert.equal(calls.length, 3)
  for (const task of ['介紹 /r/minecraft', '查 a.org/pics/x', '比較甲/乙']) await send(task)
  assert.equal(calls.length, 6)
})

test('FR-28：群組小弟的排隊資訊不帶其他群的交代，私訊仍可查自己那份', async () => {
  let finish
  const helper = remoteHelper(() => new Promise(r => { finish = r }), { group: true, room: () => 'dc:15' })
  const job = helper.ask('甲群的資料')
  assert.equal(helper.pending().length, 1)
  assert.doesNotMatch(JSON.stringify(helper.pending()), /甲群/)
  finish({ report: '完成' })
  await job
})

test('FR-28：群組小弟同群才接續，舊的工作對話仍無權翻舊任務、滑社群和讀附件', async t => {
  const dir = temp(t)
  let notify, n = 0
  const ctx = { on: (_, fn) => { notify = fn }, sessionController: {
    create: async () => ({ sessionId: 's' + ++n }), resolveAgent: async () => ({ agent: {} }),
    prompt: async ({ sessionId }) => notify({ header: { id: sessionId } }, { type: 'turn/end' }),
  } }
  const helper = createHelper(ctx, { ...HELPER_GROUP, dir, stateFile: path.join(dir, 'state'), log: () => {} })
  for (const room of ['dc:1', 'dc:1', 'qq:1', '', '']) await helper.ask('公開工作', [], room)
  assert.equal(n, 4)
  const run = (name, id) => helperAccess({ name, execute: async () => ({ ok: true }) }, helper, dir).execute({}, { agent: { session: { header: { id } } } })
  for (const name of ['memory', 'social_scroll', 'read_doc', 'see_image', 'audio_text']) {
    for (const id of ['s1', 's4', undefined]) assert.equal((await run(name, id)).ok, false)
    assert.equal((await run(name, 'private')).ok, true)
  }
  assert.equal((await run('forum', 's1')).ok, true)
})

test('FR-38：多步任務還能搜到小弟，常用排名第一也優先放自己的工具', () => {
  const names = ['helper', 'read_doc']
  assert.deepEqual(handTools({ names, uses: new Map([['helper', 100]]), fallback: names, take: 2 }).map(x => x.name), ['read_doc'])
  assert.match(toolboxLine(names.map(name => ({ name }))), /helper/)
})

test('FR-28：本機預聽逐檔交付文字或原因，晚到只通知一次，Mai 收得到', async () => {
  const listen = files => listenFiles(files, async f => { if (f === 'bad') throw Error('壞檔'); return { ok: true, text: '第一段\n第二段' } })
  const now = await lookFirst(listen, ['song', 'bad'], 50, () => assert.fail())
  assert.match(sentNote('好' + now), /第一段\n第二段/)
  assert.match(now, /壞檔/)
  assert.doesNotMatch(now, /小弟/)
  const late = []
  const note = await lookFirst(async () => { await new Promise(r => setTimeout(r, 20)); return '聽完了' }, ['song'], 1, s => late.push(s))
  assert.match(note, /轉字/)
  await new Promise(r => setTimeout(r, 40))
  assert.equal(late.length, 1)
  assert.match(late[0], /聽完了/)
})
