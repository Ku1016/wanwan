
import fs from 'node:fs'
import path from 'node:path'
import { randomInt } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { replyArgs, GROUP_ASK } from '../dsh-bridge/lib/mai.js'
import { replyMessages, GEMINI, askModel } from '../dsh-bridge/lib/mind.js'

const scenes = [
  ['閒聊','天氣預報說今天放晴','我的傘才打開，雨就停了'],
  ['被誇','小禾畫了張散步路線','你連有樹蔭的那邊都標了，好細心'],
  ['玩笑','今天電梯每層都停','你是不是偷偷把它改成觀光列車了'],
  ['認真','集合改到週日，地點還是北門','等一下，改的是時間還是地點？'],
  ['看圖','圖中綠盆栽旁只有一把黃色小鏟子','花盆旁邊那把是什麼顏色的？'],
  ['閒聊','剛剛練了一個鐘頭的琴','結果最熟的還是翻譜那一段'],
  ['被誇','小禾幫忙把很長的筆記分了段','你加的小標題救了我，好好找'],
  ['玩笑','窗台的麻雀排成一排','小禾，評審都到了，你的演出呢'],
  ['認真','白色盒子是借來的，藍色才可以拆','我現在手上是白的，可以拆嗎'],
  ['看圖','圖上兩顆紅蘋果中間夾一個梨','中間那個跟旁邊是同一種嗎'],
  ['閒聊','早餐店換了個新招牌','繞了半條街才發現我一直站在門口'],
  ['被誇','小禾剛把兩段錄音接起來','聽不出來哪裡切的欸，你手好穩'],
  ['玩笑','我家的掃地機一直在門檻前轉圈','小禾你去跟它談談，是不是想辭職'],
  ['認真','報名到禮拜四中午，繳費到禮拜五晚上','我週四下午才報名還來得及嗎'],
  ['看圖','照片裡只有一隻貓，鏡中有牠的倒影','所以我家現在養了兩隻？'],
  ['閒聊','今天下班路過市場','只想買一根蔥，回來兩手都滿的'],
  ['被誇','小禾把劇透的那段折起來了','還好你有藏結局，太懂我了'],
  ['玩笑','鬧鐘剛響我就跟它請假了','你猜它批不批'],
  ['認真','群友甲負責借投影機，群友乙只帶延長線','我帶線就行了對嗎'],
  ['看圖','第一張是圓桌，第二張是方桌上擺著茶壺','後一張桌面是圓的嗎'],
  ['閒聊','我想換個簡單的桌布','挑了一個晚上還是原本那張順眼'],
  ['被誇','小禾教大家用紙杯育苗','照你教的留孔，終於發芽了，你真行'],
  ['玩笑','我把晚餐寫進待辦清單','小禾，光吃完這一條算不算很有執行力'],
  ['認真','週二的講座取消，週三的讀書會照常','我只參加讀書會，還要去嗎'],
  ['看圖','畫面左邊掛著藍圍巾，右邊是條紋帽','左邊那個有條紋嗎'],
  ['閒聊','剛把一大袋舊衣服分類好','口袋裡翻出一張沒用過的電影票'],
  ['被誇','小禾在字幕上標了說話人','剛才三個人搶話我都看懂了，這招好棒'],
  ['玩笑','我家的烏龜正在追自己的影子','小禾你當解說員，現在誰領先啊'],
  ['認真','取件要帶取件碼，寄件只要填單','我要去拿包裹，要準備什麼'],
  ['看圖','圖中雨鞋的鞋底沾著泥，旁邊的拖鞋很乾淨','剛走完泥地的比較像哪一雙']
]
const examples = [
  '「燈還亮著嗎」→「我剛關掉了」','「還差一頁」→「先喝口水吧」',
  '「明信片寄了嗎」→「郵筒就在樓下」','「月底有空嗎」→「讓我瞧一眼」',
  '「雪糕還有嗎」→「冰櫃最下面」','「你又換位置了」→「靠窗比較舒服」',
  '「這碗有點辣」→「再分我半碗」','「打到哪關了」→「還在新手村」',
  '「積木拼完了」→「屋頂留給我」','「你有零錢嗎」→「剛好剩兩枚」',
  '「我搭上車了」→「到站喊一聲」','「飄到岸邊了」→「快拿網子來」'
]


