
import { toTw } from './tw.js'

const compact=value=>toTw(String(value ?? '')).toLowerCase().replace(/\s+/gu,'')
const avoid=/(?:不(?:會|想|要|愛|喜歡|可以|太|能|用|說|喊|叫|打|講|罵)|很少|從不|避免|討厭|別用|禁止|拒絕|盡量少|不能)/
const styles=[
  [/髒話|粗口|粗話|罵人|髒字|人身攻擊/,/傻逼|傻屌|白痴|智障|媽的|他媽|操你|去死|幹你|廢物|腦殘|髒話|粗口|罵人|傻b/i],
  [/暱稱|肉麻|親暱|撒嬌/,/寶貝|寶寶|老婆|老公|親愛的|麼麼|撒嬌/],
  [/表情符號|emoji|顏文字/,/\p{Extended_Pictographic}|顏文字|emoji|表情符號/iu],
  [/疊字|重疊詞/,/([\p{Script=Han}])\1/u],
  [/驚嘆號|感嘆號/,/[!！]/],
  [/反問/,/難道|怎麼可能|不是.*嗎|反問/],
  [/網路用語|流行梗|玩梗/,/玩梗|網路用語|笑死|絕絕子|好傢伙/],
]
const like=/(?:^我|^本人)(?:很|最|也|比較)?(討厭|不喜歡|不愛|喜歡|愛)([\p{Script=Han}a-z0-9]{2,12})/u
const negative=word=>/討厭|不/.test(word)

const objectOf=s=>s.replace(/^(?:喝|吃|看|玩)(?=.{2})/u,'').replace(/[啦了啊呀]+$/u,'')

function grams(text) {
  const set=new Set()
  for (const m of text.matchAll(/(?=([\p{L}\p{N}]{2}))/gu)) set.add(m[1])
  return set
}


export function personaFit(persona) {
  if (!String(persona ?? '').trim()) return Object.assign(frame=>frame,{allow:()=>true})
  const clauses=String(persona).split(/[\n，,。！；;]+/u).map(compact).filter(Boolean)
  const banned=[], favored=[], deny=[], prefer=[], likes=[]
  let brief=false
  for (const clause of clauses) {
    const neg=avoid.test(clause)
    if (!neg && /簡短|簡潔|短句|話少/.test(clause)) brief=true
    if (/(?:說|喊|叫|用|口頭|稱|打|講|喜歡|討厭|避免|禁止)/.test(clause)) {
      for (const m of clause.matchAll(/[「『“"]([^」』”"]{1,24})[」』”"]/gu)) (neg?banned:favored).push(m[1])
      const plain=clause.match(/(?:不用|不喊|不叫|不說|不講|不會說|避免說|避免用|不喜歡用)([\p{L}\p{N}]{2,10})$/u)
      if (plain) banned.push(plain[1])
    }
    for (const [name,pattern] of styles) if (name.test(clause)) (neg?deny:prefer).push(pattern)
    const f=clause.match(like)
    if (f) likes.push({item:objectOf(f[2]),negative:negative(f[1])})
  }
  
  function weight(text) {
    const t=compact(text)
    if (banned.some(x=>t.includes(x)) || deny.some(re=>re.test(t))) return -Infinity
    const f=t.match(like)
    if (f && likes.some(x=>x.item && x.negative!==negative(f[1]) && objectOf(f[2])===x.item)) return -Infinity
    const affinity=likes.some(x=>!x.negative && x.item && t.includes(x.item))
    return .2*Number(affinity)+Number(favored.some(x=>t.includes(x)))+.25*Number(prefer.some(re=>re.test(t)))+
      (brief && t.length>20 ? -.3 : 0)
  }
  
  const select=frame=>{
    const target=grams(compact(frame.target).slice(0,160))
    const result={...frame}
    for (const field of ['samples','habits','phrases','net']) {
      if (!Array.isArray(frame[field])) continue
      const scored=frame[field].map((item,i)=>{
        const raw=String(item?.style ?? item), j=raw.lastIndexOf('」→「')
        const reply=j>=0?raw.slice(j+3,-1):raw
        const cue=compact(item?.situation ?? (j>=0?raw.slice(1,j):''))
        const related=[...grams(cue)].filter(k=>target.has(k)).length
        return {item,score:weight(reply)+.15*Math.min(2,related)-.025*i}
      })
      result[field]=scored.filter(x=>Number.isFinite(x.score)).sort((a,b)=>b.score-a.score).map(x=>x.item)
    }
    if (frame.gist && frame.samples?.length && !result.samples.length) result.gist=false
    return result
  }
  select.allow=text=>Number.isFinite(weight(text))
  return select
}
