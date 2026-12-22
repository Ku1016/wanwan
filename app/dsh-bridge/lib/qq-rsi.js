
import { toTw } from './tw.js'
import { QUOTE_HEAD } from './fix-focus.js'
import { otherAddress, otherWanwan } from './group-focus.js'
import { QUOTE_LIMIT } from './paths.js'
import { excludedQQ, isAiName, looksAi } from './ai-names.js'


const body = text => toTw(String(text ?? '').replace(QUOTE_HEAD,'').trim())

const chars = s => body(s).replace(/[\s\p{P}\p{S}]/gu,'')

export const styleLength = s => [...chars(s)].length

export const question = s => /[?？]|[嗎呢]|什麼|哪裡|怎麼|幾點|為何|誰/u.test(body(s))

const middle = a => a.sort((x,y)=>x-y)[Math.floor((a.length-1)/2)] ?? 0


export function rhythm(pool, words) {
  const people = new Map(), ask = question(words)
  for (const p of pool) {
    if (question(p.cue)!==ask) continue
    if (!people.has(p.uid)) people.set(p.uid,[])
    people.get(p.uid).push(styleLength(p.style))
  }
  return {人數:people.size,節奏:people.size>=3 ? middle([...people.values()].map(middle)) : 0}
}


function objection(text) {
  const s=chars(text)
  if (/你(?:又)?(?:回錯人|認錯人|搞錯人|接錯話)|不是在問你|沒在跟你說|不是跟你說|說給[他她]聽的/.test(s)) return '對象'
  if (/你(?:又)?(?:看錯圖|看的是舊圖|認錯圖)|圖看錯了/.test(s)) return '圖片'
  if (/答非所問|說錯了|理解錯了|不是這個意思|我沒那麼說/.test(s)) return '答意'
  return ''
}


function terms(text) {
  return new Set([...body(text).replace(/^(?:這就|這也|這|那就|那)?(?:說明|表示|所以|就是)|直接|其實|應該|可能|大概|真的|感覺|然後|好像|還是|哈哈|笑死/gu,' ').matchAll(/(?=([\p{Script=Han}]{2}))/gu)].map(m=>m[1])
    .filter(t=>!/^[我你他她它的們一是有沒不這那了吧啊啦喔嗎呢哈呵嘻嘿笑死也就要都很真個]+$/u.test(t)))
}


export function develops(a,b,c) {
  const before=terms(a), second=terms(b), third=terms(c)
  const added=chars(c).replace(/真好笑|好好笑|笑死|[哈呵嘻嘿啊啦喔]/gu,'')
  return !objection(b) && !objection(c) && !/(?:說錯|不對|才不是|別再|瞎說|錯了)/.test(body(c)) &&
    [...added].some(ch=>!chars(b).includes(ch)) && new Set(added).size>=3 &&
    [...third].some(t=>second.has(t)&&!before.has(t)) &&
    [...third].some(t=>!second.has(t)&&!before.has(t)&&[...t].some(ch=>!chars(b).includes(ch)&&!/[啊啦嗎呢哈哈呵嘻嘿喔]/.test(ch)))
}


function pickedUp(pool,links,witnesses) {
  const replies=new Map(), result=new Set()
  for(const p of pool) {
    const {source,reply}=links.get(p)
    if(source && !witnesses?.has(p))replies.set(reply,p)
  }
  for(const p of pool) {
    const {source,reply}=links.get(p), prior=replies.get(source)
    if(!prior)continue
    const dt=Date.parse(reply.at)-Date.parse(source.at)
    if(dt>0 && dt<=600000 && takesUp(prior.cue,prior.style,p.style)) result.add(prior)
  }
  return result
}


function botIds(here,excluded) {
  const names=new Map(),bots=new Set(excluded)
  for(const {bot,mine,uid,speaker} of here) {
    if(!uid)continue
    if(!names.has(speaker))names.set(speaker,!speaker||/^(有人|你|undefined|null)$/.test(speaker)||isAiName(speaker)||looksAi(speaker))
    if(bot||mine||names.get(speaker))bots.add(uid)
  }
  return bots
}


