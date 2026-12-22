


import fs from 'node:fs'





export const TOOLBOX = { days: 7, always: { private: ['group_wake', 'pending', 'see_image', 'discord_say'], group: [] }, never: ['discord_say'] }


const TOPICS = {
  bybit: /bybit|幣|币|倉|仓|單子|下單|下单|止盈|止損|止损|槓桿|杠杆|合約|合约|行情|盤面|盘面|帳戶|账户|餘額|余额|交易|盈虧|盈亏|美金|\b(?:btc|eth|sol|usdt?|[a-z0-9]{2,12}usdt)\b/i,
  sing: /唱|歌|音域|音檔|音频|翻調|調音|伴奏|調子|sing\b|youtu\.be|youtube\.com/i,
  alarm: /鬧鐘|闹钟|提醒|叫醒|幾點叫|几点叫|叫我|休息|幾點醒|几点醒|alarm\b/i,
  my_files: /寫|写|筆記|笔记|日記|日记|想法|認識|认识|目錄|目录|人設|人设|檔案|文件|my_files|\.md\b/i,
  remember: /記|记|忘|印象|想起|remember/i,
  group_log: /群|誰說|谁说|聊天紀錄|聊天记录|剛才|刚才|剛剛|刚刚|group_log/i,
  qq: /qq|戳|表情|發圖|发图|傳圖|传图/i,
  bili: /bilibili|b23\.tv|B\s*站|BV[0-9a-z]{10}|影片|视频/i,
  read_web_page: /https?:\/\/|網頁|网页|網址|网址|連結|链接|接著讀|接着读|下一段|read_web_page/i,
}


export function topicTools(tools, common, group) {
  const pinned = TOOLBOX.always[group ? 'group' : 'private']
  return common.filter(name => {
    const t = tools.get(name)
    return t && TOPICS[name] && !pinned.includes(name) && !t.handy &&
      (t.description?.length ?? 0) + JSON.stringify(t.parameters ?? {}).length >= 500
  })
}


export function restTopic(text, previous = false) {
  const s = String(text ?? '').trim()
  if (/休息|\b(?:end_)?rest\b(?!\s*api\b)/i.test(s)) return true
  if (!previous || [...s].length > 12) return false
  const q = s.replace(/[\s，,。.!！?？…~～]/g, '').replace(/^(?:可是|但是|那)?你?/, '')
  if (/^(?:真的?[嗎吗]|再試一次|再试一次)$/.test(q)) return true
  const action = q.replace(/^(?:真的?|到底|[還还]是?|又|根本)/, '').replace(/[嗎吗呢啊吧啦耶]$/, '')
  return /^(?:有[沒没]有|[沒没]有?|有)$/.test(action) ||
    /^(?:有[沒没]有|[沒没]有?|有)?(?:調用|调用|用|執行|执行|啟動|启动|生效|設好|设好|成功|做|開|开|關|关|取消|結束|结束|睡)[了過过]?$/.test(action)
}

const SONG_REQUEST = /翻唱|點歌|点歌|找.{0,24}(?:歌|原唱|伴奏)|唱(?:一首|首|一下|《)|幫我唱|帮我唱/
const SONG_PROGRESS = /進度|进度|到哪|好了[嗎吗沒没]|唱完|唱好|停掉|取消/
const SONG_SOURCE = /https?:\/\/|b23\.tv\/|BV[0-9a-z]{10}/i


function songText(text) {
  return String(text ?? '').split('（轉發了')[0].replace(/^.*（回覆.*$/gm, '').trim()
}


export function videoPath(u) {
  if (!/^https?:$/.test(u.protocol) || !/^(?:(?:www|m)\.)?bilibili\.com$/.test(u.hostname)) return ''
  return /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/.exec(u.pathname)?.[1] ?? ''
}


export function youtubeId(u) {
  if (!/^https?:$/.test(u.protocol)) return ''
  const id = u.hostname === 'youtu.be' ? /^\/([\w-]{11})\/?$/.exec(u.pathname)?.[1]
    : /^(?:(?:www|m|music)\.)?youtube\.com$/.test(u.hostname)
      ? u.pathname === '/watch' && u.searchParams.getAll('v').length === 1 ? u.searchParams.get('v') : /^\/(?:shorts|live)\/([\w-]{11})\/?$/.exec(u.pathname)?.[1]
      : ''
  return /^[\w-]{11}$/.test(id ?? '') ? id : ''
}


export function songRefs(text, group = false) {
  const ids = []
  
  const code = group && /^(?:(?:youtube|yt)(?:\s*id)?[：:\s]+)?([\w-]{11})$/i.exec(String(text).trim())
  if (code) return ['yt:' + code[1]]
  const refs = /(?:https?:\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,}(?=[/?#]))[^\s，。！？、）「」]+|\bBV[0-9a-z]{10}\b/gi
  for (const raw of String(text).match(refs) ?? []) {
    if (/^BV[0-9A-Za-z]{10}$/.test(raw)) { ids.push(raw); continue }
    try {
      const link = raw.replace(/[.!?,;:)\]】>]+$/, '')
      const u = new URL(/^https?:/i.test(link) ? link : 'https://' + link)
      const bv = videoPath(u)
      if (bv) ids.push(bv)
      const yt = group && youtubeId(u)
      if (yt) ids.push('yt:' + yt)
      if (u.hostname === 'b23.tv' && /^\/[0-9a-zA-Z]+\/?$/.test(u.pathname)) ids.push('b23.tv/' + u.pathname.split('/')[1])
    } catch { /* 公開版省略內部註記 */ }
  }
  return ids
}


