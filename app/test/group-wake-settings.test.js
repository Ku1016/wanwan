import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createGroup, createVoiceWake, wakeSettings } from '../dsh-bridge/lib/group.js'
import groupModule, { groupWakeForm, setGroupWake } from '../workbench/modules/group.js'


function channel(t, wake, random = 1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-wake-'))
  const stateFile = path.join(dir, 'group.json'), interestsFile = path.join(dir, 'words.md')
  fs.writeFileSync(stateFile, JSON.stringify({ wake }))
  fs.writeFileSync(interestsFile, '車票\n')
  const batches = [], handlers = new Set()
  let now = Date.now(), g, seq = 0, rolls = 0
  const agent = { followup(m) {
    batches.push({ text: m.content[0].text, notice: g.wakeNotice() })
    for (const h of handlers) h({ header: { id: 'g' } }, { type: 'turn/end' })
  } }
  const sessionController = { create: async () => ({ sessionId: 'g' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
  
  function restart() {
    g?.dispose()
    g = createGroup({ sessionController, on: (_, fn) => { handlers.add(fn); return () => handlers.delete(fn) } }, {
      stateFile, interestsFile, dir, quietFile: path.join(dir, 'quiet.json'), outboxFile: path.join(dir, 'out.jsonl'),
      batch: { quietMs: 0, calledMs: 0, maxMs: 0 }, fresh: true, lean: () => true, log() {},
      now: () => new Date(now), rand: () => { rolls++; return random },
    })
    return g
  }
  restart()
  t.after(() => { g.dispose(); fs.rmSync(dir, { recursive: true, force: true }) })
  
  async function hear(speaker, text, called = false) {
    g.hear({ room: 'qq:12', place: 'QQ・測試', messageId: String(++seq), speaker, owner: speaker === '星夢', called, text })
    await pause(25)
    return batches.length
  }
  return { g, stateFile, interestsFile, batches, restart, hear, rolls: () => rolls, advance: ms => { now += ms } }
}

test('FR-28：文字群 some 一般話、她設的字、在意的事、本人未叫她都走同一次抽選，語音仍看字', async t => {
  const c = channel(t, { mode: 'some', people: ['星夢', '常客'], words: ['底片'], chance: 0.02, perHour: 6 })
  assert.deepEqual(c.g.state.wake.people, ['常客'])
  for (const text of ['普通聊天', '底片', '車票', '底片和車票呢？']) assert.equal(await c.hear('甲', text), 0)
  assert.equal(await c.hear('星夢', '今天好熱'), 0)
  assert.equal(c.rolls(), 5)
  assert.equal(await c.hear('常客乙', '路過'), 1)
  assert.match(c.batches[0].notice, /移除/)
  c.g.state.turns = 99999
  assert.equal(await c.hear('星夢', '晚晚', true), 2)
  assert.equal(c.batches[1].notice, '')
  assert.equal(c.rolls(), 5)
  assert.equal(createVoiceWake({ stateFile: c.stateFile, interestsFile: c.interestsFile, rand: () => 1 })({ speaker: '甲', text: '底片' }), true)
})

test('FR-28：文字群關鍵字與一般聊天共用每小時次數，直接點名、名單和潛水維持原有優先順序', async t => {
  const c = channel(t, { mode: 'some', people: ['乙'], words: ['底片'], chance: 0.02, perHour: 1 }, 0.01)
  assert.equal(await c.hear('甲', '底片'), 1)
  assert.equal(await c.hear('甲', '路過'), 1)
  assert.equal(await c.hear('甲', '底片'), 1)
  assert.equal(await c.hear('乙', '路過'), 2)
  assert.equal(await c.hear('甲', '晚晚', true), 3)
  assert.equal(c.rolls(), 1)
  c.advance(3600001)
  assert.equal(await c.hear('星夢', '路過'), 4)
  c.g.setWake({ dive_minutes: 30 })
  assert.equal(await c.hear('甲', '觀察期間'), 5)
  c.advance(301000)
  assert.equal(await c.hear('乙', '底片'), 5)
  assert.equal(await c.hear('甲', '晚晚', true), 6)
})

test('FR-28：只移除一次舊名單的完整主人名，保留部分名，以後能再加回', t => {
  const c = channel(t, { mode: 'some', people: ['夢', '星夢', '星夢貓'] })
  assert.deepEqual(c.restart().state.wake.people, ['夢', '星夢貓'])
  const g = c.restart()
  g.setWake({ people: ['星夢'] })
  assert.deepEqual(c.restart().state.wake.people, ['星夢'])
})

test('FR-28：工作台表單用百分比、每行一名，經驗證後送進同一份設定，可清空、重開後留存', async t => {
  const c = channel(t, { mode: 'some', words: ['底片'], people: ['原名'], chance: 0.02, perHour: 6 })
  const bridgeDir = path.dirname(c.stateFile)
  const values = { people: ' 新名 \nABC\nabc\n\n', chance: 0.5, per_hour: 3 }
  const ctx = { bridgeDir }
  fs.writeFileSync(path.join(bridgeDir, 'url'), 'http://127.0.0.1:1234/xiaxi-bridge/say')
  fs.writeFileSync(path.join(bridgeDir, 'token'), 'fake')
  const form = groupWakeForm(c.g.state.wake)
  assert.ok(groupModule.actions.some(a => a.id === form.action))
  assert.deepEqual(form.fields.map(x => x.value), ['原名', 2, 6])
  const sent = []
  const result = await setGroupWake(ctx, values, async (url, opts) => {
    sent.push([url, opts.headers.authorization])
    return { status: 200, body: c.g.ownerSetWake(JSON.parse(opts.body)) }
  })
  assert.equal(result.ok, true)
  assert.deepEqual(sent, [['http://127.0.0.1:1234/xiaxi-bridge/group-wake', 'Bearer fake']])
  assert.deepEqual(c.g.state.wake, { mode: 'some', words: ['底片'], people: ['新名', 'abc'], chance: 0.005, perHour: 3 })
  assert.equal(await c.hear('新名', '早安'), 1)
  assert.match(c.batches[0].notice, /原名.*新名.*0\.5%/)
  const next = c.restart()
  assert.equal(next.ownerSetWake({ people: [], chance: 0, per_hour: 12 }).ok, true)
  assert.deepEqual(wakeSettings(c.restart().state.wake), { people: [], chance: 0, per_hour: 12 })
  assert.equal(await c.hear('新名', '底片'), 1)
})

test('FR-28：工作台與程式擋下不完整、超過上限或有誤的設定，不改模式和白名單', async t => {
  const c = channel(t, { mode: 'some', people: ['甲'] })
  const input = { people: ['乙'], chance: 2, per_hour: 6 }
  for (const bad of [{ chance: 11 }, { chance: -1 }, { chance: null }, { per_hour: 0 }, { per_hour: 2.1 }, { per_hour: 13 }, { people: null }, { people: ['甲'.repeat(21)] }, { people: Array(21).fill('乙') }]) {
    assert.equal(c.g.ownerSetWake({ ...input, ...bad }).ok, false)
  }
  assert.equal(c.g.ownerSetWake({}).ok, false)
  let attempts = 0
  for (const bad of [{ chance: 11 }, { per_hour: 0 }, { people: undefined }]) {
    assert.equal((await setGroupWake({}, { ...input, people: '', ...bad }, () => { attempts++ })).ok, false)
  }
  assert.equal(attempts, 0)
  assert.deepEqual(c.g.state.wake, { mode: 'some', people: ['甲'] })
})


test('FR-28：群組狀態檔不可寫時，工作台回報錯誤並還原白名單、機率與待告知的變更', t => {
  const c = channel(t, { mode: 'some', people: ['甲'], chance: 0.02, perHour: 6 })
  fs.mkdirSync(c.stateFile + '.tmp')
  const r = c.g.ownerSetWake({ people: [], chance: 5, per_hour: 3 })
  assert.equal(r.ok, false)
  assert.match(r.note, /寫入失敗/)
  assert.deepEqual(c.g.state.wake, JSON.parse(fs.readFileSync(c.stateFile, 'utf8')).wake)
  assert.equal(c.g.state.wakeChange, undefined)
})

test('FR-28：佇列擠掉唯一能叫醒的訊息，舊計時器不替別群沒抽中的關鍵字開一輪', async t => {
  const c = channel(t, { mode: 'some', people: ['甲'], words: ['車票'], chance: 0 })
  c.g.hear({ room: 'qq:1', place: 'QQ・甲群', speaker: '甲', text: '晚安' })
  for (let n = 0; n < 51; n++) {
    c.g.hear({ room: 'qq:2', place: 'QQ・乙群', speaker: '乙', text: '車票' + n })
  }
  await pause(60)
  assert.deepEqual(c.batches, [])
  assert.equal(c.g.state.diceHits.length, 0)
  assert.equal(await c.hear('甲', '再見'), 1)
  assert.doesNotMatch(c.batches[0].text, /車票\d/)
})

test('FR-28：甲群名單成員的話已經插進本輪，乙群只有關鍵字不會被前一輪的計時器喚起', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-steer-'))
  const turns = [], handlers = new Set(), inserted = []
  const agent = { followup: m => { turns.push(m.content[0].text) } }
  const sessionController = {
    create: async () => ({ sessionId: 'g' }), rename: async () => {}, resolveAgent: async () => ({ agent }),
    prompt: async m => { inserted.push(m.content[0].text) },
  }
  
  const end = () => { for (const h of handlers) h({ header: { id: 'g' } }, { type: 'turn/end' }) }
  const g = createGroup({ sessionController, on: (_, fn) => { handlers.add(fn); return () => handlers.delete(fn) } }, {
    dir, stateFile: path.join(dir, 'group.json'), quietFile: path.join(dir, 'quiet.json'), outboxFile: path.join(dir, 'out.jsonl'),
    fresh: true, lean: () => true, steerMs: 0, batch: { calledMs: 100, quietMs: 100, maxMs: 200 }, log() {},
  })
  t.after(() => { end(); g.dispose(); fs.rmSync(dir, { recursive: true, force: true }) })
  g.setWake({ mode: 'some', people: ['甲'], words: ['火鍋'], chance: 0 })
  g.hear({ room: 'qq:1', place: 'QQ・一群', owner: true, called: true, speaker: '星夢', text: '晚晚' })
  await pause(35)
  assert.equal(turns.length, 1)
  g.hear({ room: 'qq:1', place: 'QQ・一群', speaker: '甲', text: '插話' })
  g.hear({ room: 'qq:2', place: 'QQ・二群', speaker: '乙', text: '火鍋' })
  await pause(25)
  assert.equal(inserted.length, 1)
  end()
  await pause(180)
  assert.equal(turns.length, 1)
})


test('FR-28：原本點名被擠掉只喚起同群剩下的訊息，不把別人的話當作點名', async t => {
  const c = channel(t, { mode: 'some', chance: 0 })
  c.g.hear({ room: 'qq:1', place: 'QQ・甲群', speaker: '星夢', owner: true, called: true, text: '晚晚' })
  for (let i = 0; i < 28; i++) c.g.hear({ room: 'qq:2', place: 'QQ・乙群', speaker: '乙', text: '別群' + i })
  for (let i = 0; i < 30; i++) c.g.hear({ room: 'qq:1', place: 'QQ・甲群', speaker: '甲', text: '這群' + i })
  await pause(60)
  assert.equal(c.batches.length, 1)
  assert.match(c.batches[0].text, /這群29/)
  assert.doesNotMatch(c.batches[0].text, /別群\d|（叫你）|：晚晚/)
})