function herReference(row) {
  return !row.to || (row.to.re === 'self' && (!row.to.at || row.to.at.every(k=>k==='self')))
}


function directed(row, text) {
  if (row.to) return herReference(row) || (!row.to.re && row.to.at?.length===1 && row.to.at[0]==='self')
  return QUOTE_HEAD.exec(row.text)?.[1] === '你' || /^[@＠]你\s/u.test(text)
}


function attributed(rows,room,before,excluded) {
  const mine=new Map(), byNo=new Map(), events=new Map()
  const here=rows.filter(r=>r.room===room&&Date.parse(r.at)<before&&!r.voice)
  const bots=botIds(here,excluded)
  const feedback=new Map()
  const human=r=>r?.uid&&!bots.has(r.uid)&&!r.quotedAccount
  for(const r of here) {
    if(r.no)byNo.set(String(r.no),byNo.has(String(r.no))?null:r)
    if(r.mine) {
      if(r.elsewhere)continue
      const text=body(r.text)
      if(text)mine.set(text,mine.has(text)?null:r)
      const origin=byNo.get(String(r.replyNo || (!r.inferred && r.re?.no)))
      if(text && human(origin) && Date.parse(origin.at)<Date.parse(r.at) && (r.replyNo || r.re?.who===origin.speaker))
        feedback.set(r,{origin,quoted:false,people:new Set(),extended:new Set()})
      continue
    }
    if(!human(r) || !herReference(r))continue
    const head=QUOTE_HEAD.exec(r.text)
    if(head?.[1]!=='你'||!head[2])continue
    const answer=mine.get(toTw(head[2]))
    if(!answer)continue
    const dt=Date.parse(r.at)-Date.parse(answer.at)
    if(!(dt>0&&dt<=600000))continue
    const type=objection(r.text), result=feedback.get(answer)
    if(result)result.quoted=true
    if(type && events.get(answer)!=='對象')events.set(answer,type)
    if(!result || (events.has(answer) && events.get(answer)!=='接續'))continue
    
    if(!serious(answer.text) && !serious(body(r.text)) && !/那(?:個|是|才|就|[a-z ]{1,5})?叫|我是說|你搞錯/i.test(body(r.text)) &&
       takesUp(result.origin.text,answer.text,r.text)) {
      result.people.add(r.uid)
      result.extended.add(r)
      events.set(answer,'接續')
    }
  }
  return {events,feedback,bots}
}


export function humanReferences(rows,room,before) {
  const here=rows.filter(r=>r.room===room && Date.parse(r.at)<before && !r.voice)
  
  const verified=here.filter(r=>r.mine || (!r.viaSelf && !r.quotedAccount && (r.to || QUOTE_HEAD.exec(r.text)?.[1]!=='你')))
  const {bots,feedback,events}=attributed(verified,room,before,botIds(here,excludedQQ(here,room)))
  const joined=new Set()
  for(const [answer,result] of feedback) if(events.get(answer)==='接續') {
    for(const row of result.extended)joined.add(row)
  }
  const refs=[]
  for(const r of here) {
    if(!r.uid || r.bot || r.mine || r.viaSelf || r.quotedAccount || bots.has(r.uid) || !herReference(r))continue
    const head=QUOTE_HEAD.exec(r.text)
    if(head?.[1]!=='你' || !head[2])continue
    if (!r.to) refs.push({at:Date.parse(r.at),quote:toTw(head[2]),legacy:true})
    else refs.push({at:Date.parse(r.at),quote:toTw(head[2]),objection:objection(r.text),joined:joined.has(r)})
  }
  return refs
}


export function reactions(rows,room,before,excluded=excludedQQ(rows,room)) {
  return [...attributed(rows,room,before,excluded).events].map(([r,type])=>({at:Date.parse(r.at),type}))
}


