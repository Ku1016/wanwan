
import { toTw } from './tw.js'
import { isAiName, looksAi } from './ai-names.js'
import { namedPart, newWords, otherAddress } from './group-focus.js'
import { songRefs, songSources, songTopic } from './toolbox.js'

const life = 15 * 60_000


const progressQuestion = /(?:(?:怎麼|為什麼)還沒|(?:什麼時候|還要多久)(?:會|才|能|可以)*)翻?唱(?:好|完)[啊呀呢啦嘛嗎喔哦]*$|翻?唱(?:好|完|過)?了?(?:嗎|嘛|沒|呢|[?？])|歌(?:呢|進度|怎麼還沒好|[發好]了?(?:嗎|嘛|沒|呢|[?？]))/gu


function progressWords(text) {
  return text.replace(/[\s～~]/gu,'').replace(/^[他她]媽的|(?<=你)[他她]媽的?(?!媽)/gu,'').replace(/[，,。！!；;]+$/u,'')
}


const opener = /^(?:貓貓|寶寶?|寶貝|老婆|老公|[姐姊妹]{1,2}|親愛的|小晚|阿晚|晚寶|喂|嘿|嗨|哈囉|哈+|笑死|拜託|等等|等一下|[那這]?個|對了|今晚|昨晚|早上|中午|下午|晚上|半夜|凌晨|這次|最近)$/u


const theirs = /^[^《我]*(?<![其吉])[他她牠](?!媽的)(?:[^的我你]{0,4}的|們?(?:[點要]|想聽|[那這]首|(?:自己|剛|已經|到底|還沒?|現在|什麼時候|怎麼|會|有)*翻?唱))/u


function songProgress(line) {
  if (!realSingerChat(line)) return false
  const text = toTw(newWords(line.text))
  const quoted = line.to.re==='self' && /[歌唱]/u.test(line.text)
  
  return text.split(/[\s，,。！!？?]+(?=你|汀晚|晚晚|我(?:的|點)|[這那]首)/u).some(part=>{
    const words = progressWords(part).replace(/(?:幫|替|給)我(?=唱)/gu,'')
    if (/(?<![其吉])[他她牠]|(?:別|不用|不必|不要|不准|不許|不想|不會|停止|取消)[^歌唱]{0,3}唱|我[^唱的歌首點聽你]{0,6}唱/u.test(words)) return false
    if (/[聽唱找寫放學練錄]歌呢|(?:會|要|想|可以|能|敢)唱(?:嗎|嘛|呢|[?？])/u.test(words)) return false
    if (quoted && /不是[這那]首|唱錯了/u.test(words)) return true
    return !!words.match(progressQuestion) || /唱(?:好|完|過)?了?我(?:點的|的)(?:那首)?歌/u.test(words) ||
      line.to.re==='self' && /你唱(?:好|完)了[呀啊]?$/u.test(words)
  })
}


function realSingerChat(r) {
  const to = r?.to
  return /^qq:\d+$/.test(r?.room) && /^qq:\d+$/.test(r.uid) && r.no && r.speaker && r.called &&
    !r.bot && !r.mine && !r.viaSelf && !r.quotedAccount && !r.idle && !r.voice && !r.files?.length && typeof r.text==='string' &&
    !isAiName(r.speaker) && !looksAi(r.speaker) &&
    (to?.re==='self' || Array.isArray(to?.at) && to.at.includes('self')) && (!to.re || to.re==='self') &&
    (!to.at || Array.isArray(to.at) && to.at.every(x=>x==='self'))
}


function songKeys(title, sides) {
  const raw = String(title ?? '').trim()
  const book = [...raw.matchAll(/《([^《》]+)》/gu)]
  if (book.length) return book.length===1 ? book[0][1].split(/[／/]/u).map(songKey) : []
  const s = raw.replace(/\s*[(（]?(?:official\s*(?:music\s*)?video|(?:official|官方)\s*mv)[)）]?\s*$/iu,'').trim()
  
  if (/【[^【】]+】/u.test(s)) {
    const parts = s.split(/[【】]/u)
    for (const part of [raw,s,...parts,...parts.flatMap(x=>x.split(/\s+[-–—]\s+/u))]) {
      if (part.trim() && !/^\s*(?:mv|(?:ai)?翻唱)\s*$/iu.test(part)) sides.set(songKey(part),raw)
    }
    return []
  }
  const quoted = /^[^「」]*「([^「」]+)」$/u.exec(s)
  if (quoted) return [songKey(quoted[1])]
  
  const parts = s.split(/\s+[-–—]\s+/u).filter(x=>x.trim())
  if (parts.length>1) for (const part of parts) sides.set(songKey(part),s)
  return [songKey(s)]
}


