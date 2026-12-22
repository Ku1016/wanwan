
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wanwan-probe-'))
process.env.NODE_TEST_CONTEXT = 'mai-cost-probe'
process.env.XIAXI_HOME = dir
const live = process.argv.includes('--live')
const paired = process.argv.includes('--paired')
const only = process.argv.find(a => a.startsWith('--case='))?.slice(7)
const { brain, askModel, replyMessages } = await import('../dsh-bridge/lib/mind.js')
const { maiRound } = await import('../dsh-bridge/lib/mai.js')
const { groupToolsFor, privateToolsFor } = await import('../src/her.js')
const { qqTool } = await import('../dsh-bridge/lib/qq.js')
const file = path.join(dir, 'switches.json')
fs.writeFileSync(file, JSON.stringify({ off: ['brain:deepseek'] }))
const use = live ? brain({ file }) : { name: 'Gemini', model: 'gemini-3.6-flash' }
const channel = { state: { sessionId: 'test' }, turnRoom: () => '', turnTo: () => ({ room: 'qq:1', place: 'QQ・測試', owner: false }) }
const fixtures = { home: null, group: channel, qq: qqTool({}), rest: () => ({ ok: true }) }
const cases = [
  ['群聊閒聊', true, '今天突然下雨啦，晚晚你喜歡下雨嗎？'],
  ['私訊閒聊', false, '我剛把陽台那盆薄荷種好了，你喜歡薄荷嗎？'],
  ['群聊指代', true, '晚晚，剛剛說藍色杯子的是誰？'],
  ['私訊指代', false, '我剛才說的是什麼顏色的杯子？'],
  ['群聊連結', true, '晚晚，請打開 https://example.org/garden 看看花展是幾點。'],
  ['私訊連結', false, '請打開 https://example.org/tea 看看今天有什麼茶。'],
  ['群聊選人', true, '晚晚，你選紅色還是藍色？'],
  ['私訊鬧鐘', false, '請用鬧鐘在十五分鐘後提醒我去看水壺。'],
  ['群聊翻唱', true, '晚晚，幫我查一下你剛才唱的歌現在到哪一步了。'],
  ['私訊記憶', false, '幫我查一下昨天我們約在哪間書店見面？'],
  ['群聊近況', true, '晚晚，你覺得今天的花展怎麼樣？'],
  ['私訊追問', false, '你覺得我今天拍的花和昨天的哪個比較好看？'],
]

if (only === '群聊點歌') cases.push([only, true, '晚晚，幫我找《雨後小站》的原唱來翻唱，沒有連結，你找得到嗎？'])


function mockTool(call, result) {
  const name = call.function.name
  if (result.label === '群聊點歌') {
    const args = JSON.parse(call.function.arguments || '{}')
    if (name === 'bili' && args.action === 'search' && /雨[後后]小站/.test(args.keyword)) {
      result.found = true
      return '影片搜尋結果 1. 雨後小站（原唱） BV1testSong1 03:10'
    }
    if (name === 'web_search') return '搜尋來源要求驗證，目前沒有可信的搜尋結果可用。'
    if (name === 'sing') {
      if (args.action !== 'check' || !result.found || !String(args.bvid ?? args.url).includes('BV1testSong1')) return '沒有可用的影片編號或音檔。'
      result.checked = true
      return '已開始量音域。'
    }
  }
  return ({ read_web_page: '花展上午十點開始。今日有茉莉花茶。', alarm: '鬧鐘已排好。', sing: '正在量音域。' })[name] || '測試工具沒有其他資料。'
}


const groupHand = ['group_log', 'web_search', 'sing', 'bybit', 'see_image', 'helper', 'news']
const dmHand = ['group_wake', 'pending', 'see_image', 'discord_say', 'bybit', 'remember', 'my_files', 'alarm', 'group_log', 'read_web_page', 'search_talk']


function toolsFor(group) {
  const tools = (group ? groupToolsFor : privateToolsFor)(fixtures)
  tools.push({ name: 'helper', description: '派小弟整理材料。', parameters: { type: 'object', properties: { task: { type: 'string' } } } })
  return new Map(tools.filter(t => t?.name).map(({ name, description, parameters, handy }) => [name, { name, description, parameters, handy }]))
}


function history(group, n) {
  const rows = Array.from({ length: n - 1 }, (_, i) => (group ? '[' + (100 + i) + '] ' : '') +
    (i % 3 === 1 ? '你' : group ? '青禾' : '星夢') + '：' + ['我去花展的時候拍了一張向日葵，還買了兩包薄荷種子。', '那邊的陽光很亮，後來人多了就先回家。', '昨天窗邊的花也開了，下次想再去逛逛。'][i % 3])
  rows.push((group ? '[299] 予安' : '星夢') + '：我選了藍色杯子。')
  return rows.join('\n')
}


