import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import * as media from '../src/providers/discord-media.js'
import * as bridge from '../src/providers/fish-bridge.js'
import { createGroupDelivery, whenUp } from '../src/providers/fish-bridge.js'

test('FR-28：同群可並行備妥附件，照收到的次序交付，別群不用等', async () => {
  const log = [], gate = Promise.withResolvers()
  const deliver = createGroupDelivery({ send: async body => { log.push(body) } })
  const first = deliver('qq:1', () => gate.promise)
  const second = deliver('qq:1', () => { log.push('乙備妥'); return '乙' })
  await deliver('qq:2', () => '丙')
  assert.deepEqual(log, ['乙備妥','丙'])
  gate.resolve('甲')
  await Promise.all([first, second])
  assert.deepEqual(log, ['乙備妥','丙','甲','乙'])
})

test('FR-28：準備逾時或拋錯保留原文，晚到不重送，空訊息和送出失敗都會讓下一則繼續', async () => {
  const out = [], gate = Promise.withResolvers()
  const deliver = createGroupDelivery({ prepareMs: 20, send: async body => {
    out.push(body)
    if (body === '逾時') throw new Error('請求逾時')
  } })
  const raw = { text:'甲', room:'dc:1', owner:true, called:true, messageId:'1', uid:'dc:11' }
  const one = deliver(raw.room, () => gate.promise, why => ({...raw, missed:[{label:'圖',why}]}))
  const two = deliver(raw.room, () => { throw new Error('模擬失敗') }, why => ({text:'乙', why}))
  const skip = deliver(raw.room, () => null)
  const error = assert.rejects(deliver(raw.room, () => '逾時'), /請求逾時/)
  const last = deliver(raw.room, () => '丙')
  await Promise.all([one,two,skip,error,last])
  gate.resolve('晚到')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(out, [{...raw, missed:[{label:'圖',why:'準備群組訊息逾時'}]}, {text:'乙',why:'準備群組訊息失敗'},'逾時','丙'])
})

test('FR-28：離線重試扣掉排隊時間，預算用完仍按序嘗試一次，恢復後同群接續', async () => {
  let now = 0
  const tries = [], ready = Promise.withResolvers()
  const deliver = createGroupDelivery({ now: () => now, retry:{ ms:3, max:2 },
    send: (body, opts) => whenUp(async () => {
      tries.push(body)
      if (body === '甲') await ready.promise
      if (body !== '丙') throw new Error('fetch failed')
      return {ok:true}
    }, {...opts, sleep: async ms => { now += ms }})
  })
  const waiting = ['甲','乙','丙'].map(body => deliver('qq:1', () => body))
  await new Promise(resolve => setImmediate(resolve))
  ready.resolve()
  assert.deepEqual((await Promise.allSettled(waiting)).map(r=>r.status), ['rejected','rejected','fulfilled'])
  assert.deepEqual(tries, ['甲','甲','甲','乙','丙'])
  assert.equal(now, 6)
})

test('FR-28：QQ、Discord 收到群訊息就先排好位置，私訊各走原本的路', () => {
  const qq = fs.readFileSync(new URL('../src/qq.js',import.meta.url),'utf8')
  const dc = fs.readFileSync(new URL('../src/discord.js',import.meta.url),'utf8')
  assert.match(qq,/if \(r.kind === 'dm'\)[\s\S]*?askFish\([\s\S]*?else \{\s*deliverGroup\(r\.body\.room, async \(\) => \{\s*const body = await enrich/)
  const onMessage = dc.slice(dc.indexOf('client.on(Events.MessageCreate'), dc.indexOf('async function prepareMessage'))
  assert.match(onMessage,/if \(msg\.isDM\) return prepareMessage\(.+\)[\s\S]*deliverGroup\(msg\.channelId, \(\) => prepareMessage/)
  assert.doesNotMatch(onMessage,/\bawait\b/)
  assert.match(dc,/async function prepareMessage[\s\S]*await message\.fetchReference\([\s\S]*await getFiles\(/)
})

test('FR-28：Discord 等引用時有人編輯訊息，逾時仍送收件當下的文字、點名和漏收檔案', async () => {
  
  const src = fs.readFileSync(new URL('../src/discord.js', import.meta.url),'utf8')
  const reference = Promise.withResolvers(), sent = Promise.withResolvers()
  let receive
  vm.runInNewContext(src.slice(src.indexOf('const deliverGroup ='),src.indexOf('// 記憶庫重開')), {
    ...bridge, ...media, ownerId:'22', Events:{}, ChannelType:{DM:1}, chans:()=>['11'], log:()=>{},
    client:{ user:{ id:'99', username:'晚晚' }, on:(_,handler)=>{ receive=handler } },
    createGroupDelivery:opts=>createGroupDelivery({ ...opts, prepareMs:20 }),
    tellGroup:async body=>{ sent.resolve(body); return {ok:true} },
  })
  const message = { id:'7', channelId:'11', channel:{ type:2 }, author:{id:'22'}, mentions:{has:()=>false},
    content:'原來的話', attachments:new Map([['1',{ name:'原圖.jpg',size:123,contentType:'image/jpeg' }]]),
    stickers:new Map([['2',{ name:'原貼圖', format:1 }]]),
    reference:{ messageId:'6' }, fetchReference:()=>reference.promise }
  receive(message)
  await new Promise(resolve=>setImmediate(resolve))
  message.content='晚晚看這個'
  message.attachments.clear()
  message.stickers.clear()
  const body = await sent.promise
  assert.equal(body.sourceText, '原來的話')
  assert.match(body.text, /^原來的話/)
  assert.equal(body.called,false)
  assert.equal(body.missed[0].label,'原圖.jpg')
  assert.equal(body.missed[1].label,'貼圖 原貼圖')
  assert.equal(body.owner,true)
  assert.equal(body.messageId,'7')
})

test('FR-28：Discord 準備途中只讀收件時的轉發和附圖，回退不帶入其他訊息的漏收附件', async () => {
  const src = fs.readFileSync(new URL('../src/discord.js', import.meta.url),'utf8')
  const capture = src.slice(src.indexOf('const deliverGroup ='),src.indexOf('// 記憶庫重開'))
  const { messageParts, prepareMessage, originalGroup } = vm.runInNewContext(capture+'\n;({messageParts,prepareMessage,originalGroup})', {
    ...bridge,...media, ownerId:'22', Events:{}, client:{user:{id:'99',username:'晚晚'},on(){}}, log(){},fetch(){},
    fetchMedia:async files=>files.map(f=>({label:f.label})),
  })
  const fwd = { content:'舊轉發', attachments:new Map([['1',{name:'略過.exe',contentType:'application/other',size:20}]]) }
  const message = { content:'舊話', attachments:new Map([['1',{name:'舊圖.jpg',contentType:'image/jpeg',size:20}]]),
    messageSnapshots:{size:1,first:()=>fwd},fetchReference:async()=>null }
  const original = messageParts(message)
  message.content='新話'
  message.attachments.clear()
  fwd.content='新轉發'
  const prepared = await prepareMessage(message, {}, original)
  assert.match(prepared.text,/舊轉發[\s\S]*舊話/)
  assert.equal(prepared.images[0].label,'舊圖.jpg')
  assert.equal(prepared.missed[0].label,'略過.exe')
  const fallback = originalGroup(original,{},'逾時')
  assert.equal(fallback.missed.length,1)
  assert.equal(fallback.missed[0].label,'舊圖.jpg')
})