const progressTail = /(?:自己|剛|之前|已經|到底|還沒|有沒有|怎麼|為什麼|什麼時候|還要多久|現在|今天|是不是|不是說|真的|究竟|全部|都|快|等好久了|[幫替給]我|翻唱?|[呢啊呀啦])+$/u


const introWord = /^(?:所以|可是|但是|結果|欸|那(?!首))/u
const intro = new RegExp(introWord.source+'+','u')


function progressClause(text) {
  
  const body = progressWords(toTw(newWords(text)).replace(/\s+(?=我(?:的|點|要的|想聽的))/gu,'，'))
  const question = [...body.matchAll(progressQuestion)].at(-1)
  
  const parts = body.slice(0,question?.index).split(/[。！？!?；;]/u).at(-1).split(/[，,]+/u)
  let raw = parts.at(-1), clause = raw.replace(intro,''), joined = false
  const prior = parts.at(-2)
  if (question && prior && !/不問|不管|別管|算了|取消/u.test(prior) &&
    !clause.replace(progressTail,'').replace(/^(?:你|汀晚|晚晚)$/u,'')) {
    joined = true
    raw = prior + clause
    clause = prior.replace(intro,'') + clause
  }
  return {raw:songKey(raw),clause,question,joined}
}


function progressSubject({clause,question,joined}) {
  
  if (theirs.test(clause)) return {other:true,explicit:false}
  
  clause = clause.replace(/^([^《]*?)(?:剛|剛才|[昨今前]天|[昨今]晚|早上|上午|中午|下午|晚上|凌晨|半夜|之前|先前|稍早|上次|前面|一開始|自己|[跟向]你|在?[這群]裡|[\d一二兩三四五六七八九十半幾]{1,6}個?(?:小時|分鐘|天)前)+(?=(?:[點要]|想聽)的)/u,'$1')
  const who = /^([^《]*?)(?:(?:[點要]|想聽)的|的(?=《))/u.exec(clause)?.[1]
  if (who && !who.endsWith('我')) return {other:true,explicit:false}
  const book = [...clause.matchAll(/《([^《》]+)》/gu)].at(-1)
  if (book) {
    
    const before = /(?:[點要]|想聽)的([^《》]*)$/u.exec(clause.slice(0,book.index))?.[1] ?? ''
    const name = before.replace(/的$/u,'')
    const artist = /^是?[那這]?(?:一?[首個])?(?:歌曲?)?$/u.test(name) ? '' : songKey(name)
    return {book:songKey(book[1]),artist,explicit:true}
  }
  if (!question) return null
  
  const prefix = /^(?:.*?我)?(?:[點要]|想聽)的/u
  const full = songKey(clause.replace(prefix,''))
  const before = clause.replace(progressTail,'')
  const subject = before.replace(/(?:你|汀晚|晚晚)$/u,'')
  
  const asked = subject.replace(prefix,'')
  if (/^(?:我的)?[那這]?[兩二三四五六七八九幾多2-9]首(?:歌曲?)?$/u.test(asked)) return {plural:true,explicit:false}
  
  if (/^(?:剛剛?|剛才|昨天|今天|上次|之前|前面)?點?的?(?:[那這]首)?(?:歌曲?)?$/u.test(asked) ||
    !prefix.test(subject) && /(?:我|你|汀晚|晚晚)(?:剛剛?|剛才|昨天|今天|之前)?(?:(?:[點要]|想聽)的?|的)?(?:[那這]首)?(?:歌曲?)?$/u.test(asked)) return null
  if (opener.test(subject) || !subject.replace(progressTail,'')) return null
  
  const yours = subject!==before && !/的|[那這]首|歌$/u.test(subject)
  
  if (yours && !joined && /(?:[問說了]|知道)$/u.test(subject)) return null
  const title = asked.replace(/[那這]首歌?$/u,'').replace(/^[那這]首/u,'')
  
  const unnamed = /^(?:[你我]的)?(?:新歌|[上下另別]一?首歌?)$/u.test(title)
  return {key:songKey(title),full,explicit:!unnamed && prefix.test(subject),open:unnamed || yours,unnamed}
}


