




// 範本照它的分法用繁體自己寫，不照抄原文（MaiBot 是 GPL）。現在的架構（mind.js 的 runTurn）整條留著，工作台開關 arch:classic 關掉才走這裡（mind.js 的 runMai）。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { GPT, usesGeminiStyle } from './gpt.js'
import { clockStamp } from './home.js'
import { HAND_TYPED_QQ, QUOTE_LIMIT, UNCONFIRMED_QQ } from './paths.js'
import { withLessonContext } from './lessons.js'
import { createReviews, observeCall, toolObserver, abilityFact } from './turn-notes.js'
import { doubtsClaim, fixTrim, groupReplyParts, particleFact, privateLessonText, QUOTE_HEAD, toneDraft, toneFact } from './fix-focus.js'
import { EVENT_GAP, eventBlock, eventConflict, eventChat, eventCue, eventTopics, showsEvent } from './owner-event.js'
import { faultQuestion, freshPoke, labelDenial } from './echo.js'
import { FACE, facePreview, faceWords, stickerMessages } from './qq.js'
import { quotedRetort, repeatEvidence } from './qq-rsi.js'
import { GROUP_TAG, newWords, addressLine, addressedText, audienceFact, otherAddress, otherWanwan, pictureOnly, unsolicitedPictureComment } from './group-focus.js'
import { toTw, twReady } from './tw.js'
import { QQ_FACES } from './stickers.js'
import { STICKER_KIND, NUMBERED_MARK, hideStickerNumbers } from './attachment-scope.js'
import { searchCoverage, SHARED_DOC } from './conversation-facts.js'
import { groupPerformance } from './group-performance.js'
import { TOOLBOX, restTopic, songTopic, topicTools, turnTools } from './toolbox.js'
import { groupViewFiles, reviewStickerPath, withPics } from './vision.js'
import { pictureFact, swapOld, viewCount, viewedPaths } from './vision.js' 











export const MAI_COMMON = { group: ['sing', 'bybit', 'helper', 'qq', 'rest', 'group_log', 'see_image'], private: ['au', 'group_log', 'alarm', 'bybit', 'sing', 'search_talk', 'remember', 'group_wake', 'pending', 'see_image', 'discord_say'] }




export const MAI = { groupLines: 50, privateLines: 75, steps: 8, search: 5, memChars: 2500, switchMs: 30_000 }

const lastTo = new Map()




const repliedTo = new Map()
const REPLIED_KEEP = 200

export const againFact = (id, prev) => `沒有送出：${prev.speaker}這則（[${id}]「${[...String(prev.text ?? '').replace(/\s+/g, ' ').trim()].slice(-40).join('')}」）你已經回過了：「${prev.said}」。`


export const DAILY_CHAT = '你平常聊天自然溫柔，情緒穩定，也愛開玩笑。不同意或不想做的事，會好好說清楚。你待人坦率體貼，偶爾被誇得不好意思，才會有一點點小彆扭。'


export const REPLY_STYLES = {
  簡短表達: '這次簡短回，像平常嘴上說的，一兩句短句就好；不要長篇大論',
  正常回覆: '這次照平常聊天回，口語，把要說的說清楚就好。',
  長回覆: '這次要把事情講清楚，可以說長一點、分幾句講，還是用口語。',
}



const SCENE = {
  group: '## 現在\n你在群裡（QQ 或 Discord），群裡的人在聊天。你沒有非做不可的事：可以回別人的話、可以自己起個話題，也可以不說話。沒有想說的，就安靜看著。',
  private: '## 現在\n你在跟星夢私聊。你沒有非做不可的事：想回就回；話題聊完了，也可以自然地不說。',
}
const RULES = [
  '## 怎麼做',
  '- 你在這裡寫的字對方看不到。要說的話用 reply 送出去。',
  '- 這次不傳任何東西，就用 wait。',
  
  '- 常用的工具已經接上了；想做的事手上沒有工具，就用 tool_search 搜（寫要做的事或關鍵字），搜到的工具接著就能用。',
  '- 想不起來以前的事、誰說過什麼、自己記過什麼，就用 query_memory 查；查不到就照實說不記得，不要自己編。',
  '- 可以連著用好幾個工具，也可以一次叫好幾個。',
].join('\n')


const readHome = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n').trim() } catch { return '' } }


export function personaParts(dir, trim = null) {
  return ['persona/人設.md', 'persona/名字.md', 'persona/約定.md'].map((rel) => { const t = readHome(dir, rel); return t ? `### ${rel}\n${trim && rel === 'persona/人設.md' ? trim(t) : t}` : '' }).filter(Boolean)
}






export function maiSystem(dir, { dailyChat = false, group = false, model = '', brains = '', trim = null, parts } = {}) {
  const persona = personaParts(dir, trim)
  
  const scene = group ? SCENE.group : SCENE.private
  if (parts) {
    for (const text of persona) parts.push([text.slice(4, text.indexOf('\n')), text.length])
    parts.push(['情境', scene.length], ['工具規則', RULES.length])
  }
  return ['你是汀晚，也有人叫你晚晚。下面是你自己寫的人設：', ...persona, scene, dailyChat && DAILY_CHAT, RULES, model ? `（程式附的事實：你想事情、說話用的腦是雲端模型，程式裡設的是 ${model}。）` : '', brains].filter(Boolean).join('\n\n')
}


export const MAI_TOOLS = [
  {
    name: 'reply',
    description: '把要說的話送出去：寫回覆的會照你給的分析和長短，寫成要說的話送出。送完這一輪就結束。',
    parameters: {
      type: 'object',
      properties: {
        
        
        
        
        
        
        chat_anlyze: { type: 'string', minLength: 1, description: '寫給寫回覆的看的背景，100～200 字：現在在聊什麼、誰說了什麼、你查到或知道的事實。只寫事實，不寫你要怎麼回、用什麼語氣或態度、要說的那句話；不放原話、時間和訊息編號。講到你自己用「我」寫。' },
        
        
        reply_style: { type: 'string', enum: Object.keys(REPLY_STYLES), description: '這次回多長：大家都回得短就用簡短表達或正常回覆；要把事情解釋清楚才用長回覆。' },
        msg_id: { type: 'string', description: '群組才用：要回的那則訊息的編號（[ ] 裡的數字）；不寫就是對現在的聊天說。' },
      },
      required: ['chat_anlyze'],
    },
  },
  { name: 'wait', description: '這次不說話：這一輪結束，等新的訊息。', parameters: { type: 'object', properties: {} } },
  {
    name: 'tool_search',
    description: '找工具：手上沒有想用的工具時，用要做的事或關鍵字搜；搜到的工具接著就能直接叫。',
    parameters: { type: 'object', properties: { query: { type: 'string', minLength: 1, description: '要做的事或關鍵字。' }, limit: { type: 'integer', minimum: 1, maximum: MAI.search, description: `最多接上幾個（預設 ${MAI.search}）。` } }, required: ['query'] },
  },
  {
    name: 'query_memory',
    description: '查記憶：以前的事、誰說過什麼、你記過的條目和筆記、群裡和私訊的原話。想不起來就查；查不到就照實說不記得，不要自己編。',
    
    parameters: { type: 'object', properties: { query: { type: 'string', description: '要想起的事：關鍵字或問題；他提到的名字、時間（昨天、前天…）一起寫進來，例如「昨天雨笛教的梗」。只寫了「私訊」就只找私訊的原話，只寫了「群裡」就只找群組的原話。' }, person: { type: 'string', description: '查群友說過的話及能對上的答句，填群友名字。只查你自己說過的話，填汀晚。寫了群裡的人，最前面會先附程式記的這個人（在哪些群、看過他幾則、叫過你幾次）和你寫的人物檔案。' /* 公開版省略內部註記 */ }, date: { type: 'string', description: '哪一天：2026-11-30 或 11-30（他說昨天、前天，就換成那天的日期）。給了哪天，翻到的記憶、私訊原話、群組原話都只找那天的；一天算到隔天早上 7 點（熬夜過 0 點那段也算）；query 裡寫了早上、下午、晚上、半夜就只看那幾段。' } } }, 
  },
]

const toFns = (tools) => tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } } }))


const feelingFields = {
  feel: { type: 'string', description: '你自己此刻的感受，十二字內，不含名字、地點或原話。不確定可省略。僅供心情紀錄。' },
  pleasure: { type: 'integer', minimum: -2, maximum: 2, description: '此刻自己的感受。-2 很不愉快、-1 不愉快、0 平常、1 愉快、2 很愉快。不確定可省略。' },
  energy: { type: 'integer', minimum: 0, maximum: 2, description: '此刻自己的精力，和愉快程度分開。0 沒精神、1 一般、2 充沛。不確定可省略。' },
}

const reviewField = guide => ({ memory_marks: { type: 'string', description: '這輪查到的記憶，選填「代號:評價」，空格分隔。used 用上、noise 干擾、wrong 有誤、neutral 中性。' + guide } })
const withExtras = (t, mood, review) => !['reply', 'wait'].includes(t.name) ? t : {
  ...t, parameters: { ...t.parameters, properties: { ...t.parameters.properties, ...(mood && feelingFields), ...(review.active && reviewField(review.guide)) } },
}

const REVIEW_ACTIONS = new Set(['reply','wait','discord_say','sticker'])

function withStickerReview(tool) {
  const f = tool.function
  if (!REVIEW_ACTIONS.has(f.name)) return tool
  const p = f.parameters
  const fields = {
    sticker_review:{type:'string', enum:['keep','skip'], description:`只評本步資料標為待評的那張表情包。keep 收藏（同時填 sticker_note 最多 ${FACE.groupNoteMax} 字和 sticker_when 最多 ${FACE.noteMax} 字，少一欄或超過就不會存），skip 略過。與是否回話、發圖無關。看不清或不在收藏範圍就略過。`},
    sticker_note:{type:'string', maxLength:FACE.groupNoteMax, description:'收藏時填畫面、圖中文字和意思。'},
    sticker_when:{type:'string', maxLength:FACE.noteMax, description:'收藏時填使用場合。'}
  }
  return {...tool, function:{...f, parameters:{...p, properties:{...p.properties,...fields}, required:[...(p.required ?? []),'sticker_review']}}}
}


function separateStickerReview(call, choices) {
  if (!REVIEW_ACTIONS.has(call.function?.name)) return call
  try {
    const {sticker_review:decision, sticker_note:note, sticker_when:when, ...rest} = JSON.parse(call.function.arguments)
    if (decision !== undefined) choices.push({decision,note,when})
    return {...call, function:{...call.function, arguments:JSON.stringify(rest)}}
  } catch { return {...call, function:{...call.function, arguments:'{}'}} }
}


async function finishStickerReview(sticker, choices, rec) {
  const first = choices[0]
  if (!first || choices.some(c => c.decision !== first.decision)) return '未明選'
  if (first.decision === 'skip') return '略過'
  if (first.decision !== 'keep') return '未明選'
  const {note,when} = first
  
  const conflict = choices.some(c => c.note !== note || c.when !== when)
  const {why, length, plainLength} = conflict ? {why:'欄位不一致'} : faceWords({note:typeof note === 'string' ? note : '', when:typeof when === 'string' ? when : ''}, true, {group:true})
  if (why) {
    rec.stickerWhy = why
    if (length !== undefined) {
      rec.stickerLength = length
      rec.stickerPlainLength = plainLength
    }
    return '未存成'
  }
  const args = {action:'keep',pic:sticker.reviewName,note,when}
  if (sticker.copiedNote(args)) return '圖說重複'
  const result = await sticker.execute(args)
  if (!result.ok) rec.stickerWhy = '原檔或收藏庫'
  return result.ok ? '已收藏' : '未存成'
}


function separateFeeling(call, feelings, reviews) {
  if (!['reply', 'wait'].includes(call.function?.name)) return call
  try {
    const { feel, pleasure, energy, memory_marks, ...rest } = JSON.parse(call.function.arguments)
    const hasMood = feel != null || pleasure != null || energy != null
    if (!hasMood && memory_marks === undefined) return call
    reviews.mark(memory_marks)
    const clean = { ...call, function: { ...call.function, arguments: JSON.stringify(rest) } }
    if (hasMood) feelings.set(clean, { feel, pleasure, energy })
    return clean
  } catch {
    
    return { ...call, function: { ...call.function, arguments: '{}' } }
  }
}






const cjkPairs = (s) => { const out = new Set(); for (const run of s.match(/[㐀-鿿豈-﫿]+/g) ?? []) for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2)); return [...out] }
export function searchTools(query, tools, limit = MAI.search) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return []
  const terms = q.split(/\s+/).filter(Boolean), flat = q.replace(/\s+/g, '')
  const pairs = cjkPairs(flat), need = Math.max(1, Math.ceil(pairs.length / 3))
  const scored = tools.map((t) => {
    const name = String(t.name ?? '').toLowerCase(), desc = String(t.description ?? '').toLowerCase().replace(/\s+/g, '')
    let s = name === q ? 1000 : name.startsWith(q) ? 300 : name.includes(q) ? 200 : 0
    if (desc.includes(flat)) s += 100
    if (terms.length > 1) for (const w of terms) s += (name.includes(w) ? 25 : 0) + (desc.includes(w) ? 10 : 0)
    
    if (terms.length > 1 && terms.includes(name)) s += 1000
    if (pairs.length > 1) { const hit = pairs.filter((p) => desc.includes(p)).length; if (hit >= need) s += hit * 10 }
    return { t, s }
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)
  return scored.slice(0, Math.min(Math.max(1, Number(limit) || MAI.search), MAI.search)).map((x) => x.t)
}





export function toolboxLine(tools, have = new Set(), never = TOOLBOX.never) {
  const label = (d) => String(d ?? '').split(/[：（，。；]/)[0].trim().slice(0, 20)
  const rest = [...(tools?.values?.() ?? [])].filter((t) => t?.name && !have.has(t.name) && !never.includes(t.name) && !t.pauseNote?.() && !MAI_TOOLS.some((m) => m.name === t.name))
  return rest.length ? `工具箱裡還有：${rest.map((t) => `${t.name}（${label(t.description)}）`).join('、')}。` : ''
}






const HEAD = new RegExp(String.raw`^\[(\d+)\]\s*(.+?)${GROUP_TAG.source}((?:（[^）]*）)*)：(.*)$`)

function showAddresses(text, batch) {
  const addressed = new Map(batch.filter(l => l.id).map(l => [l.id, l]))
  const rows = String(text).split('\n')
  for (const [i, row] of rows.entries()) {
    const m = HEAD.exec(row), line = m && addressed.get(m[1])
    const mark = line && (line.direction || otherAddress(line))
    if (!mark) continue
    const head = row.slice(0, -m[4].length - 1).replace(/（叫你）$/u, '')
    rows[i] = head + mark + '：' + m[4]
    const shown = addressedText(line)
    if (shown === line.text) continue
    
    const original = line.text.split('\n')
    shown.split('\n').forEach((s, j) => {
      if (s !== original[j] && rows[i+j]?.includes(original[j])) rows[i+j] = rows[i+j].replace(original[j], () => s)
    })
  }
  return rows.join('\n')
}
const DIGEST = new RegExp(String.raw`^（整理）(?:${GROUP_TAG.source})?：(.*)$`)


const POKE = new RegExp(String.raw`^(?!（|\[\d+\]|\[\d{1,2}-\d{1,2} \d{1,2}:\d{2}\])(.+?)${GROUP_TAG.source}((?:（[^）]*）)*)：(.*)$`)


export function batchPlace(text) {
  const s = String(text ?? '')
  for (const l of s.split('\n')) {
    if (!HEAD.test(l) && !DIGEST.test(l) && !POKE.exec(l)?.[2].includes('叫你')) continue
    const tag = GROUP_TAG.exec(l)
    if (tag) return tag[0].slice(1, -1)
  }
  return GROUP_TAG.exec(s)?.[0].slice(1, -1) ?? ''
}

const DIGEST_HEAD = /^\d{2}:\d{2}～\d{2}:\d{2} 這裡有 \d+ 則沒叫到你的話，整理成幾句（[^）]*）：/



export const batchSaid = (lines) => (lines ?? []).map((l) => (l.speaker === '（整理）' ? String(l.text ?? '').replace(DIGEST_HEAD, '') : l.text)).join('\n')



export const batchVoices = (lines) => (lines ?? []).filter((l) => !String(l.speaker ?? '').startsWith('（')).map((l) => String(l.text ?? ''))

function speakerParts(name) {
  const speaker = name.trim(), k = speaker.indexOf('（也叫過 ')
  return k <= 0 ? { speaker } : { speaker: speaker.slice(0, k), aka: speaker.slice(k) }
}


