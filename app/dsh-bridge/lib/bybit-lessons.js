




import { createHash } from 'node:crypto'
import path from 'node:path'
import { clockStamp } from './home.js'
import { lessonLine, quotedOf, readLessons, saidOnly, timesOf, writeLessons } from './lessons.js'
import { BRIDGE_DIR } from './paths.js'
import { toTw } from './tw.js'


export const TRADE_LESSONS_FILE = path.join(BRIDGE_DIR, 'bybit-lessons.json')

export const TRADE = { text: 200, also: 20, show: 6, judgeSees: 60 }


const TRADE_TALK = /下單|開單|掛單|[這那一張多空]單|倉|止損|止盈|槓桿|做多|做空|開多|開空|接多|接空|策略|進場|出場|bybit|模擬盤|模擬帳戶|合約|現貨|限價|市價|追高|抄底|k ?線|時間框架|趨勢|指標|技術分析|技術面|消息面|RSI|MACD|布林|均線|壓力位|支撐|BTC|ETH|比特|以太|黃金|行情|交易|盈虧|勝率|回撤|手續費|保證金|盯盤|插針|看盤|虧|賺|ICT/i
export const tradeTalk = (...texts) => TRADE_TALK.test(toTw(texts.map((t) => String(t ?? '')).join('\n')))


let line = Promise.resolve()






export async function noteTradeCorrection(me, herLast = '', { judge, ...rest } = {}) {
  const said = String(me ?? '').trim(), her = String(herLast ?? '').replace(/\s+/g, ' ').trim()
  if (said.length < 3 || said.length > 500 || !judge || !tradeTalk(said, her)) return null
  const turn = line.then(() => judgeTrade(said, her, { judge, ...rest }))
  line = turn.catch(() => null)
  return turn
}


async function judgeTrade(said, her, { judge, file = TRADE_LESSONS_FILE, now = Date.now(), had = '' }) {
  const have = readLessons(file).filter(x => !x.off).slice(-TRADE.judgeSees)
  const r = await judge(`下面是星夢對汀晚（AI）說的一句話（私訊或群組裡），和汀晚前一句說的。汀晚在 Bybit 有模擬帳戶和真帳戶，自己看盤、寫策略、下單。
判斷星夢這句是不是在糾正她的交易：她的策略（怎麼看盤、看哪個週期、憑什麼進出場、做多做空）或下單操作（止盈止損設在哪、槓桿和倉位多大、掛單撤單、什麼時候下、交易日記寫不寫）——指出她哪裡做得不對，或要她以後怎麼做。
這些都不算：只是問她狀況（「倉位還在嗎」「止損多少」「寫日記了嗎」）、叫她去看行情或去下一單、聊行情會漲會跌、講他自己的交易、糾正她講話的方式或她報錯的數字、誇她。
已經記過的（他以前說過的原話，意思一樣就算記過）：
${have.map((x, i) => `${i + 1}. ${x.said}`).join('\n') || '（還沒有）'}
汀晚前一句：${her.slice(0, 200) || '（沒有）'}${had ? `\n她那時的帳戶：${had}` : ''}
星夢這句：${said}
只輸出 JSON：{"correct": true 或 false, "same": 0 或 意思一樣的那一條的編號}`)
  if (r?.correct !== true) return null
  const target = (quotedOf(said) || her).slice(0, TRADE.text), text = said.slice(0, TRADE.text)
  const id = `trade:${createHash('sha1').update(said).digest('hex').slice(0, 10)}`
  
  const fresh = readLessons(file), same = Number(r?.same)
  const hit = fresh.find((x) => x.id === (Number.isInteger(same) && same >= 1 ? have[same - 1]?.id : id)) ?? fresh.find((x) => x.id === id) 
  if (hit?.off) return { off: hit.off } 
  const row = hit
    ? { ...hit, lastAt: now, times: timesOf(hit) + 1, also: [...(hit.also ?? []), { at: now, said: text, ...(target ? { her: target } : {}), ...(had ? { had } : {}) }].slice(-TRADE.also) }
    : { id, at: now, said: text, ...(target ? { her: target } : {}), ...(had ? { had } : {}) }
  
  writeLessons([...fresh.filter((x) => x !== hit), row], file)
  return row
}


const FEEDS = /(?<![營休保療培修素教涵滋調靜])養(?:(?:活|著|了|過)?(?:得起|不起)?(?:你|妳|您|我|他|她|咱|誰|自己|汀晚|晚晚|星夢)|活?(?:得起|不起)|[啊呀吧嘛啦喔嗎呢的了]*(?:$|[\s\p{P}]))/u



export async function noteEither(said, herLast, { tradeOn = () => true, speech = () => null, ...trade } = {}) {
  
  const words = toTw(saidOnly(said)).replace(/[\s\p{P}]/gu, '')
  if (/^(?:汀晚|晚晚)?那?(?:你|妳|快去|去)?(?:賺錢)?養我[啊呀吧嘛啦喔]?$/.test(words) && !FEEDS.test(toTw(quotedOf(said) || String(herLast ?? '')))) return null
  const row = tradeOn() ? await noteTradeCorrection(said, herLast, trade).catch(() => null) : null
  if (row?.off) return null
  return row ? { ...row, trade: true } : speech()
}



export function tradeLine(x) {
  const last = x.also?.at(-1)
  return `${lessonLine(x)}${last ? `（最近一次 ${clockStamp(new Date(last.at)).slice(5, 16)}：「${saidOnly(last.said)}」）` : ''}${x.had ? `（那時你的帳戶：${x.had}）` : ''}`
}





export function tradeLessonsText({ file = TRADE_LESSONS_FILE, n = TRADE.show } = {}) {
  const all = readLessons(file).filter(x => !x.off), last = (x) => x.lastAt ?? x.at
  if (!all.length) return ''
  const most = [...all].sort((a, b) => timesOf(b) - timesOf(a) || last(b) - last(a)).slice(0, Math.ceil(n / 2))
  const newest = all.filter((x) => !most.includes(x)).sort((a, b) => last(b) - last(a)).slice(0, n - most.length)
  const top = [...most, ...newest].sort((a, b) => last(a) - last(b))
  return [`星夢糾正過你交易的（他的原話，程式記下來的${all.length > top.length ? `；共 ${all.length} 條，這裡是他說過最多次的 ${most.length} 條和最近說的 ${newest.length} 條，read what=corrections 看全部` : ''}）：`, ...top.map((x) => `- ${tradeLine(x)}`)].join('\n')
}