export function songSources(now) {
  const seen = new Map()
  
  const found = (sid, ids) => {
    const t = now()
    for (const [key, until] of seen) if (until < t) seen.delete(key)
    for (const id of ids) seen.set(sid + '\0' + id, t + 15 * 60_000)
  }
  
  const hear = (sid, text) => found(sid, songRefs(songText(text)))
  return { hear, found, has: (sid, id) => seen.get(sid + '\0' + id) >= now() }
}


export function songTopic(text, previous = false) {
  const s = songText(text)
  
  if (SONG_REQUEST.test(s) || /[來来]一首(?!\s*[詩诗])|想[聽听]你唱|(?:能不能|可以|能|麻煩你|麻烦你)唱/.test(s)) return true
  if (/(?:^|[\s，,。！!？?])(?:請|请|能不能|能|可以|麻煩|麻烦)?你?(?:[給给幫帮]我)?再?[來来]首(?!\s*[詩诗爾尔都頁页次])/.test(s)) return true
  if (/唱完|唱好|(?:唱|歌|音域)(?:的)?(?:進度|进度|到哪|好了[嗎吗沒没])|(?:停掉|取消).{0,6}(?:唱歌|這首歌|这首歌|量音域)/.test(s)) return true
  if (!previous || [...s].length > 12) return false
  const q = s.replace(/[\s，,。.!！?？…~～]/g, '').replace(/^(?:那|所以|可是|但是)?你?/, '')
  
  if (!/[?？]/.test(s) && /^(?:有|[沒没]有?|好了|成功了?|[找搜]到了)[啊啦]?$/u.test(q)) return false
  if (/^(?:拜[託托]你?了?|去吧|快[點点]|再(?:找|搜|[試试])?一次|[進进]度呢|到哪了)$/.test(q)) return true
  if (/^(?:好|[現现]在|快[點点]?)?去?唱[吧啊呀啦]?(?:(?:害)?我等.{0,3}久)?$/.test(q)) return true
  if (/^(?:只要|只需要)(?:[調调]用|用)工具(?:就好|而已)[欸啊啦]?$/.test(q)) return true
  const action = q.replace(/^(?:再一次)?你?(?:到底|真的?|[還还]是?|又|根本)?/, '').replace(/[嗎吗呢啊吧啦]$/, '')
  if (/^(?:有[沒没]有|[沒没]有?|有|[沒没]有?唱|好了(?:[沒没]有?)?)$/.test(action)) return true
  return /^(?:有[沒没]有|[沒没]有?|有)?(?:[找搜][到過过]?|(?:[調调]用|用)(?:工具)?|[執执]行|[開开]始|成功|量音域|唱好|唱完)了?(?:[沒没]有?)?$/.test(action)
}


export function turnTools(topics, text, restTurn = false, songTurn = false, dm = false) {
  const song = dm ? songText(text).replace(/唱片/g, ' ') : text
  const wanted = new Set(topics.filter(name => TOPICS[name].test(name === 'sing' || name === 'bili' ? song : text)))
  if (restTurn) wanted.add('alarm')
  
  if (songTurn) wanted.add('sing')
  if ((songTurn || SONG_REQUEST.test(song)) && (!SONG_PROGRESS.test(song) || (songTurn && !dm && /找|搜/.test(song))) && !SONG_SOURCE.test(song)) {
    wanted.add('sing')
    wanted.add('bili')
  }
  if (/https?:\/\/[^\s]+/i.test(text)) wanted.add('read_web_page')
  if (/bilibili\.com\/|b23\.tv\/|\bBV[\da-z]{10}\b/i.test(song)) wanted.add('bili')
  return wanted
}


export function toolUses(file, since) {
  const uses = new Map()
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return uses }
  for (const line of text.split('\n')) {
    let r
    try { r = line && JSON.parse(line) } catch { continue }
    if (r?.name && Number(r.at) >= since) uses.set(r.name, (uses.get(r.name) ?? 0) + 1)
  }
  return uses
}


export function handTools({ names, uses = new Map(), take, always = [], never = TOOLBOX.never, fallback = [] }) {
  const have = new Set(names), out = []
  const rank = (n) => (fallback.includes(n) ? fallback.indexOf(n) : fallback.length)
  const add = (n, sure = false) => { if (n !== 'helper' && out.length < take && have.has(n) && (sure || !never.includes(n)) && !out.some((o) => o.name === n)) out.push({ name: n, uses: uses.get(n) ?? 0 }) }
  for (const n of always) add(n, true)
  for (const [n] of [...uses].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))) add(n)
  for (const n of fallback) add(n)
  return out
}


const memo = new Map()
export function handFor(kind, names, { file, take, fallback = [], now = Date.now(), days = TOOLBOX.days } = {}) {
  const day = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const sig = `${day}|${[...names].sort().join(',')}`
  const key = `${file}|${kind}`
  if (memo.get(key)?.sig !== sig) {
    const uses = toolUses(file, now - days * 86_400_000)
    memo.set(key, { sig, list: handTools({ names, uses, take, always: TOOLBOX.always[kind] ?? [], fallback }).map((t) => t.name) })
  }
  return memo.get(key).list
}