export function trials() {
  return scenes.map(([kind,history,target],i)=>{
    const who='群友甲', chat='群友乙：'+history+'\n'+who+'：'+target
    const samples=examples.slice(i%6*2,i%6*2+2)
    const drafts=[[],samples].map(list=>{
      const args=replyArgs({chat,samples:list,target,who},{group:true,analysis:history,ask:GROUP_ASK})
      const ms=replyMessages(null,{...args,gist:true,dailyChat:true,sampleSource:()=>'room'})
        .map(m=>({role:m.role,content:m.content.replaceAll('汀晚','小禾').replaceAll('晚晚','禾禾').replace(/星夢|小雨/g,'小乙')}))
      if(ms.length!==2||ms.some(m=>typeof m.content!=='string'||/汀晚|晚晚|星夢|小雨|https?:|[a-z]:[\\/]|@(?!等 )\S|\d{5}/iu.test(m.content)))throw Error('匿名檢查未通過')
      return ms
    })
    const [empty,withTwo]=drafts
    if(withTwo[0].content!==empty[0].content||!withTwo[1].content.endsWith(empty[1].content)||
      !samples.every(s=>withTwo[1].content.includes('本群真人 '+s)))throw Error('對照輸入不一致')
    return {id:i+1,kind,history,target,drafts}
  })
}


export async function compare(ask, save=()=>{}, before=()=>{}) {
  const blind=[],key=[]
  let n=0,failed=0
  for (const {id,kind,history,target,drafts} of trials()) {
    const left=randomInt(2)
    const row={id,kind,history,target,甲:'',乙:''}
    blind.push(row)
    key.push({id,兩組:left?'甲':'乙'})
    for(const mode of [id%2,1-id%2]){
      if(++n>60) throw Error('超出額度')
      before(n)
      let answer=''
      try {answer=String((await ask({messages:drafts[mode]})).message.content??'').trim()} catch {}
      row[mode===left?'甲':'乙']=answer
      save(blind,key)
      failed=answer?0:failed+1
      if(failed===2)return {blind,key,n}
    }
  }
  return {blind,key,n}
}


async function main() {
  const cases=trials()
  if(!process.argv.includes('--live'))return console.log('匿名合成情境',cases.length)
  if(!process.env.GEMINI_API_KEY)throw Error('未提供 Gemini 憑證')
  const dir=fileURLToPath(new URL('../reports/v2.807-QQ群聊RSI/',import.meta.url))
  fs.mkdirSync(dir,{recursive:true})
  const log=path.join(dir,'請求次數.txt')
  fs.writeFileSync(log,'',{flag:'wx'})
  const use={name:'Gemini',model:GEMINI.model,cfg:{key:process.env.GEMINI_API_KEY,url:GEMINI.url}}
  const save=(rows,key)=>{
    fs.writeFileSync(path.join(dir,'盲評.json'),JSON.stringify(rows,null,2)+'\n')
    fs.writeFileSync(path.join(dir,'對照.json'),JSON.stringify(key,null,2)+'\n')
  }
  const {blind,n}=await compare(body=>askModel(body,{use,deepseek:()=>null,timeoutMs:30000,ledger:path.join(dir,'用量.jsonl'),
    fetchFn:(url,init)=>fetch(url,{...init,redirect:'error'}),log:()=>{}}),save,n=>fs.appendFileSync(log,n+'\n'))
  console.log({n,complete:blind.filter(r=>r.甲&&r.乙).length})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main()