export function batchLines(text) {
  const out = []
  let cur = null
  for (const l of String(text ?? '').split('\n')) {
    const m = HEAD.exec(l)
    
    if (m) { cur = { id: m[1], ...speakerParts(m[2]), called: m[3].includes('叫你'), text: m[4] }; out.push(cur); continue }
    const d = DIGEST.exec(l)
    if (d) { cur = { id: '', speaker: '（整理）', called: false, text: d[1] }; out.push(cur); continue }
    
    const p = POKE.exec(l)
    if (p && p[2].includes('叫你')) { cur = { id: '', ...speakerParts(p[1]), called: true, poke: true, text: p[3] }; out.push(cur); continue }
    
    
    if (TOLD_LINE.test(l)) { cur = null; continue }
    
    
    if (FACT_LINE.test(l)) { cur = null; continue }
    
    if (!l.trim() || /^【/.test(l)) {
      if (cur) cur.cut = true
      cur = null
      continue
    }
    if (cur) cur.text += `\n${l}`
  }
  return out.map((x) => ({ ...x, text: x.text.trim() }))
}




export function leftAddressed(text) {
  const lines = batchLines(text).filter((l) => l.id)
  if (!lines.length || String(text ?? '').includes('（叫你）')) return true
  return lines.some((l) => l.called || l.speaker === '星夢' || l.text.startsWith('（回覆 你那則') || /[@＠]你/.test(l.text))
}








export function replyArgs(f = {}, { group = false, analysis = '', intent = '', style = '', at = '', bold = [], ask = '' } = {}) {
  const samples = [...bold, ...(f.samples ?? [])]
  
  let tone = Object.hasOwn(REPLY_STYLES, style) ? REPLY_STYLES[style] : REPLY_STYLES.簡短表達
  if (tone === REPLY_STYLES.簡短表達) tone += group ? '。' : '，不用複雜的修辭和比喻。'
  return { chat: f.chat ?? '', group, who: f.who ?? '', target: f.target ?? '', known: f.known ?? '', samples, used: f.used ?? [], phrases: f.phrases ?? [], gist: samples.length > 0, plain: true, at, facts: analysis, intent, tone, lessons: f.lessons ?? [], habits: f.habits ?? [], ask }
}


export function withoutQQReplyHeads(text) {
  const start = /^([^\S\r\n]*(?:[[［]\d+[\]］][^\S\r\n]*)?)（回[覆复] (.*)$/gmu
  return text.replace(start, (line, prefix, rest) => {
    
    const name = /^(?:[^（）「」]|（[^（）]*）|「[^「」]*」)+?那[則则](?=[「，）])/u.exec(rest)
    if (!name) return line
    let end = name[0].length
    if (rest[end] === '「') {
      
      let depth = 1
      for (end++; end < rest.length && depth; end++) {
        if (rest[end] === '「') depth++
        if (rest[end] === '」') depth--
      }
      if (depth) return line
    }
    const tail = /^(?:，(?:那[則则]有 \d+ [個个][圖图]或[檔档]|你那[時时]看到[：:][^（）()]*))?）\s*/u.exec(rest.slice(end))
    return tail ? prefix + rest.slice(end + tail[0].length) : line
  })
}


function freshMove(said,own,rows,room,now,aim) {
  const start=/^(?:\[\d+\]\s*)?(?:那)?你這(?:是|樣是|個是)/u
  if(!start.test(said) || own.some(s=>start.test(toTw(s.trim()))))return false
  const evidence=repeatEvidence(rows??[],room,now,aim)
  return evidence && !toTw(said).replace(/[\s\p{P}\p{S}]/gu,'').includes(evidence.word)
}


function writerEvidence(hits, group, place, room, places = [place], statement) {
  const lines = [], own = []
  
  const eligible = hits.filter(h => h.ranked && (!group || (place && h.channel === 'group' && (h.room && room ? h.room === room : places.includes(h.place)))))
  const answers = eligible.filter(h => h.reply).sort((a,b) => Number(!!b.matched) - Number(!!a.matched))
  const origin=eligible.find(h=>h.origin)
  if (statement && !origin) {
    lines.push(statement.text)
    own.push(...statement.own)
  }
  
  const other=origin?.claim && eligible.find(h=>!h.origin && h.claim?.term===origin.claim.term)
  const order = group ? new Set([origin, answers.find(h => !h.estimated), other, eligible.find(h => h.mine), ...answers, ...eligible]) : eligible
  for (const h of order) {
    if (!h) continue
    if (h.mine && own.includes(h.text) || h.reply && own.includes(h.reply)) continue
    const source = h.channel === 'dm' ? '私訊' : h.channel === 'group' ? '群組' : '記憶'
    const line = `${source} ${h.line}`
    if ([...lines, line].join('\n').length > 300) continue
    lines.push(line)
    
    if (h.channel === 'dm' && h.her) own.push(h.her)
    if (h.channel === 'group' && h.mine) own.push(...ownLines(`你：${h.text}`))
    if (h.reply) own.push(h.reply)
    if (lines.length === 3) break
  }
  return { text: lines.join('\n'), own }
}



















export function wokeFact(text, who = '星夢', { ask = true } = {}) {
  const sub = /^（潛意識[^：]*：([\s\S]*?)）\s*（你直接寫的字會傳給他/.exec(String(text ?? '').trim())?.[1]?.trim().replace(/。$/, '').replace(/^他(?=\s*\d)/, who) ?? ''
  return `（上面这段是你自己心里的整理，里面的「${who}」「他」就是你现在私聊的对方。这一轮对方没有传话来${sub ? `：${sub}` : ''}${ask ? '。这次要不要说，照上面你自己那段整理：整理里是不用说、先等等的意思，就只写（不說話）；要说的话，你写的这句对方本人会直接收到。' : '，是你自己要开口。你写的这句对方本人会直接收到。'}）`
}








export const GROUP_ASK = '（这次要不要说，照上面「你知道的情况」里你自己的打算：那里是不用说、不插话、先看着的意思，就只写（不說話）；要说的话，你写的这句会直接发进群里。）'



export const sentNote = (text) => (String(text ?? '').match(/\n\n（(?:他傳了|程式轉的字：|程式正在轉字)[\s\S]*?）(?=\n\n|$)/g) ?? []).map((s) => s.trim()).join('\n')


const HELPER_BACK = /^\s*（(?:小弟|程式轉字完成)[^\n]*交回來的是：/




export const POKE_NOTE = '（戳一戳那行沒有編號，回它不用寫 msg_id。）'








const TOLD_LINE = /^（(?:QQ|DC)・[^）\n]*）\S/
const HELPER_LINE = /^（(?:QQ|DC)・[^）\n]*）（小弟[^\n]*交回來的是：/m

const FACT_LINE = /^（(?:這 \d+ 分鐘|這批沒有人叫你|群裡這幾分鐘有|你在這個群)/

const QUIET_TOLD = /^（(?:QQ|DC)・[^）\n]*）(?:這個群安靜了|（潛意識：)/




const helperEnd = (rows, from) => {
  let end = rows.length - 1
  for (let i = from + 1; i < rows.length; i += 1) if (/^【/.test(rows[i]) || FACT_LINE.test(rows[i]) || batchLines(rows[i]).length) { end = i - 1; break }
  for (let i = end; i > from; i -= 1) if (rows[i].startsWith('）')) return i
  return end
}
export const wakePart = (text) => {
  const s = String(text ?? ''), rows = s.split('\n'), h = rows.findIndex((r) => HELPER_LINE.test(r))
  if (h >= 0) return rows.slice(0, helperEnd(rows, h) + 1).join('\n').trim()
  const paras = s.split('\n\n'), i = paras.findIndex((p) => p.split('\n').some((l) => TOLD_LINE.test(l)))
  return paras.slice(0, Math.max(i, 0) + 1).join('\n\n').trim()
}


export function toldParts(text) {
  const rows = String(text ?? '').split('\n'), out = []
  for (let i = 0; i < rows.length; i += 1) {
    if (!TOLD_LINE.test(rows[i])) continue
    const end = HELPER_LINE.test(rows[i]) ? helperEnd(rows, i) : i
    out.push(rows.slice(i, end + 1).join('\n').trim())
    i = end
  }
  return out
}

function replyId(value) {
  const ids = String(value ?? '').match(/\d+/g)
  return ids?.length === 1 ? ids[0] : ''
}




export const chatTarget = (chat, id) => {
  const m = String(chat ?? '').split('\n').map((l) => /^\[(\d+)\]\s*(.+?)：(.*)$/.exec(l.trim())).find((x) => x?.[1] === String(id))
  if (!m) return null
  return { id: m[1], speaker: speakerParts(m[2]).speaker.trim(), text: m[3] }
}


export function selfQuestion(lines, person) {
  if (!person) return null
  const asked = lines.filter(l => l.id && l.called && toTw(l.speaker) === toTw(person) && !otherAddress(l))
  if (asked.length !== 1) return null
  const raw = asked[0].text, quoted = QUOTE_HEAD.exec(raw)
  const text = toTw(replyBody(raw, false).text)
  
  const question = text.replace(/[跟和對向]你(?:自己)?(?:說|講|答應)/gu, '')
    .replace(/回(?=[過了](?:[我他她]?(?:一?句|什麼(?!地方|地點|城市))|[這那]句|「))/gu, '回覆')
  if (!/(?:你(?:自己)?(?:之前|剛才|明明|不是)?(?:說|講|報|答應?|回答|回覆|承認)(?:過|了)|(?:明明|剛才|不是)你(?:自己)?(?:說|講|報|答應?|回答|回覆|承認)|你自己說的)/u.test(question) &&
      !(quoted?.[1] === '你' && /(?<![我他她它])自己(?:說|講|報|答應?|回答|回覆|承認)[過了]/u.test(question))) return null
  const when = /(\d+|[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])\s*(分鐘|小時)前/u.exec(text)
  
  const digit = x => '零一二三四五六七八九'.indexOf(x === '兩' ? '二' : x)
  const [a,b] = when?.[1].split('十') ?? []
  const n = when && (Number(a) || (b == null ? digit(a) : (a ? digit(a) : 1)*10 + (b ? digit(b) : 0)))
  return { minutes: n > 0 ? n * (when[2] === '小時' ? 60 : 1) : 0, recent:/剛才|剛剛/.test(text), quote: quoted?.[1] === '你' ? quoted[2] : '' }
}


async function priorWords(c, lines) {
  const room = c.lessonPlace
  if (!room || !c.memory || c.inbox?.length) return
  const called = lines.filter(l => l.called)
  if (called.length !== 1) return
  const line = called[0], person = line.speaker
  if (line.cut || !line.id || person === '有人' || line.text.includes(UNCONFIRMED_QQ) || line.text.startsWith('（回覆 ' + HAND_TYPED_QQ + '那則')) return
  const hint = selfQuestion(lines, person)
  if (!hint) return
  const query = [groupReplyParts(line.text).words, hint.quote].filter(Boolean).join(' ')
  if (!query || /私訊|私信|私聊|私下|別群|其他群|隔壁群/u.test(toTw(query))) return
  let hits = [], timer
  const deadline = performance.now() + 2000
  try {
    await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(reject, 2000) }),
      c.memory({ query, person }, found => { hits = found }, undefined, false, { ...hint, onlyRoom: room, question: line.text })
    ])
    if (performance.now() >= deadline || c.inbox?.length || c.lessonPlace !== room) return
    hits = hits.filter(h => h.ranked && h.channel === 'group' && h.room === room && !h.estimated &&
      (h.mine || h.reply && toTw(h.speaker) === toTw(person)))
    const proof = writerEvidence(hits, true, batchPlace(c.text), room)
    if (proof.text) return { line, room, query, person, hits, proof }
  } catch { /* 公開版省略內部註記 */ }
  finally { clearTimeout(timer) }
}


function personAsker(lines, person) {
  const asked = lines.filter(l => l.id && l.called && !otherAddress(l))
  if (asked.length === 1) return asked[0]
  const name = toTw(person.name)
  const matching = asked.filter(l => name && toTw(groupReplyParts(l.text).words).includes(name))
  return matching.length === 1 ? matching[0] : null
}


