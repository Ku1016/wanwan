
import {excludedQQ, isAiName, looksAi} from './ai-names.js'
import {quoteBody, QUOTE_LIMIT} from './paths.js'
import {COMMON, newWords} from './group-focus.js'
import {QUOTE_HEAD} from './fix-focus.js'
import {toTw} from './tw.js'


function keywords(text) {
  const s = text.toLowerCase().slice(0,160)
  const keys = new Set(s.match(/\b[a-z]{3,16}\b/gu) ?? [])
  for (const [,word] of s.matchAll(/(?=([\p{Script=Han}]{2}))/gu)) {
    if (!COMMON.has(word[0]) && !COMMON.has(word[1]) && !/推薦|請問|有無|哪裡|求助|大家|自己|現在|剛剛|感覺/u.test(word)) keys.add(word)
  }
  return keys
}


function windowOf(rows,room,now,from=0) {
  const items=[], byId=new Map(), bots=new Set()
  if (/^qq:\d+$/u.test(room)) for (const r of rows) {
    if (r.room!==room || r.voice || r.elsewhere) continue
    const at=Date.parse(r.at)
    if (!(at>now-240000 && at>=from && at<=now)) continue
    if (r.uid && (r.bot || isAiName(r.speaker) || looksAi(r.speaker))) bots.add(r.uid)
    const id=String(r.no ?? '')
    const text=/（轉發|https?:|[\\/]/u.test(r.text) ? '' : toTw(newWords(r.text))
    const item={r,at,id,text,index:items.length}
    items.push(item)
    if (id) byId.set(id,byId.has(id)?null:item)
  }
  for (const x of items) {
    const {r,id}=x
    x.human=byId.get(id)===x && r.uid && !bots.has(r.uid) && !r.mine && !r.quotedAccount &&
      r.speaker && !/^(?:有人$|你$|undefined$|null$|（)/u.test(r.speaker)
  }
  return {items,byId}
}


