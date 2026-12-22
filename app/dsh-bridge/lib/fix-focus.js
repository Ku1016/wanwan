
import { newWords } from './group-focus.js'
import { quotedOf } from './lessons.js'
import { toTw } from './tw.js'


const CHANGE = /(?:記得改(?:掉)?|改掉)(?:[吧啊呀啦喔好嗎了沒可以]*[\s，。！？!?…~～]*$|.{0,7}(?:口頭禪|語氣|用詞|說法|習慣|毛病|模板))/u
const FIX = /(?:這句|這個詞|用詞|口頭禪|說法).{0,8}(?:少用|別用|不要用|用太多|用多了)|(?:少用|別用|不要用).{0,6}(?:詞|這句|這種說法)|(?:別再|不要再|別一直|你又|你就知道)(?:重複|照抄|套模板|複讀)|語氣.{0,6}(?:好一點|好點|平靜|溫和|太衝|太兇)|注意.{0,3}語氣|好好說話|(?:你|妳)(?:又)?(?:理解錯|會錯意|聽錯)|我問的是(?!非)/u
const AGAIN = /^(?:汀晚|晚晚|我在幫你|我是認真的?|認真|改掉|改了沒|記住了沒|有聽到|有在聽|聽懂了沒|我說真的|別鬧|別再鬧|還是那句)(?:好嗎|了嗎|沒有|嗎|啦|啊|喔|欸)?$/u
const WINDOW = 10 * 60_000