function longestTitles(words, candidates) {
  const matches = new Set()
  let longest = 0
  for (const [job,titles] of candidates) {
    for (const k of titles) {
      if (!k || k.length<longest || !words.startsWith(k)) continue
      const tail = words.slice(k.length).replace(progressTail,'').replace(/(?:你|汀晚|晚晚)$/u,'')
      if (tail.replace(progressTail,'')) continue
      if (k.length>longest) matches.clear()
      longest = k.length
      matches.add(job)
    }
  }
  return [...matches]
}


function bookArtists(title) {
  const artists = []
  for (const side of title.normalize('NFKC').split(/《[^《》]+》/u)) {
    const name = toTw(side).replace(/【(?:[48]K|Hi-Res|HD|MV|歌詞版?)】/giu,'')
      .replace(/^[\s–—:-]*(?:(?:原唱|翻唱|演唱|歌手)\s*[:：]\s*)?/u,'')
      .replace(/[\s–—:-]+$/u,'')
      .replace(/(?:[\s–—:-]*(?:official\s*(?:music\s*)?video|(?:官方|official\s*)?mv|歌詞版?|lyrics?|翻唱))+$/iu,'')
    if (!name) continue
    artists.push(songKey(name))
    const aliases = name.split(/(?<=\p{Script=Han})\s+(?=\p{Script=Latin})|(?<=\p{Script=Latin})\s+(?=\p{Script=Han})/u)
    if (aliases.length>1) artists.push(...aliases.map(songKey))
  }
  return artists
}


function matchesBook(title, {book,artist}) {
  const sides = new Map(), titles = songKeys(title,sides)
  if (!artist) return titles.includes(book) || sides.has(book)
  if (sides.size) return artist!==book && sides.has(artist) && sides.has(book)
  if (!titles.includes(book) || !title.includes('《')) return false
  const names = bookArtists(title)
  return !names.length || names.includes(artist)
}


const spokenLead = /^(?:(?:[那這]?一?[首個])?(?:歌曲?)?(?:就|應該)?是)?(?:[那這]?一?[首個](?:歌曲?)?)?/u
const spokenTail = /(?:唱?的|唱)?(?:[那這]?一?[首個](?:歌曲?)?|歌曲?)?$/u


export function songQuestionJobs(aim, jobs) {
  if (!aim) return null
  const part = progressClause(aim.text), subject = progressSubject(part)
  if (subject?.book) {
    
    const name = subject.artist, end = name.replace(spokenTail,'')
    for (const artist of new Set([name,end,name.replace(spokenLead,''),end.replace(spokenLead,'')])) {
      const matches = jobs.filter(job=>matchesBook(job.title,{book:subject.book,artist}))
      if (matches.length) return {matches,explicit:true}
    }
    
    const unsure = jobs.some(job=>matchesBook(job.title,{book:subject.book,artist:''}))
    return {matches:[],explicit:!unsure,open:unsure}
  }
  const body = songKey(newWords(aim.text)), candidates = new Map()
  for (const job of jobs) {
    const sides = new Map(), keys = songKeys(job.title,sides)
    
    candidates.set(job,subject?.unnamed ? keys : [...keys,...sides.keys()])
  }
  
  if (part.question && part.raw && !part.raw.includes('《')) {
    let words = part.raw
    while (words) {
      const matches = longestTitles(words,candidates)
      if (matches.length) return {matches,explicit:true}
      if (!introWord.test(words)) break
      words = words.replace(introWord,'')
    }
  }
  if (subject?.other) return {matches:[],explicit:false}
  if (subject?.plural) return {matches:jobs,plural:true}
  
  if (subject?.full) {
    for (const words of new Set([subject.full,subject.full.replace(/^[那這]首/u,'')])) {
      const matches = longestTitles(words,candidates)
      if (matches.length) return {matches,explicit:true}
    }
  }
  
  const named = jobs.filter(j=>candidates.get(j).some(k=>k===subject?.key || !subject && k.length>1 && body.includes(k)))
  if (named.length) return {matches:named,explicit:true}
  if (!subject) return null
  if (subject.explicit) {
    
    for (const words of new Set([subject.full,subject.key])) {
      if (!words?.includes('的')) continue
      const pairs = new Map()
      for (const job of jobs) {
        const sides = new Map()
        const titles = songKeys(job.title,sides)
        
        if (titles.length && job.title.includes('《')) {
          const artists = bookArtists(job.title)
          if (artists.length) pairs.set(job,artists.flatMap(name=>titles.map(title=>name+'的'+title)))
          continue
        }
        const keys = [...sides.keys()]
        const first = keys.filter(k=>words.startsWith(k+'的'))
        if (first.length) pairs.set(job,first.flatMap(k=>keys.filter(x=>x!==k).map(x=>k+'的'+x)))
      }
      const matches = longestTitles(words,pairs)
      if (matches.length) return {matches,explicit:true}
    }
    return {matches:[],explicit:true}
  }
  return {matches:[],explicit:false,open:subject.open}
}


