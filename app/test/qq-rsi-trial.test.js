import test from 'node:test'
import assert from 'node:assert/strict'
import {compare,trials} from '../scripts/qq-rsi-trial.mjs'

test('FR-38：三十個合成情境各兩稿，匿名、無工具、只差示範，不重試',async()=>{
  const input=trials()
  assert.equal(input.length,30)
  assert.equal(new Set(input.flatMap(x=>x.drafts.map(m=>JSON.stringify(m)))).size,60)
  const requests=[]
  const {blind,n}=await compare(async body=>{
    assert.deepEqual(Object.keys(body),['messages'])
    requests.push(body)
    return {message:{content:'稿'}}
  })
  assert.equal(n,60)
  assert.equal(requests.length,60)
  assert.equal(requests.filter(x=>JSON.stringify(x).includes('本群真人')).length,30)
  assert.ok(blind.every(x=>x.甲&&x.乙&&!('兩組' in x)))
  assert.equal((await compare(async()=>{throw Error('離線')})).n,2)
})

import {score} from '../reports/v2.807-QQ群聊RSI/score.mjs'

test('FR-38：左右交換不影響結果，盲評遇到缺稿或風險不推薦，不能算兩票',async()=>{
  const {blind,key}=await compare(async()=>({message:{content:'合成答覆'}}))
  const votes=key.map(({id,兩組})=>({id,選:兩組==='甲'?'乙':'甲'}))
  const result=score(blind,key,votes)
  assert.deepEqual(result.總計,{兩組:0,平:0,留空:30,缺:0})
  assert.equal(result.判定,'待獨立複驗和核定')
  assert.throws(()=>score(blind,key,[...votes,votes[0]]),/重複/)
  blind[0].乙=''
  assert.equal(score(blind,key,votes).判定,'保留現況')
  votes[1].風險='回錯人'
  assert.equal(score(blind,key,votes).判定,'先核對風險')
})
