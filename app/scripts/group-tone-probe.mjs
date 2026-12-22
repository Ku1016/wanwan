
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { replyArgs, GROUP_ASK } from '../dsh-bridge/lib/mai.js'
import { replyMessages, GEMINI, askModel } from '../dsh-bridge/lib/mind.js'

const scenes = [
  ['稱讚','你畫的小鳥好可愛','群友甲：這是小雞嗎\n你：你才小雞 我畫的是麻雀啦','群友甲之前把麻雀看成小雞，現在誇我的畫可愛。'],
  ['玩笑','你今天是不是偷偷練過了','群友甲：你又贏了喔\n你：不服氣就再比一次啊','我剛才連贏了幾局，群友甲又拿這件事逗我。'],
  ['拒絕','那我能再拿一塊嗎','群友甲：還有餅乾嗎\n你：你都吃三塊了 剩下是我的啦','最後一塊餅乾我留著自己吃，群友甲又來討。'],
  ['被說兇','剛才那句聽起來有點兇耶','群友甲：你又遲到了\n你：少來 明明是你早到','群友甲說我剛才口氣兇，前面我們為時間鬥了兩句嘴。'],
]

const fixed = ['「今天好熱」→「電扇已經開最大了」','「你也來嗎」→「等我一下」']
const examples = ['「拍得真好看」→「光線剛好啦」','「這也太快」→「我手氣好」','「想再吃一份」→「下次再買」',
  '「你在生氣嗎」→「剛剛聲音大了點」','「又是你贏」→「不然呢」','「今天有空嗎」→「等下就好」']


export function trials() {
  return scenes.flatMap(([scene,target,history,analysis], i) => [0,5,3,6,1,4,2,7].map(k => {
    const mask = k ^ (i*2)
    const chat = (mask & 1 ? history+'\n' : '') + '群友甲：'+target
    const samples = mask & 4 ? [...fixed,...examples] : fixed
    const args = replyArgs({ chat, samples, target, who:'群友甲' }, {group:true,analysis:mask & 2 ? analysis : '',ask:GROUP_ASK})
    const messages = replyMessages(null, { ...args, dailyChat:true, sampleSource:s=>fixed.includes(s)?'sampleBot':'corpus' })
      .map(m=>({role:m.role,content:m.content.replaceAll('汀晚','小禾').replaceAll('晚晚','小禾').replaceAll('星夢','小乙').replaceAll('小雨','小丙')}))
    return {scene,mask,messages}
  }))
}


export async function compare(ask) {
  const results=[]
  for (const {scene,mask,messages} of trials()) {
    let answer='',tokens=0
    try {
      const result=await ask({messages})
      answer=String(result.message.content??'').trim()
      tokens=Number(result.usage?.total_tokens)||0
    } catch {}
    results.push({scene,mask,answer,tokens})
    if (!answer && results.at(-2)?.answer==='') break
  }
  return results
}


async function main() {
  if (!process.argv.includes('--live')) return console.log(JSON.stringify(trials()))
  if (!process.env.GEMINI_API_KEY) throw Error('沒有提供 Gemini 憑證')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ww-tone-'))
  const use={name:'Gemini',model:GEMINI.model,cfg:{key:process.env.GEMINI_API_KEY,url:GEMINI.url}}
  try {
    const rows=await compare(body=>askModel(body,{use,deepseek:()=>null,timeoutMs:30000,ledger:path.join(dir,'usage')}))
    console.log(JSON.stringify(rows))
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
}
if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) await main()