function songStart(job) {
  const match = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-[a-f\d]{4}$/iu.exec(job.id)
  if (!match) return job.createdAt
  const [,y,m,d,h,min,sec] = match
  const at = Date.parse(y+'-'+m+'-'+d+'T'+h+':'+min+':'+sec)
  return Number.isFinite(at) ? Math.min(job.createdAt,at) : job.createdAt
}


export function songKey(s) {
  return toTw(s.normalize('NFKC')).toLowerCase().replace(/\s+/gu,'')
}


export function songEvidence({room, rows, current, now, jobs, proof, focus}) {
  if (proof===null || (proof && !proof.aim)) return null
  const here = rows.filter(r=>r.room===room && Date.parse(r.at)<=now && now-Date.parse(r.at)<=6*3600000 && realSingerChat(r))
  const {aim} = proof ?? {}
  const questions = here.filter(r=>(!current || current.has(r.no)) && songProgress(r) &&
    (!aim || String(r.no)===aim.id && r.text===aim.text && r.speaker===aim.speaker))
  if (questions.length!==1) return null
  const q = questions[0], until = Date.parse(q.at)
  if (here.filter(r=>String(r.no)===String(q.no)).length!==1) return null
  
  if (!aim) focus = songQuestionJobs(q,jobs)
  const matches = new Map(), labels = new Map()
  const uses = new Map(), near = new Set()
  const mine = []
  let ambiguous = false
  for (const job of jobs) {
    const start = songStart(job)
    if (!Number.isFinite(start) || start<=now-6*3600000 || start>until || !['running','queued','checked','waiting','done'].includes(job.status)) continue
    const sides = new Map(), keys = songKeys(job.title, sides), speakers = new Map(), wanted = !focus || focus.matches.includes(job)
    for (const r of here) {
      const at = Date.parse(r.at)
      if (!(at<start) || r.to?.re || /[\r\n]|轉發了/.test(r.text)) continue
      
      const raw = r.text.trim().replace(/^@你\s+/u,'')
      const variants = [raw,raw.replace(/^(?:[請请]?你?(?:[幫帮給给]我)?唱(?:一首)?|我想[聽听]|[點点]歌|[點点來来]一?首)\s*/u,'')]
      const [said,asked] = variants.map(s=>s.replace(/^《([^《》]+)》$/u,'$1').trim())
        .map(s=>s.length<=30 && !/[@＠（）「」《》【】[\]<>]/u.test(s) ? s : '')
      let title = [said,asked].find(s=>s && keys.includes(songKey(s)))
      
      const requested = asked || (variants[1].includes('【') && variants[1].length<=30 ? variants[1] : '')
      const whole = !title && variants[0]!==variants[1] && requested && sides.get(songKey(requested))
      
      if (!title && !whole) {
        if (sides.has(songKey(said))) {
          if (r.uid===q.uid && wanted) near.add(job)
          uses.set(r,(uses.get(r) ?? 0)+1)
        }
        continue
      }
      
      uses.set(r,(uses.get(r) ?? 0)+1)
      title ||= whole
      if (!speakers.has(r.uid) || speakers.get(r.uid).at<at) speakers.set(r.uid,{job,at,title,speaker:r.speaker,row:r,whole:!!whole})
    }
    const own = wanted && speakers.get(q.uid)
    if (own) mine.push(job)
    if (speakers.size!==1) {
      if (own) ambiguous = true
      continue
    }
    const only = speakers.values().next().value
    if (own) matches.set(job,own)
    if ((own || only.speaker!==q.speaker) && typeof only.speaker==='string' && !/[\r\n「」《》]/u.test(only.speaker)) {
      labels.set(job,only)
    }
  }
  
  for (const [job,x] of labels) if (uses.get(x.row)>1 || focus && !focus.matches.includes(job)) labels.delete(job)
  if (focus?.plural && mine.length<2) return {code:2,labels:new Map()}
  if (focus && !focus.matches.length) return {code:2,labels}
  
  const shared = [...matches.values()].some(x=>uses.get(x.row)>1)
  if (ambiguous || shared || matches.size>1 || matches.size && [...near].some(job=>!matches.has(job))) return {code:3,labels,mine}
  return matches.size ? {code:1,labels,...matches.values().next().value} : {code:2,labels}
}



