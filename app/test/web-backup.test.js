import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as web from '../dsh-bridge/lib/web.js'
import { maiRound, searchTools, toolboxLine } from '../dsh-bridge/lib/mai.js'
import { abilityFact } from '../dsh-bridge/lib/turn-notes.js'
import { createMind } from '../dsh-bridge/lib/mind.js'
import { toClaude } from '../dsh-bridge/lib/claude.js'
import { toGemini } from '../dsh-bridge/lib/gemini.js'

const duck = 'html.duckduckgo.com', wiki = 'zh.wikipedia.org', backup = 'api.mwmbl.org'

const verify = () => new Response('<form id="challenge-form"></form>', { status: 202 })
const limited = (seconds) => new Response('', { status: 429, headers: { 'retry-after': seconds } })

function setup(reply) {
  let time = 0
  const requests = []
  const now = () => time
  const advance = ms => { time += ms }
  const mwmbl = web.mwmblGate({ now, wait: advance })
  const make = () => web.webSearchTool({ now, mwmbl, fetchFn: async (url, options) => {
    const u = new URL(url)
    requests.push({ host: u.hostname, url: u, options, time })
    return reply(u.hostname, time)
  } })
  return { make, requests, advance, tool: make() }
}

test('FR-28：最後才用匿名備援，只送短查詢，結果只認實際影片網址，隔開私訊與群組', async () => {
  const { tool, requests, make } = setup((host, t) => {
    if (host === duck) return verify()
    if (host === wiki) return limited(10)
    return Response.json({ results: [
      { title: '錯誤網址', url: 'javascript:alert(1)', content: '無效' },
      { title: '台北', url: 'https://www.example.org/?v=BV1abcdefghi', content: '假連結 https://youtu.be/Aaa_Bbb-123' },
      { title: [{ value: '影片' }], url: 'https://www.bilibili.com/video/BV0000000000', content: [{ value: '摘要' }] },
      { title: '另首歌', url: 'https://youtu.be/Aaa_Bbb-456', content: '歌曲' }
    ] })
  })
  const group = { privateMai: false, groupRoom: 'qq:1' }
  const a = await tool.execute({ q: ' 台北  101 ' }, group)
  assert.equal(a.ok, true)
  assert.match(a.note, /Mwmbl.*前 3 筆/)
  assert.match(a.note, /影片（bilibili.com）：摘要/)
  assert.deepEqual(a.bvids, ['BV0000000000'])
  assert.deepEqual(a.youtube, ['Aaa_Bbb-456'])
  assert.deepEqual(requests.map(x => x.host), [duck, wiki, backup])
  assert.equal(requests[2].url.origin + requests[2].url.pathname, 'https://api.mwmbl.org/api/v2/search/')
  assert.deepEqual([...requests[2].url.searchParams], [['q', '台北 101']])
  assert.deepEqual(Object.keys(requests[2].options.headers).sort(), ['Accept-Language', 'User-Agent'])
  const b = await make().execute({ q: '台北 101' })
  assert.equal(b.ok, true)
  assert.deepEqual(requests.map(x => x.host), [duck, wiki, backup, duck, wiki, backup])
  assert.equal(requests.at(-1).time, 1000)
  assert.doesNotMatch(b.note, /429|暫停/)
  assert.equal(tool.pauseNote(), '')
  const c = await tool.execute({ q: '台北' }, { ...group, songLookup: true })
  assert.doesNotMatch(c.note, /Aaa_Bbb-123|BV1abcdefghi/)
  assert.match(c.note, /Aaa_Bbb-456/)
  assert.equal(requests.at(-1).time, 2000)
})

