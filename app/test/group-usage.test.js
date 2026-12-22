import test from 'node:test'
import assert from 'node:assert/strict'
import { measure } from '../reports/v2.806-QQ群聊與RSI/measure.mjs'

test('FR-28、FR-38：語氣統計分開首稿和交付稿，忽略私訊、別群與區間外，不輸出內容', async () => {
  const filter = { place:'QQ・測試群', from:10, to:20, model:'a' }
  const mix = {room:2,corpus:0,sampleBot:0,bold:0,habits:0}
  const r = {where:'group',place:filter.place,at:10,model:'a',said:'哪有 代號甲吧🤣（？',
    writes:[{mix:{...mix,corpus:3}},{delivered:true,mix}]}
  const lines = [r,{...r,at:20},{...r,where:'dm'},{...r,place:'QQ・別群'},{...r,model:'b'},
    {...r,said:'',writes:[]},{...r,said:'收到',writes:[{delivered:true}]},
    {...r,said:'嗯',writes:[{delivered:true,mix:{...mix,room:0}}]}].map(x=>JSON.stringify(x))
  const result = await measure([...lines,'{'],filter)
  assert.deepEqual(result,{輪數:4,開口:3,文字表情:1,括號收尾:1,含吧:1,含哪有:1,未確認交付稿:0,
    有統計的交付稿:2,無示範:1,本群:2,小雨:0,外部:0,互嗆:0,習慣:0,所有稿中混入其他來源:1,所有稿中缺來源統計:1,無法解析行:1})
  await assert.rejects(measure(lines,{...filter,from:20}),/起訖時間/)
  await assert.rejects(measure(lines,{...filter,place:''}),/完整 QQ 群名/)
})