const originalWords = text => text.replace(/^\s*>>>[\s\S]*/m, '').replace(/^\s*>.*$/gm, '')


function markedWords(source, cuts) {
  const text = source.replaceAll('\v',' ')
  if (!Array.isArray(cuts) || !cuts.length) return originalWords(text)
  const chars = text.split('')
  for (const n of cuts) {
    if (Number.isInteger(n) && n > 0 && source[n] === ' ') chars[n] = '\v'
  }
  return originalWords(chars.join(''))
}


const skipRequest = /別|别|不用|不要|不想|不必|不是|不准|取消|多久|多[長长]|怎[麼么樣样]|了[嗎吗沒没]|能不能用|好[聽听]|[關关]掉|[換换]成文字|改成文字/
const leading = /^(?:那|再|你|[請请]|麻[煩烦]|可不可以|可以|能不能|能|要不|拜[託托]|快[點点]?|就要|[現现]在|[給给幫帮讓让]我)+/
const voicePrefix = /^(?:[發发傳传送來来](?:[給给]?我)?(?:一|[兩两])?[句條条段個个則则下]?|用)[語语]音(?:[條条]|[訊讯]息|消息)?/
const singNow = /^(?:[隨随]便)?(?:[清翻]?唱|哼)(?:歌(?:好[嗎吗]|[吧嘛啊呀啦呗唄~～]|[給给]|$)|[這这那一兩两]首|首|一[次遍]|一?下|一?段|[幾几兩两一]句|[個个]|[給给]|《|〈|[吧嘛啊呀啦呗唄]|$)/


function performances(line, raw, recentSong) {
  if (!line.called || !line.sourceText || line.poke) return []
  const body = newWords(raw).replace(/[^\S\n]+/g, '').replace(/^(?:汀晚|晚晚)[，,！!]*/, '')
  const kinds = new Set()
  for (const part of body.split(/[，,。！!？?；;、\n]|還有|还有|然後|然后|並且|并且/)) {
    if (!part || skipRequest.test(part)) continue
    const s = part.replace(leading, '')
    const speech = voicePrefix.exec(s)
    const rest = s.slice(speech?.[0].length ?? 0)
    const named = /^(?:[請请]|麻[煩烦]|[幫帮給给]我|你(?:能不能|可以)|能不能|可以)/.test(part)
      && /^(?:翻唱|唱)(?!片|歌|過|过|了|的|得|好|完|錯|错|到|出).+/.test(rest)
    if (singNow.test(rest) || named || /^(?:我想|我要|想|要)?[點点](?:一?首|歌(?:[《〈「:：]|$))/.test(s) || /^(?:我)?(?:想|要)[聽听][聽听]?(?:你|晚晚|汀晚)(?:[清翻]?唱|哼)/.test(s)
      || /^[來来]一?首(?![詩诗爾尔都頁页次])/.test(s)
      || (recentSong && /^(?:哪首都(?:行|好|可以)|[隨随]便[挑選选]|挑你拿手的|挑一首|自己[挑選选]|[挑選选]$)/.test(s))) {
      kinds.add('song')
    } else if ((speech && /^(?:[說说講讲唸念讀读回喊叫哄]|[給给讓让]我|[聽听]|[過过][來来]|[吧嘛啊呀啦嗎吗咩呗唄~～]|$)/.test(rest))
      || /^[語语]音[說说講讲唸念讀读回喊叫哄]/.test(s)
      || /^(?:我)?(?:想|要)[聽听][聽听]?你(?:的)?[聲声]音/.test(s)) kinds.add('voice')
  }
  return [...kinds]
}


