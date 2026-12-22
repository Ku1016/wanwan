












const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()


export function freshPoke(heard, said, own) {
  if (!/^（[^（）我]{1,8}?你[^（）]{0,12}）$/u.test(heard)) return false
  const ask = /^(?:你|又)?(\p{Script=Han})我?(?:幹嘛|幹啥|做什麼)[啊呀啦嘛呢喔哦]*$/u
  const action = s => ask.exec(s.replace(/[\p{P}\s]/gu, ''))?.[1]
  const verb = action(said)
  return Boolean(verb && heard.includes(verb) && !own.some(s => action(s) === verb))
}


export function labelDenial(words, said) {
  const label = /^哪來的([\p{Script=Han}]{2,8}?)[啊呀啦嘛呢]*[～~!！?？。]*$/u.exec(one(said))?.[1]
  if (!label) return false
  const claim = /^(?:(?:晚晚|汀晚)[，, ]*[你妳]?|[你妳這])(?:就|真|真的|果然)?是(?:一?個)?([\p{Script=Han}]{2,8}?)[啊呀啦喔哦]*[～~!！。]*$/u.exec(one(words))
  return claim?.[1] === label
}


export function faultQuestion(words, said) {
  const m = /^哪(?:裡|裏|里|邊|一段|一處)\s*(有?bug|出錯|報錯|卡住|當機|死機|閃退|崩潰|斷線)\s*了?[啊呀啦嗎呢吧欸耶喔哦～~!！?？。\s]*$/iu.exec(one(said))
  if (!m) return false
  if (m[1] === '出錯') return /(?<![看找])出錯(?!字)/u.test(words)
  return /bug/i.test(m[1]) ? /\bbug\b/i.test(words) : words.includes(m[1])
}

const COMMON = new Set('的了是我你他她它們们這这那就不也都還还在有沒没要會会能說说什麼么怎樣样個个一下吧呢啊嗎吗呀哈喔哦欸誒嘛啦著着到得很太再又才把被給给讓让跟和對对好來来去看想做過过可以只而且所因為为但如果然後后時时候裡里上中下多少大小點点些啥咋真行唄呗妳'.split(''))

const PLAIN = new Set('晚晚 汀晚 星夢 幹嘛 幹啥 知道 自己 現在 已經 今天 明天 昨天 剛才 真的 覺得'.split(' '))

const ASKW = '(?:誰|啥|什麼|甚麼|哪個|哪|幹嘛|幹啥|做什麼|多少|幾個意思)'
const ASK_ALL = new RegExp(ASKW, 'g'), ASK_HEAD = new RegExp(`^${ASKW}`), LINK = /^(?:我|你|他|她|是|個)/, LETTER = /[\p{L}\p{N}]/u

const BEFORE = /你這(?:一)?(?:聲|句|個|話)?$|這(?:一)?(?:聲|句)$|又$|就一個$/, AFTER = /^(?:就完了|就沒了|就沒啦|是吧|還|個頭)/

const MOVE = /(?:^|[\s，。！？~～…、])(?:那)?你這(?:是|樣是|個是)/





const DENY = /哪有|哪裡|什麼時候|甚麼時候|哪時候|怎麼就/

const moreFrames = (c, his, n) => {
  const key = (x) => !PLAIN.has(x) && [...x].some((ch) => !COMMON.has(ch) && LETTER.test(ch) && !/[誰啥甚哪幹幾]/.test(ch)) 
  const d = n <= 12 && !DENY.test(his) ? DENY.exec(c) : null
  if (d) { const ch = [...c.slice(d.index + d[0].length)].find((x) => key(x) && his.includes(x) && !'晚汀夢'.includes(x)); if (ch) return ch }
  for (let i = 0; i < c.length; i += 1) for (let j = i + 1; j <= Math.min(c.length, i + 4); j += 1) { const x = c.slice(i, j); if (his.includes(x) && key(x) && c[j] === '就' && c.startsWith(x, j + 1)) return x }
  const m = /^(?:那|好)?就(.{2,6}?)(?:吧|唄)$/.exec(c)
  if (m) for (let i = 0; i + 2 <= m[1].length; i += 1) { const x = m[1].slice(i, i + 2); if (his.includes(x) && key(x)) return x }
  return ''
}


export const heardBare = (s) => one(s)
  .replace(/（回覆[\s\S]*?那則(?:「[\s\S]*?」)?(?:，那則有 \d+ 個圖或檔)?）/g, '')
  .replace(/（(?:他傳了|傳了 ?\d|他回覆的那則|你在這個群|群裡這幾分鐘|這 \d+ 分鐘)[\s\S]*?）/g, '')
  .replace(/@\S+\s*/g, '').replace(/\[[^\]]*\]/g, '')
  .replace(/[\s，。！？、~～…·.,!?「」『』"'“”（）()：:；;]/g, '')

const clauses = (s) => one(s).split(/[\s，。！？~～…、]+/).map((c) => c.replace(/[「」『』"'“”（）()：:；;.,!?]/g, '')).filter(Boolean)

const asks = (c, his) => (c.match(ASK_ALL) ?? []).some((w) => !his.includes(w))

const framed = (c, x, his) => { const i = c.indexOf(x); return i >= 0 && (asks(c, his) || BEFORE.test(c.slice(0, i)) || AFTER.test(c.slice(i + x.length))) }

const taken = (his, c) => {
  let best = ''
  for (let i = 0; i < c.length; i += 1) for (let j = i + 2; j <= c.length; j += 1) {
    const x = c.slice(i, j)
    if (!his.includes(x)) break
    if (x.length > best.length && !PLAIN.has(x) && [...x].some((ch) => !COMMON.has(ch)) && framed(c, x, his)) best = x
  }
  return best
}



export function echoFrame(heard, said) {
  if (!one(heard) || !one(said)) return ''
  const his = heardBare(heard), n = [...his].length
  for (const c of his ? clauses(said) : []) {
    
    const x = taken(his, c)
    if (x) return x
    
    if (n <= 2 && c !== his && framed(c, his, his)) return his
    
    if (n <= 30) for (let i = 0; i < Math.min(2, c.length); i += 1) {
      const w = !COMMON.has(c[i]) && LETTER.test(c[i]) && his.includes(c[i]) ? ASK_HEAD.exec(c.slice(i + 1).replace(LINK, ''))?.[0] : ''
      if (w && !his.includes(w)) return c[i]
    }
    
    const k = n <= 30 ? c.indexOf('上癮') : -1
    if (k > 0 && !COMMON.has(c[k - 1]) && LETTER.test(c[k - 1]) && his.includes(c[k - 1])) return c[k - 1]
    
    if (n >= 2 && n <= 4 && [...his].some((ch) => !COMMON.has(ch)) && asks(c, his)) { let k = 0; for (const ch of c) if (ch === his[k]) k += 1; if (k === his.length) return his }
    
    const more = moreFrames(c, his, n)
    if (more) return more
  }
  return MOVE.test(one(said)) ? '你這是' : ''
}