function responseCounts(recent,events,feedback,before,focus) {
  let 多人接續=0, 新詞接續人數=0, 反駁未見引用=0, 當前接續=0, 當前接梗=0
  for (const answer of recent) {
    const outcome=feedback.get(answer)
    if(!outcome)continue
    if(!outcome.quoted && before-Date.parse(answer.at)>=600000 && patterns(answer.text).includes('反駁'))反駁未見引用++
    if(events.get(answer)!=='接續')continue
    新詞接續人數+=outcome.people.size
    if(outcome.people.size>=2)多人接續++
    if(!focus?.id || focus.cut || focus.address)continue
    for(const r of outcome.extended) {
      if(String(r.no)===focus.id && r.speaker===focus.speaker && r.text===focus.text && Date.parse(r.at)>=before-120000) {
        當前接續=1
        if(playful(answer.text))當前接梗=1
      }
    }
  }
  return {多人接續,新詞接續人數,反駁未見引用,當前接續,當前接梗}
}


function patterns(text, sample = false) {
  const s=body(text), plain=chars(s), out=[]
  
  if(s.includes('典中典'))out.push('慣用典中典')
  if(/是吧[\s\p{P}\p{S}]*$/u.test(s))out.push('慣用是吧')
  if(plain.length>=2)out.push('頭'+plain.slice(0,2))
  if(/[吧啦呢啊喔耶欸嘛哦呀]$/u.test(plain))out.push('尾'+plain.at(-1))
  
  if(/[（(][？?！!…]*$/u.test(s) && !(sample && /[（(]$/u.test(s)))out.push('括號')
  if(/^(?:誰說|我才沒|我又沒|我哪有|哪有這|才不是|才沒有|我又不是|我才不是)/u.test(plain))out.push('反駁')
  if(/^(?:不然呢|不然還能|難道.{1,18}[嗎呢]|這不就是.+嗎|(?:那)?你不覺得.+嗎)|是吧$/u.test(plain))out.push('反問')
  return out
}


function repeatedFrames(recent) {
  const ends=new Map()
  for(const r of recent) {
    const text=body(r.text)
    if(/（轉發|（傳了|\[|https?:|[@＠]/u.test(text))continue
    for(const part of text.match(/[\p{Script=Han}]{3,}[吧啦啊喔耶欸嘛哦呀呢](?=$|[\s\p{P}\p{S}])/gu)??[]) {
      for(let n=4;n<=Math.min(8,part.length);n++) {
        const tail=part.slice(-n)
        if(!ends.has(tail))ends.set(tail,new Map())
        ends.get(tail).set(r,part)
      }
    }
  }
  const repeated=[...ends.keys()].filter(k=>new Set(ends.get(k).values()).size>=2)
  return repeated.filter(k=>!repeated.some(other=>other!==k&&other.endsWith(k)))
    .sort((a,b)=>ends.get(b).size-ends.get(a).size||b.length-a.length)
}


function recentPatterns(rows,room,before) {
  const recent=[]
  for(let i=rows.length-1;i>=0&&recent.length<8;i--) {
    const r=rows[i]
    if(r.room===room&&r.mine&&!r.voice&&Date.parse(r.at)<before&&!/^\[(?:表情包|圖片|語音)/u.test(r.text)&&chars(r.text))recent.unshift(r)
  }
  const counts=new Map()
  for(const r of recent)for(const k of patterns(r.text))counts.set(k,(counts.get(k)??0)+1)
  return {recent,counts,frames:repeatedFrames(recent)}
}


export function qqUsed(rows,room,used,before=Date.now()) {
  const {counts,frames}=recentPatterns(rows,room,before)
  const repeated=['典中典','是吧'].filter(k=>counts.get('慣用'+k)>=2)
  repeated.push(...frames)
  return repeated.length ? [...new Set([...repeated,...used])] : used
}


export const quotedRetort = text => /[「」『』“”‘’"']|^\s*>|[（(]回[覆复] /mu.test(text)


export function repeatedRetorts(rows,room,before=Date.now(),from=0,batchIds=new Set()) {
  const recent=[]
  const heard=[]
  for (const r of rows) {
    if (r.room!==room) continue
    if (!r.mine && batchIds.has(r.no)) heard.push(chars(r.text))
    if (!r.mine || r.voice || r.elsewhere || quotedRetort(r.text) || /[＠@\[\]［］【】]|（傳了|（轉發|https?:/u.test(r.text)) continue
    const at=Date.parse(r.at)
    if (!(at<before && at>=before-1800000 && at>=from)) continue
    const text=chars(r.text)
    if (/是不是[啊呀啦嘛吧呢喔哦欸]?$/.test(text)) recent.push({at,text})
  }
  const repeated=new Set()
  for (const {text,at} of recent) {
    if (!/^\p{Script=Han}{5,16}$/u.test(text)) continue
    const lead=text.slice(0,text.lastIndexOf('是不是'))
    if (ROUTINE.test(lead) || /^(.{1,4})\1+$/u.test(lead)) continue
    if (recent.some(other=>Math.abs(other.at-at)>=15000 && other.text.endsWith(text))) repeated.add(text)
  }
  return [...repeated].filter(s=>!heard.some(t=>t.includes(s)))
}


export function adaptQQ(pool,{rows,room,before,words,links,stats,rsi,rotation=new Map(),focus,witnesses,excluded=excludedQQ(rows,room)}) {
  const {recent,counts,frames}=recentPatterns(rows,room,before)
  const {events,feedback,bots}=attributed(rows,room,before,excluded)
  const response=responseCounts(recent,events,feedback,before,focus)
  const pending=recent.filter(r=>events.has(r)&&events.get(r)!=='接續').map(r=>chars(r.text))
  stats.反問反駁=0
  stats.口頭禪避重=0
  stats.句型避重=0
  const checked=pool.filter(p=>{
    const repeated=patterns(p.style,true).filter(k=>counts.get(k)>=2)
    const sameFrame=frames.some(k=>body(p.style).includes(k))
    if(sameFrame)stats.句型避重++
    if(repeated.some(k=>k.startsWith('慣用')))stats.口頭禪避重++
    if(repeated.includes('反問')||repeated.includes('反駁'))stats.反問反駁++
    return !sameFrame&&!repeated.length&&!pending.some(s=>s.includes(chars(p.style)))
  })
  
  const continued=pickedUp(checked,links,witnesses)
  const clean=checked.filter(p=>!witnesses?.has(p))
  const metrics=rhythm(clean,words)
  const eligible=clean.filter(p=>rotation.get(p)!=='略過')
  stats.輪替避重=clean.length-eligible.length
  stats.避開重複=pool.filter(p=>!witnesses?.has(p)).length-eligible.length
  stats.接續候選=continued.size
  stats.接續優先=0
  rsi.metrics={...metrics,...response,輪替避重:stats.輪替避重,反問反駁:stats.反問反駁,避開重複:stats.避開重複,待核:pending.length,被接續:recent.filter(r=>events.get(r)==='接續').length}
  rsi.first=null
  rsi.promoted=null
  rsi.promotedLine=''
  rsi.selected=new Set()
  const distance=p=>Math.abs(styleLength(p.style)-metrics.節奏)
  
  const order=p=>Number(rotation.get(p)==='延後')
  eligible.sort((a,b)=>order(a)-order(b) || (metrics.節奏 ? distance(a)-distance(b) : 0))
  const single=playful(words)
  
  const continuedHere=response.當前接梗 && !serious(body(words)) && !question(words)
  const chain=!single && (continuedHere || buildsOn(rows,room,before,focus,words,excluded))
  const relay=!single && !chain && repeatEvidence(rows,room,before,focus,bots)?.relay
  const role=!single && !chain && !relay && roleScene(rows,room,before,focus,words,feedback,bots)
  const hint=single || (chain || role || relay?'玩梗':'')
  rsi.metrics.接力線索=stats.接力線索=Number(!!relay)
  rsi.metrics.角色互動=stats.角色互動=Number(role)
  rsi.metrics.多輪接梗=stats.多輪接梗=Number(chain)
  rsi.metrics.句型避重=stats.句型避重
  stats.玩梗線索=Number(hint==='玩梗')
  rsi.metrics.玩梗線索=stats.玩梗線索
  rsi.metrics.口頭禪避重=stats.口頭禪避重
  stats.擬人線索=Number(hint==='擬人')
  rsi.metrics.整批節奏=stats.整批節奏 ?? 0
  stats.倒置線索=Number(hint==='倒置')
  stats.換義線索=Number(hint==='換義')
  rsi.metrics.擬人線索=stats.擬人線索
  rsi.metrics.倒置線索=stats.倒置線索
  rsi.metrics.換義線索=stats.換義線索
  if(hint) {
    
    
    const options=eligible.filter(p=>continued.has(p)&&!serious(p.cue)&&!serious(p.style)&&
      (!(role||relay)||order(p)===order(eligible[0])))
    const first=options.find(p=>order(p)===order(options[0]) && playful(p.style)) ?? options[0]
    if(first) {
      rsi.first=first
      eligible.splice(eligible.indexOf(first),1)
      eligible.unshift(first)
    }
  }
  
  const top=eligible[0], ask=question(words)
  if(!rsi.first && top && metrics.節奏 && question(top.cue)!==ask) {
    const limit=distance(top)+1
    const i=eligible.findIndex(p=>order(p)===order(top) && distance(p)<=limit && question(p.cue)===ask)
    if(i>0) {
      rsi.promoted=eligible[i]
      eligible.unshift(...eligible.splice(i,1))
    }
  }
  return eligible
}


function takesUp(a,b,c) {
  if (develops(a,b,c)) return true
  const original=body(b)
  const reordered=original.replace(/把([\p{Script=Han}]{1,3})([\p{Script=Han}])了/gu,'$2$1了')
  if(reordered!==original && develops(a,reordered,c))return true
  const next=body(c)
  const joined=next.replace(/([\p{Script=Han}])(?:完|了個|了次|個)([\p{Script=Han}])/gu,
    (s,v,n)=>reordered.includes(v+n)?v+n:s)
  return joined!==next && develops(a,reordered,joined)
}


const serious=s=>objection(s)||/認真|別鬧|正經|求助|求救|幫我(?:看|修|查)|怎麼修|怎麼辦|說錯|別開玩笑|不是這個意思/.test(s)


const ROUTINE=/^(?:收到|好的?|好嘞|可以|行|是的?|對的?|同意|了解|明白|知道了|沒問題|早安?|早上好|午安|晚安安?|[你您]們?好|大家好|嗨|哈[囉嘍]|謝謝?你?|感謝你?|辛苦了?|恭喜|在|到|晚晚?|汀晚|小晚子|阿晚|夜晚|笑死我?了?|[哎唉哈啊嘿呵嘻嗯喔哦欸呀嗚噗哇啦唷喲齁]+)[吧啊喔呀啦囉]?$/u
const URGENT=/請問|救命|救人|救我|搶救|幫忙|幫我|求幫|救急|快點|快快|趕快|快來|快回|急急|趕緊|拜託|不要|別再|錯了|不對|改掉|重複|複讀|好不好|可不可以|能不能|幹嘛|為啥|咋|在哪|在不在/u


export function repeatEvidence(rows,room,before,focus,bots) {
  if(!focus?.id || focus.cut || otherAddress(focus))return null
  const head=QUOTE_HEAD.exec(focus.text)
  if(head && head[1]!=='你')return null
  const text=head ? body(focus.text).replace(/^[@＠]你\s+/u,'') : body(focus.text)
  if(!/^\p{Script=Han}{1,60}$/u.test(text) || question(text) || serious(text) || URGENT.test(text))return null
  
  const tail=head && /^(\p{Script=Han})(?!\1)(\p{Script=Han})(?:\1\2){2,}\2+\1\2$/u.exec(text)
  if(head && !tail)return null
  const unit=tail ? tail[1]+tail[2] : /^(\p{Script=Han}{1,4}?)\1{2,}$/u.exec(text)?.[1]
  if(ROUTINE.test(text) || (unit && ROUTINE.test(unit)) || (!unit && [...text].length>8))return null
  bots??=botIds(rows.filter(x=>x.room===room && Date.parse(x.at)<before),excludedQQ(rows,room))
  const r=sceneTarget(rows,room,before,focus,bots)
  if(!r || (head && !herReference(r)))return null
  const people=new Set([r.uid]), ids=new Set([String(r.no)]), at=Date.parse(r.at)
  if(tail || [...text].length<=8)for(const x of rows) {
    if(x.room!==room || !x.no || !x.uid || bots.has(x.uid) || x.mine || x.bot || x.voice || x.elsewhere ||
      x.quotedAccount || x.files?.length || !(Date.parse(x.at)<at && Date.parse(x.at)>=at-120000) ||
      ids.has(String(x.no)))continue
    if(tail) {
      if(x.uid===r.uid || otherWanwan(x))continue
      const s=body(x.text)
      if(!directed(x,s))continue
      const words=s.replace(/^[@＠]你\s+/u,'')
      if(!/[@＠\[［]|（轉發|（傳了|https?:/u.test(words) && words.split(unit).length>=3)
        return {word:unit,relay:false}
      continue
    }
    if(toTw(String(x.text).trim())!==text)continue
    ids.add(String(x.no))
    people.add(x.uid)
  }
  if(tail)return null
  return unit || ids.size>=3 ? {word:unit??text, relay:people.size>=3} : null
}


function sceneTarget(rows,room,before,focus,bots) {
  if(!focus?.id || focus.cut || otherWanwan(focus))return null
  const matches=rows.filter(r=>r.room===room && String(r.no)===focus.id)
  const r=matches[0], at=Date.parse(r?.at)
  if(matches.length!==1 || !r.uid || bots.has(r.uid) || r.mine || r.voice || r.elsewhere || r.quotedAccount ||
    r.speaker!==focus.speaker || r.text!==focus.text || !(at<before && at>=before-120000) ||
    r.files?.length || /（轉發|（傳了|，那則有 \d+ 個圖或檔|\[|https?:/u.test(r.text))return null
  return r
}


function roleScene(rows,room,before,focus,words,feedback,bots) {
  const s=body(words)
  if(!focus?.selected || s.length>60 || serious(s) || question(s) || /不|沒|別|未|勿|受傷|被迫|自衛|救命|警方|警察/u.test(s))return false
  if(!/^\p{Script=Han}{1,8}(?:使用|使出|發動|放出)了?(?:必殺技|(?:瘋狂|無敵|超級|連環|絕對|終極|魔法|無限)(?:連擊|亂抓|衝擊波|防禦|護盾|飛踢|頭槌|拳|斬))[！!。]*$/u.test(s))return false
  const r=sceneTarget(rows,room,before,focus,bots)
  if(!r)return false
  const head=QUOTE_HEAD.exec(r.text)
  if(!head?.[2] || head[2].length>QUOTE_LIMIT || head[2].endsWith('…') || head[1]==='你' || head[1]===r.speaker)return false
  const cue=toTw(head[2])
  if(!/^(?:我?想看你們(?:倆|兩個)?(?:來場)?|你們(?:倆|兩個)?來一?場)(?:打架|比劃|對決|決鬥|單挑)[吧呀啊啦]?[！!。]*$/u.test(cue))return false
  const turn=r.text.slice(head[0].length).trim()
  if(toTw(turn.replace(/^[@＠](\S+)\s+/u,(tag,name)=>name===head[1]?'':tag).trim())!==s)return false
  const at=Date.parse(r.at)
  const prior=rows.filter(x=>x.room===room && x.speaker===head[1] && Date.parse(x.at)<at && Date.parse(x.at)>=at-120000)
  if(new Set(prior.map(x=>x.uid)).size!==1)return false
  
  const matches=prior.filter(x=>String(x.text).replace(QUOTE_HEAD,'').trim().replace(/^(?:[@＠]\S+\s+)+/u,'').replace(/\s+/gu,' ')===head[2])
  const q=matches[0]
  if(matches.length!==1 || !q.no || !q.uid || q.uid===r.uid || bots.has(q.uid) || q.mine || q.elsewhere || q.voice ||
    q.quotedAccount || q.files?.length || otherWanwan(q) || /（轉發|（傳了|，那則有 \d+ 個圖或檔/u.test(q.text) ||
    rows.filter(x=>x.room===room && String(x.no)===String(q.no)).length!==1)return false
  const original=q.text.replace(QUOTE_HEAD,'').trim()
  if(original.replace(/^[@＠]你\s+/u,'').replace(/\s+/gu,' ')!==head[2])return false
  if(!directed(q,original))return false
  for(const [reply,{origin}] of feedback) {
    if(origin===q && Date.parse(reply.at)<at && !reply.inferred)return true
  }
  return false
}


function buildsOn(rows,room,before,focus,words,excluded) {
  if(!focus?.id || focus.cut)return false
  const s=body(words)
  if(!s || question(s) || serious(s) || s.length>60)return false
  const target=rows.filter(r=>r.room===room&&String(r.no)===focus.id)
  const r=target[0], at=Date.parse(r?.at)
  if(target.length!==1||!r.uid||excluded.has(r.uid)||r.bot||r.voice||r.mine||r.quotedAccount||r.elsewhere||r.speaker!==focus.speaker||
    r.text!==focus.text||!(at<before&&at>=before-120000))return false
  const earlier=rows.filter(x=>x.room===room&&!excluded.has(x.uid)&&!x.bot&&!x.voice&&!x.quotedAccount&&!x.elsewhere&&(x.mine||x.uid)&&
    Date.parse(x.at)<at&&Date.parse(x.at)>=at-120000).slice(-16)
    .map(x=>({who:x.mine?'你':x.uid,text:body(x.text)}))
    .filter(x=>x.text.length<=60&&!/（轉發|（傳了|\[|https?:/u.test(x.text))
  
  const claim=/^(?:那|所以)?你(?:就|才|根本|明明)是(?:一隻|個)?(\p{Script=Han})\1[呀啊啦嘛欸！!。]*$/u.exec(s)
  const quoted=QUOTE_HEAD.exec(r.text)
  if(claim && herReference(r) && quoted?.[1]==='你' && /^我(?:就|明明|才)?是/u.test(quoted[2]??'')) {
    const own=earlier.filter(l=>l.who==='你')
    const names=own.filter(l=>l.text===toTw(quoted[2]))
    if(names.length===1 && own.slice(0,own.indexOf(names[0])+1).some(l=>
      !serious(l.text) && /不是(?:哪|一|什麼)?(?:隻|個)?(\p{Script=Han})/u.exec(l.text)?.[1]===claim[1]))return true
  }
  
  const repeat=/^(\p{Script=Han}{2,4})就\1[唄吧啊啦，,。 ]+(\p{Script=Han})都\2了[欸呀啊啦！!。]*$/u.exec(s)
  if(repeat && earlier.some(l=>l.who!==r.uid&&!serious(l.text)&&l.text.includes(repeat[1])&&l.text.includes(repeat[2])))return true
  const unit=/(?:才|更|最).{0,10}(?:裝|放|頂|抵|塞|坐|吃)(?:[兩二三四五六七八九十百千萬]+|[2-9]\d*)([\p{Script=Han}])/u.exec(s)?.[1]
  const exaggerates=/(?:過分|誇張|離譜|太狠).{0,10}(?:又不是|也不是|當我是)/u.test(s)
  if(!unit&&!exaggerates)return false
  for(const [i,mid] of earlier.entries()) {
    const next=/(?:換|改成|升級成|乾脆(?:直接)?(?:拿|用|上)|直接(?:拿|用|上))(?:成|一?個|一?台|一?輛)?([\p{Script=Han}]{1,4}?)(?=算了|好了|吧|啦|啊|[，,。！!\s]|$)/u.exec(mid.text)?.[1]
    if(!next||!s.includes(next)||serious(mid.text)||question(mid.text))continue
    for(const first of earlier.slice(0,i)) {
      if(first.who===mid.who&&mid.who===r.uid || serious(first.text))continue
      
      if(unit&&unit!==next&&first.text.includes(unit))return true
      if(exaggerates&&
        /(?:拿|換|用|捧|端|裝|改成|升級成)/u.test(first.text)&&!first.text.includes(next))return true
    }
  }
  return false
}


function playful(words) {
  const s=body(words)
  if (serious(s)) return ''
  if (/哈哈|笑死|笑爛|整活|玩梗|繃不住|好好笑/u.test(s)) return '笑語'
  
  if (/(\p{Script=Han})(\p{Script=Han})\1的什麼[，, ]+(?:傲嬌|嘴硬|委屈|溫柔|暴躁|害羞|叛逆|焦慮|快樂|孤獨|社恐|心虛)\2[?？]$/u.test(s)) return '換義'
  
  const setup = /(?:討厭[\s，、！!]*){3}/u.exec(s)
  if (setup && s.includes('笨蛋') && (s.slice(setup.index + setup[0].length).match(/(?<!不|沒)喜歡/gu)?.length ?? 0) >= 2) return '玩梗'
  if (question(s)) return ''
  if (/典中典|人類的本質(?:就)?是複讀|這也太抽象了|蚌埠住了|笑不活了/u.test(s)) return '玩梗'
  if (/不是我(?:在)?([\p{Script=Han}])([\p{Script=Han}]{1,5})[，,。 ]*(?:而?是)\2(?:在)?\1我/u.test(s)) return '倒置'
  return /(?:奶茶|水杯|茶杯|飲料|咖啡|冰箱|鬧鐘|鍵盤|電腦|手機|被窩|被子|枕頭|床|滑鼠|充電器|耳機|錢包|作業|腦子|太陽|月亮|網速|網路|空調|伺服器)(?:它|又|也|都|還|自己|竟然|已經|今天|居然|直接|開始|在|要|去|偷偷|把我){0,4}(?:替[我你]背鍋|認我做主|表示很無辜|申請加班費|辭職|罷工|請假|綁架|報警|成精|跑路|離家出走|抗議|退休|(?:上班)?打卡|討薪)/u.test(s)?'擬人':''
}


export function replyLinks(rows,room,lines,now) {
  const facts=[]
  for (const l of lines) {
    if (!l.id||!l.called||l.cut||!QUOTE_HEAD.test(l.text)) continue
    const matches=rows.filter(r=>r.room===room && String(r.no)===l.id)
    const r=matches[0],at=Date.parse(r?.at)
    if(matches.length!==1||!r.called||r.mine||r.quotedAccount||!herReference(r)||r.voice||r.speaker!==l.speaker||r.text!==l.text||!(at<=now&&at>now-600000))continue
    const m=QUOTE_HEAD.exec(r.text)
    if(m[1]!=='你'||!m[2]||m[2].length>60||/[\r\n「」]|[\\/]|https?:|（傳了|（轉發/.test(m[2]))continue
    const mine=rows.filter(x=>x.room===room&&x.mine&&!x.voice&&!x.elsewhere&&
      Date.parse(x.at)<at&&Date.parse(x.at)>=at-600000&&body(x.text)===toTw(m[2]))
    if(mine.length!==1||!takesUp('',mine[0].text,r.text))continue
    facts.push({id:l.id,fact:'（這批的 ['+l.id+'] '+l.speaker+' 引用你剛才說的「'+m[2]+'」，接著用了其中的字詞。）'})
  }
  return facts.slice(-2)
}
