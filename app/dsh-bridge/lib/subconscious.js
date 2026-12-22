


import { chatConfig, JUDGE } from './recall.js'
import { clockStamp } from './home.js'










export const SUB = { selfFollowMs: 3 * 60_000, followMs: 15_000, urgeEveryMs: 30 * 60_000, urgeGapMs: 30 * 60_000, urgeWaitMs: 3 * 3600_000, dailyMax: 80, rounds: 4, urgeRounds: 12, timeoutMs: 30_000, factsChars: 200 }



const lines = (rows) => rows.map((r) => [String(r.me ?? '').trim() ? `星夢：${String(r.me).trim()}` : '（汀晚自己找他）', ...(r.her ?? []).map((h) => `汀晚：${String(h).trim()}`)].join('\n')).join('\n')



export async function askJudge(prompt, { cfg = chatConfig(), fetchFn = fetch, effort = 'low', timeoutMs = SUB.timeoutMs } = {}) {
  if (!cfg) return null
  try {
    const res = await fetchFn(`${cfg.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` }, body: JSON.stringify({ model: JUDGE.model, temperature: 0, ...(effort === 'off' ? { thinking: { type: 'disabled' } } : { reasoning_effort: effort }), response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    return JSON.parse((await res.json()).choices[0].message.content)
  } catch { return null }
}








export async function judgeFollow(rows, ask = askJudge, { elsewhere = '', self = false, quietMs = SUB.followMs } = {}) {
  const quiet = quietMs >= 120_000 ? `${Math.round(quietMs / 60_000)} 分鐘` : `${Math.round(quietMs / 1000)} 秒`
  const prompt = `下面是星夢和汀晚（AI）最近的私訊。${self ? `最後是汀晚自己主動找星夢，之後 ${quiet}私訊沒有新的話` : `汀晚剛回完，星夢 ${quiet}沒再說話`}。
${elsewhere ? `星夢這段時間在別的地方說的話：\n${elsewhere}` : '星夢這段時間在私訊和群組都沒說話。'}
判斷這段對話有沒有留下「話口」，讓汀晚有理由再說一則：
- ${self ? '汀晚最後一句是在問星夢、或話明顯沒講完' : '汀晚的話明顯沒講完（講到一半）'}
- 汀晚最後在講的事，她自己還有接得下去的部分
- 星夢最後一則有汀晚還沒回應到的部分（例如問了兩件事只回了一件）
- 星夢最後一則在講汀晚自己、在等她的反應
- 星夢問到汀晚自己（喜不喜歡、重不重要、覺得怎樣），汀晚只回了很短的一句、沒講為什麼或怎麼樣，她自己還有得說
只是禮貌收尾、話題自然結束、星夢說要去忙或睡了，都算沒有話口。${self ? '' : '\n汀晚最後一句是在問星夢（他可能還在打字），或是叫他等一下、說自己正在做某件事等結果（唱歌、查東西、小弟還在做），也算沒有話口。'}
只輸出 JSON：{"open": true 或 false, "facts": "有話口時用一兩句講事實：汀晚最後講到哪（引用原話）、星夢這段時間在做什麼（照上面寫的，沒寫就是沒說話）；不要寫成在等他回答，不要建議她說什麼"}

${lines(rows)}`
  const j = await ask(prompt)
  if (!j || typeof j !== 'object') return null
  return { open: j.open === true, facts: String(j.facts ?? '').trim().slice(0, SUB.factsChars) }
}



export async function judgeGroupHook(rows, quietMs, ask = askJudge) {
  const text = rows.map((r) => `${r.mine ? '汀晚' : r.speaker}：${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 150)}`).join('\n')
  const prompt = `下面是一個群組最近的聊天，汀晚是 AI。汀晚說了最後一句，之後 ${Math.max(1, Math.round(quietMs / 60_000))} 分鐘群裡沒人說話。判斷汀晚自己有沒有接得下去的話口：
- 汀晚最後在講的事還沒講完、她自己還有能補的
- 汀晚最後一句在問群裡的人、或丟了一個話題
只是附和、收尾、話題自然結束，都算沒有。
只輸出 JSON：{"open": true 或 false, "facts": "有話口時用一兩句講事實：汀晚最後講到哪（引用原話）、之前在跟誰聊什麼；不要寫成在等別人回答，不要建議她說什麼"}

${text}`
  const j = await ask(prompt)
  if (!j || typeof j !== 'object') return null
  return { open: j.open === true, facts: String(j.facts ?? '').trim().slice(0, SUB.factsChars) }
}





export const PATIENCE_EVENTS = ['unreasonable', 'repeat', 'attack', 'perfunctory']


export async function judgePatience(text, recent = '', ask = (p) => askJudge(p, { effort: 'off' }), seen = () => {}) {
  const t = String(text ?? '').trim()
  if (!t) return 'none'
  const one = t.includes('\n') ? '這幾句' : '這句' 
  const j = await ask(`下面是別人剛對汀晚（AI）說的話${recent ? '，前面附了最近的對話（舊到新）' : ''}。判斷剛說的${one}有沒有下面其中一種情形，都沒有就是 none：
unreasonable：要求不合理（做不到、強人所難）
repeat：同一件事又說一遍、一直追問同一件事（要看前面的對話）
attack：衝著她本人來的（罵她、羞辱她）
perfunctory：敷衍（只回嗯、哦、隨便，明顯不想聊）
開玩笑、互損、正常的要求、第一次問、問她什麼意思或說看不懂她的話、只是在聊天都算 none；她說了要做、說已經做了的事沒做到，他再問、追問她到底做了沒，也算 none（他再問是因為她沒做）。
${recent ? `最近的對話：\n${String(recent).trim().slice(-1500)}\n\n` : ''}剛說的${one}${one === '這句' ? '' : '（每行是一個人說的）'}：${t.slice(0, 800)}

只輸出 JSON：{"event": "none" 或上面四個之一, "why": "一句話"}`).catch(() => null)
  const event = PATIENCE_EVENTS.includes(j?.event) ? j.event : 'none'
  if (j) seen({ event, why: String(j.why ?? '').slice(0, 80), text: t.slice(0, 80) })
  return event
}

export const groupChat = (rows) => rows.map((r) => `${r.mine ? '汀晚' : r.speaker}：${String(r.text ?? '').replace(/\s+/g, ' ').slice(0, 150)}`).join('\n')

export const talkChat = lines




export async function judgeRecollect(chat, cands, ask = askJudge) {
  if (!cands?.length || !String(chat ?? '').trim()) return ''
  const prompt = `下面是汀晚（AI）身邊最近的聊天，和她以前記得的幾段東西（有編號）。人聊天時會因為聽到的話想起別的事：從這件事想到相關的另一件，或突然想起以前的事。判斷這些舊東西裡有沒有一段，汀晚聽到現在的聊天會自然想起來。
- 要說得出是聊天裡的哪句話讓她想起的
- 只是有一樣的詞、硬湊得上的不算
- 沒有就選 0，不要勉強
只輸出 JSON：{"pick": 編號或 0, "because": "聊天裡讓她想起的那句話（原話節錄，20 字內）"}

最近的聊天：
${chat}

她以前記得的：
${cands.map((c, i) => `${i + 1}. 〔${c.src}〕${c.text}`).join('\n')}`
  const j = await ask(prompt)
  const n = Number(j?.pick)
  if (!Number.isInteger(n) || n < 1 || n > cands.length) return ''
  const c = cands[n - 1]
  const because = String(j.because ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)
  return `${because ? `聊到「${because}」，` : ''}你突然想起以前的事〔${c.src}〕：${c.text}`
}









export const WAITING = /[?？]|[嗎呢麼沒]\s*$|哪[段句個裡些]|什麼|啥|怎麼|幹嘛|為什麼|是不是|要不要|好不好|行不行|能不能|有沒有|多少|(?:你|妳)(?:先|倒是|就|再|也|得|快)?(?:說|講|圈|改|看|給|發|傳|貼|告訴|丟|選|定|來|試|回)/
export function followFacts(rows, _ask, { elsewhere = '', self = false } = {}) {
  
  const words = rows?.at(-1)?.her?.filter(s => !/^\s*\[表情包(?:：[^\[\]\r\n]*)?\]\s*$/u.test(s))
  const last = (words ?? []).join(' ').replace(/\s+/g, ' ').trim()
  if (!last) return null
  if (WAITING.test(last)) return { open: false, facts: '' }
  const said = last.length > 80 ? `${last.slice(0, 80)}…` : last
  
  return { open: true, facts: `你最後說「${said}」。${elsewhere ? `他這段時間在別的地方說的話：${String(elsewhere).replace(/\s*\n\s*/g, '；')}` : self ? '他這段時間在群組也沒說話。' : ''}`.slice(0, SUB.factsChars) }
}


export const selfFollowText = (facts, quietMs) => `（潛意識：你 ${Math.max(1, Math.round(quietMs / 60_000))} 分鐘前自己傳了話，之後私訊這邊沒有新的話。${facts}）\n（你直接寫的字會傳給他；不想說就不用說話。）`


export async function judgeUrge({ rows, mood = '', now, lastOwner = 0 }, ask = askJudge) {
  const prompt = `現在是 ${clockStamp(now)}。下面是星夢和汀晚（AI）今天的私訊（星夢最後說話是 ${lastOwner ? clockStamp(new Date(lastOwner)) : '今天還沒有'}），和汀晚現在的心情。判斷現在有沒有具體的理由讓汀晚主動找星夢說話：
- 星夢說過的某個時間到了（例如說幾點下班、考完試、晚點再聊）
- 有話題明顯還沒聊完
- 汀晚的心情很想他（例如想念、寂寞很高）
只是很久沒聊、沒有具體理由，就算沒有；星夢說了要睡、還沒到他會醒的時間，也算沒有；星夢叫她等（「等我」「等一下」「等等給你看」）、他還沒回來說話，也算沒有。
只輸出 JSON：{"wake": true 或 false, "facts": "有理由時用一兩句講事實，引用原話或時間；不要建議她說什麼"}

心情：${String(mood).replace(/\s+/g, ' ').trim() || '（不知道）'}

對話：
${lines(rows) || '（今天還沒聊過）'}`
  const j = await ask(prompt)
  if (!j || typeof j !== 'object') return null
  return { wake: j.wake === true, facts: String(j.facts ?? '').trim().slice(0, SUB.factsChars) }
}






export async function judgeVoice({ recent = [], heard = [], quietMs = 0 } = {}, ask = (p) => askJudge(p, { effort: 'off', timeoutMs: 5000 })) {
  const show = (ls) => ls.map((l) => `${l.speaker}：${String(l.text ?? '').trim()}`).join('\n')
  const quiet = quietMs > 0 ? `（${heard.length ? '之後' : '現在'}頻道已經安靜 ${Math.max(1, Math.round(quietMs / 1000))} 秒，沒有人在講話）` : ''
  const j = await ask(`下面是 Discord 語音頻道裡最近幾分鐘的對話（語音聽寫成字，可能有錯字；汀晚是 AI，也在頻道裡，她說的也在裡面）。最後「剛聽到的」是汀晚還沒聽到的。
判斷要不要叫汀晚起來——像頻道裡一個人會不會覺得這是在跟自己說話、在等自己回、或自己有理由開口。
只輸出 JSON：{"wake": true 或 false, "facts": "叫的時候用一兩句講事實：誰在對誰說、在等什麼，引用原話；不要建議她說什麼"}

最近的對話：
${show(recent) || '（這之前沒有對話）'}

剛聽到的：
${show(heard) || '（沒有新的話）'}${quiet ? `\n${quiet}` : ''}`)
  if (!j || typeof j !== 'object') return null
  return { wake: j.wake === true, facts: String(j.facts ?? '').trim().slice(0, SUB.factsChars) }
}







export const AGAIN = { windowMs: 10 * 60_000 }



export function againCount(rows, now, windowMs = AGAIN.windowMs) {
  const at = (r) => (typeof r?.at === 'string' ? Date.parse(r.at) : Number(r?.at))
  const spoke = (r) => [].concat(r?.her ?? []).some((x) => String(x ?? '').trim())
  let herLast = false, n = 0
  for (const r of rows ?? []) {
    const his = Boolean(String(r?.me ?? '').trim())
    if (!his && !spoke(r)) continue 
    if (!his && herLast && at(r) <= now && now - at(r) <= windowMs) n += 1
    herLast = spoke(r) 
  }
  return n
}

export const againLine = (n, windowMs = AGAIN.windowMs) => `（這 ${Math.round(windowMs / 60_000)} 分鐘裡，還沒收到回話你就又開口的有 ${n} 次。）`

export const followText = (facts, quietMs, again = null) => `（潛意識：他 ${Math.round(quietMs / 1000)} 秒沒再說話。${facts}）\n（你直接寫的字會傳給他；不想說就不用說話。）${Number.isInteger(again) ? `\n${againLine(again)}` : ''}`







export const PACE = { n: 4, windowMs: 30 * 60_000, capMs: 5 * 60_000 }


export function paceOf(rows, now, { n = PACE.n, windowMs = PACE.windowMs, capMs = PACE.capMs } = {}) {
  const at = (r) => { const t = r?.heardAt ?? r?.at; return typeof t === 'string' ? Date.parse(t) : Number(t) }
  const times = (rows ?? []).filter((r) => r?.me && !String(r.me).startsWith('（語音頻道')).map(at).filter((t) => t <= now && now - t <= windowMs).sort((a, b) => a - b)
  return times.slice(1).map((t, i) => t - times[i]).filter((g) => g <= capMs).slice(-n).map((g) => Math.round(g / 1000))
}

export const withPace = (text, gaps) => (gaps?.length ? String(text).replace(/^(（潛意識：他 \d+ 秒沒再說話)。/, `$1，前 ${gaps.length} 次是隔 ${gaps.join('、')} 秒才傳下一句。`) : String(text))

export const urgeText = (facts, now) => `（潛意識，現在 ${clockStamp(now)}：${facts}）\n（你直接寫的字會傳給他；不想說就不用說話。）`