test('FR-28：前面已有搜尋結果就不問備援，沒有結果不會讓工具消失', async () => {
  const { tool, requests, advance } = setup((host, t) => {
    if (host === duck) return new Response(t ? '' : '<div class="result results_links"><a class="result__a" href="https://example.org">甲</a></div>')
    return Response.json(t === 1 ? { query: { pages: { 1: { title: '乙', extract: '風' } } } } : { results: [] })
  })
  assert.match((await tool.execute({ q: '甲' })).note, /DuckDuckGo/)
  advance(1)
  assert.match((await tool.execute({ q: '乙' })).note, /中文維基百科/)
  assert.deepEqual(requests.map(x => x.host), [duck, duck, wiki])
  advance(1)
  assert.match((await tool.execute({ q: '丙' })).note, /Mwmbl：沒有結果/)
  assert.equal(tool.pauseNote(), '')
  assert.match((await tool.execute({ q: '丙' })).note, /相同查詢/)
  assert.equal(requests.length, 6)
})


const denied = host => host === duck ? verify() : limited(host === wiki ? 10 : 30)
test('FR-28：當次 429、驗證與倒數分開，恢復時只連已到期的站，不污染同詞失敗紀錄', async () => {
  const { tool, requests, advance } = setup(denied)
  const a = await tool.execute({ q: '甲' })
  assert.match(a.note, /要求驗證.*中文維基百科：HTTP 429，限流 10 秒.*Mwmbl：HTTP 429，限流 30 秒/)
  assert.match(a.note, /10 秒.*相同查詢.*60 秒/)
  assert.match(tool.pauseNote(), /10 秒/)
  advance(1000)
  const b = await tool.execute({ q: '乙' })
  assert.match(b.note, /暫停.*9 秒.*未連線/)
  assert.doesNotMatch(b.note, /429|換個說法/)
  assert.equal(requests.length, 3)
  advance(9000)
  assert.equal(tool.pauseNote(), '')
  const c = await tool.execute({ q: '乙' })
  assert.match(c.note, /先前.*驗證.*未連線.*中文維基百科：HTTP 429.*Mwmbl：.*未連線/)
  assert.equal(c.note.match(/429/g).length, 1)
  assert.deepEqual(requests.map(x => x.host), [duck, wiki, backup, wiki])
})

test('FR-28：驗證表單也可能是 403，429 和一般 403 仍各自回報，驗證期間不換詞重撞', async () => {
  const html = '<form action="/anomaly.js"></form>'
  const { tool, requests } = setup(host => host === duck ? new Response(html, { status: 403 }) : limited(10))
  assert.match((await tool.execute({ q: '例' })).note, /要求驗證/)
  assert.match((await tool.execute({ q: '別的' })).note, /未連線/)
  assert.equal(requests.length, 3)
  const { tool: t } = setup(() => new Response(html, { status: 429 }))
  const out = await t.execute({ q: '甲' })
  assert.doesNotMatch(out.note, /要求驗證/)
  assert.equal(out.note.match(/429/g).length, 3)
})

test('FR-38：群組找影片不能拿普通條目充數，也不能從別站網址的 uddg 取編號', async () => {
  const url = 'https://youtu.be/Aaa_Bbb-456'
  const fake = 'https://duckduckgo.com/about?uddg=' + encodeURIComponent(url)
  assert.equal(web.parseDuck('<div class="result results_links"><a class="result__a" href="' + fake + '">非轉址</a></div>')[0].yt, undefined)
  const { tool, requests, advance } = setup((host, t) => {
    if (host === duck) return verify()
    if (host === wiki) return Response.json({ query: { pages: { 1: { title: '歌曲', extract: '簡介' } } } })
    return Response.json({ results: [
      { title: '非影片', url: fake }, { title: '其他站的轉址', url: fake.replace('about', 'l/') },
      ...(t ? [{ title: '真的影片', url }] : [])
    ] })
  })
  const song = { groupRoom: 'qq:1', privateMai: false, songLookup: true }
  const a = await tool.execute({ q: '同歌' }, song)
  assert.equal(a.ok, false)
  assert.match(a.note, /沒有可核對/)
  assert.equal(requests.at(-1).host, backup)
  const n = requests.length
  assert.match((await tool.execute({ q: '同歌' }, song)).note, /相同查詢/)
  assert.equal(requests.length, n)
  assert.match((await tool.execute({ q: '同歌' }, { ...song, songLookup: false })).note, /中文維基百科/)
  advance(1500)
  const b = await tool.execute({ q: '另一首' }, song)
  assert.deepEqual(b.youtube, ['Aaa_Bbb-456'])
  assert.match(b.note, /真的影片/)
})

