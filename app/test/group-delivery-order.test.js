
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createGroup } from '../dsh-bridge/lib/group.js'

test('FR-28：QQ 還在回覆時 Discord 來話排隊，切換後明確引用仍回原群',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-order-'))
  const outboxFile=path.join(dir,'out.jsonl')
  const hooks=new Set(), turns=[Promise.withResolvers(),Promise.withResolvers()]
  let count=0
  const sc={create:async()=>({sessionId:'g'}),rename:async()=>{},
    resolveAgent:async()=>({agent:{followup:m=>turns[count++].resolve(m.content[0].text)}})}
  const g=createGroup({sessionController:sc,on:(_,fn)=>{hooks.add(fn);return ()=>hooks.delete(fn)}},
    {batch:{quietMs:0,calledMs:0,maxMs:0},rand:()=>1,interestsFile:path.join(dir,'none'),stateFile:path.join(dir,'state.json'),outboxFile,log(){}})
  const finish=()=>{for(const h of hooks)h({header:{id:'g'}},{type:'turn/end'})}
  const timer=setTimeout(()=>turns[count]?.reject(Error('未收到下一批')),5000)
  t.after(()=>{clearTimeout(timer);g.dispose();fs.rmSync(dir,{recursive:true,force:true})})
  g.hear({speaker:'小青',text:'第一批',messageId:'qq:555:8',room:'qq:555'})
  assert.match(await turns[0].promise,/第一批/)
  g.hear({speaker:'小白',text:'第二批',messageId:'d1',room:'dc:222'})
  assert.equal(count,1)
  g.send('第一輪還沒結束')
  finish()
  assert.match(await turns[1].promise,/第二批/)
  g.send('第二輪開始')
  g.send('回第一句',1)
  finish()
  const rows=fs.readFileSync(outboxFile,'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.deepEqual(rows.map(r=>r.room),['qq:555','dc:222','qq:555'])
  assert.equal(rows.at(-1).replyTo,'8')
})