const whichSong = /^(?:[你妳]?是?(?:想好)?(?:(?:想要?|要)聽(?:我翻?唱)?|想點|要點|點|(?:想要?|要)讓?我翻?唱)|[你妳]要|[給幫][你妳]唱)(?:[^\s，,。！？?!]{1,12}的)?(?:哪一?首(?:歌)?|(?:一首|一?個|點)?(?:什麼|啥)歌)$/u
const askVersion = /^[你妳]?(?:(?:想聽|要聽?|唱)?[男女]聲版還是[男女]聲版?|(?:想聽|要聽?|唱)[男女]聲還是[男女]聲版?)$/u

const askBacking = /^\s*(?:請問[，, ]*)?(?:你|妳)?(?:那邊|手上)?(?:有沒有(?:伴奏|歌名)(?:或連結)?|有(?:伴奏|歌名)(?:或連結)?(?=嗎|[？?]))[嗎呀呢啊嘛]?[。！!？?～~\s]*$/u

const requestTitle = /^\s*(?:麻煩|請)?(?:你|妳)?(?:先|快點?|直接|趕快)?報歌名[吧呀啊啦喔嘛]?[\s。！!？?～~]*$/u

const urgeTitle = /^\s*(?:你|妳)?(?:快點?|趕快)報歌名[吧呀啊啦喔嘛]?[\s，,]+(?:再|不然|否則)/u

const anySong = /^(?:[你妳](?:剛才?)?(?:說|點|要)的?|挑|選)?是?(?:哪一?首(?:歌)?|(?:什麼|啥)歌)(?:來試)?$/u
const whatToHear = /^[你妳]?是?有?(?:想要?|要)聽(?:我翻?唱)?(?:什麼|啥)(?:風格|類型)?$/u

const outsideQuotes = text => text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, ' ')

function asksSong(text, songs, about = text) {
  const music = songs || /[歌唱曲]|伴奏/u.test(about)
  const lines = outsideQuotes(originalWords(text)).split(/(?<=[。！!？?\n])/u)
  return lines.some((s, i) => {
    if (/^\s*(?:算了|不用了|還是別唱|我不唱|你自己(?:去)?[放播聽])/u.test(lines[i + 1] ?? '')) return false
    if (askBacking.test(s) || requestTitle.test(s) || urgeTitle.test(s)) return true
    
    const question = s.trim().replace(/^(?:怎麼突然點歌|想好了嗎|[^\s，,]{1,6}歌或[^\s，,]{1,6}|[你妳][^\s，,]{0,6}只說想聽歌[\s，,]+沒說)[\s，,]*/u, '')
      .replace(/^(?:所以是?|那麼?|請問)[\s，,]*/u, '')
      .replace(/[\s，,]+歌名都不給[呀啊]?[！!？?。]*$/u, '').replace(/(?:了嗎|[呀啊啦呢嘛嗎吧喔哦])?[！!？?。～~]*$/u, '').trim()
    return whichSong.test(question) || askVersion.test(question) || (songs && anySong.test(question)) || (music && whatToHear.test(question))
  })
}

