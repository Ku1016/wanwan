





import fs from 'node:fs'
import path from 'node:path'
import { HOME_DIR } from './home.js'

const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()



export const HIJACK = { said: 40, event: 90, hook: 220 /* 公開版省略內部註記 */, slangFile: path.join(HOME_DIR, 'notes', '學梗.md'), slang: 3 }



export function pickSlang({ file = HIJACK.slangFile, n = HIJACK.slang, rand = Math.random } = {}) {
  let names = []
  try { names = fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => (/^- ([^：:]{1,30})[：:]/.exec(l.trim())?.[1] ?? '').split(/[／/]/)).map(one).filter((x) => x && x.length <= 6 && !/底線|還沒收錄/.test(x)) } catch { return [] }
  const out = []
  while (out.length < n && names.length) out.push(...names.splice(Math.floor(rand() * names.length), 1))
  return out
}






export const NET_GLOSS = {
  笑死: '被逗到、覺得好笑', 草: '好笑或無言的一聲', 6: '對方的操作很秀或很離譜，回一個字', 絕了: '好到或爛到沒話說', 離譜: '太誇張、不合常理', 逆天: '離譜到極點',
  無語: '不知道該說什麼', 好傢伙: '驚訝、沒想到', 繃不住: '忍不住笑出來', 破防: '被戳到痛處、心態崩了', 擺爛: '乾脆不努力了', 典: '對方講了很老套的話，回一個字嘲他',
  急了: '對方被說中、開始跳腳', 樂: '看到好笑的事，回一個字', 麻了: '累到或無奈到沒感覺', 難繃: '又好笑又無奈', 紅溫: '氣到上頭', 抽象: '行為怪到看不懂',
  確實: '同意對方', 有一說一: '先講句公道話', 不是哥們: '對離譜的事表示「你認真的？」', 包的: '一定、沒問題', 我超: '驚嘆一聲', 蚌埠住了: '繃不住了',
  小丑: '白忙一場、被耍了', 下頭: '讓人掃興、倒胃口', 上頭: '一時衝動、沉迷進去', 躺平: '不爭了、隨便', 開擺: '開始擺爛', 算鳥: '算了',
}
export const NET_SLANG = Object.keys(NET_GLOSS)

export const glossed = (words = []) => words.map((w) => (NET_GLOSS[w] ? `${w}（${NET_GLOSS[w]}）` : w))

export function pickNet(n = 4, { list = NET_SLANG, rand = Math.random } = {}) {
  const pool = [...list], out = []
  while (out.length < n && pool.length) out.push(...pool.splice(Math.floor(rand() * pool.length), 1))
  return out
}


























export const STARTS = ['心裡話：']


export const HOOK_WAKE = /（潛意識：((?:他 \d+ 秒沒再說話|你 \d+ 分鐘前(?:自己傳了話|在這裡(?:接著|說「)))[^\n]*?)）(?=\n|$)/



function dropNotes(text) {
  let s = String(text ?? '').trimStart()
  while (s.startsWith('（')) {
    let depth = 0, i = 0
    for (; i < s.length; i += 1) { if (s[i] === '（') depth += 1; else if (s[i] === '）' && --depth === 0) break }
    if (i >= s.length) return ''
    s = s.slice(i + 1).trimStart()
  }
  return s
}







const LATE_BLOCK = /（小弟做完你交代的「([^\n]*?)」了，交回來的是：\n[\s\S]*?(?:\n）|$)(?:（你派小弟的時候(?:在回的是([^\n「」]{1,40})那句|他說的是)「([^\n]*?)」。）)?/

export const dropLate = (text) => String(text ?? '').replace(new RegExp(LATE_BLOCK.source, 'g'), '')

export function lateFact(text) {
  const m = LATE_BLOCK.exec(String(text ?? ''))
  if (!m) return ''
  return `${m[3] ? `${m[2] ?? '他'}說「${one(m[3]).slice(0, 24)}」的時候` : ''}我派了小弟去「${one(m[1]).replace(/^我?(?:派|叫|讓|請)?小弟(?:去|幫我|幫忙|幫)?\s*/, '').slice(0, 30)}」，他做完了，交回來的在上面`
}



export function openingText({ heard = '', who = '', slang = [], event = '', before = '' } = {}) {
  
  if (before) return `${before}\n${openingText({ heard, who, slang, event })}`
  
  const late = lateFact(event)
  if (late && (one(heard) || HOOK_WAKE.test(String(event)))) return `${late}。\n${openingText({ heard, who, slang, event: dropLate(event) })}`
  const m = /^([^：:\n]{1,30})[：:]\s*([\s\S]*)$/.exec(one(heard))
  
  
  
  const body = m ? m[2] : heard, replied = /^（回覆\s*(.+?)那則/.exec(body)?.[1]?.trim() ?? ''
  
  
  const rest = one(body.replace(/^（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）\s*/, '')), bare = one(rest.replace(/@你\s*/g, '')), at = /^@(\S+)\s*/.exec(bare)
  const to = replied && replied !== '你' ? replied : !replied && at ? at[1] : ''
  
  
  const mine = replied === '你' ? one(/^（回覆\s*你那則「([\s\S]*?)」）/.exec(body)?.[1] ?? '').slice(0, HIJACK.said) : ''
  const name = m ? m[1] : who, said = one(to && bare.startsWith(`@${one(to)}`) ? bare.slice(one(to).length + 1) /* 公開版省略內部註記 */ : to && at && at[1] === to ? bare.slice(at[0].length) : bare).slice(0, HIJACK.said)
  const tail = `${slang.length ? `（最近學的梗：${slang.join('、')}，順口才用）\n` : ''}${STARTS[0]}`
  
  
  if (!said && !one(heard)) {
    
    
    const hook = HOOK_WAKE.exec(String(event ?? ''))
    if (hook) {
      
      const mine = one(hook[1]).replace(/^你 /, '我 ').replace(/。你最後說/, '。我最後說').replace(/他這段時間在別的地方說的話：.*$/, '他這段時間在別的地方說過話').replace(/[。，、：:]+$/, '')
      return `${mine.length > HIJACK.hook ? `${mine.slice(0, HIJACK.hook)}…` : `${mine}。`}\n${tail}`
    }
    
    
    if (late) return `${late}。\n${tail}`
    
    
    
    
    const what = /沒有人在跟你說話/.test(event) ? '' : one(String(dropNotes(event)).split(/\n[ \t]*\n|\n(?=[ \t]*（)/)[0]).slice(0, HIJACK.event).trim()
    return `${what ? `${what.replace(/[。，、：:]+$/, '')}。` : '沒人叫我，自己醒的。'}\n${tail}`
  }
  
  const poke = /^（([^（）我]{1,8}?)你([^（）]{0,12})）$/.exec(said)
  
  if (poke && name) return `${name}${poke[1]}我${poke[2]}。\n${tail}`
  
  if (replied && replied !== '你' && /@你|晚晚|汀晚/.test(rest) && !rest.replace(/@你|晚晚|汀晚|[\s？?！!~～。.，,…]/g, '')) {
    const quoted = one(/^（回覆\s*.+?那則「([\s\S]*?)」/.exec(body)?.[1] ?? '').slice(0, HIJACK.said)
    return `${name || '有人'}引了${replied}那則${quoted ? `「${quoted}」` : ''}叫我。\n${tail}`
  }
  return `${said ? `${name ? `${name}${to ? `對${to}` : mine ? `回我那句「${mine}」` : ''}說` : ''}「${said}」` : `${name || '有人'}${mine ? `回了我那句「${mine}」` : `叫了${to || '我'}一聲`}`}。\n${tail}`
}