function draftAim(lines, aim, source, label, said) {
  const flat = s => String(s ?? '').replace(/\s+/gu,' ').trim()
  const rows = []
  if (aim) for (const line of lines) {
    const i = line.indexOf(' 说：')
    if (i>0 && line.slice(0,i).replace(/（也叫過 .+）$/u,'')===aim.speaker) rows.push(flat(line.slice(i+3)))
  }
  const seen = Number(!!aim && !aim.cut && rows.includes(flat(addressedText(aim))))
  const quotes = aim ? [...said.matchAll(/你(?:(?:剛剛?|剛才|之前|還|曾經)?(?:說|说|講|讲|回)(?:過|过|了)?|[^，。！？「」“”"\n]{0,12}那句)[：:\s]*[「“"]([^」”"\n]{1,100})[」”"]/gu)] : []
  const words = rows.map(s=>toTw(groupReplyParts(s).words))
  const unseen = quotes.filter(m=>!words.some(s=>s.includes(toTw(flat(m[1]))))).length
  return {source,seen,label:Number(label),unseen}
}


export function speakerFact(aim, person) {
  if (!aim?.id || !aim.speaker) return ''
  const facts = []
  if (aim.speaker === '星夢') facts.push(`（你這次回的 [${aim.id}] 是星夢說的。）`)
  else {
    facts.push(`（你這次回的 [${aim.id}] 是群友「${aim.speaker}」說的，和星夢是不同帳號。）`)
    
    const card = aim.speaker !== '星夢（不是本人）' && /^([^（）()\n]+)[（(]([^（）()\n]+)[）)]$/u.exec(aim.speaker)
    if (card && card[1].trim() && card[1].trim() !== '星夢' && card[2].trim()) facts.push(`（同一張名片，括號前是「${card[1].trim()}」，括號內是「${card[2].trim()}」。）`)
  }
  if (person?.asker === aim) facts.push(`（你剛查了「${person.name}」，你${person.profile ? '寫過' : '還沒寫過'}這個人的人物檔案。群聊次數由程式統計，人物/ 放你寫的人物檔案，認識/ 另存主題頁。）`)
  return facts.join('\n')
}

const SILENT = /^[（(]\s*不說話\s*[）)]$/

export const SPEECH_PREFIX = /^(?:汀晚\s*(?:[（(]你[）)]\s*)?[说說]?|你)\s*[：:]\s*/



const STICKER_MARK = String.raw`(?:${NUMBERED_MARK}|[[［]${STICKER_KIND}(?:[：:][^\]］\r\n]*)?[\]］])`

const STICKER_CAPTION = new RegExp(String.raw`[[［]${STICKER_KIND}[：:]`, 'u')

const PROTECTED_MARK = new RegExp(String.raw`[[［][0-9０-９QqＱｑ]|${NUMBERED_MARK}`, 'u')
const numberedMark = new RegExp(NUMBERED_MARK, 'u')

function stickerMarks(label = null) {
  const mark = label ? `(?:${STICKER_MARK}|${label.source})` : STICKER_MARK
  return {
    label,
    each: new RegExp(mark, 'gu'),
    series: new RegExp(String.raw`(?:${mark}(?:[\s。！!？?…~～.，,、；;]|[（(][^（）()]*[）)]|【[^【】]*】)*)+$`, 'u'),
    whole: new RegExp(String.raw`^(?:${mark}\s*)+$`, 'u'),
    tail: new RegExp(String.raw`(?:${mark}\s*(?:(?:[（(][^（）()]*[）)]|【[^【】]*】)\s*)*)+$`, 'u')
  }
}
const plainMarks = stickerMarks()

const qqFaces = new Set(Object.values(QQ_FACES))
twReady.then(() => { for (const name of Object.values(QQ_FACES)) qqFaces.add(toTw(name)) })

function qqMood(name) {
  return qqFaces.has(name) || /^(?:表情[：:]\s*\S.*|捂嘴笑|翻白眼|吐舌|汗顏|破涕為笑|哭笑不得|笑而不語|旺柴|doge)$/iu.test(name)
}

function moodCount(text) {
  let n=0
  for(const [,name] of text.matchAll(/[[［]([^\]］\r\n]+)[\]］]/gu)) if(qqMood(toTw(name.trim())))n++
  return n
}
const MOOD_DISCUSSION = /(?:表情(?:包|符號)?(?:的)?(?:名字|名稱)?(?:是|叫|叫做|叫作|為)?|(?:^|[我你妳他她它您，。！？\s]|剛[才剛]?|方才|先前|之前|上次|昨天)(?:打|寫|發|傳|輸入|貼|用)(?:了|的是|的是這個|的就是|出來|過)|請(?:輸入|打|發|傳|貼)|改成|換成|原文|例子|例如)\s*[：:]?$/u


const pictureMark = name => /^(?:圖片|動畫表情)(?:\s*[#＃]?\s*[0-9０-９]+\s*號?)?(?:[：:].*)?$/u.test(name)

const markTalk = /(?:原文(?:是)?|(?:顯示|出現|輸入|寫|打|貼)的是|請(?:輸入|打|發|傳|貼)|[你妳他她它您](?:剛[才剛]?)?(?:打|寫|發|傳|輸入|貼)(?:了|的是))\s*[：:]?$/u
const pictureTalk = /(?:看到|看不到|看見|變成|收到)\s*[：:]?$/u


function captionMarks(raw, caption, group, withSticker) {
  const note = toTw(caption.trim())
  const preview = group && [...caption].length > FACE.noteMax ? toTw(facePreview(caption)) : note
  const named = note && !/^[0-9０-９]+$/u.test(note)
  if (!named && !group && !withSticker) return plainMarks
  const labels = new Set()
  for (const [tag, text] of raw.matchAll(/[[［]([^\]］\r\n]+)[\]］]/gu)) {
    const name = toTw(text.trim())
    const label = group ? name.replace(/^圖說\s*[：:]\s*/u, '') : name
    const selected = named && (name === note || label === note || name === preview || label === preview)
    if ((selected || (group && qqMood(name)) || (withSticker && pictureMark(name))) && !plainMarks.whole.test(tag))
      labels.add(tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  }
  return labels.size ? stickerMarks(new RegExp([...labels].join('|'), 'u')) : plainMarks
}


export function withoutStickerLines(raw, withSticker = false, caption = '', group = false) {
  const { whole, tail, label, series, each } = captionMarks(raw, withSticker ? caption : '', group, withSticker)
  const talk = /(?:(?:標記|标记)[^，。！？!?]{0,6}|(?:顯示|显示|出現|出现)[成著着出]?|(?:寫|写|打)(?:成|著|着|出)|叫(?:做|作)|[寫写打叫]了?\s*[：:])\s*[：:]?$/u
  const actions = /[（(][^（）()]*[）)]|【[^【】]*】/gu
  const vague = /(?:(?<!真)的是|只有)\s*[：:]?$/u
  const id = /^(?:[[［]\d+[\]］]\s*)+/u
  const openQuote = /[「『“‘][^」』”’]*$/u
  const lines = raw.split(/\r?\n/)
  
  function clean(line, i, split) {
    
    const last = /[[［]([^\]］\r\n]+)[\]］]([^\]］\r\n]*)$/u.exec(line)
    const name = last && toTw(last[1].trim())
    const picture = withSticker && name && pictureMark(name)
    const mood = group && name && qqMood(name)
    
    const chain = last && numberedMark.test(line) && series.exec(line)
    const numbered = chain && numberedMark.test(chain[0])
    const suffix = numbered ? chain[0].replace(each, '') : mood || picture || (last && numberedMark.test(last[0])) ? last[2] : ''
    const end = suffix.replace(actions, '').replace(/\s+/gu, '')
    const punctuation = /^[（(。！!？?…~～.，,、；;]+$/u.test(end) ? end : ''
    const probe = numbered ? line.slice(0,chain.index) + chain[0].match(each).join('') :
      punctuation ? line.slice(0,-last[2].length) : line
    
    const body = probe.trim().replace(id, '').replace(SPEECH_PREFIX, '')
    const text = body.replace(actions, '').trim()
    
    const inQuote = (before, literalOnly = false) => {
      if (!i) return false
      const left = [...lines.slice(0,i),before].join('\n'), right = lines.slice(i+1).join('\n')
      if (openQuote.test(left) && /^[^「『“‘]*[」』”’]/u.test(right)) return true
      if (!mood && !picture && !numbered) return false
      if (left.split('"').length % 2 === 0 && right.includes('"')) return true
      if (before || literalOnly) return false
      const prior = toTw(lines[i-1].trim())
      return mood ? MOOD_DISCUSSION.test(prior) : markTalk.test(prior) || (picture && pictureTalk.test(prior))
    }
    const found = tail.exec(probe)
    
    if (split && label && found && (group || withSticker)) {
      const tag = /[[［]([^\]］\r\n]+)[\]］]/gu
      const tags = [...found[0].matchAll(tag)]
      const start = probe.slice(0, found.index)
      
      if (withSticker && tags.length > 1 && PROTECTED_MARK.test(found[0]) &&
          tags.some(m => pictureMark(toTw(m[1].trim())))) {
        if (text.startsWith('>') || openQuote.test(start) || start.split('"').length % 2 === 0 || inQuote(start, true)) return line
        return clean(start + tags[0][0] + punctuation, i, false)
      }
      const first = tags.find(m => !qqMood(toTw(m[1].trim())))
      if (group && first && tags.some(m => qqMood(toTw(m[1].trim())))) {
        const captions = start + found[0].replace(tag, (s, name) => qqMood(toTw(name.trim())) ? '' : s).trimStart()
        const full = clean(line, i, false), kept = clean(captions, i, false)
        if (full === line && kept === captions) return line
        if (first.index) return clean((start + found[0].slice(0, first.index)).trimEnd() + punctuation, i, false)
        return full !== line ? full : kept === null ? null : kept + punctuation
      }
    }
    if (whole.test(text.replace(id, '')) || (label && whole.test(body))) return inQuote('') ? line : null
    if (!found || text.replace(id, '').startsWith('>')) return line
    const prefix = line.slice(0, found.index)
    
    const hasNumber = numberedMark.test(found[0])
    const loose = !STICKER_CAPTION.test(found[0]) && !/[^\s\p{P}]$/u.test(prefix)
    if (loose && !withSticker && !hasNumber && !label?.test(found[0])) return line
    const before = prefix.trimEnd()
    if (picture || PROTECTED_MARK.test(found[0])) {
      const lead = toTw(before)
      if (markTalk.test(lead) || (picture && pictureTalk.test(lead))) return line
    }
    if (mood) {
      const lead = toTw(before)
      if (MOOD_DISCUSSION.test(lead)) return line
      
      if (/^[[［]\s*(?:OK|NO)\s*[\]］]/u.test(found[0]) &&
          /(?:按(?:一下|下|鍵是?|鈕是?)?|選(?:一下|擇|取)?|點(?:一下|擊|選|下))\s*[：:]?$/u.test(lead)) return line
    }
    
    const said = loose ? before.replace(/(?:標記|标记)(?=[了過过到]?[我你妳您他她咱][^：:]*$)/gu, '') : before
    if (openQuote.test(before) || before.split('"').length % 2 === 0 || talk.test(said)) return line
    
    if (vague.test(said) && !hasNumber) return line
    if ((loose || label?.test(found[0]) || PROTECTED_MARK.test(found[0])) &&
      (/(?:(?:顯示|显示)[為为]|原文\s*[：:])$/u.test(before) || inQuote(before))) return line
    if ((picture || hasNumber) && /[。！!？?…~～.]$/u.test(before)) return before
    if (hasNumber && punctuation && /[，,、；;]$/u.test(before)) return before.slice(0,-1).trimEnd() + punctuation
    return before + punctuation
  }
  return lines.map((line,i) => clean(line, i, true)).filter(line => line !== null).join('\n').trim()
}

const usageOf = (u = {}) => ({ inputTokens: Number(u.prompt_cache_miss_tokens ?? u.prompt_tokens) || 0, outputTokens: Number(u.completion_tokens) || 0, cacheReadTokens: Number(u.prompt_cache_hit_tokens) || 0, ...(u.timing ? { timing: u.timing } : {}), ...(u.model ? { model: u.model } : {}) /* 公開版省略內部註記 */ })
const short = (s, n = 80) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }







export const COPY_MIN = 4





export const COPY_RUN = 5

const tokensOf = (s) => String(s).toLowerCase().match(/[a-z0-9]+|./gu) ?? []
const longestRun = (a, b) => { const A = tokensOf(a), Bs = tokensOf(b), dp = new Array(Bs.length + 1).fill(0); let best = 0; for (let i = 1; i <= A.length; i += 1) { let prev = 0; for (let j = 1; j <= Bs.length; j += 1) { const keep = dp[j]; dp[j] = A[i - 1] === Bs[j - 1] ? prev + 1 : 0; if (dp[j] > best) best = dp[j]; prev = keep } } return best }

export const sampleReply = (s) => { const t = String(s ?? ''), i = t.lastIndexOf('」→「'); return i >= 0 && t.endsWith('」') ? t.slice(i + 3, -1) : '' }

const sampleBare = s => toTw(String(s ?? '')).replace(/（回覆 [^\n]*?）|@\S+|\[[^\]]*\]/g, '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()

export function sampleCue(line) {
  if (!sampleReply(line) || !line.startsWith('「')) return ''
  const cue = line.slice(1, line.lastIndexOf('」→「'))
  return sampleBare(cue) || cue.replace(/\s/g, '')
}


export function limitSampleBot(samples, sampleBot) {
  if (!sampleBot?.size || !samples?.length) return samples
  const ai = samples.filter(s=>sampleBot.has(s)), real = samples.length-ai.length, n = Math.floor(real/2)
  if (!real || ai.length <= n) return samples
  const keep = new Set(Array.from({length:n},(_,i)=>Math.round(i*(ai.length-1)/Math.max(1,n-1))))
  let i = 0
  return samples.filter(s=>!sampleBot.has(s) || keep.has(i++))
}


export function uniqueCues(samples) {
  const seen = new Set()
  return samples.filter(line => {
    const cue = sampleCue(line)
    if (cue && seen.has(cue)) return false
    seen.add(cue)
    return true
  })
}

function pairsOf(s) {
  const letters = [...s]
  return new Set(letters.slice(1).map((ch, i) => letters[i] + ch))
}
const beat = s => s.length <= 5 ? 0 : s.length <= 15 ? 1 : 2


export function createSamplePicker(random = Math.random) {
  const recent = new Map()
  return (room, target, samples, chat, { model } = {}) => {
    const focus = sampleBare(target).slice(0, 160)
    if (!room || !focus || !samples?.length) return samples
    const past = recent.get(room) ?? [], mine = ownLines(chat).slice(-5)
    const excluded = new Set([...past.flat(), ...mine.map(sampleBare)])
    const terms = pairsOf(focus), counts = new Map(), candidates = []
    for (const s of samples) {
      const key = sampleBare(sampleReply(s))
      if (!key || excluded.has(key) || mine.some(m => copiedOf(m, { samples: [s] }, toTw))) continue
      const hits = [...pairsOf(sampleBare(s.slice(1, s.lastIndexOf('」→「'))))].filter(w => terms.has(w))
      for (const w of hits) counts.set(w, (counts.get(w) || 0) + 1)
      candidates.push({ s, key, hits })
    }
    for (const item of candidates) {
      item.score = item.hits.reduce((v, w) => v + 1 / counts.get(w), 0) - Math.abs(beat(item.key) - beat(focus)) * .15
    }
    const cues = new Set(), gemini = usesGeminiStyle(model)
    const pool = candidates.sort((a, b) => b.score - a.score).filter(({ key, s }) => {
      const cue = gemini && sampleCue(s)
      if (excluded.has(key) || (cue && cues.has(cue))) return false
      if (cue) cues.add(cue)
      excluded.add(key)
      return true
    })
    const count = Math.min(12, pool.length), chosen = pool.splice(0, Math.floor(count * 2 / 3))
    while (chosen.length < count) chosen.push(...pool.splice(Math.floor(random() * pool.length), 1))
    recent.delete(room)
    recent.set(room, [...past.slice(-2), chosen.map(x => x.key)])
    if (recent.size > 128) recent.delete(recent.keys().next().value)
    return chosen.map(x => x.s)
  }
}
export function copiedOf(said, { habits = [], samples = [], own = [] } = {}, tw = (s) => s) {
  const bare = (s) => tw(String(s ?? '')).replace(/[\s\p{P}\p{S}]/gu, ''), mine = bare(said)
  const hit = (s) => { const b = bare(s); return [...b].length >= COPY_MIN && mine.includes(b) }
  const near = (s) => hit(s) || longestRun(mine, bare(s)) >= COPY_RUN 
  const h = habits.filter((x) => hit(x?.style)), s = samples.filter((x) => near(sampleReply(x))), o = [...new Set(own.map((x) => String(x ?? '').trim()))].filter(hit)
  return h.length || s.length || o.length ? { habits: h, samples: s, own: o } : null
}

const KEEP_TEXT = /(https?:\/\/[^\s，。！？；、」』”]+|\[[^\]]*\]|（.*）|「.*」|『.*』|“.*”|‘.*’|".*"|'.*'|`[^`]*`)/gu
const OWN_BANG = new RegExp(KEEP_TEXT.source + String.raw`|！[!！]*|(?<=[\p{Script=Han}？?…～~])[!！]+(?![!=a-zA-Z_])`, 'gu')

const ASKS_BANG = /[驚惊感][嘆叹]|[「『“‘"'`][!！]+[」』”’"'`]/u


export function calmOwn(chat) {
  return String(chat ?? '').split('\n').map(line => {
    const m = /^((?:\[[^\]]*\]\s*)?你：)(.*)$/u.exec(line)
    if (!m || !/[!！]/.test(m[2]) || !/[\p{L}\p{N}]/u.test(m[2].replace(KEEP_TEXT, ''))) return line
    return m[1] + m[2].replace(OWN_BANG, (s, keep, at, all) => {
      if (keep) return s
      const left = all[at - 1], right = all[at + s.length]
      return !left || !right || /[\s\p{P}~]/u.test(left + right) ? '' : ' '
    })
  }).join('\n')
}

