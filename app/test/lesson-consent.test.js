import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { twReady } from '../dsh-bridge/lib/tw.js'
import { noteCorrection, readLessons, writeLessons, lessonFacts, lessonsIn, avoidWords, heavyWords, recentLessons, learnedItems, pickPool, oldFileOf, missesText } from '../dsh-bridge/lib/lessons.js'
import { createMind } from '../dsh-bridge/lib/mind.js'
import { addAvoid, dropAvoid, dropLesson, dropWord } from '../dsh-bridge/lib/lessons.js'
import { noteEither, noteTradeCorrection } from '../dsh-bridge/lib/bybit-lessons.js'
import { lookBack } from '../dsh-bridge/lib/review.js'
import { rowsOf } from '../workbench/modules/learn.js'

await twReady


function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wanwan-lesson-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('FR-28：只在確定有舊糾正可合併時再核對一次，明確否定才放棄，第二次不附舊清單', async t => {
  assert.match(String(noteCorrection), /confirmMerge = file === LESSONS_FILE/)
  const file = path.join(temp(t), 'lessons.json')
  const old = { id: 'lesson:1', at: 1, said: '原先那一條', her: '原先的回覆' }
  for (const [same, correct, confirm, n, merged] of [
    [0, true, false, 1, false], [1, false, true, 1, false], [true, true, true, 1, false],
    [12, true, true, 1, false], [1, true, false, 2, false], [1, true, true, 2, true],
    [1, true, null, 2, true], [1, true, 'false', 2, true], [1, true, 'error', 2, true],
  ]) {
    writeLessons([old], file)
    const prompts = []
    const judge = async p => {
      prompts.push(p)
      if (prompts.length === 1) return { same, correct }
      if (confirm === 'error') throw Error('模擬中斷')
      return confirm === null ? null : { correct: confirm }
    }
    await noteCorrection('這次新說的話', '上一句話', { file, judge, confirmMerge: true })
    assert.equal(prompts.length, n)
    assert.match(prompts[0], /原先那一條/)
    if (n === 2) {
      assert.doesNotMatch(prompts[1], /原先那一條|原先的回覆/)
      assert.match(prompts[1], /上一句話/)
      assert.match(prompts[1], /這次新說的話/)
    }
    const rows = readLessons(file)
    assert.equal(rows.length, same === 0 ? 2 : 1)
    if (merged) assert.equal(rows[0].times, 2)
    else assert.deepEqual(rows[0], old)
  }
})

test('FR-28：合併核對期間新增的糾正不被蓋掉，已刪除的也不復活', async t => {
  const file = path.join(temp(t), 'lessons.json')
  const a = { id: 'a', said: '舊的提醒', at: 1 }, b = { id: 'b', said: '剛剛才有的提醒', at: 2 }
  for (const keep of [true, false]) {
    writeLessons([a], file)
    let calls = 0
    await noteCorrection('這句又講了一次', '', { file, confirmMerge: true, judge: async () => {
      if (++calls === 2) writeLessons(keep ? [a, b] : [b], file)
      return { correct: true, same: 1 }
    } })
    const rows = readLessons(file)
    assert.equal(calls, 2)
    assert.deepEqual(rows[0], b)
    assert.equal(rows.length, keep ? 2 : 1)
    if (keep) assert.equal(rows[1].times, 2)
  }
})


async function draftCount(t, replies) {
  const dir = temp(t), rows = ['想得美', '少來了', '看你', '小看你'].map((w, i) => ({ id: 'lesson:' + i, at: 1, said: w + '別再說了', avoid: [w], times: 3 }))
  writeLessons(rows, path.join(dir, 'lessons.json'))
  const said = []
  let drafts = 0
  const mind = createMind({ wordOnce: () => true, dir, talkFile: path.join(dir, 'talk.jsonl'), actsFile: '', eventsFile: '', openingFile: '', memFile: path.join(dir, 'mem.json'),
    log() {}, tools: () => [], arch: () => 'mai', chatLines: () => '', stock: () => true,
    maiFrame: () => ({ who: '星夢', target: '早安', samples: [] }),
    ask: async ({ tools }) => ({ message: tools ? { tool_calls: [{ id: '1', type: 'function', function: { name: 'reply', arguments: '{}' } }] } : { content: replies[drafts++] ?? '又問一次' } }),
  })
  const { sessionId } = await mind.sc.create()
  const ended = new Promise(resolve => mind.on('session/event', (_, e) => {
    if (e.type === 'assistant/message' && e.data.stage === 'speak' && !e.data.inner) said.push(e.data.message.content[0].text)
    if (e.type === 'turn/end') resolve()
  }))
  await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '早安' }] })
  await ended
  return { drafts, said }
}

