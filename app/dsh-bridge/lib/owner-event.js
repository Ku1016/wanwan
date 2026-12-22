
import { toTw } from './tw.js'
import { newWords } from './group-focus.js'
import { QUOTE_HEAD } from './fix-focus.js'

const topics = [
  /考試|補考|重考|期[中末]考|考[完場卷砸差壞過掛爛得]|交卷|應考|去考(?:了|個|$)|備考|模擬考/u,
  /[上下加值輪]班|請假|面試|打卡|開會|工作[完中]|出差/u,
  /[上下]課|作業|交報告|趕報告|答辯/u,
  /看醫[生師]|去醫院|掛號|看診|回診|就醫|出院|住院|開刀|動手術/u,
  /出門|出發|趕車|搭車|上車|下車|登機|到站|到家|趕(?:火車|飛機|高鐵)/u,
]


export const stripEventNotes = text => String(text ?? '')
  .replace(/（他?傳的檔有 \d+ 個沒交到你手上.*/su, '')
  .replace(/\[(?:貼圖|表情|圖片|图片|動畫表情|动画表情|語音|语音|影片|视频|檔案|文件|附件|聊天記錄)[^\]\r\n]*\]?/gu, ' ')


export function eventTopics(text) {
  const s = toTw(String(text ?? '')).replace(/考慮|參考|思考|考古|考察|考驗|考量|考核|考究|考勤/gu, '')
  return topics.flatMap((re,i) => re.test(s) ? [i+1] : [])
}


export const EVENT_GAP = { absent:1, ambiguous:2, withdrawn:3, conflict:4, unsure:5 }


function bodyOf(text) {
  return toTw(text).trim().replace(/^(?:晚晚|汀晚)[，,：:\s]*/u,'').replace(/[\s。！!（(…)）~～]+$/u,'')
}
const result = /^(?:我)?(?:真的|這次|這下|終於|好像)?(?:完蛋|搞砸|完了(?:[，,]?完了)?|糟了|慘了|涼了|沒過|過了|失敗|成功|搞定|結束|做完|弄完|忙完|回來了|來不及)(?:了)?[呀啊啦喵哦唉欸耶嗚哈]*$/u

const withdrawn = s => /取消|改期|延期|推遲|順延|延後|延到|改到|改成|不考(?:試|了)|(?:沒(?:有)?|不(?:用|再)?)(?:補|重)考|(?<!考完)沒(?:有)?(?:去|參加|要去|上班|上課|出門|考試|考(?:成|了|$))|不(?:去|再去|參加|出門|上班|上課)|無需|不用(?:去|考)/u.test(s)

const number = '(?:\\d{1,4}|[一二三四五六七八九十兩]{1,4})'
const date = '(?:大?後天|[今明隔]天|改天|下次|[下這]?個?(?:週|周|禮拜|星期)[一二三四五六日天末]?|下個?月|(?:'+number+'月)?'+number+'[號日]|'+number+'月)'
const period = '(?:[早晚]上|[上中下]午|凌晨|傍晚)'
const clock = '(?:'+number+'點(?:半|'+number+'分?)?|\\d{1,2}[:：]\\d{2})'
const when = '(?:'+date+period+'?'+clock+'?|'+period+clock+'?|'+clock+')'
const move = '(?:改|換|挪|調|移|延)(?:到|成|至)?'
const tail = '了?[呀啊啦喵哦唉欸耶嗚哈]*$'
const movedAlone = new RegExp('^(?:我)?(?:(?:時間|日期)?'+move+'(?:'+when+'|時間|日期)|(?:時間|日期)(?:改|換|變)|(?:往後)?(?:順延|延後?|推遲)'+number+'(?:天|週|周|個?(?:小時|月|禮拜|星期)))'+tail,'u')

