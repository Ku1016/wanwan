
import { toTw } from './tw.js'
import { outsideQuotes } from './group-focus.js'

export const span = 30 * 86400000
const day = 86400000
const date = at => new Date(at).toLocaleDateString('sv-SE')

const topics = [
  ['面試',/面試|面談/,/履歷|錄取|人資|offer/i],
  ['考試',/考試|期末考|補考|段考|考駕照/,/交卷|放榜|成績|讀書/],
  ['電腦',/電腦|顯卡|主機板|筆電|顯示卡/,/驅動|閃退|掉幀|順順玩|跑得動/],
  ['遊戲開發',/做遊戲|遊戲開發|遊戲上架|開發遊戲|我的遊戲/,/審核|steam|unity|發售/i],
  ['程式',/程式|寫代碼/,/編譯|除錯|bug|python|github/i],
  ['搬家',/搬家|搬新家/,/紙箱|打包|新房/],
  ['比賽',/比賽|決賽|初賽/,/晉級|隊友|得名/],
  ['報告',/交報告|做報告|簡報/,/投影片|答辯|發表/],
  ['繪畫',/畫畫|畫圖|畫稿|插畫/,/繪圖板|上色|線稿/],
  ['攝影',/拍照|攝影|相機/,/鏡頭|構圖|快門/],
]
const privateText=/看病|看診|生病|病情|醫院|住院|開刀|手術|治療|憂鬱|抑鬱|自殺|自殘|過世|離婚|分手|地址|電話|帳號|薪資|欠款|薪水|密碼|隱私|私事|保密|不要說|別說|秘密|https?:|[@＠]|\d{6}/u
const indirect=/轉述|轉發|引用|別人|他說|她說|[?？]|我(?:問|幫|替|陪|聽|看見)(?:你|他|她|朋友)|對方|我(?:的)?(?:朋友|同學|同事|家人|哥|姊|姐|妹|弟|爸|媽)|[「『“”」』"<>]|如果|假如|例如|假設|聽說/u
const stop=/(?:別|不要)再?問|不想再?(?:聊|談|說)|(?:別|不要|不想)再?提(?!前|早|交|供|高|升)|忘了這|撤回|別記|不要記|不方便說/

const topicStart=topics.map(([,direct])=>direct.source).join('|')
const politeStop=new RegExp(String.raw`(?:不用|不必|無需|不需要|別|不要)再?(?:追問|過問|問起?|提[起醒]?)(?=$|[\s\p{P}了啦吧呀喔哦啊囉呢我這那]|關於|有關|${topicStart})`,'u')
const correction=/記錯|說錯/
const resolved=/解決了?|修好|弄好|搞定|沒事了|不再|不去了|不考了|不參加|取消|結束|做完|完成了|交完|考完|面試完|面試過了|成功了|過關了|錄取了|已經.{0,8}(?:好|完|搬|通過|上架|交了)|不閃退|正常了|順順玩|不是我|跟我無關/
const denied=/(?:沒(?:有)?|不再?|無意)(?:要去|打算|準備|想去|計[劃畫]|預計|要參加|要面試|要考試)|沒有要|沒要去|不去面試/
const delayed=/改期|延後|延期|改到|推遲|推到/
const future=/準備|打算|計[劃畫]|預計|要去|要參加|要交|明天|後天|下週|下個|下周|今天要|今[晚早]|週[一二三四五六日天]|星期|月底|下月|還在等|正要|要面試|要考試/

const uncertainTime=/週末|周末|下下|月底|月末|下月|下個月|年後|下半年|明年|過幾天|之後|以後|大[後后]天|改天|過陣子|不久後|近期內|[數幾一二兩三四五六七八九十百\d]+個?(?:天|日|週|周|星期|月|年|小時)(?:以?[後后]|內)/
const issue=/故障|閃退|壞了|沒好|還沒|卡在|卡住|當機|有問題|出問題|修不好|報錯|跑不動|打不開|開不了|壞掉|失敗|卡審核/
const self=/^(?:欸|啊|唉|對了|其實|今天|明天|昨天|最近|剛剛|這幾天|[，,！!。 ]){0,5}(?:我(?!們)|本人)/

export const slashDate=/(?<!\d)(?:\d{4}[\t\p{Zs}]*\/[\t\p{Zs}]*)?\d{1,2}[\t\p{Zs}]*\/[\t\p{Zs}]*\d{1,2}(?!\d)/gu
const dateToken=/(?:\d{4}\/)?\d{1,2}[月/]\d{1,2}|明天|後天|(?:下個?|本|這)?(?:星期|週|周)[一二三四五六日天]|下個?[週周]/g

const negative=/(?<!不得|不能|不是|並非)(?:不(?<!要不|能不|會不|想不|用不)(?:要|用|必|會|能|需要|打算|想)?|沒(?:有)?(?:要|打算)?|別|無需)再?/
const targetDay=String.raw`[\t\p{Zs}]*(?:${dateToken.source})[日號]?`
const keepSchedule=new RegExp(negative.source+
  String.raw`(?:取消|(?:改期|延後|延期|推遲|[改推](?=[到至]))(?:[到至]${targetDay}(?:[\t\p{Zs}]*(?:或[是者]?|和|、)${targetDay})*)?)`,'gu')

const clean = s => toTw(String(s ?? '')).trim().replace(slashDate,d=>d.replace(/\s/gu,''))
const distinct = xs => [...new Set(xs)]


function dueDate(text,at) {
  if (uncertainTime.test(text)) return 0
  const t=new Date(at), w=text.match(/(下(?:個)?|這|本)?(?:星期|週|周)([日一二三四五六天])/)
  const explicit=text.match(/(?:(\d{4})\/)?(\d{1,2})[月/](\d{1,2})/)
  if (explicit) {
    const m=Number(explicit[2])-1, d=Number(explicit[3])
    const year=explicit[1] ? Number(explicit[1]) : t.getFullYear()+Number(m<t.getMonth())
    t.setFullYear(year,m,d)
    if (t.getMonth()!==m || t.getDate()!==d) return 0
  } else if (w) {
    const delta='一二三四五六日'.indexOf(w[2]==='天'?'日':w[2])-(t.getDay()+6)%7
    t.setDate(t.getDate()+delta+(w[1]?.startsWith('下') || delta<0 ? 7 : 0))
  } else if (/明天|後天/.test(text)) t.setDate(t.getDate()+(text.includes('後天')?2:1))
  else if (/下個?(?:週|周|星期)/.test(text)) t.setDate(t.getDate()+13-(t.getDay()+6)%7)
  else if (!/今天|今晚/.test(text)) {
    if (future.test(text)) return 0
    return issue.test(text) ? at+day : null
  }
  else if (!future.test(text) && !issue.test(text)) return null
  return t.setHours(/晚/.test(text)?23:19,0,0,0)
}

const pendingTime=/(?:還|尚)?(?:沒(?:有)?|未|不)(?:確認|確定|決定|定)|暫定|待定|待確認|待確定/
const undecided=new RegExp(pendingTime.source+'|再說|可能|也許|或|候選|備選|選項')
const undecidedWords=new RegExp(undecided.source,'g')
const former=/原訂|原定|原本|本來|原先|原來|舊日期|舊時間/


function changeTarget(line) {
  const segments=line.split(delayed)
  const target=segments.pop()
  
  const qualifier=segments.join('').split(dateToken).at(-1)
  if (former.test(qualifier) && !/現在|後來|最後|確定/.test(qualifier)) return
  if (undecided.test(qualifier)) return []
  return [target.split(former,1)[0]]
}


function statedDate(target,at) {
  const dates=distinct(target.match(dateToken) ?? [])
  if (!dates.length) {
    if (undecided.test(target) && (future.test(target) || /日期|時間|日子|哪天|哪一天|幾號/.test(target))) return 0
    
    if (pendingTime.test(target) && !issue.test(target.replace(pendingTime,''))) return 0
    return null
  }
  
  if (undecided.test(target) || /(?:也|都)(?:可以|行)/.test(target)) return 0
  if (distinct(dates.map(token=>dueDate(token,at))).length!==1) return 0
  return dueDate(target,at)
}

const transition=/^(?:但是?|不過|後來|又|也(?!許))+/
const another=/^(?:[他她你妳您]們?|朋友|同學|同事|家人|對方|別人)|我(?:的)?(?:朋友|同學|同事|家人|哥|姊|姐|妹|弟|爸|媽)/
const timedOther=new RegExp('^(?:那|換|至於)?(?:'+dateToken.source+'|今天|昨天|今晚|昨晚|今早|剛剛|最近)(?:日|號)?(?:\\s*(?:早上|上午|下午|晚上))?\\s*(?=[他她你妳您])')


function asksCorrection(line) {
  return correction.test(line) && /嗎|是不是|有沒有|是否|會不會|難道/.test(line)
}


function picksPerson(prefix) {
  const clause=prefix.split(/[，,]/).at(-1).replace(/\s/g,'')
  const people=clause.match(/候選人|人選|應徵者/) ?? clause.match(/[兩二三23](?:位|名|個人)/)
  if (!people) return false
  const tail=clause.slice(people.index+people[0].length)
  if (/日期|日子|時段|[兩二三23]天/.test(tail)) return false
  return clause.slice(0,people.index).includes('從') || /^(?:當中|之中|之間|中(?!午)|裡|內)/.test(tail)
}


function choiceCount(text,afterDates=false) {
  if (afterDates) text=text.replace(/^[日號]?[\s，,]*/,'')
  
  let count=text.match(/(?<!\d)([兩二三23])\s*(?:個?(?:(?:候選)?(?:日期|日子|時間|時段)|選項|選擇|方案)|[選擇挑取]\s*[一1])/)
  if (count && /[選擇挑取]\s*[一1]$/.test(count[0]) && picksPerson(text.slice(0,count.index))) count=null
  
  if (!count) {
    const days=text.match(/(?:^|[這那，,]|上述|以上|[一總合]?共(?:有|計)?|合計|總計)\s*([兩二三23])\s*[天日者](?![前後內假])/)
    if (days) {
      
      const prefix=text.slice(0,days.index).replace(/[，,\s]+$/,'').split(/[，,]/).at(-1)
      const duration=/(?:等待|等候|排隊|候場|耗時|費時|用時|時長|工期|延後|延長)(?:的?(?:時間|時長|天數|日數))?(?:預計|估計|大約|約|要|需要|是|為)?$/
      if (/[共計]/.test(days[0]) && duration.test(prefix)) return 0
      const question=text.slice(days.index+days[0].length)
      
      const pickOne=question.match(/[選挑擇]\s*[一1]\s*(?:個(?!\s*(?:候選)?人)|(?=$|[，,？?吧呢啊呀啦就]|日期|日子|時段|選項|回覆|回答|確認))/)
      if (afterDates || chooseDay.test(question) || /哪一?[天日]/.test(question) ||
          (pickOne && !picksPerson(question.slice(0,pickOne.index)))) count=days
    }
  }
  return count ? (/[三3]/.test(count[1]) ? 3 : 2) : 0
}

const dateJoin=/^[日號、，,和與跟或是者還有及\s]*$/
const chooseDay=/[選挑擇][了在定個的\s]*(?:哪(?:一|幾)?(?:天|日|個(?=日期|日子|時間|時段|選項|改期|[，,?？]))|幾號|一[天日])/


function otherEvent(subject,hasPair=false) {
  if (!/^[你妳您他她]/.test(subject)) return false
  const event=subject.replace(/^[你妳您他她]們?的?\s*/,'')
  
  if (!hasPair && (choiceCount(event) || chooseDay.test(event))) return false
  if (topics.some(([,pattern])=>event.search(pattern)===0)) return true
  const change=event.search(delayed)
  if (change<0) return false
  
  const action=event.slice(0,change).replace(/\s/g,'')
  if (/[我，,]|覺得|認為|建議|意見|看法|怎麼看|幫|替|知道|認同|推薦|以為|說/.test(action)) return false
  if (!hasPair && /選|挑/.test(action)) return false
  return !action || /^(?:自己|要|想|會|打算|準備|決定|計[畫劃]|預計|考慮|希望|願意|選|挑|把|將)/.test(action)
}


function asksSendTime(rest) {
  const send=rest.search(/寄出|發出|送達|寄送|發送/)
  if (send<0) return false
  const when=rest.slice(0,send).replace(/\s/g,'').replace(dateToken,'當天')
  return /^(?:到|至)?(?:哪一?[天日]|哪個時候|什麼時候|何時|何日|當天|多久|多長時間|幾號|幾點|(?:多少|[幾數半一二兩三四五六七八九十百\d]+)個?(?:天|日|週|周|星期|月|小時|分鐘))(?:日|號)?(?:早上|上午|中午|下午|晚上)?(?:後|之後)?(?:才|再|才會|才能|比較適合)?$/.test(when)
}


function noticeChange(line) {
  const change=line.match(delayed)
  if (!change) return false
  const subject=line.slice(0,change.index).replace(/\s/g,'')
    .replace(/(?:會不會|是不是|是否|還|也|再|會|有?可能|預計|估計|大概|大約|約|要|需要|得|又|跟著|一起|往後|因此|因而){1,6}$/,'')
  const notice=subject.match(/(?:通知[信書]?|公告|公布|發佈|發布|寄信|寄送|發信|郵件|來信|回信|回覆|訊息|消息|寄出|送達)(?:的?(?:時間|日期))?$/)
  if (!notice) return false
  const rest=line.slice(change.index+change[0].length).trim()
  
  const object=rest.replace(/^(?:(?:我|本人)的?|[這那][場次個]|今天的)\s*/,'')
  if (delayed.test(rest) || topics.some(([,pattern])=>object.search(pattern)===0)) return false
  
  if (/(?:時間|日期)$/.test(subject) || asksSendTime(rest)) return true
  
  const actor=subject.slice(0,notice.index)
  if (/該|應當|要不要|建議|推薦|如何|怎麼|能不能|可不可以|(?:我|本人)(?:要|先|再|直接|主動)?$/.test(actor)) return false
  return /^(?:延後|延期|推遲)$/.test(change[0]) || /寄出|發出|送達|寄送|發送/.test(rest)
}


function asksOwnChange(text) {
  if (!delayed.test(text)) return false
  let asked=false
  const decision=text.split(/[，,]/).filter(line=>{
    if (asked && noticeChange(line)) return false
    if (chooseDay.test(line) || /哪一?[天日]|幾號|[選挑擇]\s*(?:[一1]|哪個\s*$)/.test(line)) asked=true
    return true
  }).join('，')
  return delayed.test(decision) && !otherEvent(decision.replace(/^[^我你妳您他她]*/,''),true)
}


function separateDates(lead,tail) {
  if (otherEvent(tail.replace(timedOther,''))) return true
  if (undecided.test(lead)) return false
  const [first,second]=tail.matchAll(dateToken)
  if (!second) return false
  const join=tail.slice(first[0].length,second.index).replace(/[日號\s]/g,'')
  if (!dateJoin.test(join)) return false
  const rest=tail.slice(second.index+second[0].length)
  const count=choiceCount(rest,true)
  
  if (count===3 || asksOwnChange(rest)) return false
  
  if (count===2) return delayed.test(lead) || (self.test(lead) && namedTopics(lead).length===1)
  return delayed.test(lead) && /^[、和與跟及]$/.test(join) && /[你妳您][^我，,]{0,8}(?:選|挑)/.test(rest)
}

const whichDate=/哪(?:一|幾)?(?:天|日|個|時候)|幾號/

const conflictDate=new RegExp('(?:'+dateToken.source+')[日號]?','g')


function choiceTail(head,tail) {
  if (!head.length) return tail
  let local=tail
  for (const [name,pattern] of topics) {
    if (head.includes(name)) continue
    const at=local.search(pattern)
    if (at>=0) local=local.slice(0,at)
  }
  if (local===tail) return tail
  const wording=local.replace(dateToken,' ')
  const question=wording.match(whichDate)
  if (choiceCount(wording,true) && (question || /[選挑擇]/.test(wording))) return local
  if (!question) return ''
  
  const after=wording.slice(question.index+question[0].length)
  const condition=/[，,]|以免|避免|避開|錯開|撞|衝突|卡到|耽誤|不(?:會)?影響|配合|兼顧/
  if (namedTopics(wording).length || condition.test(after)) return local
  
  const link=local.slice(local.search(whichDate)).replace(/\s/g,'').replace(conflictDate,'')
  const linked=/[跟與和同](?:[我你妳您他她]們?|的|那天|當天|今天|早上|上午|中午|下午|晚上){0,6}$/.test(link)
  const next=tail.slice(local.length).split(/[，,]/,1)[0]
  return linked && /撞|衝突|重疊|同一天|同一時段/.test(next) ? local : ''
}


function choiceStart(sentence) {
  if (!whichDate.test(sentence) && !(/[選挑擇]/.test(sentence) && choiceCount(sentence.replace(dateToken,' ')))) return -1
  const dates=[...sentence.matchAll(dateToken)]
  for (let i=1;i<dates.length;i++) {
    const prev=dates[i-1], d=dates[i]
    const join=sentence.slice(prev.index+prev[0].length,d.index)
    if (!dateJoin.test(join)) continue
    const lead=sentence.slice(0,prev.index)
    const start=Math.max(lead.lastIndexOf('，'),lead.lastIndexOf(','))+1
    const clause=lead.slice(start)
    const tail=choiceTail(namedTopics(clause),sentence.slice(d.index))
    if (!tail) continue
    if (/^[日號\s]*[，,]\s*$/.test(join) && separateDates(clause,tail)) continue
    return start
  }
  return -1
}


function statementClauses(sentence) {
  const asked=/[?？]$/.test(sentence)
  const choice=asked ? choiceStart(sentence) : -1
  const before=choice<0 ? sentence : sentence.slice(0,choice)
  const clauses=before.split(/[，,]/u).map(s=>s.trim()).filter(Boolean).flatMap(line=>{
    
    line=line.replace(timedOther,'')
    const parts=line.split(/(?<!\s)\s+(?=(?:那|換|至於)?(?:你|妳|您))/u)
    return asked && parts.length>1 && dateSupplement(parts[0]) ? [line] : parts
  })
  if (!asked) return clauses.filter(s=>!asksCorrection(s))
  if (choice>=0) clauses.push(sentence.slice(choice))
  const question=clauses.findIndex((s,i)=>{
    if (choice>=0 && i===clauses.length-1) return true
    
    if (asksCorrection(s)) return true
    if (/^[你妳您]/.test(s) && correction.test(s) && !indirect.test(s)) return false
    if (/^(?:那|換|至於|請問)?[你妳您]|^(?:為什麼|怎麼|還有什麼)/.test(s)) return true
    return i>0 && !self.test(s) && /[你妳您]/.test(s)
  })
  const end=question<0 ? clauses.length-1 : question
  const prefix=clauses.slice(0,end)
  if (!prefix.length || clauses.slice(0,end+1).some(s=>/^(?:還是|或)/.test(s) && s.search(dateToken)!==-1)) return []
  if (question>=0) return prefix
  
  const head=namedTopics(prefix.join('，')), tail=namedTopics(clauses[end])
  return head.length && tail.some(k=>!head.includes(k)) ? prefix : []
}


function directStatements(text) {
  const statements=[]
  let other=false
  for (const sentence of outsideQuotes(text).split(/(?<=[？?])|[。！!；;\r\n]/u)) {
    for (const line of statementClauses(sentence)) {
      const subject=line.replace(transition,'').trim()
      if (another.test(subject)) {
        other=true
        
        if (/^[你妳您]/.test(subject) && correction.test(subject) && !indirect.test(line)) statements.push(line)
        if (indirect.test(line.replace(another,'')) || /說|提到|表示/.test(subject)) break
        continue
      }
      if (indirect.test(line)) break
      if (self.test(subject)) other=false
      if (!other) statements.push(line)
    }
  }
  return statements
}


function currentStatements(statements) {
  const clauses=statements.map(line=>({line,active:line}))
  for (let i=0;i<statements.length;i++) {
    const line=statements[i], next=statements[i+1] ?? ''
    const dated=line.search(dateToken)!==-1 || uncertainTime.test(line)
    const followedByDate=next.search(dateToken)!==-1 && dateSupplement(next)
    if (!former.test(line) || !(dated || /日期|時間|日子/.test(line) || followedByDate)) continue
    clauses[i].active=''
    if (/^(?:現在|後來|最後|新的?(?:日期|時間)|確定)/.test(next) && !namedTopics(next).length && next.search(dateToken)!==-1) {
      clauses[i].active=line.replace(dateToken,'')
    } else if (!dated && followedByDate) {
      i++
      clauses[i].active=''
    }
  }
  return clauses
}


function namedTopics(text) {
  return topics.filter(([,re])=>re.test(text)).map(([k])=>k)
}


function dateSupplement(line) {
  const rest=line.replace(transition,'').trim()
  if (/^(?:(?:新的?)?(?:日期|時間)|定在|改成)/.test(rest)) return true
  if (pendingTime.test(rest) && /^(?:呢|了)?$/.test(rest.replace(pendingTime,''))) return true
  if (/^再說(?:呢|了)?$/.test(rest)) return true
  
  const withoutDates=rest.replace(dateToken,'').replace(/(?:新的?)?(?:日期|時間|日子|哪一天|哪天|幾號)/g,'')
  if (rest===withoutDates) return false
  
  const remainder=withoutDates.replace(/或許|或者/g,'').replace(undecidedWords,'')
  return !remainder.replace(/還是|還有|另有|另外|上午|下午|晚上|那天|這?兩天|可以|這個|[是在到日號也行有都跟和與呢了、\s]/g,'')
}


function topicDates(clauses,scheduled,at) {
  const parts=new Map()
  let focus=scheduled.size===1 ? scheduled.values().next().value : null
  for (const {line,active} of clauses) {
    const named=namedTopics(line)
    if (named.length) {
      focus=named.length===1 ? named[0] : null
      if (!focus) continue
      const subject=line.replace(transition,'').trim()
      const [,pattern]=topics.find(([k])=>k===focus)
      
      if (!self.test(subject) && subject.search(pattern)!==0 && !dateSupplement(subject.replace(pattern,''))) {
        focus=null
        continue
      }
    } else if (!dateSupplement(line.replace(/^我(?:的)?/,''))) continue
    if (!focus || !active) continue
    if (!parts.has(focus)) parts.set(focus,[])
    parts.get(focus).push(active)
  }
  return new Map([...parts].map(([k,lines])=>[k,statedDate(lines.join('，'),at)]))
}


function eventChanges(statements,open) {
  const edits=new Map()
  let focus=[...open.keys()]
  for (const line of statements) {
    const named=namedTopics(line)
    if (named.length) focus=named
    const closed=denied.test(line) || resolved.test(line.replace(/還沒(?:有)?(?:解決|修好|考完|面試完)/g,''))
    if (closed || delayed.test(line)) {
      const target=closed ? null : changeTarget(line)
      if (target===undefined) continue
      for (const k of focus) {
        if (edits.get(k)===null) continue
        edits.set(k,closed || focus.length===1 ? target : [])
      }
    } else if (focus.length===1 && !former.test(line) && (named.length || dateSupplement(line))) {
      const parts=edits.get(focus[0])
      if (parts?.length) parts.push(line)
    }
  }
  return edits
}


export function consolidate(entries,now) {
  const days=new Map(), open=new Map(), seen=new Set(), scheduled=new Set()
  
  function forget(k) {
    open.delete(k)
    scheduled.delete(k)
    for (const d of days.values()) {
      d.topics=d.topics.filter(x=>x!==k)
      delete d.support[k]
    }
  }
  for (const e of entries.filter(x=>x.at<=now && now-x.at<=span).sort((a,b)=>a.at-b.at)) {
    const text=clean(e.heard), at=e.at, key=at+'|'+text
    if (!text || seen.has(key)) continue
    seen.add(key)
    const dateKey=date(at)
    if (!days.has(dateKey)) days.set(dateKey,{at,pairs:0,topics:[],support:{}})
    const part=days.get(dateKey)
    part.at=at
    if (e.reply) part.pairs++
    
    
    const statements=directStatements(text).map(line=>line.replace(keepSchedule,'維持'))
    if (privateText.test(text) || stop.test(text) || politeStop.test(text) || statements.some(s=>correction.test(s))) {
      open.clear()
      scheduled.clear()
      for (const d of days.values()) { d.topics=[]; d.support={} }
      continue
    }
    const edits=eventChanges(statements,open)
    const clauses=currentStatements(statements)
    const dates=topicDates(clauses,scheduled,at)
    for (const [k,parts] of edits) {
      const due=open.has(k) && parts?.length && statedDate(parts.join('，'),at)
      forget(k)
      if (due && due>=at) {
        open.set(k,{topic:k,at,due})
        scheduled.add(k)
      }
    }
    
    let pending=false
    for (const [k,due] of dates) {
      if (due!==0 || edits.has(k)) continue
      if (edits.size && !statements.some(line=>self.test(line.replace(transition,'')) && namedTopics(line).includes(k))) continue
      forget(k)
      pending=true
    }
    
    const current=clauses.map(c=>c.active).filter(Boolean)
    const direct=current.join('，')
    if (pending || edits.size || delayed.test(direct) || !self.test(direct)) continue
    const matched=namedTopics(direct)
    const stated=matched.length===1 ? dates.get(matched[0]) ?? null : null
    
    const due=stated ?? statedDate(direct,at) ?? dueDate(direct,at)
    if (due!==null) {
      const previous=matched.length===1 && open.get(matched[0])
      
      if (previous && due && scheduled.has(previous.topic) && /維持|照舊|照原定/.test(direct) &&
          date(previous.due)===date(due)) continue
      if (stated===null && due && previous && issue.test(direct) && !future.test(direct) && at<previous.due+14*day) {
        const support=previous.confirmed ?? [previous.at]
        if (date(support.at(-1))!==dateKey) previous.confirmed=[...support,at].slice(-30)
        continue
      }
      
      for (const k of matched) {
        forget(k)
      }
      if (matched.length!==1) continue
      if (!due || due<at) continue
      open.set(matched[0],{topic:matched[0],at,due})
      if (stated || future.test(direct) || direct.match(dateToken)) scheduled.add(matched[0])
    } else if (e.reply && current.length===statements.length) {
      part.topics=distinct([...part.topics,...matched])
      for (const k of matched) part.support[k]=at
    }
  }
  return {days:[...days.values()].filter(x=>x.pairs>0).slice(-30).reverse(),
    open:[...open.values()].filter(x=>now<x.due+14*day).sort((a,b)=>b.at-a.at).slice(0,8)}
}


export function rankEpisode(state,said,now,visible='',skip=()=>false) {
  const cue=clean(said).replace(keepSchedule,'維持'), shown=toTw(String(visible ?? ''))
  if (!cue || privateText.test(cue) || indirect.test(cue) || stop.test(cue) || politeStop.test(cue) || correction.test(cue) || resolved.test(cue) || denied.test(cue) || delayed.test(cue)) return
  
  if (statedDate(cue,now)===0) return
  const labels=new Map(topics.map(([name,direct,related])=>[name,direct.test(cue)?0:related.test(cue)?1:Infinity]))
  
  const adjacent=new Set()
  for (const d of state.days) {
    if (d.topics.some(k=>labels.get(k)<=1)) for (const k of d.topics) adjacent.add(k)
  }
  const candidates=[]
  for (const [topic,re] of topics) {
    if (re.test(shown) || shown.includes(topic)) continue
    const event=state.open.find(x=>x.topic===topic)
    const days=state.days.filter(x=>x.topics.includes(topic))
    const at=event?.at ?? days[0]?.support?.[topic]
    if (!at || now-at<6*3600000 || now-at>span || skip(topic,at)) continue
    const hops=Math.min(labels.get(topic),adjacent.has(topic)?2:Infinity)
    if (event && (now<event.due || now-event.due>=14*day)) continue
    if (!event && !Number.isFinite(hops)) continue
    if (event && !Number.isFinite(hops) && (now-event.due>2*day || state.open.length!==1)) continue
    
    const contacts=event?(event.confirmed ?? [at]):days.map(d=>d.support[topic])
    const support=contacts.length, confidence=(support+1)/(support+2)
    const activation=Math.log1p(contacts.reduce((a,d)=>a+Math.pow(1+(now-d)/day,-.5),0))/Math.log(31)
    const importance=.4*Number(Boolean(event))+.35*confidence+.25*Math.min(1,Math.log1p(support)/Math.log(6))
    const recency=2**(-(now-at)/day/(event?14:30))
    const relation=[1,.8,.5][hops] ?? .25
    const score=.35*relation+.25*importance+.15*activation+.15*recency+.1*Number(Boolean(event))
    candidates.push({topic,at,hops,support,score,pending:Boolean(event)})
  }
  return candidates.sort((a,b)=>b.score-a.score || b.at-a.at)[0]
}