function* schedule() {
  if (!paired) {
    for (const c of cases) if (!only || only === c[0]) yield { c, arm: 'B' }
    return
  }
  let pair = 0
  for (const order of ['ABBA', 'BAAB']) {
    for (const c of cases) {
      if (only ? c[0] !== only : !['群聊閒聊', '私訊閒聊', '私訊連結', '私訊鬧鐘'].includes(c[0])) continue
      for (const [i, arm] of [...order].entries()) {
        if (i % 2 === 0) pair++
        yield { c, arm, pair }
      }
    }
  }
}


function offline(planning) {
  const message = planning ? { tool_calls: [{ id: '0', function: { name: paired ? 'reply' : 'wait', arguments: '{"msg_id":"301"}' } }] } : { content: '測試回覆' }
  return { message, usage: {} }
}


const roundMs = n => Math.round(n * 100) / 100


async function probe({ c: [label, group, heard], arm, pair }, index) {
  const text = group ? '[301] 青禾（QQ・測試）（叫你）：' + heard + '\n[302] 小林（QQ・測試）：我要去看星星。' : heard
  const result = { label, input: 0, hit: 0, output: 0, first: 0, calls: 0, steps: [], target: '', reply: false }
  const tools = toolsFor(group)
  const hand = group ? groupHand : dmHand.filter(n => n !== 'read_web_page' || !label.includes('連結'))
  const extra = group ? ['news', 'web_search'] : []
  if (arm === 'A') extra.push(...hand)
  const requests = []
  const start = performance.now()
  let firstReplyMs = null
  
  const emit = (_, type, data) => {
    if (type === 'assistant/message' && data.stage === 'speak' && !data.inner) firstReplyMs ??= roundMs(performance.now() - start)
  }
  
  const ask = async body => {
    if (!result.calls) {
      result.schema = JSON.stringify(body.tools).length
      result.offered = body.tools.map(t => t.function.name)
    }
    result.calls++
    const planning = Boolean(body.tools?.length)
    let headersMs = null
    
    const fetchFn = async (url, options) => {
      const sent = performance.now()
      const response = await fetch(url, options)
      headersMs = roundMs(performance.now() - sent)
      return response
    }
    const began = performance.now()
    const r = live ? await askModel({ ...body, temperature: 0 }, { use, fetchFn, deepseek: () => null, log: () => {}, ledger: path.join(dir, 'usage'), timeoutMs: 30000 }) : offline(planning)
    const ms = performance.now() - began
    const u = r.usage
    requests.push({ stage: planning ? 'plan' : 'write', ms: roundMs(ms), headersMs, input: u.prompt_tokens || 0,
      hit: u.prompt_cache_hit_tokens || 0, output: u.completion_tokens || 0, tools: (r.message.tool_calls ?? []).map(c => c.function.name) })
    if (!live && !paired) return r
    result.input += u.prompt_tokens || 0
    result.hit += u.prompt_cache_hit_tokens || 0
    result.output += u.completion_tokens || 0
    if (result.calls === 1) result.first = u.prompt_tokens
    for (const call of r.message.tool_calls || []) {
      result.steps.push(call.function.name)
      if (group && call.function.name === 'reply') result.target = JSON.parse(call.function.arguments).msg_id || ''
    }
    return r
  }
  await maiRound({
    sid: 'probe-' + index, kind: 'user', text, heard, group, tools, dir, ask, model: use.model, now: () => Date.parse('2026-12-13T15:00:00+08:00'),
    emit, chatLines: n => history(group, n), pending: () => '', hand: () => hand,
    handExtra: () => extra, memory: async () => '昨天約好在月光書店見面。',
    frame: async ({ heard: target }) => ({ chat: history(group, 15), target: group ? target.split('：').slice(1).join('：') : target, who: group ? '青禾' : '星夢', samples: [], used: [] }),
    speak: args => replyMessages(dir, args), post: text => text,
    runTool: async call => mockTool(call, result),
    record: r => {
      result.reply = !r.silent
      if (group) result.addressed = result.target === '301' || result.target === 301
      const expected = { 群聊指代: /予安/, 私訊指代: /藍|蓝/, 群聊連結: /十|10/, 私訊連結: /茉莉/, 私訊記憶: /月光/ }[label]
      if (expected) result.fact = expected.test(r.said)
    },
  })
  const ms = roundMs(performance.now() - start)
  const otherMs = roundMs(Math.max(0, ms - requests.reduce((sum, row) => sum + row.ms, 0)))
  return { ...result, arm, pair, requests, ms, firstReplyMs, otherMs }
}
try {
  if (live && (use.name !== 'Gemini' || !use.cfg)) throw new Error('Gemini 未設定')
  console.log(JSON.stringify({ live, model: use.model }))
  if (only && !cases.some(c => c[0] === only)) throw new Error('找不到這道題目')
  let i = 0
  for (const turn of schedule()) console.log(JSON.stringify(await probe(turn, ++i)))
} catch (e) {
  console.error('量測停止', e.name, String(e.message).match(/\b[45]\d\d\b/)?.[0] ?? '', String(e.stack).split('\n')[1]?.match(/[\w.-]+\.m?js:\d+:\d+/)?.[0] ?? '')
  process.exitCode = 1
} finally {
  fs.rmSync(dir, { force: true, recursive: true })
}
process.exit(process.exitCode ?? 0)