export function digestQuoteFact(rows,room,hidden,now,excluded=excludedQQ(rows,room)) {
  if (!hidden.size || !/^qq:\d+$/u.test(room)) return ''
  const names=new Map(), ids=new Set(), duplicate=new Set(), bots=new Set(excluded)
  const seen=rows.filter(r=>r.room===room && Date.parse(r.at)<=now)
  for (const r of seen) {
    if (ids.has(r.no)) duplicate.add(r.no)
    ids.add(r.no)
    if (r.bot || isAiName(r.speaker) || looksAi(r.speaker)) bots.add(r.uid)
    if (!names.has(r.speaker)) names.set(r.speaker,r.uid)
    else if (names.get(r.speaker)!==r.uid) names.set(r.speaker,null)
  }
  
  const human=r=>r.no && !duplicate.has(r.no) && r.uid && !bots.has(r.uid) && names.get(r.speaker)===r.uid &&
    !r.mine && !r.voice && !r.quotedAccount && !r.elsewhere && !r.files?.length && r.speaker &&
    !/^(?:有人$|你$|（)|[\r\n\[\]\\/]|[0-9]{5}/u.test(r.speaker) &&
    !/（轉發|（傳了|（他回覆的那則的圖|那則有 \d+ 個圖或檔|https?:|[\\/\[]/u.test(r.text)
  const pairs=new Map()
  let total=0, last=0
  for (const [i,r] of seen.entries()) {
    if (!hidden.has(r.no) || !human(r)) continue
    const head=QUOTE_HEAD.exec(r.text)
    if (!head?.[2] || head[2].length>QUOTE_LIMIT || head[2].endsWith('…') || !newWords(r.text)) continue
    const at=Date.parse(r.at)
    const matches=seen.filter((p,j)=>j<i && p.speaker===head[1] && quoteBody(p.text)===head[2] && Date.parse(p.at)<=at && Date.parse(p.at)>=at-120000)
    if (matches.length!==1 || !human(matches[0]) || r.uid===matches[0].uid) continue
    const pair=r.speaker+'引用'+head[1]
    pairs.set(pair,(pairs.get(pair)??0)+1)
    total++
    last=Math.max(last,at)
  }
  if (!total) return ''
  const list=[...pairs].slice(0,3).map(([pair,n])=>pair+' '+n+' 則').join('、')
  return '（整理的 '+hidden.size+' 則裡有 '+total+' 則可核對的群友引用，其中'+list+'，最後一則在 '+new Date(last).toTimeString().slice(0,5)+'。）'
}


function situation({items,byId},x,observe=false) {
  if (!x?.human || x.r.called || !x.text || x.text.length>100) return
  const {r,text,index,at}=x
  const prior=items.slice(0,index).filter(y=>y.at>=at-120000 && y.at<=at)
  const head=QUOTE_HEAD.exec(r.text)
  if (observe && head?.[2] && head[1]!=='你' && /[?？嗎呢]|有沒有|推薦|怎麼|什麼/u.test(text)) {
    const match=prior.filter(y=>y.human && y.r.speaker===head[1] && y.r.text===head[2])
    if (match.length===1) return {kind:'引用',ref:match[0]}
  }
  if (/[@＠]|（回覆|（轉發|（傳了|\[|https?:|晚晚|汀晚/u.test(r.text) ||
      /^(?:嗯+|好[的喔哦啊啦]?|收到|知道了|謝謝|晚安|拜拜|再見|ok)[\s。！!~～]*$/iu.test(text) ||
      prior.some(({r:p})=>p.uid && p.uid!==r.uid && p.speaker && text.startsWith(toTw(p.speaker)) &&
        /^(?:[，,：:、\s]|你|妳|在嗎|$)/u.test(text.slice(p.speaker.length)))) return
  const last=prior.findLast(y=>y.r.mine && !y.r.part)
  const no=last?.r.replyNo || (!last?.r.inferred && last?.r.re?.no)
  const source=no && byId.get(String(no))
  const same=source?.human && (last.r.replyNo || last.r.re?.who===source.r.speaker) && source.r.uid===r.uid && source.at>=at-120000 && source.index<last.index && at-last.at<=60000 &&
    !prior.some(y=>y.index>last.index && y.r.uid===r.uid && /[@＠]|（回覆/u.test(y.r.text))
  const open=text.length>=5 && text.length<=50 && !/[你您妳]|^我不知道/u.test(text) &&
    /(?:推薦|求推|有沒有|如何|嗎|[?？])/u.test(text) && /(?:求推|推薦|有沒有|能不能|如何|怎麼|什麼|是不是|可不可以)/u.test(text)
  const follow=same ? {kind:'接話',source} : null
  if (!open && (!observe || same)) return follow
  const words=keywords(text)
  for (const y of prior.reverse()) {
    if (!y.human) continue
    const word=[...(y.keys ??= keywords(y.text))].find(w=>words.has(w))
    if (!word) continue
    if (open) return {kind:same?'接話':'提問',source:same?source:null,ref:y,word}
    if (y.r.uid!==r.uid && prior.some(z=>z.human && z.index<y.index && (z.keys ??= keywords(z.text)).has(word)))
      return {kind:'同詞',ref:y,word}
  }
  return follow
}


export function allSignal(rows,room,now,from=0) {
  const current=rows.at(-1)
  if (!current?.no || !current.uid || current.called || current.room!==room || current.voice || current.bot) return ''
  const view=windowOf(rows,room,now,from), x=view.items.at(-1)
  return x?.r===current && x.at>now-120000 ? situation(view,x)?.kind ?? '' : ''
}


function factOf(view,x,{kind,ref,word,source}) {
  const lead='（同群近兩分鐘，['+x.id+']'
  if (kind==='引用') return lead+' 的問句引用了 ['+ref.id+']。）'
  if (kind==='同詞') return lead+' 和前面的 ['+ref.id+'] 都提到「'+word+'」，這個詞至少出現三則。）'
  const who=source?' 和你剛才回覆的 ['+source.id+'] 是同一個帳號，這則沒再點名。':''
  if (!word) return lead+who+'）'
  const after=view.items.slice(x.index+1).filter(y=>y.id && y.r.uid && y.r.uid!==x.r.uid && !y.r.quotedAccount)
  const quoted=after.find(y=>{
    const m=QUOTE_HEAD.exec(y.r.text)
    return m?.[1]===x.r.speaker && m[2]===x.r.text &&
      view.items.filter(z=>z.r.speaker===x.r.speaker && z.r.text===x.r.text).length===1
  })
  const same=after.find(y=>keywords(y.text).has(word))
  const next=quoted?'['+quoted.id+'] 引用了這句。':'目前未見其他帳號明確引用這句。'
  const extra=same && same!==quoted?'後面的 ['+same.id+'] 也提到了這個詞。':''
  return lead+who+'有問句，沒有指定對象的標記。和前面的 ['+ref.id+'] 都提到「'+word+'」。'+next+extra+'）'
}


export function topicFacts(rows,room,lines,now) {
  const view=windowOf(rows,room,now)
  const facts=[], repeated=[]
  for (const l of lines) {
    if (!l.id || l.cut || l.called) continue
    const x=view.byId.get(l.id)
    if (!x || x.at<=now-120000 || x.r.speaker!==l.speaker || x.r.text!==l.text) continue
    const point=situation(view,x,true)
    if (!point || (l.address && point.kind!=='引用')) continue
    const dest=point.kind==='同詞'?repeated:facts
    dest.push({id:l.id,fact:factOf(view,x,point)})
  }
  return [...repeated.slice(-1),...facts].slice(-2)
}