export function createGroupSongs(now) {
  const sources = songSources(now), recent = new Map(), requests = new Map(), choices = new Map(), progress = new Map()
  const waiting = new Map(), answers = new Map() 
  
  function hear(line) {
    const { room, uid, speaker, no, text } = line
    if (!room || !uid || !speaker || line.bot || line.mine || line.idle || uid.split(':')[0] !== room.split(':')[0]) return
    if (!line.owner && (isAiName(speaker) || looksAi(speaker))) return
    const t = now(), key = room + '\0' + uid
    for (const map of [recent, requests, progress, answers]) for (const [id, until] of map) if (until < t) map.delete(id)
    for (const map of [choices, waiting]) for (const [id, entry] of map) if (entry.until < t) map.delete(id)
    
    const plain = String(text).split('（轉發了')[0].replace(/^.*（回覆.*$/gm, '')
    const source = String(line.sourceText ?? plain), raw = originalWords(source)
    
    const refs = songRefs(raw, true)
    if (refs.length) sources.found(room, refs)
    if (!no || otherAddress(line)) return
    
    let part = namedPart(line, markedWords(source,line.cuts) || plain.replaceAll('\v',' '))
    
    const reminder = /提\s*醒\s*我/u
    const hasReminder = part && reminder.test(part)
    if (hasReminder) {
      part = part.split(/[，,。！!？?；;、\n]|還有|然後|並且|順便(?=[^，,。！!？?；;、\n]*提\s*醒\s*我)/u)
        .filter(s => !reminder.test(s)).join('，')
    }
    
    const recentSong = !hasReminder && recent.get(key) >= t
    const kinds = performances(line, part ?? raw, recentSong)
    const asking = !kinds.includes('song') && songProgress(line)
    if (asking) progress.set(room + '\0' + no, t + life)
    if (kinds.length) choices.set(room + '\0' + no, { kinds, until:t + life })
    
    const subject = asking && progressSubject(progressClause(line.text))
    if (subject?.explicit===false && !subject.open) return
    const words = newWords(part ?? (raw || plain)).replace(/^(?:汀晚|晚晚)[，,！!\s]*/, '')
    const short = words.replace(/[\s，,。!！]/g, '')
    
    if (!asking && !kinds.includes('song') && /^我(?:還|正)?在[聽唱找寫放學練錄]歌呢[啊呀喔~～]*$/u.test(toTw(short))) return
    
    
    const wait = waiting.get(key)
    const toOther = /^（回覆\s*(.+?)那則/u.exec(String(text)) 
    
    const discord = room.startsWith('dc:')
    const shown = discord && outsideQuotes(originalWords(plain))
    const taggedOther = shown && /[@＠]\S/u.test(line.called || line.to?.at?.includes('self')
      ? shown.replace(/[@＠]你(?=[\s，,。！!？?]|$)/gu, '') : shown)
    
    const otherReply = toOther && (toOther[1] !== '你' || (room.startsWith('dc:') &&
      (line.quotedSelf === false || (line.quotedRoom && line.quotedRoom !== room))))
    const elsewhere = (discord && line.mentionedOther === true) || taggedOther || line.to?.at?.some?.(who => who !== 'self') || (line.to?.re && line.to.re !== 'self') ||
      /[@＠](?!(?:你|汀晚|晚晚)(?:[\s，,。！!？?]|$))\S/u.test(discord ? outsideQuotes(raw) : raw) || otherReply
    if (wait?.left > 0 && !elsewhere && [...short].length <= 20 && /[\p{L}\p{N}]/u.test(short.replace(/\[[^\]]*\]/gu, ''))) {
      wait.left--
      answers.set(room + '\0' + no, t + life)
    }
    const follow = recentSong && line.called && [...short].length <= 12 &&
      (songTopic(words, true) || /^(?:好[沒没][?？]?|[?？]+)$|(?:找|搜)(?:多久|到[沒没]|錯|错)|[亂乱]找|不是[這这]首/.test(short))
    
    const request = /^(?:(?:你|可以|能|[請请]|[幫帮]我|[給给]我|再)\s*)*唱(?:[這这那]首|[個个]|歌|[給给]我|一首|一下|《)|^(?:[請请你能]|可以)?[來来]一?首(?!\s*[詩诗爾尔])|[幫帮]我唱|想[聽听]你唱/.test(words)
      || (line.called && /^(?:你|再|可以|能不能)?唱(?!片|完|好|得|了|的|過|过)/.test(words))
    
    const topics = toTw(words).replace(/[\s，,]+(?=什麼時候|還要多久|怎麼|為什麼|你?翻?唱)/gu,'').split(/[\s，,。！!？?；;]+/u).filter(s=>songTopic(s) || /我的/u.test(s))
    if (!asking && !kinds.includes('song') && !request && topics.length && topics.every(s=>theirs.test(s))) return
    if (kinds.includes('song') || request || (line.called && songTopic(words)) || follow) {
      recent.set(key, t + life)
      requests.set(room + '\0' + no, t + life)
    } else if (line.called) recent.delete(key)
  }
  
  function performance(room, no) {
    const entry = choices.get(room + '\0' + no)
    return entry?.until >= now() ? entry.kinds : []
  }
  
  
  function said(room, uid, text, about = text) {
    const key = room + '\0' + uid
    if (!uid || !asksSong(toTw(text), recent.get(key) >= now() || waiting.get(key)?.until >= now(), toTw(about))) return false
    waiting.set(key, { until: now() + 10 * 60_000, left: 2 })
    return true
  }
  return { hear, said, performance, progress: (room,no) => progress.get(room + '\0' + no) >= now(), found: sources.found, has: sources.has, asked: (room, no) => requests.get(room + '\0' + no) >= now(),
    answered: (room, no) => answers.get(room + '\0' + no) >= now() }
}