const SHOW = /(?:不需要|不用|不要)再?(?:說|講|回|打)(?:這句|那句|這段|出來|這麼多|那麼多)|(?:其他|別的)(?:什麼)?都?不(?:用|要)(?:說|講|回|打)|^(?:你|妳)?(?:下次|以後|像我這樣)(?:你|妳)?(?:直接|只要|只需要|只用|就)(?:打|回|發|說)(?:一?個)?(?:問號|驚嘆號|標點|[?？!！])/u
const ASK_BACK = /^(?:(?:認真)?[?？]+|(?:你|妳)?(?:為什麼|怎麼)(?:你|妳)?突然(?:這樣|這麼)?(?:說|講|回覆|回(?=我|這|那|[「『“"?？]|$)).{0,24}|(?:你|妳)?突然(?:說|講|回)(?:些|了|的)?(?:什麼|啥)(?:呢|啊|呀|意思)?[?？]*)$/u


export const QUOTE_HEAD = /^（回覆 (.+?)那則(?:「([^\r\n]+)」)?(?:，那則有 \d+ 個圖或檔)?）(?:\r?\n|$)/u

export function privateLessonText(text) {
  const body = String(text ?? '').trim().replace(QUOTE_HEAD, '')
  const lines = body.split(/\r?\n/)
  const qq = /^（轉發了一段聊天記錄，共 (\d+) 則(?:，下面是前 (\d+) 則)?：$/.exec(lines[0])
  if (qq) {
    const count = Number(qq[2] ?? qq[1])
    if (!count || !lines[count]?.endsWith('）')) return ''
    return newWords(lines.slice(count + 1).join('\n').replace('[聊天記錄]', ''))
  }
  if (/^（轉發了.*一則.*）$/.test(lines[0])) lines.shift()
  return newWords(lines.join('\n'))
}


export function groupReplyParts(text) {
  const m = QUOTE_HEAD.exec(text)
  if (!m) return { words: newWords(text), quote: quotedOf(text) }
  return { words: newWords(text.slice(m[0].length)), quote: m[1] === '你' && m[2] ? m[2].replace(/…$/, '').trim() : '' }
}


const PARTICLES = '吧唄呗啊嘛呢啦哦喔呀欸耶咧'
export const TAIL = new RegExp('(?<![幹干])[' + PARTICLES + ']\\s*[。！？?!~～…]*$')
const AT_PAUSE = new RegExp('[' + PARTICLES + '咩唷嘞勒]$')

export const saidOnly = (s) => String(s ?? '').replace(/（[^）]*）/g, '').replace(/@\S+/g, '').replace(/\[[^\]]*\]/g, '').trim()


export function particleFact(mine = []) {
  const recent = mine.map(saidOnly).filter(Boolean).slice(-8)
  if (recent.length < 8) return ''
  const count = recent.filter(s => s.split(/[\s，,。！？!?~～…、.]+/u)
    .some(word => !/[幹干做]嘛$/.test(word) && AT_PAUSE.test(word))).length
  return count >= 5 ? '（你在這個群最近 8 則裡，有 ' + count + ' 則在停頓或句尾帶語氣詞。）' : ''
}


function directText(text) {
  const raw = String(text ?? '').trim()
  const head = QUOTE_HEAD.exec(raw)
  return (!head || head[1] === '你') && !/，那則有 \d+ 個圖或檔|（(?:傳了|轉發|他回覆|你們這一串)|沒交到你手上|\[|[@＠](?!你(?:\s|$))/u.test(raw)
}

const TEACH = /^我(?:是|現在|剛剛)?在教你(?:說話|怎麼回(?:話|覆)?)?(?=$|[，。！？!?,啊啦欸耶])/u

const toneText = words => toTw(words).replace(/\s+/g, '').replace(/^(?:汀晚|晚晚)[，,]?/, '').replaceAll('妳', '你')


export function toneTalk(words, allowShort = true) {
  const s = toneText(words)
  if (!s || /[「」『』“”">＞]|(?:他|她|歌)的?語氣|用.{0,8}語氣(?:來)?(?:說|講|唸|念|回)/u.test(s)) return false
  if (allowShort && /^(?:怎麼)?(?:又(?:在|開始|這麼)?|還在|還(?:是)?這麼|太|這麼)(?:激動|不耐煩|頂嘴|回嘴|嗆|[兇凶])(?:了|起來了?)?(?:嗎|喔|哦|啊|啦|欸|吧)?[\p{P}]*$/u.test(s)) return true
  if (TEACH.test(s)) return true
  
  const direct = s.replace(/^(?:真的嗎[？?]|我覺得|我是不是說過了?|有說過|那剛講完|還有)[，,]?/u, '')
    .replace(/^(?:我)?(?:在)?教導?你的?時候/u, '')
  
  const feedback = /^(改改|改一改|改一下)?[，,。]?(你(?:這|的|剛才的|說話的|講話的)?)?(?:語氣|口氣)((?:真的|還是|好像)?(?:有點|有些|有一點)?(?:不太好|不怎麼好|不好|太差|很差|差|太重|重|[衝沖兇凶]))?(?:了|啊|啦|喔|欸|耶|吧)?[\p{P}]*$/u.exec(direct)
  if (feedback && (feedback[1] || feedback[3])) return Boolean(feedback[2] || allowShort)
  
  const mouth = /^(?:注意(?:你的?)?口氣|(你(?:這|的|剛才的|說話的|講話的)?)?口氣(?:(?:太|很|這麼|那麼)[衝沖兇凶嗆]|(?:能不能|可不可以|可以)?(?:好一點|好點|溫和一?點|平靜一?點)|(?:不要|別|不准)(?:再|這麼|那麼|太)*(?:[衝沖兇凶嗆差]|不好)))(?:了|啊|啦|喔|欸|耶|吧)?[\p{P}]*$/u.exec(direct)
  if (mouth) return Boolean(mouth[1] || direct.startsWith('注意') || allowShort)
  if (/^(?:注意)?(?:你(?:這|剛才的|的)?)?語氣(?:問題|忘了|第幾次|平靜|好一點|好點|溫和|太|不要|別|能不能好|怎麼|又|很|就|[，,。！？!?]|$)/u.test(direct)) return true
  if (/^你(?:說話|講話|情緒)?(?:怎麼|這|也|都|快|又|再|已經|開始|這麼|這樣|太|很|好|一直|變成){0,5}(?:嗆(?!到|水)|頂嘴|回嘴|不耐煩|激動|太收|無感情|[兇凶])/u.test(direct)
      || /^你(?:說話|講話)?(?:太|好|很|這麼|那麼)[衝沖]/u.test(direct)) return true
  return /^(?:你(?:情緒|說話|講話)?)?(?:別|不要|不[准準]|少|可以適度)(?:動不動就|再|一直|這麼|那麼|那樣)?(?:激動|嗆(?!到|水|他|她)|頂嘴|回嘴|反駁(?!他|她|別人))|^嗆可以|^你?(?:不用這麼收(?:斂)?|收斂一點)/u.test(direct)
}

const TONE_MS = 15 * 60_000

const timely = (at, now) => at <= now && now - at < TONE_MS


export function createToneFocus() {
  const recent = new Map()
  return (key, text, at, now, allowShort = true) => {
    for (const [k, rows] of recent) if (!rows.some(r => timely(r.at, now))) recent.delete(k)
    const words = privateLessonText(text).replace(/\s+/g, ' ').trim()
    let rows = (recent.get(key) ?? []).filter(r => timely(r.at, now))
    if (timely(at, now) && words.length <= 200 && toneTalk(words, allowShort && directText(text))) {
      rows = [...rows.filter(r => r.words !== words), { at, words }].slice(-2)
      recent.set(key, rows)
    }
    return rows
  }
}


const timedWords = (r, now) => `${Math.floor((now - r.at) / 60_000) || '不滿 1'} 分鐘前，星夢說：「${r.words}」`


export function toneFact(rows, now, seen) {
  const facts = []
  for (const r of rows) {
    if (!timely(r.at, now) || seen.has(r.words)) continue
    const text = toneText(r.words)
    if (TEACH.test(text) && !toneTalk(text.replace(TEACH, '').replace(/^[啊啦欸耶\p{P}]+/u, ''))) continue
    seen.add(r.words)
    facts.push(timedWords(r, now))
  }
  return facts.join('\n')
}


export function toneDraft(a, rows, now, exclusive) {
  const active = rows?.filter(r => timely(r.at, now))
  if (!active?.length) return a
  const draft = { ...a, phrases: [], used: a.used.filter(w => !/^(?:知道了?|好|行|嗯|明白)$/.test(toTw(w))) }
  if (exclusive) return draft
  const available = 2 - (a.fixNote?.match(/^星夢(?:的原話|接著說)：/gm)?.length ?? 0)
  if (available <= 0) return draft
  const earlier = active.filter(r => !a.target.includes(r.words) && !a.fixNote?.includes(r.words))
    .slice(-available).map(r => timedWords(r, now))
  if (earlier.length) draft.fixNote = [...earlier, a.fixNote].filter(Boolean).join('\n')
  return draft
}


export function doubtsClaim(words) {
  const s = toTw(words).replace(/[\s\p{P}]/gu, '')
  return /^(?:汀晚|晚晚)?[你妳](?:是不是)?又?(?:產生幻覺|幻覺|在?亂編|在?瞎編|在?胡編|編的|編了|在編)了?[嗎吧啦啊呀]?(?:晚晚|汀晚)?$/u.test(s)
    || /^我(?:哪有|(?:從來)?沒有?)(?:說過|講過).{0,24}$/u.test(s)
}


export function createFixFocus() {
  const recent = new Map()
  return (key, text, now, last = '', { group = false, quotedSelf } = {}) => {
    if (!key) return ''
    for (const [k, x] of recent) if (now < x.at || now - x.at > WINDOW) recent.delete(k)
    const parts = group ? groupReplyParts(text) : { words: newWords(text), quote: quotedOf(text) }
    const words = parts.words.replace(/\s+/g, ' ').trim()
    const tw = toTw(words)
    const before = recent.get(key)
    recent.delete(key)
    const next = before && !(group && text.startsWith('（回覆 ')) && AGAIN.test(tw.replace(/[\s\p{P}]/gu, ''))
    if (next && before.count >= 3) return ''
    const quote = group && quotedSelf === false ? '' : parts.quote
    const quotedWords = group && quotedSelf === true && quote ? tw.replace(/\s/g, '') : ''
    const asking = ASK_BACK.test(quotedWords) ||
      (group && (!text.startsWith('（回覆 ') || quotedSelf === true) && doubtsClaim(words))
    const change = CHANGE.test(tw) && !/鬧鐘|圖片|背景|檔案|密碼|行程|設定|程式碼|備忘錄|排程|桌布|頭像/.test(tw)
    if (!next && !FIX.test(tw) && !change && !SHOW.test(quotedWords) && !asking) return ''
    const point = next ? { ...before, count: before.count + 1 }
      : { at: now, count: 0, said: words.slice(0, 200), her: (quote || last).slice(0, 160), cited: Boolean(quote) }
    if (!asking) recent.set(key, point) 
    return [point.her && (point.cited ? '你被引用的話' : '你前一句') + '：「' + point.her + '」',
      '星夢的原話：「' + point.said + '」', next && '星夢接著說：「' + words + '」'].filter(Boolean).join('\n')
  }
}

const DRAFT = /^(?:那|所以|然後|但)?(?:我?(?:可以|直接|打算|準備|就|會|想|決定|不如|應該)(?:這樣|這麼)?(?:回他|回覆他|跟他說|對他說|回答他|說|回覆|回|講)|回他|跟他說|對他說|回答他)\s*[：:「『“"]/u
const GUESS = /(?:他|星夢).{0,12}(?:可能|大概|八成|估計|應該|看起來|是不是|多半).{0,8}(?:想|故意|鬧|開玩笑|逗|試探|在測|裝)|(?:他|星夢).{0,10}(?:在|又|只是).{0,8}(?:開玩笑|逗我|裝可憐|鬧著玩|撒嬌)|帶點.{0,6}撒嬌的調調/u
const QUIET = /不說話|不插話|先看著|不回覆|保持沉默|不打算說話|不想說話/u


function speakers(seen) {
  const rows = { her: [], owner: [] }
  for (const line of String(seen).split('\n')) {
    const m = /^(?:\[[^\]]+\]\s*)?(你|星夢)(?:被引用的話|前一句|的原話|接著說)?：(.+)$/u.exec(line)
    if (m) rows[m[1] === '你' ? 'her' : 'owner'].push(toTw(newWords(m[2])).replace(/\s/g, ''))
  }
  return rows
}


export function fixTrim(analysis, seen, { group = false } = {}) {
  const trimmed = [], kept = [], views = []
  const known = speakers(seen)
  let ownerContinues = false
  const parts = String(analysis ?? '').match(/(?:「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|[^，,。！？!?；;\n])+[，,。！？!?；;\n]*/gu) ?? []
  for (const part of parts) {
    const s = toTw(part)
    const quotes = [...s.matchAll(/[「『“"]([^」』”"]+)[」』”"]/gu)]
    const lead = quotes.length ? s.slice(0, quotes[0].index) : s
    const speech = /^(星夢|他|我)(?:在群裡|在群組|在私訊|剛才|剛剛|剛|之前|曾經|已經|又|還|偏|就|當時|才)*(?:說|回|答|拒絕|表示|講)(?:過|了|他|覆|應|道|我|說|一句|的是){0,4}[：:\s]*$/u.exec(lead)
    
    const continued = ownerContinues && quotes.length && /^\s*(?:說|講)[了道]?[：:\s]*$/u.test(lead)
    ownerContinues = false
    const source = continued ? known.owner : speech && known[speech[1] === '我' ? 'her' : 'owner']
    const misquote = source && quotes.some(m => !source.some(line => line.includes(m[1].replace(/\s/g, ''))))
    const draft = DRAFT.test(s.trim())
    if (!QUIET.test(lead) && (draft || misquote || GUESS.test(lead))) {
      ownerContinues = group && !draft && !misquote && /^\s*(?:星夢|他)/u.test(lead) && /[，,]$/u.test(s)
      
      const prev = toTw(kept.at(-1) ?? '')
      if (draft && /^(?:但|可是|所以)?我(?:不)?(?:想|打算|準備)[^，。！？「」]+[，,]$/u.test(prev) && !QUIET.test(prev)) {
        views.push(kept.pop().replace(/[，,]$/u, ''))
      }
      trimmed.push(part)
    } else kept.push(part)
  }
  return { text: kept.join('').replace(/[，,]\s*$/u, '。'), view: views.join('。'), trimmed }
}