test('FR-28：群聊送出的短詞相同只查一次，私訊參數空值仍能處理下一個查詢', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-query-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const q = '字'.repeat(80)
  for (const audience of ['群裡的人', '']) {
    const queries = []
    const tool = web.webSearchTool({ fetchFn: async u => {
      queries.push(new URL(u).searchParams.get('q'))
      return new Response('<div class="result results_links"><a class="result__a" href="https://example.org/">一</a></div>')
    } })
    let steps = 0
    const mind = createMind({ dir, audience, talkFile: path.join(dir, 'talk'), actsFile: '', eventsFile: '', openingFile: '', memFile: path.join(dir, 'mem'),
      log() {}, tools: () => [tool], toolOn: () => true, arch: () => 'mai', fast: () => true, chatLines: () => '', maiFrame: async () => ({}), handExtra: () => [tool.name],
      ask: async () => ({ usage: {}, message: { tool_calls: steps++ ? [{ id: 'w', function: { name: 'wait', arguments: '{}' } }]
        : [null, { q: q + '甲' }, { q: q + '乙' }].map((args, i) => ({ id: 't' + i, type: 'function', function: { name: tool.name, arguments: JSON.stringify(args) } })) } }) })
    const { sessionId } = await mind.sc.create()
    const end = new Promise(resolve => mind.on('session/event', (_, e) => { if (e.type === 'turn/end') resolve() }))
    await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: audience ? '[1] 甲（QQ・測試）：查' : '查' }] })
    await end
    assert.equal(steps, 2)
    assert.deepEqual(queries, [q])
  }
})

test('FR-38：先查一般網頁再點歌，同一輪同一個詞仍能從免費備援拿到影片', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-song-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { tool, requests } = setup(host => {
    if (host === duck) return new Response('<div class="result results_links"><a class="result__a" href="https://example.org/">普通網頁</a></div>')
    if (host === wiki) return Response.json({ query: { pages: {} } })
    return Response.json({ results: [{ title: '音樂', url: 'https://youtu.be/Aaa_Bbb-456' }] })
  })
  const search = ['web_search', { q: '春雨' }]
  const calls = [search, ['tool_search', { query: '翻唱' }], search, ['wait', {}]]
  const asked = []
  const mind = createMind({ dir, audience: '群友', talkFile: path.join(dir, 'talk'), actsFile: '', eventsFile: '', openingFile: '', memFile: path.join(dir, 'mem'),
    log() {}, tools: () => [tool], toolOn: () => true, arch: () => 'mai', fast: () => true, chatLines: () => '', maiFrame: async () => ({}),
    lateTo: () => ({ room: 'qq:1' }), handExtra: () => [tool.name], ask: async body => {
      asked.push(structuredClone(body))
      const [name, args] = calls.shift()
      return { message: { tool_calls: [{ id: String(asked.length), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }
    } })
  const { sessionId } = await mind.sc.create()
  const end = new Promise(resolve => mind.on('session/event', (_, e) => { if (e.type === 'turn/end') resolve() }))
  await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '[1] 甲（QQ・測試）：春雨' }] })
  await end
  assert.match(asked[1].messages.at(-1).content, /普通網頁/)
  assert.match(asked[3].messages.at(-1).content, /Mwmbl.*影片連結/)
  assert.deepEqual(names(asked[3]), ['reply', 'wait'])
  assert.equal(requests.at(-1).host, backup)
})