const cancelledAlone = s => movedAlone.test(s) || /^(?:我)?(?:今天|臨時|又|已經|突然)?(?:取消|改期|延期|延後|推遲|順延|(?:改成|(?:改期?|延[期後]?|推遲|順延)到).{1,8}|沒(?:有)?(?:去成?|參加|考成?)|不參加|不去|不用(?:去|考)|不考)了?[呀啊啦喵哦唉欸耶嗚哈]*$/u.test(s)

const exam = '(?:考試|[補重]考|期[中末]考|模擬考)'
const movedExam = new RegExp('^(?:我)?(?:'+exam+'(?:時間|日期)?'+move+when+'|改考'+when+'|(?:'+exam+')?(?:'+move+when+'[再才]?|'+when+'[再才]要?)(?:'+exam+'|考))'+tail,'u')
const examMoved = s => movedExam.test(s)
const doubtful = /(?:他|她|別人|別家|同學|同事|朋友|室友|老闆|老師|爸|媽|哥|姐|弟|妹|如果|要是|假[使如設]|聽說|據說|轉發|[「」『』“”"@＠])/u


export function eventCue(text) {
  const quote = QUOTE_HEAD.exec(text)
  if (text.startsWith('（回覆') && quote?.[1] !== '你') return
  const words = bodyOf(newWords(stripEventNotes(text)))
  if (!words || doubtful.test(words) || /[?？]|(?:嗎|呢|吧)$/u.test(words) || /你|妳/.test(words)) return
  const ids = eventTopics(words)
  const topic = ids.length === 1 ? ids[0] : words.length <= 8 && result.test(words) ? 0 : undefined
  if (topic === undefined || (topic && !personal(words))) return
  return {topic, quote:eventTopics(quote?.[2])}
}


function personal(s, quote) {
  if (doubtful.test(s) || withdrawn(s) || examMoved(s)) return false
  if (quote?.[1] === '你' && eventTopics(quote[2]).includes(1) &&
      /^你覺得(?:我)?(?:這|那|才|就|短短).{0,12}(?:可能|能|就|可以).{0,4}考完(?:嗎|了嗎)?[？?]*$/u.test(s)) return true
  if (/[你妳？?]|(?:嗎|呢)$|不是我|我沒(?:有)?要|我不(?:是|用|想|打算)|取消|不用去|作業系統|打卡點|登機證/u.test(s)) return false
  
  const topic = topics.find(re=>re.test(s))
  if (!topic) return false
  const prefix = s.slice(0,s.search(topic)).replace(/[，,\s]/gu,'')
  if (prefix.length>24) return false
  return !prefix.replace(/現在|今天|明天|昨天|等下|等等|待會|晚點|明早|早上|中午|下午|晚上|已經|終於|正在|馬上|準備|這次|還沒|剛剛|我|快|又|要|還|在|去|得|正|剛|才|先|的|沒/gu,'')
}


export function eventBlock(text, cue) {
  const s = bodyOf(newWords(stripEventNotes(text)))
  if (examMoved(s)) return !cue.topic || cue.topic===1 ? EVENT_GAP.withdrawn : 0
  if (cancelledAlone(s)) return EVENT_GAP.withdrawn
  if (!eventTopics(s).some(id=>!cue.topic || id===cue.topic)) return 0
  return withdrawn(s) && !doubtful.test(s) ? EVENT_GAP.withdrawn : EVENT_GAP.conflict
}


export function chooseEvent(history, cue) {
  if (!cue) return
  const latest = new Map()
  let stopped = -Infinity
  for (const row of history) {
    const s = bodyOf(row.words), ids = eventTopics(s)
    if (examMoved(s)) {
      if (!cue.topic || cue.topic===1) {
        latest.delete(1)
        stopped = row.at
      }
      continue
    }
    if (!ids.length && cancelledAlone(s)) {
      latest.clear()
      stopped = row.at
      continue
    }
    for (const id of ids) {
      if (cue.topic && id !== cue.topic) continue
      if (ids.length===1 && !row.blocked && !doubtful.test(s) && withdrawn(s)) {
        latest.delete(id)
        stopped = row.at
        continue
      }
      latest.set(id, ids.length === 1 && personal(s, row.quote) && row.direct && !row.blocked ? row : null)
    }
  }
  
  if (!latest.size) return {topic:0,gap:Number.isFinite(stopped) ? EVENT_GAP.withdrawn : EVENT_GAP.absent}
  if (latest.size!==1) return {topic:0,gap:EVENT_GAP.ambiguous}
  const [[topic,row]] = latest
  if (row && row.at<=stopped) return {topic:0,gap:EVENT_GAP.withdrawn}
  if (!row) return {topic:0,gap:EVENT_GAP.unsure}
  if (cue.quote.some(id=>id!==topic) || eventTopics(row.quote?.[2]).some(id=>id!==topic))
    return {topic:0,gap:EVENT_GAP.conflict}
  return {topic,row}
}


const ownerPrefix = /^(?:\[[^\]]+\]\s*)?星夢(?:（也叫過 [^）]*）)?(?:（叫你）)?[：:]\s*/u
const normalize = s => String(s).replace(/\s+/gu,'')

function shownWords(row) {
  const head = ownerPrefix.exec(row)
  if (!head) return ''
  const body = row.slice(head[0].length).replace(/^（回覆\s*你(?:「.*」)?）/u,'')
  
  const text = body.replace(/（(?:他回覆的那則的圖|你們這一串在講的圖)(?:：[^）]*)?）/gu,'')
  return normalize(newWords(stripEventNotes(text)))
}

export function showsEvent(text, words) {
  if (!text || !words) return false
  const key = normalize(words)
  return text.split('\n').some(row=>{
    const body = shownWords(row).replace(/（同一句說過\d+次，最早\d+:\d+）(?=）?$)/u,'')
    return body===key || body===key+'）'
  })
}


export function eventConflict(chat, cue, source, target) {
  if (!chat || !source || !cue) return 0
  const rows = chat.split('\n').map(shownWords)
  
  const focus = target ? rows.lastIndexOf(normalize(newWords(stripEventNotes(target)))) : -1
  const original = normalize(source)
  for (let i=rows.length-1; i>=0; i--) {
    const body = rows[i]
    if (i===focus || !body) continue
    if (body===original) break
    const block = eventBlock(body, cue)
    if (block) return block
  }
  return 0
}


export function conflictsWithEvent(chat, cue, source, target) {
  return Boolean(eventConflict(chat, cue, source, target))
}


export function eventChat(chat, event, target, render) {
  if (!event?.line || !chat || !render) return
  const rows = chat.split('\n')
  if (showsEvent(chat,event.words)) return {chat, present:1}
  const needle = normalize(newWords(stripEventNotes(target)))
  const focus = rows.findIndex(l=>ownerPrefix.test(l) && shownWords(l).includes(needle))
  const limit = Math.min(rows.length,focus<0 ? rows.length : focus) - 6
  const price = render(event.line).join('\n').length + 1
  let saved = 0
  const drop = new Set()
  for (let i=0;i<limit;i++) {
    const row = rows[i]
    if (!/^[^：:\s]{1,40}[：:]\s*\S/u.test(row) || /^(?:你[：:]|（)|[「」【】\[\]@＠?？]|回覆|轉發|也叫過|晚晚|汀晚|星夢|（(?:他?傳了|他?傳的檔|你們這一串在講的圖)|see_image/u.test(row)) continue
    if (eventTopics(row).length || /^(?:你|星夢|汀晚|晚晚)/u.test(rows[i+1])) continue
    const line = render(row)[0]
    if (!line) continue
    drop.add(i)
    saved += line.length + 1
    if (saved >= price) {
      const next = [event.line, ...rows.filter((_,j)=>!drop.has(j))].join('\n')
      if (render(next).join('\n').length <= render(chat).join('\n').length) return {chat:next,present:1,added:1}
    }
  }
}
