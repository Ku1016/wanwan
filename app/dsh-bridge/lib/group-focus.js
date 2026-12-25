
import { toTw } from './tw.js'
import { bracketEnds, HAND_TYPED_QQ, UNCONFIRMED_QQ } from './paths.js'


export const COMMON = new Set('的了是我你他她它們们這这那就不也都還还在有沒没要會会能說说什麼么怎樣样個个一下吧呢啊嗎吗呀哈喔哦欸誒嘛啦著着到得很太再又才把被給给讓让跟和對对好來来去看想做過过可以只而且所因為为但如果然後后時时候裡里上中下多少大小點点些啥咋真行嗯唄呗'.split(''))


export const pictureOnly = text => /^\s*\[(?:圖片|表情包(?:[：:][^\]\r\n]*)?)\]\s*$/u.test(text)


export const GROUP_TAG = /（(?:QQ|DC)・(?:[^（）\n]|（[^（）\n]*）)*）/

const QUOTE = /^（回覆\s*(.+?)那則(?:「[^\n]*?」)?(?:，[^）\n]*)?）\s*/u
const FILES = /（你們這一串在講的圖：[^）]*）|（傳了[^）]*）|\[(?:檔案|表情包|圖片|語音|影片|附件)[^\]]*\]/gu
const NAME = /[@＠][^\s，。！？、：,!?;；]+/gu


export function authoredRanges(text,ranges) {
  if (!Array.isArray(ranges) || typeof text!=='string') return []
  let last=0
  for (const pair of ranges) {
    if (!Array.isArray(pair) || pair.length!==2) return []
    const [start,end]=pair
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<last || start>=end || end>text.length ||
        !text.slice(start,end).isWellFormed()) return []
    last=end
  }
  return ranges
}


export function newWords(text) {
  return String(text ?? '').trim().replace(QUOTE, '').replace(FILES, ' ').replace(NAME, ' ').trim()
}



const directToHer = (quote, body) => quote?.[1] === HAND_TYPED_QQ
  ? /晚晚|汀晚|小晚子|阿晚/u.test(body.replace(NAME, ''))
  : quote?.[1] === '你' || quote?.[1] === UNCONFIRMED_QQ || /[@＠]你(?=$|[\s，。！？、：,!?;；])/u.test(body)


export function checkedTargets(to, { room, quotedRoom, quotedSelf, typed }) {
  if (!/^qq:\d+$/.test(room) || to === undefined) return
  const at = Array.isArray(to?.at) ? [...new Set(to.at.filter(x => ['self','owner','other','all'].includes(x)))] : []
  let re = to?.re
  if (typed) re = 'typed'
  else if ((re === 'self' && (!quotedSelf || quotedRoom !== room)) ||
    (re !== undefined && !['self','owner','other','unconfirmed'].includes(re)) || !to || typeof to !== 'object' || Array.isArray(to)) re = 'unknown'
  return { ...(re && { re }), ...(at.length && { at }), ...(to?.manyOthers === true && at.includes('other') && { manyOthers:true }) }
}