async function rounds(tool, turns, { group = true, extra = true, tick = () => {} } = {}) {
  const asked = []
  const tools = new Map([[tool.name, tool], ['news', { name: 'news', description: '新聞' }]])
  await maiRound({ dir: os.tmpdir(), group, kind: 'user', text: group ? '[1] 甲（QQ・測試）：早安' : '早安',
    heard: '早安', sid: 'test', now: Date.now, tools, emit() {}, chatLines: () => '',
    hand: () => ['news'], handExtra: () => extra ? [tool.name] : [],
    runTool: async (call) => (await tool.execute(JSON.parse(call.function.arguments))).note,
    ask: async request => {
      asked.push(structuredClone(request))
      tick(asked.length)
      const calls = turns.shift() ?? [['wait']]
      return { message: { tool_calls: calls.map(([name, args = {}], i) => ({
        id: 'call_' + asked.length + '_' + i, type: 'function', function: { name, arguments: JSON.stringify(args) }
      })) } }
    }
  })
  return asked
}
const names = req => req.tools.map(t => t.function.name)
test('FR-38：三站暫停時從下一步收起，手邊、工具搜尋、清單、能力提示都不再提供，保留其他選擇', async () => {
  const { tool, requests, advance } = setup(denied)
  const lookup = ['tool_search', { query: 'web_search' }]
  const [first, hidden, last] = await rounds(tool, [
    [['web_search', { q: '甲' }], lookup, ['web_search', { q: '乙' }]], [lookup]
  ])
  assert.ok(names(first).includes('web_search'))
  for (const r of [hidden, last]) {
    for (const name of ['reply','wait','tool_search','news']) assert.ok(names(r).includes(name))
    assert.doesNotMatch(JSON.stringify(r.tools), /web_search/)
    assert.match(r.messages.at(-1).content, /暫停/)
  }
  assert.equal(requests.length, 3)
  assert.equal(hidden.messages.filter(x => x.role === 'tool').length, 3)
  assert.doesNotMatch(JSON.stringify(toGemini(hidden).tools), /web_search/)
  assert.doesNotMatch(JSON.stringify(toClaude(hidden).tools), /web_search/)
  assert.match(JSON.stringify(toGemini(hidden).contents), /functionResponse/)
  assert.match(JSON.stringify(toClaude(hidden).messages), /tool_result/)
  const tools = new Map([[tool.name, tool]])
  assert.equal(toolboxLine(tools), '')
  assert.equal(abilityFact('我不能上網查', { tools }, [], searchTools), '')
  const [idle, later] = await rounds(tool, [[lookup]], { group: false, extra: false })
  assert.doesNotMatch(JSON.stringify([idle.tools, later.tools]), /web_search/)
  assert.match(later.messages.at(-1).content, /暫停/)
  const [a, b] = await rounds(tool, [[['news']]], { tick: n => { if (n === 1) advance(10000) } })
  assert.ok(!names(a).includes('web_search') && names(b).includes('web_search'))
})

test('FR-28：原架構也在同一輪的下一步撤下暫停的搜尋', async t => {
  const { tool } = setup(denied)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-classic-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const offered = []
  const mind = createMind({ dir, talkFile: path.join(dir, 'talk'), actsFile: '', eventsFile: '', openingFile: '', memFile: path.join(dir, 'mem'),
    log() {}, tools: () => [tool], toolOn: () => true, arch: () => 'classic', fast: () => true, planner: () => false,
    ask: async body => {
      offered.push(names(body))
      return { usage: {}, message: offered.length === 1 ? { tool_calls: [{ id: 't1', type: 'function', function: { name: tool.name, arguments: '{"q":"例子"}' } }] } : { content: '（不說話）' } }
    } })
  const { sessionId } = await mind.sc.create()
  const end = new Promise(resolve => mind.on('session/event', (_, e) => { if (e.type === 'turn/end') resolve() }))
  await mind.sc.prompt({ sessionId, mode: 'queue', content: [{ type: 'text', text: '查一下' }] })
  await end
  assert.ok(offered[0].includes('web_search'))
  assert.ok(offered[1] && !offered[1].includes('web_search'))
})