test('FR-38：同一詞只換一次，仍可換掉第二稿新出現的另一個高頻詞', async t => {
  assert.deepEqual(await draftCount(t, ['你想得美', '想得美呀']), { drafts: 2, said: ['想得美呀'] })
  assert.deepEqual(await draftCount(t, ['我認了', '我認']), { drafts: 2, said: ['我認'] })
  assert.deepEqual(await draftCount(t, ['那就認了', '我認']), { drafts: 2, said: ['我認'] })
  assert.deepEqual(await draftCount(t, ['我認了', '我不認', '算了']), { drafts: 3, said: ['算了'] })
  assert.deepEqual(await draftCount(t, ['看你怎麼說', '我可沒小看你', '沒有啊']), { drafts: 3, said: ['沒有啊'] })
  assert.deepEqual(await draftCount(t, ['想得美', '想得美 少來了', '不會吧']), { drafts: 3, said: ['不會吧'] })
  const her = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8')
  assert.match(her, /const gmind = createMind\(\{[^\n]*wordOnce: \(\) => true/)
  assert.match(her, /const dmOpts = \{[^\n]*wordOnce: \(\) => true/)
})

test('FR-28：停用保留原話，新舊同編號都不選、不卡詞、不抽考、不再併入，搬到舊清單仍保留', async t => {
  const dir = temp(t), file = path.join(dir, 'lessons.json'), old = oldFileOf(file)
  const row = { id: 'a', said: '這一條已停用', at: Date.now() - 10, about: ['晚餐'], avoid: ['晚餐'], times: 2, also: [{ said: '又說了一次', from: 'dm', at: Date.now() - 8 }] }
  const stopped = { ...row, off: Date.now() }
  writeLessons([row], old)
  writeLessons([stopped], file)
  const check = () => {
    assert.deepEqual(lessonsIn('晚餐', { file }), [])
    assert.deepEqual(avoidWords(file), [])
    assert.deepEqual(heavyWords(file), [])
    assert.equal(lessonFacts('晚餐', { file, memFile: path.join(dir, 'm') }), '')
    assert.equal(pickPool(file).some(x => x.item.id === 'a'), false)
    assert.equal(recentLessons(100, file).includes(row.said), false)
    assert.equal(learnedItems({ dir }).some(x => x.id === 'a'), false)
    assert.ok(!missesText({ lessonsFile: file, quizFile: path.join(dir, 'quiz') }).includes(row.said))
  }
  check()
  const judge = async p => { assert.doesNotMatch(p, /這一條已停用/); return { correct: true, same: 0 } }
  await noteCorrection('另一個新的提醒', '', { file, judge })
  assert.deepEqual(readLessons(file)[0], stopped)
  writeLessons([stopped, ...Array.from({ length: 99 }, (_, i) => ({ id: 'z'+i, said: '別的', at: i+1 }))], file)
  await noteCorrection('又一個新的提醒', '', { file, judge })
  assert.deepEqual(readLessons(old).find(x => x.id === 'a'), stopped)
  check()
})

test('FR-28：兩份紀錄同編號都標停用，工作台和復盤不會刪掉或重用原件', async t => {
  const dir = temp(t), file = path.join(dir, 'lessons.json'), old = oldFileOf(file)
  const a = { id: 'a', at: 1, said: '不再生效的提醒', lesson: '不再生效的提醒', avoid: ['晚餐'] }
  for (const [first, second] of [[a, { ...a, off: 2 }], [{ ...a, off: 2 }, a]]) {
    writeLessons([first], file)
    writeLessons([second], old)
    assert.deepEqual(lookBack(0, { dir }).lessons, [])
    for (const ok of [dropLesson('a', file), dropAvoid('a', file), dropWord('a', '晚餐', file), addAvoid('a', '吃飯', file)]) assert.equal(ok, false)
    assert.deepEqual(readLessons(file), [first])
    assert.deepEqual(readLessons(old), [second])
    const { rows } = await rowsOf({ bridgeDir: dir, homeDir: dir }, { view: 'lesson' })
    assert.equal(rows.length, 2)
    assert.ok(rows.every(r => r.cells[0].includes('已停用') && !r.acts && !r.chips && !r.add))
  }
})

test('FR-28：合併等待中才在舊檔停用也生效，封存後相同原話不佔新名額', async t => {
  const dir = temp(t), file = path.join(dir, 'lessons.json'), old = oldFileOf(file)
  const judge = async () => ({ correct: true, same: 0 })
  const row = await noteCorrection('這句話以後不要再用', '', { file, judge })
  let calls = 0
  await noteCorrection('又說了那句話', '', { file, confirmMerge: true, judge: async () => {
    if (++calls === 2) writeLessons([{ ...row, off: 42 }], old)
    return { correct: true, same: 1 }
  } })
  assert.equal(calls, 2)
  assert.deepEqual(readLessons(file), [row])
  const full = Array.from({ length: 100 }, (_, i) => ({ id: 'q'+i, at: i, said: '另一條' }))
  writeLessons(full, file)
  assert.equal(await noteCorrection(row.said, '', { file, judge }), null)
  assert.deepEqual(readLessons(file), full)
})

test('FR-36：停用的交易糾正不再併入，也不轉交言語清單', async t => {
  const dir = temp(t), file = path.join(dir, 'bybit-lessons.json')
  const judge = async () => ({ correct: true, same: 0 })
  const row = await noteTradeCorrection('下單以前要檢查倉位', '', { file, judge })
  const stopped = { ...row, off: 123 }
  writeLessons([stopped], file)
  let calls = 0
  assert.equal(await noteEither(row.said, '', { file, judge, speech: () => { calls++ } }), null)
  assert.equal(calls, 0)
  assert.deepEqual(readLessons(file), [stopped])
  const { rows } = await rowsOf({ bridgeDir: dir, homeDir: dir }, { view: 'trade' })
  assert.ok(rows[0].cells[0].includes('已停用') && !rows[0].acts)
})
