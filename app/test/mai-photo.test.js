import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { createMind, RECENT_TOOLS } from '../dsh-bridge/lib/mind.js'


async function setup(t, group = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mai-photo-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const plans = [], writes = []
  let clock = Date.now(), summary = '窗台白百合', views = 0, again = false
  const mind = createMind({
    dir, talkFile: path.join(dir, 'talk'), actsFile: '', eventsFile: '', contextFile: '', openingFile: '', memFile: path.join(dir, 'mem'),
    log: () => {}, audience: group ? '群裡的人' : '', now: () => clock, chatLines: () => '星夢：花開了', maiFrame: async () => ({}),
    arch: () => 'mai', fast: () => true, stock: () => false, noCopy: () => false, echoAgain: () => false,
    tools: () => [{ name: 'see_image', execute: async () => { views++; return '重看成功' } }],
    toolOn: () => true, handExtra: () => ['see_image'],
    see: async s => Array.from(s.matchAll(/附圖/g), () => ({ type: 'image_url', image_url: { url: '測試畫面' } })),
    ask: async body => {
      if (!body.tools) { writes.push(body); return { message: { content: '花開了' } } }
      plans.push(body)
      const name = again ? 'see_image' : 'reply'
      again = false
      return { message: { tool_calls: [{ id: String(plans.length), type: 'function', function: { name,
        arguments: JSON.stringify(name === 'reply' ? { chat_anlyze: summary, reply_style: '簡短表達' } : { path: 'pics/flower.jpg' }) } }] } }
    },
  })
  const { sessionId } = await mind.sc.create()
  
  async function say(text, { sid = sessionId, wake = false, note = '窗台白百合', later = 1, review = false, extra = '' } = {}) {
    const start = plans.length
    clock += later
    summary = note
    again = review
    const done = new Promise(resolve => {
      const off = mind.on('session/event', (session, e) => {
        if (session.header.id === sid && e.type === 'turn/end') { off(); resolve() }
      })
    })
    const content = [{ type: 'text', text }]
    if (wake) (await mind.sc.resolveAgent(sid)).agent.followup({ content, source: { kind: 'plugin:xiaxi-bridge' } })
    else await mind.sc.prompt({ sessionId: sid, mode: 'queue', content })
    if (extra) await mind.sc.prompt({ sessionId: sid, mode: 'steer', content: [{ type: 'text', text: extra }] })
    await done
    const contentIn = plans[start].messages[1].content
    return typeof contentIn === 'string' ? contentIn : contentIn[0].text
  }
  return { say, plans, writes, views: () => views, other: (await mind.sc.create()).sessionId }
}

test('FR-28／38：私訊附圖含插話只留一次短整理，不重送圖，不多問模型，仍可用原工具看細節', async t => {
  const f = await setup(t)
  await f.say('附圖', { extra: '附圖 附圖', note: '三盆花\n窗台白百合' + '花'.repeat(250) + '不在短摘裡' })
  const follow = await f.say('那你覺得呢')
  assert.match(follow, /上一輪私訊附了 3 張圖片.+三盆花 窗台白百合/)
  assert.doesNotMatch(follow, /不在短摘裡|測試畫面/)
  assert.equal(f.plans.length, 2)
  assert.equal(f.writes.length, 2)
  assert.equal(typeof f.plans[1].messages[1].content, 'string')
  assert.doesNotMatch(await f.say('還有呢'), /上一輪私訊附了/)
  await f.say('附圖')
  assert.match(await f.say('重看那張圖', { review: true }), /窗台白百合/)
  assert.equal(f.views(), 1)
})

test('FR-38：同一私訊新圖取代舊圖，換對話、自醒、聊天中斷、無整理都不能帶入', async t => {
  const f = await setup(t)
  await f.say('附圖')
  assert.doesNotMatch(await f.say('附圖', { note: '紫色風鈴' }), /窗台白百合/)
  assert.match(await f.say('這個呢'), /紫色風鈴/)
  for (const opts of [{ sid: f.other }, { wake: true }, { later: RECENT_TOOLS.ms }, { extra: '附圖' }]) {
    await f.say('附圖')
    assert.doesNotMatch(await f.say('接話', { ...opts, note: '新的' }), /窗台白百合/)
    assert.doesNotMatch(await f.say('再接'), /窗台白百合/)
  }
  await f.say('附圖', { note: '  ' })
  assert.doesNotMatch(await f.say('接話'), /上一輪私訊附了/)
})

test('FR-38：群聊不沿用上批的看圖整理', async t => {
  const f = await setup(t, true)
  await f.say('[1] 小禾（QQ・花園）：附圖')
  assert.doesNotMatch(await f.say('[2] 小禾（QQ・花園）：好看嗎'), /窗台白百合/)
})