const IN_QUOTES = /「[^」]*(?:」|$)|『[^』]*(?:』|$)|“[^”]*(?:”|$)|‘[^’]*’|"[^"]*(?:"|$)|'[^']*'|《[^》]*》|\x60[^\x60]*\x60|(?:^|\n)[ \t]*>[^\n]*/gu
const REPORTED = /([說講問寫喊叫打發傳道]|回覆|回復|回應|回答|轉述|轉發|留言|表示|貼文|原話|原文)[了過]?\s*[：:](?!\/\/|\s*(?:「」|《》))[\s\S]*$/u
const LEAD_IN = /^(?:對了?|還有|另外|話說|那個?|等等|等一下|好[了啦]?|[欸誒喂嘿嗨嗯哦喔]+|早安?|不然|所以|順便|拜託|快)$/u
const OUTCOME = /^[，,\r\n]\s*(?:結果|(?:全群|大家|[你他她我]們?)都(?:知道|說|[^，,。！？]*了)|(?:然後|後來|就|才|把|害|嚇|吵|逗|搞|弄|[他她]就)[^，,。！？]*了|[^，。！？]{1,6}得(?:很|真|不|好))/u
const START_NAME = /(^|[，,。！!？?；;、：:\s])(?:[欸誒喂嘿嗨][，,\s]*)?(晚晚|汀晚|小晚子|阿晚|夜晚)/gu
const END_NAME = /([，,。！!？?；;、：:\s]+)(?:晚晚|汀晚|小晚子|阿晚)(?:謝謝[你妳]?|拜託|感謝)?[！!？?。~～\s]*$/u
const REPORT_LEAD = /[說講問叫喊讓請找跟和給對像是當]$|(?:[說講問喊寫打][過了]|剛打|打字|寫道?|傳來|回覆|回復|回應|回答|轉述|轉發|留言|表示|看見|比如|例如|如果|要是|假如|因為|每次|覺得|認為|知道|以為|希望|看到|聽到|昨天|今天|剛才|剛剛|上次|之前|原來|難怪|好像|多虧|還好|果然)$/u

const NAME_OBJECT = /(?:[投選找問叫給跟約邀等陪罵催救喊讓幫]|轉告|告訴|提醒|聯絡|通知|吵醒|叫醒|打擾|提到|回覆|回答|翻譯|解釋|認識|喜歡)(?:一?下|一聲|一票|的|了)?$/u
const QUESTION = /誰|什麼|哪|怎|幾[點個天]|多少|是不是|有沒有|可不可以|能不能|能否|可否|要不要|是否|嗎|了沒|[?？]/u
const FOLLOW_ON = /(?:然後|(?<![點分秒日月年天\d])(?:之後|以後)|後來|就(?:回[家去]|走|下線|睡|出門|離開)|的時候|(?<![當小即暫臨準隨定及平])時(?![間區差候刻數速段程事價裝尚薪效])|結果(?=就|卻|才|又|還是)|(?:就|才|便(?!宜)).{0,12}了)/u
const PLEASE_END = /(?:好嗎|好不好|可以嗎|可不可以|行嗎|行不行|吧|啦|唄|嘛|喔|哦|呀|啊|謝謝|拜託|感謝)+$/u
const SHORT_ACTION = /^(?:看盤|盯盤|下單|開單|平倉|止盈|止損|停損|停利|唱歌|翻譯|說話|講話|回答|回覆|解釋|總結|整理|報時|查天氣|(?:過|出|進|回)來(?:說話|講話)?|繼續|接著[說講]|閉嘴|安靜|停下?|住手)$/u
const TO_PERSON = /^(?:跟|和|向|對)(?:[他她]們?|大家|群友|群裡)?(?:說|講|解釋|道歉|打)(?:一下|下|一?聲|清楚|個招呼)/u
const REPLY_ACTION = /^(?:告訴|回覆?|提醒|問|叫|教|罵|打|誇|理|抱|親|救|陪|安慰|哄|催|懟)(?:[他她]們?|大家|群友|群裡)(?:一下|一聲|一句)?$/u
const BRIEF_ACTION = /^(?:[^我你妳他她它是有的一]{1,3}(?:一下(?![午子])|一聲(?!不))|([看查聽試想找算聊評問說講醒笑罵抱哄陪])\1|把(?=這|那|他|它|上面|剛才)|用.{1,6}(?=[說講唱寫回念翻]))/u
const ACTION_OBJECT = /^(?:翻譯|整理|總結|解釋|評價|分析|推薦|介紹|[看查找搜翻唱念唸讀說講寫畫算評發傳貼放播來選挑猜聽試記回教報列問開換])(?:[一兩三幾]?(?:首|句|個(?!人)|張|段|篇|份|遍|次|聲|點|則|題|條|種|部)|下(?![次週周午班來去雨個])|這|那|上面|下面|剛才|剛剛|《)(.*)$/u


function describesAction(s) {
  
  if (/^(?:[清翻]?唱|哼|翻譯|[講說讀寫畫拍])(?:[這那一]?[首段句張篇](?:歌|話|圖|文章|照片|影片)?|《》)的/u.test(s)) return true
  if (FOLLOW_ON.test(s) || /^.{0,2}[查找看聽問買]到/u.test(s)) return true
  return !QUESTION.test(s) && /了(?!解|嗎|沒|吧)|過(?!的|來|去|濾|程|期|年|敏)|[做查看寫弄]完|著|得(?![知獎分主票])|的$/u.test(s)
}


function asksForHelp(s) {
  const action = /^幫(?:[我他她]們?|大家|忙)(.+)$/u.exec(s)?.[1]
  
  if (!action || /^(?:很|最|超|太|真|的|了|過|都|也)/u.test(action)) return false
  if (/^[^的]{1,2}[過了好完到]?(?<![我你妳他她它們誰新舊快慢大小])的/u.test(action)) return false
  return !describesAction(action)
}


function shortRequest(text) {
  const s = text.replace(/^(?:快點?|趕快|趕緊|再|來(?!段|首|個|張)|直接|順便|記得|先(?=.{1,3}一下))(?=.)/u, '').replace(PLEASE_END, '')
  if (SHORT_ACTION.test(s) || REPLY_ACTION.test(s)) return true
  if (describesAction(s) || /[你妳]/u.test(s)) return false
  const action = TO_PERSON.exec(s) ?? BRIEF_ACTION.exec(s)
  if (action) return !/^(?:就|才|便(?!宜)|然後|結果|之後|以後|後來)/u.test(s.slice(action[0].length))
  const object = ACTION_OBJECT.exec(s)?.[1]
  return object !== undefined && !/[不很最都也還就才會能要是有好在了過著得]|^(?:[首句段張篇題](?:歌|話)?|歌|話)的|的$/u.test(object)
}


function asksYou(s) {
  return /^(?:(?:今[天晚]|昨[天晚]|明[天晚]|剛[才剛]|上次|[這那])(?:[這那]?[局次件場題首事把])?是?|輪到|換|該)?[你妳]/u.test(s)
}

const ASK_ME = /^(?:(?:告訴|教|陪|提醒|回)我|把.+給我)/u


const ASK_THEM = /^(?:[他她]們?(?:剛[剛才]?)?|剛[剛才][他她]們?)(?:是?在)?[說講聊]了?些?(?:什麼|啥)[啊呀呢吧嗎]?[~～]*$/u
const COMMENT = /^[，,\r\n]\s*(?:反正|其實)?(?:這|那|這件事|那件事)?(?:對?(?:[我你妳他她]們?|大家)(?:來說|而言)?)?(?:都(?:對|好(?=$|[啦啊吧呀，,。！!\s])|行|可以(?!告訴|跟我|說給|講給)|算|信|同意|支持|贊成|一樣)|(?:一點|根本|完全|真的?)?[也都]?(?:無所謂|不重要|沒差|沒關係|隨便(?![說講])|不在乎)|才不(?:管|信|在乎)|不管(?!多[長短少]))(?![^，,。！!？?]*[嗎?？])/u

const WAIT_LEAD = /^(?:我想)?(?:(?:能不能|可不可以|能否|可否|可以|能|要不要)(?:麻煩|拜託)?|麻煩|拜託|勞煩|請)[你妳]?(?=等一下)/u
const OTHER_REMINDER = /^等一?下(?:(?:[他她]們?|大家|有人)(?:也|再|會|可以|能|要|就)*|[^你妳]*會再?)提醒我/u

const WAIT = /^(?:等一?會兒?|等等|等我一下|等一?下|待會兒?|晚一?點|稍後|過?一會兒?|到時候?|明天|後天|明[早晚]|下(?:週|周|星期|禮拜)[一二三四五六日天]?)/u
const DELAY = /^(過)?[\d一二兩三四五六七八九十半幾]{1,4}個?半?(?:秒鐘?|分鐘?|小時|鐘頭|天|週|月)([之以]?後)?/u
const CLOCK = /^(?:[今每]天|今晚|早上|上午|中午|下午|傍晚|晚上|凌晨|睡前|[\d一二兩三四五六七八九十]{1,3}點(?:半|整|[\d一二三四五六七八九十]{1,3}分?)?|\d{1,2}[:：]\d{2})/u
const REQUEST_WORD = /^(?:記得|麻煩|拜託|勞煩|請|要|再|可不可以|能不能|可否|能否|可以|能)/u
const STORY = /[不沒很最都也就才能是有在了著得超真太害]|還(?!書|錢|款|車|傘)|比(?!賽|特幣)|(?<!開|開組|演唱)會(?![議員場]|(?<=[繳交付續]會)費)|(?<!經)過(?![去來])|結果|根本|多餘|好煩|^(?:上[次回]|以前|之前|幾次)|[這那](?:件事|次|天)|(?:多|好幾|幾|[\d一二兩三四五六七八九十]+)[次遍回]$|的.{1,6}好/u
const REMINDER_END = /^(?:$|[。！!？?；;\n]|[，,]\s*(?:謝|感謝|拜託|麻煩|好嗎|好不好|可以嗎|行嗎|我怕|我會忘|不然|免得|以免|別忘|順便|還有|然後(?!就)|再|幫我|[你妳]))/u


function reminderTime(prefix, marked, question) {
  let wait = false, request = false
  while (prefix) {
    
    if (wait && prefix === '幫我') return { wait, request:true }
    const delay = DELAY.exec(prefix)
    const later = WAIT.exec(prefix) ?? (delay && (delay[1] || delay[2]) ? delay : null)
    const word = REQUEST_WORD.exec(prefix)?.[0]
    const token = later?.[0] ?? word ?? CLOCK.exec(prefix)?.[0]
    if (!token || (!question && (word === '可以' || word === '能'))) return null
    if (later) wait = true
    if (word) request = true
    prefix = prefix.slice(token.length)
  }
  return { wait, request, bare:!marked && !wait && !request }
}


const NOUN_HUI = /(?<=[去到在回上進]教|協|開完?|開組|演唱|^學|[去先要想]學|(?:參加|去|到)(?:國小|國中|高中|高職|大學|小學|中學)?同學|聚|約|音樂|演奏|說明|找機|宴|[一待]|(?<![今明昨當每傍])晚)會|(?<=同學)會(?=$|[前後]|結束|開始|活動)|(?<=(?:[找問約請跟與向見叫給讓和陪等催]|聯絡|聯繫|通知|拜訪|拜託|提醒|麻煩)副?)會(?=計(?![算劃畫較時數費])|長(?![大高胖肉出成得久期回滿]))/gu

function storyWords(s) {
  return s.replace(NOUN_HUI,'囗').replaceAll('臺','台').replace(PLACE_ANY, word => '囗'.repeat(word.length))
}


const WILL = /(?<=同學)會(?=上[課班車學線台臺])|(?<=\p{Script=Han})會(?![議員場合客面談前後上時的兒]|門?票|(?<=[繳交付續]會)費|$)/u

const SUBJECT_WILL = /^(?:開完會)?(?:[他她它]們?|大家|有人|別人|對方|[小阿]\p{Script=Han})(?:[今明後]天|今晚|明早|也|都|就|還|又|一定|應該|可能|不)*會(?![議員場合客面談費]|門?票)/u


const ATTENDANCE = /^(?:副?會長|會計師?|同學|老師|同事|客戶|老闆|(?:小(?!心)|阿)\p{Script=Han})(?:還|都|又|也|已經|今天|昨天)*(?:(?:沒(?:有)?|未|不)(?:到場?|來|出席|上班|上課)|遲到|缺席|早退)了?$/u


const DAILY_WHEN = /^(?:[今明後每]天|明早|[週周]末)?(?:上線|登入|進群|回家|到家|[上下]班|[上下]課|放學|起床|睡覺?|出門|出發|飯|吃完?飯|開完會|洗完澡)[之以]?[前後]/u

const WHEN = /^(?:(?:開會|會議|上課|上班|考試|比賽|活動|聚餐|晚會)結束(?:[之以]?後|時)|(?:吃完飯|開完會|洗完澡)(?=記得|再)|.+?(?:的時候|(?<![當小即暫臨準隨定及平])時(?![間區差候刻數速段程事價裝尚薪效])|之後|以後))/u

const RECEIVED = '(?:(?:接到|收到)(?:(電話|來電)|通知|訊息|消息)|(?:收到|領到|拿到)(?:快遞|包裹|文件|合約|薪水))'
const RECEIVED_WHEN = new RegExp('^'+RECEIVED+'後','u')
const DELIVERED_WHEN = /^送到([^後]{1,20})後(?![門面方院排座台臺巷邊街棟勤])/u

const DURATION = '[0-9一二兩三四五六七八九十半]{1,3}個?半?(?:分鐘?|小時|鐘頭)'
const TIME_OFFSET = new RegExp('^'+DURATION,'u')
const RECEIPT_END = '(?:[之以]?後(?:'+DURATION+')?|的時候|時)$'
const RECEIVED_EVENT = new RegExp('^'+RECEIVED+RECEIPT_END,'u')
const DELIVERED_EVENT = new RegExp('^送到(.{1,20}?)'+RECEIPT_END,'u')


function receipt(when) {
  for (let t; (t = ACTION_TIME.exec(when) ?? CLOCK.exec(when));) when = when.slice(t[0].length)
  const received = RECEIVED_EVENT.exec(when)
  if (received) return received[1] ? 'event' : 'item'
  const place = DELIVERED_EVENT.exec(when)?.[1]
  return place && destination(place) ? 'event' : ''
}


function timeCondition(action) {
  const first = /^先(.{2})再/u.exec(action)
  if (first && routine(first[1])) return first[0]
  const delivered = DELIVERED_WHEN.exec(action)
  const when = DAILY_WHEN.exec(action)?.[0] ?? RECEIVED_WHEN.exec(action)?.[0] ??
    (delivered && destination(delivered[1]) ? delivered[0] : WHEN.exec(action)?.[0] ?? '')
  if (!/[前後]$/u.test(when)) return when
  return when + (TIME_OFFSET.exec(action.slice(when.length))?.[0] ?? '')
}


const BA_REQUEST = /^把.+(?:[關開收拿交寄付鎖買餵洗繳還寫擦換帶簽填存]|(?<!偷|把[他她它你妳我]們?)[吃喝]|(?<![弄搞遺撞摔推砍吹踢碰絆跌壓颳刮震打踩扳撂擊顛嚇])[丟倒])了$/u


const COUNTED_DOWNLOAD = /^(?:再|重新)?下載(?:[一兩二三四五六七八九十]+|[1-9]\d*)[次遍回]$/u


function reminderAction(s, gap, question, end = '', nameNext = false) {
  if (!gap || !s.includes('提醒我')) return null
  const i = s.indexOf('提醒我')
  
  const prefix = s.slice(0,i).replace(/^等一下(?:可以|能)$/u,'等一下')
  const time = reminderTime(prefix, /[\S\n]/u.test(gap), question || /嗎$/u.test(s))
  if (time === null || (time.bare && !prefix)) return null
  const { wait, request } = time
  const raw = s.slice(i+3).replace(/^(?:一下|一聲)/u,'').replace(/[^\p{L}\p{N}]/gu,'')
  let action = raw.replace(PLEASE_END,'')
  
  if (action.endsWith('酒') && raw[action.length] === '吧') action += '吧'
  
  if (/^[爸媽哥姐姊弟妹們]|的(?:(?:同學|同事|朋友)(?:叫|姓|是)|[這那][位天次回晚時]|[這那]個(?:人|是|叫|姓|$)|人|(?:竟然|居然|原來|其實|才|就)?是)|[這那]件事$/u.test(action)) return ''
  
  let condition = '', got = ''
  while (action) {
    const when = timeCondition(action)
    if (!when) break
    condition += when
    if (got !== 'item') got = receipt(when) || got
    action = action.slice(when.length).replace(/^(?:再|記得|先(?!.{2}再)|要)+/u,'')
    
    const at = (wait || got) && /^在(.+?)(..)(一下|一聲|好)?$/u.exec(action)
    if (at && (got || !at[3]) && destination(at[1]) && (ERRAND.test(at[2]) || routine(at[2],got))) action = at[2] + (at[3] ?? '')
    
    const task = /^在(.{1,20}?)((?:[接送帶載找等寫]|打給|聯絡|聯繫|還[書錢款車傘]給|把.+?[接送帶載]).+|[跟與和].{1,20}(?:開會|見面))$/u.exec(action)
    if (task && destination(task[1])) action = task[2]
    if (/^(?:[我你妳他她它很超太真好就才都也在沒是]|還(?![書錢款車傘](?:給.+)?$)|大家|全群|群[裡友]|語氣|口氣|聲音|態度|突然|剛)/u.test(action)) return ''
  }
  if (time.bare && !condition) return null
  
  if ((wait || request || (prefix && condition)) && BA_REQUEST.test(action)) action = action.slice(0,-1)
  if (ATTENDANCE.test(action) || (wait && (SUBJECT_WILL.test(action) || WILL.test(storyWords(action))))) return ''
  
  const counted = (request || (prefix && condition)) && COUNTED_DOWNLOAD.test(action)
  if (!wait && (STORY.test(storyWords(counted ? condition : condition + action)) || /幹[嘛麼]/u.test(raw) || (!REMINDER_END.test(end) && !shortRequest(end.replace(/^[，,]\s*/u,''))))) return ''
  if (!/\p{L}/u.test(action) || /^(?:[嗎呢嘛呀啊喔哦啦吧唄欸唷噢嗯]+|是誰|什麼|啥|可以|好)$/u.test(action)) return ''
  
  action = action.replace(/^過(?=[去來](?!的|[這那](?![邊裡兒家])|[幾兩三四五六七八九十\d]|一(?!趟|下)))/u,'')
  if (time.bare && !wholeAction(action,raw,got)) return ''
  if (!asksForHelp('幫我' + action)) return ''
  return !nameNext || wholeAction(action,s,got) ? action : false
}


function requestKind(clause, question, gap = '', end = '') {
  const spaced = !!gap
  const s = clause.replace(/\s+/gu, '')
  
  if (/^[你妳]們?(?:認識|聽過|見過|知道)(?:嗎|沒|不|嘛|呀|啊)?$/u.test(s)) return ''
  const wait = s.replace(WAIT_LEAD,'')
  if (OTHER_REMINDER.test(wait) && !/^[，,\n]\s*[你妳]/u.test(end)) return ''
  if (/^(?:[你妳]|請問|在嗎)/u.test(s)) return 'direct'
  if ((spaced && ASK_THEM.test(s)) || /^[他她][說講]什麼[啊呀呢吧嗎]?$/u.test(s)) return COMMENT.test(end) ? '' : 'direct'
  if (asksYou(s) && (question || QUESTION.test(s) || /呢$/u.test(s) || /^(?:輪到|換|該)[你妳]/u.test(s))) return 'direct'
  if (/^還記得/u.test(s)) return question || QUESTION.test(s) ? 'direct' : ''
  if (/^先?(?:別(?!人|的|墅)|不要(?=[再理鬧吵學亂說講看回]|生氣|[這那][麼樣]))/u.test(s)) return 'direct'
  const action = reminderAction(wait, gap, question, end)
  if (action === '' && wait.startsWith('等一下')) return ''
  const polite = /^(?:我想)?(?:麻煩|拜託|勞煩|請)[你妳]?(.+)$/u.exec(s)?.[1]
  if (polite) {
    if (/^請[你妳](?:們|[吃喝]|唱歌|[看聽].*(?:電影|演唱會|表演|展|劇|戲)[嗎呀啊吧呢]?$)/u.test(s)) return ''
    if (!spaced && /^請[你妳]幫[她忙]/u.test(s)) return ''
    if (spaced && /^(?:我想)?(?:麻煩|拜託|勞煩|請)[你妳]/u.test(s)) return 'direct'
    if (ASK_ME.test(polite) && !describesAction(polite)) return 'direct'
    if (asksForHelp(polite) || shortRequest(polite)) return 'direct'
    return action ? 'short' : ''
  }
  const possible = /^(?:現在|待會)?(?:能不能|可不可以|可否|能否|要不要|可以|能)(?:麻煩|拜託)?[你妳]?(.+)$/u.exec(s)?.[1]
  if (possible) {
    if (!question && !spaced && !QUESTION.test(s)) return ''
    if (spaced && ASK_ME.test(possible) && !describesAction(possible)) return 'direct'
    if (possible === '幫我' || asksForHelp(possible) || shortRequest(possible.replace(/嗎$/u, ''))) return 'direct'
    return action ? 'short' : ''
  }
  if (action !== null) return action ? 'short' : ''
  if (asksForHelp(s.replace(/^(?:快點?|趕快|趕緊|先|再|來|去|現在|等等|等一下|待會|順便|直接|記得)+/u, ''))) return 'direct'
  return !question && shortRequest(s) ? 'short' : ''
}


const REMINDER_OBJECT = /(?:拜訪|探望|關心|恭喜|道歉|重開|重啟|重裝|更新|升級|測試|檢查|設定|備份|關掉|打開|刪掉|稱讚|模仿|照顧|支持|關注|追蹤|訂閱|推薦|介紹|信任|祝賀|私訊|訓練|調教|調整|([看查聽試想找聊評問說講笑罵抱哄陪等催救幫教親摸誇叫])\1)(?:一?下|一聲|好)?$/u


const WORDS = new Intl.Segmenter('zh-Hant', { granularity:'word' })
const ROUTINE = new Set((
  '起床 早起 睡覺 早睡 熬夜 醒來 午睡 午休 休息 伸展 出門 出發 回家 回來 回去 搬家 退房 上班 下班 加班 上課 下課 上學 放學 登機 上線 進群 開會 ' +
  '運動 走路 晨跑 跑步 健身 游泳 散步 洗澡 理髮 打掃 加油 請假 簽到 報到 報名 報備 付款 結帳 匯款 轉帳 存檔 備課 面試 考試 複習 回診 掛號 ' +
  '續約 續租 退貨 退訂 停損 停利 止損 止盈 省電 許願 領獎 道謝 活動 開播 下播 ' +
  '爬山 登山 健行 慢跑 露營 野餐 釣魚 騎車 兜風 逛街 購物 旅行 旅遊 出國 回國 泡湯 報警 報稅 體檢 打針 練舞 冥想 減肥 戒菸 ' +
  '拍照 簽收 驗貨 拆箱 集合 上樓 下樓 回電 影印 截圖 錄音 對帳 登記'
).split(' '))


const AFTER_RECEIPT = new Set((
  '歸檔 轉傳 確認 報告 退件 開箱 換班 交班 回報 入帳 記帳 存款 離開 移動 休假 熱身 暖車 卸貨 上傳 出貨 倒車 上車 下車 換裝 ' +
  '拆封 點收 清點 盤點 核對 列印 掃描 入庫 上架 冷藏 冷凍 試穿 試吃 組裝 收納 退款 換貨 補貨 寄出 消毒 丟棄 回收 分類 填表 存放 ' +
  '請款 提款 封箱 理貨 點貨 查帳 補件 改期 調班 開工 收工 返家'
).split(' '))


function routine(s, got, counted = false) {
  s = s.replaceAll('賬','帳')
  if (s === '下載') return got === 'item' && !counted
  return ROUTINE.has(s) || (!!got && AFTER_RECEIPT.has(s))
}

const ERRAND = /^(?:[開關][火燈門窗水電]|熄燈|鎖[門車]|[做煮吃買點][飯菜麵]|[點訂]餐|[喝煮買帶加]水|[泡喝]茶|喝酒|[吃買拿帶領換擦]藥|[借還看買讀帶念唸]書|[唱聽點放]歌|[看追]劇|[看盯]盤|[開下掛]單|平倉|充電|[看出洗打]牌|[刷做寫]題|簽名|蓋章|[錄攝]影|[剪拍]片|[取收領寄]件|[買取拿收領寄送]貨|[買訂取拿搶投]票|[借還拿存領付匯帶交收繳]錢|[繳付續]費|[帶拿買]傘|[打刷抽]卡|[開搭坐洗停還叫租]車|[澆買]花|餵[貓狗]|遛狗|打球|練琴|[寄收回寫看]信|洗[碗頭臉手]|[洗曬收穿]衣|穿鞋|看病|[看刷]牙|[掃拖]地|訂位|[去來][拿取領寄繳付])$/u
const ACTION_LEAD = /^(?:不要忘記|別忘記?|記得|千萬|不要|別|要|先|再次?|重新|優先|[盡儘]快|馬上|立刻|立即|提前|順[便手路道]|直接|有空|找機會|抽空|找時間|設法|想辦法|主動|親自|當面|專程|特[地意]|緊急|第一時間|快點?|趕[快緊]|好好|偷偷地?|幫[我忙]|一起|等一?下|可以|我想|回去|過去|出去|進去|上去|下去|[上下]樓|開車|繞路?|打電話|(?:上線|登入|進群|回家|[上下]班|起床|出門)[前後]?)(?=.)/u
const TRIP = /^[去來](?:銀行|醫院|學校|公司|超市|車站|市場|機場|郵局)?/u


const ACTION_TIME = /^(?:[明後]天|明[早晚]|每[週周晚月]|[週周]末|假日|平日|下(?:週|周|星期|禮拜)[一二三四五六日天]?)/u

const REPEATS = /(?:[一兩二三四五六七八九十幾\d]+[次遍回趟]|[兩二三四五六七八九十幾\d]+聲)$/u


const CONTACT = /[跟和與同對向]\p{Script=Han}{1,20}(?:見|說|聊|聯絡|聯繫)$/u


const MEASURE = /^(.*?)(?<![吃喝])(?:[一兩幾\d](?:頓|面|拳|腳|巴掌|眼|口)|個(?:照)?面)$/u

const MEASURE_OBJECT = /^([見看瞧瞄瞪望揍打踢咬親抱拍摸罵])(?!\1|[了過著完好到清住掉一]|[上個]$)\p{Script=Han}/u


const CARRY = /^(?!送出(?![去來門國境城]))(?:[拉帶送接載拖推抱扶踢趕叫請抓丟扔牽領揹背押扛拎約邀](?:[進出入回到去]|過[去來])|[叫請約邀]來|加到群)/u

const RESULT_VERB = /^(?:[領接抓請約叫拖推]到|[推領]出)$/u

const PLACES = new Set((
  '台北 台中 台南 台東 台灣 新北 桃園 新竹 基隆 苗栗 彰化 南投 雲林 嘉義 屏東 宜蘭 花蓮 澎湖 金門 馬祖 高雄 中壢 ' +
  '板橋 淡水 竹北 大溪 新莊 汐止 林口 蘆洲 土城 樹林 三峽 鶯歌 北投 士林 內湖 南港 萬華 西門町 木柵 竹科 頭份 豐原 鹿港 員林 斗六 虎尾 ' +
  '永康 鳳山 左營 岡山 旗津 墾丁 恆春 羅東 礁溪 九份 日月潭 阿里山 太魯閣 綠島 蘭嶼 小琉球 北車 台大 師大 政大 清大 交大 成大 ' +
  '北京 上海 天津 重慶 廣州 深圳 香港 澳門 杭州 南京 蘇州 成都 武漢 西安 廈門 珠海 長沙 鄭州 青島 大連 瀋陽 哈爾濱 濟南 合肥 ' +
  '廣東 福建 福州 昆明 貴陽 南寧 海口 三亞 蘭州 石家莊 太原 南昌 無錫 寧波 溫州 東莞 佛山 汕頭 拉薩 ' +
  '東京 大阪 京都 福岡 名古屋 橫濱 札幌 北海道 沖繩 神戶 奈良 九州 首爾 釜山 濟州 ' +
  '紐約 倫敦 巴黎 洛杉磯 舊金山 西雅圖 芝加哥 波士頓 溫哥華 多倫多 雪梨 墨爾本 新加坡 曼谷 吉隆坡 河內 ' +
  '日本 韓國 美國 中國 大陸 越南 泰國 英國 法國 德國 歐洲 澳洲 加拿大 國外 海外 外地 鄉下 市區 市中心 ' +
  '麥當勞 超商 超市 全聯 好市多 家樂福 夜市'
).split(' '))
const PLACE_WORDS = [...PLACES].sort((a,b) => b.length - a.length).join('|')
const PLACE_START = new RegExp('^(?:'+PLACE_WORDS+')','u')
const PLACE_AT_END = new RegExp('(?:'+PLACE_WORDS+')$','u')
const PLACE_ANY = new RegExp(PLACE_WORDS,'gu')


function nameObject(s) {
  return NAME_OBJECT.test(s) && !PLACE_AT_END.test(s.replaceAll('臺','台'))
}


const PLACE_END = /(?:[家司校舍院房室店站場市縣區鎮村國樓園廳館廠局所邊]|角落|門口|路口|附近|對面|樓[上下]|[外裡]面|酒吧|小學|大學|教會|協會|那裡|這裡|老地方)$/u

const BROUGHT = /^(?![來去到頭吃玩看睡住洗聊]|原[位處地]|家(?!人)|公司|醫院|學校|宿舍|老家|郵局|群[組聊])\p{Script=Han}+(?<![群裡上下])$/u


function destination(words) {
  const place = words.replace(/(?:吃飯|開會|上課|上班|睡覺|聊天|集合|見面|去玩|玩|去|來)$/u,'')
  return PLACES.has(place.replaceAll('臺','台')) || PLACE_END.test(place)
}


function tripLength(s) {
  const lead = /^(?:[去來回到]|趕[去到回])/u.exec(s)?.[0]
  if (!lead) return 0
  const rest = s.slice(lead.length)
  const known = PLACE_START.exec(rest.replaceAll('臺','台'))?.[0].length ?? 0
  const next = rest.slice(known).search(/[拉帶送接載拖推抱扶踢趕叫請抓丟扔牽領約邀找看見補]|調校/u)
  const verb = next < 0 ? -1 : known + next
  if (verb === 0 || /^[去來回到]/u.test(rest)) return 0
  const place = verb > 0 ? rest.slice(0,verb) : rest
  return destination(place) ? lead.length + place.length : 0
}


const BODY_PART = /^([摸拍揉捏親抱撫搓戳敲彈掐捶牽])\1?(?:一\1)?(?:頭髮?|臉頰?|手|肩膀?|背|腳|耳朵|鼻子|肚子|屁股)$/u

const ACCOUNT_ROLE = /^(?:[加刪拉設踢封升選當列改]|取消|解除|撤銷|撤回|設定|設置|加入|刪除|移出|移除)[成為作個]?(?:好友|朋友|聯絡人|聯繫人|黑名單|白名單|管理員?|群管理員|群主|群管|靜音|禁言|置頂|特別關心|備註|關注|追蹤|訂閱|封鎖|屏蔽)$/u


function wholeAction(action, original, got) {
  if (action.startsWith('把') && DOC_SUBMIT.test(original.replace(PLEASE_END,''))) return true
  
  action = action.split(/並且?|而且/u).at(-1)
  if (COUNTED_DOWNLOAD.test(action)) return true
  const count = REPEATS.exec(action)
  if (count) action = action.slice(0,count.index)
  let s = action.replace(/(?:一下|一聲)$/u,'')
  
  if (s !== action && s.endsWith('面試') && !s.startsWith('把')) return false
  if (routine(s,got,!!count)) return true
  if (nameObject(action) && !(count && CONTACT.test(s))) return false
  if (/^把.{2,}$/u.test(s)) return !/[傳送借還交寄給]$/u.test(s)
  if (REMINDER_OBJECT.test(action)) return false
  if (s === '走' && count?.[0].endsWith('趟')) return true
  s = s.replace(/(?:起來|[下過出上回進][來去]|掉|完|好|住|(?<!走一)走)$/u,'')
  
  while (s) {
    const time = ACTION_TIME.exec(s) ?? CLOCK.exec(s)
    if (time) {
      s = s.slice(time[0].length)
      if (s === '到') return true
      continue
    }
    const trip = tripLength(s)
    if (trip === s.length || /^[去來](?:約會|聚會)$/u.test(s)) return true
    if (trip) {
      s = s.slice(trip)
      continue
    }
    if (s.length <= 2) break
    const lead = ACTION_LEAD.exec(s) ?? TRIP.exec(s)
    if (!lead) break
    if (lead[0] === s) return true
    s = s.slice(lead[0].length)
  }
  if (!s || /(?<![遲報簽準早前先點時])到$/u.test(s)) return false
  
  if (count && s.search(CONTACT) === 0) return true
  
  const next = Math.max(s.lastIndexOf('後'),s.lastIndexOf('再')) + 1
  if (next && /[接送帶載][回到去]/u.test(s.slice(0,next)) && /[接送帶載]/u.test(s.slice(next))) s = s.slice(next)
  
  const ride = /[接送帶載][回到去]([^接送帶載]+)$/u.exec(s)
  if (ride && destination(ride[1])) {
    const before = s.slice(0,ride.index)
    
    const goods = !ride[0].startsWith('接') && /[買借領拿取收寄寫做煮印]|訂(?!位)|打包|叫(?:車|外)|外$/u.test(before)
    if (!goods && !/[把將].+/u.test(before)) return false
  }
  const carry = CARRY.exec(s)?.[0]
  if (carry) {
    if (!carry.endsWith('回') && !RESULT_VERB.test(carry)) return false
    const object = s.slice(carry.length)
    if (!BROUGHT.test(object) || destination(object)) return false
  }
  if (ACCOUNT_ROLE.test(s) || BODY_PART.test(s)) return false
  const measure = MEASURE.exec(s)
  if (measure) {
    const before = measure[1]
    return before.length > 1 && (/[跟和與同對向給替陪他她它你妳我]/u.test(before) || MEASURE_OBJECT.test(before))
  }
  
  if (/^[先再]?睡$/u.test(s) && action.endsWith('一下')) return true
  if (s.length <= 2) return routine(s,got,!!count) || ERRAND.test(s) || /^(?:[接送帶載]人|[找問陪接送看約等叫抱幫催救教哄謝誇見帶邀罵追][他她它你妳我])$/u.test(s)
  if (!/\p{Script=Han}/u.test(s) || /((?![動走跑跳坐躺站歇逛])\p{Script=Han})一\1$/u.test(s) || REMINDER_OBJECT.test(s)) return false
  
  if (/[去來迎接護][接送]$/u.test(s)) return false
  const last = WORDS.segment(s).containing(s.length-1).segment
  return !/^[接送帶載見回謝打說講祝看修找]$/u.test(last) || /外[送帶]$/u.test(s)
}


const DOC_SUBMIT = /把[^他她它你妳我人]{0,6}(?:紀錄|記錄|報告|作業|資料|文件|表單|報表|申請[書表]|合約|企劃書?|計畫書|論文|稿子|考卷|心得|發票|收據)交了$/u


function beforeName(text) {
  const tail = END_NAME.exec(text)
  if (!tail || /[：:]/u.test(tail[1])) return ''
  const prefix = text.slice(0, tail.index)
  const clause = prefix.split(/[，,。！!？?；;\n]|(?<!\d)[：:]|[：:](?!\d)/u).at(-1).trim()
  if (REPORT_LEAD.test(prefix.slice(0, prefix.lastIndexOf(clause)).replace(/[，,、：:\s]+$/u, ''))) return ''
  const plain = clause.replace(/\s+/gu,'')
  const space = /^\s+$/u.test(tail[1])
  let wait = plain.replace(WAIT_LEAD,'')
  
  if (space) wait = wait.replace(/^等一下(?:先|記得|順便|方便的話|(?:麻煩|拜託|請|可不可以|能不能|可否|能否|可以|能|要不要)[你妳]?)+(?=(?:幫我)?提醒我)/u,'等一下')
    .replace(/提醒我記得(?=.)/u,'提醒我')
  if (OTHER_REMINDER.test(wait)) return ''
  if (ASK_THEM.test(plain)) return clause
  
  const action = reminderAction(wait, tail[1], /[?？]/u.test(tail[0]), '', space)
  if (action) return clause
  if (action === false) return ''
  
  if (wait.startsWith('等一下') && (action === '' || (space && wait.includes('提醒我')))) return ''
  if (asksYou(clause) && (/[?？]/u.test(tail[1]) || /[嗎呢]$/u.test(clause) ||
    (/[，,]/u.test(tail[1]) && (QUESTION.test(clause) || PLEASE_END.test(clause))))) return clause
  const last = clause.replace(/^[你妳](?=[幫看查翻唱說回])/u, '')
  if (space) {
    if (nameObject(last) || /(?:一下|([看查聽找問])\1|[是的他她])$|[誰怎哪]/u.test(last)) return ''
    const action = last.replace(/^(?:麻煩|請)?[你妳]?(?:幫我)?/u,'')
    if (!shortRequest(action) && !/^(?:查|找|翻譯|整理|分析|解釋|總結).+/u.test(action)) return ''
  }
  return !/^[你妳]/u.test(last) && requestKind(last, /[?？]/u.test(tail[1])) ? clause : ''
}


function untilMention(part) {
  for (let i = part.indexOf('\v'); i >= 0; i = part.indexOf('\v',i+1)) {
    const before = part.slice(0,i), after = part.slice(i+1)
    if (/^[\s，,：:]*[你妳](?!們)/u.test(after)) return before
    if (/(?:[跟和與同給為替幫對向陪把]|\v\s*、)\s*$/u.test(before)) continue
    if (/[^\s，,：:、]|[\r\n]/u.test(before)) return before
  }
  return part
}


function recentSpeech(clause) {
  return clause.includes('剛') && ASK_THEM.test(clause.replace(/\s+/gu,''))
}


function asksHer(words, splitMentions = false) {
  
  const text = words.replace(IN_QUOTES, q => q.startsWith('《') ? '《》' : '「」')
    .replace(REPORTED,'$1').replaceAll('「」','這句').slice(0,1000)
  const names = [...text.matchAll(START_NAME)], parts = []
  let recent = false
  for (const [i,m] of names.entries()) {
    const lead = text.slice(0,m.index), start = m.index + m[0].length
    const next = text.slice(start), gap = /^[，,。！!？?；;、：:~～\s]*/u.exec(next)[0]
    const after = next.slice(gap.length)
    if (!after) {
      if (!lead && !/[：:]/u.test(m[1])) return { part: m[2], recent }
      continue
    }
    if (/[：:]\s*$/u.test(lead + m[1])) continue
    const before = lead.replace(/[，,、：:\s]+$/u,'')
    if (!/[。！!？?；;]/u.test(m[1]) && REPORT_LEAD.test(before)) continue
    if (/\s/u.test(m[1])) {
      const part = lead.split(/[，,。！!？?；;、：:\n]/u).at(-1).trim()
      if (part && !LEAD_IN.test(part) && (gap || nameObject(part))) continue
    }
    const clause = /^[^，,。！!？?；;\n]*/u.exec(after)[0], end = after.slice(clause.length)
    if (OUTCOME.test(end)) continue
    const kind = requestKind(clause, /^[?？]/u.test(end), gap, end)
    if (kind === 'short' && (m[2] === '夜晚' || /她|晚晚|汀晚/u.test(end))) continue
    if (kind) {
      recent ||= recentSpeech(clause)
      const part = text.slice(start,names[i+1]?.index)
      parts.push(splitMentions ? untilMention(part) : part)
    }
  }
  if (parts.length) return { part: parts.join('\n'), recent }
  const part = beforeName(text)
  return { part, recent: recentSpeech(part) }
}


export function namedPart(line, raw) {
  const {re, at=[]} = line.to ?? {}
  if (!re && !at.length) return null
  if (!['typed','unconfirmed','unknown'].includes(re) && (re === 'self' || at.includes('self'))) return null
  return asksHer(toTw(newWords(raw)),true).part.replaceAll('\v',' ')
}


export function namedRequest(text) {
  const { part, recent } = asksHer(toTw(newWords(text)))
  return { named: !!part, recent }
}


export function withoutMediaNames(raw, gap = ' ') {
  const text = String(raw ?? '')
  if (!text.includes('[')) return text
  const labels = /\[(?:檔案|表情包|貼圖|表情)(?=[:：\]])/gu
  const ends = bracketEnds(text)
  let match, from = 0, result = ''
  while ((match = labels.exec(text))) {
    const end = ends.get(match.index)
    if (!end) continue
    result += text.slice(from, match.index) + gap
    from = labels.lastIndex = end
  }
  return result + text.slice(from)
}


export function unquotedRanges(text) {
  const ends={'「':'」','『':'』','“':'”','‘':'’','"':'"',"'":"'",'\x60':'\x60','《':'》'}
  const ranges=[], stack=[]
  let start=0, leading=true
  for (let i=0;i<text.length;i++) {
    const ch=text[i]
    if (leading && ch==='>') {
      if (!stack.length && start<i) ranges.push([start,i])
      if (text.startsWith('>>>',i)) return ranges
      const end=text.indexOf('\n',i)
      if (end<0) return ranges
      i=end
      start=i+1
      continue
    }
    if (ch==='\n' || ch==='\r') leading=true
    else if (!/[ \t]/u.test(ch)) leading=false
    if (ch==="'" && /[a-z0-9]/i.test(text[i-1] ?? '') && /[a-z0-9]/i.test(text[i+1] ?? '')) continue
    if (stack.at(-1)===ch) {
      stack.pop()
      if (!stack.length) start=i+1
    } else if (ends[ch]) {
      if (!stack.length && start<i) ranges.push([start,i])
      stack.push(ends[ch])
    }
  }
  if (!stack.length && start<text.length) ranges.push([start,text.length])
  return ranges
}


export function outsideQuotes(text) {
  return unquotedRanges(text).map(([a,b])=>text.slice(a,b)).join(' ')
}


export function callsWan(text, to) {
  if (to?.re || to?.at?.length) return false
  const original = withoutMediaNames(text).trim().replace(FILES, ' ')
  if (QUOTE.test(original) || /（轉發了/u.test(original)) return false
  const raw = outsideQuotes(original).trim()
  if (!raw.includes('晚') || /[@＠]/u.test(raw)) return false
  const words = newWords(raw).replace(REPORTED, '$1').replace(/（[^）]*）/gu, '').trim()
  const compact = words.replace(/[\s,，。.!！?？~～…、:：]/gu, '')
  if (/^(?:我說|我说|我叫|叫你|喂|欸|誒|诶|哎)?晚[啊呀欸誒诶嘛呢喔哦啦]*$/u.test(compact)) return true
  const start = words.replace(/^(?:喂|欸|誒|诶|哎)[，,\s]*/u, '')
  if (/^晚[啊呀欸誒诶喔哦啦]*[，,。！!？?：:、~～…\s]+\S/u.test(start)) return true
  if (/^晚(?:在[嗎吗不]|還在[嗎吗]|还在[嗎吗]|有空[嗎吗]|[幫帮]我|麻[煩烦][你妳]|可以[幫帮]|能不能|可不可以|[能請请][幫帮]我|[你妳](?:[還还]在[嗎吗]|在|有|能|可以|[覺觉]得|知[道不]|怎[麼么]|[記记]得))/u.test(start)) return true
  const tail = /[，,。！？!?、\s]+晚[啊呀欸誒诶喔哦啦！!？?。~～]*$/u.exec(words)
  if (!tail || /(?:[他她我別别][^，,。！？!?]*[問问說说喊叫]|轉述|转述|原話|原话|[：:])/u.test(words)) return false
  return /[？?]/u.test(tail[0][0]) || /(?:[嗎吗呢]|在不在|好不好|行不行|[？?])$/u.test(words.slice(0,tail.index))
}


export function callsByName(line) {
  if (!line.called) return false
  if (line.named !== undefined) return line.named
  if (typeof line.to?.named === 'boolean') return line.to.named
  if (line.wanSingle) return true
  const other = line.mentionedOther || line.wanDirected || line.to?.re || line.to?.at?.length
  const body = withoutMediaNames(line.text)
  if (other) return namedRequest(body).named
  if (callsWan(body)) return true
  const words = toTw(newWords(body))
  const name = /^(?:晚晚|汀晚|小晚子|阿晚|夜晚)/u.exec(words)
  if (!name) {
    const tail = /[，,。！!？?：:\s](?:晚晚|汀晚|小晚子|阿晚)[！!？?。]*$/u.exec(words)
    
    return !!tail && (!other || /[你妳].*(?:嗎|呢|[?？])[\s，,。]*$/u.test(words.slice(0, tail.index + 1)))
  }
  const rest = words.slice(name[0].length)
  if (!other && /^[，,。！!？?：:\s]/u.test(rest)) return true
  
  const request = rest.replace(/^[，,。！!？?：:\s]+/u, '')
  if (!request || /^(?:[你妳]|(?:我想)?麻煩[你妳]|我想請[你妳]|請[你妳](?:幫|回|看|查|說|告訴)|(?:能不能|可不可以|可以|能)幫我|還記得|在嗎)/u.test(request)) return true
  
  if (/^(?:[他她](?:說|講)什麼|回[他她]一句)[啊呀呢吧嗎]?[！!？?。]*$/u.test(request)) return true
  if (/^幫我查(?:一下|查)/u.test(request)) return true
  
  return /^(?:(?:幫我)?(?:看看|看一下|看下)|幫我想想)(?=\s*(?:$|[，,。！!？?：:]|這|那|剛才|上面|下面))/u.test(request)
}


export function addressedToHer(line, forOwner = false) {
  const { re, at = [] } = line.to
  if (re === 'typed' || re === 'unconfirmed' || re === 'unknown') return callsByName(line)
  if (forOwner && at.length) return at.includes('self') || callsByName(line)
  return re === 'self' || at.includes('self') || callsByName(line)
}


export function addressNote(line, mention = true) {
  if (!line?.to) return ''
  const { re, at = [] } = line.to
  const facts = []
  if (re) facts.push(({self:'回覆你', owner:'回覆星夢', other:'回覆其他群友', typed:'回覆星夢用你帳號發的那則',
    unconfirmed:'回覆你的帳號，原作者未確認', unknown:'引用對象未確認'})[re])
  const other = line.to.manyOthers ? (re === 'other' ? '不同的群友' : '多位群友') : '其他群友'
  const names = { self:'你', owner:'星夢', other, all:'全體' }
  const account = ['typed','unconfirmed','unknown'].includes(re)
  const tags = at.filter(k => (k !== re || (k === 'other' && line.to.manyOthers)) && !(account && k === 'self'))
  if (tags.length) facts.push('標記' + tags.map(k => names[k]).join('和'))
  if (line.called && (re || at.length) && re !== 'self' && (!at.includes('self') || account) && callsByName(line)) facts.push('正文另叫你')
  if (!facts.length && mention && line.called) facts.push('提到你的名字')
  return facts.length ? '（' + facts.join('，') + '）' : ''
}


export function addressedText(line) {
  if (!line?.to) return line.text
  const { re, at = [] } = line.to
  let text = line.text
  if (re === 'other') text = text.replace(/^（回覆 你那則/u, '（回覆 群友「你」那則')
  if (re === 'unconfirmed') text = text.replace(/^（回覆 你那則/u, '（回覆 ' + UNCONFIRMED_QQ + '那則')
  if (re === 'unknown') text = text.replace(/^（回覆 (?:你|星夢)那則/u, '（回覆 來源未確認那則')
  const account = ['typed','unconfirmed','unknown'].includes(re) && at.includes('self')
  if (!account && (!at.includes('other') || at.includes('self'))) return text
  const head = re ? /^（回覆 [^\n]*）\r?\n/u.exec(text)?.[0] ?? '' : ''
  return head + text.slice(head.length).replace(/^([ \t]*)[@＠]你(?=\s|$)/u, account ? '$1@共用帳號' : '$1@群友「你」')
}


export function otherWanwan(line) {
  if (!line || line.poke || line.quotedSelf || line.quotedAccount || line.wanSingle) return false
  
  if (line.to && (addressedToHer(line) || (line.to.re !== 'other' && !line.to.at?.includes('other')))) return false
  const text = String(line.text ?? '').trim(), quote = QUOTE.exec(text)
  const body = text.slice(quote?.[0].length ?? 0).replace(FILES, ' ').trim()
  if (!line.to && directToHer(quote, body)) return false
  if (/^(?:汀晚(?![（(])|小晚子|阿晚|夜晚)/u.test(body.replace(NAME, '').trim())) return false
  return /^(?:晚晚|汀晚)(?:$|[（(【])/u.test(quote?.[1] ?? '') ||
    /(?:^|[\s，、,])[@＠](?:晚晚|汀晚)(?=$|[（(【\s，。！？、：,!?;；])/u.test(body)
}



export function mentionsHer(line) {
  const text = withoutMediaNames(line?.text)
  const body = text.trim().replace(QUOTE, '').replace(FILES, ' ')
  return line?.wanSingle === true || (!line?.mentionedOther && !line?.wanDirected && callsWan(text, line?.to)) || (/晚晚|汀晚|小晚子|阿晚/u.test(body) && !otherWanwan(line))
}


function asksImage(line, besideImage = false) {
  if (!line || line.poke || line.speaker === '（整理）' || otherWanwan(line)) return false
  const words = toTw(newWords(line.text))
  const namesImage = /表情包|貼圖|照片|圖|[這那哪幾]張/u.test(words)
  if (namesImage && /[?？嗎呢]|什麼意思|哪[個裡張]|什麼[圖梗]|是什麼/u.test(words)) return true
  if (!namesImage && !besideImage && !SENT_IMAGE.test(line.text)) return false
  return /評[價論分]|點評|打[幾個]分|給幾分|怎麼(?:樣|看)|怎樣|如何|你覺得|好不好看|好不好笑|看[不沒得]懂|(?:好看|好笑|可愛)嗎|幫我看|看一下|什麼意思/u.test(words)
}

const SENT_IMAGE = /\[(?:表情包|圖片)(?:[：:][^\]]*)?\]|（傳了 \d+ 張圖/u
const IMAGE_SUBJECT = /^(?:[你妳他她])?(?:發的|傳的)?[這那]?(?:[一兩幾]?[張個種些])?(?:表情包|貼圖|照片|圖片|梗圖|動圖|截圖|圖)/u
const IMAGE_TAIL = /^你?(?:怎麼)?又?在?[發傳]?的?[這那]?是?(?:什麼|啥|這種|好|超|很|太)?(?:鬼|怪|抽象|奇怪|好笑|可愛)的?(?:圖|表情包|貼圖|照片)$/u
const DEGREE = /^(?:長[得的]|看起來|看著|怎麼會?|也|還|真[的是]?|實在|有[點夠]|好(?!看|笑|玩|評)|超級?|很|太|這麼|那麼|蠻|挺|夠|過於|未免|簡直|非常|配得)/u
const RATING = /^(?:抽象|離譜|有毒|糊|模糊|怪怪?|怪異|奇怪|詭異|嚇人|恐怖|難看|醜|好看|好笑|搞笑|逗|好玩|有趣|有意思|可愛|萌|帥|美|漂亮|絕|逆天|生草|魔性|欠揍|欠打|誇張|傳神|應景|貼切|經典|好評|不錯|無語|莫名其妙|是?什麼(?:鬼|玩意兒?)|啥(?:玩意兒?|鬼))$/u


function pictureRating(note, onlyImage) {
  const text = note.replace(/^哈+|[了的啊吧呀欸耶喔哦啦哇呢誒餒齁哈]+$/gu, '')
  if (IMAGE_TAIL.test(text)) return true
  const subject = IMAGE_SUBJECT.exec(text)
  if (!subject && !onlyImage) return false
  let rest = subject ? text.slice(subject[0].length) : text.replace(/^[這那][張個]/u, '')
  if (subject && /^(?:笑死我?|我?給滿分|寫的?什麼(?:東西|鬼|玩意兒?))$/u.test(rest)) return true
  for (let n = 0; n < 4 && DEGREE.test(rest); n++) rest = rest.replace(DEGREE, '')
  return RATING.test(rest)
}


export function unsolicitedPictureComment(said, line, batch) {
  const plain = toTw(said).replace(/^[^\S\r\n]*[[［]\d+[\]］]/gmu, '')
  const notes = plain.replace(/(?:別|不要)亂[發放傳](?:圖|表情包)?[了啦啊！!。]*$/u, '').split(/[\r\n，,。！？!?]+/u)
    .map(s => s.replace(/[\s~～…（(\p{Extended_Pictographic}\uFE0F]+/gu, '')).filter(Boolean)
  if (!notes.length) return false
  const onlyImage = line && SENT_IMAGE.test(line.text) && !newWords(line.text)
  if (!notes.every(note => pictureRating(note, onlyImage))) return false
  const i = batch.indexOf(line)
  if (i < 0) return !asksImage(line) && !batch.some(l => (!line || l.speaker === line.speaker) && asksImage(l))
  
  const nearby = [batch[i - 1], batch[i + 1]].filter(l => l && l.speaker === line.speaker)
  return !asksImage(line, nearby.some(l => SENT_IMAGE.test(l.text))) &&
    !nearby.some(l => asksImage(l, SENT_IMAGE.test(line.text)))
}


export function addressLine(line, audience) {
  if (!line || line.poke || !line.id) return line
  const candidate = audience?.targets?.get(line.id)
  const src = candidate && candidate.speaker===line.speaker && (candidate.text===line.text ||
    (line.cut && candidate.text.startsWith(line.text+'\n'))) ? candidate : null
  const sameName = audience?.namesake || audience?.singleNamesake
  if (src?.wanSingle) return { ...line, wanSingle:true, ...(sameName && {address:'（「晚」指誰未確認）'}) }
  
  if (src?.wanDirected) line = { ...line, wanDirected:true }
  const single = sameName && !line.mentionedOther && !line.wanDirected && callsWan(line.text, line.to)
  if (src?.to) {
    const current = { ...line, to: src.to, named:src.named }
    if (otherWanwan(current)) return { ...current, address:otherAddress(current) }
    if (single && !src.to.re && !src.to.at?.length) return { ...current, address: '（「晚」指誰未確認）' }
    if (!src.to.re && !src.to.at && audience.namesake && /晚晚/u.test(newWords(line.text)) && !/汀晚|小晚子|阿晚|夜晚/u.test(newWords(line.text)))
      return { ...current, address: '（「晚晚」指誰未確認）' }
    return { ...current, direction: addressNote(current, audience.mention) }
  }
  if (otherWanwan(line)) return line
  if (single && !line.quotedSelf) return { ...line, address: '（「晚」指誰未確認）' }
  const quote = QUOTE.exec(line.text), body = line.text.replace(QUOTE, '').replace(FILES, ' ').trim()
  if (directToHer(quote, body) || quote?.[1] === HAND_TYPED_QQ) return line
  const words = newWords(line.text)
  const ambiguous = audience?.namesake && words.includes('晚晚') && !/汀晚|小晚子|阿晚|夜晚/u.test(words)
  const to = quote ? '回覆別人' : /^[@＠]\S/u.test(body) ? '標記別人' : ''
  if (ambiguous) return { ...line, address: '（' + (to ? to + '，' : '') + '「晚晚」指誰未確認）' }
  return audience?.all && to && !line.called ? { ...line, address: '（' + to + '）' } : line
}


export function audienceFact(lines, audience, text = '') {
  if (!audience?.all || !lines.some(l => l.id) || lines.some(l => l.poke || (l.called && !otherAddress(l)) ||
    (l.id && (l.to ? addressedToHer(l) : directToHer(QUOTE.exec(l.text), l.text.replace(QUOTE, '').replace(FILES, ' ')))))) return ''
  const count = /^（這批沒有人叫你、也沒有人接你的話。(這 \d+ 分鐘群裡別人說了 \d+ 則、你說了 \d+ 則。)）$/mu.exec(text)?.[1]
  return '（全收模式。這批沒有明確 @ 你、引用你的訊息或戳你。' + (count || '') + '）'
}


export function otherAddress(line) {
  if (line?.wanSingle) return line.address || ''
  if (otherWanwan(line)) return '（對另一位同名群友說）'
  if (line?.address) return line.address
  if (line?.to) return (line.to.re || line.to.at?.length) && !addressedToHer(line) ? addressNote(line) : ''
  if (!line?.called || line.poke) return ''
  const text = String(line.text ?? '').trim(), quote = QUOTE.exec(text)
  const body = text.replace(QUOTE, '').replace(FILES, ' ').trim()
  if (quote?.[1] === HAND_TYPED_QQ) return directToHer(quote, body) ? '' : '（回覆星夢用你帳號發的那則）'
  if (directToHer(quote, body) || body.includes('夜晚')) return ''
  if (/^(?:汀晚|晚晚)/u.test(body) || (line.speaker === '星夢' && /^(?:汀晚|晚晚)(?:你|他|她|看|幫|來|[，,！!\s])/.test(newWords(text)))) return ''
  if (quote) return '（回覆別人，提到你）'
  return /[@＠]\S/u.test(body) ? '（標記別人，提到你）' : ''
}


function speechRoom(line, words) {
  const { re, at = [] } = line.to ?? {}
  if (!/^qq:\d+$/u.test(line.room) || line.quotedAccount || (re && re !== 'other') || at.includes('self') ||
    (re !== 'other' && !at.includes('other'))) return ''
  const recent = line.recentSpeech ?? (words.includes('剛') && asksHer(words).recent)
  return recent ? line.room : ''
}


export function ownerQuestions(lines, room) {
  if (!room) return []
  const found = []
  for (const line of lines) {
    if (line.room !== room || line.owner !== true || line.called !== true || line.idle || otherAddress(line)) continue
    
    const own = line.wanRanges?.map(([a,b])=>line.text.slice(a,b)).join(' ')
    const text = newWords(line.wanSingle ? own ?? outsideQuotes(line.text) : line.text), words = toTw(text)
    const recentRoom = speechRoom(line, words)
    if (!recentRoom && !/私訊|私聊|私信|私下|舊事|上次|上回|那次|那天|之前|以前|昨[日天晚]|前天|前幾天|上週|上星期|上禮拜|(?:[說講聊提]|答應)過|剛才|剛剛(?!好)|剛[說講提]|還記得|記不記得|記得嗎|回想|回憶|想得起|想起來|[查翻找]一?下記憶|[查翻找]記憶|約好|交[代待]過|\d{1,2}月\d{1,2}[日號]|\d{1,2}[-/]\d{1,2}/.test(words)) continue
    found.push({ at: new Date(line.at).toISOString(), speaker: line.speaker, text, ...(recentRoom && { recentRoom }) })
  }
  return found
}