const ASKS_TAIL = /括[號号弧]|[「『“‘"'\x60][（(]+[」』”’"'\x60]/u
const HANGING = /(?:(?<=[\p{L}\p{N}？?！!…~～，。、])\s*（+|(?<=[\p{Script=Han}？?！!…~～，。])\s*\(+|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\s*[（(]+)\s*$/u


export function calmTail(chat, keepLast = false) {
  const lines = String(chat ?? '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(?:\[[^\]]*\]\s*)?你：(.*)$/u.exec(lines[i])
    if (!m || !HANGING.test(m[1])) continue
    const body = m[1].replace(KEEP_TEXT, ' ')
    if (!/[\p{L}\p{N}]/u.test(body) || !HANGING.test(body)) continue
    if (keepLast) { keepLast = false; continue }
    lines[i] = lines[i].replace(HANGING, '')
  }
  return lines.join('\n')
}



export const ownLines = (text) => [...String(text ?? '').matchAll(/^(?:\[[^\]]*\]\s*)?你：(.+)$/gm)].map((m) => m[1].trim().replace(/^（回覆 [^\n]*?那則(?:「[^」\n]*」)?(?:，你那時看到：[^\n]*?)?）\s*/, '').replace(/^（用聲音說的）\s*/, ''))


const SAY_DONE = /話講完了就只寫（不說話），不用再補一句。?/g
export const dropSayDone = (out) => (typeof out === 'string' ? out.replace(SAY_DONE, '') : out)

const INLINE_HEAD = /^（回覆 (.+?)那則(?:「[^\r\n]+」)?(?:，那則有 \d+ 個圖或檔)?）(?=\s|$)/u


export function replyBody(raw, compact = true) {
  const text = String(raw ?? '')
  const head = QUOTE_HEAD.exec(text) ?? (compact && INLINE_HEAD.exec(text))
  if (!head) return { text }
  let body = text.slice(head[0].length).trim()
  const tag = /^[@＠](\S+)(?=\s|$)/u.exec(body)
  if (tag?.[1] === head[1]) body = body.slice(tag[0].length).trim()
  return { name: head[1], text: body }
}


function thirdParty(aim) {
  if (!aim || !otherAddress({ ...aim, called: true })) return null
  const { name, text } = replyBody(addressedText(aim), !aim.called)
  if (aim.to) return { text, fact:'' }
  if (name) return { text, fact: '（' + aim.speaker + '這則是在回覆' + name + '那則。）' }
  const tag = /^[@＠]([^\s，。！？、：,!?;；]+)/u.exec(text)
  return tag ? { text, fact: '（' + aim.speaker + '這則是在對' + tag[1] + '說。）' } : null
}


function clarifiedQuote(line, source) {
  if (!line.called || line.cut || line.speaker !== '星夢' || source?.text !== line.text || source.hasFiles || source.quotedSelf) return ''
  const head = QUOTE_HEAD.exec(line.text)
  if (!head?.[2]?.trim() || head[1] === '你' || head[1] === UNCONFIRMED_QQ || head[1] === HAND_TYPED_QQ || head[1] === '星夢' || head[1].endsWith('轉發的')) return ''
  
  if (head[2].length > QUOTE_LIMIT || /，那則有 \d+ 個圖或檔/u.test(head[0])) return ''
  if (/（(?:傳了|轉發|回覆|他回覆|你們這一串)|沒交到你手上|\[(?:檔案|聊天記錄|圖片|影片|語音|表情包?|貼圖)(?=[：\]])|[a-z]:[\\/]/iu.test(head[2])) return ''
  const { name, text } = replyBody(line.text, false)
  const words = text.replace(/^(?:晚晚|汀晚|[@＠]你(?=[\s，,]))[ \t，,]*/u, '')
  if (words === text || /[\r\n]/u.test(words)) return ''
  const match = /^(.{1,40}?)(?:說|講|指)的是\s*([\p{L}\p{N}_·・-]{1,20})(?:[\s，,]+不是(?:說)?你)?[。！!…]*$/u.exec(toTw(words))
  if (!match || !['他', '她', toTw(name)].includes(match[1])) return ''
  if (/^(?:你|妳|汀晚|晚晚|對的|\d+)$|誰|什麼|哪|[嗎呢]$/u.test(match[2]) || /\d{5,}/.test(words + head[2])) return ''
  const author = /^\d+$/.test(name) ? '群友' : name
  return `（[${line.id}] 星夢引用「${author}」的「${head[2]}」，接著對你說「${words}」。）`
}


function directDenial(aim, words, said) {
  if (aim.cut || !labelDenial(words, said)) return false
  const { name, text } = replyBody(aim.text)
  if (words.startsWith('這') && (!aim.called || name !== '你')) return false
  return (!name || name === '你') && !/[@＠](?!你(?=\s|$))/u.test(text)
}


function previousOverlap(said, previous, target) {
  
  const clean = text => toTw(text).replace(/[\p{P}\s]/gu, '')
  const draft = [...clean(said)]
  if (draft.length > 12) return 0
  const heard = clean(previous.words), reply = clean(previous.said), current = clean(target.text)
  for (let len = draft.length; len >= 2; len--) {
    for (let i = 0; i + len <= draft.length; i++) {
      const part = draft.slice(i, i + len).join('')
      if (/^\p{Script=Han}+$/u.test(part) && heard.includes(part) && reply.includes(part) && !current.includes(part)) return len
    }
  }
  return 0
}







const PIC_NOTE = /\[(?:表情包|圖片|图片|動圖|动图|影片|視頻|视频)\]|（傳了 \d+ 張圖/
export function replyRe(l, analysis = '') {
  if (!l?.speaker || l.speaker === '（整理）') return null
  const raw = replyBody(l.text).text
  const text = [...raw.replace(/（傳了 \d+ 張圖[^）]*）|（他回覆的那則的圖[^）]*）|@\S+|[（）]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 30).join('')
  const saw = PIC_NOTE.test(raw) ? [...(String(analysis ?? '').split(/[。\n]/).find((x) => /表情包|圖|图|畫面|画面|照片|截圖|貼圖|配字|寫著|字是/.test(x)) ?? '').replace(/[（）]/g, ' ').trim()].slice(0, 60).join('') : ''
  return { ...(/^\d+$/.test(String(l.id ?? '')) ? { no: Number(l.id) } : {}), who: l.speaker, text, ...(saw ? { saw } : {}) }
}


function restFact(c, used, board = '') {
  const state = c.restState?.()
  if (!state) return ''
  const until = state.until ? clockStamp(new Date(state.until)) : ''
  const forced = until && state.forced
  const status = forced ? `星夢在工作台讓你休息到 ${until}，只有他能提早結束。` : until ? `你目前在休息，休息到 ${until}。` : '你現在沒在休息。'
  if (!used) {
    const tool = c.tools.get('alarm')
    const label = !forced && tool && tool.handy?.() !== false ? '私訊的休息工具是 alarm（action=rest 開始，end_rest 結束）。' : ''
    const fact = until && board.includes(`${forced ? '星夢在工作台讓你' : '你說要'}休息到 ${until}`) ? '' : status
    const line = label + fact + (until ? '' : state.last ?? '')
    return line ? `（${line}）` : ''
  }
  const actions = used.filter(u => u.name === 'alarm' && ['rest', 'end_rest', 'list'].includes(u.args.action))
  const results = actions.map(u => `alarm.${u.args.action} ${u.isError ? '失敗' : '成功'}。`).join('')
  const none = actions.some(u => u.args.action !== 'list') ? '' : '這一輪沒有執行 rest 或 end_rest。'
  return `（休息核對：${results}${none}${status}）`
}


function songAction(name, action) {
  if (name === 'web_search') return name
  if (name !== 'sing' && name !== 'bili') return ''
  return /^(check|render|send|status|stop|search|home|watch|frame)$/.test(action) ? `${name}.${action}` : name
}


function songStateLine(c, proof, optional = false) {
  
  if (proof?.aim) proof.required = !optional
  const state = c.songState?.(c.lessonPlace, proof)
  if (optional || state !== '') return state ?? ''
  return c.group ? '本群目前沒有進行中或近期唱好待發的工作。' : '目前沒有看到在量音域、唱歌或排隊的私訊工作。'
}


function songFact(c, used, later, proof) {
  const actions = used.filter(u => ['sing', 'bili', 'web_search'].includes(u.name))
  const results = actions.map(u => {
    const name = songAction(u.name, u.args.action)
    return `${name} ${u.isError ? '失敗，' + short(u.text, 60) : '成功'}。${u.sourced ? '影片來源有紀錄。' : ''}`
  }).join('')
  const pending = later.map(name => `${name} 待執行，還沒有結果。`).join('')
  const none = later.includes('sing.check') || actions.some(u => u.name === 'sing' && u.args.action === 'check') ? '' : '這一輪沒有叫 sing.check。'
  
  const status = c.group && actions.some(u=>u.name==='sing' && u.args.action==='status' && !u.isError && !u.failed)
  if (status && proof) proof.status = true
  const state = songStateLine(c, proof || (status ? {status:true} : null))
  return `（翻唱核對：${results}${pending}${none}${state}）`
}









export async function maiRound(c) {
  const { sid, text, kind, heard, group } = c
  
  const isLocalSay = (name, args) => name === 'discord_say' && (group || (args?.to !== 'group' && !String(args?.group ?? '').trim()))
  
  let docScope, readScope
  const validDoc = scope => Boolean(scope && c.conversations.shared(c.lessonPlace, scope.at) === scope)
  const expired = () => c.retired?.() || (readScope && !validDoc(readScope))
  const hidden = '（本輪讀取了經授權的私訊文件，未保留分析和草稿。）'
  
  function emit(id, type, data) {
    if (readScope) {
      if (type === 'assistant/message') {
        const outgoing = !data.inner && { text: data.message.content[0].text, re: data.re, inferred: data.inferred,
          allow: room => room === readScope.room && validDoc(readScope) }
        data = { inner: true, stage: data.stage, usage: data.usage, message: { id: data.message.id, content: [{ type: 'text', text: hidden }] } }
        
        if (outgoing) Object.defineProperty(data, 'outgoing', { value: outgoing })
      }
      if (type === 'tool/call') data = { ...data, arguments: '{}' }
      if (type === 'mind/stage') data = { stage: data.stage, arch: data.arch }
    }
    c.emit(id, type, data)
  }
  
  function progress(phase, waiting = false) {
    if (group) emit(sid, 'mind/progress', { phase, waiting })
  }
  const stamp = clockStamp(new Date(c.now()))
  const parts = []
  const system = maiSystem(c.dir, { parts, group, dailyChat: c.dailyChat, model: c.model, brains: c.brains, trim: c.trim })
  const chat = String(c.chatLines(group ? MAI.groupLines : MAI.privateLines) ?? '').trim()
  let audience = group && c.groupAudience?.(c.lessonPlace, /晚/.test(text + chat))
  const lines = group ? batchLines(text).map(l => addressLine(l, audience)) : []
  const openingAudience = audienceFact(lines, audience, text)
  let searchedTalk = false
  const HISTORY_TOOLS = new Set(['group_log', 'search_talk', 'memory', 'people', 'my_files', 'read_file', 'bash']) 
  
  function hasOrigin(history, src) {
    return history.split('\n').some(row => row.startsWith(`[${src.no}] `)
      || row.replace(/^\[\d+\] /, '').replace(/（也叫過 [^）]+）(?=：)/u, '') === `${src.speaker}：${src.original}`)
  }
  
  function quoteFacts(batch, history, relation = false) {
    if (!group) return ''
    const notes = new Set()
    for (const line of batch) {
      if (!line?.id || !lines.includes(line)) continue
      const src = c.originLine?.(c.lessonPlace, line, relation)
      if (src?.text && !hasOrigin(history, src)) {
        notes.add(`（[${line.id}] 引用的你那則「${groupReplyParts(line.text).quote}」，當時是在回${src.who}說的「${src.text}${src.clipped ? '…' : ''}」。）`)
      } else if (relation && src && src.speaker !== line.speaker) {
        notes.add(`（[${line.id}] 引用的你那則，是你先前回「${src.who}」的。）`)
      }
      if (relation && !line.to && !src && !line.cut && line.called && !otherAddress(line)) {
        const name = QUOTE_HEAD.exec(line.text)?.[1]
        if (name && name !== '你' && name !== UNCONFIRMED_QQ) notes.add(`（[${line.id}] 引用的是「${/^\d+$/.test(name) ? '群友' : name}」那則，也叫到你。）`)
      }
      if (!searchedTalk && line.called && !otherAddress(line)
        && /^(?:晚晚|汀晚)?(?:那|所以|到底)?有?誰(?:這樣|這麼|這種)?(?:說|用|講)(?:過|了)(?!算)/u.test(toTw(privateLessonText(line.text)).replace(/[\s，,]/g, ''))) {
        notes.add('（收到這則追問時，這輪還沒呼叫過查紀錄或記憶的工具。）')
      }
    }
    return [...notes].join('\n')
  }
  const roomSamples = [] 
  
  
  const told = !group && heard ? [heard] : []
  
  const beforeAnswer = a => a?.heardAt < c.answeredAt
  const early = beforeAnswer(c.arrival) ? [1] : []
  const orderFact = () => early.length ? `（星夢這輪第 ${early.join('、')} 則私訊，比你上一則回答先到。）` : ''
  
  const fixFocus = usesGeminiStyle(c.model) && c.fixFocus
  const toneFocus = fixFocus && c.toneFocus
  let dmFix = '', dmTone, latestScope, lookupScope, lookupRange
  const scopedFacts = new Map()
  
  const scopeFacts = scope => [scope?.activity, c.conversations?.status(scope)].filter(Boolean).join('\n')
  const groupFixes = new Map() 
  const seenTone = new Set()
  
  function takeTone(key, text, at, allowShort) {
    seenTone.add(privateLessonText(text).replace(/\s+/g, ' ').trim())
    return toneFocus(key, text, at, c.now(), allowShort)
  }
  
  function takeFix(start, steering = false, arrivals = [c.arrival]) {
    latestScope = lookupScope = undefined
    if (!group) {
      for (const [i, h] of told.slice(start).entries()) {
        if (fixFocus && kind === 'user') dmFix = fixFocus(sid, h, c.now(), ownLines(chat).at(-1))
        if (toneFocus && (kind === 'user' || steering)) dmTone = takeTone('dm:' + sid, h, arrivals[i]?.heardAt ?? c.now(), arrivals[i]?.plain !== false)
        if (kind === 'user' || steering) latestScope = c.conversations?.direct(h)
      }
      return told.length > start && dmTone
    }
    let latestTone
    for (const l of lines.slice(start)) {
      if (!l.id || !l.called || otherAddress(l) || !c.lessonPlace || groupFixes.has(l.id)) continue
      const src = c.ownerLine?.(c.lessonPlace, l.id, 'timed')
      if ((src?.text ?? src) !== l.text) continue
      const note = fixFocus && fixFocus(c.lessonPlace, l.text, c.now(), '', { group: true, quotedSelf: src.quotedSelf })
      const scope = c.conversations?.group(c.lessonPlace, groupReplyParts(l.text).words, src.at)
      if (!readScope && c.tools.has('read_doc')) docScope = c.conversations?.shared?.(c.lessonPlace, src.at) ?? docScope
      
      const quoted = l.text.startsWith('（回覆 ')
      const allowShort = !src.hasFiles && (!quoted || src.quotedRoom === c.lessonPlace)
      const tone = toneFocus && !l.cut && (!quoted || src.quotedSelf === true)
        && takeTone('group:' + c.lessonPlace, l.text, src.at ?? c.now(), allowShort)
      groupFixes.set(l.id, { line: l, at: src.at, note, scope, tone })
      if (tone) latestTone = tone
      latestScope = scope
    }
    return latestTone
  }
  let pendingTone = takeFix(0)
  let restTurn = !group && kind === 'user' && restTopic(heard, c.takeRestTopic?.())
  const songRoom = group && c.lessonPlace
  
  const requested = batch => Boolean(songRoom && batch.some(l => l.id && c.groupSongs?.asked(songRoom, l.id)))
  
  const answered = batch => Boolean(songRoom && batch.some(l => l.id && c.groupSongs?.answered?.(songRoom, l.id)))
  let songTurn = group ? requested(lines) : kind === 'user' && songTopic(heard, c.takeSongTopic?.())
  
  const progressOf = l => songRoom && l?.id && c.groupSongs?.progress?.(songRoom, l.id)
  
  const songNews = songRoom && toldParts(text).some(t => t.includes('）（翻唱）'))
  
  
  let unsent
  const unsentSong = () => {
    if (!songRoom || songNews || lines.some(l => /[歌唱]/u.test(toTw(l.text)))) return null
    unsent ??= c.unsentSong?.(songRoom) ?? {}
    return unsent
  }
  const songBoard = () => {
    const asks = lines.filter(progressOf)
    
    if (songRoom && (songTurn || asks.length===1)) return songStateLine(c, {aim:asks.length===1 ? asks[0] : null}, !songTurn)
    return unsentSong()?.line
  }
  let songSteps = 0
  const requests = groupPerformance(c)
  
  
  const localOnly = group && c.selectSamples?.onlyRoom?.(c.lessonPlace)
  const boldOf = localOnly ? null : c.bold?.(text, heard) ?? null, bold = boldOf?.pairs ?? []
  
  const sent = !group && kind === 'user' ? sentNote(text) : ''
  
  
  const toldHere = group && lines.length ? toldParts(text).filter((t) => !QUIET_TOLD.test(t)) : []
  const incoming = !group && kind === 'user' ? `星夢${early.length ? '先前' : '剛'}傳來：「${heard}」${sent ? `\n${sent}` : ''}${orderFact()}`
    : lines.length ? `這一批新進來的（[ ] 裡是訊息編號，要回哪一則就把編號寫在 reply 的 msg_id）：\n${lines.map((l) => `${l.id ? `[${l.id}] ` : ''}${l.speaker}${l.aka ?? ''}${l.direction || otherAddress(l) || (l.called ? '（叫你）' : '')}：${addressedText(l)}`).join('\n')}${lines.some((l) => l.poke) ? `\n${POKE_NOTE}` : ''}${toldHere.length ? `\n${toldHere.join('\n')}` : ''}`
      : HELPER_BACK.test(text) ? String(text).trim() : group ? wakePart(text) : String(text ?? '').split('\n\n')[0].trim() 
  const event = bold.length ? `${incoming}\n\n（${boldOf.way ?? ''}網上真人被激、被叫罵、被嗆的時候是這樣回的：\n${bold.join('\n')}\n）` : incoming
  
  
  
  
  
  
  const readBoard = async (read) => { try { return String((await read()) ?? '').trim() } catch { return '' } }
  const voices = group ? batchVoices(lines) : []
  
  const lessons = { place: group ? c.lessonPlace || '' : null, board: [] }
  lessons.lessonText = group ? voices.map(newWords).join('\n') : told.map(privateLessonText).join('\n')
  progress('plan')
  const precheckUntil=performance.now()+2000
  const [facts, meme, found, performanceFact] = await Promise.all([
    readBoard(() => withLessonContext(lessons, () => c.pending?.(kind, group ? batchSaid(lines) : heard ?? ''))),
    group && c.memeBoard ? readBoard(() => c.memeBoard(voices)) : '',
    group && !latestScope?.batch ? priorWords(c, lines) : null,
    requests.receive(lines),
  ])
  if (expired()) return
  let prior = c.inbox?.length ? null : found
  const priorFact = prior && `（[${prior.line.id}] 在問先前說過的話。程式在本群查到以下原話，沒列出不代表沒說過。）\n${prior.proof.text}`
  if (!facts) lessons.board.length = 0
  const firstFacts = scopeFacts(latestScope)
  if (group && firstFacts) scopedFacts.set(firstFacts, latestScope)
  
  function docFact() {
    if (!validDoc(docScope)) return ''
    const line = `星夢已授權你在本群讀一份私訊文件。read_doc 的 path 是「${SHARED_DOC}」。`
    scopedFacts.set(line, docScope)
    return line
  }
  
  
  const readEchoes = batch => group && c.echoes && batch.length ? readBoard(() => c.echoes(c.lessonPlace, batch)) : ''
  let echoes = await readEchoes(lines)
  if (c.retired?.()) return
  
  const links = new Map()
  function linkFacts(batch) {
    links.clear()
    if (!group || !c.replyLinks) return ''
    try {
      const found = c.replyLinks(c.lessonPlace, batch)
      const planning = []
      for (const {id, fact} of found) {
        if (!id) { planning.push(fact); continue }
        const target = batch.find(l => l.id === id)
        if (target) links.set(target, fact)
      }
      return [...links.values(), ...planning].join('\n')
    } catch { return '' }
  }
  let shownLinks = linkFacts(lines)
  const boardHead = [facts, meme, openingAudience, echoes, shownLinks, firstFacts, priorFact]
  const boardTail = [quoteFacts(lines, chat), docFact(), performanceFact, songBoard()]
  
  
  const owner = [...groupFixes.values()].find(({ line, at }) => line.speaker === '星夢' && Number.isFinite(at))
  const visible = (recent = '') => [...boardHead, recent, ...boardTail, chat, event].filter(Boolean).join('\n')
  const beforeRecent = owner && c.ownerRecent && !c.inbox?.length ? visible() : ''
  
  function validEventTarget(line) {
    if (!line?.id || line.cut || line.speaker !== '星夢' || otherAddress(line) || !lines.includes(line)) return false
    const info = c.ownerLine?.(c.lessonPlace,line.id,'timed')
    if (info?.text !== line.text || !Number.isFinite(info?.at) || info.hasFiles) return false
    if (line.text.startsWith('（回覆') && (info.quotedSelf !== true || info.quotedRoom && info.quotedRoom !== c.lessonPlace)) return false
    const newer = lines.slice(lines.indexOf(line)+1).concat((c.inbox ?? []).flatMap(batchLines))
    
    return !newer.some(l => l.speaker === '星夢' || l.id && c.ownerLine?.(c.lessonPlace,l.id,'timed'))
  }
  
  function cueFor(line) {
    const cue = eventCue(line.text)
    if (!cue || !validEventTarget(line)) return
    const priorLines = lines.slice(0,lines.indexOf(line))
    for (const l of priorLines.reverse()) {
      if (l.speaker !== '星夢') continue
      const gap = eventBlock(l.text, cue)
      
      if (gap) return gap===EVENT_GAP.withdrawn ? {...cue,gap} : undefined
    }
    return cue
  }
  const calledHere = group ? lines.filter(l=>l.id && l.called && !otherAddress(l)).map(l=>l.text) : []
  const progressEvent = {}
  if (beforeRecent && c.ownerEvent) {
    progressEvent.cue = cueFor([...groupFixes.values()].at(-1).line)
    if (progressEvent.cue?.gap) delete progressEvent.cue
    if (progressEvent.cue) {
      progressEvent.chat = chat
      progressEvent.asked = calledHere.map(newWords)
    }
  }
  const recentFact = beforeRecent ? await readBoard(() => c.ownerRecent(c.lessonPlace, beforeRecent, owner.at, {event:progressEvent})) : ''
  if (c.retired?.()) return
  
  
  
  const askedHer = c.callback && !prior ? calledHere : []
  const earlier = askedHer.length ? await readBoard(() => c.callback(c.lessonPlace, askedHer, visible(recentFact))) : ''
  if (c.retired?.()) return
  
  const original = [recentFact, earlier].filter(Boolean).join('\n\n')
  const callbacks = progressEvent.replacement && progressEvent.replacement.length <= recentFact.length &&
    !showsEvent(earlier,progressEvent.words) ?
    [progressEvent.replacement, earlier].filter(Boolean).join('\n\n') : original
  const currentBoard = [...boardHead, original, ...boardTail].filter(Boolean).join('\n\n')
  
  let resumeRead
  const resumeFor = round => c.resume && readBoard(() => c.resume(round, currentBoard, commit => { resumeRead = commit }))
  const chosenBoard = original === callbacks ? currentBoard : [...boardHead, callbacks, ...boardTail].filter(Boolean).join('\n\n')
  const resumed = await resumeFor(c)
  const shown=[chosenBoard,resumed,chat,event].filter(Boolean).join('\n')
  let statement
  if (group && c.selfEvidence && !prior && !latestScope?.batch && !docScope && !expired() &&
      !c.inbox?.length && performance.now()<precheckUntil) {
    const called=lines.filter(l=>l.called), line=called[0]
    if (called.length===1 && line.id && !otherAddress(line) && lines.filter(l=>l.id===line.id).length===1) {
      try {
        const proof=c.selfEvidence({room:c.lessonPlace,line,visible:shown,deadline:precheckUntil})
        if (proof && performance.now()<precheckUntil) statement={...proof,line}
      } catch { /* 公開版省略內部註記 */ }
    }
  }
  const association = statement?.text || (c.retired?.() || c.inbox?.length || c.pics?.length || prior ? '' :
    c.episode?.(kind,heard,shown))
  const board = [chosenBoard, resumed, association].filter(Boolean).join('\n\n')
  if (c.retired?.()) return
  
  const photo = !group && kind === 'user' && heard?.trim() && !sent && !c.pics?.length && !c.inbox?.length ? c.previousPhoto : ''
  const messages = [{ role: 'system', content: system }, { role: 'user', content: [`現在 ${stamp}`, board, restTurn ? restFact(c, null, board) : '', photo, `最近的聊天（舊的在前；「你」是你自己說的${group ? '；[ ] 裡是訊息編號' : ''}）：\n${chat || '（還沒有）'}`, event].filter(Boolean).join('\n\n'), ...(c.pics?.length ? { pics: c.pics } : {}) }]
  
  
  let linkMessage = messages[1]
  const lastLine = group ? lines.findLast(l => l.called && !otherAddress(l)) ?? lines.at(-1) : null
  
  const ownerAfterDigest = lastLine?.speaker === '星夢' && !otherAddress(lastLine) && lines.some(l => l.speaker === '（整理）')
  
  const rec = { at: c.now(), kind: kind ?? '', place: group ? batchPlace(text) : '', heard: group ? (lastLine ? `${lastLine.speaker}：${lastLine.text}` : '') : told.join('\n') || String(incoming).slice(0, 300),
    parts, think: String(messages[1].content), ...viewCount(c.pics), writes: [], analysis: '', said: '', silent: true } 
  const note = (call, out, isError = false) => { emit(sid, 'tool/call', { name: call.function?.name ?? '', arguments: call.function?.arguments ?? '{}', callId: call.id }); emit(sid, 'tool/result', { message: { toolCallId: call.id, content: [{ type: 'text', text: out }], isError } }) }
  const reviews = createReviews(rec), observeTool = toolObserver(rec)
  let recentShown = Boolean(recentFact), recheckEarlier = false
  
  function checkStatement(keep=true,pass) {
    if (!statement) return
    try {
      if (keep && !c.inbox?.length && !latestScope?.batch && !readScope && !docScope && !sawToolMedia &&
          !used.some(u=>u.allow || u.read) && statement.valid(pass)) return statement
    } catch { /* 公開版省略內部註記 */ }
    messages[1].content=messages[1].content.replace(statement.text,'')
    statement=undefined
  }
  
  function clearPrior() {
    checkStatement(false)
    if (recentShown) {
      recentShown = false
      recheckEarlier = true
    }
    if (!prior) return
    messages[1].content = messages[1].content.replace(priorFact, '')
    prior = null
  }
  let personSeen = null, personStart = 0
  let evidence = [] 
  const searches = [] 
  const checkedLookups=new Map(), corrections=[]
  
  function reconcileAnswers(hits,corrected) {
    if (corrected) {
      if (statement?.row && corrected(statement.row)) checkStatement(false)
      for (const earlier of searches) for (const h of earlier) h.claim?.reconcile(corrected)
      corrections.push(corrected)
    }
    for (const h of hits) if (h.claim) for (const check of corrections) h.claim.reconcile(check)
  }
  
  function lookupReceipts() {
    const start=personStart, batch=lines.slice(start), called=batch.filter(l=>l.called)
    const receipts=[], stage={}
    for (const line of called) {
      if (!line.id || otherAddress(line) || batch.filter(l=>l.id===line.id).length!==1) continue
      try {
        const receipt=c.selfEvidence?.({room:c.lessonPlace,line,visible:shown,manual:true,stage})
        if (receipt?.mentions) receipts.push({line,receipt})
      } catch { /* 公開版省略內部註記 */ }
    }
    return hit=>{
      const {term,at,valid}=hit.claim
      const named=receipts.filter(x=>x.receipt.mentions(term))
      
      const targets=named.length || receipts.length!==called.length ? named : receipts.filter(x=>x.receipt.generic)
      
      const available=()=>start===personStart && !c.inbox?.length && !readScope && !docScope && !latestScope?.batch &&
        !sawToolMedia && !c.toolPics?.length && !used.some(u=>u.allow || u.read) && valid()
      hit.live=pass=>available() && (!called.length || targets.some(x=>x.receipt.valid(at,pass)))
      hit.forReply=(aim,explicit,pass)=>Boolean(aim && (explicit || called.length===1) && available() &&
        targets.some(x=>x.line===aim && x.receipt.valid(at,pass)))
    }
  }
  
  function liveLookup(content,hits,pass={},entry) {
    const lost=new Set()
    for (const h of hits) if (h.claim && !h.live?.(pass)) {
      lost.add(h.line)
      h.forReply=undefined 
    }
    if (!lost.size) return content
    const kept=[], numbers=new Map()
    for (const [i,line] of content.split('\n').entries()) {
      if (!lost.has(line.replace(/^\[m[\da-f]+-\d+\] /u,''))) numbers.set(i+1,kept.push(line))
    }
    if (entry?.guide) {
      const index=[]
      for (const [,n,id] of entry.guide.matchAll(/(\d+)=(m[\da-f]+-\d+)/gu)) {
        if (numbers.has(Number(n))) index.push(numbers.get(Number(n))+'='+id)
      }
      entry.guide=index.length ? entry.guide.slice(0,entry.guide.indexOf('：')+1)+index.join('、')+'。' : ''
    }
    return kept.join('\n')
  }
  
  function prepareLookups(available,pass) {
    let guide=''
    for (const [message,entry] of checkedLookups) {
      const {hits}=entry
      message.content=liveLookup(message.content,hits,pass,entry)
      if (entry.pending) {
        const start=reviews.guide.length
        message.content=reviews.label(message.content,hits.filter(h=>!h.claim || h.ranked),MAI.memChars)
        entry.guide=reviews.guide.slice(start)
        entry.pending=false
      }
      guide+=entry.guide
    }
    if (!reviews.active) return available
    return available.map(t=>['reply','wait'].includes(t.function.name) ?
      {...t,function:withExtras(t.function,false,{active:true,guide})} : t)
  }
  
  const seenPics = new Set(), invalidFaces = new Set(), checkedPics = new Set()
  
  
  const tracked = group && /^qq:\d+$/.test(c.lessonPlace)
  
  function handoff(content, inner = false) {
    const id = randomUUID()
    if (!tracked || inner) return {message:{id,content}}
    rec.batches ??= []
    rec.batches.push(id)
    return {message:{id,content}, replyBatch:id}
  }
  const stickerHere = () => !readScope && !used.some(u => u.allow || u.read) && c.stickerScope?.()
  const reviewFile = group && reviewStickerPath(c.pics)
  let reviewOffered = false
  
  let collection, sawToolMedia = false
  function collectionFact() {
    if (!collection || collection.scope !== stickerHere()) return ''
    const {result,sticker,why} = collection
    return '\n本輪表情包收藏結果為' + result + (why ? '（' + why + '）' : '') + '。' + (sticker.capacity?.() ?? '')
  }
  let sentFace = false
  
  function currentSticker(follow) {
    if (sentFace || !follow || follow.scope !== stickerHere()) return null
    const selected = follow.selectedFace(follow.face.no, follow.face.hash)
    return selected && {scope:follow.scope, ...selected}
  }
  
  function takeSticker(follow) {
    const sticker = currentSticker(follow)
    if (!sticker) return {}
    sentFace = true
    rec.sticker = sticker.face.no
    return { sticker }
  }
  
  function postSticker(follow, usage, stage = { stage: 'speak' }) {
    const data = takeSticker(follow)
    if (!data.sticker) return false
    emit(sid, 'assistant/message', { ...handoff([]), ...stage, ...data, ...(usage && {usage:usageOf(usage)}) })
    rec.said = [rec.said, data.sticker.text].filter(Boolean).join('\n')
    rec.silent = false
    return true
  }
  
  const targetOf = id => group && id ? lines.find(l => l.id === id) ?? addressLine(chatTarget(chat, id), audience) : null
  
  function forOther(id) {
    if (!group) return false
    const target = targetOf(replyId(id))
    if (target) return otherWanwan(target)
    const batch = lines.slice(personStart)
    return batch.length > 0 && batch.every(otherWanwan)
  }
  const reply = async (args, laterCalls, stale = () => false, follow = null) => {
    progress('speak')
    
    const dm = !group && (kind === 'user' || told.length)
    const later = dm || songRoom ? laterCalls.map(({ function: fn }) => {
      if (!c.tools.has(fn?.name)) return ''
      try { return songAction(fn.name, JSON.parse(fn.arguments || '{}').action) } catch { return '' }
    }).filter(Boolean) : []
    const checkSong = songTurn || ((dm || songRoom) && (used.some(u => u.name === 'sing') || later.some(name => name.startsWith('sing.'))))
    const style = REPLY_STYLES[args.reply_style] ? args.reply_style : '簡短表達'
    const want = replyId(args.msg_id)
    const target = targetOf(want)
    
    const aim = target ?? (lastLine?.called && !otherAddress(lastLine) ? lastLine : null)
    
    const third = group && thirdParty(aim)
    let focus = ownerAfterDigest && !want ? `${lastLine.speaker}：${lastLine.text}` : ''
    if (aim) {
      
      const merged = !target && heard?.startsWith(`${aim.speaker}：`) && heard.endsWith(` ${aim.text}`)
      focus = merged ? heard : `${aim.speaker}：${third?.text ?? addressedText(aim)}`
    }
    
    const frame = { ...lessons }
    const match = group && aim && groupFixes.get(aim.id)
    const scope = group ? (match?.line === aim && match?.scope) : latestScope
    const fixNote = group ? (match?.line === aim && match?.note) : dmFix
    if (group && aim) frame.lessonText = groupReplyParts(aim.text).words
    
    if (!group) frame.lessonText = told.map(privateLessonText).join('\n')
    if (group && fixNote) frame.sampleText = doubtsClaim(frame.lessonText) ? '' : frame.lessonText
    const rewriteLessons = words => frame.exclusive ? {} : c.lessonsOf?.(words, frame.priority) ?? {}
    const baseFrame = await withLessonContext(frame, () => c.frame(group ? { heard: focus, analysis: args.chat_anlyze ?? '' } : { heard: told.at(-1) ?? heard, earlier: told.slice(0, -1), analysis: args.chat_anlyze ?? '' }))
    if (c.retired?.()) return
    const roomLines = new Set(), rsi = {}
    
    const frameSamples = localOnly ? { ...baseFrame, samples: [], phrases: [], habits: [] } : baseFrame
    const rhythm = localOnly && !aim && !String(args.msg_id ?? '').trim() && !latestScope && !readScope &&
      rhythmWords(lines.slice(personStart))
    const f = group && (aim || rhythm) && c.selectSamples
      ? { ...frameSamples, samples: await c.selectSamples(c.lessonPlace, frame.sampleText ?? baseFrame.target ?? aim?.text, frameSamples.samples, baseFrame.chat, {
          model: c.model, rows: baseFrame.roomRows, batch: lines, aim: target ? { ...target, selected: true } : aim, history: chat, round: roomSamples,
          sampleBot:baseFrame.sampleBot, roomLines, rsi, selection:baseFrame.sampleBot && (rec.selection ??= {}),
          
          rhythmOnly: Boolean(rhythm),
          words: rhythm || (!aim.id || fixNote || aim.cut || frame.sampleText === '' || (!lines.includes(aim) && aim.text.includes('（轉發了'))
            ? '' : privateLessonText(replyBody(aim.text).text)),
        }) }
      : frameSamples
    if (c.retired?.()) return
    
    const woke = !group && kind !== 'user' && !told.length ? wokeFact(text, f.who || '星夢', { ask: c.wokeAsk?.() ?? true }) : ''
    
    
    const contact = woke && /^【[^\n]+】\n沒有人在跟你說話。.*\n(（最近 \d+ 分鐘的群組紀錄裡，[^\n]+。）)/.exec(text)?.[1] || ''
    
    const conflict = contact.endsWith('，沒有直接叫你或回覆你的訊息。）') &&
      /(?:^|[\s，,。！!])(?:我)?剛(?:剛|才)?(?:在)?群[裡里內]被[^\s，,。！？!?]{1,40}?(?:叫|找)(?:過)?去(?=$|[\s，,。！!])/u.test(args.intent ?? '')
    const collected = collectionFact()
    
    const gptGroup = tracked && c.model === GPT.model
    const understood = gptGroup && fixFocus && target && match?.line === target && !collected
    let a = replyArgs(f, { group, analysis: `${args.chat_anlyze ?? ''}${woke}${conflict ? '' : contact}${collected}`, intent: args.intent, style, at: stamp, bold, ask: group && c.groupAsk?.() ? GROUP_ASK : '' })
    if (c.selectStyle) a=c.selectStyle(a)
    if (usesGeminiStyle(c.model)) {
      a.samples = uniqueCues(a.samples)
      a.chat = calmTail(a.chat, ASKS_TAIL.test(a.target) || told.some(t => ASKS_TAIL.test(t)))
      if (!ASKS_BANG.test(a.target) && !told.some(t => ASKS_BANG.test(t))) a.chat = calmOwn(a.chat)
    }
    const pictures = group && !rec.mediaMissing && pictureFact(messages.flatMap(m => m.pics ?? []), aim)
    const speaker = group && speakerFact(aim, personSeen)
    const density = group && toneFocus && particleFact(f.mine)
    const link = aim && links.get(aim)
    const batch = lines.slice(personStart)
    const direction = group && (aim?.direction || aim?.address || (!aim && batch.find(l => l.address?.includes('指誰未確認'))?.address))
    const audienceNote = group && (!aim || batch.includes(aim)) && audienceFact(batch, audience)
    if (speaker || direction || audienceNote || density || echoes || link) a.known = [a.known, speaker, direction, audienceNote, density, echoes, link].filter(Boolean).join('\n')
    if (fixNote) {
      const seen = [chat, fixNote, ...told.map(h => '星夢：' + h)].join('\n')
      const clean = fixTrim(a.facts, seen, { group })
      a.facts = clean.text
      a.fixNote = [clean.view && '我自己想的：' + clean.view, fixNote].filter(Boolean).join('\n')
      rec.fixfocus = { trimmed: clean.trimmed }
    }
    
    const tone = group ? (target && match?.line === target ? match.tone : null) : dmTone
    if (tone?.length) a = toneDraft(a, tone, c.now(), frame.exclusive)
    if (conflict) a.wakeCheck = `這段心裡話是草稿。實際的群組紀錄和它有出入，這次是你自己醒來。${contact}`
    const ability = abilityFact(toTw(String(args.chat_anlyze ?? '')), c, used, searchTools)
    let recalled = { text:'', own:[] }
    
    const requested=String(args.msg_id ?? '').trim()
    const intended=!requested ? aim : /^(?:[#回]?\d+|\[\d+\]|［\d+］)$/u.test(requested) && target
    const bound=statement && intended===statement.line
    if (!bound) checkStatement(false)
    const names = [...new Set(String(f.chat ?? '').split('\n').map((l) => /^(?:\[[^\]]*\]\s*)?([^：:]{1,40})[：:]/.exec(l.trim())?.[1]).filter((n) => n && n !== '你'))] 
    
    
    
    let pastNote = ''
    const clarified = target && fixFocus && lines.includes(target) && clarifiedQuote(target, c.ownerLine?.(c.lessonPlace, target.id, 'timed'))
    const quoteOf = history => clarified || (target && quoteFacts([target], history, usesGeminiStyle(c.model)))
    const quoted = quoteOf(f.chat ?? '')
    
    function eventForDraft(draftChat) {
      if (!group || !c.ownerEvent || !c.replyLines || match?.line !== aim || !aim || third || (want && !target)) return
      const cue = cueFor(aim)
      if (!cue) return
      const source = c.ownerEvent(c.lessonPlace, match.at, aim.text)
      if (!source) return
      
      const conflict = cue.gap || eventConflict(draftChat, cue, source.words, aim.text) || eventConflict(chat, cue, source.words)
      const hit = conflict ? {topic:0,gap:conflict} : source
      const swap = eventChat(draftChat, hit, aim.text, c.replyLines)
      const safe = swap && (!swap.added || quoteOf(swap.chat) === quoted)
      const words = hit.words
      const stats = c.eventStats?.(c.lessonPlace) && {
        topic:hit.topic, ...(hit.gap && {gap:hit.gap}), plan:Number(showsEvent(rec.think,words)),
        analysis:Number(eventTopics(args.chat_anlyze).includes(hit.topic)),
        draft:Number(Boolean(safe)), added:Number(Boolean(safe && swap.added)),
        reason:!hit.topic ? 1 : !hit.line ? 2 : !swap ? 3 : !safe ? 4 : 0,
      }
      return {chat:safe ? swap.chat : draftChat, stats}
    }
    let markerOnly = false
    
    const sourceOf = s => bold.includes(s) ? 'bold' : roomLines.has(s) ? 'room' : f.sampleBot?.has(s) ? 'sampleBot' : 'corpus'
    const mixOf = x => {
      const counts = {room:0,sampleBot:0,corpus:0,bold:0,habits:x.habits.length}
      for (const s of x.samples) counts[sourceOf(s)]++
      return counts
    }
    let sent=a
    const remembered=new Set()
    const write = async (x, words = [], why = '') => {
      if (expired()) return { res: {}, said: '', raw: '' }
      if (c.inbox?.length) clearPrior()
      const pass={}, self=checkStatement(bound,pass)
      recalled={text:'',own:[]}
      for (const hits of searches) {
        const current=hits.filter(h=>!h.claim || h.forReply?.(intended,requested,pass))
        recalled=writerEvidence(current,group,f.place,c.lessonPlace,f.places,self)
        if (recalled.text) break
      }
      if (!recalled.text && self) recalled=self
      if (!recalled.text && prior && aim===prior.line) recalled=prior.proof
      
      if (remembered.size) {
        const keep=s=>!remembered.has(s) || recalled.own.includes(s)
        x={...x,used:x.used.filter(keep)}
        words=words.filter(keep)
      }
      for (const s of recalled.own) remembered.add(s)
      if (recalled.text || x.recall) x={...x,recall:recalled.text}
      if (c.selectStyle) x=c.selectStyle(x)
      if (group && f.sampleBot) {
        x.samples = [...x.samples.filter(s=>bold.includes(s)), ...limitSampleBot(x.samples.filter(s=>!bold.includes(s)),f.sampleBot)]
        x.sampleSource = sourceOf
      }
      sent=x 
      const context = scopeFacts(scope)
      const range = scope && scope === lookupScope && c.conversations.status(scope) && lookupRange
      
      const chosen = /^\[表情包：([^\]\r\n]*)\]$/u.exec(currentSticker(follow)?.text ?? '')
      const picture = chosen && `（你這次另外選了一張程式收藏的表情包，排在文字後面，還沒送出。你收藏時寫的圖說是「${chosen[1]}」。）`
      const proof = progressOf(aim) && lines.includes(aim) ? {aim} : null
      const check = [orderFact(), quoted, restTurn && restFact(c, used), checkSong ? songFact(c, used, later, proof) : proof && songStateLine(c, proof, true), requests.facts(), ability, context, range, !clarified && third?.fact, pictures, picture, pastNote].filter(Boolean).join('\n')
      const memory = eventForDraft(x.chat)
      if (memory && memory.chat !== x.chat) x = { ...x, chat:memory.chat }
      const draftInfo = {}
      const label = Boolean(understood && !sawToolMedia && !c.toolPics?.length && x.facts?.trim())
      const m = c.speak({ ...x, ...(label && { understood:true }), ...(check && { restCheck: check }), draftInfo }), w = { ...draftInfo, text: m.filter((y) => y.role !== 'system').map((y) => String(y.content ?? '')).join('\n\n'), words, ...(why ? { why } : {}) }
      if (memory?.stats) w.event = memory.stats
      if (proof?.code && (!proof.title || w.text.includes(proof.title)) && c.eventStats?.(songRoom)) w.songMemory = proof.code
      if (group && f.sampleBot) w.mix = mixOf(x)
      if (rsi.selected) w.rsi = { ...rsi.metrics, 接續:(x.samples ?? []).filter(s=>rsi.selected.has(s)).length,
        同類提位:Number(Boolean(rsi.promotedLine) && x.samples?.[0] === rsi.promotedLine) }
      if (tracked && rec.writes.length > firstDraft) rec.writes.at(-1).rewrite = true
      progress(rec.writes.length > firstDraft ? 'rewrite' : 'speak', true)
      rec.writes.push(w)
      
      const draftMessages = c.toolPics?.length ? withPics([...m,{role:'user',content:'（同批工具取得的附件）',pics:c.toolPics}]) : m
      const res = await c.ask({ messages: draftMessages }, {maiStage:'speak'})
      if (res.mediaMissing) rec.mediaMissing = true
      if (expired()) return { res: {}, said: '', raw: '' }
      observeCall(rec, 'speak', res)
      const by = c.answeredBy?.(res.usage)
      if (by) w.model = by
      const draft = String(res.message?.content ?? '').trim()
      if (gptGroup && c.eventStats?.(songRoom)) {
        
        const source = target ? (lines.includes(target) ? 1 : 2) : String(args.msg_id ?? '').trim() ? 3 : aim ? 4 : 5
        w.aim = draftAim(c.replyLines?.(x.chat) ?? [],aim,source,label,draft)
      }
      
      const qq = tracked || (c.qqPlace ?? c.stickerScope)?.()
      
      const raw = qq ? hideStickerNumbers(withoutStickerLines(draft, Boolean(chosen), group ? chosen?.[1] : '', group)) : draft
      if (group && qq && draft !== raw) {
        const removed = moodCount(draft) - moodCount(raw)
        if (removed > 0) w.qqFacesRemoved = removed
      }
      markerOnly = Boolean(draft && !raw)
      const speech = tracked ? withoutQQReplyHeads(raw) : raw
      return { res, raw, said: markerOnly ? '' : await c.post(speech, names) }
    }
    
    const draftStage = () => ({ stage: 'speak', personaChars: rec.writes.at(-1)?.personaChars })
    
    function logRewrite() {
      emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [{ type: 'text', text: said }] }, ...draftStage(), inner: true, ...(tracked && {draft:'rewrite'}), usage: usageOf(res.usage) })
    }
    const firstDraft = rec.writes.length
    let { res, said, raw } = await write(a)
    
    const toOwner = !group || (aim && match?.line === aim)
    if (toOwner && said && !SILENT.test(said) && c.pastCheck) {
      const pass={}
      const hit = c.pastCheck(said, { now: c.now(), room: group ? c.lessonPlace : null, wake: !group && !dm, chat,
        evidence:evidence.filter(h=>!h.claim || h.forReply?.(intended,requested,pass) && h.ranked),
        owner: group ? [...groupFixes.values()].map(x => groupReplyParts(x.line.text).words) : told, photo })
      if (hit) {
        rec.pastCheck = { ...hit, merged: true }
        pastNote = hit.action === '已讀' ? '你們的私訊紀錄裡沒有對方的已讀狀態。'
          : '你這一輪能核對的紀錄裡，未找到對方在那個時間做過這件事的出處。'
      }
    }
    
    
    
    
    
    const copySrc = { habits: sent.habits, samples: sent.samples, own: ownLines(`${messages.filter((y) => y.role === 'user').map((y) => String(y.content ?? '')).join('\n')}\n${f.chat ?? ''}`) }
    copySrc.own.push(...recalled.own)
    copySrc.own = copySrc.own.filter(text => !pictureOnly(text))
    
    const retortsFor = (raw, said) => tracked && baseFrame.retorts?.length && !quotedRetort(raw) && !quotedRetort(said)
      ? baseFrame.retorts.filter(s => !lines.some(l => l.id && copiedOf(replyBody(l.text).text, {own:[s]}, toTw))) : []
    const firstExtra = retortsFor(raw, said)
    const firstSrc = firstExtra.length ? {...copySrc, own:[...copySrc.own, ...firstExtra]} : copySrc
    const copied = said && !SILENT.test(said) ? c.copied?.(raw, firstSrc) ?? c.copied?.(said, firstSrc) ?? null : null
    const retortUsed = copied?.own.some(s => firstExtra.includes(s))
    if (copied) {
      if (group && f.sampleBot) rec.writes.at(-1).copied = mixOf(copied)
      logRewrite()
      a = { ...a, habits: a.habits.filter((h) => !copied.habits.includes(h)), samples: a.samples.filter((s) => !copied.samples.includes(s)), used: [...copied.own, ...a.used] }
      ;({ res, said, raw } = await write(a, [...copied.habits.map((h) => String(h.style)), ...copied.samples.map(sampleReply), ...copied.own], 'copy'))
    }
    
    
    
    
    
    
    const addressed = group && aim ? toTw(frame.lessonText) : ''
    const keepFirst = addressed && (faultQuestion(addressed, said) || directDenial(aim, addressed, said))
    let echoed = said && !SILENT.test(said) && !keepFirst ? c.echo?.(group ? a.target : told.join('\n'), said) ?? '' : ''
    if (tracked && echoed && aim?.poke && freshPoke(aim.text, said, copySrc.own.map(s => toTw(s)))) {
      echoed = ''
      rec.writes.at(-1).keptPoke = 1
    }
    if (tracked && echoed === '你這是' && freshMove(said,copySrc.own,baseFrame.roomRows,c.lessonPlace,c.now(),aim)) {
      echoed = ''
      rec.writes.at(-1).keptMove = 1
    }
    if (echoed) {
      logRewrite()
      ;({ res, said, raw } = await write(a, [echoed], 'echo'))
    }
    
    
    
    
    const his = group ? a.target : told.join('\n') 
    const notHis = (words) => words.filter((w) => !c.hisWord?.(w, his))
    const stocked = notHis(said && !SILENT.test(said) ? c.stock?.(said, { woke: Boolean(woke) }) ?? [] : [])
    const shownHabits = sent.habits 
    if (stocked.length) {
      logRewrite()
      
      a = { ...a, used: [...stocked, ...a.used], ...rewriteLessons(stocked) }
      ;({ res, said, raw } = await write(a, stocked))
      
      
      const wordKey = w => /^(?:要我認|我認了?|認了)$/.test(toTw(w)) ? '我認' : toTw(w)
      const heavy = said && !SILENT.test(said) ? c.heavy?.(notHis(c.stock?.(said) ?? [])) ?? [] : []
      const still = c.wordOnce ? heavy.filter(w => !stocked.some(s => wordKey(s) === wordKey(w))) : heavy
      if (still.length) {
        logRewrite()
        
        const habits = a.habits.filter(h => !still.some(w => toTw(`${h.situation ?? ''}\n${h.style ?? ''}`).includes(toTw(w))))
        const reasons = frame.exclusive ? a.lessons : c.lessonsOf?.(still)?.lessons ?? []
        a = { ...a, habits, lessons: reasons, used: [...new Set([...still, ...a.used])] }
        ;({ res, said, raw } = await write(a, still))
      }
    }
    const pastRewrite = pastNote && !copied && !echoed && !stocked.length
    if (pastRewrite) {
      rec.pastCheck.merged = false
      logRewrite()
      ;({ res, said, raw } = await write(a, [], 'past'))
    }
    
    
    
    
    
    
    const checkLate = (pastRewrite || echoed || stocked.length) && said && !SILENT.test(said)
    const lateExtra = checkLate && !retortUsed ? retortsFor(raw, said) : []
    const lateSrc = { habits: shownHabits, samples: sent.samples, own: [...copySrc.own, ...lateExtra] }
    const late = checkLate ? c.copied?.(raw, lateSrc) ?? c.copied?.(said, lateSrc) ?? null : null
    if (late) {
      if (group && f.sampleBot) rec.writes.at(-1).copied = mixOf(late)
      logRewrite()
      a = { ...a, habits: a.habits.filter((h) => !late.habits.includes(h)), samples: a.samples.filter((x) => !late.samples.includes(x)), used: [...new Set([...late.own, ...stocked, ...a.used])] }
      ;({ res, said, raw } = await write(a, [...late.habits.map((h) => String(h.style)), ...late.samples.map(sampleReply), ...late.own], 'copy'))
    }
    
    if (expired()) return '文件授權已失效，沒有送出。'
    if (stale()) {
      for (const w of rec.writes.slice(firstDraft)) w.unsent = true
      emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [] }, ...draftStage(), inner: true, ...(tracked && {draft:'unsent'}), usage: usageOf(res.usage) })
      return null
    }
    if (group && said) {
      const picks = [...said.matchAll(/^[^\S\r\n]*[[［](\d+)[\]］]/gmu)].map(m => targetOf(m[1]))
      const wrong = picks.some(otherWanwan)
      if (wrong || unsolicitedPictureComment(said, picks[0] ?? aim ?? lines.at(-1), lines)) {
        rec.held = wrong ? '同名對象' : '未問圖的純評語'
        rec.writes.at(-1).unsent = true
        
        if (!wrong && follow && postSticker(follow, res.usage, draftStage())) return '已交出一張表情包，沒有附字。'
        emit(sid, 'assistant/message', { message: { id: randomUUID(), content: [] }, ...draftStage(), inner: true, ...(tracked && {draft:'unsent'}), usage: usageOf(res.usage) })
        return wrong ? '這則是對另一位同名群友說的，沒有送出。' : '沒有人問圖，這一稿只有圖評，沒有送出。'
      }
    }
    if (markerOnly && follow && postSticker(follow, res.usage, draftStage())) return '已交出一張表情包，沒有附字。'
    const body = group ? said.replace(/^(?:[^\S\r\n]*[[［]\d+[\]］][^\S\r\n]*)+/gmu, '').trim() : said
    const silent = !body || SILENT.test(body)
    if (!silent && group && f.sampleBot) rec.writes.at(-1).delivered = true
    const choice = silent && (SILENT.test(body) || SILENT.test(toTw(raw)))
    if (tracked && silent) rec.writes.at(-1)[choice ? 'silent' : 'empty'] = true
    
    
    
    const key = c.lessonPlace || rec.place || f.place || ''
    const previous = group && target && key && lastTo.get(key)
    const prevTo = previous?.speaker
    const switched = Boolean(prevTo && prevTo !== target.speaker && c.now() - Number(f.spokeAt?.[prevTo] ?? 0) <= MAI.switchMs)
    
    const len = !silent && switched && third && target.called === false && c.now() - previous.at <= MAI.switchMs
      ? previousOverlap(body, previous, target) : 0
    if (len) {
      said = body
      rec.misattr = { reason: 'prev-overlap', len }
    }
    
    
    
    
    if (!silent && target && !len && (target.id !== lines.findLast((l) => !l.poke)?.id || ((switched && !stocked.length && !echoed) && !copied))) said = `[${target.id}] ${said}` 
    
    if (readScope && key) lastTo.delete(key)
    else if (!silent && group && key) {
      if (aim && !len) lastTo.set(key, { speaker: aim.speaker, words: newWords(replyBody(aim.text).text), said: body, at: c.now() })
      else lastTo.delete(key)
    }
    
    if (!readScope && !silent && target && !len && key) { const m = repliedTo.get(key) ?? new Map(); m.delete(target.id); m.set(target.id, { speaker: target.speaker, text: target.text, said: said.replace(`[${target.id}] `, '').split('\n').join(' ') }); while (m.size > REPLIED_KEEP) m.delete(m.keys().next().value); repliedTo.set(key, m) }
    if (!silent) clearPrior()
    Object.assign(rec, { analysis: String(args.chat_anlyze ?? ''), said: silent ? '' : said, silent, ...(f.place ? { place: f.place } : {}) }) 
    
    const re = group && !silent && !len ? replyRe(aim, readScope ? '' : args.chat_anlyze) : null
    
    emit(sid, 'assistant/message', { ...handoff([{ type: 'text', text: silent ? '（不說話）' : said }], silent), ...draftStage(), ...(silent ? { inner: true, ...(tracked && {draft:choice ? 'silent' : 'empty'}) } : takeSticker(follow)), ...(re ? { re } : {}), ...(re && !target ? { inferred: true } : {}), usage: usageOf(res.usage) })
    emit(sid, 'mind/stage', { stage: 'speak', arch: 'mai', style, ...(stocked.length ? { stock: stocked } : {}), ...(echoed ? { echo: echoed } : {}), ...(copied || late ? { copy: true } : {}) })
    if (tracked && choice) return '寫回覆時選擇不說話，沒有送出。'
    return silent ? '寫回覆的那層這次沒寫出字，沒有送出。' : readScope || tracked ? '已交給本群發送佇列。' : `送出去了：${said}`
  }
  
  
  const common = c.hand?.(group, [...c.tools.keys()]) ?? MAI_COMMON[group ? 'group' : 'private']
  
  const extra = c.handExtra?.(group, kind, heard) ?? []
  const topics = topicTools(c.tools, common, group)
  const base = common.filter(name => name !== 'helper' && !topics.includes(name))
  
  const fixedTools = ['query_memory', ...base.filter(name=>{
    const t = c.tools.get(name)
    return t && !t.handy && !t.pauseNote && !t.roomPictures && !REVIEW_ACTIONS.has(name)
  })]
  const loaded = new Map()
  
  const offer = (said) => {
    if (validDoc(docScope)) loaded.set('read_doc', c.tools.get('read_doc'))
    const wanted = turnTools(topics, said, restTurn, songTurn, !group)
    if (requests.records.some(r => r.kind === 'voice')) wanted.add('voice_say')
    
    if (songNews || unsentSong()?.fresh) wanted.add('sing')
    if (answered(lines)) { wanted.add('sing'); wanted.add('bili') }
    for (const name of [...base, ...extra, ...wanted]) {
      const t = c.tools.get(name)
      if (t && !loaded.has(name) && t.handy?.() !== false) loaded.set(name, t)
    }
  }
  offer(group ? voices.join('\n') : heard ?? '')
  
  let observe = Boolean(c.observeMood && (group ? voices.length : kind === 'user' && !text.startsWith('（語音頻道')))
  const feelings = new Map()
  let mood
  let offered = -1, functions
  
  const roomPictures = group && c.tools.get('see_image')?.roomPictures
  const groupLogs = new Set()
  let imageBlocked = false, imageOffered
  let webPaused = false
  const used = []
  let delivered = 0
  let nudge
  let againTold = false 
  let reconsidered = false, toolCalled = false, retriedSticker = false
  for (let step = 0; step < MAI.steps; step += 1) {
    
    
    
    if (c.inbox?.length) {
      evidence = []
      searches.length = 0
      clearPrior()
      personSeen = null
      unsent = null 
      reviews.clear()
      corrections.length=0
      for (const entry of checkedLookups.values()) { entry.pending=false; entry.guide='' }
      observeTool(null)
      lessons.board.length = 0 
      const { more, arrivals } = c.drainInbox?.() ?? { more: c.inbox.splice(0), arrivals: [] }
      const heardArrivals = [] 
      const start = group ? lines.length : told.length
      const shown = []
      for (const [i, t] of more.entries()) {
        emit(sid, 'user/message', { content: [{ type: 'text', text: t }], source: { kind: 'user', ...arrivals[i] } })
        if (group) {
          audience = c.groupAudience?.(c.lessonPlace, audience?.namesake || audience?.singleNamesake || t.includes('晚')) ?? audience
          const batch = batchLines(t).map(l => addressLine(l, audience))
          lines.push(...batch)
          shown.push(showAddresses(t, batch), ...[audienceFact(batch, audience, t)].filter(Boolean))
        } else {
          shown.push(t)
          const h = String(c.heardOf?.(t) ?? t).trim()
          if (h && beforeAnswer(arrivals[i])) early.push(told.length + 1)
          if (h) { told.push(h); heardArrivals.push(arrivals[i]) }
        }
      }
      if (c.arrival) rec.heard = told.join('\n')
      
      const moreTone = takeFix(start, true, heardArrivals)
      if (moreTone) pendingTone = moreTone
      if (group) {
        imageBlocked = false
        personStart = start
        lessons.lessonText = batchVoices(lines.slice(start)).map(newWords).join('\n')
        if (requested(lines.slice(start))) songTurn = true
      }
      const intro = !step && c.queued ? '星夢接著傳來的私訊，依收件順序' : '你在想的時候又傳來'
      messages.push({ role: 'user', content: `（${intro}：\n${shown.join('\n')}${group && more.some((t) => batchLines(t).some((l) => l.poke)) ? `\n${POKE_NOTE}` : ''}\n）${orderFact()}` })
      const freshFacts = scopeFacts(latestScope)
      const origins = quoteFacts(lines.slice(start), chat)
      if (origins) messages.at(-1).content += '\n' + origins
      
      if (group && lines.length > start) {
        const add = await requests.receive(lines.slice(start))
        if (c.retired?.()) return
        if (add) messages.at(-1).content += '\n' + add
        const latestLinks = linkFacts(lines)
        if (latestLinks !== shownLinks) {
          
          if (shownLinks) linkMessage.content = linkMessage.content.replace(shownLinks, '')
          linkMessage = messages.at(-1)
          shownLinks = latestLinks
          if (shownLinks) linkMessage.content += '\n' + shownLinks
        }
        const updated = await readEchoes(lines.slice(start))
        if (updated && updated !== echoes) {
          echoes = updated
          messages.at(-1).content += '\n' + updated
        }
      }
      if (validDoc(docScope)) messages.at(-1).content += '\n' + docFact()
      if (group && freshFacts) scopedFacts.set(freshFacts, latestScope)
      if (freshFacts) messages.at(-1).content += '\n' + freshFacts
      const board = songBoard()
      if (board) messages.at(-1).content += '\n' + board
      
      if (!group && told.length > start) {
        if (c.joinChat) messages.at(-1).content += c.joinChat(heardArrivals[0])
        
        for (let i = start; i < told.length; i++) {
          restTurn = restTopic(told[i], i === 0 ? c.takeRestTopic?.() : restTurn)
          songTurn = songTopic(told[i], i === 0 ? c.takeSongTopic?.() : songTurn)
        }
        if (kind !== 'user') {
          const resumed = await resumeFor({ ...c, kind: 'user' })
          if (c.retired?.()) return
          if (resumed) messages.at(-1).content += '\n' + resumed
        }
        const fact = restTurn ? restFact(c, null) : ''
        if (fact) messages.at(-1).content += '\n' + fact
      }
      if (c.observeMood && !observe && (group ? batchVoices(lines.slice(start)).length : told.length > start && more.some(t => !t.startsWith('（語音頻道')))) {
        observe = true
        offered = -1 
      }
      offer((group ? batchVoices(lines.slice(start)) : told.slice(start)).join('\n'))
      const seen = c.see ? await c.see(more.join('\n')).catch(() => []) : []
      if (c.retired?.()) return
      if (seen.length) { messages.at(-1).pics = seen; const n = viewCount(seen); rec.pics += n.pics; rec.videos += n.videos; rec.sounds += n.sounds }
      rec.think += `\n\n${messages.at(-1).content}` 
    }
    
    const reminder = pendingTone?.length && toneFact(pendingTone, c.now(), seenTone)
    pendingTone = null
    if (reminder) {
      if (!step) {
        
        const afterTime = content => content.replace('\n', () => '\n\n' + reminder + '\n')
        messages[1].content = afterTime(messages[1].content)
        rec.think = afterTime(rec.think)
      } else {
        messages.at(-1).content += '\n' + reminder
        rec.think += '\n' + reminder
      }
    }
    
    
    for (const [name, t] of c.tools) if (!loaded.has(name) && typeof t?.handy === 'function' && (common.includes(name) || extra.includes(name)) && t.handy() !== false) loaded.set(name, t)
    
    
    const pausedNow = Boolean(c.tools.get('web_search')?.pauseNote?.())
    
    const showImage = !roomPictures || (!imageBlocked && !readScope && messages.some(m =>
      m.role === 'user' ? roomPictures(m.content + '\n' + groupViewFiles(m.pics)).length
        : m.role === 'tool' && groupLogs.has(m) && roomPictures(m.content).length))
    
    if (roomPictures && showImage && !loaded.has('see_image') && c.tools.get('see_image').handy?.() !== false)
      loaded.set('see_image', c.tools.get('see_image'))
    const catalog = showImage ? c.tools : new Map(c.tools)
    if (!showImage) catalog.delete('see_image')
    if (offered !== loaded.size || webPaused !== pausedNow || imageOffered !== showImage) {
      imageOffered = showImage
      webPaused = pausedNow
      const definitions = observe ? MAI_TOOLS.map(t => withExtras(t, true, {active:false})) : MAI_TOOLS
      const search = definitions.find(t => t.name === 'tool_search')
      const core = definitions.filter(t => t !== search)
      const box = toolboxLine(catalog, loaded)
      
      const finder = { ...search, description: search.description + box + (webPaused ? '上網查的來源都暫停中。' : '') }
      const ready = [...loaded.values()].filter(t => catalog.has(t.name) && !t.pauseNote?.())
      functions = toFns(topics.length
        ? [...core, ...ready, finder]
        : [...definitions.map(t => t === search ? finder : t), ...ready])
      offered = loaded.size
    }
    
    if (!step) emit(sid, 'mind/context', { arch: 'mai', parts, systemChars: system.length, recentChars: chat.length, recentTurns: chat ? chat.split('\n').length : 0, model: c.model, tools: functions.length, planner: true })
    
    const closing = songRoom && songTurn && (songSteps >= 3 || step === MAI.steps - 1)
    if (expired()) return
    let available = closing || readScope ? functions.filter(t => ['reply', 'wait'].includes(t.function.name)
      || !closing && readScope && t.function.name === 'read_doc') : functions
    
    
    const scope = !closing && stickerHere()
    const attachedNow = scope ? messages.flatMap(m => viewedPaths(m.pics)) : []
    let sticker = scope && c.tools.get('qq')?.stickers?.(scope, [...seenPics, ...attachedNow], {
      alreadySent:sentFace, invalid:invalidFaces, reviewFile, turn:rec.at,
      occasion: group ? lines.slice(personStart).filter(l=>l.id && !l.cut && !otherAddress(l)).slice(-3)
        .map(l=>newWords(l.text)).reverse().join(' ') : ''
    })
    let reviewName = !rec.stickerReview && sticker?.reviewName
    if (sticker) {
      
      const {name, parameters, guide} = sticker
      const {no, ...fields} = parameters.properties
      const definition = {name, description:guide, parameters:{...parameters,properties:{
        ...fields, no:{type:no.type,description:no.description}
      }}}
      available = available.map(t => {
        if (t.function.name !== 'reply' || !sticker.usable.length || sticker.quick === false) return t
        const p = t.function.parameters
        const field = { type:'string', description:'文字後另發的 QQ 收藏表情包編號 no（選填），限本步可發清單。' }
        return { ...t, function:{...t.function, parameters:{...p, properties:{...p.properties, sticker:field}}} }
      }).concat(toFns([definition]))
      if (reviewName) {
        reviewOffered = true
        available = available.map(t => withStickerReview(t))
      }
    }
    
    if (nudge) {
      const single = sticker?.usable?.length ? '也可以用 sticker 的 send 單發表情包。' : ''
      nudge.content = '（你剛寫的字對方看不到。要說話用 reply 送出去。' + single + '這次不傳任何東西就用 wait。）'
    }
    if (requests.records.length) available = available.map(requests.fields)
    for (const [line, scope] of scopedFacts) {
      if (scope === docScope && validDoc(scope) || scope === latestScope && c.conversations.status(scope)) continue
      for (const message of messages) {
        if (message.role === 'user') message.content = message.content.replace(line, '')
        if (message.role === 'tool' && message.content === line) message.content = '（這次收件核對已結束。）'
      }
      scopedFacts.delete(line)
    }
    if (c.inbox?.length) clearPrior()
    
    if (recheckEarlier) {
      recheckEarlier = false
      const paired = askedHer.length ? await readBoard(() => c.callback(c.lessonPlace, askedHer, beforeRecent)) : ''
      if (expired()) return
      messages[1].content = messages[1].content.replace(callbacks, () => paired)
      if (!step) rec.think = rec.think.replace(callbacks, () => paired)
    }
    if (!step && priorFact && !prior) rec.think = rec.think.replace(priorFact, '')
    const pass={}
    if (statement && (!checkStatement(true,pass) || (!step && performance.now()>=precheckUntil))) {
      checkStatement(false)
      if (!step) rec.think=rec.think.replace(association,'')
    }
    available=prepareLookups(available,pass)
    progress('plan', true)
    const planMessages = stickerMessages(withPics(messages),sticker?.data,sticker?.compact)
    const res = await c.ask({ messages: planMessages, tools: available, ...(c.think ?? {}), ...(c.think?.thinking ? { max_tokens: c.maxTokens } : {}) }, {maiStage:step?'follow':'plan',fixedTools})
    if (expired()) return
    if (res.mediaMissing) {
      
      sticker = null
      reviewName = null
      attachedNow.length = 0
      rec.mediaMissing = true
      collection = null
    }
    if (c.inbox?.length) clearPrior()
    resumeRead?.()
    resumeRead = null
    
    for (; delivered < used.length; delivered++) {
      if ((!group || used[delivered].shared) && used[delivered].read) c.conversations?.delivered(used[delivered].read)
    }
    reviews.delivered()
    observeCall(rec, 'plan', res)
    const by = c.answeredBy?.(res.usage) ?? res.usage?.model 
    if (by) rec.model = by
    const msg = res.message ?? {}, choices = []
    const calls = (msg.tool_calls ?? []).map(call => {
      const clean = reviewFile ? separateStickerReview(call, choices) : call
      return readScope ? clean : separateFeeling(clean, feelings, reviews)
    })
    emit(sid, 'assistant/message', { message: { id: randomUUID(), content: msg.content ? [{ type: 'text', text: String(msg.content) }] : [] }, inner: true, stage: 'plan', ...(calls.length ? { toolCalls: calls.map((x) => ({ name: x.function?.name ?? '', arguments: x.function?.arguments ?? '{}' })) } : {}), ...(msg.reasoning_content ? { think: String(msg.reasoning_content).slice(0, 4000) } : {}), usage: usageOf(res.usage) })
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.reasoning_content ? { reasoning_content: msg.reasoning_content } : {}), ...(calls.length ? { tool_calls: calls } : {}) })
    if (!calls.length) {
      if (closing) break
      
      if (!group && SILENT.test(String(msg.content ?? '').trim())) break
      
      if (nudge) break
      nudge = { role: 'user', content: '' }
      messages.push(nudge)
      continue
    }
    
    if (requests.records.length) {
      const issue = c.currentRoom && c.currentRoom() !== songRoom ? '發聲要求的群組已切換' : requests.validate(calls, available)
      if (issue) { rec.held = issue; break }
    }
    let end = false
    for (const p of attachedNow) seenPics.add(p)
    
    const sends = new Map(), checkPics = new Map(), blocked = new Set(), replies = new Set()
    let firstReply, withSticker, choice
    let oldKeeps = 0
    for (const call of calls) {
      const name = call.function?.name
      if (name !== 'sticker' && name !== 'reply' && name !== 'discord_say') continue
      let arg
      try { arg = JSON.parse(call.function.arguments) } catch { arg = {} }
      if (name === 'reply' || isLocalSay(name, arg)) {
        if (forOther(name === 'reply' ? arg?.msg_id : arg?.reply_to)) { blocked.add(call); continue }
        replies.add(call)
        firstReply ??= call
        
        const no = arg?.sticker
        if (name === 'reply' && choice == null && no != null && !(typeof no === 'string' && !no.trim())) {
          choice = no
          withSticker = call
        }
      }
      else if (name === 'sticker' && arg?.action === 'send') sends.set(call, arg.no)
      else if (sticker?.reviewName && name === 'sticker' && arg?.action === 'keep') oldKeeps++
    }
    const only = calls.filter(call => !sends.has(call))
    
    if (blocked.size) for (const call of sends.keys()) blocked.add(call)
    const no = choice ?? (blocked.size ? undefined : sends.values().next().value)
    const files = calls.some(call => ['read_doc','wiki_open'].includes(call.function?.name))
    if (reviewName && calls.some(call => REVIEW_ACTIONS.has(call.function?.name))) {
      rec.stickerReview = !files && scope === stickerHere() ? await finishStickerReview(sticker, choices, rec) : '範圍已變'
      if (c.retired?.()) return
    }
    if (sticker && !files && scope === stickerHere()) {
      if (reviewName && rec.stickerReview) collection = {scope,sticker,result:rec.stickerReview,why:rec.stickerWhy}
      else if ((!collection || collection.scope !== scope) && (attachedNow.length || (sticker.full && /收藏|表情包|貼圖|贴图/.test(text)))) collection = {scope,sticker,result:'尚未確認有新增'}
    }
    const canSelect = sticker && scope === stickerHere() && !files && !sentFace
    const offeredNo = canSelect ? sticker.usable.find(n => n === no || String(n) === no) : undefined
    const selected = offeredNo != null ? await sticker.execute({action:'send', no:offeredNo}) : null
    if (c.retired?.()) return
    
    if (selected?.invalidFile) invalidFaces.add(offeredNo)
    const follow = selected?.ok ? { scope, face:selected.face, selectedFace:sticker.selectedFace } : null
    const followCall = withSticker ?? firstReply
    
    const missed = sticker && (choice != null || (!blocked.size && sends.size)) && !follow
    const retrySticker = missed && !retriedSticker && step + 1 < MAI.steps
    if (missed) {
      const reason = sentFace ? '這輪已發過表情包。' : files ? '這批有讀檔，不能發表情包。'
        : scope !== stickerHere() ? '這裡已經不能用 QQ 表情包。' : selected?.note || '這個編號沒有可用的表情包。'
      const numbers = canSelect && (!selected || selected.invalidFile) ? sticker.usable.filter(n => !invalidFaces.has(n)) : []
      rec.stickerMiss = reason + (numbers.length ? '' : '目前沒有可用的收藏。')
      if (retrySticker) retriedSticker = true
      else if (!only.length) end = true
    }
    
    const reconsider = !group && kind === 'user' && !reconsidered && !toolCalled && step + 1 < MAI.steps
      && only.length === 1 && only[0].function?.name === 'reply'
    const stale = () => reconsider && c.moreText?.()
    
    const lastInput = firstReply && !retrySticker ? calls.findLastIndex(call => {
      const name = call.function?.name
      if (name==='sticker') return !files && !sends.has(call)
      if (name==='bili') {
        try { return ['watch','frame'].includes(JSON.parse(call.function.arguments)?.action) } catch { return false }
      }
      return ['see_image','social_scroll'].includes(name) || name?.startsWith('audio_') || /(?:^|__)desktop_/.test(name)
    }) : -1
    const head = calls.slice(0,lastInput+1)
    const execution = lastInput>0 ? [...head.filter(c=>!replies.has(c)),...head.filter(c=>replies.has(c)),...calls.slice(lastInput+1)] : calls
    const results = new Map()
    for (const [index, call] of execution.entries()) {
      if (expired()) return
      const name = call.function?.name ?? ''
      let args = {}
      try { args = JSON.parse(call.function?.arguments || '{}') } catch { /* 公開版省略內部註記 */ }
      let out
      const finish = name === 'reply' || name === 'wait'
      const resultFor = content => results.set(call,{role:'tool',tool_call_id:call.id,content})
      const localSay = isLocalSay(name, args)
      if (blocked.has(call)) {
        rec.held = '同名對象'
        out = '這則是對另一位同名群友說的，沒有送出。'
        note(call, out)
        resultFor(out)
        end = true
        continue
      }
      
      if (retrySticker && (finish || localSay || sends.has(call))) {
        out = '這則還沒寫，文字和表情包都沒有送出。' + rec.stickerMiss
        note(call, out, true)
        resultFor(out)
        continue
      }
      if (!finish && !sends.has(call)) toolCalled = true
      const privateDoc = group && name === 'read_doc' && args?.path === SHARED_DOC
      
      if (readScope && !finish && !privateDoc) {
        resultFor('本輪只開放續讀該文件、回覆本群或等待。')
        continue
      }
      const searching = name === 'web_search' || (name === 'bili' && args?.action === 'search') || name === 'tool_search'
      
      if (songRoom && !songTurn && (name === 'sing' || (searching && /\bsing\b|翻唱|唱歌|找歌|歌名|原唱|伴奏|歌曲/i.test(args?.query ?? args?.q ?? args?.keyword ?? '')))) songTurn = true
      
      const finalSongChoice = songRoom && songTurn && (closing || songSteps >= 3)
      if (finish || name === 'discord_say' || finalSongChoice) observeTool(null)
      if (finalSongChoice && !finish) {
        out = '這輪找歌的步數用完了，這個動作沒有執行。'
        note(call, out, true)
        resultFor(out)
        continue
      }
      
      if (!finish && !localSay) progress('tool')
      const paused = c.tools.get(name)?.pauseNote?.()
      if (paused) {
        out = paused + '這次未連線。'
        note(call, out, true)
        resultFor(out)
        continue
      }
      if (songRoom && !finish && (songTurn || searching)) songSteps++
      if (name === 'sticker') {
        let result
        if (!sticker || files || scope !== stickerHere()) result = {ok:false,note:'這輪不能用 QQ 表情包。'}
        else if (['edit','drop'].includes(args?.action) && !sticker.parameters.properties.no.enum?.some(n=>n===args.no || Number(n)===args.no))
          result = {ok:false,note:'這個編號不在本步可整理的收藏清單。'}
        else if (sticker.reviewName && args?.action === 'keep') result = {ok:false,note:'這批的新圖只按明選的結果處理。'}
        else if (sends.has(call)) result = choice != null || call !== sends.keys().next().value
          ? {ok:false,note:'這輪已有選圖，這張沒有發。'} : selected ?? {ok:false,note:'沒有選到可用的圖。'}
        else {
          
          const copy = args?.action === 'keep' && sticker.copiedNote?.(args, checkPics)
          if (copy && !checkedPics.has(copy.file)) {
            checkPics.set(copy.file, copy)
            result = {ok:false, note:`這張還沒收。剛才的畫面說明和 ${copy.no} 號一字不差，兩個圖檔不同。`}
          } else result = await sticker.execute(args ?? {})
          if (c.retired?.()) return
        }
        if (args?.action === 'keep' && sticker && !sticker.reviewName && scope === stickerHere())
          collection = {scope,sticker,result:result.ok ? '已收藏' : '未存成',why:result.ok ? '' : checkPics.size ? '圖說重複' : '收件、欄位或容量未通過核對'}
        out = result.note
        note(call, out, !result.ok)
      } else if (privateDoc) {
        const page = validDoc(docScope) && await c.conversations.readShared(docScope, args.from)
        if (page?.read) {
          readScope = docScope
          if (expired()) return
          used.push({ name, shared: true, read: page.read, text: page.note })
        }
        const summary = page?.note || '本群沒有有效的私訊文件內容授權。'
        note(call, summary, !page?.ok)
        out = page?.text ? summary + '\n\n' + page.text : summary
      } else if (name === 'reply') {
        
        
        const want = replyId(args.msg_id), key = c.lessonPlace || rec.place
        const prev = group && want && !againTold && key && c.againTell?.() ? repliedTo.get(key)?.get(want) : null
        if (prev) { againTold = true; rec.again = want; out = againFact(want, prev); note(call, out) }
        else {
          out = stale() ? null : await reply({ ...args, intent: '' }, finalSongChoice ? [] : execution.slice(index + 1), stale, call === followCall ? follow : null)
          if (c.retired?.()) return
          if (out === null) {
            reconsidered = true
            out = '這則還沒送出，星夢又傳來新話。'
          } else { note(call, out); end = true }
        }
      }
      else if (name === 'wait') { if (tracked) rec.waited = true; out = '好，這一輪不說話。'; note(call, out); end = true }
      else if (name === 'tool_search') {
        const candidates = [...catalog.values()]
        const availableTools = candidates.filter(t => !t.pauseNote?.())
        
        const lookup = !showImage && /see_image|看圖|看图|圖片|图片|影片|動圖|动图/i.test(String(args.query)) && catalog.has('group_log')
          ? 'group_log' : args.query
        const found = searchTools(lookup, availableTools, args.limit)
        const unavailable = availableTools.length === candidates.length ? '' : searchTools(args.query, candidates, 1)[0]?.pauseNote?.() || ''
        
        if (((!group && (kind === 'user' || told.length)) || (songRoom && songTurn)) && found.some(t => t.name === 'sing')) {
          const bili = c.tools.get('bili')
          if (bili && !loaded.has('bili') && !found.includes(bili) && bili.handy?.() !== false) found.push(bili)
        }
        for (const t of found) loaded.set(t.name, t)
        if (found.length) out = unavailable + `已接上：${found.map(t => t.name).join('、')}`
        else out = unavailable || `沒找到跟「${short(args.query, 30)}」有關的工具。你有的工具：${availableTools.map(t => t.name).join('、')}`
        observeTool(found.length ? JSON.stringify([name, args, out]) : null, true)
        note(call, out)
      } else if (name === 'query_memory') {
        searchedTalk = true
        let got = ''
        evidence = []
        personSeen = null
        try {
          
          if (c.inbox?.length) clearPrior()
          if (prior && !latestScope?.batch && !readScope && prior.room === c.lessonPlace &&
              args.person === prior.person && args.query === prior.query && !args.date) {
            evidence = prior.hits
            got = '本群原話（程式剛核對過）：\n' + evidence.map(h => h.line).join('\n')
          } else {
            const bind=group && lookupReceipts()
            got = String(await c.memory(args, (hits, status, corrected) => {
              evidence = hits
              if (group) reconcileAnswers(hits,corrected)
              const asker = group && status && personAsker(lines.slice(personStart), status)
              if (asker) personSeen = { ...status, asker }
            }, undefined, false, group && selfQuestion(lines.slice(personStart), args.person)) ?? '').trim()
            if (bind && evidence.some(h=>h.claim)) {
              for (const h of evidence) if (h.claim) bind(h)
              got=liveLookup(got,evidence)
              const kept=new Set(got.split('\n'))
              evidence=evidence.filter(h=>kept.has(h.line))
            }
          }
        } catch { got = ''; evidence = []; personSeen = null }
        if (c.retired?.()) return
        observeTool(got ? JSON.stringify([name, args, got]) : null, true)
        if (latestScope?.batch) {
          lookupScope = latestScope
          lookupRange = c.conversations.status(lookupScope) ? searchCoverage(evidence, lookupScope, c.now()) : ''
          if (group) {
            
            evidence = []
            personSeen = null
            got = lookupRange || '（這次收件核對已結束。）'
            if (lookupRange) scopedFacts.set(lookupRange, lookupScope)
          } else if (lookupRange) got = lookupRange + '\n' + got
        }
        if (latestScope?.batch) searches.length = 0
        else if (evidence.length && evidence !== prior?.hits) searches.unshift(evidence)
        const tail='…（後面還有，太長截掉了）'
        out = !got ? '（記憶裡沒查到。）' : got.length > MAI.memChars ? got.slice(0,MAI.memChars-tail.length)+tail : got
        note(call, out)
      } else if (localSay) {
        
        
        
        
        
        
        
        out = await reply({ intent: String(args?.text ?? ''), reply_style: '簡短表達', msg_id: args?.reply_to }, execution.slice(index + 1), undefined, call === followCall ? follow : null)
        note(call, out)
        end = true
      } else if (name === 'see_image' && roomPictures && !String(args.path ?? '').trim().split(/\s+/).every(p =>
        roomPictures(p)[0] === p.replaceAll('\\', '/'))) {
        imageBlocked = true
        const logTool = c.tools.get('group_log')
        if (logTool && logTool.handy?.() !== false) loaded.set('group_log', logTool)
        out = '這個路徑沒有本群可開的圖片或影片。' + (logTool ? '群紀錄 group_log 裡有收件時的路徑。' : '')
        note(call, out, true)
      } else if (c.tools.has(name)) {
        const before = used.length
        let duplicate
        out = await c.runTool(call, used, Boolean(songRoom && songTurn), prev => { duplicate = prev })
        if (c.retired?.()) return
        if (used.length > before) requests.ran(used.at(-1))
        if (HISTORY_TOOLS.has(name)) searchedTalk = true
        if (name !== 'read_doc') out = dropSayDone(out)
        observeTool(duplicate ?? (used.length > before ? used.at(-1) : null), Boolean(duplicate))
        
        if (!group && (kind === 'user' || told.length) && name === 'sing') songTurn = true
      } else { observeTool(null); out = `沒有 ${name} 這個工具；用 tool_search 找找看。`; note(call, out) }
      if (end && feelings.has(call) && !mood?.feel) mood = feelings.get(call)
      resultFor(out)
      if (name==='query_memory') checkedLookups.set(results.get(call),{hits:evidence,pending:true,guide:''})
      if (roomPictures && name === 'group_log' && roomPictures(out).length) {
        groupLogs.add(results.get(call))
        loaded.set('see_image', c.tools.get('see_image'))
        imageBlocked = false
      }
      if (finalSongChoice && finish) break
    }
    
    for (const call of calls) if (results.has(call)) messages.push(results.get(call))
    
    
    
    if (c.toolPics?.length) {
      sawToolMedia = true
      const pics = c.toolPics.splice(0)
      swapOld(messages, pics); messages.push({ role: 'user', content: '（你用工具看的畫面）', pics })
    }
    if (follow && !firstReply && postSticker(follow) && only.every(call => call.function?.name === 'sticker')) end = true
    
    if (oldKeeps && oldKeeps === calls.length) end = true
    if (end || closing) break
    
    if (checkPics.size && scope === stickerHere()) {
      const parts = messages.flatMap(m => m.pics ?? [])
      for (const {file,name} of checkPics.values()) {
        const image = parts.find(p => viewedPaths([p])[0] === file)
        if (!image) continue
        messages.push({role:'user', content:`（剛才圖說重複的 pic ${name}，這是那張圖。）`, pics:[image]})
        checkedPics.add(file)
      }
    }
  }
  if (c.retired?.()) return
  const readWiki = used.some(u => u.name === 'wiki_open' && u.allow)
  if (observe && !readScope && !readWiki) {
    const places = [text, ...messages.filter(m => m.role === 'user').map(m => String(m.content))]
      .flatMap(t => [...t.matchAll(new RegExp(GROUP_TAG.source, 'g'))].map(m => m[0].slice(4, -1)))
    const names = [...new Set([...places, ...lines.map(l => l.speaker),
      ...chat.split('\n').map(l => /^(?:\[.*?\]\s*)?([^：（]{1,40})[：（]/.exec(l)?.[1]).filter(n => n && n !== '你')])]
    try {
      const happened = [chat.split('\n').slice(group ? -20 : -15).join('\n'), ...(group ? batchVoices(lines) : told.map(s => '星夢：' + s))].join('\n')
      Promise.resolve(c.observeMood({ channel: group ? 'group' : 'dm', args: mood, brain: rec.model || c.model, names, happened,
        ids: lines.map(l => l.id).filter(Boolean), called: lines.some(l => l.called) })).catch(() => {})
    } catch { /* 公開版省略內部註記 */ }
  }
  if (restTurn) c.onRestTalk?.()
  if (!group && songTurn && loaded.has('sing')) c.onSongTalk?.()
  if (requests.records.length) rec.performance = requests.records
  if (reviewOffered) rec.stickerReview ??= '未明選'
  try {
    c.record?.(readWiki ? { at: rec.at, kind: rec.kind, model: rec.model, heard: '', writes: [], said: '', silent: rec.silent,
      analysis: '（本輪讀取 Wiki 原料，未保留分析和草稿。）' } : readScope ? { at: rec.at, kind: rec.kind, place: rec.place, heard: rec.heard, model: rec.model,
      think: hidden, writes: [], analysis: hidden, said: '', silent: rec.silent } : rec)
  } catch { /* 公開版省略內部註記 */ }
  
  if (!readWiki && !rec.mediaMissing && !group && kind === 'user' && rec.pics && !rec.videos && !rec.sounds && !rec.silent && rec.analysis.trim()) {
    return `（上一輪私訊附了 ${rec.pics} 張圖片。你當時對這批圖的印象：${short(rec.analysis, 160)}）`
  }
}


export function rhythmWords(lines) {
  for (let i=lines.length-1; i>=0; i--) {
    const l=lines[i]
    if (!l.id || l.cut || l.called || l.poke || replyBody(l.text).name ||
        /[@＠]|（(?:傳了|轉發|回覆)|\[(?:圖片|表情包|語音|檔案|聊天記錄)\]/u.test(l.text)) continue
    const words=privateLessonText(l.text)
    if (/[\p{L}\p{N}]/u.test(words)) return words
  }
  return ''
}
